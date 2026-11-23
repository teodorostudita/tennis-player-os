// VR Lab · Palla in salita — suoni sintetizzati (Web Audio, nessun file esterno).
//
// Spaziali (arrivano dal punto in cui avvengono): lancio, rimbalzo, contatto.
// Di esito (in cuffia, non spaziali): in salita, all'apice, in discesa / mancata.
// Tutti i buffer sono generati una volta sola con rumore a seme fisso: ogni suono
// è identico a ogni ripetizione.
import * as THREE from 'three';

function noiseSource(seed) {
  let value = seed;
  return () => {
    value = (value * 16807) % 2147483647;
    return (value / 2147483647) * 2 - 1;
  };
}

function render(ctx, seconds, sample, seed = 12345, level = 0.95) {
  const rate = ctx.sampleRate;
  const buffer = ctx.createBuffer(1, Math.round(rate * seconds), rate);
  const data = buffer.getChannelData(0);
  const noise = noiseSource(seed);
  let peak = 0;
  for (let i = 0; i < data.length; i += 1) {
    data[i] = sample(i / rate, noise);
    peak = Math.max(peak, Math.abs(data[i]));
  }
  for (let i = 0; i < data.length; i += 1) data[i] *= level / peak;
  return buffer;
}

// Nota con attacco morbido e coda esponenziale, con armoniche leggere.
function tone(t, freq, start, length, decay = 0.12) {
  const s = t - start;
  if (s < 0 || s > length) return 0;
  const attack = Math.min(1, s / 0.006);
  const env = attack * Math.exp(-s / decay);
  return env * (Math.sin(2 * Math.PI * freq * s)
    + 0.35 * Math.sin(2 * Math.PI * 2 * freq * s)
    + 0.12 * Math.sin(2 * Math.PI * 3 * freq * s));
}

const BUILDERS = {
  // Lanciapalle: colpo d'aria sordo e basso.
  launch: ctx => render(ctx, 0.3, (t, n) => (
    0.9 * n() * Math.exp(-t / 0.018)
    + 0.8 * Math.sin(2 * Math.PI * (95 - 40 * t) * t) * Math.exp(-t / 0.07)
    + 0.35 * Math.sin(2 * Math.PI * 210 * t) * Math.exp(-t / 0.03)
  ), 777),
  // Rimbalzo sul cemento: tonfo corto.
  bounce: ctx => render(ctx, 0.14, (t, n) => (
    0.5 * n() * Math.exp(-t / 0.003)
    + 0.7 * Math.sin(2 * Math.PI * 175 * t) * Math.exp(-t / 0.028)
    + 0.35 * Math.sin(2 * Math.PI * 330 * t) * Math.exp(-t / 0.014)
  ), 4242),
  // Contatto palla-mano: «pock» come nella Lettura del colpo.
  hit: ctx => render(ctx, 0.12, (t, n) => (
    0.55 * n() * Math.exp(-t / 0.004)
    + 0.5 * Math.sin(2 * Math.PI * 1450 * t) * Math.exp(-t / 0.018)
    + 0.45 * Math.sin(2 * Math.PI * 560 * t) * Math.exp(-t / 0.035)
    + 0.2 * Math.sin(2 * Math.PI * 2900 * t) * Math.exp(-t / 0.008)
  )),
  // In salita (punteggio positivo): due note ascendenti, luminose.
  rising: ctx => render(ctx, 0.5, t => (
    tone(t, 880, 0, 0.2, 0.09) + tone(t, 1318.5, 0.1, 0.4, 0.16)
  ), 1, 0.7),
  // All'apice (≈ 0): una nota neutra.
  apex: ctx => render(ctx, 0.4, t => tone(t, 660, 0, 0.4, 0.14), 1, 0.6),
  // In discesa o mancata (punteggio negativo): ronzio basso che scende.
  falling: ctx => render(ctx, 0.5, t => {
    const env = Math.min(1, t / 0.01) * Math.exp(-t / 0.22);
    const phase = 2 * Math.PI * (300 * t - 110 * t * t);
    // Onda a dente di sega approssimata con 5 armoniche.
    let saw = 0;
    for (let k = 1; k <= 5; k += 1) saw += Math.sin(k * phase) / k;
    return env * saw;
  }, 1, 0.55),
};

export function createRisingAudio({ volume = 1.3, refDistance = 4, rolloff = 0.6 } = {}) {
  let ctx = null;
  const buffers = {};
  const forward = new THREE.Vector3();
  const up = new THREE.Vector3();
  const position = new THREE.Vector3();

  function play(name, at = null, gainValue = volume) {
    if (!ctx || !buffers[name]) return;
    const source = ctx.createBufferSource();
    source.buffer = buffers[name];
    const gain = ctx.createGain();
    gain.gain.value = gainValue;
    if (at) {
      const panner = ctx.createPanner();
      panner.panningModel = 'HRTF';
      panner.distanceModel = 'inverse';
      panner.refDistance = refDistance;
      panner.rolloffFactor = rolloff;
      if (panner.positionX) {
        panner.positionX.value = at.x;
        panner.positionY.value = at.y;
        panner.positionZ.value = at.z;
      } else {
        panner.setPosition(at.x, at.y, at.z);
      }
      source.connect(panner).connect(gain).connect(ctx.destination);
    } else {
      source.connect(gain).connect(ctx.destination);
    }
    source.start();
  }

  return {
    unlock() {
      try {
        ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
        if (ctx.state === 'suspended') void ctx.resume();
        for (const [name, build] of Object.entries(BUILDERS)) buffers[name] ??= build(ctx);
      } catch (_) { ctx = null; }
    },
    get state() { return ctx ? ctx.state : 'assente'; },
    updateListener(camera) {
      if (!ctx || ctx.state !== 'running') return;
      const listener = ctx.listener;
      const e = camera.matrixWorld.elements;
      position.setFromMatrixPosition(camera.matrixWorld);
      forward.set(-e[8], -e[9], -e[10]).normalize();
      up.set(e[4], e[5], e[6]).normalize();
      if (listener.positionX) {
        const t = ctx.currentTime;
        listener.positionX.setValueAtTime(position.x, t);
        listener.positionY.setValueAtTime(position.y, t);
        listener.positionZ.setValueAtTime(position.z, t);
        listener.forwardX.setValueAtTime(forward.x, t);
        listener.forwardY.setValueAtTime(forward.y, t);
        listener.forwardZ.setValueAtTime(forward.z, t);
        listener.upX.setValueAtTime(up.x, t);
        listener.upY.setValueAtTime(up.y, t);
        listener.upZ.setValueAtTime(up.z, t);
      } else {
        listener.setPosition(position.x, position.y, position.z);
        listener.setOrientation(forward.x, forward.y, forward.z, up.x, up.y, up.z);
      }
    },
    launch: at => play('launch', at),
    bounce: (at, soft = false) => play('bounce', at, soft ? volume * 0.5 : volume),
    hit: at => play('hit', at),
    // outcome: 'rising' | 'apex' | 'falling' | 'miss'
    outcome: outcome => play(outcome === 'miss' ? 'falling' : outcome, null, 0.9),
  };
}
