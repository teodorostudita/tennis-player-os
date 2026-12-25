// VR Lab · Intercetta — anticipazione, stima della profondità e coordinazione
// delle due mani. Funzioni pure (nessuna dipendenza da three), verificabili con Node.
//
// Lungo un tunnel arrivano bersagli di due colori. Si spara con la mano più
// arretrata: il colpo parte nella direzione in cui punta quel controller e
// scoppia alla profondità decisa dall'altra mano (più la mano avanti è lontana
// da quella dietro, lungo la linea di tiro, più lontano scoppia il colpo; un
// mirino mostra dove). Il colore del colpo dipende da quale mano sta dietro:
// destra dietro = azzurro, sinistra dietro = arancio. Lo scoppio distrugge i
// bersagli del suo colore che ha attorno; quelli dell'altro colore restano.
//
// Punti per bersaglio: 1 se intercettato entro 6 m, 2 entro 12 m, 3 oltre
// (anticipare paga). La serie dura un tempo fisso; ogni 15 s si sale di
// livello: bersagli più veloci, più fitti e più numerosi insieme.

import { between, mean, median, r1, r3, roundOrNull } from './targetEngine.js?v=1.3.28';

export const INTERCEPT_DRILL_KEY = 'neuro_intercept';
export const INTERCEPT_DRILL_VERSION = 1;

export const COLORS = Object.freeze({
  blue: { label: 'azzurro', hex: '#36b4ff', hand: 'right' },
  orange: { label: 'arancio', hex: '#ff8a1f', hand: 'left' },
});
export const COLOR_KEYS = Object.freeze(Object.keys(COLORS));

export const SPAWN_Z = -24; // fondo del tunnel
export const ESCAPE_Z = -1; // oltre questa linea il bersaglio è sfuggito
export const TARGET_RADIUS_M = 0.13;
export const SHOT_SPEED = 32; // m/s
export const SHOT_COOLDOWN_S = 0.3;
export const DEPTH_MIN_M = 1.5;
export const DEPTH_MAX_M = 22;
export const SEPARATION_MIN_M = 0.05; // distanza tra le mani lungo la linea di tiro
export const SEPARATION_MAX_M = 0.7;
export const LEVEL_EVERY_S = 15;
export const MAX_TARGETS = 200; // limite delle prove per sessione nel database
export const READY_S = 1.5;
const NEAR_RAY_M = 0.8; // per stimare l'errore di profondità di un colpo

export const DURATIONS = Object.freeze({
  short: { label: '90 secondi', seconds: 90 },
  medium: { label: '2 minuti', seconds: 120 },
  full: { label: '3 minuti', seconds: 180 },
});
export const START_LEVELS = Object.freeze({
  easy: { label: 'Livello 1', level: 1 },
  medium: { label: 'Livello 3', level: 3 },
  hard: { label: 'Livello 5', level: 5 },
});

export function normalizeInterceptSettings(raw = {}) {
  return {
    duration: DURATIONS[raw.duration] ? raw.duration : 'medium',
    start: START_LEVELS[raw.start] ? raw.start : 'easy',
  };
}

export function levelParams(level) {
  const l = Math.max(1, level) - 1;
  return {
    speed: r3(3 * 1.1 ** l), // m/s
    interval: r3(Math.max(0.35, 1.6 * 0.88 ** l)), // s tra un bersaglio e il successivo
    concurrent: Math.min(10, 1 + Math.floor(l * 0.75)), // bersagli in volo insieme
  };
}

// Raggio dello scoppio: cresce con la distanza (a 2 m circa 0,4 m, a 20 m 0,85 m).
export function burstRadius(depth) {
  return r3(0.35 + 0.025 * depth);
}

export function pointsForDistance(distance) {
  return distance >= 12 ? 3 : distance >= 6 ? 2 : 1;
}

// Profondità del colpo dalla distanza tra le mani lungo la linea di tiro.
export function depthFromSeparation(separation) {
  const u = Math.min(1, Math.max(0, (separation - SEPARATION_MIN_M) / (SEPARATION_MAX_M - SEPARATION_MIN_M)));
  return r3(DEPTH_MIN_M + u * (DEPTH_MAX_M - DEPTH_MIN_M));
}

function norm(v) {
  const l = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / l, y: v.y / l, z: v.z / l };
}

export function colorForHand(hand) {
  return hand === 'left' ? 'orange' : 'blue';
}

// Dalle due mani (posizione + direzione di puntamento, coordinate corpo: −z avanti)
// ricava chi spara, la direzione, la profondità e il colore del colpo.
// hands: [{ id, hand, x, y, z, dir: { x, y, z } }]
export function aimFromHands(hands) {
  const valid = hands.filter(h => h && h.dir);
  if (!valid.length) return null;
  if (valid.length === 1) {
    const only = valid[0];
    return { shooter: only, front: null, origin: { x: only.x, y: only.y, z: only.z }, dir: norm(only.dir), separation: 0, depth: DEPTH_MIN_M, color: colorForHand(only.hand) };
  }
  const [a, b] = valid;
  const rear = a.z >= b.z ? a : b; // più arretrata = z maggiore
  const front = rear === a ? b : a;
  const dir = norm(rear.dir);
  const separation = (front.x - rear.x) * dir.x + (front.y - rear.y) * dir.y + (front.z - rear.z) * dir.z;
  return {
    shooter: rear,
    front,
    origin: { x: rear.x, y: rear.y, z: rear.z },
    dir,
    separation: r3(separation),
    depth: depthFromSeparation(separation),
    color: colorForHand(rear.hand),
  };
}

export function targetPositionAt(target, t) {
  const dt = t - target.t0;
  return {
    x: target.spawn.x + target.velocity.x * dt,
    y: target.spawn.y + target.velocity.y * dt,
    z: target.spawn.z + target.velocity.z * dt,
  };
}

// Bersaglio: parte dal fondo del tunnel e arriva dritto in una zona davanti all'atleta.
export function generateTarget(level, body, rng = Math.random) {
  const { speed } = levelParams(level);
  const spawn = { x: between(rng, [-1.4, 1.4]), y: between(rng, [0.7, 2.6]), z: SPAWN_Z };
  const end = { x: between(rng, [-0.9, 0.9]), y: between(rng, [body.shoulderY - 0.6, body.shoulderY + 0.5]), z: ESCAPE_Z };
  const d = norm({ x: end.x - spawn.x, y: end.y - spawn.y, z: end.z - spawn.z });
  return {
    color: COLOR_KEYS[Math.floor(rng() * COLOR_KEYS.length)],
    speed,
    spawn: { x: r3(spawn.x), y: r3(spawn.y), z: SPAWN_Z },
    velocity: { x: d.x * speed, y: d.y * speed, z: d.z * speed },
  };
}

// --- Riepilogo ---------------------------------------------------------------------

export function summarizeInterceptTrials(trials, shots, extra = {}) {
  const hits = trials.filter(t => t.outcome === 'hit');
  const distances = hits.map(t => t.distanceM);
  const errors = shots.filter(s => s.depthErrorCm != null).map(s => Math.abs(s.depthErrorCm));
  const scoring = shots.filter(s => s.hits > 0);
  return {
    trialCount: trials.length,
    hits: hits.length,
    escaped: trials.filter(t => t.outcome === 'escaped').length,
    score: extra.score ?? 0,
    durationS: extra.durationS ?? null,
    levelReached: extra.levelReached ?? null,
    shots: shots.length,
    scoringShots: scoring.length,
    accuracyPct: shots.length ? r1((100 * scoring.length) / shots.length) : null,
    // Colpi con il colore sbagliato vicino a un bersaglio dell'altro colore.
    wrongColorShots: shots.filter(s => s.wrongColor).length,
    multiHitShots: shots.filter(s => s.hits > 1).length,
    meanHitDistanceM: hits.length ? r3(mean(distances)) : null,
    maxHitDistanceM: hits.length ? r3(Math.max(...distances)) : null,
    // Errore di profondità (lungo la linea di tiro) rispetto al bersaglio dello
    // stesso colore più vicino alla linea: misura la stima della distanza.
    meanErrorCm: errors.length ? r1(mean(errors)) : null,
    medianErrorCm: errors.length ? r1(median(errors)) : null,
  };
}

// --- Serie -----------------------------------------------------------------------
//
// ready (1,5 s) → play → summary allo scadere del tempo o a MAX_TARGETS bersagli
// risolti. Ogni bersaglio diventa una prova (colpito o sfuggito); i colpi sparati
// sono riassunti nel riepilogo.

export function createInterceptSeries({ settings, body, rng = Math.random }) {
  let state = 'idle';
  let stateSince = 0;
  let playStart = 0;
  let startedAt = null;
  let summary = null;
  let trials = [];
  let shots = [];
  let targets = [];
  let pendingShots = [];
  let nextSpawnAt = 0;
  let nextId = 1;
  let score = 0;
  let lastShotAt = -Infinity;
  const durationS = (DURATIONS[settings.duration] || DURATIONS.medium).seconds;
  const startLevel = (START_LEVELS[settings.start] || START_LEVELS.easy).level;

  function setState(next, now) {
    state = next;
    stateSince = now;
  }

  function levelAt(now) {
    return startLevel + (state === 'play' ? Math.floor(Math.max(0, now - playStart) / LEVEL_EVERY_S) : 0);
  }

  function start(now) {
    trials = [];
    shots = [];
    targets = [];
    pendingShots = [];
    summary = null;
    score = 0;
    lastShotAt = -Infinity;
    startedAt = new Date().toISOString();
    setState('ready', now);
  }

  function spawn(now) {
    const level = levelAt(now);
    const generated = generateTarget(level, body, rng);
    targets.push({ id: nextId++, t0: now, level, ...generated });
  }

  function record(target, outcome, extra = {}) {
    const trial = {
      index: trials.length + 1,
      outcome,
      color: target.color,
      level: target.level,
      speed: target.speed,
      spawnS: r3(target.t0 - playStart),
      points: 0,
      distanceM: null,
      shotHand: '',
      position: null,
      ...extra,
    };
    trials.push(trial);
    return trial;
  }

  // Spara un colpo. aim: { origin, dir, depth, color, hand }.
  function fire(now, aim) {
    if (state !== 'play' || !aim) return null;
    if (now - lastShotAt < SHOT_COOLDOWN_S) return null;
    lastShotAt = now;
    const depth = Math.min(DEPTH_MAX_M, Math.max(DEPTH_MIN_M, aim.depth));
    const dir = norm(aim.dir);
    const shot = {
      id: shots.length + pendingShots.length + 1,
      firedAt: now,
      burstAt: now + depth / SHOT_SPEED,
      origin: { ...aim.origin },
      dir,
      depth: r3(depth),
      color: aim.color,
      hand: aim.hand || '',
      point: { x: aim.origin.x + dir.x * depth, y: aim.origin.y + dir.y * depth, z: aim.origin.z + dir.z * depth },
    };
    pendingShots.push(shot);
    return shot;
  }

  function burst(shot) {
    const t = shot.burstAt;
    const radius = burstRadius(shot.depth);
    const hitTrials = [];
    let wrongColor = false;
    let best = null; // stesso colore, più vicino alla linea di tiro
    for (const target of [...targets]) {
      if (target.t0 > t) continue;
      const p = targetPositionAt(target, t);
      const rel = { x: p.x - shot.origin.x, y: p.y - shot.origin.y, z: p.z - shot.origin.z };
      const along = rel.x * shot.dir.x + rel.y * shot.dir.y + rel.z * shot.dir.z;
      const lateral = Math.hypot(rel.x - along * shot.dir.x, rel.y - along * shot.dir.y, rel.z - along * shot.dir.z);
      const distance = Math.hypot(p.x - shot.point.x, p.y - shot.point.y, p.z - shot.point.z);
      if (target.color !== shot.color) {
        if (distance <= radius) wrongColor = true;
        continue;
      }
      if (along > 0 && lateral <= NEAR_RAY_M && (!best || lateral < best.lateral)) best = { lateral, along };
      if (distance <= radius) {
        const reach = Math.hypot(p.x, p.z); // distanza dall'atleta sul piano orizzontale
        const points = pointsForDistance(reach);
        score += points;
        targets = targets.filter(x => x !== target);
        hitTrials.push(record(target, 'hit', {
          points,
          distanceM: r3(reach),
          shotHand: shot.hand,
          shotDepthM: shot.depth,
          position: { x: r3(p.x), y: r3(p.y), z: r3(p.z) },
          timeToHitMs: Math.round((t - target.t0) * 1000),
        }));
      }
    }
    const summaryShot = {
      index: shots.length + 1,
      color: shot.color,
      hand: shot.hand,
      depthM: shot.depth,
      hits: hitTrials.length,
      wrongColor: wrongColor && !hitTrials.length,
      depthErrorCm: best ? r1((shot.depth - best.along) * 100) : null,
    };
    shots.push(summaryShot);
    return { shot: summaryShot, point: shot.point, color: shot.color, radius, hitTrials };
  }

  function finish(now, interrupted) {
    summary = {
      ...summarizeInterceptTrials(trials, shots, {
        score,
        durationS: r1(Math.min(durationS, now - playStart)),
        levelReached: levelAt(Math.min(now, playStart + durationS - 1e-6)),
      }),
      plannedDurationS: durationS,
      interrupted,
    };
    targets = [];
    pendingShots = [];
    setState('summary', now);
    return {
      type: 'completed',
      session: {
        drillKey: INTERCEPT_DRILL_KEY,
        startedAt,
        completedAt: new Date().toISOString(),
        settings: {
          ...settings,
          drillVersion: INTERCEPT_DRILL_VERSION,
          durationS,
          startLevel,
          levelEveryS: LEVEL_EVERY_S,
          depthRangeM: [DEPTH_MIN_M, DEPTH_MAX_M],
          separationRangeM: [SEPARATION_MIN_M, SEPARATION_MAX_M],
          body: { reachM: body.reachM, shoulderY: body.shoulderY, usedArms: Boolean(body.usedArms) },
        },
        summary,
        trials: [...trials],
      },
    };
  }

  function interrupt(now) {
    if (state === 'idle' || state === 'summary') return null;
    if (!trials.length && !shots.length) {
      targets = [];
      pendingShots = [];
      setState('idle', now);
      return { type: 'cancelled' };
    }
    return finish(now, true);
  }

  function snapshot(now) {
    return targets.map(target => ({ id: target.id, color: target.color, position: targetPositionAt(target, now) }));
  }

  // Avanza il tempo. Restituisce { state, events, completed, targets, shots, level, remainingS }.
  function update(now) {
    const events = [];
    let completed = null;

    if (state === 'ready' && now - stateSince >= READY_S) {
      setState('play', now);
      playStart = now;
      nextSpawnAt = now + 0.4;
    }

    if (state === 'play') {
      // Scoppi arrivati a destinazione, in ordine di tempo.
      pendingShots.sort((a, b) => a.burstAt - b.burstAt);
      while (pendingShots.length && pendingShots[0].burstAt <= now) {
        const shot = pendingShots.shift();
        // Bersagli già sfuggiti prima dello scoppio.
        for (const target of [...targets]) {
          if (targetPositionAt(target, shot.burstAt).z >= ESCAPE_Z) {
            targets = targets.filter(x => x !== target);
            events.push({ type: 'escaped', trial: record(target, 'escaped') });
          }
        }
        events.push({ type: 'burst', ...burst(shot) });
      }
      for (const target of [...targets]) {
        if (targetPositionAt(target, now).z >= ESCAPE_Z) {
          targets = targets.filter(x => x !== target);
          events.push({ type: 'escaped', trial: record(target, 'escaped') });
        }
      }
      const level = levelAt(now);
      const params = levelParams(level);
      if (now >= nextSpawnAt && targets.length < params.concurrent) {
        spawn(now);
        nextSpawnAt = now + params.interval * between(rng, [0.8, 1.2]);
        events.push({ type: 'spawn' });
      }
      if (now - playStart >= durationS || trials.length >= MAX_TARGETS) {
        completed = finish(now, false);
        events.push({ type: 'completed' });
      }
    }

    return {
      state,
      events,
      completed,
      targets: snapshot(now),
      shots: pendingShots.map(s => {
        const k = Math.min(1, (now - s.firedAt) / (s.burstAt - s.firedAt || 1));
        return { id: s.id, color: s.color, position: { x: s.origin.x + s.dir.x * s.depth * k, y: s.origin.y + s.dir.y * s.depth * k, z: s.origin.z + s.dir.z * s.depth * k } };
      }),
      level: levelAt(now),
      remainingS: state === 'play' ? Math.max(0, durationS - (now - playStart)) : durationS,
    };
  }

  // Bersagli in volo all'istante attuale, senza far avanzare la serie.
  function peek(now) {
    return snapshot(now);
  }

  return {
    start,
    update,
    fire,
    interrupt,
    peek,
    get state() { return state; },
    get trials() { return trials; },
    get shots() { return shots; },
    get summary() { return summary; },
    get score() { return score; },
    get settings() { return settings; },
    get body() { return body; },
  };
}
