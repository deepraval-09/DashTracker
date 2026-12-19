-- Run in Supabase SQL Editor AFTER successful deployment and Vercel env setup.
-- First create these three named secrets in Supabase Vault (Dashboard > Vault):
-- dashtracker_push_origin     https://YOUR-PRODUCTION-DOMAIN.vercel.app (no slash)
-- dashtracker_push_secret     same DASHTRACKER_PUSH_DISPATCH_SECRET as Vercel
-- dashtracker_push_owner      same UUID as DASHTRACKER_AI_USER_ID
-- Do NOT place real values in this file or Git.
begin;
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

-- Refuse to schedule if the request queue or decrypted Vault view is readable
-- by browser roles. Do not change permissions of shared extensions silently.
do $$
begin
  if has_table_privilege('anon','vault.decrypted_secrets','SELECT') or
     has_table_privilege('authenticated','vault.decrypted_secrets','SELECT') then
    raise exception 'Review Vault permissions before scheduling push';
  end if;

  if exists (
    select 1
    from pg_catalog.pg_roles
    where rolname in ('anon', 'authenticated')
      and rolcanlogin
  ) then
    raise exception 'Unexpected database login permissions';
  end if;
end $$;

create or replace function public.dt_push_tick()
returns void language plpgsql security definer set search_path='' as $$
declare origin text; secret text; owner_text text; owner_id uuid;
begin
  select decrypted_secret into origin from vault.decrypted_secrets where name='dashtracker_push_origin';
  select decrypted_secret into secret from vault.decrypted_secrets where name='dashtracker_push_secret';
  select decrypted_secret into owner_text from vault.decrypted_secrets where name='dashtracker_push_owner';
  if origin is null or origin !~ '^https://[a-zA-Z0-9.-]+$' or secret is null or length(secret)<32 or owner_text is null then
    raise exception 'Configure DashTracker push Vault secrets first';
  end if;
  owner_id := owner_text::uuid;
  -- Idle periods incur no Vercel calls. No reminder text is transmitted.
  if exists(select 1 from public.dt_push_candidates(owner_id) limit 1) then
    perform net.http_post(
      url:=origin||'/api/reminders/dispatch',
      headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||secret),
      body:='{}'::jsonb,
      timeout_milliseconds:=55000
    );
  end if;
end; $$;
revoke all on function public.dt_push_tick() from public,anon,authenticated,service_role;

-- Validate presence and format without printing secret values or dispatching.
do $$
begin
  if not exists(select 1 from vault.decrypted_secrets where name='dashtracker_push_origin' and decrypted_secret ~ '^https://[a-zA-Z0-9.-]+$')
    or not exists(select 1 from vault.decrypted_secrets where name='dashtracker_push_secret' and length(decrypted_secret)>=32)
    or not exists(select 1 from vault.decrypted_secrets where name='dashtracker_push_owner' and decrypted_secret ~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$') then
    raise exception 'Configure DashTracker push Vault secrets first';
  end if;
end $$;

-- Named jobs are updated if this is rerun by the same SQL Editor role.
select cron.schedule('dashtracker-push-reminders','* * * * *','select public.dt_push_tick();');
commit;
-- To pause: select cron.unschedule('dashtracker-push-reminders');
-- Status (does not show secrets): select jobid,jobname,schedule,active from cron.job where jobname='dashtracker-push-reminders';
