/* Petits outils pour les API JSON de /routine : origine, corps borné, réponses sans cache. */
const SITE_ORIGIN = new URL(import.meta.env.SITE).origin;

/** La requête vient-elle du site ? (Le contrôle d'origine d'Astro ne couvre que les formulaires.) */
export const fromThisSite = (request: Request, url: URL) => {
  const origin = request.headers.get('origin');
  return origin === url.origin || origin === SITE_ORIGIN;
};

/** Corps JSON d'au plus `max` octets ; undefined s'il est absent, trop gros ou illisible. */
export async function readJson(request: Request, max = 16 * 1024): Promise<unknown> {
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') return undefined;
  if (Number(request.headers.get('content-length') ?? 0) > max) return undefined;
  const text = await request.text();
  if (new TextEncoder().encode(text).length > max) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' },
  });
