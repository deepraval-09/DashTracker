import { reminderInstant } from "@/lib/reminder-time";
import type { createClient } from "@/lib/supabase/server";

type Client = Awaited<ReturnType<typeof createClient>>;
type Task = { id: string; title: string; completed: boolean; priority: string; due_date: string | null; category: string };
export type Proposal = { kind: string; payload: Record<string, string | boolean | null> };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const categories = ["Personal", "Study", "Work", "Health", "Other"];
const priorities = ["low", "medium", "high"];
const statuses = ["planned", "active", "on-hold", "completed"];

function dateString(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("Invalid date");
  const date = new Date(value + "T12:00:00Z");
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new Error("Invalid date");
  return value;
}
function text(value: unknown, max: number, required = true) {
  if (value === undefined || value === null) {
    if (required) throw new Error("Missing field");
    return "";
  }
  if (typeof value !== "string" || value.trim().length > max || (required && !value.trim())) throw new Error("Invalid text");
  return value.trim();
}
function choice(value: unknown, options: string[], fallback: string) {
  if (value === null || value === undefined) return fallback;
  if (typeof value !== "string" || !options.includes(value)) throw new Error("Invalid selection");
  return value;
}
function localDate(timezone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {timeZone: timezone, year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());
  const part = (type: string) => parts.find(item => item.type === type)?.value ?? "";
  return part("year") + "-" + part("month") + "-" + part("day");
}

export async function readWorkspace(client: Client, userId: string, timezone: string) {
  const today = localDate(timezone);
  const [tasks, events, notes, projects, reminders] = await Promise.all([
    client.from("tasks").select("id,title,completed,priority,due_date,category").eq("user_id", userId)
      .order("completed", {ascending:true}).order("due_date", {ascending:true, nullsFirst:false}).order("created_at",{ascending:false}).limit(30),
    client.from("calendar_events").select("title,event_date,event_time").eq("user_id",userId)
      .gte("event_date",today).order("event_date",{ascending:true}).order("event_time",{ascending:true}).limit(15),
    client.from("notes").select("title,pinned").eq("user_id",userId).order("updated_at",{ascending:false}).limit(12),
    client.from("projects").select("title,status,due_date").eq("user_id",userId).order("updated_at",{ascending:false}).limit(12),
    client.from("dashtracker_reminders").select("title,remind_at").eq("user_id",userId).is("dismissed_at",null).order("remind_at",{ascending:true}).limit(20),
  ]);
  if (tasks.error || events.error || notes.error || projects.error || reminders.error) throw new Error("Workspace could not be loaded");
  const taskRows = (tasks.data ?? []) as Task[];
  const short = <T extends { title: string }>(rows: T[]) => rows.map(row => ({...row,title:row.title.slice(0,180)}));
  const snapshot = {
    today, timezone, now_utc: new Date().toISOString(), now_local: new Intl.DateTimeFormat("en-IN",{timeZone:timezone,dateStyle:"full",timeStyle:"short",hourCycle:"h23"}).format(new Date()),
    scope: "Limited snapshot: up to 30 tasks (unfinished first), 15 events from today onward, 12 note titles, 12 projects, 20 active reminders. Reminder timestamps are UTC. Not an exhaustive list. Note bodies, finance and habits were not fetched.",
    tasks: short(taskRows), events: short(events.data ?? []), notes: short(notes.data ?? []), projects: short(projects.data ?? []), reminders: short(reminders.data ?? []),
  };
  return { snapshot, tasks: taskRows };
}

export const WORKSPACE_TOOLS = [{
  type: "function",
  function: {
    name: "propose_workspace_changes",
    description: "Propose up to four explicitly requested internal workspace changes. No changes happen until the user approves each card. For read-only questions, answer from the supplied snapshot instead. Ask for clarification when a required field is ambiguous.",
    parameters: {
      type: "object",
      properties: {
        actions: {
          type: "array", minItems: 1, maxItems: 4,
          items: {
            type:"object",
            properties: {
              kind:{type:"string",enum:["create_task","set_task_status","create_event","create_note","create_project","create_reminder"]},
              title:{type:"string",description:"Title for new item"},
              task_id:{type:"string",description:"Exact ID from supplied task snapshot; for set_task_status only"},
              completed:{type:"boolean",description:"Desired status for set_task_status"},
              priority:{type:"string",enum:priorities}, category:{type:"string",enum:categories},
              due_date:{type:"string",description:"YYYY-MM-DD; omit if unscheduled"},
              event_date:{type:"string",description:"YYYY-MM-DD; required for create_event"},
              event_time:{type:"string",description:"HH:MM local 24-hour time; omit if unspecified"},
              reminder_date:{type:"string",description:"YYYY-MM-DD in the supplied local time zone; required for create_reminder"},
              reminder_time:{type:"string",description:"HH:MM local 24-hour time; required for create_reminder"},
              notes:{type:"string",description:"Event notes, optional"},
              content:{type:"string",description:"Note body"},
              description:{type:"string",description:"Project description"},
              status:{type:"string",enum:statuses},
            },required:["kind"],additionalProperties:false,
          },
        },
      },required:["actions"],additionalProperties:false,
    }
  }
}];

export function validateProposals(raw: unknown, tasks: Task[], timezone = "Asia/Kolkata"): Proposal[] {
  if (!raw || typeof raw !== "object" || !("actions" in raw) || !Array.isArray(raw.actions) ||
    raw.actions.length < 1 || raw.actions.length > 4) throw new Error("Invalid actions");
  const actions: Proposal[] = [];
  for (const value of raw.actions) {
    if (!value || typeof value !== "object") throw new Error("Invalid action");
    const item = value as Record<string, unknown>;
    switch (item.kind) {
      case "create_task":
        actions.push({kind:item.kind,payload:{title:text(item.title,200),priority:choice(item.priority,priorities,"medium"),
          category:choice(item.category,categories,"Personal"),due_date:dateString(item.due_date)}});
        break;
      case "set_task_status": {
        const task = tasks.find(row=>row.id===item.task_id);
        if (!task || !UUID.test(task.id) || typeof item.completed !== "boolean" || task.completed === item.completed ||
          task.title.length > 500) throw new Error("Task not found or already has that status");
        actions.push({kind:item.kind,payload:{task_id:task.id,title:task.title,expected_completed:task.completed,completed:item.completed}});
        break;
      }
      case "create_event": {
        const date = dateString(item.event_date);
        const time = text(item.event_time,5,false);
        if (!date || (time && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time))) throw new Error("Invalid event date or time");
        actions.push({kind:item.kind,payload:{title:text(item.title,200),event_date:date,event_time:time||null,notes:text(item.notes,1500,false)}});
        break;
      }
      case "create_reminder": {
        const date = text(item.reminder_date,10);
        const time = text(item.reminder_time,5);
        const remindAt = reminderInstant(date,time,timezone);
        actions.push({kind:item.kind,payload:{title:text(item.title,200),remind_at:remindAt}});
        break;
      }
      case "create_note":
        actions.push({kind:item.kind,payload:{title:text(item.title,200),content:text(item.content,4000)}});
        break;
      case "create_project":
        actions.push({kind:item.kind,payload:{title:text(item.title,200),description:text(item.description,2000,false),
          due_date:dateString(item.due_date),status:choice(item.status,statuses,"planned")}});
        break;
      default: throw new Error("Unknown action");
    }
  }
  // Avoid duplicated proposals in one request.
  const keys = actions.map(action=>JSON.stringify(action));
  if (new Set(keys).size !== keys.length) throw new Error("Duplicate action");
  return actions;
}

export function verifiedTimezone(value: unknown) {
  if (typeof value !== "string" || value.length > 80) return "Asia/Kolkata";
  try { new Intl.DateTimeFormat("en-IN",{timeZone:value}); return value; } catch { return "Asia/Kolkata"; }
}
