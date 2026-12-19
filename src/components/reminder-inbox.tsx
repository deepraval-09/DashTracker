"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Bell, CheckCircle2, ChevronRight, ChevronDown, Plus, RefreshCw, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { reminderInstant } from "@/lib/reminder-time";
import PushSettings from "@/components/push-settings";

type Reminder = { id: string; title: string; remind_at: string };
const CHANGE_EVENT = "dashtracker-reminders-changed";
const LIMIT = 100;

function readableTime(value: string) {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium", timeStyle: "short",
  }).format(new Date(value));
}

export default function ReminderInbox({ userId, expanded, onOpen }: {
  userId: string; expanded: boolean; onOpen: () => void;
}) {
  const [supabase] = useState(() => createClient());
  const [rows, setRows] = useState<Reminder[]>([]);
  const [now, setNow] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState("");
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [detailsOpen,setDetailsOpen]=useState(false);
  const [title, setTitle] = useState("");
  const [when, setWhen] = useState("");

  useEffect(() => {
    let alive = true;
    let loading = false;
    let refreshAgain = false;
    async function refresh() {
      if (loading) { refreshAgain = true; return; }
      loading = true;
      try {
        const { data, error } = await supabase.from("dashtracker_reminders")
          .select("id,title,remind_at").eq("user_id",userId).is("dismissed_at",null)
          .order("remind_at",{ascending:true}).order("id",{ascending:true}).limit(LIMIT);
        if (error) throw error;
        if (!alive) return;
        setRows((data ?? []) as Reminder[]);
        setNow(Date.now());
        setLoadError("");
        setLoaded(true);
      } catch {
        if (alive) setLoadError("Could not refresh reminders. Check your connection and Phase 5 SQL.");
      } finally {
        loading = false;
        if (alive && refreshAgain) { refreshAgain = false; void refresh(); }
      }
    }
    const update = () => { if (!document.hidden) void refresh(); };
    const timer = window.setInterval(update,30_000);
    const ticker = window.setInterval(() => { if (!document.hidden) setNow(Date.now()); }, 5_000);
    window.addEventListener("focus",update);
    window.addEventListener(CHANGE_EVENT,update);
    document.addEventListener("visibilitychange",update);
    void refresh();
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.clearInterval(ticker);
      window.removeEventListener("focus",update);
      window.removeEventListener(CHANGE_EVENT,update);
      document.removeEventListener("visibilitychange",update);
    };
  }, [supabase,userId]);

  const due = rows.filter(row=>Date.parse(row.remind_at)<=now);
  const upcoming = rows.filter(row=>Date.parse(row.remind_at)>now);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const label = title.trim();
    let scheduled: string;
    try {
      const [date,time]=when.split("T");
      if (!label || label.length>200 || !date || !time) throw new Error("Missing fields");
      scheduled=reminderInstant(date,time,Intl.DateTimeFormat().resolvedOptions().timeZone);
    } catch {
      setNotice("Enter a title and a valid, unambiguous future date and time.");
      return;
    }
    setBusy(true);
    setNotice("");
    try {
      const {data,error}=await supabase.from("dashtracker_reminders")
        .insert({title:label,remind_at:scheduled}).select("id,title,remind_at").single();
      if(error || !data) throw error ?? new Error("Not saved");
      setRows(previous=>[...previous.filter(row=>row.id!==data.id), data as Reminder].sort((a,b)=>Date.parse(a.remind_at)-Date.parse(b.remind_at)).slice(0,LIMIT));
      setNow(Date.now());
      setTitle("");
      setWhen("");
      setCreating(false);
      setNotice("Reminder saved.");
      window.dispatchEvent(new Event(CHANGE_EVENT));
    } catch {
      setNotice("Could not save the reminder. Please refresh and try again.");
    } finally {setBusy(false);}
  }

  async function dismiss(row: Reminder) {
    if (busy) return;
    setBusy(true);
    setNotice("");
    try {
      const { data,error }=await supabase.from("dashtracker_reminders").update({dismissed_at:new Date().toISOString()})
        .eq("id",row.id).eq("user_id",userId).is("dismissed_at",null).select("id").maybeSingle();
      if(error) throw error;
      setRows(previous=>previous.filter(item=>item.id!==row.id));
      setNotice(data ? "Reminder cleared." : "Reminder already cleared.");
      window.dispatchEvent(new Event(CHANGE_EVENT));
    } catch {setNotice("Could not clear the reminder. Please retry.");}
    finally {setBusy(false);}
  }

  if (!expanded) {
    if (!due.length) return null;
    return <button type="button" onClick={onOpen} className="mb-4 flex min-h-14 w-full items-center gap-3 rounded-2xl border border-[var(--accent)]/30 bg-[var(--dt-surface)] px-4 py-3 text-left">
      <Bell size={20} className="shrink-0 text-[var(--accent)]"/>
      <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">{due.length}{rows.length===LIMIT?"+":""} due reminder{due.length===1?"":"s"}</span><span className="block truncate text-xs text-neutral-400">{due[0].title}</span></span>
      <ChevronRight size={18} className="shrink-0 text-neutral-400"/>
    </button>;
  }

  return <section aria-label="Reminder inbox" className="mx-auto mb-3 w-full max-w-4xl rounded-2xl border border-white/10 bg-[var(--dt-surface)] p-3">
    <div className="flex flex-wrap items-center gap-3">
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[var(--accent-glow)] text-[var(--accent)]"><Bell size={20}/></span>
      <div className="min-w-0 flex-1">
        <h2 className="font-bold tracking-tight">Reminders</h2>
        <p className="text-xs text-neutral-400">{loaded ? `${due.length} due · ${upcoming.length} upcoming${rows.length===LIMIT?" (first 100)":""}` : "Loading reminders…"}</p>
      </div>
      <button type="button" aria-label={detailsOpen?"Collapse reminders":"Show reminders"} aria-expanded={detailsOpen} onClick={()=>setDetailsOpen(value=>!value)} className="flex h-11 w-11 items-center justify-center rounded-xl text-neutral-300"><ChevronDown size={18} className={detailsOpen?"rotate-180":""}/></button>
      {detailsOpen && <button type="button" aria-label="Refresh reminders" onClick={()=>window.dispatchEvent(new Event(CHANGE_EVENT))} className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 text-neutral-300"><RefreshCw size={17}/></button>}
      <button type="button" aria-expanded={creating} onClick={()=>{setCreating(value=>!value);setDetailsOpen(true);}} className="flex min-h-11 items-center gap-2 rounded-xl bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--dt-on-accent)]">{creating?<X size={16}/>:<Plus size={16}/>} {creating?"Close":"New"}</button>
    </div>
    {loadError && <p role="status" className="mt-3 text-sm text-amber-300">{loadError}</p>}
    {notice && <p role="status" className="mt-3 text-sm text-neutral-300">{notice}</p>}
    {!detailsOpen && rows.length>0 && <button type="button" onClick={()=>setDetailsOpen(true)} className="mt-2 flex min-h-11 w-full items-center gap-2 text-left text-xs text-neutral-300"><span className="min-w-0 flex-1 truncate">{rows[0].title}</span><span className="shrink-0 text-neutral-400">{readableTime(rows[0].remind_at)}</span><ChevronRight size={15}/></button>}
    {detailsOpen && <>
    {creating && <form onSubmit={save} className="mt-4 space-y-3 rounded-2xl border border-white/10 bg-[var(--dt-field)] p-3">
      <label className="block text-xs font-medium text-neutral-400">What should I remind you about?
        <input required maxLength={200} value={title} onChange={event=>setTitle(event.target.value)} placeholder="e.g. Review research results" className="mt-2 min-h-12 w-full rounded-xl border border-white/10 bg-[var(--dt-surface)] px-3 text-base text-white outline-none"/>
      </label>
      <label className="block text-xs font-medium text-neutral-400">Date and time (device local time)
        <input required type="datetime-local" value={when} onChange={event=>setWhen(event.target.value)} className="mt-2 block min-h-12 w-full min-w-0 rounded-xl border border-white/10 bg-[var(--dt-surface)] px-3 text-base text-white outline-none [color-scheme:dark]"/>
      </label>
      <button type="submit" disabled={busy || !title.trim() || !when} className="min-h-12 w-full rounded-xl bg-[var(--accent)] text-sm font-semibold text-[var(--dt-on-accent)] disabled:opacity-40">Save reminder</button>
    </form>}
    <div className="mt-4 space-y-2">
      {rows.length ? rows.slice(0,showAll?LIMIT:5).map(row=>{
        const isDue=Date.parse(row.remind_at)<=now;
        return <article key={row.id} className="flex items-center gap-3 rounded-xl border border-white/10 bg-[var(--dt-field)] p-3">
          <Bell size={17} className={isDue?"shrink-0 text-[var(--accent)]":"shrink-0 text-neutral-500"}/>
          <div className="min-w-0 flex-1"><p className="break-words text-sm font-medium text-white [overflow-wrap:anywhere]">{row.title}</p><p className="mt-1 text-xs text-neutral-400">{isDue?"Due · ":""}{readableTime(row.remind_at)}</p></div>
          <button type="button" disabled={busy} onClick={()=>void dismiss(row)} aria-label={isDue?"Mark reminder done":"Cancel reminder"} className="flex min-h-11 shrink-0 items-center gap-1 rounded-lg border border-white/10 px-2 text-xs text-neutral-300 disabled:opacity-40">{isDue?<CheckCircle2 size={16}/>:<X size={16}/>} {isDue?"Done":"Cancel"}</button>
        </article>;
      }):loaded?<p className="py-3 text-sm text-neutral-400">No active reminders. Create one here or ask Intelligence with Workspace access enabled.</p>:null}
      {rows.length>5 && <button type="button" onClick={()=>setShowAll(value=>!value)} className="min-h-10 text-xs font-medium text-[var(--accent)] underline">{showAll?"Show less":"Show all loaded reminders"}</button>}
    </div>
    <PushSettings userId={userId}/>
    </>}
  </section>;
}
