// VR Lab · Filtro — rendering, controller, suoni e anteprima desktop.
//
// In VR il primo grilletto, con le braccia tese in avanti, calibra il corpo
// (come Lampo). Poi i cubi arrivano da soli, dritti lungo la corsia, nei
// quattro quadranti attorno al riquadro delle frecce: si colpiscono con il
// controller quelli indicati dalle frecce, si lasciano passare gli altri. Quando
// la regola ruota, ruota tutto il tunnel da cui escono i cubi, con le frecce e i
// quadranti; i cubi restano dritti. Nell'anteprima desktop si clicca sui cubi
// quando sono vicini.
import * as THREE from 'three';
import { createPanel } from '../hud.js?v=1.3.29';
import { HAND_RADIUS_M, calibrateBody, defaultBody } from './targetEngine.js?v=1.3.29';
import {
  COLORS,
  CUBE_SIZE_M,
  SPAWN_Z,
  arrivalFrame,
  createFilterSeries,
  levelMultiplier,
} from './filterDrill.js?v=1.3.29';

const EYE_HEIGHT_DESKTOP = 1.7;
const INTERRUPT_HOLD_S = 0.5;
const ACCENT = '#ffe14d';
const MUTED = '#c9d6ea';

function createFilterAudio() {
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
    hit: points => beep(700 + 90 * points, 0.1, 0.2),
    wrong: () => beep(150, 0.3, 0.28, 'sawtooth'),
    miss: () => beep(220, 0.2, 0.22, 'triangle'),
    rule: () => { beep(660, 0.12, 0.16); beep(990, 0.16, 0.16, 'sine', 0.12); },
  };
}

// Riquadro di una freccia (canvas → texture): cornice bianca e freccia colorata.
function arrowTexture(color, baseDeg) {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'rgba(8, 16, 30, 0.75)';
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 14;
  ctx.strokeRect(10, 10, size - 20, size - 20);
  ctx.translate(size / 2, size / 2);
  ctx.rotate((-baseDeg * Math.PI) / 180); // canvas: y verso il basso
  ctx.fillStyle = COLORS[color]?.css || '#ffffff';
  ctx.beginPath();
  ctx.moveTo(78, 0);
  ctx.lineTo(10, -60);
  ctx.lineTo(10, -24);
  ctx.lineTo(-74, -24);
  ctx.lineTo(-74, 24);
  ctx.lineTo(10, 24);
  ctx.lineTo(10, 60);
  ctx.closePath();
  ctx.fill();
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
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

export function createFilterTrainer({ host, settings, onSeriesComplete, onEnd, onDiagnostics }) {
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

  // Pavimento fermo (riferimento per l'equilibrio) e anello da cui arrivano i cubi.
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(14, 30).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: 0x10263a, roughness: 0.95 }),
  );
  floor.position.z = -10;
  const grid = new THREE.GridHelper(30, 60, 0x1f4a5e, 0x173247);
  grid.position.set(0, 0.002, -10);
  scene.add(floor, grid);
  // Tunnel di luce attorno all'asse dei cubi: telaio quadrato ogni 2 m e travi
  // lungo i bordi, rosa e azzurre. Quando la regola ruota, ruota il tunnel intero
  // (con le frecce e la disposizione dei cubi) attorno all'asse di vista.
  const tube = new THREE.Group();
  const TUBE_HALF = 1.05;
  const TUBE_NEAR = -1.2;
  const TUBE_FAR = SPAWN_Z - 1;
  {
    const points = [];
    const seg = (x1, y1, z1, x2, y2, z2) => points.push(x1, y1, z1, x2, y2, z2);
    const h = TUBE_HALF;
    for (let z = TUBE_NEAR; z >= TUBE_FAR; z -= 2) {
      seg(-h, -h, z, h, -h, z); seg(h, -h, z, h, h, z); seg(h, h, z, -h, h, z); seg(-h, h, z, -h, -h, z);
    }
    const frameGeometry = new THREE.BufferGeometry();
    frameGeometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    tube.add(new THREE.LineSegments(frameGeometry, new THREE.LineBasicMaterial({ color: 0x6f7dff, transparent: true, opacity: 0.45 })));
    const length = TUBE_NEAR - TUBE_FAR;
    const beams = [
      [-h, -h, COLORS.pink.hex], [h, -h, COLORS.blue.hex], [h, h, COLORS.pink.hex], [-h, h, COLORS.blue.hex],
      [0, -h, '#e8fbff'], [h, 0, '#e8fbff'], [0, h, '#e8fbff'], [-h, 0, '#e8fbff'],
    ];
    for (const [x, y, color] of beams) {
      const corner = x !== 0 && y !== 0;
      const beam = new THREE.Mesh(
        new THREE.BoxGeometry(corner ? 0.05 : 0.03, corner ? 0.05 : 0.03, length),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: corner ? 0.95 : 0.5 }),
      );
      beam.position.set(x, y, (TUBE_NEAR + TUBE_FAR) / 2);
      tube.add(beam);
    }
  }
  scene.add(tube);
  let tubeAngle = 0;
  let targetAngle = 0;
  const portal = new THREE.Mesh(
    new THREE.TorusGeometry(0.55, 0.025, 10, 64),
    new THREE.MeshBasicMaterial({ color: 0x2de0c8 }),
  );
  scene.add(portal);

  // --- Regola: due riquadri con le frecce, al centro dei quattro quadranti --------
  // I cubi passano attorno al riquadro: deve stare dentro lo spazio libero tra i
  // quadranti (cubi a ±0,38 × portata in orizzontale e ±0,30 in verticale).
  let body = defaultBody(EYE_HEIGHT_DESKTOP);
  const ruleGroup = new THREE.Group();
  const boxSize = 0.13;
  const boxes = [-1, 1].map(side => {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(boxSize, boxSize),
      new THREE.MeshBasicMaterial({ transparent: true }),
    );
    mesh.position.x = side * (boxSize / 2 + 0.01);
    ruleGroup.add(mesh);
    return mesh;
  });
  ruleGroup.visible = false;
  scene.add(ruleGroup);
  let shownRuleKey = '';

  function layoutBody() {
    const frame = arrivalFrame(body);
    ruleGroup.position.set(0, frame.center.y, -2.2);
    ruleGroup.lookAt(0, frame.center.y, 0);
    tube.position.set(0, frame.center.y, 0);
    portal.position.set(0, frame.center.y + 0.35, SPAWN_Z - 0.3);
    shownRuleKey = ''; // lookAt azzera la rotazione: la regola va riapplicata
  }

  function showRule(rule) {
    const key = rule ? JSON.stringify(rule) : '';
    if (key === shownRuleKey) return;
    shownRuleKey = key;
    if (!rule) return;
    rule.arrows.forEach((arrow, i) => {
      boxes[i].material.map?.dispose();
      boxes[i].material.map = arrowTexture(arrow.color, arrow.baseDeg);
      boxes[i].material.needsUpdate = true;
    });
    targetAngle = (rule.rotationDeg * Math.PI) / 180;
  }

  // Il tunnel e le frecce raggiungono la nuova inclinazione in circa mezzo secondo.
  function turnTube(dt) {
    tubeAngle += (targetAngle - tubeAngle) * Math.min(1, dt * 7);
    if (Math.abs(targetAngle - tubeAngle) < 0.001) tubeAngle = targetAngle;
    tube.rotation.z = tubeAngle;
    ruleGroup.rotation.z = tubeAngle;
  }

  // --- Cubi -------------------------------------------------------------------------
  const cubeGeometry = new THREE.BoxGeometry(CUBE_SIZE_M, CUBE_SIZE_M, CUBE_SIZE_M);
  const cubeMaterials = Object.fromEntries(Object.entries(COLORS).map(([key, c]) => [
    key,
    new THREE.MeshStandardMaterial({ color: c.hex, emissive: c.hex, emissiveIntensity: 0.55, roughness: 0.35 }),
  ]));
  const cubeMeshes = new Map();
  const effects = []; // { object, until, kind, velocity? }

  function syncCubes(list, t) {
    const seen = new Set();
    for (const cube of list) {
      seen.add(cube.id);
      let mesh = cubeMeshes.get(cube.id);
      if (!mesh) {
        mesh = new THREE.Mesh(cubeGeometry, cubeMaterials[cube.color]);
        mesh.userData.cubeId = cube.id;
        cubeMeshes.set(cube.id, mesh);
        scene.add(mesh);
      }
      mesh.position.set(cube.position.x, cube.position.y, cube.position.z);
    }
    for (const [id, mesh] of cubeMeshes) {
      if (!seen.has(id)) {
        scene.remove(mesh);
        cubeMeshes.delete(id);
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
        fx.object.rotation.x += 0.08;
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

  function cubeFeedback(event, t) {
    const p = event.trial.contact || cubeMeshes.get(event.cube.id)?.position || event.cube.arrival;
    const position = new THREE.Vector3(p.x, p.y, p.z);
    if (event.type === 'hit') {
      const color = COLORS[event.cube.color].hex;
      const burst = new THREE.Mesh(cubeGeometry, new THREE.MeshBasicMaterial({ color, transparent: true }));
      burst.position.copy(position);
      addEffect(burst, 'burst', 0.25, t);
      const label = labelSprite(`+${event.trial.points}`, COLORS[event.cube.color].css);
      label.position.copy(position).add(new THREE.Vector3(0.12, 0.15, 0));
      addEffect(label, 'label', 0.8, t);
    } else if (event.type === 'wrong') {
      const grey = new THREE.Mesh(cubeGeometry, new THREE.MeshStandardMaterial({ color: 0x55606e, roughness: 0.8 }));
      grey.position.copy(position);
      addEffect(grey, 'fall', 0.9, t, { velocity: new THREE.Vector3(0, 1.2, -0.6) });
      const label = labelSprite('sbagliato', '#ff6b5a');
      label.position.copy(position).add(new THREE.Vector3(0, 0.2, 0));
      addEffect(label, 'label', 0.9, t);
    } else if (event.type === 'miss') {
      const label = labelSprite('mancato', '#ffa94d');
      const a = event.cube.arrival;
      label.position.set(a.x, a.y + 0.2, a.z);
      addEffect(label, 'label', 0.9, t);
    }
  }

  const panel = createPanel({ width: 2.2, height: 1.0 });
  panel.mesh.position.set(0, 2.5, -3.2);
  panel.mesh.lookAt(0, 1.6, 0);
  scene.add(panel.mesh);

  const audio = createFilterAudio();
  let series = createFilterSeries({ settings, body });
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
    series = createFilterSeries({ settings, body });
    layoutBody();
    series.start(now());
    audio.rule();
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
    logEvent(`serie chiusa: ${result.session.summary.score} punti, ${result.session.trials.length} cubi`);
    Promise.resolve(onSeriesComplete?.(result.session))
      .then(outcome => {
        saveStatus = outcome?.saved ? 'Sessione salvata ✓' : 'Salvataggio non riuscito: sessione in coda, verrà ritentata';
      })
      .catch(() => { saveStatus = 'Salvataggio non riuscito'; })
      .finally(() => { lastHudKey = ''; });
  }

  function handleEvents(events, t) {
    for (const event of events) {
      if (event === 'rule') {
        audio.rule();
        message = '';
      } else if (event.type === 'hit') {
        audio.hit(event.trial.points);
        haptic(event.trial.hand, 0.5, 50);
        cubeFeedback(event, t);
      } else if (event.type === 'wrong') {
        audio.wrong();
        haptic(event.trial.hand, 1, 140);
        cubeFeedback(event, t);
      } else if (event.type === 'miss') {
        audio.miss();
        cubeFeedback(event, t);
      }
    }
  }

  // --- HUD --------------------------------------------------------------------------
  function livesText() {
    const total = settings.lives;
    return '●'.repeat(series.lives) + '○'.repeat(Math.max(0, total - series.lives));
  }

  function panelLines(state) {
    const vr = renderer.xr.isPresenting;
    const note = message ? [{ text: message, size: 0.68, color: '#ffb36b', weight: 700 }] : [];
    if (state === 'idle') {
      return [
        { text: 'Filtro', size: 1.3, weight: 800 },
        { text: 'Colpisci solo i cubi indicati dalle due frecce', size: 0.74, color: MUTED },
        { text: 'freccia = cubi di quel colore che arrivano da quella parte', size: 0.62, color: MUTED },
        ...note,
        vr
          ? { text: 'Braccia tese in avanti, all’altezza delle spalle: grilletto', size: 0.76, color: ACCENT, weight: 700 }
          : { text: 'Invio o clic: inizia · clic sui cubi giusti quando sono vicini', size: 0.66, color: ACCENT, weight: 700 },
      ];
    }
    if (state === 'summary') {
      const s = series.summary;
      return [
        { text: s.interrupted ? 'Serie interrotta' : 'Serie conclusa', size: 0.95, weight: 700 },
        { text: `${s.score} punti · livello ${s.levelReached}`, size: 1.15, weight: 800 },
        { text: `Precisione ${s.accuracyPct ?? '—'}% · colpi sbagliati ${s.wrong} · mancati ${s.misses}`, size: 0.6, color: MUTED },
        { text: `Serie migliore ${s.maxStreak} · ${s.trialCount} cubi in ${Math.round(s.durationS)} s`, size: 0.6, color: MUTED },
        { text: saveStatus, size: 0.64, color: saveStatus.includes('✓') ? '#3ddc84' : '#ffb36b' },
        { text: vr ? 'Grilletto: nuova serie (ricalibra) · Grip: esci' : 'Invio o clic: nuova serie', size: 0.68, color: ACCENT, weight: 700 },
      ];
    }
    return [
      { text: `${series.score} punti`, size: 1.25, weight: 800 },
      { text: livesText(), size: 0.9, color: '#3ddc84', weight: 700 },
      { text: `Livello ${series.level} · punti ×${levelMultiplier(series.level)} · serie ${series.streak}`, size: 0.66, color: MUTED },
      state === 'rule'
        ? { text: 'Nuova regola: guarda le frecce', size: 0.78, color: ACCENT, weight: 700 }
        : { text: vr ? 'Grip tenuto premuto: interrompi' : 'Esc: interrompi', size: 0.55, color: '#9fb1c9' },
      ...note,
    ];
  }

  function updateHud(state) {
    const key = `${state === 'play' || state === 'clearing' ? 'run' : state}|${series.score}|${series.lives}|${series.level}|${series.streak}|${saveStatus}|${message}|${renderer.xr.isPresenting}`;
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
    const hits = raycaster.intersectObjects([...cubeMeshes.values()], false);
    if (!hits.length) return;
    const result = series.clickCube(now(), hits[0].object.userData.cubeId);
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
  let lastFrameAt = now();
  function drawFrame() {
    const t = now();
    const dt = Math.min(0.1, t - lastFrameAt);
    lastFrameAt = t;
    checkGripHold();
    const frame = series.update(t, handPositions());
    handleEvents(frame.events, t);
    if (frame.completed) onCompleted(frame.completed);

    const state = series.state;
    syncCubes(frame.cubes, t);
    const active = state !== 'idle' && state !== 'summary';
    ruleGroup.visible = active && Boolean(series.rule);
    if (ruleGroup.visible) {
      showRule(series.rule);
      // Durante la pausa la regola nuova pulsa.
      const pulse = state === 'rule' ? 1.15 + 0.1 * Math.sin(t * 12) : 1;
      ruleGroup.scale.setScalar(pulse);
    }
    if (!ruleGroup.visible) targetAngle = 0; // a serie ferma il tunnel torna dritto
    turnTube(dt);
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
      drill: 'neuro_filter',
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
    series = createFilterSeries({ settings, body });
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
    series = createFilterSeries({ settings, body });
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
