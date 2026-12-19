-- DashTracker Intelligence: per-account request budget. No existing tables are changed.
begin;

create table if not exists public.dashtracker_ai_usage (
  user_id uuid primary key references auth.users(id) on delete cascade,
  usage_day date not null,
  request_count integer not null check (request_count between 1 and 20),
  last_request_at timestamptz not null
);

alter table public.dashtracker_ai_usage enable row level security;
revoke all on table public.dashtracker_ai_usage from public, anon, authenticated;

-- Atomically allow a maximum of 20 attempts per UTC day and one every 8 seconds.
-- A failed provider request still consumes an attempt.
create or replace function public.dashtracker_claim_ai_request()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  request_time timestamptz := clock_timestamp();
  request_day date := (request_time at time zone 'UTC')::date;
  accepted integer;
begin
  if caller is null then
    return false;
  end if;

  insert into public.dashtracker_ai_usage as quota
    (user_id, usage_day, request_count, last_request_at)
  values (caller, request_day, 1, request_time)
  on conflict (user_id) do update
    set usage_day = excluded.usage_day,
        request_count = case when quota.usage_day < excluded.usage_day
          then 1 else quota.request_count + 1 end,
        last_request_at = excluded.last_request_at
    where quota.last_request_at <= excluded.last_request_at - interval '8 seconds'
      and (quota.usage_day < excluded.usage_day
        or (quota.usage_day = excluded.usage_day and quota.request_count < 20))
  returning request_count into accepted;

  return accepted is not null;
end;
$$;

revoke all on function public.dashtracker_claim_ai_request() from public, anon, authenticated;
grant execute on function public.dashtracker_claim_ai_request() to authenticated;
commit;
