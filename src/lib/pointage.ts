/* Pointage Urbanloop : lecture de la feuille Google « Pointage Urbanloop » (onglet Pro de /routine).
 *
 * Les pointages arrivent de l'iPhone (automatisations Raccourcis d'arrivée et de départ) dans la
 * feuille, par un script Google (Apps Script) publié en application web. Ce même script répond aux
 * lectures : `?lire=<clé de lecture>`, une clé distincte de celle des pointages (Réglages!B7), qui
 * ne permet pas de pointer. Réponse : `{ pointages, parJour, parSemaine }` (chacun `{ colonnes,
 * lignes }`, valeurs affichées de l'onglet) et `parametres` (seuil, pause, heures par jour), ou
 * `{ erreur }`. La feuille reste la seule source des calculs
 * (temps de travail, pause, attendu, écarts) : le site affiche ses totaux tels quels, et n'ajoute
 * que le temps de la présence en cours.
 *
 * Variables : POINTAGE_URL (adresse /exec du script), POINTAGE_READ_KEY (clé de lecture). */
import { POINTAGE_URL, POINTAGE_READ_KEY } from 'astro:env/server';

const TIMEOUT_MS = 8000;
const CACHE_MS = 60 * 1000;
const PARIS = 'Europe/Paris';

/** Un onglet tel que le renvoie le script : en-têtes, puis lignes non vides (valeurs affichées). */
interface Tab {
  colonnes: string[];
  lignes: string[][];
}

/** Réponse du script (lecture) */
interface Raw {
  pointages: Tab;
  parJour: Tab;
  parSemaine: Tab;
  parametres?: { seuilHeures?: number; pauseMinutes?: number; heuresParJour?: number };
  erreur?: string;
}

/** Une présence : une ligne de l'onglet Pointages */
export interface Period {
  arrival: Date;
  departure: Date | null;
  presence: number; // minutes
  pause: number;
  work: number;
}

export interface Day {
  label: string; // « vendredi 04/12/2026 »
  key: string; // « 2026-12-04 »
  worked: number; // minutes
  expected: number;
  gap: number;
  periods: Period[];
  /** Jour en cours (présence possible, écart provisoire) */
  isToday: boolean;
}

export interface Week {
  start: string; // « 30/11/2026 »
  worked: number;
  expected: number;
  gap: number;
}

export interface JournalWeek extends Week {
  current: boolean;
  days: Day[];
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
  /** Heures en plus (ou en moins) : jours terminés seulement, aujourd'hui exclu */
  overtime: {
    total: number;
    week: number;
    month: number;
    /** Moyenne de travail par jour pointé terminé */
    average: number;
    longest: Day | null;
    daysOver: number;
    daysCounted: number;
  };
  /** Les jours ouvrés de la semaine en cours, du lundi au vendredi (null : pas encore de ligne) */
  weekDays: { key: string; short: string; day: Day | null; future: boolean }[];
  /** Tout l'historique, semaine par semaine, la plus récente d'abord */
  journal: JournalWeek[];
  days: Day[];
  /** Pointages d'un jour passé restés sans départ : à corriger dans la feuille */
  missingDepartures: Date[];
  /** Jours de congés acquis depuis le premier pointage (2,08 jours ouvrés par mois) */
  leaveAcquired: number;
  firstDay: Date | null;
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

const pad = (n: number) => String(n).padStart(2, '0');

/** « 30/11/2026 » → « 2026-11-30 » */
const keyOf = (label: string) => {
  const d = parseFrenchDate(label);
  return d ? `${d.y}-${pad(d.m)}-${pad(d.d)}` : '';
};

/** « 2026-11-30 » + n jours */
function addDays(key: string, n: number): string {
  const [y, m, d] = key.split('-').map(Number);
  const at = new Date(Date.UTC(y, m - 1, d + n));
  return `${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())}`;
}

/** Date du jour à Paris, en « AAAA-MM-JJ » */
export function parisDay(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: PARIS, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

const positive = (value: number | undefined, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;

/** Décalage de Paris par rapport à UTC à un instant donné (minutes : 60 l'hiver, 120 l'été) */
function parisOffset(at: Date): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: PARIS, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    }).formatToParts(at).map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute);
  return Math.round((asUtc - Math.floor(at.getTime() / 60000) * 60000) / 60000);
}

/** « 01/12/2026 08:30 » (heure de Paris, affichage de la feuille) → Date ; vide → null */
export function parseParisDateTime(text: string | undefined): Date | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{1,2}):(\d{2})/.exec((text ?? '').trim());
  if (!m) return null;
  const guess = Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4], +m[5]);
  // Deux passes : le décalage dépend de l'instant (changement d'heure)
  let at = guess - parisOffset(new Date(guess)) * 60000;
  at = guess - parisOffset(new Date(at)) * 60000;
  return new Date(at);
}

/** Onglet → [en-têtes, ...lignes], vide si absent */
const rows = (tab: Tab | undefined): string[][] => (tab ? [tab.colonnes ?? [], ...(tab.lignes ?? [])] : []);

export const pointageConfigured = () => Boolean(POINTAGE_URL && POINTAGE_READ_KEY);

let cache: { at: number; raw: Raw } | null = null;

async function fetchRaw(): Promise<Raw> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.raw;
  const url = new URL(POINTAGE_URL!);
  url.searchParams.set('lire', POINTAGE_READ_KEY!);
  // Le script répond par une redirection vers googleusercontent.com, que fetch suit
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'follow' });
  const text = await res.text();
  if (!res.ok) throw new Error(`script Google : HTTP ${res.status}`);
  let raw: Raw;
  try {
    raw = JSON.parse(text);
  } catch {
    // Page d'erreur Google (script non déployé, accès restreint…)
    throw new Error(`script Google : réponse inattendue (${text.slice(0, 60)})`);
  }
  if (raw.erreur) throw new Error(`script Google : ${raw.erreur}`);
  if (!Array.isArray(raw.pointages?.lignes) || !Array.isArray(raw.parJour?.lignes)) throw new Error('script Google : format inattendu');
  cache = { at: Date.now(), raw };
  return raw;
}

/** Lit la feuille et prépare le résumé (null si le pointage n'est pas configuré). */
export async function readPointage(now = new Date()): Promise<Pointage | null> {
  if (!pointageConfigured()) return null;
  const raw = await fetchRaw();
  const fetchedAt = cache?.at ? new Date(cache.at) : now;
  const parJour = rows(raw.parJour);
  const parSemaine = rows(raw.parSemaine);

  // Règle de la feuille : sur une présence (une ligne de Pointages) de plus de `seuil`, la pause est déduite
  const thresholdMin = positive(raw.parametres?.seuilHeures, 6) * 60;
  const pauseMin = positive(raw.parametres?.pauseMinutes, 45);
  const expectedPerDay = positive(raw.parametres?.heuresParJour, 8) * 60;

  const today = parisDay(now);
  const periods: Period[] = raw.pointages.lignes
    .map((r) => ({
      arrival: parseParisDateTime(r[0]),
      departure: parseParisDateTime(r[1]),
      presence: parseDuration(r[2]),
      pause: parseDuration(r[3]),
      work: parseDuration(r[4]),
    }))
    .filter((p): p is Period => p.arrival !== null);
  const firstDay = periods.length ? periods.reduce((a, p) => (p.arrival < a ? p.arrival : a), periods[0].arrival) : null;
  const start = firstDay ? parseFrenchDate(new Intl.DateTimeFormat('fr-FR', { timeZone: PARIS }).format(firstDay)) : null;

  // Jour ouvré : du lundi au vendredi (la ligne « Par jour » du jour, quand elle existe, fait foi)
  const weekday = new Intl.DateTimeFormat('en-GB', { timeZone: PARIS, weekday: 'short' }).format(now);
  const isWorkday = !['Sat', 'Sun'].includes(weekday);

  // Aujourd'hui : travail des périodes terminées (valeurs de la feuille) + présence en cours
  const [dd, mm, yyyy] = [today.slice(8, 10), today.slice(5, 7), today.slice(0, 4)];
  const todayRow = parJour.slice(1).find((r) => (r[0] ?? '').includes(`${dd}/${mm}/${yyyy}`));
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
  const weeks: Week[] = parSemaine.slice(1).filter((r) => r[0]).map((r) => ({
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

  // Tous les jours de « Par jour », avec leurs présences, du plus récent au plus ancien
  const allDays: Day[] = parJour
    .slice(1)
    .map((r) => {
      const d = parseFrenchDate(r[0]);
      if (!d) return null;
      const key = `${d.y}-${pad(d.m)}-${pad(d.d)}`;
      const isToday = key === today;
      const worked = parseDuration(r[1]) + (isToday ? openWorked : 0);
      const expected = parseDuration(r[2]);
      return {
        label: r[0],
        key,
        worked,
        expected,
        gap: isToday ? worked - expected : parseDuration(r[3]),
        periods: periods.filter((p) => parisDay(p.arrival) === key).sort((a, b) => +a.arrival - +b.arrival),
        isToday,
      };
    })
    .filter((d): d is Day => d !== null)
    .sort((a, b) => b.key.localeCompare(a.key));
  // Présence ouverte aujourd'hui sans ligne « Par jour » encore : jour ajouté à la main
  if (open && !allDays.some((d) => d.isToday)) {
    allDays.unshift({
      label: new Intl.DateTimeFormat('fr-FR', { timeZone: PARIS, weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' }).format(now),
      key: today,
      worked,
      expected,
      gap: worked - expected,
      periods: todays,
      isToday: true,
    });
  }
  const days = allDays.slice(0, 14);

  // Journal : semaines de « Par semaine » (la courante ajustée), et leurs jours
  const journal: JournalWeek[] = weeks
    .map((w) => {
      const wk = parseFrenchDate(w.start);
      const startKey = wk ? `${wk.y}-${pad(wk.m)}-${pad(wk.d)}` : '';
      const endKey = wk ? addDays(startKey, 7) : '';
      const isCurrent = w.start === mondayLabel;
      return {
        ...(isCurrent && week ? week : w),
        current: isCurrent,
        days: allDays.filter((d) => d.key >= startKey && d.key < endKey),
      };
    })
    .sort((a, b) => keyOf(b.start).localeCompare(keyOf(a.start)));

  // Heures en plus : semaines terminées (écart de la feuille, jours non pointés compris), puis jours
  // terminés de la semaine en cours. Aujourd'hui n'y entre qu'une fois passé.
  const finished = allDays.filter((d) => d.key < today);
  const weekStartKey = keyOf(mondayLabel);
  const weekGap = finished.filter((d) => d.key >= weekStartKey).reduce((sum, d) => sum + d.gap, 0);
  const monthKey = today.slice(0, 7);
  const month = finished.filter((d) => d.key.startsWith(monthKey)).reduce((sum, d) => sum + d.gap, 0);
  const counted = finished.filter((d) => d.worked > 0);
  const overtime = {
    total: balance + weekGap,
    week: weekGap,
    month,
    average: counted.length ? Math.round(counted.reduce((sum, d) => sum + d.worked, 0) / counted.length) : 0,
    longest: counted.reduce<Day | null>((best, d) => (!best || d.worked > best.worked ? d : best), null),
    daysOver: counted.filter((d) => d.gap > 0).length,
    daysCounted: counted.length,
  };

  // Semaine en cours, du lundi au vendredi, pour le graphique
  const weekDays = ['lun.', 'mar.', 'mer.', 'jeu.', 'ven.'].map((short, i) => {
    const key = addDays(weekStartKey, i);
    return { key, short, day: allDays.find((d) => d.key === key) ?? null, future: key > today };
  });

  const missingDepartures = periods.filter((p) => !p.departure && parisDay(p.arrival) !== today).map((p) => p.arrival);

  // Congés : 2,08 jours ouvrés par mois complet depuis le premier pointage (25 jours par an)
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
    overtime,
    weekDays,
    journal,
    days,
    missingDepartures,
    leaveAcquired,
    firstDay,
    fetchedAt,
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
