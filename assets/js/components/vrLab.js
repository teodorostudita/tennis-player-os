import { moduleTitle } from '../data/schema.js?v=1.2.6';
import { canWriteModule, getCurrentAccess } from '../cloud/access.js?v=1.2.24';
import {
  deleteVrSession,
  flushPendingVrSessions,
  loadVrSessions,
  pendingVrSessionCount,
} from '../cloud/vrTrainingCloud.js?v=1.3.7';
import { showInAppAlert, showInAppConfirm } from '../ui/inAppMessages.js?v=1.2.6';
import { DIFFICULTIES, SHOTS, SHOT_TYPES } from '../vr/physicsConfig.js?v=1.3.7';
import { OCCLUSION_MODES } from '../vr/occlusion.js?v=1.3.7';
import { RISING_DIFFICULTIES, RISING_DRILL_KEY } from '../vr/rising/risingDrill.js?v=1.3.18';
import { DISTURBANCE_LEVELS, DRILLS as HEIGHT_DRILLS, HEIGHT_DRILL_KEY } from '../vr/height/drillCatalog.js?v=1.3.21';
import { FLASH_DRILL_KEY } from '../vr/neuro/flashDrill.js?v=1.3.20';
import { FIELDS } from '../vr/neuro/targetEngine.js?v=1.3.20';

function escapeHtml(value = '') {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function vrUrl(athleteId, page = './vr.html') {
  const url = new URL(page, location.href);
  url.hash = '';
  if (athleteId) url.searchParams.set('athlete', athleteId);
  return url.toString();
}

function occlusionText(occlusion) {
  return OCCLUSION_MODES[occlusion?.mode]?.short || '—';
}

function shotErrorText(summary, type) {
  const stats = summary?.byShotType?.[type];
  return stats ? `${Math.round(stats.meanErrorCm)} cm <small>(${stats.count})</small>` : '—';
}

function signed(cm, positive, negative) {
  if (cm == null) return '—';
  if (Math.abs(cm) < 5) return 'centrata';
  return cm > 0 ? `${Math.round(cm)} ${positive}` : `${Math.round(-cm)} ${negative}`;
}

function formatDate(value) {
  return new Date(value).toLocaleString('it-IT', {
    day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit',
  });
}

function trendSvg(sessions) {
  const points = [...sessions].reverse().filter(s => s.mean_error_cm != null);
  if (points.length < 2) {
    return '<p class="vr-muted">Il grafico compare dopo almeno due serie.</p>';
  }
  const values = points.map(s => Number(s.mean_error_cm));
  const max = Math.max(...values) * 1.1;
  const w = 600;
  const h = 120;
  const pad = 8;
  const x = i => pad + (i * (w - 2 * pad)) / (points.length - 1);
  const y = v => h - pad - (v / max) * (h - 2 * pad);
  const path = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  return `
    <svg class="vr-lab-trend" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img"
      aria-label="Andamento dell'errore medio: da ${Math.round(values[0])} a ${Math.round(values.at(-1))} cm">
      <path d="${path}" fill="none" stroke="#2b5c9e" stroke-width="2.5" vector-effect="non-scaling-stroke" />
      ${values.map((v, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="3.5" fill="#2b5c9e" vector-effect="non-scaling-stroke"><title>${Math.round(v)} cm</title></circle>`).join('')}
    </svg>
    <p class="vr-muted">Errore medio per serie (cm), dalla più vecchia alla più recente. Più in basso è meglio.</p>
  `;
}

function historyMarkup(sessions, canDelete) {
  if (!sessions.length) {
    return '<p class="vr-muted">Nessuna sessione registrata. Avvia la prima serie dal Meta Quest.</p>';
  }
  return `
    ${trendSvg(sessions)}
    <table class="vr-lab-table">
      <thead>
        <tr>
          <th>Data</th>
          <th>Lanci</th>
          <th class="hide-mobile">Occlusione</th>
          <th class="hide-mobile">Difficoltà</th>
          <th>Medio</th>
          ${SHOT_TYPES.map(type => `<th class="hide-mobile">${escapeHtml(SHOTS[type].label)}</th>`).join('')}
          <th class="hide-mobile">Mediano</th>
          <th class="hide-mobile">Tendenza</th>
          ${canDelete ? '<th></th>' : ''}
        </tr>
      </thead>
      <tbody>
        ${sessions.map(s => `
          <tr>
            <td class="num">${escapeHtml(formatDate(s.completed_at))}</td>
            <td class="num">${s.trial_count}${s.summary?.interrupted ? ` <small title="Serie interrotta">/${s.summary.plannedTrialCount ?? ''} interrotta</small>` : ''}</td>
            <td class="hide-mobile">${escapeHtml(occlusionText(s.settings?.occlusion))}</td>
            <td class="hide-mobile">${escapeHtml(DIFFICULTIES[s.settings?.difficulty]?.label || '—')}</td>
            <td class="num"><strong>${s.mean_error_cm == null ? '—' : `${Math.round(s.mean_error_cm)} cm`}</strong></td>
            ${SHOT_TYPES.map(type => `<td class="num hide-mobile">${shotErrorText(s.summary, type)}</td>`).join('')}
            <td class="num hide-mobile">${s.median_error_cm == null ? '—' : `${Math.round(s.median_error_cm)} cm`}</td>
            <td class="hide-mobile">${escapeHtml(signed(s.summary?.meanDepthBiasCm, 'cm lungo', 'cm corto'))} · ${escapeHtml(signed(s.summary?.meanLateralBiasCm, 'cm dx', 'cm sx'))}</td>
            ${canDelete ? `<td><button type="button" data-vr-delete="${escapeHtml(s.id)}" aria-label="Elimina sessione">✕</button></td>` : ''}
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;
}

function score(value) {
  if (value == null) return '—';
  const n = Math.round(value);
  return n > 0 ? `+${n}` : `${n}`;
}

function deltaText(ms) {
  if (ms == null) return '—';
  if (Math.abs(ms) < 10) return 'sul tempo';
  return ms < 0 ? `${Math.round(-ms)} ms prima` : `${Math.round(ms)} ms dopo`;
}

function risingTrendSvg(sessions) {
  const points = [...sessions].reverse().filter(s => s.summary?.meanScore != null);
  if (points.length < 2) {
    return '<p class="vr-muted">Il grafico compare dopo almeno due serie.</p>';
  }
  const values = points.map(s => Number(s.summary.meanScore));
  const w = 600;
  const h = 120;
  const pad = 8;
  const x = i => pad + (i * (w - 2 * pad)) / (points.length - 1);
  const y = v => pad + ((100 - v) / 200) * (h - 2 * pad); // da +100 (alto) a −100 (basso)
  const path = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  return `
    <svg class="vr-lab-trend" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img"
      aria-label="Andamento del punteggio medio: da ${score(values[0])} a ${score(values.at(-1))}">
      <line x1="0" x2="${w}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}" stroke="#9fb1c9" stroke-dasharray="4 4" vector-effect="non-scaling-stroke" />
      <path d="${path}" fill="none" stroke="#2b5c9e" stroke-width="2.5" vector-effect="non-scaling-stroke" />
      ${values.map((v, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="3.5" fill="#2b5c9e" vector-effect="non-scaling-stroke"><title>${score(v)}</title></circle>`).join('')}
    </svg>
    <p class="vr-muted">Punteggio medio per serie (da −100 a +100, tratteggio = 0), dalla più vecchia alla più recente. Più in alto è meglio.</p>
  `;
}

function risingHistoryMarkup(sessions, canDelete) {
  if (!sessions.length) {
    return '<p class="vr-muted">Nessuna serie registrata.</p>';
  }
  return `
    ${risingTrendSvg(sessions)}
    <table class="vr-lab-table">
      <thead>
        <tr>
          <th>Data</th>
          <th>Palle</th>
          <th class="hide-mobile">Difficoltà</th>
          <th class="hide-mobile">Anticipo</th>
          <th>Medio</th>
          <th class="hide-mobile">Salita · apice · discesa · mancate</th>
          <th class="hide-mobile">Scarto medio</th>
          ${canDelete ? '<th></th>' : ''}
        </tr>
      </thead>
      <tbody>
        ${sessions.map(s => `
          <tr>
            <td class="num">${escapeHtml(formatDate(s.completed_at))}</td>
            <td class="num">${s.trial_count}${s.summary?.interrupted ? ` <small title="Serie interrotta">/${s.summary.plannedTrialCount ?? ''} interrotta</small>` : ''}</td>
            <td class="hide-mobile">${escapeHtml(RISING_DIFFICULTIES[s.settings?.difficulty]?.label || '—')}</td>
            <td class="num hide-mobile">${s.settings?.leadS == null ? '—' : `${String(s.settings.leadS).replace('.', ',')} s`}</td>
            <td class="num"><strong>${score(s.summary?.meanScore)}</strong></td>
            <td class="num hide-mobile">${[s.summary?.rising, s.summary?.apex, s.summary?.falling, s.summary?.misses].map(v => v ?? '—').join(' · ')}</td>
            <td class="hide-mobile">${escapeHtml(deltaText(s.summary?.meanDeltaMs))}</td>
            ${canDelete ? `<td><button type="button" data-vr-delete="${escapeHtml(s.id)}" aria-label="Elimina sessione">✕</button></td>` : ''}
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;
}

function ms(value) {
  return value == null ? '—' : `${Math.round(value)} ms`;
}

function flashTrendSvg(sessions) {
  const points = [...sessions].reverse().filter(s => s.summary?.medianRtMs != null);
  if (points.length < 2) {
    return '<p class="vr-muted">Il grafico compare dopo almeno due serie.</p>';
  }
  const values = points.map(s => Number(s.summary.medianRtMs));
  const max = Math.max(...values) * 1.1;
  const min = Math.min(...values) * 0.9;
  const w = 600;
  const h = 120;
  const pad = 8;
  const x = i => pad + (i * (w - 2 * pad)) / (points.length - 1);
  const y = v => h - pad - ((v - min) / (max - min || 1)) * (h - 2 * pad);
  const path = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  return `
    <svg class="vr-lab-trend" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img"
      aria-label="Andamento del tempo mediano: da ${Math.round(values[0])} a ${Math.round(values.at(-1))} ms">
      <path d="${path}" fill="none" stroke="#2b5c9e" stroke-width="2.5" vector-effect="non-scaling-stroke" />
      ${values.map((v, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="3.5" fill="#2b5c9e" vector-effect="non-scaling-stroke"><title>${Math.round(v)} ms</title></circle>`).join('')}
    </svg>
    <p class="vr-muted">Tempo di reazione mediano per serie (ms), dalla più vecchia alla più recente. Più in basso è meglio.</p>
  `;
}

function flashHistoryMarkup(sessions, canDelete) {
  if (!sessions.length) {
    return '<p class="vr-muted">Nessuna serie registrata.</p>';
  }
  return `
    ${flashTrendSvg(sessions)}
    <table class="vr-lab-table">
      <thead>
        <tr>
          <th>Data</th>
          <th>Bersagli</th>
          <th class="hide-mobile">Campo</th>
          <th>Mediano</th>
          <th class="hide-mobile">Latenza · movimento</th>
          <th class="hide-mobile">Variabilità</th>
          <th class="hide-mobile">Mancati · anticipi · false part.</th>
          ${canDelete ? '<th></th>' : ''}
        </tr>
      </thead>
      <tbody>
        ${sessions.map(s => `
          <tr>
            <td class="num">${escapeHtml(formatDate(s.completed_at))}</td>
            <td class="num">${s.trial_count}${s.summary?.interrupted ? ` <small title="Serie interrotta">/${s.summary.plannedTrialCount ?? ''} interrotta</small>` : ''}</td>
            <td class="hide-mobile">${escapeHtml(FIELDS[s.settings?.field]?.label || '—')}</td>
            <td class="num"><strong>${ms(s.summary?.medianRtMs)}</strong></td>
            <td class="num hide-mobile">${ms(s.summary?.medianOnsetMs)} · ${ms(s.summary?.medianMotorMs)}</td>
            <td class="num hide-mobile">${ms(s.summary?.iqrRtMs)}</td>
            <td class="num hide-mobile">${[s.summary?.misses, s.summary?.anticipations, s.summary?.falseStarts].map(v => v ?? '—').join(' · ')}</td>
            ${canDelete ? `<td><button type="button" data-vr-delete="${escapeHtml(s.id)}" aria-label="Elimina sessione">✕</button></td>` : ''}
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;
}

function heightSeconds(ms) {
  return ms == null ? '—' : `${(ms / 1000).toFixed(2).replace('.', ',')} s`;
}

// Altezza: una riga per esercizio in quota (drill_key height_task).
function heightHistoryMarkup(sessions, canDelete) {
  if (!sessions.length) {
    return '<p class="vr-muted">Nessun esercizio in quota registrato.</p>';
  }
  return `
    <table class="vr-lab-table">
      <thead>
        <tr>
          <th>Data</th>
          <th>Esercizio</th>
          <th class="hide-mobile">Quota</th>
          <th class="hide-mobile">Disturbi</th>
          <th>Tempo medio</th>
          <th>Precisione</th>
          <th class="hide-mobile">Costo della paura</th>
          <th class="hide-mobile">Oscillazione</th>
          ${canDelete ? '<th></th>' : ''}
        </tr>
      </thead>
      <tbody>
        ${sessions.map(s => `
          <tr>
            <td class="num">${escapeHtml(formatDate(s.completed_at))}</td>
            <td>${escapeHtml(HEIGHT_DRILLS[s.settings?.drill]?.label || '—')}</td>
            <td class="num hide-mobile">${s.settings?.altitudeM == null ? '—' : `${s.settings.altitudeM} m`}${s.settings?.posture === 'seated' ? ' <small>seduto</small>' : ''}</td>
            <td class="hide-mobile">${escapeHtml((DISTURBANCE_LEVELS[s.settings?.disturbance]?.label || '—').split(' · ')[0])}</td>
            <td class="num"><strong>${heightSeconds(s.summary?.meanRtMs)}</strong></td>
            <td class="num">${s.summary?.accuracyPct == null ? '—' : `${s.summary.accuracyPct}%`}</td>
            <td class="num hide-mobile" title="Tempo medio con disturbo meno tempo medio a riposo">${s.summary?.fearCostMs == null ? '—' : `${s.summary.fearCostMs >= 0 ? '+' : '−'}${Math.abs(s.summary.fearCostMs)} ms`}</td>
            <td class="num hide-mobile">${s.summary?.lateralRmsCm == null ? '—' : `${String(s.summary.lateralRmsCm).replace('.', ',')} cm`}</td>
            ${canDelete ? `<td><button type="button" data-vr-delete="${escapeHtml(s.id)}" aria-label="Elimina sessione">✕</button></td>` : ''}
          </tr>
        `).join('')}
      </tbody>
    </table>
    <p class="vr-muted">Costo della paura: quanto si rallenta nelle prove arrivate durante o subito dopo un disturbo, rispetto a quelle a riposo. Oscillazione: scarto laterale della testa durante l’esercizio.</p>
  `;
}

export function renderVrLab({ main, title, store }) {
  const athleteId = store.getState().athlete?.id || '';
  const url = vrUrl(athleteId);
  const heightUrl = vrUrl(athleteId, './vr-altezza.html');
  const risingUrl = vrUrl(athleteId, './vr-anticipo.html');
  const flashUrl = vrUrl(athleteId, './vr-lampo.html');
  const canLaunch = canWriteModule('vr');
  const canDelete = Boolean(getCurrentAccess().isAdmin);
  title.textContent = moduleTitle('vr');

  main.innerHTML = `
    <div class="section-head">
      <div>
        <h3>VR Lab</h3>
        <p>Esercizi in realtà virtuale per Meta Quest 2/3 (Meta Quest Browser): lettura del colpo dell’avversario, anticipo sulla palla in salita, esposizione all’altezza, tempo di reazione.</p>
      </div>
    </div>

    <section class="vr-lab-grid">
      <article class="panel">
        <div class="panel-header"><h3>Lettura del colpo</h3><p>Un avversario animato gioca un dritto in topspin, slice o piatto: l’atleta indica con il controller dove rimbalzerà la palla, anche leggendo solo il gesto.</p></div>
        <div class="panel-body vr-lab-launch">
          ${canLaunch
            ? `<a class="button button-primary" href="${escapeHtml(url)}">Apri VR Lab →</a>`
            : '<p class="vr-notice">Serve il permesso di scrittura sul modulo per avviare una serie.</p>'}
          <ol class="vr-muted">
            <li>Sul visore apri <strong>Meta Quest Browser</strong> ed entra in Tennis Player OS con lo stesso account.</li>
            <li>Apri questo modulo e tocca <strong>Apri VR Lab</strong>, oppure digita l’indirizzo qui sotto.</li>
            <li>Mettiti in piedi guardando verso la rete e premi <strong>Entra in VR</strong>: sarai 2 m dietro il centro della linea di fondo.</li>
          </ol>
          <div class="vr-lab-url">
            <code>${escapeHtml(url)}</code>
            <button class="button button-ghost" type="button" data-vr-copy>Copia</button>
          </div>
          <p class="vr-muted" id="vr-lab-pending" hidden></p>
        </div>
      </article>

      <article class="panel">
        <div class="panel-header"><h3>Altezza</h3><p>Prestazione sotto paura · esposizione al vuoto</p></div>
        <div class="panel-body vr-lab-launch">
          <p class="vr-muted">Trave d’acciaio tra due grattacieli, allineata a un’asse reale sul pavimento. Si comincia da seduti e a quota bassa; il grip riporta sempre a terra.</p>
          ${canLaunch
            ? `<a class="button button-primary" href="${escapeHtml(heightUrl)}">Apri Altezza →</a>`
            : '<p class="vr-notice">Serve il permesso di scrittura sul modulo.</p>'}
          <div id="vr-lab-height-history"><p class="vr-muted">Caricamento…</p></div>
        </div>
      </article>

      <article class="panel">
        <div class="panel-header"><h3>Palla in salita</h3><p>Anticipo · movimento in avanti · tempo di impatto</p></div>
        <div class="panel-body vr-lab-launch">
          <p class="vr-muted">Un lanciapalle oltre la rete manda una palla alta e lenta. L’atleta avanza dalla linea di fondo e la tocca con il controller poco prima dell’apice del rimbalzo: +100 al tempo ideale, 0 all’apice, negativo in discesa. Servono 2,5–3 m liberi in avanti.</p>
          ${canLaunch
            ? `<a class="button button-primary" href="${escapeHtml(risingUrl)}">Apri Palla in salita →</a>`
            : '<p class="vr-notice">Serve il permesso di scrittura sul modulo.</p>'}
        </div>
      </article>

      <article class="panel">
        <div class="panel-header"><h3>Lampo</h3><p>Neuro · tempo di reazione semplice</p></div>
        <div class="panel-body vr-lab-launch">
          <p class="vr-muted">Mani unite davanti al petto; dopo un’attesa casuale si accende un bersaglio a portata di braccio da toccare il prima possibile. Misura il tempo di reazione, diviso in latenza e movimento. Si fa da fermi.</p>
          ${canLaunch
            ? `<a class="button button-primary" href="${escapeHtml(flashUrl)}">Apri Lampo →</a>`
            : '<p class="vr-notice">Serve il permesso di scrittura sul modulo.</p>'}
        </div>
      </article>

      <article class="panel vr-lab-wide">
        <div class="panel-header"><h3>Storico · Lettura del colpo</h3><p>Errore medio tra punto indicato e rimbalzo reale, anche per tipo di colpo.</p></div>
        <div class="panel-body" id="vr-lab-history"><p class="vr-muted">Caricamento…</p></div>
      </article>

      <article class="panel vr-lab-wide">
        <div class="panel-header"><h3>Storico · Palla in salita</h3><p>Punteggio medio per serie e distribuzione dei contatti.</p></div>
        <div class="panel-body" id="vr-lab-rising-history"><p class="vr-muted">Caricamento…</p></div>
      </article>

      <article class="panel vr-lab-wide">
        <div class="panel-header"><h3>Storico · Lampo</h3><p>Tempo di reazione mediano per serie, latenza e movimento.</p></div>
        <div class="panel-body" id="vr-lab-flash-history"><p class="vr-muted">Caricamento…</p></div>
      </article>
    </section>
  `;

  main.querySelector('[data-vr-copy]')?.addEventListener('click', async event => {
    try {
      await navigator.clipboard.writeText(url);
      event.currentTarget.textContent = 'Copiato';
    } catch (_) {
      void showInAppAlert(url, { title: 'Indirizzo VR Lab' });
    }
  });

  const historyHost = main.querySelector('#vr-lab-history');
  const risingHost = main.querySelector('#vr-lab-rising-history');
  const heightHost = main.querySelector('#vr-lab-height-history');
  const flashHost = main.querySelector('#vr-lab-flash-history');

  async function refresh() {
    if (!historyHost.isConnected) return;
    try {
      await flushPendingVrSessions();
      const pending = pendingVrSessionCount(athleteId);
      const pendingNote = main.querySelector('#vr-lab-pending');
      if (pendingNote) {
        pendingNote.hidden = !pending;
        pendingNote.textContent = `${pending} sessione/i in attesa di salvataggio su questo dispositivo.`;
      }
      const [sessions, risingSessions, flashSessions, heightSessions] = await Promise.all([
        loadVrSessions(athleteId),
        loadVrSessions(athleteId, { drillKey: RISING_DRILL_KEY }),
        loadVrSessions(athleteId, { drillKey: FLASH_DRILL_KEY }),
        loadVrSessions(athleteId, { drillKey: HEIGHT_DRILL_KEY }),
      ]);
      if (!historyHost.isConnected) return;
      historyHost.innerHTML = historyMarkup(sessions, canDelete);
      if (risingHost) risingHost.innerHTML = risingHistoryMarkup(risingSessions, canDelete);
      if (flashHost) flashHost.innerHTML = flashHistoryMarkup(flashSessions, canDelete);
      if (heightHost) heightHost.innerHTML = heightHistoryMarkup(heightSessions, canDelete);
      main.querySelectorAll('[data-vr-delete]').forEach(button => {
        button.addEventListener('click', async () => {
          const confirmed = await showInAppConfirm('La sessione VR verrà eliminata definitivamente.', {
            title: 'Eliminare la sessione?',
            confirmLabel: 'Elimina',
            danger: true,
          });
          if (!confirmed) return;
          try {
            await deleteVrSession(button.dataset.vrDelete);
            await refresh();
          } catch (error) {
            void showInAppAlert(error.message, { title: 'Errore' });
          }
        });
      });
    } catch (error) {
      historyHost.innerHTML = `<p class="vr-notice">${escapeHtml(error.message)}</p>`;
      if (risingHost) risingHost.innerHTML = '';
      if (heightHost) heightHost.innerHTML = '';
      if (flashHost) flashHost.innerHTML = '';
    }
  }

  void refresh();
}
