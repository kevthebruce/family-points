-- Run this AFTER creating the five logins in Supabase > Authentication > Users.
-- Logins must be named dad@example.com, mum@example.com, and one per girl (e.g. totty@example.com).
-- Create them in age order (eldest first) so the app lists the girls in that order.

insert into public.profiles (id, name, role, created_at)
select
  id,
  initcap(split_part(email, '@', 1)),
  case when split_part(email, '@', 1) in ('dad', 'mum') then 'parent' else 'child' end,
  created_at
from auth.users
on conflict (id) do nothing;

-- If update 4 has already been run, put any new people into the family too:
-- update public.profiles set family_id = (select id from public.families order by created_at limit 1) where family_id is null;

-- Check the result:
select name, role from public.profiles order by created_at;
