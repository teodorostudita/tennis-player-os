import { APP_VERSION } from '../version.js?v=1.2.4';

export const STORAGE_KEY = 'tennisPlayerOS.state.v1';

export const modules = [
  { id: 'calendar', number: 1, name: 'Calendar', icon: '▣', subtitle: 'Programmazione · Logistica · Tornei', color: 'var(--calendar)', description: 'Planner settimanale, logistica familiare, tornei, scuola, visite, viaggi e altri impegni dell’atleta.' },
  { id: 'training', number: 2, name: 'Athletics', icon: '🏋️', subtitle: 'Preparazione atletica · Carico · Performance fisica', color: 'var(--training)', description: 'Preparazione fisica dell’atleta: forza, potenza, velocità, agilità, conditioning, mobilità, prevenzione e monitoraggio del carico atletico.' },
  { id: 'development', number: 3, name: 'Development', icon: '🎯', subtitle: 'Tecnica · Tattica · Sviluppo del gioco', color: 'var(--development)', description: 'Valutazioni per colpo/skill, progressi, video, obiettivi e piani di sviluppo tecnico-tattico. Gli aspetti mentali hanno ora un modulo dedicato.' },
  { id: 'drills', number: 4, name: 'Drills', icon: '🎾', subtitle: 'Esercizi · Pattern · Sessioni tennis', color: 'var(--drills)', description: 'Libreria degli esercizi tennis-specifici: obiettivo, setup, modalità, durata, intensità, varianti e organizzazione delle sessioni in campo.' },
  { id: 'competition', number: 5, name: 'Match', icon: '🏆', subtitle: 'Results · Debrief · Performance', color: 'var(--competition)', description: 'Registro match, import da TennisTalker, debrief post-partita e insight sulle prestazioni.' },
  { id: 'opponents', number: 6, name: 'Opponents', icon: '👥', subtitle: 'Scouting · Analisi · Preparazione', color: 'var(--opponents)', description: 'Profili avversari, pattern, H2H, video, note e brief pre-match.' },
  { id: 'equipment', number: 7, name: 'Equipment', icon: '🎾', subtitle: 'Racchette · Corde · Setup', color: 'var(--equipment)', description: 'Specifiche, corde e tensioni, scarpe, storico configurazioni e comfort.' },
  { id: 'health', number: 8, name: 'Body & Health', icon: '♡', subtitle: 'Injuries · Physio · Screening · Monitoring', color: 'var(--health)', description: 'Stato fisico dell’atleta, infortuni, fisioterapia, certificazione sportiva, screening periodici e monitoraggio fisiologico.' },
  { id: 'nutrition', number: 9, name: 'Nutrition & Recovery', icon: '☾', subtitle: 'Alimentazione · Sonno · Recupero', color: 'var(--nutrition)', description: 'Pasti e idratazione, sonno, fatigue, soreness, riposo e readiness nello stesso modulo di gestione quotidiana.' },
  { id: 'mental', number: 10, name: 'Mental', icon: '🧠', subtitle: 'Motivazione · Fiducia · Concentrazione · Regolazione', color: 'var(--mental)', description: 'Allenamento mentale della prestazione: motivazione, fiducia, concentrazione, regolazione emotiva, mental resilience, mental toughness, mental imagery e strumenti operativi.' },
  { id: 'visual', number: 11, name: 'Perception & Neuro', icon: '👁', subtitle: 'Visione · Neurocognizione · Coordinazione · Propriocezione', color: 'var(--visual)', description: 'Allenamento visivo, percettivo, neurocognitivo e sensomotorio con protocolli, sessioni e misurazioni longitudinali Reflexion Go.' },
  { id: 'economics', number: 12, name: 'Economics', icon: '◉', subtitle: 'Costi · Budget · Sostenibilità', color: 'var(--economics)', description: 'Spese, budget stagionale, costo per torneo/match, sponsor e report.' },
  // hideWithoutAccess: in barra laterale e home compare solo a chi ha accesso
  // (owner/admin, o member a cui è stato concesso da Utenti & Accessi).
  { id: 'vr', number: 13, name: 'VR Lab', icon: '◭', subtitle: 'Neuro · Visual · Court · Meta Quest', color: 'var(--vr)', description: 'Allenamento in realtà virtuale (WebXR, Meta Quest) in tre aree: Neuro (reazione, autocontrollo, flessibilità, occhio-mano), Visual (visione d’insieme, dettaglio in movimento, equilibrio dei due occhi) e Court (lettura del colpo, tempo d’impatto, lucidità sotto pressione), con un profilo delle capacità costruito da tutti gli esercizi.', hideWithoutAccess: true },
];

// Titolo canonico di un modulo (es. "1. Calendar"): numero e nome vengono
// sempre da `modules`, così barra laterale e intestazione restano coerenti.
export function moduleTitle(id) {
  const module = modules.find(item => item.id === id);
  return module ? `${module.number}. ${module.name}` : '';
}

export const defaultState = {
  meta: {
    appVersion: APP_VERSION,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  athlete: {
    id: crypto.randomUUID ? crypto.randomUUID() : 'athlete-001',
    firstName: 'Atleta',
    lastName: '',
    birthDate: '',
    nationality: '',
    handedness: '',
    backhand: '',
    ranking: '',
    club: '',
    coach: '',
    seasonGoal: '',
    notes: '',
  },
  modules: {
    development: [], training: [], drills: [], competition: [], opponents: [], equipment: [],
    health: [], recovery: [], nutrition: [], mental: [], visual: [], economics: [], calendar: [],
  },
  planner: {
    people: [],
    events: [],
    tournaments: [],
    recurringSeries: [],
    makeups: [],
    locationDefaults: {},
  },
  training: {
    tests: [],
    testResults: [],
    weeklyProgram: {
      title: 'Programma settimanale',
      effectiveFrom: '',
      effectiveTo: '',
      notes: '',
      sessions: [],
    },
    goals: [],
  },

  drills: {
    library: [
      {
        id: 'demo-drill-serve-plus-one',
        title: 'Serve +1 sul lato aperto',
        category: 'serve',
        focus: 'tactical',
        objective: 'Creare spazio con il servizio e giocare la prima palla nella zona opposta.',
        players: '2',
        durationMin: 15,
        intensity: 'medium',
        equipment: 'Target / cinesini',
        setup: 'Un giocatore serve; il partner risponde in modo controllato. Due target nelle zone di uscita.',
        execution: 'Servizio con direzione prestabilita, risposta giocabile, +1 sulla zona aperta. Alternare i lati.',
        scoring: '1 punto se la sequenza servizio +1 rispetta il pattern; 2 se il +1 produce palla corta o errore.',
        constraints: 'Il punto si ferma dopo il +1 nella versione base.',
        progression: 'Giocare il punto libero dopo il +1.',
        regression: 'Feed controllato al posto della risposta.',
        tags: ['serve+1', 'pattern', 'attacco'],
        notes: '',
        favorite: true,
      },
      {
        id: 'demo-drill-cross-change',
        title: 'Cross-court + cambio direzione',
        category: 'baseline',
        focus: 'decision',
        objective: 'Consolidare la diagonale e riconoscere la palla adatta al cambio lungolinea.',
        players: '2',
        durationMin: 18,
        intensity: 'medium',
        equipment: 'Cinesini opzionali',
        setup: 'Scambio in diagonale. Una zona-target segnala la profondità minima desiderata.',
        execution: 'Minimo tre colpi cross prima che il giocatore designato possa cambiare lungolinea su palla favorevole.',
        scoring: 'Punto bonus per cambio direzione eseguito su palla adeguata e con buona profondità.',
        constraints: 'Nessun cambio prima del terzo colpo cross.',
        progression: 'Giocare il punto libero dopo il cambio.',
        regression: 'Cambio chiamato dal coach.',
        tags: ['fondo', 'decisione', 'direzioni'],
        notes: '',
        favorite: false,
      },
      {
        id: 'demo-drill-return-middle',
        title: 'Risposta profonda al centro + prima palla',
        category: 'return',
        focus: 'consistency',
        objective: 'Neutralizzare il servizio con una risposta profonda e organizzare la prima palla dello scambio.',
        players: '2',
        durationMin: 15,
        intensity: 'high',
        equipment: 'Target centrale profondo',
        setup: 'Server a ritmo controllato; target profondo nella fascia centrale.',
        execution: 'Risposta verso il target, quindi giocare la prima palla dello scambio con intenzione tattica definita.',
        scoring: '1 punto per risposta profonda; secondo punto se la palla successiva mantiene o migliora la posizione.',
        constraints: 'Prime serie solo su seconde di servizio.',
        progression: 'Alternare prima e seconda senza preavviso.',
        regression: 'Servizio ridotto o feed dalla riga di servizio.',
        tags: ['risposta', 'neutralizzazione', 'prima-palla'],
        notes: '',
        favorite: false,
      },
    ],
    sessions: [],
    measurements: {
      protocols: [
        {
          id: 'demo-measure-serve-6-targets',
          title: 'Precisione servizio — 6 target',
          category: 'serve',
          description: '10 prime di servizio per ciascun target. Registra quante palle arrivano al target, quante restano in campo ma fuori target e quante finiscono fuori o a rete.',
          attemptsPerItem: 10,
          outcomes: {
            target: 'Al target',
            secondary: 'Dentro ma fuori target',
            fail: 'Fuori / rete',
          },
          items: [
            { id: 'serve-measure-deuce-t', group: 'Da destra', label: 'T' },
            { id: 'serve-measure-deuce-body', group: 'Da destra', label: 'Body' },
            { id: 'serve-measure-deuce-wide', group: 'Da destra', label: 'Slice out' },
            { id: 'serve-measure-ad-wide', group: 'Da sinistra', label: 'A uscire' },
            { id: 'serve-measure-ad-body', group: 'Da sinistra', label: 'Body' },
            { id: 'serve-measure-ad-t', group: 'Da sinistra', label: 'Slice T' },
          ],
          notes: '',
        },
      ],
      records: [],
    },
  },

  nutrition: {
    planner: {
      entries: [],
    },
    templates: [],
    guidance: {
      general: '',
      trainingDay: '',
      matchDay: '',
      recoveryDay: '',
      hydration: '',
    },
    sleepLogs: [],
    recoveryLogs: [],
  },

  economics: {
    currency: 'EUR',
    trainingAreas: [],
    entries: [],
    budgets: [],
  },

  equipment: {
    primaryRacketId: '',
    primaryShoeId: '',
    rackets: [],
    stringJobs: [],
    shoes: [],
    usagePeriods: [],
  },
};
