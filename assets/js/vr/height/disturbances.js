// VR Lab · Altezza — disturbi durante gli esercizi (paura aggiuntiva).
//
// Ogni disturbo è sia visivo sia sonoro e non muove mai la camera:
//   gust  raffica: vento che attraversa la testa da un lato all'altro + polvere;
//   creak scricchiolio e colpo metallico sotto i piedi + trave che vibra (mm);
//   bird  uccello che passa a circa un metro dalla testa;
//   bolt  bullone che cade dalla trave nel vuoto (tintinnio, poi impatto lontano).
// Arrivano a intervalli casuali secondo il livello; ognuno viene registrato con
// il suo istante, per confrontare la prestazione subito dopo un disturbo e a riposo.
import * as THREE from 'three';
import { DISTURBANCE_LEVELS } from './drillCatalog.js?v=1.3.21';

export { DISTURBANCE_LEVELS, DISTURBANCE_TYPES } from './drillCatalog.js?v=1.3.21';

const GRAVITY = 9.81;
const DUST_COUNT = 160;
const GUST_S = 2.6;
const BIRD_S = 1.6;
const CREAK_CLANG_S = 1.15;

function between([min, max]) {
  return min + Math.random() * (max - min);
}

function buildBird() {
  const material = new THREE.MeshLambertMaterial({ color: 0x2b2d31, side: THREE.DoubleSide });
  const bird = new THREE.Group();
  const body = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.32, 6).rotateX(-Math.PI / 2), material);
  bird.add(body);
  const wingShape = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 0, -0.08), new THREE.Vector3(0.42, 0, 0.02), new THREE.Vector3(0, 0, 0.1),
  ]);
  wingShape.computeVertexNormals();
  const wings = [1, -1].map(side => {
    const pivot = new THREE.Group();
    const wing = new THREE.Mesh(wingShape, material);
    wing.scale.x = side;
    pivot.add(wing);
    bird.add(pivot);
    return pivot;
  });
  bird.visible = false;
  return { bird, wings };
}

function buildDust() {
  const positions = new Float32Array(DUST_COUNT * 3);
  for (let i = 0; i < DUST_COUNT; i += 1) {
    positions[i * 3] = (Math.random() - 0.5) * 3;
    positions[i * 3 + 1] = (Math.random() - 0.5) * 1.4;
    positions[i * 3 + 2] = (Math.random() - 0.5) * 1.8;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const dust = new THREE.Points(geometry, new THREE.PointsMaterial({
    color: 0xd9d2c2, size: 0.018, transparent: true, opacity: 0, depthWrite: false, fog: false,
  }));
  dust.visible = false;
  return dust;
}

export function createDisturbances({ world, audio }) {
  const group = new THREE.Group();
  world.heightWorld.add(group);
  const { bird, wings } = buildBird();
  const dust = buildDust();
  const bolt = new THREE.Mesh(
    new THREE.CylinderGeometry(0.014, 0.014, 0.03, 6),
    new THREE.MeshLambertMaterial({ color: 0x8a8d92 }),
  );
  bolt.visible = false;
  group.add(bird, dust, bolt);

  let level = 'off';
  let nextAt = Infinity;
  const active = {}; // tipo → stato dell'animazione in corso
  let events = [];

  const right = new THREE.Vector3();
  const tmp = new THREE.Vector3();

  function trigger(type, t, head, forward, layout) {
    right.set(-forward.z, 0, forward.x).normalize();
    const side = Math.random() < 0.5 ? -1 : 1;
    events.push({ type, t });
    if (type === 'gust') {
      const from = tmp.copy(head).addScaledVector(right, 8 * side);
      const to = head.clone().addScaledVector(right, -8 * side);
      audio.gust({ x: from.x, y: head.y, z: from.z }, { x: to.x, y: head.y, z: to.z });
      active.gust = { start: t, side, center: head.clone(), right: right.clone() };
      dust.visible = true;
    } else if (type === 'creak') {
      audio.creak({ x: head.x, y: 0, z: head.z });
      active.creak = { start: t };
    } else if (type === 'bird') {
      // Da dietro-lato a davanti-altro lato, passando a ~1 m dalla testa, un po' sopra.
      const from = head.clone().addScaledVector(forward, -5).addScaledVector(right, 2.5 * side);
      from.y = head.y + 0.9;
      const to = head.clone().addScaledVector(forward, 6).addScaledVector(right, -1.5 * side);
      to.y = head.y + 0.1;
      const via = head.clone().addScaledVector(right, 1.0 * side);
      via.y = head.y + 0.35;
      const panner = audio.bird(from);
      active.bird = { start: t, curve: new THREE.QuadraticBezierCurve3(from, via, to), panner };
      bird.visible = true;
    } else if (type === 'bolt') {
      const topY = layout.plankThickness + 0.012;
      const x = (layout.beamWidth / 2) * side;
      const start = new THREE.Vector3(x, topY, head.z - 0.3);
      const fallS = Math.sqrt((2 * (layout.altitude + topY)) / GRAVITY);
      audio.boltDrop({ x: start.x, y: start.y, z: start.z }, fallS + layout.altitude / 343);
      active.bolt = { start: t, origin: start, side, floorY: -layout.altitude };
      bolt.position.copy(start);
      bolt.visible = true;
    }
  }

  function updateEffects(t) {
    if (active.gust) {
      const s = (t - active.gust.start) / GUST_S;
      if (s >= 1) {
        dust.visible = false;
        delete active.gust;
      } else {
        // La polvere attraversa il campo visivo nella direzione del vento.
        dust.position.copy(active.gust.center).addScaledVector(active.gust.right, active.gust.side * (4 - 8 * s));
        dust.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), active.gust.right);
        dust.material.opacity = 0.85 * Math.sin(Math.PI * s);
      }
    }
    if (active.creak) {
      const s = t - active.creak.start;
      let offset = 0;
      if (s < CREAK_CLANG_S) offset = 0.0015 * Math.sin(2 * Math.PI * 9 * s) * Math.sin((Math.PI * s) / CREAK_CLANG_S);
      else offset = 0.007 * Math.exp(-(s - CREAK_CLANG_S) / 0.22) * Math.sin(2 * Math.PI * 17 * (s - CREAK_CLANG_S));
      world.setBeamOffset(offset);
      if (s > CREAK_CLANG_S + 1) {
        world.setBeamOffset(0);
        delete active.creak;
      }
    }
    if (active.bird) {
      const s = (t - active.bird.start) / BIRD_S;
      if (s >= 1) {
        bird.visible = false;
        delete active.bird;
      } else {
        const p = active.bird.curve.getPointAt(s);
        bird.position.copy(p);
        bird.lookAt(active.bird.curve.getPointAt(Math.min(1, s + 0.02)));
        const flap = Math.sin(2 * Math.PI * 7 * (t - active.bird.start)) * 0.7;
        wings[0].rotation.z = flap;
        wings[1].rotation.z = -flap;
        audio.moveSource(active.bird.panner, p);
      }
    }
    if (active.bolt) {
      const s = t - active.bolt.start;
      // Scivola fuori dal bordo e cade, ruotando.
      bolt.position.set(
        active.bolt.origin.x + active.bolt.side * 0.25 * Math.min(s, 0.4),
        active.bolt.origin.y - (s > 0.15 ? 0.5 * GRAVITY * (s - 0.15) ** 2 : 0),
        active.bolt.origin.z,
      );
      bolt.rotation.set(s * 9, 0, s * 6);
      if (bolt.position.y < active.bolt.floorY) {
        bolt.visible = false;
        delete active.bolt;
      }
    }
  }

  function clearEffects() {
    for (const key of Object.keys(active)) delete active[key];
    bird.visible = dust.visible = bolt.visible = false;
    world.setBeamOffset(0);
  }

  return {
    // Avvia la programmazione: il primo disturbo arriva dopo almeno 3 s.
    start(nextLevel, t) {
      level = DISTURBANCE_LEVELS[nextLevel] ? nextLevel : 'off';
      events = [];
      const gap = DISTURBANCE_LEVELS[level].gapS;
      nextAt = gap ? t + Math.max(3, between(gap) * 0.6) : Infinity;
    },
    stop() {
      nextAt = Infinity;
      clearEffects();
    },
    // head/forward in coordinate trave; layout = world.layout.
    update(t, head, forward, layout) {
      const def = DISTURBANCE_LEVELS[level];
      if (t >= nextAt && def.types.length) {
        // Mai due volte di fila lo stesso disturbo, se possibile.
        const last = events.at(-1)?.type;
        const choices = def.types.filter(type => type !== last && !active[type]);
        const type = (choices.length ? choices : def.types)[Math.floor(Math.random() * (choices.length || def.types.length))];
        trigger(type, t, head, forward, layout);
        nextAt = t + between(def.gapS);
      }
      updateEffects(t);
    },
    get events() { return events; },
  };
}
