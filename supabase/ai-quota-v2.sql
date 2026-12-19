-- Run ONCE after phase 5A. Existing conversation/workspace tables are untouched.
begin;
create table if not exists public.dashtracker_ai_reservations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  mode text not null check (mode in ('chat','web','legacy')),
  reserved_tokens integer not null check (reserved_tokens between 1 and 8000),
  claimed_at timestamptz not null default clock_timestamp()
);
create index if not exists dt_ai_reservations_user_time
  on public.dashtracker_ai_reservations(user_id,claimed_at);
alter table public.dashtracker_ai_reservations enable row level security;
revoke all on public.dashtracker_ai_reservations from public,anon,authenticated;

-- Copy prior attempts conservatively: old usage did not distinguish search or tokens.
-- A separate marker makes rerunning this migration safe.
create table if not exists public.dashtracker_ai_quota_migrations (
  name text primary key
);
alter table public.dashtracker_ai_quota_migrations enable row level security;
revoke all on public.dashtracker_ai_quota_migrations from public,anon,authenticated;
do $$ begin
  insert into public.dashtracker_ai_quota_migrations(name) values('quota-v2-legacy-import')
    on conflict do nothing;
  if found then
    insert into public.dashtracker_ai_reservations(user_id,mode,reserved_tokens,claimed_at)
      select u.user_id,'legacy',8000,u.last_request_at
      from public.dashtracker_ai_usage u
      cross join lateral generate_series(1,u.request_count)
      where u.last_request_at > clock_timestamp()-interval '24 hours';
  end if;
end $$;

-- Report app reservations, not provider-billed tokens. Rolling windows avoid
-- doubling the budget at midnight; daily quotas replenish as reservations age.
create or replace function public.dashtracker_ai_quota_status()
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  caller uuid := auth.uid(); t timestamptz := clock_timestamp();
  n integer; w integer; old integer; used integer; short_n integer; short_t integer;
  oldest timestamptz;
begin
  if caller is null then return null; end if;
  select count(*) filter(where mode='chat'),count(*) filter(where mode='web'),
    count(*) filter(where mode='legacy'),coalesce(sum(reserved_tokens),0),min(claimed_at)
    into n,w,old,used,oldest
    from public.dashtracker_ai_reservations
    where user_id=caller and claimed_at>t-interval '24 hours';
  select count(*),coalesce(sum(reserved_tokens),0) into short_n,short_t
    from public.dashtracker_ai_reservations where user_id=caller and claimed_at>t-interval '75 seconds';
  return jsonb_build_object('chat_remaining',greatest(0,40-n-old),
    'web_remaining',greatest(0,20-w-old),'tokens_remaining',greatest(0,160000-used),
    'minute_remaining',greatest(0,5-short_n),'minute_tokens_remaining',greatest(0,7000-short_t),
    'next_release_at',oldest+interval '24 hours');
end; $$;
revoke all on function public.dashtracker_ai_quota_status() from public,anon,authenticated;
grant execute on function public.dashtracker_ai_quota_status() to authenticated;

-- Atomic reservations, serialized per user. Keep failures/cancellations
-- charged conservatively. One reservation covers one Groq call and <=1 search.
create or replace function public.dashtracker_reserve_ai(p_mode text,p_tokens integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  caller uuid := auth.uid(); t timestamptz; s jsonb; why text;
begin
  if caller is null or p_mode is null or p_mode not in ('chat','web')
    or p_tokens is null or p_tokens not between 1 and 6500 then
    return jsonb_build_object('allowed',false,'reason','invalid');
  end if;
  perform pg_advisory_xact_lock(hashtextextended(caller::text,602014));
  t := clock_timestamp();
  -- Bounded retention protects storage quota.
  delete from public.dashtracker_ai_reservations where user_id=caller and claimed_at<=t-interval '24 hours';
  s := public.dashtracker_ai_quota_status();
  if (s->>'chat_remaining')::integer=0 and p_mode='chat' then why:='chat';
  elsif (s->>'web_remaining')::integer=0 and p_mode='web' then why:='web';
  elsif (s->>'tokens_remaining')::integer<p_tokens then why:='tokens';
  elsif (s->>'minute_remaining')::integer=0 or (s->>'minute_tokens_remaining')::integer<p_tokens then why:='minute';
  end if;
  if why is not null then return s||jsonb_build_object('allowed',false,'reason',why); end if;
  insert into public.dashtracker_ai_reservations(user_id,mode,reserved_tokens,claimed_at)
    values(caller,p_mode,p_tokens,t);
  return public.dashtracker_ai_quota_status()||jsonb_build_object('allowed',true);
end; $$;
revoke all on function public.dashtracker_reserve_ai(text,integer) from public,anon,authenticated;
grant execute on function public.dashtracker_reserve_ai(text,integer) to authenticated;

-- Prevent obsolete deployed clients bypassing the new protection.
-- Old clients will show their existing quota message until redeployed.
create or replace function public.dashtracker_claim_ai_request()
returns boolean language sql security definer set search_path='' as $$ select false $$;
commit;
