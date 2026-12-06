-- Update 2: cancel instead of delete, plus "Who did this?"
-- Paste into Supabase > SQL Editor > New query, then Run. Safe to run more than once.

-- Allow points and other items to be marked "cancelled" (kept in the records, not counted).
alter table public.events drop constraint if exists events_status_check;
alter table public.events add constraint events_status_check
  check (status in ('pending', 'approved', 'rejected', 'passed', 'failed', 'done', 'cancelled'));

-- "Who did this?" cases: a photo sent to all the girls.
create table if not exists public.cases (
  id bigint generated always as identity primary key,
  note text,
  photo_path text,
  deadline timestamptz not null,
  status text not null default 'open' check (status in ('open', 'resolved')),
  resolution text,
  created_by uuid not null default auth.uid() references public.profiles (id),
  resolved_by uuid references public.profiles (id),
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);

-- Each girl's answer: "It was me" or "Not me". Only parents see other people's answers.
create table if not exists public.case_answers (
  id bigint generated always as identity primary key,
  case_id bigint not null references public.cases (id) on delete cascade,
  child_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  answer text not null check (answer in ('me', 'not_me')),
  created_at timestamptz not null default now(),
  unique (case_id, child_id)
);

alter table public.cases enable row level security;
alter table public.case_answers enable row level security;

drop policy if exists "family can read cases" on public.cases;
create policy "family can read cases" on public.cases
  for select to authenticated using (true);

drop policy if exists "parents manage cases" on public.cases;
create policy "parents manage cases" on public.cases
  for all to authenticated using (public.is_parent()) with check (public.is_parent());

drop policy if exists "parents see all answers, girls see their own" on public.case_answers;
create policy "parents see all answers, girls see their own" on public.case_answers
  for select to authenticated using (public.is_parent() or child_id = auth.uid());

drop policy if exists "girls answer open cases once" on public.case_answers;
create policy "girls answer open cases once" on public.case_answers
  for insert to authenticated
  with check (
    child_id = auth.uid()
    and not public.is_parent()
    and exists (select 1 from public.cases c where c.id = case_id and c.status = 'open' and c.deadline > now())
  );

drop policy if exists "parents tidy answers" on public.case_answers;
create policy "parents tidy answers" on public.case_answers
  for delete to authenticated using (public.is_parent());

grant select, insert, update, delete on public.cases to authenticated;
grant select, insert, update, delete on public.case_answers to authenticated;
grant usage, select on all sequences in schema public to authenticated;
