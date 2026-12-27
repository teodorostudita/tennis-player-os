// VR Lab · Vista — scala adattiva comune (Tracce, Colpo d'occhio).
// Funzioni pure (nessuna dipendenza da three), verificabili con Node.
//
// La difficoltà è una velocità: sale dopo `up` risposte giuste di fila e scende a
// ogni errore. Fino al primo errore i passi sono larghi, poi stretti: la serie
// arriva in fretta al limite dell'atleta e ci resta attorno.
// up = 1 converge al 50% di riuscita, up = 2 al 71%.

export function createStaircase({ start, min, max, up = 1, bigStep = 1.25, smallStep = 1.12 }) {
  let level = start;
  let streak = 0;
  let failed = false;
  const used = [];

  return {
    get level() { return level; },
    record(ok) {
      used.push(level);
      if (!ok) failed = true;
      const step = failed ? smallStep : bigStep;
      if (!ok) {
        streak = 0;
        level /= step;
      } else {
        streak += 1;
        if (streak >= up) {
          streak = 0;
          level *= step;
        }
      }
      level = Math.min(max, Math.max(min, level));
    },
    // Limite dell'atleta: media geometrica dei livelli nella seconda metà della
    // serie, compreso quello a cui si sarebbe passati dopo l'ultima prova.
    threshold() {
      if (!used.length) return null;
      const tail = [...used.slice(Math.floor(used.length / 2)), level];
      return Math.exp(tail.reduce((sum, v) => sum + Math.log(v), 0) / tail.length);
    },
  };
}
