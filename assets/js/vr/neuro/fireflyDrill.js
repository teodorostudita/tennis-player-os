// VR Lab · Retino — inseguimento visivo e coordinazione occhio-mano nello spazio.
// Funzioni pure (nessuna dipendenza da three), verificabili con Node.
//
// Davanti all'atleta c'è una gabbia con dentro le lucciole. Una alla volta ne
// scappa una, che vaga per la stanza allontanandosi sempre di più: va presa con
// il retino (la paletta in mano). Tenendo premuto il grilletto il retino si
// allontana dalla mano lungo la direzione del controller; rilasciandolo torna
// vicino. Punti per lucciola: da 10 (presa subito) a 1, uno in meno ogni
// POINT_STEP_S secondi; dopo 10 passi la lucciola è persa. Con il passare della
// serie le lucciole volano più veloci e più lontano.

import { between, closestApproach, mean, median, r1, r3, roundOrNull } from './targetEngine.js?v=1.3.26';

export const FIREFLY_DRILL_KEY = 'neuro_firefly';
export const FIREFLY_DRILL_VERSION = 1;

export const NET_RADIUS_M = 0.14; // zona di presa attorno al centro del retino
export const NET_BASE_M = 0.12; // distanza del retino dalla mano a grilletto rilasciato
export const NET_MAX_EXTENSION_M = 1.3;
export const NET_EXTEND_SPEED = 3; // m/s
export const NET_RETRACT_SPEED = 4.5; // m/s
export const CAGE_RADIUS_M = 0.26;
export const POINT_STEP_S = 0.6;
export const MAX_POINTS = 10;
export const MAX_FIREFLIES = 200; // limite delle prove per sessione nel database
export const READY_S = 1.5;
const STEP_S = 1 / 90; // passo fisso della simulazione del volo
const PAUSE_S = [0.35, 0.9]; // tra una lucciola e la successiva

export const DURATIONS = Object.freeze({
  short: { label: '90 secondi', seconds: 90 },
  full: { label: '3 minuti', seconds: 180 },
});
export const SPEEDS = Object.freeze({
  calm: { label: 'Tranquille', factor: 0.8 },
  normal: { label: 'Normali', factor: 1 },
  fast: { label: 'Veloci', factor: 1.25 },
});

export function normalizeFireflySettings(raw = {}) {
  return {
    duration: DURATIONS[raw.duration] ? raw.duration : 'full',
    speed: SPEEDS[raw.speed] ? raw.speed : 'normal',
  };
}

// Gabbia: davanti all'atleta, sotto le spalle.
export function cageCenter(body) {
  return { x: 0, y: r3(body.shoulderY - 0.4), z: r3(-Math.max(0.42, body.reachM * 0.7)) };
}

// Difficoltà in funzione dell'avanzamento della serie (0 → 1).
export function flightParams(progress, speedFactor = 1) {
  const p = Math.min(1, Math.max(0, progress));
  return {
    speed: r3((0.9 + 1.4 * p) * speedFactor), // m/s
    maxRadius: r3(1.3 + 1.5 * p), // distanza massima dal centro del corpo
    wander: r3(2.5 + 2.5 * p), // forza delle virate
  };
}

export function pointsFor(elapsedS) {
  return Math.max(0, MAX_POINTS - Math.floor(elapsedS / POINT_STEP_S));
}

// Estensione del retino dopo dt secondi, con grilletto premuto o no.
export function nextExtension(extension, pressed, dt) {
  const next = pressed ? extension + NET_EXTEND_SPEED * dt : extension - NET_RETRACT_SPEED * dt;
  return Math.min(NET_MAX_EXTENSION_M, Math.max(0, next));
}

// --- Volo -------------------------------------------------------------------------
//
// La lucciola esce dalla gabbia in una direzione a caso (verso l'esterno e in
// alto), poi vaga: velocità costante, direzione che ruota con piccole spinte
// casuali; ai bordi della zona (pavimento, soffitto, distanza massima, dietro
// l'atleta, troppo vicino al corpo) viene richiamata verso l'interno.

function norm(v) {
  const l = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / l, y: v.y / l, z: v.z / l };
}

export function createFlight(body, params, rng = Math.random) {
  const cage = cageCenter(body);
  const azimuth = between(rng, [-1.2, 1.2]); // radianti, 0 = avanti
  const dir = norm({ x: Math.sin(azimuth), y: between(rng, [0.1, 0.8]), z: -Math.cos(azimuth) * 0.8 });
  return {
    position: {
      x: cage.x + dir.x * CAGE_RADIUS_M,
      y: cage.y + dir.y * CAGE_RADIUS_M,
      z: cage.z + dir.z * CAGE_RADIUS_M,
    },
    velocity: { x: dir.x * params.speed, y: dir.y * params.speed, z: dir.z * params.speed },
    params,
    center: { x: 0, y: body.shoulderY - 0.2, z: 0 },
    minRadius: Math.max(0.35, body.reachM * 0.55),
    leftover: 0,
  };
}

function steer(flight, rng) {
  const { position: p, velocity: v, params, center } = flight;
  const rel = { x: p.x - center.x, y: p.y - center.y, z: p.z - center.z };
  const dist = Math.hypot(rel.x, rel.z);
  const pull = { x: 0, y: 0, z: 0 };
  if (dist > params.maxRadius) {
    const over = 1 + 3 * (dist - params.maxRadius);
    pull.x -= (rel.x / dist) * over;
    pull.z -= (rel.z / dist) * over;
  }
  if (dist < flight.minRadius) { pull.x += rel.x / (dist || 1); pull.z += rel.z / (dist || 1); }
  if (p.z > -0.3) pull.z -= 2.5; // mai alle spalle dell'atleta
  if (p.y < 0.6) pull.y += 3 + 6 * (0.6 - p.y);
  if (p.y > 2.2) pull.y -= 3 + 6 * (p.y - 2.2);
  const k = params.wander * STEP_S;
  const turn = {
    x: v.x / params.speed + between(rng, [-1, 1]) * k + 6 * pull.x * STEP_S,
    y: v.y / params.speed + between(rng, [-0.6, 0.6]) * k + 6 * pull.y * STEP_S,
    z: v.z / params.speed + between(rng, [-1, 1]) * k + 6 * pull.z * STEP_S,
  };
  const d = norm(turn);
  flight.velocity = { x: d.x * params.speed, y: d.y * params.speed, z: d.z * params.speed };
  flight.position = {
    x: p.x + flight.velocity.x * STEP_S,
    y: p.y + flight.velocity.y * STEP_S,
    z: p.z + flight.velocity.z * STEP_S,
  };
}

// Fa avanzare il volo di dt secondi (passi fissi: indipendente dai fotogrammi).
export function advanceFlight(flight, dt, rng = Math.random) {
  let time = flight.leftover + dt;
  while (time >= STEP_S) {
    steer(flight, rng);
    time -= STEP_S;
  }
  flight.leftover = time;
  return flight.position;
}

// --- Riepilogo ---------------------------------------------------------------------

export function summarizeFireflyTrials(trials, extra = {}) {
  const caught = trials.filter(t => t.outcome === 'caught');
  const times = caught.map(t => t.catchMs);
  const far = caught.filter(t => t.extensionM >= 0.2);
  return {
    trialCount: trials.length,
    caught: caught.length,
    lost: trials.filter(t => t.outcome === 'lost').length,
    score: extra.score ?? 0,
    durationS: extra.durationS ?? null,
    medianCatchMs: roundOrNull(median(times)),
    meanCatchMs: roundOrNull(mean(times)),
    meanPoints: caught.length ? r1(mean(caught.map(t => t.points))) : null,
    // Prese con il retino allungato (≥ 20 cm dalla posizione di riposo).
    extendedPct: caught.length ? r1((100 * far.length) / caught.length) : null,
    meanDistanceM: caught.length ? r3(mean(caught.map(t => t.distanceM))) : null,
    maxDistanceM: caught.length ? r3(Math.max(...caught.map(t => t.distanceM))) : null,
    // Colonne del database pensate per l'errore in cm: qui non applicabili.
    meanErrorCm: null,
    medianErrorCm: null,
  };
}

// --- Serie -----------------------------------------------------------------------
//
// ready (1,5 s) → play (una lucciola alla volta, pause brevi) → summary allo
// scadere del tempo (la lucciola in volo in quel momento non conta) o a
// MAX_FIREFLIES. nets: [{ id, hand, x, y, z, extension }] = centro del retino
// in coordinate corpo ed estensione attuale.

export function createFireflySeries({ settings, body, rng = Math.random }) {
  let state = 'idle';
  let stateSince = 0;
  let startedAtS = 0;
  let playStart = 0;
  let startedAt = null;
  let summary = null;
  let trials = [];
  let firefly = null;
  let nextEscapeAt = 0;
  let nextId = 1;
  let score = 0;
  let prevNets = new Map();
  let prevNow = 0;
  let lastTrial = null;
  const durationS = (DURATIONS[settings.duration] || DURATIONS.full).seconds;
  const speedFactor = (SPEEDS[settings.speed] || SPEEDS.normal).factor;

  function setState(next, now) {
    state = next;
    stateSince = now;
  }

  function start(now) {
    trials = [];
    firefly = null;
    summary = null;
    lastTrial = null;
    score = 0;
    prevNets = new Map();
    startedAt = new Date().toISOString();
    startedAtS = now;
    prevNow = now;
    setState('ready', now);
  }

  function progress(now) {
    return state === 'play' ? (now - playStart) / durationS : 0;
  }

  function escape(now) {
    const params = flightParams(progress(now), speedFactor);
    firefly = { id: nextId++, t0: now, flight: createFlight(body, params, rng), prev: null };
    firefly.prev = { ...firefly.flight.position };
  }

  function resolve(now, outcome, net = null, t = now) {
    const elapsed = t - firefly.t0;
    const points = outcome === 'caught' ? Math.max(1, pointsFor(elapsed)) : 0;
    score += points;
    const p = firefly.flight.position;
    lastTrial = {
      index: trials.length + 1,
      outcome,
      points,
      catchMs: outcome === 'caught' ? Math.round(elapsed * 1000) : null,
      escapeS: r3(firefly.t0 - playStart),
      speed: firefly.flight.params.speed,
      maxRadiusM: firefly.flight.params.maxRadius,
      hand: net?.hand || '',
      extensionM: net ? r3(net.extension || 0) : null,
      position: { x: r3(p.x), y: r3(p.y), z: r3(p.z) },
      // Distanza della presa dal centro del corpo (sul piano orizzontale).
      distanceM: r3(Math.hypot(p.x, p.z)),
    };
    trials.push(lastTrial);
    firefly = null;
    nextEscapeAt = now + between(rng, PAUSE_S);
    return lastTrial;
  }

  function finish(now, interrupted) {
    summary = {
      ...summarizeFireflyTrials(trials, { score, durationS: r1(Math.min(durationS, now - playStart)) }),
      plannedDurationS: durationS,
      interrupted,
    };
    firefly = null;
    setState('summary', now);
    return {
      type: 'completed',
      session: {
        drillKey: FIREFLY_DRILL_KEY,
        startedAt,
        completedAt: new Date().toISOString(),
        settings: {
          ...settings,
          drillVersion: FIREFLY_DRILL_VERSION,
          durationS,
          speedFactor,
          pointStepS: POINT_STEP_S,
          netRadiusM: NET_RADIUS_M,
          netMaxExtensionM: NET_MAX_EXTENSION_M,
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
      firefly = null;
      setState('idle', now);
      return { type: 'cancelled' };
    }
    return finish(now, true);
  }

  // Avanza il tempo. Restituisce { state, events, firefly, remainingS }.
  function update(now, nets = []) {
    const events = [];
    let completed = null;

    if (state === 'ready' && now - stateSince >= READY_S) {
      setState('play', now);
      playStart = now;
      nextEscapeAt = now + 0.3;
    }

    if (state === 'play') {
      if (!firefly && now >= nextEscapeAt) {
        escape(now);
        events.push({ type: 'escape' });
      }
      if (firefly) {
        const before = firefly.prev;
        const current = { ...advanceFlight(firefly.flight, Math.max(0, now - prevNow), rng) };
        let best = null;
        for (const net of nets) {
          const prev = prevNets.get(net.id);
          if (!prev) continue;
          const { distance, s } = closestApproach(prev, net, before, current);
          if (distance <= NET_RADIUS_M && (!best || s < best.s)) best = { s, net };
        }
        firefly.prev = current;
        if (best) {
          const t = prevNow + best.s * (now - prevNow);
          events.push({ type: 'caught', trial: resolve(now, 'caught', best.net, t) });
        } else if (pointsFor(now - firefly.t0) <= 0) {
          events.push({ type: 'lost', trial: resolve(now, 'lost') });
        }
      }
      if (now - playStart >= durationS || trials.length >= MAX_FIREFLIES) {
        completed = finish(now, false);
        events.push({ type: 'completed' });
      }
    }

    prevNets = new Map(nets.map(n => [n.id, { x: n.x, y: n.y, z: n.z }]));
    prevNow = now;
    return {
      state,
      events,
      completed,
      firefly: firefly ? { id: firefly.id, position: { ...firefly.flight.position }, points: Math.max(1, pointsFor(now - firefly.t0)) } : null,
      remainingS: state === 'play' ? Math.max(0, durationS - (now - playStart)) : durationS,
    };
  }

  // Anteprima desktop: clic sulla lucciola.
  function clickFirefly(now, id) {
    if (state !== 'play' || !firefly || firefly.id !== id) return null;
    const events = [{ type: 'caught', trial: resolve(now, 'caught', { hand: 'mouse', extension: 0 }) }];
    return { events, completed: null };
  }

  // Lucciola in volo all'istante attuale, senza far avanzare la serie.
  function peek() {
    return firefly ? { id: firefly.id, position: { ...firefly.flight.position } } : null;
  }

  return {
    start,
    update,
    interrupt,
    clickFirefly,
    peek,
    get state() { return state; },
    get trials() { return trials; },
    get lastTrial() { return lastTrial; },
    get summary() { return summary; },
    get score() { return score; },
    get settings() { return settings; },
    get body() { return body; },
  };
}
