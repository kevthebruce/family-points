-- Update 3: push notifications.
-- Replace every REPLACE_WITH_NOTIFY_SECRET with the NOTIFY_SECRET value before running.
-- The real version with the secret filled in is NOT stored here, because this repository is public.

create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;

-- Each phone that has said yes to notifications.
create table if not exists public.push_subscriptions (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
alter table public.push_subscriptions enable row level security;

drop policy if exists "own subscriptions" on public.push_subscriptions;
create policy "own subscriptions" on public.push_subscriptions
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

grant select, insert, update, delete on public.push_subscriptions to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- When something happens, tell the "notify" function.
create or replace function public.notify_push()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  perform net.http_post(
    url := 'https://pmrnfhjrrnholxxegrvb.supabase.co/functions/v1/notify',
    body := jsonb_build_object(
      'table', TG_TABLE_NAME,
      'op', TG_OP,
      'record', to_jsonb(NEW),
      'old', case when TG_OP = 'UPDATE' then to_jsonb(OLD) else null end
    ),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-notify-secret', 'REPLACE_WITH_NOTIFY_SECRET')
  );
  return NEW;
end;
$$;

drop trigger if exists notify_events on public.events;
create trigger notify_events after insert or update on public.events
  for each row execute function public.notify_push();

drop trigger if exists notify_cases on public.cases;
create trigger notify_cases after insert on public.cases
  for each row execute function public.notify_push();

drop trigger if exists notify_case_answers on public.case_answers;
create trigger notify_case_answers after insert on public.case_answers
  for each row execute function public.notify_push();

-- Every hour: Sunday 11am room reminder and "lockdown over" reminders.
select cron.schedule(
  'family-points-hourly',
  '0 * * * *',
  $cron$
  select net.http_post(
    url := 'https://pmrnfhjrrnholxxegrvb.supabase.co/functions/v1/notify',
    body := '{"action":"tick"}'::jsonb,
    headers := '{"Content-Type":"application/json","x-notify-secret":"REPLACE_WITH_NOTIFY_SECRET"}'::jsonb
  );
  $cron$
);

-- Send yourself a test notification (run separately after turning notifications on in the app):
-- select net.http_post(
--   url := 'https://pmrnfhjrrnholxxegrvb.supabase.co/functions/v1/notify',
--   body := jsonb_build_object('action', 'test', 'user_id', (select id from public.profiles where name = 'Dad')),
--   headers := '{"Content-Type":"application/json","x-notify-secret":"REPLACE_WITH_NOTIFY_SECRET"}'::jsonb
-- );
