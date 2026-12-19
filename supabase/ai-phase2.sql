-- Phase 2: private conversation history and explicitly approved personal memories.
-- Run after ai-phase1.sql. No existing dashboard or quota tables are modified.
begin;

create table if not exists public.dashtracker_ai_conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id,user_id)
);
create index if not exists dashtracker_ai_conversations_by_user
  on public.dashtracker_ai_conversations (user_id,updated_at desc,id);

create table if not exists public.dashtracker_ai_messages (
  id bigint generated always as identity primary key,
  conversation_id uuid not null,
  user_id uuid not null default auth.uid(),
  request_id uuid not null,
  role text not null check (role in ('user','assistant')),
  content text not null check (
    char_length(btrim(content)) between 1 and
      (case when role = 'user' then 2000 else 30000 end)
  ),
  created_at timestamptz not null default now(),
  foreign key (conversation_id,user_id) references public.dashtracker_ai_conversations(id,user_id) on delete cascade,
  unique (conversation_id,request_id,role)
);
create index if not exists dashtracker_ai_messages_by_chat
  on public.dashtracker_ai_messages (conversation_id,id desc);

create table if not exists public.dashtracker_ai_memories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  content text not null check (char_length(btrim(content)) between 1 and 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists dashtracker_ai_memories_by_user
  on public.dashtracker_ai_memories (user_id,updated_at desc,id);

alter table public.dashtracker_ai_conversations enable row level security;
alter table public.dashtracker_ai_messages enable row level security;
alter table public.dashtracker_ai_memories enable row level security;

drop policy if exists dt_ai_conversation_owner on public.dashtracker_ai_conversations;
create policy dt_ai_conversation_owner on public.dashtracker_ai_conversations
  for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists dt_ai_message_owner_read on public.dashtracker_ai_messages;
create policy dt_ai_message_owner_read on public.dashtracker_ai_messages
  for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists dt_ai_memory_owner on public.dashtracker_ai_memories;
create policy dt_ai_memory_owner on public.dashtracker_ai_memories
  for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

revoke all on table public.dashtracker_ai_conversations, public.dashtracker_ai_messages, public.dashtracker_ai_memories from public, anon, authenticated;
grant select, insert, update, delete on table public.dashtracker_ai_conversations, public.dashtracker_ai_memories to authenticated;
grant select on table public.dashtracker_ai_messages to authenticated;

-- Atomic successful turn. Only the authenticated owner of the conversation
-- can commit. Serializes concurrent writes and rejects stale context.
-- SECURITY DEFINER is needed because direct message inserts are not granted.
create or replace function public.dashtracker_commit_ai_turn(
  p_conversation_id uuid,
  p_request_id uuid,
  p_expected_last_message bigint,
  p_user_content text,
  p_assistant_content text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  latest bigint;
begin
  if caller is null or p_request_id is null or p_user_content is null or
      p_assistant_content is null or char_length(btrim(p_user_content)) not between 1 and 2000 or
      char_length(btrim(p_assistant_content)) not between 1 and 30000 then
    return false;
  end if;
  perform 1 from public.dashtracker_ai_conversations
    where id = p_conversation_id and user_id = caller for update;
  if not found then return false; end if;

  if exists (select 1 from public.dashtracker_ai_messages
    where conversation_id = p_conversation_id and user_id = caller and request_id = p_request_id) then
    return false;
  end if;

  select max(id) into latest from public.dashtracker_ai_messages
    where conversation_id = p_conversation_id and user_id = caller;
  if latest is distinct from p_expected_last_message then return false; end if;

  insert into public.dashtracker_ai_messages (conversation_id,user_id,request_id,role,content)
    values (p_conversation_id,caller,p_request_id,'user',btrim(p_user_content)),
           (p_conversation_id,caller,p_request_id,'assistant',btrim(p_assistant_content));
  update public.dashtracker_ai_conversations set updated_at = clock_timestamp()
    where id = p_conversation_id and user_id = caller;
  return true;
end;
$$;

revoke all on function public.dashtracker_commit_ai_turn(uuid,uuid,bigint,text,text) from public, anon, authenticated;
grant execute on function public.dashtracker_commit_ai_turn(uuid,uuid,bigint,text,text) to authenticated;

commit;
