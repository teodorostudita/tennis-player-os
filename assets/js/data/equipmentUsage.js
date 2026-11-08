// Periodi in cui un telaio o un paio di scarpe è stato realmente in uso.
//
// equipment.usagePeriods = [{ itemId, from, to }]
// - from / to sono orari locali 'YYYY-MM-DDTHH:mm';
// - to vuoto: periodo ancora aperto;
// - from vuoto: "dall'inizio" (dati precedenti ai periodi: il limite reale è la
//   data di montaggio della corda o il primo uso delle scarpe).
//
// Un oggetto in uso senza periodo aperto (dati precedenti ai periodi) conta
// dall'ultima chiusura, oppure dall'inizio. Questi dati si scrivono solo quando
// l'utente cambia qualcosa, mai durante il disegno della pagina.

export function localStamp(date) {
  const pad = value => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function periodsOf(periods, itemId) {
  return (Array.isArray(periods) ? periods : []).filter(period => period?.itemId === itemId);
}

function lastClosedAt(periods) {
  return periods.reduce((latest, period) => (period.to > latest ? period.to : latest), '');
}

export function hasUsagePeriods(periods, itemId) {
  return periodsOf(periods, itemId).length > 0;
}

export function usageIntervals(periods, itemId, inUse) {
  const own = periodsOf(periods, itemId);
  const closed = own.filter(period => period.to).map(({ from, to }) => ({ from, to }));
  if (!inUse) return closed;

  const open = own.find(period => !period.to);
  closed.push({ from: open ? open.from : lastClosedAt(own), to: '' });
  return closed;
}

// Minuti di un evento ({ date, start, end }, in minuti dalla mezzanotte) che
// cadono dentro gli intervalli di uso.
export function minutesWithinIntervals(range, intervals) {
  const boundary = (stamp, whenEmpty) => {
    if (!stamp) return whenEmpty;
    const day = stamp.slice(0, 10);
    if (day < range.date) return -Infinity;
    if (day > range.date) return Infinity;
    const [hours, minutes] = stamp.slice(11, 16).split(':').map(Number);
    return hours * 60 + minutes;
  };

  return intervals.reduce((sum, interval) => {
    const from = Math.max(range.start, boundary(interval.from, -Infinity));
    const to = Math.min(range.end, boundary(interval.to, Infinity));
    return sum + Math.max(0, to - from);
  }, 0);
}

function ensurePeriods(equipment) {
  if (!Array.isArray(equipment.usagePeriods)) equipment.usagePeriods = [];
  return equipment.usagePeriods;
}

function closePeriod(equipment, itemId, stamp) {
  const periods = ensurePeriods(equipment);
  const own = periodsOf(periods, itemId);
  const open = own.find(period => !period.to);
  if (open) open.to = stamp;
  else periods.push({ itemId, from: lastClosedAt(own), to: stamp });
}

function openPeriod(equipment, itemId, stamp) {
  const periods = ensurePeriods(equipment);
  if (periodsOf(periods, itemId).some(period => !period.to)) return;
  periods.push({ itemId, from: stamp, to: '' });
}

// Da chiamare dopo aver cambiato equipment.primaryRacketId.
export function recordRacketSwitch(equipment, previousId, now = new Date()) {
  const nextId = equipment.primaryRacketId || '';
  if (previousId === nextId) return;

  const stamp = localStamp(now);
  if (previousId) closePeriod(equipment, previousId, stamp);

  // Il primissimo telaio in uso conta dalla data di montaggio della corda.
  const firstEver = !previousId && !ensurePeriods(equipment).length;
  if (nextId && !firstEver) openPeriod(equipment, nextId, stamp);
}

// Da chiamare quando cambia lo stato di un paio di scarpe già esistente.
export function recordShoeStatusChange(equipment, shoeId, wasActive, isActive, now = new Date()) {
  if (wasActive === isActive) return;
  const stamp = localStamp(now);
  if (isActive) openPeriod(equipment, shoeId, stamp);
  else closePeriod(equipment, shoeId, stamp);
}

export function forgetUsage(equipment, itemId) {
  equipment.usagePeriods = ensurePeriods(equipment).filter(period => period?.itemId !== itemId);
}
