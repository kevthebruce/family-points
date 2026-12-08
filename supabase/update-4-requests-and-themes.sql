-- Update 4: requests from the girls to Mum and Dad ("change my sheets", "buy me socks"),
-- with optional photos, plus (further down) personal themes for each girl.
-- Paste into Supabase > SQL Editor > New query, then Run. Safe to run more than once.
-- No secret needed: it reuses the notify_push() function from update 3.

/* ---------- 1. Families (first step towards more than one family) ---------- */

-- One row per family. Today there's just ours. "settings" will hold per-family rules later
-- (for now it can hold the list of quick request buttons; the app has defaults if it's empty).
create table if not exists public.families (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

insert into public.families (name)
select 'Our family' where not exists (select 1 from public.families);

-- Everyone belongs to a family. Existing people join the only family there is.
alter table public.profiles add column if not exists family_id uuid references public.families (id);
update public.profiles set family_id = (select id from public.families order by created_at limit 1)
where family_id is null;

-- Helper: which family is the signed-in person in?
create or replace function public.my_family_id()
returns uuid
language sql
security definer
set search_path = public
stable
as $$
  select family_id from public.profiles where id = auth.uid();
$$;
grant execute on function public.my_family_id() to authenticated;

alter table public.families enable row level security;
drop policy if exists "see your own family" on public.families;
create policy "see your own family" on public.families
  for select to authenticated using (id = public.my_family_id());
drop policy if exists "parents edit their family" on public.families;
create policy "parents edit their family" on public.families
  for update to authenticated
  using (id = public.my_family_id() and public.is_parent())
  with check (id = public.my_family_id() and public.is_parent());
grant select, update on public.families to authenticated;

/* ---------- 2. Requests ---------- */

create table if not exists public.requests (
  id bigint generated always as identity primary key,
  family_id uuid not null default public.my_family_id() references public.families (id) on delete cascade,
  child_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  kind text,                       -- which button, e.g. 'sheets', 'talk' (the app's request list)
  item text not null,              -- the button's wording, e.g. "Change my bed sheets"
  emoji text,
  note text,                       -- her extra words, e.g. "school socks, size 4"
  photo_path text,                 -- optional photo (caption drawn on it), in the private request-photos bucket
  urgency text not null default 'soon' check (urgency in ('today', 'soon', 'no_rush')),
  status text not null default 'open' check (status in ('open', 'on_it', 'done', 'declined', 'cancelled')),
  reply text,                      -- Mum or Dad's message back
  handled_by uuid references public.profiles (id),
  to_parent uuid references public.profiles (id),  -- if she picked one parent (e.g. "talk to Mum"); empty = either
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.requests add column if not exists to_parent uuid references public.profiles (id);
alter table public.requests add column if not exists photo_path text;
alter table public.requests add column if not exists kind text;

create index if not exists requests_family_status on public.requests (family_id, status, created_at desc);

create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  NEW.updated_at := now();
  return NEW;
end;
$$;

drop trigger if exists requests_touch on public.requests;
create trigger requests_touch before update on public.requests
  for each row execute function public.touch_updated_at();

alter table public.requests enable row level security;

-- Parents see requests in their family, except ones a girl addressed only to the other parent.
-- Each girl sees only her own.
drop policy if exists "parents see family requests, girls see their own" on public.requests;
create policy "parents see family requests, girls see their own" on public.requests
  for select to authenticated
  using (
    family_id = public.my_family_id()
    and (
      child_id = auth.uid()
      or (public.is_parent() and (to_parent is null or to_parent = auth.uid()))
    )
  );

-- Girls send requests for themselves only, starting as "open" with no reply.
drop policy if exists "girls send their own requests" on public.requests;
create policy "girls send their own requests" on public.requests
  for insert to authenticated
  with check (
    not public.is_parent()
    and child_id = auth.uid()
    and family_id = public.my_family_id()
    and status = 'open'
    and reply is null
    and handled_by is null
    and char_length(coalesce(note, '')) <= 200
    and (photo_path is null or photo_path like public.my_family_id()::text || '/' || auth.uid()::text || '/%')
    and (to_parent is null or exists (
      select 1 from public.profiles p
      where p.id = to_parent and p.role = 'parent' and p.family_id = public.my_family_id()
    ))
  );

-- Parents answer, mark done, or tidy up, within their own family (and only requests meant for them).
drop policy if exists "parents answer requests" on public.requests;
create policy "parents answer requests" on public.requests
  for update to authenticated
  using (family_id = public.my_family_id() and public.is_parent() and (to_parent is null or to_parent = auth.uid()))
  with check (family_id = public.my_family_id() and public.is_parent() and (to_parent is null or to_parent = auth.uid()));

drop policy if exists "parents delete requests" on public.requests;
create policy "parents delete requests" on public.requests
  for delete to authenticated
  using (family_id = public.my_family_id() and public.is_parent() and (to_parent is null or to_parent = auth.uid()));

-- Girls can't edit requests directly. They get one safe action instead:
-- "Cancel" her own request while nobody has picked it up yet.
create or replace function public.cancel_my_request(request_id bigint)
returns void
language sql
security definer
set search_path = public
as $$
  update public.requests set status = 'cancelled'
  where id = request_id and child_id = auth.uid() and status = 'open';
$$;

revoke execute on function public.cancel_my_request(bigint) from public, anon;
grant execute on function public.cancel_my_request(bigint) to authenticated;

grant select, insert, update, delete on public.requests to authenticated;
grant usage, select on all sequences in schema public to authenticated;

/* ---------- 3. Request photos (private) ---------- */

-- A separate private bucket. Files are stored as <family>/<girl>/<file>.jpg.
insert into storage.buckets (id, name, public)
values ('request-photos', 'request-photos', false)
on conflict (id) do nothing;

-- A girl can upload only into her own folder.
drop policy if exists "girls upload request photos" on storage.objects;
create policy "girls upload request photos" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'request-photos'
    and (storage.foldername(name))[1] = public.my_family_id()::text
    and (storage.foldername(name))[2] = auth.uid()::text
  );

-- You can view a request photo if it's yours, or if you can see the request it belongs to
-- (so a sister can't, and a parent can't see a "talk to Mum" photo meant for the other parent).
drop policy if exists "view request photos" on storage.objects;
create policy "view request photos" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'request-photos'
    and (
      ((storage.foldername(name))[1] = public.my_family_id()::text and (storage.foldername(name))[2] = auth.uid()::text)
      or exists (select 1 from public.requests r where r.photo_path = storage.objects.name)
    )
  );

-- A girl can delete a photo in her own folder (the app does this if sending fails).
drop policy if exists "girls delete own request photos" on storage.objects;
create policy "girls delete own request photos" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'request-photos'
    and (storage.foldername(name))[1] = public.my_family_id()::text
    and (storage.foldername(name))[2] = auth.uid()::text
  );

/* ---------- 4. Notifications ---------- */

drop trigger if exists notify_requests on public.requests;
create trigger notify_requests after insert or update on public.requests
  for each row execute function public.notify_push();

-- The notify function reads these with its admin key. Newer Supabase projects don't grant
-- this automatically. The first lines repeat the grants added by hand on 6 December,
-- so a fresh database built from these files works too.
grant usage on schema public to service_role;
grant select on public.profiles, public.events, public.cases, public.case_answers to service_role;
grant select, delete on public.push_subscriptions to service_role;
grant select on public.families to service_role;
grant select, delete on public.requests to service_role;

/* ---------- 5. Tidy up ---------- */

-- Finished requests, and their photos, are deleted after 90 days. The notify function does
-- this in its hourly run at 3am (it can delete the photo files, which plain SQL can't).

-- Check it worked (should show one family and everyone in it):
select f.name as family, p.name, p.role from public.profiles p join public.families f on f.id = p.family_id order by p.created_at;
