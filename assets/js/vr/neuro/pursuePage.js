// VR Lab · Inseguimento — pagina autonoma vr-inseguimento.html (Meta Quest Browser o desktop).
// Stessa architettura di risingPage.js: riusa sessione Supabase e atleta selezionato.
import { requireAuthenticatedSession } from '../../cloud/auth.js?v=1.2.6';
import { loadCurrentAccountAccess } from '../../cloud/accountAccess.js?v=1.2.6';
import { canReadModule, canWriteModule, loadCurrentAccess } from '../../cloud/access.js?v=1.2.24';
import { getSelectedAthleteId, loadAccessibleAthletes } from '../../cloud/athlete.js?v=1.2.6';
import { flushPendingVrSessions, saveVrDiagnostics, saveVrSession } from '../../cloud/vrTrainingCloud.js?v=1.3.18';
import { moduleTitle } from '../../data/schema.js?v=1.2.6';
import { DURATIONS, FIELDS, SIZES, SPEEDS, normalizePursueSettings } from './pursueDrill.js?v=1.3.33';
import { createPursueTrainer } from './pursueTrainer.js?v=1.3.33';
import { isImmersiveVrSupported } from './flashTrainer.js?v=1.3.33';

const SETTINGS_KEY = 'tennisPlayerOS.vr.pursueSettings.v1';
const DIAGNOSTICS_KEY = 'tennisPlayerOS.vr.pursueDiagnostics.v1';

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
    return normalizePursueSettings(JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null') || {});
  } catch (_) {
    return normalizePursueSettings({});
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
        <div class="auth-kicker">Tennis Player OS · VR Lab · Inseguimento</div>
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
  const unit = (value, suffix) => (value == null ? '—' : `${String(value).replace('.', ',')} ${suffix}`);
  const hand = summary.hand === 'left' ? 'sinistra' : summary.hand === 'right' ? 'destra' : '—';
  const lag = summary.lagMs == null ? '—' : summary.lagMs < 0 ? `${-summary.lagMs} ms in anticipo` : ms(summary.lagMs);
  host.innerHTML = `
    <div class="vr-stats">
      <div><span>Dentro la sfera</span><strong>${pct(summary.onTargetPct)}</strong></div>
      <div><span>Distanza media dal centro</span><strong>${unit(summary.meanErrorCm, 'cm')}</strong></div>
      <div><span>Ritardo della mano</span><strong>${lag}</strong></div>
      <div><span>Mano</span><strong>${hand}</strong></div>
    </div>
    <div class="vr-stats">
      <div><span>Inizio → fine serie</span><strong>${pct(summary.firstThirdPct)} → ${pct(summary.lastThirdPct)}</strong></div>
      <div><span>Sinistra · centro · destra</span><strong>${pct(summary.leftPct)} · ${pct(summary.centerPct)} · ${pct(summary.rightPct)}</strong></div>
      <div><span>Sfera persa · per riprenderla</span><strong>${summary.losses} · ${ms(summary.medianRecoveryMs)}</strong></div>
      <div><span>Contatto più lungo</span><strong>${unit(summary.longestContactS, 's')}</strong></div>
    </div>
    <p class="vr-muted">Dentro la sfera: parte del tempo in cui il centro del controller era dentro la sfera. Ritardo: di quanto la mano segue la traiettoria della sfera. Inizio → fine: primo e ultimo terzo della serie, mentre la velocità cresce.</p>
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
      showMessage('Atleta non selezionato', 'Apri l’app, scegli l’atleta e avvia Inseguimento dal modulo VR Lab.');
      return;
    }
    await loadCurrentAccess(athlete.id);
    if (!canReadModule('vr') || !canWriteModule('vr')) {
      showMessage('Modulo non autorizzato', 'Per usare Inseguimento serve il permesso di scrittura sul modulo VR Lab per l’atleta selezionato.');
      return;
    }
    void flushPendingVrSessions();
    await renderPage(athlete);
  } catch (error) {
    console.error('VR Inseguimento startup failed:', error);
    const message = String(error?.message || 'Errore sconosciuto.');
    const network = /Failed to fetch|NetworkError|Load failed|network/i.test(message);
    showMessage(
      'Impossibile aprire Inseguimento',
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
        <div class="vr-kicker">${escapeHtml(moduleTitle('vr'))} · Inseguimento</div>
        <h1>${escapeHtml(athleteDisplayName(athlete))}</h1>
      </div>
    </header>

    <main class="vr-layout">
      <section class="vr-stage-card">
        <div id="vr-stage" class="vr-stage" aria-label="Anteprima dell’esercizio"></div>
        <p class="vr-muted vr-stage-hint">
          Anteprima su schermo: Invio avvia la serie · il puntatore del mouse è la mano: tienilo sulla sfera per farla partire, poi seguila · Esc interrompe.
        </p>
      </section>

      <section class="vr-card">
        <h2>Serie</h2>
        <form id="vr-pursue-settings" class="vr-form">
          <label>Durata
            <select name="duration">
              ${Object.entries(DURATIONS).map(([key, item]) => `
                <option value="${key}" ${settings.duration === key ? 'selected' : ''}>${escapeHtml(item.label)}</option>`).join('')}
            </select>
          </label>
          <label>Velocità
            <select name="speed">
              ${Object.entries(SPEEDS).map(([key, item]) => `
                <option value="${key}" ${settings.speed === key ? 'selected' : ''}>${escapeHtml(item.label)}</option>`).join('')}
            </select>
          </label>
          <label>Sfera
            <select name="size">
              ${Object.entries(SIZES).map(([key, item]) => `
                <option value="${key}" ${settings.size === key ? 'selected' : ''}>${escapeHtml(item.label)}</option>`).join('')}
            </select>
          </label>
          <label>Campo
            <select name="field">
              ${Object.entries(FIELDS).map(([key, item]) => `
                <option value="${key}" ${settings.field === key ? 'selected' : ''}>${escapeHtml(item.label)}</option>`).join('')}
            </select>
          </label>
        </form>
        <p class="vr-muted"><strong>Come funziona:</strong> davanti a te c’è una sfera ferma. Mettici dentro il controller: la serie parte e quella è la mano della serie. Da quel momento la sfera si sposta di continuo, a portata di braccio, con cambi di direzione improvvisi e sempre più veloce: tieni il controller esattamente dentro. <strong>Verde</strong> = ci sei, <strong>rossa</strong> = sei fuori.</p>
        <p class="vr-muted"><strong>Risultato:</strong> la percentuale del tempo passato dentro la sfera. Conta il centro del controller, segnato da un puntino bianco come il centro della sfera.</p>
        <p class="vr-muted"><strong>Ascolta:</strong> un suono continuo segue la sfera nello spazio: acuto quando ci sei sopra, grave quando la perdi. Il controller vibra quando esci.</p>
      </section>

      <section class="vr-card">
        <h2>Prima di entrare</h2>
        <form id="vr-pursue-safety" class="vr-form vr-safety">
          <label class="vr-check"><input type="checkbox" required /> <span>Ho almeno 1,5 m libero attorno a me, dentro il confine Guardian: si gira il busto e si allunga il braccio</span></label>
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
          <li>In VR tendi le braccia in avanti all’altezza delle spalle e premi il <strong>grilletto</strong>: compare la sfera.</li>
          <li>Metti il controller dentro la sfera: dopo un istante comincia a muoversi. Seguila fino alla fine.</li>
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

  const form = root.querySelector('#vr-pursue-settings');
  const safetyForm = root.querySelector('#vr-pursue-safety');
  const safetyHint = root.querySelector('#vr-safety-hint');
  const lastResult = root.querySelector('#vr-last-result');
  const diagnosticsHost = root.querySelector('#vr-diagnostics');
  let lastSummary = null;
  let lastSaveText = '';
  renderSummary(lastResult, null);
  renderDiagnostics(diagnosticsHost, readDiagnostics());

  let diagnosticsUpload = null;
  const trainer = createPursueTrainer({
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
    return normalizePursueSettings({
      duration: String(data.get('duration')),
      speed: String(data.get('speed')),
      size: String(data.get('size')),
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
