// VR Lab · Altezza — catalogo di esercizi e disturbi (nessuna dipendenza:
// lo importa anche il modulo 13 dell'app, che non carica three).

export const HEIGHT_DRILL_KEY = 'height_task';

export const DRILLS = Object.freeze({
  bigG: {
    label: 'Bersagli rapidi',
    description: 'Un bersaglio alla volta: toccalo il prima possibile con una mano qualsiasi.',
    count: 20,
  },
  rale: {
    label: 'Mano giusta',
    description: 'Bersaglio giallo con la mano sinistra, viola con la destra. La mano sbagliata è un errore.',
    count: 24,
  },
  minefield: {
    label: 'Campo minato',
    description: 'Più cubi insieme passano dal verde al rosso in 3,5 s: disinnescali tutti prima che esplodano.',
    durationS: 45,
  },
});

export const DISTURBANCE_TYPES = Object.freeze({
  gust: 'Raffica',
  creak: 'Scricchiolio della trave',
  bird: 'Uccello vicino',
  bolt: 'Bullone che cade',
});

export const DISTURBANCE_LEVELS = Object.freeze({
  off: { label: 'Nessuno', types: [], gapS: null },
  light: { label: 'Leggeri · raffiche e scricchiolii ogni 9–15 s', types: ['gust', 'creak'], gapS: [9, 15] },
  strong: { label: 'Forti · tutti e quattro ogni 4–8 s', types: ['gust', 'creak', 'bird', 'bolt'], gapS: [4, 8] },
});
