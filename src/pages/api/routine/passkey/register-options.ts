export const prerender = false;

import type { APIRoute } from 'astro';
import { isOwner } from '../../../../lib/routine-auth';
import { registrationOptions } from '../../../../lib/routine-passkey';
import { fromThisSite, json } from '../../../../lib/request';

/** Ajout d'une clé d'accès, étape 1 (session requise) : le défi et les paramètres de création. */
export const POST: APIRoute = async ({ request, url, cookies }) => {
  if (!(await isOwner(cookies))) return json({ error: 'session' }, 401);
  if (!fromThisSite(request, url)) return json({ error: 'origin' }, 403);
  const options = await registrationOptions(cookies).catch(() => null);
  return options ? json(options) : json({ error: 'unavailable' }, 503);
};

export const ALL: APIRoute = () => json({ error: 'method' }, 405);
