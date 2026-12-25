// VR Lab · Filtro — attenzione selettiva, inibizione e cambio di regola.
// Funzioni pure (nessuna dipendenza da three), verificabili con Node.
//
// Cubi rosa e azzurri arrivano da lontano verso l'atleta. Sotto, due frecce
// colorate danno la regola: ogni freccia indica «i cubi di questo colore che
// arrivano da questa parte» (destra/sinistra, sopra/sotto, rispetto al centro
// del corpo). Un cubo va colpito se rispetta almeno una delle due frecce;
// tutti gli altri vanno lasciati passare.
//
//   colpito giusto  → punti (da +1 a +6 secondo la serie di colpi giusti,
//                     moltiplicati per il livello: doppi al 2, tripli al 3…,
//                     al massimo ×6 dal livello 6 in poi)
//   colpito sbagliato → errore di commissione, −1 vita, la serie riparte
//   giusto non colpito → omissione, −1 vita, la serie riparte
//   sbagliato lasciato passare → corretto (nessun punto)
//
// I cubi arrivano in quattro posizioni, una per quadrante attorno al centro, e
// viaggiano paralleli alla corsia (dritti verso l'atleta). La regola cambia ogni
// 8 cubi (pausa di 1,5 s per leggerla). Ogni 2 regole si sale di livello: cubi
// più veloci e più ravvicinati; dal livello impostato ruota tutto insieme, il
// tunnel da cui escono i cubi, il riquadro delle frecce e la disposizione dei
// cubi (a 45° i quattro quadranti diventano un rombo). I cubi invece restano
// dritti, senza girare su sé stessi. La serie finisce a vite esaurite o dopo
// 200 cubi.

import {
  between,
  closestApproach,
  mean,
  r1,
  r3,
  roundOrNull,
} from './targetEngine.js?v=1.3.29';

export const FILTER_DRILL_KEY = 'neuro_filter';
export const FILTER_DRILL_VERSION = 3;

export const COLORS = Object.freeze({
  pink: { label: 'rosa', hex: 0xff2d95, css: '#ff2d95' },
  blue: { label: 'azzurro', hex: 0x2d9bff, css: '#2d9bff' },
});
const COLOR_KEYS = Object.keys(COLORS);

export const CUBE_SIZE_M = 0.17;
export const CUBE_HIT_RADIUS_M = 0.09 + 0.05; // mezzo cubo + zona della mano
export const SPAWN_Z = -9;
export const MAX_CUBES = 200; // limite delle prove per sessione nel database
export const CUBES_PER_RULE = 8;
export const RULES_PER_LEVEL = 2;
export const RULE_PAUSE_S = 1.5;
export const MAX_POINTS = 6;
export const MAX_MULTIPLIER = 6; // il moltiplicatore di livello si ferma qui
const SLOT_JITTER_M = 0.03;
const PASSED_BEHIND_M = 0.45; // oltre il piano di arrivo: il cubo è passato
const VALID_SHARE = 0.5;

export const LIVES = Object.freeze([3, 5]);
export const START_LEVELS = Object.freeze({
  easy: { label: 'Facile', level: 1 },
  medium: { label: 'Medio', level: 3 },
  hard: { label: 'Difficile', level: 5 },
});
export const ROTATION_FROM = Object.freeze({
  never: { label: 'Mai', level: Infinity },
  level4: { label: 'Dal livello 4', level: 4 },
  always: { label: 'Sempre', level: 1 },
});

export function levelParams(level) {
  const l = Math.max(1, level) - 1;
  return {
    speed: r3(3.2 * 1.1 ** l), // m/s
    interval: r3(Math.max(0.42, 1.1 * 0.91 ** l)), // s tra un cubo e l'altro
  };
}

export function normalizeFilterSettings(raw = {}) {
  const lives = Number(raw.lives);
  return {
    lives: LIVES.includes(lives) ? lives : 5,
    start: START_LEVELS[raw.start] ? raw.start : 'easy',
    rotation: ROTATION_FROM[raw.rotation] ? raw.rotation : 'level4',
  };
}

// --- Regola -------------------------------------------------------------------------

// Direzione (unitaria, piano x–y, +x destra, +y alto) di una freccia ruotata.
export function arrowVector(baseDeg, rotationDeg) {
  const a = ((baseDeg + rotationDeg) * Math.PI) / 180;
  return { x: r3(Math.cos(a)), y: r3(Math.sin(a)) };
}

// Una freccia orizzontale (0° destra / 180° sinistra) e una verticale (90° su /
// 270° giù), ciascuna con il suo colore; rotationDeg ruota il riquadro intero.
export function createRule(level, rotationFromLevel, rng = Math.random, previous = null) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    let rotationDeg = 0;
    if (level >= rotationFromLevel) {
      const max = level >= rotationFromLevel + 3 ? 90 : 60;
      const steps = [];
      for (let d = 15; d <= max; d += 15) steps.push(d, -d);
      rotationDeg = steps[Math.floor(rng() * steps.length)];
    }
    const arrows = [
      { color: COLOR_KEYS[Math.floor(rng() * 2)], baseDeg: rng() < 0.5 ? 0 : 180 },
      { color: COLOR_KEYS[Math.floor(rng() * 2)], baseDeg: rng() < 0.5 ? 90 : 270 },
    ].map(a => ({ ...a, vector: arrowVector(a.baseDeg, rotationDeg) }));
    const rule = { rotationDeg, arrows };
    if (!previous || ruleKey(rule) !== ruleKey(previous)) return rule;
  }
  return null;
}

function ruleKey(rule) {
  return `${rule.rotationDeg}|${rule.arrows.map(a => `${a.color}${a.baseDeg}`).join('|')}`;
}

// Posizione relativa al centro del corpo (x, y) nel piano di arrivo.
export function isValidCube(rule, color, rel) {
  return rule.arrows.some(a => a.color === color && rel.x * a.vector.x + rel.y * a.vector.y > 0);
}

// Centro del corpo e zona di arrivo dei cubi (davanti all'atleta, a portata):
// quattro posizioni, una per quadrante: ±slotX dal centro in orizzontale, la fila
// alta a slotTop sopra il centro (più staccata, per non confonderla con le
// frecce) e quella bassa a slotBottom sotto.
export function arrivalFrame(body) {
  return {
    center: { x: 0, y: body.shoulderY - 0.08 },
    z: r3(-body.reachM * 0.72),
    slotX: r3(body.reachM * 0.38),
    slotTop: r3(body.reachM * 0.45),
    slotBottom: r3(body.reachM * 0.3),
  };
}

export function levelMultiplier(level) {
  return Math.min(MAX_MULTIPLIER, Math.max(1, level));
}

// Ruota un punto del piano (x destra, y alto) di deg gradi in senso antiorario.
export function rotatePoint(p, deg) {
  const a = (deg * Math.PI) / 180;
  return { x: p.x * Math.cos(a) - p.y * Math.sin(a), y: p.x * Math.sin(a) + p.y * Math.cos(a) };
}

// Sceglie quadrante e colore; validità decisa prima (circa metà giusti). La
// disposizione dei quadranti ruota insieme al riquadro delle frecce.
export function generateCube(rule, body, rng = Math.random) {
  const frame = arrivalFrame(body);
  const wantValid = rng() < VALID_SHARE;
  const options = [];
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const color of COLOR_KEYS) {
        const local = { x: sx * frame.slotX, y: sy > 0 ? frame.slotTop : -frame.slotBottom };
        const rel = rotatePoint(local, rule.rotationDeg);
        if (isValidCube(rule, color, rel) === wantValid) options.push({ color, quadrant: `${sy > 0 ? 'alto' : 'basso'}-${sx > 0 ? 'destra' : 'sinistra'}`, local });
      }
    }
  }
  if (!options.length) return null;
  const pick = options[Math.floor(rng() * options.length)];
  const local = {
    x: pick.local.x + between(rng, [-SLOT_JITTER_M, SLOT_JITTER_M]),
    y: pick.local.y + between(rng, [-SLOT_JITTER_M, SLOT_JITTER_M]),
  };
  const rel = rotatePoint(local, rule.rotationDeg);
  return {
    color: pick.color,
    valid: wantValid,
    quadrant: pick.quadrant,
    rel: { x: r3(rel.x), y: r3(rel.y) },
    arrival: { x: r3(frame.center.x + rel.x), y: r3(frame.center.y + rel.y), z: frame.z },
  };
}

// Il cubo viaggia dritto lungo la corsia, parallelo agli altri, fino al suo punto di arrivo.
export function cubePositionAt(cube, t) {
  const s = (t - cube.t0) / cube.travelS;
  return {
    x: cube.spawn.x + (cube.arrival.x - cube.spawn.x) * s,
    y: cube.spawn.y + (cube.arrival.y - cube.spawn.y) * s,
    z: cube.spawn.z + (cube.arrival.z - cube.spawn.z) * s,
  };
}

export function pointsForStreak(streak) {
  return Math.min(MAX_POINTS, 1 + Math.floor(streak / 4));
}

// --- Riepilogo ---------------------------------------------------------------------

const SWITCH_WINDOW = 3; // primi cubi dopo un cambio di regola

function errorRate(items) {
  if (!items.length) return null;
  return r1((100 * items.filter(t => t.outcome === 'wrong' || t.outcome === 'miss').length) / items.length);
}

export function summarizeFilterTrials(trials, extra = {}) {
  const count = key => trials.filter(t => t.outcome === key).length;
  const valid = trials.filter(t => t.valid);
  const invalid = trials.filter(t => !t.valid);
  const hits = count('hit');
  const wrong = count('wrong');
  const misses = count('miss');
  const rejected = count('rejected');
  const early = trials.filter(t => t.sinceRule < SWITCH_WINDOW);
  const later = trials.filter(t => t.sinceRule >= SWITCH_WINDOW);
  const earlyRate = errorRate(early);
  const laterRate = errorRate(later);
  const rotated = trials.filter(t => t.rotationDeg !== 0);
  const straight = trials.filter(t => t.rotationDeg === 0);
  return {
    trialCount: trials.length,
    hits,
    wrong,
    misses,
    rejected,
    accuracyPct: trials.length ? r1((100 * (hits + rejected)) / trials.length) : null,
    commissionPct: invalid.length ? r1((100 * wrong) / invalid.length) : null,
    omissionPct: valid.length ? r1((100 * misses) / valid.length) : null,
    switchErrorPct: earlyRate,
    steadyErrorPct: laterRate,
    switchCostPct: earlyRate != null && laterRate != null ? r1(earlyRate - laterRate) : null,
    rotatedErrorPct: errorRate(rotated),
    straightErrorPct: errorRate(straight),
    meanLeadMs: roundOrNull(mean(trials.filter(t => t.outcome === 'hit').map(t => t.leadMs))),
    score: extra.score ?? 0,
    maxStreak: extra.maxStreak ?? 0,
    levelReached: extra.level ?? null,
    rules: extra.rules ?? 0,
    durationS: extra.durationS ?? null,
    livesLeft: extra.lives ?? null,
    // Colonne del database pensate per l'errore in cm: qui non applicabili.
    meanErrorCm: null,
    medianErrorCm: null,
  };
}

// --- Serie -----------------------------------------------------------------------
//
// rule (pausa 1,5 s, nuova regola visibile) → play (8 cubi, uno ogni `interval`)
//   → clearing (attende che i cubi in volo passino) → rule … → summary
// La serie finisce a vite esaurite o a MAX_CUBES cubi. start() avvia, interrupt()
// chiude con i cubi già risolti. hands: [{ id, hand, x, y, z }] in coordinate corpo.

export function createFilterSeries({ settings, body, rng = Math.random }) {
  let state = 'idle';
  let stateSince = 0;
  let startedAtMs = 0;
  let startedAt = null;
  let summary = null;
  let trials = [];
  let cubes = []; // in volo
  let nextId = 1;
  let rule = null;
  let ruleIndex = 0;
  let spawnedInRule = 0;
  let nextSpawnAt = 0;
  let level = 1;
  let lives = settings.lives;
  let score = 0;
  let streak = 0;
  let maxStreak = 0;
  let spawnedTotal = 0;
  let prevHands = new Map();
  let prevNow = 0;
  let lastTrial = null;

  const startLevel = START_LEVELS[settings.start]?.level || 1;
  const rotationFrom = ROTATION_FROM[settings.rotation]?.level ?? 4;
  const frame = arrivalFrame(body);

  function setState(next, now) {
    state = next;
    stateSince = now;
  }

  function newRule(now, events) {
    level = startLevel + Math.floor(ruleIndex / RULES_PER_LEVEL);
    rule = createRule(level, rotationFrom, rng, rule) || rule;
    ruleIndex += 1;
    spawnedInRule = 0;
    events.push('rule');
    setState('rule', now);
  }

  function start(now) {
    trials = [];
    cubes = [];
    summary = null;
    lastTrial = null;
    rule = null;
    ruleIndex = 0;
    lives = settings.lives;
    score = 0;
    streak = 0;
    maxStreak = 0;
    spawnedTotal = 0;
    prevHands = new Map();
    startedAt = new Date().toISOString();
    startedAtMs = now;
    const events = [];
    newRule(now, events);
  }

  function spawn(now) {
    const generated = generateCube(rule, body, rng);
    if (!generated) return;
    const { speed } = levelParams(level);
    const spawnPoint = { x: generated.arrival.x, y: generated.arrival.y, z: SPAWN_Z };
    const distance = Math.hypot(
      generated.arrival.x - spawnPoint.x,
      generated.arrival.y - spawnPoint.y,
      generated.arrival.z - spawnPoint.z,
    );
    cubes.push({
      id: nextId++,
      ...generated,
      spawn: spawnPoint,
      t0: now,
      travelS: distance / speed,
      speed,
      level,
      ruleIndex,
      sinceRule: spawnedInRule,
      rotationDeg: rule.rotationDeg,
      prev: null,
      // Rotazione propria del cubo (solo grafica).
    });
    spawnedInRule += 1;
    spawnedTotal += 1;
  }

  function resolve(now, cube, outcome, hit = null) {
    cubes = cubes.filter(c => c !== cube);
    let points = 0;
    if (outcome === 'hit') {
      points = pointsForStreak(streak) * levelMultiplier(cube.level);
      score += points;
      streak += 1;
      maxStreak = Math.max(maxStreak, streak);
    } else if (outcome === 'wrong' || outcome === 'miss') {
      lives = Math.max(0, lives - 1);
      streak = 0;
    }
    const tArrive = cube.t0 + cube.travelS;
    lastTrial = {
      index: trials.length + 1,
      ruleIndex: cube.ruleIndex,
      sinceRule: cube.sinceRule,
      level: cube.level,
      rotationDeg: cube.rotationDeg,
      color: cube.color,
      valid: cube.valid,
      rel: cube.rel,
      quadrant: cube.quadrant,
      speed: cube.speed,
      outcome,
      points,
      hand: hit?.hand || '',
      leadMs: hit ? Math.round((tArrive - hit.t) * 1000) : null,
      contact: hit ? { x: r3(hit.position.x), y: r3(hit.position.y), z: r3(hit.position.z) } : null,
    };
    trials.push(lastTrial);
    return lastTrial;
  }

  function finish(now, interrupted) {
    summary = {
      ...summarizeFilterTrials(trials, {
        score,
        maxStreak,
        level,
        rules: ruleIndex,
        lives,
        durationS: r1(now - startedAtMs),
      }),
      plannedLives: settings.lives,
      interrupted,
    };
    cubes = [];
    setState('summary', now);
    return {
      type: 'completed',
      session: {
        drillKey: FILTER_DRILL_KEY,
        startedAt,
        completedAt: new Date().toISOString(),
        settings: {
          ...settings,
          drillVersion: FILTER_DRILL_VERSION,
          startLevel,
          rotationFromLevel: Number.isFinite(rotationFrom) ? rotationFrom : null,
          cubesPerRule: CUBES_PER_RULE,
          hitRadiusM: CUBE_HIT_RADIUS_M,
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
      cubes = [];
      setState('idle', now);
      return { type: 'cancelled' };
    }
    return finish(now, true);
  }

  function detectContacts(now, hands) {
    const results = [];
    for (const cube of [...cubes]) {
      const current = cubePositionAt(cube, now);
      let best = null;
      if (cube.prev) {
        for (const hand of hands) {
          const prev = prevHands.get(hand.id);
          if (!prev) continue;
          const { distance, s } = closestApproach(prev, hand, cube.prev, current);
          if (distance <= CUBE_HIT_RADIUS_M && (!best || s < best.s)) best = { s, hand };
        }
      }
      cube.prev = current;
      if (best) {
        const t = prevNow + best.s * (now - prevNow);
        results.push({ cube, hit: { t, hand: best.hand.hand || '', position: cubePositionAt(cube, t) } });
      }
    }
    return results;
  }

  function applyOutcome(now, cube, outcome, hit, events) {
    const trial = resolve(now, cube, outcome, hit);
    events.push({ type: outcome, trial, cube });
    return trial;
  }

  function checkEnd(now, events) {
    if (lives <= 0 || trials.length >= MAX_CUBES) {
      events.push({ type: 'completed' });
      return finish(now, false);
    }
    return null;
  }

  // Avanza il tempo. Restituisce { state, events, cubes } con le posizioni attuali.
  function update(now, hands = []) {
    const events = [];
    let completed = null;

    if (state === 'rule' && now - stateSince >= RULE_PAUSE_S) {
      setState('play', now);
      nextSpawnAt = now;
    }

    if (state === 'play') {
      const { interval } = levelParams(level);
      while (now >= nextSpawnAt && spawnedInRule < CUBES_PER_RULE && spawnedTotal < MAX_CUBES) {
        spawn(nextSpawnAt);
        nextSpawnAt += interval * between(rng, [0.8, 1.2]);
      }
      if (spawnedInRule >= CUBES_PER_RULE || spawnedTotal >= MAX_CUBES) setState('clearing', now);
    }

    if (state === 'play' || state === 'clearing') {
      for (const { cube, hit } of detectContacts(now, hands)) {
        applyOutcome(now, cube, cube.valid ? 'hit' : 'wrong', hit, events);
      }
      for (const cube of [...cubes]) {
        if (cubePositionAt(cube, now).z > cube.arrival.z + PASSED_BEHIND_M) {
          applyOutcome(now, cube, cube.valid ? 'miss' : 'rejected', null, events);
        }
      }
      completed = checkEnd(now, events);
      if (!completed && state === 'clearing' && !cubes.length) newRule(now, events);
    }

    prevHands = new Map(hands.map(h => [h.id, { x: h.x, y: h.y, z: h.z }]));
    prevNow = now;
    return {
      state,
      events,
      completed,
      cubes: cubes.map(c => ({ id: c.id, color: c.color, position: cubePositionAt(c, now), age: now - c.t0 })),
    };
  }

  // Anteprima desktop: clic su un cubo già vicino (entro 2,5 m dal piano di arrivo).
  function clickCube(now, id) {
    if (state !== 'play' && state !== 'clearing') return null;
    const cube = cubes.find(c => c.id === id);
    if (!cube) return null;
    const position = cubePositionAt(cube, now);
    if (position.z < cube.arrival.z - 2.5) return null;
    const events = [];
    applyOutcome(now, cube, cube.valid ? 'hit' : 'wrong', { t: now, hand: 'mouse', position }, events);
    const completed = checkEnd(now, events);
    return { events, completed };
  }

  return {
    start,
    update,
    interrupt,
    clickCube,
    get state() { return state; },
    get rule() { return rule; },
    get trials() { return trials; },
    get lastTrial() { return lastTrial; },
    get summary() { return summary; },
    get lives() { return lives; },
    get score() { return score; },
    get streak() { return streak; },
    get level() { return level; },
    get ruleIndex() { return ruleIndex; },
    get settings() { return settings; },
    get body() { return body; },
  };
}
