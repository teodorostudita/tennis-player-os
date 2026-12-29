// VR Lab · Colpo d'occhio — pagina vr-colpo-docchio.html (vedi visionPage.js).
import { PATHS, SIZES, TRIALS, normalizeGlanceSettings } from './glanceDrill.js?v=1.3.37';
import { GLANCE_GAME } from './glanceGame.js?v=1.3.37';
import { pct, startVisionPage } from './visionPage.js?v=1.3.37';

const dps = value => (value == null ? '—' : `${Math.round(value)}°/s`);

startVisionPage({
  id: 'glance',
  name: 'Colpo d’occhio',
  game: GLANCE_GAME,
  normalize: normalizeGlanceSettings,
  fields: [
    { name: 'size', label: 'Anello', options: SIZES },
    { name: 'paths', label: 'Traiettorie', options: PATHS },
    { name: 'trials', label: 'Durata', options: TRIALS },
  ],
  desktopHint: 'Anteprima su schermo: Invio avvia la serie · frecce della tastiera = lato aperto dell’anello · Esc interrompe.',
  help: [
    '<strong>Come funziona:</strong> guarda il cerchietto al centro. Una palla attraversa il campo visivo e porta un anello con un’apertura: in alto, in basso, a sinistra o a destra. Seguila con gli occhi e indica da che parte è aperto l’anello, anche mentre la palla è in volo.',
    '<strong>Consiglio:</strong> aggancia la palla appena compare e accompagnala. Se non sei sicuro, rispondi lo stesso: dopo 2,5 secondi conta come errore.',
    '<strong>Risultato:</strong> la velocità a cui leggi ancora l’apertura circa 7 volte su 10. Due risposte giuste di fila = palla più veloce, un errore = più lenta.',
  ],
  steps: [
    'In piedi o seduti, da fermi. Regola bene il visore: l’immagine deve essere nitida. Se porti occhiali o lenti in campo, usali anche qui.',
    'In VR guarda dritto davanti a te e premi il <strong>grilletto</strong> per partire.',
    'Rispondi spingendo la <strong>levetta</strong> di un controller verso l’apertura, poi lasciala tornare al centro.',
  ],
  vrHint: 'levetta = lato aperto dell’anello',
  summaryHtml: s => `
    <div class="vr-stats">
      <div><span>Velocità letta</span><strong>${dps(s.thresholdDps)}</strong></div>
      <div><span>Più veloce letta</span><strong>${dps(s.bestSpeedDps)}</strong></div>
      <div><span>Risposte giuste</span><strong>${pct(s.accuracyPct)}</strong></div>
      <div><span>Tempo di risposta</span><strong>${s.medianResponseMs == null ? '—' : `${s.medianResponseMs} ms`}</strong></div>
    </div>
    <div class="vr-stats">
      <div><span>Palla verso sinistra · destra</span><strong>${pct(s.toLeftPct)} · ${pct(s.toRightPct)}</strong></div>
      <div><span>Apertura ai lati · sopra e sotto</span><strong>${pct(s.horizontalGapPct)} · ${pct(s.verticalGapPct)}</strong></div>
      <div><span>Senza risposta</span><strong>${s.noAnswer}</strong></div>
    </div>
    <p class="vr-muted">Confronta solo serie fatte con lo stesso visore e lo stesso anello: non è una misura clinica della vista.</p>`,
});
