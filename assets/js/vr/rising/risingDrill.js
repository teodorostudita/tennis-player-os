// VR Lab · Palla in salita — traiettoria, punteggio e macchina a stati della serie.
// Funzioni pure (nessuna dipendenza da three), verificabili con Node.
//
// Sistema di riferimento del campo (come ballPhysics.js): origine al centro della
// linea di fondo del giocatore, y in alto, il giocatore guarda verso −z, +x = destra.
//
// L'esercizio: un lanciapalle dietro la rete manda una palla lenta e alta che
// rimbalza tra la linea del servizio e quella di fondo, poco a destra o a sinistra
// del giocatore. Il giocatore parte poco dietro la linea di fondo, avanza e tocca
// la palla con il controller qualche decimo di secondo PRIMA dell'apice del
// rimbalzo. La palla successiva parte solo quando è tornato alla partenza.
//
// Punteggio (τ = istante dell'apice − istante del contatto; L = anticipo ideale):
//   τ = L → +100 · τ = 0 (apice) → 0 · τ = −L → −100 (minimo) · palla mancata → −100
//   τ > L (troppo presto) → scende linearmente fino a 0 a τ = 2L, mai sotto zero.
// La traiettoria è balistica (sola gravità) con un rimbalzo a restituzione
// costante: l'apice e l'impatto ideale sono esatti, non stimati.

export const RISING_DRILL_KEY = 'rising_ball';
export const RISING_DRILL_VERSION = 1;

const GRAVITY = 9.81;
const NET_Z = -11.885;
const SERVICE_LINE_Z = NET_Z + 6.40;

// Posizione di partenza della testa: poco dietro la linea di fondo.
export const START = Object.freeze({ z: 0.5, radiusM: 0.35, holdS: 0.8 });
// Ritardo casuale del lancio dopo che il giocatore è fermo alla partenza.
const LAUNCH_DELAY_S = [0.4, 1.1];
// Dopo il contatto (o la palla mancata) la palla resta visibile per un attimo.
const RESULT_MIN_S = 1.3;
// Fascia attorno all'apice classificata «all'apice» (suono neutro).
export const APEX_BAND_S = 0.03;
// Distanza massima centro palla – centro del controller per un contatto.
export const HIT_RADIUS_M = 0.13;
// Anteprima desktop: «colpo» con la barra spaziatrice se la palla è entro questa distanza.
const DESKTOP_REACH_M = 1.6;
// Movimento iniziato: la testa è avanzata di almeno questa distanza dalla partenza.
const MOVE_START_M = 0.15;
const LAUNCH_HEIGHT_M = 1.0;
const RETURN_SPEED = { forward: 7, up: 3.5 }; // palla rimandata verso la rete dopo il contatto

export const LEADS = Object.freeze([0.1, 0.15, 0.2, 0.25, 0.3]);
export const DEFAULT_LEAD = 0.2;
export const SPACES = Object.freeze([2.5, 3]);
export const DEFAULT_SPACE = 3;
export const TRIAL_COUNTS = Object.freeze([10, 15, 20]);

// restitution: rimbalzo verticale (più basso = palla più lenta e più tempo per arrivare);
// retain: frazione di velocità orizzontale conservata al rimbalzo;
// launcherBehindNetM: distanza del lanciapalle dalla rete (più lontano = palla più veloce).
export const RISING_DIFFICULTIES = Object.freeze({
  easy: { label: 'Facile', restitution: 0.62, retain: 0.62, launcherBehindNetM: 1.0, lateralM: [0.45, 0.65], impactHeightM: [0.9, 1.1] },
  medium: { label: 'Medio', restitution: 0.7, retain: 0.72, launcherBehindNetM: 2.0, lateralM: [0.45, 0.8], impactHeightM: [0.85, 1.15] },
  hard: { label: 'Difficile', restitution: 0.78, retain: 0.82, launcherBehindNetM: 3.5, lateralM: [0.4, 0.95], impactHeightM: [0.8, 1.25] },
});

export const OUTCOMES = Object.freeze({
  rising: 'in salita',
  apex: 'all’apice',
  falling: 'in discesa',
  miss: 'mancata',
});

const r3 = v => Math.round(v * 1000) / 1000;
const r1 = v => Math.round(v * 10) / 10;

function between(rng, [min, max]) {
  return min + (max - min) * rng();
}

export function normalizeRisingSettings(raw = {}) {
  const lead = Number(raw.leadS);
  const space = Number(raw.spaceM);
  const trials = Number(raw.trialCount);
  return {
    trialCount: TRIAL_COUNTS.includes(trials) ? trials : 10,
    difficulty: RISING_DIFFICULTIES[raw.difficulty] ? raw.difficulty : 'medium',
    leadS: LEADS.includes(lead) ? lead : DEFAULT_LEAD,
    spaceM: SPACES.includes(space) ? space : DEFAULT_SPACE,
  };
}

// --- Traiettoria -----------------------------------------------------------------

// Segmenti balistici: y = y0 + vy·s − g·s²/2, xz = (x0, z0) + dir·vh·s, con s = t − t0.
function segmentAt(seg, t) {
  const s = t - seg.t0;
  return {
    x: seg.x0 + seg.dx * seg.vh * s,
    y: seg.y0 + seg.vy * s - 0.5 * GRAVITY * s * s,
    z: seg.z0 + seg.dz * seg.vh * s,
  };
}

export function ballPositionAt(ball, t) {
  let seg = ball.segments[0];
  for (const candidate of ball.segments) {
    if (candidate.t0 <= t) seg = candidate;
  }
  const p = segmentAt(seg, Math.max(t, 0));
  return { ...p, y: Math.max(p.y, 0) };
}

// Genera una palla a ritroso dall'impatto ideale. Restituisce null se il
// rimbalzo cade fuori dalla fascia servizio–fondo o la palla non passa la rete.
function tryGenerate({ difficulty, leadS, spaceM }, rng) {
  const cfg = RISING_DIFFICULTIES[difficulty];
  const side = rng() < 0.5 ? 'left' : 'right';
  const ideal = {
    x: (side === 'left' ? -1 : 1) * between(rng, cfg.lateralM),
    y: between(rng, cfg.impactHeightM),
    z: START.z - between(rng, [spaceM - 1.0, spaceM - 0.4]),
  };

  // Dopo il rimbalzo: apice a quota H, impatto ideale leadS secondi prima.
  const apexHeight = ideal.y + 0.5 * GRAVITY * leadS * leadS;
  const vyUp = Math.sqrt(2 * GRAVITY * apexHeight);
  const apexAfterBounce = vyUp / GRAVITY;
  const idealAfterBounce = apexAfterBounce - leadS;

  // Prima del rimbalzo: dal lanciapalle (quota fissa) fino a terra.
  const vyIn = vyUp / cfg.restitution;
  const disc = vyIn * vyIn - 2 * GRAVITY * LAUNCH_HEIGHT_M;
  if (disc <= 0) return null;
  const flightToBounce = (vyIn + Math.sqrt(disc)) / GRAVITY; // arco alto, non tiro verso il basso
  const vy0 = GRAVITY * flightToBounce - vyIn;

  const launcher = { x: 0, y: LAUNCH_HEIGHT_M, z: NET_Z - cfg.launcherBehindNetM };
  const totalDistance = Math.hypot(ideal.x - launcher.x, ideal.z - launcher.z);
  const dx = (ideal.x - launcher.x) / totalDistance;
  const dz = (ideal.z - launcher.z) / totalDistance;
  const preDistance = totalDistance / (1 + (cfg.retain * idealAfterBounce) / flightToBounce);
  const vIn = preDistance / flightToBounce;
  const vOut = vIn * cfg.retain;
  const bounce = { x: launcher.x + dx * preDistance, z: launcher.z + dz * preDistance };

  if (bounce.z < SERVICE_LINE_Z + 0.3 || bounce.z > -0.5) return null;
  const tNet = (NET_Z - launcher.z) / (dz * vIn);
  const yNet = launcher.y + vy0 * tNet - 0.5 * GRAVITY * tNet * tNet;
  if (yNet < 1.07 + 0.2) return null;

  const segments = [
    { t0: 0, x0: launcher.x, y0: launcher.y, z0: launcher.z, dx, dz, vh: vIn, vy: vy0 },
  ];
  // Rimbalzi successivi con la stessa restituzione: la palla prosegue oltre il giocatore.
  const bounceTimes = [];
  let t0 = flightToBounce;
  let at = bounce;
  let vh = vOut;
  let vy = vyUp;
  for (let i = 0; i < 4; i += 1) {
    bounceTimes.push(t0);
    segments.push({ t0, x0: at.x, y0: 0, z0: at.z, dx, dz, vh, vy });
    const duration = (2 * vy) / GRAVITY;
    at = { x: at.x + dx * vh * duration, z: at.z + dz * vh * duration };
    t0 += duration;
    vh *= cfg.retain;
    vy *= cfg.restitution;
  }

  const tBounce = flightToBounce;
  const tApex = tBounce + apexAfterBounce;
  const tIdeal = tApex - leadS;
  const ball = {
    side,
    launcher,
    bounce,
    segments,
    bounceTimes,
    tBounce,
    tIdeal,
    tApex,
    tSecondBounce: bounceTimes[1],
    endTime: bounceTimes[1] + 1.0,
    vInKmh: vIn * 3.6,
    vOutKmh: vOut * 3.6,
    apexHeight,
  };
  ball.ideal = ballPositionAt(ball, tIdeal);
  ball.apex = ballPositionAt(ball, tApex);
  return ball;
}

export function generateRisingBall(settings, rng = Math.random) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const ball = tryGenerate(settings, rng);
    if (ball) return ball;
  }
  throw new Error('Impossibile generare una traiettoria valida con queste impostazioni.');
}

// --- Punteggio ---------------------------------------------------------------------

// tau = tApex − tHit (secondi): positivo prima dell'apice.
export function scoreFor(tau, leadS) {
  if (tau >= leadS) return Math.max(0, Math.round(100 - (100 * (tau - leadS)) / leadS));
  return Math.max(-100, Math.round((100 * tau) / leadS));
}

export function outcomeFor(tau) {
  if (tau > APEX_BAND_S) return 'rising';
  if (tau < -APEX_BAND_S) return 'falling';
  return 'apex';
}

// Distanza minima tra due punti che si muovono linearmente nello stesso intervallo:
// restituisce { distance, s } con s ∈ [0, 1] frazione dell'intervallo.
export function closestApproach(a0, a1, b0, b1) {
  const r0 = { x: a0.x - b0.x, y: a0.y - b0.y, z: a0.z - b0.z };
  const dr = {
    x: (a1.x - b1.x) - r0.x,
    y: (a1.y - b1.y) - r0.y,
    z: (a1.z - b1.z) - r0.z,
  };
  const dd = dr.x * dr.x + dr.y * dr.y + dr.z * dr.z;
  const s = dd > 1e-12 ? Math.min(1, Math.max(0, -(r0.x * dr.x + r0.y * dr.y + r0.z * dr.z) / dd)) : 1;
  const distance = Math.hypot(r0.x + dr.x * s, r0.y + dr.y * s, r0.z + dr.z * s);
  return { distance, s };
}

function mean(values) {
  return values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null;
}

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function summarizeRisingTrials(trials) {
  const scores = trials.map(t => t.score);
  const hits = trials.filter(t => t.outcome !== 'miss');
  const count = key => trials.filter(t => t.outcome === key).length;
  const bySide = {};
  for (const side of ['left', 'right']) {
    const items = trials.filter(t => t.side === side);
    if (items.length) bySide[side] = { count: items.length, meanScore: r1(mean(items.map(t => t.score))) };
  }
  const delta = hits.map(t => t.deltaMs);
  const round = v => (v == null ? null : r1(v));
  return {
    trialCount: trials.length,
    meanScore: round(mean(scores)),
    medianScore: round(median(scores)),
    bestScore: scores.length ? Math.max(...scores) : null,
    worstScore: scores.length ? Math.min(...scores) : null,
    hits: hits.length,
    misses: count('miss'),
    rising: count('rising'),
    apex: count('apex'),
    falling: count('falling'),
    meanDeltaMs: round(mean(delta)),
    meanAbsDeltaMs: round(mean(delta.map(Math.abs))),
    meanStartMoveMs: round(mean(trials.map(t => t.startMoveMs).filter(Number.isFinite))),
    bySide,
    // Colonne del database pensate per l'errore in cm: qui non applicabili.
    meanErrorCm: null,
    medianErrorCm: null,
  };
}

// --- Serie -----------------------------------------------------------------------
//
// waiting ─testa ferma alla partenza→ armed ─ritardo casuale→ flight
//   flight ─contatto o palla oltre il giocatore→ result ─1,3 s→ waiting | summary
//   armed ─la testa esce dalla partenza→ waiting
// start() avvia (o riavvia) la serie; interrupt() chiude con le palle completate.
// Tempi in secondi (performance.now() / 1000). head e hands in coordinate campo.

export function isAtStart(head) {
  return Math.hypot(head.x, head.z - START.z) <= START.radiusM;
}

export function createRisingSeries({ settings, rng = Math.random }) {
  let state = 'idle';
  let stateSince = 0;
  let trials = [];
  let startedAt = null;
  let summary = null;
  let ball = null; // palla in volo (o appena giocata)
  let tLaunch = 0;
  let launchAt = 0;
  let insideSince = null;
  let lastTrial = null;
  let prevBall = null;
  let prevHands = new Map();
  let prevNow = 0;
  let nextBounce = 0;
  let startMoveAt = null;
  let returnFlight = null; // traiettoria dopo il contatto

  function setState(next, now) {
    state = next;
    stateSince = now;
  }

  function start(now) {
    trials = [];
    summary = null;
    lastTrial = null;
    ball = null;
    returnFlight = null;
    startedAt = new Date().toISOString();
    insideSince = null;
    setState('waiting', now);
  }

  function launch(now, events) {
    ball = generateRisingBall(settings, rng);
    tLaunch = now;
    prevBall = null;
    prevHands = new Map();
    nextBounce = 0;
    startMoveAt = null;
    returnFlight = null;
    events.push('launch');
    setState('flight', now);
  }

  function recordTrial(now, hit, head) {
    const tau = hit ? ball.tApex - hit.t : null;
    const outcome = hit ? outcomeFor(tau) : 'miss';
    lastTrial = {
      index: trials.length + 1,
      side: ball.side,
      difficulty: settings.difficulty,
      leadS: settings.leadS,
      launcher: { x: r3(ball.launcher.x), z: r3(ball.launcher.z) },
      bounce: { x: r3(ball.bounce.x), z: r3(ball.bounce.z) },
      ideal: { x: r3(ball.ideal.x), y: r3(ball.ideal.y), z: r3(ball.ideal.z) },
      apex: { x: r3(ball.apex.x), y: r3(ball.apex.y), z: r3(ball.apex.z) },
      times: { bounce: r3(ball.tBounce), ideal: r3(ball.tIdeal), apex: r3(ball.tApex) },
      speedInKmh: r1(ball.vInKmh),
      speedOutKmh: r1(ball.vOutKmh),
      hit: hit ? {
        t: r3(hit.t),
        x: r3(hit.position.x), y: r3(hit.position.y), z: r3(hit.position.z),
        hand: hit.hand || '',
        beforeBounce: hit.t < ball.tBounce,
      } : null,
      tauMs: hit ? Math.round(tau * 1000) : null,
      deltaMs: hit ? Math.round((hit.t - ball.tIdeal) * 1000) : null,
      score: hit ? scoreFor(tau, settings.leadS) : -100,
      outcome,
      startMoveMs: startMoveAt == null ? null : Math.round((startMoveAt - tLaunch) * 1000),
      headAtResult: { x: r3(head.x), z: r3(head.z) },
    };
    trials.push(lastTrial);
    if (hit) {
      const p = hit.position;
      returnFlight = {
        t0: hit.t,
        segments: [{ t0: hit.t, x0: p.x, y0: p.y, z0: p.z, dx: -ball.segments[0].dx, dz: -ball.segments[0].dz, vh: RETURN_SPEED.forward, vy: RETURN_SPEED.up }],
      };
    }
    setState('result', now);
    return lastTrial;
  }

  function finish(now, interrupted) {
    summary = {
      ...summarizeRisingTrials(trials),
      plannedTrialCount: settings.trialCount,
      interrupted,
    };
    ball = null;
    returnFlight = null;
    setState('summary', now);
    return {
      type: 'completed',
      session: {
        drillKey: RISING_DRILL_KEY,
        startedAt,
        completedAt: new Date().toISOString(),
        settings: { ...settings, startZ: START.z, hitRadiusM: HIT_RADIUS_M, drillVersion: RISING_DRILL_VERSION },
        summary,
        trials: [...trials],
      },
    };
  }

  function interrupt(now) {
    if (state === 'idle' || state === 'summary') return null;
    if (!trials.length) {
      ball = null;
      returnFlight = null;
      setState('idle', now);
      return { type: 'cancelled' };
    }
    return finish(now, true);
  }

  function ballPosition(now) {
    const t = now - tLaunch;
    if (returnFlight && t >= returnFlight.t0) return ballPositionAt(returnFlight, t);
    return ballPositionAt(ball, t);
  }

  function detectHit(now, hands) {
    const t = now - tLaunch;
    const current = ballPositionAt(ball, t);
    let best = null;
    if (prevBall) {
      for (const hand of hands) {
        const prev = prevHands.get(hand.id);
        if (!prev) continue;
        const { distance, s } = closestApproach(prev, hand, prevBall, current);
        if (distance <= HIT_RADIUS_M && (!best || s < best.s)) best = { s, hand };
      }
    }
    let hit = null;
    if (best) {
      const tPrev = prevNow - tLaunch;
      const tHit = tPrev + best.s * (t - tPrev);
      hit = { t: tHit, position: ballPositionAt(ball, tHit), hand: best.hand.hand };
    }
    prevBall = current;
    prevHands = new Map(hands.map(h => [h.id, { x: h.x, y: h.y, z: h.z }]));
    return hit;
  }

  // Avanza il tempo. Restituisce { state, events, ball, startProgress, trial? }.
  function update(now, head, hands = []) {
    const events = [];
    let trial = null;

    if (state === 'waiting' || state === 'armed') {
      const inside = head && isAtStart(head);
      if (!inside) {
        insideSince = null;
        if (state === 'armed') setState('waiting', now);
      } else if (state === 'waiting') {
        insideSince ??= now;
        if (now - insideSince >= START.holdS) {
          launchAt = now + between(rng, LAUNCH_DELAY_S);
          setState('armed', now);
        }
      } else if (now >= launchAt) {
        launch(now, events);
      }
    }

    if (state === 'flight') {
      const t = now - tLaunch;
      while (nextBounce < ball.bounceTimes.length && t >= ball.bounceTimes[nextBounce]) {
        events.push(nextBounce === 0 ? 'bounce' : 'bounce-late');
        nextBounce += 1;
      }
      if (startMoveAt == null && head && head.z < START.z - MOVE_START_M) startMoveAt = now;
      const hit = detectHit(now, hands);
      const position = ballPositionAt(ball, t);
      const passed = t > ball.tApex && head && position.z > head.z + 0.4;
      if (hit) {
        trial = recordTrial(now, hit, head || { x: 0, z: START.z });
        events.push('hit', trial.outcome);
      } else if (passed || t >= ball.tSecondBounce) {
        trial = recordTrial(now, null, head || { x: 0, z: START.z });
        events.push('miss');
      }
      prevNow = now;
    } else if (state === 'result') {
      const t = now - tLaunch;
      // Rimbalzi della palla mancata: si sentono ancora.
      if (!returnFlight) {
        while (nextBounce < ball.bounceTimes.length && t >= ball.bounceTimes[nextBounce]) {
          events.push('bounce-late');
          nextBounce += 1;
        }
      }
      if (now - stateSince >= RESULT_MIN_S) {
        if (trials.length >= settings.trialCount) {
          const done = finish(now, false);
          return { state, events: [...events, 'completed'], completed: done, ball: { visible: false }, startProgress: 0 };
        }
        ball = null;
        returnFlight = null;
        insideSince = null;
        setState('waiting', now);
      }
    }

    let ballFrame = { visible: false };
    if (ball && (state === 'flight' || state === 'result')) {
      const t = now - tLaunch;
      if (t <= (returnFlight ? returnFlight.t0 + 1.2 : ball.endTime)) {
        ballFrame = { visible: true, position: ballPosition(now) };
      }
    }
    const startProgress = state === 'armed' ? 1
      : (state === 'waiting' && insideSince != null ? Math.min(1, (now - insideSince) / START.holdS) : 0);
    return { state, events, trial, ball: ballFrame, startProgress };
  }

  // Anteprima desktop: «colpo» istantaneo se la palla è a portata della testa.
  function swing(now, head) {
    if (state !== 'flight' || !ball) return null;
    const t = now - tLaunch;
    const p = ballPositionAt(ball, t);
    if (Math.hypot(p.x - head.x, p.z - head.z) > DESKTOP_REACH_M || p.y > 2.2) return null;
    const trialResult = recordTrial(now, { t, position: p, hand: 'keyboard' }, head);
    return trialResult;
  }

  return {
    start,
    update,
    interrupt,
    swing,
    get state() { return state; },
    get ball() { return ball; },
    get trials() { return trials; },
    get lastTrial() { return lastTrial; },
    get summary() { return summary; },
    get settings() { return settings; },
  };
}
