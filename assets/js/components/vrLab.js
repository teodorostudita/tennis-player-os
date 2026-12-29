import { moduleTitle } from '../data/schema.js?v=1.2.6';
import { canWriteModule, getCurrentAccess } from '../cloud/access.js?v=1.2.24';
import {
  OPPONENT_DRILL_KEY,
  deleteVrSession,
  flushPendingVrSessions,
  loadVrSessions,
  pendingVrSessionCount,
} from '../cloud/vrTrainingCloud.js?v=1.3.22';
import { showInAppAlert, showInAppConfirm } from '../ui/inAppMessages.js?v=1.2.6';
import { DIFFICULTIES, SHOTS, SHOT_TYPES } from '../vr/physicsConfig.js?v=1.3.7';
import { OCCLUSION_MODES } from '../vr/occlusion.js?v=1.3.7';
import { RISING_DIFFICULTIES, RISING_DRILL_KEY } from '../vr/rising/risingDrill.js?v=1.3.18';
import { DISTURBANCE_LEVELS, DRILLS as HEIGHT_DRILLS, HEIGHT_DRILL_KEY } from '../vr/height/drillCatalog.js?v=1.3.21';
import { FLASH_DRILL_KEY } from '../vr/neuro/flashDrill.js?v=1.3.20';
import { FIELDS } from '../vr/neuro/targetEngine.js?v=1.3.20';
import { FILTER_DRILL_KEY, START_LEVELS } from '../vr/neuro/filterDrill.js?v=1.3.23';
import { FUSES, MINES_DRILL_KEY, MINE_FIELDS } from '../vr/neuro/minesDrill.js?v=1.3.24';
import { START_LEVELS as STOP_START_LEVELS, STOP_DRILL_KEY } from '../vr/neuro/stopDrill.js?v=1.3.25';
import { DURATIONS as FIREFLY_DURATIONS, FIREFLY_DRILL_KEY, SPEEDS as FIREFLY_SPEEDS } from '../vr/neuro/fireflyDrill.js?v=1.3.26';
import { DURATIONS as BOUNCE_DURATIONS, BOUNCE_DRILL_KEY, LAYOUTS as BOUNCE_LAYOUTS } from '../vr/neuro/bounceDrill.js?v=1.3.30';
import { DURATIONS as PORTALS_DURATIONS, FIELDS as PORTALS_FIELDS, PORTALS_DRILL_KEY } from '../vr/neuro/portalsDrill.js?v=1.3.30';
import { DURATIONS as PURSUE_DURATIONS, FIELDS as PURSUE_FIELDS, PURSUE_DRILL_KEY, SIZES as PURSUE_SIZES, SPEEDS as PURSUE_SPEEDS } from '../vr/neuro/pursueDrill.js?v=1.3.33';
import { FIELDS as SPOKES_FIELDS, SPOKES_DRILL_KEY, START_LEVELS as SPOKES_START_LEVELS } from '../vr/neuro/spokesDrill.js?v=1.3.34';
import { DURATIONS as INTERCEPT_DURATIONS, INTERCEPT_DRILL_KEY, START_LEVELS as INTERCEPT_START_LEVELS } from '../vr/neuro/interceptDrill.js?v=1.3.28';
import { ROUNDS as TRACKS_ROUNDS, TARGETS as TRACKS_TARGETS, TRACKS_DRILL_KEY } from '../vr/vision/tracksDrill.js?v=1.3.36';
import { GLANCE_DRILL_KEY, PATHS as GLANCE_PATHS, SIZES as GLANCE_SIZES, TRIALS as GLANCE_TRIALS } from '../vr/vision/glanceDrill.js?v=1.3.36';
import { DUO_DRILL_KEY, DURATIONS as DUO_DURATIONS, SIZES as DUO_SIZES, SPEEDS as DUO_SPEEDS } from '../vr/vision/duoDrill.js?v=1.3.37';
import { AREAS, buildProfile } from '../vr/abilities.js?v=1.3.37';
import { ABILITY_NOTE, overallMarkup, profileMarkup, renderAbilityDetail } from './vrAbilities.js?v=1.3.37';

// Dalla v1.3.37 il modulo è diviso in tre aree (Neuro, Visual, Court: vedi AREAS) e in
// testa mostra le capacità, calcolate da più esercizi in ../vr/abilities.js.
//
// Modulo 13 · VR Lab (v1.3.22): plancia degli esercizi, albo dei record per
// esercizio e variante, diario delle serie e storico dettagliato per esercizio.
// I record si calcolano dalle serie del ciclo in corso (vedi loadVrSessions):
// valgono solo le serie complete, confrontate dentro la stessa variante.

function escapeHtml(value = '') {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function vrUrl(athleteId, page = './vr.html') {
  const url = new URL(page, location.href);
  url.hash = '';
  if (athleteId) url.searchParams.set('athlete', athleteId);
  return url.toString();
}

function num(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function signedScore(value) {
  if (value == null) return '—';
  const n = Math.round(value);
  return n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0';
}

function ms(value) {
  return value == null ? '—' : `${Math.round(value)} ms`;
}

function seconds(msValue) {
  return msValue == null ? '—' : `${(msValue / 1000).toFixed(2).replace('.', ',')} s`;
}

// --- Esercizi ------------------------------------------------------------

const ICONS = {
  read: '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M4 24s7-12 20-12 20 12 20 12-7 12-20 12S4 24 4 24Z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><circle cx="24" cy="24" r="6" fill="currentColor"/><path d="M36 36l6 6" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>',
  rising: '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M4 40h40" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><path d="M6 14c6 0 10 26 14 26s6-18 12-18 8 8 10 12" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-dasharray="3 5"/><circle cx="31" cy="22" r="5" fill="currentColor"/></svg>',
  flash: '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M27 4 9 28h13l-3 16 20-26H26l1-14Z" fill="currentColor"/></svg>',
  filter: '<svg viewBox="0 0 48 48" aria-hidden="true"><rect x="5" y="8" width="14" height="14" rx="2" fill="currentColor"/><rect x="29" y="8" width="14" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="3"/><path d="M8 34h22m-7-7 7 7-7 7" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><path d="M38 44V28m-6 6 6-6 6 6" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  mines: '<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="26" r="11" fill="currentColor"/><path d="M24 9v6M24 37v6M7 26h6M35 26h6M12 14l4 4M36 14l-4 4M12 38l4-4M36 38l-4-4" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>',
  stop: '<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="17" cy="24" r="9" fill="currentColor"/><circle cx="34" cy="24" r="9" fill="none" stroke="currentColor" stroke-width="3"/><path d="M29 24h10" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>',
  firefly: '<svg viewBox="0 0 48 48" aria-hidden="true"><ellipse cx="16" cy="20" rx="9" ry="12" fill="none" stroke="currentColor" stroke-width="3"/><path d="M22 29l10 12" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><circle cx="36" cy="14" r="4" fill="currentColor"/><circle cx="30" cy="20" r="1.6" fill="currentColor"/><circle cx="26" cy="25" r="1.2" fill="currentColor"/></svg>',
  bounce: '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M6 10l14 18 10-14 12 20" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="4 4"/><path d="M36 30l6-4 6 4v7l-6 4-6-4z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round" transform="translate(-6 0)"/><circle cx="6" cy="10" r="3.5" fill="currentColor"/></svg>',
  portals: '<svg viewBox="0 0 48 48" aria-hidden="true"><ellipse cx="14" cy="18" rx="7" ry="9" fill="none" stroke="currentColor" stroke-width="3"/><circle cx="14" cy="18" r="3" fill="currentColor"/><path d="M20 22c6 4 10 8 14 14" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-dasharray="3 4"/><circle cx="37" cy="38" r="6" fill="currentColor"/></svg>',
  pursue: '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M5 38c4-16 10-20 14-12s8 6 11-4" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-dasharray="3 5"/><circle cx="34" cy="15" r="10" fill="none" stroke="currentColor" stroke-width="3"/><circle cx="34" cy="15" r="4" fill="currentColor"/></svg>',
  spokes: '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M24 26V11M24 26l13 9M24 26l-13 9" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><circle cx="24" cy="26" r="5.5" fill="currentColor"/><circle cx="24" cy="10" r="5.5" fill="currentColor"/><circle cx="38" cy="36" r="4.5" fill="none" stroke="currentColor" stroke-width="3"/><circle cx="10" cy="36" r="4.5" fill="none" stroke="currentColor" stroke-width="3"/></svg>',
  intercept: '<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="30" cy="18" r="9" fill="none" stroke="currentColor" stroke-width="3"/><circle cx="30" cy="18" r="2.5" fill="currentColor"/><path d="M8 40l14-14" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><path d="M14 40h-6v-6" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  tracks: '<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="13" cy="14" r="6" fill="currentColor"/><circle cx="35" cy="33" r="6" fill="currentColor"/><circle cx="36" cy="12" r="5" fill="none" stroke="currentColor" stroke-width="3"/><circle cx="12" cy="36" r="5" fill="none" stroke="currentColor" stroke-width="3"/><path d="M18 19l11 9" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-dasharray="2 5"/></svg>',
  glance: '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M38 18a12 12 0 1 0 0 12" fill="none" stroke="currentColor" stroke-width="6"/><path d="M3 18h7M3 30h7" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>',
  duo: '<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="17" cy="24" r="12" fill="none" stroke="currentColor" stroke-width="3"/><circle cx="31" cy="24" r="12" fill="none" stroke="currentColor" stroke-width="3" stroke-dasharray="4 4"/><circle cx="24" cy="24" r="4" fill="currentColor"/></svg>',
  height: '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M5 44V12h10v32M33 44V6h10v38" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><path d="M15 20h18" stroke="currentColor" stroke-width="4" stroke-linecap="round"/><circle cx="24" cy="14" r="3" fill="currentColor"/></svg>',
  trophy: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3h10v5a5 5 0 0 1-10 0V3Zm-4 1h4v3a3 3 0 0 1-3 3H3V4Zm18 0h-4v3a3 3 0 0 0 3 3h1V4ZM10 14h4v3h3v3H7v-3h3v-3Z" fill="currentColor"/></svg>',
};

function pursueVariant(s) {
  const short = item => (item?.label || '—').split(' (')[0].toLowerCase();
  const { duration, speed, size, field } = s.settings || {};
  return `${PURSUE_DURATIONS[duration]?.label || '—'} · velocità ${short(PURSUE_SPEEDS[speed])} · sfera ${short(PURSUE_SIZES[size])} · ${short(PURSUE_FIELDS[field])}`;
}

function spokesVariant(s) {
  const { start, field } = s.settings || {};
  return `ritmo ${(SPOKES_START_LEVELS[start]?.label || '—').toLowerCase()} · ${(SPOKES_FIELDS[field]?.label || '—').split(' (')[0].toLowerCase()}`;
}

function tracksVariant(s) {
  const { targets, rounds } = s.settings || {};
  return `${TRACKS_TARGETS[targets]?.label || '—'} · ${(TRACKS_ROUNDS[rounds]?.label || '—').split(' (')[0]}`;
}

function glanceVariant(s) {
  const { size, paths, trials } = s.settings || {};
  const short = item => (item?.label || '—').split(' (')[0].toLowerCase();
  return `anello ${short(GLANCE_SIZES[size])} · ${short(GLANCE_PATHS[paths])} · ${short(GLANCE_TRIALS[trials])}`;
}

function duoVariant(s) {
  const { weakEye, size, speed, duration } = s.settings || {};
  const eye = weakEye === 'left' ? 'sinistro' : weakEye === 'right' ? 'destro' : '—';
  return `occhio debole ${eye} · palla ${(DUO_SIZES[size]?.label || '—').toLowerCase()} · ${(DUO_SPEEDS[speed]?.label || '—').toLowerCase()} · ${DUO_DURATIONS[duration]?.label || '—'}`;
}

function metersPerSecond(value) {
  return value == null ? '—' : `${Number(value).toFixed(2).replace('.', ',')} m/s`;
}

function degreesPerSecond(value) {
  return value == null ? '—' : `${Math.round(value)}°/s`;
}

const DRILL_VIEWS = [
  {
    id: 'read',
    key: OPPONENT_DRILL_KEY,
    name: 'Lettura del colpo',
    tag: 'Anticipazione',
    accent: '#4f8cff',
    page: './vr.html',
    blurb: 'Un avversario animato gioca dritti in topspin, slice o piatto: indica col controller dove rimbalzerà la palla, anche leggendo solo il gesto.',
    setup: 'In piedi · 2 m dietro la linea di fondo',
    metricLabel: 'Errore medio',
    better: 'low',
    unit: 'cm',
    value: s => num(s.mean_error_cm),
    format: v => `${Math.round(v)} cm`,
    variant: s => `Occlusione ${OCCLUSION_MODES[s.settings?.occlusion?.mode]?.short || '—'}`,
  },
  {
    id: 'rising',
    key: RISING_DRILL_KEY,
    name: 'Palla in salita',
    tag: 'Tempo d’impatto',
    accent: '#ffb547',
    page: './vr-anticipo.html',
    blurb: 'Il lanciapalle manda una palla alta e lenta: avanza e toccala poco prima dell’apice. +100 al tempo ideale, 0 all’apice, negativo in discesa.',
    setup: 'In piedi · 2,5–3 m liberi in avanti',
    metricLabel: 'Punteggio medio',
    better: 'high',
    unit: 'pt',
    value: s => num(s.summary?.meanScore),
    format: v => signedScore(v),
    variant: s => `Difficoltà ${RISING_DIFFICULTIES[s.settings?.difficulty]?.label || '—'}`,
  },
  {
    id: 'flash',
    key: FLASH_DRILL_KEY,
    name: 'Lampo',
    tag: 'Neuro · reazione',
    accent: '#b57cff',
    page: './vr-lampo.html',
    blurb: 'Mani unite al petto; dopo un’attesa casuale si accende un bersaglio a portata di braccio. Misura il tempo di reazione: latenza più movimento.',
    setup: 'Da fermi · in piedi o seduti',
    metricLabel: 'Tempo mediano',
    better: 'low',
    unit: 'ms',
    value: s => num(s.summary?.medianRtMs),
    format: v => ms(v),
    variant: s => `Campo ${FIELDS[s.settings?.field]?.label || '—'}`,
  },
  {
    id: 'filter',
    key: FILTER_DRILL_KEY,
    name: 'Filtro',
    tag: 'Neuro · inibizione',
    accent: '#ff5fa8',
    page: './vr-filtro.html',
    blurb: 'Cubi rosa e azzurri in arrivo: due frecce colorate dicono quali colpire (colore e lato), gli altri si lasciano passare. La regola cambia, la velocità e i punti crescono col livello, poi ruota tutto.',
    setup: 'In piedi · da fermi, braccia libere',
    metricLabel: 'Punti',
    better: 'high',
    unit: 'pt',
    value: s => num(s.summary?.score),
    format: v => `${Math.round(v)} pt`,
    variant: s => `Partenza ${START_LEVELS[s.settings?.start]?.label || '—'} · ${s.settings?.lives ?? '—'} vite`,
  },
  {
    id: 'mines',
    key: MINES_DRILL_KEY,
    name: 'Disinnesco',
    tag: 'Neuro · priorità',
    accent: '#7bdc3d',
    page: './vr-mine.html',
    blurb: 'Mine attorno a te, anche ai lati: da verdi diventano rosse ed esplodono. Toccale in tempo scegliendo la più urgente; arrivano sempre più fitte.',
    setup: 'In piedi · 1 m libero tutto attorno',
    metricLabel: 'Punti',
    better: 'high',
    unit: 'pt',
    value: s => num(s.summary?.score),
    format: v => `${Math.round(v)} pt`,
    variant: s => `Detonazione ${(FUSES[s.settings?.fuse]?.label || '—').split(' (')[0]} · ${s.settings?.field === 'front' ? 'davanti' : 'attorno'} · ${s.settings?.lives ?? '—'} vit${s.settings?.lives === 1 ? 'a' : 'e'}`,
  },
  {
    id: 'stop',
    key: STOP_DRILL_KEY,
    name: 'Contrordine',
    tag: 'Neuro · inibizione',
    accent: '#ff9a1f',
    page: './vr-contrordine.html',
    blurb: 'Palle blu da toccare in arrivo; alcune in volo diventano arancioni e vanno lasciate passare. Il cambio di colore si adatta e arriva sempre più tardi.',
    setup: 'In piedi · 1 m libero attorno',
    metricLabel: 'Punti',
    better: 'high',
    unit: 'pt',
    value: s => num(s.summary?.score),
    format: v => `${Math.round(v)} pt`,
    variant: s => `Partenza ${STOP_START_LEVELS[s.settings?.start]?.label || '—'} · ${s.settings?.lives ?? '—'} vite`,
  },
  {
    id: 'firefly',
    key: FIREFLY_DRILL_KEY,
    name: 'Retino',
    tag: 'Neuro · inseguimento',
    accent: '#35e6ff',
    page: './vr-retino.html',
    blurb: 'Le lucciole scappano una alla volta dalla gabbia e vagano per la stanza: prendile con il retino. Col grilletto il retino si allunga fino a 1,3 m.',
    setup: 'In piedi · 1,5 m libero attorno',
    metricLabel: 'Punti',
    better: 'high',
    unit: 'pt',
    value: s => num(s.summary?.score),
    format: v => `${Math.round(v)} pt`,
    variant: s => `${FIREFLY_DURATIONS[s.settings?.duration]?.label || '—'} · lucciole ${(FIREFLY_SPEEDS[s.settings?.speed]?.label || '—').toLowerCase()}`,
  },
  {
    id: 'bounce',
    key: BOUNCE_DRILL_KEY,
    name: 'Rimbalzo',
    tag: 'Neuro · localizzazione',
    accent: '#ff9a1a',
    page: './vr-rimbalzo.html',
    blurb: 'Un fotone rimbalza sulle pareti e finisce in uno dei contenitori attorno a te, anche alle spalle: seguilo con occhi e orecchie (suono 3D) e tocca il contenitore acceso.',
    setup: 'In piedi · 1,5 m libero attorno',
    metricLabel: 'Punti',
    better: 'high',
    unit: 'pt',
    value: s => num(s.summary?.score),
    format: v => `${Math.round(v)} pt`,
    variant: s => `${BOUNCE_DURATIONS[s.settings?.duration]?.label || '—'} · ${(BOUNCE_LAYOUTS[s.settings?.layout]?.label || '—').split(' (')[0].toLowerCase()}`,
  },
  {
    id: 'portals',
    key: PORTALS_DRILL_KEY,
    name: 'Portali',
    tag: 'Neuro · colore e mano',
    accent: '#e23cff',
    page: './vr-portali.html',
    blurb: 'Dai portali escono sfere colorate che volano verso di te: toccale con la mano del loro colore. Il grilletto cambia il colore della mano (sinistra verde/rosso, destra viola/blu).',
    setup: 'In piedi · 1,5 m libero attorno',
    metricLabel: 'Punti',
    better: 'high',
    unit: 'pt',
    value: s => num(s.summary?.score),
    format: v => `${Math.round(v)} pt`,
    variant: s => `${PORTALS_DURATIONS[s.settings?.duration]?.label || '—'} · ${(PORTALS_FIELDS[s.settings?.field]?.label || '—').split(' (')[0].toLowerCase()}`,
  },
  {
    id: 'pursue',
    key: PURSUE_DRILL_KEY,
    name: 'Inseguimento',
    tag: 'Neuro · occhio-mano',
    accent: '#2ee86a',
    page: './vr-inseguimento.html',
    blurb: 'Una sfera si sposta di continuo con cambi di direzione improvvisi: resta col controller esattamente dentro. Conta la percentuale di tempo in cui ci sei.',
    setup: 'In piedi · 1,5 m libero attorno',
    metricLabel: 'Dentro la sfera',
    better: 'high',
    unit: '%',
    value: s => num(s.summary?.onTargetPct),
    format: v => `${Math.round(v)}%`,
    variant: pursueVariant,
  },
  {
    id: 'spokes',
    key: SPOKES_DRILL_KEY,
    name: 'Raggi',
    tag: 'Neuro · colore e lato',
    accent: '#ffc21a',
    page: './vr-raggi.html',
    blurb: 'Tripodi colorati arrivano ruotando: tocca il braccio che ha lo stesso colore del centro, con la mano di quel colore. I colori delle mani cambiano a ogni ondata. Dieci vite.',
    setup: 'In piedi · 1,5 m libero attorno',
    metricLabel: 'Tripodi presi',
    better: 'high',
    unit: 'presi',
    value: s => num(s.summary?.caught),
    format: v => `${Math.round(v)} presi`,
    variant: spokesVariant,
  },
  {
    id: 'intercept',
    key: INTERCEPT_DRILL_KEY,
    name: 'Intercetta',
    tag: 'Neuro · anticipazione',
    accent: '#36b4ff',
    page: './vr-intercetta.html',
    blurb: 'Bersagli azzurri e arancioni lungo un tunnel: spari con la mano dietro, la mano avanti regola la profondità del colpo, e chi sta dietro decide il colore.',
    setup: 'In piedi · 1 m libero attorno',
    metricLabel: 'Punti',
    better: 'high',
    unit: 'pt',
    value: s => num(s.summary?.score),
    format: v => `${Math.round(v)} pt`,
    variant: s => `${INTERCEPT_DURATIONS[s.settings?.duration]?.label || '—'} · partenza ${(INTERCEPT_START_LEVELS[s.settings?.start]?.label || '—').toLowerCase()}`,
  },
  {
    id: 'tracks',
    key: TRACKS_DRILL_KEY,
    name: 'Tracce',
    tag: 'Vista · più oggetti',
    accent: '#d9e64a',
    page: './vr-tracce.html',
    blurb: 'Otto palle identiche: alcune si illuminano, poi tutte si muovono e rimbalzano. Seguile insieme con lo sguardo e, quando si fermano, indica quelle giuste. La velocità si adatta a te.',
    setup: 'Da fermi · in piedi o seduti',
    metricLabel: 'Velocità seguita',
    better: 'high',
    unit: 'm/s',
    value: s => num(s.summary?.thresholdMps),
    format: metersPerSecond,
    variant: tracksVariant,
  },
  {
    id: 'glance',
    key: GLANCE_DRILL_KEY,
    name: 'Colpo d’occhio',
    tag: 'Vista · dettaglio in moto',
    accent: '#ff7a59',
    page: './vr-colpo-docchio.html',
    blurb: 'Una palla attraversa il campo visivo con un anello aperto da un lato: seguila con gli occhi e indica l’apertura con la levetta. Più leggi bene, più la palla va veloce.',
    setup: 'Da fermi · in piedi o seduti',
    metricLabel: 'Velocità letta',
    better: 'high',
    unit: '°/s',
    value: s => num(s.summary?.thresholdDps),
    format: degreesPerSecond,
    variant: glanceVariant,
  },
  {
    id: 'duo',
    key: DUO_DRILL_KEY,
    name: 'Due occhi',
    tag: 'Vista · occhio pigro',
    accent: '#8fb8ff',
    page: './vr-due-occhi.html',
    blurb: 'Ogni occhio vede palle diverse: per prenderle tutte devono lavorare insieme. L’altro occhio parte sbiadito e torna nitido man mano che quello debole tiene. Solo con l’ok dello specialista.',
    setup: 'Da fermi · con gli occhiali prescritti',
    metricLabel: 'Equilibrio',
    better: 'high',
    unit: '%',
    value: s => num(s.summary?.balancePct),
    format: v => `${Math.round(v)}%`,
    variant: duoVariant,
  },
  {
    id: 'height',
    key: HEIGHT_DRILL_KEY,
    name: 'Altezza',
    tag: 'Sotto pressione',
    accent: '#3fd6a0',
    page: './vr-altezza.html',
    blurb: 'Trave d’acciaio tra due grattacieli, allineata a un’asse reale sul pavimento: bersagli da colpire mentre vento e scricchiolii mettono alla prova.',
    setup: 'Si parte seduti e a quota bassa',
    metricLabel: 'Tempo medio',
    better: 'low',
    unit: 'ms',
    value: s => num(s.summary?.meanRtMs),
    format: v => seconds(v),
    variant: s => HEIGHT_DRILLS[s.settings?.drill]?.label || 'Esercizio',
  },
];

function isBetter(view, a, b) {
  return view.better === 'low' ? a < b : a > b;
}

function isValid(view, session) {
  return !session.summary?.interrupted && view.value(session) != null;
}

// Arricchisce le serie (più recente prima) con il record di variante:
// recordKind 'first' = primo riferimento, 'improved' = record migliorato.
function analyze(view, sessions) {
  const chronological = [...sessions].sort((a, b) => new Date(a.completed_at) - new Date(b.completed_at));
  const records = new Map();
  for (const session of chronological) {
    session.view = view;
    session.variantLabel = view.variant(session);
    session.metric = view.value(session);
    session.recordKind = null;
    if (!isValid(view, session)) continue;
    const current = records.get(session.variantLabel);
    if (!current) {
      session.recordKind = 'first';
      records.set(session.variantLabel, { variant: session.variantLabel, value: session.metric, date: session.completed_at, count: 1 });
    } else {
      current.count += 1;
      if (isBetter(view, session.metric, current.value)) {
        session.recordKind = 'improved';
        Object.assign(current, { value: session.metric, date: session.completed_at });
      }
    }
  }
  return {
    view,
    sessions,
    chronological,
    records: [...records.values()].sort((a, b) => b.count - a.count),
    recordFor: label => records.get(label) || null,
  };
}

// --- Date ------------------------------------------------------------------

function formatDate(value) {
  return new Date(value).toLocaleString('it-IT', {
    day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit',
  });
}

function shortDate(value) {
  return new Date(value).toLocaleDateString('it-IT', { day: 'numeric', month: 'short' });
}

function dayKey(value) {
  const d = new Date(value);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function daysAgo(value) {
  const start = date => new Date(date.getFullYear(), date.getMonth(), date.getDate());
  return Math.round((start(new Date()) - start(new Date(value))) / 86400000);
}

function relativeDay(value) {
  const days = daysAgo(value);
  if (days <= 0) return 'Oggi';
  if (days === 1) return 'Ieri';
  if (days < 7) return `${days} giorni fa`;
  return shortDate(value);
}

function dayHeading(value) {
  const days = daysAgo(value);
  const label = new Date(value).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
  if (days <= 0) return `Oggi · ${label}`;
  if (days === 1) return `Ieri · ${label}`;
  return label.charAt(0).toUpperCase() + label.slice(1);
}

// --- Grafici -------------------------------------------------------------

// Normalizza i valori in modo che "in alto" sia sempre meglio.
function scaleY(view, values, top, bottom) {
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (view.id === 'rising') { min = Math.min(min, -20); max = Math.max(max, 100); }
  const span = max - min || 1;
  min -= span * 0.12;
  max += span * 0.12;
  return v => {
    const t = (v - min) / (max - min);
    const k = view.better === 'low' ? t : 1 - t;
    return top + k * (bottom - top);
  };
}

function sparkline(view, analysis) {
  const points = analysis.chronological.filter(s => isValid(view, s)).slice(-12);
  if (points.length < 2) return '<div class="vrx-spark vrx-spark-empty" aria-hidden="true"></div>';
  const values = points.map(s => s.metric);
  const w = 160;
  const h = 44;
  const x = i => 4 + (i * (w - 8)) / (points.length - 1);
  const y = scaleY(view, values, 4, h - 4);
  const line = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  return `
    <svg class="vrx-spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
      <path d="${line} L${x(values.length - 1).toFixed(1)},${h} L${x(0).toFixed(1)},${h} Z" fill="var(--accent)" opacity=".16"/>
      <path d="${line}" fill="none" stroke="var(--accent)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
      <circle cx="${x(values.length - 1).toFixed(1)}" cy="${y(values.at(-1)).toFixed(1)}" r="3.4" fill="var(--accent)"/>
    </svg>`;
}

function trendChart(view, analysis) {
  const points = analysis.chronological.filter(s => isValid(view, s));
  if (points.length < 2) {
    return `<div class="vrx-chart-empty">Il grafico si disegna dalla seconda serie completa di ${escapeHtml(view.name)}.</div>`;
  }
  const values = points.map(s => s.metric);
  const w = 720;
  const h = 200;
  const padX = 18;
  const x = i => padX + (i * (w - 2 * padX)) / (points.length - 1);
  const y = scaleY(view, values, 18, h - 22);
  const line = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const gradientId = `vrx-grad-${view.id}`;
  const zero = view.id === 'rising'
    ? `<line x1="0" x2="${w}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}" class="vrx-chart-zero"/>`
    : '';
  return `
    <figure class="vrx-chart" style="--accent:${view.accent}">
      <svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img"
        aria-label="${escapeHtml(`${view.metricLabel}: da ${view.format(values[0])} a ${view.format(values.at(-1))}`)}">
        <defs>
          <linearGradient id="${gradientId}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="${view.accent}" stop-opacity=".38"/>
            <stop offset="1" stop-color="${view.accent}" stop-opacity="0"/>
          </linearGradient>
        </defs>
        ${[0.25, 0.5, 0.75].map(t => `<line x1="0" x2="${w}" y1="${(h * t).toFixed(1)}" y2="${(h * t).toFixed(1)}" class="vrx-chart-grid"/>`).join('')}
        ${zero}
        <path d="${line} L${x(values.length - 1).toFixed(1)},${h} L${x(0).toFixed(1)},${h} Z" fill="url(#${gradientId})"/>
        <path d="${line}" fill="none" stroke="${view.accent}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
        ${points.map((s, i) => `
          <circle cx="${x(i).toFixed(1)}" cy="${y(s.metric).toFixed(1)}" r="${s.recordKind === 'improved' ? 6 : 4}"
            class="${s.recordKind === 'improved' ? 'vrx-dot-record' : 'vrx-dot'}" vector-effect="non-scaling-stroke">
            <title>${escapeHtml(`${shortDate(s.completed_at)} · ${s.variantLabel} · ${view.format(s.metric)}${s.recordKind === 'improved' ? ' · record' : ''}`)}</title>
          </circle>`).join('')}
      </svg>
      <figcaption>${escapeHtml(view.metricLabel)} per serie completa, dalla più vecchia alla più recente · in alto è meglio · <span class="vrx-legend-record"></span> record migliorato</figcaption>
    </figure>`;
}

// --- Plancia --------------------------------------------------------------

function heroMarkup(analyses) {
  const all = analyses.flatMap(a => a.sessions);
  const last = all.reduce((acc, s) => (!acc || new Date(s.completed_at) > new Date(acc.completed_at) ? s : acc), null);
  const week = all.filter(s => daysAgo(s.completed_at) < 7).length;
  const records = analyses.reduce((n, a) => n + a.records.length, 0);
  const stat = (label, value, hint = '') => `
    <div class="vrx-stat"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong>${hint ? `<small>${escapeHtml(hint)}</small>` : ''}</div>`;
  return `
    ${stat('Serie nel ciclo', String(all.length), all.length ? '' : 'storico azzerato')}
    ${stat('Ultimo allenamento', last ? relativeDay(last.completed_at) : '—', last ? last.view.name : 'ancora nessuno')}
    ${stat('Ultimi 7 giorni', String(week), 'serie completate o interrotte')}
    ${stat('Record attivi', String(records), records ? 'per esercizio e variante' : 'da conquistare')}`;
}

function drillCardMarkup(view, analysis, url, canLaunch) {
  const last = analysis.sessions[0] || null;
  const record = last ? analysis.recordFor(last.variantLabel) : analysis.records[0] || null;
  let lastLine = '<span class="vrx-card-muted">Nessuna serie nel ciclo</span>';
  if (last) {
    let delta = '';
    if (last.recordKind === 'improved') delta = '<em class="vrx-pill vrx-pill-gold">Nuovo record</em>';
    else if (last.recordKind === 'first') delta = '<em class="vrx-pill">Primo riferimento</em>';
    else if (last.metric != null && record) {
      const diff = Math.abs(last.metric - record.value);
      const shown = view.unit === 'ms' && view.id === 'height' ? seconds(diff) : `${Math.round(diff)} ${view.unit}`;
      delta = `<em class="vrx-pill vrx-pill-soft">${escapeHtml(shown)} dal record</em>`;
    } else if (last.summary?.interrupted) delta = '<em class="vrx-pill vrx-pill-soft">Interrotta</em>';
    lastLine = `<strong>${escapeHtml(last.metric == null ? '—' : view.format(last.metric))}</strong> ${delta}`;
  }
  return `
    <article class="vrx-card" style="--accent:${view.accent}">
      <header class="vrx-card-head">
        <span class="vrx-icon">${ICONS[view.id]}</span>
        <div>
          <span class="vrx-tag">${escapeHtml(view.tag)}</span>
          <h4>${escapeHtml(view.name)}</h4>
        </div>
      </header>
      <p class="vrx-card-blurb">${escapeHtml(view.blurb)}</p>
      <div class="vrx-card-metrics">
        <div class="vrx-record">
          <span>${ICONS.trophy} Record</span>
          <strong>${record ? escapeHtml(view.format(record.value)) : '—'}</strong>
          <small>${record ? `${escapeHtml(record.variant)}<br>${escapeHtml(shortDate(record.date))} · su ${record.count} serie` : 'La prima serie completa lo stabilisce'}</small>
        </div>
        <div class="vrx-last">
          <span>Ultima${last ? ` · ${escapeHtml(relativeDay(last.completed_at))}` : ''}</span>
          <div>${lastLine}</div>
          ${sparkline(view, analysis)}
        </div>
      </div>
      <footer class="vrx-card-foot">
        <span class="vrx-card-muted">${escapeHtml(view.setup)}</span>
        ${canLaunch
          ? `<a class="vrx-launch" href="${escapeHtml(url)}">Avvia <span aria-hidden="true">→</span></a>`
          : '<span class="vrx-card-muted">Serve il permesso di scrittura</span>'}
      </footer>
    </article>`;
}

function cardSkeleton(view) {
  return `
    <article class="vrx-card vrx-card-loading" style="--accent:${view.accent}">
      <header class="vrx-card-head">
        <span class="vrx-icon">${ICONS[view.id]}</span>
        <div><span class="vrx-tag">${escapeHtml(view.tag)}</span><h4>${escapeHtml(view.name)}</h4></div>
      </header>
      <p class="vrx-card-blurb">${escapeHtml(view.blurb)}</p>
      <div class="vrx-shimmer"></div>
    </article>`;
}

function recordsBoardMarkup(analyses) {
  if (!analyses.some(a => a.records.length)) {
    return `
      <div class="vrx-empty">
        <span class="vrx-empty-icon">${ICONS.trophy}</span>
        <div>
          <strong>L’albo è pulito: si riparte da zero.</strong>
          <p>Ogni esercizio tiene un record per variante (occlusione, difficoltà, campo, tipo di prova). La prima serie completa fissa il riferimento, le successive lo migliorano. Le serie interrotte non contano.</p>
        </div>
      </div>`;
  }
  return `
    <div class="vrx-board">
      ${analyses.map(({ view, records }) => `
        <section class="vrx-board-col" style="--accent:${view.accent}">
          <h5><span class="vrx-icon vrx-icon-sm">${ICONS[view.id]}</span>${escapeHtml(view.name)}</h5>
          ${records.length
            ? `<ul>${records.map(r => `
                <li>
                  <span>${escapeHtml(r.variant)}</span>
                  <strong>${escapeHtml(view.format(r.value))}</strong>
                  <small>${escapeHtml(shortDate(r.date))} · su ${r.count} serie</small>
                </li>`).join('')}</ul>`
            : '<p class="vrx-card-muted">Nessun record ancora.</p>'}
        </section>`).join('')}
    </div>`;
}

function diaryMarkup(analyses) {
  const items = analyses.flatMap(a => a.sessions)
    .sort((a, b) => new Date(b.completed_at) - new Date(a.completed_at))
    .slice(0, 20);
  if (!items.length) {
    return '<p class="vrx-card-muted">Il diario si riempie con le prossime serie: ogni allenamento compare qui con data, variante e risultato.</p>';
  }
  const groups = [];
  for (const item of items) {
    const key = dayKey(item.completed_at);
    if (groups.at(-1)?.key !== key) groups.push({ key, date: item.completed_at, items: [] });
    groups.at(-1).items.push(item);
  }
  return groups.map(group => `
    <div class="vrx-day">
      <h5>${escapeHtml(dayHeading(group.date))}</h5>
      <ul>
        ${group.items.map(s => `
          <li style="--accent:${s.view.accent}">
            <span class="vrx-dot-icon">${ICONS[s.view.id]}</span>
            <div class="vrx-diary-main">
              <strong>${escapeHtml(s.view.name)}</strong>
              <small>${escapeHtml(new Date(s.completed_at).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' }))} · ${escapeHtml(s.variantLabel)} · ${s.trial_count} prove${s.summary?.interrupted ? ' · interrotta' : ''}</small>
            </div>
            <div class="vrx-diary-value">
              <strong>${escapeHtml(s.metric == null ? '—' : s.view.format(s.metric))}</strong>
              ${s.recordKind === 'improved' ? `<em class="vrx-pill vrx-pill-gold">${ICONS.trophy} Record</em>` : ''}
              ${s.recordKind === 'first' ? '<em class="vrx-pill">Riferimento</em>' : ''}
            </div>
          </li>`).join('')}
      </ul>
    </div>`).join('');
}

// --- Tabelle dettagliate (una per esercizio) ---------------------------------

function interruptedNote(s) {
  return s.summary?.interrupted ? ` <small title="Serie interrotta">/${s.summary.plannedTrialCount ?? ''} interrotta</small>` : '';
}

function deleteCell(s, canDelete) {
  return canDelete ? `<td><button type="button" data-vr-delete="${escapeHtml(s.id)}" aria-label="Elimina serie">✕</button></td>` : '';
}

function recordCell(s) {
  return s.recordKind === 'improved' ? ` <span class="vrx-table-record" title="Record migliorato">${ICONS.trophy}</span>` : '';
}

function signed(cm, positive, negative) {
  if (cm == null) return '—';
  if (Math.abs(cm) < 5) return 'centrata';
  return cm > 0 ? `${Math.round(cm)} ${positive}` : `${Math.round(-cm)} ${negative}`;
}

function deltaText(value) {
  if (value == null) return '—';
  if (Math.abs(value) < 10) return 'sul tempo';
  return value < 0 ? `${Math.round(-value)} ms prima` : `${Math.round(value)} ms dopo`;
}

const TABLES = {
  read: {
    head: `<th>Data</th><th>Lanci</th><th class="hide-mobile">Occlusione</th><th class="hide-mobile">Difficoltà</th><th>Medio</th>
      ${SHOT_TYPES.map(type => `<th class="hide-mobile">${escapeHtml(SHOTS[type].label)}</th>`).join('')}
      <th class="hide-mobile">Mediano</th><th class="hide-mobile">Tendenza</th>`,
    row: s => `
      <td class="num">${escapeHtml(formatDate(s.completed_at))}</td>
      <td class="num">${s.trial_count}${interruptedNote(s)}</td>
      <td class="hide-mobile">${escapeHtml(OCCLUSION_MODES[s.settings?.occlusion?.mode]?.short || '—')}</td>
      <td class="hide-mobile">${escapeHtml(DIFFICULTIES[s.settings?.difficulty]?.label || '—')}</td>
      <td class="num"><strong>${s.mean_error_cm == null ? '—' : `${Math.round(s.mean_error_cm)} cm`}</strong>${recordCell(s)}</td>
      ${SHOT_TYPES.map(type => {
        const stats = s.summary?.byShotType?.[type];
        return `<td class="num hide-mobile">${stats ? `${Math.round(stats.meanErrorCm)} cm <small>(${stats.count})</small>` : '—'}</td>`;
      }).join('')}
      <td class="num hide-mobile">${s.median_error_cm == null ? '—' : `${Math.round(s.median_error_cm)} cm`}</td>
      <td class="hide-mobile">${escapeHtml(signed(s.summary?.meanDepthBiasCm, 'cm lungo', 'cm corto'))} · ${escapeHtml(signed(s.summary?.meanLateralBiasCm, 'cm dx', 'cm sx'))}</td>`,
    note: 'Errore medio tra punto indicato e rimbalzo reale, anche per tipo di colpo. Tendenza: dove cade in media la stima rispetto al rimbalzo.',
  },
  rising: {
    head: '<th>Data</th><th>Palle</th><th class="hide-mobile">Difficoltà</th><th class="hide-mobile">Anticipo</th><th>Medio</th><th class="hide-mobile">Salita · apice · discesa · mancate</th><th class="hide-mobile">Scarto medio</th>',
    row: s => `
      <td class="num">${escapeHtml(formatDate(s.completed_at))}</td>
      <td class="num">${s.trial_count}${interruptedNote(s)}</td>
      <td class="hide-mobile">${escapeHtml(RISING_DIFFICULTIES[s.settings?.difficulty]?.label || '—')}</td>
      <td class="num hide-mobile">${s.settings?.leadS == null ? '—' : `${String(s.settings.leadS).replace('.', ',')} s`}</td>
      <td class="num"><strong>${signedScore(s.summary?.meanScore)}</strong>${recordCell(s)}</td>
      <td class="num hide-mobile">${[s.summary?.rising, s.summary?.apex, s.summary?.falling, s.summary?.misses].map(v => v ?? '—').join(' · ')}</td>
      <td class="hide-mobile">${escapeHtml(deltaText(s.summary?.meanDeltaMs))}</td>`,
    note: 'Punteggio medio per serie (da −100 a +100) e distribuzione dei contatti.',
  },
  flash: {
    head: '<th>Data</th><th>Bersagli</th><th class="hide-mobile">Campo</th><th>Mediano</th><th class="hide-mobile">Latenza · movimento</th><th class="hide-mobile">Variabilità</th><th class="hide-mobile">Mancati · anticipi · false part.</th>',
    row: s => `
      <td class="num">${escapeHtml(formatDate(s.completed_at))}</td>
      <td class="num">${s.trial_count}${interruptedNote(s)}</td>
      <td class="hide-mobile">${escapeHtml(FIELDS[s.settings?.field]?.label || '—')}</td>
      <td class="num"><strong>${ms(s.summary?.medianRtMs)}</strong>${recordCell(s)}</td>
      <td class="num hide-mobile">${ms(s.summary?.medianOnsetMs)} · ${ms(s.summary?.medianMotorMs)}</td>
      <td class="num hide-mobile">${ms(s.summary?.iqrRtMs)}</td>
      <td class="num hide-mobile">${[s.summary?.misses, s.summary?.anticipations, s.summary?.falseStarts].map(v => v ?? '—').join(' · ')}</td>`,
    note: 'Tempo di reazione mediano per serie, diviso in latenza (partenza della mano) e movimento.',
  },
  filter: {
    head: '<th>Data</th><th>Punti</th><th>Livello</th><th class="hide-mobile">Partenza</th><th class="hide-mobile">Precisione</th><th class="hide-mobile">Sbagliati · mancati</th><th class="hide-mobile">Errori dopo cambio regola</th>',
    row: s => `
      <td class="num">${escapeHtml(formatDate(s.completed_at))}</td>
      <td class="num"><strong>${s.summary?.score ?? '—'}</strong>${recordCell(s)}${interruptedNote(s)}</td>
      <td class="num">${s.summary?.levelReached ?? '—'}</td>
      <td class="hide-mobile">${escapeHtml(START_LEVELS[s.settings?.start]?.label || '—')} · ${s.settings?.lives ?? '—'} vite</td>
      <td class="num hide-mobile">${s.summary?.accuracyPct == null ? '—' : `${String(s.summary.accuracyPct).replace('.', ',')}%`}</td>
      <td class="num hide-mobile">${s.summary?.wrong ?? '—'} · ${s.summary?.misses ?? '—'}</td>
      <td class="num hide-mobile">${s.summary?.switchErrorPct == null ? '—' : `${String(s.summary.switchErrorPct).replace('.', ',')}%`} <small>(stabile ${s.summary?.steadyErrorPct == null ? '—' : `${String(s.summary.steadyErrorPct).replace('.', ',')}%`})</small></td>`,
    note: 'Punti e livello raggiunto per serie. Sbagliati: cubi da lasciar passare colpiti (impulsività). Mancati: cubi giusti lasciati passare. Errori dopo cambio regola: nei primi 3 cubi di ogni regola, confrontati con quelli a regola stabile.',
  },
  mines: {
    head: '<th>Data</th><th>Punti</th><th>Durata</th><th class="hide-mobile">Detonazione · zona</th><th class="hide-mobile">Disinnescate (max insieme)</th><th class="hide-mobile">Tempo mediano</th><th class="hide-mobile">Priorità giusta</th>',
    row: s => `
      <td class="num">${escapeHtml(formatDate(s.completed_at))}</td>
      <td class="num"><strong>${s.summary?.score ?? '—'}</strong>${recordCell(s)}${interruptedNote(s)}</td>
      <td class="num">${s.summary?.durationS == null ? '—' : `${Math.round(s.summary.durationS)} s`}</td>
      <td class="hide-mobile">${escapeHtml((FUSES[s.settings?.fuse]?.label || '—').split(' (')[0])} · ${escapeHtml((MINE_FIELDS[s.settings?.field]?.label || '—').split(' (')[0])}</td>
      <td class="num hide-mobile">${s.summary?.defused ?? '—'} (${s.summary?.maxActive ?? '—'})</td>
      <td class="num hide-mobile">${ms(s.summary?.medianDefuseMs)}</td>
      <td class="num hide-mobile">${s.summary?.priorityPct == null ? '—' : `${String(s.summary.priorityPct).replace('.', ',')}%`}</td>`,
    note: 'Punti e durata per serie. Tempo mediano: dalla comparsa della mina al tocco. Priorità giusta: quando c’erano più mine, quante volte si è toccata la più vicina all’esplosione.',
  },
  stop: {
    head: '<th>Data</th><th>Punti</th><th>Livello</th><th class="hide-mobile">Preavviso critico</th><th class="hide-mobile">Arancioni evitate</th><th class="hide-mobile">Blu mancate</th><th class="hide-mobile">Durata</th>',
    row: s => `
      <td class="num">${escapeHtml(formatDate(s.completed_at))}</td>
      <td class="num"><strong>${s.summary?.score ?? '—'}</strong>${recordCell(s)}${interruptedNote(s)}</td>
      <td class="num">${s.summary?.levelReached ?? '—'}</td>
      <td class="num hide-mobile">${ms(s.summary?.criticalLeadMs)}</td>
      <td class="num hide-mobile">${s.summary?.stopSuccessPct == null ? '—' : `${String(s.summary.stopSuccessPct).replace('.', ',')}%`}</td>
      <td class="num hide-mobile">${s.summary?.misses ?? '—'}</td>
      <td class="num hide-mobile">${s.summary?.durationS == null ? '—' : `${Math.round(s.summary.durationS)} s`}</td>`,
    note: 'Preavviso critico: quanto prima dell’arrivo la palla diventa arancione quando la difficoltà si è assestata; più basso è meglio (si riesce a fermare il braccio più tardi).',
  },
  firefly: {
    head: '<th>Data</th><th>Punti</th><th>Prese (perse)</th><th class="hide-mobile">Punti medi</th><th class="hide-mobile">Tempo mediano</th><th class="hide-mobile">Con retino lungo</th><th class="hide-mobile">Durata · lucciole</th>',
    row: s => `
      <td class="num">${escapeHtml(formatDate(s.completed_at))}</td>
      <td class="num"><strong>${s.summary?.score ?? '—'}</strong>${recordCell(s)}${interruptedNote(s)}</td>
      <td class="num">${s.summary?.caught ?? '—'} (${s.summary?.lost ?? '—'})</td>
      <td class="num hide-mobile">${s.summary?.meanPoints == null ? '—' : String(s.summary.meanPoints).replace('.', ',')}</td>
      <td class="num hide-mobile">${ms(s.summary?.medianCatchMs)}</td>
      <td class="num hide-mobile">${s.summary?.extendedPct == null ? '—' : `${String(s.summary.extendedPct).replace('.', ',')}%`}</td>
      <td class="hide-mobile">${escapeHtml(FIREFLY_DURATIONS[s.settings?.duration]?.label || '—')} · ${escapeHtml((FIREFLY_SPEEDS[s.settings?.speed]?.label || '—').toLowerCase())}</td>`,
    note: 'Punti per serie (10 per lucciola presa subito, uno in meno ogni 0,6 s di volo). Tempo mediano: dalla fuga alla presa. Con retino lungo: prese fatte con il retino allungato di almeno 20 cm.',
  },
  bounce: {
    head: '<th>Data</th><th>Punti</th><th>Presi (persi)</th><th class="hide-mobile">Tempo mediano</th><th class="hide-mobile">Davanti</th><th class="hide-mobile">Ai lati</th><th class="hide-mobile">Dietro</th><th class="hide-mobile">Durata · contenitori</th>',
    row: s => `
      <td class="num">${escapeHtml(formatDate(s.completed_at))}</td>
      <td class="num"><strong>${s.summary?.score ?? '—'}</strong>${recordCell(s)}${interruptedNote(s)}</td>
      <td class="num">${s.summary?.caught ?? '—'} (${s.summary?.lost ?? '—'})</td>
      <td class="num hide-mobile">${ms(s.summary?.medianRtMs)}</td>
      <td class="num hide-mobile">${ms(s.summary?.medianRtFrontMs)}</td>
      <td class="num hide-mobile">${ms(s.summary?.medianRtSideMs)}</td>
      <td class="num hide-mobile">${ms(s.summary?.medianRtBackMs)}</td>
      <td class="hide-mobile">${escapeHtml(BOUNCE_DURATIONS[s.settings?.duration]?.label || '—')} · ${escapeHtml((BOUNCE_LAYOUTS[s.settings?.layout]?.label || '—').split(' (')[0].toLowerCase())}</td>`,
    note: 'Punti: da 100 (tocco nell’istante in cui il fotone arriva) a 1, persi dopo 3 s. Tempi dall’arrivo del fotone nel contenitore al tocco, per zona: davanti entro 45°, ai lati fino a 105°, dietro oltre.',
  },
  portals: {
    head: '<th>Data</th><th>Punti</th><th>Prese</th><th class="hide-mobile">Serie migliore</th><th class="hide-mobile">Colore sbagliato · perse</th><th class="hide-mobile">Tempo mediano</th><th class="hide-mobile">Costo cambio colore</th><th class="hide-mobile">Durata · portali</th>',
    row: s => `
      <td class="num">${escapeHtml(formatDate(s.completed_at))}</td>
      <td class="num"><strong>${s.summary?.score ?? '—'}</strong>${recordCell(s)}${interruptedNote(s)}</td>
      <td class="num">${s.summary?.caught ?? '—'}</td>
      <td class="num hide-mobile">${s.summary?.maxStreak ?? '—'} (×${s.summary?.maxMultiplier ?? '—'})</td>
      <td class="num hide-mobile">${s.summary?.wrong ?? '—'} · ${s.summary?.missed ?? '—'}</td>
      <td class="num hide-mobile">${ms(s.summary?.medianRtMs)}</td>
      <td class="num hide-mobile">${s.summary?.switchCostMs == null ? '—' : `${s.summary.switchCostMs >= 0 ? '+' : '−'}${Math.abs(s.summary.switchCostMs)} ms`}</td>
      <td class="hide-mobile">${escapeHtml(PORTALS_DURATIONS[s.settings?.duration]?.label || '—')} · ${escapeHtml((PORTALS_FIELDS[s.settings?.field]?.label || '—').split(' (')[0].toLowerCase())}</td>`,
    note: 'Punti: ogni presa vale quanto il moltiplicatore (+1 ogni 5 prese di fila, fino a ×10); colore sbagliato o sfera persa lo riportano a ×1. Tempo mediano: dall’apertura del portale alla presa. Costo cambio colore: quanto in più serve quando prima della presa bisognava cambiare colore col grilletto.',
  },
  pursue: {
    head: '<th>Data</th><th>Dentro la sfera</th><th>Distanza media</th><th class="hide-mobile">Ritardo</th><th class="hide-mobile">Inizio → fine</th><th class="hide-mobile">Sfera persa</th><th class="hide-mobile">Mano</th><th class="hide-mobile">Impostazioni</th>',
    row: s => `
      <td class="num">${escapeHtml(formatDate(s.completed_at))}</td>
      <td class="num"><strong>${s.summary?.onTargetPct == null ? '—' : `${String(s.summary.onTargetPct).replace('.', ',')}%`}</strong>${recordCell(s)}${interruptedNote(s)}</td>
      <td class="num">${s.summary?.meanErrorCm == null ? '—' : `${String(s.summary.meanErrorCm).replace('.', ',')} cm`}</td>
      <td class="num hide-mobile">${ms(s.summary?.lagMs)}</td>
      <td class="num hide-mobile">${s.summary?.firstThirdPct == null ? '—' : `${Math.round(s.summary.firstThirdPct)}% → ${Math.round(s.summary.lastThirdPct)}%`}</td>
      <td class="num hide-mobile">${s.summary?.losses ?? '—'}</td>
      <td class="hide-mobile">${s.summary?.hand === 'left' ? 'sinistra' : s.summary?.hand === 'right' ? 'destra' : '—'}</td>
      <td class="hide-mobile">${escapeHtml(pursueVariant(s))}</td>`,
    note: 'Dentro la sfera: parte del tempo in cui il centro del controller era dentro la sfera. Distanza media: dal centro del controller al centro della sfera. Ritardo: di quanto la mano segue la traiettoria (negativo = in anticipo). Inizio → fine: primo e ultimo terzo della serie, mentre la velocità cresce.',
  },
  spokes: {
    head: '<th>Data</th><th>Presi</th><th>Precisione</th><th class="hide-mobile">Durata</th><th class="hide-mobile">Braccio · mano · persi</th><th class="hide-mobile">Dopo il cambio · poi</th><th class="hide-mobile">Sinistra · destra</th><th class="hide-mobile">Impostazioni</th>',
    row: s => {
      const pct = value => (value == null ? '—' : `${Math.round(value)}%`);
      return `
      <td class="num">${escapeHtml(formatDate(s.completed_at))}</td>
      <td class="num"><strong>${s.summary?.caught ?? '—'}</strong>${recordCell(s)}${interruptedNote(s)}</td>
      <td class="num">${pct(s.summary?.accuracyPct)}</td>
      <td class="num hide-mobile">${s.summary?.durationS == null ? '—' : `${Math.round(s.summary.durationS)} s`}</td>
      <td class="num hide-mobile">${s.summary?.wrongArm ?? '—'} · ${s.summary?.wrongHand ?? '—'} · ${s.summary?.missed ?? '—'}</td>
      <td class="num hide-mobile">${pct(s.summary?.afterChangePct)} · ${pct(s.summary?.steadyPct)}</td>
      <td class="num hide-mobile">${pct(s.summary?.leftPct)} · ${pct(s.summary?.rightPct)}</td>
      <td class="hide-mobile">${escapeHtml(spokesVariant(s))}</td>`;
    },
    note: 'Presi: tripodi toccati sul braccio giusto con la mano giusta prima di finire le 10 vite. Braccio · mano · persi: come sono andate le vite. Dopo il cambio: precisione sul primo tripode dopo che le mani hanno cambiato colore, a confronto con gli altri.',
  },
  intercept: {
    head: '<th>Data</th><th>Punti</th><th>Colpiti (sfuggiti)</th><th class="hide-mobile">Livello</th><th class="hide-mobile">Colpi a segno</th><th class="hide-mobile">Errore profondità</th><th class="hide-mobile">Colore sbagliato</th><th class="hide-mobile">Durata · partenza</th>',
    row: s => `
      <td class="num">${escapeHtml(formatDate(s.completed_at))}</td>
      <td class="num"><strong>${s.summary?.score ?? '—'}</strong>${recordCell(s)}${interruptedNote(s)}</td>
      <td class="num">${s.summary?.hits ?? '—'} (${s.summary?.escaped ?? '—'})</td>
      <td class="num hide-mobile">${s.summary?.levelReached ?? '—'}</td>
      <td class="num hide-mobile">${s.summary?.accuracyPct == null ? '—' : `${String(s.summary.accuracyPct).replace('.', ',')}%`}</td>
      <td class="num hide-mobile">${s.summary?.medianErrorCm == null ? '—' : `${String(s.summary.medianErrorCm).replace('.', ',')} cm`}</td>
      <td class="num hide-mobile">${s.summary?.wrongColorShots ?? '—'}</td>
      <td class="hide-mobile">${escapeHtml(INTERCEPT_DURATIONS[s.settings?.duration]?.label || '—')} · ${escapeHtml((INTERCEPT_START_LEVELS[s.settings?.start]?.label || '—').toLowerCase())}</td>`,
    note: 'Punti: 1 per bersaglio intercettato entro 6 m, 2 entro 12 m, 3 più lontano. Colpi a segno: colpi che hanno distrutto almeno un bersaglio. Errore di profondità: mediana della distanza, lungo la linea di tiro, tra lo scoppio e il bersaglio del suo colore; più basso è meglio.',
  },
  tracks: {
    head: '<th>Data</th><th>Velocità seguita</th><th>Palle giuste</th><th class="hide-mobile">Giri perfetti</th><th class="hide-mobile">Più veloce riuscito</th><th class="hide-mobile">Impostazioni</th>',
    row: s => `
      <td class="num">${escapeHtml(formatDate(s.completed_at))}</td>
      <td class="num"><strong>${metersPerSecond(s.summary?.thresholdMps)}</strong>${recordCell(s)}${interruptedNote(s)}</td>
      <td class="num">${s.summary?.ballsPct == null ? '—' : `${Math.round(s.summary.ballsPct)}%`}</td>
      <td class="num hide-mobile">${s.summary?.perfectRounds ?? '—'} su ${s.summary?.trialCount ?? '—'}</td>
      <td class="num hide-mobile">${metersPerSecond(s.summary?.bestSpeedMps)}</td>
      <td class="hide-mobile">${escapeHtml(tracksVariant(s))}</td>`,
    note: 'Velocità seguita: quella a cui riesci a seguire tutte le palle circa una volta su due (media della seconda metà della serie). Giri perfetti: tutte le palle indicate giuste.',
  },
  glance: {
    head: '<th>Data</th><th>Velocità letta</th><th>Risposte giuste</th><th class="hide-mobile">Più veloce letta</th><th class="hide-mobile">Verso sinistra · destra</th><th class="hide-mobile">Tempo di risposta</th><th class="hide-mobile">Impostazioni</th>',
    row: s => {
      const pct = value => (value == null ? '—' : `${Math.round(value)}%`);
      return `
      <td class="num">${escapeHtml(formatDate(s.completed_at))}</td>
      <td class="num"><strong>${degreesPerSecond(s.summary?.thresholdDps)}</strong>${recordCell(s)}${interruptedNote(s)}</td>
      <td class="num">${pct(s.summary?.accuracyPct)}</td>
      <td class="num hide-mobile">${degreesPerSecond(s.summary?.bestSpeedDps)}</td>
      <td class="num hide-mobile">${pct(s.summary?.toLeftPct)} · ${pct(s.summary?.toRightPct)}</td>
      <td class="num hide-mobile">${ms(s.summary?.medianResponseMs)}</td>
      <td class="hide-mobile">${escapeHtml(glanceVariant(s))}</td>`;
    },
    note: 'Velocità letta: velocità angolare della palla a cui leggi ancora l’apertura circa 7 volte su 10. Verso sinistra · destra: risposte giuste secondo la direzione della palla. A caso si indovina una volta su quattro.',
  },
  duo: {
    head: '<th>Data</th><th>Equilibrio</th><th>Occhio debole</th><th>Altro occhio</th><th class="hide-mobile">Contrasto inizio → fine</th><th class="hide-mobile">Impostazioni</th>',
    row: s => {
      const pct = value => (value == null ? '—' : `${Math.round(value)}%`);
      return `
      <td class="num">${escapeHtml(formatDate(s.completed_at))}</td>
      <td class="num"><strong>${pct(s.summary?.balancePct)}</strong>${recordCell(s)}${interruptedNote(s)}</td>
      <td class="num">${pct(s.summary?.weakPct)}</td>
      <td class="num">${pct(s.summary?.strongPct)}</td>
      <td class="num hide-mobile">${pct(s.summary?.startContrastPct)} → ${pct(s.summary?.endContrastPct)}</td>
      <td class="hide-mobile">${escapeHtml(duoVariant(s))}</td>`;
    },
    note: 'Equilibrio: contrasto che l’altro occhio può avere senza che quello debole smetta di lavorare (100% = alla pari). Occhio debole e altro occhio: palle prese da ciascuno. È un dato di allenamento da mostrare allo specialista, non una diagnosi.',
  },
  height: {
    head: '<th>Data</th><th>Esercizio</th><th class="hide-mobile">Quota</th><th class="hide-mobile">Disturbi</th><th>Tempo medio</th><th>Precisione</th><th class="hide-mobile">Costo della paura</th><th class="hide-mobile">Oscillazione</th>',
    row: s => `
      <td class="num">${escapeHtml(formatDate(s.completed_at))}</td>
      <td>${escapeHtml(HEIGHT_DRILLS[s.settings?.drill]?.label || '—')}</td>
      <td class="num hide-mobile">${s.settings?.altitudeM == null ? '—' : `${s.settings.altitudeM} m`}${s.settings?.posture === 'seated' ? ' <small>seduto</small>' : ''}</td>
      <td class="hide-mobile">${escapeHtml((DISTURBANCE_LEVELS[s.settings?.disturbance]?.label || '—').split(' · ')[0])}</td>
      <td class="num"><strong>${seconds(s.summary?.meanRtMs)}</strong>${recordCell(s)}</td>
      <td class="num">${s.summary?.accuracyPct == null ? '—' : `${s.summary.accuracyPct}%`}</td>
      <td class="num hide-mobile" title="Tempo medio con disturbo meno tempo medio a riposo">${s.summary?.fearCostMs == null ? '—' : `${s.summary.fearCostMs >= 0 ? '+' : '−'}${Math.abs(s.summary.fearCostMs)} ms`}</td>
      <td class="num hide-mobile">${s.summary?.lateralRmsCm == null ? '—' : `${String(s.summary.lateralRmsCm).replace('.', ',')} cm`}</td>`,
    note: 'Costo della paura: quanto si rallenta nelle prove arrivate durante o subito dopo un disturbo, rispetto a quelle a riposo. Oscillazione: scarto laterale della testa.',
  },
};

function detailMarkup(analysis, canDelete) {
  const { view, sessions } = analysis;
  const table = TABLES[view.id];
  if (!sessions.length) {
    return `<div class="vrx-chart-empty">Nessuna serie di ${escapeHtml(view.name)} nel ciclo in corso.</div>`;
  }
  return `
    ${trendChart(view, analysis)}
    <div class="vrx-table-wrap">
      <table class="vrx-table">
        <thead><tr>${table.head}${canDelete ? '<th></th>' : ''}</tr></thead>
        <tbody>${sessions.map(s => `<tr>${table.row(s)}${deleteCell(s, canDelete)}</tr>`).join('')}</tbody>
      </table>
    </div>
    <p class="vrx-note">${escapeHtml(table.note)}</p>`;
}

const AREA_KEY = 'tennisPlayerOS.vr.area.v1';
function readArea() {
  try {
    const saved = localStorage.getItem(AREA_KEY);
    if (AREAS.some(a => a.id === saved)) return saved;
  } catch (_) {}
  return AREAS[0].id;
}
function storeArea(id) {
  try { localStorage.setItem(AREA_KEY, id); } catch (_) {}
}

function areaTabsMarkup(profile, activeArea) {
  return profile.areas.map(area => `
    <button type="button" role="tab" class="vra-area" style="--area:${area.color}" data-vra-area="${area.id}" aria-selected="${area.id === activeArea}">
      <span><b>${escapeHtml(area.name)}</b><small>${escapeHtml(area.subtitle)}</small></span>
      <strong>${area.score == null ? '—' : Math.round(area.score)}</strong>
      <em>${area.measured} capacità su ${area.total} · ${area.drills.length} esercizi</em>
    </button>`).join('');
}

// --- Vista ---------------------------------------------------------------

export function renderVrLab({ main, title, store }) {
  const athleteId = store.getState().athlete?.id || '';
  const athlete = store.getState().athlete || {};
  const athleteName = [athlete.firstName, athlete.lastName].filter(Boolean).join(' ').trim();
  const canLaunch = canWriteModule('vr');
  const canDelete = Boolean(getCurrentAccess().isAdmin);
  const urls = Object.fromEntries(DRILL_VIEWS.map(view => [view.id, vrUrl(athleteId, view.page)]));
  const moduleUrl = (() => {
    const url = new URL('./', location.href);
    url.search = '';
    url.hash = '#/vr';
    return url.toString();
  })();
  const drillNames = Object.fromEntries(DRILL_VIEWS.map(view => [view.id, view.name]));
  const viewsOf = areaId => AREAS.find(a => a.id === areaId).drills.map(id => DRILL_VIEWS.find(v => v.id === id));
  let activeArea = readArea();
  let activeTab = viewsOf(activeArea)[0].id;
  let activeAbility = '';
  let profile = buildProfile({});
  let releaseDetail = () => {};
  title.textContent = moduleTitle('vr');

  main.innerHTML = `
    <div class="vrx">
      <section class="vrx-hero">
        <div class="vrx-hero-grid" aria-hidden="true"></div>
        <div class="vrx-hero-copy">
          <span class="vrx-eyebrow">Modulo 13 · Realtà virtuale · Meta Quest</span>
          <h3>VR Lab</h3>
          <p>Percezione, anticipo, reazione e controllo sotto pressione${athleteName ? ` per <strong>${escapeHtml(athleteName)}</strong>` : ''}. Tre aree, Neuro, Visual e Court, e un profilo delle capacità costruito da tutti gli esercizi.</p>
        </div>
        <div class="vrx-stats" id="vrx-stats">
          ${heroMarkup(DRILL_VIEWS.map(view => analyze(view, [])))}
        </div>
      </section>

      <p class="vrx-pending" id="vr-lab-pending" hidden></p>

      <section class="vrx-panel vra-profile">
        <div class="vrx-section-head">
          <h4>Capacità</h4>
          <span>Punti da 0 a 100, oltre il singolo esercizio · tocca una riga per i dettagli</span>
        </div>
        <div class="vra-columns">
          <div>
            <div class="vra-overall" id="vra-overall">${overallMarkup(profile)}</div>
            <div id="vra-bars"><div class="vrx-shimmer"></div></div>
          </div>
          <div class="vra-detail" id="vra-detail"></div>
        </div>
        <details class="vra-note"><summary>Come sono calcolati i punti</summary><p>${escapeHtml(ABILITY_NOTE)}</p></details>
      </section>

      <div class="vra-areas" id="vra-areas" role="tablist" aria-label="Aree del modulo">${areaTabsMarkup(profile, activeArea)}</div>

      <div class="vrx-section-head">
        <h4 id="vra-area-title">Esercizi</h4>
        <span>Scegli una serie e avviala dal visore</span>
      </div>
      <section class="vrx-cards" id="vrx-cards">
        ${viewsOf(activeArea).map(cardSkeleton).join('')}
      </section>

      <div class="vrx-columns">
        <section class="vrx-panel">
          <div class="vrx-section-head">
            <h4>${ICONS.trophy} Albo dei record</h4>
            <span>Il migliore per esercizio e variante</span>
          </div>
          <div id="vrx-board"><div class="vrx-shimmer"></div></div>
        </section>
        <section class="vrx-panel">
          <div class="vrx-section-head">
            <h4>Diario degli allenamenti</h4>
            <span>Le ultime 20 serie dell’area</span>
          </div>
          <div class="vrx-diary" id="vrx-diary"><div class="vrx-shimmer"></div></div>
        </section>
      </div>

      <section class="vrx-panel">
        <div class="vrx-section-head">
          <h4>Storico per esercizio</h4>
          <div class="vrx-tabs" role="tablist" id="vrx-tabs"></div>
        </div>
        <div id="vrx-detail"><div class="vrx-shimmer"></div></div>
      </section>

      <details class="vrx-panel vrx-guide">
        <summary>Come iniziare sul visore</summary>
        <ol>
          <li>Sul Meta Quest apri <strong>Meta Quest Browser</strong> ed entra in Tennis Player OS con lo stesso account.</li>
          <li>Apri questo modulo e tocca <strong>Avvia</strong> sull’esercizio, oppure digita l’indirizzo qui sotto.</li>
          <li>Libera lo spazio indicato sulla scheda e premi <strong>Entra in VR</strong>.</li>
        </ol>
        <div class="vrx-url">
          <code>${escapeHtml(moduleUrl)}</code>
          <button class="button button-ghost" type="button" data-vr-copy>Copia</button>
        </div>
      </details>
    </div>
  `;

  main.querySelector('[data-vr-copy]')?.addEventListener('click', async event => {
    const button = event.currentTarget;
    try {
      await navigator.clipboard.writeText(moduleUrl);
      button.textContent = 'Copiato';
    } catch (_) {
      void showInAppAlert(moduleUrl, { title: 'Indirizzo di Tennis Player OS' });
    }
  });

  const root = main.querySelector('.vrx');
  const detailHost = main.querySelector('#vrx-detail');
  let analyses = [];

  function renderArea() {
    const area = AREAS.find(a => a.id === activeArea);
    const own = viewsOf(activeArea).map(view => analyses.find(a => a.view.id === view.id) || analyze(view, []));
    if (!area.drills.includes(activeTab)) {
      // Apre lo storico sull'esercizio dell'area con la serie più recente.
      const latest = own.filter(a => a.sessions.length)
        .sort((a, b) => new Date(b.sessions[0].completed_at) - new Date(a.sessions[0].completed_at))[0];
      activeTab = (latest || own[0]).view.id;
    }
    main.querySelector('#vra-areas').innerHTML = areaTabsMarkup(profile, activeArea);
    main.querySelector('#vra-area-title').textContent = `Esercizi · ${area.name}`;
    main.querySelector('#vrx-cards').innerHTML = own.map(a => drillCardMarkup(a.view, a, urls[a.view.id], canLaunch)).join('');
    main.querySelector('#vrx-board').innerHTML = recordsBoardMarkup(own);
    main.querySelector('#vrx-diary').innerHTML = diaryMarkup(own);
    main.querySelector('#vrx-tabs').innerHTML = own.map(({ view }) => `
      <button type="button" role="tab" style="--accent:${view.accent}" data-vrx-tab="${view.id}"
        aria-selected="${view.id === activeTab}">${escapeHtml(view.name)}</button>`).join('');
    renderDetail();
  }

  function renderProfile() {
    main.querySelector('#vra-overall').innerHTML = overallMarkup(profile);
    main.querySelector('#vra-bars').innerHTML = profileMarkup(profile, activeAbility, drillNames);
    releaseDetail();
    releaseDetail = renderAbilityDetail(main.querySelector('#vra-detail'), profile.abilities.find(a => a.id === activeAbility), drillNames);
  }

  // Area e capacità restano coerenti: scegliere una cambia anche l'altra.
  function abilityFor(areaId) {
    const list = profile.abilities.filter(a => a.area === areaId && !a.standalone);
    return (list.find(a => a.score != null) || list[0]).id;
  }
  function selectArea(id) {
    if (id === activeArea) return;
    activeArea = id;
    storeArea(id);
    activeAbility = abilityFor(id);
    renderProfile();
    renderArea();
    main.querySelector(`[data-vra-area="${id}"]`)?.focus({ preventScroll: true });
  }
  main.querySelector('#vra-areas').addEventListener('click', event => {
    const button = event.target.closest('[data-vra-area]');
    if (button) selectArea(button.dataset.vraArea);
  });
  main.querySelector('#vra-bars').addEventListener('click', event => {
    const button = event.target.closest('[data-vra-ability]');
    if (!button) return;
    activeAbility = button.dataset.vraAbility;
    const { area } = profile.abilities.find(a => a.id === activeAbility);
    renderProfile();
    if (area !== activeArea) {
      activeArea = area;
      storeArea(area);
      renderArea();
    }
    main.querySelector(`[data-vra-ability="${activeAbility}"]`)?.focus({ preventScroll: true });
  });

  function renderDetail() {
    const analysis = analyses.find(a => a.view.id === activeTab);
    main.querySelectorAll('[data-vrx-tab]').forEach(button => {
      button.setAttribute('aria-selected', String(button.dataset.vrxTab === activeTab));
    });
    if (!analysis) return;
    detailHost.innerHTML = detailMarkup(analysis, canDelete);
    detailHost.querySelectorAll('[data-vr-delete]').forEach(button => {
      button.addEventListener('click', async () => {
        const confirmed = await showInAppConfirm('La serie VR verrà eliminata definitivamente.', {
          title: 'Eliminare la serie?',
          confirmLabel: 'Elimina',
          danger: true,
        });
        if (!confirmed) return;
        try {
          await deleteVrSession(button.dataset.vrDelete);
          await refresh();
        } catch (error) {
          void showInAppAlert(error.message, { title: 'Errore' });
        }
      });
    });
  }

  main.querySelector('#vrx-tabs').addEventListener('click', event => {
    const button = event.target.closest('[data-vrx-tab]');
    if (!button) return;
    activeTab = button.dataset.vrxTab;
    renderDetail();
  });

  async function refresh() {
    if (!root.isConnected) return;
    try {
      await flushPendingVrSessions();
      const pending = pendingVrSessionCount(athleteId);
      const pendingNote = main.querySelector('#vr-lab-pending');
      if (pendingNote) {
        pendingNote.hidden = !pending;
        pendingNote.textContent = `${pending} serie in attesa di salvataggio su questo dispositivo.`;
      }
      const lists = await Promise.all(DRILL_VIEWS.map(view => loadVrSessions(athleteId, { drillKey: view.key })));
      if (!root.isConnected) return;
      analyses = DRILL_VIEWS.map((view, i) => analyze(view, lists[i]));
      main.querySelector('#vrx-stats').innerHTML = heroMarkup(analyses);
      profile = buildProfile(Object.fromEntries(analyses.map(a => [a.view.id, a.sessions])));
      if (!activeAbility) {
        activeAbility = abilityFor(activeArea);
        activeTab = '';
      }
      renderProfile();
      renderArea();
    } catch (error) {
      const message = `<p class="vrx-error">${escapeHtml(error.message)}</p>`;
      main.querySelector('#vrx-board').innerHTML = message;
      main.querySelector('#vrx-diary').innerHTML = '';
      detailHost.innerHTML = '';
      main.querySelector('#vra-bars').innerHTML = message;
      main.querySelector('#vrx-cards').innerHTML = viewsOf(activeArea)
        .map(view => drillCardMarkup(view, analyze(view, []), urls[view.id], canLaunch)).join('');
    }
  }

  void refresh();
}
