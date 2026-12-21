// VR Lab · Lampo — rendering, controller, suoni e anteprima desktop.
//
// In VR il primo grilletto, con le braccia tese in avanti all'altezza delle
// spalle, calibra il corpo (direzione, spalle, portata). Poi tutto avviene da
// solo: mani unite nella sfera di attesa, attesa casuale, bersaglio da toccare
// con il controller, ritorno in attesa. Lo stimolo è solo visivo: nessun suono
// all'accensione, così si misura la reazione alla vista.
import * as THREE from 'three';
import { createPanel } from '../hud.js?v=1.3.20';
import {
  HAND_RADIUS_M,
  HOME,
  TARGET_SIZES,
  calibrateBody,
  defaultBody,
  homeCenter,
} from './targetEngine.js?v=1.3.20';
import { OUTCOMES, createFlashSeries } from './flashDrill.js?v=1.3.20';

const EYE_HEIGHT_DESKTOP = 1.7;
const INTERRUPT_HOLD_S = 0.5;
const ACCENT = '#ffe14d';
const MUTED = '#c9d6ea';
const TARGET_COLOR = 0x4fd8ff;
const RESULT_COLORS = { hit: 0x3ddc84, miss: 0xff6b5a, anticipation: 0xffa94d };
const RESULT_TEXT_COLORS = { hit: '#3ddc84', miss: '#ff6b5a', anticipation: '#ffa94d' };

export function formatMs(ms) {
  return ms == null ? '—' : `${Math.round(ms)} ms`;
}

function createFlashAudio() {
  let ctx = null;
  function unlock() {
    try {
      ctx ??= new (window.AudioContext || window.webkitAudioContext)();
      if (ctx.state === 'suspended') void ctx.resume();
    } catch (_) { ctx = null; }
  }
  function beep(freq, seconds, level = 0.25, type = 'sine') {
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    const t = ctx.currentTime;
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(level, t + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + seconds + 0.02);
  }
  return {
    unlock,
    hit: () => beep(1320, 0.09, 0.22),
    negative: () => beep(170, 0.22, 0.25, 'triangle'),
  };
}

export function createFlashTrainer({ host, settings, onSeriesComplete, onEnd, onDiagnostics }) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(host.clientWidth, host.clientHeight);
  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType('local-floor');
  renderer.xr.setFoveation(1);
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b1424);
  scene.fog = new THREE.Fog(0x0b1424, 6, 16);
  scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x1a2333, 1.1));
  const sun = new THREE.DirectionalLight(0xffffff, 0.8);
  sun.position.set(1, 3, 2);
  scene.add(sun);

  const camera = new THREE.PerspectiveCamera(70, host.clientWidth / host.clientHeight, 0.05, 60);
  const rig = new THREE.Group();
  rig.add(camera);
  scene.add(rig);

  // Pavimento neutro con griglia: riferimento di equilibrio senza distrarre.
  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(8, 64).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: 0x132036, roughness: 0.95 }),
  );
  const grid = new THREE.GridHelper(16, 32, 0x2b3f5e, 0x1c2b44);
  grid.position.y = 0.002;
  scene.add(floor, grid);

  // --- Oggetti dell'esercizio ------------------------------------------------------
  let body = defaultBody(EYE_HEIGHT_DESKTOP);

  const homeMaterial = new THREE.MeshBasicMaterial({ color: 0x7fb6ff, transparent: true, opacity: 0.12, depthWrite: false });
  const home = new THREE.Mesh(new THREE.SphereGeometry(HOME.radiusM, 28, 20), homeMaterial);
  const homeRing = new THREE.Mesh(
    new THREE.TorusGeometry(HOME.radiusM, 0.006, 8, 48),
    new THREE.MeshBasicMaterial({ color: 0x7fb6ff, transparent: true, opacity: 0.8 }),
  );
  homeRing.rotation.x = Math.PI / 2;
  home.add(homeRing);
  scene.add(home);

  const targetMaterial = new THREE.MeshStandardMaterial({ color: TARGET_COLOR, emissive: TARGET_COLOR, emissiveIntensity: 1.4, roughness: 0.3 });
  const target = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), targetMaterial);
  const haloMaterial = new THREE.MeshBasicMaterial({ color: TARGET_COLOR, transparent: true, opacity: 0.22, depthWrite: false });
  const halo = new THREE.Mesh(new THREE.SphereGeometry(1.6, 24, 16), haloMaterial);
  target.add(halo);
  target.visible = false;
  scene.add(target);

  function layoutBody() {
    const c = homeCenter(body);
    home.position.set(c.x, c.y, c.z);
    target.scale.setScalar((TARGET_SIZES[settings.size] || TARGET_SIZES.medium).radiusM);
  }

  const panel = createPanel({ width: 2.2, height: 1.1 });
  panel.mesh.position.set(0, 2.35, -2.6);
  panel.mesh.lookAt(0, 1.6, 0);
  scene.add(panel.mesh);

  const audio = createFlashAudio();
  let series = createFlashSeries({ settings, body });
  let saveStatus = '';
  let lastHudKey = '';
  let message = '';
  let resultFlash = null; // { outcome, until }
  layoutBody();

  // --- Controller ------------------------------------------------------------------
  const controllers = [];
  const grips = [];
  const handMaterial = new THREE.MeshBasicMaterial({ color: 0xffe14d, transparent: true, opacity: 0.3, depthWrite: false });
  const handCoreMaterial = new THREE.MeshStandardMaterial({ color: 0x2a2f38, roughness: 0.5 });
  for (let i = 0; i < 2; i += 1) {
    const controller = renderer.xr.getController(i);
    controller.addEventListener('connected', event => {
      controller.userData.hand = event.data?.handedness || '';
      controller.userData.source = event.data || null;
      grips[i].userData.hand = controller.userData.hand;
    });
    controller.addEventListener('disconnected', () => { controller.userData.source = null; });
    controller.addEventListener('selectstart', () => {
      audio.unlock();
      handleTrigger();
    });
    controller.addEventListener('squeezestart', () => {
      if (series.state === 'summary' || series.state === 'idle') {
        renderer.xr.getSession()?.end();
        return;
      }
      controller.userData.squeezeSince = now();
    });
    controller.addEventListener('squeezeend', () => { controller.userData.squeezeSince = null; });
    rig.add(controller);
    controllers.push(controller);

    // La sfera gialla trasparente è la zona di contatto della mano.
    const grip = renderer.xr.getControllerGrip(i);
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.11, 12), handCoreMaterial);
    handle.rotation.x = Math.PI / 2 - 0.5;
    handle.position.set(0, -0.02, 0.03);
    const zone = new THREE.Mesh(new THREE.SphereGeometry(HAND_RADIUS_M, 20, 14), handMaterial);
    grip.add(handle, zone);
    rig.add(grip);
    grips.push(grip);
  }

  function haptic(index, intensity = 0.6, ms = 60) {
    try { controllers[index]?.userData.source?.gamepad?.hapticActuators?.[0]?.pulse?.(intensity, ms); } catch (_) {}
  }

  const tmp = new THREE.Vector3();
  function headPosition() {
    camera.getWorldPosition(tmp);
    return { x: tmp.x, y: tmp.y, z: tmp.z };
  }
  function handPositions() {
    if (!renderer.xr.isPresenting) return [];
    return grips
      .map((grip, id) => {
        if (!controllers[id].userData.source) return null;
        grip.getWorldPosition(tmp);
        return { id, hand: grip.userData.hand || '', x: tmp.x, y: tmp.y, z: tmp.z };
      })
      .filter(Boolean);
  }

  // --- Calibrazione del corpo -------------------------------------------------------
  const gaze = new THREE.Vector3();
  function calibrate() {
    rig.position.set(0, 0, 0);
    rig.rotation.set(0, 0, 0);
    rig.updateMatrixWorld(true);
    camera.getWorldDirection(gaze);
    const result = calibrateBody({ head: headPosition(), hands: handPositions(), gaze: { x: gaze.x, z: gaze.z } });
    if (!result.ok) {
      message = result.error;
      return false;
    }
    rig.rotation.set(0, result.frame.yaw, 0);
    rig.position.set(result.frame.offset.x, 0, result.frame.offset.z);
    rig.updateMatrixWorld(true);
    body = { reachM: result.reachM, shoulderY: result.shoulderY, usedArms: result.usedArms };
    message = result.usedArms ? '' : 'Braccia non tese: uso lo sguardo e una portata standard.';
    logEvent(`calibrazione: portata ${body.reachM} m, spalle ${body.shoulderY} m${body.usedArms ? '' : ' (sguardo)'}`);
    return true;
  }

  // --- Logica ---------------------------------------------------------------------
  function now() {
    return performance.now() / 1000;
  }

  function handleTrigger() {
    const state = series.state;
    if (state !== 'idle' && state !== 'summary') return;
    if (renderer.xr.isPresenting && !calibrate()) {
      lastHudKey = '';
      return;
    }
    if (!renderer.xr.isPresenting) message = '';
    if (state === 'summary') saveStatus = '';
    series = createFlashSeries({ settings, body });
    layoutBody();
    series.start(now());
    resultFlash = null;
    lastHudKey = '';
  }

  function handleInterrupt() {
    const result = series.interrupt(now());
    if (!result) return;
    if (result.type === 'completed') onCompleted(result);
    resultFlash = null;
    lastHudKey = '';
  }

  function checkGripHold() {
    for (const controller of controllers) {
      const since = controller.userData.squeezeSince;
      if (since != null && now() - since >= INTERRUPT_HOLD_S) {
        controller.userData.squeezeSince = null;
        handleInterrupt();
      }
    }
  }

  function onCompleted(result) {
    saveStatus = 'Salvataggio in corso…';
    Promise.resolve(onSeriesComplete?.(result.session))
      .then(outcome => {
        saveStatus = outcome?.saved ? 'Sessione salvata ✓' : 'Salvataggio non riuscito: sessione in coda, verrà ritentata';
      })
      .catch(() => { saveStatus = 'Salvataggio non riuscito'; })
      .finally(() => { lastHudKey = ''; });
  }

  function onTrial(trial) {
    resultFlash = { outcome: trial.outcome };
    if (trial.outcome === 'hit') {
      audio.hit();
      const index = grips.findIndex(g => g.userData.hand && g.userData.hand === trial.hand);
      haptic(index >= 0 ? index : 0);
    } else {
      audio.negative();
    }
    logEvent(`prova ${trial.index}: ${trial.outcome} ${trial.rtMs ?? '—'} ms (latenza ${trial.onsetMs ?? '—'})`);
    lastHudKey = '';
  }

  function onFalseStart() {
    audio.negative();
    message = 'Falsa partenza: aspetta il bersaglio.';
    lastHudKey = '';
  }

  // --- HUD --------------------------------------------------------------------------
  function panelLines(state, atHome) {
    const total = settings.trialCount;
    const vr = renderer.xr.isPresenting;
    const note = message ? [{ text: message, size: 0.68, color: '#ffb36b', weight: 700 }] : [];
    if (state === 'idle') {
      return [
        { text: 'Lampo', size: 1.3, weight: 800 },
        { text: `${total} bersagli · tocca ognuno il prima possibile`, size: 0.75, color: MUTED },
        { text: 'Tra un bersaglio e l’altro: mani unite nella sfera blu', size: 0.72, color: MUTED },
        ...note,
        vr
          ? { text: 'Braccia tese in avanti, all’altezza delle spalle: grilletto', size: 0.78, color: ACCENT, weight: 700 }
          : { text: 'Invio o clic: inizia · Spazio quando compare il bersaglio', size: 0.72, color: ACCENT, weight: 700 },
      ];
    }
    if (state === 'summary') {
      const s = series.summary;
      return [
        { text: s.interrupted ? `Serie interrotta · ${s.trialCount}/${s.plannedTrialCount}` : 'Serie completata', size: 1.0, weight: 700 },
        { text: `Tempo mediano ${formatMs(s.medianRtMs)}`, size: 1.05, weight: 800 },
        { text: `Latenza ${formatMs(s.medianOnsetMs)} · movimento ${formatMs(s.medianMotorMs)} · migliore ${formatMs(s.bestRtMs)}`, size: 0.62, color: MUTED },
        { text: `Mancati ${s.misses} · anticipi ${s.anticipations} · false partenze ${s.falseStarts}`, size: 0.62, color: MUTED },
        { text: saveStatus, size: 0.66, color: saveStatus.includes('✓') ? '#3ddc84' : '#ffb36b' },
        { text: vr ? 'Grilletto: nuova serie (ricalibra) · Grip: esci' : 'Invio o clic: nuova serie', size: 0.7, color: ACCENT, weight: 700 },
      ];
    }
    const trial = series.lastTrial;
    const done = series.trials.length;
    const lines = [{ text: `Bersaglio ${Math.min(done + (state === 'result' ? 0 : 1), total)}/${total}`, size: 0.8, color: MUTED }];
    if (trial) {
      lines.push({
        text: trial.outcome === 'hit' ? formatMs(trial.rtMs) : OUTCOMES[trial.outcome],
        size: 1.5,
        weight: 800,
        color: RESULT_TEXT_COLORS[trial.outcome],
      });
      if (trial.outcome === 'hit' && trial.onsetMs != null) {
        lines.push({ text: `latenza ${formatMs(trial.onsetMs)} · movimento ${formatMs(trial.motorMs)}`, size: 0.65, color: MUTED });
      }
    }
    lines.push(...note);
    if (state === 'waiting' && !atHome) {
      lines.push({ text: vr ? 'Mani unite nella sfera blu' : 'Pronto', size: 0.8, color: ACCENT, weight: 700 });
    }
    if (vr) lines.push({ text: 'Grip tenuto premuto: interrompi', size: 0.55, color: '#9fb1c9' });
    return lines;
  }

  function updateHud(state, atHome) {
    const trialKey = series.lastTrial ? `${series.lastTrial.index}` : '';
    const key = `${state === 'foreperiod' || state === 'stimulus' ? 'run' : state}|${trialKey}|${atHome}|${saveStatus}|${message}|${renderer.xr.isPresenting}`;
    if (key === lastHudKey) return;
    lastHudKey = key;
    panel.draw(panelLines(state, atHome));
  }

  // --- Anteprima desktop ---------------------------------------------------------
  function resetDesktopCamera() {
    camera.position.set(0, EYE_HEIGHT_DESKTOP, 0.35);
    camera.rotation.set(-0.15, 0, 0, 'YXZ');
  }
  resetDesktopCamera();

  function onKeyDown(event) {
    if (renderer.xr.isPresenting) return;
    if (event.target?.closest?.('input, select, textarea')) return;
    if (event.code === 'Space') {
      event.preventDefault();
      audio.unlock();
      const result = series.press(now());
      if (result?.type === 'trial') onTrial(result.trial);
      else if (result?.type === 'false-start') onFalseStart();
    } else if (event.code === 'Enter') {
      audio.unlock();
      handleTrigger();
    } else if (event.code === 'Escape') {
      handleInterrupt();
    }
  }
  function onPointerDown() {
    if (renderer.xr.isPresenting) return;
    audio.unlock();
    if (series.state === 'idle' || series.state === 'summary') handleTrigger();
  }
  window.addEventListener('keydown', onKeyDown);
  renderer.domElement.addEventListener('pointerdown', onPointerDown);

  function onResize() {
    if (renderer.xr.isPresenting) return;
    camera.aspect = host.clientWidth / host.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(host.clientWidth, host.clientHeight);
  }
  window.addEventListener('resize', onResize);

  // --- Diagnostica ----------------------------------------------------------------
  const diagnostics = { frames: 0, xrFrames: 0, errors: [], events: [], xrFramesPerSecond: [] };
  let diagnosticsTimer = null;
  let framesAtLastTick = 0;
  function logEvent(text) {
    const at = diagnostics.sessionStart ? `${(now() - diagnostics.sessionStart).toFixed(2)} s` : 'pre';
    diagnostics.events.push(`${at} · ${text}`);
    if (diagnostics.events.length > 60) diagnostics.events.shift();
  }
  function emitDiagnostics() {
    if (!diagnostics.id) return;
    diagnostics.elapsedS = Math.round((now() - diagnostics.sessionStart) * 100) / 100;
    diagnostics.seriesState = series.state;
    try { onDiagnostics?.(structuredClone(diagnostics)); } catch (_) {}
  }

  // --- Loop -------------------------------------------------------------------------
  function drawFrame() {
    const t = now();
    checkGripHold();
    const presenting = renderer.xr.isPresenting;
    const frame = series.update(t, handPositions(), { assumeHome: !presenting });
    for (const event of frame.events) {
      if (event === 'stimulus') message = '';
      else if (event === 'false-start') onFalseStart();
    }
    if (frame.trial) onTrial(frame.trial);
    if (frame.completed) onCompleted(frame.completed);

    const state = series.state;
    target.visible = Boolean(frame.target);
    if (frame.target) {
      target.position.set(frame.target.x, frame.target.y, frame.target.z);
      const color = state === 'result' && resultFlash ? RESULT_COLORS[resultFlash.outcome] : TARGET_COLOR;
      targetMaterial.color.setHex(color);
      targetMaterial.emissive.setHex(color);
      haloMaterial.color.setHex(color);
    }

    const active = state !== 'idle' && state !== 'summary';
    home.visible = active && presenting;
    homeMaterial.color.set(frame.atHome ? 0x3ddc84 : 0x7fb6ff);
    homeMaterial.opacity = 0.1 + 0.2 * frame.homeProgress;

    updateHud(state, frame.atHome);
    renderer.render(scene, camera);
  }

  function tick() {
    diagnostics.frames += 1;
    if (renderer.xr.isPresenting) {
      diagnostics.xrFrames += 1;
      if (diagnostics.xrFrames === 1) {
        logEvent('primo frame VR');
        emitDiagnostics();
      }
    }
    try {
      drawFrame();
    } catch (error) {
      const text = `${error?.name || 'Error'}: ${error?.message || error}`;
      if (!diagnostics.errors.includes(text) && diagnostics.errors.length < 8) {
        diagnostics.errors.push(text);
        logEvent(`errore nel frame: ${text}`);
      }
      console.error('VR frame error:', error);
      try { renderer.render(scene, camera); } catch (_) {}
    }
  }
  renderer.setAnimationLoop(tick);

  async function enterVR() {
    audio.unlock();
    const clickAt = now();
    const session = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'bounded-floor'] });
    Object.assign(diagnostics, {
      id: crypto.randomUUID(),
      drill: 'neuro_flash',
      sessionStart: now(), frames: 0, xrFrames: 0, errors: [], events: [], xrFramesPerSecond: [],
      requestSessionMs: Math.round((now() - clickAt) * 1000),
      settings: structuredClone(settings),
    });
    framesAtLastTick = 0;
    logEvent(`sessione immersiva avviata (requestSession ${diagnostics.requestSessionMs} ms)`);
    clearInterval(diagnosticsTimer);
    diagnosticsTimer = setInterval(() => {
      diagnostics.xrFramesPerSecond.push(diagnostics.xrFrames - framesAtLastTick);
      if (diagnostics.xrFramesPerSecond.length > 120) diagnostics.xrFramesPerSecond.shift();
      framesAtLastTick = diagnostics.xrFrames;
      emitDiagnostics();
    }, 1000);
    session.addEventListener('visibilitychange', () => logEvent(`visibilità: ${session.visibilityState}`));
    session.addEventListener('end', () => {
      logEvent('sessione terminata');
      clearInterval(diagnosticsTimer);
      handleInterrupt();
      emitDiagnostics();
      diagnostics.durationS = Math.round((now() - diagnostics.sessionStart) * 10) / 10;
      rig.position.set(0, 0, 0);
      rig.rotation.set(0, 0, 0);
      body = defaultBody(EYE_HEIGHT_DESKTOP);
      layoutBody();
      resetDesktopCamera();
      onResize();
      lastHudKey = '';
      onEnd?.({ summary: series.summary, diagnostics: structuredClone(diagnostics) });
    });
    // In VR si riparte dalla schermata iniziale: il primo grilletto calibra il corpo.
    series = createFlashSeries({ settings, body });
    message = '';
    lastHudKey = '';
    try {
      await renderer.xr.setSession(session);
      logEvent('setSession completato');
    } catch (error) {
      logEvent(`setSession fallito: ${error?.message || error}`);
      emitDiagnostics();
      throw error;
    }
    emitDiagnostics();
  }

  function configure(next) {
    // Cambiare le impostazioni scarta la serie in corso senza salvarla.
    Object.assign(settings, next || {});
    series = createFlashSeries({ settings, body });
    saveStatus = '';
    message = '';
    lastHudKey = '';
    resultFlash = null;
    layoutBody();
  }

  function dispose() {
    renderer.setAnimationLoop(null);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('keydown', onKeyDown);
    renderer.dispose();
    renderer.domElement.remove();
  }

  return {
    enterVR,
    configure,
    dispose,
    logEvent: text => { logEvent(text); emitDiagnostics(); },
    get series() { return series; },
  };
}

export async function isImmersiveVrSupported() {
  try {
    return Boolean(navigator.xr && await navigator.xr.isSessionSupported('immersive-vr'));
  } catch (_) {
    return false;
  }
}
