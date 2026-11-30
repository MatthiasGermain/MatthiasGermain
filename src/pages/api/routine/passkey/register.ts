export const prerender = false;

import type { APIRoute } from 'astro';
import { clientOf, isOwner } from '../../../../lib/routine-auth';
import { registerPasskey } from '../../../../lib/routine-passkey';
import { fromThisSite, json, readJson } from '../../../../lib/request';

/** Ajout d'une clé d'accès, étape 2 (session requise) : vérifie la nouvelle clé et l'enregistre. */
export const POST: APIRoute = async (context) => {
  const { request, url, cookies } = context;
  if (!(await isOwner(cookies))) return json({ error: 'session' }, 401);
  if (!fromThisSite(request, url)) return json({ error: 'origin' }, 403);
  const body = await readJson(request);
  if (body === undefined) return json({ error: 'invalid' }, 400);
  const ok = await registerPasskey(body, cookies, clientOf(context), url.origin).catch(
    (err) => {
      console.error("Routine : ajout de clé impossible,", err instanceof Error ? err.message : err);
      return false;
    },
  );
  return ok ? json({ ok: true }) : json({ error: 'refused' }, 400);
};

export const ALL: APIRoute = () => json({ error: 'method' }, 405);
