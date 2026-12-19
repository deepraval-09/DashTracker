-- Phase 7A: live briefing and opt-in scheduled briefing reminders.
-- Requires the working Phase 5 and Phase 6A migrations and Vault owner ID.
begin;

-- Read-only, deterministic briefing. Runs with the signed-in user's RLS permissions.
create or replace function public.dt_daily_briefing(p_timezone text)
returns jsonb language plpgsql stable security invoker set search_path='' set datestyle='ISO, YMD' as $$
declare
  caller uuid := auth.uid();
  tz text := p_timezone;
  day_key date;
  today_text text;
  week_text text;
  result jsonb;
begin
  if caller is null then return null; end if;
  if tz is null or length(tz)>80 or not exists(select 1 from pg_catalog.pg_timezone_names where name=tz) then
    tz := 'Asia/Kolkata';
  end if;
  day_key := (now() at time zone tz)::date;
  today_text := to_char(day_key,'YYYY-MM-DD');
  week_text := to_char(day_key+7,'YYYY-MM-DD');

  select jsonb_build_object(
    'day',today_text,
    'pending',(select count(*) from public.tasks t where t.user_id=caller and t.completed=false),
    'overdue',(select count(*) from public.tasks t where t.user_id=caller and t.completed=false and nullif(t.due_date::text,'')<today_text),
    'due_today',(select count(*) from public.tasks t where t.user_id=caller and t.completed=false and t.due_date::text=today_text),
    'event_count',(select count(*) from public.calendar_events e where e.user_id=caller and e.event_date::text=today_text),
    'due_reminders',(select count(*) from public.dashtracker_reminders r where r.user_id=caller and r.dismissed_at is null and r.remind_at<=now()),
    'focus',coalesce((select jsonb_agg(to_jsonb(x)) from (
      select t.id,t.title,t.priority,nullif(t.due_date::text,'') as due_date
      from public.tasks t where t.user_id=caller and t.completed=false
      order by case when nullif(t.due_date::text,'')<today_text then 0
                    when t.due_date::text=today_text then 1
                    when t.priority::text='high' then 2 else 3 end,
               nullif(t.due_date::text,'') nulls last,
               case t.priority::text when 'high' then 0 when 'medium' then 1 else 2 end,
               t.created_at,t.id limit 3
      ) x),'[]'::jsonb),
    'events',coalesce((select jsonb_agg(to_jsonb(x)) from (
      select e.id,e.title,e.event_time::text as event_time
      from public.calendar_events e where e.user_id=caller and e.event_date::text=today_text
      order by nullif(e.event_time::text,'') nulls last,e.id limit 4
      ) x),'[]'::jsonb),
    'projects',coalesce((select jsonb_agg(to_jsonb(x)) from (
      select p.id,p.title,p.due_date::text as due_date
      from public.projects p where p.user_id=caller and p.status::text<>'completed'
        and nullif(p.due_date::text,'')<=week_text
      order by p.due_date::text,p.id limit 3
      ) x),'[]'::jsonb)
  ) into result;
  return result;
end; $$;
revoke all on function public.dt_daily_briefing(text) from public,anon,authenticated;
grant execute on function public.dt_daily_briefing(text) to authenticated;

create table if not exists public.dashtracker_briefing_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  enabled boolean not null default false,
  local_time text not null default '08:00' check(local_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  timezone text not null check(length(timezone) between 1 and 80),
  updated_at timestamptz not null default clock_timestamp()
);
alter table public.dashtracker_briefing_preferences enable row level security;
revoke all on table public.dashtracker_briefing_preferences from public,anon,authenticated;
grant select on table public.dashtracker_briefing_preferences to authenticated;
drop policy if exists dt_briefing_own_read on public.dashtracker_briefing_preferences;
create policy dt_briefing_own_read on public.dashtracker_briefing_preferences for select to authenticated
  using(user_id=(select auth.uid()));

-- Track generated reminder IDs separately so only automatic briefings can be cleared.
create table if not exists public.dashtracker_briefing_days (
  user_id uuid not null references auth.users(id) on delete cascade,
  briefing_day date not null,
  reminder_id uuid references public.dashtracker_reminders(id) on delete set null,
  primary key(user_id,briefing_day)
);
alter table public.dashtracker_briefing_days enable row level security;
revoke all on table public.dashtracker_briefing_days from public,anon,authenticated;

-- Only the existing configured owner may opt in. Others can read their own briefings.
create or replace function public.dt_briefing_set(p_enabled boolean,p_time text,p_timezone text)
returns boolean language plpgsql security definer set search_path='' as $$
declare caller uuid := auth.uid(); configured_owner text;
begin
  if caller is null or p_enabled is null or p_time is null or p_timezone is null
    or p_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or length(p_timezone)>80
    or not exists(select 1 from pg_catalog.pg_timezone_names where name=p_timezone) then return false; end if;
  select decrypted_secret into configured_owner from vault.decrypted_secrets where name='dashtracker_push_owner';
  if configured_owner is null or lower(configured_owner)<>caller::text then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('dt_briefing:'||caller::text,0));
  insert into public.dashtracker_briefing_preferences(user_id,enabled,local_time,timezone)
    values(caller,p_enabled,p_time,p_timezone)
  on conflict(user_id) do update set enabled=excluded.enabled,local_time=excluded.local_time,
    timezone=excluded.timezone,updated_at=clock_timestamp();
  if not p_enabled then
    update public.dashtracker_reminders r set dismissed_at=clock_timestamp()
    where r.user_id=caller and r.dismissed_at is null and exists(
      select 1 from public.dashtracker_briefing_days b where b.user_id=caller and b.reminder_id=r.id
    );
  end if;
  return true;
end; $$;
revoke all on function public.dt_briefing_set(boolean,text,text) from public,anon,authenticated;
grant execute on function public.dt_briefing_set(boolean,text,text) to authenticated;

-- Isolated scheduler; does not change Phase 6A push delivery or its credentials.
-- Generate at most one reminder per local day, within 60 minutes of the selected time.
-- The existing push worker sees the due reminder on its next tick.
create or replace function public.dt_briefing_tick()
returns void language plpgsql security definer set search_path='' as $$
declare
  owner_text text;
  owner_id uuid;
  prefs public.dashtracker_briefing_preferences%rowtype;
  local_day date;
  due_at timestamptz;
  current_at timestamptz;
  new_reminder uuid;
begin
  select decrypted_secret into owner_text from vault.decrypted_secrets where name='dashtracker_push_owner';
  if owner_text is null then return; end if;
  owner_id := owner_text::uuid;
  perform pg_advisory_xact_lock(hashtextextended('dt_briefing:'||owner_id::text,0));
  select * into prefs from public.dashtracker_briefing_preferences where user_id=owner_id and enabled=true;
  if not found then return; end if;
  current_at := clock_timestamp();
  local_day := (current_at at time zone prefs.timezone)::date;
  due_at := (local_day + prefs.local_time::time) at time zone prefs.timezone;
  -- No backfill before opt-in or more than an hour late.
  if due_at>current_at or due_at<prefs.updated_at or due_at<=current_at-interval '1 hour' then return; end if;
  if exists(select 1 from public.dashtracker_briefing_days where user_id=owner_id and briefing_day=local_day) then return; end if;

  -- Auto-close only prior briefing reminders, not the user's own reminders.
  update public.dashtracker_reminders r set dismissed_at=current_at
  where r.user_id=owner_id and r.dismissed_at is null and exists(
    select 1 from public.dashtracker_briefing_days b
    where b.user_id=owner_id and b.briefing_day<>local_day and b.reminder_id=r.id
  );
  insert into public.dashtracker_reminders(user_id,title,remind_at)
    values(owner_id,'Daily briefing — open Overview',due_at) returning id into new_reminder;
  insert into public.dashtracker_briefing_days(user_id,briefing_day,reminder_id)
    values(owner_id,local_day,new_reminder);
end; $$;
revoke all on function public.dt_briefing_tick() from public,anon,authenticated,service_role;

-- Opt-in is off by default, so registration alone never creates a reminder.
select cron.schedule('dashtracker-daily-briefing','* * * * *','select public.dt_briefing_tick();');
commit;
-- Pause this job only: select cron.unschedule('dashtracker-daily-briefing');
