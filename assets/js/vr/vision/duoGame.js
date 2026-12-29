// VR Lab · Due occhi — scena dell'esercizio (vedi duoDrill.js e visionTrainer.js).
// Three.js disegna il livello 1 solo per l'occhio sinistro e il livello 2 solo per il
// destro; tutto il resto (livello 0) lo vedono entrambi e tiene uniti i due occhi.
import * as THREE from 'three';
import { DUO_DRILL_KEY, FIELD, RACKET, createDuoSeries } from './duoDrill.js?v=1.3.37';
import { MUTED } from './visionTrainer.js?v=1.3.37';

const EYE_LAYER = { left: 1, right: 2 };
// Luminanze lineari: il contrasto è lo scarto dal grigio di fondo.
const BACKGROUND = 0.16;
const BRIGHT = 0.85;

const otherEye = eye => (eye === 'left' ? 'right' : 'left');
const eyeName = eye => (eye === 'left' ? 'sinistro' : 'destro');
const pct = value => (value == null ? '—' : `${Math.round(value)}%`);

function flat(luminance) {
  const material = new THREE.MeshBasicMaterial({ fog: false });
  material.color.setRGB(luminance, luminance, luminance);
  return material;
}

function createView(ctx) {
  const board = new THREE.Group();
  ctx.scene.add(board);
  const back = new THREE.Mesh(new THREE.PlaneGeometry(FIELD.width, FIELD.height), flat(BACKGROUND));
  back.position.z = -0.01;
  board.add(back);
  // Cornice a scacchi visibile ai due occhi: aiuta a tenerli allineati.
  const cell = 0.1;
  const cellGeometry = new THREE.PlaneGeometry(cell, cell);
  const light = flat(0.7);
  const dark = flat(0.02);
  const columns = Math.round(FIELD.width / cell) + 2;
  const rows = Math.round(FIELD.height / cell) + 2;
  for (let c = 0; c < columns; c += 1) {
    for (let r = 0; r < rows; r += 1) {
      if (c > 0 && c < columns - 1 && r > 0 && r < rows - 1) continue;
      const mesh = new THREE.Mesh(cellGeometry, (c + r) % 2 ? light : dark);
      mesh.position.set((c - (columns - 1) / 2) * cell, (r - (rows - 1) / 2) * cell, 0);
      board.add(mesh);
    }
  }
  const racket = new THREE.Mesh(new THREE.PlaneGeometry(RACKET.width, 0.05), flat(BRIGHT));
  racket.position.y = RACKET.y - 0.03;
  board.add(racket);

  const geometry = new THREE.CircleGeometry(1, 40);
  const pool = { weak: [], strong: [] };
  const materials = { weak: flat(BRIGHT), strong: flat(BRIGHT) };
  function ballMesh(eye, index) {
    if (!pool[eye][index]) {
      const mesh = new THREE.Mesh(geometry, materials[eye]);
      mesh.position.z = 0.005;
      board.add(mesh);
      pool[eye].push(mesh);
    }
    return pool[eye][index];
  }

  // Prova iniziale: croce per l'occhio debole, cerchio per l'altro.
  const cross = new THREE.Group();
  cross.add(
    new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.03), materials.weak),
    new THREE.Mesh(new THREE.PlaneGeometry(0.03, 0.16), materials.weak),
  );
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.16, 0.19, 48), materials.strong);
  board.add(cross, ring);

  const plane = new THREE.Plane();
  const normal = new THREE.Vector3(0, 0, 1);
  const point = new THREE.Vector3();

  return {
    direction(key) {
      if (key === 'up') return ctx.series.confirm(true);
      if (key === 'down') return ctx.series.confirm(false);
      return false;
    },
    onEvent(event) {
      if (event.type === 'play') ctx.audio.ok();
      else if (event.type === 'catch') ctx.audio.beep(880, 0.07, 0.09);
      else if (event.type === 'lost') ctx.audio.beep(220, 0.1, 0.09);
    },
    sync(frame, rays) {
      const { series } = ctx;
      const checking = frame.state === 'check';
      board.visible = checking || frame.state === 'play';
      board.position.set(0, ctx.eyeY, -FIELD.distance);
      cross.visible = checking;
      ring.visible = checking;
      racket.visible = frame.state === 'play';
      if (!board.visible) return;

      const { weakEye } = series.settings;
      const layers = { weak: EYE_LAYER[weakEye], strong: EYE_LAYER[otherEye(weakEye)] };
      const strongLuminance = BACKGROUND + (BRIGHT - BACKGROUND) * series.contrast;
      materials.strong.color.setRGB(strongLuminance, strongLuminance, strongLuminance);
      cross.children.forEach(mesh => mesh.layers.set(layers.weak));
      ring.layers.set(layers.strong);

      if (rays.length) {
        // Comanda la mano che ha premuto il grilletto per ultima, non quella a riposo.
        plane.setFromNormalAndCoplanarPoint(normal, board.position);
        if (rays[0].intersectPlane(plane, point)) series.moveRacket(point.x);
      }
      racket.position.x = series.racketX;

      for (const eye of ['weak', 'strong']) {
        const list = frame.state === 'play' ? series.balls.filter(b => b.eye === eye) : [];
        list.forEach((ball, i) => {
          const mesh = ballMesh(eye, i);
          mesh.layers.set(layers[eye]);
          mesh.scale.setScalar(series.radiusM);
          mesh.position.x = ball.x;
          mesh.position.y = ball.y;
        });
        pool[eye].forEach((mesh, i) => { mesh.visible = i < list.length; });
      }
    },
    panel(state, vr) {
      const { series } = ctx;
      if (state === 'idle') {
        const { weakEye } = series.settings;
        return [
          { text: 'Due occhi', size: 1.3, weight: 800 },
          { text: 'Prendi tutte le palle con la racchetta', size: 0.62, color: MUTED },
          {
            text: weakEye === 'unset' ? 'Prima scegli l’occhio debole nella pagina' : `Occhio debole: ${eyeName(weakEye)}`,
            size: 0.62, color: '#7fe9ff', weight: 700,
          },
        ];
      }
      if (state === 'check') {
        return [
          { text: 'Vedi la croce dentro il cerchio?', size: 1, weight: 800 },
          { text: vr ? 'Levetta su: sì · Levetta giù: no' : 'Freccia su: sì · Freccia giù: no', size: 0.75, color: '#7fe9ff', weight: 700 },
        ];
      }
      if (state === 'blocked') {
        return [
          { text: 'Meglio non iniziare', size: 1.1, weight: 800 },
          { text: 'Se la croce è fuori dal cerchio o vedi una sola figura,', size: 0.6, color: MUTED },
          { text: 'parlane con l’oculista o l’ortottista prima di riprovare', size: 0.6, color: MUTED },
        ];
      }
      if (state === 'summary') {
        const s = series.summary;
        return [
          { text: s.interrupted ? 'Serie interrotta' : 'Equilibrio tra i due occhi', size: 0.7, weight: 700, color: MUTED },
          { text: pct(s.balancePct), size: 1.4, weight: 800 },
          { text: `Palle prese: occhio debole ${pct(s.weakPct)} · altro occhio ${pct(s.strongPct)}`, size: 0.58, color: MUTED },
          { text: 'Se ora vedi doppio, fermati e avvisa lo specialista', size: 0.56, color: '#ffb36b', weight: 700 },
        ];
      }
      const seconds = Math.ceil(series.remainingS);
      return [
        { text: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`, size: 1.2, weight: 800 },
        { text: 'Vedi doppio o hai mal di testa? Fermati', size: 0.62, color: '#ffb36b', weight: 700 },
      ];
    },
  };
}

export const DUO_GAME = {
  drillKey: DUO_DRILL_KEY,
  foveation: 0,
  resolutionScale: 1.2,
  // Su schermo i due occhi vedono le stesse immagini: la serie non misura niente.
  vrOnly: true,
  pointingStates: ['play'],
  hidePointer: true,
  panelRise: 2.9,
  canStart: settings => (settings.weakEye === 'unset' ? 'Scegli l’occhio debole nella pagina.' : ''),
  createSeries: settings => createDuoSeries({ settings }),
  createView,
};
