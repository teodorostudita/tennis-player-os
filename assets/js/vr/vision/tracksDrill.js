// VR Lab · Tracce — seguire più palle insieme (multiple object tracking).
// Funzioni pure (nessuna dipendenza da three), verificabili con Node.
//
// Otto palle identiche davanti all'atleta: alcune si illuminano (mark), poi
// tornano uguali alle altre e tutte si muovono rimbalzando (move). Quando si
// fermano l'atleta indica quelle illuminate all'inizio (answer) e vede la
// soluzione (feedback). Tutte giuste = il giro dopo è più veloce, altrimenti più
// lento.
//
// Risultato: la velocità (m/s) a cui l'atleta riesce a seguirle circa metà delle volte.

import { between, r1, r3 } from '../neuro/targetEngine.js?v=1.3.37';
import { createStaircase } from './staircase.js?v=1.3.37';

export const TRACKS_DRILL_KEY = 'vision_tracks';
export const TRACKS_DRILL_VERSION = 1;

export const BALL_COUNT = 8;
export const BALL_RADIUS_M = 0.13;
// Volume in cui si muovono le palle (m), centrato all'altezza degli occhi.
export const BOX = Object.freeze({ width: 4, height: 2.2, depth: 1.8, distance: 4.2 });

export const TARGETS = Object.freeze({
  two: { label: '2 palle su 8', count: 2 },
  three: { label: '3 palle su 8', count: 3 },
  four: { label: '4 palle su 8', count: 4 },
});
export const ROUNDS = Object.freeze({
  short: { label: '8 giri (circa 2 minuti)', count: 8 },
  full: { label: '15 giri (circa 4 minuti)', count: 15 },
});

export const MARK_S = 2;
export const MOVE_S = 7;
export const FEEDBACK_S = 1.8;
const SPEED = { start: 0.8, min: 0.2, max: 5 };
const STEP_S = 1 / 240; // a 5 m/s la palla avanza di 2 cm per passo
const MAX_GAP_S = 0.25; // oltre (visore tolto, pagina sospesa) il tempo non conta
const MIN_TRIALS = 3; // sotto, la serie interrotta non si salva

export function normalizeTracksSettings(raw = {}) {
  return {
    targets: TARGETS[raw.targets] ? raw.targets : 'three',
    rounds: ROUNDS[raw.rounds] ? raw.rounds : 'short',
  };
}

const AXES = ['x', 'y', 'z'];
const HALF = {
  x: BOX.width / 2 - BALL_RADIUS_M,
  y: BOX.height / 2 - BALL_RADIUS_M,
  z: BOX.depth / 2 - BALL_RADIUS_M,
};

function randomDirection(rng) {
  const z = between(rng, [-1, 1]);
  const a = between(rng, [0, Math.PI * 2]);
  const r = Math.sqrt(1 - z * z);
  return { x: r * Math.cos(a), y: r * Math.sin(a), z };
}

// Posizioni di partenza ben separate, anche viste di fronte.
export function placeBalls(rng = Math.random) {
  const balls = [];
  let gap = BALL_RADIUS_M * 3.4;
  while (balls.length < BALL_COUNT) {
    let placed = false;
    for (let i = 0; i < 200 && !placed; i += 1) {
      const p = { x: between(rng, [-HALF.x, HALF.x]), y: between(rng, [-HALF.y, HALF.y]), z: between(rng, [-HALF.z, HALF.z]) };
      if (balls.every(b => Math.hypot(b.x - p.x, b.y - p.y) >= gap)) {
        const d = randomDirection(rng);
        balls.push({ id: balls.length, ...p, vx: d.x, vy: d.y, vz: d.z });
        placed = true;
      }
    }
    if (!placed) gap *= 0.9;
  }
  return balls;
}

// Un passo: rimbalzi sulle pareti e tra le palle, a velocità sempre costante.
export function stepBalls(balls, speed, dt) {
  for (const b of balls) {
    for (const axis of AXES) {
      const v = `v${axis}`;
      b[axis] += b[v] * speed * dt;
      if (Math.abs(b[axis]) > HALF[axis]) {
        b[v] = -Math.sign(b[axis]) * Math.abs(b[v]);
        b[axis] = Math.sign(b[axis]) * HALF[axis];
      }
    }
  }
  for (let i = 0; i < balls.length; i += 1) {
    for (let j = i + 1; j < balls.length; j += 1) {
      const a = balls[i];
      const b = balls[j];
      const n = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
      const d = Math.hypot(n.x, n.y, n.z);
      if (d >= 2 * BALL_RADIUS_M || d < 1e-9) continue;
      const closing = ((a.vx - b.vx) * n.x + (a.vy - b.vy) * n.y + (a.vz - b.vz) * n.z) / d;
      if (closing <= 0) continue;
      for (const axis of AXES) {
        a[`v${axis}`] -= (closing * n[axis]) / d;
        b[`v${axis}`] += (closing * n[axis]) / d;
      }
      for (const ball of [a, b]) {
        const length = Math.hypot(ball.vx, ball.vy, ball.vz);
        if (length < 1e-6) {
          // Urto che ferma del tutto la palla: riparte lontano dall'altra.
          const sign = ball === a ? -1 : 1;
          for (const axis of AXES) ball[`v${axis}`] = (sign * n[axis]) / d;
        } else {
          for (const axis of AXES) ball[`v${axis}`] /= length;
        }
      }
    }
  }
}

export function createTracksSeries({ settings, rng = Math.random }) {
  const targetCount = (TARGETS[settings.targets] || TARGETS.three).count;
  const roundCount = (ROUNDS[settings.rounds] || ROUNDS.short).count;

  let state = 'idle'; // idle → mark → move → answer → feedback → … → summary
  let clock = 0;
  let prevNow = null;
  let phaseAt = 0;
  let moved = 0; // passi di movimento già fatti nel giro
  let balls = placeBalls(rng);
  let targets = new Set();
  let picks = [];
  let trials = [];
  let stairs = createStaircase(SPEED);
  let summary = null;
  let startedAt = null;
  let queue = [];

  function setState(next) {
    state = next;
    phaseAt = clock;
    queue.push({ type: next });
  }

  function newRound() {
    balls = placeBalls(rng);
    const ids = balls.map(b => b.id);
    targets = new Set();
    while (targets.size < targetCount) targets.add(ids.splice(Math.floor(rng() * ids.length), 1)[0]);
    picks = [];
    moved = 0;
    setState('mark');
  }

  function start(now) {
    clock = 0;
    prevNow = now;
    trials = [];
    summary = null;
    queue = [];
    stairs = createStaircase(SPEED);
    startedAt = new Date().toISOString();
    newRound();
  }

  // Indica (o toglie) una palla; con l'ultima la risposta è data.
  function pick(id) {
    if (state !== 'answer' || !balls.some(b => b.id === id)) return false;
    if (picks.includes(id)) {
      picks = picks.filter(p => p !== id);
      queue.push({ type: 'unpick' });
      return true;
    }
    picks.push(id);
    queue.push({ type: 'pick' });
    if (picks.length === targetCount) {
      const correct = picks.filter(p => targets.has(p)).length;
      const ok = correct === targetCount;
      trials.push({
        index: trials.length + 1,
        speed: r3(stairs.level),
        correct,
        targets: targetCount,
        ok,
        answerS: r1(clock - phaseAt),
      });
      stairs.record(ok);
      setState('feedback');
      queue.push({ type: ok ? 'ok' : 'wrong' });
    }
    return true;
  }

  function finish(interrupted) {
    const good = trials.filter(t => t.ok);
    const found = trials.reduce((sum, t) => sum + t.correct, 0);
    summary = {
      trialCount: trials.length,
      thresholdMps: Math.round(stairs.threshold() * 100) / 100,
      bestSpeedMps: good.length ? Math.round(Math.max(...good.map(t => t.speed)) * 100) / 100 : null,
      perfectRounds: good.length,
      ballsPct: r1((100 * found) / (trials.length * targetCount)),
      targetCount,
      ballCount: BALL_COUNT,
      plannedTrialCount: roundCount,
      interrupted,
    };
    state = 'summary';
    queue.push({ type: 'completed' });
    return {
      type: 'completed',
      session: {
        drillKey: TRACKS_DRILL_KEY,
        startedAt,
        completedAt: new Date().toISOString(),
        settings: { ...settings, drillVersion: TRACKS_DRILL_VERSION, targetCount, roundCount, ballCount: BALL_COUNT, moveS: MOVE_S },
        summary,
        trials: [...trials],
      },
    };
  }

  function interrupt() {
    if (state === 'idle' || state === 'summary') return null;
    if (trials.length < MIN_TRIALS) {
      state = 'idle';
      return { type: 'cancelled' };
    }
    return finish(true);
  }

  function update(now) {
    const dt = prevNow == null ? 0 : now - prevNow;
    prevNow = now;
    if (dt > 0 && dt <= MAX_GAP_S) clock += dt;
    let completed = null;
    const elapsed = clock - phaseAt;
    if (state === 'mark' && elapsed >= MARK_S) {
      setState('move');
    } else if (state === 'move') {
      const due = Math.floor(Math.min(elapsed, MOVE_S) / STEP_S);
      for (; moved < due; moved += 1) stepBalls(balls, stairs.level, STEP_S);
      if (elapsed >= MOVE_S) setState('answer');
    } else if (state === 'feedback' && elapsed >= FEEDBACK_S) {
      if (trials.length >= roundCount) completed = finish(false);
      else newRound();
    }
    const events = queue;
    queue = [];
    return { state, events, completed };
  }

  return {
    start,
    update,
    pick,
    interrupt,
    targetCount,
    roundCount,
    get state() { return state; },
    get balls() { return balls; },
    get targets() { return targets; },
    get picks() { return picks; },
    get trials() { return trials; },
    get speed() { return stairs.level; },
    get summary() { return summary; },
  };
}
