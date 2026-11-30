/* Accès privé à /routine : un mot de passe, puis une session enregistrée dans la base (lib/db.ts).
 *
 * - Le mot de passe (ROUTINE_PASSWORD) est comparé en temps constant.
 * - Session : un jeton aléatoire de 256 bits dans un cookie ; la base n'en garde que l'empreinte
 *   SHA-256, avec la date de création, de dernière visite et d'expiration, l'adresse IP et le
 *   navigateur. Chaque session se révoque à part (page /routine/sessions) ; la déconnexion la révoque
 *   aussi côté serveur, donc un cookie copié ne sert plus à rien.
 * - Durée : 30 jours au plus, et la session expire après 7 jours sans visite.
 * - Limite d'essais : 5 mots de passe faux en 15 minutes depuis une même adresse, ou 20 en une heure
 *   toutes adresses confondues, bloquent la connexion le temps que la fenêtre passe.
 * - Alertes par email (lib/routine-alert.ts) : à chaque connexion, et quand la limite est atteinte.
 * - Base injoignable : personne n'entre (refus par défaut).
 * - Cookie : `__Host-routine_session` en production (HTTPS, ce domaine seul), `HttpOnly`,
 *   `SameSite=Strict` : jamais envoyé depuis un autre site, même en suivant un lien.
 *
 * Les tables sont créées au premier usage (SCHEMA ci-dessous, aussi dans docs/sql/routine-auth.sql). */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { AstroCookies } from 'astro';
import { ROUTINE_PASSWORD as PASSWORD } from 'astro:env/server';
import type postgres from 'postgres';
import { database, guard } from './db';
import { sendAlert } from './routine-alert';

// `__Host-` exige `Secure` : en dev (http://localhost), le cookie garde un nom simple
export const SESSION_COOKIE = import.meta.env.DEV ? 'routine_session' : '__Host-routine_session';
const SESSION_DAYS = 30;
const IDLE_DAYS = 7;
const TOUCH_MS = 3600 * 1000; // dernière visite mise à jour au plus une fois par heure
export const LIMITS = { perIp: 5, perIpMinutes: 15, global: 20, globalMinutes: 60 };
const KEEP_DAYS = 30; // essais et sessions terminées gardés 30 jours

const SCHEMA = `
create table if not exists public.routine_sessions (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  ip text,
  user_agent text
);
create table if not exists public.routine_login_attempts (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  ip text,
  ok boolean not null
);
create index if not exists routine_login_attempts_at on public.routine_login_attempts (at);
alter table public.routine_sessions enable row level security;
alter table public.routine_login_attempts enable row level security;
`;

let ready: Promise<void> | null = null;
/** Crée les tables une fois par instance de fonction (sans effet si elles existent déjà). */
function ensureTables(sql: postgres.Sql): Promise<void> {
  ready ??= guard(sql.unsafe(SCHEMA).simple()).then(
    () => undefined,
    (err) => {
      ready = null;
      throw err;
    },
  );
  return ready;
}

/** Le mot de passe et la base sont-ils configurés ? Sinon, personne ne peut se connecter. */
export const authConfigured = () => Boolean(PASSWORD && database());

// Égalité en temps constant : on compare les empreintes SHA-256 (même longueur), pour ne révéler
// ni le contenu ni la longueur du mot de passe par le temps de réponse.
const sameText = (a: string, b: string) =>
  timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/; // 32 octets en base64url

export interface Client {
  ip: string | null;
  userAgent: string | null;
}

export type LoginResult = 'ok' | 'refused' | 'blocked' | 'unavailable';

/** Vérifie le mot de passe, en tenant compte de la limite d'essais ; ouvre une session si c'est bon. */
export async function login(candidate: string, cookies: AstroCookies, client: Client): Promise<LoginResult> {
  const sql = database();
  if (!PASSWORD || !sql) return 'unavailable';
  const ip = client.ip?.slice(0, 64) ?? null;
  const userAgent = client.userAgent?.slice(0, 300) ?? null;
  try {
    await ensureTables(sql);
    const [count] = await guard(sql`
      select
        count(*) filter (where ip = ${ip} and at > now() - make_interval(mins => ${LIMITS.perIpMinutes})) as per_ip,
        count(*) as global
      from public.routine_login_attempts
      where not ok and at > now() - make_interval(mins => ${LIMITS.globalMinutes})`);
    const perIp = Number(count.per_ip);
    const global = Number(count.global);
    // Bloqué : on ne compare même pas le mot de passe (et l'essai ne prolonge pas le blocage)
    if (perIp >= LIMITS.perIp || global >= LIMITS.global) return 'blocked';

    const ok = sameText(candidate, PASSWORD);
    await guard(sql`insert into public.routine_login_attempts (ip, ok) values (${ip}, ${ok})`);
    if (!ok) {
      // Alerte une seule fois, au moment où la limite est atteinte
      if (perIp + 1 === LIMITS.perIp || global + 1 === LIMITS.global) await sendAlert('blocked', { ip, userAgent });
      return 'refused';
    }

    const token = randomBytes(32).toString('base64url');
    await guard(sql`
      insert into public.routine_sessions (token_hash, expires_at, ip, user_agent)
      values (${hashToken(token)}, now() + make_interval(days => ${SESSION_DAYS}), ${ip}, ${userAgent})`);
    cookies.set(SESSION_COOKIE, token, {
      path: '/',
      httpOnly: true,
      sameSite: 'strict',
      // En dev, la page est servie en http://localhost : un cookie `Secure` n'y serait pas renvoyé
      // par tous les navigateurs
      secure: !import.meta.env.DEV,
      maxAge: SESSION_DAYS * 24 * 3600,
    });
    await purge(sql);
    await sendAlert('login', { ip, userAgent });
    return 'ok';
  } catch (err) {
    console.error('Routine : connexion impossible,', err instanceof Error ? err.message : err);
    return 'unavailable';
  }
}

/** Efface les essais et les sessions terminées de plus de 30 jours. */
async function purge(sql: postgres.Sql) {
  await guard(sql`delete from public.routine_login_attempts where at < now() - make_interval(days => ${KEEP_DAYS})`);
  await guard(sql`
    delete from public.routine_sessions
    where coalesce(revoked_at, expires_at) < now() - make_interval(days => ${KEEP_DAYS})`);
}

export interface Session {
  id: string;
  createdAt: Date;
  lastSeenAt: Date;
  expiresAt: Date;
  ip: string | null;
  userAgent: string | null;
}

const toSession = (row: postgres.Row): Session => ({
  id: row.id,
  createdAt: row.created_at,
  lastSeenAt: row.last_seen_at,
  expiresAt: row.expires_at,
  ip: row.ip,
  userAgent: row.user_agent,
});

// Une seule lecture de la base par requête, même si le middleware, la page et l'API demandent tous
const lookups = new WeakMap<AstroCookies, Promise<Session | null>>();

/** La session de la requête, si elle est valide : connue, non révoquée, ni expirée ni inactive. */
export function currentSession(cookies: AstroCookies): Promise<Session | null> {
  let lookup = lookups.get(cookies);
  if (!lookup) {
    lookup = findSession(cookies);
    lookups.set(cookies, lookup);
  }
  return lookup;
}

async function findSession(cookies: AstroCookies): Promise<Session | null> {
  const token = cookies.get(SESSION_COOKIE)?.value;
  const sql = database();
  if (!token || !TOKEN_RE.test(token) || !PASSWORD || !sql) return null;
  try {
    await ensureTables(sql);
    const [row] = await guard(sql`
      select id, created_at, last_seen_at, expires_at, ip, user_agent
      from public.routine_sessions
      where token_hash = ${hashToken(token)}
        and revoked_at is null
        and expires_at > now()
        and last_seen_at > now() - make_interval(days => ${IDLE_DAYS})`);
    if (!row) return null;
    if (Date.now() - row.last_seen_at.getTime() > TOUCH_MS) {
      await guard(sql`update public.routine_sessions set last_seen_at = now() where id = ${row.id}`);
    }
    return toSession(row);
  } catch (err) {
    console.error('Routine : session illisible,', err instanceof Error ? err.message : err);
    return null;
  }
}

export const isOwner = async (cookies: AstroCookies) => (await currentSession(cookies)) !== null;

/** Déconnexion : révoque la session dans la base et efface le cookie. */
export async function logout(cookies: AstroCookies) {
  const session = await currentSession(cookies);
  const sql = database();
  if (session && sql) {
    await guard(sql`update public.routine_sessions set revoked_at = now() where id = ${session.id}`).catch(() => {});
  }
  cookies.delete(SESSION_COOKIE, { path: '/' });
}

/** Les sessions encore valides, la plus récemment active d'abord. */
export async function activeSessions(): Promise<Session[]> {
  const sql = database();
  if (!sql) return [];
  const rows = await guard(sql`
    select id, created_at, last_seen_at, expires_at, ip, user_agent
    from public.routine_sessions
    where revoked_at is null and expires_at > now()
      and last_seen_at > now() - make_interval(days => ${IDLE_DAYS})
    order by last_seen_at desc`);
  return rows.map(toSession);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Révoque une session donnée, ou toutes sauf `keep`. */
export async function revoke(target: { id: string } | { allBut: string }) {
  const sql = database();
  if (!sql) return;
  if ('id' in target) {
    if (!UUID_RE.test(target.id)) return;
    await guard(sql`update public.routine_sessions set revoked_at = now() where id = ${target.id} and revoked_at is null`);
  } else {
    await guard(sql`update public.routine_sessions set revoked_at = now() where id <> ${target.allBut} and revoked_at is null`);
  }
}
