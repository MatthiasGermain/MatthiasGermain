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
  blocked: "Routine : trop d'essais de connexion",
  'passkey-added': "Routine : clé d'accès ajoutée",
  'passkey-removed': "Routine : clé d'accès supprimée",
};

const FIRST_LINES: Record<keyof typeof SUBJECTS, string> = {
  login: "Une session vient de s'ouvrir sur /routine.",
  blocked: "La limite d'essais de connexion vient d'être atteinte : la connexion est bloquée pour un moment.",
  'passkey-added': "Une clé d'accès vient d'être ajoutée sur /routine/sessions.",
  'passkey-removed': "Une clé d'accès vient d'être supprimée sur /routine/sessions.",
};

const when = () =>
  new Intl.DateTimeFormat('fr-FR', { dateStyle: 'full', timeStyle: 'medium', timeZone: 'Europe/Paris' }).format(new Date());

export async function sendAlert(kind: keyof typeof SUBJECTS, client: Client, detail?: string) {
  if (!RESEND_API_KEY || !CONTACT_TO) {
    // Visible dans les journaux de Vercel : une alerte qui ne part pas ne doit pas passer inaperçue
    console.warn(`Routine : alerte « ${SUBJECTS[kind]} » non envoyée, ${!RESEND_API_KEY ? 'RESEND_API_KEY' : 'CONTACT_TO'} manquante.`);
    return;
  }
  const lines = [
    FIRST_LINES[kind],
    '',
    ...(detail ? [`Détail : ${detail}`] : []),
    `Quand : ${when()}`,
    `Adresse IP : ${client.ip ?? 'inconnue'}`,
    `Navigateur : ${client.userAgent ?? 'inconnu'}`,
    '',
    kind === 'blocked'
      ? "Si ce n'est pas toi qui te trompais, quelqu'un essaie d'entrer."
      : "Si ce n'est pas toi : ouvre /routine/sessions, révoque les sessions et les clés inconnues, et change ROUTINE_PASSWORD si elle est définie.",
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
