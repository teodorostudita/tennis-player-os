// VR Lab · Altezza — statistiche degli esercizi (funzioni pure, verificabili con Node).
//
// Una prova è «disturbata» se un disturbo è arrivato tra DISTURBED_WINDOW_S prima
// della comparsa del bersaglio e la risposta (o la scadenza). Il costo della paura
// è la differenza tra prove disturbate e prove a riposo.

export const DISTURBED_WINDOW_S = 2.5;

// Ultimo disturbo nella finestra [appearS − finestra, resolvedS]; lagS < 0 se è
// arrivato mentre il bersaglio era già visibile.
export function disturbanceFor(events, appearS, resolvedS) {
  let found = null;
  for (const event of events) {
    if (event.t >= appearS - DISTURBED_WINDOW_S && event.t <= resolvedS) found = event;
  }
  return found ? { type: found.type, lagS: Math.round((appearS - found.t) * 100) / 100 } : null;
}

function mean(values) {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
}

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const round = value => (value == null ? null : Math.round(value));

// Buona riuscita: colpito con la mano giusta o cubo disinnescato.
function isSuccess(trial) {
  return trial.outcome === 'hit' || trial.outcome === 'defused';
}

function block(trials) {
  const rts = trials.filter(isSuccess).map(t => t.rtMs);
  return {
    count: trials.length,
    meanRtMs: round(mean(rts)),
    accuracyPct: trials.length ? Math.round((trials.filter(isSuccess).length / trials.length) * 100) : null,
  };
}

// samples: [{ x, z }] posizione della testa (coordinate trave) ogni 0,1 s.
export function swayStats(samples, { beamWidthM = null } = {}) {
  if (samples.length < 2) return { lateralRmsCm: null, pathM: null, offBeamPct: null };
  const meanX = mean(samples.map(s => s.x));
  const rms = Math.sqrt(mean(samples.map(s => (s.x - meanX) ** 2)));
  let path = 0;
  for (let i = 1; i < samples.length; i += 1) {
    path += Math.hypot(samples[i].x - samples[i - 1].x, samples[i].z - samples[i - 1].z);
  }
  const off = beamWidthM ? samples.filter(s => Math.abs(s.x) > beamWidthM / 2).length / samples.length : null;
  return {
    lateralRmsCm: Math.round(rms * 1000) / 10,
    pathM: Math.round(path * 100) / 100,
    offBeamPct: off == null ? null : Math.round(off * 100),
  };
}

export function summarizeDrill(kind, trials, { events = [], sway = {}, durationS = null } = {}) {
  const all = block(trials);
  const calm = block(trials.filter(t => !t.disturbance));
  const disturbed = block(trials.filter(t => t.disturbance));
  const byType = {};
  for (const event of events) byType[event.type] = (byType[event.type] || 0) + 1;
  const successes = trials.filter(isSuccess);
  return {
    kind,
    trialCount: trials.length,
    successes: successes.length,
    misses: trials.filter(t => t.outcome === 'miss').length,
    wrongHand: trials.filter(t => t.outcome === 'wrong').length,
    exploded: trials.filter(t => t.outcome === 'exploded').length,
    accuracyPct: all.accuracyPct,
    meanRtMs: all.meanRtMs,
    medianRtMs: round(median(successes.map(t => t.rtMs))),
    calm,
    disturbed,
    // Positivo = più lento sotto disturbo.
    fearCostMs: calm.meanRtMs != null && disturbed.meanRtMs != null ? disturbed.meanRtMs - calm.meanRtMs : null,
    fearCostAccuracyPct: calm.accuracyPct != null && disturbed.accuracyPct != null ? calm.accuracyPct - disturbed.accuracyPct : null,
    disturbanceCount: events.length,
    disturbancesByType: byType,
    durationS,
    ...sway,
  };
}
