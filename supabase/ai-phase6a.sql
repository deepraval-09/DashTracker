-- Phase 6A schema: run after Phase 5. Does not modify existing reminder rows.
begin;
create table if not exists public.dashtracker_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null check (char_length(endpoint) between 20 and 2048),
  p256dh text not null check (p256dh ~ '^[A-Za-z0-9_-]{87}$'),
  auth_key text not null check (auth_key ~ '^[A-Za-z0-9_-]{22}$'),
  created_at timestamptz not null default clock_timestamp(),
  unique(user_id,endpoint)
);
alter table public.dashtracker_push_subscriptions enable row level security;
revoke all on public.dashtracker_push_subscriptions from public,anon,authenticated;
grant select(id,user_id,endpoint,created_at),delete on public.dashtracker_push_subscriptions to authenticated;
drop policy if exists dt_push_select_own on public.dashtracker_push_subscriptions;
create policy dt_push_select_own on public.dashtracker_push_subscriptions for select to authenticated
  using (user_id=(select auth.uid()));
drop policy if exists dt_push_delete_own on public.dashtracker_push_subscriptions;
create policy dt_push_delete_own on public.dashtracker_push_subscriptions for delete to authenticated
  using (user_id=(select auth.uid()));

create table if not exists public.dashtracker_push_deliveries (
  reminder_id uuid not null references public.dashtracker_reminders(id) on delete cascade,
  subscription_id uuid not null references public.dashtracker_push_subscriptions(id) on delete cascade,
  state text not null check(state in ('sending','retry','sent','failed')),
  attempts integer not null check(attempts between 1 and 3),
  due_again timestamptz not null,
  lease uuid not null,
  primary key(reminder_id,subscription_id)
);
alter table public.dashtracker_push_deliveries enable row level security;
revoke all on public.dashtracker_push_deliveries from public,anon,authenticated;

-- No direct INSERT/UPDATE for clients. Serialize registrations per user (max five devices).
create or replace function public.dt_push_register(p_endpoint text,p_p256dh text,p_auth text)
returns boolean language plpgsql security definer set search_path='' as $$
declare caller uuid := auth.uid();
begin
  if caller is null or p_endpoint is null or p_p256dh is null or p_auth is null or
    char_length(p_endpoint) not between 20 and 2048 or p_endpoint not like 'https://%' or
    p_p256dh !~ '^[A-Za-z0-9_-]{87}$' or p_auth !~ '^[A-Za-z0-9_-]{22}$' then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('dt_push:'||caller::text,0));
  if exists(select 1 from public.dashtracker_push_subscriptions
    where user_id=caller and endpoint=p_endpoint) then
    update public.dashtracker_push_subscriptions set p256dh=p_p256dh,auth_key=p_auth
      where user_id=caller and endpoint=p_endpoint;
    return true;
  end if;
  if (select count(*) from public.dashtracker_push_subscriptions where user_id=caller)>=5 then return false; end if;
  insert into public.dashtracker_push_subscriptions(user_id,endpoint,p256dh,auth_key)
    values(caller,p_endpoint,p_p256dh,p_auth);
  return true;
end; $$;
revoke all on function public.dt_push_register(text,text,text) from public,anon,authenticated;
grant execute on function public.dt_push_register(text,text,text) to authenticated;

-- Only active reminders that became due after device opt-in, within the past hour.
-- Missing, retryable, and abandoned leases (up to three attempts) are eligible.
create or replace function public.dt_push_candidates(p_owner uuid)
returns table(reminder_id uuid,subscription_id uuid)
language sql stable security definer set search_path='' as $$
  select r.id,s.id
  from public.dashtracker_reminders r
  join public.dashtracker_push_subscriptions s on s.user_id=r.user_id
  left join public.dashtracker_push_deliveries d on d.reminder_id=r.id and d.subscription_id=s.id
  where r.user_id=p_owner and r.dismissed_at is null
    and r.remind_at<=now() and r.remind_at>now()-interval '1 hour'
    and r.remind_at>=s.created_at
    and (d.reminder_id is null or
      (d.state in ('sending','retry') and d.attempts<3 and d.due_again<=now()))
  order by r.remind_at,r.id,s.id;
$$;
revoke all on function public.dt_push_candidates(uuid) from public,anon,authenticated;

-- Claim max eight deliveries per invocation. Conflict check makes concurrent calls safe.
create or replace function public.dt_push_claim(p_owner uuid)
returns table(reminder_id uuid,subscription_id uuid,lease uuid,endpoint text,p256dh text,auth_key text)
language sql volatile security definer set search_path='' as $$
  with claimed as (
    insert into public.dashtracker_push_deliveries as d
      (reminder_id,subscription_id,state,attempts,due_again,lease)
    select c.reminder_id,c.subscription_id,'sending',1,now()+interval '3 minutes',gen_random_uuid()
      from public.dt_push_candidates(p_owner) c limit 8
    on conflict on constraint dashtracker_push_deliveries_pkey do update
      set state='sending',attempts=d.attempts+1,due_again=now()+interval '3 minutes',lease=gen_random_uuid()
      where d.state in ('sending','retry') and d.attempts<3 and d.due_again<=now()
    returning d.reminder_id,d.subscription_id,d.lease
  )
  select c.reminder_id,c.subscription_id,c.lease,s.endpoint,s.p256dh,s.auth_key
  from claimed c join public.dashtracker_push_subscriptions s on s.id=c.subscription_id
  join public.dashtracker_reminders r on r.id=c.reminder_id and r.user_id=s.user_id
  where s.user_id=p_owner and r.dismissed_at is null;
$$;
revoke all on function public.dt_push_claim(uuid) from public,anon,authenticated;
grant execute on function public.dt_push_claim(uuid) to service_role;

-- The lease prevents stale workers from changing newer attempts.
create or replace function public.dt_push_finish(p_reminder uuid,p_subscription uuid,p_lease uuid,p_outcome text)
returns boolean language plpgsql security definer set search_path='' as $$
declare updated integer;
begin
  if p_outcome is null or p_outcome not in ('sent','retry','failed','gone') then return false; end if;
  update public.dashtracker_push_deliveries d set
    state=case when p_outcome='sent' then 'sent' when p_outcome='retry' and d.attempts<3 then 'retry' else 'failed' end,
    due_again=clock_timestamp()+interval '2 minutes'
  where d.reminder_id=p_reminder and d.subscription_id=p_subscription and d.lease=p_lease and d.state='sending';
  get diagnostics updated=row_count;
  if updated=1 and p_outcome='gone' then
    delete from public.dashtracker_push_subscriptions where id=p_subscription;
  end if;
  return updated=1;
end; $$;
revoke all on function public.dt_push_finish(uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.dt_push_finish(uuid,uuid,uuid,text) to service_role;
commit;
