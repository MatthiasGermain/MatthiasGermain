export const prerender = false;

import type { APIRoute } from 'astro';
import { logout } from '../../lib/routine-auth';

/** Bouton « Se déconnecter » du tableau de bord : révoque la session dans la base et efface le cookie. */
export const POST: APIRoute = async ({ cookies }) => {
  await logout(cookies);
  return redirectTo('/routine');
};

// En POST seulement : un lien ou un préchargement ne doit pas pouvoir déconnecter
export const GET: APIRoute = () => redirectTo('/routine');

const redirectTo = (location: string) =>
  new Response(null, { status: 303, headers: { Location: location, 'Cache-Control': 'private, no-store' } });
