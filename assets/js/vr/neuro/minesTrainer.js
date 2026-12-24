// VR Lab · Disinnesco — rendering, controller, suoni e anteprima desktop.
//
// In VR il primo grilletto, con le braccia tese in avanti, calibra il corpo
// (come Lampo e Filtro). Poi le mine compaiono da sole attorno all'atleta:
// si disinnescano toccandole con il controller prima che diventino rosse.
// Nell'anteprima desktop si clicca sulle mine.
import * as THREE from 'three';
import { createPanel } from '../hud.js?v=1.3.24';
import { HAND_RADIUS_M, calibrateBody, defaultBody } from './targetEngine.js?v=1.3.24';
import { MINE_RADIUS_M, createMinesSeries } from './minesDrill.js?v=1.3.24';

const EYE_HEIGHT_DESKTOP = 1.7;
const INTERRUPT_HOLD_S = 0.5;
const ACCENT = '#ffe14d';
const MUTED = '#c9d6ea';

function createMinesAudio() {
  let ctx = null;
  function unlock() {
    try {
      ctx ??= new (window.AudioContext || window.webkitAudioContext)();
      if (ctx.state === 'suspended') void ctx.resume();
    } catch (_) { ctx = null; }
  }
  function beep(freq, seconds, level = 0.2, type = 'sine') {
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
  function boom() {
    if (!ctx) return;
    const seconds = 0.7;
    const buffer = ctx.createBuffer(1, Math.round(ctx.sampleRate * seconds), ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) {
      const t = i / ctx.sampleRate;
      data[i] = (Math.random() * 2 - 1) * Math.exp(-t / 0.12) + 0.6 * Math.sin(2 * Math.PI * 55 * t) * Math.exp(-t / 0.25);
    }
    const source = ctx.createBufferSource();
    const gain = ctx.createGain();
    gain.gain.value = 0.45;
    source.buffer = buffer;
    source.connect(gain).connect(ctx.destination);
    source.start();
  }
  return {
    unlock,
    spawn: () => beep(520, 0.05, 0.05),
    defuse: points => beep(600 + 220 * points, 0.08, 0.2),
    boom,
  };
}

export function createMinesTrainer({ host, settings, onSeriesComplete, onEnd, onDiagnostics }) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(host.clientWidth, host.clientHeight);
  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType('local-floor');
  renderer.xr.setFoveation(1);
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b1420);
  scene.fog = new THREE.Fog(0x0b1420, 6, 18);
  scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x1a2333, 1.2));
  const sun = new THREE.DirectionalLight(0xffffff, 0.9);
  sun.position.set(1, 3, 2);
  scene.add(sun);

  const camera = new THREE.PerspectiveCamera(70, host.clientWidth / host.clientHeight, 0.05, 60);
  const rig = new THREE.Group();
  rig.add(camera);
  scene.add(rig);

  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(9, 64).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: 0x112a36, roughness: 0.95 }),
  );
  const grid = new THREE.GridHelper(18, 36, 0x1f4a5e, 0x163447);
  grid.position.y = 0.002;
  scene.add(floor, grid);

  // Anello a terra attorno ai piedi: ricorda di restare fermi al centro.
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.42, 0.46, 48).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xffc23d, transparent: true, opacity: 0.8 }),
  );
  ring.position.y = 0.006;
  scene.add(ring);

  // --- Mine ------------------------------------------------------------------------
  let body = defaultBody(EYE_HEIGHT_DESKTOP);
  const mineGeometry = new THREE.IcosahedronGeometry(MINE_RADIUS_M, 1);
  const spikeGeometry = new THREE.ConeGeometry(0.012, 0.035, 6);
  const mineMeshes = new Map();
  const effects = [];
  const heatColor = new THREE.Color();

  function makeMine(id) {
    const material = new THREE.MeshStandardMaterial({ color: 0x3ddc4a, emissive: 0x3ddc4a, emissiveIntensity: 0.4, roughness: 0.5, flatShading: true });
    const mesh = new THREE.Mesh(mineGeometry, material);
    // Spine sui vertici dell'icosaedro di base.
    const base = new THREE.IcosahedronGeometry(1, 0).getAttribute('position');
    const seen = new Set();
    for (let i = 0; i < base.count; i += 1) {
      const v = new THREE.Vector3().fromBufferAttribute(base, i).normalize();
      const key = v.toArray().map(n => n.toFixed(2)).join();
      if (seen.has(key)) continue;
      seen.add(key);
      const spike = new THREE.Mesh(spikeGeometry, material);
      spike.position.copy(v).multiplyScalar(MINE_RADIUS_M + 0.01);
      spike.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), v);
      mesh.add(spike);
    }
    mesh.userData.mineId = id;
    return mesh;
  }

  function syncMines(list, t) {
    const seen = new Set();
    for (const mine of list) {
      seen.add(mine.id);
      let mesh = mineMeshes.get(mine.id);
      if (!mesh) {
        mesh = makeMine(mine.id);
        mesh.position.set(mine.position.x, mine.position.y, mine.position.z);
        mesh.rotation.set(Math.random() * 3, Math.random() * 3, 0);
        mineMeshes.set(mine.id, mesh);
        scene.add(mesh);
      }
      // Da verde (120°) a rosso (0°); nell'ultimo quarto lampeggia.
      heatColor.setHSL((1 - mine.heat) * 0.33, 0.9, 0.5);
      mesh.material.color.copy(heatColor);
      mesh.material.emissive.copy(heatColor);
      const blink = mine.heat > 0.75 ? 0.25 * Math.max(0, Math.sin(t * 22)) : 0;
      mesh.material.emissiveIntensity = 0.4 + mine.heat * 0.6 + blink;
      const grow = Math.min(1, (t - (mesh.userData.bornAt ??= t)) / 0.15);
      mesh.scale.setScalar(grow * (1 + 0.12 * mine.heat));
      mesh.rotation.y += 0.01;
    }
    for (const [id, mesh] of mineMeshes) {
      if (!seen.has(id)) {
        scene.remove(mesh);
        mesh.material.dispose();
        mineMeshes.delete(id);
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
      if (fx.kind === 'fall') {
        fx.velocity.y -= 9.81 * 0.016;
        fx.object.position.addScaledVector(fx.velocity, 0.016);
        fx.object.material.opacity = 1 - k;
      } else if (fx.kind === 'blast') {
        fx.object.scale.setScalar(1 + 6 * k);
        fx.object.material.opacity = 0.8 * (1 - k);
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

  function labelSprite(text, color) {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    ctx.font = '800 76px system-ui, -apple-system, "Segoe UI", sans-serif';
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

  // Lampo rosso attorno alla testa quando una mina esplode.
  const flashMaterial = new THREE.MeshBasicMaterial({ color: 0xff3b2f, transparent: true, opacity: 0, side: THREE.BackSide, depthTest: false });
  const flash = new THREE.Mesh(new THREE.SphereGeometry(0.3, 16, 12), flashMaterial);
  flash.renderOrder = 20;
  camera.add(flash);
  let flashUntil = 0;

  function mineFeedback(event, t) {
    const p = event.trial.position;
    const position = new THREE.Vector3(p.x, p.y, p.z);
    if (event.type === 'defused') {
      const shell = new THREE.Mesh(mineGeometry, new THREE.MeshStandardMaterial({ color: 0x2a3038, roughness: 0.8, transparent: true }));
      shell.position.copy(position);
      addEffect(shell, 'fall', 0.7, t, { velocity: new THREE.Vector3(0, 0.6, 0) });
      const label = labelSprite(`+${event.trial.points}`, '#3ddc84');
      label.position.copy(position).add(new THREE.Vector3(0, 0.12, 0));
      addEffect(label, 'label', 0.7, t);
    } else if (event.type === 'exploded') {
      const blast = new THREE.Mesh(new THREE.SphereGeometry(MINE_RADIUS_M, 20, 14), new THREE.MeshBasicMaterial({ color: 0xff5a2a, transparent: true }));
      blast.position.copy(position);
      addEffect(blast, 'blast', 0.5, t);
      flashUntil = t + 0.35;
    }
  }

  const panel = createPanel({ width: 2.2, height: 1.0 });
  panel.mesh.position.set(0, 2.6, -3.4);
  panel.mesh.lookAt(0, 1.6, 0);
  scene.add(panel.mesh);

  const audio = createMinesAudio();
  let series = createMinesSeries({ settings, body });
  let saveStatus = '';
  let lastHudKey = '';
  let message = '';

  // --- Controller ------------------------------------------------------------------
  const controllers = [];
  const grips = [];
  const handMaterial = new THREE.MeshBasicMaterial({ color: 0x4fb6ff, transparent: true, opacity: 0.35, depthWrite: false });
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

  function haptic(hand, intensity = 0.5, ms = 40) {
    const targets = hand ? [grips.findIndex(g => g.userData.hand === hand)] : [0, 1];
    for (const index of targets) {
      try { controllers[index >= 0 ? index : 0]?.userData.source?.gamepad?.hapticActuators?.[0]?.pulse?.(intensity, ms); } catch (_) {}
    }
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
    series = createMinesSeries({ settings, body });
    series.start(now());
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
    logEvent(`serie chiusa: ${result.session.summary.score} punti, ${result.session.summary.defused} mine`);
    Promise.resolve(onSeriesComplete?.(result.session))
      .then(outcome => {
        saveStatus = outcome?.saved ? 'Sessione salvata ✓' : 'Salvataggio non riuscito: sessione in coda, verrà ritentata';
      })
      .catch(() => { saveStatus = 'Salvataggio non riuscito'; })
      .finally(() => { lastHudKey = ''; });
  }

  function handleEvents(events, t) {
    for (const event of events) {
      if (event.type === 'spawn') {
        audio.spawn();
      } else if (event.type === 'defused') {
        audio.defuse(event.trial.points);
        haptic(event.trial.hand);
        mineFeedback(event, t);
      } else if (event.type === 'exploded') {
        audio.boom();
        haptic('', 1, 250);
        mineFeedback(event, t);
      }
    }
  }

  // --- HUD --------------------------------------------------------------------------
  function panelLines(state) {
    const vr = renderer.xr.isPresenting;
    const note = message ? [{ text: message, size: 0.68, color: '#ffb36b', weight: 700 }] : [];
    if (state === 'idle') {
      return [
        { text: 'Disinnesco', size: 1.25, weight: 800 },
        { text: 'Tocca le mine prima che diventino rosse', size: 0.76, color: MUTED },
        { text: 'compaiono anche ai lati, in alto e in basso, sempre più fitte', size: 0.62, color: MUTED },
        ...note,
        vr
          ? { text: 'Braccia tese in avanti, all’altezza delle spalle: grilletto', size: 0.76, color: ACCENT, weight: 700 }
          : { text: 'Invio o clic: inizia · clic sulle mine per disinnescarle', size: 0.68, color: ACCENT, weight: 700 },
      ];
    }
    if (state === 'summary') {
      const s = series.summary;
      return [
        { text: s.interrupted ? 'Serie interrotta' : 'Esplosa!', size: 0.95, weight: 700, color: s.interrupted ? '#ffffff' : '#ff6b5a' },
        { text: `${s.score} punti · ${Math.round(s.durationS)} s`, size: 1.15, weight: 800 },
        { text: `Mine disinnescate ${s.defused} · fino a ${s.maxActive} insieme`, size: 0.62, color: MUTED },
        { text: `Tempo mediano ${s.medianDefuseMs ?? '—'} ms · priorità giusta ${s.priorityPct ?? '—'}%`, size: 0.62, color: MUTED },
        { text: saveStatus, size: 0.64, color: saveStatus.includes('✓') ? '#3ddc84' : '#ffb36b' },
        { text: vr ? 'Grilletto: nuova serie (ricalibra) · Grip: esci' : 'Invio o clic: nuova serie', size: 0.68, color: ACCENT, weight: 700 },
      ];
    }
    const lives = settings.lives > 1 ? [{ text: '●'.repeat(series.lives) + '○'.repeat(settings.lives - series.lives), size: 0.85, color: '#3ddc84', weight: 700 }] : [];
    return [
      { text: state === 'ready' ? 'Pronti…' : `${series.score} punti`, size: 1.25, weight: 800 },
      ...lives,
      { text: `Mine disinnescate ${series.trials.filter(tr => tr.outcome === 'defused').length}`, size: 0.66, color: MUTED },
      { text: vr ? 'Grip tenuto premuto: interrompi' : 'Esc: interrompi', size: 0.55, color: '#9fb1c9' },
      ...note,
    ];
  }

  function updateHud(state) {
    const key = `${state}|${series.score}|${series.lives}|${series.trials.length}|${saveStatus}|${message}|${renderer.xr.isPresenting}`;
    if (key === lastHudKey) return;
    lastHudKey = key;
    panel.draw(panelLines(state));
  }

  // --- Anteprima desktop ---------------------------------------------------------
  function resetDesktopCamera() {
    camera.position.set(0, EYE_HEIGHT_DESKTOP, 0.55);
    camera.rotation.set(-0.2, 0, 0, 'YXZ');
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
    const hits = raycaster.intersectObjects([...mineMeshes.values()], true);
    if (!hits.length) return;
    let object = hits[0].object;
    while (object && object.userData.mineId == null) object = object.parent;
    const result = object ? series.clickMine(now(), object.userData.mineId) : null;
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
    syncMines(frame.mines, t);
    flashMaterial.opacity = t < flashUntil ? 0.45 * ((flashUntil - t) / 0.35) : 0;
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
      drill: 'neuro_mines',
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
    series = createMinesSeries({ settings, body });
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
    series = createMinesSeries({ settings, body });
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
  };
}
