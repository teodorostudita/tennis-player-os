// VR Lab · Altezza — suoni sintetizzati (Web Audio, nessun file esterno).
//
// Ambiente: vento continuo in quota (più forte con l'altezza).
// Disturbi (spaziali): raffica che attraversa da un lato all'altro, scricchiolio
// e colpo metallico della trave sotto i piedi, uccello che passa vicino, bullone
// che cade (tintinnio ai piedi e, dopo il tempo di caduta, un «tic» lontanissimo).
// Esiti degli esercizi (in cuffia): colpito, mano sbagliata, mancato, esploso.
// Buffer generati una volta sola con rumore a seme fisso.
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

// Rumore filtrato passa-basso (un polo): `cut` 0–1, più basso = più cupo.
function lowNoise(noise, cut) {
  let y = 0;
  return () => {
    y += cut * (noise() - y);
    return y;
  };
}

function tone(t, freq, start, length, decay = 0.12) {
  const s = t - start;
  if (s < 0 || s > length) return 0;
  const attack = Math.min(1, s / 0.006);
  return attack * Math.exp(-s / decay) * (Math.sin(2 * Math.PI * freq * s) + 0.3 * Math.sin(4 * Math.PI * freq * s));
}

const BUILDERS = {
  // Vento di fondo: 6 s in loop, cupo, con lenta pulsazione (inizio e fine raccordati).
  wind: ctx => {
    const length = 6;
    return render(ctx, length, (() => {
      let filtered = null;
      return (t, n) => {
        filtered ??= lowNoise(n, 0.035);
        const swell = 0.65 + 0.35 * Math.sin((2 * Math.PI * t) / length) * Math.sin((6 * Math.PI * t) / length);
        const edge = Math.min(1, t / 0.3, (length - t) / 0.3);
        return filtered() * swell * (0.4 + 0.6 * edge);
      };
    })(), 101, 0.9);
  },
  // Raffica: rumore più chiaro che sale e scende in 2,6 s.
  gust: ctx => render(ctx, 2.6, (() => {
    let filtered = null;
    return (t, n) => {
      filtered ??= lowNoise(n, 0.12);
      const env = Math.sin(Math.PI * Math.min(1, t / 2.6)) ** 1.6;
      return filtered() * env * (1 + 0.3 * Math.sin(2 * Math.PI * 7 * t));
    };
  })(), 202),
  // Scricchiolio: gemito metallico basso che oscilla, poi un colpo secco.
  creak: ctx => render(ctx, 1.9, (t, n) => {
    const groan = t < 1.1
      ? Math.sin(2 * Math.PI * (70 * t + 6 * Math.sin(2 * Math.PI * 3.2 * t))) * (0.6 + 0.4 * n())
        * Math.sin(Math.PI * t / 1.1) * 0.8
      : 0;
    const s = t - 1.15;
    const clang = s < 0 ? 0 : Math.exp(-s / 0.35) * (
      Math.sin(2 * Math.PI * 182 * s) + 0.7 * Math.sin(2 * Math.PI * 463 * s)
      + 0.45 * Math.sin(2 * Math.PI * 871 * s) + 0.25 * Math.sin(2 * Math.PI * 1390 * s)
    ) + (s >= 0 && s < 0.01 ? n() : 0);
    return groan + clang;
  }, 303),
  // Uccello: battiti d'ala (rumore a impulsi) e un verso acuto che scende.
  bird: ctx => render(ctx, 1.6, (t, n) => {
    const flap = Math.max(0, Math.sin(2 * Math.PI * 7 * t)) ** 6 * n() * 0.7;
    const s = t - 0.35;
    const call = s > 0 && s < 0.45
      ? Math.sin(2 * Math.PI * (2600 * s - 900 * s * s) + 3 * Math.sin(2 * Math.PI * 38 * s)) * Math.sin(Math.PI * s / 0.45)
      : 0;
    return flap + 0.8 * call;
  }, 404),
  // Bullone: tintinnio acuto e breve (usato anche, piano, per l'impatto lontano).
  clink: ctx => render(ctx, 0.5, t => (
    Math.exp(-t / 0.09) * (Math.sin(2 * Math.PI * 3150 * t) + 0.8 * Math.sin(2 * Math.PI * 4710 * t) + 0.5 * Math.sin(2 * Math.PI * 6230 * t))
    + Math.exp(-(t - 0.12) / 0.06) * (t > 0.12 ? 0.6 * Math.sin(2 * Math.PI * 3900 * t) : 0)
  ), 505),
  hit: ctx => render(ctx, 0.25, t => tone(t, 1175, 0, 0.25, 0.06), 1, 0.7),
  wrong: ctx => render(ctx, 0.4, t => {
    const env = Math.min(1, t / 0.01) * Math.exp(-t / 0.18);
    let saw = 0;
    for (let k = 1; k <= 5; k += 1) saw += Math.sin(2 * Math.PI * k * 140 * t) / k;
    return env * saw;
  }, 1, 0.6),
  miss: ctx => render(ctx, 0.35, t => tone(t, 330, 0, 0.35, 0.12), 1, 0.45),
  explode: ctx => render(ctx, 0.9, (() => {
    let filtered = null;
    return (t, n) => {
      filtered ??= lowNoise(n, 0.08);
      return filtered() * Math.exp(-t / 0.25) + 0.6 * Math.sin(2 * Math.PI * (60 - 30 * t) * t) * Math.exp(-t / 0.3);
    };
  })(), 606),
  tick: ctx => render(ctx, 0.15, t => tone(t, 880, 0, 0.15, 0.05), 1, 0.5),
  go: ctx => render(ctx, 0.5, t => tone(t, 880, 0, 0.2, 0.08) + tone(t, 1318.5, 0.1, 0.4, 0.15), 1, 0.7),
};

function setPosition(node, at, time) {
  if (node.positionX) {
    node.positionX.setValueAtTime(at.x, time);
    node.positionY.setValueAtTime(at.y, time);
    node.positionZ.setValueAtTime(at.z, time);
  } else {
    node.setPosition(at.x, at.y, at.z);
  }
}

export function createHeightAudio() {
  let ctx = null;
  const buffers = {};
  let windGain = null;
  const forward = new THREE.Vector3();
  const up = new THREE.Vector3();
  const position = new THREE.Vector3();

  function spatial(refDistance = 1.5, rolloff = 1) {
    const panner = ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = refDistance;
    panner.rolloffFactor = rolloff;
    return panner;
  }

  // Restituisce il panner (o null) per poter spostare la sorgente nel tempo.
  function play(name, { at = null, gain = 1, delayS = 0, refDistance, rolloff } = {}) {
    if (!ctx || ctx.state !== 'running' || !buffers[name]) return null;
    const source = ctx.createBufferSource();
    source.buffer = buffers[name];
    const gainNode = ctx.createGain();
    gainNode.gain.value = gain;
    let panner = null;
    if (at) {
      panner = spatial(refDistance, rolloff);
      setPosition(panner, at, ctx.currentTime);
      source.connect(panner).connect(gainNode).connect(ctx.destination);
    } else {
      source.connect(gainNode).connect(ctx.destination);
    }
    source.start(ctx.currentTime + Math.max(0, delayS));
    return panner;
  }

  return {
    unlock() {
      try {
        ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
        if (ctx.state === 'suspended') void ctx.resume();
        for (const [name, build] of Object.entries(BUILDERS)) buffers[name] ??= build(ctx);
        if (!windGain) {
          windGain = ctx.createGain();
          windGain.gain.value = 0;
          windGain.connect(ctx.destination);
          const source = ctx.createBufferSource();
          source.buffer = buffers.wind;
          source.loop = true;
          source.connect(windGain);
          source.start();
        }
      } catch (_) { ctx = null; }
    },
    get state() { return ctx ? ctx.state : 'assente'; },
    get now() { return ctx ? ctx.currentTime : 0; },
    // level 0–1: 0 a terra, sale con la quota.
    setWind(level) {
      if (!ctx || !windGain) return;
      windGain.gain.setTargetAtTime(Math.max(0, Math.min(1, level)) * 0.5, ctx.currentTime, 0.6);
    },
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
    // La raffica attraversa la testa da `from` a `to` in 2,6 s.
    gust(from, to) {
      const panner = play('gust', { at: from, gain: 1.6 });
      if (panner?.positionX) {
        const t = ctx.currentTime;
        panner.positionX.linearRampToValueAtTime(to.x, t + 2.6);
        panner.positionY.linearRampToValueAtTime(to.y, t + 2.6);
        panner.positionZ.linearRampToValueAtTime(to.z, t + 2.6);
      }
    },
    creak: at => play('creak', { at, gain: 1.8 }),
    bird: at => play('bird', { at, gain: 1.4 }),
    moveSource(panner, at) {
      if (panner && ctx) setPosition(panner, at, ctx.currentTime);
    },
    // Tintinnio ai piedi e impatto lontanissimo dopo il tempo di caduta.
    boltDrop(at, fallS) {
      play('clink', { at, gain: 1.2 });
      play('clink', { gain: 0.06, delayS: fallS });
    },
    hit: () => play('hit', { gain: 0.8 }),
    wrong: () => play('wrong', { gain: 0.8 }),
    miss: () => play('miss', { gain: 0.8 }),
    explode: at => play('explode', { at, gain: 1.4 }),
    tick: () => play('tick'),
    go: () => play('go'),
  };
}
