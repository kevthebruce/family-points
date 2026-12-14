// Family Points: sends push notifications.
// Called by the database (when points, photos etc. are added) and by an hourly schedule.
// Deploy in Supabase: Edge Functions > Deploy a new function > Via Editor, name it "notify", paste this file.

import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2";

// Keep these in step with app.js.
const POINT_LIMIT = 5;
const LOCKDOWN_DAYS = 5;
const TZ = "Europe/London";
const APP_URL = "https://kevthebruce.github.io/family-points/";

const SECRET = Deno.env.get("NOTIFY_SECRET") ?? "";
webpush.setVapidDetails(APP_URL, Deno.env.get("VAPID_PUBLIC_KEY") ?? "", Deno.env.get("VAPID_PRIVATE_KEY") ?? "");

// Admin key: newer projects provide a JSON list of secret keys; older ones a single service_role key.
function serviceKey(): string {
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    const first = keys.default ?? Object.values(keys)[0];
    if (typeof first === "string" && first) return first;
  } catch (_) { /* fall through to the legacy key */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
}
console.log("notify: admin key found:", serviceKey() ? "yes" : "NO", "| vapid keys:", Deno.env.get("VAPID_PUBLIC_KEY") && Deno.env.get("VAPID_PRIVATE_KEY") ? "yes" : "NO");
const db = createClient(Deno.env.get("SUPABASE_URL") ?? "", serviceKey(), { auth: { persistSession: false } });

/* ---------- UK time helpers ---------- */

function londonParts(d: Date) {
  const f = new Intl.DateTimeFormat("en-GB", {
    timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", weekday: "short", hour12: false,
  });
  const p: Record<string, string> = {};
  for (const x of f.formatToParts(d)) p[x.type] = x.value;
  return {
    y: +p.year, m: +p.month, d: +p.day, h: (+p.hour) % 24, min: +p.minute,
    wd: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday),
  };
}
function offsetMs(d: Date) {
  const p = londonParts(d);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.min) - Math.floor(d.getTime() / 60000) * 60000;
}
function londonMidnight(y: number, m: number, d: number) {
  const guess = new Date(Date.UTC(y, m - 1, d));
  return new Date(guess.getTime() - offsetMs(guess));
}
function weekStart(d: Date) {
  const p = londonParts(d);
  return londonMidnight(p.y, p.m, p.d - p.wd); // back to Sunday
}
const fmtTime = (d: Date) => d.toLocaleTimeString("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
const fmtDay = (d: Date) => d.toLocaleDateString("en-GB", { timeZone: TZ, weekday: "long", day: "numeric", month: "short" });
const money = (n: number) => (n < 0 ? "-£" : "£") + Math.abs(n).toFixed(2);

/* ---------- people and sending ---------- */

type Profile = { id: string; name: string; role: string; family_id?: string | null };
async function profiles(): Promise<Profile[]> {
  // "*" so this keeps working whether or not update 4 (family_id) has been run.
  const { data } = await db.from("profiles").select("*");
  return data ?? [];
}

async function send(userIds: string[], title: string, body: string, view = "home") {
  const results: string[] = [];
  if (!userIds.length) return results;
  const { data: subs, error } = await db.from("push_subscriptions").select("*").in("user_id", userIds);
  if (error) { console.error("could not read push_subscriptions:", error.message); return [`read error: ${error.message}`]; }
  console.log(`"${title}": ${subs?.length ?? 0} phone(s) for ${userIds.length} person/people`);
  const payload = JSON.stringify({ title, body, url: APP_URL + "#" + view });
  await Promise.all((subs ?? []).map(async (s) => {
    try {
      const r = await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 86400, urgency: "high" });
      console.log("push sent, status", r.statusCode);
      results.push(`sent ${r.statusCode}`);
    } catch (err) {
      const e = err as { statusCode?: number; body?: string };
      if (e.statusCode === 404 || e.statusCode === 410) await db.from("push_subscriptions").delete().eq("id", s.id); // phone unsubscribed
      console.error("push failed", e.statusCode, e.body ?? String(err));
      results.push(`failed ${e.statusCode ?? ""} ${e.body ?? String(err)}`.trim());
    }
  }));
  return results;
}

/* ---------- rules (mirror the app) ---------- */

async function livePoints(childId: string) {
  const { data } = await db.from("events").select("created_at,status")
    .eq("kind", "point").eq("child_id", childId).neq("status", "cancelled").order("created_at");
  return (data ?? []).map((e) => new Date(e.created_at));
}

function lockdowns(points: Date[]) {
  const byWeek = new Map<number, Date[]>();
  for (const t of points) {
    const k = weekStart(t).getTime();
    byWeek.set(k, [...(byWeek.get(k) ?? []), t]);
  }
  const out: { start: Date; end: Date }[] = [];
  for (const list of byWeek.values()) {
    if (list.length >= POINT_LIMIT) {
      const start = list[POINT_LIMIT - 1];
      out.push({ start, end: new Date(start.getTime() + LOCKDOWN_DAYS * 864e5) });
    }
  }
  return out;
}

/* ---------- what happened → who hears about it ---------- */

// deno-lint-ignore no-explicit-any
async function onChange(table: string, op: string, r: any, old: any) {
  const people = await profiles();
  const name = (id: string) => people.find((p) => p.id === id)?.name ?? "Someone";
  const parents = people.filter((p) => p.role === "parent").map((p) => p.id);
  const kids = people.filter((p) => p.role === "child").map((p) => p.id);

  if (table === "events" && op === "INSERT") {
    if (r.kind === "point" && r.status !== "cancelled") {
      await send([r.child_id], `Behaviour point from ${name(r.created_by)}`, r.note || r.category || "Check the app");
      const thisWeek = (await livePoints(r.child_id)).filter((t) => t >= weekStart(new Date()));
      if (thisWeek.length === POINT_LIMIT) {
        const until = fmtDay(new Date(Date.now() + LOCKDOWN_DAYS * 864e5));
        await send(parents, `${name(r.child_id)} has hit ${POINT_LIMIT} points`, `Turn on Downtime in Screen Time. Lockdown runs until ${until}.`);
        await send([r.child_id], `That's ${POINT_LIMIT} points this week`, `Your phone goes into lockdown until ${until}.`);
      }
    } else if (r.kind === "shoutout") {
      await send([r.child_id], `Shout-out from ${name(r.created_by)} 🌟`, r.note || "Well done!");
    } else if (r.kind === "chore" && r.status === "pending") {
      await send(parents, `Chore photo from ${name(r.child_id)}`, `${r.note || "Chore done"}. Tap to check.`, "review");
    } else if (r.kind === "room" && r.status === "pending") {
      await send(parents, `Room photo from ${name(r.child_id)}`, "Tap to pass or fail.", "review");
    }
  }

  if (table === "events" && op === "UPDATE" && old && old.status === "pending" && r.status !== old.status) {
    // A short note from Mum or Dad (update 4, section 8), e.g. "Looks great, thank you". Shown instead of the stock wording.
    const said = r.review_note ? `${name(r.reviewed_by)}: ${r.review_note}` : "";
    if (r.kind === "chore" && r.status === "approved") {
      const amt = Number(r.amount || 0);
      await send([r.child_id], amt > 0 ? `Chore approved: ${money(amt)} added` : "Chore approved", said || (amt > 0 ? (r.note || "Nice work") : `Thanks for: ${r.note || "your chore"}`));
    } else if (r.kind === "chore" && r.status === "rejected") {
      await send([r.child_id], "Chore not approved", said || r.note || "Ask Mum or Dad why");
    } else if (r.kind === "room" && r.status === "passed") {
      await send([r.child_id], "Room check passed ✓", said || "Nice one. See you next Sunday.");
    } else if (r.kind === "room" && r.status === "failed") {
      await send([r.child_id], "Room check failed", said || "Your room wasn't up to standard.");
    }
  }

  if (table === "cases" && op === "INSERT") {
    await send(kids, "❓ Who did this?", `${r.note || "Mum or Dad need an answer"}. Answer by ${fmtTime(new Date(r.deadline))}.`);
  }

  if (table === "case_answers" && op === "INSERT" && r.answer === "me") {
    const { data: c } = await db.from("cases").select("note").eq("id", r.case_id).single();
    await send(parents, `${name(r.child_id)} owned up`, c?.note || "Who did this?", "home");
  }
}

const URGENCY: Record<string, string> = { today: "Needed today", soon: "This week", no_rush: "No rush" };

// Requests from the girls. Only people in the same family hear about them.
// deno-lint-ignore no-explicit-any
async function onRequest(op: string, r: any, old: any) {
  const people = (await profiles()).filter((p) => !r.family_id || p.family_id === r.family_id);
  const name = (id: string) => people.find((p) => p.id === id)?.name ?? "Mum or Dad";
  const parents = people.filter((p) => p.role === "parent").map((p) => p.id);

  if (op === "INSERT" && r.status === "open") {
    const body = [URGENCY[r.urgency] ?? "", r.note ?? "", r.photo_path ? "Photo attached" : ""].filter(Boolean).join(". ");
    // If she chose one parent (e.g. "talk to Mum"), only that parent hears about it.
    const to = r.to_parent && parents.includes(r.to_parent) ? [r.to_parent] : parents;
    await send(to, `Request from ${name(r.child_id)}: ${r.item}`, body || "Tap to see it.", "requests");
    return;
  }
  if (op !== "UPDATE" || !old) return;
  const by = name(r.handled_by);
  if (r.status !== old.status) {
    const talk = r.kind === "talk";
    if (r.status === "on_it") await send([r.child_id], talk ? `${by} will come and find you` : `${by} is dealing with it`, r.item, "requests");
    else if (r.status === "done" && !talk) await send([r.child_id], `Done: ${r.item}`, r.reply || `${by} has sorted this.`, "requests");
    else if (r.status === "declined") await send([r.child_id], `Not this time: ${r.item}`, r.reply || `Talk to ${by} about it.`, "requests");
  } else if (r.reply && r.reply !== old.reply && r.status !== "cancelled") {
    await send([r.child_id], r.kind === "talk" ? `${by} would love to talk` : `Note from ${by}`, r.kind === "talk" ? r.reply : `${r.item}: ${r.reply}`, "requests");
  }
}

// "What's new" notes from Mum or Dad (update 5). Everyone else in the family hears about it.
// deno-lint-ignore no-explicit-any
async function onAnnouncement(r: any) {
  const others = (await profiles()).filter((p) => p.id !== r.created_by && (!r.family_id || p.family_id === r.family_id));
  await send(others.map((p) => p.id), `New in Points: ${r.title}`, r.body || "Open the app to see it.", "home");
}

// Finished requests and their photos are deleted after this many days.
const REQUEST_KEEP_DAYS = 90;
async function tidyRequests() {
  const cutoff = new Date(Date.now() - REQUEST_KEEP_DAYS * 864e5).toISOString();
  const { data, error } = await db.from("requests").select("id,photo_path")
    .in("status", ["done", "declined", "cancelled"]).lt("updated_at", cutoff).limit(500);
  if (error || !data?.length) return;
  const photos = data.map((r) => r.photo_path).filter(Boolean);
  if (photos.length) {
    const { error: e } = await db.storage.from("request-photos").remove(photos);
    if (e) { console.error("could not delete old request photos:", e.message); return; }
  }
  await db.from("requests").delete().in("id", data.map((r) => r.id));
  console.log(`tidied ${data.length} old request(s), ${photos.length} photo(s)`);
}

// Runs every hour: Sunday 11am room reminder, and "lockdown over" reminders.
async function tick() {
  const now = new Date();
  const p = londonParts(now);
  const people = await profiles();
  const parents = people.filter((x) => x.role === "parent").map((x) => x.id);
  const kids = people.filter((x) => x.role === "child");

  if (p.h === 3) await tidyRequests();

  if (p.wd === 0 && p.h === 11) {
    await send(kids.map((k) => k.id), "Room check today 📷", "Send your room photo in the app by 3:30pm.");
  }

  for (const k of kids) {
    for (const l of lockdowns(await livePoints(k.id))) {
      if (l.end <= now && l.end.getTime() > now.getTime() - 3600e3) {
        await send(parents, `${k.name}'s lockdown is over`, "Turn Downtime off in Screen Time.");
        await send([k.id], "Lockdown over", "Mum or Dad will switch your phone back to normal.");
      }
    }
  }
}

Deno.serve(async (req) => {
  if (!SECRET || req.headers.get("x-notify-secret") !== SECRET) return new Response("forbidden", { status: 403 });
  try {
    const body = await req.json();
    if (body.action === "tick") await tick();
    else if (body.action === "test") {
      const results = await send([body.user_id], "Test notification", "Notifications are working 🎉");
      return new Response(JSON.stringify({ adminKey: serviceKey() ? "found" : "missing", results }), { headers: { "Content-Type": "application/json" } });
    }
    else if (body.table === "announcements" && body.op === "INSERT") await onAnnouncement(body.record);
    else if (body.table === "requests") await onRequest(body.op, body.record, body.old);
    else await onChange(body.table, body.op, body.record, body.old);
    return new Response("ok");
  } catch (err) {
    console.error(err);
    return new Response(String(err), { status: 500 });
  }
});
