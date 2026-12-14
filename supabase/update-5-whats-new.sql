-- Update 5: "What's new". Mum or Dad write a short note about a new feature in the app,
-- everyone else gets a notification, and it shows at the top of their home screen until they tap "Got it".
-- Paste into Supabase > SQL Editor > New query, then Run. Safe to run more than once.
-- No secret needed: it reuses the notify_push() function from update 3.

create table if not exists public.announcements (
  id bigint generated always as identity primary key,
  family_id uuid not null default public.my_family_id() references public.families (id) on delete cascade,
  created_by uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 80),
  body text not null default '' check (char_length(body) <= 600),
  created_at timestamptz not null default now()
);
create index if not exists announcements_family_created on public.announcements (family_id, created_at desc);

alter table public.announcements enable row level security;

-- Everyone sees their own family's notes, and nobody else's.
drop policy if exists "family sees what's new" on public.announcements;
create policy "family sees what's new" on public.announcements
  for select to authenticated using (family_id = public.my_family_id());

-- Only Mum or Dad can write one, in their own name, for their own family.
drop policy if exists "parents write what's new" on public.announcements;
create policy "parents write what's new" on public.announcements
  for insert to authenticated
  with check (public.is_parent() and created_by = auth.uid() and family_id = public.my_family_id());

-- Mum or Dad can take one down (e.g. a typo).
drop policy if exists "parents remove what's new" on public.announcements;
create policy "parents remove what's new" on public.announcements
  for delete to authenticated
  using (public.is_parent() and family_id = public.my_family_id());

grant select, insert, delete on public.announcements to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- Notifications: the notify function reads the note and tells the rest of the family.
drop trigger if exists notify_announcements on public.announcements;
create trigger notify_announcements after insert on public.announcements
  for each row execute function public.notify_push();
grant select on public.announcements to service_role;
