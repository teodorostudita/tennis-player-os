// VR Lab · Tracce — pagina vr-tracce.html (vedi visionPage.js).
import { ROUNDS, TARGETS, normalizeTracksSettings } from './tracksDrill.js?v=1.3.37';
import { TRACKS_GAME } from './tracksGame.js?v=1.3.37';
import { pct, startVisionPage } from './visionPage.js?v=1.3.37';

const mps = value => (value == null ? '—' : `${value.toFixed(2).replace('.', ',')} m/s`);

startVisionPage({
  id: 'tracks',
  name: 'Tracce',
  game: TRACKS_GAME,
  normalize: normalizeTracksSettings,
  fields: [
    { name: 'targets', label: 'Palle da seguire', options: TARGETS },
    { name: 'rounds', label: 'Durata', options: ROUNDS },
  ],
  desktopHint: 'Anteprima su schermo: Invio avvia la serie · clic sulle palle da indicare · Esc interrompe.',
  help: [
    '<strong>Come funziona:</strong> davanti a te ci sono otto palle uguali. Alcune si illuminano per due secondi, poi tornano come le altre e tutte si muovono per sette secondi, rimbalzando tra loro. Quando si fermano, indica quelle che si erano illuminate.',
    '<strong>Consiglio:</strong> non inseguire una palla alla volta. Guarda il centro del gruppo e tienile tutte nella visione periferica, come fai in campo con palla e avversario.',
    '<strong>Risultato:</strong> la velocità a cui riesci a seguirle tutte circa una volta su due. Se le indovini tutte il giro dopo è più veloce, altrimenti rallenta.',
  ],
  steps: [
    'In piedi o seduti, da fermi.',
    'In VR guarda dritto davanti a te e premi il <strong>grilletto</strong>: le palle compaiono di fronte.',
    'Alla fine di ogni giro punta il raggio su una palla e premi il <strong>grilletto</strong>. Un secondo colpo la toglie; con l’ultima palla la risposta è data.',
  ],
  vrHint: 'grilletto = indica una palla',
  summaryHtml: s => `
    <div class="vr-stats">
      <div><span>Velocità seguita</span><strong>${mps(s.thresholdMps)}</strong></div>
      <div><span>Più veloce riuscito</span><strong>${mps(s.bestSpeedMps)}</strong></div>
      <div><span>Giri perfetti</span><strong>${s.perfectRounds} su ${s.trialCount}</strong></div>
      <div><span>Palle giuste</span><strong>${pct(s.ballsPct)}</strong></div>
    </div>`,
});
