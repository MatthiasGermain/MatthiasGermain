export const prerender = false;

import type { APIRoute } from 'astro';
import { currentSession, revoke } from '../../../lib/routine-auth';

/** Boutons de /routine/sessions : révoquer une session, ou toutes sauf celle-ci. Réservé au
 *  propriétaire (middleware, puis contrôle ici) ; formulaires du site seulement (contrôle d'origine d'Astro). */
export const POST: APIRoute = async ({ request, cookies }) => {
  const session = await currentSession(cookies);
  if (!session) return redirectTo('/routine');
  const form = await request.formData().catch(() => null);
  const id = String(form?.get('id') ?? '');
  if (form?.get('all') === 'others') await revoke({ allBut: session.id });
  else if (id) await revoke({ id });
  // Sa propre session révoquée : retour à la vue visiteur
  return redirectTo(id === session.id ? '/routine' : '/routine/sessions');
};

export const GET: APIRoute = () => redirectTo('/routine/sessions');

const redirectTo = (location: string) =>
  new Response(null, { status: 303, headers: { Location: location, 'Cache-Control': 'private, no-store' } });
