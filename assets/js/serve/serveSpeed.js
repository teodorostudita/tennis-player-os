// Velocità servizio — calibrazione sulle righe e calcolo della velocità (funzioni pure).
//
// Riferimento di ballPhysics.js: il telefono sta dalla parte di chi risponde e
// guarda verso -z; x < 0 = sinistra nell'immagine. Chi serve sta a z = -23,77.
import { BALL_RADIUS, COURT } from '../vr/ballPhysics.js?v=1.3.7';
import { simulate } from '../vr/ballFlight.js?v=1.3.7';

const serviceZ = COURT.netZ + COURT.serviceLineFromNet;
const { singlesHalfWidth: sw, doublesHalfWidth: dw, netZ } = COURT;

// Incroci di righe utilizzabili (metà campo di chi risponde).
export const COURT_POINTS = Object.freeze({
  serviceLeft: { label: 'Riga del servizio × laterale singolare, a sinistra', x: -sw, z: serviceZ },
  serviceRight: { label: 'Riga del servizio × laterale singolare, a destra', x: sw, z: serviceZ },
  netRight: { label: 'Base della rete × laterale singolare, a destra', x: sw, z: netZ },
  netLeft: { label: 'Base della rete × laterale singolare, a sinistra', x: -sw, z: netZ },
  serviceT: { label: 'La T: riga del servizio × riga centrale', x: 0, z: serviceZ },
  netCenter: { label: 'Base della rete × riga centrale', x: 0, z: netZ },
  baseLeft: { label: 'Fondo × laterale singolare, a sinistra', x: -sw, z: 0 },
  baseRight: { label: 'Fondo × laterale singolare, a destra', x: sw, z: 0 },
  netDoublesLeft: { label: 'Base della rete × laterale doppio, a sinistra', x: -dw, z: netZ },
  netDoublesRight: { label: 'Base della rete × laterale doppio, a destra', x: dw, z: netZ },
});

export const DEFAULT_POINTS = Object.freeze(['serviceLeft', 'serviceRight', 'netRight', 'netLeft']);

// Rotazione tipica: topspin = asse orizzontale, side = asse verticale.
export const SERVE_TYPES = Object.freeze({
  flat: { label: 'Piatta', topspinRpm: 700, sideRpm: 800 },
  slice: { label: 'Slice', topspinRpm: 900, sideRpm: 1900 },
  kick: { label: 'Kick / topspin', topspinRpm: 2300, sideRpm: 1700 },
});

function solveLinear(matrix, vector) {
  const n = vector.length;
  const a = matrix.map((row, i) => [...row, vector[i]]);
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let row = col + 1; row < n; row += 1) if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) pivot = row;
    if (Math.abs(a[pivot][col]) < 1e-9) return null;
    [a[col], a[pivot]] = [a[pivot], a[col]];
    for (let row = 0; row < n; row += 1) {
      if (row === col) continue;
      const f = a[row][col] / a[col][col];
      for (let k = col; k <= n; k += 1) a[row][k] -= f * a[col][k];
    }
  }
  return a.map((row, i) => row[n] / row[i]);
}

function hasFourInGeneralPosition(points) {
  const area = (p, q, r) => Math.abs((q.x - p.x) * (r.z - p.z) - (r.x - p.x) * (q.z - p.z));
  const n = points.length;
  for (let a = 0; a < n; a += 1) for (let b = a + 1; b < n; b += 1) {
    for (let c = b + 1; c < n; c += 1) for (let d = c + 1; d < n; d += 1) {
      const [p, q, r, s] = [points[a], points[b], points[c], points[d]];
      if (Math.min(area(p, q, r), area(p, q, s), area(p, r, s), area(q, r, s)) > 1) return true;
    }
  }
  return false;
}

// marks: { idPunto: { u, v } } con u, v in pixel del video.
// Restituisce { toGround(u, v), errorM } oppure { problem }.
export function calibrate(marks) {
  const items = Object.entries(marks)
    .filter(([id]) => COURT_POINTS[id])
    .map(([id, mark]) => ({ ...COURT_POINTS[id], ...mark }));
  if (items.length < 4) return { problem: 'missing' };
  if (!hasFourInGeneralPosition(items)) return { problem: 'aligned' };

  // Coordinate normalizzate per un sistema ben condizionato.
  const mean = key => items.reduce((sum, p) => sum + p[key], 0) / items.length;
  const cu = mean('u');
  const cv = mean('v');
  const scale = Math.max(...items.map(p => Math.hypot(p.u - cu, p.v - cv))) || 1;
  const norm = (u, v) => [(u - cu) / scale, (v - cv) / scale];

  const ata = Array.from({ length: 8 }, () => Array(8).fill(0));
  const atb = Array(8).fill(0);
  for (const p of items) {
    const [u, v] = norm(p.u, p.v);
    const X = p.x / 10;
    const Z = (p.z - serviceZ) / 10;
    for (const [row, value] of [
      [[u, v, 1, 0, 0, 0, -u * X, -v * X], X],
      [[0, 0, 0, u, v, 1, -u * Z, -v * Z], Z],
    ]) {
      for (let i = 0; i < 8; i += 1) {
        atb[i] += row[i] * value;
        for (let j = 0; j < 8; j += 1) ata[i][j] += row[i] * row[j];
      }
    }
  }
  const h = solveLinear(ata, atb);
  if (!h) return { problem: 'invalid' };

  const denominator = (u, v) => { const [a, b] = norm(u, v); return h[6] * a + h[7] * b + 1; };
  const sign = Math.sign(denominator(items[0].u, items[0].v));
  // Righe toccate nell'ordine sbagliato: l'orizzonte taglia i punti.
  if (items.some(p => Math.sign(denominator(p.u, p.v)) !== sign)) return { problem: 'invalid' };

  const toGround = (u, v) => {
    const w = denominator(u, v);
    if (Math.sign(w) !== sign || Math.abs(w) < 1e-6) return null;
    const [a, b] = norm(u, v);
    return {
      x: (10 * (h[0] * a + h[1] * b + h[2])) / w,
      z: (10 * (h[3] * a + h[4] * b + h[5])) / w + serviceZ,
    };
  };
  const errorM = Math.max(...items.map(p => {
    const g = toGround(p.u, p.v);
    return Math.hypot(g.x - p.x, g.z - p.z);
  }));
  return { toGround, errorM, pointCount: items.length };
}

const RPM = (2 * Math.PI) / 60;

// Volo nel piano verticale: distanza orizzontale e durata fino al rimbalzo.
function flight(vh, vy, height, type) {
  const { bounces } = simulate({
    position: [0, height, 0],
    velocity: [0, vy, vh],
    spin: [type.topspinRpm * RPM, type.sideRpm * RPM, 0],
  }, { stopAtBounce: true, dt: 0.004 });
  const b = bounces[0];
  return b ? { distance: Math.hypot(b.x, b.z), time: b.t, impactSpeed: Math.hypot(...b.vIn) } : null;
}

// Velocità iniziale (m/s) che copre `distance` in `time` partendo da `height`.
export function solveLaunch({ distance, time, height, type }) {
  let vh = (distance / time) * 1.18;
  let vy = (BALL_RADIUS - height) / time + 0.5 * 9.81 * time;
  for (let i = 0; i < 25; i += 1) {
    const f = flight(vh, vy, height, type);
    if (!f) return null;
    const ed = f.distance - distance;
    const et = f.time - time;
    if (Math.abs(ed) < 1e-4 && Math.abs(et) < 1e-6) {
      return { speed: Math.hypot(vh, vy), impactSpeed: f.impactSpeed };
    }
    const e = 0.01;
    const fh = flight(vh + e, vy, height, type);
    const fy = flight(vh, vy + e, height, type);
    if (!fh || !fy) return null;
    const a = (fh.distance - f.distance) / e;
    const b = (fy.distance - f.distance) / e;
    const c = (fh.time - f.time) / e;
    const d = (fy.time - f.time) / e;
    const det = a * d - b * c;
    if (Math.abs(det) < 1e-9) return null;
    vh -= (d * ed - b * et) / det;
    vy -= (a * et - c * ed) / det;
    if (!(vh > 1 && vh < 150 && Math.abs(vy) < 60)) return null;
  }
  return null;
}

// Punto d'impatto stimato: altezza ≈ 1,5 × statura, 40 cm dentro il campo.
export function contactPoint({ statureCm, side, offsetM }) {
  // Chi serve guarda verso +z: la sua destra è -x (sinistra nell'immagine).
  return {
    x: (side === 'right' ? -1 : 1) * offsetM,
    y: (statureCm / 100) * 1.5,
    z: COURT.opponentBaselineZ + 0.4,
  };
}

const BOUNCE_ERROR_M = 0.25;
const MODEL_ERROR = 0.025; // aria, palla, posizione dell'impatto

export function estimateServe({ timeS, frameS, bounce, contact, serveType }) {
  const type = SERVE_TYPES[serveType] || SERVE_TYPES.flat;
  const distance = Math.hypot(bounce.x - contact.x, bounce.z - contact.z);
  if (!(timeS > 0.1 && timeS < 2.5)) return { problem: 'time' };
  const solve = (d, t) => solveLaunch({ distance: d, time: t, height: contact.y, type });
  const launch = solve(distance, timeS);
  if (!launch) return { problem: 'solve' };
  const dt = Math.min(frameS, timeS * 0.3);
  const faster = solve(distance, timeS - dt);
  const longer = solve(distance + BOUNCE_ERROR_M, timeS);
  const errorMs = Math.hypot(
    faster ? faster.speed - launch.speed : launch.speed * (dt / timeS),
    longer ? longer.speed - launch.speed : 0,
    launch.speed * MODEL_ERROR,
  );
  return {
    speedKmh: launch.speed * 3.6,
    errorKmh: errorMs * 3.6,
    averageKmh: (distance / timeS) * 3.6,
    bounceSpeedKmh: launch.impactSpeed * 3.6,
    distance,
    timeS,
    plausible: launch.speed * 3.6 >= 50 && launch.speed * 3.6 <= 265,
  };
}

export function isBouncePlausible({ x, z }) {
  return Math.abs(x) <= dw + 1 && z >= netZ - 0.3 && z <= 0.5;
}
