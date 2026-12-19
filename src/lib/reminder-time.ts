// Convert an explicitly chosen wall-clock date and time to UTC in the
// supplied IANA zone. Reject nonexistent/ambiguous local times (DST).
export function reminderInstant(date: string, time: string, timezone: string, now = new Date()) {
  const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : "";
  const calendarDate = new Date(cleanDate+"T12:00:00Z");
  if(!Number.isFinite(calendarDate.getTime()) || calendarDate.toISOString().slice(0,10)!==cleanDate) throw new Error("Invalid reminder date");
  if (!cleanDate || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error("Invalid reminder date or time");
  const wall = Date.parse(cleanDate + "T" + time + ":00Z");
  if (!Number.isFinite(wall)) throw new Error("Invalid reminder date");
  const formatter = new Intl.DateTimeFormat("en-CA", {timeZone:timezone,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"});
  function localMillis(instant: number) {
    const parts = formatter.formatToParts(new Date(instant));
    const part = (type: string) => parts.find(item => item.type === type)?.value ?? "";
    return Date.parse(part("year")+"-"+part("month")+"-"+part("day")+"T"+part("hour")+":"+part("minute")+":"+part("second")+"Z");
  }
  const offsets = new Set([wall-86400000,wall,wall+86400000].map(instant=>localMillis(instant)-instant));
  const candidates = [...offsets].map(offset=>wall-offset).filter(instant=>localMillis(instant)===wall);
  if(candidates.length!==1 || candidates[0]<=now.getTime()) throw new Error("Reminder time is past, ambiguous or nonexistent");
  return new Date(candidates[0]).toISOString();
}

