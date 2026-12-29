// VR Lab · Colpo d'occhio — acuità visiva dinamica.
// Funzioni pure (nessuna dipendenza da three), verificabili con Node.
//
// Una palla attraversa il campo visivo; sopra c'è un anello con un'apertura (C di
// Landolt) in alto, in basso, a sinistra o a destra. L'atleta la segue con gli
// occhi e indica da che parte è aperto l'anello. Due risposte giuste di fila =
// più veloce, un errore = più lenta.
//
// Risultato: la velocità angolare (gradi al secondo) a cui l'atleta legge ancora
// l'apertura circa 7 volte su 10. La dimensione resta fissa nella serie, perché il
// visore non ha la risoluzione per misurare l'acuità con anelli sempre più piccoli.

import { between, median, r1, roundOrNull } from '../neuro/targetEngine.js?v=1.3.37';
import { createStaircase } from './staircase.js?v=1.3.37';

export const GLANCE_DRILL_KEY = 'vision_glance';
export const GLANCE_DRILL_VERSION = 1;

export const DISTANCE_M = 4;
export const SPAN_DEG = 44; // tratto percorso dalla palla

// Apertura dell'anello in primi d'arco; l'anello è largo cinque volte l'apertura.
export const SIZES = Object.freeze({
  large: { label: 'Grande', gapArcmin: 30 },
  medium: { label: 'Medio', gapArcmin: 20 },
  small: { label: 'Piccolo', gapArcmin: 12 },
});
export const PATHS = Object.freeze({
  horizontal: { label: 'Orizzontali (destra e sinistra)' },
  any: { label: 'Tutte le direzioni' },
});
export const TRIALS = Object.freeze({
  short: { label: '24 palle (circa 1 minuto e mezzo)', count: 24 },
  full: { label: '40 palle (circa 2 minuti e mezzo)', count: 40 },
});
export const GAPS = Object.freeze({
  right: { label: 'destra', angleDeg: 0 },
  up: { label: 'alto', angleDeg: 90 },
  left: { label: 'sinistra', angleDeg: 180 },
  down: { label: 'basso', angleDeg: 270 },
});

const SPEED = { start: 35, min: 12, max: 300, up: 2 };
const WAIT_S = [0.7, 1.5];
const ANSWER_S = 2.5; // tempo per rispondere dopo la scomparsa
export const FEEDBACK_S = 0.7;
const MAX_GAP_S = 0.25;
const MIN_TRIALS = 6;
const DEG = Math.PI / 180;

export function normalizeGlanceSettings(raw = {}) {
  return {
    size: SIZES[raw.size] ? raw.size : 'medium',
    paths: PATHS[raw.paths] ? raw.paths : 'horizontal',
    trials: TRIALS[raw.trials] ? raw.trials : 'short',
  };
}

// Diametro dell'anello (m) alla distanza di lavoro.
export function ringDiameterM(size) {
  const gapDeg = (SIZES[size] || SIZES.medium).gapArcmin / 60;
  return 2 * DISTANCE_M * Math.tan((gapDeg * 5 * DEG) / 2);
}

export function createFlight(settings, speedDps, rng = Math.random) {
  const heading = settings.paths === 'any'
    ? Math.floor(rng() * 8) * 45
    : (rng() < 0.5 ? 0 : 180) + between(rng, [-12, 12]);
  return {
    headingDeg: r1((heading + 360) % 360), // 0 = verso destra, 90 = verso l'alto
    offsetDeg: r1(between(rng, [-5, 5])),
    speedDps,
    durationS: SPAN_DEG / speedDps,
  };
}

// Direzione della palla vista dagli occhi, t secondi dopo la comparsa.
export function flightDirection(flight, t) {
  const s = -SPAN_DEG / 2 + flight.speedDps * t;
  const h = flight.headingDeg * DEG;
  return {
    azimuthDeg: s * Math.cos(h) - flight.offsetDeg * Math.sin(h),
    elevationDeg: s * Math.sin(h) + flight.offsetDeg * Math.cos(h),
  };
}

export function createGlanceSeries({ settings, rng = Math.random }) {
  const trialCount = (TRIALS[settings.trials] || TRIALS.short).count;
  const gapKeys = Object.keys(GAPS);

  let state = 'idle'; // idle → wait → flight → answer → feedback → … → summary
  let clock = 0;
  let prevNow = null;
  let phaseAt = 0;
  let waitS = 1;
  let flight = null;
  let flightAt = 0;
  let gap = 'right';
  let last = null;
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

  function newTrial() {
    gap = gapKeys[Math.floor(rng() * gapKeys.length)];
    flight = createFlight(settings, stairs.level, rng);
    waitS = between(rng, WAIT_S);
    setState('wait');
  }

  function start(now) {
    clock = 0;
    prevNow = now;
    trials = [];
    last = null;
    summary = null;
    queue = [];
    stairs = createStaircase(SPEED);
    startedAt = new Date().toISOString();
    newTrial();
  }

  function close(given) {
    const ok = given === gap;
    last = {
      index: trials.length + 1,
      gap,
      answer: given,
      ok,
      speedDps: r1(flight.speedDps),
      headingDeg: flight.headingDeg,
      exposureMs: Math.round(flight.durationS * 1000),
      responseMs: given ? Math.round((clock - flightAt) * 1000) : null,
    };
    trials.push(last);
    stairs.record(ok);
    setState('feedback');
    queue.push({ type: ok ? 'ok' : 'wrong' });
  }

  // Si può rispondere già mentre la palla è in volo.
  function answer(given) {
    if ((state !== 'flight' && state !== 'answer') || !GAPS[given]) return false;
    close(given);
    return true;
  }

  function finish(interrupted) {
    const pct = list => (list.length ? r1((100 * list.filter(t => t.ok).length) / list.length) : null);
    const across = sign => trials.filter(t => Math.sign(Math.round(Math.cos(t.headingDeg * DEG) * 100)) === sign);
    const good = trials.filter(t => t.ok);
    summary = {
      trialCount: trials.length,
      thresholdDps: r1(stairs.threshold()),
      bestSpeedDps: good.length ? Math.max(...good.map(t => t.speedDps)) : null,
      accuracyPct: pct(trials),
      noAnswer: trials.filter(t => !t.answer).length,
      medianResponseMs: roundOrNull(median(good.map(t => t.responseMs))),
      toRightPct: pct(across(1)),
      toLeftPct: pct(across(-1)),
      horizontalGapPct: pct(trials.filter(t => t.gap === 'left' || t.gap === 'right')),
      verticalGapPct: pct(trials.filter(t => t.gap === 'up' || t.gap === 'down')),
      plannedTrialCount: trialCount,
      interrupted,
    };
    state = 'summary';
    queue.push({ type: 'completed' });
    return {
      type: 'completed',
      session: {
        drillKey: GLANCE_DRILL_KEY,
        startedAt,
        completedAt: new Date().toISOString(),
        settings: {
          ...settings,
          drillVersion: GLANCE_DRILL_VERSION,
          trialCount,
          gapArcmin: SIZES[settings.size].gapArcmin,
          spanDeg: SPAN_DEG,
        },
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
    if (state === 'wait' && elapsed >= waitS) {
      setState('flight');
      flightAt = clock;
    } else if (state === 'flight' && elapsed >= flight.durationS) {
      setState('answer');
    } else if (state === 'answer' && elapsed >= ANSWER_S) {
      close(null);
    } else if (state === 'feedback' && elapsed >= FEEDBACK_S) {
      if (trials.length >= trialCount) completed = finish(false);
      else newTrial();
    }
    const events = queue;
    queue = [];
    return {
      state,
      events,
      completed,
      direction: state === 'flight' ? flightDirection(flight, clock - flightAt) : null,
    };
  }

  return {
    start,
    update,
    answer,
    interrupt,
    trialCount,
    settings,
    get state() { return state; },
    get gap() { return gap; },
    get last() { return last; },
    get trials() { return trials; },
    get speed() { return stairs.level; },
    get summary() { return summary; },
  };
}
