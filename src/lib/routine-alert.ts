/* Alertes de sécurité de /routine, par email (Resend, comme le formulaire de contact) : une connexion
 * réussie, ou la limite d'essais atteinte. Destinataire : CONTACT_TO. Sans RESEND_API_KEY ou sans
 * CONTACT_TO, rien n'est envoyé. Un envoi raté ne bloque jamais la connexion : il est seulement noté
 * dans les journaux. */
import { RESEND_API_KEY, CONTACT_TO, CONTACT_FROM } from 'astro:env/server';
import type { Client } from './routine-auth';

const FROM = CONTACT_FROM ?? 'Portfolio <onboarding@resend.dev>';
const TIMEOUT_MS = 3000;

const SUBJECTS = {
  login: 'Routine : nouvelle connexion',
  blocked: "Routine : trop d'essais de mot de passe",
};

const when = () =>
  new Intl.DateTimeFormat('fr-FR', { dateStyle: 'full', timeStyle: 'medium', timeZone: 'Europe/Paris' }).format(new Date());

export async function sendAlert(kind: keyof typeof SUBJECTS, client: Client) {
  if (!RESEND_API_KEY || !CONTACT_TO) return;
  const lines = [
    kind === 'login'
      ? "Une session vient de s'ouvrir sur /routine."
      : "La limite d'essais de mot de passe vient d'être atteinte : la connexion est bloquée pour un moment.",
    '',
    `Quand : ${when()}`,
    `Adresse IP : ${client.ip ?? 'inconnue'}`,
    `Navigateur : ${client.userAgent ?? 'inconnu'}`,
    '',
    kind === 'login'
      ? "Si ce n'est pas toi : ouvre /routine/sessions, révoque cette session et change ROUTINE_PASSWORD."
      : "Si ce n'est pas toi qui te trompais, quelqu'un essaie de deviner le mot de passe.",
  ];
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: FROM, to: [CONTACT_TO], subject: SUBJECTS[kind], text: lines.join('\n') }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) console.error('Routine : alerte non envoyée,', res.status);
  } catch (err) {
    console.error('Routine : alerte non envoyée,', err instanceof Error ? err.message : err);
  }
}
