// VR Lab — punteggi per capacità (funzioni pure, verificabili con Node).
//
// I punti di un esercizio dicono quanto si è bravi in quell'esercizio. Qui invece
// ogni capacità raccoglie misure da esercizi diversi (tempi, soglie, errori, non i
// punti di gioco) e le porta su una scala comune 0–100:
//   0   = valore di riferimento basso
//   100 = valore di riferimento molto alto
// I riferimenti tengono conto delle impostazioni: la stessa misura vale di più se la
// serie era più difficile. Sono stime nostre, provvisorie: non sono norme per età e
// servono a seguire lo stesso atleta nel tempo, non a confrontare atleti diversi.
//
// Punteggio di una capacità in una certa data:
//   1. per ogni misura, media delle serie complete, con peso dimezzato ogni 21 giorni;
//   2. media delle misure secondo il peso w, che cresce con il numero di serie: una
//      serie sola conta la metà del pieno;
// Le serie interrotte non contano. L'affidabilità dipende da quante serie recenti e da
// quanti esercizi diversi ci sono sotto.

export const HALF_LIFE_DAYS = 21;
const DAY_MS = 86400000;

export const AREAS = Object.freeze([
  {
    id: 'neuro', name: 'Neuro', color: '#6d4fd8',
    subtitle: 'Reagire, scegliere, frenarsi, coordinare occhio e mano',
    drills: ['flash', 'filter', 'mines', 'stop', 'firefly', 'bounce', 'portals', 'pursue', 'spokes', 'intercept'],
  },
  {
    id: 'visual', name: 'Visual', color: '#0f8f7a',
    subtitle: 'Vedere meglio: più oggetti, dettagli in movimento, i due occhi insieme',
    drills: ['tracks', 'glance', 'duo'],
  },
  {
    id: 'court', name: 'Court', color: '#d9622b',
    subtitle: 'Leggere il colpo, colpire in tempo, restare lucidi sotto pressione',
    drills: ['read', 'rising', 'height'],
  },
]);

export const ABILITIES = Object.freeze([
  { id: 'reaction', area: 'neuro', name: 'Reazione', about: 'Quanto passa tra lo stimolo e il gesto.' },
  { id: 'inhibition', area: 'neuro', name: 'Autocontrollo', about: 'Frenare il gesto quando non serve o quando cambia la situazione.' },
  { id: 'flexibility', area: 'neuro', name: 'Flessibilità', about: 'Adattarsi subito quando cambia la regola.' },
  { id: 'coordination', area: 'neuro', name: 'Occhio-mano', about: 'Portare la mano dove guarda l’occhio, anche su bersagli in movimento.' },
  { id: 'tracking', area: 'visual', name: 'Visione d’insieme', about: 'Seguire più cose insieme e scegliere quella che conta.' },
  { id: 'acuity', area: 'visual', name: 'Dettaglio in movimento', about: 'Leggere un particolare su una palla veloce.' },
  { id: 'depth', area: 'visual', name: 'Profondità', about: 'Stimare quanto è lontana o quanto è lunga una palla.' },
  // Riguarda solo chi allena l'occhio pigro: non entra nelle medie.
  { id: 'binocular', area: 'visual', name: 'Equilibrio dei due occhi', about: 'Quanto i due occhi lavorano alla pari (solo per chi usa Due occhi, con serie da almeno 5 minuti).', standalone: true },
  { id: 'anticipation', area: 'court', name: 'Anticipazione', about: 'Capire dove andrà la palla prima di vederla arrivare.' },
  { id: 'timing', area: 'court', name: 'Tempo d’impatto', about: 'Incontrare la palla nel momento giusto della salita.' },
  { id: 'composure', area: 'court', name: 'Lucidità sotto pressione', about: 'Mantenere velocità e precisione quando qualcosa disturba.' },
]);

const num = value => (value == null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value));
const pick = (table, key, fallback) => table[key] ?? table[fallback];
const scaled = ([low, high], k) => [low * k, high * k];
const share = (part, total) => (num(part) != null && total > 0 ? (100 * part) / total : null);
const S = s => s.summary || {};
const O = s => s.settings || {};
const enough = (s, n) => (num(s.trial_count) ?? 0) >= n;

// Ogni misura: drill (id della plancia), value(serie) → numero o null, ref(serie) →
// [valore da 0 punti, valore da 100 punti], log = scala logaritmica (velocità e soglie).
const METRICS = [
  // --- Reazione
  {
    ability: 'reaction', drill: 'flash', label: 'Tempo di reazione', w: 1, unit: 'ms',
    value: s => (num(S(s).hits) >= 10 ? num(S(s).medianRtMs) : null),
    ref: s => {
      const add = (O(s).field === 'wide' ? 60 : 0) + (O(s).size === 'small' ? 40 : O(s).size === 'large' ? -20 : 0);
      return [700 + add, 280 + add];
    },
  },
  {
    ability: 'reaction', drill: 'bounce', label: 'Tempo di presa dopo l’arrivo', w: 0.6, unit: 'ms',
    value: s => (num(S(s).caught) >= 8 ? num(S(s).medianRtMs) : null),
    ref: s => (O(s).layout === 'front' ? [1500, 350] : [1900, 450]),
  },
  {
    ability: 'reaction', drill: 'height', label: 'Bersagli rapidi, senza disturbi', w: 0.5, unit: 'ms',
    value: s => (O(s).drill === 'bigG' && num(S(s).calm?.count) >= 6 ? num(S(s).calm.meanRtMs) : null),
    ref: () => [1100, 380],
  },
  // --- Autocontrollo
  {
    ability: 'inhibition', drill: 'filter', label: 'Cubi sbagliati colpiti', w: 1, unit: '%',
    value: s => (enough(s, 25) ? num(S(s).commissionPct) : null),
    ref: s => scaled([25, 0], pick({ easy: 1, medium: 1.15, hard: 1.3 }, O(s).start, 'easy')),
  },
  {
    ability: 'inhibition', drill: 'stop', label: 'Preavviso che basta per fermarsi', w: 1, unit: 'ms',
    value: s => (enough(s, 25) ? num(S(s).criticalLeadMs) : null),
    ref: () => [1000, 250],
  },
  {
    ability: 'inhibition', drill: 'portals', label: 'Sfere toccate con il colore sbagliato', w: 0.6, unit: '%',
    value: s => (enough(s, 25) ? share(S(s).wrong, s.trial_count) : null),
    ref: () => [25, 0],
  },
  // --- Flessibilità
  {
    ability: 'flexibility', drill: 'filter', label: 'Errori subito dopo il cambio di regola', w: 1, unit: '%',
    value: s => (num(S(s).rules) >= 4 ? num(S(s).switchErrorPct) : null),
    ref: s => scaled([30, 0], pick({ easy: 1, medium: 1.15, hard: 1.3 }, O(s).start, 'easy')),
  },
  {
    ability: 'flexibility', drill: 'spokes', label: 'Prese giuste dopo il cambio dei colori', w: 0.8, unit: '%',
    value: s => (num(S(s).waves) >= 5 ? num(S(s).afterChangePct) : null),
    ref: () => [40, 100],
  },
  {
    ability: 'flexibility', drill: 'portals', label: 'Tempo in più per cambiare colore', w: 0.8, unit: 'ms',
    value: s => (num(S(s).caught) >= 20 ? num(S(s).switchCostMs) : null),
    ref: () => [600, 50],
  },
  // --- Occhio-mano
  {
    ability: 'coordination', drill: 'pursue', label: 'Tempo dentro la sfera', w: 1, unit: '%',
    value: s => num(S(s).onTargetPct),
    ref: s => {
      const add = pick({ slow: 12, medium: 0, fast: -12 }, O(s).speed, 'medium')
        + pick({ large: 8, medium: 0, small: -12 }, O(s).size, 'medium');
      return [Math.max(2, 20 + add), Math.min(100, 88 + add)];
    },
  },
  {
    ability: 'coordination', drill: 'spokes', label: 'Ritmo retto (secondi della scala)', w: 0.8, unit: 's',
    value: s => (num(S(s).livesLeft) === 0 && num(S(s).durationS) != null
      ? num(S(s).durationS) + pick({ base: 0, medium: 35, advanced: 70 }, O(s).start, 'base') : null),
    ref: () => [40, 190],
  },
  {
    ability: 'coordination', drill: 'firefly', label: 'Tempo per prendere una lucciola', w: 0.6, unit: 'ms',
    value: s => (num(S(s).caught) >= 8 ? num(S(s).medianCatchMs) : null),
    ref: s => scaled([7000, 1500], pick({ calm: 0.85, normal: 1, fast: 1.2 }, O(s).speed, 'normal')),
  },
  // --- Visione d'insieme
  {
    ability: 'tracking', drill: 'tracks', label: 'Velocità a cui segui tutte le palle', w: 1.5, unit: 'm/s', log: true,
    value: s => num(S(s).thresholdMps),
    ref: s => pick({ two: [0.55, 4.2], three: [0.4, 3], four: [0.28, 2.2] }, O(s).targets, 'three'),
  },
  {
    ability: 'tracking', drill: 'mines', label: 'Mina più urgente scelta per prima', w: 0.7, unit: '%',
    value: s => (enough(s, 20) ? num(S(s).priorityPct) : null),
    ref: () => [35, 95],
  },
  // --- Dettaglio in movimento
  {
    ability: 'acuity', drill: 'glance', label: 'Velocità a cui leggi l’anello', w: 1, unit: '°/s', log: true,
    value: s => num(S(s).thresholdDps),
    ref: s => pick({ large: [32, 230], medium: [25, 180], small: [16, 130] }, O(s).size, 'medium'),
  },
  // --- Profondità
  {
    ability: 'depth', drill: 'read', label: 'Errore in lunghezza sul rimbalzo', w: 1, unit: 'cm', log: true,
    value: s => (enough(s, 5) ? num(S(s).meanAbsDepthCm) : null),
    ref: s => scaled(
      pick({ none: [150, 20], net: [220, 40], impact: [350, 80], pre150: [400, 100] }, O(s).occlusion?.mode, 'none'),
      pick({ easy: 0.85, medium: 1, hard: 1.15 }, O(s).difficulty, 'medium'),
    ),
  },
  {
    ability: 'depth', drill: 'intercept', label: 'Errore di profondità del colpo', w: 0.7, unit: 'cm', log: true,
    value: s => (num(S(s).shots) >= 15 ? num(S(s).medianErrorCm) : null),
    ref: () => [500, 50],
  },
  // --- Equilibrio dei due occhi: le serie da 3 minuti restano vicine al contrasto iniziale e non contano
  {
    ability: 'binocular', drill: 'duo', label: 'Contrasto retto dall’altro occhio', w: 1, unit: '%',
    value: s => (enough(s, 12) ? num(S(s).balancePct) : null),
    ref: () => [0, 100],
  },
  // --- Anticipazione: senza occlusione la palla si vede fino in fondo, non si anticipa
  {
    ability: 'anticipation', drill: 'read', label: 'Errore sul rimbalzo a vista coperta', w: 1, unit: 'cm', log: true,
    value: s => (enough(s, 5) && ['net', 'impact', 'pre150'].includes(O(s).occlusion?.mode) ? num(s.mean_error_cm) : null),
    ref: s => scaled(
      pick({ net: [280, 50], impact: [420, 100], pre150: [470, 125] }, O(s).occlusion?.mode, 'net'),
      pick({ easy: 0.85, medium: 1, hard: 1.15 }, O(s).difficulty, 'medium'),
    ),
  },
  // --- Tempo d'impatto
  {
    ability: 'timing', drill: 'rising', label: 'Punteggio medio sul tempo ideale', w: 1, unit: 'pt',
    value: s => (enough(s, 8) ? num(S(s).meanScore) : null),
    ref: s => pick({ easy: [-20, 95], medium: [-40, 90], hard: [-60, 85] }, O(s).difficulty, 'medium'),
  },
  // --- Lucidità sotto pressione: confronto con le prove senza disturbi della stessa serie
  {
    ability: 'composure', drill: 'height', label: 'Rallentamento quando arriva un disturbo', w: 1, unit: 'ms',
    value: s => (disturbed(s) ? num(S(s).fearCostMs) : null),
    ref: s => (O(s).disturbance === 'strong' ? [500, 0] : [420, -20]),
  },
  {
    ability: 'composure', drill: 'height', label: 'Precisione persa quando arriva un disturbo', w: 1, unit: '%',
    value: s => (disturbed(s) ? num(S(s).fearCostAccuracyPct) : null),
    ref: s => (O(s).disturbance === 'strong' ? [35, 0] : [30, 0]),
  },
  {
    ability: 'composure', drill: 'height', label: 'Oscillazione del corpo', w: 0.5, unit: 'cm',
    value: s => (O(s).posture === 'standing' ? num(S(s).lateralRmsCm) : null),
    ref: () => [12, 2],
  },
];

function disturbed(s) {
  return num(S(s).disturbed?.count) >= 4 && num(S(s).calm?.count) >= 4;
}

export function scoreValue(value, [low, high], log = false) {
  if (value == null) return null;
  const f = log ? v => Math.log(Math.max(1e-6, v)) : v => v;
  const t = (f(value) - f(low)) / (f(high) - f(low));
  return Math.min(100, Math.max(0, 100 * t));
}

// sessionsByDrill: { flash: [righe di vr_training_sessions], … }
export function collectEvidence(sessionsByDrill) {
  const evidence = [];
  METRICS.forEach((metric, metricIndex) => {
    for (const session of sessionsByDrill[metric.drill] || []) {
      if (S(session).interrupted) continue;
      const value = metric.value(session);
      const score = scoreValue(value, metric.ref(session), metric.log);
      const at = new Date(session.completed_at).getTime();
      if (score == null || !Number.isFinite(at)) continue;
      evidence.push({ metricIndex, metric, ability: metric.ability, drill: metric.drill, value, score, at, sessionId: session.id });
    }
  });
  return evidence.sort((a, b) => a.at - b.at);
}

// Punteggio di una capacità con le serie fatte fino all'istante at.
export function abilityAt(evidence, abilityId, at) {
  const groups = new Map();
  for (const item of evidence) {
    if (item.ability !== abilityId || item.at > at) continue;
    const weight = 0.5 ** ((at - item.at) / DAY_MS / HALF_LIFE_DAYS);
    const group = groups.get(item.metricIndex) || { metric: item.metric, sum: 0, weight: 0, count: 0, last: null };
    group.sum += item.score * weight;
    group.weight += weight;
    group.count += 1;
    group.last = item;
    groups.set(item.metricIndex, group);
  }
  if (!groups.size) return null;
  let sum = 0;
  let total = 0;
  const sources = [];
  for (const g of groups.values()) {
    // Una serie recente = metà del peso pieno; con più serie ci si avvicina a w.
    const w = g.metric.w * (g.weight / (g.weight + 1));
    const score = g.sum / g.weight;
    sum += score * w;
    total += w;
    sources.push({ drill: g.metric.drill, label: g.metric.label, unit: g.metric.unit, score, count: g.count, weight: w, lastValue: g.last.value, lastAt: g.last.at });
  }
  for (const s of sources) s.weightPct = (100 * s.weight) / total;
  const drills = new Set(sources.map(s => s.drill)).size;
  // Serie diverse, non misure: una serie di Filtro non vale doppio.
  const seen = new Map();
  for (const item of evidence) {
    if (item.ability === abilityId && item.at <= at) seen.set(item.sessionId ?? item.at, 0.5 ** ((at - item.at) / DAY_MS / HALF_LIFE_DAYS));
  }
  const recent = [...seen.values()].reduce((a, b) => a + b, 0);
  const confidence = recent >= 4 && drills >= 2 ? 'high' : recent >= 2 ? 'medium' : 'low';
  return { score: sum / total, confidence, sessions: seen.size, drills, sources: sources.sort((a, b) => b.weight - a.weight) };
}

function endOfDay(ms) {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999).getTime();
}

const average = list => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);

// Profilo completo: capacità, medie delle aree e indice generale.
export function buildProfile(sessionsByDrill, now = Date.now()) {
  const evidence = collectEvidence(sessionsByDrill);
  const abilities = ABILITIES.map(ability => {
    const own = evidence.filter(e => e.ability === ability.id && e.at <= now);
    const current = abilityAt(evidence, ability.id, now);
    const possible = [...new Set(METRICS.filter(m => m.ability === ability.id).map(m => m.drill))];
    if (!current) return { ...ability, score: null, possible, history: [], points: [], sources: [] };
    // Un punto per ogni giorno con almeno una serie utile.
    const days = [...new Set(own.map(e => endOfDay(e.at)))];
    const history = days.map(at => ({ at, score: abilityAt(evidence, ability.id, at).score }));
    // Confronto con 30 giorni fa o, se la storia è più corta, con il primo giorno.
    const before = abilityAt(evidence, ability.id, now - 30 * DAY_MS);
    const reference = before ? { score: before.score, label: '30 giorni fa' }
      : history.length > 1 ? { score: history[0].score, label: 'la prima volta' } : null;
    return {
      ...ability,
      ...current,
      possible,
      history,
      points: own.map(e => ({ at: e.at, score: e.score, drill: e.drill, label: e.metric.label, value: e.value, unit: e.metric.unit })),
      reference,
      delta: reference ? current.score - reference.score : null,
    };
  });
  const counted = abilities.filter(a => !a.standalone);
  const measured = counted.filter(a => a.score != null);
  const areas = AREAS.map(area => {
    const list = counted.filter(a => a.area === area.id);
    const done = list.filter(a => a.score != null);
    return { ...area, score: average(done.map(a => a.score)), measured: done.length, total: list.length };
  });
  return { abilities, areas, score: average(measured.map(a => a.score)), measured: measured.length, total: counted.length };
}
