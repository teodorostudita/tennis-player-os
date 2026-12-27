// Velocità servizio (prototipo) — pagina autonoma servizio-velocita.html.
// Il video viene elaborato sul dispositivo e non viene mai caricato online;
// impostazioni ed elenco delle prove restano in localStorage.
import { COURT } from '../vr/ballPhysics.js?v=1.3.7';
import { medianFps, nearestFrame, readFrameTimes } from './videoTiming.js?v=1.3.31';
import {
  COURT_POINTS, DEFAULT_POINTS, SERVE_TYPES, calibrate, contactPoint, estimateServe, isBouncePlausible,
} from './serveSpeed.js?v=1.3.31';

const SETTINGS_KEY = 'tennisPlayerOS.serveSpeed.settings.v1';
const RESULTS_KEY = 'tennisPlayerOS.serveSpeed.results.v1';
const MAX_ZOOM = 12;

function readStored(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback; } catch (_) { return fallback; }
}
function writeStored(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (_) { return false; }
}

const settings = {
  statureCm: 175, side: 'right', offsetM: 1, serveType: 'flat', ...readStored(SETTINGS_KEY, {}),
};
let results = readStored(RESULTS_KEY, []);
if (!Array.isArray(results)) results = [];

const state = {
  times: null, fps: null, slow: 1, frame: 0, shown: 0,
  marks: {}, bounce: null, impactFrame: null, bounceFrame: null,
  active: DEFAULT_POINTS[0], zoom: 1, panX: 0, panY: 0,
  size: null, url: null, estimate: null, load: 0,
};

const options = (entries, selected) => entries
  .map(([value, label]) => `<option value="${value}"${String(value) === String(selected) ? ' selected' : ''}>${label}</option>`)
  .join('');

const root = document.querySelector('#serve-root');
root.innerHTML = `
  <header class="vr-topbar">
    <a class="vr-back" href="./index.html#/drills">← Drills</a>
    <div><div class="vr-kicker">Prototipo</div><h1>Velocità servizio</h1></div>
  </header>
  <main class="ss-layout">
    <section class="vr-card">
      <h2>1. Riprendi e scegli il video</h2>
      <ol class="vr-steps">
        <li>Metti l’iPhone su un treppiede <strong>nell’angolo di fondo dalla parte di chi risponde</strong>, vicino al corridoio, il più in alto possibile (almeno 1,5 m). Non serve spazio a lato della rete.</li>
        <li>In orizzontale, obiettivo 1×: devono vedersi chi serve e tutto il riquadro di battuta davanti al telefono.</li>
        <li>App Fotocamera, modalità <strong>Slo-mo</strong> (240 o 120 fps). Non spostare il telefono tra un servizio e l’altro.</li>
      </ol>
      <label class="ss-file"><strong>Video del servizio</strong><input type="file" accept="video/*" data-file /></label>
      <p class="vr-muted">Il video resta sul dispositivo: non viene caricato online.</p>
      <p class="vr-notice" data-video-info role="status" hidden></p>
      <label data-slow-row hidden>Velocità del filmato
        <select data-slow>${options([[1, 'Normale (tempo reale)'], [2, 'Rallentato 2×'], [4, 'Rallentato 4× (120 fps → 30)'], [8, 'Rallentato 8× (240 fps → 30)']], 1)}</select>
      </label>
    </section>

    <section class="vr-card" data-work hidden>
      <h2>2. Segna righe, impatto e rimbalzo</h2>
      <p class="ss-prompt" data-prompt role="status"></p>
      <div class="ss-stage" data-stage><video playsinline muted preload="auto"></video><div data-overlay></div></div>
      <input class="ss-scrub" type="range" min="0" step="1" value="0" data-scrub aria-label="Fotogramma" />
      <p class="vr-muted" data-frame-label></p>
      <div class="ss-bar">
        <button class="vr-button" type="button" data-step="-10" aria-label="Indietro di 10 fotogrammi">−10</button>
        <button class="vr-button" type="button" data-step="-1" aria-label="Indietro di un fotogramma">−1</button>
        <button class="vr-button" type="button" data-play>▶ Riproduci</button>
        <button class="vr-button" type="button" data-step="1" aria-label="Avanti di un fotogramma">+1</button>
        <button class="vr-button" type="button" data-step="10" aria-label="Avanti di 10 fotogrammi">+10</button>
        <button class="vr-button" type="button" data-zoom="0.6667" aria-label="Riduci">🔍−</button>
        <button class="vr-button" type="button" data-zoom="1.5" aria-label="Ingrandisci">🔍+</button>
      </div>
      <div class="ss-bar">
        <button class="vr-button" type="button" data-set="impact">Segna impatto</button>
        <button class="vr-button" type="button" data-set="bounce">Segna rimbalzo</button>
        <button class="vr-button" type="button" data-next-serve>Altro servizio</button>
      </div>
      <p class="vr-muted">Impatto: il fotogramma in cui la palla tocca le corde. Rimbalzo: quello in cui tocca terra. Per ingrandire usa due dita, per spostarti trascina.</p>
      <h2 style="margin-top:18px">Righe del campo</h2>
      <p class="vr-muted">Tocca un punto qui sotto, poi lo stesso incrocio nel video. Ne servono almeno 4; se uno è coperto scegline un altro.</p>
      <div data-court></div>
      <p class="vr-muted" data-calibration></p>
    </section>

    <section class="vr-card" data-work hidden>
      <h2>3. Chi serve</h2>
      <div class="vr-form ss-form">
        <label>Statura (cm)<input type="number" inputmode="numeric" min="100" max="220" data-setting="statureCm" value="${Number(settings.statureCm) || 175}" /></label>
        <label>Lato di chi serve<select data-setting="side">${options([['right', 'Da destra (parità)'], ['left', 'Da sinistra (vantaggi)']], settings.side)}</select></label>
        <label>Distanza dal centro (m)<input type="number" inputmode="decimal" min="0" max="4" step="0.1" data-setting="offsetM" value="${Number(settings.offsetM) || 0}" /></label>
        <label>Tipo di servizio<select data-setting="serveType">${options(Object.entries(SERVE_TYPES).map(([id, t]) => [id, t.label]), settings.serveType)}</select></label>
      </div>
    </section>

    <section class="vr-card" data-work hidden>
      <h2>4. Velocità stimata</h2>
      <div data-result aria-live="polite"></div>
      <button class="vr-button vr-button-primary" type="button" data-save hidden>Aggiungi all’elenco</button>
    </section>

    <section class="vr-card">
      <h2>Servizi misurati</h2>
      <div data-results></div>
      <p class="vr-muted">Elenco salvato solo su questo dispositivo.</p>
    </section>
  </main>
`;

const $ = selector => root.querySelector(selector);
const video = $('video');
const stage = $('[data-stage]');
const overlay = $('[data-overlay]');
const scrub = $('[data-scrub]');
const info = $('[data-video-info]');

const nf = (value, digits = 0) => value.toLocaleString('it-IT', {
  minimumFractionDigits: digits, maximumFractionDigits: digits,
});

function setInfo(text) {
  info.hidden = !text;
  info.textContent = text;
}

// --- Video ------------------------------------------------------------------

async function openVideo(file) {
  const load = ++state.load;
  root.querySelectorAll('[data-work], [data-slow-row]').forEach(el => { el.hidden = true; });
  video.pause();
  state.times = null;
  setInfo('Lettura del video…');
  let times = null;
  try { times = await readFrameTimes(file); } catch (error) { console.error(error); }
  if (load !== state.load) return;
  if (!times) {
    setInfo('Non riesco a leggere i tempi di questo video. Usa un filmato MOV o MP4 registrato con l’iPhone.');
    return;
  }
  if (state.url) URL.revokeObjectURL(state.url);
  state.url = URL.createObjectURL(file);
  const ready = new Promise((resolve, reject) => {
    video.onloadedmetadata = resolve;
    video.onerror = () => reject(new Error('video'));
  });
  video.src = state.url;
  video.load();
  try {
    await ready;
  } catch (_) {
    if (load === state.load) setInfo('Questo dispositivo non riesce ad aprire il video.');
    return;
  }
  if (load !== state.load) return;

  // Le righe restano valide se il telefono non si è mosso e il formato è lo stesso.
  const size = { w: video.videoWidth, h: video.videoHeight };
  if (!state.size || state.size.w !== size.w || state.size.h !== size.h) state.marks = {};
  Object.assign(state, {
    times, size, fps: medianFps(times), slow: 1, frame: 0, shown: 0,
    zoom: 1, panX: 0, panY: 0,
  });
  $('[data-slow]').value = '1';
  clearServe();
  scrub.max = String(times.length - 1);
  stage.style.aspectRatio = `${size.w} / ${size.h}`;
  stage.style.maxWidth = `calc(70vh * ${size.w / size.h})`;
  root.querySelectorAll('[data-work], [data-slow-row]').forEach(el => { el.hidden = false; });
  const fps = Math.round(state.fps);
  setInfo(fps >= 100
    ? `Video a ${fps} fotogrammi al secondo: ottimo.`
    : `Video a ${fps} fotogrammi al secondo. Se l’hai ripreso in Slo-mo, iOS lo ha convertito: indica qui sotto di quanto è rallentato. Se è un video normale, la stima sarà meno precisa.`);
  // Su iOS il primo fotogramma compare solo dopo un avvio della riproduzione.
  try { await video.play(); } catch (_) {}
  video.pause();
  if (load !== state.load) return;
  seek(0);
  render();
}

function clearServe() {
  Object.assign(state, { impactFrame: null, bounceFrame: null, bounce: null });
  state.active = nextPoint();
}

function nextPoint() {
  if (Object.keys(state.marks).length >= 4) return null;
  return DEFAULT_POINTS.find(id => !state.marks[id]) || null;
}

let seeking = false;
let pendingSeek = null;

function seek(frame) {
  if (!state.times) return;
  if (!video.paused) video.pause();
  state.frame = Math.max(0, Math.min(state.times.length - 1, frame));
  state.shown = state.frame;
  pendingSeek = state.frame;
  runSeek();
  renderFrame();
}

// Una ricerca alla volta: Safari salta fotogrammi se le richieste si accavallano.
function runSeek() {
  if (seeking || pendingSeek == null) return;
  const { times } = state;
  const frame = pendingSeek;
  pendingSeek = null;
  const end = times[frame + 1] ?? times[frame] + 1 / state.fps;
  const target = Math.min((times[frame] + end) / 2, video.duration || Infinity);
  if (Math.abs(video.currentTime - target) < 1e-5) return;
  seeking = true;
  video.requestVideoFrameCallback?.((_, meta) => {
    // Fotogramma davvero mostrato: è quello che conta per impatto e rimbalzo.
    if (state.times !== times || state.frame !== frame || !video.paused) return;
    state.shown = nearestFrame(times, meta.mediaTime);
    renderFrame();
  });
  video.currentTime = target;
}

video.addEventListener('seeked', () => { seeking = false; runSeek(); });
video.addEventListener('emptied', () => { seeking = false; pendingSeek = null; });
video.addEventListener('play', () => { $('[data-play]').textContent = '❚❚ Pausa'; });
video.addEventListener('pause', () => { $('[data-play]').textContent = '▶ Riproduci'; });
video.addEventListener('timeupdate', () => {
  if (video.paused || !state.times) return;
  state.frame = nearestFrame(state.times, video.currentTime);
  state.shown = state.frame;
  renderFrame();
});

// --- Zoom, spostamento e tocchi ----------------------------------------------

function clampPan() {
  const { clientWidth: w, clientHeight: h } = stage;
  state.panX = Math.min(0, Math.max(w * (1 - state.zoom), state.panX));
  state.panY = Math.min(0, Math.max(h * (1 - state.zoom), state.panY));
}

function zoomAt(factor, x, y) {
  const zoom = Math.max(1, Math.min(MAX_ZOOM, state.zoom * factor));
  const ratio = zoom / state.zoom;
  state.panX = x - (x - state.panX) * ratio;
  state.panY = y - (y - state.panY) * ratio;
  state.zoom = zoom;
  clampPan();
  renderStage();
}

const pointers = new Map();
let gestureMoved = false;

function stagePoint(event) {
  const rect = stage.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

stage.addEventListener('pointerdown', event => {
  if (event.button) return;
  try { stage.setPointerCapture(event.pointerId); } catch (_) {}
  const p = stagePoint(event);
  if (!pointers.size) gestureMoved = false; else gestureMoved = true;
  pointers.set(event.pointerId, { ...p, startX: p.x, startY: p.y });
});

stage.addEventListener('pointermove', event => {
  const previous = pointers.get(event.pointerId);
  if (!previous) return;
  const p = stagePoint(event);
  if (pointers.size === 2) {
    const other = [...pointers.entries()].find(([id]) => id !== event.pointerId)[1];
    const before = Math.hypot(previous.x - other.x, previous.y - other.y);
    const after = Math.hypot(p.x - other.x, p.y - other.y);
    state.panX += (p.x - previous.x) / 2;
    state.panY += (p.y - previous.y) / 2;
    zoomAt(before > 5 ? after / before : 1, (p.x + other.x) / 2, (p.y + other.y) / 2);
  } else if (gestureMoved || Math.hypot(p.x - previous.startX, p.y - previous.startY) > 8) {
    gestureMoved = true;
    state.panX += p.x - previous.x;
    state.panY += p.y - previous.y;
    clampPan();
    renderStage();
  }
  pointers.set(event.pointerId, { ...previous, ...p });
});

stage.addEventListener('pointerup', event => {
  const p = pointers.get(event.pointerId);
  pointers.delete(event.pointerId);
  if (p && !pointers.size && !gestureMoved) placeMark(p);
});
stage.addEventListener('pointercancel', event => pointers.delete(event.pointerId));

function placeMark({ x, y }) {
  if (!state.active) return;
  const mark = {
    u: ((x - state.panX) / state.zoom / stage.clientWidth) * state.size.w,
    v: ((y - state.panY) / state.zoom / stage.clientHeight) * state.size.h,
  };
  if (state.active === 'bounce') {
    state.bounce = mark; // resta attivo: un altro tocco lo corregge
  } else {
    state.marks[state.active] = mark;
    state.active = nextPoint();
  }
  render();
}

// --- Disegno -----------------------------------------------------------------

function renderStage() {
  if (!state.size) return;
  video.style.transform = `translate(${state.panX}px, ${state.panY}px) scale(${state.zoom})`;
  const marks = Object.entries(state.marks).map(([id, mark]) => [id, mark, '']);
  // La palla è a terra solo nel fotogramma del rimbalzo.
  if (state.bounce) marks.push(['bounce', state.bounce, ' is-bounce']);
  overlay.innerHTML = marks.map(([id, mark, extra]) => {
    const left = (mark.u / state.size.w) * stage.clientWidth * state.zoom + state.panX;
    const top = (mark.v / state.size.h) * stage.clientHeight * state.zoom + state.panY;
    return `<div class="ss-mark${extra}${state.active === id ? ' is-active' : ''}" style="left:${left}px;top:${top}px"></div>`;
  }).join('');
}

function renderFrame() {
  if (!state.times) return;
  scrub.value = String(state.frame);
  const real = state.times[state.shown] / state.slow;
  $('[data-frame-label]').textContent = `Fotogramma ${state.shown + 1} di ${state.times.length} · ${nf(real, 3)} s`;
}

function renderCourt() {
  const X = x => 60 + (x + COURT.doublesHalfWidth) * 18;
  const Y = z => 20 + (z - COURT.netZ) * 18;
  const line = (x1, z1, x2, z2) => `<line x1="${X(x1)}" y1="${Y(z1)}" x2="${X(x2)}" y2="${Y(z2)}" stroke="#fff" stroke-width="2"/>`;
  const { singlesHalfWidth: s, doublesHalfWidth: d, netZ: n, serviceLineFromNet } = COURT;
  const sz = n + serviceLineFromNet;
  $('[data-court]').innerHTML = `
    <svg class="ss-court" viewBox="0 0 318 262" role="group" aria-label="Metà campo di chi risponde">
      <rect width="318" height="262" rx="12" fill="#2f6f9f"/>
      ${line(-d, n, -d, 0)}${line(d, n, d, 0)}${line(-s, n, -s, 0)}${line(s, n, s, 0)}
      ${line(-d, 0, d, 0)}${line(-s, sz, s, sz)}${line(0, n, 0, sz)}
      <line x1="${X(-d) - 14}" y1="${Y(n)}" x2="${X(d) + 14}" y2="${Y(n)}" stroke="#0b1f3a" stroke-width="5"/>
      <text x="159" y="13" text-anchor="middle" font-size="11" fill="#fff">rete · chi serve è di là</text>
      <text x="159" y="254" text-anchor="middle" font-size="11" fill="#fff">fondo · telefono in uno dei due angoli</text>
      ${Object.entries(COURT_POINTS).map(([id, p]) => `
        <g data-point="${id}" role="button" tabindex="0" aria-label="${p.label}" aria-pressed="${state.active === id}">
          <circle cx="${X(p.x)}" cy="${Y(p.z)}" r="13" fill="transparent"/>
          <circle cx="${X(p.x)}" cy="${Y(p.z)}" r="${state.active === id ? 9 : 6}" fill="${state.marks[id] ? '#ffd166' : '#0b1f3a'}" stroke="#fff" stroke-width="${state.active === id ? 4 : 2}"/>
        </g>`).join('')}
    </svg>`;
}

const CALIBRATION_PROBLEMS = {
  aligned: 'Troppi punti sulla stessa riga: aggiungine uno alla rete o a fondo campo.',
  invalid: 'I punti non corrispondono al campo: controlla di aver toccato gli incroci giusti (sinistra e destra come li vedi nel video).',
};

function compute() {
  state.estimate = null;
  const calibration = calibrate(state.marks);
  const label = $('[data-calibration]');
  const count = Object.keys(state.marks).length;
  if (calibration.problem) {
    label.textContent = CALIBRATION_PROBLEMS[calibration.problem] || `Punti segnati: ${count} di 4.`;
  } else {
    label.textContent = calibration.pointCount === 4
      ? 'Campo calibrato. Con un quinto punto puoi controllare la precisione.'
      : `Campo calibrato con ${count} punti, scarto massimo ${nf(calibration.errorM * 100)} cm.${calibration.errorM > 0.3 ? ' È alto: ricontrolla i punti.' : ''}`;
  }

  const missing = [];
  if (calibration.problem) missing.push('le righe del campo');
  if (state.impactFrame == null) missing.push('l’impatto');
  if (state.bounceFrame == null) missing.push('il rimbalzo');
  else if (!state.bounce) missing.push('il punto in cui la palla tocca terra');
  if (missing.length) return { message: `Da segnare: ${missing.join(', ')}.` };

  const ground = calibration.toGround(state.bounce.u, state.bounce.v);
  if (!ground || !isBouncePlausible(ground)) {
    return { message: 'Il rimbalzo risulta fuori dalla metà campo di chi risponde: controlla le righe e il punto toccato.' };
  }
  const { times, slow } = state;
  const stature = Number(settings.statureCm);
  const offset = Number(settings.offsetM);
  if (!(stature >= 100 && stature <= 220) || !(offset >= 0 && offset <= 4)) {
    return { message: 'Controlla statura (100–220 cm) e distanza dal centro (0–4 m).' };
  }
  const estimate = estimateServe({
    timeS: (times[state.bounceFrame] - times[state.impactFrame]) / slow,
    frameS: 1 / state.fps / slow,
    bounce: ground,
    contact: contactPoint({ statureCm: stature, side: settings.side, offsetM: offset }),
    serveType: settings.serveType,
  });
  if (estimate.problem) {
    return { message: 'Il tempo tra impatto e rimbalzo non è compatibile con un servizio: controlla i due fotogrammi e la velocità del filmato.' };
  }
  if (!estimate.plausible) {
    return { message: `Risultano ${nf(estimate.speedKmh)} km/h, un valore non credibile: controlla i due fotogrammi e la voce «Velocità del filmato».` };
  }
  state.estimate = estimate;
  return { estimate, ground };
}

function renderResult() {
  const { message, estimate, ground } = compute();
  $('[data-save]').hidden = !estimate;
  if (!estimate) {
    $('[data-result]').innerHTML = `<p class="vr-muted">${message}</p>`;
    return;
  }
  const depth = ground.z - (COURT.netZ + COURT.serviceLineFromNet);
  $('[data-result]').innerHTML = `
    <p class="ss-speed">${nf(estimate.speedKmh)} <small>km/h ± ${nf(estimate.errorKmh)}</small></p>
    <p class="vr-muted">Velocità all’uscita dalla racchetta.</p>
    <div class="vr-stats" style="margin:12px 0">
      <div><span>Media fino al rimbalzo</span><strong>${nf(estimate.averageKmh)} km/h</strong></div>
      <div><span>All’arrivo a terra</span><strong>${nf(estimate.bounceSpeedKmh)} km/h</strong></div>
      <div><span>Tempo di volo</span><strong>${nf(estimate.timeS, 3)} s</strong></div>
      <div><span>Rimbalzo</span><strong>${nf(Math.abs(depth), 1)} m ${depth <= 0 ? 'prima della' : 'oltre la'} riga</strong></div>
    </div>`;
}

function renderResults() {
  const host = $('[data-results]');
  if (!results.length) {
    host.innerHTML = '<p class="vr-muted">Nessun servizio misurato.</p>';
    return;
  }
  const speeds = results.map(r => Number(r.kmh));
  host.innerHTML = `
    <div class="vr-stats"><div><span>Massima</span><strong>${nf(Math.max(...speeds))} km/h</strong></div>
    <div><span>Media (${speeds.length})</span><strong>${nf(speeds.reduce((a, b) => a + b, 0) / speeds.length)} km/h</strong></div></div>
    <ul class="ss-list">${results.map((r, i) => `
      <li><span><strong>${nf(Number(r.kmh))} km/h</strong> ± ${nf(Number(r.error))} · ${SERVE_TYPES[r.type]?.label || ''} · ${new Date(r.at).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' })}</span>
      <button class="vr-button" type="button" data-remove="${i}" aria-label="Elimina questa misura">Elimina</button></li>`).join('')}</ul>`;
}

function render() {
  const prompt = state.active === 'bounce'
    ? (state.bounce ? 'Punto del rimbalzo segnato: tocca di nuovo per correggerlo.' : 'Tocca il punto in cui la palla tocca terra.')
    : state.active
      ? `Tocca nel video: ${COURT_POINTS[state.active].label}.`
      : state.impactFrame == null
        ? 'Scorri fino all’impatto con la racchetta e premi «Segna impatto».'
        : state.bounceFrame == null
          ? 'Scorri fino al rimbalzo e premi «Segna rimbalzo».'
          : 'Tutto segnato: la velocità è qui sotto.';
  $('[data-prompt]').textContent = prompt;
  for (const [key, frame, text] of [
    ['impact', state.impactFrame, 'impatto'], ['bounce', state.bounceFrame, 'rimbalzo'],
  ]) {
    const button = $(`[data-set="${key}"]`);
    button.classList.toggle('is-set', frame != null);
    button.textContent = frame == null ? `Segna ${text}` : `✓ ${text[0].toUpperCase()}${text.slice(1)}: ${frame + 1}`;
  }
  renderStage();
  renderFrame();
  renderCourt();
  renderResult();
}

// --- Eventi ------------------------------------------------------------------

$('[data-file]').addEventListener('change', event => {
  const [file] = event.target.files;
  if (file) openVideo(file);
});
$('[data-slow]').addEventListener('change', event => { state.slow = Number(event.target.value); render(); });
scrub.addEventListener('input', () => seek(Number(scrub.value)));

root.addEventListener('input', event => {
  const key = event.target.dataset?.setting;
  if (!key) return;
  settings[key] = event.target.type === 'number' ? event.target.valueAsNumber : event.target.value;
  writeStored(SETTINGS_KEY, settings);
  if (state.times) renderResult();
});

function selectPoint(target) {
  const point = target.closest?.('[data-point]');
  if (!point) return false;
  state.active = point.dataset.point;
  render();
  return true;
}

root.addEventListener('keydown', event => {
  if ((event.key === 'Enter' || event.key === ' ') && selectPoint(event.target)) event.preventDefault();
});

root.addEventListener('click', event => {
  if (selectPoint(event.target)) {
    stage.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }
  const button = event.target.closest('button');
  if (!button) return;
  const { step, zoom, set, remove } = button.dataset;
  if (step) seek(state.frame + Number(step));
  else if (zoom) zoomAt(Number(zoom), stage.clientWidth / 2, stage.clientHeight / 2);
  else if (set) {
    if (!video.paused) {
      // In riproduzione il fotogramma non è certo: prima ci si ferma.
      seek(nearestFrame(state.times, video.currentTime));
      return;
    }
    state[set === 'impact' ? 'impactFrame' : 'bounceFrame'] = state.shown;
    if (set === 'bounce') { state.bounce = null; state.active = 'bounce'; }
    render();
  } else if ('play' in button.dataset) {
    if (video.paused) video.play().catch(() => {});
    else seek(nearestFrame(state.times, video.currentTime));
  } else if ('nextServe' in button.dataset) {
    clearServe();
    render();
  } else if ('save' in button.dataset && state.estimate) {
    results = [{
      at: new Date().toISOString(), kmh: state.estimate.speedKmh, error: state.estimate.errorKmh, type: settings.serveType,
    }, ...results].slice(0, 200);
    const saved = writeStored(RESULTS_KEY, results);
    renderResults();
    button.hidden = true;
    if (!saved) setInfo('Memoria del browser non disponibile: l’elenco andrà perso chiudendo la pagina.');
  } else if (remove != null) {
    results = results.filter((_, i) => i !== Number(remove));
    writeStored(RESULTS_KEY, results);
    renderResults();
  }
});

new ResizeObserver(() => { clampPan(); renderStage(); }).observe(stage);
renderResults();
