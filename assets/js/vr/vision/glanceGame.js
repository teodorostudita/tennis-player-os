// VR Lab · Colpo d'occhio — scena dell'esercizio (vedi glanceDrill.js e visionTrainer.js).
import * as THREE from 'three';
import { DISTANCE_M, GAPS, GLANCE_DRILL_KEY, createGlanceSeries, ringDiameterM } from './glanceDrill.js?v=1.3.36';
import { MUTED } from './visionTrainer.js?v=1.3.36';

const DEG = Math.PI / 180;
const BALL = 0xd9e64a;
const RIGHT = 0x2ee86a;
const WRONG = 0xff5a6a;

const dps = value => (value == null ? '—' : `${Math.round(value)}°/s`);

function createView(ctx) {
  // C di Landolt: spessore e apertura pari a un quinto del diametro (qui diametro = 1).
  const half = Math.asin(0.1 / 0.4);
  const ball = new THREE.Group();
  const disc = new THREE.Mesh(new THREE.CircleGeometry(0.72, 48), new THREE.MeshBasicMaterial({ color: BALL, fog: false }));
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.3, 0.5, 64, 1, half, Math.PI * 2 - 2 * half),
    new THREE.MeshBasicMaterial({ color: 0x06121c, fog: false }),
  );
  ring.position.z = 0.02;
  ball.add(disc, ring);
  ctx.scene.add(ball);

  // Punto da guardare mentre si aspetta la palla.
  const fixation = new THREE.Mesh(new THREE.RingGeometry(0.018, 0.03, 32), new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false }));
  ctx.scene.add(fixation);

  const eye = new THREE.Vector3();
  function place(object, azimuthDeg, elevationDeg) {
    const az = azimuthDeg * DEG;
    const el = elevationDeg * DEG;
    object.position.set(
      eye.x + DISTANCE_M * Math.sin(az) * Math.cos(el),
      eye.y + DISTANCE_M * Math.sin(el),
      eye.z - DISTANCE_M * Math.cos(az) * Math.cos(el),
    );
    object.lookAt(eye);
  }

  return {
    direction: key => ctx.series.answer(key),
    onEvent(event) {
      if (event.type === 'ok') ctx.audio.ok();
      else if (event.type === 'wrong') ctx.audio.wrong();
    },
    sync(frame) {
      const { series } = ctx;
      // La palla attraversa il campo visivo rispetto agli occhi, dove sono adesso.
      ctx.eye(eye);
      fixation.visible = frame.state === 'wait';
      if (fixation.visible) place(fixation, 0, 0);
      ball.visible = Boolean(frame.direction) || frame.state === 'feedback';
      if (!ball.visible) return;
      const at = frame.direction || { azimuthDeg: 0, elevationDeg: 0 };
      ball.scale.setScalar(ringDiameterM(series.settings.size) * (frame.state === 'feedback' ? 1.6 : 1));
      place(ball, at.azimuthDeg, at.elevationDeg);
      ring.rotation.z = GAPS[series.gap].angleDeg * DEG;
      disc.material.color.setHex(frame.state !== 'feedback' ? BALL : series.last?.ok ? RIGHT : WRONG);
    },
    panel(state, vr) {
      const { series } = ctx;
      if (state === 'idle') {
        return [
          { text: 'Colpo d’occhio', size: 1.3, weight: 800 },
          { text: 'Segui la palla: da che parte è aperto l’anello?', size: 0.62, color: MUTED },
          { text: vr ? 'Rispondi con la levetta di un controller' : 'Rispondi con le frecce della tastiera', size: 0.62, color: MUTED },
        ];
      }
      if (state === 'summary') {
        const s = series.summary;
        return [
          { text: s.interrupted ? 'Serie interrotta' : 'Velocità letta', size: 0.7, weight: 700, color: MUTED },
          { text: dps(s.thresholdDps), size: 1.4, weight: 800 },
          { text: `Risposte giuste ${Math.round(s.accuracyPct)}% · più veloce letta ${dps(s.bestSpeedDps)}`, size: 0.58, color: MUTED },
        ];
      }
      // Niente che cambi a ogni palla in vista tranne il conteggio: lo sguardo resta al centro.
      const n = Math.min(series.trialCount, series.trials.length + (state === 'feedback' ? 0 : 1));
      return [
        { text: `Palla ${n} di ${series.trialCount}`, size: 1.1, weight: 800 },
        { text: vr ? 'Levetta verso l’apertura' : 'Freccia verso l’apertura', size: 0.7, color: '#7fe9ff', weight: 700 },
      ];
    },
  };
}

export const GLANCE_GAME = {
  drillKey: GLANCE_DRILL_KEY,
  // Il dettaglio va disegnato nitido su tutta la lente.
  foveation: 0,
  resolutionScale: 1.3,
  createSeries: settings => createGlanceSeries({ settings }),
  createView,
};
