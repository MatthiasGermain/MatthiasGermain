/* Garde de la partie privée de /routine, refus par défaut : toute adresse listée ici exige une
 * session valide, sans compter sur chaque page ou API pour y penser (elles gardent leur propre
 * contrôle en plus). Les pages renvoient vers /routine, les API répondent 401.
 *
 * Publiques : /routine (vue visiteur, ou tableau de bord servi à la même adresse avec une session),
 * /en/routine, /routine/login, /routine/logout, /routine/passkey/*, et les API de la station appelées sans session
 * (/api/station/history pour les graphes, /api/station/samples par EMQX avec son jeton).
 *
 * En-têtes de sécurité sur toute la partie /routine (publique comprise) et ses API. */
import { defineMiddleware } from 'astro:middleware';
import { isOwner } from './lib/routine-auth';

// Connexion par clé d'accès : publique, puisqu'elle sert justement à ouvrir une session
const PUBLIC = new Set(['/routine', '/routine/login', '/routine/logout', '/routine/passkey/options', '/routine/passkey/verify']);
// Adresses sans la barre finale
const clean = (path: string) => (path.length > 1 ? path.replace(/\/+$/, '') : path);

/** Partie privée : sous /routine/ (hors pages publiques), et les API réservées au propriétaire. */
export const isPrivate = (path: string) =>
  (path.startsWith('/routine/') && !PUBLIC.has(path)) ||
  path.startsWith('/api/routine') ||
  path === '/api/station/command';

const touchesRoutine = (path: string) =>
  path === '/routine' || path.startsWith('/routine/') || path === '/en/routine' ||
  path.startsWith('/api/routine') || path.startsWith('/api/station/');

const SECURITY_HEADERS: Record<string, string> = {
  // Jamais affichée dans un cadre d'un autre site (clics détournés sur les boutons du tableau de bord)
  'Content-Security-Policy': "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  // L'adresse de la page n'est jamais transmise aux autres sites
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
};

export const onRequest = defineMiddleware(async (context, next) => {
  const path = clean(context.url.pathname);
  // Pages prérendues et reste du site : rien à faire
  if (context.isPrerendered || !touchesRoutine(path)) return next();

  if (isPrivate(path) && !(await isOwner(context.cookies))) {
    const denied = path.startsWith('/api/')
      ? new Response(JSON.stringify({ error: 'session' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' },
        })
      : new Response(null, { status: 303, headers: { Location: '/routine', 'Cache-Control': 'private, no-store' } });
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) denied.headers.set(name, value);
    return denied;
  }

  const response = await next();
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) response.headers.set(name, value);
  return response;
});
