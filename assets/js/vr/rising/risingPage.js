// VR Lab · Palla in salita — pagina autonoma vr-anticipo.html (Meta Quest Browser o desktop).
// Stessa architettura di vrPage.js: riusa sessione Supabase e atleta selezionato.
import { requireAuthenticatedSession } from '../../cloud/auth.js?v=1.2.6';
import { loadCurrentAccountAccess } from '../../cloud/accountAccess.js?v=1.2.6';
import { canReadModule, canWriteModule, loadCurrentAccess } from '../../cloud/access.js?v=1.2.24';
import { getSelectedAthleteId, loadAccessibleAthletes } from '../../cloud/athlete.js?v=1.2.6';
import { flushPendingVrSessions, saveVrDiagnostics, saveVrSession } from '../../cloud/vrTrainingCloud.js?v=1.3.18';
import { moduleTitle } from '../../data/schema.js?v=1.2.6';
import {
  LEADS,
  RISING_DIFFICULTIES,
  SPACES,
  TRIAL_COUNTS,
  normalizeRisingSettings,
} from './risingDrill.js?v=1.3.18';
import { createRisingTrainer, describeDelta, formatScore, isImmersiveVrSupported } from './risingTrainer.js?v=1.3.18';

const SETTINGS_KEY = 'tennisPlayerOS.vr.risingSettings.v1';
const DIAGNOSTICS_KEY = 'tennisPlayerOS.vr.risingDiagnostics.v1';

const root = document.querySelector('#vr-root');

function escapeHtml(value = '') {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function decimal(value) {
  return String(value).replace('.', ',');
}

function loadSettings() {
  try {
    return normalizeRisingSettings(JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null') || {});
  } catch (_) {
    return normalizeRisingSettings({});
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
        <div class="auth-kicker">Tennis Player OS · VR Lab · Palla in salita</div>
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

function renderSummary(host, summary, saveText = '') {
  if (!summary) {
    host.innerHTML = '<p class="vr-muted">Nessuna serie completata in questa sessione.</p>';
    return;
  }
  host.innerHTML = `
    <div class="vr-stats">
      <div><span>Punteggio medio</span><strong>${escapeHtml(formatScore(summary.meanScore))}</strong></div>
      <div><span>Mediano</span><strong>${escapeHtml(formatScore(summary.medianScore))}</strong></div>
      <div><span>Migliore</span><strong>${escapeHtml(formatScore(summary.bestScore))}</strong></div>
      <div><span>Palle</span><strong>${summary.trialCount}</strong></div>
    </div>
    <div class="vr-stats">
      <div><span>In salita</span><strong>${summary.rising}</strong></div>
      <div><span>All’apice</span><strong>${summary.apex}</strong></div>
      <div><span>In discesa</span><strong>${summary.falling}</strong></div>
      <div><span>Mancate</span><strong>${summary.misses}</strong></div>
    </div>
    <p class="vr-muted">Scarto medio dal tempo ideale: ${escapeHtml(describeDelta(summary.meanDeltaMs))}${summary.meanStartMoveMs != null ? ` · partenza in avanti dopo ${Math.round(summary.meanStartMoveMs)} ms dal lancio` : ''}</p>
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
      showMessage('Atleta non selezionato', 'Apri l’app, scegli l’atleta e avvia Palla in salita dal modulo 13.');
      return;
    }
    await loadCurrentAccess(athlete.id);
    if (!canReadModule('vr') || !canWriteModule('vr')) {
      showMessage('Modulo non autorizzato', 'Per usare Palla in salita serve il permesso di scrittura sul modulo VR Lab per l’atleta selezionato.');
      return;
    }
    void flushPendingVrSessions();
    await renderPage(athlete);
  } catch (error) {
    console.error('VR Palla in salita startup failed:', error);
    const message = String(error?.message || 'Errore sconosciuto.');
    const network = /Failed to fetch|NetworkError|Load failed|network/i.test(message);
    showMessage(
      'Impossibile aprire Palla in salita',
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
        <div class="vr-kicker">${escapeHtml(moduleTitle('vr'))} · Palla in salita</div>
        <h1>${escapeHtml(athleteDisplayName(athlete))}</h1>
      </div>
    </header>

    <main class="vr-layout">
      <section class="vr-stage-card">
        <div id="vr-stage" class="vr-stage" aria-label="Anteprima del campo"></div>
        <p class="vr-muted vr-stage-hint">
          Anteprima su schermo: Invio o clic avvia la serie · W/S (o frecce) avanti e indietro, A/D di lato · spazio = colpisci · Esc interrompe.
        </p>
      </section>

      <section class="vr-card">
        <h2>Serie</h2>
        <form id="vr-rising-settings" class="vr-form">
          <label>Palle
            <select name="trialCount">
              ${TRIAL_COUNTS.map(n => `<option value="${n}" ${settings.trialCount === n ? 'selected' : ''}>${n}</option>`).join('')}
            </select>
          </label>
          <label>Difficoltà
            <select name="difficulty">
              ${Object.entries(RISING_DIFFICULTIES).map(([key, item]) => `
                <option value="${key}" ${settings.difficulty === key ? 'selected' : ''}>${escapeHtml(item.label)}</option>`).join('')}
            </select>
          </label>
          <label>Impatto ideale prima dell’apice
            <select name="leadS">
              ${LEADS.map(v => `<option value="${v}" ${settings.leadS === v ? 'selected' : ''}>${decimal(v)} s</option>`).join('')}
            </select>
          </label>
          <label>Spazio libero in avanti
            <select name="spaceM">
              ${SPACES.map(v => `<option value="${v}" ${settings.spaceM === v ? 'selected' : ''}>${decimal(v)} m</option>`).join('')}
            </select>
          </label>
        </form>
        <p class="vr-muted"><strong>Punteggio:</strong> +100 al tempo ideale, 0 all’apice esatto, negativo in discesa (fino a −100). Troppo presto scende verso 0. Palla non toccata: −100.</p>
        <p class="vr-muted"><strong>Difficoltà:</strong> più alta = palla più veloce dopo il rimbalzo e meno tempo per arrivare.</p>
      </section>

      <section class="vr-card">
        <h2>Prima di entrare</h2>
        <form id="vr-rising-safety" class="vr-form vr-safety">
          <label class="vr-check"><input type="checkbox" required /> <span>Davanti alla partenza ho <span id="vr-space-label">${decimal(settings.spaceM)} m</span> liberi (più 1 m ai lati), dentro il confine Guardian in modalità «spazio di gioco»</span></label>
          <label class="vr-check"><input type="checkbox" required /> Pavimento sgombro e non scivoloso, scarpe chiuse, cinghie dei controller ai polsi</label>
        </form>
        <div class="vr-actions">
          ${vrSupported
            ? '<button id="vr-enter" class="vr-button vr-button-primary" type="button">Entra in VR</button>'
            : `<p class="vr-notice">WebXR immersivo non disponibile su questo browser. Apri questa pagina dal <strong>Meta Quest Browser</strong> con lo stesso account: <code>${escapeHtml(location.origin + location.pathname)}</code></p>`}
        </div>
        <p class="vr-notice" id="vr-safety-hint" hidden></p>
        <ol class="vr-muted vr-steps">
          <li>Mettiti in piedi nel punto di partenza, con lo spazio libero davanti, e guarda nella direzione in cui avanzerai.</li>
          <li>In VR premi il <strong>grilletto</strong>: quel punto diventa il cerchio di partenza, 50 cm dietro la linea di fondo. La corsia tratteggiata a terra mostra lo spazio usato (diventa rossa se lo superi).</li>
          <li>Resta fermo nel cerchio: il lanciapalle oltre la rete lancia la palla poco dopo. Avanza e <strong>tocca la palla con il controller</strong> (sfera gialla) mentre sale, poco prima dell’apice.</li>
          <li>Torna nel cerchio: la palla successiva parte solo quando sei di nuovo fermo alla partenza.</li>
        </ol>
        <p class="vr-muted"><strong>In VR:</strong> grilletto durante l’attesa = ricentra la partenza · grip tenuto premuto = interrompi la serie · grip nel riepilogo = esci.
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

  const form = root.querySelector('#vr-rising-settings');
  const safetyForm = root.querySelector('#vr-rising-safety');
  const safetyHint = root.querySelector('#vr-safety-hint');
  const lastResult = root.querySelector('#vr-last-result');
  const diagnosticsHost = root.querySelector('#vr-diagnostics');
  let lastSummary = null;
  let lastSaveText = '';
  renderSummary(lastResult, null);
  renderDiagnostics(diagnosticsHost, readDiagnostics());

  let diagnosticsUpload = null;
  const trainer = createRisingTrainer({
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
    return normalizeRisingSettings({
      trialCount: data.get('trialCount'),
      difficulty: String(data.get('difficulty')),
      leadS: data.get('leadS'),
      spaceM: data.get('spaceM'),
    });
  }

  form.addEventListener('change', () => {
    const next = readForm();
    storeSettings(next);
    root.querySelector('#vr-space-label').textContent = `${decimal(next.spaceM)} m`;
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
