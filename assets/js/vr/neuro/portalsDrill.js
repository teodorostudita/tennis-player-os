// VR Lab · Portali — riconoscimento del colore, scelta della mano e cambio di
// regola motoria (grilletto) sotto pressione temporale.
// Funzioni pure (nessuna dipendenza da three), verificabili con Node.
//
// Ogni mano tiene una sfera colorata e il grilletto la fa passare tra due colori:
// sinistra verde ↔ rosso, destra viola ↔ blu. Attorno all'atleta si aprono dei
// portali colorati; dopo un istante dal portale esce una sfera dello stesso
// colore che vola verso il corpo con una traiettoria curva. Va toccata con la
// mano che in quel momento ha il suo colore: il colore dice quale mano usare
// e se prima bisogna cambiare colore col grilletto.
//
// Punti: ogni presa vale quanto il moltiplicatore, che sale di uno ogni 5 prese
// di fila (fino a ×MAX_MULTIPLIER). Toccare con il colore sbagliato o lasciar
// passare una sfera azzera la serie utile e riporta il moltiplicatore a ×1.
// Col passare del tempo i portali si aprono più spesso, insieme, e le sfere
// vanno più veloci.

import { between, closestApproach, HAND_RADIUS_M, mean, median, r1, r3, roundOrNull } from './targetEngine.js?v=1.3.30';

export const PORTALS_DRILL_KEY = 'neuro_portals';
export const PORTALS_DRILL_VERSION = 1;

export const BALL_RADIUS_M = 0.075;
export const PORTAL_RADIUS_M = 0.16;
export const STREAK_PER_STEP = 5;
export const MAX_MULTIPLIER = 10;
export const MAX_BALLS = 200; // limite delle prove per sessione nel database
export const READY_S = 1.5;
// Oltre il punto di presa la sfera prosegue per questo tratto prima di sparire.
const OVERSHOOT_M = 0.7;
const MIN_SEPARATION_DEG = 22;

// Colori delle mani: il primo è quello di partenza.
export const HAND_COLORS = Object.freeze({
  left: ['green', 'red'],
  right: ['magenta', 'blue'],
});
export const COLORS = Object.freeze({
  green: { label: 'verde', hand: 'left', hex: 0x2ee86a, css: '#2ee86a' },
  red: { label: 'rosso', hand: 'left', hex: 0xff3048, css: '#ff3048' },
  magenta: { label: 'viola', hand: 'right', hex: 0xe23cff, css: '#e23cff' },
  blue: { label: 'blu', hand: 'right', hex: 0x2f6bff, css: '#2f6bff' },
});
export const COLOR_KEYS = Object.keys(COLORS);

export const DURATIONS = Object.freeze({
  short: { label: '60 secondi', seconds: 60 },
  medium: { label: '90 secondi', seconds: 90 },
  full: { label: '2 minuti', seconds: 120 },
});
export const FIELDS = Object.freeze({
  front: { label: 'Davanti (±50°)', azimuthDeg: 50 },
  wide: { label: 'Ampio (±100°, anche ai lati)', azimuthDeg: 100 },
});

export function normalizePortalsSettings(raw = {}) {
  return {
    duration: DURATIONS[raw.duration] ? raw.duration : 'full',
    field: FIELDS[raw.field] ? raw.field : 'front',
  };
}

const DEG = Math.PI / 180;

export function multiplierFor(streak) {
  return Math.min(MAX_MULTIPLIER, 1 + Math.floor(Math.max(0, streak) / STREAK_PER_STEP));
}

export function otherColor(color) {
  const hand = COLORS[color]?.hand;
  if (!hand) return color;
  const pair = HAND_COLORS[hand];
  return pair[0] === color ? pair[1] : pair[0];
}

// Difficoltà in funzione dell'avanzamento della serie (0 → 1).
export function portalParams(progress) {
  const p = Math.min(1, Math.max(0, progress));
  return {
    interval: r3(1.5 - 1.05 * p), // s tra un portale e il successivo: 1,5 → 0,45
    concurrent: 1 + Math.floor(p * 4.2), // sfere/portali insieme: 1 → 5
    openS: r3(0.85 - 0.4 * p), // il portale si apre prima che esca la sfera: 0,85 → 0,45 s
    speed: r3(2.2 + 2.2 * p), // m/s: 2,2 → 4,4
  };
}

function direction(azimuthDeg, elevationDeg) {
  const az = azimuthDeg * DEG;
  const el = elevationDeg * DEG;
  return { x: Math.sin(az) * Math.cos(el), y: Math.sin(el), z: -Math.cos(az) * Math.cos(el) };
}

function angularDistance(a, b) {
  const pa = direction(a.azimuthDeg, a.elevationDeg);
  const pb = direction(b.azimuthDeg, b.elevationDeg);
  return Math.acos(Math.min(1, Math.max(-1, pa.x * pb.x + pa.y * pb.y + pa.z * pb.z))) / DEG;
}

function fromShoulders(body, dir, radius) {
  const d = direction(dir.azimuthDeg, dir.elevationDeg);
  return { x: r3(radius * d.x), y: r3(body.shoulderY + radius * d.y), z: r3(radius * d.z) };
}

// Portale: tra 2,2 e 3,2 m dalle spalle, nel campo scelto. La sfera arriva a
// portata di braccio, all'incirca dalla stessa parte (±20°), dal basso del
// petto alla testa. La curva va di lato o in alto, a caso.
export function createBallPlan(body, fieldKey, busy, rng = Math.random) {
  const field = FIELDS[fieldKey] || FIELDS.front;
  let dir = null;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const candidate = {
      azimuthDeg: r1(between(rng, [-field.azimuthDeg, field.azimuthDeg])),
      elevationDeg: r1(between(rng, [-10, 18])),
    };
    if (busy.every(other => angularDistance(other, candidate) >= MIN_SEPARATION_DEG)) {
      dir = candidate;
      break;
    }
  }
  if (!dir) return null;
  const portal = fromShoulders(body, dir, between(rng, [2.2, 3.2]));
  const catchDir = {
    azimuthDeg: r1(Math.max(-110, Math.min(110, dir.azimuthDeg + between(rng, [-20, 20])))),
    elevationDeg: r1(between(rng, [-30, 22])),
  };
  const catchPoint = fromShoulders(body, catchDir, body.reachM * 0.8);
  // Punto di controllo della curva: a metà strada, spostato di lato o in alto.
  const mid = { x: (portal.x + catchPoint.x) / 2, y: (portal.y + catchPoint.y) / 2, z: (portal.z + catchPoint.z) / 2 };
  const bend = between(rng, [0.35, 0.9]) * (rng() < 0.5 ? -1 : 1);
  const sideways = rng() < 0.65;
  const control = {
    x: r3(mid.x + (sideways ? bend * Math.cos(dir.azimuthDeg * DEG) : 0)),
    y: r3(mid.y + (sideways ? 0 : Math.abs(bend) * 0.8)),
    z: r3(mid.z + (sideways ? bend * Math.sin(dir.azimuthDeg * DEG) : 0)),
  };
  return { ...dir, portal, control, catchPoint, catchAzimuthDeg: catchDir.azimuthDeg };
}

function bezier(a, c, b, u) {
  const k = 1 - u;
  return {
    x: k * k * a.x + 2 * k * u * c.x + u * u * b.x,
    y: k * k * a.y + 2 * k * u * c.y + u * u * b.y,
    z: k * k * a.z + 2 * k * u * c.z + u * u * b.z,
  };
}

// Lunghezza approssimata della curva (polilinea a 24 tratti).
export function curveLength(a, c, b) {
  let total = 0;
  let prev = a;
  for (let i = 1; i <= 24; i += 1) {
    const p = bezier(a, c, b, i / 24);
    total += Math.hypot(p.x - prev.x, p.y - prev.y, p.z - prev.z);
    prev = p;
  }
  return total;
}

// Posizione della sfera dopo `distance` metri: lungo la curva fino al punto di
// presa, poi dritta oltre (direzione della tangente finale) per OVERSHOOT_M.
export function ballPositionAt(plan, length, distance) {
  if (distance <= length) return bezier(plan.portal, plan.control, plan.catchPoint, Math.max(0, distance) / length);
  const t = { x: plan.catchPoint.x - plan.control.x, y: plan.catchPoint.y - plan.control.y, z: plan.catchPoint.z - plan.control.z };
  const n = Math.hypot(t.x, t.y, t.z) || 1;
  const extra = distance - length;
  return { x: plan.catchPoint.x + (t.x / n) * extra, y: plan.catchPoint.y + (t.y / n) * extra, z: plan.catchPoint.z + (t.z / n) * extra };
}

// --- Riepilogo ---------------------------------------------------------------------

export function summarizePortalsTrials(trials, extra = {}) {
  const caught = trials.filter(t => t.outcome === 'caught');
  const times = caught.map(t => t.rtMs);
  const med = list => roundOrNull(median(list.map(t => t.rtMs)));
  const switched = caught.filter(t => t.switchNeeded);
  const same = caught.filter(t => !t.switchNeeded);
  const medianSwitch = med(switched);
  const medianSame = med(same);
  return {
    trialCount: trials.length,
    caught: caught.length,
    missed: trials.filter(t => t.outcome === 'missed').length,
    wrong: trials.filter(t => t.outcome === 'wrong').length,
    accuracyPct: trials.length ? r1((100 * caught.length) / trials.length) : null,
    score: extra.score ?? 0,
    maxStreak: extra.maxStreak ?? 0,
    maxMultiplier: multiplierFor(extra.maxStreak ?? 0),
    durationS: extra.durationS ?? null,
    // Tempo dall'apertura del portale alla presa.
    medianRtMs: roundOrNull(median(times)),
    meanRtMs: roundOrNull(mean(times)),
    medianRtLeftMs: med(caught.filter(t => COLORS[t.color]?.hand === 'left')),
    medianRtRightMs: med(caught.filter(t => COLORS[t.color]?.hand === 'right')),
    // Prese per cui la mano aveva l'altro colore quando si è aperto il portale.
    medianRtSwitchMs: medianSwitch,
    medianRtSameMs: medianSame,
    switchCostMs: medianSwitch != null && medianSame != null ? medianSwitch - medianSame : null,
    switchPct: caught.length ? r1((100 * switched.length) / caught.length) : null,
    // Colonne del database pensate per l'errore in cm: qui non applicabili.
    meanErrorCm: null,
    medianErrorCm: null,
  };
}

// --- Serie -----------------------------------------------------------------------
//
// ready (1,5 s) → play: i portali si aprono (fase open), poi ne esce la sfera
// (fase flight) che va presa con la mano del suo colore → summary allo scadere
// del tempo (le sfere in volo non contano) o a MAX_BALLS.

export function createPortalsSeries({ settings, body, rng = Math.random }) {
  let state = 'idle';
  let stateSince = 0;
  let playStart = 0;
  let startedAt = null;
  let summary = null;
  let trials = [];
  let score = 0;
  let streak = 0;
  let maxStreak = 0;
  let balls = []; // { id, color, plan, length, openedAt, launchAt, speed, switchNeeded }
  let nextSpawnAt = 0;
  let nextId = 1;
  let prevHands = new Map();
  let prevNow = 0;
  let handColors = { left: HAND_COLORS.left[0], right: HAND_COLORS.right[0] };
  const durationS = (DURATIONS[settings.duration] || DURATIONS.full).seconds;

  function setState(next, now) {
    state = next;
    stateSince = now;
  }

  function start(now) {
    trials = [];
    summary = null;
    score = 0;
    streak = 0;
    maxStreak = 0;
    balls = [];
    prevHands = new Map();
    handColors = { left: HAND_COLORS.left[0], right: HAND_COLORS.right[0] };
    startedAt = new Date().toISOString();
    setState('ready', now);
  }

  // Il grilletto di una mano fa passare la sua sfera all'altro colore.
  function toggle(hand) {
    if (!handColors[hand]) return null;
    handColors[hand] = otherColor(handColors[hand]);
    return handColors[hand];
  }

  function spawn(now) {
    const params = portalParams((now - playStart) / durationS);
    const plan = createBallPlan(body, settings.field, balls.map(b => b.plan), rng);
    if (!plan) return null;
    const color = COLOR_KEYS[Math.floor(rng() * COLOR_KEYS.length)];
    const hand = COLORS[color].hand;
    const ball = {
      id: nextId++,
      color,
      plan,
      length: curveLength(plan.portal, plan.control, plan.catchPoint),
      openedAt: now,
      launchAt: now + params.openS,
      speed: params.speed,
      switchNeeded: handColors[hand] !== color,
    };
    balls.push(ball);
    return ball;
  }

  function ballPosition(ball, now) {
    if (now < ball.launchAt) return { ...ball.plan.portal };
    return ballPositionAt(ball.plan, ball.length, (now - ball.launchAt) * ball.speed);
  }

  function resolve(ball, now, outcome, hand = '', t = now) {
    const rt = outcome === 'missed' ? null : Math.max(0, t - ball.openedAt);
    if (outcome === 'caught') {
      streak += 1;
      maxStreak = Math.max(maxStreak, streak);
    } else {
      streak = 0;
    }
    const multiplier = outcome === 'caught' ? multiplierFor(streak - 1) : 0;
    score += multiplier;
    const arrivalAt = ball.launchAt + ball.length / ball.speed;
    const trial = {
      index: trials.length + 1,
      outcome,
      points: multiplier,
      color: ball.color,
      hand,
      switchNeeded: ball.switchNeeded,
      rtMs: rt == null ? null : Math.round(rt * 1000),
      // Rispetto all'arrivo nel punto di presa: negativo = presa in anticipo, lungo la curva.
      arrivalOffsetMs: rt == null ? null : Math.round((t - arrivalAt) * 1000),
      azimuthDeg: ball.plan.azimuthDeg,
      elevationDeg: ball.plan.elevationDeg,
      openMs: Math.round((ball.launchAt - ball.openedAt) * 1000),
      speed: ball.speed,
      openS: r3(ball.openedAt - playStart),
    };
    trials.push(trial);
    balls = balls.filter(b => b !== ball);
    return trial;
  }

  function finish(now, interrupted) {
    summary = {
      ...summarizePortalsTrials(trials, { score, maxStreak, durationS: r1(Math.min(durationS, now - playStart)) }),
      plannedDurationS: durationS,
      interrupted,
    };
    balls = [];
    setState('summary', now);
    return {
      type: 'completed',
      session: {
        drillKey: PORTALS_DRILL_KEY,
        startedAt,
        completedAt: new Date().toISOString(),
        settings: {
          ...settings,
          drillVersion: PORTALS_DRILL_VERSION,
          durationS,
          ballRadiusM: BALL_RADIUS_M,
          streakPerStep: STREAK_PER_STEP,
          maxMultiplier: MAX_MULTIPLIER,
          body: { reachM: body.reachM, shoulderY: body.shoulderY, usedArms: Boolean(body.usedArms) },
        },
        summary,
        trials: [...trials],
      },
    };
  }

  function interrupt(now) {
    if (state === 'idle' || state === 'summary') return null;
    if (!trials.length) {
      balls = [];
      setState('idle', now);
      return { type: 'cancelled' };
    }
    return finish(now, true);
  }

  function ballsState(now) {
    return balls.map(ball => ({
      id: ball.id,
      color: ball.color,
      phase: now < ball.launchAt ? 'open' : 'flight',
      openK: Math.min(1, (now - ball.openedAt) / Math.max(0.01, ball.launchAt - ball.openedAt)),
      portal: { ...ball.plan.portal },
      position: ballPosition(ball, now),
    }));
  }

  // Avanza il tempo. hands: [{ id, hand: 'left'|'right', x, y, z }] in coordinate corpo.
  // Restituisce { state, events, completed, balls, handColors, multiplier, streak, remainingS }.
  function update(now, hands = []) {
    const events = [];
    let completed = null;

    if (state === 'ready' && now - stateSince >= READY_S) {
      setState('play', now);
      playStart = now;
      nextSpawnAt = now + 0.3;
    }

    if (state === 'play') {
      const params = portalParams((now - playStart) / durationS);
      if (now >= nextSpawnAt && balls.length < params.concurrent && trials.length + balls.length < MAX_BALLS) {
        const ball = spawn(now);
        if (ball) events.push({ type: 'open', id: ball.id, color: ball.color, portal: { ...ball.plan.portal } });
        nextSpawnAt = now + params.interval * between(rng, [0.8, 1.2]);
      }
      for (const ball of [...balls]) {
        if (now >= ball.launchAt && !ball.launched) {
          ball.launched = true;
          events.push({ type: 'launch', id: ball.id, color: ball.color, portal: { ...ball.plan.portal } });
        }
        if (!ball.launched) continue;
        const p0 = ballPosition(ball, Math.max(ball.launchAt, prevNow));
        const p1 = ballPosition(ball, now);
        // Contatto: segmento della mano e della sfera nello stesso intervallo.
        let best = null;
        for (const hand of hands) {
          const prev = prevHands.get(hand.id) || hand;
          const { distance, s } = closestApproach(prev, hand, p0, p1);
          if (distance <= BALL_RADIUS_M + HAND_RADIUS_M && (!best || s < best.s)) best = { s, hand };
        }
        if (best) {
          const side = best.hand.hand;
          const t = Math.max(ball.launchAt, prevNow + best.s * (now - prevNow));
          const ok = handColors[side] === ball.color;
          const trial = resolve(ball, now, ok ? 'caught' : 'wrong', side, t);
          events.push({ type: ok ? 'caught' : 'wrong', trial, position: p1, handColor: handColors[side] });
          continue;
        }
        if ((now - ball.launchAt) * ball.speed >= ball.length + OVERSHOOT_M) {
          const trial = resolve(ball, now, 'missed');
          events.push({ type: 'missed', trial, position: p1 });
        }
      }
      if (now - playStart >= durationS || trials.length >= MAX_BALLS) {
        completed = finish(now, false);
        events.push({ type: 'completed' });
      }
    }

    prevHands = new Map(hands.map(h => [h.id, { x: h.x, y: h.y, z: h.z }]));
    prevNow = now;
    return {
      state,
      events,
      completed,
      balls: ballsState(now),
      handColors: { ...handColors },
      streak,
      multiplier: multiplierFor(streak),
      remainingS: state === 'play' ? Math.max(0, durationS - (now - playStart)) : durationS,
    };
  }

  // Anteprima desktop: clic su una sfera in volo con la mano indicata.
  function clickBall(now, id, side) {
    if (state !== 'play') return null;
    const ball = balls.find(b => b.id === id);
    if (!ball || now < ball.launchAt || !handColors[side]) return null;
    const ok = handColors[side] === ball.color;
    const position = ballPosition(ball, now);
    const trial = resolve(ball, now, ok ? 'caught' : 'wrong', side);
    return { events: [{ type: ok ? 'caught' : 'wrong', trial, position, handColor: handColors[side] }] };
  }

  function peek(now) {
    return ballsState(now);
  }

  return {
    start,
    update,
    interrupt,
    toggle,
    clickBall,
    peek,
    get state() { return state; },
    get trials() { return trials; },
    get summary() { return summary; },
    get score() { return score; },
    get streak() { return streak; },
    get multiplier() { return multiplierFor(streak); },
    get handColors() { return { ...handColors }; },
    get settings() { return settings; },
    get body() { return body; },
  };
}
