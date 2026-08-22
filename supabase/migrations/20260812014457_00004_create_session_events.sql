-- Create session_events table
create table if not exists public.session_events (
  id text primary key, -- token(10) from server
  session_code text not null references public.live_sessions(code) on delete cascade,
  action_id text not null,
  seq bigint not null,
  kind text not null,
  payload jsonb not null default '{}',
  audience jsonb not null default '{"kind": "all"}',
  actor jsonb not null,
  created_at timestamptz not null default now()
);

-- Enable RLS
alter table public.session_events enable row level security;

-- Master can read all events from own sessions
create policy "Master can read events from own sessions"
  on public.session_events for select
  using (
    exists (
      select 1 from public.live_sessions ls
      where ls.code = session_code
      and ls.master_user_id = auth.uid()
    )
  );

-- Participants can read events relevant to them
create policy "Participant can read relevant events"
  on public.session_events for select
  using (
    audience ->> 'kind' = 'all'
    or (
      audience ->> 'kind' = 'participants'
      and audience ? 'participantIds'
    )
  );

-- Service role full access
create policy "Service role full access"
  on public.session_events
  for all using (true) with check (true);

-- Indexes
create index if not exists idx_session_events_session on public.session_events(session_code);
create index if not exists idx_session_events_action on public.session_events(action_id);
create index if not exists idx_session_events_seq on public.session_events(session_code, seq);
