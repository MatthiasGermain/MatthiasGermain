export const prerender = false;

import type { APIRoute } from 'astro';
import { clientOf } from '../../../lib/routine-auth';
import { loginWithPasskey } from '../../../lib/routine-passkey';
import { fromThisSite, json, readJson } from '../../../lib/request';

/** Connexion par clé d'accès, étape 2 (publique) : vérifie la signature et ouvre une session. */
export const POST: APIRoute = async (context) => {
  const { request, url, cookies } = context;
  if (!fromThisSite(request, url)) return json({ error: 'origin' }, 403);
  const body = await readJson(request);
  if (body === undefined) return json({ error: 'invalid' }, 400);
  const result = await loginWithPasskey(body, cookies, clientOf(context), url.origin);
  const status = { ok: 200, refused: 401, blocked: 429, unavailable: 503 }[result];
  return json(result === 'ok' ? { ok: true } : { error: result }, status);
};

export const ALL: APIRoute = () => json({ error: 'method' }, 405);
