// VR Lab · Portali — rendering, controller, suono e anteprima desktop.
//
// In VR il primo grilletto, con le braccia tese in avanti, calibra il corpo
// (come gli altri esercizi neuro). Durante la serie il grilletto di ciascuna
// mano cambia il colore della sua sfera (sinistra verde ↔ rosso, destra
// viola ↔ blu). I portali si aprono attorno all'atleta e ne esce una sfera
// colorata che vola verso il corpo: va toccata con la mano dello stesso colore.
// Il suono è posizionale (HRTF): l'apertura di un portale si sente da dove
// avviene, anche fuori dal campo visivo.
// Anteprima desktop: clic sinistro = mano sinistra, clic destro = mano destra,
// Q / E cambiano il colore della mano sinistra / destra.
import * as THREE from 'three';
import { createPanel } from '../hud.js?v=1.3.30';
import { calibrateBody, defaultBody } from './targetEngine.js?v=1.3.30';
import { BALL_RADIUS_M, COLORS, PORTAL_RADIUS_M, STREAK_PER_STEP, createPortalsSeries } from './portalsDrill.js?v=1.3.30';

const EYE_HEIGHT_DESKTOP = 1.7;
const INTERRUPT_HOLD_S = 0.5;
const ACCENT = '#ffe14d';
const MUTED = '#c9d6ea';
const ORB_RADIUS_M = 0.055;
const TRAIL_EVERY_S = 0.016;
const TRAIL_LIFE_S = 0.45;
const CLOSE_S = 0.3;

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
  sprite.scale.set(0.24, 0.12, 1);
  sprite.renderOrder = 12;
  return sprite;
}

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

// Suono: un listener sulla camera, suoni brevi posizionali (HRTF) e non.
function createAudio(camera, scene) {
  const listener = new THREE.AudioListener();
  camera.add(listener);
  const ctx = listener.context;
  const oneShots = [];

  function blip(position, { freq = 900, seconds = 0.12, level = 0.5, type = 'sine', slide = 0, ref = 0.8, delay = 0 } = {}) {
    if (ctx.state !== 'running') return;
    const sound = new THREE.PositionalAudio(listener);
    sound.panner.panningModel = 'HRTF';
    sound.panner.distanceModel = 'inverse';
    sound.setRefDistance(ref);
    sound.setRolloffFactor(1.1);
    sound.position.copy(position);
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = type;
    const t = ctx.currentTime + delay;
    osc.frequency.setValueAtTime(freq, t);
    if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), t + seconds);
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(level, t + 0.006);
    env.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
    osc.connect(env);
    sound.setNodeSource(env);
    scene.add(sound);
    osc.start(t);
    osc.stop(t + seconds + 0.05);
    oneShots.push({ sound, until: performance.now() / 1000 + delay + seconds + 0.2 });
  }
  function beep(freq, seconds, level = 0.16, delay = 0, type = 'sine') {
    if (ctx.state !== 'running') return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    const t = ctx.currentTime + delay;
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(level, t + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
    osc.connect(gain).connect(listener.getInput());
    osc.start(t);
    osc.stop(t + seconds + 0.02);
  }
  function cleanup() {
    const now = performance.now() / 1000;
    for (let i = oneShots.length - 1; i >= 0; i -= 1) {
      if (oneShots[i].until > now) continue;
      try { oneShots[i].sound.disconnect(); } catch (_) {}
      scene.remove(oneShots[i].sound);
      oneShots.splice(i, 1);
    }
  }
  // Ogni colore ha la sua nota, così anche l'orecchio aiuta a riconoscerlo.
  const NOTE = { green: 523, red: 392, magenta: 659, blue: 330 };

  return {
    unlock() {
      try { if (ctx.state === 'suspended') void ctx.resume(); } catch (_) {}
    },
    open(position, color) { blip(position, { freq: NOTE[color] * 0.5, seconds: 0.35, level: 0.55, type: 'triangle', slide: NOTE[color] * 0.5, ref: 1.2 }); },
    launch(position, color) { blip(position, { freq: NOTE[color], seconds: 0.12, level: 0.6, slide: 300, ref: 1.2 }); },
    caught(position, color, multiplier) {
      blip(position, { freq: NOTE[color] * 1.5, seconds: 0.14, level: 0.7 });
      blip(position, { freq: NOTE[color] * 2 * (1 + 0.03 * (multiplier - 1)), seconds: 0.16, level: 0.55, delay: 0.06 });
    },
    wrong(position) { blip(position, { freq: 180, seconds: 0.3, level: 0.7, type: 'sawtooth', slide: -60 }); },
    missed(position) { blip(position, { freq: 300, seconds: 0.25, level: 0.35, type: 'triangle', slide: -150 }); },
    toggle(color) { beep(NOTE[color] * 2, 0.05, 0.08, 0, 'square'); },
    start() { beep(660, 0.12); beep(990, 0.16, 0.16, 0.12); },
    cleanup,
  };
}

export function createPortalsTrainer({ host, settings, onSeriesComplete, onEnd, onDiagnostics }) {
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

  // --- Portali e sfere ----------------------------------------------------------------
  const torusGeometry = new THREE.TorusGeometry(PORTAL_RADIUS_M, 0.035, 12, 48);
  const voidGeometry = new THREE.CircleGeometry(PORTAL_RADIUS_M * 0.92, 40);
  const innerRingGeometry = new THREE.RingGeometry(PORTAL_RADIUS_M * 0.42, PORTAL_RADIUS_M * 0.5, 40);
  const ballGeometry = new THREE.SphereGeometry(BALL_RADIUS_M, 20, 14);
  const materials = Object.fromEntries(Object.entries(COLORS).map(([key, c]) => [key, {
    torus: new THREE.MeshStandardMaterial({ color: c.hex, emissive: c.hex, emissiveIntensity: 0.9, roughness: 0.3 }),
    ball: new THREE.MeshStandardMaterial({ color: c.hex, emissive: c.hex, emissiveIntensity: 0.55, roughness: 0.25, metalness: 0.1 }),
  }]));
  const voidMaterial = new THREE.MeshBasicMaterial({ color: 0x010306, side: THREE.DoubleSide });
  const innerRingMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });

  const visuals = new Map(); // id → { portal, ball, closingSince }
  const ballMeshes = [];

  function makeVisual(state) {
    const portal = new THREE.Group();
    const torus = new THREE.Mesh(torusGeometry, materials[state.color].torus);
    const hole = new THREE.Mesh(voidGeometry, voidMaterial);
    const inner = new THREE.Mesh(innerRingGeometry, innerRingMaterial);
    inner.position.z = 0.002;
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: COLORS[state.color].hex, transparent: true, opacity: 0.55, depthWrite: false }));
    halo.scale.setScalar(PORTAL_RADIUS_M * 5);
    portal.add(halo, hole, inner, torus);
    portal.position.set(state.portal.x, state.portal.y, state.portal.z);
    portal.lookAt(0, body.shoulderY, 0);
    portal.scale.setScalar(0.01);
    scene.add(portal);

    const ball = new THREE.Group();
    const sphere = new THREE.Mesh(ballGeometry, materials[state.color].ball);
    sphere.userData.ballId = state.id;
    const ballHalo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: COLORS[state.color].hex, transparent: true, opacity: 0.6, depthWrite: false }));
    ballHalo.scale.setScalar(BALL_RADIUS_M * 4.5);
    ball.add(ballHalo, sphere);
    ball.visible = false;
    scene.add(ball);
    ballMeshes.push(sphere);
    return { portal, ball, sphere, inner, closingSince: null, lastTrailAt: 0 };
  }

  function removeBall(visual) {
    scene.remove(visual.ball);
    visual.ball.children[0].material.dispose();
    const i = ballMeshes.indexOf(visual.sphere);
    if (i >= 0) ballMeshes.splice(i, 1);
  }

  function clearVisuals() {
    for (const visual of visuals.values()) {
      removeBall(visual);
      scene.remove(visual.portal);
      visual.portal.children[0].material.dispose();
    }
    visuals.clear();
  }

  const trailGeometry = new THREE.SphereGeometry(0.014, 6, 4);
  const trailMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true });
  const trail = [];
  function addTrail(position, t) {
    const dot = new THREE.Mesh(trailGeometry, trailMaterial.clone());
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

  function syncBalls(states, t) {
    const alive = new Set();
    for (const state of states) {
      alive.add(state.id);
      let visual = visuals.get(state.id);
      if (!visual) {
        visual = makeVisual(state);
        visuals.set(state.id, visual);
      }
      // Il portale si apre (scala 0 → 1) e, quando esce la sfera, si richiude.
      if (state.phase === 'open') {
        const k = state.openK;
        visual.portal.scale.setScalar(Math.max(0.01, 1 - (1 - k) ** 3));
        visual.inner.rotation.z = t * 6;
      } else {
        if (visual.closingSince == null) visual.closingSince = t;
        visual.ball.visible = true;
        visual.ball.position.set(state.position.x, state.position.y, state.position.z);
        if (t - visual.lastTrailAt >= TRAIL_EVERY_S) {
          visual.lastTrailAt = t;
          addTrail(visual.ball.position, t);
        }
      }
      if (visual.closingSince != null) {
        const k = Math.min(1, (t - visual.closingSince) / CLOSE_S);
        visual.portal.scale.setScalar(Math.max(0.01, 1 - k));
        visual.portal.visible = k < 1;
      }
    }
    for (const [id, visual] of visuals) {
      if (alive.has(id)) continue;
      removeBall(visual);
      scene.remove(visual.portal);
      visual.portal.children[0].material.dispose();
      visuals.delete(id);
    }
    for (let i = trail.length - 1; i >= 0; i -= 1) {
      const dot = trail[i];
      const k = (t - dot.userData.bornAt) / TRAIL_LIFE_S;
      if (k >= 1) {
        scene.remove(dot);
        dot.material.dispose();
        trail.splice(i, 1);
      } else {
        dot.material.opacity = 0.8 * (1 - k);
        dot.scale.setScalar(1 - 0.7 * k);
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
    audio.cleanup();
  }

  const panel = createPanel({ width: 2.0, height: 0.85 });
  panel.mesh.position.set(0, 3.3, -4.2);
  panel.mesh.lookAt(0, 1.6, 0);
  panel.mesh.material.depthTest = true;
  panel.mesh.renderOrder = 0;
  scene.add(panel.mesh);

  const audio = createAudio(camera, scene);
  let series = createPortalsSeries({ settings, body });
  let saveStatus = '';
  let lastHudKey = '';
  let message = '';
  let remainingS = 0;
  let handColors = series.handColors;
  let multiplier = 1;
  let streak = 0;

  // --- Controller: una sfera colorata per mano, col pallino del colore alternativo ----
  const controllers = [];
  function sideOf(controller, index) {
    const hand = controller.userData.hand;
    return hand === 'left' || hand === 'right' ? hand : index === 0 ? 'left' : 'right';
  }
  function makeOrb() {
    const group = new THREE.Group();
    const orbMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.5, roughness: 0.3 });
    const orb = new THREE.Mesh(new THREE.SphereGeometry(ORB_RADIUS_M, 20, 14), orbMaterial);
    const dotMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.014, 10, 8), dotMaterial);
    dot.position.set(0, -0.045, 0.045);
    group.add(orb, dot);
    group.userData = { orb, dot };
    return group;
  }
  function paintOrbs() {
    controllers.forEach((controller, index) => {
      const side = sideOf(controller, index);
      const color = handColors[side];
      const other = Object.keys(COLORS).find(k => COLORS[k].hand === side && k !== color);
      const { orb, dot } = controller.userData.orbGroup.userData;
      orb.material.color.setHex(COLORS[color].hex);
      orb.material.emissive.setHex(COLORS[color].hex);
      dot.material.color.setHex(COLORS[other].hex);
    });
  }
  for (let i = 0; i < 2; i += 1) {
    const controller = renderer.xr.getController(i);
    controller.addEventListener('connected', event => {
      controller.userData.hand = event.data?.handedness || '';
      controller.userData.source = event.data || null;
      paintOrbs();
    });
    controller.addEventListener('disconnected', () => { controller.userData.source = null; });
    controller.addEventListener('selectstart', () => {
      audio.unlock();
      if (series.state === 'idle' || series.state === 'summary') {
        handleTrigger();
        return;
      }
      toggleHand(sideOf(controller, i));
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
  paintOrbs();

  function haptic(side, intensity = 0.6, ms = 60) {
    const index = controllers.findIndex((c, i) => sideOf(c, i) === side);
    try { controllers[index >= 0 ? index : 0]?.userData.source?.gamepad?.hapticActuators?.[0]?.pulse?.(intensity, ms); } catch (_) {}
  }

  function toggleHand(side) {
    if (series.state !== 'play' && series.state !== 'ready') return;
    const color = series.toggle(side);
    if (!color) return;
    handColors = series.handColors;
    paintOrbs();
    audio.toggle(color);
    haptic(side, 0.25, 25);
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
    clearVisuals();
    series = createPortalsSeries({ settings, body });
    handColors = series.handColors;
    multiplier = 1;
    streak = 0;
    paintOrbs();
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
    handColors = series.handColors;
    paintOrbs();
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
    logEvent(`serie chiusa: ${result.session.summary.score} punti, ${result.session.summary.caught} sfere prese`);
    Promise.resolve(onSeriesComplete?.(result.session))
      .then(outcome => {
        saveStatus = outcome?.saved ? 'Sessione salvata ✓' : 'Salvataggio non riuscito: sessione in coda, verrà ritentata';
      })
      .catch(() => { saveStatus = 'Salvataggio non riuscito'; })
      .finally(() => { lastHudKey = ''; });
  }

  const tmpV = new THREE.Vector3();
  function floatLabel(text, color, position, t) {
    const label = labelSprite(text, color);
    label.position.copy(position).add(new THREE.Vector3(0, 0.14, 0));
    addEffect(label, 'label', 0.8, t);
  }

  function handleEvents(events, t) {
    for (const event of events) {
      if (event.type === 'open') {
        audio.open(tmpV.set(event.portal.x, event.portal.y, event.portal.z), event.color);
      } else if (event.type === 'launch') {
        audio.launch(tmpV.set(event.portal.x, event.portal.y, event.portal.z), event.color);
      } else if (event.type === 'caught') {
        const position = new THREE.Vector3(event.position.x, event.position.y, event.position.z);
        const burst = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: COLORS[event.trial.color].hex, transparent: true, depthWrite: false }));
        burst.position.copy(position);
        addEffect(burst, 'burst', 0.3, t);
        floatLabel(`+${event.trial.points}`, ACCENT, position, t);
        audio.caught(position, event.trial.color, event.trial.points);
        haptic(event.trial.hand, 0.7, 60);
      } else if (event.type === 'wrong') {
        const position = new THREE.Vector3(event.position.x, event.position.y, event.position.z);
        const burst = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xff2020, transparent: true, depthWrite: false }));
        burst.position.copy(position);
        addEffect(burst, 'burst', 0.45, t);
        floatLabel('colore!', '#ff6b6b', position, t);
        audio.wrong(position);
        haptic(event.trial.hand, 1, 160);
      } else if (event.type === 'missed') {
        const position = new THREE.Vector3(event.position.x, event.position.y, event.position.z);
        floatLabel('persa', '#ff9a6b', position, t);
        audio.missed(position);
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
    const note = message ? [{ text: message, size: 0.66, color: '#ffb36b', weight: 700 }] : [];
    if (state === 'idle') {
      return [
        { text: 'Portali', size: 1.3, weight: 800 },
        { text: 'Tocca ogni sfera con la mano del suo colore', size: 0.62, color: MUTED },
        { text: 'grilletto: la mano cambia colore (sin. verde ↔ rosso · des. viola ↔ blu)', size: 0.54, color: '#7fe9ff', weight: 700 },
        ...note,
        vr
          ? { text: 'Braccia tese in avanti, all’altezza delle spalle: grilletto', size: 0.7, color: ACCENT, weight: 700 }
          : { text: 'Invio: inizia · clic sin./des. = mano · Q / E = colore', size: 0.62, color: ACCENT, weight: 700 },
      ];
    }
    if (state === 'summary') {
      const s = series.summary;
      return [
        { text: s.interrupted ? 'Serie interrotta' : 'Tempo scaduto', size: 0.9, weight: 700 },
        { text: `${s.score} punti · serie max ${s.maxStreak} (×${s.maxMultiplier})`, size: 0.95, weight: 800 },
        { text: `Prese ${s.caught} · colore sbagliato ${s.wrong} · perse ${s.missed}`, size: 0.58, color: MUTED },
        { text: `Tempo mediano ${s.medianRtMs ?? '—'} ms · con cambio colore ${s.switchCostMs == null ? '—' : `${s.switchCostMs >= 0 ? '+' : ''}${s.switchCostMs} ms`}`, size: 0.56, color: MUTED },
        { text: saveStatus, size: 0.6, color: saveStatus.includes('✓') ? '#3ddc84' : '#ffb36b' },
        { text: vr ? 'Grilletto: nuova serie (ricalibra) · Grip: esci' : 'Invio: nuova serie', size: 0.64, color: ACCENT, weight: 700 },
      ];
    }
    const step = streak % STREAK_PER_STEP;
    const dots = multiplier >= 10 ? '●●●●●' : '●'.repeat(step) + '○'.repeat(STREAK_PER_STEP - step);
    return [
      { text: state === 'ready' ? 'Pronti…' : `${series.score} ${series.score === 1 ? 'punto' : 'punti'}`, size: 1.15, weight: 800 },
      { text: `×${multiplier}   ${dots}`, size: 0.85, color: '#7fe9ff', weight: 800 },
      { text: formatClock(remainingS), size: 0.7, color: MUTED, weight: 700 },
      { text: vr ? 'Grip tenuto premuto: interrompi' : 'Esc: interrompi', size: 0.5, color: '#9fb1c9' },
      ...note,
    ];
  }

  function updateHud(state) {
    const key = `${state}|${series.score}|${multiplier}|${streak}|${Math.ceil(remainingS)}|${saveStatus}|${message}|${renderer.xr.isPresenting}`;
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
  function onPointerDown(event) {
    if (renderer.xr.isPresenting) return;
    audio.unlock();
    if (series.state === 'idle' || series.state === 'summary') {
      if (event.button === 0) handleTrigger();
      return;
    }
    const side = event.button === 2 ? 'right' : 'left';
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    const hit = raycaster.intersectObjects(ballMeshes.filter(m => m.parent?.visible), false)[0];
    if (!hit) return;
    const result = series.clickBall(now(), hit.object.userData.ballId, side);
    if (result) handleEvents(result.events, now());
  }
  function onContextMenu(event) { event.preventDefault(); }
  function onKeyDown(event) {
    if (renderer.xr.isPresenting) return;
    if (event.target?.closest?.('input, select, textarea')) return;
    if (event.code === 'Enter') {
      audio.unlock();
      handleTrigger();
    } else if (event.code === 'Escape') {
      handleInterrupt();
    } else if (event.code === 'KeyQ') {
      toggleHand('left');
    } else if (event.code === 'KeyE') {
      toggleHand('right');
    }
  }
  window.addEventListener('keydown', onKeyDown);
  renderer.domElement.addEventListener('pointerdown', onPointerDown);
  renderer.domElement.addEventListener('contextmenu', onContextMenu);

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
    const frame = series.update(t, handPositions());
    remainingS = frame.remainingS;
    multiplier = frame.multiplier;
    streak = frame.streak;
    handleEvents(frame.events, t);
    if (frame.completed) onCompleted(frame.completed);
    syncBalls(frame.balls, t);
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
      drill: 'neuro_portals',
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
      clearVisuals();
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
