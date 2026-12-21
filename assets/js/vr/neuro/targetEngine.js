// VR Lab · Neuro — motore comune degli esercizi a bersagli (Lampo e successivi).
// Funzioni pure (nessuna dipendenza da three), verificabili con Node.
//
// Sistema di riferimento «corpo», fissato alla calibrazione: origine sul pavimento
// sotto la testa, y in alto, l'atleta guarda verso −z, +x = destra.
//
// Calibrazione: l'atleta tende le braccia in avanti all'altezza delle spalle e
// preme il grilletto. Dai controller si ricavano direzione frontale, altezza
// delle spalle e portata; se le braccia non sono tese si usa lo sguardo e una
// portata standard.
//
// Posizione di attesa («pronto»): le mani unite davanti al petto, come nella
// posizione di attesa del tennis. Una prova parte solo con le mani lì; uscire
// prima dello stimolo è un anticipo. Così il tempo di reazione è misurato
// sempre dalla stessa posizione e si separa in latenza (stimolo → la mano
// lascia la posizione di attesa) e movimento (→ contatto).

import { frameFrom } from '../height/calibration.js?v=1.3.20';

export const DEFAULT_REACH_M = 0.62;
const REACH_LIMITS_M = [0.45, 0.85];
const MIN_ARM_EXTENSION_M = 0.35;

// Sfera della posizione di attesa: davanti al petto, sotto le spalle.
export const HOME = Object.freeze({ forwardM: 0.32, belowShoulderM: 0.28, radiusM: 0.17 });

// Campo visivo dei bersagli (gradi): azimut ± e fascia di elevazione rispetto alle spalle.
export const FIELDS = Object.freeze({
  central: { label: 'Centrale (±25°)', azimuthDeg: 25, elevationDeg: [-20, 25] },
  wide: { label: 'Ampio (±60°)', azimuthDeg: 60, elevationDeg: [-25, 30] },
});

// Raggio del bersaglio (m). La zona di contatto aggiunge quella della mano.
export const TARGET_SIZES = Object.freeze({
  large: { label: 'Grande', radiusM: 0.08 },
  medium: { label: 'Medio', radiusM: 0.06 },
  small: { label: 'Piccolo', radiusM: 0.04 },
});
export const HAND_RADIUS_M = 0.05;

// Frazione della portata a cui compaiono i bersagli: raggiungibili senza passi.
export const REACH_FRACTION = 0.85;

const DEG = Math.PI / 180;
export const r3 = v => Math.round(v * 1000) / 1000;
export const r1 = v => Math.round(v * 10) / 10;

export function between(rng, [min, max]) {
  return min + (max - min) * rng();
}

// --- Calibrazione ----------------------------------------------------------------

// head e hands in coordinate reali (local-floor). gaze = direzione dello sguardo
// sul piano (x, z). Restituisce { ok, frame, reachM, shoulderY, usedArms } oppure
// { ok: false, error }.
export function calibrateBody({ head, hands = [], gaze }) {
  if (!head) return { ok: false, error: 'Posizione della testa non disponibile.' };
  let usedArms = false;
  let direction = null;
  let reachM = DEFAULT_REACH_M;
  let shoulderY = head.y - 0.25;

  if (hands.length) {
    const mid = {
      x: hands.reduce((s, h) => s + h.x, 0) / hands.length,
      y: hands.reduce((s, h) => s + h.y, 0) / hands.length,
      z: hands.reduce((s, h) => s + h.z, 0) / hands.length,
    };
    const dx = mid.x - head.x;
    const dz = mid.z - head.z;
    const extension = Math.hypot(dx, dz);
    if (extension >= MIN_ARM_EXTENSION_M) {
      usedArms = true;
      direction = { x: dx / extension, z: dz / extension };
      reachM = Math.min(REACH_LIMITS_M[1], Math.max(REACH_LIMITS_M[0], extension + 0.05));
      shoulderY = Math.min(head.y - 0.1, Math.max(head.y - 0.45, mid.y));
    }
  }

  if (!direction) {
    const norm = gaze ? Math.hypot(gaze.x, gaze.z) : 0;
    if (norm < 0.2) {
      return { ok: false, error: 'Tendi le braccia in avanti (o guarda davanti a te) e premi di nuovo il grilletto.' };
    }
    direction = { x: gaze.x / norm, z: gaze.z / norm };
  }

  return {
    ok: true,
    frame: frameFrom({ x: head.x, z: head.z }, direction, 0),
    reachM: r3(reachM),
    shoulderY: r3(shoulderY),
    usedArms,
  };
}

export function defaultBody(eyeHeight = 1.7) {
  return { reachM: DEFAULT_REACH_M, shoulderY: r3(eyeHeight - 0.25), usedArms: false };
}

// --- Punti del corpo e bersagli ---------------------------------------------------

export function homeCenter(body) {
  return { x: 0, y: body.shoulderY - HOME.belowShoulderM, z: -HOME.forwardM };
}

export function isAtHome(body, point) {
  const c = homeCenter(body);
  return Math.hypot(point.x - c.x, point.y - c.y, point.z - c.z) <= HOME.radiusM;
}

// Tutte le mani tracciate devono stare nella posizione di attesa.
export function handsAtHome(body, hands) {
  return hands.length > 0 && hands.every(h => isAtHome(body, h));
}

export function randomDirection(fieldKey, rng = Math.random) {
  const field = FIELDS[fieldKey] || FIELDS.central;
  return {
    azimuthDeg: r1(between(rng, [-field.azimuthDeg, field.azimuthDeg])),
    elevationDeg: r1(between(rng, field.elevationDeg)),
  };
}

// Centro della sfera dei bersagli: le spalle (al centro del corpo).
export function targetPosition(body, { azimuthDeg, elevationDeg }) {
  const r = body.reachM * REACH_FRACTION;
  const az = azimuthDeg * DEG;
  const el = elevationDeg * DEG;
  return {
    x: r3(r * Math.sin(az) * Math.cos(el)),
    y: r3(body.shoulderY + r * Math.sin(el)),
    z: r3(-r * Math.cos(az) * Math.cos(el)),
  };
}

export function sectorFor(azimuthDeg) {
  if (azimuthDeg < -10) return 'left';
  if (azimuthDeg > 10) return 'right';
  return 'center';
}

// --- Contatto ---------------------------------------------------------------------

// Distanza minima tra due punti che si muovono linearmente nello stesso intervallo:
// { distance, s } con s ∈ [0, 1] frazione dell'intervallo.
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

// Primo contatto tra le mani (segmento dal frame precedente) e un bersaglio fermo.
// prevHands: Map id → { x, y, z }. Restituisce { s, hand } o null.
export function firstContact(prevHands, hands, target, radiusM) {
  let best = null;
  for (const hand of hands) {
    const prev = prevHands.get(hand.id) || hand;
    const { distance, s } = closestApproach(prev, hand, target, target);
    if (distance <= radiusM && (!best || s < best.s)) best = { s, hand };
  }
  return best;
}

// --- Statistiche ------------------------------------------------------------------

export function mean(values) {
  return values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null;
}

// Quantile con interpolazione lineare (q ∈ [0, 1]).
export function quantile(values, q) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export function median(values) {
  return quantile(values, 0.5);
}

export function iqr(values) {
  return values.length >= 4 ? quantile(values, 0.75) - quantile(values, 0.25) : null;
}

export function roundOrNull(value) {
  return value == null ? null : Math.round(value);
}
