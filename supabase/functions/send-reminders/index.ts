// Life Quest reminder sender (Supabase Edge Function "send-reminders").
//
// - Called every 5 minutes by pg_cron (see supabase/reminders.sql) with an empty body:
//   sends due task reminders and the daily check-in to everyone with notifications on.
// - Called from the app with { "test": true } by a logged-in user: sends a test
//   notification to that user's devices.
//
// Needs secrets VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY (Edge Functions → Secrets).
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided automatically.

import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import webpush from 'npm:web-push@3.6.7';

const SITE = 'https://jeroengrobnedap.github.io/life-quest/';
const WINDOW_MINUTES = 30; // still send if the cron run is a bit late
const XP: Record<string, number> = { easy: 10, medium: 25, hard: 50, impossible: 100, legendary: 500 };

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});
webpush.setVapidDetails(SITE, Deno.env.get('VAPID_PUBLIC_KEY')!, Deno.env.get('VAPID_PRIVATE_KEY')!);

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

// ---------- dates & schedules (same rules as js/logic.js) ----------
const pad = (n: number) => String(n).padStart(2, '0');
const parseDate = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const dateStr = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (s: string, n: number) => { const d = parseDate(s); d.setDate(d.getDate() + n); return dateStr(d); };
const maxDate = (...ds: (string | undefined | null)[]) => ds.filter(Boolean).sort().pop() as string;

// deno-lint-ignore no-explicit-any
type Task = any;
// deno-lint-ignore no-explicit-any
type Completion = any;

function isScheduled(t: Task, ds: string) {
  const d = parseDate(ds);
  switch (t.type) {
    case 'daily': return true;
    case 'weekly': return (t.days || []).includes(d.getDay());
    case 'monthly': {
      const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      return d.getDate() === Math.min(t.dayOfMonth || 1, last);
    }
    case 'once': return t.dueDate === ds;
    default: return false;
  }
}

function localNow(tz: string) {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date());
  } catch {
    return localNow('Europe/Amsterdam');
  }
  const g = (type: string) => parts.find(p => p.type === type)!.value;
  return { date: `${g('year')}-${g('month')}-${g('day')}`, minutes: +g('hour') * 60 + +g('minute') };
}

const toMinutes = (hhmm?: string) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm || '');
  return m ? +m[1] * 60 + +m[2] : null;
};

// ---------- sending ----------
// Claim a reminder key so it's only ever sent once (primary key on user_id + key)
async function claim(userId: string, key: string) {
  const { error } = await db.from('reminder_log').insert({ user_id: userId, key });
  return !error;
}

async function sendToUser(userId: string, payload: Record<string, string>) {
  const { data: subs } = await db.from('push_subscriptions').select('endpoint, subscription').eq('user_id', userId);
  let sent = 0;
  const errors: string[] = [];
  for (const s of subs || []) {
    try {
      await webpush.sendNotification(s.subscription, JSON.stringify({ url: SITE, ...payload }), { TTL: 3600 });
      sent++;
    } catch (e) {
      // deno-lint-ignore no-explicit-any
      const code = (e as any)?.statusCode;
      if (code === 404 || code === 410) await db.from('push_subscriptions').delete().eq('endpoint', s.endpoint);
      else errors.push(`${code || ''} ${(e as Error).message}`.trim());
    }
  }
  return { sent, errors };
}

// deno-lint-ignore no-explicit-any
async function processUser(userId: string, data: any) {
  const { date, minutes } = localNow(data?.settings?.timezone || 'Europe/Amsterdam');
  const tasks: Task[] = (data?.tasks || []).filter((t: Task) => !t.deleted);
  const comps: Completion[] = (data?.completions || []).filter((c: Completion) => !c.deleted);
  const handled = (t: Task, d: string) => t.type === 'once'
    ? comps.some(c => c.taskId === t.id)
    : comps.some(c => c.taskId === t.id && c.date === d);
  // Paused: away/holiday for this task, or a low-energy day (only Easy tasks stay on)
  // deno-lint-ignore no-explicit-any
  const away = (data?.away || []).filter((a: any) => !a.deleted);
  // deno-lint-ignore no-explicit-any
  const lowDays = new Set((data?.lowEnergy || []).filter((x: any) => !x.deleted && x.on).map((x: any) => x.date));
  const pausedOn = (t: Task, d: string) =>
    // deno-lint-ignore no-explicit-any
    away.some((a: any) => d >= a.from && d <= a.to && (a.all || (a.taskIds || []).includes(t.id))) ||
    (lowDays.has(d) && t.difficulty !== 'easy' && !(t.easier?.text && t.easier.difficulty === 'easy'));
  // On a low-energy day the reminder is for the easier version
  const lowEasy = (t: Task) => lowDays.has(date) && t.difficulty !== 'easy' && t.easier?.text && t.easier.difficulty === 'easy';
  const paused = (t: Task) => pausedOn(t, date);
  const due = (hhmm?: string) => {
    const m = toMinutes(hhmm);
    return m != null && minutes >= m && minutes < m + WINDOW_MINUTES;
  };
  let sent = 0;

  // Per-task reminders
  for (const t of tasks) {
    if (!t.reminderTime || !isScheduled(t, date) || handled(t, date) || paused(t) || !due(t.reminderTime)) continue;
    if (!(await claim(userId, `task:${t.id}:${date}`))) continue;
    sent += (await sendToUser(userId, {
      title: `⏰ ${t.title}`,
      body: lowEasy(t) ? `🪶 ${t.easier.text}: +${XP.easy} XP is waiting for you` : `+${XP[t.difficulty] || 10} XP is waiting for you`,
      tag: `task-${t.id}`,
      url: `${SITE}?remind=${encodeURIComponent(t.id)}&date=${date}`,
    })).sent;
  }

  // Snoozed reminders ("remind me again in 30 min")
  const nowMs = Date.now();
  // deno-lint-ignore no-explicit-any
  for (const sn of (data?.snoozes || []).filter((x: any) => !x.deleted && x.until)) {
    const until = Date.parse(sn.until);
    if (!(until <= nowMs && nowMs - until < WINDOW_MINUTES * 60000)) continue;
    const t = tasks.find(x => x.id === sn.taskId);
    if (!t || handled(t, sn.date)) continue;
    if (!(await claim(userId, `snooze:${sn.id}`))) continue;
    sent += (await sendToUser(userId, {
      title: `⏰ ${t.title}`,
      body: `Snoozed reminder. +${XP[t.difficulty] || 10} XP is still waiting`,
      tag: `task-${t.id}`,
      url: `${SITE}?remind=${encodeURIComponent(t.id)}&date=${sn.date}`,
    })).sent;
  }

  // Daily check-in
  const r = data?.settings?.reminders || {};
  if (r.daily !== false && due(r.dailyTime || '09:00')) {
    const open = tasks.filter(t => isScheduled(t, date) && !handled(t, date) && !paused(t)).length;
    let backlog = 0;
    for (const t of tasks) {
      if (t.type === 'once') { if (t.dueDate && t.dueDate < date && !handled(t, t.dueDate) && !pausedOn(t, t.dueDate)) backlog++; continue; }
      const last = comps.filter(c => c.taskId === t.id && (c.kind !== 'moved' || c.movedTo >= date)).map(c => c.date).sort().pop();
      let d = maxDate(t.createdDate, t.scheduleFrom, last ? addDays(last, 1) : null, addDays(date, -60));
      for (; d < date; d = addDays(d, 1)) if (isScheduled(t, d) && !pausedOn(t, d)) { backlog++; break; }
    }
    if ((open || backlog) && await claim(userId, `daily:${date}`)) {
      const parts = [];
      if (open) parts.push(`${open} ${open === 1 ? 'task' : 'tasks'} today`);
      if (backlog) parts.push(`${backlog} waiting in your backlog`);
      sent += (await sendToUser(userId, {
        title: '☀️ Your Life Quest for today',
        body: `${parts.join(' · ')}. One small step is enough.`,
        tag: 'daily',
      })).sent;
    }
  }

  // Weekly recap: Sunday 19:00, if anything was done this week
  if (r.weekly !== false && parseDate(date).getDay() === 0 && due('19:00')) {
    const ws = addDays(date, -6);
    const active = comps.some(c => (c.doneOn || c.date) >= ws && (c.doneOn || c.date) <= date && c.kind !== 'moved');
    if (active && await claim(userId, `weekly:${date}`)) {
      sent += (await sendToUser(userId, {
        title: '📅 Your weekly recap is ready',
        body: 'Take a look at what you did this week. Every week counts 💜',
        tag: 'weekly',
        url: `${SITE}?recap=${ws}`,
      })).sent;
    }
  }
  return sent;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  // deno-lint-ignore no-explicit-any
  let body: any = {};
  try { body = await req.json(); } catch { /* empty body from cron */ }

  try {
    if (body?.test) {
      const jwt = (req.headers.get('Authorization') || '').replace(/^Bearer /, '');
      const { data: { user } } = await db.auth.getUser(jwt);
      if (!user) return json({ error: 'Not logged in' }, 401);
      const r = await sendToUser(user.id, {
        title: 'Life Quest 🔔',
        body: 'Test notification: your reminders work!',
        tag: 'test',
      });
      if (!r.sent) return json({ sent: 0, error: r.errors[0] || 'No devices with notifications turned on' });
      return json(r);
    }

    const { data: subs, error: e1 } = await db.from('push_subscriptions').select('user_id');
    if (e1) throw e1;
    const users = [...new Set((subs || []).map(s => s.user_id))];
    if (!users.length) return json({ ok: true, sent: 0 });

    const { data: rows, error: e2 } = await db.from('life_quest').select('user_id, data').in('user_id', users);
    if (e2) throw e2;
    let sent = 0;
    for (const row of rows || []) sent += await processUser(row.user_id, row.data);

    // Tidy up old reminder log entries
    await db.from('reminder_log').delete().lt('sent_at', new Date(Date.now() - 7 * 86400000).toISOString());
    return json({ ok: true, sent });
  } catch (e) {
    return json({ error: (e as Error).message || String(e) }, 500);
  }
});
