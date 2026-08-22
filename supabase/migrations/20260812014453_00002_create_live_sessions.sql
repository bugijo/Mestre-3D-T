-- Create live_sessions table for online sessions
create table if not exists public.live_sessions (
  id text primary key, -- token(12) from server
  code text not null unique, -- 8-char short code
  master_token text not null,
  master_user_id uuid references public.profiles(id) on delete set null,
  campaign_id text not null default '',
  campaign_title text not null default 'Sessão',
  mode text not null default 'online' check (mode in ('online', 'in_person', 'hybrid')),
  status text not null default 'active' check (status in ('active', 'ended')),
  ruleset text not null default 'ordem-compatible',
  projection jsonb,
  stage jsonb,
  seq bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  ended_at timestamptz
);

-- Enable RLS
alter table public.live_sessions enable row level security;

-- Master can read own sessions
create policy "Master can read own sessions"
  on public.live_sessions for select
  using (master_user_id = auth.uid());

-- Master can create sessions
create policy "Master can insert sessions"
  on public.live_sessions for insert
  with check (master_user_id = auth.uid());

-- Master can update own sessions
create policy "Master can update own sessions"
  on public.live_sessions for update
  using (master_user_id = auth.uid());

-- Service role can do everything (server-side)
create policy "Service role full access"
  on public.live_sessions
  for all using (true) with check (true);

-- Indexes
create index if not exists idx_live_sessions_code on public.live_sessions(code);
create index if not exists idx_live_sessions_master on public.live_sessions(master_user_id);
create index if not exists idx_live_sessions_status on public.live_sessions(status);
