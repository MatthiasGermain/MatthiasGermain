export const prerender = false;

import type { APIRoute } from 'astro';
import { clientOf, isOwner } from '../../../lib/routine-auth';
import { deletePasskey } from '../../../lib/routine-passkey';

/** Bouton « Supprimer » d'une clé d'accès sur /routine/sessions (session requise, formulaire du site). */
export const POST: APIRoute = async (context) => {
  const { request, cookies } = context;
  if (!(await isOwner(cookies))) return redirectTo('/routine');
  const form = await request.formData().catch(() => null);
  const id = String(form?.get('id') ?? '');
  if (id) await deletePasskey(id, clientOf(context));
  return redirectTo('/routine/sessions');
};

export const GET: APIRoute = () => redirectTo('/routine/sessions');

const redirectTo = (location: string) =>
  new Response(null, { status: 303, headers: { Location: location, 'Cache-Control': 'private, no-store' } });
