-- Update 5: personal touches (own colour, icon or photo) and a short note from Mum or Dad on photos.
-- Run update 4 first (this uses its families table and my_family_id() helper).
-- Paste into Supabase > SQL Editor > New query, then Run. Safe to run more than once. No secret needed.

/* ---------- 1. Personal themes: one row per person ---------- */

create table if not exists public.personal_themes (
  profile_id uuid primary key default auth.uid() references public.profiles (id) on delete cascade,
  family_id uuid not null default public.my_family_id() references public.families (id) on delete cascade,
  accent text check (accent is null or accent ~ '^[a-z]{1,20}$'),      -- a colour name from the app's list, e.g. 'teal'
  icon text check (icon is null or char_length(icon) <= 16),           -- one emoji from the app's list
  avatar text not null default 'initial' check (avatar in ('initial', 'icon', 'photo')),
  photo_path text,                                                     -- private bucket: <family>/<person>/avatar/<file>.jpg
  -- Date stamp on her photos. The time is always the real time the photo was sent; only the look is hers.
  stamp text not null default 'label' check (stamp in ('off', 'label', 'plain', 'film')),  -- colour label, white text, old-camera orange
  stamp_font text not null default 'system' check (stamp_font ~ '^[a-z]{1,20}$'),       -- a font name from the app's list
  stamp_format text not null default 'short' check (stamp_format in ('short', 'long', 'digits')),
  stamp_corner text not null default 'bottom_left' check (stamp_corner in ('bottom_left', 'bottom_right', 'top_left', 'top_right')),
  updated_at timestamptz not null default now()
);

drop trigger if exists personal_themes_touch on public.personal_themes;
create trigger personal_themes_touch before update on public.personal_themes
  for each row execute function public.touch_updated_at();

alter table public.personal_themes enable row level security;

-- Only your own family sees your colour and picture.
drop policy if exists "family sees themes" on public.personal_themes;
create policy "family sees themes" on public.personal_themes
  for select to authenticated using (family_id = public.my_family_id());

-- You can set your own theme. The photo must be one you uploaded into your own avatar folder.
drop policy if exists "set own theme" on public.personal_themes;
create policy "set own theme" on public.personal_themes
  for insert to authenticated
  with check (
    profile_id = auth.uid() and family_id = public.my_family_id()
    and (photo_path is null or photo_path like public.my_family_id()::text || '/' || auth.uid()::text || '/avatar/%')
  );

drop policy if exists "change own theme" on public.personal_themes;
create policy "change own theme" on public.personal_themes
  for update to authenticated
  using (profile_id = auth.uid() and family_id = public.my_family_id())
  with check (
    profile_id = auth.uid() and family_id = public.my_family_id()
    and (photo_path is null or photo_path like public.my_family_id()::text || '/' || auth.uid()::text || '/avatar/%')
  );

-- Mum or Dad can take a photo off (set it back to the initial), but can't put a different one on.
drop policy if exists "parents can reset a theme" on public.personal_themes;
create policy "parents can reset a theme" on public.personal_themes
  for update to authenticated
  using (family_id = public.my_family_id() and public.is_parent())
  with check (family_id = public.my_family_id() and public.is_parent() and photo_path is null);

drop policy if exists "remove own theme" on public.personal_themes;
create policy "remove own theme" on public.personal_themes
  for delete to authenticated using (profile_id = auth.uid());

grant select, insert, update, delete on public.personal_themes to authenticated;

/* ---------- 2. Profile photos in the private bucket ---------- */

-- Upload only into <your family>/<you>/avatar/. Viewing still needs a signed link (bucket stays private).
drop policy if exists "upload own avatar" on storage.objects;
create policy "upload own avatar" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'photos'
    and (storage.foldername(name))[1] = public.my_family_id()::text
    and (storage.foldername(name))[2] = auth.uid()::text
    and (storage.foldername(name))[3] = 'avatar'
  );

-- You can delete your own old profile photos, so replaced ones don't hang around.
drop policy if exists "delete own avatar" on storage.objects;
create policy "delete own avatar" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'photos'
    and (storage.foldername(name))[1] = public.my_family_id()::text
    and (storage.foldername(name))[2] = auth.uid()::text
    and (storage.foldername(name))[3] = 'avatar'
  );

/* ---------- 3. A short note from Mum or Dad when they check a photo ---------- */

alter table public.events add column if not exists review_note text
  check (review_note is null or char_length(review_note) <= 140);

-- Same rule as before for what the girls can add, plus: they can't write a "note from Mum or Dad" themselves.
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
      and review_note is null
    )
  );

/* ---------- 4. Access for the notify function ---------- */

grant select on public.personal_themes to service_role;
