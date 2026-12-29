// VR Lab · Tracce — scena dell'esercizio (vedi tracksDrill.js e visionTrainer.js).
import * as THREE from 'three';
import { BALL_COUNT, BALL_RADIUS_M, BOX, TRACKS_DRILL_KEY, createTracksSeries } from './tracksDrill.js?v=1.3.37';
import { MUTED } from './visionTrainer.js?v=1.3.37';

const COLORS = { base: 0xd9e64a, target: 0x35e6ff, picked: 0xffffff, right: 0x2ee86a, missed: 0xff9a1f, wrong: 0xff3048 };
const HIT_RADIUS_M = BALL_RADIUS_M * 1.6; // si punta da 4 m: zona un po' più grande della palla

const mps = value => (value == null ? '—' : `${value.toFixed(2).replace('.', ',')} m/s`);

function createView(ctx) {
  const box = new THREE.Group();
  ctx.scene.add(box);
  box.add(new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(BOX.width, BOX.height, BOX.depth)),
    new THREE.LineBasicMaterial({ color: 0x4ff0ff, transparent: true, opacity: 0.3 }),
  ));
  const geometry = new THREE.SphereGeometry(BALL_RADIUS_M, 32, 22);
  const ringGeometry = new THREE.TorusGeometry(BALL_RADIUS_M * 1.35, 0.012, 10, 48);
  const meshes = Array.from({ length: BALL_COUNT }, () => {
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: COLORS.base, roughness: 0.6 }));
    mesh.userData.ring = new THREE.Mesh(ringGeometry, new THREE.MeshBasicMaterial({ color: COLORS.picked }));
    mesh.add(mesh.userData.ring);
    box.add(mesh);
    return mesh;
  });
  const center = new THREE.Vector3();

  function ballOnRay(ray) {
    let best = null;
    for (const ball of ctx.series.balls) {
      center.set(ball.x, ball.y, ball.z).add(box.position);
      const along = center.clone().sub(ray.origin).dot(ray.direction);
      const distance = ray.distanceToPoint(center);
      // Tra due palle vicine vince quella col centro più vicino al raggio.
      if (along > 0 && distance <= HIT_RADIUS_M && (!best || distance < best.distance)) best = { id: ball.id, distance };
    }
    return best?.id ?? null;
  }

  function paint(mesh, color, ring) {
    mesh.material.color.setHex(color);
    mesh.material.emissive.setHex(color === COLORS.base ? 0x000000 : color);
    mesh.material.emissiveIntensity = 0.45;
    mesh.userData.ring.visible = ring != null;
    if (ring != null) mesh.userData.ring.material.color.setHex(ring);
  }

  return {
    trigger(ray) {
      const id = ballOnRay(ray);
      return id != null && ctx.series.pick(id);
    },
    onEvent(event) {
      if (event.type === 'mark') ctx.audio.beep(660);
      else if (event.type === 'move') ctx.audio.beep(880);
      else if (event.type === 'answer') ctx.audio.beep(523, 0.2);
      else if (event.type === 'pick') ctx.audio.beep(988, 0.06, 0.1);
      else if (event.type === 'unpick') ctx.audio.beep(440, 0.06, 0.1);
      else if (event.type === 'ok') ctx.audio.ok();
      else if (event.type === 'wrong') ctx.audio.wrong();
    },
    sync(frame, rays) {
      const { series } = ctx;
      box.visible = frame.state !== 'idle' && frame.state !== 'summary';
      box.position.set(0, ctx.eyeY, -BOX.distance);
      const hovered = new Set(rays.map(ballOnRay));
      series.balls.forEach((ball, i) => {
        const mesh = meshes[i];
        mesh.position.set(ball.x, ball.y, ball.z);
        const target = series.targets.has(ball.id);
        const picked = series.picks.includes(ball.id);
        if (frame.state === 'mark' && target) paint(mesh, COLORS.target, COLORS.target);
        else if (frame.state === 'answer') paint(mesh, picked ? COLORS.picked : COLORS.base, picked || hovered.has(ball.id) ? COLORS.picked : null);
        else if (frame.state === 'feedback' && target) paint(mesh, picked ? COLORS.right : COLORS.missed, picked ? COLORS.right : COLORS.missed);
        else if (frame.state === 'feedback' && picked) paint(mesh, COLORS.wrong, COLORS.wrong);
        else paint(mesh, COLORS.base, null);
      });
    },
    panel(state) {
      const { series } = ctx;
      if (state === 'idle') {
        return [
          { text: 'Tracce', size: 1.3, weight: 800 },
          { text: `Segui con lo sguardo le ${series.targetCount} palle che si illuminano`, size: 0.62, color: MUTED },
          { text: 'poi indicale quando tutte si fermano', size: 0.62, color: MUTED },
        ];
      }
      if (state === 'summary') {
        const s = series.summary;
        return [
          { text: s.interrupted ? 'Serie interrotta' : 'Velocità seguita', size: 0.7, weight: 700, color: MUTED },
          { text: mps(s.thresholdMps), size: 1.4, weight: 800 },
          { text: `Giri perfetti ${s.perfectRounds} su ${s.trialCount} · palle giuste ${Math.round(s.ballsPct)}%`, size: 0.58, color: MUTED },
        ];
      }
      const round = Math.min(series.roundCount, series.trials.length + (state === 'feedback' ? 0 : 1));
      const text = {
        mark: 'Memorizza le palle azzurre',
        move: 'Seguile tutte',
        answer: `Indica le ${series.targetCount} palle · ${series.picks.length} scelte`,
        feedback: series.trials.at(-1)?.ok ? 'Tutte giuste' : `${series.trials.at(-1)?.correct ?? 0} giuste su ${series.targetCount}`,
      }[state];
      return [
        { text, size: 1.1, weight: 800 },
        { text: `Giro ${round} di ${series.roundCount} · ${mps(state === 'feedback' ? series.trials.at(-1)?.speed : series.speed)}`, size: 0.75, color: '#7fe9ff', weight: 700 },
      ];
    },
  };
}

export const TRACKS_GAME = {
  drillKey: TRACKS_DRILL_KEY,
  pointingStates: ['answer'],
  createSeries: settings => createTracksSeries({ settings }),
  createView,
};
