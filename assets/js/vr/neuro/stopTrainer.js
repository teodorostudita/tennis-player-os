// VR Lab · Contrordine — rendering, controller, suoni e anteprima desktop.
//
// In VR il primo grilletto, con le braccia tese in avanti, calibra il corpo
// (come Lampo). Poi le palle arrivano da sole: le blu si toccano con il
// controller, quelle che diventano arancioni in volo si lasciano passare.
// Nell'anteprima desktop si clicca sulle palle quando sono vicine.
import * as THREE from 'three';
import { createPanel } from '../hud.js?v=1.3.25';
import { HAND_RADIUS_M, calibrateBody, defaultBody } from './targetEngine.js?v=1.3.25';
import {
  BALL_COLORS,
  BALL_RADIUS_M,
  SPAWN_Z,
  arrivalFrame,
  createStopSeries,
} from './stopDrill.js?v=1.3.25';

const EYE_HEIGHT_DESKTOP = 1.7;
const INTERRUPT_HOLD_S = 0.5;
const ACCENT = '#ffe14d';
const MUTED = '#c9d6ea';

function createStopAudio() {
  let ctx = null;
  function unlock() {
    try {
      ctx ??= new (window.AudioContext || window.webkitAudioContext)();
      if (ctx.state === 'suspended') void ctx.resume();
    } catch (_) { ctx = null; }
  }
  function beep(freq, seconds, level = 0.22, type = 'sine', delay = 0) {
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    const t = ctx.currentTime + delay;
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(level, t + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + seconds + 0.02);
  }
  return {
    unlock,
    hit: () => beep(820, 0.09, 0.2),
    held: () => beep(1180, 0.06, 0.08),
    wrong: () => beep(150, 0.3, 0.28, 'sawtooth'),
    miss: () => beep(220, 0.2, 0.22, 'triangle'),
    start: () => { beep(660, 0.12, 0.16); beep(990, 0.16, 0.16, 'sine', 0.12); },
  };
}

function labelSprite(text, color) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.font = '800 72px system-ui, -apple-system, "Segoe UI", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(text, 128, 64, 240);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false }));
  sprite.scale.set(0.36, 0.18, 1);
  sprite.renderOrder = 12;
  return sprite;
}

export function createStopTrainer({ host, settings, onSeriesComplete, onEnd, onDiagnostics }) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(host.clientWidth, host.clientHeight);
  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType('local-floor');
  renderer.xr.setFoveation(1);
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0a1220);
  scene.fog = new THREE.Fog(0x0a1220, 8, 22);
  scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x1a2333, 1.1));
  const sun = new THREE.DirectionalLight(0xffffff, 0.9);
  sun.position.set(1, 3, 2);
  scene.add(sun);

  const camera = new THREE.PerspectiveCamera(70, host.clientWidth / host.clientHeight, 0.05, 60);
  const rig = new THREE.Group();
  rig.add(camera);
  scene.add(rig);

  // Pavimento, corsia luminosa verso il fondo e anello da cui arrivano le palle.
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(14, 30).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: 0x10263a, roughness: 0.95 }),
  );
  floor.position.z = -10;
  const grid = new THREE.GridHelper(30, 60, 0x1f4a5e, 0x173247);
  grid.position.set(0, 0.002, -10);
  scene.add(floor, grid);
  const stripMaterial = new THREE.MeshBasicMaterial({ color: 0xe8fbff });
  for (const x of [-0.9, 0.9]) {
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(0.06, 14).rotateX(-Math.PI / 2), stripMaterial);
    strip.position.set(x, 0.004, -7);
    scene.add(strip);
  }
  const portal = new THREE.Mesh(
    new THREE.TorusGeometry(0.55, 0.025, 10, 64),
    new THREE.MeshBasicMaterial({ color: 0x2de0c8 }),
  );
  scene.add(portal);

  let body = defaultBody(EYE_HEIGHT_DESKTOP);

  function layoutBody() {
    const frame = arrivalFrame(body);
    portal.position.set(0, frame.center.y + 0.3, SPAWN_Z - 0.3);
  }

  // --- Palle ------------------------------------------------------------------------
  const ballGeometry = new THREE.SphereGeometry(BALL_RADIUS_M, 28, 20);
  const ballMaterials = Object.fromEntries(Object.entries(BALL_COLORS).map(([key, c]) => [
    key,
    new THREE.MeshStandardMaterial({ color: c.hex, emissive: c.hex, emissiveIntensity: 0.45, roughness: 0.4 }),
  ]));
  const ballMeshes = new Map();
  const effects = []; // { object, until, kind, velocity? }

  function syncBalls(list, t) {
    const seen = new Set();
    for (const ball of list) {
      seen.add(ball.id);
      let mesh = ballMeshes.get(ball.id);
      if (!mesh) {
        mesh = new THREE.Mesh(ballGeometry, ballMaterials.go);
        mesh.userData.ballId = ball.id;
        ballMeshes.set(ball.id, mesh);
        scene.add(mesh);
      }
      mesh.material = ballMaterials[ball.color];
      mesh.position.set(ball.position.x, ball.position.y, ball.position.z);
    }
    for (const [id, mesh] of ballMeshes) {
      if (!seen.has(id)) {
        scene.remove(mesh);
        ballMeshes.delete(id);
      }
    }
    for (let i = effects.length - 1; i >= 0; i -= 1) {
      const fx = effects[i];
      const k = 1 - (fx.until - t) / fx.duration;
      if (k >= 1) {
        scene.remove(fx.object);
        fx.object.material?.dispose?.();
        fx.object.material?.map?.dispose?.();
        effects.splice(i, 1);
        continue;
      }
      if (fx.kind === 'burst') {
        fx.object.scale.setScalar(1 + 1.6 * k);
        fx.object.material.opacity = 1 - k;
      } else if (fx.kind === 'fall') {
        fx.velocity.y -= 9.81 * 0.016;
        fx.object.position.addScaledVector(fx.velocity, 0.016);
      } else if (fx.kind === 'label') {
        fx.object.position.y += 0.004;
        fx.object.material.opacity = 1 - k * k;
      }
    }
  }

  function addEffect(object, kind, duration, t, extra = {}) {
    scene.add(object);
    effects.push({ object, kind, duration, until: t + duration, ...extra });
  }

  function ballFeedback(event, t) {
    const p = event.trial.contact || ballMeshes.get(event.ball.id)?.position || event.ball.arrival;
    const position = new THREE.Vector3(p.x, p.y, p.z);
    if (event.type === 'hit') {
      const burst = new THREE.Mesh(ballGeometry, new THREE.MeshBasicMaterial({ color: BALL_COLORS.go.hex, transparent: true }));
      burst.position.copy(position);
      addEffect(burst, 'burst', 0.25, t);
      const label = labelSprite('+1', BALL_COLORS.go.css);
      label.position.copy(position).add(new THREE.Vector3(0.12, 0.15, 0));
      addEffect(label, 'label', 0.7, t);
    } else if (event.type === 'wrong') {
      const grey = new THREE.Mesh(ballGeometry, new THREE.MeshStandardMaterial({ color: 0x55606e, roughness: 0.8 }));
      grey.position.copy(position);
      addEffect(grey, 'fall', 0.9, t, { velocity: new THREE.Vector3(0, 1.2, -0.6) });
      const label = labelSprite('fermo!', '#ff6b5a');
      label.position.copy(position).add(new THREE.Vector3(0, 0.22, 0));
      addEffect(label, 'label', 0.9, t);
    } else if (event.type === 'miss' || event.type === 'held') {
      const a = event.ball.arrival;
      const label = event.type === 'miss' ? labelSprite('mancata', '#ffa94d') : labelSprite('+1', BALL_COLORS.stop.css);
      label.position.set(a.x, a.y + 0.22, a.z);
      addEffect(label, 'label', 0.8, t);
    }
  }

  const panel = createPanel({ width: 2.2, height: 1.0 });
  panel.mesh.position.set(0, 2.5, -3.2);
  panel.mesh.lookAt(0, 1.6, 0);
  scene.add(panel.mesh);

  const audio = createStopAudio();
  let series = createStopSeries({ settings, body });
  let saveStatus = '';
  let lastHudKey = '';
  let message = '';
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

    const grip = renderer.xr.getControllerGrip(i);
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.11, 12), handCoreMaterial);
    handle.rotation.x = Math.PI / 2 - 0.5;
    handle.position.set(0, -0.02, 0.03);
    const zone = new THREE.Mesh(new THREE.SphereGeometry(HAND_RADIUS_M, 20, 14), handMaterial);
    grip.add(handle, zone);
    rig.add(grip);
    grips.push(grip);
  }

  function haptic(hand, intensity = 0.6, ms = 60) {
    const index = grips.findIndex(g => g.userData.hand && g.userData.hand === hand);
    try { controllers[index >= 0 ? index : 0]?.userData.source?.gamepad?.hapticActuators?.[0]?.pulse?.(intensity, ms); } catch (_) {}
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
    series = createStopSeries({ settings, body });
    layoutBody();
    series.start(now());
    audio.start();
    lastHudKey = '';
  }

  function handleInterrupt() {
    const result = series.interrupt(now());
    if (!result) return;
    if (result.type === 'completed') onCompleted(result);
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
    logEvent(`serie chiusa: ${result.session.summary.score} punti, ${result.session.trials.length} palle`);
    Promise.resolve(onSeriesComplete?.(result.session))
      .then(outcome => {
        saveStatus = outcome?.saved ? 'Sessione salvata ✓' : 'Salvataggio non riuscito: sessione in coda, verrà ritentata';
      })
      .catch(() => { saveStatus = 'Salvataggio non riuscito'; })
      .finally(() => { lastHudKey = ''; });
  }

  function handleEvents(events, t) {
    for (const event of events) {
      if (event.type === 'hit') {
        audio.hit();
        haptic(event.trial.hand, 0.5, 50);
        ballFeedback(event, t);
      } else if (event.type === 'held') {
        audio.held();
        ballFeedback(event, t);
      } else if (event.type === 'wrong') {
        audio.wrong();
        haptic(event.trial.hand, 1, 140);
        ballFeedback(event, t);
      } else if (event.type === 'miss') {
        audio.miss();
        ballFeedback(event, t);
      }
    }
  }

  // --- HUD --------------------------------------------------------------------------
  function livesText() {
    const total = settings.lives;
    return `${'●'.repeat(series.lives)}${'○'.repeat(Math.max(0, total - series.lives))}`;
  }

  function panelLines(state) {
    const vr = renderer.xr.isPresenting;
    const note = message ? [{ text: message, size: 0.68, color: '#ffb36b', weight: 700 }] : [];
    if (state === 'idle') {
      return [
        { text: 'Contrordine', size: 1.3, weight: 800 },
        { text: 'Tocca le palle blu', size: 0.8, color: BALL_COLORS.go.css, weight: 700 },
        { text: 'se in volo diventano arancioni, lasciale passare', size: 0.66, color: BALL_COLORS.stop.css, weight: 700 },
        ...note,
        vr
          ? { text: 'Braccia tese in avanti, all’altezza delle spalle: grilletto', size: 0.76, color: ACCENT, weight: 700 }
          : { text: 'Invio o clic: inizia · clic sulle palle blu quando sono vicine', size: 0.66, color: ACCENT, weight: 700 },
      ];
    }
    if (state === 'summary') {
      const s = series.summary;
      return [
        { text: s.interrupted ? 'Serie interrotta' : 'Serie conclusa', size: 0.95, weight: 700 },
        { text: `${s.score} punti · livello ${s.levelReached}`, size: 1.15, weight: 800 },
        { text: `Arancioni evitate ${s.stopSuccessPct ?? '—'}% · preavviso critico ${s.criticalLeadMs ?? '—'} ms`, size: 0.6, color: MUTED },
        { text: `Blu mancate ${s.misses} · ${s.trialCount} palle in ${Math.round(s.durationS)} s`, size: 0.6, color: MUTED },
        { text: saveStatus, size: 0.64, color: saveStatus.includes('✓') ? '#3ddc84' : '#ffb36b' },
        { text: vr ? 'Grilletto: nuova serie (ricalibra) · Grip: esci' : 'Invio o clic: nuova serie', size: 0.68, color: ACCENT, weight: 700 },
      ];
    }
    return [
      { text: state === 'ready' ? 'Pronti…' : `${series.score} ${series.score === 1 ? 'punto' : 'punti'}`, size: 1.25, weight: 800 },
      { text: settings.lives > 5 ? `${series.lives} vite` : livesText(), size: 0.9, color: '#3ddc84', weight: 700 },
      { text: `Livello ${series.level}`, size: 0.66, color: MUTED },
      { text: vr ? 'Grip tenuto premuto: interrompi' : 'Esc: interrompi', size: 0.55, color: '#9fb1c9' },
      ...note,
    ];
  }

  function updateHud(state) {
    const key = `${state}|${series.score}|${series.lives}|${series.level}|${saveStatus}|${message}|${renderer.xr.isPresenting}`;
    if (key === lastHudKey) return;
    lastHudKey = key;
    panel.draw(panelLines(state));
  }

  // --- Anteprima desktop ---------------------------------------------------------
  function resetDesktopCamera() {
    camera.position.set(0, EYE_HEIGHT_DESKTOP, 0.45);
    camera.rotation.set(-0.12, 0, 0, 'YXZ');
  }
  resetDesktopCamera();

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  function onPointerDown(event) {
    if (renderer.xr.isPresenting) return;
    audio.unlock();
    if (series.state === 'idle' || series.state === 'summary') {
      handleTrigger();
      return;
    }
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects([...ballMeshes.values()], false);
    if (!hits.length) return;
    const result = series.clickBall(now(), hits[0].object.userData.ballId);
    if (result) {
      handleEvents(result.events, now());
      if (result.completed) onCompleted(result.completed);
    }
  }
  function onKeyDown(event) {
    if (renderer.xr.isPresenting) return;
    if (event.target?.closest?.('input, select, textarea')) return;
    if (event.code === 'Enter') {
      audio.unlock();
      handleTrigger();
    } else if (event.code === 'Escape') {
      handleInterrupt();
    }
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
    const frame = series.update(t, handPositions());
    handleEvents(frame.events, t);
    if (frame.completed) onCompleted(frame.completed);

    const state = series.state;
    syncBalls(frame.balls, t);
    portal.rotation.z += 0.004;

    updateHud(state);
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
      drill: 'neuro_stop',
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
    series = createStopSeries({ settings, body });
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
    series = createStopSeries({ settings, body });
    saveStatus = '';
    message = '';
    lastHudKey = '';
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
