// VR Lab · Disinnesco — pagina autonoma vr-mine.html (Meta Quest Browser o desktop).
// Stessa architettura di risingPage.js: riusa sessione Supabase e atleta selezionato.
import { requireAuthenticatedSession } from '../../cloud/auth.js?v=1.2.6';
import { loadCurrentAccountAccess } from '../../cloud/accountAccess.js?v=1.2.6';
import { canReadModule, canWriteModule, loadCurrentAccess } from '../../cloud/access.js?v=1.2.24';
import { getSelectedAthleteId, loadAccessibleAthletes } from '../../cloud/athlete.js?v=1.2.6';
import { flushPendingVrSessions, saveVrDiagnostics, saveVrSession } from '../../cloud/vrTrainingCloud.js?v=1.3.18';
import { moduleTitle } from '../../data/schema.js?v=1.2.6';
import { FUSES, LIVES, MINE_FIELDS, normalizeMinesSettings } from './minesDrill.js?v=1.3.24';
import { createMinesTrainer } from './minesTrainer.js?v=1.3.24';
import { isImmersiveVrSupported } from './flashTrainer.js?v=1.3.24';

const SETTINGS_KEY = 'tennisPlayerOS.vr.minesSettings.v1';
const DIAGNOSTICS_KEY = 'tennisPlayerOS.vr.minesDiagnostics.v1';

const root = document.querySelector('#vr-root');

function escapeHtml(value = '') {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function loadSettings() {
  try {
    return normalizeMinesSettings(JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null') || {});
  } catch (_) {
    return normalizeMinesSettings({});
  }
}

function storeSettings(settings) {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (_) {}
}

function readDiagnostics() {
  try { return JSON.parse(localStorage.getItem(DIAGNOSTICS_KEY) || 'null'); } catch (_) { return null; }
}

function storeDiagnostics(diagnostics) {
  try { localStorage.setItem(DIAGNOSTICS_KEY, JSON.stringify({ ...diagnostics, savedAt: new Date().toISOString() })); } catch (_) {}
}

function renderDiagnostics(host, diagnostics) {
  if (!diagnostics) {
    host.hidden = true;
    return;
  }
  host.hidden = false;
  const lines = [
    `Durata: ${diagnostics.durationS ?? diagnostics.elapsedS ?? '—'} s · frame VR disegnati: ${diagnostics.xrFrames}`,
    `Frame al secondo: ${(diagnostics.xrFramesPerSecond || []).join(' ') || '—'}`,
    diagnostics.errors?.length ? `Errori: ${diagnostics.errors.join(' | ')}` : 'Errori: nessuno',
    ...(diagnostics.events || []),
  ];
  host.querySelector('pre').textContent = lines.join('\n');
}

function athleteDisplayName(athlete) {
  return [athlete.firstName, athlete.lastName].filter(Boolean).join(' ')
    || athlete.cloudDisplayName || 'Atleta';
}

function deviceLabel() {
  return /OculusBrowser|Quest/i.test(navigator.userAgent) ? 'Meta Quest' : 'Browser desktop';
}

function showMessage(title, message, { retry = false } = {}) {
  root.innerHTML = `
    <main class="auth-gate">
      <section class="auth-card">
        <div class="auth-brand-mark" aria-hidden="true">◭</div>
        <div class="auth-kicker">Tennis Player OS · VR Lab · Disinnesco</div>
        <h1>${escapeHtml(title)}</h1>
        <p class="auth-intro">${escapeHtml(message)}</p>
        ${retry ? '<button class="auth-submit" type="button" data-vr-retry>Riprova</button>' : ''}
        <a class="auth-submit" href="./index.html">Torna all'app</a>
      </section>
    </main>
  `;
  root.querySelector('[data-vr-retry]')?.addEventListener('click', () => window.location.reload());
}

function resolveAthlete(athletes) {
  const requested = new URLSearchParams(location.search).get('athlete') || getSelectedAthleteId();
  return athletes.find(item => item.id === requested)
    || (athletes.length === 1 ? athletes[0] : null);
}

function pct(value) {
  return value == null ? '—' : `${String(value).replace('.', ',')}%`;
}

const SECTOR_LABELS = { left: 'sinistra', center: 'centro', right: 'destra' };

function renderSummary(host, summary, saveText = '') {
  if (!summary) {
    host.innerHTML = '<p class="vr-muted">Nessuna serie completata in questa sessione.</p>';
    return;
  }
  const sectors = Object.entries(summary.bySector || {})
    .map(([key, s]) => `${SECTOR_LABELS[key] || key} ${s.medianMs} ms (${s.count})`)
    .join(' · ');
  host.innerHTML = `
    <div class="vr-stats">
      <div><span>Punti</span><strong>${summary.score}</strong></div>
      <div><span>Durata</span><strong>${Math.round(summary.durationS ?? 0)} s</strong></div>
      <div><span>Disinnescate</span><strong>${summary.defused}</strong></div>
      <div><span>Insieme (max)</span><strong>${summary.maxActive}</strong></div>
    </div>
    <div class="vr-stats">
      <div><span>Tempo mediano</span><strong>${summary.medianDefuseMs ?? '—'} ms</strong></div>
      <div><span>Calore medio</span><strong>${pct(summary.meanHeatPct)}</strong></div>
      <div><span>Priorità giusta</span><strong>${pct(summary.priorityPct)}</strong></div>
      <div><span>Esplose</span><strong>${summary.exploded}</strong></div>
    </div>
    <p class="vr-muted">Calore medio: quanto del tempo di detonazione era già passato al tocco (più basso è meglio). Priorità giusta: quando c'erano più mine, si è toccata la più vicina all'esplosione.${sectors ? ` Tempo mediano per zona: ${escapeHtml(sectors)}.` : ''}</p>
    ${saveText ? `<p class="vr-save">${escapeHtml(saveText)}</p>` : ''}
  `;
}

async function start() {
  try {
    await requireAuthenticatedSession();
    await loadCurrentAccountAccess();
    const athletes = await loadAccessibleAthletes();
    const athlete = resolveAthlete(athletes);
    if (!athlete) {
      showMessage('Atleta non selezionato', 'Apri l’app, scegli l’atleta e avvia Disinnesco dal modulo VR Lab.');
      return;
    }
    await loadCurrentAccess(athlete.id);
    if (!canReadModule('vr') || !canWriteModule('vr')) {
      showMessage('Modulo non autorizzato', 'Per usare Disinnesco serve il permesso di scrittura sul modulo VR Lab per l’atleta selezionato.');
      return;
    }
    void flushPendingVrSessions();
    await renderPage(athlete);
  } catch (error) {
    console.error('VR Disinnesco startup failed:', error);
    const message = String(error?.message || 'Errore sconosciuto.');
    const network = /Failed to fetch|NetworkError|Load failed|network/i.test(message);
    showMessage(
      'Impossibile aprire Disinnesco',
      network ? `${message}. La connessione del visore non sembra ancora pronta.` : message,
      { retry: true },
    );
  }
}

async function renderPage(athlete) {
  const settings = loadSettings();
  const vrSupported = await isImmersiveVrSupported();

  root.innerHTML = `
    <header class="vr-topbar">
      <a class="vr-back" href="./index.html#/vr">← App</a>
      <div>
        <div class="vr-kicker">${escapeHtml(moduleTitle('vr'))} · Disinnesco</div>
        <h1>${escapeHtml(athleteDisplayName(athlete))}</h1>
      </div>
    </header>

    <main class="vr-layout">
      <section class="vr-stage-card">
        <div id="vr-stage" class="vr-stage" aria-label="Anteprima dell’esercizio"></div>
        <p class="vr-muted vr-stage-hint">
          Anteprima su schermo: Invio o clic avvia la serie · clic sulle mine per disinnescarle · Esc interrompe.
        </p>
      </section>

      <section class="vr-card">
        <h2>Serie</h2>
        <form id="vr-mines-settings" class="vr-form">
          <label>Detonazione
            <select name="fuse">
              ${Object.entries(FUSES).map(([key, item]) => `
                <option value="${key}" ${settings.fuse === key ? 'selected' : ''}>${escapeHtml(item.label)}</option>`).join('')}
            </select>
          </label>
          <label>Dove compaiono
            <select name="field">
              ${Object.entries(MINE_FIELDS).map(([key, item]) => `
                <option value="${key}" ${settings.field === key ? 'selected' : ''}>${escapeHtml(item.label)}</option>`).join('')}
            </select>
          </label>
          <label>Vite
            <select name="lives">
              ${LIVES.map(n => `<option value="${n}" ${settings.lives === n ? 'selected' : ''}>${n === 1 ? '1 (gara: finisce alla prima esplosione)' : n}</option>`).join('')}
            </select>
          </label>
        </form>
        <p class="vr-muted"><strong>Come funziona:</strong> le mine compaiono attorno a te a portata di braccio e cambiano colore da verde a giallo, arancio e rosso; toccale con il controller prima che esplodano. Compaiono sempre più spesso: la serie dura di solito 30–45 secondi.</p>
        <p class="vr-muted"><strong>Punti:</strong> 3 se la mina è ancora verde (primo terzo del tempo), 2 se gialla, 1 se arancio o rossa. Una mina esplosa costa una vita.</p>
      </section>

      <section class="vr-card">
        <h2>Prima di entrare</h2>
        <form id="vr-mines-safety" class="vr-form vr-safety">
          <label class="vr-check"><input type="checkbox" required /> <span>Ho almeno 1 m libero tutto attorno alle braccia aperte (anche ai lati e dietro), dentro il confine Guardian</span></label>
          <label class="vr-check"><input type="checkbox" required /> Cinghie dei controller ai polsi</label>
        </form>
        <div class="vr-actions">
          ${vrSupported
            ? '<button id="vr-enter" class="vr-button vr-button-primary" type="button">Entra in VR</button>'
            : `<p class="vr-notice">WebXR immersivo non disponibile su questo browser. Apri questa pagina dal <strong>Meta Quest Browser</strong> con lo stesso account: <code>${escapeHtml(location.origin + location.pathname)}</code></p>`}
        </div>
        <p class="vr-notice" id="vr-safety-hint" hidden></p>
        <ol class="vr-muted vr-steps">
          <li>In piedi al centro dell’anello giallo: si lavora senza fare passi, ruotando il busto.</li>
          <li>In VR tendi le braccia in avanti all’altezza delle spalle e premi il <strong>grilletto</strong>: le mine compariranno a portata delle tue mani.</li>
          <li>Tocca le mine con il controller (sfera azzurra), con qualsiasi mano, scegliendo ogni volta quella più vicina a esplodere.</li>
        </ol>
        <p class="vr-muted"><strong>In VR:</strong> grip tenuto premuto = interrompi la serie · grilletto nel riepilogo = nuova serie · grip nel riepilogo = esci.
          Per uscire in qualsiasi momento: tasto <strong>Meta</strong> → <strong>Esci</strong>.</p>
      </section>

      <section class="vr-card">
        <h2>Ultima serie</h2>
        <div id="vr-last-result"></div>
      </section>

      <section class="vr-card" id="vr-diagnostics" hidden>
        <h2>Diagnostica ultima sessione VR</h2>
        <pre class="vr-diagnostics"></pre>
      </section>
    </main>
  `;

  const form = root.querySelector('#vr-mines-settings');
  const safetyForm = root.querySelector('#vr-mines-safety');
  const safetyHint = root.querySelector('#vr-safety-hint');
  const lastResult = root.querySelector('#vr-last-result');
  const diagnosticsHost = root.querySelector('#vr-diagnostics');
  let lastSummary = null;
  let lastSaveText = '';
  renderSummary(lastResult, null);
  renderDiagnostics(diagnosticsHost, readDiagnostics());

  let diagnosticsUpload = null;
  const trainer = createMinesTrainer({
    host: root.querySelector('#vr-stage'),
    settings,
    onSeriesComplete: async session => {
      const outcome = await saveVrSession({ ...session, athleteId: athlete.id, device: deviceLabel() });
      lastSummary = session.summary;
      lastSaveText = outcome.saved
        ? 'Sessione salvata nel cloud.'
        : outcome.queued
          ? `Non salvata (${outcome.error}). È in coda su questo dispositivo e verrà ritentata.`
          : `Non salvata: ${outcome.error}`;
      renderSummary(lastResult, lastSummary, lastSaveText);
      return outcome;
    },
    onDiagnostics: snapshot => {
      storeDiagnostics(snapshot);
      if (!diagnosticsUpload) {
        diagnosticsUpload = saveVrDiagnostics(snapshot).finally(() => { diagnosticsUpload = null; });
      }
    },
    onEnd: ({ diagnostics } = {}) => {
      renderSummary(lastResult, lastSummary, lastSaveText);
      if (diagnostics) {
        storeDiagnostics(diagnostics);
        renderDiagnostics(diagnosticsHost, diagnostics);
      }
    },
  });

  window.addEventListener('error', event => trainer.logEvent(`errore pagina: ${event.message}`));
  window.addEventListener('unhandledrejection', event => trainer.logEvent(`promise rifiutata: ${event.reason?.message || event.reason}`));
  document.addEventListener('visibilitychange', () => trainer.logEvent(`pagina: ${document.visibilityState}`));

  function readForm() {
    const data = new FormData(form);
    return normalizeMinesSettings({
      fuse: String(data.get('fuse')),
      field: String(data.get('field')),
      lives: data.get('lives'),
    });
  }

  form.addEventListener('change', () => {
    const next = readForm();
    storeSettings(next);
    trainer.configure(next);
  });

  // La checklist non viene ricordata: va confermata a ogni apertura della pagina.
  function missingChecks() {
    return [...safetyForm.querySelectorAll('input[type="checkbox"]')].filter(input => !input.checked);
  }
  safetyForm.addEventListener('change', () => {
    if (!missingChecks().length) {
      safetyHint.hidden = true;
      safetyForm.classList.remove('vr-safety-missing');
    }
  });

  root.querySelector('#vr-enter')?.addEventListener('click', async event => {
    const button = event.currentTarget;
    const missing = missingChecks();
    if (missing.length) {
      safetyHint.hidden = false;
      safetyHint.textContent = `Prima di entrare spunta le voci di sicurezza qui sopra (ne mancano ${missing.length} su 2).`;
      safetyForm.classList.add('vr-safety-missing');
      safetyForm.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    button.disabled = true;
    try {
      trainer.configure(readForm());
      await trainer.enterVR();
    } catch (error) {
      console.error('WebXR session failed:', error);
      button.insertAdjacentHTML('afterend', `<p class="vr-notice">Impossibile avviare la sessione VR: ${escapeHtml(error?.message || error)}</p>`);
    } finally {
      button.disabled = false;
    }
  });
}

void start();
