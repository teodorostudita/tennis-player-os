// VR Lab · Raggi — abbinamento di colori, scelta della mano e del lato giusto,
// con la regola (i colori delle mani) che cambia di continuo.
// Funzioni pure (nessuna dipendenza da three), verificabili con Node.
//
// Dal fondo arrivano dei tripodi che ruotano: una sfera al centro e tre bracci,
// ciascuno con una sfera in punta. Il centro ha lo stesso colore di UNO dei
// bracci: è il lato da afferrare, con la mano che ha quel colore. Gli altri due
// bracci hanno colori diversi, spesso quello dell'altra mano (esca).
// I tripodi arrivano a ondate: a ogni ondata cambiano i colori delle due mani.
//
// Dieci vite: ne costa una sia la presa sbagliata (altro braccio o altra mano)
// sia il tripode lasciato passare. Il ritmo cresce finché le vite finiscono.
// Risultato: numero di tripodi presi.

import { between, closestApproach, HAND_RADIUS_M, mean, median, r1, r3, roundOrNull } from './targetEngine.js?v=1.3.34';

export const SPOKES_DRILL_KEY = 'neuro_spokes';
export const SPOKES_DRILL_VERSION = 1;

export const BALL_RADIUS_M = 0.06;
export const ARM_M = 0.19;
export const LIVES = 10;
export const MAX_TRIPODS = 200; // limite delle prove per sessione nel database
export const READY_S = 1.5;
const RECOLOR_S = 0.9; // pausa col nuovo colore in mano prima della nuova ondata
const START_DISTANCE_M = 7;
const OVERSHOOT_M = 0.35;
const END_SPEED = 0.7; // velocità all'arrivo rispetto alla media del volo
const MAX_GAP_S = 0.25; // oltre (visore tolto, pagina sospesa) il tempo non scorre
const DECOY_CHANCE = 0.65; // un braccio ha il colore dell'altra mano

export const COLORS = Object.freeze({
  green: { label: 'verde', hex: 0x22e36a, css: '#22e36a' },
  red: { label: 'rosso', hex: 0xff2a36, css: '#ff2a36' },
  magenta: { label: 'viola', hex: 0xea3cff, css: '#ea3cff' },
  blue: { label: 'blu', hex: 0x2377ff, css: '#2377ff' },
  yellow: { label: 'giallo', hex: 0xffc21a, css: '#ffc21a' },
});
export const COLOR_KEYS = Object.keys(COLORS);

// Il livello di partenza fa cominciare la serie già avanti nel ritmo.
export const START_LEVELS = Object.freeze({
  base: { label: 'Base', offsetS: 0 },
  medium: { label: 'Medio', offsetS: 35 },
  advanced: { label: 'Avanzato', offsetS: 70 },
});
export const FIELDS = Object.freeze({
  front: { label: 'Davanti (±40°)', azimuthDeg: 40 },
  wide: { label: 'Ampio (±75°, anche ai lati)', azimuthDeg: 75 },
});

export function normalizeSpokesSettings(raw = {}) {
  return {
    start: START_LEVELS[raw.start] ? raw.start : 'base',
    field: FIELDS[raw.field] ? raw.field : 'front',
  };
}

const DEG = Math.PI / 180;
const pick = (list, rng) => list[Math.min(list.length - 1, Math.floor(rng() * list.length))];

// Ritmo dopo t secondi di gioco (compreso l'anticipo del livello di partenza).
export function paceAt(t) {
  return {
    interval: r3(Math.max(0.5, 1.7 * 0.5 ** (t / 60))), // s tra due tripodi dell'ondata
    flightS: r3(Math.max(0.9, 2.3 * 0.5 ** (t / 85))), // s dalla comparsa a portata di mano
    waveSize: 4 + Math.min(2, Math.floor(t / 40)),
  };
}

// Due colori diversi tra loro e da quelli appena usati: cambiano sempre entrambe le mani.
export function nextHandColors(previous, rng = Math.random) {
  const used = previous ? [previous.left, previous.right] : [];
  const pool = COLOR_KEYS.filter(c => !used.includes(c));
  const left = pick(pool, rng);
  return { left, right: pick(pool.filter(c => c !== left), rng) };
}

export function createTripodPlan(body, fieldKey, handColors, previousAzimuth = null, rng = Math.random) {
  const field = (FIELDS[fieldKey] || FIELDS.front).azimuthDeg;
  const hand = rng() < 0.5 ? 'left' : 'right';
  const color = handColors[hand];
  const otherHandColor = handColors[hand === 'left' ? 'right' : 'left'];
  const decoy = rng() < DECOY_CHANCE;
  const neutral = COLOR_KEYS.filter(c => c !== color && c !== otherHandColor);
  const first = decoy ? otherHandColor : pick(neutral, rng);
  const second = pick(neutral.filter(c => c !== first), rng);
  const matchArm = Math.floor(rng() * 3);
  const others = rng() < 0.5 ? [first, second] : [second, first];
  const arms = [0, 1, 2].map(i => (i === matchArm ? color : others.shift()));

  let azimuthDeg = 0;
  for (let i = 0; i < 20; i += 1) {
    azimuthDeg = r1(between(rng, [-field, field]));
    if (previousAzimuth == null || Math.abs(azimuthDeg - previousAzimuth) >= 25) break;
  }
  const elevationDeg = r1(between(rng, [-18, 20]));
  const az = azimuthDeg * DEG;
  const el = elevationDeg * DEG;
  const r = body.reachM * 0.85;
  const end = { x: r * Math.sin(az) * Math.cos(el), y: body.shoulderY + r * Math.sin(el), z: -r * Math.cos(az) * Math.cos(el) };
  // Compare in fondo, quasi a terra, più verso il centro; poi sale e arriva ad arco.
  const startAz = az * 0.6;
  const start = { x: START_DISTANCE_M * Math.sin(startAz), y: 0.35, z: -START_DISTANCE_M * Math.cos(startAz) };
  const control = {
    x: 3 * Math.sin(az),
    y: body.shoulderY + between(rng, [0.4, 1.1]),
    z: -3 * Math.cos(az),
  };
  return {
    hand,
    color,
    arms,
    matchArm,
    decoy,
    azimuthDeg,
    elevationDeg,
    start,
    control,
    end,
    // Il tripode guarda l'atleta: angolo iniziale e rotazione attorno all'asse di arrivo.
    yaw: az,
    angle: between(rng, [0, 2 * Math.PI]),
    spin: between(rng, [0.5, 1.3]) * (rng() < 0.5 ? -1 : 1),
  };
}

// Centro del tripode dopo `age` secondi: curva fino a portata di mano, poi dritto oltre.
export function tripodCenter(plan, flightS, age) {
  const s = Math.max(0, age / flightS);
  const { start: a, control: c, end: b } = plan;
  if (s <= 1) {
    const u = s * (2 - END_SPEED - (1 - END_SPEED) * s);
    const k = 1 - u;
    const mix = key => k * k * a[key] + 2 * k * u * c[key] + u * u * b[key];
    return { x: mix('x'), y: mix('y'), z: mix('z') };
  }
  // Tangente finale della curva: la velocità resta quella dell'arrivo.
  const extra = (s - 1) * END_SPEED * 2;
  return { x: b.x + (b.x - c.x) * extra, y: b.y + (b.y - c.y) * extra, z: b.z + (b.z - c.z) * extra };
}

export function armPositions(plan, center, age) {
  const cos = Math.cos(plan.yaw);
  const sin = Math.sin(plan.yaw);
  return [0, 1, 2].map(i => {
    const angle = plan.angle + plan.spin * age + (i * 2 * Math.PI) / 3;
    const side = ARM_M * Math.cos(angle);
    return { x: center.x + side * cos, y: center.y + ARM_M * Math.sin(angle), z: center.z + side * sin };
  });
}

// --- Riepilogo ---------------------------------------------------------------------

export function summarizeSpokesTrials(trials, extra = {}) {
  const caught = trials.filter(t => t.outcome === 'caught');
  const pct = list => (list.length ? r1((100 * list.filter(t => t.outcome === 'caught').length) / list.length) : null);
  return {
    trialCount: trials.length,
    score: caught.length,
    caught: caught.length,
    wrongArm: trials.filter(t => t.outcome === 'wrongArm').length,
    wrongHand: trials.filter(t => t.outcome === 'wrongHand').length,
    missed: trials.filter(t => t.outcome === 'missed').length,
    accuracyPct: pct(trials),
    durationS: extra.durationS ?? null,
    maxStreak: extra.maxStreak ?? 0,
    waves: trials.length ? trials[trials.length - 1].wave : 0,
    livesLeft: extra.livesLeft ?? null,
    // Dalla comparsa alla presa, e rispetto all'arrivo a portata (negativo = in anticipo).
    medianRtMs: roundOrNull(median(caught.map(t => t.rtMs))),
    meanRtMs: roundOrNull(mean(caught.map(t => t.rtMs))),
    medianArrivalOffsetMs: roundOrNull(median(caught.map(t => t.arrivalOffsetMs))),
    leftPct: pct(trials.filter(t => t.targetHand === 'left')),
    rightPct: pct(trials.filter(t => t.targetHand === 'right')),
    // Primo tripode dopo il cambio dei colori, a confronto con gli altri.
    afterChangePct: pct(trials.filter(t => t.wave > 1 && t.waveIndex === 1)),
    steadyPct: pct(trials.filter(t => t.wave === 1 || t.waveIndex > 1)),
    decoyPct: pct(trials.filter(t => t.decoy)),
    noDecoyPct: pct(trials.filter(t => !t.decoy)),
    // Colonne del database pensate per l'errore in cm: qui non applicabili.
    meanErrorCm: null,
    medianErrorCm: null,
  };
}

// --- Serie -----------------------------------------------------------------------
//
// ready (1,5 s) → play: ondate di tripodi; quando l'ondata è finita le mani
// cambiano colore e dopo RECOLOR_S parte la successiva → summary a vite finite.

export function createSpokesSeries({ settings, body, rng = Math.random }) {
  const offsetS = (START_LEVELS[settings.start] || START_LEVELS.base).offsetS;
  let state = 'idle';
  let clock = 0; // tempo interno: si ferma se il visore viene tolto
  let prevNow = null;
  let playStart = 0;
  let startedAt = null;
  let summary = null;
  let trials = [];
  let tripods = [];
  let lives = LIVES;
  let streak = 0;
  let maxStreak = 0;
  let handColors = nextHandColors(null, rng);
  let wave = 1;
  let waveLeft = 0;
  let waveIndex = 0;
  let launched = 0;
  let nextLaunchAt = 0;
  let lastAzimuth = null;
  let nextId = 1;
  let prevHands = new Map();

  const played = () => (state === 'play' ? clock - playStart : 0);
  const score = () => trials.reduce((n, t) => n + (t.outcome === 'caught' ? 1 : 0), 0);

  function start(now) {
    clock = 0;
    prevNow = now;
    trials = [];
    tripods = [];
    summary = null;
    lives = LIVES;
    streak = 0;
    maxStreak = 0;
    handColors = nextHandColors(null, rng);
    wave = 1;
    waveIndex = 0;
    launched = 0;
    lastAzimuth = null;
    prevHands = new Map();
    startedAt = new Date().toISOString();
    state = 'ready';
  }

  function launch(events) {
    const pace = paceAt(offsetS + played());
    const plan = createTripodPlan(body, settings.field, handColors, lastAzimuth, rng);
    lastAzimuth = plan.azimuthDeg;
    waveIndex += 1;
    const arriving = Math.hypot(plan.end.x - plan.control.x, plan.end.y - plan.control.y, plan.end.z - plan.control.z);
    const tripod = {
      id: nextId++,
      plan,
      wave,
      waveIndex,
      launchedAt: clock,
      flightS: pace.flightS,
      goneAfterS: pace.flightS * (1 + OVERSHOOT_M / (2 * END_SPEED * arriving)),
    };
    tripods.push(tripod);
    launched += 1;
    waveLeft -= 1;
    nextLaunchAt = clock + pace.interval * between(rng, [0.85, 1.15]);
    events.push({ type: 'launch', id: tripod.id, color: plan.color, position: { ...plan.start } });
  }

  function resolve(tripod, outcome, hand, arm, at, position, events) {
    const rt = outcome === 'missed' ? null : at - tripod.launchedAt;
    if (outcome === 'caught') {
      streak += 1;
      maxStreak = Math.max(maxStreak, streak);
    } else {
      streak = 0;
      lives -= 1;
    }
    const { plan } = tripod;
    const trial = {
      index: trials.length + 1,
      outcome,
      color: plan.color,
      targetHand: plan.hand,
      hand: hand || '',
      touchedColor: arm == null ? '' : plan.arms[arm],
      arms: [...plan.arms],
      decoy: plan.decoy,
      wave: tripod.wave,
      waveIndex: tripod.waveIndex,
      azimuthDeg: plan.azimuthDeg,
      elevationDeg: plan.elevationDeg,
      flightMs: Math.round(tripod.flightS * 1000),
      rtMs: rt == null ? null : Math.round(rt * 1000),
      arrivalOffsetMs: rt == null ? null : Math.round((rt - tripod.flightS) * 1000),
      launchS: r3(tripod.launchedAt - playStart),
    };
    trials.push(trial);
    tripods = tripods.filter(t => t !== tripod);
    events.push({ type: outcome === 'caught' || outcome === 'missed' ? outcome : 'wrong', id: tripod.id, trial, position, lives });
  }

  function outcomeFor(plan, side, arm) {
    if (side !== plan.hand) return 'wrongHand';
    return arm === plan.matchArm ? 'caught' : 'wrongArm';
  }

  function finish(interrupted) {
    summary = {
      ...summarizeSpokesTrials(trials, { durationS: r1(played()), maxStreak, livesLeft: Math.max(0, lives) }),
      interrupted,
    };
    tripods = [];
    state = 'summary';
    return {
      type: 'completed',
      session: {
        drillKey: SPOKES_DRILL_KEY,
        startedAt,
        completedAt: new Date().toISOString(),
        settings: {
          ...settings,
          drillVersion: SPOKES_DRILL_VERSION,
          lives: LIVES,
          ballRadiusM: BALL_RADIUS_M,
          armM: ARM_M,
          body: { reachM: body.reachM, shoulderY: body.shoulderY, usedArms: Boolean(body.usedArms) },
        },
        summary,
        trials: [...trials],
      },
    };
  }

  function interrupt() {
    if (state === 'idle' || state === 'summary') return null;
    if (!trials.length) {
      tripods = [];
      state = 'idle';
      return { type: 'cancelled' };
    }
    return finish(true);
  }

  function tripodsState() {
    return tripods.map(tripod => {
      const age = clock - tripod.launchedAt;
      const center = tripodCenter(tripod.plan, tripod.flightS, age);
      return { id: tripod.id, color: tripod.plan.color, armColors: tripod.plan.arms, center, arms: armPositions(tripod.plan, center, age) };
    });
  }

  const over = () => lives <= 0 || trials.length >= MAX_TRIPODS;

  // Avanza il tempo. hands: [{ id, hand: 'left'|'right', x, y, z }] in coordinate corpo.
  function update(now, hands = []) {
    const events = [];
    let completed = null;
    const dt = prevNow == null ? 0 : Math.max(0, now - prevNow);
    const paused = dt > MAX_GAP_S;
    const from = clock;
    if (!paused) clock += dt;
    prevNow = now;

    if (state === 'ready' && clock >= READY_S) {
      state = 'play';
      playStart = clock;
      waveLeft = paceAt(offsetS).waveSize;
      nextLaunchAt = clock;
    }

    if (state === 'play' && !paused) {
      if (waveLeft > 0 && clock >= nextLaunchAt && launched < MAX_TRIPODS) launch(events);

      for (const tripod of [...tripods]) {
        const { plan, flightS, launchedAt } = tripod;
        const age0 = Math.max(0, from - launchedAt);
        const age1 = clock - launchedAt;
        const c1 = tripodCenter(plan, flightS, age1);
        const arms0 = armPositions(plan, tripodCenter(plan, flightS, age0), age0);
        const arms1 = armPositions(plan, c1, age1);
        // Primo braccio toccato da una mano nell'intervallo (il centro non conta).
        let best = null;
        for (const hand of hands) {
          const prev = prevHands.get(hand.id) || hand;
          for (let arm = 0; arm < 3; arm += 1) {
            const { distance, s } = closestApproach(prev, hand, arms0[arm], arms1[arm]);
            if (distance <= BALL_RADIUS_M + HAND_RADIUS_M && (!best || s < best.s)) best = { s, hand, arm };
          }
        }
        if (best) {
          resolve(tripod, outcomeFor(plan, best.hand.hand, best.arm), best.hand.hand, best.arm, from + best.s * (clock - from), arms1[best.arm], events);
        } else if (age1 >= tripod.goneAfterS) {
          resolve(tripod, 'missed', null, null, clock, c1, events);
        }
        if (over()) break;
      }

      if (over()) {
        completed = finish(false);
        events.push({ type: 'completed' });
      } else if (waveLeft <= 0 && !tripods.length) {
        // Ondata finita: nuovi colori in mano, breve pausa, poi si riparte.
        handColors = nextHandColors(handColors, rng);
        wave += 1;
        waveIndex = 0;
        waveLeft = paceAt(offsetS + played()).waveSize;
        nextLaunchAt = clock + RECOLOR_S;
        events.push({ type: 'recolor', handColors: { ...handColors } });
      }
    }

    prevHands = new Map(hands.map(h => [h.id, { x: h.x, y: h.y, z: h.z }]));
    return { state, events, completed, tripods: tripodsState(), handColors: { ...handColors }, lives: Math.max(0, lives), score: score() };
  }

  // Anteprima desktop: clic su un braccio con la mano indicata.
  function clickArm(id, arm, side) {
    const tripod = state === 'play' ? tripods.find(t => t.id === id) : null;
    if (!tripod || !(arm >= 0 && arm < 3)) return null;
    const events = [];
    const age = clock - tripod.launchedAt;
    const position = armPositions(tripod.plan, tripodCenter(tripod.plan, tripod.flightS, age), age)[arm];
    resolve(tripod, outcomeFor(tripod.plan, side, arm), side, arm, clock, position, events);
    return { events };
  }

  return {
    start,
    update,
    interrupt,
    clickArm,
    peek: tripodsState,
    get state() { return state; },
    get trials() { return trials; },
    get summary() { return summary; },
    get score() { return score(); },
    get lives() { return Math.max(0, lives); },
    get handColors() { return { ...handColors }; },
    get settings() { return settings; },
    get body() { return body; },
  };
}
