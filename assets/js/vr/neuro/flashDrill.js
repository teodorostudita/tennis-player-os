// VR Lab · Lampo — tempo di reazione semplice. Macchina a stati e riepilogo.
// Funzioni pure (nessuna dipendenza da three), verificabili con Node.
//
// La prova: l'atleta tiene le mani unite nella posizione di attesa; dopo
// un'attesa casuale (1–2,5 s, così non si può prevedere il ritmo) si accende un
// bersaglio a portata di braccio e va toccato il prima possibile, con qualsiasi
// mano. Si torna in posizione di attesa per la prova successiva.
//
// Tempi (ms dallo stimolo, cioè dal primo frame in cui il bersaglio è visibile):
//   latenza  = una mano si è spostata di almeno 3 cm;
//   totale   = contatto con il bersaglio (istante interpolato tra due frame);
//   movimento = totale − latenza.
// Latenza < 100 ms = anticipo (partito prima di aver visto): prova esclusa dalle
// statistiche. Uscire dalla posizione di attesa prima dello stimolo è una
// falsa partenza: l'attesa ricomincia. Nessun contatto entro 1,5 s = mancato.

import {
  FIELDS,
  HAND_RADIUS_M,
  TARGET_SIZES,
  between,
  firstContact,
  handsAtHome,
  iqr,
  mean,
  median,
  randomDirection,
  roundOrNull,
  sectorFor,
  targetPosition,
} from './targetEngine.js?v=1.3.20';

export const FLASH_DRILL_KEY = 'neuro_flash';
export const FLASH_DRILL_VERSION = 1;

export const TRIAL_COUNTS = Object.freeze([20, 30, 40]);
export const FOREPERIOD_S = Object.freeze([1.0, 2.5]);
export const HOME_HOLD_S = 0.3;
export const TIMEOUT_S = 1.5;
export const RESULT_S = 0.6;
export const ONSET_M = 0.03;
export const ANTICIPATION_MS = 100;

export const OUTCOMES = Object.freeze({
  hit: 'colpito',
  miss: 'mancato',
  anticipation: 'anticipo',
});

export function normalizeFlashSettings(raw = {}) {
  const trials = Number(raw.trialCount);
  return {
    trialCount: TRIAL_COUNTS.includes(trials) ? trials : 30,
    field: FIELDS[raw.field] ? raw.field : 'central',
    size: TARGET_SIZES[raw.size] ? raw.size : 'medium',
  };
}

export function contactRadius(settings) {
  return (TARGET_SIZES[settings.size] || TARGET_SIZES.medium).radiusM + HAND_RADIUS_M;
}

function statsFor(trials) {
  const rts = trials.map(t => t.rtMs);
  return { count: trials.length, medianRtMs: roundOrNull(median(rts)) };
}

export function summarizeFlashTrials(trials, falseStarts = 0) {
  const hits = trials.filter(t => t.outcome === 'hit');
  const rts = hits.map(t => t.rtMs);
  const onsets = hits.map(t => t.onsetMs).filter(Number.isFinite);
  const motors = hits.map(t => t.motorMs).filter(Number.isFinite);
  const bySector = {};
  for (const sector of ['left', 'center', 'right']) {
    const items = hits.filter(t => t.sector === sector);
    if (items.length) bySector[sector] = statsFor(items);
  }
  const byHand = {};
  for (const hand of ['left', 'right']) {
    const items = hits.filter(t => t.hand === hand);
    if (items.length) byHand[hand] = statsFor(items);
  }
  return {
    trialCount: trials.length,
    hits: hits.length,
    misses: trials.filter(t => t.outcome === 'miss').length,
    anticipations: trials.filter(t => t.outcome === 'anticipation').length,
    falseStarts,
    medianRtMs: roundOrNull(median(rts)),
    meanRtMs: roundOrNull(mean(rts)),
    iqrRtMs: roundOrNull(iqr(rts)),
    bestRtMs: rts.length ? Math.round(Math.min(...rts)) : null,
    medianOnsetMs: roundOrNull(median(onsets)),
    medianMotorMs: roundOrNull(median(motors)),
    bySector,
    byHand,
    // Colonne del database pensate per l'errore in cm: qui non applicabili.
    meanErrorCm: null,
    medianErrorCm: null,
  };
}

// --- Serie -----------------------------------------------------------------------
//
// waiting ─mani ferme in attesa 0,3 s→ foreperiod ─attesa casuale→ stimulus
//   foreperiod ─una mano esce dall'attesa→ waiting (falsa partenza)
//   stimulus ─contatto, anticipo o 1,5 s→ result ─0,6 s→ waiting | summary
// start() avvia (o riavvia) la serie; interrupt() chiude con le prove completate.
// Tempi in secondi (performance.now() / 1000). hands: [{ id, hand, x, y, z }] in
// coordinate corpo. assumeHome: anteprima desktop, senza mani tracciate.

export function createFlashSeries({ settings, body, rng = Math.random }) {
  let state = 'idle';
  let stateSince = 0;
  let trials = [];
  let startedAt = null;
  let summary = null;
  let lastTrial = null;
  let falseStarts = 0;
  let falseStartsInTrial = 0;
  let homeSince = null;
  let stimulusAt = 0;
  let foreperiodS = 0;
  let target = null; // { direction, position, sector }
  let handsAtStimulus = new Map();
  let prevHands = new Map();
  let prevNow = 0;
  let onsetAt = null;

  function setState(next, now) {
    state = next;
    stateSince = now;
  }

  function start(now) {
    trials = [];
    summary = null;
    lastTrial = null;
    falseStarts = 0;
    falseStartsInTrial = 0;
    target = null;
    homeSince = null;
    startedAt = new Date().toISOString();
    setState('waiting', now);
  }

  function nextTarget() {
    const direction = randomDirection(settings.field, rng);
    return { direction, position: targetPosition(body, direction), sector: sectorFor(direction.azimuthDeg) };
  }

  function recordTrial(now, { outcome, rtS = null, hand = '' }) {
    const onsetMs = onsetAt == null ? null : Math.round((onsetAt - stimulusAt) * 1000);
    const rtMs = rtS == null ? null : Math.round(rtS * 1000);
    lastTrial = {
      index: trials.length + 1,
      outcome,
      azimuthDeg: target.direction.azimuthDeg,
      elevationDeg: target.direction.elevationDeg,
      sector: target.sector,
      target: { ...target.position },
      foreperiodMs: Math.round(foreperiodS * 1000),
      falseStartsBefore: falseStartsInTrial,
      rtMs: outcome === 'hit' ? rtMs : null,
      onsetMs,
      motorMs: outcome === 'hit' && onsetMs != null ? rtMs - onsetMs : null,
      hand,
    };
    trials.push(lastTrial);
    falseStartsInTrial = 0;
    setState('result', now);
    return lastTrial;
  }

  function finish(now, interrupted) {
    summary = {
      ...summarizeFlashTrials(trials, falseStarts),
      plannedTrialCount: settings.trialCount,
      interrupted,
    };
    target = null;
    setState('summary', now);
    return {
      type: 'completed',
      session: {
        drillKey: FLASH_DRILL_KEY,
        startedAt,
        completedAt: new Date().toISOString(),
        settings: {
          ...settings,
          drillVersion: FLASH_DRILL_VERSION,
          contactRadiusM: contactRadius(settings),
          foreperiodS: [...FOREPERIOD_S],
          timeoutS: TIMEOUT_S,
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
      target = null;
      setState('idle', now);
      return { type: 'cancelled' };
    }
    return finish(now, true);
  }

  function snapshot(hands) {
    return new Map(hands.map(h => [h.id, { x: h.x, y: h.y, z: h.z }]));
  }

  // Avanza il tempo. Restituisce { state, events, target, homeProgress, trial?, completed? }.
  function update(now, hands = [], { assumeHome = false } = {}) {
    const events = [];
    let trial = null;
    let completed = null;
    const atHome = assumeHome || handsAtHome(body, hands);

    if (state === 'waiting') {
      if (!atHome) {
        homeSince = null;
      } else {
        homeSince ??= now;
        if (now - homeSince >= HOME_HOLD_S) {
          target = nextTarget();
          foreperiodS = between(rng, FOREPERIOD_S);
          setState('foreperiod', now);
        }
      }
    } else if (state === 'foreperiod') {
      if (!atHome) {
        falseStarts += 1;
        falseStartsInTrial += 1;
        homeSince = null;
        events.push('false-start');
        setState('waiting', now);
      } else if (now - stateSince >= foreperiodS) {
        // Lo stimolo diventa visibile in questo frame: da qui partono i tempi.
        stimulusAt = now;
        onsetAt = null;
        handsAtStimulus = snapshot(hands);
        prevHands = snapshot(hands);
        prevNow = now;
        events.push('stimulus');
        setState('stimulus', now);
      }
    } else if (state === 'stimulus') {
      if (onsetAt == null) {
        const moved = hands.some(h => {
          const p = handsAtStimulus.get(h.id);
          return p && Math.hypot(h.x - p.x, h.y - p.y, h.z - p.z) >= ONSET_M;
        });
        if (moved) onsetAt = now;
      }
      const contact = now > stimulusAt ? firstContact(prevHands, hands, target.position, contactRadius(settings)) : null;
      if (onsetAt != null && (onsetAt - stimulusAt) * 1000 < ANTICIPATION_MS) {
        trial = recordTrial(now, { outcome: 'anticipation' });
        events.push('anticipation');
      } else if (contact) {
        const tHit = prevNow + contact.s * (now - prevNow);
        trial = recordTrial(now, { outcome: 'hit', rtS: tHit - stimulusAt, hand: contact.hand.hand || '' });
        events.push('hit');
      } else if (now - stimulusAt >= TIMEOUT_S) {
        trial = recordTrial(now, { outcome: 'miss' });
        events.push('miss');
      }
      prevHands = snapshot(hands);
      prevNow = now;
    } else if (state === 'result' && now - stateSince >= RESULT_S) {
      if (trials.length >= settings.trialCount) {
        completed = finish(now, false);
        events.push('completed');
      } else {
        target = null;
        homeSince = null;
        setState('waiting', now);
      }
    }

    const homeProgress = state === 'foreperiod' ? 1
      : (state === 'waiting' && homeSince != null ? Math.min(1, (now - homeSince) / HOME_HOLD_S) : 0);
    return {
      state,
      events,
      trial,
      completed,
      atHome,
      homeProgress,
      target: target && (state === 'stimulus' || state === 'result') ? target.position : null,
    };
  }

  // Anteprima desktop: la barra spaziatrice vale come contatto (latenza = totale).
  function press(now) {
    if (state === 'foreperiod') {
      falseStarts += 1;
      falseStartsInTrial += 1;
      homeSince = null;
      setState('waiting', now);
      return { type: 'false-start' };
    }
    if (state !== 'stimulus') return null;
    const rtS = now - stimulusAt;
    if (rtS * 1000 < ANTICIPATION_MS) {
      onsetAt = now;
      return { type: 'trial', trial: recordTrial(now, { outcome: 'anticipation' }) };
    }
    onsetAt = null;
    return { type: 'trial', trial: recordTrial(now, { outcome: 'hit', rtS, hand: 'keyboard' }) };
  }

  return {
    start,
    update,
    interrupt,
    press,
    get state() { return state; },
    get trials() { return trials; },
    get lastTrial() { return lastTrial; },
    get summary() { return summary; },
    get falseStarts() { return falseStarts; },
    get settings() { return settings; },
    get body() { return body; },
  };
}
