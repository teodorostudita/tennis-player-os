// VR Lab · Inseguimento — rendering, controller, suono e anteprima desktop.
//
// In VR il primo grilletto, con le braccia tese in avanti, calibra il corpo (come
// gli altri esercizi neuro) e fa comparire la sfera. La serie parte quando una
// mano resta dentro la sfera ferma; poi la sfera scappa e va seguita.
// Verde = dentro, rossa = fuori. Un suono continuo (HRTF) viene dalla sfera.
// Anteprima desktop: il puntatore del mouse è la mano, alla distanza della sfera.
import * as THREE from 'three';
import { createPanel } from '../hud.js?v=1.3.30';
import { calibrateBody, defaultBody } from './targetEngine.js?v=1.3.30';
import { createPursueSeries } from './pursueDrill.js?v=1.3.33';

const EYE_HEIGHT_DESKTOP = 1.7;
const INTERRUPT_HOLD_S = 0.5;
const ACCENT = '#ffe14d';
const MUTED = '#c9d6ea';
const ORB_RADIUS_M = 0.05;
const INSIDE = 0x2ee86a;
const OUTSIDE = 0xff3048;
const FEEDBACK_GAP_S = 0.12; // niente raffiche di vibrazioni sul bordo della sfera

function glowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.3, 'rgba(255,255,255,0.5)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

// Suono: listener sulla camera; la sfera emette un suono continuo posizionale.
function createAudio(camera, source) {
  const listener = new THREE.AudioListener();
  camera.add(listener);
  const ctx = listener.context;
  let hum = null;

  function beep(freq, seconds, level = 0.16, delay = 0) {
    if (ctx.state !== 'running') return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = freq;
    const t = ctx.currentTime + delay;
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(level, t + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
    osc.connect(gain).connect(listener.getInput());
    osc.start(t);
    osc.stop(t + seconds + 0.02);
  }

  function startHum() {
    if (hum || ctx.state !== 'running') return;
    const sound = new THREE.PositionalAudio(listener);
    sound.panner.panningModel = 'HRTF';
    sound.panner.distanceModel = 'inverse';
    sound.setRefDistance(0.6);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.value = 220;
    gain.gain.value = 0;
    osc.connect(gain);
    sound.setNodeSource(gain);
    source.add(sound);
    osc.start();
    hum = { sound, osc, gain };
  }
  function stopHum() {
    if (!hum) return;
    const { sound, osc, gain } = hum;
    hum = null;
    gain.gain.setTargetAtTime(0, ctx.currentTime, 0.03);
    osc.stop(ctx.currentTime + 0.2);
    setTimeout(() => {
      try { sound.disconnect(); } catch (_) {}
      source.remove(sound);
    }, 300);
  }

  return {
    unlock() {
      try { if (ctx.state === 'suspended') void ctx.resume(); } catch (_) {}
    },
    // Acuto e pieno dentro la sfera, grave e più debole fuori.
    follow(active, inside) {
      if (!active) {
        stopHum();
        return;
      }
      startHum();
      if (!hum) return;
      hum.osc.frequency.setTargetAtTime(inside ? 523 : 175, ctx.currentTime, 0.025);
      hum.gain.gain.setTargetAtTime(inside ? 0.28 : 0.2, ctx.currentTime, 0.03);
    },
    ready() { beep(660, 0.12); },
    go() { beep(660, 0.1); beep(990, 0.16, 0.16, 0.1); },
    done() { beep(784, 0.14); beep(1047, 0.25, 0.16, 0.14); },
  };
}

export function createPursueTrainer({ host, settings, onSeriesComplete, onEnd, onDiagnostics }) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(host.clientWidth, host.clientHeight);
  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType('local-floor');
  renderer.xr.setFoveation(1);
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x06121c);
  scene.fog = new THREE.Fog(0x06121c, 7, 22);
  scene.add(new THREE.HemisphereLight(0xd6f4ff, 0x0b1a24, 1.0));
  const sun = new THREE.DirectionalLight(0xffffff, 0.7);
  sun.position.set(1, 3, 2);
  scene.add(sun);

  const camera = new THREE.PerspectiveCamera(70, host.clientWidth / host.clientHeight, 0.05, 60);
  const rig = new THREE.Group();
  rig.add(camera);
  scene.add(rig);

  // Arena: pavimento con griglia, cerchio luminoso attorno all'atleta e
  // un anello di colonne lontane come riferimento di orientamento.
  {
    const floor = new THREE.Mesh(new THREE.CircleGeometry(20, 48).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x0b2230, roughness: 0.95 }));
    scene.add(floor);
    const grid = new THREE.GridHelper(40, 40, 0x1d5566, 0x123844);
    grid.position.y = 0.003;
    scene.add(grid);
    const circle = new THREE.Mesh(new THREE.RingGeometry(1.0, 1.04, 64).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x35e6ff, transparent: true, opacity: 0.55 }));
    circle.position.y = 0.006;
    scene.add(circle);
    const pillarMaterial = new THREE.MeshStandardMaterial({ color: 0x10303d, emissive: 0x35e6ff, emissiveIntensity: 0.12, roughness: 0.8 });
    const edgeMaterial = new THREE.LineBasicMaterial({ color: 0x4ff0ff, transparent: true, opacity: 0.7 });
    const pillar = new THREE.BoxGeometry(0.4, 5, 0.4);
    const pillarEdges = new THREE.EdgesGeometry(pillar);
    for (let i = 0; i < 16; i += 1) {
      const a = (i / 16) * Math.PI * 2;
      const mesh = new THREE.Mesh(pillar, pillarMaterial);
      mesh.position.set(Math.sin(a) * 9, 2.5, -Math.cos(a) * 9);
      mesh.add(new THREE.LineSegments(pillarEdges, edgeMaterial));
      scene.add(mesh);
    }
  }

  const glow = glowTexture();
  let body = defaultBody(EYE_HEIGHT_DESKTOP);

  // --- Sfera da inseguire: guscio trasparente col bordo luminoso, centro segnato -------
  const shellMaterial = new THREE.ShaderMaterial({
    uniforms: { color: { value: new THREE.Color(OUTSIDE) } },
    vertexShader: `
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        vec4 p = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vView = normalize(-p.xyz);
        gl_Position = projectionMatrix * p;
      }`,
    fragmentShader: `
      uniform vec3 color;
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        float rim = 1.0 - abs(dot(normalize(vNormal), normalize(vView)));
        gl_FragColor = vec4(color * (0.75 + 0.5 * rim), 0.16 + 0.84 * pow(rim, 1.8));
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
  });
  const target = new THREE.Group();
  const shell = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 28), shellMaterial);
  const haloMaterial = new THREE.SpriteMaterial({ map: glow, color: OUTSIDE, transparent: true, opacity: 0.35, depthWrite: false });
  const halo = new THREE.Sprite(haloMaterial);
  const core = new THREE.Mesh(new THREE.SphereGeometry(0.009, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  target.add(halo, shell, core);
  target.visible = false;
  scene.add(target);

  function paintTarget(inside) {
    const hex = inside ? INSIDE : OUTSIDE;
    shellMaterial.uniforms.color.value.setHex(hex);
    haloMaterial.color.setHex(hex);
  }

  const panel = createPanel({ width: 2.0, height: 0.85 });
  panel.mesh.position.set(0, 3.3, -4.2);
  panel.mesh.lookAt(0, 1.6, 0);
  panel.mesh.material.depthTest = true;
  panel.mesh.renderOrder = 0;
  scene.add(panel.mesh);

  const audio = createAudio(camera, target);
  let series = createPursueSeries({ settings, body });
  let saveStatus = '';
  let lastHudKey = '';
  let message = '';
  let remainingS = 0;
  let percent = 0;
  let activeHand = null;
  let lastFeedbackAt = 0;

  // --- Controller: una sfera semitrasparente per mano, col centro segnato --------------
  const controllers = [];
  function sideOf(controller, index) {
    const hand = controller.userData.hand;
    return hand === 'left' || hand === 'right' ? hand : index === 0 ? 'left' : 'right';
  }
  function makeOrb() {
    const group = new THREE.Group();
    const orb = new THREE.Mesh(
      new THREE.SphereGeometry(ORB_RADIUS_M, 20, 14),
      new THREE.MeshStandardMaterial({ color: 0x9fd8ff, emissive: 0x2a5878, roughness: 0.3, transparent: true, opacity: 0.4, depthWrite: false }),
    );
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.012, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    group.add(orb, dot);
    return group;
  }
  const mouseOrb = makeOrb();
  mouseOrb.visible = false;
  scene.add(mouseOrb);
  for (let i = 0; i < 2; i += 1) {
    const controller = renderer.xr.getController(i);
    controller.addEventListener('connected', event => {
      controller.userData.hand = event.data?.handedness || '';
      controller.userData.source = event.data || null;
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
    const orbGroup = makeOrb();
    controller.userData.orbGroup = orbGroup;
    controller.add(orbGroup);
    rig.add(controller);
    controllers.push(controller);
  }

  function haptic(id, intensity = 0.6, ms = 60) {
    try { controllers[id]?.userData.source?.gamepad?.hapticActuators?.[0]?.pulse?.(intensity, ms); } catch (_) {}
  }

  const tmp = new THREE.Vector3();
  function headPosition() {
    camera.getWorldPosition(tmp);
    return { x: tmp.x, y: tmp.y, z: tmp.z };
  }
  function handPositions() {
    if (!renderer.xr.isPresenting) return mouseHand();
    return controllers
      .map((controller, id) => {
        if (!controller.userData.source) return null;
        controller.getWorldPosition(tmp);
        return { id, hand: sideOf(controller, id), x: tmp.x, y: tmp.y, z: tmp.z };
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

  function newSeries() {
    series = createPursueSeries({ settings, body });
    percent = 0;
    activeHand = null;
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
    newSeries();
    series.start(now());
    audio.ready();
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
    logEvent(`serie chiusa: ${result.session.summary.onTargetPct}% dentro la sfera`);
    Promise.resolve(onSeriesComplete?.(result.session))
      .then(outcome => {
        saveStatus = outcome?.saved ? 'Sessione salvata ✓' : 'Salvataggio non riuscito: sessione in coda, verrà ritentata';
      })
      .catch(() => { saveStatus = 'Salvataggio non riuscito'; })
      .finally(() => { lastHudKey = ''; });
  }

  function handleEvents(events, t) {
    for (const event of events) {
      if (event.type === 'go') {
        audio.go();
        haptic(activeHand, 0.7, 80);
      } else if (event.type === 'leave' && t - lastFeedbackAt >= FEEDBACK_GAP_S) {
        lastFeedbackAt = t;
        haptic(activeHand, 0.6, 50);
      } else if (event.type === 'completed') {
        audio.done();
        haptic(activeHand, 0.8, 150);
      }
    }
  }

  function syncTarget(frame) {
    const active = frame.state === 'ready' || frame.state === 'play';
    target.visible = active;
    target.position.set(frame.target.x, frame.target.y, frame.target.z);
    shell.scale.setScalar(series.radiusM);
    halo.scale.setScalar(series.radiusM * 3.4);
    paintTarget(frame.inside);
    audio.follow(frame.state === 'play', frame.inside);
    // Durante la serie si vede solo la mano che insegue.
    controllers.forEach((controller, id) => {
      controller.userData.orbGroup.visible = frame.state !== 'play' || id === frame.handId;
    });
  }

  // --- HUD --------------------------------------------------------------------------
  function formatClock(seconds) {
    const s = Math.ceil(seconds);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  const comma = value => String(value).replace('.', ',');

  function panelLines(state) {
    const vr = renderer.xr.isPresenting;
    const note = message ? [{ text: message, size: 0.66, color: '#ffb36b', weight: 700 }] : [];
    if (state === 'idle') {
      return [
        { text: 'Inseguimento', size: 1.3, weight: 800 },
        { text: 'Resta col controller dentro la sfera che si sposta', size: 0.62, color: MUTED },
        { text: 'verde = ci sei · rossa = sei fuori', size: 0.56, color: '#7fe9ff', weight: 700 },
        ...note,
        vr
          ? { text: 'Braccia tese in avanti, all’altezza delle spalle: grilletto', size: 0.7, color: ACCENT, weight: 700 }
          : { text: 'Invio: inizia · il mouse è la mano', size: 0.62, color: ACCENT, weight: 700 },
      ];
    }
    if (state === 'summary') {
      const s = series.summary;
      return [
        { text: s.interrupted ? 'Serie interrotta' : 'Tempo scaduto', size: 0.7, weight: 700, color: MUTED },
        { text: `${comma(s.onTargetPct)}%`, size: 1.5, weight: 800 },
        { text: `Distanza media ${s.meanErrorCm == null ? '—' : comma(s.meanErrorCm)} cm · ritardo ${s.lagMs ?? '—'} ms`, size: 0.58, color: MUTED },
        { text: saveStatus, size: 0.6, color: saveStatus.includes('✓') ? '#3ddc84' : '#ffb36b' },
        { text: vr ? 'Grilletto: nuova serie (ricalibra) · Grip: esci' : 'Invio: nuova serie', size: 0.64, color: ACCENT, weight: 700 },
      ];
    }
    if (state === 'ready') {
      return [
        { text: 'Tocca la sfera', size: 1.2, weight: 800 },
        { text: 'Tieni il controller dentro: parte da sola', size: 0.66, color: '#7fe9ff', weight: 700 },
        ...note,
      ];
    }
    return [
      { text: `${Math.round(percent)}%`, size: 1.4, weight: 800 },
      { text: formatClock(remainingS), size: 0.8, color: '#7fe9ff', weight: 700 },
      { text: vr ? 'Grip tenuto premuto: interrompi' : 'Esc: interrompi', size: 0.5, color: '#9fb1c9' },
    ];
  }

  // Durante la serie il pannello si ridisegna una volta al secondo.
  function updateHud(state) {
    const key = `${state}|${Math.ceil(remainingS)}|${saveStatus}|${message}|${renderer.xr.isPresenting}`;
    if (key === lastHudKey) return;
    lastHudKey = key;
    panel.draw(panelLines(state));
  }

  // --- Anteprima desktop ---------------------------------------------------------
  function resetDesktopCamera() {
    camera.position.set(0, EYE_HEIGHT_DESKTOP, 0.6);
    camera.rotation.set(-0.12, 0, 0, 'YXZ');
  }
  resetDesktopCamera();

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const plane = new THREE.Plane();
  const planeNormal = new THREE.Vector3();
  const mousePoint = new THREE.Vector3();
  let pointerOver = false;

  // Il mouse dà due dimensioni: la profondità è quella della sfera.
  function mouseHand() {
    if (!pointerOver) return [];
    const { x, y, z } = series.target;
    camera.getWorldDirection(planeNormal);
    plane.setFromNormalAndCoplanarPoint(planeNormal, mousePoint.set(x, y, z));
    raycaster.setFromCamera(pointer, camera);
    if (!raycaster.ray.intersectPlane(plane, mousePoint)) return [];
    return [{ id: 'mouse', hand: 'right', x: mousePoint.x, y: mousePoint.y, z: mousePoint.z }];
  }
  // Con il campo ampio la sfera esce dall'inquadratura: la camera la accompagna.
  function followOnDesktop(hands) {
    const playing = series.state === 'play';
    const yaw = playing ? -series.azimuthDeg * (Math.PI / 180) * 0.7 : 0;
    camera.rotation.y += (yaw - camera.rotation.y) * 0.06;
    mouseOrb.visible = hands.length > 0 && (playing || series.state === 'ready');
    if (hands.length) mouseOrb.position.set(hands[0].x, hands[0].y, hands[0].z);
  }
  function onPointerMove(event) {
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    pointerOver = true;
  }
  function onPointerLeave() { pointerOver = false; }
  function onPointerDown(event) {
    if (renderer.xr.isPresenting) return;
    audio.unlock();
    onPointerMove(event);
    if (event.button === 0) handleTrigger();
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
  renderer.domElement.addEventListener('pointermove', onPointerMove);
  renderer.domElement.addEventListener('pointerleave', onPointerLeave);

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
    rig.updateMatrixWorld(true);
    const hands = handPositions();
    const vr = renderer.xr.isPresenting;
    const frame = series.update(t, hands);
    remainingS = frame.remainingS;
    percent = frame.percent;
    activeHand = frame.handId;
    handleEvents(frame.events, t);
    if (frame.completed) onCompleted(frame.completed);
    syncTarget(frame);
    if (vr) mouseOrb.visible = false;
    else followOnDesktop(hands);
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
      drill: 'neuro_pursue',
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
      resetDesktopCamera();
      onResize();
      lastHudKey = '';
      onEnd?.({ summary: series.summary, diagnostics: structuredClone(diagnostics) });
    });
    // In VR si riparte dalla schermata iniziale: il primo grilletto calibra il corpo.
    newSeries();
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
    newSeries();
    saveStatus = '';
    message = '';
    lastHudKey = '';
  }

  function dispose() {
    renderer.setAnimationLoop(null);
    audio.follow(false);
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
    get camera() { return camera; },
  };
}
