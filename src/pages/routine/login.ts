export const prerender = false;

import type { APIRoute } from 'astro';
import { login } from '../../lib/routine-auth';

/**
 * Formulaire « Accès privé » de la vue visiteur : bon mot de passe → session et retour sur
 * /routine (vue propriétaire, en français) ; sinon retour sur la vue visiteur de la langue du
 * formulaire, avec un message : mot de passe faux, trop d'essais, ou service indisponible.
 */
export const POST: APIRoute = async ({ request, cookies, clientAddress }) => {
  const form = await request.formData().catch(() => null);
  const password = String(form?.get('password') ?? '');
  const back = form?.get('lang') === 'en' ? '/en/routine' : '/routine';

  const result = await login(password, cookies, { ip: clientAddress ?? null, userAgent: request.headers.get('user-agent') });
  if (result === 'ok') return redirectTo('/routine');
  const reason = { refused: 'refuse', blocked: 'bloque', unavailable: 'indisponible' }[result];
  return redirectTo(`${back}?acces=${reason}#acces-prive`);
};

// Visite directe de l'adresse : retour à la page
export const GET: APIRoute = () => redirectTo('/routine');

const redirectTo = (location: string) =>
  new Response(null, { status: 303, headers: { Location: location, 'Cache-Control': 'private, no-store' } });
