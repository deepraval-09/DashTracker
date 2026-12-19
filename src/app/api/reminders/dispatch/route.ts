import { timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import * as webpush from "web-push";

export const maxDuration = 60;
// No runtime segment export: Next.js Cache Components uses Node by default.

type Delivery = {
  reminder_id: string;
  subscription_id: string;
  lease: string;
  endpoint: string;
  p256dh: string;
  auth_key: string;
};
type Outcome = "sent" | "retry" | "failed" | "gone";

function reply(status: number, data: object) {
  return Response.json(data, {status,headers:{"Cache-Control":"no-store"}});
}

function equalSecret(provided: string, expected: string) {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a,b);
}

function permittedEndpoint(value: string) {
  try {
    const url = new URL(value);
    const host = url.hostname;
    return value.length<=2048 && url.protocol==="https:" && !url.username && !url.password &&
      !url.port && !url.hash && (host.endsWith(".push.apple.com") ||
      host==="push.apple.com" || host==="fcm.googleapis.com" ||
      host==="updates.push.services.mozilla.com" || /^updates\.autopush\.web\.services\.mozilla\.com$/.test(host));
  } catch { return false; }
}

async function deliver(row: Delivery): Promise<Outcome> {
  // VAPID traffic is limited to known push providers, never arbitrary user URLs.
  if (!permittedEndpoint(row.endpoint) || !/^[A-Za-z0-9_-]{87}$/.test(row.p256dh) ||
      !/^[A-Za-z0-9_-]{22}$/.test(row.auth_key)) return "failed";
  try {
    await webpush.sendNotification(
      {endpoint:row.endpoint,keys:{p256dh:row.p256dh,auth:row.auth_key}},
      JSON.stringify({tag:"dt-"+row.reminder_id}),
      {TTL:120,urgency:"normal",timeout:7000}
    );
    return "sent";
  } catch (error) {
    const status = (error as {statusCode?:unknown})?.statusCode;
    if (status===404 || status===410) return "gone";
    if (typeof status==="number" && status>=400 && status<500 && status!==429 && status!==408) return "failed";
    return "retry";
  }
}

export async function POST(request: Request) {
  const secret=process.env.DASHTRACKER_PUSH_DISPATCH_SECRET?.trim();
  if (!secret || secret.length<32) return reply(503,{error:"Push worker not configured"});
  if (!equalSecret(request.headers.get("authorization")??"", "Bearer "+secret)) return reply(401,{error:"Unauthorized"});

  const url=process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key=process.env.DASHTRACKER_SUPABASE_SERVER_KEY?.trim();
  const owner=process.env.DASHTRACKER_AI_USER_ID?.trim();
  const vapidPublic=process.env.NEXT_PUBLIC_DASHTRACKER_VAPID_PUBLIC_KEY?.trim();
  const vapidPrivate=process.env.DASHTRACKER_VAPID_PRIVATE_KEY?.trim();
  const subject=process.env.DASHTRACKER_VAPID_SUBJECT?.trim();
  if (!url || !key || !owner || !vapidPublic || !vapidPrivate || !subject || !subject.startsWith("mailto:")) {
    return reply(503,{error:"Push worker not configured"});
  }
  try {
    webpush.setVapidDetails(subject,vapidPublic,vapidPrivate);
    const db=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
    const {data,error}=await db.rpc("dt_push_claim",{p_owner:owner});
    if (error || !Array.isArray(data)) return reply(503,{error:"Could not claim deliveries"});
    const rows=data as Delivery[];
    let sent=0;
    let notSent=0;
    let unrecorded=0;
    // A bounded batch; concurrency remains two so each request has a small time budget.
    for(let i=0;i<rows.length;i+=2) {
      await Promise.all(rows.slice(i,i+2).map(async row=>{
        const outcome=await deliver(row);
        if(outcome==="sent") sent++; else notSent++;
        const {data:finished,error:finishError}=await db.rpc("dt_push_finish",{
          p_reminder:row.reminder_id,p_subscription:row.subscription_id,p_lease:row.lease,p_outcome:outcome
        });
        if(finishError || finished!==true) unrecorded++;
      }));
    }
    return reply(unrecorded?503:200,{claimed:rows.length,sent,notSent,unrecorded});
  } catch {
    // Never include subscription URLs, credentials or provider error bodies in logs or responses.
    return reply(503,{error:"Push worker unavailable"});
  }
}
