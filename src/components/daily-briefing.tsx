"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Sunrise, ChevronDown, ChevronRight, RefreshCw, CalendarDays, ListTodo, Target, Bell } from "lucide-react";
import { createClient } from "@/lib/supabase/client";

type Focus = { id:string; title:string; priority:string; due_date:string|null };
type EventRow = { id:string; title:string; event_time:string|null };
type ProjectRow = { id:string; title:string; due_date:string };
type Briefing = {day:string;pending:number;overdue:number;due_today:number;event_count:number;due_reminders:number;focus:Focus[];events:EventRow[];projects:ProjectRow[]};
type Preferences = {enabled:boolean;local_time:string;timezone:string};
type Destination = "tasks" | "calendar" | "projects" | "intelligence";

function deviceTimezone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata";
}
function dueLabel(day:string|null,today:string) {
  if (!day) return "No deadline";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(Date.parse(day+"T12:00:00Z"))) return "Scheduled";
  if (day<today) return "Overdue";
  if (day===today) return "Today";
  return new Intl.DateTimeFormat(undefined,{month:"short",day:"numeric",timeZone:"UTC"}).format(new Date(day+"T12:00:00Z"));
}
function timeLabel(value:string|null) {
  if (!value) return "All day";
  const [h,m]=value.split(":").map(Number);
  if (!Number.isInteger(h)||h<0||h>23||!Number.isInteger(m)||m<0||m>59) return "Time unspecified";
  return new Intl.DateTimeFormat(undefined,{hour:"numeric",minute:"2-digit",timeZone:"UTC"}).format(new Date(Date.UTC(2000,0,1,h,m)));
}

export default function DailyBriefing({userId,onNavigate}: {userId:string;onNavigate:(section:Destination)=>void}) {
  const [supabase]=useState(()=>createClient());
  const [briefing,setBriefing]=useState<Briefing|null>(null);
  const [loadError,setLoadError]=useState(false);
  const [preferences,setPreferences]=useState<Preferences|null>(null);
  const [prefsError,setPrefsError]=useState(false);
  const [expanded,setExpanded]=useState(false);
  const [settings,setSettings]=useState(false);
  const [selectedTime,setSelectedTime]=useState("08:00");
  const [selectedEnabled,setSelectedEnabled]=useState(false);
  const [selectedZone,setSelectedZone]=useState("");
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState("");
  const [revision,setRevision]=useState(0);

  useEffect(()=>{
    let alive=true;
    let fetching=false;
    async function refresh(){
      if(fetching) return;
      fetching=true;
      try {
        const {data,error}=await supabase.rpc("dt_daily_briefing",{p_timezone:deviceTimezone()});
        if(error||!data||!Array.isArray(data.focus)||!Array.isArray(data.events)||!Array.isArray(data.projects)) throw error??new Error("Invalid briefing");
        if(alive){setBriefing(data as Briefing);setLoadError(false);}
      } catch {if(alive)setLoadError(true);}
      finally {fetching=false;}
    }
    const update=()=>{if(!document.hidden)void refresh();};
    const timer=window.setInterval(update,120_000);
    window.addEventListener("focus",update);
    document.addEventListener("visibilitychange",update);
    window.addEventListener("dashtracker-reminders-changed",update);
    void refresh();
    return()=>{alive=false;window.clearInterval(timer);window.removeEventListener("focus",update);document.removeEventListener("visibilitychange",update);window.removeEventListener("dashtracker-reminders-changed",update);};
  },[supabase,userId,revision]);

  useEffect(()=>{
    let alive=true;
    async function load(){
      try {
        const {data,error}=await supabase.from("dashtracker_briefing_preferences").select("enabled,local_time,timezone").eq("user_id",userId).maybeSingle();
        if(error)throw error;
        const prefs=(data as Preferences|null)??{enabled:false,local_time:"08:00",timezone:deviceTimezone()};
        if(alive){setPreferences(prefs);setSelectedEnabled(prefs.enabled);setSelectedTime(prefs.local_time);setSelectedZone(prefs.timezone);setPrefsError(false);}
      } catch {if(alive)setPrefsError(true);}
    }
    void load();
    return()=>{alive=false;};
  },[supabase,userId]);

  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(busy||!preferences||!selectedZone||!/^([01]\d|2[0-3]):[0-5]\d$/.test(selectedTime))return;
    setBusy(true);setNotice("");
    try{
      const {data,error}=await supabase.rpc("dt_briefing_set",{p_enabled:selectedEnabled,p_time:selectedTime,p_timezone:selectedZone});
      if(error||data!==true)throw error??new Error("Owner only");
      setPreferences({enabled:selectedEnabled,local_time:selectedTime,timezone:selectedZone});
      setNotice(selectedEnabled?"Daily alert saved. Make sure Phone notifications are on.":"Daily alert turned off.");
      window.dispatchEvent(new Event("dashtracker-reminders-changed"));
    }catch{setNotice("Could not save the schedule. Check your connection and owner setup.");}
    finally{setBusy(false);}
  }
  return <section aria-label="Daily briefing" className="min-w-0 overflow-hidden rounded-[22px] border border-white/10 bg-[var(--dt-surface)] p-4 sm:p-5">
    <header className="flex items-center gap-3">
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[var(--accent-glow)] text-[var(--accent)]"><Sunrise size={23}/></span>
      <div className="min-w-0 flex-1">
        <h3 className="font-bold tracking-tight">Daily briefing</h3>
        <p className="mt-0.5 text-xs text-neutral-400">{preferences?.enabled?"Daily alert · "+timeLabel(preferences.local_time):"Today at a glance"}</p>
      </div>
      <button type="button" aria-label="Refresh briefing" onClick={()=>setRevision(v=>v+1)} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-neutral-400"><RefreshCw size={17}/></button>
    </header>
    {loadError&&<p role="status" className="mt-3 text-xs text-amber-300">{briefing?"Could not refresh. Showing the last loaded briefing.":"Could not load briefing. Check the Phase 7 SQL and connection."}</p>}
    {briefing ? <>
      <div className="mt-4 grid grid-cols-3 gap-2">
        {[
          {label:"Due today",value:briefing.due_today,action:"tasks" as const},
          {label:"Overdue",value:briefing.overdue,action:"tasks" as const},
          {label:"Events",value:briefing.event_count,action:"calendar" as const},
        ].map(item=><button key={item.label} type="button" onClick={()=>onNavigate(item.action)} className="min-w-0 rounded-xl border border-white/10 bg-[var(--dt-field)] px-2 py-3 text-left sm:px-3">
          <span className={`block text-xl font-bold tabular-nums ${item.label==="Overdue"&&item.value>0?"text-amber-300":"text-white"}`}>{item.value}</span>
          <span className="block break-words text-[11px] text-neutral-400">{item.label}</span>
        </button>)}
      </div>
      <div className="mt-4">
        <div className="flex items-center justify-between gap-2"><h4 className="flex items-center gap-2 text-xs font-semibold text-neutral-300"><ListTodo size={15} className="text-[var(--accent)]"/> Focus next</h4><button type="button" className="min-h-10 text-xs text-neutral-400" onClick={()=>onNavigate("tasks")}>{briefing.pending} pending <ChevronRight size={14} className="inline"/></button></div>
        {briefing.focus.length?briefing.focus.map(task=><div key={task.id} className="flex items-start gap-2 border-t border-white/5 py-2">
          <span aria-hidden="true" className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${task.priority==="high"?"bg-[var(--accent)]":"bg-neutral-500"}`}/>
          <span className="min-w-0 flex-1 break-words text-sm text-neutral-200 [overflow-wrap:anywhere]">{task.title}</span>
          <span className="shrink-0 text-[11px] text-neutral-400">{dueLabel(task.due_date,briefing.day)}</span>
        </div>):<p className="py-2 text-sm text-neutral-400">No pending tasks.</p>}
      </div>
      <button type="button" aria-expanded={expanded} onClick={()=>setExpanded(v=>!v)} className="mt-2 flex min-h-11 w-full items-center justify-between border-t border-white/10 text-left text-xs font-semibold text-neutral-300">
        Schedule, deadlines &amp; reminders <ChevronDown size={16} className={expanded?"rotate-180":""}/>
      </button>
      {expanded&&<div className="space-y-3">
        <div>
          <button type="button" onClick={()=>onNavigate("calendar")} className="flex min-h-10 w-full items-center gap-2 text-left text-xs font-semibold text-neutral-300"><CalendarDays size={15} className="text-[var(--accent)]"/> Today&apos;s calendar <ChevronRight size={15} className="ml-auto"/></button>
          {briefing.events.length?briefing.events.map(event=><div key={event.id} className="flex min-w-0 items-start gap-2 border-t border-white/5 py-2 text-sm"><span className="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">{event.title}</span><span className="shrink-0 text-xs text-neutral-400">{timeLabel(event.event_time)}</span></div>):<p className="text-xs text-neutral-400">No events today.</p>}
          {briefing.event_count>briefing.events.length&&<p className="text-xs text-neutral-400">+ {briefing.event_count-briefing.events.length} more in Calendar</p>}
        </div>
        <div>
          <button type="button" onClick={()=>onNavigate("projects")} className="flex min-h-10 w-full items-center gap-2 text-left text-xs font-semibold text-neutral-300"><Target size={15} className="text-[var(--accent)]"/> Project deadlines · overdue &amp; next 7 days <ChevronRight size={15} className="ml-auto shrink-0"/></button>
          {briefing.projects.length?briefing.projects.map(project=><div key={project.id} className="flex min-w-0 items-start gap-2 border-t border-white/5 py-2 text-sm"><span className="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">{project.title}</span><span className="shrink-0 text-xs text-neutral-400">{dueLabel(project.due_date,briefing.day)}</span></div>):<p className="text-xs text-neutral-400">No upcoming deadlines.</p>}
        </div>
        <button type="button" onClick={()=>onNavigate("intelligence")} className="flex min-h-11 w-full items-center gap-2 text-left text-xs text-neutral-300"><Bell size={16} className="text-[var(--accent)]"/> {briefing.due_reminders} due reminder{briefing.due_reminders===1?"":"s"} <ChevronRight size={15} className="ml-auto"/></button>
      </div>}
    </>:!loadError&&<p role="status" className="mt-3 text-xs text-neutral-400">Loading briefing…</p>}
    <button type="button" aria-expanded={settings} onClick={()=>setSettings(v=>!v)} className="mt-1 flex min-h-11 w-full items-center justify-between gap-2 border-t border-white/10 text-left text-xs font-medium text-neutral-300">
      <span className="flex items-center gap-2"><Bell size={15}/> Daily alert</span><span className="flex items-center gap-1">{prefsError?"Unavailable":!preferences?"Checking…":preferences.enabled?"On":"Off"} <ChevronDown size={16} className={settings?"rotate-180":""}/></span>
    </button>
    {settings&&<form onSubmit={save} className="space-y-3 rounded-xl border border-white/10 bg-[var(--dt-field)] p-3">
      {prefsError&&<p className="text-xs text-amber-300">Schedule unavailable. Apply Phase 7 SQL first.</p>}
      <label className="flex min-h-11 items-center justify-between gap-3 text-sm"><span>Remind me daily</span><input type="checkbox" checked={selectedEnabled} onChange={e=>setSelectedEnabled(e.target.checked)} disabled={!preferences||busy} className="h-5 w-5 accent-[var(--accent)]"/></label>
      <label className="block text-xs text-neutral-400">Time<input type="time" required value={selectedTime} onChange={e=>setSelectedTime(e.target.value)} disabled={!preferences||busy} className="mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-white/10 bg-[var(--dt-surface)] px-2 text-base text-white [color-scheme:dark]"/></label>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-neutral-400"><span className="break-all">{selectedZone||"Local time"}</span><button type="button" onClick={()=>setSelectedZone(deviceTimezone())} className="min-h-10 text-[var(--accent)]">Use device zone</button></div>
      <p className="text-xs leading-5 text-neutral-400">Uses existing phone notification settings. No AI credits. Starts at the next selected time.</p>
      <button type="submit" disabled={!preferences||busy||!selectedTime} className="min-h-11 w-full rounded-xl bg-[var(--accent)] text-sm font-semibold text-[var(--dt-on-accent)] disabled:opacity-40">{busy?"Saving…":"Save schedule"}</button>
      {notice&&<p role="status" className="text-xs text-neutral-200">{notice}</p>}
      <button type="button" onClick={()=>onNavigate("intelligence")} className="min-h-10 text-xs text-neutral-400">Manage phone notifications <ChevronRight size={14} className="inline"/></button>
    </form>}
    <button type="button" onClick={()=>onNavigate("intelligence")} className="flex min-h-11 w-full items-center justify-between gap-2 border-t border-white/10 text-left text-xs font-semibold text-[var(--accent)]">Ask Intelligence <ChevronRight size={15}/></button>
  </section>;
}
