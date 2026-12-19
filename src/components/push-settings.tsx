"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";

const WORKER = "/dashtracker-push-sw.js";
const PUBLIC_KEY = process.env.NEXT_PUBLIC_DASHTRACKER_VAPID_PUBLIC_KEY?.trim();
type Status = "checking" | "unsupported" | "setup" | "off" | "on" | "blocked" | "error";

function supported() {
  return window.isSecureContext && "serviceWorker" in navigator &&
    "PushManager" in window && "Notification" in window;
}

function publicKeyBytes(key: string) {
  const binary = atob(key.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4-key.length%4)%4));
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

function matchingWorker(registration: ServiceWorkerRegistration) {
  return [registration.active, registration.waiting, registration.installing].some(
    worker => worker && new URL(worker.scriptURL).pathname === WORKER
  );
}

async function existingWorker() {
  const registration = await navigator.serviceWorker.getRegistration("/");
  if (registration && !matchingWorker(registration)) throw new Error("An existing service worker needs to be merged before enabling push.");
  return registration;
}

export default function PushSettings({ userId }: { userId: string }) {
  const [supabase] = useState(() => createClient());
  const [status, setStatus] = useState<Status>("checking");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);
  const workerRef = useRef<ServiceWorkerRegistration | null>(null);

  useEffect(() => {
    let alive = true;
    async function inspect() {
      let next: Status = "off";
      try {
        if (!supported()) next = "unsupported";
        else if (!PUBLIC_KEY) next = "setup";
        else if (Notification.permission === "denied") next = "blocked";
        else {
          const prior = await existingWorker();
          const reg = prior ?? await navigator.serviceWorker.register(WORKER,{scope:"/",updateViaCache:"none"});
          const ready = reg.active ? reg : await Promise.race([
            navigator.serviceWorker.ready,
            new Promise<never>((_,reject)=>window.setTimeout(()=>reject(new Error("Notification setup timed out.")),15000))
          ]);
          if (!matchingWorker(ready)) throw new Error("Existing service worker needs to be merged.");
          if (!alive) return;
          workerRef.current = ready;
          const sub = await ready.pushManager.getSubscription();
          if (sub && Notification.permission === "granted") {
            const {data,error} = await supabase.from("dashtracker_push_subscriptions")
              .select("id").eq("user_id", userId).eq("endpoint",sub.endpoint).maybeSingle();
            if (error) throw error;
            next = data ? "on" : "off";
          }
        }
      } catch { next = "error"; }
      if (alive) setStatus(next);
    }
    const refresh = () => { if (!document.hidden) void inspect(); };
    void inspect();
    window.addEventListener("focus", refresh);
    return () => { alive = false; window.removeEventListener("focus", refresh); };
  }, [supabase,userId,revision]);

  async function enable() {
    if (!PUBLIC_KEY || busy || !supported()) return;
    setBusy(true); setNotice("");
    try {
      // Request permission directly from the user's tap, before any await for network.
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setStatus(permission === "denied" ? "blocked" : "off");
        return;
      }
      const ready = workerRef.current;
      if (!ready || !matchingWorker(ready)) {
        setNotice("Preparing notifications. Please tap Enable again after setup.");
        setRevision(value=>value+1);
        return;
      }
      let sub = await ready.pushManager.getSubscription();
      if (!sub) sub = await ready.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:publicKeyBytes(PUBLIC_KEY)});
      const json = sub.toJSON();
      if (!json.keys?.p256dh || !json.keys.auth) throw new Error("Subscription keys are missing.");
      const {data,error} = await supabase.rpc("dt_push_register",{
        p_endpoint:sub.endpoint,p_p256dh:json.keys.p256dh,p_auth:json.keys.auth
      });
      if (error || data !== true) throw new Error("Could not save this device. Check the Phase 6 SQL or device limit.");
      setStatus("on"); setNotice("Notifications enabled on this device.");
    } catch {
      setNotice("Could not enable notifications. Check setup, permission and connection, then retry.");
      setRevision(value=>value+1);
    } finally {setBusy(false);}
  }

  async function disable(all: boolean) {
    if (busy) return;
    if (all && !window.confirm("Turn off DashTracker push notifications on all your devices?")) return;
    setBusy(true); setNotice("");
    try {
      const reg = supported() ? await existingWorker().catch(()=>undefined) : undefined;
      const sub = await reg?.pushManager.getSubscription();
      if (!all && !sub) {setStatus("off");return;}
      let query = supabase.from("dashtracker_push_subscriptions").delete().eq("user_id",userId);
      if (!all && sub) query = query.eq("endpoint",sub.endpoint);
      const {error} = await query;
      if (error) throw error;
      if (sub) await sub.unsubscribe().catch(()=>false);
      setStatus("off"); setNotice(all ? "All devices disabled." : "Notifications disabled on this device.");
    } catch {setNotice("Could not disable notifications. Please retry.");}
    finally {setBusy(false);setRevision(value=>value+1);}
  }

  return <details className="mt-3 border-t border-white/10 pt-2 text-xs text-neutral-400">
    <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 font-medium text-neutral-200">
      Phone notifications <span className={status==="on"?"text-[var(--accent)]":"text-neutral-400"}>{status==="on"?"On":status==="checking"?"Checking…":status==="blocked"?"Blocked":"Off"}</span>
    </summary>
    <p className="mb-2 leading-5">Background alerts for due reminders. Lock-screen alerts never show reminder titles.</p>
    {status==="unsupported" && <p className="mb-2">On iPhone, open the installed DashTracker Home Screen app (iOS 16.4+).</p>}
    {status==="setup" && <p className="mb-2">Push setup is not configured on this deployment.</p>}
    {status==="blocked" && <p className="mb-2">Allow DashTracker notifications in your device Settings, then reopen the app.</p>}
    {status==="error" && <p className="mb-2">Could not check device status. Check setup and retry.</p>}
    <div className="flex flex-wrap gap-2">
      {status==="on" ? <button type="button" disabled={busy} onClick={()=>void disable(false)} className="min-h-11 rounded-xl border border-white/15 px-3 text-neutral-200 disabled:opacity-40">Turn off</button> :
      <button type="button" disabled={busy || !["off","error"].includes(status)} onClick={()=>void enable()} className="min-h-11 rounded-xl bg-[var(--accent)] px-3 font-semibold text-[var(--dt-on-accent)] disabled:opacity-40">Enable on this device</button>}
      <button type="button" disabled={busy} onClick={()=>void disable(true)} className="min-h-11 rounded-xl border border-white/10 px-3 text-neutral-300 disabled:opacity-40">Disable all devices</button>
    </div>
    <p className="mt-2 leading-5">Alerts remain enabled until you turn them off, including after sign-out. Disable on shared devices. Delivery is best effort.</p>
    {notice && <p role="status" className="mt-2 text-neutral-200">{notice}</p>}
  </details>;
}
