export const prerender = false;

import type { APIRoute } from 'astro';
import { loginOptions } from '../../../lib/routine-passkey';
import { fromThisSite, json } from '../../../lib/request';

/** Connexion par clé d'accès, étape 1 (publique) : le défi à signer. */
export const POST: APIRoute = async ({ request, url, cookies }) => {
  if (!fromThisSite(request, url)) return json({ error: 'origin' }, 403);
  try {
    const options = await loginOptions(cookies);
    return options ? json(options) : json({ error: 'unavailable' }, 503);
  } catch (err) {
    console.error('Routine : options de clé impossibles,', err instanceof Error ? err.message : err);
    return json({ error: 'unavailable' }, 503);
  }
};

export const ALL: APIRoute = () => json({ error: 'method' }, 405);
