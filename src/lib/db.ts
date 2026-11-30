/* Base Postgres du site (Supabase, Francfort), côté serveur seulement : historique de la station
 * (lib/station/history.ts) et sessions de /routine (lib/routine-auth.ts).
 *
 * Connexion : STATION_DB_POSTGRES_URL, l'adresse « poolée » (port 6543, mode transaction), adaptée
 * aux fonctions Vercel ; dans ce mode, pas de requêtes préparées (`prepare: false`). */
import postgres from 'postgres';
import { STATION_DB_POSTGRES_URL } from 'astro:env/server';

let sql: postgres.Sql | null = null;

/** Le client Postgres, créé au premier appel et réutilisé tant que la fonction reste chaude ; null
 *  si l'adresse de la base manque. */
export function database(): postgres.Sql | null {
  const url = STATION_DB_POSTGRES_URL;
  if (!url) return null;
  if (!sql) {
    // On ne garde de l'adresse que l'hôte, le compte et la base : les paramètres ajoutés par
    // l'intégration Vercel (sslmode, supa…) ne sont pas tous compris par la bibliothèque, et le
    // chiffrement est imposé ci-dessous.
    const clean = new URL(url);
    clean.search = '';
    sql = postgres(clean.toString(), {
      prepare: false, // mode transaction du pooler
      ssl: 'require', // connexion chiffrée (le certificat du pooler Supabase n'est pas signé par une autorité publique)
      max: 1, // une seule connexion par instance de fonction
      // Une requête à la fois sur la connexion, sans envoyer la suivante avant la réponse : le pooler
      // en mode transaction perd le fil quand deux requêtes se chevauchent (deux visiteurs, ou un
      // échantillon qui arrive pendant une lecture), et toutes les suivantes restaient bloquées.
      // Option lue par la bibliothèque, mais absente de ses types
      // @ts-expect-error
      max_pipeline: 0,
      connect_timeout: 5,
      idle_timeout: 20,
    });
  }
  return sql;
}

const QUERY_TIMEOUT_MS = 8000;

/** Garde-fou : sans réponse de la base en 8 s, le client est abandonné (le prochain appel de
 *  database() en crée un neuf) plutôt que de bloquer les requêtes qui attendent derrière lui. */
export function guard<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      sql?.end({ timeout: 0 }).catch(() => {});
      sql = null;
      reject(new Error(`pas de réponse de la base en ${QUERY_TIMEOUT_MS / 1000} s`));
    }, QUERY_TIMEOUT_MS);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

