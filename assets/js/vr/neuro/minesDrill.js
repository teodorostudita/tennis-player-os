// VR Lab · Disinnesco — priorità, consapevolezza periferica e coordinazione.
// Funzioni pure (nessuna dipendenza da three), verificabili con Node.
//
// Attorno all'atleta compaiono mine a portata di braccio, anche ai lati, in alto
// e in basso. Ogni mina nasce verde e, nel suo tempo di detonazione, passa a
// giallo, arancio e rosso; si disinnesca toccandola con il controller. Le mine
// arrivano sempre più fitte: bisogna scegliere ogni volta la più urgente.
// Quando una mina esplode si perde una vita; a vite finite la serie termina
// (con 1 vita, come in gara: alla prima esplosione).
//
// Le mine compaiono sempre più spesso (vedi spawnInterval). Punti per mina: 3 se
// disinnescata nel primo terzo del suo tempo, 2 nel secondo, 1 nell'ultimo.

import {
  between,
  firstContact,
  mean,
  median,
  r1,
  r3,
  roundOrNull,
  sectorFor,
  targetPosition,
} from './targetEngine.js?v=1.3.24';

export const MINES_DRILL_KEY = 'neuro_mines';
export const MINES_DRILL_VERSION = 1;

export const MINE_RADIUS_M = 0.065;
export const MINE_HIT_RADIUS_M = MINE_RADIUS_M + 0.05; // + zona della mano
export const MAX_MINES = 200; // limite delle prove per sessione nel database
export const READY_S = 1.5;
const MIN_SPACING_M = 0.2;
// Frequenza di comparsa crescente nel tempo: 0,75 mine/s all'inizio, +0,15 ogni
// secondo (≈ 2,3/s a 10 s, 3,8/s a 20 s, 5,3/s a 30 s). Come nell'originale la
// serie diventa insostenibile in 30–45 s; 200 mine arrivano a ≈ 46 s.
const BASE_RATE = 0.75;
const RATE_GROWTH = 0.15;

export const FUSES = Object.freeze({
  slow: { label: 'Lenta (5 s)', seconds: 5 },
  medium: { label: 'Media (4 s)', seconds: 4 },
  fast: { label: 'Veloce (3 s)', seconds: 3 },
});

// Settore in cui compaiono le mine (gradi): azimuth ±, elevazione rispetto alle spalle.
export const MINE_FIELDS = Object.freeze({
  front: { label: 'Davanti (±50°)', azimuthDeg: 50, elevationDeg: [-30, 35] },
  wide: { label: 'Tutto attorno (±100°)', azimuthDeg: 100, elevationDeg: [-35, 40] },
});

export const LIVES = Object.freeze([1, 3]);

export function normalizeMinesSettings(raw = {}) {
  const lives = Number(raw.lives);
  return {
    fuse: FUSES[raw.fuse] ? raw.fuse : 'medium',
    field: MINE_FIELDS[raw.field] ? raw.field : 'wide',
    lives: LIVES.includes(lives) ? lives : 1,
  };
}

export function spawnInterval(elapsedS) {
  return 1 / (BASE_RATE + RATE_GROWTH * Math.max(0, elapsedS));
}

// Frazione del tempo di detonazione trascorsa (0 = appena nata, 1 = esplode).
export function mineHeat(mine, t) {
  return Math.min(1, Math.max(0, (t - mine.t0) / mine.fuseS));
}

export function pointsFor(heat) {
  if (heat < 1 / 3) return 3;
  if (heat < 2 / 3) return 2;
  return 1;
}

function randomPosition(body, fieldKey, existing, rng) {
  const field = MINE_FIELDS[fieldKey] || MINE_FIELDS.wide;
  let fallback = null;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const direction = {
      azimuthDeg: r1(between(rng, [-field.azimuthDeg, field.azimuthDeg])),
      elevationDeg: r1(between(rng, field.elevationDeg)),
    };
    const position = targetPosition(body, direction);
    fallback ??= { direction, position };
    const free = existing.every(m => Math.hypot(
      m.position.x - position.x, m.position.y - position.y, m.position.z - position.z,
    ) >= MIN_SPACING_M);
    if (free) return { direction, position };
  }
  return fallback;
}

// --- Riepilogo ---------------------------------------------------------------------

export function summarizeMinesTrials(trials, extra = {}) {
  const defused = trials.filter(t => t.outcome === 'defused');
  const times = defused.map(t => t.defuseMs);
  const bySector = {};
  for (const sector of ['left', 'center', 'right']) {
    const items = defused.filter(t => t.sector === sector);
    if (items.length) bySector[sector] = { count: items.length, medianMs: roundOrNull(median(items.map(t => t.defuseMs))) };
  }
  const withChoice = defused.filter(t => t.activeAtHit > 1);
  return {
    trialCount: trials.length,
    defused: defused.length,
    exploded: trials.filter(t => t.outcome === 'exploded').length,
    score: extra.score ?? 0,
    durationS: extra.durationS ?? null,
    medianDefuseMs: roundOrNull(median(times)),
    meanDefuseMs: roundOrNull(mean(times)),
    meanHeatPct: defused.length ? r1(100 * mean(defused.map(t => t.heat))) : null,
    // Disinnescata la mina più vicina all'esplosione, quando ce n'era più di una.
    priorityPct: withChoice.length ? r1((100 * withChoice.filter(t => t.wasMostUrgent).length) / withChoice.length) : null,
    maxActive: extra.maxActive ?? 0,
    bySector,
    livesLeft: extra.lives ?? null,
    // Colonne del database pensate per l'errore in cm: qui non applicabili.
    meanErrorCm: null,
    medianErrorCm: null,
  };
}

// --- Serie -----------------------------------------------------------------------
//
// ready (1,5 s) → play → summary (vite finite o MAX_MINES mine risolte).
// start() avvia, interrupt() chiude con le mine già risolte (le attive si scartano).
// hands: [{ id, hand, x, y, z }] in coordinate corpo.

export function createMinesSeries({ settings, body, rng = Math.random }) {
  let state = 'idle';
  let stateSince = 0;
  let startedAt = null;
  let startedAtS = 0;
  let summary = null;
  let trials = [];
  let mines = [];
  let nextId = 1;
  let spawned = 0;
  let nextSpawnAt = 0;
  let playStart = 0;
  let lives = settings.lives;
  let score = 0;
  let maxActive = 0;
  let prevHands = new Map();
  let lastTrial = null;
  const fuseS = (FUSES[settings.fuse] || FUSES.medium).seconds;

  function setState(next, now) {
    state = next;
    stateSince = now;
  }

  function start(now) {
    trials = [];
    mines = [];
    summary = null;
    lastTrial = null;
    spawned = 0;
    lives = settings.lives;
    score = 0;
    maxActive = 0;
    prevHands = new Map();
    startedAt = new Date().toISOString();
    startedAtS = now;
    setState('ready', now);
  }

  function spawn(t) {
    const { direction, position } = randomPosition(body, settings.field, mines, rng);
    mines.push({ id: nextId++, t0: t, fuseS, direction, position, sector: sectorFor(direction.azimuthDeg) });
    spawned += 1;
    maxActive = Math.max(maxActive, mines.length);
  }

  function resolve(now, mine, outcome, hand = '') {
    const heat = outcome === 'defused' ? mineHeat(mine, now) : 1;
    const urgent = mines.reduce((a, m) => (m.t0 < a.t0 ? m : a), mines[0]);
    const points = outcome === 'defused' ? pointsFor(heat) : 0;
    score += points;
    lastTrial = {
      index: trials.length + 1,
      outcome,
      azimuthDeg: mine.direction.azimuthDeg,
      elevationDeg: mine.direction.elevationDeg,
      sector: mine.sector,
      position: { ...mine.position },
      spawnS: r3(mine.t0 - startedAtS),
      defuseMs: outcome === 'defused' ? Math.round((now - mine.t0) * 1000) : null,
      heat: r3(heat),
      points,
      hand,
      activeAtHit: mines.length,
      wasMostUrgent: outcome === 'defused' ? urgent === mine : null,
    };
    mines = mines.filter(m => m !== mine);
    if (outcome === 'exploded') lives = Math.max(0, lives - 1);
    trials.push(lastTrial);
    return lastTrial;
  }

  function finish(now, interrupted) {
    summary = {
      ...summarizeMinesTrials(trials, { score, durationS: r1(now - startedAtS), maxActive, lives }),
      plannedLives: settings.lives,
      interrupted,
    };
    mines = [];
    setState('summary', now);
    return {
      type: 'completed',
      session: {
        drillKey: MINES_DRILL_KEY,
        startedAt,
        completedAt: new Date().toISOString(),
        settings: {
          ...settings,
          drillVersion: MINES_DRILL_VERSION,
          fuseS,
          hitRadiusM: MINE_HIT_RADIUS_M,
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
      mines = [];
      setState('idle', now);
      return { type: 'cancelled' };
    }
    return finish(now, true);
  }

  function ended() {
    return lives <= 0 || trials.length >= MAX_MINES;
  }

  // Avanza il tempo. Restituisce { state, events, mines } con calore e posizione.
  function update(now, hands = []) {
    const events = [];
    let completed = null;

    if (state === 'ready' && now - stateSince >= READY_S) {
      setState('play', now);
      playStart = now;
      nextSpawnAt = now;
    }

    if (state === 'play') {
      while (now >= nextSpawnAt && spawned < MAX_MINES) {
        spawn(nextSpawnAt);
        events.push({ type: 'spawn', mine: mines.at(-1) });
        nextSpawnAt += spawnInterval(nextSpawnAt - playStart) * between(rng, [0.85, 1.15]);
      }
      // Prima i contatti (una mano può disinnescarne più di una nello stesso gesto).
      for (const mine of [...mines]) {
        const contact = firstContact(prevHands, hands, mine.position, MINE_HIT_RADIUS_M);
        if (contact && mineHeat(mine, now) < 1) {
          const trial = resolve(now, mine, 'defused', contact.hand.hand || '');
          events.push({ type: 'defused', trial });
        }
      }
      for (const mine of [...mines]) {
        if (mineHeat(mine, now) >= 1) {
          const trial = resolve(now, mine, 'exploded');
          events.push({ type: 'exploded', trial });
        }
      }
      if (ended()) {
        completed = finish(now, false);
        events.push({ type: 'completed' });
      }
    }

    prevHands = new Map(hands.map(h => [h.id, { x: h.x, y: h.y, z: h.z }]));
    return {
      state,
      events,
      completed,
      mines: mines.map(m => ({ id: m.id, position: m.position, heat: mineHeat(m, now) })),
    };
  }

  // Anteprima desktop: clic su una mina.
  function clickMine(now, id) {
    if (state !== 'play') return null;
    const mine = mines.find(m => m.id === id);
    if (!mine) return null;
    const events = [{ type: 'defused', trial: resolve(now, mine, 'defused', 'mouse') }];
    let completed = null;
    if (ended()) {
      completed = finish(now, false);
      events.push({ type: 'completed' });
    }
    return { events, completed };
  }

  return {
    start,
    update,
    interrupt,
    clickMine,
    get state() { return state; },
    get trials() { return trials; },
    get lastTrial() { return lastTrial; },
    get summary() { return summary; },
    get lives() { return lives; },
    get score() { return score; },
    get activeCount() { return mines.length; },
    get startedAtS() { return startedAtS; },
    get settings() { return settings; },
    get body() { return body; },
  };
}
