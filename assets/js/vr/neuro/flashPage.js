// VR Lab · Lampo — pagina autonoma vr-lampo.html (Meta Quest Browser o desktop).
// Stessa architettura di risingPage.js: riusa sessione Supabase e atleta selezionato.
import { requireAuthenticatedSession } from '../../cloud/auth.js?v=1.2.6';
import { loadCurrentAccountAccess } from '../../cloud/accountAccess.js?v=1.2.6';
import { canReadModule, canWriteModule, loadCurrentAccess } from '../../cloud/access.js?v=1.2.24';
import { getSelectedAthleteId, loadAccessibleAthletes } from '../../cloud/athlete.js?v=1.2.6';
import { flushPendingVrSessions, saveVrDiagnostics, saveVrSession } from '../../cloud/vrTrainingCloud.js?v=1.3.18';
import { moduleTitle } from '../../data/schema.js?v=1.2.6';
import { FIELDS, TARGET_SIZES } from './targetEngine.js?v=1.3.20';
import { TRIAL_COUNTS, normalizeFlashSettings } from './flashDrill.js?v=1.3.20';
import { createFlashTrainer, formatMs, isImmersiveVrSupported } from './flashTrainer.js?v=1.3.20';

const SETTINGS_KEY = 'tennisPlayerOS.vr.flashSettings.v1';
const DIAGNOSTICS_KEY = 'tennisPlayerOS.vr.flashDiagnostics.v1';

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
    return normalizeFlashSettings(JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null') || {});
  } catch (_) {
    return normalizeFlashSettings({});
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
        <div class="auth-kicker">Tennis Player OS · VR Lab · Lampo</div>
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

const SECTOR_LABELS = { left: 'Sinistra', center: 'Centro', right: 'Destra' };

function renderSummary(host, summary, saveText = '') {
  if (!summary) {
    host.innerHTML = '<p class="vr-muted">Nessuna serie completata in questa sessione.</p>';
    return;
  }
  const sectors = Object.entries(summary.bySector || {})
    .map(([key, s]) => `${SECTOR_LABELS[key] || key} ${formatMs(s.medianRtMs)} (${s.count})`)
    .join(' · ');
  host.innerHTML = `
    <div class="vr-stats">
      <div><span>Tempo mediano</span><strong>${escapeHtml(formatMs(summary.medianRtMs))}</strong></div>
      <div><span>Latenza</span><strong>${escapeHtml(formatMs(summary.medianOnsetMs))}</strong></div>
      <div><span>Movimento</span><strong>${escapeHtml(formatMs(summary.medianMotorMs))}</strong></div>
      <div><span>Migliore</span><strong>${escapeHtml(formatMs(summary.bestRtMs))}</strong></div>
    </div>
    <div class="vr-stats">
      <div><span>Colpiti</span><strong>${summary.hits}</strong></div>
      <div><span>Mancati</span><strong>${summary.misses}</strong></div>
      <div><span>Anticipi</span><strong>${summary.anticipations}</strong></div>
      <div><span>False partenze</span><strong>${summary.falseStarts}</strong></div>
    </div>
    <p class="vr-muted">Variabilità (scarto interquartile): ${escapeHtml(formatMs(summary.iqrRtMs))}${sectors ? ` · per zona: ${escapeHtml(sectors)}` : ''}</p>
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
      showMessage('Atleta non selezionato', 'Apri l’app, scegli l’atleta e avvia Lampo dal modulo VR Lab.');
      return;
    }
    await loadCurrentAccess(athlete.id);
    if (!canReadModule('vr') || !canWriteModule('vr')) {
      showMessage('Modulo non autorizzato', 'Per usare Lampo serve il permesso di scrittura sul modulo VR Lab per l’atleta selezionato.');
      return;
    }
    void flushPendingVrSessions();
    await renderPage(athlete);
  } catch (error) {
    console.error('VR Lampo startup failed:', error);
    const message = String(error?.message || 'Errore sconosciuto.');
    const network = /Failed to fetch|NetworkError|Load failed|network/i.test(message);
    showMessage(
      'Impossibile aprire Lampo',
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
        <div class="vr-kicker">${escapeHtml(moduleTitle('vr'))} · Lampo</div>
        <h1>${escapeHtml(athleteDisplayName(athlete))}</h1>
      </div>
    </header>

    <main class="vr-layout">
      <section class="vr-stage-card">
        <div id="vr-stage" class="vr-stage" aria-label="Anteprima dell’esercizio"></div>
        <p class="vr-muted vr-stage-hint">
          Anteprima su schermo: Invio o clic avvia la serie · Spazio appena compare il bersaglio · Esc interrompe.
        </p>
      </section>

      <section class="vr-card">
        <h2>Serie</h2>
        <form id="vr-flash-settings" class="vr-form">
          <label>Bersagli
            <select name="trialCount">
              ${TRIAL_COUNTS.map(n => `<option value="${n}" ${settings.trialCount === n ? 'selected' : ''}>${n}</option>`).join('')}
            </select>
          </label>
          <label>Campo visivo
            <select name="field">
              ${Object.entries(FIELDS).map(([key, item]) => `
                <option value="${key}" ${settings.field === key ? 'selected' : ''}>${escapeHtml(item.label)}</option>`).join('')}
            </select>
          </label>
          <label>Bersaglio
            <select name="size">
              ${Object.entries(TARGET_SIZES).map(([key, item]) => `
                <option value="${key}" ${settings.size === key ? 'selected' : ''}>${escapeHtml(item.label)} (${Math.round(item.radiusM * 200)} cm)</option>`).join('')}
            </select>
          </label>
        </form>
        <p class="vr-muted"><strong>Misure:</strong> tempo totale dallo stimolo al contatto, diviso in <em>latenza</em> (la mano inizia a muoversi) e <em>movimento</em>. Si usa la mediana, meno sensibile a una prova storta.</p>
        <p class="vr-muted"><strong>Esclusi dalle statistiche:</strong> anticipi (mano partita prima di 100 ms) e mancati (nessun contatto entro 1,5 s). Le false partenze, uscite dalla sfera prima del bersaglio, fanno ripetere l’attesa.</p>
      </section>

      <section class="vr-card">
        <h2>Prima di entrare</h2>
        <form id="vr-flash-safety" class="vr-form vr-safety">
          <label class="vr-check"><input type="checkbox" required /> <span>Ho almeno 1 m libero attorno alle braccia aperte, dentro il confine Guardian</span></label>
          <label class="vr-check"><input type="checkbox" required /> Cinghie dei controller ai polsi</label>
        </form>
        <div class="vr-actions">
          ${vrSupported
            ? '<button id="vr-enter" class="vr-button vr-button-primary" type="button">Entra in VR</button>'
            : `<p class="vr-notice">WebXR immersivo non disponibile su questo browser. Apri questa pagina dal <strong>Meta Quest Browser</strong> con lo stesso account: <code>${escapeHtml(location.origin + location.pathname)}</code></p>`}
        </div>
        <p class="vr-notice" id="vr-safety-hint" hidden></p>
        <ol class="vr-muted vr-steps">
          <li>In piedi, fermo: si lavora senza fare passi.</li>
          <li>In VR tendi le braccia in avanti all’altezza delle spalle e premi il <strong>grilletto</strong>: l’esercizio si adatta alla tua portata e alla tua altezza.</li>
          <li>Porta le mani unite nella <strong>sfera blu</strong> davanti al petto (diventa verde). Dopo un’attesa casuale compare un bersaglio: toccalo con il controller il prima possibile, con la mano che preferisci.</li>
          <li>Torna nella sfera per il bersaglio successivo. Uscire prima che compaia è una falsa partenza.</li>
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

  const form = root.querySelector('#vr-flash-settings');
  const safetyForm = root.querySelector('#vr-flash-safety');
  const safetyHint = root.querySelector('#vr-safety-hint');
  const lastResult = root.querySelector('#vr-last-result');
  const diagnosticsHost = root.querySelector('#vr-diagnostics');
  let lastSummary = null;
  let lastSaveText = '';
  renderSummary(lastResult, null);
  renderDiagnostics(diagnosticsHost, readDiagnostics());

  let diagnosticsUpload = null;
  const trainer = createFlashTrainer({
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
    return normalizeFlashSettings({
      trialCount: data.get('trialCount'),
      field: String(data.get('field')),
      size: String(data.get('size')),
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
