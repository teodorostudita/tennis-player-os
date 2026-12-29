// VR Lab · Due occhi — pagina vr-due-occhi.html (vedi visionPage.js).
import { CONTRASTS, DURATIONS, EYES, SIZES, SPEEDS, normalizeDuoSettings } from './duoDrill.js?v=1.3.37';
import { DUO_GAME } from './duoGame.js?v=1.3.37';
import { pct, startVisionPage } from './visionPage.js?v=1.3.37';

startVisionPage({
  id: 'duo',
  name: 'Due occhi',
  game: DUO_GAME,
  normalize: normalizeDuoSettings,
  fields: [
    { name: 'weakEye', label: 'Occhio debole', options: EYES },
    { name: 'contrast', label: 'Contrasto iniziale dell’altro occhio', options: CONTRASTS },
    { name: 'size', label: 'Palla', options: SIZES },
    { name: 'speed', label: 'Velocità', options: SPEEDS },
    { name: 'duration', label: 'Durata', options: DURATIONS },
  ],
  extraChecks: ['L’oculista o l’ortottista conosce questo esercizio, ha dato l’ok e ha indicato l’occhio debole'],
  desktopHint: 'Anteprima su schermo: Invio avvia · freccia su conferma la prova iniziale · il mouse muove la racchetta · Esc interrompe. L’esercizio funziona solo nel visore: qui le serie non si salvano.',
  help: [
    '<strong>A cosa serve:</strong> nell’occhio pigro il cervello tende a spegnere l’immagine dell’occhio debole. Qui ogni occhio vede palle diverse, quindi per prenderle tutte devono lavorare insieme.',
    '<strong>Come funziona:</strong> l’occhio debole vede le sue palle a contrasto pieno, l’altro le vede sbiadite. Se l’occhio debole ne prende quasi tutte, l’altro torna man mano più nitido; se ne perde molte, si sbiadisce di nuovo.',
    '<strong>Risultato:</strong> l’equilibrio, cioè quanto contrasto regge l’altro occhio senza che il debole si spenga. 100% = i due occhi lavorano alla pari.',
    '<strong>Importante:</strong> è un allenamento da affiancare alle cure, non una terapia né una diagnosi, e non sostituisce occhiali o bendaggio. Durata e frequenza le decide lo specialista. Non usarlo con strabismo o visione doppia senza il suo parere. Fermati se vedi doppio o hai mal di testa.',
  ],
  steps: [
    'Usa gli occhiali o le lenti prescritti. Regola il visore finché l’immagine è nitida con ciascun occhio.',
    'In VR guarda dritto davanti a te e premi il <strong>grilletto</strong>. Compaiono una croce e un cerchio: se la croce è dentro il cerchio spingi la <strong>levetta su</strong>, altrimenti <strong>giù</strong>.',
    'Punta il controller per muovere la racchetta e prendi tutte le palle, anche quelle sbiadite. Tieni aperti tutti e due gli occhi.',
  ],
  vrHint: 'puntare = muovere la racchetta (con la mano che ha premuto il grilletto per ultima)',
  summaryHtml: s => `
    <div class="vr-stats">
      <div><span>Equilibrio tra i due occhi</span><strong>${pct(s.balancePct)}</strong></div>
      <div><span>Contrasto altro occhio: inizio → fine</span><strong>${pct(s.startContrastPct)} → ${pct(s.endContrastPct)}</strong></div>
      <div><span>Palle prese · occhio debole</span><strong>${pct(s.weakPct)}</strong></div>
      <div><span>Palle prese · altro occhio</span><strong>${pct(s.strongPct)}</strong></div>
    </div>`,
});
