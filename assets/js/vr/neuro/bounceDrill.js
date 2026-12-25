// VR Lab · Rimbalzo — localizzazione visiva e uditiva nello spazio attorno al corpo.
// Funzioni pure (nessuna dipendenza da three), verificabili con Node.
//
// Attorno all'atleta, a portata di braccio, ci sono dei contenitori (davanti o
// tutto attorno, anche alle spalle). Un fotone parte, rimbalza sulle pareti
// della stanza (ogni rimbalzo cambia il colore della scia e fa un suono nel
// punto dell'urto) e finisce in uno dei contenitori: quel contenitore si accende
// e va toccato il prima possibile, con qualsiasi mano. Il suono è posizionale,
// quindi aiuta a capire dove va il fotone anche quando è fuori dal campo visivo.
// Dopo la presa il fotone riparte dal contenitore appena toccato.
//
// Punti: da 100 (presa istantanea) a 1, calando linearmente in CATCH_WINDOW_S;
// oltre la finestra il fotone è perso. Con il passare della serie il fotone va
// più veloce e rimbalza più volte.

import { between, firstContact, HAND_RADIUS_M, mean, median, r1, r3, roundOrNull } from './targetEngine.js?v=1.3.30';

export const BOUNCE_DRILL_KEY = 'neuro_bounce';
export const BOUNCE_DRILL_VERSION = 1;

export const POD_RADIUS_M = 0.11;
export const CATCH_WINDOW_S = 3;
export const MAX_POINTS = 100;
export const MAX_PHOTONS = 200; // limite delle prove per sessione nel database
export const READY_S = 1.5;
export const ROOM = Object.freeze({ halfX: 3, halfZ: 3, floor: 0.25, ceiling: 2.9 });
const PAUSE_S = [0.35, 0.8];
const MIN_SEPARATION_DEG = 30;

export const DURATIONS = Object.freeze({
  short: { label: '60 secondi', seconds: 60 },
  medium: { label: '90 secondi', seconds: 90 },
  full: { label: '2 minuti', seconds: 120 },
});
export const LAYOUTS = Object.freeze({
  front: { label: 'Davanti (8 contenitori, ±80°)', pods: 8, azimuthDeg: 80 },
  around: { label: 'Tutto attorno (12 contenitori, anche alle spalle)', pods: 12, azimuthDeg: 170 },
});

export function normalizeBounceSettings(raw = {}) {
  return {
    duration: DURATIONS[raw.duration] ? raw.duration : 'medium',
    layout: LAYOUTS[raw.layout] ? raw.layout : 'around',
  };
}

const DEG = Math.PI / 180;

function angularDistance(a, b) {
  const pa = { x: Math.sin(a.azimuthDeg * DEG) * Math.cos(a.elevationDeg * DEG), y: Math.sin(a.elevationDeg * DEG), z: -Math.cos(a.azimuthDeg * DEG) * Math.cos(a.elevationDeg * DEG) };
  const pb = { x: Math.sin(b.azimuthDeg * DEG) * Math.cos(b.elevationDeg * DEG), y: Math.sin(b.elevationDeg * DEG), z: -Math.cos(b.azimuthDeg * DEG) * Math.cos(b.elevationDeg * DEG) };
  return Math.acos(Math.min(1, Math.max(-1, pa.x * pb.x + pa.y * pb.y + pa.z * pb.z))) / DEG;
}

export function podPosition(body, { azimuthDeg, elevationDeg }) {
  const r = body.reachM * 0.9;
  const az = azimuthDeg * DEG;
  const el = elevationDeg * DEG;
  return {
    x: r3(r * Math.sin(az) * Math.cos(el)),
    y: r3(body.shoulderY + r * Math.sin(el)),
    z: r3(-r * Math.cos(az) * Math.cos(el)),
  };
}

export function sectorFor(azimuthDeg) {
  const a = Math.abs(azimuthDeg);
  return a <= 45 ? 'front' : a <= 105 ? 'side' : 'back';
}

// Contenitori distribuiti nel campo scelto, distanziati di almeno 30°. Con il
// layout «attorno» un terzo sta oltre i 100° (alle spalle o quasi), gli altri entro ±100°.
export function createPods(body, layoutKey, rng = Math.random) {
  const layout = LAYOUTS[layoutKey] || LAYOUTS.around;
  const pods = [];
  let attempts = 0;
  while (pods.length < layout.pods && attempts < 5000) {
    attempts += 1;
    const wantBack = layoutKey === 'around' && pods.length < Math.ceil(layout.pods / 3);
    const azimuth = wantBack
      ? (rng() < 0.5 ? -1 : 1) * between(rng, [100, layout.azimuthDeg])
      : between(rng, [-Math.min(100, layout.azimuthDeg), Math.min(100, layout.azimuthDeg)]);
    const dir = { azimuthDeg: r1(azimuth), elevationDeg: r1(between(rng, [-25, 35])) };
    if (pods.some(p => angularDistance(p, dir) < MIN_SEPARATION_DEG)) continue;
    pods.push({ ...dir, sector: sectorFor(dir.azimuthDeg) });
  }
  return pods.map((dir, index) => ({ index, ...dir, position: podPosition(body, dir) }));
}

export function photonParams(progress) {
  const p = Math.min(1, Math.max(0, progress));
  return {
    speed: r3(4.5 + 4.5 * p), // m/s
    bounces: [1 + Math.floor(p * 2.5), 2 + Math.floor(p * 2.5)], // da 1–2 a 3–4
  };
}

export function pointsFor(elapsedS) {
  if (elapsedS > CATCH_WINDOW_S) return 0;
  return Math.max(1, Math.round(MAX_POINTS * (1 - elapsedS / CATCH_WINDOW_S)));
}

// Punto a caso su una parete della stanza (diversa da quella precedente).
function wallPoint(rng, previousWall) {
  const walls = ['left', 'right', 'front', 'back', 'ceiling', 'floor'].filter(w => w !== previousWall);
  const weights = walls.map(w => (w === 'floor' || w === 'ceiling' ? 0.5 : 1));
  let pick = rng() * weights.reduce((a, b) => a + b, 0);
  let wall = walls[0];
  for (let i = 0; i < walls.length; i += 1) {
    pick -= weights[i];
    if (pick <= 0) { wall = walls[i]; break; }
  }
  const x = between(rng, [-ROOM.halfX * 0.9, ROOM.halfX * 0.9]);
  const y = between(rng, [ROOM.floor + 0.3, ROOM.ceiling - 0.3]);
  const z = between(rng, [-ROOM.halfZ * 0.9, ROOM.halfZ * 0.9]);
  const point = {
    left: { x: -ROOM.halfX, y, z },
    right: { x: ROOM.halfX, y, z },
    front: { x, y, z: -ROOM.halfZ },
    back: { x, y, z: ROOM.halfZ },
    ceiling: { x, y: ROOM.ceiling, z },
    floor: { x, y: ROOM.floor, z },
  }[wall];
  return { wall, point: { x: r3(point.x), y: r3(point.y), z: r3(point.z) } };
}

// Percorso del fotone: dal punto di partenza, n rimbalzi sulle pareti, poi dentro
// al contenitore. Restituisce { points, lengths, total, bounces }.
export function createFlightPath(start, target, bounces, rng = Math.random) {
  const points = [{ ...start }];
  let wall = null;
  for (let i = 0; i < bounces; i += 1) {
    const next = wallPoint(rng, wall);
    wall = next.wall;
    points.push(next.point);
  }
  points.push({ ...target });
  const lengths = [];
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    lengths.push(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z));
  }
  return { points, lengths, total: lengths.reduce((a, b) => a + b, 0), bounces };
}

// Posizione lungo il percorso dopo distance metri: { position, segment }.
export function pathPositionAt(path, distance) {
  let d = Math.max(0, distance);
  for (let i = 0; i < path.lengths.length; i += 1) {
    const len = path.lengths[i];
    if (d <= len || i === path.lengths.length - 1) {
      const k = len > 0 ? Math.min(1, d / len) : 1;
      const a = path.points[i];
      const b = path.points[i + 1];
      return { position: { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k }, segment: i };
    }
    d -= len;
  }
  return { position: { ...path.points[path.points.length - 1] }, segment: path.lengths.length - 1 };
}

// --- Riepilogo ---------------------------------------------------------------------

export function summarizeBounceTrials(trials, extra = {}) {
  const caught = trials.filter(t => t.outcome === 'caught');
  const times = caught.map(t => t.rtMs);
  const bySector = sector => {
    const values = caught.filter(t => t.sector === sector).map(t => t.rtMs);
    return roundOrNull(median(values));
  };
  return {
    trialCount: trials.length,
    caught: caught.length,
    lost: trials.filter(t => t.outcome === 'lost').length,
    score: extra.score ?? 0,
    durationS: extra.durationS ?? null,
    medianRtMs: roundOrNull(median(times)),
    meanRtMs: roundOrNull(mean(times)),
    bestRtMs: times.length ? Math.min(...times) : null,
    meanPoints: caught.length ? r1(mean(caught.map(t => t.points))) : null,
    // Tempo dall'arrivo nel contenitore alla presa, per zona del contenitore.
    medianRtFrontMs: bySector('front'),
    medianRtSideMs: bySector('side'),
    medianRtBackMs: bySector('back'),
    // Colonne del database pensate per l'errore in cm: qui non applicabili.
    meanErrorCm: null,
    medianErrorCm: null,
  };
}

// --- Serie -----------------------------------------------------------------------
//
// ready (1,5 s) → play: flight (il fotone viaggia) → landed (contenitore acceso,
// si tocca) → pausa → flight… → summary allo scadere del tempo (un fotone in
// corso non conta) o a MAX_PHOTONS.

export function createBounceSeries({ settings, body, rng = Math.random }) {
  let state = 'idle';
  let stateSince = 0;
  let playStart = 0;
  let startedAt = null;
  let summary = null;
  let trials = [];
  let score = 0;
  let photon = null; // { id, path, t0, speed, podIndex, phase, landedAt, segment }
  let nextLaunchAt = 0;
  let nextId = 1;
  let lastPod = -1;
  let prevHands = new Map();
  const durationS = (DURATIONS[settings.duration] || DURATIONS.medium).seconds;
  const pods = createPods(body, settings.layout, rng);

  function setState(next, now) {
    state = next;
    stateSince = now;
  }

  function start(now) {
    trials = [];
    summary = null;
    score = 0;
    photon = null;
    lastPod = -1;
    prevHands = new Map();
    startedAt = new Date().toISOString();
    setState('ready', now);
  }

  function launch(now) {
    const params = photonParams((now - playStart) / durationS);
    let podIndex = Math.floor(rng() * pods.length);
    if (podIndex === lastPod) podIndex = (podIndex + 1 + Math.floor(rng() * (pods.length - 1))) % pods.length;
    const start = lastPod >= 0 ? pods[lastPod].position : { x: r3(between(rng, [-1.5, 1.5])), y: r3(between(rng, [1.4, 2.4])), z: -ROOM.halfZ };
    const bounces = Math.round(between(rng, params.bounces));
    const path = createFlightPath(start, pods[podIndex].position, bounces, rng);
    photon = { id: nextId++, path, t0: now, speed: params.speed, podIndex, phase: 'flight', landedAt: null, segment: 0 };
  }

  function resolve(now, outcome, hand = null, t = now) {
    const pod = pods[photon.podIndex];
    const rt = outcome === 'caught' ? Math.max(0, t - photon.landedAt) : null;
    const points = outcome === 'caught' ? pointsFor(rt) : 0;
    score += points;
    const trial = {
      index: trials.length + 1,
      outcome,
      points,
      rtMs: rt == null ? null : Math.round(rt * 1000),
      podIndex: pod.index,
      azimuthDeg: pod.azimuthDeg,
      elevationDeg: pod.elevationDeg,
      sector: pod.sector,
      bounces: photon.path.bounces,
      speed: photon.speed,
      flightMs: Math.round((photon.landedAt - photon.t0) * 1000),
      launchS: r3(photon.t0 - playStart),
      hand: hand?.hand || '',
    };
    trials.push(trial);
    lastPod = photon.podIndex;
    photon = null;
    nextLaunchAt = now + between(rng, PAUSE_S);
    return trial;
  }

  function finish(now, interrupted) {
    summary = {
      ...summarizeBounceTrials(trials, { score, durationS: r1(Math.min(durationS, now - playStart)) }),
      plannedDurationS: durationS,
      interrupted,
    };
    photon = null;
    setState('summary', now);
    return {
      type: 'completed',
      session: {
        drillKey: BOUNCE_DRILL_KEY,
        startedAt,
        completedAt: new Date().toISOString(),
        settings: {
          ...settings,
          drillVersion: BOUNCE_DRILL_VERSION,
          durationS,
          catchWindowS: CATCH_WINDOW_S,
          podRadiusM: POD_RADIUS_M,
          pods: pods.map(p => ({ azimuthDeg: p.azimuthDeg, elevationDeg: p.elevationDeg })),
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
      photon = null;
      setState('idle', now);
      return { type: 'cancelled' };
    }
    return finish(now, true);
  }

  function photonState(now) {
    if (!photon) return null;
    if (photon.phase === 'landed') {
      return { id: photon.id, phase: 'landed', podIndex: photon.podIndex, position: { ...pods[photon.podIndex].position }, segment: photon.path.lengths.length - 1, points: Math.max(1, pointsFor(now - photon.landedAt)) };
    }
    const { position, segment } = pathPositionAt(photon.path, (now - photon.t0) * photon.speed);
    return { id: photon.id, phase: 'flight', podIndex: photon.podIndex, position, segment };
  }

  // Avanza il tempo. hands: [{ id, hand, x, y, z }] in coordinate corpo.
  // Restituisce { state, events, completed, photon, remainingS }.
  function update(now, hands = []) {
    const events = [];
    let completed = null;

    if (state === 'ready' && now - stateSince >= READY_S) {
      setState('play', now);
      playStart = now;
      nextLaunchAt = now + 0.4;
    }

    if (state === 'play') {
      if (!photon && now >= nextLaunchAt) {
        launch(now);
        events.push({ type: 'launch', start: photon.path.points[0] });
      }
      if (photon && photon.phase === 'flight') {
        const travelled = (now - photon.t0) * photon.speed;
        const { segment } = pathPositionAt(photon.path, travelled);
        while (photon.segment < segment) {
          photon.segment += 1;
          events.push({ type: 'bounce', index: photon.segment, point: { ...photon.path.points[photon.segment] } });
        }
        if (travelled >= photon.path.total) {
          photon.phase = 'landed';
          photon.landedAt = photon.t0 + photon.path.total / photon.speed;
          events.push({ type: 'landed', podIndex: photon.podIndex });
        }
      }
      if (photon && photon.phase === 'landed') {
        const pod = pods[photon.podIndex];
        const contact = firstContact(prevHands, hands, pod.position, POD_RADIUS_M + HAND_RADIUS_M);
        if (contact) {
          const t = Math.max(photon.landedAt, prevNow + contact.s * (now - prevNow));
          events.push({ type: 'caught', trial: resolve(now, 'caught', contact.hand, t) });
        } else if (now - photon.landedAt > CATCH_WINDOW_S) {
          events.push({ type: 'lost', trial: resolve(now, 'lost') });
        }
      }
      if (now - playStart >= durationS || trials.length >= MAX_PHOTONS) {
        completed = finish(now, false);
        events.push({ type: 'completed' });
      }
    }

    prevHands = new Map(hands.map(h => [h.id, { x: h.x, y: h.y, z: h.z }]));
    prevNow = now;
    return {
      state,
      events,
      completed,
      photon: photonState(now),
      remainingS: state === 'play' ? Math.max(0, durationS - (now - playStart)) : durationS,
    };
  }
  let prevNow = 0;

  // Anteprima desktop: clic sul contenitore acceso.
  function clickPod(now, index) {
    if (state !== 'play' || !photon || photon.phase !== 'landed' || photon.podIndex !== index) return null;
    return { events: [{ type: 'caught', trial: resolve(now, 'caught', { hand: 'mouse' }) }], completed: null };
  }

  function peek(now) {
    return photonState(now);
  }

  return {
    start,
    update,
    interrupt,
    clickPod,
    peek,
    get state() { return state; },
    get pods() { return pods; },
    get trials() { return trials; },
    get summary() { return summary; },
    get score() { return score; },
    get settings() { return settings; },
    get body() { return body; },
  };
}
