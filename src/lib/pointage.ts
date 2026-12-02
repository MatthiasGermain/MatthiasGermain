/* Pointage Urbanloop : lecture de la feuille Google « Pointage Urbanloop » (onglet Pro de /routine).
 *
 * Les pointages arrivent de l'iPhone (automatisations Raccourcis d'arrivée et de départ) dans la
 * feuille, par un script Google (Apps Script) publié en application web. Ce même script répond aux
 * lectures du site : `?t=READ&k=<clé de lecture>`, une clé distincte de celle des pointages
 * (Réglages, ligne 7), qui ne permet pas de pointer. La feuille reste la seule source des calculs
 * (temps de travail, pause, attendu, écarts) : le site affiche ses totaux tels quels, et n'ajoute
 * que le temps de la présence en cours.
 *
 * Variables : POINTAGE_URL (adresse /exec du script), POINTAGE_READ_KEY (clé de lecture). */
import { POINTAGE_URL, POINTAGE_READ_KEY } from 'astro:env/server';

const TIMEOUT_MS = 8000;
const CACHE_MS = 60 * 1000;
const PARIS = 'Europe/Paris';

/** Réponse du script : valeurs affichées des onglets, et horodatages bruts des pointages récents. */
interface Raw {
  brut: [string | null, string | null][];
  parJour: string[][];
  parSemaine: string[][];
  nonTravailles: string[][];
  reglages: string[][];
  maintenant: string;
}

export interface Day {
  label: string;
  worked: number; // minutes
  expected: number;
  gap: number;
}

export interface Week {
  start: string; // « 30/11/2026 »
  worked: number;
  expected: number;
  gap: number;
}

export interface Pointage {
  /** Aujourd'hui, heure de Paris */
  today: {
    arrivedAt: Date | null;
    /** Présence en cours : arrivée sans départ */
    openSince: Date | null;
    /** Travail des périodes terminées, d'après la feuille */
    closedWorked: number;
    /** … plus la présence en cours */
    worked: number;
    expected: number;
    /** Heure de départ pour faire la journée attendue (pause comprise si elle s'applique) */
    leaveAt: Date | null;
  };
  week: Week | null;
  /** Règles de la feuille (Réglages) : pause déduite au-delà du seuil (minutes) */
  rules: { threshold: number; pause: number };
  /** Écart cumulé des semaines terminées (minutes) */
  balance: number;
  days: Day[];
  /** Pointages d'un jour passé restés sans départ : à corriger dans la feuille */
  missingDepartures: Date[];
  upcomingOff: { date: string; reason: string }[];
  /** Jours de congés acquis depuis le début du contrat (2,08 jours ouvrés par mois) */
  leaveAcquired: number;
  contractStart: Date | null;
  fetchedAt: Date;
}

/** « 8:40 », « -14:39 », « 32:00 » → minutes */
export function parseDuration(text: string | undefined): number {
  const m = /^(-)?(\d+):(\d{2})$/.exec((text ?? '').trim());
  if (!m) return 0;
  const minutes = Number(m[2]) * 60 + Number(m[3]);
  return m[1] ? -minutes : minutes;
}

/** « 01/12/2026 » (ou « mar. 01/12/2026 ») → { y, m, d } */
function parseFrenchDate(text: string | undefined) {
  const m = /(\d{2})\/(\d{2})\/(\d{4})/.exec(text ?? '');
  return m ? { y: Number(m[3]), m: Number(m[2]), d: Number(m[1]) } : null;
}

/** Date du jour à Paris, en « AAAA-MM-JJ » */
export function parisDay(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: PARIS, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

const setting = (raw: Raw, label: RegExp, fallback: number) => {
  const row = raw.reglages.find((r) => label.test(r[0] ?? ''));
  const value = Number(String(row?.[1] ?? '').replace(',', '.'));
  return Number.isFinite(value) && value > 0 ? value : fallback;
};

export const pointageConfigured = () => Boolean(POINTAGE_URL && POINTAGE_READ_KEY);

let cache: { at: number; raw: Raw } | null = null;

async function fetchRaw(): Promise<Raw> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.raw;
  const url = new URL(POINTAGE_URL!);
  url.searchParams.set('t', 'READ');
  url.searchParams.set('k', POINTAGE_READ_KEY!);
  // Le script répond par une redirection vers googleusercontent.com, que fetch suit
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'follow' });
  const text = await res.text();
  if (!res.ok) throw new Error(`script Google : HTTP ${res.status}`);
  let raw: Raw;
  try {
    raw = JSON.parse(text);
  } catch {
    // « clé invalide », ou page d'erreur Google
    throw new Error(`script Google : réponse inattendue (${text.slice(0, 60)})`);
  }
  if (!Array.isArray(raw.brut) || !Array.isArray(raw.parJour)) throw new Error('script Google : format inattendu');
  cache = { at: Date.now(), raw };
  return raw;
}

/** Lit la feuille et prépare le résumé (null si le pointage n'est pas configuré). */
export async function readPointage(now = new Date()): Promise<Pointage | null> {
  if (!pointageConfigured()) return null;
  const raw = await fetchRaw();

  const thresholdMin = setting(raw, /^Seuil/i, 6) * 60;
  const pauseMin = setting(raw, /^Pause/i, 45);
  const expectedPerDay = setting(raw, /^Heures attendues/i, 8) * 60;
  const startRow = raw.reglages.find((r) => /^Début du contrat/i.test(r[0] ?? ''));
  const start = parseFrenchDate(startRow?.[1]);
  const contractStart = start ? new Date(Date.UTC(start.y, start.m - 1, start.d)) : null;

  const today = parisDay(now);
  const periods = raw.brut
    .filter((p) => p[0])
    .map(([a, b]) => ({ arrival: new Date(a!), departure: b ? new Date(b) : null }));

  // Jours ouvrés : un jour listé dans « Jours non travaillés » n'attend rien
  const offDays = new Set(
    raw.nonTravailles.slice(1).map((r) => parseFrenchDate(r[0])).filter(Boolean).map((d) => `${d!.y}-${String(d!.m).padStart(2, '0')}-${String(d!.d).padStart(2, '0')}`),
  );
  const weekday = new Intl.DateTimeFormat('en-GB', { timeZone: PARIS, weekday: 'short' }).format(now);
  const isWorkday = !['Sat', 'Sun'].includes(weekday) && !offDays.has(today);

  // Aujourd'hui : travail des périodes terminées (valeurs de la feuille) + présence en cours
  const [dd, mm, yyyy] = [today.slice(8, 10), today.slice(5, 7), today.slice(0, 4)];
  const todayRow = raw.parJour.slice(1).find((r) => (r[0] ?? '').includes(`${dd}/${mm}/${yyyy}`));
  const closedWorked = parseDuration(todayRow?.[1]);
  const todays = periods.filter((p) => parisDay(p.arrival) === today);
  const open = todays.find((p) => !p.departure) ?? null;
  let openWorked = 0;
  if (open) {
    const elapsed = Math.max(0, Math.round((now.getTime() - open.arrival.getTime()) / 60000));
    openWorked = elapsed > thresholdMin ? elapsed - pauseMin : elapsed;
  }
  const worked = closedWorked + openWorked;
  const expected = todayRow ? parseDuration(todayRow[2]) : isWorkday ? expectedPerDay : 0;

  // Heure de départ pour atteindre l'attendu, si une présence est en cours
  let leaveAt: Date | null = null;
  if (open && expected > closedWorked) {
    const remaining = expected - closedWorked; // travail encore à faire sur cette présence
    const presence = remaining > thresholdMin ? remaining + pauseMin : remaining;
    leaveAt = new Date(open.arrival.getTime() + presence * 60000);
  }

  // Semaine en cours (lundi, heure de Paris) et solde des semaines terminées
  const weeks: Week[] = raw.parSemaine.slice(1).filter((r) => r[0]).map((r) => ({
    start: r[0],
    worked: parseDuration(r[1]),
    expected: parseDuration(r[2]),
    gap: parseDuration(r[3]),
  }));
  const monday = new Date(now.getTime());
  const offset = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(weekday);
  monday.setUTCDate(monday.getUTCDate() - offset);
  const mondayKey = parisDay(monday);
  const mondayLabel = `${mondayKey.slice(8, 10)}/${mondayKey.slice(5, 7)}/${mondayKey.slice(0, 4)}`;
  const current = weeks.find((w) => w.start === mondayLabel) ?? null;
  const week = current ? { ...current, worked: current.worked + openWorked, gap: current.gap + openWorked } : null;
  const balance = weeks.filter((w) => w.start !== mondayLabel).reduce((sum, w) => sum + w.gap, 0);

  const days: Day[] = raw.parJour.slice(1, 15).filter((r) => r[0]).map((r) => ({
    label: r[0],
    worked: parseDuration(r[1]),
    expected: parseDuration(r[2]),
    gap: parseDuration(r[3]),
  }));

  const missingDepartures = periods.filter((p) => !p.departure && parisDay(p.arrival) !== today).map((p) => p.arrival);

  const upcomingOff = raw.nonTravailles
    .slice(1)
    .map((r) => ({ date: r[0], reason: r[1] ?? '', key: parseFrenchDate(r[0]) }))
    .filter((r) => r.key && `${r.key.y}-${String(r.key.m).padStart(2, '0')}-${String(r.key.d).padStart(2, '0')}` >= today)
    .slice(0, 4)
    .map(({ date, reason }) => ({ date, reason }));

  // Congés : 2,08 jours ouvrés par mois complet depuis le début du contrat (25 jours par an)
  let leaveAcquired = 0;
  if (start) {
    const [y, m, d] = today.split('-').map(Number);
    let months = (y - start.y) * 12 + (m - start.m);
    if (d < start.d) months -= 1;
    leaveAcquired = Math.max(0, months) * (25 / 12);
  }

  return {
    today: { arrivedAt: todays[0]?.arrival ?? null, openSince: open?.arrival ?? null, closedWorked, worked, expected, leaveAt },
    week,
    rules: { threshold: thresholdMin, pause: pauseMin },
    balance,
    days,
    missingDepartures,
    upcomingOff,
    leaveAcquired,
    contractStart,
    fetchedAt: new Date(raw.maintenant),
  };
}

/** 520 → « 8 h 40 » ; -879 → « −14 h 39 » */
export function formatMinutes(total: number, signed = false): string {
  const sign = total < 0 ? '−' : signed && total > 0 ? '+' : '';
  const abs = Math.abs(Math.round(total));
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return `${sign}${h} h ${String(m).padStart(2, '0')}`;
}
