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
create table if not exists public.routine_passkeys (
  id text primary key,
  public_key bytea not null,
  counter bigint not null default 0,
  transports text[],
  name text,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create table if not exists public.routine_challenges (
  id uuid primary key default gen_random_uuid(),
  challenge text not null,
  kind text not null,
  created_at timestamptz not null default now()
);
alter table public.routine_sessions enable row level security;
alter table public.routine_login_attempts enable row level security;
alter table public.routine_passkeys enable row level security;
alter table public.routine_challenges enable row level security;
