// VR Lab · Retino — rendering, controller, suoni e anteprima desktop.
//
// In VR il primo grilletto, con le braccia tese in avanti, calibra il corpo
// (come gli altri esercizi neuro). Poi le lucciole scappano una alla volta dalla
// gabbia: si prendono con il retino (ovale azzurro in mano). Tenendo premuto il
// grilletto il retino si allontana dalla mano lungo la direzione del controller,
// rilasciandolo torna vicino. Nell'anteprima desktop si clicca sulla lucciola.
import * as THREE from 'three';
import { createPanel } from '../hud.js?v=1.3.26';
import { calibrateBody, defaultBody } from './targetEngine.js?v=1.3.26';
import {
  CAGE_RADIUS_M,
  NET_BASE_M,
  NET_RADIUS_M,
  cageCenter,
  createFireflySeries,
  nextExtension,
} from './fireflyDrill.js?v=1.3.26';

const EYE_HEIGHT_DESKTOP = 1.7;
const INTERRUPT_HOLD_S = 0.5;
const ACCENT = '#ffe14d';
const MUTED = '#c9d6ea';
const NET_COLOR = 0x35e6ff;
const FIREFLY_COLOR = 0xff3b2f;
const TRAIL_EVERY_S = 0.05;
const TRAIL_LIFE_S = 0.9;

function createFireflyAudio() {
  let ctx = null;
  function unlock() {
    try {
      ctx ??= new (window.AudioContext || window.webkitAudioContext)();
      if (ctx.state === 'suspended') void ctx.resume();
    } catch (_) { ctx = null; }
  }
  function beep(freq, seconds, level = 0.2, type = 'sine', delay = 0) {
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
    escape: () => beep(1400, 0.05, 0.06, 'triangle'),
    caught: points => { beep(500 + 60 * points, 0.08, 0.2); beep(750 + 60 * points, 0.1, 0.16, 'sine', 0.07); },
    lost: () => beep(200, 0.25, 0.18, 'triangle'),
    start: () => { beep(660, 0.12, 0.16); beep(990, 0.16, 0.16, 'sine', 0.12); },
  };
}

function labelSprite(text, color) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.font = '800 80px system-ui, -apple-system, "Segoe UI", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(text, 128, 64, 240);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false }));
  sprite.scale.set(0.3, 0.15, 1);
  sprite.renderOrder = 12;
  return sprite;
}

// Alone morbido (canvas → texture) per lucciole e luci.
function glowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.3, 'rgba(255,255,255,0.55)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function createFireflyTrainer({ host, settings, onSeriesComplete, onEnd, onDiagnostics }) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(host.clientWidth, host.clientHeight);
  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType('local-floor');
  renderer.xr.setFoveation(1);
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x07101c);
  scene.fog = new THREE.Fog(0x07101c, 7, 20);
  scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x1a2333, 0.9));
  const sun = new THREE.DirectionalLight(0xffffff, 0.7);
  sun.position.set(1, 3, 2);
  scene.add(sun);

  const camera = new THREE.PerspectiveCamera(70, host.clientWidth / host.clientHeight, 0.05, 60);
  const rig = new THREE.Group();
  rig.add(camera);
  scene.add(rig);

  // Prato scuro con griglia e qualche lanterna lontana (solo atmosfera).
  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(12, 64).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: 0x0d2230, roughness: 0.95 }),
  );
  const grid = new THREE.GridHelper(24, 48, 0x1b4256, 0x132f40);
  grid.position.y = 0.002;
  scene.add(floor, grid);
  const glow = glowTexture();
  for (let i = 0; i < 9; i += 1) {
    const a = -1.4 + (2.8 * i) / 8;
    const lamp = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xffd23f, transparent: true, depthWrite: false }));
    lamp.position.set(Math.sin(a) * 4.5, 0.6 + (i % 3) * 0.7, -Math.cos(a) * 4.5);
    lamp.scale.setScalar(0.35);
    scene.add(lamp);
  }

  // --- Gabbia --------------------------------------------------------------------
  let body = defaultBody(EYE_HEIGHT_DESKTOP);
  const cage = new THREE.Group();
  const cageGeometry = new THREE.IcosahedronGeometry(CAGE_RADIUS_M, 1);
  cage.add(
    new THREE.LineSegments(new THREE.EdgesGeometry(cageGeometry), new THREE.LineBasicMaterial({ color: 0xc9d6ea })),
    new THREE.Mesh(cageGeometry, new THREE.MeshStandardMaterial({ color: 0x0c1a24, transparent: true, opacity: 0.35, roughness: 0.6, depthWrite: false })),
  );
  // Lucciole a riposo dentro la gabbia: punti gialli che oscillano.
  const resting = [];
  for (let i = 0; i < 9; i += 1) {
    const dot = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xffe14d, transparent: true, depthWrite: false }));
    dot.scale.setScalar(0.05);
    dot.userData.phase = Math.random() * Math.PI * 2;
    dot.userData.base = new THREE.Vector3().randomDirection().multiplyScalar(CAGE_RADIUS_M * 0.6 * Math.random());
    cage.add(dot);
    resting.push(dot);
  }
  scene.add(cage);

  function layoutBody() {
    const c = cageCenter(body);
    cage.position.set(c.x, c.y, c.z);
  }

  // --- Lucciola in volo e scia ------------------------------------------------------
  const fireflyGroup = new THREE.Group();
  const fireflyCore = new THREE.Mesh(
    new THREE.SphereGeometry(0.028, 16, 12),
    new THREE.MeshBasicMaterial({ color: FIREFLY_COLOR }),
  );
  const fireflyHalo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xff6a3d, transparent: true, depthWrite: false }));
  fireflyHalo.scale.setScalar(0.2);
  // Zona di clic più grande per l'anteprima desktop.
  const fireflyHit = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6), new THREE.MeshBasicMaterial({ visible: false }));
  fireflyGroup.add(fireflyCore, fireflyHalo, fireflyHit);
  fireflyGroup.visible = false;
  scene.add(fireflyGroup);

  const trailGeometry = new THREE.SphereGeometry(0.008, 6, 4);
  const trail = [];
  let lastTrailAt = 0;
  function addTrail(position, t) {
    const dot = new THREE.Mesh(trailGeometry, new THREE.MeshBasicMaterial({ color: 0xffd23f, transparent: true }));
    dot.position.copy(position);
    dot.userData.bornAt = t;
    scene.add(dot);
    trail.push(dot);
  }

  const effects = [];
  function addEffect(object, kind, duration, t) {
    scene.add(object);
    effects.push({ object, kind, duration, until: t + duration });
  }

  function syncFirefly(state, t) {
    const visible = Boolean(state);
    fireflyGroup.visible = visible;
    if (visible) {
      fireflyGroup.position.set(state.position.x, state.position.y, state.position.z);
      fireflyGroup.userData.fireflyId = state.id;
      fireflyHit.userData.fireflyId = state.id;
      fireflyHalo.scale.setScalar(0.16 + 0.05 * Math.sin(t * 18));
      if (t - lastTrailAt >= TRAIL_EVERY_S) {
        lastTrailAt = t;
        addTrail(fireflyGroup.position, t);
      }
    }
    for (let i = trail.length - 1; i >= 0; i -= 1) {
      const dot = trail[i];
      const k = (t - dot.userData.bornAt) / TRAIL_LIFE_S;
      if (k >= 1) {
        scene.remove(dot);
        dot.material.dispose();
        trail.splice(i, 1);
      } else {
        dot.material.opacity = 1 - k;
      }
    }
    for (let i = effects.length - 1; i >= 0; i -= 1) {
      const fx = effects[i];
      const k = 1 - (fx.until - t) / fx.duration;
      if (k >= 1) {
        scene.remove(fx.object);
        fx.object.material?.map?.dispose?.();
        fx.object.material?.dispose?.();
        effects.splice(i, 1);
        continue;
      }
      if (fx.kind === 'label') {
        fx.object.position.y += 0.004;
        fx.object.material.opacity = 1 - k * k;
      } else if (fx.kind === 'burst') {
        fx.object.scale.setScalar(0.1 + 0.6 * k);
        fx.object.material.opacity = 1 - k;
      }
    }
    for (const dot of resting) {
      const w = t * 2 + dot.userData.phase;
      dot.position.copy(dot.userData.base).add(new THREE.Vector3(Math.sin(w) * 0.03, Math.cos(w * 1.3) * 0.03, Math.sin(w * 0.7) * 0.03));
    }
  }

  function fireflyFeedback(event, t) {
    const p = event.trial.position;
    const position = new THREE.Vector3(p.x, p.y, p.z);
    if (event.type === 'caught') {
      const burst = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xffe14d, transparent: true, depthWrite: false }));
      burst.position.copy(position);
      addEffect(burst, 'burst', 0.35, t);
      const label = labelSprite(String(event.trial.points), '#ffe14d');
      label.position.copy(position).add(new THREE.Vector3(0.1, 0.12, 0));
      addEffect(label, 'label', 0.9, t);
    } else if (event.type === 'lost') {
      const label = labelSprite('persa', '#ff8a6b');
      label.position.copy(position).add(new THREE.Vector3(0, 0.12, 0));
      addEffect(label, 'label', 0.9, t);
    }
  }

  const panel = createPanel({ width: 2.2, height: 1.0 });
  panel.mesh.position.set(0, 2.7, -3.6);
  panel.mesh.lookAt(0, 1.6, 0);
  // Le lucciole volano anche in alto: il pannello non deve coprirle.
  panel.mesh.material.depthTest = true;
  panel.mesh.renderOrder = 0;
  scene.add(panel.mesh);

  const audio = createFireflyAudio();
  let series = createFireflySeries({ settings, body });
  let saveStatus = '';
  let lastHudKey = '';
  let message = '';
  let remainingS = 0;
  layoutBody();

  // --- Controller e retini -----------------------------------------------------------
  // Il retino è figlio del controller (spazio del raggio di puntamento): si
  // allunga lungo −z, cioè nella direzione in cui punta il controller.
  const controllers = [];
  const netMaterial = new THREE.MeshBasicMaterial({ color: NET_COLOR, transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false });
  const rimMaterial = new THREE.MeshBasicMaterial({ color: NET_COLOR, side: THREE.DoubleSide });
  const handleMaterial = new THREE.MeshBasicMaterial({ color: NET_COLOR, transparent: true, opacity: 0.6 });
  for (let i = 0; i < 2; i += 1) {
    const controller = renderer.xr.getController(i);
    controller.userData.extension = 0;
    controller.userData.pressed = false;
    controller.addEventListener('connected', event => {
      controller.userData.hand = event.data?.handedness || '';
      controller.userData.source = event.data || null;
    });
    controller.addEventListener('disconnected', () => { controller.userData.source = null; });
    controller.addEventListener('selectstart', () => {
      audio.unlock();
      if (series.state === 'idle' || series.state === 'summary') {
        handleTrigger();
        return;
      }
      controller.userData.pressed = true;
    });
    controller.addEventListener('selectend', () => { controller.userData.pressed = false; });
    controller.addEventListener('squeezestart', () => {
      if (series.state === 'summary' || series.state === 'idle') {
        renderer.xr.getSession()?.end();
        return;
      }
      controller.userData.squeezeSince = now();
    });
    controller.addEventListener('squeezeend', () => { controller.userData.squeezeSince = null; });

    // Ovale verticale che contiene la direzione di puntamento (come una racchetta).
    const net = new THREE.Group();
    const face = new THREE.Mesh(new THREE.CircleGeometry(1, 40), netMaterial);
    const rim = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 40), rimMaterial);
    for (const part of [face, rim]) {
      part.scale.set(NET_RADIUS_M * 0.75, NET_RADIUS_M * 1.1, 1);
      part.rotation.y = Math.PI / 2;
      net.add(part);
    }
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 1, 8).rotateX(Math.PI / 2), handleMaterial);
    controller.add(net, handle);
    controller.userData.net = net;
    controller.userData.handle = handle;
    rig.add(controller);
    controllers.push(controller);
  }

  function layoutNets(dt) {
    for (const controller of controllers) {
      const active = series.state === 'play' || series.state === 'ready';
      controller.userData.extension = nextExtension(controller.userData.extension, active && controller.userData.pressed, dt);
      const distance = NET_BASE_M + controller.userData.extension;
      controller.userData.net.position.set(0, 0, -distance);
      // Manico dalla mano al retino.
      controller.userData.handle.scale.set(1, 1, distance);
      controller.userData.handle.position.set(0, 0, -distance / 2);
    }
  }

  function haptic(hand, intensity = 0.6, ms = 60) {
    const index = controllers.findIndex(c => c.userData.hand && c.userData.hand === hand);
    try { controllers[index >= 0 ? index : 0]?.userData.source?.gamepad?.hapticActuators?.[0]?.pulse?.(intensity, ms); } catch (_) {}
  }

  const tmp = new THREE.Vector3();
  function headPosition() {
    camera.getWorldPosition(tmp);
    return { x: tmp.x, y: tmp.y, z: tmp.z };
  }
  function handPositions() {
    if (!renderer.xr.isPresenting) return [];
    return controllers
      .map((controller, id) => {
        if (!controller.userData.source) return null;
        controller.getWorldPosition(tmp);
        return { id, hand: controller.userData.hand || '', x: tmp.x, y: tmp.y, z: tmp.z };
      })
      .filter(Boolean);
  }
  function netPositions() {
    if (!renderer.xr.isPresenting) return [];
    return controllers
      .map((controller, id) => {
        if (!controller.userData.source) return null;
        controller.userData.net.getWorldPosition(tmp);
        return { id, hand: controller.userData.hand || '', x: tmp.x, y: tmp.y, z: tmp.z, extension: controller.userData.extension };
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
    series = createFireflySeries({ settings, body });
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
    logEvent(`serie chiusa: ${result.session.summary.score} punti, ${result.session.summary.caught} lucciole`);
    Promise.resolve(onSeriesComplete?.(result.session))
      .then(outcome => {
        saveStatus = outcome?.saved ? 'Sessione salvata ✓' : 'Salvataggio non riuscito: sessione in coda, verrà ritentata';
      })
      .catch(() => { saveStatus = 'Salvataggio non riuscito'; })
      .finally(() => { lastHudKey = ''; });
  }

  function handleEvents(events, t) {
    for (const event of events) {
      if (event.type === 'escape') {
        audio.escape();
      } else if (event.type === 'caught') {
        audio.caught(event.trial.points);
        haptic(event.trial.hand, 0.6, 60);
        fireflyFeedback(event, t);
      } else if (event.type === 'lost') {
        audio.lost();
        fireflyFeedback(event, t);
      }
    }
  }

  // --- HUD --------------------------------------------------------------------------
  function formatClock(seconds) {
    const s = Math.ceil(seconds);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  function panelLines(state) {
    const vr = renderer.xr.isPresenting;
    const note = message ? [{ text: message, size: 0.68, color: '#ffb36b', weight: 700 }] : [];
    if (state === 'idle') {
      return [
        { text: 'Retino', size: 1.3, weight: 800 },
        { text: 'Prendi le lucciole che scappano dalla gabbia', size: 0.74, color: MUTED },
        { text: 'grilletto premuto: il retino si allontana · rilasciato: torna vicino', size: 0.6, color: '#7fe9ff', weight: 700 },
        ...note,
        vr
          ? { text: 'Braccia tese in avanti, all’altezza delle spalle: grilletto', size: 0.76, color: ACCENT, weight: 700 }
          : { text: 'Invio o clic: inizia · clic sulla lucciola per prenderla', size: 0.66, color: ACCENT, weight: 700 },
      ];
    }
    if (state === 'summary') {
      const s = series.summary;
      return [
        { text: s.interrupted ? 'Serie interrotta' : 'Tempo scaduto', size: 0.95, weight: 700 },
        { text: `${s.score} punti`, size: 1.2, weight: 800 },
        { text: `Lucciole prese ${s.caught} · perse ${s.lost} · media ${s.meanPoints ?? '—'} punti`, size: 0.6, color: MUTED },
        { text: `Tempo mediano ${s.medianCatchMs ?? '—'} ms · con retino lungo ${s.extendedPct ?? '—'}%`, size: 0.6, color: MUTED },
        { text: saveStatus, size: 0.64, color: saveStatus.includes('✓') ? '#3ddc84' : '#ffb36b' },
        { text: vr ? 'Grilletto: nuova serie (ricalibra) · Grip: esci' : 'Invio o clic: nuova serie', size: 0.68, color: ACCENT, weight: 700 },
      ];
    }
    return [
      { text: state === 'ready' ? 'Pronti…' : `${series.score} ${series.score === 1 ? 'punto' : 'punti'}`, size: 1.25, weight: 800 },
      { text: formatClock(remainingS), size: 0.9, color: '#7fe9ff', weight: 700 },
      { text: vr ? 'Grilletto: allunga il retino · Grip tenuto premuto: interrompi' : 'Esc: interrompi', size: 0.55, color: '#9fb1c9' },
      ...note,
    ];
  }

  function updateHud(state) {
    const key = `${state}|${series.score}|${Math.ceil(remainingS)}|${saveStatus}|${message}|${renderer.xr.isPresenting}`;
    if (key === lastHudKey) return;
    lastHudKey = key;
    panel.draw(panelLines(state));
  }

  // --- Anteprima desktop ---------------------------------------------------------
  function resetDesktopCamera() {
    camera.position.set(0, EYE_HEIGHT_DESKTOP, 0.6);
    camera.rotation.set(-0.22, 0, 0, 'YXZ');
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
    if (!fireflyGroup.visible) return;
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    if (!raycaster.intersectObject(fireflyHit, false).length) return;
    const result = series.clickFirefly(now(), fireflyHit.userData.fireflyId);
    if (result) handleEvents(result.events, now());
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
  let lastFrameAt = now();
  function drawFrame() {
    const t = now();
    const dt = Math.min(0.1, t - lastFrameAt);
    lastFrameAt = t;
    checkGripHold();
    layoutNets(dt);
    rig.updateMatrixWorld(true);
    const frame = series.update(t, netPositions());
    remainingS = frame.remainingS;
    handleEvents(frame.events, t);
    if (frame.completed) onCompleted(frame.completed);
    syncFirefly(frame.firefly, t);
    updateHud(series.state);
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
      drill: 'neuro_firefly',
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
    series = createFireflySeries({ settings, body });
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
    series = createFireflySeries({ settings, body });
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
