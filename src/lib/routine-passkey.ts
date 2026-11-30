/* Clés d'accès (passkeys, WebAuthn) pour /routine : Face ID sur iPhone, Touch ID sur Mac, Windows
 * Hello… Rien à taper, et rien à hameçonner : la clé privée ne quitte jamais l'appareil, et le
 * navigateur ne la présente qu'au domaine qui l'a créée.
 *
 * - Ajout : seulement avec une session ouverte (page /routine/sessions).
 * - Connexion : clé « découvrable », sans identifiant à saisir ; vérification de l'utilisateur
 *   (Face ID, code de l'appareil) exigée. Même limite d'essais, mêmes alertes et même session que
 *   le mot de passe (lib/routine-auth.ts).
 * - Défis à usage unique, valables 5 minutes, rangés en base et retrouvés par un cookie.
 * - Domaine (RP ID) : celui du site (SITE dans astro.config.mjs), `localhost` en dev ;
 *   PASSKEY_RP_ID et PASSKEY_ORIGIN servent seulement aux tests. Une clé créée sur le site en ligne
 *   ne marche pas sur les adresses de prévisualisation de Vercel. */
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransportFuture,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import type { AstroCookies } from 'astro';
import { PASSKEY_ORIGIN, PASSKEY_RP_ID } from 'astro:env/server';
import type postgres from 'postgres';
import { database, guard } from './db';
import { deviceName } from './device';
import { sendAlert } from './routine-alert';
import { attemptsState, ensureTables, openSession, recordAttempt, type Client, type LoginResult } from './routine-auth';

const SITE = new URL(import.meta.env.SITE);
const DEV = import.meta.env.DEV;
export const RP_ID = PASSKEY_RP_ID ?? (DEV ? 'localhost' : SITE.hostname);
/** Origines acceptées : le site seul en production ; en dev, l'adresse locale de la requête. */
const origins = (requestOrigin: string) => (PASSKEY_ORIGIN ? [PASSKEY_ORIGIN] : DEV ? [requestOrigin] : [SITE.origin]);

const CHALLENGE_COOKIE = DEV ? 'routine_challenge' : '__Host-routine_challenge';
const CHALLENGE_MINUTES = 5;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// Un seul propriétaire : un identifiant fixe, qui ne dit rien de la personne
const USER_ID = new TextEncoder().encode('routine-owner');

async function saveChallenge(sql: postgres.Sql, cookies: AstroCookies, challenge: string, kind: 'login' | 'register') {
  const [row] = await guard(sql`insert into public.routine_challenges (challenge, kind) values (${challenge}, ${kind}) returning id`);
  cookies.set(CHALLENGE_COOKIE, row.id, {
    path: '/',
    httpOnly: true,
    sameSite: 'strict',
    secure: !DEV,
    maxAge: CHALLENGE_MINUTES * 60,
  });
}

/** Le défi en cours, consommé (usage unique) : null s'il manque, a expiré ou n'est pas du bon type. */
async function takeChallenge(sql: postgres.Sql, cookies: AstroCookies, kind: 'login' | 'register') {
  const id = cookies.get(CHALLENGE_COOKIE)?.value;
  cookies.delete(CHALLENGE_COOKIE, { path: '/' });
  if (!id || !UUID_RE.test(id)) return null;
  const [row] = await guard(sql`
    delete from public.routine_challenges
    where id = ${id} and kind = ${kind} and created_at > now() - make_interval(mins => ${CHALLENGE_MINUTES})
    returning challenge`);
  return (row?.challenge as string | undefined) ?? null;
}

// ---- Connexion ----

/** Options de connexion pour le navigateur (sans liste de clés : elles sont découvrables). */
export async function loginOptions(cookies: AstroCookies) {
  const sql = database();
  if (!sql) return null;
  await ensureTables(sql);
  const options = await generateAuthenticationOptions({ rpID: RP_ID, userVerification: 'required' });
  await saveChallenge(sql, cookies, options.challenge, 'login');
  return options;
}

/** Vérifie la réponse du navigateur et ouvre une session. */
export async function loginWithPasskey(
  body: unknown,
  cookies: AstroCookies,
  client: Client,
  requestOrigin: string,
): Promise<LoginResult> {
  const sql = database();
  if (!sql) return 'unavailable';
  try {
    await ensureTables(sql);
    const state = await attemptsState(sql, client.ip);
    if (state.blocked) {
      cookies.delete(CHALLENGE_COOKIE, { path: '/' });
      return 'blocked';
    }
    const response = body as AuthenticationResponseJSON;
    const expected = await takeChallenge(sql, cookies, 'login');
    const id = typeof response?.id === 'string' && response.id.length <= 1024 ? response.id : null;
    const [key] = id ? await guard(sql`select id, public_key, counter, transports, name from public.routine_passkeys where id = ${id}`) : [];

    let ok = false;
    if (expected && key) {
      try {
        const result = await verifyAuthenticationResponse({
          response,
          expectedChallenge: expected,
          expectedOrigin: origins(requestOrigin),
          expectedRPID: RP_ID,
          credential: {
            id: key.id,
            publicKey: new Uint8Array(key.public_key),
            counter: Number(key.counter),
            transports: key.transports ?? undefined,
          },
          requireUserVerification: true,
        });
        ok = result.verified;
        if (ok) {
          await guard(sql`
            update public.routine_passkeys
            set counter = ${result.authenticationInfo.newCounter}, last_used_at = now()
            where id = ${key.id}`);
        }
      } catch {
        ok = false;
      }
    }
    await recordAttempt(sql, client, ok, state);
    if (!ok) return 'refused';
    await openSession(sql, cookies, client, `clé d'accès « ${key.name} »`);
    return 'ok';
  } catch (err) {
    console.error('Routine : connexion par clé impossible,', err instanceof Error ? err.message : err);
    return 'unavailable';
  }
}

// ---- Ajout, liste, suppression (session ouverte) ----

export interface Passkey {
  id: string;
  name: string;
  createdAt: Date;
  lastUsedAt: Date | null;
}

export async function listPasskeys(): Promise<Passkey[]> {
  const sql = database();
  if (!sql) return [];
  await ensureTables(sql);
  const rows = await guard(sql`select id, name, created_at, last_used_at from public.routine_passkeys order by created_at`);
  return rows.map((r) => ({ id: r.id, name: r.name, createdAt: r.created_at, lastUsedAt: r.last_used_at }));
}

/** Options d'ajout d'une clé : les clés déjà connues sont exclues (pas de doublon sur un appareil). */
export async function registrationOptions(cookies: AstroCookies) {
  const sql = database();
  if (!sql) return null;
  await ensureTables(sql);
  const existing = await guard(sql`select id, transports from public.routine_passkeys`);
  const options = await generateRegistrationOptions({
    rpName: 'Routine',
    rpID: RP_ID,
    userName: 'Matthias',
    userDisplayName: 'Matthias',
    userID: USER_ID,
    attestationType: 'none',
    excludeCredentials: existing.map((k) => ({ id: k.id, transports: k.transports ?? undefined })),
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
  });
  await saveChallenge(sql, cookies, options.challenge, 'register');
  return options;
}

/** Vérifie la nouvelle clé et l'enregistre (clé publique seulement). */
export async function registerPasskey(body: unknown, cookies: AstroCookies, client: Client, requestOrigin: string) {
  const sql = database();
  if (!sql) return false;
  const expected = await takeChallenge(sql, cookies, 'register');
  if (!expected) return false;
  let result;
  try {
    result = await verifyRegistrationResponse({
      response: body as RegistrationResponseJSON,
      expectedChallenge: expected,
      expectedOrigin: origins(requestOrigin),
      expectedRPID: RP_ID,
      requireUserVerification: true,
    });
  } catch {
    return false;
  }
  if (!result.verified || !result.registrationInfo) return false;
  const { credential } = result.registrationInfo;
  const transports = (credential.transports ?? []) as AuthenticatorTransportFuture[];
  const name = deviceName(client.userAgent);
  await guard(sql`
    insert into public.routine_passkeys (id, public_key, counter, transports, name)
    values (${credential.id}, ${Buffer.from(credential.publicKey)}, ${credential.counter}, ${sql.array(transports)}, ${name})
    on conflict (id) do nothing`);
  await sendAlert('passkey-added', client, name);
  return true;
}

export async function deletePasskey(id: string, client: Client) {
  const sql = database();
  if (!sql || id.length > 1024) return;
  const [row] = await guard(sql`delete from public.routine_passkeys where id = ${id} returning name`);
  if (row) await sendAlert('passkey-removed', client, row.name);
}
