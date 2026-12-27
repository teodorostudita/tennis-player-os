// VR Lab · Inseguimento — inseguimento continuo di un riferimento con la mano.
// Funzioni pure (nessuna dipendenza da three), verificabili con Node.
//
// Una sfera ferma davanti all'atleta aspetta: quando il controller ci resta
// dentro per HOLD_S la serie parte e quella mano è la mano della serie. Da lì la
// sfera si sposta di continuo, a portata di braccio, con cambi di direzione
// improvvisi e sempre più veloce. Il centro del controller deve restare dentro
// la sfera (verde = dentro, rossa = fuori).
//
// Risultato: % del tempo passato dentro la sfera. In più: distanza media dal
// centro (cm), ritardo della mano sulla traiettoria (ms), agganci persi, tempo
// per riprendere la sfera, contatto più lungo, % per zona.

import { between, mean, median, r1, r3, roundOrNull, sectorFor } from './targetEngine.js?v=1.3.33';

export const PURSUE_DRILL_KEY = 'neuro_pursue';
export const PURSUE_DRILL_VERSION = 1;

export const HOLD_S = 0.4;
const STEP_S = 1 / 120; // passo fisso: traiettoria e punteggio non dipendono dai fps
const MAX_GAP_S = 0.25; // oltre (visore tolto, pagina sospesa) il tempo non conta
const FLICKER_S = 0.1; // uscite più brevi non contano come aggancio perso
const SAMPLE_EVERY = 2; // campioni a 60 Hz per il calcolo del ritardo
const TURN_TAU_S = 0.09; // rapidità con cui la sfera cambia direzione
const LAG_RANGE = [-12, 36]; // campioni: da −200 a +600 ms

export const DURATIONS = Object.freeze({
  short: { label: '30 secondi', seconds: 30 },
  medium: { label: '60 secondi', seconds: 60 },
  full: { label: '90 secondi', seconds: 90 },
});
// Velocità media della sfera (m/s) all'inizio e alla fine della serie.
export const SPEEDS = Object.freeze({
  slow: { label: 'Lenta', from: 0.2, to: 0.4 },
  medium: { label: 'Media', from: 0.35, to: 0.65 },
  fast: { label: 'Veloce', from: 0.6, to: 1.1 },
});
export const SIZES = Object.freeze({
  large: { label: 'Grande (26 cm)', radiusM: 0.13 },
  medium: { label: 'Media (20 cm)', radiusM: 0.1 },
  small: { label: 'Piccola (14 cm)', radiusM: 0.07 },
});
export const FIELDS = Object.freeze({
  front: { label: 'Davanti (±45°)', azimuthDeg: 45 },
  wide: { label: 'Ampio (±90°, anche ai lati)', azimuthDeg: 90 },
});
const ELEVATION_DEG = [-35, 30];
const RADIUS_RANGE = [0.6, 0.95]; // frazione della portata

export function normalizePursueSettings(raw = {}) {
  return {
    duration: DURATIONS[raw.duration] ? raw.duration : 'short',
    speed: SPEEDS[raw.speed] ? raw.speed : 'medium',
    size: SIZES[raw.size] ? raw.size : 'medium',
    field: FIELDS[raw.field] ? raw.field : 'front',
  };
}

const DEG = Math.PI / 180;

function toPoint(body, { az, el, r }) {
  return {
    x: r * Math.sin(az) * Math.cos(el),
    y: body.shoulderY + r * Math.sin(el),
    z: -r * Math.cos(az) * Math.cos(el),
  };
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

// --- Traiettoria ------------------------------------------------------------------
// La sfera si muove in coordinate polari attorno alle spalle (azimut, elevazione,
// raggio): resta sempre a portata e non attraversa mai il corpo.

export function createPath(body, settings, rng = Math.random) {
  const field = (FIELDS[settings.field] || FIELDS.front).azimuthDeg * DEG;
  const speeds = SPEEDS[settings.speed] || SPEEDS.medium;
  const elevation = ELEVATION_DEG.map(v => v * DEG);
  const radius = RADIUS_RANGE.map(v => v * body.reachM);
  // Partenza all'altezza del petto: lontana dalle mani tese per la calibrazione.
  const pos = { az: 0, el: -28 * DEG, r: 0.8 * body.reachM };
  const vel = { a: 0, e: 0, r: 0 }; // m/s lungo le tre direzioni locali
  let goal = null;
  let pace = 1;

  const local = to => ({
    a: (to.az - pos.az) * pos.r * Math.cos(pos.el),
    e: (to.el - pos.el) * pos.r,
    r: to.r - pos.r,
  });

  function nextGoal() {
    let best = null;
    for (let i = 0; i < 30; i += 1) {
      const candidate = { az: between(rng, [-field, field]), el: between(rng, elevation), r: between(rng, radius) };
      const d = local(candidate);
      const length = Math.hypot(d.a, d.e, d.r);
      best = candidate;
      if (length >= 0.25 && length <= 0.75) break;
    }
    goal = best;
    pace = between(rng, [0.7, 1.3]);
  }

  function step(dt, progress) {
    if (!goal) nextGoal();
    let d = local(goal);
    let length = Math.hypot(d.a, d.e, d.r);
    if (length < 0.07) {
      nextGoal();
      d = local(goal);
      length = Math.hypot(d.a, d.e, d.r);
    }
    const speed = (speeds.from + (speeds.to - speeds.from) * Math.min(1, Math.max(0, progress))) * pace;
    const k = 1 - Math.exp(-dt / TURN_TAU_S);
    for (const axis of ['a', 'e', 'r']) vel[axis] += ((d[axis] / (length || 1)) * speed - vel[axis]) * k;
    pos.az = Math.min(field, Math.max(-field, pos.az + (vel.a * dt) / (pos.r * Math.cos(pos.el))));
    pos.el = Math.min(elevation[1], Math.max(elevation[0], pos.el + (vel.e * dt) / pos.r));
    pos.r = Math.min(radius[1], Math.max(radius[0], pos.r + vel.r * dt));
  }

  return {
    step,
    point: () => toPoint(body, pos),
    get azimuthDeg() { return pos.az / DEG; },
    get speed() { return Math.hypot(vel.a, vel.e, vel.r); },
  };
}

// --- Ritardo ----------------------------------------------------------------------
// Sfasamento che rende minima la distanza tra la mano e la posizione che la sfera
// aveva poco prima (positivo = mano in ritardo, negativo = in anticipo).
// samples: [{ target, hand | null }] a 60 Hz.

export function trackingLagMs(samples) {
  let best = null;
  for (let lag = LAG_RANGE[0]; lag <= LAG_RANGE[1]; lag += 1) {
    let sum = 0;
    let n = 0;
    for (let i = LAG_RANGE[1]; i < samples.length + LAG_RANGE[0]; i += 1) {
      const { hand } = samples[i];
      if (!hand) continue;
      sum += distance(hand, samples[i - lag].target) ** 2;
      n += 1;
    }
    if (n < 120) return null;
    if (!best || sum / n < best.error) best = { lag, error: sum / n };
  }
  // Mano ferma o altrove: il minimo sul bordo o molto distante non è un ritardo.
  if (!best || best.lag === LAG_RANGE[0] || best.lag === LAG_RANGE[1] || Math.sqrt(best.error) > 0.2) return null;
  return Math.round(best.lag * STEP_S * SAMPLE_EVERY * 1000);
}

// --- Serie ------------------------------------------------------------------------
//
// ready: sfera ferma, si aspetta che una mano ci resti dentro → play → summary.
// Ogni «prova» salvata è un secondo di inseguimento.

export function createPursueSeries({ settings, body, rng = Math.random }) {
  const durationS = (DURATIONS[settings.duration] || DURATIONS.short).seconds;
  const radiusM = (SIZES[settings.size] || SIZES.medium).radiusM;
  const totalSteps = Math.round(durationS / STEP_S);

  let state = 'idle';
  let startedAt = null;
  let summary = null;
  let trials = [];
  let path = createPath(body, settings, rng);
  let target = path.point();
  let prevHands = new Map();
  let prevNow = null;
  let hold = null; // { id, since }
  let handId = null;
  let handSide = '';
  let carry = 0;
  let steps = 0;
  let insideSteps = 0;
  let inside = false;
  let errors = [];
  let samples = [];
  let zones = {};
  let losses = 0;
  let lostAt = null;
  let recoveries = [];
  let contactFrom = 0;
  let longest = 0;
  let bucket = null;

  function start(now) {
    path = createPath(body, settings, rng);
    target = path.point();
    trials = [];
    summary = null;
    prevHands = new Map();
    prevNow = now;
    hold = null;
    handId = null;
    handSide = '';
    carry = 0;
    steps = 0;
    insideSteps = 0;
    inside = false;
    errors = [];
    samples = [];
    zones = { left: [0, 0], center: [0, 0], right: [0, 0] };
    losses = 0;
    lostAt = null;
    recoveries = [];
    contactFrom = 0;
    longest = 0;
    bucket = null;
    startedAt = new Date().toISOString();
    state = 'ready';
  }

  const percent = () => (steps ? (100 * insideSteps) / steps : 0);

  function closeBucket() {
    if (!bucket) return;
    trials.push({
      index: trials.length + 1,
      insidePct: r1((100 * bucket.inside) / bucket.steps),
      errorCm: bucket.errorN ? r1((100 * bucket.error) / bucket.errorN) : null,
      speed: r3(bucket.speed / bucket.steps),
      azimuthDeg: r1(bucket.azimuth / bucket.steps),
      durationS: r3(bucket.steps * STEP_S),
    });
    bucket = null;
  }

  function finish(interrupted) {
    closeBucket();
    if (inside) longest = Math.max(longest, steps - contactFrom);
    const zonePct = key => (zones[key][0] ? r1((100 * zones[key][1]) / zones[key][0]) : null);
    const third = Math.max(1, Math.floor(trials.length / 3));
    const partPct = list => (list.length ? r1(mean(list.map(t => t.insidePct))) : null);
    const meanErrorCm = errors.length ? r1(mean(errors) * 100) : null;
    summary = {
      trialCount: trials.length,
      score: r1(percent()),
      onTargetPct: r1(percent()),
      hand: handSide,
      durationS: r1(steps * STEP_S),
      plannedDurationS: durationS,
      interrupted,
      meanErrorCm,
      medianErrorCm: errors.length ? r1(median(errors) * 100) : null,
      lagMs: trackingLagMs(samples),
      losses,
      medianRecoveryMs: roundOrNull(median(recoveries.map(v => v * 1000))),
      longestContactS: r1(longest * STEP_S),
      leftPct: zonePct('left'),
      centerPct: zonePct('center'),
      rightPct: zonePct('right'),
      // Primo e ultimo terzo della serie: la velocità cresce.
      firstThirdPct: partPct(trials.slice(0, third)),
      lastThirdPct: partPct(trials.slice(-third)),
    };
    state = 'summary';
    return {
      type: 'completed',
      session: {
        drillKey: PURSUE_DRILL_KEY,
        startedAt,
        completedAt: new Date().toISOString(),
        settings: {
          ...settings,
          drillVersion: PURSUE_DRILL_VERSION,
          durationS,
          targetRadiusM: radiusM,
          body: { reachM: body.reachM, shoulderY: body.shoulderY, usedArms: Boolean(body.usedArms) },
        },
        summary,
        trials: [...trials],
      },
    };
  }

  // Meno di un secondo di inseguimento: serie annullata, niente da salvare.
  function interrupt() {
    if (state === 'idle' || state === 'summary') return null;
    if (state === 'ready' || steps * STEP_S < 1) {
      state = 'idle';
      return { type: 'cancelled' };
    }
    return finish(true);
  }

  // Un passo di inseguimento; hand è la posizione della mano in quell'istante (o null).
  function advance(hand, events) {
    path.step(STEP_S, steps / totalSteps);
    target = path.point();
    const d = hand ? distance(hand, target) : null;
    const now = d != null && d <= radiusM;
    if (now !== inside) {
      if (now) {
        const gap = lostAt == null ? Infinity : (steps - lostAt) * STEP_S;
        if (gap < FLICKER_S) {
          losses -= 1; // sfiorato il bordo: il contatto continua
        } else {
          if (lostAt != null) recoveries.push(gap);
          contactFrom = steps;
        }
        events.push({ type: 'enter' });
      } else {
        longest = Math.max(longest, steps - contactFrom);
        losses += 1;
        lostAt = steps;
        events.push({ type: 'leave' });
      }
      inside = now;
    }
    const zone = zones[sectorFor(path.azimuthDeg)];
    zone[0] += 1;
    bucket ||= { steps: 0, inside: 0, error: 0, errorN: 0, speed: 0, azimuth: 0 };
    bucket.steps += 1;
    bucket.speed += path.speed;
    bucket.azimuth += path.azimuthDeg;
    if (now) {
      insideSteps += 1;
      zone[1] += 1;
      bucket.inside += 1;
    }
    if (d != null) {
      bucket.error += d;
      bucket.errorN += 1;
    }
    if (steps % SAMPLE_EVERY === 0) {
      samples.push({ target, hand });
      if (d != null) errors.push(d);
    }
    steps += 1;
    if (steps % Math.round(1 / STEP_S) === 0) closeBucket();
  }

  // Avanza il tempo. hands: [{ id, hand: 'left'|'right', x, y, z }] in coordinate corpo.
  function update(now, hands = []) {
    const events = [];
    let completed = null;
    const dt = prevNow == null ? 0 : now - prevNow;

    if (state === 'ready') {
      const holding = hold && hands.find(h => h.id === hold.id && distance(h, target) <= radiusM);
      if (!holding) {
        const touching = hands.find(h => distance(h, target) <= radiusM);
        hold = touching ? { id: touching.id, since: now } : null;
      } else if (now - hold.since >= HOLD_S) {
        handId = holding.id;
        handSide = holding.hand;
        inside = true;
        carry = 0;
        state = 'play';
        events.push({ type: 'go', hand: handSide });
      }
    } else if (state === 'play' && dt > 0 && dt <= MAX_GAP_S) {
      const hand = hands.find(h => h.id === handId) || null;
      const from = prevHands.get(handId) || hand;
      carry += dt;
      const count = Math.floor(carry / STEP_S + 1e-9);
      carry = Math.max(0, carry - count * STEP_S);
      for (let i = 1; i <= count && steps < totalSteps; i += 1) {
        const k = i / count;
        advance(hand && {
          x: from.x + (hand.x - from.x) * k,
          y: from.y + (hand.y - from.y) * k,
          z: from.z + (hand.z - from.z) * k,
        }, events);
      }
      if (steps >= totalSteps) {
        completed = finish(false);
        events.push({ type: 'completed' });
      }
    }

    prevHands = new Map(hands.map(h => [h.id, { x: h.x, y: h.y, z: h.z }]));
    prevNow = now;
    return {
      state,
      events,
      completed,
      target: { ...target },
      inside: state === 'ready' ? Boolean(hold) : inside,
      handId,
      percent: percent(),
      remainingS: Math.max(0, durationS - steps * STEP_S),
    };
  }

  return {
    start,
    update,
    interrupt,
    radiusM,
    get state() { return state; },
    get trials() { return trials; },
    get summary() { return summary; },
    get target() { return { ...target }; },
    get azimuthDeg() { return path.azimuthDeg; },
    get percent() { return percent(); },
    get settings() { return settings; },
    get body() { return body; },
  };
}
