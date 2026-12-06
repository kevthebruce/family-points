-- Family Points: database setup
-- Paste this whole file into Supabase > SQL Editor > New query, then click Run.

-- People in the family. Rows are created by the "link logins" snippet in the guide.
create table if not exists public.profiles (
  id uuid primary key references auth.users on delete cascade,
  name text not null,
  role text not null check (role in ('parent', 'child')),
  created_at timestamptz not null default now()
);

-- Everything that happens: points, shout-outs, chore photos, room photos, money, choices spent.
create table if not exists public.events (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('point', 'shoutout', 'chore', 'room', 'money', 'choice_spent')),
  child_id uuid not null references public.profiles (id) on delete cascade,
  created_by uuid not null default auth.uid() references public.profiles (id),
  note text,
  category text,
  photo_path text,
  amount numeric(7, 2) not null default 0,
  status text not null default 'done'
    check (status in ('pending', 'approved', 'rejected', 'passed', 'failed', 'done')),
  reviewed_by uuid references public.profiles (id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists events_child_created on public.events (child_id, created_at desc);

-- Helper: is the signed-in person Mum or Dad?
create or replace function public.is_parent()
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'parent');
$$;

alter table public.profiles enable row level security;
alter table public.events enable row level security;

-- Everyone in the family can see everyone (you chose open visibility).
drop policy if exists "family can read profiles" on public.profiles;
create policy "family can read profiles" on public.profiles
  for select to authenticated using (true);

drop policy if exists "family can read events" on public.events;
create policy "family can read events" on public.events
  for select to authenticated using (true);

-- Parents can add anything. Girls can only submit their own chore or room photo, as pending, with no money attached.
drop policy if exists "who can add events" on public.events;
create policy "who can add events" on public.events
  for insert to authenticated
  with check (
    public.is_parent()
    or (
      created_by = auth.uid()
      and child_id = auth.uid()
      and kind in ('chore', 'room')
      and status = 'pending'
      and amount = 0
      and reviewed_by is null
    )
  );

-- Only parents can approve, change or delete.
drop policy if exists "parents can update events" on public.events;
create policy "parents can update events" on public.events
  for update to authenticated using (public.is_parent()) with check (public.is_parent());

drop policy if exists "parents can delete events" on public.events;
create policy "parents can delete events" on public.events
  for delete to authenticated using (public.is_parent());

-- Private photo storage: only signed-in family members can see photos.
insert into storage.buckets (id, name, public)
values ('photos', 'photos', false)
on conflict (id) do nothing;

drop policy if exists "family can view photos" on storage.objects;
create policy "family can view photos" on storage.objects
  for select to authenticated using (bucket_id = 'photos');

drop policy if exists "family can upload photos" on storage.objects;
create policy "family can upload photos" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "parents can delete photos" on storage.objects;
create policy "parents can delete photos" on storage.objects
  for delete to authenticated using (bucket_id = 'photos' and public.is_parent());

-- Table access for signed-in users (newer Supabase projects don't grant this automatically).
grant usage on schema public to authenticated;
grant select on public.profiles to authenticated;
grant select, insert, update, delete on public.events to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on function public.is_parent() to authenticated;
