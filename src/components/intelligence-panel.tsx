"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowRight, Sparkles, Plus, X, ShieldCheck, MessageCircle, BookOpen, Target, Brain, Trash2, Pencil, RefreshCw, ChevronUp, Copy, CheckCircle2, ListTodo, Globe, History, SlidersHorizontal, Info } from "lucide-react";
import { createClient } from "@/lib/supabase/client";

type Message = { id: string; role: "user" | "assistant"; content: string; sequence?: number };
type Conversation = { id: string; title: string; updated_at: string };
type Memory = { id: string; content: string; updated_at: string };
type Client = ReturnType<typeof createClient>;
type Action = { id: string; kind: string; payload: Record<string, string | boolean | null>; status: string; created_at: string };
const actionNames: Record<string,string> = {
  create_task:"Create task",set_task_status:"Change task status",create_event:"Create calendar event",
  create_note:"Create note",create_project:"Create project",create_reminder:"Create reminder",
};
const PAGE_SIZE = 50;
type Quota = { chat_remaining:number; web_remaining:number; tokens_remaining:number; next_release_at:string|null };
type StreamEvent = { type: "delta"; text: string } | { type: "done"; truncated?: boolean } | { type: "error"; message: string };

const starters = [
  { icon: BookOpen, text: "Help me plan my research work." },
  { icon: Target, text: "Help me prioritize my goals this week." },
  { icon: MessageCircle, text: "Help me organize everything on my mind." },
];

async function readChats(client: Client, limit = PAGE_SIZE) {
  const { data, error } = await client.from("dashtracker_ai_conversations")
    .select("id,title,updated_at").order("updated_at", { ascending: false }).order("id", { ascending: false }).limit(limit + 1);
  if (error) throw error;
  return { chats: (data ?? []).slice(0, limit) as Conversation[], hasMore: (data ?? []).length > limit };
}

async function readMessages(client: Client, conversationId: string, before?: number) {
  let query = client.from("dashtracker_ai_messages").select("id,role,content")
    .eq("conversation_id", conversationId).order("id", { ascending: false }).limit(PAGE_SIZE + 1);
  if (before !== undefined) query = query.lt("id", before);
  const [{ data, error }, actionResult] = await Promise.all([
    query,
    client.from("dashtracker_ai_actions").select("id,kind,payload,status,created_at")
      .eq("conversation_id",conversationId).order("created_at",{ascending:false}).limit(100),
  ]);
  if (error || actionResult.error) throw error ?? actionResult.error;
  const rows = (data ?? []) as { id: number; role: Message["role"]; content: string }[];
  return {
    messages: rows.slice(0, PAGE_SIZE).reverse().map(row => ({ id: String(row.id), sequence: row.id, role: row.role, content: row.content })),
    hasMore: rows.length > PAGE_SIZE,
    actions: (actionResult.data ?? []) as Action[],
  };
}

async function readMemories(client: Client) {
  const { data, error } = await client.from("dashtracker_ai_memories")
    .select("id,content,updated_at").order("updated_at", { ascending: false }).limit(100);
  if (error) throw error;
  return (data ?? []) as Memory[];
}

// Local, deterministic hints: never silently save a personal fact.
function suggestMemory(text: string) {
  const clean = text.trim();
  if (!clean || clean.length > 500) return "";
  const explicit = clean.match(/^remember(?: this| that)?[:\s]+([\s\S]+)/i);
  if (explicit?.[1]?.trim()) return explicit[1].trim();
  if (/^(my (name|goal|research|project|preference) is|i prefer|i am studying|i'm studying|i am pursuing|i'm pursuing)\b/i.test(clean)) return clean;
  return "";
}

function inlineText(text: string) {
  return text.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\))/g).map((part,index) => {
    const link = part.match(/^\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)$/);
    if (link) {
      try {
        const url = new URL(link[2]);
        if (["https:", "http:"].includes(url.protocol) && !url.username && !url.password) {
          return <a key={index} href={url.href} target="_blank" rel="noopener noreferrer" className="font-medium text-[var(--accent)] underline underline-offset-2 [overflow-wrap:anywhere]">{link[1]} <span className="text-xs text-neutral-400">({url.hostname})</span></a>;
        }
      } catch { /* Malformed URLs remain plain text. */ }
    }
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) return <strong key={index} className="font-semibold text-white">{part.slice(2,-2)}</strong>;
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) return <code key={index} className="rounded bg-white/10 px-1 py-0.5 text-[0.95em]">{part.slice(1,-1)}</code>;
    return part;
  });
}
function tableCells(line: string) {
  const clean = line.trim();
  if (!clean.includes("|")) return [];
  return clean.replace(/^\|/,"").replace(/\|$/,"").split("|").map(value=>value.trim());
}
function formatLines(block: string) {
  const lines = block.split("\n");
  const nodes: ReactNode[] = [];
  for (let i=0;i<lines.length;i++) {
    const line=lines[i];
    const headers=tableCells(line);
    const separator=tableCells(lines[i+1]??"");
    if(headers.length>1 && separator.length===headers.length && separator.every(cell=>/^:?-{3,}:?$/.test(cell))) {
      const key=i;
      const rows:string[][]=[];
      i++;
      while(i+1<lines.length) {
        const cells=tableCells(lines[i+1]);
        if(cells.length!==headers.length) break;
        rows.push(cells);
        i++;
      }
      // Internal task identifiers are useful for tools, not the human-facing table.
      const columns=headers.map((_,index)=>index).filter(index=>!/^task\s+id$/i.test(headers[index].replace(/\*\*/g,"").trim()));
      nodes.push(<div key={key} className="my-2 max-w-full overflow-x-auto rounded-xl border border-white/10"><table className="w-full min-w-max border-collapse text-left text-xs leading-5">
        <thead className="bg-white/5 text-neutral-200"><tr>{columns.map(index=><th key={index} scope="col" className="border-b border-white/10 px-3 py-2 font-semibold">{inlineText(headers[index])}</th>)}</tr></thead>
        <tbody>{rows.map((row,rowIndex)=><tr key={rowIndex} className="border-b border-white/5 last:border-0">{columns.map(index=><td key={index} className="max-w-64 whitespace-normal px-3 py-2 align-top [overflow-wrap:anywhere]">{inlineText(row[index])}</td>)}</tr>)}</tbody>
      </table></div>);
      continue;
    }
    const heading=line.match(/^#{1,6}\s+(.+)/);
    const bullet=line.match(/^\s*[-*]\s+(.+)/);
    const numbered=line.match(/^\s*(\d+[.)])\s+(.+)/);
    if(heading) nodes.push(<p key={i} className="mt-2 font-semibold text-white">{inlineText(heading[1])}</p>);
    else if(bullet || numbered) nodes.push(<div key={i} className="flex gap-2"><span aria-hidden="true" className="shrink-0 text-neutral-400">{numbered?numbered[1]:"•"}</span><span className="min-w-0 [overflow-wrap:anywhere]">{inlineText(numbered?numbered[2]:bullet![1])}</span></div>);
    else nodes.push(<p key={i} className="min-h-2 whitespace-pre-wrap [overflow-wrap:anywhere]">{inlineText(line)}</p>);
  }
  return nodes;
}
function FormattedReply({ content }: {content:string}) {
  return <div className="min-w-0 space-y-1.5">{content.split(/(```[\s\S]*?(?:```|$))/g).map((block,index)=>{
    if (block.startsWith("```")) {
      const code = block.replace(/^```[^\n]*\n?/,"").replace(/```$/,"");
      return <pre key={index} className="overflow-x-auto rounded-xl border border-white/10 bg-[var(--dt-field)] p-3 text-xs leading-5"><code>{code}</code></pre>;
    }
    return <div key={index} className="min-w-0 space-y-1">{formatLines(block)}</div>;
  })}</div>;
}
function ActionCard({action,locked,onResolve}:{action:Action;locked:boolean;onResolve:(id:string,approve:boolean)=>void}) {
  const p=action.payload;
  const fields = Object.entries(p).filter(([key,value])=>!["title","task_id","expected_completed"].includes(key) && value!==null && value!=="");
  const status = action.status==="applied"?"Saved":action.status==="rejected"?"Rejected":action.status==="expired"?"Expired":action.status==="conflict"?"Outdated — request again":"Awaiting approval";
  return <div className="space-y-2 rounded-2xl border border-white/10 bg-[var(--dt-field)] p-4">
    <div className="flex items-center justify-between gap-3"><p className="text-xs font-semibold text-[var(--accent)]">{actionNames[action.kind]??"Workspace action"}</p><span className={`flex items-center gap-1 text-xs ${action.status==="applied"?"text-emerald-400":"text-neutral-400"}`}>{action.status==="applied" && <CheckCircle2 size={14}/>} {status}</span></div>
    <p className="break-words text-sm font-semibold text-white [overflow-wrap:anywhere]">{p.title as string}</p>
    {fields.length>0 && <dl className="max-h-52 space-y-2 overflow-y-auto text-xs leading-5 text-neutral-300">{fields.map(([key,value])=>
      <div key={key}><dt className="font-semibold capitalize text-neutral-400">{key==="remind_at"?"Reminder time":key.replace(/_/g," ")}</dt><dd className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{key==="remind_at" && typeof value==="string" ? new Date(value).toLocaleString() : typeof value==="boolean"?(value?"Yes":"No"):value}</dd></div>
    )}</dl>}
    {action.status==="pending" && <div className="flex flex-wrap gap-2">
      <button type="button" disabled={locked} onClick={()=>onResolve(action.id,true)} className="flex min-h-11 items-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--dt-on-accent)] disabled:opacity-40"><CheckCircle2 size={16}/>Approve</button>
      <button type="button" disabled={locked} onClick={()=>onResolve(action.id,false)} className="min-h-11 rounded-xl border border-white/10 px-4 text-xs text-neutral-200 disabled:opacity-40">Reject</button>
    </div>}
  </div>;
}

export default function IntelligencePanel({ active, onWorkspaceChanged }: { active: boolean; onWorkspaceChanged: () => Promise<boolean> }) {
  const [supabase] = useState(() => createClient());
  const [messages, setMessages] = useState<Message[]>([]);
  const [actions, setActions] = useState<Action[]>([]);
  const [workspaceEnabled, setWorkspaceEnabled] = useState(false);
  const [webSearch, setWebSearch] = useState(false);
  const [showResolved, setShowResolved] = useState(false);
  const [chats, setChats] = useState<Conversation[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [chatLimit, setChatLimit] = useState(PAGE_SIZE);
  const [moreChats, setMoreChats] = useState(false);
  const [olderMessages, setOlderMessages] = useState(false);
  const [memories, setMemories] = useState<Memory[]>([]);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [memoryDraft, setMemoryDraft] = useState("");
  const [editingMemory, setEditingMemory] = useState<string | null>(null);
  const [suggestion, setSuggestion] = useState("");
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [ready, setReady] = useState(false);
  const [notice, setNotice] = useState("");
  const [controlsOpen,setControlsOpen]=useState(false);
  const [quota,setQuota]=useState<Quota|null>(null);
  const [quotaError,setQuotaError]=useState(false);
  const [clock,setClock]=useState(0);

  const abortRef = useRef<AbortController | null>(null);
  const operationRef = useRef(false);
  const preserveScroll = useRef(false);
  const transcriptRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const locked = busy || loading || !ready;
  const modeRemaining = quota ? (webSearch ? quota.web_remaining : quota.chat_remaining) : null;
  const quotaBlocked = !quotaError && quota !== null &&
    (quota.tokens_remaining === 0 || modeRemaining === 0);
  const quotaLabel = quotaError ? "Usage unavailable" : !quota ? "Checking usage…" :
    quota.tokens_remaining === 0 ? "AI paused · token budget exhausted" :
    modeRemaining === 0 ? (webSearch ? "Search limit reached" : "Chat limit reached") :
    `Up to ${modeRemaining} ${webSearch ? "searches" : "chats"} left`;

  useEffect(() => {
    let alive = true;
    async function initialize() {
      try {
        const [history, personal] = await Promise.all([readChats(supabase), readMemories(supabase)]);
        const latest = history.chats[0];
        const thread = latest ? await readMessages(supabase, latest.id) : { messages: [], hasMore: false, actions: [] };
        if (!alive) return;
        setChats(history.chats);
        setMoreChats(history.hasMore);
        setMemories(personal);
        setConversationId(latest?.id ?? null);
        setMessages(thread.messages);
      setActions(thread.actions);
        setOlderMessages(thread.hasMore);
        setReady(true);
      } catch {
        if (alive) setNotice("Could not load saved chats. Run the Phase 2 SQL and tap Refresh.");
      } finally {
        if (alive) setLoading(false);
      }
    }
    void initialize();
    return () => { alive = false; };
  }, [supabase]);

  useEffect(() => {
    if (active && transcriptRef.current) {
      const node = transcriptRef.current;
      if (preserveScroll.current) preserveScroll.current = false;
      else node.scrollTop = node.scrollHeight;
    }
  }, [messages, actions, active]);

  useEffect(() => () => abortRef.current?.abort(), []);

  // Keep the chat scroller short while a mobile keyboard occupies the screen.
  useEffect(()=>{
    if(!active) return;
    const viewport=window.visualViewport;
    const transcript=transcriptRef.current;
    if(!viewport||!transcript) return;
    let baseline=viewport.height;
    let frame=0;
    function update(){
      if(!viewport||!transcript)return;
      const focused=document.activeElement===composerRef.current;
      if(!focused) baseline=viewport.height;
      const keyboard=focused&&viewport.scale===1&&baseline-viewport.height>100;
      if(keyboard){
        transcript.style.maxHeight=`${Math.max(120,Math.round(viewport.height*.36))}px`;
        transcript.style.minHeight="120px";
      }else{
        transcript.style.removeProperty("max-height");
        transcript.style.removeProperty("min-height");
      }
    }
    function schedule(){cancelAnimationFrame(frame);frame=requestAnimationFrame(update);}
    viewport.addEventListener("resize",schedule);
    window.addEventListener("focusin",schedule);
    window.addEventListener("focusout",schedule);
    return()=>{cancelAnimationFrame(frame);viewport.removeEventListener("resize",schedule);window.removeEventListener("focusin",schedule);window.removeEventListener("focusout",schedule);transcript.style.removeProperty("max-height");transcript.style.removeProperty("min-height");};
  },[active]);

  useEffect(()=>{
    if(!active) return;
    let alive=true;
    let fetching=false;
    async function loadQuota(){
      if(fetching) return;
      fetching=true;
      try{
        const {data,error}=await supabase.rpc("dashtracker_ai_quota_status");
        if(error||!data||typeof data!=="object"||typeof data.tokens_remaining!=="number"||
          typeof data.chat_remaining!=="number"||typeof data.web_remaining!=="number") throw new Error("Quota unavailable");
        if(alive){setQuota(data as Quota);setQuotaError(false);setClock(Date.now());}
      }catch{if(alive)setQuotaError(true);}
      finally{fetching=false;}
    }
    const refresh=()=>{if(!document.hidden)void loadQuota();};
    const timer=window.setInterval(refresh,30_000);
    const ticker=window.setInterval(()=>setClock(Date.now()),15_000);
    window.addEventListener("focus",refresh);
    void loadQuota();
    return()=>{alive=false;window.clearInterval(timer);window.clearInterval(ticker);window.removeEventListener("focus",refresh);};
  },[active,busy,supabase]);



  async function refresh() {
    if (busy || loading || operationRef.current) return;
    operationRef.current = true;
    setLoading(true);
    setNotice("");
    try {
      const [history, personal] = await Promise.all([readChats(supabase, chatLimit), readMemories(supabase)]);
      const selected = conversationId && history.chats.some(chat => chat.id === conversationId)
        ? conversationId : !ready ? history.chats[0]?.id ?? null : null;
      const thread = selected ? await readMessages(supabase, selected) : { messages: [], hasMore: false, actions: [] };
      setChats(history.chats);
      setMoreChats(history.hasMore);
      setMemories(personal);
      setConversationId(selected);
      setMessages(thread.messages);
      setActions(thread.actions);
      setOlderMessages(thread.hasMore);
      setReady(true);
    } catch {
      setNotice("Could not refresh your saved data. Please check your connection and retry.");
    } finally {
      operationRef.current = false;
      setLoading(false);
    }
  }

  async function openChat(id: string) {
    if (locked || operationRef.current || id === conversationId) return;
    if (!id) { clearConversation(); return; }
    operationRef.current = true;
    setLoading(true);
    setNotice("");
    try {
      const thread = await readMessages(supabase, id);
      setConversationId(id);
      setMessages(thread.messages);
      setActions(thread.actions);
      setOlderMessages(thread.hasMore);
      setDraft("");
      setSuggestion("");
    } catch {
      setNotice("Could not open this conversation. Please retry.");
    } finally {
      operationRef.current = false;
      setLoading(false);
    }
  }

  async function loadOlder() {
    const oldest = messages[0]?.sequence;
    if (locked || operationRef.current || !conversationId || oldest === undefined) return;
    operationRef.current = true;
    setLoading(true);
    try {
      const earlier = await readMessages(supabase, conversationId, oldest);
      const previousHeight = transcriptRef.current?.scrollHeight ?? 0;
      const previousTop = transcriptRef.current?.scrollTop ?? 0;
      if (earlier.messages.length) {
        preserveScroll.current = true;
        setMessages(current => [...earlier.messages, ...current]);
        requestAnimationFrame(() => {
          if (transcriptRef.current) transcriptRef.current.scrollTop = previousTop + transcriptRef.current.scrollHeight - previousHeight;
        });
      }
      setOlderMessages(earlier.hasMore);
    } catch { setNotice("Could not load older messages."); }
    finally { operationRef.current = false; setLoading(false); }
  }

  async function loadMoreChats() {
    if (locked || operationRef.current) return;
    operationRef.current = true;
    setLoading(true);
    try {
      const limit = chatLimit + PAGE_SIZE;
      const result = await readChats(supabase, limit);
      setChats(result.chats);
      setMoreChats(result.hasMore);
      setChatLimit(limit);
    } catch { setNotice("Could not load more conversations."); }
    finally { operationRef.current = false; setLoading(false); }
  }

  async function deleteConversation() {
    if (locked || operationRef.current || !conversationId ||
      !window.confirm("Delete this conversation and all of its saved messages? Approved memories are separate.")) return;
    operationRef.current = true;
    setLoading(true);
    try {
      const { data, error } = await supabase.from("dashtracker_ai_conversations").delete()
        .eq("id", conversationId).select("id").maybeSingle();
      if (error || !data) throw error ?? new Error("Conversation not found");
      setChats(previous => previous.filter(chat => chat.id !== conversationId));
      setConversationId(null);
      setMessages([]);
      setActions([]);
      setOlderMessages(false);
      setDraft("");
      setSuggestion("");
      setNotice("Conversation deleted. Approved memories are unchanged.");
    } catch { setNotice("Could not delete the conversation. Please retry."); }
    finally { operationRef.current = false; setLoading(false); }
  }

  async function saveMemory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const content = memoryDraft.trim();
    if (!content || content.length > 500 || locked || operationRef.current) return;
    if (!editingMemory && memories.length >= 100) { setNotice("Memory limit reached. Delete an old memory first."); return; }
    operationRef.current = true;
    setLoading(true);
    try {
      const query = editingMemory
        ? supabase.from("dashtracker_ai_memories").update({ content, updated_at: new Date().toISOString() }).eq("id", editingMemory)
        : supabase.from("dashtracker_ai_memories").insert({ content });
      const { data, error } = await query.select("id,content,updated_at").single();
      if (error || !data) throw error ?? new Error("Memory not saved");
      setMemories(previous => [data as Memory, ...previous.filter(memory => memory.id !== data.id)]);
      setEditingMemory(null);
      setMemoryDraft("");
      setSuggestion("");
      setNotice("Memory saved. It can now personalize future replies.");
    } catch { setNotice("Could not save the memory. Please retry."); }
    finally { operationRef.current = false; setLoading(false); }
  }

  async function deleteMemory(id: string) {
    if (locked || operationRef.current || !window.confirm("Forget this personal memory? Saved conversations are unchanged.")) return;
    operationRef.current = true;
    setLoading(true);
    try {
      const { data, error } = await supabase.from("dashtracker_ai_memories").delete().eq("id", id).select("id").maybeSingle();
      if (error || !data) throw error ?? new Error("Memory not found");
      setMemories(previous => previous.filter(memory => memory.id !== id));
      if (editingMemory === id) { setEditingMemory(null); setMemoryDraft(""); }
      setNotice("Memory deleted.");
    } catch { setNotice("Could not delete this memory. Please retry."); }
    finally { operationRef.current = false; setLoading(false); }
  }

  async function send(text: string) {
    const content = text.trim();
    if (!content || content.length > 2000 || locked || quotaBlocked || operationRef.current || abortRef.current) return;
    if (webSearch && content.length > 400) { setNotice("Keep web searches to 400 characters or turn web search off."); return; }
    const abort = new AbortController();
    abortRef.current = abort;
    const requestId = crypto.randomUUID();
    const user: Message = { id: crypto.randomUUID(), role: "user", content };
    const assistant: Message = { id: crypto.randomUUID(), role: "assistant", content: "" };
    setMessages(previous => [...previous, user, assistant]);
    setDraft("");
    setNotice("");
    setSuggestion("");
    setBusy(true);
    let received = "";
    let completed = false;
    let id = conversationId;
    let truncated = false;
    try {
      if (!id) {
        const { data, error } = await supabase.from("dashtracker_ai_conversations")
          .insert({ title: content.replace(/\s+/g, " ").slice(0, 80) }).select("id,title,updated_at").single();
        if (error || !data) throw new Error("Could not create a saved conversation. Please retry.");
        id = data.id as string;
        setConversationId(id);
        setChats(previous => [data as Conversation, ...previous]);
      }
      const response = await fetch("/api/ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId: id, requestId, content, workspace: workspaceEnabled, webSearch,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
        signal: abort.signal,
        cache: "no-store",
      });
      if (!response.ok) {
        const json = await response.json().catch(() => null);
        throw new Error(typeof json?.error === "string" ? json.error : "Intelligence is unavailable.");
      }
      if (!response.body) throw new Error("No response received.");
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      try {
        function handle(line: string) {
          if (!line.trim()) return;
          const event = JSON.parse(line) as StreamEvent;
          if (event.type === "delta" && typeof event.text === "string") {
            received += event.text;
            const current = received;
            setMessages(previous => previous.map(message => message.id === assistant.id ? { ...message, content: current } : message));
          } else if (event.type === "done") {
            completed = true;
            truncated = event.truncated === true;
          } else if (event.type === "error") throw new Error(event.message);
        }
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          buffer += decoder.decode(chunk.value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines) handle(line);
        }
        buffer += decoder.decode();
        if (buffer.trim()) handle(buffer);
      } finally {
        await reader.cancel().catch(() => undefined);
        reader.releaseLock();
      }
      if (!completed || !received.trim()) throw new Error("The response was incomplete. Refresh history before retrying.");
      setSuggestion(suggestMemory(content));
      if (truncated) setNotice("Reply saved. Response limit reached; ask me to continue if needed.");
      else setNotice("");
      // Reload persisted rows for pagination and multi-device synchronization.
      try {
        const [thread, history] = await Promise.all([readMessages(supabase, id), readChats(supabase, chatLimit)]);
        setMessages(thread.messages);
      setActions(thread.actions);
        setOlderMessages(thread.hasMore);
        setChats(history.chats);
        setMoreChats(history.hasMore);
      } catch {
        setNotice("Reply saved, but the history view could not refresh. Tap Refresh when online.");
      }
    } catch (error) {
      if (!completed) {
        setMessages(previous => previous.filter(message => message.id !== assistant.id && message.id !== user.id));
        setDraft(previous => previous || content);
      }
      setNotice(abort.signal.aborted ? "Response stopped. Refresh to check whether the turn was saved." :
        error instanceof Error ? error.message : "Something went wrong. Refresh before retrying.");
    } finally {
      abortRef.current = null;
      setBusy(false);
    }
  }

  async function resolveAction(id: string, approve: boolean) {
    if (locked || operationRef.current) return;
    operationRef.current = true;
    setLoading(true);
    setNotice("");
    try {
      const {data,error}=await supabase.rpc("dashtracker_resolve_ai_action",{p_action_id:id,p_approve:approve});
      if (error || !["applied","rejected","expired","conflict"].includes(data as string)) throw error ?? new Error("Action unavailable");
      const status=data as string;
      setActions(previous=>previous.map(action=>action.id===id?{...action,status}:action));
      if(status==="applied") {
        window.dispatchEvent(new Event("dashtracker-reminders-changed"));
        const refreshed=await onWorkspaceChanged().catch(()=>false);
        setNotice(refreshed?"Change saved to DashTracker.":"Change saved. Refresh the dashboard if its view is not up to date.");
      } else if(status==="conflict") setNotice("This proposal is outdated (the task changed or the reminder time passed). Nothing was updated. Ask again.");
      else if(status==="expired") setNotice("This proposal expired. Ask Intelligence to prepare it again.");
      else setNotice("Action rejected. No change was made.");
    } catch {
      setNotice("Could not confirm the action result. Refresh before retrying. Pending proposals cannot be applied twice.");
    } finally { operationRef.current=false;setLoading(false); }
  }

  async function copyReply(content: string) {
    try { await navigator.clipboard.writeText(content); setNotice("Reply copied."); }
    catch { setNotice("Could not copy. You can select and copy the response manually."); }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void send(draft);
  }

  function clearConversation() {
    if (busy || loading || operationRef.current) return;
    setConversationId(null);
    setMessages([]);
    setActions([]);
    setOlderMessages(false);
    setNotice("");
    setSuggestion("");
    setDraft("");
  }

  return (
    <section aria-label="DashTracker Intelligence" className="dt-enter mx-auto w-full max-w-4xl min-w-0 space-y-3">
      <header className="flex min-w-0 items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-neutral-100">{chats.find(chat=>chat.id===conversationId)?.title || "New conversation"}</p>
          <p className="mt-1 text-xs text-neutral-400">{quotaLabel}</p>
        </div>
        <button type="button" aria-label="Chats, memory and usage" aria-expanded={controlsOpen} onClick={()=>setControlsOpen(value=>!value)} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-[var(--dt-surface)] text-neutral-300"><History size={19}/></button>
        <button type="button" aria-label="New chat" disabled={locked || (!conversationId && !draft)} onClick={clearConversation} className="flex h-11 shrink-0 items-center gap-1.5 rounded-xl border border-white/10 bg-[var(--dt-surface)] px-3 text-xs font-medium text-neutral-200 disabled:opacity-40"><Plus size={17}/><span>New</span></button>
      </header>

      {controlsOpen && <div className="space-y-3 rounded-2xl border border-white/10 bg-[var(--dt-surface)] p-3">
        <div className="flex items-center justify-between"><h3 className="text-sm font-semibold">Chats &amp; settings</h3><button type="button" aria-label="Close settings" onClick={()=>setControlsOpen(false)} className="flex h-11 w-11 items-center justify-center rounded-xl text-neutral-400"><X size={18}/></button></div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <select aria-label="Saved conversations" value={conversationId ?? ""} disabled={locked}
            onChange={event => {void openChat(event.target.value);setControlsOpen(false);}}
            className="min-h-11 min-w-0 flex-1 rounded-xl border border-white/10 bg-[var(--dt-field)] px-3 text-base text-white disabled:opacity-50 sm:text-sm">
            <option value="">New conversation</option>
            {chats.map(chat => <option key={chat.id} value={chat.id}>{chat.title}</option>)}
          </select>
          <button type="button" aria-label="Refresh saved chats and memories" title="Refresh" disabled={busy || loading} onClick={() => void refresh()}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-[var(--dt-field)] text-neutral-300 disabled:opacity-40"><RefreshCw size={17}/></button>
          <button type="button" aria-label="Delete current chat" title="Delete chat" disabled={locked || !conversationId} onClick={() => void deleteConversation()}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-[var(--dt-field)] text-neutral-300 hover:text-red-300 disabled:opacity-40"><Trash2 size={17}/></button>
        </div>
        {moreChats && <button type="button" disabled={locked} onClick={() => void loadMoreChats()} className="text-xs text-[var(--accent)] underline disabled:opacity-40">Load more chats</button>}
        <button type="button" aria-expanded={memoryOpen} onClick={() => setMemoryOpen(value => !value)} className="flex min-h-11 w-full items-center gap-3 rounded-xl border border-white/10 bg-[var(--dt-field)] px-3 text-left text-sm text-neutral-200">
          <Brain size={18} className="text-[var(--accent)]"/><span className="flex-1">Personal memory</span><span className="text-xs text-neutral-400">{memories.length} saved</span>
          <ChevronUp size={16} className={memoryOpen ? "" : "rotate-180"}/>
        </button>
        {memoryOpen && (
          <div className="space-y-3 rounded-2xl border border-white/10 p-3">
            <p className="text-xs leading-5 text-neutral-400">Approve, edit or remove facts about yourself. Only approved memories are used in future conversations. Do not store secrets, financial details or other sensitive information.</p>
            <form onSubmit={saveMemory} className="space-y-2">
              <textarea aria-label="Personal memory" maxLength={500} rows={2} value={memoryDraft} onChange={event => setMemoryDraft(event.target.value)}
                placeholder="e.g. I prefer simple explanations in Gujarati and English."
                className="min-h-20 w-full resize-y rounded-xl border border-white/15 bg-[var(--dt-field)] p-3 text-base text-white outline-none focus:border-[var(--accent)]"/>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-neutral-400">{memoryDraft.length}/500</span>
                <div className="flex gap-2">
                  {editingMemory && <button type="button" disabled={locked} onClick={() => { setEditingMemory(null); setMemoryDraft(""); }} className="min-h-11 rounded-xl border border-white/10 px-3 text-xs">Cancel</button>}
                  <button type="submit" disabled={locked || !memoryDraft.trim()} className="min-h-11 rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--dt-on-accent)] disabled:opacity-40">{editingMemory ? "Update memory" : "Save memory"}</button>
                </div>
              </div>
            </form>
            <div className="max-h-72 space-y-2 overflow-y-auto">
              {memories.length ? memories.map(memory => (
                <div key={memory.id} className="flex items-start gap-2 rounded-xl bg-[var(--dt-field)] p-3">
                  <p className="min-w-0 flex-1 whitespace-pre-wrap break-words text-sm leading-6 text-neutral-200 [overflow-wrap:anywhere]">{memory.content}</p>
                  <button type="button" aria-label="Edit memory" disabled={locked} onClick={() => { setEditingMemory(memory.id); setMemoryDraft(memory.content); }} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-neutral-300 disabled:opacity-40"><Pencil size={15}/></button>
                  <button type="button" aria-label="Delete memory" disabled={locked} onClick={() => void deleteMemory(memory.id)} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-neutral-300 hover:text-red-300 disabled:opacity-40"><Trash2 size={15}/></button>
                </div>
              )) : <p className="py-2 text-xs text-neutral-400">No approved memories yet.</p>}
            </div>
          </div>
        )}
        <div className="rounded-xl border border-white/10 bg-[var(--dt-field)] p-3">
          <p className="flex items-center gap-2 text-sm font-semibold"><SlidersHorizontal size={16}/>Usage protection</p>
          {quota ? <><div className="mt-3 grid grid-cols-2 gap-2 text-xs text-neutral-300">
            <span>Chat slots: {quota.chat_remaining}/40</span><span>Search slots: {quota.web_remaining}/20</span>
            <span className="col-span-2">Estimated tokens left: {quota.tokens_remaining.toLocaleString()}/160,000</span>
          </div><div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-[var(--accent)]" style={{width:`${Math.min(100,Math.max(0,quota.tokens_remaining/160000*100))}%`}}/></div>
          {quota.next_release_at && clock>0 && <p className="mt-2 text-xs text-neutral-400">Next reservation expires in {Math.max(0,Math.ceil((Date.parse(quota.next_release_at)-clock)/60000))} min</p>}</> : <p className="mt-2 text-xs text-neutral-400">Usage unavailable. Refresh after the quota migration.</p>}
          <p className="mt-2 text-xs leading-5 text-neutral-400">Rolling 24-hour budget. Reservations include estimated input and maximum output, even for failed requests. Groq may impose earlier limits.</p>
        </div>
        <details className="rounded-xl border border-white/10 p-3 text-xs leading-5 text-neutral-400">
          <summary className="cursor-pointer font-medium text-neutral-200"><ShieldCheck size={15} className="mr-1 inline"/> Privacy &amp; capabilities</summary>
          <p className="mt-2">Saved chats and approved memories live in Supabase; recent context goes to Groq. Workspace mode shares limited task, event, note, project and reminder metadata. Actions require approval. Search sends your current query to Tavily; search and workspace are separate modes. Previous messages can retain shared data. Delete chats or memories separately. Avoid secrets or sensitive information. Reminders work in-app only.</p>
        </details>
      </div>}

      {suggestion && <div className="space-y-2 rounded-2xl border border-[var(--accent)]/30 bg-[var(--dt-surface)] p-4">
        <p className="text-sm font-semibold text-[var(--accent)]">Remember this for future chats?</p>
        <p className="break-words text-sm text-neutral-200 [overflow-wrap:anywhere]">{suggestion}</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={locked} onClick={() => { setMemoryDraft(suggestion); setEditingMemory(null); setMemoryOpen(true); setControlsOpen(true); setSuggestion(""); }}
            className="min-h-11 rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--dt-on-accent)]">Review &amp; save</button>
          <button type="button" onClick={() => setSuggestion("")} className="min-h-11 rounded-xl border border-white/10 px-4 text-xs">Dismiss</button>
        </div>
      </div>}

      <div className="overflow-hidden rounded-[26px] border border-white/10 bg-[var(--dt-surface)] shadow-xl shadow-black/15">
        <div ref={transcriptRef} tabIndex={0} aria-label="Conversation" className="min-h-[210px] max-h-[min(54dvh,640px)] overflow-y-auto overscroll-contain px-3 py-4 dashtracker-scrollbar sm:min-h-[320px] sm:max-h-[min(62dvh,760px)] sm:px-6">
          {olderMessages && <button type="button" disabled={locked} onClick={() => void loadOlder()} className="mb-4 w-full rounded-xl border border-white/10 py-2 text-xs text-neutral-300 disabled:opacity-40">Load earlier messages</button>}
          {loading && !messages.length ? <p className="py-8 text-center text-sm text-neutral-400" role="status">Loading Intelligence…</p> : messages.length === 0 ? (
            <div className="mx-auto max-w-xl py-2 sm:py-8">
              <h3 className="text-2xl font-semibold tracking-tight sm:text-3xl">What&apos;s on your mind?</h3>
              <div className="mt-4 grid gap-2">
                {starters.map(({ icon: Icon, text }) => (
                  <button type="button" key={text} disabled={locked} onClick={() => { setDraft(text); composerRef.current?.focus(); }}
                    className="flex min-h-11 items-center gap-2 rounded-xl border border-white/10 bg-[var(--dt-field)] px-3 py-2 text-left text-xs text-neutral-200 transition hover:border-[var(--accent)]/50 sm:text-sm">
                    <Icon size={18} className="shrink-0 text-[var(--accent)]" /><span className="flex-1">{text}</span><ArrowRight size={16} className="shrink-0 text-neutral-400"/>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              {messages.map(message => (
                <div key={message.id} className={message.role === "user" ? "flex justify-end" : "flex min-w-0 items-start gap-2 sm:gap-3"}>
                  {message.role === "assistant" && <span className="mt-1 flex h-7 w-7 shrink-0 sm:h-9 sm:w-9 items-center justify-center rounded-xl bg-[var(--accent-glow)] text-[var(--accent)]"><Sparkles size={17}/></span>}
                  <div className={message.role === "user"
                    ? "max-w-[88%] whitespace-pre-wrap break-words rounded-[20px] rounded-br-md bg-[var(--dt-raised)] px-4 py-3 text-sm leading-6 text-neutral-100 [overflow-wrap:anywhere]"
                    : "min-w-0 flex-1 whitespace-pre-wrap break-words text-sm leading-7 text-neutral-100 [overflow-wrap:anywhere]"}>
                    {message.content ? message.role === "assistant" ? <>
                      <FormattedReply content={message.content}/>
                      {!busy && <button type="button" onClick={()=>void copyReply(message.content)} className="mt-2 inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2 text-xs text-neutral-400 hover:text-white"><Copy size={14}/>Copy</button>}
                    </> : message.content : (busy ? <span className="text-neutral-400" role="status">Thinking…</span> : "")}
                  </div>
                </div>
              ))}
            </div>
          )}
        {actions.length>0 && <div className="mt-4 space-y-2 border-t border-white/10 pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Workspace actions · {actions.filter(action=>action.status==="pending").length} pending</h3>
            <button type="button" onClick={()=>setShowResolved(value=>!value)} className="text-xs text-[var(--accent)] underline">{showResolved?"Hide resolved":"Show resolved"}</button>
          </div>
          {actions.filter(action=>showResolved||action.status==="pending").map(action=><ActionCard key={action.id} action={action} locked={locked} onResolve={(id,approve)=>void resolveAction(id,approve)}/>)}
          {actions.some(action=>action.status==="pending") && <p className="text-xs text-neutral-400">Approve to save. Expires after 24 hours.</p>}
        </div>}
        </div>
        <form onSubmit={submit} className="border-t border-white/10 p-3 sm:p-4">
          {notice && <p role="status" className="mb-2 text-xs leading-5 text-neutral-300">{notice}</p>}
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <button type="button" aria-pressed={workspaceEnabled} disabled={busy||loading} onClick={()=>{setWorkspaceEnabled(value=>!value);setWebSearch(false);}} className={`flex min-h-11 items-center gap-1.5 rounded-full border px-3 text-xs font-medium ${workspaceEnabled?"border-[var(--accent)]/50 bg-[var(--accent-glow)] text-[var(--accent)]":"border-white/10 text-neutral-300"}`}><ListTodo size={16}/>Workspace{workspaceEnabled&&<CheckCircle2 size={13}/>}</button>
            <button type="button" aria-pressed={webSearch} disabled={busy||loading} onClick={()=>{setWebSearch(value=>!value);setWorkspaceEnabled(false);}} className={`flex min-h-11 items-center gap-1.5 rounded-full border px-3 text-xs font-medium ${webSearch?"border-[var(--accent)]/50 bg-[var(--accent-glow)] text-[var(--accent)]":"border-white/10 text-neutral-300"}`}><Globe size={16}/>Search{webSearch&&<CheckCircle2 size={13}/>}</button>
            <button type="button" aria-label="Mode privacy and usage information" onClick={()=>setControlsOpen(value=>!value)} className="ml-auto flex h-11 w-11 items-center justify-center rounded-full text-neutral-400"><Info size={18}/></button>
          </div>
          {(workspaceEnabled||webSearch) && <p className="mb-2 text-[11px] text-neutral-400">{webSearch?"Query goes to Tavily. No workspace access.":"Limited workspace data goes to Groq. Approval required for changes."}</p>}
          <div className="flex items-end gap-2 rounded-[20px] border border-white/15 bg-[var(--dt-field)] p-2 focus-within:border-[var(--accent)]/60">
            <textarea ref={composerRef} aria-label="Message Intelligence" rows={2} maxLength={webSearch ? 400 : 2000}
              disabled={!ready || loading} value={draft} onChange={event => setDraft(event.target.value)}
              placeholder={webSearch ? "Search the web…" : "Tell me anything…"} className="max-h-32 min-h-12 min-w-0 flex-1 resize-y bg-transparent px-2 py-2 text-base leading-6 text-white outline-none placeholder:text-neutral-500"
              onKeyDown={event => {
                if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void send(draft);
                }
              }}/>
            {busy ? <button type="button" onClick={() => abortRef.current?.abort()} aria-label="Stop response" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-white/10 text-white"><X size={20}/></button>
              : <button type="submit" disabled={locked || quotaBlocked || !draft.trim() || (webSearch && draft.length > 400)} aria-label="Send message" className="dt-touch flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[var(--accent)] text-[var(--dt-on-accent)] disabled:opacity-30"><ArrowRight size={20}/></button>}
          </div>
          {(busy||draft.length>0) && <div className="mt-2 flex flex-wrap items-center justify-between gap-1 px-1 text-[11px] text-neutral-400">
            <span>{busy ? "Thinking…" : ""}</span>{draft.length>0 && <span>{draft.length}/{webSearch?400:2000}</span>}
          </div>}
        </form>
      </div>

    </section>
  );
}
