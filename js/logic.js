// Pure game logic: dates, schedules, XP, levels, backlog and achievements.

export const DIFFICULTY = {
  easy:       { label: 'Easy',       xp: 10,  color: '#4ade80' },
  medium:     { label: 'Medium',     xp: 25,  color: '#facc15' },
  hard:       { label: 'Hard',       xp: 50,  color: '#fb923c' },
  impossible: { label: 'Impossible', xp: 100, color: '#f87171' },
};

// Monday-first, using JS getDay() numbers (0 = Sunday)
export const WEEKDAYS = [
  { d: 1, short: 'Mon', long: 'Monday' },
  { d: 2, short: 'Tue', long: 'Tuesday' },
  { d: 3, short: 'Wed', long: 'Wednesday' },
  { d: 4, short: 'Thu', long: 'Thursday' },
  { d: 5, short: 'Fri', long: 'Friday' },
  { d: 6, short: 'Sat', long: 'Saturday' },
  { d: 0, short: 'Sun', long: 'Sunday' },
];

const BACKLOG_LOOKBACK_DAYS = 60;

// ---------- dates (local, as 'YYYY-MM-DD') ----------
export function dateStr(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
export const today = () => dateStr();
export function parseDate(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}
export function addDays(s, n) {
  const d = parseDate(s);
  d.setDate(d.getDate() + n);
  return dateStr(d);
}
export function weekStart(s) {
  const day = parseDate(s).getDay();
  return addDays(s, -((day + 6) % 7));
}
export function fmtDate(s, long = false) {
  return parseDate(s).toLocaleDateString('en-GB', long
    ? { weekday: 'long', day: 'numeric', month: 'long' }
    : { weekday: 'short', day: 'numeric', month: 'short' });
}
export function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

// ---------- schedules ----------
export function isScheduled(task, ds) {
  const d = parseDate(ds);
  switch (task.type) {
    case 'daily': return true;
    case 'weekly': return (task.days || []).includes(d.getDay());
    case 'monthly': {
      const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      return d.getDate() === Math.min(task.dayOfMonth || 1, last);
    }
    case 'once': return task.dueDate === ds;
    default: return false;
  }
}

export function scheduleLabel(task) {
  switch (task.type) {
    case 'daily': return 'Every day';
    case 'weekly': {
      const days = task.days || [];
      if (days.length === 7) return 'Every day';
      return 'Every ' + WEEKDAYS.filter(w => days.includes(w.d)).map(w => w.short).join(', ');
    }
    case 'monthly': return `Monthly on the ${ordinal(task.dayOfMonth || 1)}`;
    case 'once': return task.dueDate ? `Due ${fmtDate(task.dueDate)}` : 'Any time';
    default: return '';
  }
}

// ---------- state helpers ----------
export const liveTasks = s => s.tasks.filter(t => !t.deleted);
export const liveCompletions = s => s.completions.filter(c => !c.deleted);

const findCompletion = (s, taskId, date) =>
  s.completions.find(c => !c.deleted && c.taskId === taskId && c.date === date);
const onceCompletion = (s, taskId) =>
  s.completions.find(c => !c.deleted && c.taskId === taskId);

// Items due on a given day (recurring + one-time tasks with that due date)
export function todayItems(s, ds) {
  return liveTasks(s)
    .filter(t => isScheduled(t, ds))
    .map(t => ({ task: t, date: ds, done: t.type === 'once' ? onceCompletion(s, t.id) : findCompletion(s, t.id, ds) }))
    .filter(i => !i.done || i.done.kind !== 'skipped');
}

// One-time tasks without a due date: open ones, plus ones finished today (so they can be undone)
export function anytimeItems(s, ds) {
  return liveTasks(s)
    .filter(t => t.type === 'once' && !t.dueDate)
    .map(t => ({ task: t, date: ds, done: onceCompletion(s, t.id) }))
    .filter(i => !i.done || (i.done.kind === 'done' && i.done.doneOn === ds));
}

// Missed items. For recurring tasks: one entry per task, covering every missed
// occurrence since it was last done/let go. Doing it clears all of them.
export function backlogItems(s, ds) {
  const out = [];
  const floor = addDays(ds, -BACKLOG_LOOKBACK_DAYS);
  for (const t of liveTasks(s)) {
    if (t.type === 'once') {
      if (t.dueDate && t.dueDate < ds && !onceCompletion(s, t.id)) out.push({ task: t, date: t.dueDate, count: 1 });
      continue;
    }
    let start = [t.createdDate || ds, t.scheduleFrom || '', floor].sort().pop();
    const handled = s.completions
      .filter(c => !c.deleted && c.taskId === t.id)
      .map(c => c.date).sort().pop();
    if (handled && addDays(handled, 1) > start) start = addDays(handled, 1);
    const missed = [];
    for (let d = start; d < ds; d = addDays(d, 1)) if (isScheduled(t, d)) missed.push(d);
    if (missed.length) out.push({ task: t, date: missed[missed.length - 1], count: missed.length });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

// ---------- stats & levels ----------
export function levelInfo(xp) {
  let level = 1, need = 100, rem = xp;
  while (rem >= need) { rem -= need; level++; need = 100 + (level - 1) * 50; }
  return { level, into: rem, need };
}

function bestRun(dailyXP, threshold) {
  const days = Object.keys(dailyXP).filter(d => dailyXP[d] >= threshold).sort();
  let best = 0, run = 0, prev = null;
  for (const d of days) {
    run = prev && addDays(prev, 1) === d ? run + 1 : 1;
    best = Math.max(best, run);
    prev = d;
  }
  return best;
}

export function computeStats(s) {
  const done = liveCompletions(s).filter(c => c.kind === 'done');
  const dailyXP = {}, dailyCount = {}, byDiff = { easy: 0, medium: 0, hard: 0, impossible: 0 };
  let totalXP = 0;
  for (const c of done) {
    totalXP += c.xp;
    dailyXP[c.doneOn] = (dailyXP[c.doneOn] || 0) + c.xp;
    dailyCount[c.doneOn] = (dailyCount[c.doneOn] || 0) + 1;
    if (byDiff[c.difficulty] != null) byDiff[c.difficulty]++;
  }
  const t = today();
  let d = (dailyXP[t] || 0) > 0 ? t : addDays(t, -1), streak = 0;
  while ((dailyXP[d] || 0) > 0) { streak++; d = addDays(d, -1); }

  const stats = {
    totalXP, dailyXP, dailyCount, byDiff, streak,
    taskCount: done.length,
    impossibleCount: byDiff.impossible,
    backlogCleared: done.filter(c => c.fromBacklog).length,
    maxDayXP: Math.max(0, ...Object.values(dailyXP)),
    bestRun50: bestRun(dailyXP, 50),
  };
  stats.level = levelInfo(totalXP).level;
  return stats;
}

// ---------- achievements ----------
export const ACHIEVEMENTS = [
  { id: 'first',     icon: '🌱', name: 'First Step',            desc: 'Complete your first task',              target: 1,     value: s => s.taskCount },
  { id: 'roll3',     icon: '🔥', name: 'On a Roll',             desc: 'Earn 50+ XP a day, 3 days in a row',    target: 3,     value: s => s.bestRun50 },
  { id: 'roll7',     icon: '⚡', name: 'Unstoppable',           desc: 'Earn 50+ XP a day, 7 days in a row',    target: 7,     value: s => s.bestRun50 },
  { id: 'roll30',    icon: '👑', name: 'Legendary',             desc: 'Earn 50+ XP a day, 30 days in a row',   target: 30,    value: s => s.bestRun50 },
  { id: 'day100',    icon: '💯', name: 'Century',               desc: 'Earn 100 XP in a single day',           target: 100,   value: s => s.maxDayXP },
  { id: 'day250',    icon: '🚀', name: 'Power Day',             desc: 'Earn 250 XP in a single day',           target: 250,   value: s => s.maxDayXP },
  { id: 'imp1',      icon: '⛰️', name: 'Mountain Mover',        desc: 'Complete an Impossible task',           target: 1,     value: s => s.impossibleCount },
  { id: 'imp10',     icon: '🏔️', name: 'Impossible is Nothing', desc: 'Complete 10 Impossible tasks',          target: 10,    value: s => s.impossibleCount },
  { id: 'backlog10', icon: '🧹', name: 'Backlog Buster',        desc: 'Finish 10 tasks from your backlog',     target: 10,    value: s => s.backlogCleared },
  { id: 'tasks100',  icon: '✅', name: 'Centurion',             desc: 'Complete 100 tasks',                    target: 100,   value: s => s.taskCount },
  { id: 'lvl5',      icon: '⭐', name: 'Level 5',               desc: 'Reach level 5',                         target: 5,     value: s => s.level },
  { id: 'lvl10',     icon: '🌟', name: 'Level 10',              desc: 'Reach level 10',                        target: 10,    value: s => s.level },
  { id: 'lvl25',     icon: '💫', name: 'Level 25',              desc: 'Reach level 25',                        target: 25,    value: s => s.level },
  { id: 'xp1k',      icon: '🥉', name: '1,000 XP',              desc: 'Earn 1,000 XP in total',                target: 1000,  value: s => s.totalXP },
  { id: 'xp5k',      icon: '🥈', name: '5,000 XP',              desc: 'Earn 5,000 XP in total',                target: 5000,  value: s => s.totalXP },
  { id: 'xp10k',     icon: '🥇', name: '10,000 XP',             desc: 'Earn 10,000 XP in total',               target: 10000, value: s => s.totalXP },
];
