// VR Lab · Due occhi — esercizio dicottico per l'occhio pigro (ambliopia).
// Funzioni pure (nessuna dipendenza da three), verificabili con Node.
//
// Le palle cadono e vanno prese tutte con una racchetta. Alcune le vede solo
// l'occhio debole, a contrasto pieno; le altre solo l'altro occhio, a contrasto
// ridotto. Per prenderle tutte i due occhi devono lavorare insieme: se il cervello
// spegne l'occhio debole, le sue palle non si vedono.
// Ogni blocco finisce dopo BLOCK_WEAK palle dell'occhio debole. Se le prende quasi
// tutte, il contrasto dell'altro occhio sale; se ne perde molte, scende.
//
// Risultato: l'equilibrio, cioè il contrasto (% di quello dell'occhio debole) a cui
// si può portare l'altro occhio senza che il debole smetta di lavorare. 100% = i due
// occhi lavorano alla pari. È un dato di allenamento, non una diagnosi.

import { between, r1 } from '../neuro/targetEngine.js?v=1.3.37';

export const DUO_DRILL_KEY = 'vision_duo';
export const DUO_DRILL_VERSION = 1;

// Campo di gioco (m), centrato davanti agli occhi.
export const FIELD = Object.freeze({ width: 2.2, height: 1.5, distance: 2.6 });
export const RACKET = Object.freeze({ width: 0.36, y: -0.62 });
const TOP_Y = 0.66;

export const EYES = Object.freeze({
  unset: { label: 'Da scegliere' },
  left: { label: 'Sinistro' },
  right: { label: 'Destro' },
});
export const CONTRASTS = Object.freeze({
  low: { label: '20% (consigliato all’inizio)', value: 0.2 },
  medium: { label: '35%', value: 0.35 },
  high: { label: '60%', value: 0.6 },
});
export const SIZES = Object.freeze({
  large: { label: 'Grande', radiusM: 0.07 },
  medium: { label: 'Media', radiusM: 0.045 },
  small: { label: 'Piccola', radiusM: 0.028 },
});
export const SPEEDS = Object.freeze({
  slow: { label: 'Lenta', fallS: 3.4, intervalS: 1.4 },
  medium: { label: 'Media', fallS: 2.6, intervalS: 1.1 },
  fast: { label: 'Veloce', fallS: 1.9, intervalS: 0.85 },
});
export const DURATIONS = Object.freeze({
  short: { label: '3 minuti', seconds: 180 },
  medium: { label: '5 minuti', seconds: 300 },
  full: { label: '10 minuti', seconds: 600 },
});

const BLOCK_WEAK = 8;
const RAISE_AT = 7; // su 8: l'occhio debole tiene, l'altro può salire
const LOWER_AT = 5; // su 8: ne perde troppe
const STEP = 1.15;
const CONTRAST_RANGE = [0.1, 1];
const WEAK_SHARE = 0.6;
const MAX_HAND_SPEED = 1.1; // m/s: due palle di fila sono sempre raggiungibili
const MAX_GAP_S = 0.25;
const MIN_BLOCKS = 2;

export function normalizeDuoSettings(raw = {}) {
  return {
    weakEye: EYES[raw.weakEye] ? raw.weakEye : 'unset',
    contrast: CONTRASTS[raw.contrast] ? raw.contrast : 'low',
    size: SIZES[raw.size] ? raw.size : 'large',
    speed: SPEEDS[raw.speed] ? raw.speed : 'slow',
    duration: DURATIONS[raw.duration] ? raw.duration : 'short',
  };
}

export function createDuoSeries({ settings, rng = Math.random }) {
  const durationS = (DURATIONS[settings.duration] || DURATIONS.short).seconds;
  const speed = SPEEDS[settings.speed] || SPEEDS.slow;
  const radiusM = (SIZES[settings.size] || SIZES.large).radiusM;
  const startContrast = (CONTRASTS[settings.contrast] || CONTRASTS.low).value;
  const maxX = FIELD.width / 2 - RACKET.width / 2 - 0.06;

  let state = 'idle'; // idle → check → play → summary, oppure check → blocked
  let clock = 0;
  let prevNow = null;
  let contrast = startContrast;
  let balls = [];
  let nextId = 1;
  let nextSpawnAt = 0;
  let lastX = 0;
  let run = { eye: '', count: 0 };
  let block = null;
  let trials = [];
  let summary = null;
  let startedAt = null;
  let racketX = 0;
  let queue = [];

  const newBlock = () => ({ weak: 0, weakCaught: 0, strong: 0, strongCaught: 0, contrast });

  function start(now) {
    clock = 0;
    prevNow = now;
    contrast = startContrast;
    balls = [];
    trials = [];
    summary = null;
    queue = [];
    nextSpawnAt = 0.8;
    lastX = 0;
    run = { eye: '', count: 0 };
    block = newBlock();
    startedAt = new Date().toISOString();
    state = 'check';
  }

  // Prova iniziale: la croce (occhio debole) si vede dentro il cerchio (altro occhio)?
  function confirm(aligned) {
    if (state !== 'check') return false;
    state = aligned ? 'play' : 'blocked';
    clock = 0;
    queue.push({ type: state });
    return true;
  }

  function spawn() {
    // Mai più di tre palle di fila per lo stesso occhio.
    let eye = rng() < WEAK_SHARE ? 'weak' : 'strong';
    if (run.eye === eye && run.count >= 3) eye = eye === 'weak' ? 'strong' : 'weak';
    run = { eye, count: run.eye === eye ? run.count + 1 : 1 };
    const reach = MAX_HAND_SPEED * speed.intervalS;
    lastX = between(rng, [Math.max(-maxX, lastX - reach), Math.min(maxX, lastX + reach)]);
    balls.push({ id: nextId, eye, x: lastX, bornAt: clock, y: TOP_Y });
    nextId += 1;
  }

  function closeBlock() {
    trials.push({
      index: trials.length + 1,
      contrastPct: r1(100 * block.contrast),
      weakCaught: block.weakCaught,
      weakTotal: block.weak,
      strongCaught: block.strongCaught,
      strongTotal: block.strong,
    });
    // Se l'altro occhio non vede quasi niente, il suo contrasto è troppo basso.
    const strongLost = block.strong >= 3 && block.strongCaught / block.strong < 0.5;
    if (block.weakCaught <= LOWER_AT) contrast /= STEP;
    else if (block.weakCaught >= RAISE_AT || strongLost) contrast *= STEP;
    contrast = Math.min(CONTRAST_RANGE[1], Math.max(CONTRAST_RANGE[0], contrast));
    block = newBlock();
  }

  function finish(interrupted) {
    const sum = key => trials.reduce((total, t) => total + t[key], 0);
    const pct = (part, total) => (total ? r1((100 * part) / total) : null);
    const tail = trials.slice(Math.floor(trials.length / 2)).map(t => t.contrastPct);
    summary = {
      trialCount: trials.length,
      balancePct: r1(Math.exp(tail.reduce((total, v) => total + Math.log(v), 0) / tail.length)),
      startContrastPct: Math.round(100 * startContrast),
      endContrastPct: r1(100 * contrast),
      weakPct: pct(sum('weakCaught'), sum('weakTotal')),
      strongPct: pct(sum('strongCaught'), sum('strongTotal')),
      weakEye: settings.weakEye,
      balls: sum('weakTotal') + sum('strongTotal'),
      durationS: r1(Math.min(clock, durationS)),
      plannedDurationS: durationS,
      interrupted,
    };
    state = 'summary';
    balls = [];
    queue.push({ type: 'completed' });
    return {
      type: 'completed',
      session: {
        drillKey: DUO_DRILL_KEY,
        startedAt,
        completedAt: new Date().toISOString(),
        settings: { ...settings, drillVersion: DUO_DRILL_VERSION, startContrast, durationS, ballRadiusM: radiusM },
        summary,
        trials: [...trials],
      },
    };
  }

  function interrupt() {
    if (state === 'idle' || state === 'summary') return null;
    if (trials.length < MIN_BLOCKS) {
      state = 'idle';
      balls = [];
      return { type: 'cancelled' };
    }
    return finish(true);
  }

  // x della racchetta sul piano di gioco (null = nessun puntamento: resta dov'è).
  function moveRacket(x) {
    if (x != null) racketX = Math.min(maxX + 0.06, Math.max(-maxX - 0.06, x));
  }

  function update(now) {
    const dt = prevNow == null ? 0 : now - prevNow;
    prevNow = now;
    let completed = null;
    if (state === 'play' && dt > 0 && dt <= MAX_GAP_S) {
      clock += dt;
      if (clock >= nextSpawnAt && clock < durationS - speed.fallS) {
        spawn();
        nextSpawnAt = clock + speed.intervalS;
      }
      for (const ball of balls) {
        ball.y = TOP_Y - ((TOP_Y - RACKET.y) * (clock - ball.bornAt)) / speed.fallS;
        if (ball.y > RACKET.y) continue;
        ball.done = true;
        const caught = Math.abs(ball.x - racketX) <= RACKET.width / 2 + radiusM * 0.5;
        block[ball.eye] += 1;
        if (caught) block[`${ball.eye}Caught`] += 1;
        queue.push({ type: caught ? 'catch' : 'lost' });
        if (block.weak >= BLOCK_WEAK) closeBlock();
      }
      balls = balls.filter(b => !b.done);
      if (clock >= durationS) completed = finish(false);
    }
    const events = queue;
    queue = [];
    return { state, events, completed };
  }

  return {
    start,
    update,
    confirm,
    moveRacket,
    interrupt,
    radiusM,
    settings,
    get state() { return state; },
    get balls() { return balls; },
    get contrast() { return contrast; },
    get racketX() { return racketX; },
    get remainingS() { return Math.max(0, durationS - clock); },
    get trials() { return trials; },
    get summary() { return summary; },
  };
}
