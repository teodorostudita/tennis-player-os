// VR Lab · Rimbalzo — rendering, controller, suono posizionale e anteprima desktop.
//
// In VR il primo grilletto, con le braccia tese in avanti, calibra il corpo
// (come gli altri esercizi neuro) e dispone i contenitori attorno all'atleta.
// Il fotone rimbalza sulle pareti della stanza e finisce in un contenitore, che
// si accende di anelli arancioni: va toccato con la mano. Il suono è in 3D
// (HRTF): il fotone ronza mentre vola, ogni rimbalzo suona nel punto dell'urto e
// il contenitore acceso richiama a intermittenza finché non viene toccato.
// Nell'anteprima desktop si clicca sul contenitore acceso.
import * as THREE from 'three';
import { createPanel } from '../hud.js?v=1.3.30';
import { calibrateBody, defaultBody } from './targetEngine.js?v=1.3.30';
import { POD_RADIUS_M, ROOM, createBounceSeries } from './bounceDrill.js?v=1.3.30';

const EYE_HEIGHT_DESKTOP = 1.7;
const INTERRUPT_HOLD_S = 0.5;
const ACCENT = '#ffe14d';
const MUTED = '#c9d6ea';
const POD_COLOR = 0x2457c9;
const RING_COLOR = 0xff9a1a;
// Colore della scia per tratto: cambia a ogni rimbalzo.
const TRAIL_COLORS = [0xff3b3b, 0xffd23f, 0x3ddc84, 0x35e6ff, 0x4d6bff, 0xc74dff];
const TRAIL_EVERY_S = 0.012;
const TRAIL_LIFE_S = 0.7;
const BEACON_EVERY_S = 0.32;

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
  g.addColorStop(0.3, 'rgba(255,255,255,0.55)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

// Suono posizionale: un listener sulla camera, sorgenti PositionalAudio (HRTF).
function createSpatialAudio(camera, scene) {
  const listener = new THREE.AudioListener();
  camera.add(listener);
  const ctx = listener.context;

  function positional(refDistance = 0.8) {
    const sound = new THREE.PositionalAudio(listener);
    sound.panner.panningModel = 'HRTF';
    sound.panner.distanceModel = 'inverse';
    sound.setRefDistance(refDistance);
    sound.setRolloffFactor(1.2);
    return sound;
  }

  // Ronzio continuo del fotone: due oscillatori leggermente stonati + tremolo.
  const hum = positional(0.7);
  const humGain = ctx.createGain();
  humGain.gain.value = 0;
  const oscA = ctx.createOscillator();
  const oscB = ctx.createOscillator();
  oscA.type = 'triangle';
  oscB.type = 'sine';
  oscA.frequency.value = 520;
  oscB.frequency.value = 527;
  const tremolo = ctx.createGain();
  tremolo.gain.value = 0.6;
  const lfo = ctx.createOscillator();
  const lfoDepth = ctx.createGain();
  lfo.frequency.value = 11;
  lfoDepth.gain.value = 0.4;
  lfo.connect(lfoDepth).connect(tremolo.gain);
  oscA.connect(tremolo);
  oscB.connect(tremolo);
  tremolo.connect(humGain);
  hum.setNodeSource(humGain);
  let humStarted = false;
  scene.add(hum);

  // Suono breve in un punto dello spazio (rimbalzo, richiamo, presa).
  const oneShots = [];
  function blip(position, { freq = 900, seconds = 0.12, level = 0.5, type = 'sine', slide = 0, ref = 0.8 } = {}) {
    if (ctx.state !== 'running') return;
    const sound = positional(ref);
    sound.position.copy(position);
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = type;
    const t = ctx.currentTime;
    osc.frequency.setValueAtTime(freq, t);
    if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), t + seconds);
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(level, t + 0.004);
    env.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
    osc.connect(env);
    sound.setNodeSource(env);
    scene.add(sound);
    osc.start(t);
    osc.stop(t + seconds + 0.05);
    oneShots.push({ sound, until: performance.now() / 1000 + seconds + 0.2 });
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

  // Suoni non posizionali (avvio, fine).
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

  return {
    unlock() {
      try {
        if (ctx.state === 'suspended') void ctx.resume();
        if (!humStarted) {
          oscA.start();
          oscB.start();
          lfo.start();
          humStarted = true;
        }
      } catch (_) {}
    },
    humAt(position, on) {
      if (position) hum.position.copy(position);
      humGain.gain.setTargetAtTime(on ? 0.35 : 0, ctx.currentTime, 0.02);
    },
    bounce(position, index) { blip(position, { freq: 1500 - index * 120, seconds: 0.09, level: 0.9, type: 'square', ref: 1.2 }); },
    launch(position) { blip(position, { freq: 400, seconds: 0.18, level: 0.5, slide: 500 }); },
    beacon(position) { blip(position, { freq: 1180, seconds: 0.07, level: 0.7, ref: 0.6 }); },
    caught(position, points) { blip(position, { freq: 600 + 5 * points, seconds: 0.16, level: 0.7, slide: 400 }); },
    lost(position) { blip(position, { freq: 260, seconds: 0.3, level: 0.5, type: 'triangle', slide: -120 }); },
    start() { beep(660, 0.12); beep(990, 0.16, 0.16, 0.12); },
    cleanup,
  };
}

export function createBounceTrainer({ host, settings, onSeriesComplete, onEnd, onDiagnostics }) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(host.clientWidth, host.clientHeight);
  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType('local-floor');
  renderer.xr.setFoveation(1);
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x070b14);
  scene.add(new THREE.HemisphereLight(0xd6e4ff, 0x161c2a, 1.0));
  const sun = new THREE.DirectionalLight(0xffffff, 0.8);
  sun.position.set(1, 3, 2);
  scene.add(sun);

  const camera = new THREE.PerspectiveCamera(70, host.clientWidth / host.clientHeight, 0.05, 60);
  const rig = new THREE.Group();
  rig.add(camera);
  scene.add(rig);

  // Stanza a filo luminoso: le pareti su cui rimbalza il fotone.
  {
    const { halfX: x, halfZ: z, floor: f, ceiling: c } = ROOM;
    const points = [];
    const seg = (a, b) => points.push(...a, ...b);
    const corners = [[-x, -z], [x, -z], [x, z], [-x, z]];
    for (let i = 0; i < 4; i += 1) {
      const [ax, az] = corners[i];
      const [bx, bz] = corners[(i + 1) % 4];
      seg([ax, f, az], [bx, f, bz]);
      seg([ax, c, az], [bx, c, bz]);
      seg([ax, f, az], [ax, c, az]);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    scene.add(new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: 0xe8fbff })));
    const wallMaterial = new THREE.MeshStandardMaterial({ color: 0x0c1220, roughness: 0.9, side: THREE.BackSide });
    const room = new THREE.Mesh(new THREE.BoxGeometry(2 * x, c - f, 2 * z), wallMaterial);
    room.position.y = (c + f) / 2;
    room.scale.setScalar(1.02); // appena fuori dai bordi luminosi, che restano visibili
    scene.add(room);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(2 * x, 2 * z).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x10202e, roughness: 0.95 }));
    floor.position.y = 0;
    scene.add(floor);
    const grid = new THREE.GridHelper(2 * x, 12, 0x1f4a5e, 0x173247);
    grid.position.y = 0.003;
    scene.add(grid);
  }

  const glow = glowTexture();
  let body = defaultBody(EYE_HEIGHT_DESKTOP);

  // --- Contenitori ------------------------------------------------------------------
  const podGeometry = new THREE.CylinderGeometry(POD_RADIUS_M, POD_RADIUS_M, 0.07, 8).rotateX(Math.PI / 2);
  const podEdges = new THREE.EdgesGeometry(podGeometry);
  const podGroup = new THREE.Group();
  scene.add(podGroup);
  let podMeshes = [];
  const ringGeometries = [
    new THREE.RingGeometry(POD_RADIUS_M * 1.15, POD_RADIUS_M * 1.55, 40),
    new THREE.RingGeometry(POD_RADIUS_M * 1.75, POD_RADIUS_M * 2.25, 40),
  ];

  function buildPods(pods) {
    for (const mesh of podMeshes) podGroup.remove(mesh);
    podMeshes = pods.map(pod => {
      const group = new THREE.Group();
      const shell = new THREE.Mesh(podGeometry, new THREE.MeshStandardMaterial({ color: POD_COLOR, roughness: 0.4, metalness: 0.2, emissive: POD_COLOR, emissiveIntensity: 0.15 }));
      const edges = new THREE.LineSegments(podEdges, new THREE.LineBasicMaterial({ color: 0x8fb4ff }));
      const rings = ringGeometries.map((geometry, i) => {
        const ring = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: RING_COLOR, transparent: true, opacity: i === 0 ? 0.95 : 0.6, side: THREE.DoubleSide, depthWrite: false }));
        ring.visible = false;
        return ring;
      });
      const core = new THREE.Mesh(new THREE.SphereGeometry(0.03, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }));
      core.visible = false;
      shell.userData.podIndex = pod.index;
      group.add(shell, edges, ...rings, core);
      group.position.set(pod.position.x, pod.position.y, pod.position.z);
      // La faccia ottagonale guarda il centro del corpo, all'altezza delle spalle.
      group.lookAt(0, body.shoulderY, 0);
      group.userData = { shell, rings, core };
      podGroup.add(group);
      return group;
    });
  }

  // --- Fotone e scia ------------------------------------------------------------------
  const photonGroup = new THREE.Group();
  const photonCore = new THREE.Mesh(new THREE.SphereGeometry(0.035, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  const photonHalo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xd9b3ff, transparent: true, depthWrite: false }));
  photonHalo.scale.setScalar(0.3);
  photonGroup.add(photonCore, photonHalo);
  photonGroup.visible = false;
  scene.add(photonGroup);

  const trailGeometry = new THREE.SphereGeometry(0.018, 6, 4);
  const trail = [];
  let lastTrailAt = 0;
  function addTrail(position, segment, t) {
    const dot = new THREE.Mesh(trailGeometry, new THREE.MeshBasicMaterial({ color: TRAIL_COLORS[segment % TRAIL_COLORS.length], transparent: true }));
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

  const tmpV = new THREE.Vector3();
  let lastBeaconAt = 0;
  function syncPhoton(state, t) {
    const flying = Boolean(state) && state.phase === 'flight';
    photonGroup.visible = flying;
    for (const [i, pod] of podMeshes.entries()) {
      const lit = Boolean(state) && state.phase === 'landed' && state.podIndex === i;
      pod.userData.rings.forEach((ring, k) => {
        ring.visible = lit;
        if (lit) ring.scale.setScalar(1 + 0.08 * Math.sin(t * 14 - k));
      });
      pod.userData.core.visible = lit;
      pod.userData.shell.material.emissiveIntensity = lit ? 0.6 : 0.15;
    }
    if (flying) {
      photonGroup.position.set(state.position.x, state.position.y, state.position.z);
      photonHalo.scale.setScalar(0.26 + 0.06 * Math.sin(t * 30));
      if (t - lastTrailAt >= TRAIL_EVERY_S) {
        lastTrailAt = t;
        addTrail(photonGroup.position, state.segment, t);
      }
      audio.humAt(photonGroup.position, true);
    } else {
      audio.humAt(null, false);
    }
    if (state && state.phase === 'landed' && t - lastBeaconAt >= BEACON_EVERY_S) {
      lastBeaconAt = t;
      audio.beacon(tmpV.set(state.position.x, state.position.y, state.position.z));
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
        dot.scale.setScalar(1 - 0.6 * k);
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
        fx.object.scale.setScalar(0.1 + 0.7 * k);
        fx.object.material.opacity = 1 - k;
      }
    }
    audio.cleanup();
  }

  function podPositionVector(index) {
    const p = series.pods[index].position;
    return new THREE.Vector3(p.x, p.y, p.z);
  }

  function trialFeedback(event, t) {
    const position = podPositionVector(event.trial.podIndex);
    if (event.type === 'caught') {
      const burst = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xffb347, transparent: true, depthWrite: false }));
      burst.position.copy(position);
      addEffect(burst, 'burst', 0.35, t);
      const label = labelSprite(`+${event.trial.points}`, ACCENT);
      label.position.copy(position).add(new THREE.Vector3(0, 0.16, 0));
      addEffect(label, 'label', 0.9, t);
      audio.caught(position, event.trial.points);
    } else {
      const label = labelSprite('perso', '#ff8a6b');
      label.position.copy(position).add(new THREE.Vector3(0, 0.16, 0));
      addEffect(label, 'label', 0.9, t);
      audio.lost(position);
    }
  }

  const panel = createPanel({ width: 2.2, height: 0.9 });
  panel.mesh.position.set(0, 2.5, -2.95);
  panel.mesh.lookAt(0, 1.6, 0);
  panel.mesh.material.depthTest = true;
  panel.mesh.renderOrder = 0;
  scene.add(panel.mesh);

  const audio = createSpatialAudio(camera, scene);
  let series = createBounceSeries({ settings, body });
  buildPods(series.pods);
  let saveStatus = '';
  let lastHudKey = '';
  let message = '';
  let remainingS = 0;

  // --- Controller -----------------------------------------------------------------
  const controllers = [];
  const handMaterial = new THREE.MeshStandardMaterial({ color: 0xe8fbff, emissive: 0x35e6ff, emissiveIntensity: 0.4, roughness: 0.4 });
  for (let i = 0; i < 2; i += 1) {
    const controller = renderer.xr.getController(i);
    controller.addEventListener('connected', event => {
      controller.userData.hand = event.data?.handedness || '';
      controller.userData.source = event.data || null;
    });
    controller.addEventListener('disconnected', () => { controller.userData.source = null; });
    controller.addEventListener('selectstart', () => {
      audio.unlock();
      if (series.state === 'idle' || series.state === 'summary') handleTrigger();
    });
    controller.addEventListener('squeezestart', () => {
      if (series.state === 'summary' || series.state === 'idle') {
        renderer.xr.getSession()?.end();
        return;
      }
      controller.userData.squeezeSince = now();
    });
    controller.addEventListener('squeezeend', () => { controller.userData.squeezeSince = null; });
    controller.add(new THREE.Mesh(new THREE.SphereGeometry(0.035, 16, 12), handMaterial));
    rig.add(controller);
    controllers.push(controller);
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
    series = createBounceSeries({ settings, body });
    buildPods(series.pods);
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
    logEvent(`serie chiusa: ${result.session.summary.score} punti, ${result.session.summary.caught} fotoni presi`);
    Promise.resolve(onSeriesComplete?.(result.session))
      .then(outcome => {
        saveStatus = outcome?.saved ? 'Sessione salvata ✓' : 'Salvataggio non riuscito: sessione in coda, verrà ritentata';
      })
      .catch(() => { saveStatus = 'Salvataggio non riuscito'; })
      .finally(() => { lastHudKey = ''; });
  }

  function handleEvents(events, t) {
    for (const event of events) {
      if (event.type === 'launch') {
        audio.launch(tmpV.set(event.start.x, event.start.y, event.start.z));
      } else if (event.type === 'bounce') {
        audio.bounce(tmpV.set(event.point.x, event.point.y, event.point.z), event.index);
        const flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: TRAIL_COLORS[event.index % TRAIL_COLORS.length], transparent: true, depthWrite: false }));
        flash.position.set(event.point.x, event.point.y, event.point.z);
        addEffect(flash, 'burst', 0.3, t);
      } else if (event.type === 'landed') {
        lastBeaconAt = 0;
      } else if (event.type === 'caught') {
        haptic(event.trial.hand, 0.7, 70);
        trialFeedback(event, t);
      } else if (event.type === 'lost') {
        trialFeedback(event, t);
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
        { text: 'Rimbalzo', size: 1.3, weight: 800 },
        { text: 'Segui il fotone (con occhi e orecchie): tocca il contenitore dove finisce', size: 0.6, color: MUTED },
        { text: 'il contenitore acceso ha gli anelli arancioni e suona finché non lo tocchi', size: 0.56, color: '#ffb347', weight: 700 },
        ...note,
        vr
          ? { text: 'Braccia tese in avanti, all’altezza delle spalle: grilletto', size: 0.72, color: ACCENT, weight: 700 }
          : { text: 'Invio o clic: inizia · clic sul contenitore acceso', size: 0.66, color: ACCENT, weight: 700 },
      ];
    }
    if (state === 'summary') {
      const s = series.summary;
      return [
        { text: s.interrupted ? 'Serie interrotta' : 'Tempo scaduto', size: 0.9, weight: 700 },
        { text: `${s.score} punti`, size: 1.15, weight: 800 },
        { text: `Presi ${s.caught} · persi ${s.lost} · tempo mediano ${s.medianRtMs ?? '—'} ms`, size: 0.58, color: MUTED },
        { text: `Davanti ${s.medianRtFrontMs ?? '—'} · ai lati ${s.medianRtSideMs ?? '—'} · dietro ${s.medianRtBackMs ?? '—'} ms`, size: 0.58, color: MUTED },
        { text: saveStatus, size: 0.6, color: saveStatus.includes('✓') ? '#3ddc84' : '#ffb36b' },
        { text: vr ? 'Grilletto: nuova serie (ricalibra) · Grip: esci' : 'Invio o clic: nuova serie', size: 0.64, color: ACCENT, weight: 700 },
      ];
    }
    return [
      { text: state === 'ready' ? 'Pronti…' : `${series.score} ${series.score === 1 ? 'punto' : 'punti'}`, size: 1.2, weight: 800 },
      { text: formatClock(remainingS), size: 0.9, color: '#7fe9ff', weight: 700 },
      { text: vr ? 'Grip tenuto premuto: interrompi' : 'Esc: interrompi', size: 0.55, color: '#9fb1c9' },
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
  // Vista dall'alto e da dietro, per vedere anche i contenitori alle spalle.
  function resetDesktopCamera() {
    camera.position.set(0, 2.6, 1.9);
    camera.rotation.set(-0.55, 0, 0, 'YXZ');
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
    const hit = raycaster.intersectObjects(podMeshes.map(p => p.userData.shell), false)[0];
    if (!hit) return;
    const result = series.clickPod(now(), hit.object.userData.podIndex);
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
  function drawFrame() {
    const t = now();
    checkGripHold();
    rig.updateMatrixWorld(true);
    const frame = series.update(t, handPositions());
    remainingS = frame.remainingS;
    handleEvents(frame.events, t);
    if (frame.completed) onCompleted(frame.completed);
    syncPhoton(frame.photon, t);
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
      drill: 'neuro_bounce',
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
      buildPods(series.pods);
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
