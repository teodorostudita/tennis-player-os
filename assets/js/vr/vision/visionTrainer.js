// VR Lab · Vista — scena, controller, anteprima desktop e ciclo della serie, comuni
// agli esercizi visivi (Tracce, Colpo d'occhio, Due occhi).
//
// Ogni esercizio passa un `game`:
//   drillKey, foveation, resolutionScale
//   pointingStates              stati in cui la vista riceve i raggi dei controller
//   hidePointer                 non disegnare il raggio
//   vrOnly                      le serie dell'anteprima desktop non si salvano
//   panelRise                   altezza del pannello sopra gli occhi durante la serie (m)
//   canStart(settings)          '' oppure il motivo per cui non si può iniziare
//   createSeries(settings)      logica pura: start, update, interrupt, state, summary
//   createView(ctx)             { sync(frame), onEvent(event), trigger(ray),
//                                 direction(key), panel(state, vr) }
//
// In VR il primo grilletto, guardando dritto davanti a sé, fissa la direzione
// frontale e l'altezza degli occhi. Non serve toccare niente: si usa la vista.
import * as THREE from 'three';
import { createPanel } from '../hud.js?v=1.3.37';
import { calibrateBody } from '../neuro/targetEngine.js?v=1.3.37';

const EYE_HEIGHT_DESKTOP = 1.7;
const INTERRUPT_HOLD_S = 0.5;
export const ACCENT = '#ffe14d';
export const MUTED = '#c9d6ea';
const STICK_ON = 0.65;
const STICK_OFF = 0.3;

export async function isImmersiveVrSupported() {
  try {
    return Boolean(navigator.xr && await navigator.xr.isSessionSupported('immersive-vr'));
  } catch (_) {
    return false;
  }
}

function createAudio() {
  let ctx = null;
  function beep(freq, seconds = 0.12, level = 0.14, delay = 0) {
    if (ctx?.state !== 'running') return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const t = ctx.currentTime + delay;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(level, t + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + seconds + 0.02);
  }
  return {
    unlock() {
      try {
        ctx ||= new AudioContext();
        if (ctx.state === 'suspended') void ctx.resume();
      } catch (_) {}
    },
    beep,
    ok() { beep(784, 0.1); beep(1047, 0.16, 0.14, 0.09); },
    wrong() { beep(196, 0.22, 0.18); },
    done() { beep(784, 0.14); beep(1047, 0.25, 0.14, 0.14); },
    close() { try { void ctx?.close(); } catch (_) {} },
  };
}

function buildArena(scene) {
  scene.background = new THREE.Color(0x06121c);
  scene.fog = new THREE.Fog(0x06121c, 9, 24);
  scene.add(new THREE.HemisphereLight(0xe6f6ff, 0x24404e, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.3);
  sun.position.set(1, 4, 3);
  scene.add(sun);
  scene.add(new THREE.Mesh(
    new THREE.CircleGeometry(20, 48).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: 0x0b2230, roughness: 0.95 }),
  ));
  const grid = new THREE.GridHelper(40, 40, 0x1d5566, 0x123844);
  grid.position.y = 0.003;
  scene.add(grid);
}

export function createVisionTrainer(game, { host, settings, onSeriesComplete, onEnd, onDiagnostics }) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(host.clientWidth, host.clientHeight);
  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType('local-floor');
  renderer.xr.setFoveation(game.foveation ?? 0);
  renderer.xr.setFramebufferScaleFactor(game.resolutionScale ?? 1);
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  buildArena(scene);
  const camera = new THREE.PerspectiveCamera(60, host.clientWidth / host.clientHeight, 0.05, 60);
  // I livelli 1 e 2 sono di un occhio solo (vedi duoGame.js): lo schermo li mostra
  // entrambi, nel visore restano separati.
  function showBothEyes(both) {
    for (const layer of [1, 2]) {
      if (both) camera.layers.enable(layer);
      else camera.layers.disable(layer);
    }
  }
  showBothEyes(true);
  const rig = new THREE.Group();
  rig.add(camera);
  scene.add(rig);

  const audio = createAudio();
  const panel = createPanel({ width: 2.0, height: 0.95 });
  scene.add(panel.mesh);

  let series = game.createSeries(settings);
  let eyeY = EYE_HEIGHT_DESKTOP;
  let saveStatus = '';
  let message = '';
  let lastHudKey = '';

  const now = () => performance.now() / 1000;
  let immersive = false;
  const inSeries = () => !['idle', 'summary', 'blocked'].includes(series.state);

  const view = game.createView({
    scene,
    audio,
    get series() { return series; },
    get eyeY() { return eyeY; },
    // Posizione attuale degli occhi (il centro tra le due lenti in VR).
    eye: target => camera.getWorldPosition(target),
  });

  // --- Controller ---------------------------------------------------------------------
  const controllers = [];
  let activeController = null; // l'ultimo che ha premuto il grilletto: è il primo raggio
  const tmpMatrix = new THREE.Matrix4();
  function rayOf(object) {
    const ray = new THREE.Ray();
    ray.origin.setFromMatrixPosition(object.matrixWorld);
    ray.direction.set(0, 0, -1).applyMatrix4(tmpMatrix.extractRotation(object.matrixWorld)).normalize();
    return ray;
  }
  for (let i = 0; i < 2; i += 1) {
    const controller = renderer.xr.getController(i);
    const data = controller.userData;
    controller.addEventListener('connected', event => { data.source = event.data || null; });
    controller.addEventListener('disconnected', () => {
      data.source = null;
      data.squeezeSince = null;
    });
    controller.addEventListener('selectstart', () => {
      activeController = controller;
      audio.unlock();
      if (inSeries()) {
        if (view.trigger?.(rayOf(controller))) haptic(controller, 0.4, 30);
      } else {
        startSeries();
      }
    });
    controller.addEventListener('squeezestart', () => {
      if (inSeries()) data.squeezeSince = now();
      else renderer.xr.getSession()?.end();
    });
    controller.addEventListener('squeezeend', () => { data.squeezeSince = null; });
    const pointer = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, -0.05), new THREE.Vector3(0, 0, -6)]),
      new THREE.LineBasicMaterial({ color: 0xffe14d, transparent: true, opacity: 0.7 }),
    );
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.025, 14, 10), new THREE.MeshStandardMaterial({ color: 0x9fd8ff, emissive: 0x2a5878 }));
    controller.add(pointer, knob);
    data.pointer = pointer;
    rig.add(controller);
    controllers.push(controller);
  }

  function haptic(controller, intensity, ms) {
    try { controller.userData.source?.gamepad?.hapticActuators?.[0]?.pulse?.(intensity, ms); } catch (_) {}
  }

  // Levetta: una direzione per spinta, poi deve tornare al centro.
  function readSticks() {
    for (const { userData } of controllers) {
      const axes = userData.source?.gamepad?.axes;
      if (!axes) continue;
      const x = axes[2] ?? axes[0] ?? 0;
      const y = axes[3] ?? axes[1] ?? 0;
      const size = Math.max(Math.abs(x), Math.abs(y));
      if (size < STICK_OFF) userData.stickUsed = false;
      if (size < STICK_ON || userData.stickUsed) continue;
      userData.stickUsed = true;
      view.direction?.(Math.abs(x) > Math.abs(y) ? (x > 0 ? 'right' : 'left') : (y > 0 ? 'down' : 'up'));
    }
  }

  function checkGripHold() {
    for (const { userData } of controllers) {
      if (userData.squeezeSince != null && now() - userData.squeezeSince >= INTERRUPT_HOLD_S) {
        userData.squeezeSince = null;
        interruptSeries();
      }
    }
  }

  // --- Serie ----------------------------------------------------------------------------
  const head = new THREE.Vector3();
  const gaze = new THREE.Vector3();
  function calibrate() {
    rig.position.set(0, 0, 0);
    rig.rotation.set(0, 0, 0);
    rig.updateMatrixWorld(true);
    camera.getWorldPosition(head);
    camera.getWorldDirection(gaze);
    const result = calibrateBody({ head: { x: head.x, y: head.y, z: head.z }, hands: [], gaze: { x: gaze.x, z: gaze.z } });
    if (!result.ok) {
      message = 'Guarda dritto davanti a te e premi di nuovo il grilletto.';
      return false;
    }
    rig.rotation.set(0, result.frame.yaw, 0);
    rig.position.set(result.frame.offset.x, 0, result.frame.offset.z);
    rig.updateMatrixWorld(true);
    eyeY = head.y;
    message = '';
    return true;
  }

  function startSeries() {
    lastHudKey = '';
    const obstacle = game.canStart?.(settings);
    if (obstacle) {
      message = obstacle;
      return;
    }
    if (renderer.xr.isPresenting && !calibrate()) return;
    message = '';
    saveStatus = '';
    series = game.createSeries(settings);
    series.start(now());
  }

  function interruptSeries() {
    const result = series.interrupt();
    lastHudKey = '';
    if (result?.type === 'completed') onCompleted(result);
  }

  function onCompleted(result) {
    if (game.vrOnly && !immersive) {
      saveStatus = 'Anteprima su schermo: serie non salvata';
      return;
    }
    saveStatus = 'Salvataggio in corso…';
    logEvent(`serie chiusa: ${result.session.trials.length} prove`);
    Promise.resolve(onSeriesComplete?.(result.session))
      .then(outcome => {
        saveStatus = outcome?.saved ? 'Sessione salvata ✓'
          : outcome?.queued ? 'Salvataggio non riuscito: sessione in coda, verrà ritentata' : 'Salvataggio non riuscito';
      })
      .catch(() => { saveStatus = 'Salvataggio non riuscito'; })
      .finally(() => { lastHudKey = ''; });
  }

  // --- Pannello: davanti agli occhi fuori dalla serie, in alto durante la serie ------------
  function updateHud() {
    const vr = renderer.xr.isPresenting;
    const active = inSeries();
    if (active) panel.mesh.position.set(0, eyeY + (game.panelRise ?? 2.1), -5.6);
    else panel.mesh.position.set(0, eyeY, -2.9);
    panel.mesh.lookAt(0, eyeY, 0);
    const lines = [...view.panel(series.state, vr)];
    if (message) lines.push({ text: message, size: 0.66, color: '#ffb36b', weight: 700 });
    if (series.state === 'summary') {
      lines.push(
        { text: saveStatus, size: 0.6, color: saveStatus.includes('✓') ? '#3ddc84' : '#ffb36b' },
        { text: vr ? 'Grilletto: nuova serie · Grip: esci' : 'Invio: nuova serie', size: 0.64, color: ACCENT, weight: 700 },
      );
    } else if (active) {
      lines.push({ text: vr ? 'Grip tenuto premuto: interrompi' : 'Esc: interrompi', size: 0.6, color: '#9fb1c9' });
    } else {
      lines.push({ text: vr ? 'Guarda dritto davanti a te e premi il grilletto' : 'Invio: inizia', size: 0.7, color: ACCENT, weight: 700 });
    }
    const key = JSON.stringify(lines);
    if (key === lastHudKey) return;
    lastHudKey = key;
    panel.draw(lines);
  }

  // --- Anteprima desktop -------------------------------------------------------------------
  function resetDesktopCamera() {
    camera.position.set(0, EYE_HEIGHT_DESKTOP, 0);
    camera.rotation.set(0, 0, 0);
  }
  resetDesktopCamera();

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2(9, 9);
  function movePointer(event) {
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
  }
  function mouseRay() {
    raycaster.setFromCamera(pointer, camera);
    return raycaster.ray.clone();
  }
  function onPointerDown(event) {
    if (renderer.xr.isPresenting || event.button !== 0) return;
    audio.unlock();
    movePointer(event);
    if (inSeries()) view.trigger?.(mouseRay());
    else startSeries();
  }
  const ARROWS = { ArrowRight: 'right', ArrowLeft: 'left', ArrowUp: 'up', ArrowDown: 'down' };
  function onKeyDown(event) {
    if (renderer.xr.isPresenting || event.repeat || event.target?.closest?.('input, select, textarea, button, a')) return;
    if (event.code === 'Enter' && !inSeries()) {
      audio.unlock();
      startSeries();
    } else if (event.code === 'Escape') {
      interruptSeries();
    } else if (ARROWS[event.code] && inSeries() && view.direction) {
      event.preventDefault();
      view.direction(ARROWS[event.code]);
    }
  }
  function onResize() {
    if (renderer.xr.isPresenting) return;
    camera.aspect = host.clientWidth / host.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(host.clientWidth, host.clientHeight);
  }
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('resize', onResize);
  renderer.domElement.addEventListener('pointerdown', onPointerDown);
  renderer.domElement.addEventListener('pointermove', movePointer);

  // --- Diagnostica ----------------------------------------------------------------------------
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

  // --- Loop --------------------------------------------------------------------------------------
  function drawFrame() {
    const vr = renderer.xr.isPresenting;
    rig.updateMatrixWorld(true);
    if (vr) {
      checkGripHold();
      readSticks();
    }
    const frame = series.update(now());
    for (const event of frame.events) {
      if (event.type === 'completed') audio.done();
      if (event.type === 'wrong') controllers.forEach(c => haptic(c, 0.6, 90));
      view.onEvent?.(event);
    }
    if (frame.completed) onCompleted(frame.completed);
    const pointing = Boolean(game.pointingStates?.includes(frame.state));
    for (const { userData } of controllers) userData.pointer.visible = pointing && !game.hidePointer;
    const rays = !pointing ? [] : vr ? controllers.filter(c => c.userData.source)
      .sort((a, b) => (b === activeController) - (a === activeController)).map(rayOf) : [mouseRay()];
    view.sync(frame, rays);
    updateHud();
    renderer.render(scene, camera);
  }

  renderer.setAnimationLoop(() => {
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
        console.error('VR frame error:', error);
      }
      try { renderer.render(scene, camera); } catch (_) {}
    }
  });

  function reset() {
    series = game.createSeries(settings);
    saveStatus = '';
    message = '';
    lastHudKey = '';
  }

  async function enterVR() {
    audio.unlock();
    const clickAt = now();
    const session = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'bounded-floor'] });
    Object.assign(diagnostics, {
      id: crypto.randomUUID(),
      drill: game.drillKey,
      sessionStart: now(), frames: 0, xrFrames: 0, errors: [], events: [], xrFramesPerSecond: [],
      requestSessionMs: Math.round((now() - clickAt) * 1000),
      settings: structuredClone(settings),
    });
    delete diagnostics.durationS;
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
      interruptSeries();
      immersive = false;
      showBothEyes(true);
      emitDiagnostics();
      diagnostics.durationS = Math.round((now() - diagnostics.sessionStart) * 10) / 10;
      rig.position.set(0, 0, 0);
      rig.rotation.set(0, 0, 0);
      eyeY = EYE_HEIGHT_DESKTOP;
      resetDesktopCamera();
      onResize();
      onEnd?.({ summary: series.summary, diagnostics: structuredClone(diagnostics) });
    });
    reset();
    immersive = true;
    showBothEyes(false);
    try {
      await renderer.xr.setSession(session);
      logEvent('setSession completato');
    } catch (error) {
      immersive = false;
      showBothEyes(true);
      logEvent(`setSession fallito: ${error?.message || error}`);
      emitDiagnostics();
      throw error;
    }
    emitDiagnostics();
  }

  return {
    enterVR,
    // Cambiare le impostazioni scarta la serie in corso senza salvarla.
    configure(next) {
      Object.assign(settings, next || {});
      reset();
    },
    dispose() {
      renderer.setAnimationLoop(null);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onResize);
      audio.close();
      renderer.dispose();
      renderer.domElement.remove();
    },
    logEvent: text => { logEvent(text); emitDiagnostics(); },
    get series() { return series; },
    get camera() { return camera; },
  };
}
