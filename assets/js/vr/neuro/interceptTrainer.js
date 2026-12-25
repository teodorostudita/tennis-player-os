// VR Lab · Intercetta — rendering, controller, suoni e anteprima desktop.
//
// In VR il primo grilletto, con le braccia tese in avanti, calibra il corpo
// (come gli altri esercizi neuro). Poi i bersagli arrivano lungo il tunnel: si
// spara con la mano più arretrata (grilletto di uno qualsiasi dei due
// controller), il colpo scoppia nel mirino, alla profondità decisa dalla
// distanza della mano avanti. Destra dietro = colpo azzurro, sinistra dietro =
// colpo arancio. Nell'anteprima desktop si mira col mouse, la rotella sposta la
// profondità, clic sinistro = azzurro, clic destro = arancio.
import * as THREE from 'three';
import { createPanel } from '../hud.js?v=1.3.28';
import { calibrateBody, defaultBody } from './targetEngine.js?v=1.3.28';
import {
  COLORS,
  DEPTH_MAX_M,
  DEPTH_MIN_M,
  ESCAPE_Z,
  SPAWN_Z,
  TARGET_RADIUS_M,
  aimFromHands,
  burstRadius,
  createInterceptSeries,
} from './interceptDrill.js?v=1.3.28';

const EYE_HEIGHT_DESKTOP = 1.7;
const INTERRUPT_HOLD_S = 0.5;
const ACCENT = '#ffe14d';
const MUTED = '#c9d6ea';
const TUNNEL_COLOR = 0x6b5bff;
const TUNNEL = { halfWidth: 1.9, bottom: 0.15, top: 3.05, near: -1, far: SPAWN_Z - 0.5, step: 2 };
const COLOR_HEX = Object.fromEntries(Object.entries(COLORS).map(([key, item]) => [key, new THREE.Color(item.hex)]));

function createInterceptAudio() {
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
    fire: color => beep(color === 'blue' ? 880 : 620, 0.06, 0.12, 'square'),
    hit: points => { beep(520 + 120 * points, 0.08, 0.2); beep(780 + 120 * points, 0.1, 0.16, 'sine', 0.07); },
    miss: () => beep(240, 0.08, 0.1, 'triangle'),
    wrong: () => { beep(300, 0.12, 0.16, 'sawtooth'); beep(220, 0.14, 0.14, 'sawtooth', 0.1); },
    escaped: () => beep(170, 0.22, 0.14, 'triangle'),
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

// Tunnel a telaio: un rettangolo ogni 2 m, spigoli lunghi e linee del pavimento.
function buildTunnel() {
  const { halfWidth: w, bottom: b, top: h, near, far, step } = TUNNEL;
  const points = [];
  const seg = (x1, y1, z1, x2, y2, z2) => points.push(x1, y1, z1, x2, y2, z2);
  for (let z = near; z >= far; z -= step) {
    seg(-w, b, z, w, b, z);
    seg(w, b, z, w, h, z);
    seg(w, h, z, -w, h, z);
    seg(-w, h, z, -w, b, z);
  }
  for (const x of [-w, -w / 2, 0, w / 2, w]) seg(x, b, near, x, b, far);
  for (const x of [-w, w]) seg(x, h, near, x, h, far);
  for (const y of [b + (h - b) / 2]) { seg(-w, y, near, -w, y, far); seg(w, y, near, w, y, far); }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  return new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: TUNNEL_COLOR, transparent: true, opacity: 0.55 }));
}

export function createInterceptTrainer({ host, settings, onSeriesComplete, onEnd, onDiagnostics }) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(host.clientWidth, host.clientHeight);
  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType('local-floor');
  renderer.xr.setFoveation(1);
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x06070f);
  scene.fog = new THREE.Fog(0x06070f, 20, 40);
  scene.add(new THREE.HemisphereLight(0xd8dcff, 0x14142a, 0.9));
  const sun = new THREE.DirectionalLight(0xffffff, 0.6);
  sun.position.set(1, 3, 2);
  scene.add(sun);

  const camera = new THREE.PerspectiveCamera(70, host.clientWidth / host.clientHeight, 0.05, 80);
  const rig = new THREE.Group();
  rig.add(camera);
  scene.add(rig);

  scene.add(buildTunnel());
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(TUNNEL.halfWidth * 2, Math.abs(TUNNEL.far - 1)).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: 0x0c0d20, roughness: 0.95 }),
  );
  floor.position.set(0, TUNNEL.bottom - 0.01, (TUNNEL.far + 1) / 2);
  scene.add(floor);
  // Linea oltre la quale i bersagli sfuggono.
  const escapeLine = new THREE.Mesh(
    new THREE.PlaneGeometry(TUNNEL.halfWidth * 2, 0.03).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xff5a6e, transparent: true, opacity: 0.7 }),
  );
  escapeLine.position.set(0, TUNNEL.bottom + 0.005, ESCAPE_Z);
  scene.add(escapeLine);
  // Stelle di sfondo in fondo al tunnel.
  const starPositions = [];
  for (let i = 0; i < 260; i += 1) starPositions.push((Math.random() - 0.5) * 30, Math.random() * 14 - 3, -26 - Math.random() * 20);
  const starGeometry = new THREE.BufferGeometry();
  starGeometry.setAttribute('position', new THREE.Float32BufferAttribute(starPositions, 3));
  scene.add(new THREE.Points(starGeometry, new THREE.PointsMaterial({ color: 0x9fb1ff, size: 0.06 })));

  const glow = glowTexture();
  let body = defaultBody(EYE_HEIGHT_DESKTOP);

  // --- Bersagli e colpi ---------------------------------------------------------------
  const targetGeometry = new THREE.SphereGeometry(TARGET_RADIUS_M, 20, 14);
  const targetMeshes = new Map();
  function targetMesh(target) {
    let group = targetMeshes.get(target.id);
    if (group) return group;
    group = new THREE.Group();
    const color = COLOR_HEX[target.color];
    const core = new THREE.Mesh(targetGeometry, new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.55, roughness: 0.35 }));
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color, transparent: true, depthWrite: false, opacity: 0.6 }));
    halo.scale.setScalar(TARGET_RADIUS_M * 4.5);
    // Zona di mira più grande per l'anteprima desktop.
    const hit = new THREE.Mesh(new THREE.SphereGeometry(TARGET_RADIUS_M * 2, 8, 6), new THREE.MeshBasicMaterial({ visible: false }));
    hit.userData.targetId = target.id;
    group.add(core, halo, hit);
    group.userData.hit = hit;
    scene.add(group);
    targetMeshes.set(target.id, group);
    return group;
  }
  function removeTarget(id) {
    const group = targetMeshes.get(id);
    if (!group) return;
    scene.remove(group);
    group.children.forEach(child => child.material?.dispose?.());
    targetMeshes.delete(id);
  }

  const shotGeometry = new THREE.SphereGeometry(0.035, 10, 8);
  const shotMeshes = new Map();
  function syncShots(shots) {
    const alive = new Set();
    for (const shot of shots) {
      alive.add(shot.id);
      let mesh = shotMeshes.get(shot.id);
      if (!mesh) {
        mesh = new THREE.Mesh(shotGeometry, new THREE.MeshBasicMaterial({ color: COLOR_HEX[shot.color] }));
        const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: COLOR_HEX[shot.color], transparent: true, depthWrite: false }));
        halo.scale.setScalar(0.2);
        mesh.add(halo);
        scene.add(mesh);
        shotMeshes.set(shot.id, mesh);
      }
      mesh.position.set(shot.position.x, shot.position.y, shot.position.z);
    }
    for (const [id, mesh] of shotMeshes) {
      if (alive.has(id)) continue;
      scene.remove(mesh);
      mesh.material.dispose();
      mesh.children.forEach(child => child.material?.dispose?.());
      shotMeshes.delete(id);
    }
  }

  function syncTargets(targets) {
    const alive = new Set();
    for (const target of targets) {
      alive.add(target.id);
      targetMesh(target).position.set(target.position.x, target.position.y, target.position.z);
    }
    for (const id of [...targetMeshes.keys()]) if (!alive.has(id)) removeTarget(id);
  }

  const effects = [];
  function addEffect(object, kind, duration, t, extra = {}) {
    scene.add(object);
    effects.push({ object, kind, duration, until: t + duration, ...extra });
  }
  function syncEffects(t) {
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
        fx.object.position.y += 0.006;
        fx.object.material.opacity = 1 - k * k;
      } else if (fx.kind === 'burst') {
        fx.object.scale.setScalar(fx.size * (0.4 + 0.8 * k));
        fx.object.material.opacity = 0.9 * (1 - k);
      } else if (fx.kind === 'shell') {
        fx.object.scale.setScalar(fx.size * (0.3 + 0.7 * Math.sqrt(k)));
        fx.object.material.opacity = 0.7 * (1 - k);
      }
    }
  }
  function label(text, color, position, scale, t) {
    const sprite = labelSprite(text, color);
    sprite.position.copy(position);
    sprite.scale.set(scale, scale / 2, 1);
    addEffect(sprite, 'label', 0.9, t);
  }

  // Scoppio: alone + guscio a filo della dimensione della zona d'effetto.
  function burstFeedback(event, t) {
    const color = COLOR_HEX[event.color];
    const point = new THREE.Vector3(event.point.x, event.point.y, event.point.z);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color, transparent: true, depthWrite: false }));
    halo.position.copy(point);
    addEffect(halo, 'burst', 0.35, t, { size: event.radius * 2.6 });
    const shell = new THREE.Mesh(
      new THREE.IcosahedronGeometry(1, 1),
      new THREE.MeshBasicMaterial({ color, wireframe: true, transparent: true, depthWrite: false }),
    );
    shell.position.copy(point);
    addEffect(shell, 'shell', 0.4, t, { size: event.radius });
    const scale = 0.3 + 0.03 * Math.abs(point.z);
    if (event.hitTrials.length) {
      const points = event.hitTrials.reduce((sum, trial) => sum + trial.points, 0);
      label(`+${points}`, ACCENT, point.clone().add(new THREE.Vector3(0, event.radius + 0.1, 0)), scale, t);
    } else if (event.shot.wrongColor) {
      label('colore!', '#ff8a6b', point.clone().add(new THREE.Vector3(0, event.radius + 0.1, 0)), scale, t);
    }
  }

  const panel = createPanel({ width: 2.4, height: 0.95 });
  panel.mesh.position.set(0, 3.45, -3.4);
  panel.mesh.lookAt(0, 1.6, 0);
  panel.mesh.material.depthTest = true;
  panel.mesh.renderOrder = 0;
  scene.add(panel.mesh);

  const audio = createInterceptAudio();
  let series = createInterceptSeries({ settings, body });
  let saveStatus = '';
  let lastHudKey = '';
  let message = '';
  let remainingS = 0;
  let level = 1;

  // --- Controller, pistole e mirino -------------------------------------------------
  const controllers = [];
  const gunMaterial = new THREE.MeshStandardMaterial({ color: 0xd8dcff, roughness: 0.4, metalness: 0.3 });
  for (let i = 0; i < 2; i += 1) {
    const controller = renderer.xr.getController(i);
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
      fireFromHands();
    });
    controller.addEventListener('squeezestart', () => {
      if (series.state === 'summary' || series.state === 'idle') {
        renderer.xr.getSession()?.end();
        return;
      }
      controller.userData.squeezeSince = now();
    });
    controller.addEventListener('squeezeend', () => { controller.userData.squeezeSince = null; });
    // Canna corta lungo la direzione di puntamento; la punta prende il colore del colpo.
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.016, 0.14, 12).rotateX(Math.PI / 2), gunMaterial);
    barrel.position.z = -0.07;
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.02, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    tip.position.z = -0.15;
    controller.add(barrel, tip);
    controller.userData.tip = tip;
    rig.add(controller);
    controllers.push(controller);
  }

  // Mirino: anello rivolto all'atleta alla profondità dello scoppio + linea di tiro.
  const reticle = new THREE.Group();
  const reticleMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthTest: false });
  const reticleRing = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 48), reticleMaterial);
  const reticleDot = new THREE.Mesh(new THREE.CircleGeometry(0.08, 16), reticleMaterial);
  reticleRing.renderOrder = 11;
  reticleDot.renderOrder = 11;
  reticle.add(reticleRing, reticleDot);
  reticle.visible = false;
  scene.add(reticle);
  const aimLineGeometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]);
  const aimLine = new THREE.Line(aimLineGeometry, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.25 }));
  aimLine.visible = false;
  scene.add(aimLine);
  const depthLabel = labelSprite('', '#ffffff');
  depthLabel.visible = false;
  scene.add(depthLabel);
  let depthLabelText = '';

  let currentAim = null;
  const tmp = new THREE.Vector3();
  const tmpQ = new THREE.Quaternion();
  function controllerHands() {
    if (!renderer.xr.isPresenting) return [];
    return controllers
      .map((controller, id) => {
        if (!controller.userData.source) return null;
        controller.getWorldPosition(tmp);
        controller.getWorldQuaternion(tmpQ);
        const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(tmpQ);
        return { id, hand: controller.userData.hand || '', x: tmp.x, y: tmp.y, z: tmp.z, dir: { x: dir.x, y: dir.y, z: dir.z } };
      })
      .filter(Boolean);
  }

  // Anteprima desktop: mira col mouse, profondità con la rotella.
  const desktop = { depth: 8, ray: null };
  function desktopAim(color) {
    if (!desktop.ray) return null;
    const o = desktop.ray.origin;
    const d = desktop.ray.direction;
    return { origin: { x: o.x, y: o.y - 0.25, z: o.z }, dir: { x: d.x, y: d.y, z: d.z }, depth: desktop.depth, color, hand: color === 'blue' ? 'right' : 'left', shooter: null };
  }

  function updateAim() {
    const active = series.state === 'play' || series.state === 'ready';
    if (renderer.xr.isPresenting) {
      const aim = aimFromHands(controllerHands());
      currentAim = aim ? { ...aim, hand: aim.shooter?.hand || '' } : null;
      for (const [id, controller] of controllers.entries()) {
        const isShooter = aim && aim.shooter?.id === id;
        controller.userData.tip.material.color.copy(isShooter ? COLOR_HEX[aim.color] : new THREE.Color(0x8a8fb8));
        controller.userData.tip.scale.setScalar(isShooter ? 1.2 : 0.8);
      }
    } else {
      currentAim = desktop.ray ? desktopAim(desktop.color || 'blue') : null;
    }
    const show = active && Boolean(currentAim);
    reticle.visible = show;
    aimLine.visible = show && renderer.xr.isPresenting;
    depthLabel.visible = show;
    if (!show) return;
    const { origin, dir, depth, color } = currentAim;
    const point = new THREE.Vector3(origin.x + dir.x * depth, origin.y + dir.y * depth, origin.z + dir.z * depth);
    reticle.position.copy(point);
    camera.getWorldPosition(tmp);
    reticle.lookAt(tmp);
    reticle.scale.setScalar(burstRadius(depth));
    reticleMaterial.color.copy(COLOR_HEX[color]);
    aimLine.position.set(origin.x, origin.y, origin.z);
    aimLine.lookAt(point);
    aimLine.scale.set(1, 1, depth);
    const text = `${depth.toFixed(1)} m`;
    if (text !== depthLabelText) {
      depthLabelText = text;
      const next = labelSprite(text, '#ffffff');
      depthLabel.material.map.dispose();
      depthLabel.material.map = next.material.map;
      depthLabel.material.needsUpdate = true;
    }
    const s = 0.25 + 0.025 * depth;
    depthLabel.scale.set(s, s / 2, 1);
    depthLabel.position.copy(point).add(new THREE.Vector3(0, burstRadius(depth) + s * 0.3, 0));
  }

  function fire(aim) {
    if (!aim) return;
    const shot = series.fire(now(), aim);
    if (!shot) return;
    audio.fire(shot.color);
    haptic(aim.hand, 0.35, 30);
  }
  function fireFromHands() {
    updateAim();
    fire(currentAim);
  }

  function haptic(hand, intensity = 0.6, ms = 60) {
    const index = controllers.findIndex(c => c.userData.hand && c.userData.hand === hand);
    try { controllers[index >= 0 ? index : 0]?.userData.source?.gamepad?.hapticActuators?.[0]?.pulse?.(intensity, ms); } catch (_) {}
  }

  function headPosition() {
    camera.getWorldPosition(tmp);
    return { x: tmp.x, y: tmp.y, z: tmp.z };
  }
  function handPositions() {
    return controllerHands().map(({ id, hand, x, y, z }) => ({ id, hand, x, y, z }));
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

  function clearScene() {
    syncTargets([]);
    syncShots([]);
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
    series = createInterceptSeries({ settings, body });
    clearScene();
    series.start(now());
    audio.start();
    lastHudKey = '';
  }

  function handleInterrupt() {
    const result = series.interrupt(now());
    if (!result) return;
    clearScene();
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
    logEvent(`serie chiusa: ${result.session.summary.score} punti, ${result.session.summary.hits} bersagli colpiti`);
    Promise.resolve(onSeriesComplete?.(result.session))
      .then(outcome => {
        saveStatus = outcome?.saved ? 'Sessione salvata ✓' : 'Salvataggio non riuscito: sessione in coda, verrà ritentata';
      })
      .catch(() => { saveStatus = 'Salvataggio non riuscito'; })
      .finally(() => { lastHudKey = ''; });
  }

  function handleEvents(events, t) {
    for (const event of events) {
      if (event.type === 'burst') {
        burstFeedback(event, t);
        if (event.hitTrials.length) {
          audio.hit(event.hitTrials.reduce((sum, trial) => sum + trial.points, 0));
          haptic(event.shot.hand, 0.7, 70);
        } else if (event.shot.wrongColor) {
          audio.wrong();
        } else {
          audio.miss();
        }
      } else if (event.type === 'escaped') {
        audio.escaped();
      }
    }
  }

  // --- HUD --------------------------------------------------------------------------
  function formatClock(seconds) {
    const s = Math.ceil(seconds);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  const legend = [
    { text: 'destra dietro = azzurro', size: 0.58, color: COLORS.blue.hex, weight: 800 },
    { text: 'sinistra dietro = arancio', size: 0.58, color: COLORS.orange.hex, weight: 800 },
  ];

  function panelLines(state) {
    const vr = renderer.xr.isPresenting;
    const note = message ? [{ text: message, size: 0.64, color: '#ffb36b', weight: 700 }] : [];
    if (state === 'idle') {
      return [
        { text: 'Intercetta', size: 1.2, weight: 800 },
        { text: 'Spara con la mano dietro: la mano avanti decide quanto lontano scoppia il colpo', size: 0.56, color: MUTED },
        ...(vr ? legend : [{ text: 'clic sinistro = azzurro · clic destro = arancio · rotella = profondità', size: 0.56, color: '#7fe9ff', weight: 700 }]),
        ...note,
        vr
          ? { text: 'Braccia tese in avanti, all’altezza delle spalle: grilletto', size: 0.66, color: ACCENT, weight: 700 }
          : { text: 'Invio: inizia', size: 0.66, color: ACCENT, weight: 700 },
      ];
    }
    if (state === 'summary') {
      const s = series.summary;
      return [
        { text: s.interrupted ? 'Serie interrotta' : 'Tempo scaduto', size: 0.85, weight: 700 },
        { text: `${s.score} punti · livello ${s.levelReached}`, size: 1.05, weight: 800 },
        { text: `Colpiti ${s.hits} · sfuggiti ${s.escaped} · colpi a segno ${s.accuracyPct ?? '—'}%`, size: 0.56, color: MUTED },
        { text: `Errore di profondità ${s.medianErrorCm ?? '—'} cm · colore sbagliato ${s.wrongColorShots}`, size: 0.56, color: MUTED },
        { text: saveStatus, size: 0.58, color: saveStatus.includes('✓') ? '#3ddc84' : '#ffb36b' },
        { text: vr ? 'Grilletto: nuova serie (ricalibra) · Grip: esci' : 'Invio: nuova serie', size: 0.62, color: ACCENT, weight: 700 },
      ];
    }
    return [
      { text: state === 'ready' ? 'Pronti…' : `${series.score} ${series.score === 1 ? 'punto' : 'punti'}`, size: 1.15, weight: 800 },
      { text: `${formatClock(remainingS)} · livello ${level}`, size: 0.8, color: '#7fe9ff', weight: 700 },
      ...(vr ? legend : []),
      { text: vr ? 'Grip tenuto premuto: interrompi' : 'Esc: interrompi', size: 0.5, color: '#9fb1c9' },
      ...note,
    ];
  }

  function updateHud(state) {
    const key = `${state}|${series.score}|${Math.ceil(remainingS)}|${level}|${saveStatus}|${message}|${renderer.xr.isPresenting}`;
    if (key === lastHudKey) return;
    lastHudKey = key;
    panel.draw(panelLines(state));
  }

  // --- Anteprima desktop ---------------------------------------------------------
  function resetDesktopCamera() {
    camera.position.set(0, EYE_HEIGHT_DESKTOP, 0.4);
    camera.rotation.set(-0.04, 0, 0, 'YXZ');
  }
  resetDesktopCamera();

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  function setPointer(event) {
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    desktop.ray = raycaster.ray.clone();
  }
  function onPointerMove(event) {
    if (renderer.xr.isPresenting) return;
    setPointer(event);
  }
  function onPointerDown(event) {
    if (renderer.xr.isPresenting) return;
    audio.unlock();
    setPointer(event);
    if (series.state === 'idle' || series.state === 'summary') {
      handleTrigger();
      return;
    }
    desktop.color = event.button === 2 ? 'orange' : 'blue';
    fire(desktopAim(desktop.color));
  }
  function onWheel(event) {
    if (renderer.xr.isPresenting) return;
    event.preventDefault();
    desktop.depth = Math.min(DEPTH_MAX_M, Math.max(DEPTH_MIN_M, desktop.depth - event.deltaY * 0.01));
  }
  function onContextMenu(event) {
    event.preventDefault();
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
  renderer.domElement.addEventListener('wheel', onWheel, { passive: false });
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
    updateAim();
    const frame = series.update(t);
    remainingS = frame.remainingS;
    level = frame.level;
    handleEvents(frame.events, t);
    if (frame.completed) onCompleted(frame.completed);
    syncTargets(frame.targets);
    syncShots(frame.shots);
    syncEffects(t);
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
      drill: 'neuro_intercept',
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
    series = createInterceptSeries({ settings, body });
    clearScene();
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
    series = createInterceptSeries({ settings, body });
    clearScene();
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
