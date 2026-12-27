// VR Lab · Raggi — rendering, controller, suono e anteprima desktop.
//
// In VR il primo grilletto, con le braccia tese in avanti, calibra il corpo (come
// gli altri esercizi neuro). Ogni mano ha una sfera colorata; i tripodi arrivano
// dal fondo ruotando e vanno toccati sul braccio che ha lo stesso colore del
// centro, con la mano di quel colore. A fine ondata le mani cambiano colore.
// Anteprima desktop: clic sinistro = mano sinistra, clic destro = mano destra.
import * as THREE from 'three';
import { createPanel } from '../hud.js?v=1.3.30';
import { calibrateBody, defaultBody } from './targetEngine.js?v=1.3.30';
import { ARM_M, BALL_RADIUS_M, COLORS, LIVES, createSpokesSeries } from './spokesDrill.js?v=1.3.34';

const EYE_HEIGHT_DESKTOP = 1.7;
const INTERRUPT_HOLD_S = 0.5;
const ACCENT = '#ffe14d';
const MUTED = '#c9d6ea';
const ORB_RADIUS_M = 0.055;
const GHOST_S = { caught: 0.35, wrong: 0.6, missed: 0.4 };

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
  const NOTE = { green: 523, red: 392, magenta: 659, blue: 330, yellow: 587 };

  return {
    unlock() {
      try { if (ctx.state === 'suspended') void ctx.resume(); } catch (_) {}
    },
    launch(position, color) { blip(position, { freq: NOTE[color], seconds: 0.18, level: 0.7, type: 'triangle', slide: 200, ref: 2.5 }); },
    caught(position, color) {
      blip(position, { freq: NOTE[color] * 1.5, seconds: 0.14, level: 0.7 });
      blip(position, { freq: NOTE[color] * 2, seconds: 0.16, level: 0.55, delay: 0.06 });
    },
    wrong(position) { blip(position, { freq: 180, seconds: 0.3, level: 0.7, type: 'sawtooth', slide: -60 }); },
    missed(position) { blip(position, { freq: 300, seconds: 0.25, level: 0.45, type: 'triangle', slide: -150 }); },
    recolor(colors) { beep(NOTE[colors.left] * 2, 0.09, 0.12); beep(NOTE[colors.right] * 2, 0.12, 0.12, 0.09); },
    start() { beep(660, 0.12); beep(990, 0.16, 0.16, 0.12); },
    cleanup,
  };
}

export function createSpokesTrainer({ host, settings, onSeriesComplete, onEnd, onDiagnostics }) {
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

  // --- Tripodi: sfera al centro, tre bracci con una sfera in punta ----------------------
  const ballGeometry = new THREE.SphereGeometry(BALL_RADIUS_M, 24, 16);
  const rodGeometry = new THREE.CylinderGeometry(0.012, 0.012, ARM_M, 8);
  const rodMaterial = new THREE.MeshStandardMaterial({ color: 0x6d8496, emissive: 0x24323c, roughness: 0.6 });
  const materials = Object.fromEntries(Object.entries(COLORS).map(([key, c]) => [key,
    new THREE.MeshStandardMaterial({ color: c.hex, emissive: c.hex, emissiveIntensity: 0.55, roughness: 0.3 }),
  ]));
  // Presa sbagliata: tutto il tripode diventa nero, come nell'originale.
  const deadMaterial = new THREE.MeshStandardMaterial({ color: 0x05070a, emissive: 0x140306, roughness: 0.9 });
  const UP = new THREE.Vector3(0, 1, 0);
  const visuals = new Map(); // id → { group, center, balls, rods }
  const ghosts = []; // tripodi appena risolti, in dissolvenza

  function makeTripod(state) {
    const group = new THREE.Group();
    const center = new THREE.Mesh(ballGeometry, materials[state.color]);
    const balls = state.armColors.map((color, arm) => {
      const ball = new THREE.Mesh(ballGeometry, materials[color]);
      ball.userData = { tripodId: state.id, arm };
      return ball;
    });
    const rods = balls.map(() => new THREE.Mesh(rodGeometry, rodMaterial));
    group.add(center, ...balls, ...rods);
    scene.add(group);
    return { group, center, balls, rods };
  }

  const armV = new THREE.Vector3();
  function placeTripod(visual, state) {
    visual.group.position.set(state.center.x, state.center.y, state.center.z);
    visual.balls.forEach((ball, i) => {
      armV.set(state.arms[i].x - state.center.x, state.arms[i].y - state.center.y, state.arms[i].z - state.center.z);
      ball.position.copy(armV);
      visual.rods[i].position.copy(armV).multiplyScalar(0.5);
      visual.rods[i].quaternion.setFromUnitVectors(UP, armV.normalize());
    });
  }

  function clearVisuals() {
    for (const visual of visuals.values()) scene.remove(visual.group);
    visuals.clear();
    for (const ghost of ghosts) scene.remove(ghost.group);
    ghosts.length = 0;
  }

  // Il tripode risolto cambia aspetto e svanisce: preso = tutto del colore della mano.
  function releaseTripod(event, t) {
    const visual = visuals.get(event.id);
    if (!visual) return;
    visuals.delete(event.id);
    const material = event.type === 'caught' ? materials[event.trial.color] : deadMaterial;
    visual.center.material = material;
    visual.balls.forEach(ball => { ball.material = material; });
    ghosts.push({ group: visual.group, bornAt: t, life: GHOST_S[event.type], sinking: event.type !== 'caught' });
  }

  const effects = [];
  function addEffect(object, kind, duration, t) {
    scene.add(object);
    effects.push({ object, kind, duration, until: t + duration });
  }

  function syncTripods(states, t) {
    for (const state of states) {
      let visual = visuals.get(state.id);
      if (!visual) {
        visual = makeTripod(state);
        visuals.set(state.id, visual);
      }
      placeTripod(visual, state);
    }
    // Serie finita o interrotta: i tripodi ancora in volo spariscono.
    for (const [id, visual] of visuals) {
      if (states.some(state => state.id === id)) continue;
      scene.remove(visual.group);
      visuals.delete(id);
    }
    for (let i = ghosts.length - 1; i >= 0; i -= 1) {
      const ghost = ghosts[i];
      const k = (t - ghost.bornAt) / ghost.life;
      if (k >= 1) {
        scene.remove(ghost.group);
        ghosts.splice(i, 1);
        continue;
      }
      ghost.group.scale.setScalar(Math.max(0.01, 1 - k * k));
      if (ghost.sinking) ghost.group.position.y -= 0.006;
    }
    for (let i = effects.length - 1; i >= 0; i -= 1) {
      const fx = effects[i];
      const k = 1 - (fx.until - t) / fx.duration;
      if (k >= 1) {
        scene.remove(fx.object);
        if (fx.kind === 'label') fx.object.material.map.dispose();
        fx.object.material.dispose();
        effects.splice(i, 1);
        continue;
      }
      if (fx.kind === 'label') {
        fx.object.position.y += 0.004;
        fx.object.material.opacity = 1 - k * k;
      } else {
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
  let series = createSpokesSeries({ settings, body });
  let saveStatus = '';
  let lastHudKey = '';
  let message = '';
  let handColors = series.handColors;
  let lives = LIVES;
  let recoloredAt = -10;

  // --- Controller: una sfera colorata per mano ----------------------------------------
  const controllers = [];
  function sideOf(controller, index) {
    const hand = controller.userData.hand;
    return hand === 'left' || hand === 'right' ? hand : index === 0 ? 'left' : 'right';
  }
  function makeOrb() {
    return new THREE.Mesh(new THREE.SphereGeometry(ORB_RADIUS_M, 24, 16), materials.green);
  }
  // Sul desktop non ci sono controller: le due sfere stanno in basso nell'inquadratura.
  const desktopOrbs = [-0.3, 0.3].map(x => {
    const orb = makeOrb();
    orb.position.set(x, -0.42, -0.9);
    camera.add(orb);
    return orb;
  });
  function paintOrbs() {
    controllers.forEach((controller, index) => { controller.userData.orb.material = materials[handColors[sideOf(controller, index)]]; });
    desktopOrbs[0].material = materials[handColors.left];
    desktopOrbs[1].material = materials[handColors.right];
  }
  // Al cambio di colore le sfere delle mani pulsano per mezzo secondo.
  function pulseOrbs(t) {
    const k = Math.min(1, (t - recoloredAt) / 0.5);
    const scale = 1 + 0.6 * Math.sin(Math.PI * k);
    controllers.forEach(controller => controller.userData.orb.scale.setScalar(scale));
    desktopOrbs.forEach(orb => {
      orb.scale.setScalar(scale);
      orb.visible = !renderer.xr.isPresenting;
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
    const orb = makeOrb();
    controller.userData.orb = orb;
    controller.add(orb);
    rig.add(controller);
    controllers.push(controller);
  }
  paintOrbs();

  function haptic(side, intensity = 0.6, ms = 60) {
    const index = controllers.findIndex((c, i) => sideOf(c, i) === side);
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
    series = createSpokesSeries({ settings, body });
    handColors = series.handColors;
    lives = LIVES;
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
    logEvent(`serie chiusa: ${result.session.summary.caught} tripodi presi`);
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
      if (event.type === 'recolor') {
        handColors = event.handColors;
        recoloredAt = t;
        paintOrbs();
        audio.recolor(handColors);
        haptic('left', 0.4, 60);
        haptic('right', 0.4, 60);
      } else if (event.type === 'launch') {
        audio.launch(tmpV.set(event.position.x, event.position.y, event.position.z), event.color);
      } else if (event.type === 'caught' || event.type === 'wrong' || event.type === 'missed') {
        const position = new THREE.Vector3(event.position.x, event.position.y, event.position.z);
        const { trial } = event;
        releaseTripod(event, t);
        if (event.type === 'missed') {
          // Il tripode è ormai addosso all'atleta: la scritta sta davanti, dalla sua parte.
          const az = (trial.azimuthDeg * Math.PI) / 180;
          floatLabel('perso', '#ff9a6b', tmpV.set(Math.sin(az) * 0.9, position.y, -Math.cos(az) * 0.9), t);
          audio.missed(position);
          continue;
        }
        const good = event.type === 'caught';
        const burst = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: good ? COLORS[trial.color].hex : 0xff2020, transparent: true, depthWrite: false }));
        burst.position.copy(position);
        addEffect(burst, 'burst', good ? 0.3 : 0.45, t);
        if (good) audio.caught(position, trial.color);
        else {
          floatLabel(trial.outcome === 'wrongHand' ? 'mano!' : 'braccio!', '#ff6b6b', position, t);
          audio.wrong(position);
        }
        haptic(trial.hand, good ? 0.7 : 1, good ? 60 : 160);
      }
    }
  }

  // --- HUD --------------------------------------------------------------------------
  function panelLines(state) {
    const vr = renderer.xr.isPresenting;
    const note = message ? [{ text: message, size: 0.66, color: '#ffb36b', weight: 700 }] : [];
    if (state === 'idle') {
      return [
        { text: 'Raggi', size: 1.3, weight: 800 },
        { text: 'Tocca il braccio che ha lo stesso colore del centro', size: 0.62, color: MUTED },
        { text: 'con la mano di quel colore · 10 vite', size: 0.58, color: '#7fe9ff', weight: 700 },
        ...note,
        vr
          ? { text: 'Braccia tese in avanti, all’altezza delle spalle: grilletto', size: 0.7, color: ACCENT, weight: 700 }
          : { text: 'Invio: inizia · clic sinistro / destro = mano', size: 0.62, color: ACCENT, weight: 700 },
      ];
    }
    if (state === 'summary') {
      const s = series.summary;
      return [
        { text: s.interrupted ? 'Serie interrotta' : s.livesLeft > 0 ? 'Serie completa' : 'Vite finite', size: 0.75, weight: 700, color: MUTED },
        { text: `${s.caught} ${s.caught === 1 ? 'preso' : 'presi'}`, size: 1.3, weight: 800 },
        { text: `Braccio sbagliato ${s.wrongArm} · mano sbagliata ${s.wrongHand} · persi ${s.missed} · ${Math.round(s.durationS)} s`, size: 0.55, color: MUTED },
        { text: saveStatus, size: 0.6, color: saveStatus.includes('✓') ? '#3ddc84' : '#ffb36b' },
        { text: vr ? 'Grilletto: nuova serie (ricalibra) · Grip: esci' : 'Invio: nuova serie', size: 0.64, color: ACCENT, weight: 700 },
      ];
    }
    return [
      { text: state === 'ready' ? 'Pronti…' : `${series.score} ${series.score === 1 ? 'preso' : 'presi'}`, size: 1.15, weight: 800 },
      { text: '●'.repeat(lives) + '○'.repeat(LIVES - lives), size: 0.8, color: lives > 5 ? '#3ddc84' : lives > 2 ? '#ffc21a' : '#ff6b6b', weight: 800 },
      { text: lives === 1 ? 'ultima vita' : `${lives} vite`, size: 0.62, color: MUTED, weight: 700 },
      { text: vr ? 'Grip tenuto premuto: interrompi' : 'Esc: interrompi', size: 0.5, color: '#9fb1c9' },
      ...note,
    ];
  }

  function updateHud(state) {
    const key = `${state}|${series.score}|${lives}|${saveStatus}|${message}|${renderer.xr.isPresenting}`;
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
    const balls = [...visuals.values()].flatMap(visual => visual.balls);
    const hit = raycaster.intersectObjects(balls, false)[0];
    if (!hit) return;
    const { tripodId, arm } = hit.object.userData;
    const result = series.clickArm(tripodId, arm, side);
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
    lives = frame.lives;
    handleEvents(frame.events, t);
    if (frame.completed) onCompleted(frame.completed);
    syncTripods(frame.tripods, t);
    pulseOrbs(t);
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
      drill: 'neuro_spokes',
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
