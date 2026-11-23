// VR Lab · Palla in salita — rendering, controller, suoni e anteprima desktop.
//
// In VR il primo grilletto fissa la partenza: la posizione della testa diventa
// il cerchio di partenza (0,5 m dietro il centro della linea di fondo) e lo
// sguardo la direzione della rete. Poi tutto avviene da solo: la palla parte
// quando il giocatore è fermo nel cerchio, si colpisce toccandola con il
// controller (con qualsiasi mano), si torna nel cerchio per la palla successiva.
import * as THREE from 'three';
import { COURT } from '../ballPhysics.js?v=1.3.18';
import { buildScene, setPath } from '../court.js?v=1.3.18';
import { createPanel } from '../hud.js?v=1.3.18';
import { frameFrom } from '../height/calibration.js?v=1.3.18';
import { createRisingAudio } from './risingAudio.js?v=1.3.18';
import {
  HIT_RADIUS_M,
  OUTCOMES,
  RISING_DIFFICULTIES,
  START,
  ballPositionAt,
  createRisingSeries,
} from './risingDrill.js?v=1.3.18';

const EYE_HEIGHT_DESKTOP = 1.7;
const INTERRUPT_HOLD_S = 0.5;
const DESKTOP_SPEED = 2.6; // m/s
const LANE_HALF_WIDTH = 1.0;
const HAND_RADIUS = HIT_RADIUS_M - 0.0335;
const ACCENT = '#ffe14d';
const MUTED = '#c9d6ea';
const OUTCOME_COLORS = { rising: '#3ddc84', apex: '#ffe14d', falling: '#ff6b5a', miss: '#ff6b5a' };

export function formatScore(score) {
  if (score == null) return '—';
  return score > 0 ? `+${Math.round(score)}` : `${Math.round(score)}`;
}

// deltaMs > 0: contatto dopo l'istante ideale.
export function describeDelta(ms) {
  if (ms == null) return '—';
  if (Math.abs(ms) < 10) return 'sul tempo ideale';
  return ms < 0 ? `${Math.round(-ms)} ms prima dell’ideale` : `${Math.round(ms)} ms dopo l’ideale`;
}

function leadLabel(leadS) {
  return `${String(leadS).replace('.', ',')} s`;
}

export function createRisingTrainer({ host, settings, onSeriesComplete, onEnd, onDiagnostics }) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(host.clientWidth, host.clientHeight);
  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType('local-floor');
  renderer.xr.setFoveation(1);
  host.appendChild(renderer.domElement);

  const camera = new THREE.PerspectiveCamera(70, host.clientWidth / host.clientHeight, 0.05, 120);
  const rig = new THREE.Group();
  rig.add(camera);

  const world = buildScene();
  const { scene, ball, ballShadow } = world;
  scene.add(rig);
  // Palla ben visibile: alone più marcato e ombra sempre presente.
  const halo = ball.children[0];
  if (halo) {
    halo.material.opacity = 0.8;
    halo.scale.multiplyScalar(1.4);
  }

  // --- Oggetti della scena -----------------------------------------------------
  const launcher = new THREE.Group();
  const launcherBody = new THREE.Mesh(
    new THREE.BoxGeometry(0.55, 0.7, 0.7),
    new THREE.MeshStandardMaterial({ color: 0x23272e, roughness: 0.6 }),
  );
  launcherBody.position.y = 0.35;
  const launcherHopper = new THREE.Mesh(
    new THREE.CylinderGeometry(0.34, 0.22, 0.3, 20, 1, true),
    new THREE.MeshStandardMaterial({ color: 0x3b4350, side: THREE.DoubleSide }),
  );
  launcherHopper.position.y = 0.85;
  const launcherTube = new THREE.Mesh(
    new THREE.CylinderGeometry(0.06, 0.07, 0.45, 16),
    new THREE.MeshStandardMaterial({ color: 0xd8dde4, metalness: 0.4, roughness: 0.4 }),
  );
  launcherTube.rotation.x = Math.PI / 2 - 0.5;
  launcherTube.position.set(0, 0.92, 0.3);
  launcher.add(launcherBody, launcherHopper, launcherTube);
  scene.add(launcher);

  // Cerchio di partenza: anello + disco che si riempie mentre si resta fermi.
  const startRing = new THREE.Mesh(
    new THREE.RingGeometry(START.radiusM - 0.04, START.radiusM, 48).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x7fb6ff, transparent: true, opacity: 0.9, depthWrite: false }),
  );
  const startFill = new THREE.Mesh(
    new THREE.CircleGeometry(START.radiusM - 0.04, 48).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x3ddc84, transparent: true, opacity: 0.45, depthWrite: false }),
  );
  startRing.position.set(0, 0.006, START.z);
  startFill.position.set(0, 0.005, START.z);
  scene.add(startRing, startFill);

  // Corsia dello spazio libero richiesto davanti alla partenza.
  const laneMaterial = new THREE.LineDashedMaterial({ color: 0x7fb6ff, dashSize: 0.18, gapSize: 0.12 });
  const lane = new THREE.LineLoop(new THREE.BufferGeometry(), laneMaterial);
  scene.add(lane);
  function layoutLane() {
    const back = START.z + START.radiusM + 0.1;
    const front = START.z - settings.spaceM;
    lane.geometry.dispose();
    lane.geometry = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-LANE_HALF_WIDTH, 0.008, back),
      new THREE.Vector3(LANE_HALF_WIDTH, 0.008, back),
      new THREE.Vector3(LANE_HALF_WIDTH, 0.008, front),
      new THREE.Vector3(-LANE_HALF_WIDTH, 0.008, front),
    ]);
    lane.computeLineDistances();
    const cfg = RISING_DIFFICULTIES[settings.difficulty] || RISING_DIFFICULTIES.medium;
    launcher.position.set(0, 0, COURT.netZ - cfg.launcherBehindNetM);
  }

  // Feedback: traiettoria dopo il rimbalzo e punti ideale / apice / contatto.
  const feedback = new THREE.Group();
  const pathLine = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xffffff }));
  const dot = color => new THREE.Mesh(
    new THREE.SphereGeometry(0.045, 16, 12),
    new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true }),
  );
  const idealDot = dot(0x3ddc84);
  const apexDot = dot(0xffe14d);
  const hitDot = dot(0xff8a2a);
  for (const d of [idealDot, apexDot, hitDot]) d.renderOrder = 7;
  feedback.add(pathLine, idealDot, apexDot, hitDot);
  feedback.visible = false;
  scene.add(feedback);

  const panel = createPanel({ width: 2.6, height: 1.3 });
  panel.mesh.position.set(0, 2.25, -4.2);
  panel.mesh.lookAt(0, 1.6, START.z);
  scene.add(panel.mesh);

  const audio = createRisingAudio();
  let series = createRisingSeries({ settings });
  let saveStatus = '';
  let lastHudKey = '';
  let message = '';
  layoutLane();

  // --- Controller ------------------------------------------------------------------
  const controllers = [];
  const grips = [];
  const handMaterial = new THREE.MeshBasicMaterial({ color: 0xffe14d, transparent: true, opacity: 0.28, depthWrite: false });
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

    // La sfera gialla trasparente è la zona di contatto della mano.
    const grip = renderer.xr.getControllerGrip(i);
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.11, 12), handCoreMaterial);
    handle.rotation.x = Math.PI / 2 - 0.5;
    handle.position.set(0, -0.02, 0.03);
    const zone = new THREE.Mesh(new THREE.SphereGeometry(HAND_RADIUS, 20, 14), handMaterial);
    grip.add(handle, zone);
    rig.add(grip);
    grips.push(grip);
  }

  function haptic(index, intensity = 0.8, ms = 90) {
    try { controllers[index]?.userData.source?.gamepad?.hapticActuators?.[0]?.pulse?.(intensity, ms); } catch (_) {}
  }

  const headWorld = new THREE.Vector3();
  const handWorld = new THREE.Vector3();
  function headPosition() {
    camera.getWorldPosition(headWorld);
    return { x: headWorld.x, y: headWorld.y, z: headWorld.z };
  }
  function handPositions() {
    if (!renderer.xr.isPresenting) return [];
    return grips
      .map((grip, id) => {
        if (!controllers[id].userData.source) return null;
        grip.getWorldPosition(handWorld);
        return { id, hand: grip.userData.hand || '', x: handWorld.x, y: handWorld.y, z: handWorld.z };
      })
      .filter(Boolean);
  }

  // --- Partenza (calibrazione) -----------------------------------------------------
  const forward = new THREE.Vector3();
  function calibrateFromHead() {
    rig.position.set(0, 0, 0);
    rig.rotation.set(0, 0, 0);
    rig.updateMatrixWorld(true);
    camera.getWorldDirection(forward);
    forward.y = 0;
    if (forward.lengthSq() < 0.04) {
      message = 'Guarda verso la rete (non in basso) e premi di nuovo il grilletto.';
      return false;
    }
    forward.normalize();
    const frame = frameFrom({ x: camera.position.x, z: camera.position.z }, { x: forward.x, z: forward.z }, START.z);
    rig.rotation.set(0, frame.yaw, 0);
    rig.position.set(frame.offset.x, 0, frame.offset.z);
    rig.updateMatrixWorld(true);
    logEvent('partenza fissata');
    return true;
  }

  // --- Logica ---------------------------------------------------------------------
  function now() {
    return performance.now() / 1000;
  }

  function handleTrigger() {
    const state = series.state;
    message = '';
    if (state === 'idle' || state === 'summary') {
      if (renderer.xr.isPresenting && !calibrateFromHead()) {
        lastHudKey = '';
        return;
      }
      if (state === 'summary') saveStatus = '';
      clearFeedback();
      series.start(now());
    } else if ((state === 'waiting' || state === 'armed') && renderer.xr.isPresenting) {
      if (calibrateFromHead()) message = 'Partenza ricentrata.';
    }
    lastHudKey = '';
  }

  function handleInterrupt() {
    const result = series.interrupt(now());
    if (!result) return;
    if (result.type === 'completed') onCompleted(result);
    clearFeedback();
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
    Promise.resolve(onSeriesComplete?.(result.session))
      .then(outcome => {
        saveStatus = outcome?.saved ? 'Sessione salvata ✓' : 'Salvataggio non riuscito: sessione in coda, verrà ritentata';
      })
      .catch(() => { saveStatus = 'Salvataggio non riuscito'; })
      .finally(() => { lastHudKey = ''; });
  }

  function clearFeedback() {
    feedback.visible = false;
  }

  function showFeedback(trial) {
    const b = series.ball;
    if (!b) return;
    const steps = 40;
    const t0 = b.tBounce;
    const t1 = b.tSecondBounce;
    setPath(pathLine, Array.from({ length: steps + 1 }, (_, i) => ballPositionAt(b, t0 + ((t1 - t0) * i) / steps)));
    idealDot.position.set(b.ideal.x, b.ideal.y, b.ideal.z);
    apexDot.position.set(b.apex.x, b.apex.y, b.apex.z);
    hitDot.visible = Boolean(trial.hit);
    if (trial.hit) hitDot.position.set(trial.hit.x, trial.hit.y, trial.hit.z);
    feedback.visible = true;
  }

  function onTrial(trial) {
    showFeedback(trial);
    if (trial.hit) {
      audio.hit(trial.hit);
      const index = grips.findIndex(g => g.userData.hand && g.userData.hand === trial.hit.hand);
      haptic(index >= 0 ? index : 0, trial.outcome === 'rising' ? 0.9 : 0.5, trial.outcome === 'rising' ? 120 : 60);
    }
    audio.outcome(trial.outcome);
    logEvent(`palla ${trial.index}: ${trial.outcome} ${formatScore(trial.score)} (${trial.deltaMs ?? '—'} ms)`);
  }

  // --- HUD --------------------------------------------------------------------------
  function panelLines(state) {
    const total = settings.trialCount;
    const done = series.trials.length;
    const vr = renderer.xr.isPresenting;
    const note = message ? [{ text: message, size: 0.7, color: '#ffb36b', weight: 700 }] : [];
    if (state === 'idle') {
      return [
        { text: 'Palla in salita', size: 1.25, weight: 800 },
        { text: `Serie di ${total} palle · colpisci ${leadLabel(settings.leadS)} prima dell’apice`, size: 0.72, color: MUTED },
        { text: 'Avanza e tocca la palla con il controller mentre sale', size: 0.72, color: MUTED },
        ...note,
        vr
          ? { text: 'Fermo alla partenza, sguardo verso la rete: grilletto', size: 0.8, color: ACCENT, weight: 700 }
          : { text: 'Invio o clic: inizia · W/S avanti/indietro · Spazio: colpisci', size: 0.72, color: ACCENT, weight: 700 },
      ];
    }
    if (state === 'summary') {
      const s = series.summary;
      return [
        { text: s.interrupted ? `Serie interrotta · ${s.trialCount}/${s.plannedTrialCount} palle` : 'Serie completata', size: 1.05, weight: 700 },
        { text: `Punteggio medio ${formatScore(s.meanScore)} · mediano ${formatScore(s.medianScore)}`, size: 0.95, weight: 800 },
        { text: `In salita ${s.rising} · apice ${s.apex} · in discesa ${s.falling} · mancate ${s.misses}`, size: 0.7, color: MUTED },
        { text: `Scarto medio: ${describeDelta(s.meanDeltaMs)}`, size: 0.7, color: MUTED },
        { text: saveStatus, size: 0.7, color: saveStatus.includes('✓') ? '#3ddc84' : '#ffb36b' },
        { text: vr ? 'Grilletto: nuova serie · Grip: esci dalla VR' : 'Invio o clic: nuova serie', size: 0.75, color: ACCENT, weight: 700 },
      ];
    }
    const trial = series.lastTrial;
    if (!trial) {
      return [
        { text: `Palla 1/${total}`, size: 0.85, color: MUTED },
        { text: 'Entra nel cerchio di partenza', size: 1.1, weight: 700 },
        { text: 'e resta fermo: la palla parte poco dopo', size: 0.8 },
        ...note,
        { text: vr ? 'Grilletto: ricentra la partenza · grip tenuto: interrompi' : 'Esc: interrompi', size: 0.7, color: ACCENT, weight: 700 },
      ];
    }
    const outcomeText = trial.outcome === 'miss' ? 'Palla mancata' : `Colpita ${OUTCOMES[trial.outcome]}${trial.hit?.beforeBounce ? ' (al volo)' : ''}`;
    return [
      { text: `Palla ${trial.index}/${total}`, size: 0.8, color: MUTED },
      { text: `${formatScore(trial.score)}`, size: 1.6, weight: 800, color: OUTCOME_COLORS[trial.outcome] },
      { text: outcomeText, size: 0.85, weight: 700 },
      { text: trial.outcome === 'miss' ? 'La palla è passata senza contatto' : describeDelta(trial.deltaMs), size: 0.72, color: MUTED },
      { text: 'verde = ideale · giallo = apice · arancio = contatto', size: 0.62, color: '#9fb1c9' },
      ...note,
      { text: done >= total ? 'Riepilogo in arrivo…' : 'Torna nel cerchio per la prossima palla', size: 0.75, color: ACCENT, weight: 700 },
    ];
  }

  function updateHud(state) {
    const visible = state !== 'armed' && state !== 'flight';
    panel.mesh.visible = visible;
    if (!visible) return;
    const key = `${state}|${series.trials.length}|${saveStatus}|${message}|${renderer.xr.isPresenting}`;
    if (key === lastHudKey) return;
    lastHudKey = key;
    panel.draw(panelLines(state));
  }

  // --- Anteprima desktop ---------------------------------------------------------
  const keys = new Set();
  function resetDesktopCamera() {
    camera.position.set(0, EYE_HEIGHT_DESKTOP, START.z);
    camera.rotation.set(-0.12, 0, 0, 'YXZ');
  }
  resetDesktopCamera();

  function onKeyDown(event) {
    if (renderer.xr.isPresenting) return;
    if (event.target?.closest?.('input, select, textarea')) return;
    if (['KeyW', 'KeyS', 'KeyA', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.code)) {
      keys.add(event.code);
      event.preventDefault();
    } else if (event.code === 'Space') {
      event.preventDefault();
      audio.unlock();
      const trial = series.swing(now(), headPosition());
      if (trial) {
        onTrial(trial);
        lastHudKey = '';
      }
    } else if (event.code === 'Enter') {
      audio.unlock();
      handleTrigger();
    } else if (event.code === 'Escape') {
      handleInterrupt();
    }
  }
  function onKeyUp(event) { keys.delete(event.code); }
  function onPointerDown() {
    if (renderer.xr.isPresenting) return;
    audio.unlock();
    if (series.state === 'idle' || series.state === 'summary') handleTrigger();
  }
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  renderer.domElement.addEventListener('pointerdown', onPointerDown);

  function moveDesktop(dt) {
    if (renderer.xr.isPresenting || !keys.size) return;
    const step = DESKTOP_SPEED * dt;
    if (keys.has('KeyW') || keys.has('ArrowUp')) camera.position.z -= step;
    if (keys.has('KeyS') || keys.has('ArrowDown')) camera.position.z += step;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) camera.position.x -= step;
    if (keys.has('KeyD') || keys.has('ArrowRight')) camera.position.x += step;
    camera.position.z = Math.min(START.z + 1, Math.max(START.z - settings.spaceM - 0.5, camera.position.z));
    camera.position.x = Math.max(-2, Math.min(2, camera.position.x));
  }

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
    moveDesktop(dt);
    checkGripHold();

    const head = headPosition();
    const frame = series.update(t, head, handPositions());
    for (const event of frame.events) {
      if (event === 'launch') {
        clearFeedback();
        message = '';
        const b = series.ball;
        if (b) audio.launch({ x: b.launcher.x, y: b.launcher.y, z: b.launcher.z });
      } else if (event === 'bounce' || event === 'bounce-late') {
        const p = frame.ball.position;
        if (p) audio.bounce({ x: p.x, y: 0, z: p.z }, event === 'bounce-late');
      }
    }
    if (frame.trial) onTrial(frame.trial);
    if (frame.completed) onCompleted(frame.completed);

    const state = series.state;
    ball.visible = Boolean(frame.ball.visible);
    ballShadow.visible = ball.visible;
    if (ball.visible) {
      const p = frame.ball.position;
      ball.position.set(p.x, p.y, p.z);
      ballShadow.position.set(p.x, 0.004, p.z);
    }

    const active = state !== 'idle' && state !== 'summary';
    startRing.visible = active || !renderer.xr.isPresenting;
    startFill.visible = active && frame.startProgress > 0;
    if (startFill.visible) startFill.scale.setScalar(Math.max(0.05, frame.startProgress));
    startRing.material.color.set(state === 'armed' ? 0x3ddc84 : 0x7fb6ff);
    lane.visible = startRing.visible;
    laneMaterial.color.set(head.z < START.z - settings.spaceM + 0.1 ? 0xff5a4a : 0x7fb6ff);

    updateHud(state);
    renderer.render(scene, camera);
    audio.updateListener(camera);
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
      drill: 'rising_ball',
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
      resetDesktopCamera();
      onResize();
      lastHudKey = '';
      onEnd?.({ summary: series.summary, diagnostics: structuredClone(diagnostics) });
    });
    // In VR si riparte dalla schermata iniziale: il primo grilletto fissa la partenza.
    series = createRisingSeries({ settings });
    clearFeedback();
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
    series = createRisingSeries({ settings });
    saveStatus = '';
    message = '';
    lastHudKey = '';
    clearFeedback();
    layoutLane();
  }

  function dispose() {
    renderer.setAnimationLoop(null);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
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

export async function isImmersiveVrSupported() {
  try {
    return Boolean(navigator.xr && await navigator.xr.isSessionSupported('immersive-vr'));
  } catch (_) {
    return false;
  }
}
