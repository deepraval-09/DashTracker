-- Phase 5A: private saved reminders and in-app inbox.
-- Run after phases 1–3, before deploying the updated files.
begin;
create table if not exists public.dashtracker_reminders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 200),
  remind_at timestamptz not null check (isfinite(remind_at)),
  created_at timestamptz not null default now(),
  dismissed_at timestamptz
);
create index if not exists dt_reminders_active_by_user
  on public.dashtracker_reminders(user_id,remind_at,id) where dismissed_at is null;
alter table public.dashtracker_reminders enable row level security;
drop policy if exists dt_reminder_owner_read on public.dashtracker_reminders;
create policy dt_reminder_owner_read on public.dashtracker_reminders for select
  to authenticated using (user_id = (select auth.uid()));
drop policy if exists dt_reminder_owner_create on public.dashtracker_reminders;
create policy dt_reminder_owner_create on public.dashtracker_reminders for insert
  to authenticated with check (user_id = (select auth.uid()) and remind_at > clock_timestamp() and dismissed_at is null);
drop policy if exists dt_reminder_owner_dismiss on public.dashtracker_reminders;
create policy dt_reminder_owner_dismiss on public.dashtracker_reminders for update
  to authenticated using (user_id = (select auth.uid()) and dismissed_at is null)
  with check (user_id = (select auth.uid()) and dismissed_at is not null);
revoke all on public.dashtracker_reminders from public, anon, authenticated;
grant select on public.dashtracker_reminders to authenticated;
grant insert(title,remind_at) on public.dashtracker_reminders to authenticated;
grant update(dismissed_at) on public.dashtracker_reminders to authenticated;

-- Phase 3's automatically named constraint; preserve existing allowed kinds.
alter table public.dashtracker_ai_actions drop constraint if exists dashtracker_ai_actions_kind_check;
alter table public.dashtracker_ai_actions add constraint dashtracker_ai_actions_kind_check
  check (kind in ('create_task','set_task_status','create_event','create_note','create_project','create_reminder'));

-- Retain all original Phase 3 actions and extend the transactional functions.
create or replace function public.dashtracker_commit_ai_turn_with_actions(
  p_conversation_id uuid,p_request_id uuid,p_expected_last_message bigint,
  p_user_content text,p_assistant_content text,p_actions jsonb
) returns boolean language plpgsql security definer set search_path = '' as $$
declare caller uuid := auth.uid(); item jsonb;
begin
  if caller is null or p_actions is null or jsonb_typeof(p_actions) <> 'array' then return false; end if;
  if jsonb_array_length(p_actions) > 4 then return false; end if;
  for item in select value from jsonb_array_elements(p_actions) loop
    if coalesce(item->>'kind','') not in ('create_task','set_task_status','create_event','create_note','create_project','create_reminder')
       or coalesce(jsonb_typeof(item->'payload'),'') <> 'object'
       or octet_length((item->'payload')::text)>20000 then return false; end if;
  end loop;
  if not public.dashtracker_commit_ai_turn(p_conversation_id,p_request_id,p_expected_last_message,p_user_content,p_assistant_content) then
    return false;
  end if;
  for item in select value from jsonb_array_elements(p_actions) loop
    insert into public.dashtracker_ai_actions(conversation_id,user_id,request_id,kind,payload)
      values(p_conversation_id,caller,p_request_id,item->>'kind',item->'payload');
  end loop;
  return true;
end; $$;
revoke all on function public.dashtracker_commit_ai_turn_with_actions(uuid,uuid,bigint,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.dashtracker_commit_ai_turn_with_actions(uuid,uuid,bigint,text,text,jsonb) to authenticated;

-- Explicit approval/rejection: a locked proposal can be resolved once.
-- All mutations use the authenticated caller, never a user ID from model output.
-- A thrown validation/insert error rolls back the entire transaction.
create or replace function public.dashtracker_resolve_ai_action(p_action_id uuid,p_approve boolean)
returns text language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := auth.uid();
  action public.dashtracker_ai_actions%rowtype;
  p jsonb;
  title_text text;
  affected integer;
  outcome text := 'applied';
begin
  if caller is null or p_approve is null then return 'not_found'; end if;
  select * into action from public.dashtracker_ai_actions where id=p_action_id and user_id=caller for update;
  if not found then return 'not_found'; end if;
  if action.status <> 'pending' then return action.status; end if;
  if not p_approve then outcome := 'rejected';
  elsif action.created_at < clock_timestamp()-interval '24 hours' then outcome := 'expired';
  else
    p := action.payload;
    title_text := btrim(coalesce(p->>'title',''));
    if char_length(title_text) not between 1 and (case when action.kind='set_task_status' then 500 else 200 end)
      then raise exception 'Invalid action title'; end if;
    case action.kind
      when 'create_task' then
        if coalesce(p->>'priority','') not in ('low','medium','high') or coalesce(p->>'category','') not in ('Personal','Study','Work','Health','Other') then raise exception 'Invalid task fields'; end if;
        insert into public.tasks(id,user_id,title,completed,priority,due_date,category,created_at)
          select r.id,r.user_id,r.title,r.completed,r.priority,r.due_date,r.category,r.created_at
          from jsonb_populate_record(null::public.tasks,jsonb_build_object('id',action.id,'user_id',caller,'title',title_text,'completed',false,'priority',p->>'priority','due_date',nullif(p->>'due_date',''),'category',p->>'category','created_at',clock_timestamp())) r;
      when 'set_task_status' then
        if coalesce(jsonb_typeof(p->'completed'),'') <> 'boolean' or coalesce(jsonb_typeof(p->'expected_completed'),'') <> 'boolean'
          or p->>'task_id' is null then raise exception 'Invalid task status fields'; end if;
        update public.tasks set completed=(p->>'completed')::boolean
          where id::text=p->>'task_id' and user_id=caller and title=p->>'title' and completed=(p->>'expected_completed')::boolean;
        get diagnostics affected = row_count;
        if affected <> 1 then outcome := 'conflict'; end if;
      when 'create_event' then
        if p->>'event_date' is null or char_length(coalesce(p->>'notes',''))>1500 then raise exception 'Invalid event fields'; end if;
        insert into public.calendar_events(id,user_id,title,event_date,event_time,notes,created_at)
          select r.id,r.user_id,r.title,r.event_date,r.event_time,r.notes,r.created_at
          from jsonb_populate_record(null::public.calendar_events,jsonb_build_object('id',action.id,'user_id',caller,'title',title_text,'event_date',(p->>'event_date')::date,'event_time',nullif(p->>'event_time',''),'notes',coalesce(p->>'notes',''),'created_at',clock_timestamp())) r;
      when 'create_note' then
        if char_length(btrim(coalesce(p->>'content',''))) not between 1 and 4000 then raise exception 'Invalid note content'; end if;
        insert into public.notes(id,user_id,title,content,pinned,created_at,updated_at)
          select r.id,r.user_id,r.title,r.content,r.pinned,r.created_at,r.updated_at
          from jsonb_populate_record(null::public.notes,jsonb_build_object('id',action.id,'user_id',caller,'title',title_text,'content',p->>'content','pinned',false,'created_at',clock_timestamp(),'updated_at',clock_timestamp())) r;
      when 'create_project' then
        if coalesce(p->>'status','') not in ('planned','active','on-hold','completed') or char_length(coalesce(p->>'description',''))>2000 then raise exception 'Invalid project fields'; end if;
        insert into public.projects(id,user_id,title,description,status,due_date,milestones,created_at,updated_at)
          select r.id,r.user_id,r.title,r.description,r.status,r.due_date,r.milestones,r.created_at,r.updated_at
          from jsonb_populate_record(null::public.projects,jsonb_build_object('id',action.id,'user_id',caller,'title',title_text,'description',coalesce(p->>'description',''),'status',p->>'status','due_date',nullif(p->>'due_date',''),'milestones','[]'::jsonb,'created_at',clock_timestamp(),'updated_at',clock_timestamp())) r;
      when 'create_reminder' then
        if coalesce(p->>'remind_at','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$' then
          raise exception 'Invalid reminder timestamp';
        end if;
        if (p->>'remind_at')::timestamptz <= clock_timestamp() then
          outcome := 'conflict';
        else
          insert into public.dashtracker_reminders(id,user_id,title,remind_at)
            values(action.id,caller,title_text,(p->>'remind_at')::timestamptz);
        end if;
      else raise exception 'Unknown action';
    end case;
  end if;
  update public.dashtracker_ai_actions set status=outcome,resolved_at=clock_timestamp() where id=action.id and user_id=caller;
  return outcome;
end; $$;
revoke all on function public.dashtracker_resolve_ai_action(uuid,boolean) from public,anon,authenticated;
grant execute on function public.dashtracker_resolve_ai_action(uuid,boolean) to authenticated;
commit;
