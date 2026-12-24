// VR Lab · Contrordine — inibizione della risposta (paradigma stop-signal).
// Funzioni pure (nessuna dipendenza da three), verificabili con Node.
//
// Palle blu arrivano da lontano verso l'atleta, a portata di braccio: vanno
// toccate. Una parte di esse, durante il volo, diventa arancione: il «via» è
// revocato e la palla va lasciata passare.
//
//   blu toccata          → +1 punto
//   blu lasciata passare → mancata, −1 vita
//   arancione toccata    → errore di inibizione, −1 vita
//   arancione evitata    → +1 punto
//
// Il momento del cambio di colore si adatta all'atleta (scala 1-su/1-giù, come
// nei test stop-signal): ogni arancione evitata sposta il cambio 50 ms più
// vicino all'arrivo (più difficile), ogni arancione toccata lo allontana di
// 50 ms. Il preavviso a cui la scala si assesta misura quanto tardi si riesce
// ancora a fermare il braccio: più basso è, meglio è.
// Ogni 10 palle si sale di livello (palle più veloci e più fitte). La serie
// finisce a vite esaurite o dopo 200 palle.

import { between, closestApproach, mean, median, r1, r3, roundOrNull } from './targetEngine.js?v=1.3.25';

export const STOP_DRILL_KEY = 'neuro_stop';
export const STOP_DRILL_VERSION = 1;

export const BALL_COLORS = Object.freeze({
  go: { label: 'blu', hex: 0x1f8bff, css: '#1f8bff' },
  stop: { label: 'arancione', hex: 0xff9a1f, css: '#ff9a1f' },
});

export const BALL_RADIUS_M = 0.1;
export const BALL_HIT_RADIUS_M = 0.15; // raggio della palla (0,10) + zona della mano (0,05)
export const SPAWN_Z = -10;
export const MAX_BALLS = 200; // limite delle prove per sessione nel database
export const BALLS_PER_LEVEL = 10;
export const READY_S = 1.5;
export const STOP_SHARE = 0.3;
export const LEAD_START_S = 0.6;
export const LEAD_STEP_S = 0.05;
export const LEAD_RANGE_S = Object.freeze([0.2, 1.6]);
const MIN_BLUE_S = 0.35; // la palla resta blu almeno per questo tempo dopo la partenza
const PASSED_BEHIND_M = 0.45; // oltre il piano di arrivo: la palla è passata

export const LIVES = Object.freeze([10, 5]);
export const START_LEVELS = Object.freeze({
  easy: { label: 'Facile', level: 1 },
  medium: { label: 'Medio', level: 4 },
  hard: { label: 'Difficile', level: 7 },
});

export function levelParams(level) {
  const l = Math.max(1, level) - 1;
  return {
    speed: r3(3.6 * 1.06 ** l), // m/s
    interval: r3(Math.max(0.5, 1.3 * 0.93 ** l)), // s tra una palla e l'altra
  };
}

export function normalizeStopSettings(raw = {}) {
  const lives = Number(raw.lives);
  return {
    lives: LIVES.includes(lives) ? lives : 10,
    start: START_LEVELS[raw.start] ? raw.start : 'easy',
  };
}

// Zona di arrivo delle palle: davanti all'atleta, a portata, più larga di Filtro.
export function arrivalFrame(body) {
  return {
    center: { x: 0, y: body.shoulderY - 0.05 },
    z: r3(-body.reachM * 0.72),
    halfWidth: r3(body.reachM * 0.78),
    halfHeight: r3(body.reachM * 0.55),
  };
}

export function ballPositionAt(ball, t) {
  const s = (t - ball.t0) / ball.travelS;
  return {
    x: ball.spawn.x + (ball.arrival.x - ball.spawn.x) * s,
    y: ball.spawn.y + (ball.arrival.y - ball.spawn.y) * s,
    z: ball.spawn.z + (ball.arrival.z - ball.spawn.z) * s,
  };
}

// Colore visibile all'istante t.
export function ballColorAt(ball, t) {
  return ball.changeAt != null && t >= ball.changeAt ? 'stop' : 'go';
}

function clampLead(lead) {
  return r3(Math.min(LEAD_RANGE_S[1], Math.max(LEAD_RANGE_S[0], lead)));
}

// --- Riepilogo ---------------------------------------------------------------------

export function summarizeStopTrials(trials, extra = {}) {
  const count = key => trials.filter(t => t.outcome === key).length;
  const hits = count('hit');
  const misses = count('miss');
  const wrong = count('wrong');
  const held = count('held');
  const goTrials = trials.filter(t => t.kind === 'go');
  const stopTrials = trials.filter(t => t.kind === 'stop' && t.outcome !== 'hit');
  // Preavviso critico: media dei preavvisi dopo le prime 4 arancioni (scala assestata).
  const settled = stopTrials.slice(4);
  return {
    trialCount: trials.length,
    hits,
    misses,
    wrong,
    held,
    beforeChange: trials.filter(t => t.kind === 'stop' && t.outcome === 'hit').length,
    accuracyPct: trials.length ? r1((100 * (hits + held)) / trials.length) : null,
    stopSuccessPct: stopTrials.length ? r1((100 * held) / stopTrials.length) : null,
    omissionPct: goTrials.length ? r1((100 * misses) / goTrials.length) : null,
    criticalLeadMs: roundOrNull(1000 * mean((settled.length ? settled : stopTrials).map(t => t.leadS))),
    finalLeadMs: extra.leadS != null ? Math.round(extra.leadS * 1000) : null,
    medianContactLeadMs: roundOrNull(median(trials.filter(t => t.outcome === 'hit').map(t => t.contactLeadMs))),
    score: extra.score ?? 0,
    levelReached: extra.level ?? null,
    durationS: extra.durationS ?? null,
    livesLeft: extra.lives ?? null,
    // Colonne del database pensate per l'errore in cm: qui non applicabili.
    meanErrorCm: null,
    medianErrorCm: null,
  };
}

// --- Serie -----------------------------------------------------------------------
//
// ready (1,5 s) → play → summary. start() avvia, interrupt() chiude con le palle
// già risolte. hands: [{ id, hand, x, y, z }] in coordinate corpo.

export function createStopSeries({ settings, body, rng = Math.random }) {
  let state = 'idle';
  let stateSince = 0;
  let startedAtS = 0;
  let startedAt = null;
  let summary = null;
  let trials = [];
  let balls = [];
  let nextId = 1;
  let spawned = 0;
  let nextSpawnAt = 0;
  let lives = settings.lives;
  let score = 0;
  let lead = LEAD_START_S;
  let prevHands = new Map();
  let prevNow = 0;
  let lastTrial = null;

  const startLevel = START_LEVELS[settings.start]?.level || 1;
  const frame = arrivalFrame(body);

  function level() {
    return startLevel + Math.floor(spawned / BALLS_PER_LEVEL);
  }

  function setState(next, now) {
    state = next;
    stateSince = now;
  }

  function start(now) {
    trials = [];
    balls = [];
    summary = null;
    lastTrial = null;
    spawned = 0;
    lives = settings.lives;
    score = 0;
    lead = LEAD_START_S;
    prevHands = new Map();
    startedAt = new Date().toISOString();
    startedAtS = now;
    setState('ready', now);
  }

  function spawn(t) {
    const lvl = level();
    const { speed } = levelParams(lvl);
    let rel = null;
    for (let attempt = 0; attempt < 20 && !rel; attempt += 1) {
      const candidate = {
        x: between(rng, [-frame.halfWidth, frame.halfWidth]),
        y: between(rng, [-frame.halfHeight, frame.halfHeight]),
      };
      if (Math.hypot(candidate.x, candidate.y) >= 0.12) rel = candidate;
    }
    rel ??= { x: frame.halfWidth / 2, y: 0 };
    const arrival = { x: r3(frame.center.x + rel.x), y: r3(frame.center.y + rel.y), z: frame.z };
    const spawnPoint = { x: r3(rel.x * 0.15), y: r3(frame.center.y + 0.3 + rel.y * 0.1), z: SPAWN_Z };
    const distance = Math.hypot(arrival.x - spawnPoint.x, arrival.y - spawnPoint.y, arrival.z - spawnPoint.z);
    const travelS = distance / speed;
    const kind = rng() < STOP_SHARE ? 'stop' : 'go';
    const leadS = kind === 'stop' ? Math.min(clampLead(lead), travelS - MIN_BLUE_S) : null;
    balls.push({
      id: nextId++,
      kind,
      t0: t,
      travelS,
      speed,
      level: lvl,
      rel: { x: r3(rel.x), y: r3(rel.y) },
      arrival,
      spawn: spawnPoint,
      leadS: leadS == null ? null : r3(leadS),
      changeAt: leadS == null ? null : t + travelS - leadS,
      prev: null,
      spin: { x: between(rng, [-3, 3]), y: between(rng, [-3, 3]) },
    });
    spawned += 1;
  }

  function resolve(ball, outcome, hit = null) {
    balls = balls.filter(b => b !== ball);
    let points = 0;
    if (outcome === 'hit' || outcome === 'held') {
      points = 1;
      score += 1;
    } else {
      lives = Math.max(0, lives - 1);
    }
    // Scala adattiva: solo le arancioni viste come tali (toccate dopo il cambio o evitate).
    if (outcome === 'held') lead = clampLead(lead - LEAD_STEP_S);
    if (outcome === 'wrong') lead = clampLead(lead + LEAD_STEP_S);
    const tArrive = ball.t0 + ball.travelS;
    lastTrial = {
      index: trials.length + 1,
      kind: ball.kind,
      level: ball.level,
      speed: ball.speed,
      rel: ball.rel,
      leadS: ball.leadS,
      outcome,
      points,
      hand: hit?.hand || '',
      contactLeadMs: hit ? Math.round((tArrive - hit.t) * 1000) : null,
      // Per le arancioni toccate: quanto dopo il cambio di colore è arrivato il tocco.
      afterChangeMs: hit && ball.changeAt != null ? Math.round((hit.t - ball.changeAt) * 1000) : null,
      contact: hit ? { x: r3(hit.position.x), y: r3(hit.position.y), z: r3(hit.position.z) } : null,
    };
    trials.push(lastTrial);
    return lastTrial;
  }

  function finish(now, interrupted) {
    summary = {
      ...summarizeStopTrials(trials, { score, level: level(), lives, leadS: lead, durationS: r1(now - startedAtS) }),
      plannedLives: settings.lives,
      interrupted,
    };
    balls = [];
    setState('summary', now);
    return {
      type: 'completed',
      session: {
        drillKey: STOP_DRILL_KEY,
        startedAt,
        completedAt: new Date().toISOString(),
        settings: {
          ...settings,
          drillVersion: STOP_DRILL_VERSION,
          startLevel,
          stopShare: STOP_SHARE,
          leadStartS: LEAD_START_S,
          leadStepS: LEAD_STEP_S,
          hitRadiusM: BALL_HIT_RADIUS_M,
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

  function contactOutcome(ball, t) {
    return ballColorAt(ball, t) === 'stop' ? 'wrong' : 'hit';
  }

  function checkEnd(now, events) {
    if (lives <= 0 || trials.length >= MAX_BALLS) {
      events.push({ type: 'completed' });
      return finish(now, false);
    }
    return null;
  }

  // Avanza il tempo. Restituisce { state, events, balls } con posizione e colore.
  function update(now, hands = []) {
    const events = [];
    let completed = null;

    if (state === 'ready' && now - stateSince >= READY_S) {
      setState('play', now);
      nextSpawnAt = now;
    }

    if (state === 'play') {
      while (now >= nextSpawnAt && spawned < MAX_BALLS) {
        spawn(nextSpawnAt);
        nextSpawnAt += levelParams(level()).interval * between(rng, [0.8, 1.2]);
      }
      for (const ball of [...balls]) {
        const current = ballPositionAt(ball, now);
        let best = null;
        if (ball.prev) {
          for (const hand of hands) {
            const prev = prevHands.get(hand.id);
            if (!prev) continue;
            const { distance, s } = closestApproach(prev, hand, ball.prev, current);
            if (distance <= BALL_HIT_RADIUS_M && (!best || s < best.s)) best = { s, hand };
          }
        }
        ball.prev = current;
        if (best) {
          const t = prevNow + best.s * (now - prevNow);
          const hit = { t, hand: best.hand.hand || '', position: ballPositionAt(ball, t) };
          const outcome = contactOutcome(ball, t);
          events.push({ type: outcome, trial: resolve(ball, outcome, hit), ball });
        } else if (current.z > ball.arrival.z + PASSED_BEHIND_M) {
          const outcome = ball.kind === 'stop' ? 'held' : 'miss';
          events.push({ type: outcome, trial: resolve(ball, outcome), ball });
        }
      }
      completed = checkEnd(now, events);
    }

    prevHands = new Map(hands.map(h => [h.id, { x: h.x, y: h.y, z: h.z }]));
    prevNow = now;
    return {
      state,
      events,
      completed,
      balls: balls.map(b => ({ id: b.id, color: ballColorAt(b, now), position: ballPositionAt(b, now), spin: b.spin, age: now - b.t0 })),
    };
  }

  // Anteprima desktop: clic su una palla già vicina (entro 2,5 m dal piano di arrivo).
  function clickBall(now, id) {
    if (state !== 'play') return null;
    const ball = balls.find(b => b.id === id);
    if (!ball) return null;
    const position = ballPositionAt(ball, now);
    if (position.z < ball.arrival.z - 2.5) return null;
    const outcome = contactOutcome(ball, now);
    const events = [{ type: outcome, trial: resolve(ball, outcome, { t: now, hand: 'mouse', position }), ball }];
    const completed = checkEnd(now, events);
    return { events, completed };
  }

  // Palle in volo all'istante now, senza far avanzare la serie (anteprima e prove).
  function peek(now) {
    return balls.map(b => ({ id: b.id, color: ballColorAt(b, now), position: ballPositionAt(b, now) }));
  }

  return {
    start,
    update,
    interrupt,
    clickBall,
    peek,
    get state() { return state; },
    get trials() { return trials; },
    get lastTrial() { return lastTrial; },
    get summary() { return summary; },
    get lives() { return lives; },
    get score() { return score; },
    get level() { return level(); },
    get leadS() { return lead; },
    get settings() { return settings; },
    get body() { return body; },
  };
}
