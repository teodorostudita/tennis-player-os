// VR Lab · Filtro — pagina autonoma vr-filtro.html (Meta Quest Browser o desktop).
// Stessa architettura di risingPage.js: riusa sessione Supabase e atleta selezionato.
import { requireAuthenticatedSession } from '../../cloud/auth.js?v=1.2.6';
import { loadCurrentAccountAccess } from '../../cloud/accountAccess.js?v=1.2.6';
import { canReadModule, canWriteModule, loadCurrentAccess } from '../../cloud/access.js?v=1.2.24';
import { getSelectedAthleteId, loadAccessibleAthletes } from '../../cloud/athlete.js?v=1.2.6';
import { flushPendingVrSessions, saveVrDiagnostics, saveVrSession } from '../../cloud/vrTrainingCloud.js?v=1.3.18';
import { moduleTitle } from '../../data/schema.js?v=1.2.6';
import { LIVES, ROTATION_FROM, START_LEVELS, normalizeFilterSettings } from './filterDrill.js?v=1.3.29';
import { createFilterTrainer } from './filterTrainer.js?v=1.3.29';
import { isImmersiveVrSupported } from './flashTrainer.js?v=1.3.29';

const SETTINGS_KEY = 'tennisPlayerOS.vr.filterSettings.v1';
const DIAGNOSTICS_KEY = 'tennisPlayerOS.vr.filterDiagnostics.v1';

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
    return normalizeFilterSettings(JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null') || {});
  } catch (_) {
    return normalizeFilterSettings({});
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
        <div class="auth-kicker">Tennis Player OS · VR Lab · Filtro</div>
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
  host.innerHTML = `
    <div class="vr-stats">
      <div><span>Punti</span><strong>${summary.score}</strong></div>
      <div><span>Livello</span><strong>${summary.levelReached ?? '—'}</strong></div>
      <div><span>Precisione</span><strong>${escapeHtml(pct(summary.accuracyPct))}</strong></div>
      <div><span>Serie migliore</span><strong>${summary.maxStreak}</strong></div>
    </div>
    <div class="vr-stats">
      <div><span>Colpiti giusti</span><strong>${summary.hits}</strong></div>
      <div><span>Colpi sbagliati</span><strong>${summary.wrong}</strong></div>
      <div><span>Mancati</span><strong>${summary.misses}</strong></div>
      <div><span>Lasciati passare</span><strong>${summary.rejected}</strong></div>
    </div>
    <p class="vr-muted">Impulsività (sbagliati colpiti): ${escapeHtml(pct(summary.commissionPct))} · disattenzione (giusti mancati): ${escapeHtml(pct(summary.omissionPct))} ·
      errori subito dopo un cambio di regola ${escapeHtml(pct(summary.switchErrorPct))} contro ${escapeHtml(pct(summary.steadyErrorPct))} a regola stabile ·
      con frecce ruotate ${escapeHtml(pct(summary.rotatedErrorPct))} · ${summary.trialCount} cubi in ${Math.round(summary.durationS ?? 0)} s</p>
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
      showMessage('Atleta non selezionato', 'Apri l’app, scegli l’atleta e avvia Filtro dal modulo VR Lab.');
      return;
    }
    await loadCurrentAccess(athlete.id);
    if (!canReadModule('vr') || !canWriteModule('vr')) {
      showMessage('Modulo non autorizzato', 'Per usare Filtro serve il permesso di scrittura sul modulo VR Lab per l’atleta selezionato.');
      return;
    }
    void flushPendingVrSessions();
    await renderPage(athlete);
  } catch (error) {
    console.error('VR Filtro startup failed:', error);
    const message = String(error?.message || 'Errore sconosciuto.');
    const network = /Failed to fetch|NetworkError|Load failed|network/i.test(message);
    showMessage(
      'Impossibile aprire Filtro',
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
        <div class="vr-kicker">${escapeHtml(moduleTitle('vr'))} · Filtro</div>
        <h1>${escapeHtml(athleteDisplayName(athlete))}</h1>
      </div>
    </header>

    <main class="vr-layout">
      <section class="vr-stage-card">
        <div id="vr-stage" class="vr-stage" aria-label="Anteprima dell’esercizio"></div>
        <p class="vr-muted vr-stage-hint">
          Anteprima su schermo: Invio o clic avvia la serie · clic sui cubi giusti quando sono vicini · Esc interrompe.
        </p>
      </section>

      <section class="vr-card">
        <h2>Serie</h2>
        <form id="vr-filter-settings" class="vr-form">
          <label>Vite
            <select name="lives">
              ${LIVES.map(n => `<option value="${n}" ${settings.lives === n ? 'selected' : ''}>${n}</option>`).join('')}
            </select>
          </label>
          <label>Partenza
            <select name="start">
              ${Object.entries(START_LEVELS).map(([key, item]) => `
                <option value="${key}" ${settings.start === key ? 'selected' : ''}>${escapeHtml(item.label)} (livello ${item.level})</option>`).join('')}
            </select>
          </label>
          <label>Rotazione
            <select name="rotation">
              ${Object.entries(ROTATION_FROM).map(([key, item]) => `
                <option value="${key}" ${settings.rotation === key ? 'selected' : ''}>${escapeHtml(item.label)}</option>`).join('')}
            </select>
          </label>
        </form>
        <p class="vr-muted"><strong>Regola:</strong> i cubi arrivano dritti lungo la corsia in quattro posizioni, una per quadrante attorno alle due frecce. Ogni freccia indica i cubi del suo colore che arrivano da quella parte (destra o sinistra, sopra o sotto). Si colpiscono i cubi che rispettano almeno una delle due frecce; gli altri si lasciano passare. Quando ruota, ruota tutto il tunnel da cui escono i cubi, insieme alle frecce e ai quadranti (a 45° i cubi arrivano a rombo); i cubi restano dritti. Vale la direzione che si vede.</p>
        <p class="vr-muted"><strong>Punti e vite:</strong> ogni colpo giusto vale da +1 a +6 secondo la serie di colpi giusti consecutivi, moltiplicato per il livello (doppio al livello 2, triplo al 3 e così via, fino a ×6 dal livello 6 in poi). Un cubo sbagliato colpito o uno giusto lasciato passare costa una vita e azzera la serie. La regola cambia ogni 8 cubi; ogni 2 regole si sale di livello (cubi più veloci e più fitti). Si finisce a vite esaurite o dopo 200 cubi.</p>
      </section>

      <section class="vr-card">
        <h2>Prima di entrare</h2>
        <form id="vr-filter-safety" class="vr-form vr-safety">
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
          <li>In piedi, fermo: si lavora senza fare passi, solo con le braccia.</li>
          <li>In VR tendi le braccia in avanti all’altezza delle spalle e premi il <strong>grilletto</strong>: i cubi arriveranno a portata delle tue mani.</li>
          <li>Leggi le due frecce al centro della corsia, poi colpisci con il controller (con qualsiasi mano) solo i cubi indicati. Quando la regola cambia, le frecce pulsano e i cubi si fermano per un attimo.</li>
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

  const form = root.querySelector('#vr-filter-settings');
  const safetyForm = root.querySelector('#vr-filter-safety');
  const safetyHint = root.querySelector('#vr-safety-hint');
  const lastResult = root.querySelector('#vr-last-result');
  const diagnosticsHost = root.querySelector('#vr-diagnostics');
  let lastSummary = null;
  let lastSaveText = '';
  renderSummary(lastResult, null);
  renderDiagnostics(diagnosticsHost, readDiagnostics());

  let diagnosticsUpload = null;
  const trainer = createFilterTrainer({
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
    return normalizeFilterSettings({
      lives: data.get('lives'),
      start: String(data.get('start')),
      rotation: String(data.get('rotation')),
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
