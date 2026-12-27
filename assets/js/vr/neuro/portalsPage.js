// VR Lab · Portali — pagina autonoma vr-portali.html (Meta Quest Browser o desktop).
// Stessa architettura di risingPage.js: riusa sessione Supabase e atleta selezionato.
import { requireAuthenticatedSession } from '../../cloud/auth.js?v=1.2.6';
import { loadCurrentAccountAccess } from '../../cloud/accountAccess.js?v=1.2.6';
import { canReadModule, canWriteModule, loadCurrentAccess } from '../../cloud/access.js?v=1.2.24';
import { getSelectedAthleteId, loadAccessibleAthletes } from '../../cloud/athlete.js?v=1.2.6';
import { flushPendingVrSessions, saveVrDiagnostics, saveVrSession } from '../../cloud/vrTrainingCloud.js?v=1.3.18';
import { moduleTitle } from '../../data/schema.js?v=1.2.6';
import { DURATIONS, FIELDS, MAX_MULTIPLIER, STREAK_PER_STEP, normalizePortalsSettings } from './portalsDrill.js?v=1.3.30';
import { createPortalsTrainer } from './portalsTrainer.js?v=1.3.30';
import { isImmersiveVrSupported } from './flashTrainer.js?v=1.3.30';

const SETTINGS_KEY = 'tennisPlayerOS.vr.portalsSettings.v1';
const DIAGNOSTICS_KEY = 'tennisPlayerOS.vr.portalsDiagnostics.v1';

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
    return normalizePortalsSettings(JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null') || {});
  } catch (_) {
    return normalizePortalsSettings({});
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
        <div class="auth-kicker">Tennis Player OS · VR Lab · Portali</div>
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

function renderSummary(host, summary, saveText = '') {
  if (!summary) {
    host.innerHTML = '<p class="vr-muted">Nessuna serie completata in questa sessione.</p>';
    return;
  }
  const ms = value => (value == null ? '—' : `${value} ms`);
  host.innerHTML = `
    <div class="vr-stats">
      <div><span>Punti</span><strong>${summary.score}</strong></div>
      <div><span>Prese</span><strong>${summary.caught}</strong></div>
      <div><span>Colore sbagliato · perse</span><strong>${summary.wrong} · ${summary.missed}</strong></div>
      <div><span>Serie migliore</span><strong>${summary.maxStreak} (×${summary.maxMultiplier})</strong></div>
    </div>
    <div class="vr-stats">
      <div><span>Tempo mediano</span><strong>${ms(summary.medianRtMs)}</strong></div>
      <div><span>Mano sinistra · destra</span><strong>${ms(summary.medianRtLeftMs)} · ${ms(summary.medianRtRightMs)}</strong></div>
      <div><span>Costo del cambio colore</span><strong>${summary.switchCostMs == null ? '—' : `${summary.switchCostMs >= 0 ? '+' : '−'}${Math.abs(summary.switchCostMs)} ms`}</strong></div>
      <div><span>Precisione</span><strong>${pct(summary.accuracyPct)}</strong></div>
    </div>
    <p class="vr-muted">Tempi dall’apertura del portale alla presa (mediana). Costo del cambio colore: quanto in più serve quando la mano aveva l’altro colore e andava cambiato col grilletto.</p>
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
      showMessage('Atleta non selezionato', 'Apri l’app, scegli l’atleta e avvia Portali dal modulo VR Lab.');
      return;
    }
    await loadCurrentAccess(athlete.id);
    if (!canReadModule('vr') || !canWriteModule('vr')) {
      showMessage('Modulo non autorizzato', 'Per usare Portali serve il permesso di scrittura sul modulo VR Lab per l’atleta selezionato.');
      return;
    }
    void flushPendingVrSessions();
    await renderPage(athlete);
  } catch (error) {
    console.error('VR Portali startup failed:', error);
    const message = String(error?.message || 'Errore sconosciuto.');
    const network = /Failed to fetch|NetworkError|Load failed|network/i.test(message);
    showMessage(
      'Impossibile aprire Portali',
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
        <div class="vr-kicker">${escapeHtml(moduleTitle('vr'))} · Portali</div>
        <h1>${escapeHtml(athleteDisplayName(athlete))}</h1>
      </div>
    </header>

    <main class="vr-layout">
      <section class="vr-stage-card">
        <div id="vr-stage" class="vr-stage" aria-label="Anteprima dell’esercizio"></div>
        <p class="vr-muted vr-stage-hint">
          Anteprima su schermo: Invio avvia la serie · clic sinistro / destro su una sfera = mano sinistra / destra · Q / E cambiano il colore della mano sinistra / destra · Esc interrompe.
        </p>
      </section>

      <section class="vr-card">
        <h2>Serie</h2>
        <form id="vr-portals-settings" class="vr-form">
          <label>Durata
            <select name="duration">
              ${Object.entries(DURATIONS).map(([key, item]) => `
                <option value="${key}" ${settings.duration === key ? 'selected' : ''}>${escapeHtml(item.label)}</option>`).join('')}
            </select>
          </label>
          <label>Portali
            <select name="field">
              ${Object.entries(FIELDS).map(([key, item]) => `
                <option value="${key}" ${settings.field === key ? 'selected' : ''}>${escapeHtml(item.label)}</option>`).join('')}
            </select>
          </label>
        </form>
        <p class="vr-muted"><strong>Come funziona:</strong> ogni mano tiene una sfera colorata: la sinistra è <strong>verde</strong> o <strong>rossa</strong>, la destra <strong>viola</strong> o <strong>blu</strong>; il <strong>grilletto</strong> di quella mano la fa passare all’altro colore (il pallino sotto la sfera mostra il colore alternativo). Attorno a te si aprono dei portali colorati e da ciascuno esce una sfera dello stesso colore che vola verso di te con una traiettoria curva: toccala con la mano che ha il suo colore. Il colore ti dice quale mano usare e se prima devi cambiarlo. Col passare del tempo i portali si aprono più spesso, anche più di uno insieme, e le sfere vanno più veloci.</p>
        <p class="vr-muted"><strong>Punti:</strong> ogni presa vale quanto il moltiplicatore, che sale di uno ogni ${STREAK_PER_STEP} prese di fila, fino a ×${MAX_MULTIPLIER}. Una sfera toccata col colore sbagliato o lasciata passare riporta il moltiplicatore a ×1.</p>
        <p class="vr-muted"><strong>Ascolta:</strong> l’apertura di un portale si sente da dove avviene (suono 3D) e ogni colore ha la sua nota.</p>
      </section>

      <section class="vr-card">
        <h2>Prima di entrare</h2>
        <form id="vr-portals-safety" class="vr-form vr-safety">
          <label class="vr-check"><input type="checkbox" required /> <span>Ho almeno 1,5 m libero attorno a me, dentro il confine Guardian: si gira il busto e si allungano le braccia</span></label>
          <label class="vr-check"><input type="checkbox" required /> Cinghie dei controller ai polsi</label>
        </form>
        <div class="vr-actions">
          ${vrSupported
            ? '<button id="vr-enter" class="vr-button vr-button-primary" type="button">Entra in VR</button>'
            : `<p class="vr-notice">WebXR immersivo non disponibile su questo browser. Apri questa pagina dal <strong>Meta Quest Browser</strong> con lo stesso account: <code>${escapeHtml(location.origin + location.pathname)}</code></p>`}
        </div>
        <p class="vr-notice" id="vr-safety-hint" hidden></p>
        <ol class="vr-muted vr-steps">
          <li>In piedi, senza fare passi: si gira il busto (e la testa) e si allungano le braccia.</li>
          <li>In VR tendi le braccia in avanti all’altezza delle spalle e premi il <strong>grilletto</strong>: parte la serie.</li>
          <li>Guarda il colore di ogni portale, prepara la mano giusta (grilletto se serve cambiare colore) e tocca la sfera quando arriva.</li>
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

  const form = root.querySelector('#vr-portals-settings');
  const safetyForm = root.querySelector('#vr-portals-safety');
  const safetyHint = root.querySelector('#vr-safety-hint');
  const lastResult = root.querySelector('#vr-last-result');
  const diagnosticsHost = root.querySelector('#vr-diagnostics');
  let lastSummary = null;
  let lastSaveText = '';
  renderSummary(lastResult, null);
  renderDiagnostics(diagnosticsHost, readDiagnostics());

  let diagnosticsUpload = null;
  const trainer = createPortalsTrainer({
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
    return normalizePortalsSettings({
      duration: String(data.get('duration')),
      field: String(data.get('field')),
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
