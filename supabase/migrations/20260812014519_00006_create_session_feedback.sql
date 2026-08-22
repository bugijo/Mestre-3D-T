-- Create session_feedback table
create table if not exists public.session_feedback (
  id uuid primary key default gen_random_uuid(),
  session_code text not null references public.live_sessions(code) on delete cascade,
  participant_id text not null references public.session_participants(id) on delete cascade,
  rating text not null check (rating in ('excellent', 'good', 'neutral', 'bad')),
  tags jsonb not null default '[]',
  comment text not null default '',
  created_at timestamptz not null default now()
);

-- Enable RLS
alter table public.session_feedback enable row level security;

-- Master can read feedback from own sessions
create policy "Master can read feedback from own sessions"
  on public.session_feedback for select
  using (
    exists (
      select 1 from public.live_sessions ls
      where ls.code = session_code
      and ls.master_user_id = auth.uid()
    )
  );

-- Participant can submit own feedback
create policy "Participant can insert own feedback"
  on public.session_feedback for insert
  with check (participant_id in (
    select id from public.session_participants
    where user_id = auth.uid()
  ));

-- Service role full access
create policy "Service role full access"
  on public.session_feedback
  for all using (true) with check (true);

create index if not exists idx_session_feedback_session on public.session_feedback(session_code);
