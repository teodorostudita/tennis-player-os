// Velocità servizio — istanti reali dei fotogrammi letti dal file MP4/MOV.
// Il browser non espone la frequenza del video: si leggono le tabelle dei tempi
// (stts, ctts, elst) della traccia video, senza caricare in memoria le immagini.

const MAX_MOOV_BYTES = 64 * 1024 * 1024;

function boxType(view, offset) {
  return String.fromCharCode(
    view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2), view.getUint8(offset + 3),
  );
}

// Elenco dei box contenuti in [start, end).
function boxes(view, start, end) {
  const list = [];
  let at = start;
  while (at + 8 <= end) {
    let size = view.getUint32(at);
    let header = 8;
    if (size === 1 && at + 16 <= end) {
      size = Number(view.getBigUint64(at + 8));
      header = 16;
    } else if (size === 0) {
      size = end - at;
    }
    if (size < header || at + size > end) break;
    list.push({ type: boxType(view, at + 4), start: at + header, end: at + size });
    at += size;
  }
  return list;
}

function child(view, parent, ...path) {
  let current = parent;
  for (const type of path) {
    current = current && boxes(view, current.start, current.end).find(box => box.type === type);
  }
  return current || null;
}

async function readMoov(blob) {
  let at = 0;
  while (at + 8 <= blob.size) {
    const view = new DataView(await blob.slice(at, at + 16).arrayBuffer());
    let size = view.getUint32(0);
    if (size === 1 && view.byteLength >= 16) size = Number(view.getBigUint64(8));
    else if (size === 0) size = blob.size - at;
    if (size < 8) break;
    if (boxType(view, 4) === 'moov') {
      if (size > MAX_MOOV_BYTES) break;
      return new DataView(await blob.slice(at, at + size).arrayBuffer());
    }
    at += size;
  }
  return null;
}

function timescaleOf(view, box) {
  return view.getUint32(box.start + (view.getUint8(box.start) === 1 ? 20 : 12));
}

function sampleTimes(view, stbl) {
  const stts = child(view, stbl, 'stts');
  if (!stts) return [];
  const times = [];
  let dts = 0;
  const runs = view.getUint32(stts.start + 4);
  for (let i = 0; i < runs; i += 1) {
    const count = view.getUint32(stts.start + 8 + i * 8);
    const delta = view.getUint32(stts.start + 12 + i * 8);
    for (let n = 0; n < count; n += 1) {
      times.push(dts);
      dts += delta;
    }
  }
  const ctts = child(view, stbl, 'ctts');
  if (ctts) {
    let sample = 0;
    const entries = view.getUint32(ctts.start + 4);
    for (let i = 0; i < entries; i += 1) {
      const count = view.getUint32(ctts.start + 8 + i * 8);
      const offset = view.getInt32(ctts.start + 12 + i * 8);
      for (let n = 0; n < count && sample < times.length; n += 1, sample += 1) times[sample] += offset;
    }
  }
  return times.sort((a, b) => a - b);
}

function editList(view, trak) {
  const elst = child(view, trak, 'edts', 'elst');
  if (!elst) return [];
  const long = view.getUint8(elst.start) === 1;
  const step = long ? 20 : 12;
  return Array.from({ length: view.getUint32(elst.start + 4) }, (_, i) => {
    const at = elst.start + 8 + i * step;
    return {
      duration: long ? Number(view.getBigUint64(at)) : view.getUint32(at),
      mediaTime: long ? Number(view.getBigInt64(at + 8)) : view.getInt32(at + 4),
      rate: view.getInt32(at + (long ? 16 : 8)) / 65536 || 1,
    };
  });
}

// Tempi (s) di presentazione dei fotogrammi, nella stessa scala di video.currentTime.
export async function readFrameTimes(blob) {
  const view = await readMoov(blob);
  if (!view) return null;
  const moov = boxes(view, 0, view.byteLength)[0];
  const mvhd = child(view, moov, 'mvhd');
  for (const trak of boxes(view, moov.start, moov.end).filter(box => box.type === 'trak')) {
    const hdlr = child(view, trak, 'mdia', 'hdlr');
    if (!hdlr || boxType(view, hdlr.start + 8) !== 'vide') continue;
    const scale = timescaleOf(view, child(view, trak, 'mdia', 'mdhd'));
    const media = sampleTimes(view, child(view, trak, 'mdia', 'minf', 'stbl'));
    if (media.length < 2 || !scale) return null;
    const edits = editList(view, trak);
    if (!edits.length) return media.map(t => t / scale);

    const movieScale = timescaleOf(view, mvhd);
    const result = [];
    let segmentStart = 0;
    for (const edit of edits) {
      const duration = edit.duration / movieScale;
      if (edit.mediaTime >= 0) {
        for (const t of media) {
          const local = (t - edit.mediaTime) / scale / edit.rate;
          if (local >= -1e-6 && (!edit.duration || local < duration - 1e-6)) {
            result.push(segmentStart + Math.max(0, local));
          }
        }
      }
      segmentStart += duration;
    }
    return result.length > 1 ? result : media.map(t => (t - media[0]) / scale);
  }
  return null;
}

export function nearestFrame(times, t) {
  let lo = 0;
  let hi = times.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] < t) lo = mid + 1; else hi = mid;
  }
  return lo > 0 && t - times[lo - 1] < times[lo] - t ? lo - 1 : lo;
}

export function medianFps(times) {
  const deltas = times.slice(1).map((t, i) => t - times[i]).filter(d => d > 0).sort((a, b) => a - b);
  return deltas.length ? 1 / deltas[Math.floor(deltas.length / 2)] : null;
}
