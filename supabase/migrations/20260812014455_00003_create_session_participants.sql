-- Create session_participants table
create table if not exists public.session_participants (
  id text primary key, -- token(10) from server
  session_code text not null references public.live_sessions(code) on delete cascade,
  user_id uuid references public.profiles(id) on delete set null,
  reconnect_token text not null,
  player_name text not null,
  character_id text,
  character_name text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined')),
  connected boolean not null default false,
  joined_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

-- Enable RLS
alter table public.session_participants enable row level security;

-- Participants can read their own record
create policy "Participant can read own record"
  on public.session_participants for select
  using (user_id = auth.uid() or reconnect_token = current_setting('app.reconnect_token', true));

-- Service role full access
create policy "Service role full access"
  on public.session_participants
  for all using (true) with check (true);

-- Indexes
create index if not exists idx_session_participants_session on public.session_participants(session_code);
create index if not exists idx_session_participants_reconnect on public.session_participants(reconnect_token);
create index if not exists idx_session_participants_user on public.session_participants(user_id);
