// VR Lab · Altezza — esercizi da fare in equilibrio sulla trave, sotto disturbo.
//
//   bigG       «Bersagli rapidi»: un bersaglio alla volta, toccalo il prima possibile.
//   rale       «Mano giusta»: giallo con la sinistra, viola con la destra.
//   minefield  «Campo minato»: più cubi insieme passano dal verde al rosso,
//              disinnescali tutti prima che esplodano.
// I bersagli compaiono a portata di braccio (40–60 cm dalla testa, ±70° rispetto
// allo sguardo di partenza, mai sotto i fianchi): non serve sporgersi né
// accovacciarsi, quindi le pause di sicurezza restano valide.
// Il tocco è la punta del controller (sfera gialla) dentro il bersaglio.
import * as THREE from 'three';
import { disturbanceFor, summarizeDrill, swayStats } from './drillStats.js?v=1.3.21';
import { DRILLS } from './drillCatalog.js?v=1.3.21';

export { DRILLS, HEIGHT_DRILL_KEY } from './drillCatalog.js?v=1.3.21';

const COUNTDOWN_S = 3;
const TARGET_TIMEOUT_S = 2.0;
const GAP_S = [0.5, 1.1];
const SPHERE_RADIUS = 0.055;
const CUBE_SIZE = 0.11;
const HIT_RADIUS = 0.11;
const FUSE_S = 3.5;
const MAX_MINES = 6;
const SPAWN_MINE_S = [1.3, 0.75]; // intervallo all'inizio e alla fine
const SWAY_STEP_S = 0.1;
const POOL = 6;

const COLORS = {
  any: 0x30c5ff,
  left: 0xffd23f,
  right: 0xa25cff,
  safe: new THREE.Color(0x3ecf5a),
  warn: new THREE.Color(0xffc53d),
  danger: new THREE.Color(0xe5322d),
};

function between([min, max]) {
  return min + Math.random() * (max - min);
}

export function createDrillRunner({ parent, audio, disturbances }) {
  const sphere = new THREE.SphereGeometry(SPHERE_RADIUS, 16, 12);
  const cube = new THREE.BoxGeometry(CUBE_SIZE, CUBE_SIZE, CUBE_SIZE);
  const pool = Array.from({ length: POOL }, () => {
    const mesh = new THREE.Mesh(sphere, new THREE.MeshBasicMaterial({ color: COLORS.any, fog: false }));
    mesh.visible = false;
    parent.add(mesh);
    return mesh;
  });

  let state = 'idle';
  let run = null;

  const right = new THREE.Vector3();
  const tmp = new THREE.Vector3();

  function now(t) {
    return t - run.startT;
  }

  function freeMesh() {
    return pool.find(mesh => !mesh.visible);
  }

  // Posizione casuale a portata di braccio, lontana dai bersagli già visibili.
  function placeTarget() {
    const { head, forward, eyeHeight, seated } = run.anchor;
    right.set(-forward.z, 0, forward.x).normalize();
    const minY = seated ? Math.max(0.75, eyeHeight - 0.4) : Math.max(0.85, eyeHeight - 0.65);
    const maxY = eyeHeight + 0.05;
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const angle = THREE.MathUtils.degToRad(between([-70, 70]));
      const radius = between([0.4, 0.6]);
      tmp.copy(head)
        .addScaledVector(forward, radius * Math.cos(angle))
        .addScaledVector(right, radius * Math.sin(angle));
      tmp.y = between([minY, maxY]);
      const crowded = run.live.some(target => target.mesh.position.distanceTo(tmp) < 0.25)
        || (run.lastPos && run.lastPos.distanceTo(tmp) < 0.25);
      if (!crowded) break;
    }
    run.lastPos = tmp.clone();
    return tmp.clone();
  }

  function spawn(t) {
    const mesh = freeMesh();
    if (!mesh) return;
    const kind = run.kind;
    const position = placeTarget();
    const target = { mesh, appearS: now(t), index: run.spawned };
    mesh.position.copy(position);
    mesh.scale.setScalar(1);
    if (kind === 'minefield') {
      mesh.geometry = cube;
      mesh.rotation.set(0.3, Math.random() * Math.PI, 0);
      mesh.material.color.copy(COLORS.safe);
    } else {
      mesh.geometry = sphere;
      target.expectedHand = kind === 'rale' ? (Math.random() < 0.5 ? 'left' : 'right') : null;
      mesh.material.color.setHex(target.expectedHand ? COLORS[target.expectedHand] : COLORS.any);
    }
    mesh.visible = true;
    run.live.push(target);
    run.spawned += 1;
  }

  function resolve(target, outcome, t, hand = '') {
    const resolvedS = now(t);
    const head = run.anchor.head;
    run.trials.push({
      index: target.index,
      outcome,
      appearS: Math.round(target.appearS * 1000) / 1000,
      rtMs: outcome === 'miss' || outcome === 'exploded' ? null : Math.round((resolvedS - target.appearS) * 1000),
      hand: hand || null,
      expectedHand: target.expectedHand || null,
      // Posizione rispetto alla testa di partenza (cm).
      offsetCm: {
        x: Math.round((target.mesh.position.x - head.x) * 100),
        y: Math.round((target.mesh.position.y - head.y) * 100),
        z: Math.round((target.mesh.position.z - head.z) * 100),
      },
      disturbance: disturbanceFor(run.events(), target.appearS, resolvedS),
    });
    target.mesh.visible = false;
    run.live = run.live.filter(item => item !== target);
    if (outcome === 'hit' || outcome === 'defused') audio.hit();
    else if (outcome === 'wrong') audio.wrong();
    else if (outcome === 'exploded') audio.explode(target.mesh.position);
    else audio.miss();
    // Bersagli singoli: pausa casuale prima del successivo (i cubi hanno il loro ritmo).
    if (run.kind !== 'minefield') run.nextSpawnS = resolvedS + between(GAP_S);
  }

  function touch(target, hand, t) {
    if (run.kind === 'rale' && hand && target.expectedHand !== hand) resolve(target, 'wrong', t, hand);
    else resolve(target, run.kind === 'minefield' ? 'defused' : 'hit', t, hand);
  }

  function finish(t, completedAt = new Date()) {
    disturbances.stop();
    for (const target of run.live) target.mesh.visible = false;
    const durationS = Math.round(now(t) * 10) / 10;
    const events = run.events().map(e => ({ type: e.type, t: Math.round(e.t * 100) / 100 }));
    const trials = [...run.trials].sort((a, b) => a.index - b.index);
    const sway = swayStats(run.sway, { beamWidthM: run.anchor.seated ? null : run.anchor.beamWidthM });
    state = 'done';
    return {
      kind: run.kind,
      startedAt: run.startedAt.toISOString(),
      completedAt: completedAt.toISOString(),
      trials,
      disturbanceEvents: events,
      summary: summarizeDrill(run.kind, trials, { events, sway, durationS }),
    };
  }

  return {
    get state() { return state; },
    get kind() { return run?.kind || null; },
    // Secondi rimanenti del conto alla rovescia (per il pannello).
    countdownLeft(t) {
      return state === 'countdown' ? Math.max(0, Math.ceil(run.goT - t)) : 0;
    },
    // anchor: { head: Vector3, forward: Vector3 orizzontale, eyeHeight, seated, beamWidthM }
    start({ kind, t, anchor, disturbanceLevel }) {
      run = {
        kind,
        anchor: { ...anchor, head: anchor.head.clone(), forward: anchor.forward.clone().setY(0).normalize() },
        disturbanceLevel,
        goT: t + COUNTDOWN_S,
        startT: t + COUNTDOWN_S,
        lastTick: Math.ceil(COUNTDOWN_S),
        startedAt: null,
        trials: [],
        live: [],
        spawned: 0,
        nextSpawnS: 0.6,
        lastPos: null,
        sway: [],
        nextSwayS: 0,
        // Istanti dei disturbi relativi all'inizio dell'esercizio.
        events: () => disturbances.events.map(e => ({ type: e.type, t: e.t - run.startT })),
      };
      state = 'countdown';
      audio.tick();
    },
    abort() {
      if (!run) return;
      disturbances.stop();
      for (const mesh of pool) mesh.visible = false;
      state = 'idle';
      run = null;
    },
    reset() {
      this.abort();
    },
    // tips: [{ position: Vector3, hand }]; head/forward in coordinate trave.
    // Restituisce il risultato quando l'esercizio finisce, altrimenti null.
    update(t, { tips, head, forward, layout }) {
      if (!run) return null;
      if (state === 'countdown') {
        const left = Math.ceil(run.goT - t);
        if (left < run.lastTick && left > 0) {
          run.lastTick = left;
          audio.tick();
        }
        if (t >= run.goT) {
          state = 'running';
          run.startedAt = new Date();
          audio.go();
          disturbances.start(run.disturbanceLevel, t);
        }
        return null;
      }
      if (state !== 'running') return null;
      const s = now(t);
      disturbances.update(t, head, forward, layout);

      if (s >= run.nextSwayS) {
        run.sway.push({ x: head.x, z: head.z });
        run.nextSwayS = s + SWAY_STEP_S;
      }

      // Tocchi.
      for (const tip of tips) {
        for (const target of [...run.live]) {
          if (tip.position.distanceTo(target.mesh.position) < HIT_RADIUS) touch(target, tip.hand, t);
        }
      }

      // Scadenze e colore dei cubi.
      for (const target of [...run.live]) {
        const age = s - target.appearS;
        if (run.kind === 'minefield') {
          const k = Math.min(1, age / FUSE_S);
          const color = target.mesh.material.color;
          if (k < 0.6) color.copy(COLORS.safe).lerp(COLORS.warn, k / 0.6);
          else color.copy(COLORS.warn).lerp(COLORS.danger, (k - 0.6) / 0.4);
          target.mesh.scale.setScalar(1 + (k > 0.75 ? 0.12 * Math.sin(age * 30) : 0));
          if (age >= FUSE_S) resolve(target, 'exploded', t);
        } else if (age >= TARGET_TIMEOUT_S) {
          resolve(target, 'miss', t);
        }
      }

      // Nuovi bersagli.
      if (run.kind === 'minefield') {
        const duration = DRILLS.minefield.durationS;
        if (s < duration && run.live.length < MAX_MINES && s >= run.nextSpawnS) {
          spawn(t);
          const k = Math.min(1, s / duration);
          run.nextSpawnS = s + SPAWN_MINE_S[0] + (SPAWN_MINE_S[1] - SPAWN_MINE_S[0]) * k;
        }
        if (s >= duration && !run.live.length) return finish(t);
      } else {
        const count = DRILLS[run.kind].count;
        if (run.spawned < count && !run.live.length && s >= run.nextSpawnS) spawn(t);
        if (run.spawned >= count && !run.live.length) return finish(t);
      }
      return null;
    },
    // Anteprima desktop: clic su un bersaglio (raycaster già impostato).
    pointerHit(raycaster, hand, t) {
      if (state !== 'running') return;
      const meshes = run.live.map(target => target.mesh);
      const hit = raycaster.intersectObjects(meshes, false)[0];
      const target = hit && run.live.find(item => item.mesh === hit.object);
      if (target) touch(target, hand, t);
    },
  };
}
