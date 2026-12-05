# Portfolio - développement

Site Astro + Tailwind CSS v4 déployé sur Vercel : le portfolio (en français à la racine, en anglais sous `/en`) et la route `/routine` (station connectée en vue publique, planning et tâches Notion derrière un mot de passe).

## Commandes

```bash
npm install      # installer les dépendances (une seule fois)
npm run dev      # serveur local → http://localhost:4321
npm run build    # build de production → dossier dist/
npm run preview  # prévisualiser le build de production
npm run check    # vérification des types (TypeScript et composants Astro)
```

Astro 7 demande **Node 22.12 ou plus**, en local comme sur Vercel (réglage « Node.js Version » du projet).

> Node est géré par **fnm** sur cette machine. Si `node` n'est pas reconnu dans un
> nouveau terminal PowerShell, lance d'abord :
> `fnm env --use-on-cd | Out-String | Invoke-Expression; fnm use default`

## Structure

```
src/
  pages/index.astro             <- accueil (ESP32 en 3D)
  pages/routine/index.astro     <- /routine (rendue côté serveur) : tableau de bord ou vue visiteur
  pages/routine/login.ts, logout.ts <- connexion et déconnexion de /routine
  pages/en/routine.astro        <- /en/routine : vue visiteur en anglais
  components/routine/           <- Dashboard.astro (vue propriétaire), Visitor.astro (vue visiteur)
  lib/routine-auth.ts           <- mot de passe et cookie de session de /routine
  pages/api/routine-tasks.json.ts <- tâches Notion, réservées à la session
  data/schedule.ts, week-plan.ts <- planning-type
  lib/notion.ts                 <- lecture de la base Notion
  layouts/Base.astro, styles/global.css
```

## Déploiement

Déployé sur Vercel depuis la branche `main` (Astro détecté automatiquement, build `npm run build`, output `dist`).
La route `/routine` est rendue côté serveur et lit Notion : variables d'environnement à définir dans Vercel (voir `src/lib/notion.ts`).

Les variables côté serveur sont toutes déclarées dans `astro.config.mjs` (`env.schema`) et lues avec `import { … } from 'astro:env/server'` : Astro les lit à l'exécution (`.env` en local, variables du projet sur Vercel) au lieu de les recopier dans le build. Une nouvelle variable serveur doit y être ajoutée. Seules les variables `PUBLIC_…`, destinées au navigateur, restent lues avec `import.meta.env`.

## Accès privé à `/routine`

- **Sans session** : vue visiteur « Station connectée » (aussi sous `/en/routine`, en anglais), sans planning ni tâches. Le lien « Accès privé » ouvre le formulaire de mot de passe.
- **Avec session** : le tableau de bord (planning, tâches Notion), en `noindex`, avec les boutons « Sessions » et « Se déconnecter ».
- **Refus par défaut** (`src/middleware.ts`) : toute adresse sous `/routine/` (sauf `login` et `logout`), toute API sous `/api/routine` et `/api/station/command` exigent une session ; sans elle, les pages renvoient vers `/routine` et les API répondent `401`. Une nouvelle page privée se place donc sous `/routine/…` et une nouvelle API sous `/api/routine…` : elles sont protégées sans rien ajouter (chaque route garde quand même son propre contrôle, avec `await isOwner(cookies)`).
- En-têtes de sécurité sur toute la partie `/routine` et ses API : pas d'affichage dans un cadre d'un autre site, pas de Referer, formulaires envoyés seulement au site.
- Les réponses de `/routine` portent `Cache-Control: private, no-store` : Vercel ne doit jamais servir la vue propriétaire à un visiteur.

### Clés d'accès (`src/lib/routine-passkey.ts`)

- **Connexion sans mot de passe** : Face ID, Touch ID, Windows Hello ou le code de l'appareil (WebAuthn, bibliothèque SimpleWebAuthn). Clés « découvrables », vérification de l'utilisateur exigée ; même limite d'essais, mêmes alertes et même session que le mot de passe.
- **Ajout** depuis la page « Sécurité » (`/routine/sessions`), avec une session ouverte ; suppression au même endroit. Une alerte par email part à chaque ajout et suppression. Table `routine_passkeys` (clé publique seulement) ; défis à usage unique, valables 5 minutes (table `routine_challenges`).
- **Sur un autre ordinateur** : le bouton « Se connecter avec une clé d'accès » propose de scanner un QR code avec l'iPhone (Bluetooth activé sur l'ordinateur), puis Face ID ; ensuite, on peut ajouter une clé propre à cet ordinateur (Windows Hello, Touch ID) depuis la page « Sécurité ».
- **Désactiver le mot de passe** : supprimer `ROUTINE_PASSWORD` dans Vercel ; le champ disparaît et seules les clés ouvrent une session. En cas de perte de l'appareil, remettre la variable rétablit la connexion par mot de passe.
- Domaine des clés : celui de `site` (astro.config.mjs), `localhost` en dev. Une clé créée sur le site en ligne ne marche pas sur les adresses de prévisualisation de Vercel. `PASSKEY_RP_ID` et `PASSKEY_ORIGIN` ne servent qu'aux tests.

### Sessions (`src/lib/routine-auth.ts`)

- **Enregistrées dans la base** (la même que l'historique de la station, `STATION_DB_POSTGRES_URL`) : un jeton aléatoire de 256 bits dans le cookie, seule son empreinte SHA-256 en base, avec l'adresse IP, le navigateur et les dates. Tables `routine_sessions` et `routine_login_attempts`, créées par le serveur au premier usage (référence : `docs/sql/routine-auth.sql`), RLS activée sans règle.
- **Durée** : 30 jours au plus, et expiration après 7 jours sans visite.
- **Révocation** : la page « Sécurité » (`/routine/sessions`) liste les sessions ouvertes (appareil, IP, dates) ; chacune se révoque à part, ou toutes sauf la sienne. La déconnexion révoque aussi la session côté serveur : un cookie copié ne sert plus.
- **Limite d'essais** : 5 mots de passe faux en 15 minutes depuis une adresse, ou 20 en une heure toutes adresses confondues, bloquent la connexion (même avec le bon mot de passe) le temps que la fenêtre passe.
- **Alertes par email** (`src/lib/routine-alert.ts`, Resend) à chaque connexion et quand la limite est atteinte, envoyées à `CONTACT_TO` ; sans `RESEND_API_KEY` ou `CONTACT_TO`, rien n'est envoyé.
- **Base injoignable** : personne n'entre, le formulaire affiche « connexion indisponible ».
- Cookie `__Host-routine_session` en production (`HttpOnly`, `Secure`, `SameSite=Strict`) : arrivé depuis un lien d'un autre site, on voit la vue visiteur ; recharger la page suffit. Essais et sessions terminées sont effacés au bout de 30 jours.

| Variable | Rôle |
|----------|------|
| `ROUTINE_PASSWORD` | le mot de passe : long et aléatoire, tiré du gestionnaire de mots de passe. Facultatif : sans lui, seules les clés d'accès ouvrent une session. |
| `STATION_DB_POSTGRES_URL` | la base des sessions (voir « Historique de la station »). Sans elle, personne ne peut se connecter. |

`ROUTINE_SESSION_SECRET` ne sert plus : on peut la supprimer dans Vercel.

## Espace Pro de /routine (`/routine/pro`, pointage)

Les pages privées partagent une navigation (`src/components/routine/RoutineNav.astro`) : Aujourd'hui (`/routine`), Pro (`/routine/pro`), Sécurité (`/routine/sessions`).

La page Pro lit la feuille Google « Pointage Urbanloop » (`src/lib/pointage.ts`), alimentée par les automatisations Raccourcis de l'iPhone via un script Google (Apps Script) publié en application web. Le site appelle ce script avec `?lire=<clé de lecture>` : une clé distincte de celle des pointages (Réglages!B7), qui permet de lire mais pas de pointer. Le script renvoie en JSON les onglets Pointages, Par jour et Par semaine (`{ colonnes, lignes }`, valeurs affichées) et les paramètres (seuil, pause, heures par jour). La feuille reste seule à calculer travail, pause et écarts ; le site n'ajoute que la présence en cours et l'heure de départ pour faire la journée. Réponse gardée une minute en mémoire.

| Variable | Rôle |
|----------|------|
| `POINTAGE_URL` | l'adresse `/exec` du script Google |
| `POINTAGE_READ_KEY` | la clé de lecture (Réglages!B7) |

Sans elles, la page explique quoi configurer ; script injoignable ou clé refusée : message d'erreur, rien d'autre ne casse.

## Commandes de la station (`/api/station/command`)

Les boutons de la vue propriétaire (moteur, alarme, seuil de température) appellent `POST /api/station/command` avec la commande en JSON. La route refuse, avant de rien publier : sans session (401), d'une autre origine (403), autre chose que du JSON (415), plus de 1 Ko (413), commande non prévue ou hors bornes (400 ; liste dans `src/lib/station/commands.ts`). Sinon, elle publie en MQTT sur TLS avec l'utilisateur `web-command` (publication sur `routine/station/commands` seulement), attend l'accusé du broker et répond `202 { id }`. La réponse de la station arrive à la page par le topic `replies`, retrouvée par cet id.

Trois variables côté serveur, sans préfixe `PUBLIC_` (type « Sensitive » dans Vercel) :

| Variable | Rôle |
|----------|------|
| `STATION_MQTT_URL` | `mqtts://<adresse du broker>:8883` |
| `STATION_COMMAND_USERNAME` | `web-command` |
| `STATION_COMMAND_PASSWORD` | son mot de passe |

## Historique de la station (`/api/station/samples`, `/api/station/history`)

Toutes les 5 min, la station publie un échantillon sur `routine/station/samples` (l'utilisateur `station` doit avoir le droit d'y publier dans EMQX : sans lui, le broker jette l'échantillon sans erreur) ; une règle EMQX (action « HTTP Server ») l'envoie en `POST /api/station/samples`, avec `Authorization: Bearer <jeton>`. La route refuse : mauvais jeton (401), plus de 1 Ko (413), autre chose que du JSON (415), échantillon invalide (400 : exactement `time`, `temperature_c`, `light_pct` ; heure UTC ronde de 5 min, au plus 5 min dans le futur et 7 jours dans le passé ; température de -40 à 125 avec une décimale au plus ; lumière entière de 0 à 100). Sinon, elle l'enregistre dans la table `station_samples` (Supabase) et répond `204` ; un échantillon reçu deux fois n'est gardé qu'une fois. Base injoignable : `502`. Code : `src/lib/station/history.ts`.

| Variable | Rôle |
|----------|------|
| `STATION_INGEST_TOKEN` | le jeton secret qu'EMQX envoie (type « Sensitive » dans Vercel) |
| `STATION_DB_POSTGRES_URL` | l'adresse « poolée » de la base (port 6543, mode transaction), créée par l'intégration Supabase de Vercel ; en local, l'adresse « Transaction pooler » du tableau de bord Supabase. Les autres variables `STATION_DB_*` ne servent pas. |

Les graphes lisent `GET /api/station/history?range=24h|7d|30d|1y`, publique, sans session. Elle renvoie `{ range, bucket_s, since, points }` : les échantillons bruts sur 24 h (`bucket_s` 300), des moyennes par heure sur 7 et 30 jours (3600), par jour de l'heure de Paris sur un an (86400). Chaque point porte la moyenne, le minimum et le maximum de la température, la moyenne de la lumière et le nombre d'échantillons ; deux points plus espacés que `bucket_s` encadrent un trou. `since` est l'heure du tout premier échantillon (`null` si la table est vide). Réponse mise en cache 5 min par Vercel (`s-maxage=300, stale-while-revalidate=600`) ; tout autre paramètre que `range` est refusé (400), pour qu'une adresse inventée ne contourne pas le cache.

Les graphes sont dans la vue visiteur seulement (`src/components/routine/StationHistory.astro`, calculs testables à part dans `src/lib/station/chart.ts`) : SVG dessiné par le script à la largeur réelle, heures du fuseau du navigateur, courbe interrompue aux trous. La ligne du seuil vient des mesures en direct : le bandeau Station l'annonce par l'événement `station:threshold`.

Côté base, une connexion par instance de fonction et une requête à la fois (`max_pipeline: 0`) : sans ça, le pooler en mode transaction se bloquait dès que deux requêtes se chevauchaient, et toutes les suivantes attendaient sans fin. Garde-fou : sans réponse en 8 s, le client est abandonné et recréé à la requête suivante.

La page, elle, lit la station avec `web-viewer` (variables `PUBLIC_STATION_MQTT_URL`, `_USERNAME`, `_PASSWORD`, type « Config » : elles partent dans le navigateur, et cet utilisateur ne peut que lire).

Les formulaires POST (connexion, contact) passent la protection CSRF d'Astro grâce à `security.allowedDomains` dans `astro.config.mjs` : tout domaine réellement utilisé doit y figurer.
