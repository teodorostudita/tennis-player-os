// VR Lab · Altezza — pagina autonoma vr-altezza.html (Meta Quest Browser o desktop).
// Stessa architettura di vrPage.js: riusa sessione Supabase e atleta selezionato.
import { requireAuthenticatedSession } from '../../cloud/auth.js?v=1.2.6';
import { loadCurrentAccountAccess } from '../../cloud/accountAccess.js?v=1.2.6';
import { canReadModule, canWriteModule, loadCurrentAccess } from '../../cloud/access.js?v=1.2.24';
import { getSelectedAthleteId, loadAccessibleAthletes } from '../../cloud/athlete.js?v=1.2.6';
import { flushPendingVrSessions, saveVrDiagnostics, saveVrSession } from '../../cloud/vrTrainingCloud.js?v=1.3.7';
import { moduleTitle } from '../../data/schema.js?v=1.2.6';
import { ALTITUDES, createHeightTrainer, isImmersiveVrSupported } from './heightTrainer.js?v=1.3.21';
import { DISTURBANCE_LEVELS, DRILLS, HEIGHT_DRILL_KEY } from './drillCatalog.js?v=1.3.21';

const SETTINGS_KEY = 'tennisPlayerOS.vr.heightSettings.v1';
const DIAGNOSTICS_KEY = 'tennisPlayerOS.vr.heightDiagnostics.v1';
const DEFAULT_SETTINGS = {
  scenario: 'beam',
  posture: 'seated',
  altitude: 'low',
  railings: true,
  beamWidthCm: 25,
  plankThicknessCm: 3,
  drill: 'bigG',
  disturbance: 'light',
};

const root = document.querySelector('#vr-root');

function escapeHtml(value = '') {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function clamp(value, min, max, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

function normalizeSettings(raw = {}) {
  return {
    scenario: 'beam',
    posture: raw.posture === 'standing' ? 'standing' : 'seated',
    altitude: ALTITUDES[raw.altitude] ? raw.altitude : DEFAULT_SETTINGS.altitude,
    railings: raw.railings !== false,
    beamWidthCm: Math.round(clamp(raw.beamWidthCm, 10, 60, DEFAULT_SETTINGS.beamWidthCm)),
    plankThicknessCm: Math.round(clamp(raw.plankThicknessCm, 0, 10, DEFAULT_SETTINGS.plankThicknessCm)),
    drill: DRILLS[raw.drill] ? raw.drill : DEFAULT_SETTINGS.drill,
    disturbance: DISTURBANCE_LEVELS[raw.disturbance] ? raw.disturbance : DEFAULT_SETTINGS.disturbance,
  };
}

function seconds(ms) {
  return ms == null ? '—' : `${(ms / 1000).toFixed(2).replace('.', ',')} s`;
}

function signedMs(ms) {
  if (ms == null) return '—';
  return `${ms >= 0 ? '+' : '−'}${Math.abs(ms)} ms`;
}

function renderDrillResult(host, result, saveText = '') {
  if (!result) {
    host.innerHTML = '<p class="vr-muted">Nessun esercizio completato in questa sessione.</p>';
    return;
  }
  const sm = result.summary;
  const outcome = result.kind === 'minefield'
    ? `${sm.successes} disinnescati · ${sm.exploded} esplosi`
    : `${sm.successes}/${sm.trialCount}${result.kind === 'rale' ? ` · ${sm.wrongHand} mano sbagliata` : ''} · ${sm.misses} mancati`;
  host.innerHTML = `
    <p><strong>${escapeHtml(DRILLS[result.kind]?.label || result.kind)}</strong> · ${escapeHtml(ALTITUDES[result.settings?.altitude]?.label || '')} · disturbi ${escapeHtml((DISTURBANCE_LEVELS[result.settings?.disturbance]?.label || '').split(' · ')[0].toLowerCase())}</p>
    <div class="vr-stats">
      <div><span>Tempo medio</span><strong>${seconds(sm.meanRtMs)}</strong></div>
      <div><span>Precisione</span><strong>${sm.accuracyPct ?? '—'}%</strong></div>
      <div><span>Costo della paura</span><strong>${signedMs(sm.fearCostMs)}</strong></div>
      <div><span>Oscillazione testa</span><strong>${sm.lateralRmsCm ?? '—'} cm</strong></div>
    </div>
    <p class="vr-muted">${escapeHtml(outcome)} · a riposo ${seconds(sm.calm.meanRtMs)} (${sm.calm.count}) · con disturbo ${seconds(sm.disturbed.meanRtMs)} (${sm.disturbed.count}) · ${sm.disturbanceCount} disturbi${sm.offBeamPct == null ? '' : ` · testa fuori trave ${sm.offBeamPct}% del tempo`}</p>
    ${saveText ? `<p class="vr-save">${escapeHtml(saveText)}</p>` : ''}
  `;
}

function loadSettings() {
  try {
    return normalizeSettings(JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null') || DEFAULT_SETTINGS);
  } catch (_) {
    return { ...DEFAULT_SETTINGS };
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
    `Durata: ${diagnostics.durationS ?? diagnostics.elapsedS ?? '—'} s · frame VR disegnati: ${diagnostics.xrFrames} · obiettivo: ${diagnostics.targetHz ? `${diagnostics.targetHz} Hz` : 'predefinito'}`,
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

function showMessage(title, message, { retry = false } = {}) {
  root.innerHTML = `
    <main class="auth-gate">
      <section class="auth-card">
        <div class="auth-brand-mark" aria-hidden="true">◭</div>
        <div class="auth-kicker">Tennis Player OS · VR Lab · Altezza</div>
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

async function start() {
  try {
    await requireAuthenticatedSession();
    await loadCurrentAccountAccess();
    const athletes = await loadAccessibleAthletes();
    const athlete = resolveAthlete(athletes);
    if (!athlete) {
      showMessage('Atleta non selezionato', 'Apri l’app, scegli l’atleta e avvia Altezza dal modulo 13.');
      return;
    }
    await loadCurrentAccess(athlete.id);
    if (!canReadModule('vr') || !canWriteModule('vr')) {
      showMessage('Modulo non autorizzato', 'Per usare Altezza serve il permesso di scrittura sul modulo VR Lab per l’atleta selezionato.');
      return;
    }
    await renderPage(athlete);
  } catch (error) {
    console.error('VR Altezza startup failed:', error);
    const message = String(error?.message || 'Errore sconosciuto.');
    const network = /Failed to fetch|NetworkError|Load failed|network/i.test(message);
    showMessage(
      'Impossibile aprire Altezza',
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
        <div class="vr-kicker">${escapeHtml(moduleTitle('vr'))} · Altezza</div>
        <h1>${escapeHtml(athleteDisplayName(athlete))}</h1>
      </div>
    </header>

    <main class="vr-layout">
      <section class="vr-stage-card">
        <div id="vr-stage" class="vr-stage" aria-label="Anteprima della trave"></div>
        <p class="vr-muted vr-stage-hint">
          Anteprima su schermo: trascina per guardarti intorno · frecce/WASD spostano la testa · C si accovaccia (prova la pausa) · G = grip (torna a terra) · spazio = grilletto (inizia l’esercizio) · clic su un bersaglio = tocco con la destra, Maiusc+clic con la sinistra.
        </p>
      </section>

      <section class="vr-card">
        <h2>Esposizione</h2>
        <form id="vr-height-settings" class="vr-form">
          <label>Scenario
            <select name="scenario">
              <option value="beam" selected>Trave tra due grattacieli</option>
              <option value="cliff" disabled>Scogliera sul mare (in arrivo)</option>
            </select>
          </label>
          <label>Posizione
            <select name="posture">
              <option value="seated" ${settings.posture === 'seated' ? 'selected' : ''}>Da seduti (prime esposizioni)</option>
              <option value="standing" ${settings.posture === 'standing' ? 'selected' : ''}>In piedi sull’asse</option>
            </select>
          </label>
          <label>Quota
            <select name="altitude">
              ${Object.entries(ALTITUDES).map(([key, item]) => `
                <option value="${key}" ${settings.altitude === key ? 'selected' : ''}>${escapeHtml(item.label)}</option>`).join('')}
            </select>
          </label>
          <label>Larghezza della trave = larghezza dell’asse reale (cm)
            <input type="number" name="beamWidthCm" min="10" max="60" step="1" inputmode="numeric" value="${settings.beamWidthCm}" />
          </label>
          <label>Spessore dell’asse reale (cm)
            <input type="number" name="plankThicknessCm" min="0" max="10" step="1" inputmode="numeric" value="${settings.plankThicknessCm}" />
          </label>
          <label class="vr-check">
            <input type="checkbox" name="railings" ${settings.railings ? 'checked' : ''} />
            Ringhiere ai lati della trave
          </label>
          <label>Esercizio in quota
            <select name="drill">
              ${Object.entries(DRILLS).map(([key, item]) => `
                <option value="${key}" ${settings.drill === key ? 'selected' : ''}>${escapeHtml(item.label)}</option>`).join('')}
            </select>
          </label>
          <p class="vr-muted" id="vr-drill-description">${escapeHtml(DRILLS[settings.drill].description)}</p>
          <label>Disturbi (paura aggiuntiva)
            <select name="disturbance">
              ${Object.entries(DISTURBANCE_LEVELS).map(([key, item]) => `
                <option value="${key}" ${settings.disturbance === key ? 'selected' : ''}>${escapeHtml(item.label)}</option>`).join('')}
            </select>
          </label>
          <p class="vr-muted">Raffica di vento con polvere, scricchiolio e vibrazione della trave, uccello che passa vicino, bullone che cade nel vuoto. Arrivano a sorpresa: il riepilogo confronta le risposte subito dopo un disturbo con quelle a riposo.</p>
        </form>
      </section>

      <section class="vr-card">
        <h2>Ultimo esercizio</h2>
        <div id="vr-drill-result"></div>
      </section>

      <section class="vr-card">
        <h2>Prima di entrare</h2>
        <form id="vr-height-safety" class="vr-form vr-safety">
          <label class="vr-check"><input type="checkbox" required /> Confine Guardian tracciato (modalità «spazio di gioco», non fisso) e asse al centro, con almeno 1 m libero ai lati e alle estremità</label>
          <label class="vr-check"><input type="checkbox" required /> Una persona presente accanto, pronta a sostenermi</label>
          <label class="vr-check"><input type="checkbox" required /> Asse stabile e piatto sul pavimento, niente ostacoli, scarpe chiuse o piedi nudi</label>
        </form>
        <div class="vr-actions">
          ${vrSupported
            ? '<button id="vr-enter" class="vr-button vr-button-primary" type="button">Entra in VR</button>'
            : `<p class="vr-notice">WebXR immersivo non disponibile su questo browser. Apri questa pagina dal <strong>Meta Quest Browser</strong> con lo stesso account: <code>${escapeHtml(location.origin + location.pathname)}</code></p>`}
        </div>
        <p class="vr-notice" id="vr-safety-hint" hidden></p>
        <p class="vr-muted"><strong>In quota:</strong> grilletto = inizia l’esercizio (conto alla rovescia di 3 s); tocca i bersagli con la sfera gialla in punta al controller. Restano tutti a portata di braccio: non serve sporgersi né piegarsi.</p>
        <p class="vr-muted"><strong>In VR:</strong> grilletto = avanti · <strong>grip (tasto laterale) in qualsiasi momento = torna subito a terra</strong> in un ambiente neutro.
          Se la testa scende di colpo o esci dall’area dell’asse, la scena si oscura e va in pausa.
          Per uscire: tasto <strong>Meta</strong> → <strong>Esci</strong>.</p>
        <p class="vr-muted"><strong>Calibrazione in piedi:</strong></p>
        <ol class="vr-muted vr-steps">
          <li>Appoggia a terra un controller al centro di ciascuna estremità dell’asse e lasciali fermi guardandoli: ognuno si registra da solo in circa un secondo (anello che si riempie, disco blu, vibrazione).</li>
          <li>Per correggere un’estremità basta sollevare il suo controller e riappoggiarlo. Un disco rosso è solo un avviso: quell’estremità risulta vicina al confine Guardian (in arancione a terra), controlla a occhio.</li>
          <li>Riprendi i controller, sali in piedi su un’estremità (sarà la partenza), guarda lungo l’asse e premi il grilletto: la trave virtuale coincide con l’asse e si sale in quota.</li>
        </ol>
        <p class="vr-muted"><strong>Da seduti:</strong> sedia ad almeno 60 cm dal confine Guardian, guarda avanti e premi il grilletto.</p>
      </section>

      <section class="vr-card" id="vr-diagnostics" hidden>
        <h2>Diagnostica ultima sessione VR</h2>
        <pre class="vr-diagnostics"></pre>
      </section>
    </main>
  `;

  const form = root.querySelector('#vr-height-settings');
  const safetyForm = root.querySelector('#vr-height-safety');
  const enterButton = root.querySelector('#vr-enter');
  const diagnosticsHost = root.querySelector('#vr-diagnostics');
  renderDiagnostics(diagnosticsHost, readDiagnostics());
  const resultHost = root.querySelector('#vr-drill-result');
  renderDrillResult(resultHost, null);
  void flushPendingVrSessions();

  let diagnosticsUpload = null;
  const trainer = createHeightTrainer({
    host: root.querySelector('#vr-stage'),
    settings,
    onDiagnostics: snapshot => {
      storeDiagnostics(snapshot);
      if (!diagnosticsUpload) {
        diagnosticsUpload = saveVrDiagnostics(snapshot).finally(() => { diagnosticsUpload = null; });
      }
    },
    // Una riga di vr_training_sessions per esercizio completato (drill_key height_task).
    onDrillComplete: async session => {
      const outcome = await saveVrSession({
        ...session,
        drillKey: HEIGHT_DRILL_KEY,
        athleteId: athlete.id,
        device: /OculusBrowser|Quest/i.test(navigator.userAgent) ? 'Meta Quest' : 'Browser desktop',
      });
      const saveText = outcome.saved
        ? 'Salvato nel cloud.'
        : outcome.queued
          ? `Non salvato (${outcome.error}). È in coda su questo dispositivo e verrà ritentato.`
          : `Non salvato: ${outcome.error}`;
      renderDrillResult(resultHost, session, saveText);
      return outcome;
    },
    onEnd: ({ diagnostics } = {}) => {
      if (diagnostics) {
        storeDiagnostics(diagnostics);
        renderDiagnostics(diagnosticsHost, diagnostics);
      }
    },
  });

  window.addEventListener('error', event => trainer.logEvent(`errore pagina: ${event.message}`));
  window.addEventListener('unhandledrejection', event => trainer.logEvent(`promise rifiutata: ${event.reason?.message || event.reason}`));
  document.addEventListener('visibilitychange', () => trainer.logEvent(`pagina: ${document.visibilityState}`));
  window.addEventListener('pagehide', () => trainer.logEvent('pagehide'));

  function readForm() {
    const data = new FormData(form);
    return normalizeSettings({
      posture: String(data.get('posture')),
      altitude: String(data.get('altitude')),
      railings: data.get('railings') === 'on',
      beamWidthCm: data.get('beamWidthCm'),
      plankThicknessCm: data.get('plankThicknessCm'),
      drill: String(data.get('drill')),
      disturbance: String(data.get('disturbance')),
    });
  }

  form.addEventListener('change', () => {
    const next = readForm();
    root.querySelector('#vr-drill-description').textContent = DRILLS[next.drill].description;
    storeSettings(next);
    trainer.configure(next);
  });

  // La checklist non viene ricordata: va confermata a ogni apertura della pagina.
  // Il pulsante resta cliccabile e, se manca una conferma, spiega cosa manca.
  const safetyHint = root.querySelector('#vr-safety-hint');
  function missingChecks() {
    return [...safetyForm.querySelectorAll('input[type="checkbox"]')].filter(input => !input.checked);
  }
  safetyForm.addEventListener('change', () => {
    if (!missingChecks().length) {
      safetyHint.hidden = true;
      safetyForm.classList.remove('vr-safety-missing');
    }
  });

  enterButton?.addEventListener('click', async event => {
    const button = event.currentTarget;
    const missing = missingChecks();
    if (missing.length) {
      safetyHint.hidden = false;
      safetyHint.textContent = `Prima di entrare spunta tutte le voci di sicurezza qui sopra (ne mancano ${missing.length} su 3).`;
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
