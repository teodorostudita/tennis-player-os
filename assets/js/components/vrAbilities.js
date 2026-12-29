// VR Lab — grafici delle capacità: profilo a barre, andamento nel tempo e misure usate.
// Il calcolo sta in ../vr/abilities.js; qui solo la parte visiva.
import { AREAS, HALF_LIFE_DAYS } from '../vr/abilities.js?v=1.3.37';

const escapeHtml = value => String(value ?? '')
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const CONFIDENCE = {
  low: ['Poche serie', 'Una serie recente o poco più: è un primo riferimento'],
  medium: ['Indicativo', 'Alcune serie recenti, ma poche o da un solo esercizio'],
  high: ['Affidabile', 'Almeno 4 serie recenti, da due esercizi o più'],
};
const areaOf = id => AREAS.find(a => a.id === id);
const day = at => new Date(at).toLocaleDateString('it-IT', { day: 'numeric', month: 'short' });
const decimals = { 'm/s': 2, 's': 0 };
const measure = (value, unit) => `${Number(value).toLocaleString('it-IT', { maximumFractionDigits: decimals[unit] ?? (Math.abs(value) < 100 && unit !== 'ms' ? 1 : 0) })}${unit === '%' || unit === '°/s' ? '' : ' '}${unit}`;

function deltaText(ability) {
  if (ability.delta == null) return '';
  const d = Math.round(ability.delta);
  return d === 0 ? '= stabile' : d > 0 ? `▲ +${d}` : `▼ −${-d}`;
}

// --- Profilo: una barra per capacità, raggruppate per area ----------------------------

export function profileMarkup(profile, selectedId, drillNames) {
  const row = (ability, color) => {
    const selected = ability.id === selectedId;
    if (ability.score == null) {
      return `
        <button type="button" class="vra-row vra-row-empty" data-vra-ability="${ability.id}" aria-pressed="${selected}" style="--area:${color}">
          <span class="vra-name">${escapeHtml(ability.name)}</span>
          <span class="vra-hint">da misurare con ${escapeHtml(ability.possible.map(id => drillNames[id]).join(', '))}</span>
        </button>`;
    }
    const reference = ability.reference
      ? `<i class="vra-before" style="left:${ability.reference.score.toFixed(1)}%" title="${escapeHtml(`${ability.reference.label}: ${Math.round(ability.reference.score)}`)}"></i>` : '';
    return `
      <button type="button" class="vra-row" data-vra-ability="${ability.id}" aria-pressed="${selected}" style="--area:${color}">
        <span class="vra-name">${escapeHtml(ability.name)}</span>
        <span class="vra-bar${ability.confidence === 'low' ? ' vra-bar-low' : ''}"><b style="width:${Math.max(1, ability.score).toFixed(1)}%"></b>${reference}</span>
        <strong>${Math.round(ability.score)}</strong>
        <small>${deltaText(ability)}</small>
      </button>`;
  };
  return AREAS.map(area => {
    const list = profile.abilities.filter(a => a.area === area.id && (!a.standalone || a.score != null));
    return `<div class="vra-group"><h5 style="--area:${area.color}">${escapeHtml(area.name)}</h5>${list.map(a => row(a, area.color)).join('')}</div>`;
  }).join('');
}

export function overallMarkup(profile) {
  if (profile.score == null) {
    return '<strong>—</strong><span>Le capacità si misurano dalla prima serie completa.</span>';
  }
  return `<strong>${Math.round(profile.score)}<em>/100</em></strong>
    <span>Media di ${profile.measured} capacità misurate su ${profile.total}${profile.measured < profile.total / 2 ? ': il quadro è ancora parziale' : ''}</span>`;
}

// --- Dettaglio di una capacità ---------------------------------------------------------

function trendSvg(ability, width) {
  const area = areaOf(ability.area);
  const h = 210;
  const left = 30;
  const right = 40;
  const top = 12;
  const bottom = 26;
  const { history, points } = ability;
  const from = Math.min(history[0].at, points[0].at);
  const to = history.at(-1).at;
  const single = history.length < 2;
  const x = at => (single ? (left + width - right) / 2 : left + ((at - from) / (to - from)) * (width - left - right));
  const y = score => top + (1 - score / 100) * (h - top - bottom);
  const path = history.map((p, i) => `${i ? 'L' : 'M'}${x(p.at).toFixed(1)},${y(p.score).toFixed(1)}`).join(' ');
  const last = history.at(-1);
  return `
    <svg width="${width}" height="${h}" role="img" aria-label="${escapeHtml(`${ability.name}: da ${Math.round(history[0].score)} a ${Math.round(last.score)} punti`)}">
      ${[0, 50, 100].map(v => `<line class="vra-grid" x1="${left}" x2="${width - right}" y1="${y(v)}" y2="${y(v)}"/><text class="vra-axis" x="${left - 7}" y="${y(v) + 4}" text-anchor="end">${v}</text>`).join('')}
      ${single
        ? `<text class="vra-axis" x="${x(to)}" y="${h - 6}" text-anchor="middle">${escapeHtml(day(to))}</text>`
        : `<text class="vra-axis" x="${left}" y="${h - 6}">${escapeHtml(day(from))}</text><text class="vra-axis" x="${width - right}" y="${h - 6}" text-anchor="end">${escapeHtml(day(to))}</text>`}
      ${points.map(p => `<circle class="vra-obs" cx="${x(p.at).toFixed(1)}" cy="${y(p.score).toFixed(1)}" r="4"/>`).join('')}
      <path d="${path}" fill="none" stroke="${area.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
      <line class="vra-cross" y1="${top}" y2="${h - bottom}" hidden/>
      <circle class="vra-cursor" cx="${x(last.at).toFixed(1)}" cy="${y(last.score).toFixed(1)}" r="5" fill="${area.color}"/>
      <text class="vra-end" x="${(x(last.at) + 10).toFixed(1)}" y="${(y(last.score) + 4).toFixed(1)}">${Math.round(last.score)}</text>
    </svg>`;
}

export function renderAbilityDetail(host, ability, drillNames) {
  host.replaceChildren();
  host.style.setProperty('--area', areaOf(ability.area).color);
  const names = ability.possible.map(id => drillNames[id]).join(', ');
  if (ability.score == null) {
    host.innerHTML = `
      <header><h5>${escapeHtml(ability.name)}</h5></header>
      <p class="vra-about">${escapeHtml(ability.about)}</p>
      <div class="vrx-chart-empty">Nessuna misura ancora. Serve una serie completa di: ${escapeHtml(names)}.</div>`;
    return () => {};
  }
  const [confidence, why] = CONFIDENCE[ability.confidence];
  host.innerHTML = `
    <header>
      <h5>${escapeHtml(ability.name)}</h5>
      <strong>${Math.round(ability.score)}<em>/100</em></strong>
      ${ability.reference ? `<span>${escapeHtml(deltaText(ability))} rispetto a ${escapeHtml(ability.reference.label === 'la prima volta' ? 'la prima volta' : ability.reference.label)}</span>` : ''}
      <span class="vra-badge" title="${escapeHtml(why)}">${escapeHtml(confidence)}</span>
    </header>
    <p class="vra-about">${escapeHtml(ability.about)} ${escapeHtml(why)}.</p>
    <div class="vra-chart"><div class="vra-plot"></div><div class="vra-tip" hidden></div></div>
    <p class="vra-legend"><i class="vra-key-line"></i> punteggio della capacità <i class="vra-key-dot"></i> singole misure</p>
    <div class="vrx-table-wrap"><table class="vrx-table">
      <thead><tr><th>Misura</th><th>Ultimo valore</th><th>Punti</th><th class="hide-mobile">Peso</th><th class="hide-mobile">Serie</th></tr></thead>
      <tbody>${ability.sources.map(s => `
        <tr><td><strong>${escapeHtml(drillNames[s.drill])}</strong><br><small>${escapeHtml(s.label)}</small></td>
        <td class="num">${escapeHtml(measure(s.lastValue, s.unit))}</td><td class="num">${Math.round(s.score)}</td>
        <td class="num hide-mobile">${Math.round(s.weightPct)}%</td><td class="num hide-mobile">${s.count}</td></tr>`).join('')}</tbody>
    </table></div>`;

  const chart = host.querySelector('.vra-chart');
  const plot = host.querySelector('.vra-plot');
  const tip = host.querySelector('.vra-tip');
  let width = 0;
  function draw() {
    const next = Math.max(260, Math.floor(chart.clientWidth));
    if (next === width) return;
    width = next;
    plot.innerHTML = trendSvg(ability, width);
  }
  const observer = new ResizeObserver(draw);
  observer.observe(chart);
  draw();

  const { history, points } = ability;
  function show(index) {
    const svg = plot.querySelector('svg');
    const item = history[index];
    const from = Math.min(history[0].at, points[0].at);
    const to = history.at(-1).at;
    const px = history.length < 2 ? (30 + width - 40) / 2 : 30 + ((item.at - from) / (to - from)) * (width - 70);
    const py = 12 + (1 - item.score / 100) * 172;
    const cross = svg.querySelector('.vra-cross');
    cross.removeAttribute('hidden');
    cross.setAttribute('x1', px);
    cross.setAttribute('x2', px);
    svg.querySelector('.vra-cursor').setAttribute('cx', px);
    svg.querySelector('.vra-cursor').setAttribute('cy', py);
    const sameDay = points.filter(p => day(p.at) === day(item.at));
    tip.innerHTML = `<b>${escapeHtml(day(item.at))} · ${Math.round(item.score)}</b>${sameDay.map(p => `<span>${escapeHtml(drillNames[p.drill])}: ${escapeHtml(measure(p.value, p.unit))} → ${Math.round(p.score)}</span>`).join('')}`;
    tip.hidden = false;
    const w = tip.offsetWidth;
    tip.style.left = `${Math.min(width - w, Math.max(0, px - w / 2))}px`;
    tip.style.top = `${py > 105 ? 0 : 118}px`;
  }
  let current = history.length - 1;
  chart.tabIndex = 0;
  chart.setAttribute('aria-label', 'Andamento nel tempo: frecce sinistra e destra per scorrere i giorni');
  chart.addEventListener('pointermove', event => {
    const px = event.clientX - chart.getBoundingClientRect().left;
    const from = Math.min(history[0].at, points[0].at);
    const at = from + ((px - 30) / (width - 70)) * (history.at(-1).at - from);
    current = history.reduce((best, p, i) => (Math.abs(p.at - at) < Math.abs(history[best].at - at) ? i : best), 0);
    show(current);
  });
  chart.addEventListener('keydown', event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    current = Math.min(history.length - 1, Math.max(0, current + (event.key === 'ArrowRight' ? 1 : -1)));
    show(current);
  });
  const hide = () => {
    tip.hidden = true;
    width = 0;
    draw();
  };
  chart.addEventListener('pointerleave', hide);
  chart.addEventListener('blur', hide);
  return () => observer.disconnect();
}

export const ABILITY_NOTE = `Come leggere i punti: ogni capacità raccoglie misure da più esercizi (tempi, soglie, errori), non i punti di gioco, e le porta su una scala da 0 a 100 tenendo conto della difficoltà scelta. Contano solo le serie complete e quelle recenti pesano di più: il peso si dimezza ogni ${HALF_LIFE_DAYS} giorni. La tacca sulla barra è il valore di 30 giorni fa o della prima volta; una barra chiara ha poche serie sotto. I riferimenti della scala sono stime nostre e provvisorie: servono a seguire l’atleta nel tempo, non a confrontarlo con altri o con norme per età.`;
