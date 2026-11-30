-- Tables de l'accès privé à /routine (lib/routine-auth.ts). Le serveur les crée lui-même au premier
-- usage ; ce fichier sert de référence, ou pour les créer à la main dans l'éditeur SQL de Supabase.
-- RLS activée sans règle : les clés Supabase n'y ont pas accès, seul le serveur du site.
create table if not exists public.routine_sessions (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  ip text,
  user_agent text
);
create table if not exists public.routine_login_attempts (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  ip text,
  ok boolean not null
);
create index if not exists routine_login_attempts_at on public.routine_login_attempts (at);
alter table public.routine_sessions enable row level security;
alter table public.routine_login_attempts enable row level security;
