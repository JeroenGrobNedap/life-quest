// Pure game logic: dates, schedules, XP, levels, backlog, goals and achievements.
//
// Every scheduled task on a day gets one status (see occStatus):
//   done · partial                 → counts as done
//   skip-free · away · rest · moved → neutral: no backlog, doesn't break streaks, left out of %
//   skip · missed                  → counts as missed for streaks and %
//   open                           → today/future, not decided yet

export const DIFFICULTY = {
  easy:       { label: 'Easy',       xp: 10,  color: '#4ade80' },
  medium:     { label: 'Medium',     xp: 25,  color: '#facc15' },
  hard:       { label: 'Hard',       xp: 50,  color: '#fb923c' },
  impossible: { label: 'Impossible', xp: 100, color: '#f87171' },
  legendary:  { label: 'Legendary',  xp: 500, color: '#e879f9' },
};
export const HONEST_XP = 5;
// Optional easier / harder versions of a task. The task's own name and difficulty
// are the normal version; t.easier / t.harder are { text, difficulty } or null.
export const VERSIONS = {
  easy:   { icon: '🪶', label: 'Easier' },
  normal: { icon: '✓',  label: 'Normal' },
  hard:   { icon: '💪', label: 'Harder' },
};
const VERSION_ORDER = ['easy', 'normal', 'hard'];
export function taskVersions(t) {
  const out = [];
  if (t.easier?.text) out.push({ key: 'easy', text: t.easier.text, difficulty: t.easier.difficulty });
  out.push({ key: 'normal', text: t.title, difficulty: t.difficulty });
  if (t.harder?.text) out.push({ key: 'hard', text: t.harder.text, difficulty: t.harder.difficulty });
  return out.map(v => ({ ...v, xp: DIFFICULTY[v.difficulty]?.xp || 10 }));
}
export const versionRank = key => VERSION_ORDER.indexOf(key || 'normal');

export const partialXP = diff => Math.round((DIFFICULTY[diff]?.xp || 10) / 2);
export const GOAL_XP_MULTIPLIER = 5;
export const goalReward = g => (DIFFICULTY[g.difficulty]?.xp || 10) * GOAL_XP_MULTIPLIER;

export const DEFAULT_SKIP_REASONS = [
  { id: 'nothome', icon: '🏠', label: 'Not home' },
  { id: 'energy',  icon: '🔋', label: 'Low energy / sick' },
  { id: 'time',    icon: '⏰', label: 'No time' },
  { id: 'notneeded', icon: '🚫', label: 'Not needed' },
  { id: 'other',   icon: '✏️', label: 'Other' },
];
export function skipReason(s, id) {
  if (!id || id === 'letgo') return { id: 'letgo', icon: '🕊️', label: 'Let go' };
  return (s.settings?.skipReasons || []).find(r => r.id === id)
    || DEFAULT_SKIP_REASONS.find(r => r.id === id)
    || { id, icon: '⤼', label: 'Skipped' };
}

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
// A new day starts at 6:00, so staying up until 1am still counts as the same day
export const DAY_START_HOUR = 6;
export const today = () => dateStr(new Date(Date.now() - DAY_START_HOUR * 3600e3));
export function parseDate(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}
export function addDays(s, n) {
  const d = parseDate(s);
  d.setDate(d.getDate() + n);
  return dateStr(d);
}
export function daysBetween(a, b) {
  return Math.round((parseDate(b) - parseDate(a)) / 86400000);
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
const maxDate = (...ds) => ds.filter(Boolean).sort().pop();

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
// First day a recurring task "counts" (creation / last schedule change)
const taskStart = t => maxDate(t.createdDate, t.scheduleFrom);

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
export const liveGoals = s => (s.goals || []).filter(g => !g.deleted);
export const liveAway = s => (s.away || []).filter(a => !a.deleted);
export const liveCompletions = s => s.completions.filter(c => !c.deleted);
export const liveRoutines = s => (s.routines || []).filter(r => !r.deleted);

// Parts of the day. A task (or routine) without one shows under "Whenever".
export const DAY_PARTS = [
  { key: 'morning',   icon: '🌅', label: 'Morning' },
  { key: 'afternoon', icon: '☀️', label: 'Afternoon' },
  { key: 'evening',   icon: '🌙', label: 'Evening' },
  { key: '',          icon: '🕊️', label: 'Whenever today' },
];
export const currentDayPart = (h = new Date().getHours()) => h < DAY_START_HOUR ? 'evening' : h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening';
export const ROUTINE_BONUS = 10;
// The routine a task belongs to (a task is in at most one)
export const routineOf = (s, taskId) => liveRoutines(s).find(r => (r.taskIds || []).includes(taskId));
export const isLowEnergy = (s, ds) => (s.lowEnergy || []).some(x => !x.deleted && x.on && x.date === ds);

// ---------- index: fast lookups for one state snapshot ----------
const RANK = { done: 4, partial: 3, skipped: 2, moved: 1 };
const GOOD = new Set(['done', 'partial']);
const BAD = new Set(['skip', 'missed']);
const NEUTRAL = new Set(['skip-free', 'away', 'rest', 'moved']);

export function buildIndex(s) {
  const byKey = new Map();  // taskId|date → most important completion
  const byTask = new Map(); // taskId → completions
  for (const c of s.completions) {
    if (c.deleted || !c.taskId || !RANK[c.kind]) continue;
    const k = c.taskId + '|' + c.date;
    const cur = byKey.get(k);
    if (!cur || RANK[c.kind] > RANK[cur.kind]) byKey.set(k, c);
    if (!byTask.has(c.taskId)) byTask.set(c.taskId, []);
    byTask.get(c.taskId).push(c);
  }
  // The first honest skip of each day is a free pass
  const skipsByDay = new Map();
  for (const c of byKey.values()) {
    if (c.kind !== 'skipped') continue;
    if (!skipsByDay.has(c.date)) skipsByDay.set(c.date, []);
    skipsByDay.get(c.date).push(c);
  }
  const free = new Set();
  for (const list of skipsByDay.values()) {
    list.sort((a, b) => (a.completedAt || '').localeCompare(b.completedAt || ''));
    free.add(list[0].id);
  }
  const away = liveAway(s);
  const low = new Set((s.lowEnergy || []).filter(x => !x.deleted && x.on).map(x => x.date));
  return {
    byKey, byTask, free, away, low,
    isHoliday: d => away.some(a => a.all && d >= a.from && d <= a.to),
  };
}

export function compFor(ix, t, d) {
  if (t.type !== 'once') return ix.byKey.get(t.id + '|' + d);
  let best = null;
  for (const c of ix.byTask.get(t.id) || []) if (!best || RANK[c.kind] > RANK[best.kind]) best = c;
  return best;
}
export const awayFor = (ix, t, d) =>
  ix.away.find(a => d >= a.from && d <= a.to && (a.all || (a.taskIds || []).includes(t.id)));
// On a low-energy day a task stays on when it is Easy, or has an Easy easier version
export const lowEnergyVersion = t => t.difficulty !== 'easy' && !!t.easier?.text && t.easier.difficulty === 'easy';
const restFor = (ix, t, d) => ix.low.has(d) && t.difficulty !== 'easy' && !lowEnergyVersion(t);

export function occStatus(ix, t, d, td) {
  const c = compFor(ix, t, d);
  if (c) {
    if (c.kind === 'done') return 'done';
    if (c.kind === 'partial') return 'partial';
    if (c.kind === 'skipped') return ix.free.has(c.id) ? 'skip-free' : 'skip';
    if (c.kind === 'moved' && c.movedTo >= td) return 'moved';
  }
  if (awayFor(ix, t, d)) return 'away';
  if (restFor(ix, t, d)) return 'rest';
  return d < td ? 'missed' : 'open';
}

// ---------- today / backlog ----------
// Items scheduled today, plus items moved here from an earlier day
export function todayItems(s, ds, ix = buildIndex(s)) {
  const items = [];
  for (const t of liveTasks(s)) {
    if (isScheduled(t, ds)) items.push({ task: t, date: ds, comp: compFor(ix, t, ds), status: occStatus(ix, t, ds, ds) });
  }
  for (const c of ix.byKey.values()) {
    if (c.kind !== 'moved' || c.movedTo !== ds || c.date === ds) continue;
    const t = s.tasks.find(x => x.id === c.taskId && !x.deleted);
    if (t) items.push({ task: t, date: c.date, comp: null, status: 'open', movedFrom: c.date, moveComp: c });
  }
  // Moved-in items that were then handled show their new status
  for (const c of s.completions) {
    if (c.deleted || c.kind === 'moved' || !c.taskId) continue;
    const mv = (ix.byTask.get(c.taskId) || []).find(m => m.kind === 'moved' && m.date === c.date && m.movedTo === ds && m.date !== ds);
    if (mv && ix.byKey.get(c.taskId + '|' + c.date) === c) {
      const t = s.tasks.find(x => x.id === c.taskId && !x.deleted);
      if (t) items.push({ task: t, date: c.date, comp: c, status: occStatus(ix, t, c.date, ds), movedFrom: c.date });
    }
  }
  return items;
}

// One-time tasks without a due date: open ones, plus ones handled today (so they can be undone)
export function anytimeItems(s, ds, ix = buildIndex(s)) {
  return liveTasks(s)
    .filter(t => t.type === 'once' && !t.dueDate)
    .map(t => {
      const comp = compFor(ix, t, ds);
      return { task: t, date: ds, comp, status: comp ? occStatus(ix, t, ds, ds) : 'open' };
    })
    .filter(i => !i.comp || i.comp.doneOn === ds);
}

// Missed items. For recurring tasks: one entry per task, covering every missed
// occurrence since it was last handled. Doing it clears all of them.
export function backlogItems(s, ds, ix = buildIndex(s)) {
  const out = [];
  const floor = addDays(ds, -BACKLOG_LOOKBACK_DAYS);
  for (const t of liveTasks(s)) {
    if (t.type === 'once') {
      if (t.dueDate && t.dueDate < ds && occStatus(ix, t, t.dueDate, ds) === 'missed') out.push({ task: t, date: t.dueDate, count: 1 });
      continue;
    }
    let start = maxDate(t.createdDate || ds, t.scheduleFrom, floor);
    const handled = (ix.byTask.get(t.id) || [])
      .filter(c => c.kind !== 'moved' || c.movedTo >= ds)
      .map(c => c.date).sort().pop();
    // (a move that ran out doesn't count as handled, so it shows up as missed)
    if (handled && addDays(handled, 1) > start) start = addDays(handled, 1);
    const missed = [];
    for (let d = start; d < ds; d = addDays(d, 1)) {
      if (isScheduled(t, d) && occStatus(ix, t, d, ds) === 'missed') missed.push(d);
    }
    if (missed.length) out.push({ task: t, date: missed[missed.length - 1], count: missed.length });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

// All scheduled occurrences of the given tasks between two dates (inclusive)
function occurrences(tasks, from, to) {
  const out = [];
  for (const t of tasks) {
    if (t.type === 'once') {
      if (t.dueDate && t.dueDate >= from && t.dueDate <= to) out.push({ task: t, date: t.dueDate });
      continue;
    }
    for (let d = maxDate(from, taskStart(t)); d <= to; d = addDays(d, 1)) {
      if (isScheduled(t, d)) out.push({ task: t, date: d });
    }
  }
  return out;
}

// ---------- levels ----------
export function levelInfo(xp) {
  let level = 1, need = 100, rem = xp;
  while (rem >= need) { rem -= need; level++; need = 100 + (level - 1) * 50; }
  return { level, into: rem, need };
}

// Longest run of days with ≥ threshold XP. Holiday / low-energy days are neutral.
function bestRun(dailyXP, threshold, neutral, from, to) {
  let best = 0, run = 0;
  for (let d = from; d && d <= to; d = addDays(d, 1)) {
    if ((dailyXP[d] || 0) >= threshold) { run++; best = Math.max(best, run); }
    else if (neutral(d) || d === to) continue;
    else run = 0;
  }
  return { best, current: run };
}

// ---------- goals ----------
export const GOAL_TYPES = {
  count:  { label: 'Count',        icon: '🔢' },
  streak: { label: 'Streak',       icon: '🔥' },
  rate:   { label: 'Completion %', icon: '📊' },
};

// Returns { value, target, pct, status: 'active'|'achieved'|'ended', text, sub }
export function goalProgress(s, g, ds, dailyXP, ix = buildIndex(s)) {
  const ended = g.deadline && ds > g.deadline;
  let value = 0, target = 1, text = '', sub = '';

  if (g.type === 'count') {
    value = (s.goalLogs || []).filter(l => !l.deleted && l.goalId === g.id).reduce((n, l) => n + (l.amount || 0), 0);
    target = g.target || 1;
    text = `${value} / ${target}${g.unit ? ' ' + g.unit : ''}`;
  }

  if (g.type === 'streak') {
    target = g.target || 1;
    const start = g.startDate || ds;
    let run = 0, best = 0;
    if (g.source === 'xp') {
      const min = g.xpThreshold || 50;
      const r = bestRun(dailyXP, min, d => ix.isHoliday(d) || ix.low.has(d), start, ds);
      run = r.current; best = r.best;
      sub = `Days with ${min}+ XP in a row · best ${best}`;
    } else {
      const task = s.tasks.find(t => t.id === g.taskId);
      if (task) {
        for (const o of occurrences([task], start, ds)) {
          const st = occStatus(ix, task, o.date, ds);
          if (GOOD.has(st)) { run++; best = Math.max(best, run); }
          else if (BAD.has(st)) run = 0;
        }
        sub = `${task.deleted ? '(deleted task) ' : ''}${task.title} in a row · best ${best}`;
      } else sub = 'Task not found';
    }
    value = best;
    text = `${run} now · ${best} / ${target} best`;
  }

  if (g.type === 'rate') {
    target = g.targetPct || 80;
    const start = g.startDate || ds;
    const end = g.deadline || ds;
    const until = ds < end ? ds : end;
    const pool = g.scope && g.scope !== 'all' ? s.tasks.filter(t => t.id === g.scope) : liveTasks(s);
    let good = 0, bad = 0;
    for (const o of occurrences(pool, start, until)) {
      const st = occStatus(ix, o.task, o.date, ds);
      if (GOOD.has(st)) good++;
      else if (BAD.has(st)) bad++;
    }
    value = good + bad ? Math.round((good / (good + bad)) * 100) : 0;
    text = `${value}% / ${target}%`;
    sub = `${good} of ${good + bad} done so far`;
  }

  const pct = Math.min(1, target ? value / target : 0);
  let status = 'active';
  if (g.completedAt) status = 'achieved';
  else if (g.type === 'rate') {
    if (ended) status = value >= target && value > 0 ? 'achieved' : 'ended';
  } else if (value >= target) status = 'achieved';
  else if (ended) status = 'ended';
  return { value, target, pct, status, text, sub };
}

// ---------- grand rewards (big XP targets, no coins spent) ----------
export const liveGrand = s => (s.grand || []).filter(g => !g.deleted);
export const grandBonus = g => Math.round((g.target || 0) / 10);
// XP earned since the grand reward was added
export function grandProgress(s, g) {
  const from = g.createdAt || '';
  let xp = 0;
  for (const c of s.completions) {
    if (c.deleted || !c.xp || c.kind === 'moved') continue;
    if ((c.completedAt || (c.doneOn || '') + 'T23:59') >= from) xp += c.xp;
  }
  return { xp, pct: Math.min(1, xp / (g.target || 1)), reached: xp >= (g.target || 1) };
}

// ---------- exercise ----------
export const EX_TYPES = [
  { id: 'walk', icon: '🚶', label: 'Walk' }, { id: 'run', icon: '🏃', label: 'Run' },
  { id: 'gym', icon: '🏋️', label: 'Gym' }, { id: 'cycle', icon: '🚴', label: 'Cycling' },
  { id: 'swim', icon: '🏊', label: 'Swim' }, { id: 'yoga', icon: '🧘', label: 'Yoga / stretching' },
  { id: 'sport', icon: '⚽', label: 'Sport' }, { id: 'home', icon: '🏠', label: 'Home workout' },
];
export const liveWorkouts = s => (s.workouts || []).filter(w => !w.deleted);
// XP for a workout that wasn't a planned task, by length
export const workoutXP = min => min >= 60 ? 100 : min >= 30 ? 50 : min >= 15 ? 25 : 10;

export function exerciseStats(s) {
  const list = liveWorkouts(s);
  const t = today(), ws = weekStart(t);
  const weeks = Array.from({ length: 12 }, (_, i) => addDays(ws, (i - 11) * 7));
  const perWeek = weeks.map(w => list.filter(x => x.date >= w && x.date <= addDays(w, 6)).reduce((a, x) => a + (x.minutes || 0), 0));
  const thisWeek = list.filter(x => x.date >= ws && x.date <= t);
  // Weeks in a row with at least one workout (this week counts once it has one)
  let streak = 0;
  for (let w = thisWeek.length ? ws : addDays(ws, -7); ; w = addDays(w, -7)) {
    if (list.some(x => x.date >= w && x.date <= addDays(w, 6))) streak++; else break;
  }
  const byType = {};
  for (const x of list) { const k = `${x.icon || '✨'} ${x.label || 'Workout'}`; byType[k] = (byType[k] || 0) + (x.minutes || 0); }
  return {
    workouts: list.length,
    exMinutes: list.reduce((a, x) => a + (x.minutes || 0), 0),
    exWeekMinutes: thisWeek.reduce((a, x) => a + (x.minutes || 0), 0),
    exWeekCount: thisWeek.length,
    exWeekStreak: streak,
    exPerWeek: perWeek, exWeeks: weeks, exByType: byType,
  };
}

// ---------- focus timer ----------
function focusStats(s) {
  const list = (s.sessions || []).filter(x => !x.deleted);
  const weekFrom = addDays(today(), -6);
  const byTask = {};
  let total = 0, week = 0;
  for (const x of list) {
    total += x.minutes || 0;
    if (x.date >= weekFrom) week += x.minutes || 0;
    byTask[x.taskTitle || '?'] = (byTask[x.taskTitle || '?'] || 0) + (x.minutes || 0);
  }
  return { focusMinutes: total, focusWeek: week, focusByTask: byTask, focusSessions: list.length, quickStarts: list.filter(x => x.startedWith === '2min').length };
}

// ---------- stats ----------
export function computeStats(s, ix = buildIndex(s)) {
  const live = liveCompletions(s);
  const did = live.filter(c => c.kind === 'done' || c.kind === 'partial');
  const skips = live.filter(c => c.kind === 'skipped');
  const dailyXP = {}, dailyCount = {}, dailySkips = {}, byDiff = { easy: 0, medium: 0, hard: 0, impossible: 0, legendary: 0 };
  const perTask = {}, impPerDay = {};
  let totalXP = 0, early = 0, owl = 0, midnight = 0;
  const addXP = (day, xp) => { totalXP += xp; dailyXP[day] = (dailyXP[day] || 0) + xp; };

  for (const c of did) {
    addXP(c.doneOn, c.xp);
    dailyCount[c.doneOn] = (dailyCount[c.doneOn] || 0) + 1;
    if (byDiff[c.difficulty] != null) byDiff[c.difficulty]++;
    perTask[c.taskId] = (perTask[c.taskId] || 0) + 1;
    if (c.kind === 'done' && c.difficulty === 'impossible') impPerDay[c.doneOn] = (impPerDay[c.doneOn] || 0) + 1;
    if (c.completedAt) {
      const h = new Date(c.completedAt).getHours();
      if (h < 4) midnight++;
      else if (h < 9) early++;
      if (h >= 22) owl++;
    }
  }
  for (const c of skips) {
    if (c.xp) addXP(c.doneOn, c.xp);
    dailySkips[c.date] = (dailySkips[c.date] || 0) + 1;
  }
  for (const c of live.filter(c => c.kind === 'goal' || c.kind === 'bonus')) addXP(c.doneOn, c.xp);

  const t = today();
  const neutral = d => ix.isHoliday(d) || ix.low.has(d);
  const firstDay = Object.keys(dailyXP).sort()[0];
  const streak = firstDay ? bestRun(dailyXP, 1, neutral, firstDay, t).current : 0;

  const activeDays = Object.keys(dailyCount).sort();
  let comebacks = 0;
  for (let i = 1; i < activeDays.length; i++) if (daysBetween(activeDays[i - 1], activeDays[i]) >= 4) comebacks++;

  let weekendMax = 0;
  for (const day of Object.keys(dailyXP)) {
    if (parseDate(day).getDay() === 6) weekendMax = Math.max(weekendMax, dailyXP[day] + (dailyXP[addDays(day, 1)] || 0));
  }

  // A day/week is "complete" when nothing counts as missed and 3+ things were done
  const tasks = liveTasks(s);
  const complete = (from, to) => {
    let good = 0;
    for (const o of occurrences(tasks, from, to)) {
      const st = occStatus(ix, o.task, o.date, t);
      if (BAD.has(st) || st === 'open') return false;
      if (GOOD.has(st)) good++;
    }
    return good >= 3;
  };
  let fullDays = 0;
  for (const day of activeDays) if (complete(day, day)) fullDays++;
  let perfectWeeks = 0;
  const lastWeek = addDays(weekStart(t), -7);
  for (let w = 0; w < 52; w++) {
    const ws = addDays(lastWeek, -7 * w);
    if (complete(ws, addDays(ws, 6))) perfectWeeks++;
  }

  // Skip tracking
  const skipsByReason = {}, skipsByTask = {};
  for (const c of skips) {
    const r = c.reason || 'letgo';
    skipsByReason[r] = (skipsByReason[r] || 0) + 1;
    const title = s.tasks.find(x => x.id === c.taskId)?.title || c.taskTitle || 'Task';
    skipsByTask[title] = (skipsByTask[title] || 0) + 1;
  }
  let awayDays = 0;
  const awaySet = new Set();
  for (const a of ix.away) {
    for (let d = a.from; d <= a.to && d <= t; d = addDays(d, 1)) awaySet.add(d);
  }
  awayDays = awaySet.size;

  const goalsDone = liveGoals(s).filter(g => g.completedAt);
  const run50 = firstDay ? bestRun(dailyXP, 50, neutral, firstDay, t).best : 0;
  const stats = {
    totalXP, dailyXP, dailyCount, dailySkips, byDiff, streak,
    taskCount: did.length,
    impossibleCount: done(live).filter(c => c.difficulty === 'impossible').length,
    backlogCleared: did.filter(c => c.fromBacklog).length,
    maxDayXP: Math.max(0, ...Object.values(dailyXP)),
    bestRun50: run50,
    activeDays: activeDays.length,
    comebacks,
    letGo: skips.filter(c => c.fromBacklog).length,
    honestSkips: skips.length,
    ...exerciseStats(s),
    snoozes: (s.snoozes || []).filter(x => !x.deleted).length,
    snoozesByTask: (s.snoozes || []).filter(x => !x.deleted).reduce((m, x) => { m[x.taskTitle] = (m[x.taskTitle] || 0) + 1; return m; }, {}),
    coinBonus: (s.grand || []).filter(g => !g.deleted && g.claimedAt).reduce((a, g) => a + grandBonus(g), 0),
    grandClaimed: (s.grand || []).filter(g => !g.deleted && g.claimedAt).length,
    coinsSpent: (s.purchases || []).filter(p => !p.deleted).reduce((a, p) => a + (p.cost || 0), 0),
    purchases: (s.purchases || []).filter(p => !p.deleted).length,
    diceWins: live.filter(c => c.kind === 'bonus' && c.source === 'dice').length,
    ...focusStats(s),
    freePasses: skips.filter(c => ix.free.has(c.id)).length,
    partials: live.filter(c => c.kind === 'partial').length,
    easierDone: live.filter(c => c.kind === 'done' && c.version === 'easy').length,
    routinesDone: live.filter(c => c.kind === 'bonus' && c.source === 'routine').length,
    harderDone: live.filter(c => c.kind === 'done' && c.version === 'hard').length,
    moves: live.filter(c => c.kind === 'moved').length,
    skipsByReason, skipsByTask, awayDays,
    awayPlanned: ix.away.length,
    lowEnergyDays: ix.low.size,
    cleanSlate: s.flags?.cleanSlate ? 1 : 0,
    early, owl, midnight,
    maxPerTask: Math.max(0, ...Object.values(perTask)),
    fullDays, perfectWeeks,
    goalsCompleted: goalsDone.length,
    rateGoalsCompleted: goalsDone.filter(g => g.type === 'rate').length,
    maxImpossibleDay: Math.max(0, ...Object.values(impPerDay)),
    sevens: Object.values(dailyCount).some(n => n === 7) ? 1 : 0,
    weekendMax,
    newYear: activeDays.some(x => x.endsWith('-01-01')) ? 1 : 0,
  };
  stats.level = levelInfo(totalXP).level;
  stats.levelCoins = levelCoinsTotal(stats.level);
  stats.perks = perkState(stats.level, dailyXP, ix, t);
  stats.chestsOpened = liveChests(s).length;
  stats.chestCoins = liveChests(s).filter(c => c.kind === 'coins').reduce((a, c) => a + (+c.key || 0), 0);
  return stats;
}
const done = list => list.filter(c => c.kind === 'done');

// ---------- achievements ----------
export const ACHIEVEMENT_GROUPS = [
  { id: 'milestones',  name: 'Milestones' },
  { id: 'consistency', name: 'Consistency' },
  { id: 'gentle',      name: 'Gentle wins 💜' },
  { id: 'habits',      name: 'Habits & timing' },
  { id: 'exercise',    name: 'Exercise 🏋️' },
  { id: 'goals',       name: 'Goals' },
  { id: 'secret',      name: 'Secret 🤫' },
];

const A = (group, id, icon, name, desc, target, value, secret = false) => ({ group, id, icon, name, desc, target, value, secret });
export const ACHIEVEMENTS = [
  A('milestones', 'first',     '🌱', 'First Step',            'Complete your first task',                 1,     s => s.taskCount),
  A('milestones', 'tasks100',  '✅', 'Centurion',             'Complete 100 tasks',                       100,   s => s.taskCount),
  A('milestones', 'imp1',      '⛰️', 'Mountain Mover',        'Complete an Impossible task',              1,     s => s.impossibleCount),
  A('milestones', 'imp10',     '🏔️', 'Impossible is Nothing', 'Complete 10 Impossible tasks',             10,    s => s.impossibleCount),
  A('milestones', 'lvl5',      '⭐', 'Level 5',               'Reach level 5',                            5,     s => s.level),
  A('milestones', 'lvl10',     '🌟', 'Level 10',              'Reach level 10',                           10,    s => s.level),
  A('milestones', 'lvl25',     '💫', 'Level 25',              'Reach level 25',                           25,    s => s.level),
  A('milestones', 'xp1k',      '🥉', '1,000 XP',              'Earn 1,000 XP in total',                   1000,  s => s.totalXP),
  A('milestones', 'xp5k',      '🥈', '5,000 XP',              'Earn 5,000 XP in total',                   5000,  s => s.totalXP),
  A('milestones', 'xp10k',     '🥇', '10,000 XP',             'Earn 10,000 XP in total',                  10000, s => s.totalXP),

  A('consistency', 'roll3',    '🔥', 'On a Roll',             'Earn 50+ XP a day, 3 days in a row',       3,     s => s.bestRun50),
  A('consistency', 'roll7',    '⚡', 'Unstoppable',           'Earn 50+ XP a day, 7 days in a row',       7,     s => s.bestRun50),
  A('consistency', 'roll30',   '👑', 'Legendary',             'Earn 50+ XP a day, 30 days in a row',      30,    s => s.bestRun50),
  A('consistency', 'day100',   '💯', 'Century',               'Earn 100 XP in a single day',              100,   s => s.maxDayXP),
  A('consistency', 'day250',   '🚀', 'Power Day',             'Earn 250 XP in a single day',              250,   s => s.maxDayXP),

  A('gentle', 'comeback',      '🌈', 'Welcome Back',          'Complete a task after 3+ days off',        1,     s => s.comebacks),
  A('gentle', 'letgo',         '🕊️', 'Self-Compassion',       'Let go of a backlog task. That\'s allowed!', 1,   s => s.letGo),
  A('gentle', 'honest1',       '🤝', 'Honest Player',         'Mark a task as "couldn\'t do it"',         1,     s => s.honestSkips),
  A('gentle', 'honest25',      '🪞', 'Radical Honesty',       'Log 25 honest skips',                      25,    s => s.honestSkips),
  A('gentle', 'partial5',      '◐',  'Better Than Nothing',   'Do part of a task 5 times',                5,     s => s.partials),
  A('gentle', 'easier5',       '🪶', 'Small Steps Count',     'Do the easier version of a task 5 times',  5,     s => s.easierDone),
  A('gentle', 'rest',          '🔋', 'Listening to Yourself', 'Take a low-energy day',                    1,     s => s.lowEnergyDays),
  A('gentle', 'holiday',       '🏖️', 'Well Rested',           'Plan time away or a holiday',              1,     s => s.awayPlanned),
  A('gentle', 'cleanslate',    '🧼', 'Clean Slate',           'Empty your whole backlog',                 1,     s => s.cleanSlate),
  A('gentle', 'backlog10',     '🧹', 'Backlog Buster',        'Finish 10 tasks from your backlog',        10,    s => s.backlogCleared),
  A('gentle', 'show7',         '🌤️', 'Showing Up',            'Do something on 7 different days',         7,     s => s.activeDays),
  A('gentle', 'show30',        '🌻', 'Regular',               'Do something on 30 different days',        30,    s => s.activeDays),
  A('gentle', 'show100',       '🌳', 'Deep Roots',            'Do something on 100 different days',       100,   s => s.activeDays),

  A('habits', 'routine1',      '🔁', 'In the Flow',           'Finish a whole routine',                   1,     s => s.routinesDone),
  A('habits', 'routine30',     '⚙️', 'Well-Oiled Machine',    'Finish a whole routine 30 times',          30,    s => s.routinesDone),
  A('habits', 'start5',        '⏱️', 'Just Start',            'Use the 2-minute start 5 times',           5,     s => s.quickStarts),
  A('habits', 'focus300',      '🧘', 'Deep Focus',            'Spend 5 hours in focus timers',            300,   s => s.focusMinutes),
  A('exercise', 'work1',       '👟', 'Get Moving',            'Log your first workout',                   1,     s => s.workouts),
  A('exercise', 'work25',      '🏅', 'Regular Mover',         'Log 25 workouts',                          25,    s => s.workouts),
  A('exercise', 'work100',     '🏆', 'Athlete',               'Log 100 workouts',                         100,   s => s.workouts),
  A('exercise', 'exmin600',    '⏱️', 'Ten Hours Strong',      'Exercise for 10 hours in total',           600,   s => s.exMinutes),
  A('exercise', 'exweeks4',    '📆', 'Four Weeks Moving',     'Work out at least once a week, 4 weeks in a row', 4, s => s.exWeekStreak),
  A('exercise', 'legend1',     '🟣', 'Legendary',             'Complete a Legendary (500 XP) task',       1,     s => s.byDiff.legendary),
  A('habits', 'chest10',       '🗝️', 'Treasure Hunter',       'Open 10 level-up chests',                  10,    s => s.chestsOpened),
  A('habits', 'grand1',        '🌠', 'Dream Come True',       'Claim a grand reward',                     1,     s => s.grandClaimed),
  A('habits', 'shop1',         '🛍️', 'Treat Yourself',        'Buy a reward with your coins',             1,     s => s.purchases),
  A('habits', 'dice10',        '🎲', 'Lucky Roller',          'Finish your dice task 10 times',           10,    s => s.diceWins),
  A('habits', 'harder1',       '💪', 'Extra Mile',            'Do the harder version of a task',          1,     s => s.harderDone),
  A('habits', 'harder25',      '🏔️', 'Going Beyond',          'Do the harder version 25 times',           25,    s => s.harderDone),
  A('habits', 'early',         '🐦', 'Early Bird',            'Complete a task before 9:00',              1,     s => s.early),
  A('habits', 'owl',           '🦉', 'Night Owl',             'Complete a task after 22:00',              1,     s => s.owl),
  A('habits', 'habit10',       '🔁', 'Habit Forming',         'Complete the same task 10 times',          10,    s => s.maxPerTask),
  A('habits', 'habit50',       '🧠', 'Second Nature',         'Complete the same task 50 times',          50,    s => s.maxPerTask),
  A('habits', 'fullday',       '✨', 'All Done',              'Finish everything scheduled on a day (3+ tasks)', 1, s => s.fullDays),
  A('habits', 'perfectweek',   '🗓️', 'Perfect Week',          'Finish everything scheduled in a week, Mon–Sun', 1, s => s.perfectWeeks),

  A('goals', 'goal1',          '🎯', 'Goal Getter',           'Reach a goal',                             1,     s => s.goalsCompleted),
  A('goals', 'goal5',          '🏹', 'Dream Chaser',          'Reach 5 goals',                            5,     s => s.goalsCompleted),
  A('goals', 'goalrate',       '📊', 'On Target',             'Reach a completion % goal',                1,     s => s.rateGoalsCompleted),

  A('secret', 'midnight',      '🌙', 'Midnight Hero',         'Complete a task between 00:00 and 04:00',  1,     s => s.midnight, true),
  A('secret', 'overachiever',  '🌋', 'Overachiever',          'Complete 3 Impossible tasks in one day',   3,     s => s.maxImpossibleDay, true),
  A('secret', 'sevens',        '🎰', 'Lucky Sevens',          'Complete exactly 7 tasks in one day',      1,     s => s.sevens, true),
  A('secret', 'weekend',       '🛡️', 'Weekend Warrior',       'Earn 150+ XP in one weekend',              150,   s => s.weekendMax, true),
  A('secret', 'newyear',       '🎆', 'Fresh Start',           'Complete a task on 1 January',             1,     s => s.newYear, true),
];

// ---------- periods (Progress / Exercise filters) ----------
export const PERIODS = [
  { id: 'week', label: 'This week' }, { id: 'd30', label: '30 days' },
  { id: 'd90', label: '90 days' }, { id: 'year', label: 'This year' },
];
const MONTH = d => parseDate(d).toLocaleDateString('en-GB', { month: 'short' });
const DAYLBL = d => parseDate(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
export function periodRange(key, t = today()) {
  if (key === 'd30') return { from: addDays(t, -29), to: t, unit: 'day' };
  if (key === 'd90') return { from: addDays(t, -89), to: t, unit: 'week' };
  if (key === 'year') return { from: t.slice(0, 4) + '-01-01', to: t, unit: 'month' };
  const ws = weekStart(t);
  return { from: ws, to: t, unit: 'day', end: addDays(ws, 6) }; // show the whole week, Mon–Sun
}
// Chart buckets for a period: [{ label, from, to }]
function periodBuckets(r) {
  const out = [];
  if (r.unit === 'day') {
    for (let d = r.from; d <= (r.end || r.to); d = addDays(d, 1)) {
      out.push({ label: r.end ? parseDate(d).toLocaleDateString('en-GB', { weekday: 'short' }) : DAYLBL(d), from: d, to: d });
    }
  } else if (r.unit === 'week') {
    for (let w = weekStart(r.from); w <= r.to; w = addDays(w, 7)) out.push({ label: DAYLBL(w), from: w, to: addDays(w, 6), week: true });
  } else {
    for (let m = r.from; m <= r.to;) {
      const [y, mo] = m.split('-').map(Number);
      const next = mo === 12 ? `${y + 1}-01-01` : `${y}-${String(mo + 1).padStart(2, '0')}-01`;
      out.push({ label: MONTH(m), from: m, to: addDays(next, -1) });
      m = next;
    }
  }
  return out;
}

export function periodStats(s, stats, key, ix = buildIndex(s)) {
  const r = periodRange(key);
  const inR = d => d && d >= r.from && d <= r.to;
  const live = liveCompletions(s).filter(c => inR(c.doneOn));
  const did = live.filter(c => c.kind === 'done' || c.kind === 'partial');
  const skips = live.filter(c => c.kind === 'skipped');
  const byDiff = { easy: 0, medium: 0, hard: 0, impossible: 0, legendary: 0 };
  for (const c of did) if (byDiff[c.difficulty] != null) byDiff[c.difficulty]++;
  const xpDays = Object.keys(stats.dailyXP).filter(inR);
  const skipsByReason = {}, skipsByTask = {};
  for (const c of skips) {
    const k = c.reason || 'letgo';
    skipsByReason[k] = (skipsByReason[k] || 0) + 1;
    const title = s.tasks.find(x => x.id === c.taskId)?.title || c.taskTitle || 'Task';
    skipsByTask[title] = (skipsByTask[title] || 0) + 1;
  }
  const awaySet = new Set();
  for (const a of ix.away) for (let d = a.from > r.from ? a.from : r.from; d <= a.to && d <= r.to; d = addDays(d, 1)) awaySet.add(d);
  const snoozes = (s.snoozes || []).filter(x => !x.deleted && inR(x.date));
  const sessions = (s.sessions || []).filter(x => !x.deleted && inR(x.date));
  const focusByTask = {};
  for (const x of sessions) focusByTask[x.taskTitle || '?'] = (focusByTask[x.taskTitle || '?'] || 0) + (x.minutes || 0);
  const workouts = liveWorkouts(s).filter(x => inR(x.date));
  const exByType = {};
  for (const x of workouts) { const k = `${x.icon || '✨'} ${x.label || 'Workout'}`; exByType[k] = (exByType[k] || 0) + (x.minutes || 0); }
  const buckets = periodBuckets(r);
  // How much of the possible task XP you earned per day (paused days and moved tasks don't count)
  const possible = {}, earned = {};
  const t = today();
  for (const o of occurrences(liveTasks(s), r.from, r.to)) {
    const st = occStatus(ix, o.task, o.date, t);
    if (st === 'away' || st === 'rest' || st === 'moved') continue;
    const worth = DIFFICULTY[o.task.difficulty]?.xp || 0;
    const c = (st === 'done' || st === 'partial') ? compFor(ix, o.task, o.date) : null;
    possible[o.date] = (possible[o.date] || 0) + worth;
    earned[o.date] = (earned[o.date] || 0) + Math.min(worth, c?.xp || 0);
  }
  const pctOf = (from, to) => {
    let p = 0, e = 0;
    for (let d = from; d <= to; d = addDays(d, 1)) { p += possible[d] || 0; e += earned[d] || 0; }
    return p ? Math.round(e / p * 100) : null;
  };
  const sumDays = (b, f) => { let n = 0; for (let d = b.from; d <= b.to; d = addDays(d, 1)) n += f(d); return n; };
  return {
    ...r, key, label: PERIODS.find(p => p.id === key)?.label || 'This week',
    xp: xpDays.reduce((a, d) => a + stats.dailyXP[d], 0),
    tasks: did.length,
    activeDays: Object.keys(stats.dailyCount).filter(inR).length,
    goals: liveGoals(s).filter(g => g.completedAt && inR(g.completedAt.slice(0, 10))).length,
    bestDay: Math.max(0, ...xpDays.map(d => stats.dailyXP[d])),
    byDiff,
    honestSkips: skips.length,
    freePasses: skips.filter(c => ix.free.has(c.id)).length,
    partials: live.filter(c => c.kind === 'partial').length,
    moves: live.filter(c => c.kind === 'moved').length,
    awayDays: awaySet.size,
    lowEnergyDays: [...ix.low].filter(inR).length,
    snoozes: snoozes.length,
    snoozesByTask: snoozes.reduce((m, x) => { m[x.taskTitle] = (m[x.taskTitle] || 0) + 1; return m; }, {}),
    skipsByReason, skipsByTask,
    focusMinutes: sessions.reduce((a, x) => a + (x.minutes || 0), 0),
    focusSessions: sessions.length,
    quickStarts: sessions.filter(x => x.startedWith === '2min').length,
    focusByTask,
    workouts: workouts.length,
    exMinutes: workouts.reduce((a, x) => a + (x.minutes || 0), 0),
    exByType,
    buckets,
    xpSeries: buckets.map(b => b.from > r.to ? null : sumDays(b, d => stats.dailyXP[d] || 0)),
    pct: pctOf(r.from, r.to),
    pctSeries: buckets.map(b => b.from > r.to ? null : pctOf(b.from, b.to > r.to ? r.to : b.to)),
    exSeries: buckets.map(b => b.from > r.to ? null : workouts.filter(x => x.date >= b.from && x.date <= b.to).reduce((a, x) => a + (x.minutes || 0), 0)),
  };
}

// ---------- levels: titles, coins, perks, chests ----------
export const TITLES = [
  [1, 'Wanderer'], [3, 'Apprentice'], [5, 'Adventurer'], [8, 'Explorer'], [10, 'Ranger'], [15, 'Knight'],
  [20, 'Hero'], [25, 'Champion'], [30, 'Guardian'], [40, 'Mythic'], [50, 'Legend'],
];
export const titleFor = lvl => TITLES.filter(([l]) => lvl >= l).pop()[1];
export const nextTitle = lvl => TITLES.find(([l]) => l > lvl);

// Coins for reaching a level. Special levels give more (like Runescape slayer streaks).
export function levelCoins(l) {
  if (l < 2) return 0;
  const m = l % 100 === 0 ? 25 : l % 50 === 0 ? 15 : l % 25 === 0 ? 10 : l % 10 === 0 ? 5 : l % 5 === 0 ? 3 : 1;
  return 20 * m;
}
export const levelCoinsTotal = lvl => { let n = 0; for (let l = 2; l <= lvl; l++) n += levelCoins(l); return n; };
export const goldenLevel = l => l % 5 === 0;

export const PERKS = [
  { level: 5,  id: 'reroll',   icon: '🎲', name: 'Re-roll',      desc: 'Re-roll the daily dice once a day' },
  { level: 10, id: 'honest',   icon: '🤝', name: 'Kind honesty', desc: 'Honest skips give 10 XP instead of 5' },
  { level: 15, id: 'discount', icon: '🏷️', name: 'Discount',     desc: 'Shop rewards cost 10% less' },
  { level: 20, id: 'backlog',  icon: '🧹', name: 'Backlog hero', desc: 'Backlog tasks give +10 XP extra' },
  { level: 25, id: 'golden',   icon: '✨', name: 'Golden dice',  desc: 'Your lucky task gives triple XP' },
];
export const PERK_NAP_DAYS = 7;

// Perks fall asleep one by one (highest first) for every 7 quiet days, and each
// active day wakes one up. Holiday, time-away and low-energy days don't count.
function perkState(level, dailyXP, ix, t) {
  const unlocked = PERKS.filter(p => level >= p.level);
  const first = Object.keys(dailyXP).filter(d => dailyXP[d] > 0).sort()[0];
  let idle = 0, asleep = 0;
  if (first) {
    const away = d => ix.away.some(a => d >= a.from && d <= a.to) || ix.low.has(d);
    for (let d = first; d <= t; d = addDays(d, 1)) {
      if ((dailyXP[d] || 0) > 0) { idle = 0; asleep = Math.max(0, asleep - 1); }
      else if (d === t || away(d)) continue; // today isn't over yet
      else if (++idle % PERK_NAP_DAYS === 0) asleep = Math.min(unlocked.length, asleep + 1);
    }
  }
  asleep = Math.min(asleep, unlocked.length);
  const awake = unlocked.slice(0, unlocked.length - asleep).map(p => p.id);
  return { unlocked: unlocked.map(p => p.id), awake, asleep, idle, napIn: PERK_NAP_DAYS - (idle % PERK_NAP_DAYS) };
}

// Level-up chest contents
export const CHEST_TREATS = [
  ['🍫', 'Your favourite snack, no guilt'], ['🎮', 'A guilt-free hour of gaming'], ['📺', 'An episode of your comfort show'],
  ['☕', 'A fancy coffee or tea'], ['🛁', 'A long hot shower or bath'], ['😴', 'A nap, no alarm needed'],
  ['🎧', 'A new album, start to finish'], ['🚶', 'A slow walk somewhere nice, no goal'], ['🍕', 'Pick dinner tonight, whatever you want'],
  ['🛋️', 'An hour of doing absolutely nothing'], ['🧸', 'Time with your special interest, no rush'], ['🍦', 'Ice cream (or a treat you like better)'],
  ['📖', 'Read for fun for 30 minutes'], ['🎬', 'Watch a film you love'], ['🧩', 'Play a game you haven\'t played in a while'],
  ['🌳', 'Sit outside for a bit'], ['🎨', 'Make something just for fun'], ['🛌', 'A slow, lazy morning'],
  ['📞', 'Message someone you like'], ['🥤', 'Your favourite drink'], ['🎵', 'Make a playlist for your mood'],
  ['🕯️', 'A cosy evening with a candle and a blanket'], ['🍰', 'A slice of cake'], ['🧘', 'A no-tasks hour, phone on silent'],
];
export const CHEST_BIG = [
  ['🥡', 'Order takeaway from your favourite place'], ['🛍️', 'Buy something small you\'ve wanted'], ['🎟️', 'A day out: cinema, museum or something fun'],
  ['📚', 'Buy a new book or game'], ['🍽️', 'Eat out somewhere nice'], ['🏖️', 'A full lazy day, nothing planned'],
  ['🎁', 'Buy yourself a gift up to €25'], ['🧁', 'A bakery trip, pick anything'], ['🕹️', 'A whole evening of gaming'],
  ['💆', 'A massage or a proper pamper session'],
];
export const UNLOCKS = [
  { id: 'accent-teal',  type: 'accent', icon: '🟢', label: 'Teal accent',   colors: ['#2dd4bf', '#14b8a6'] },
  { id: 'accent-rose',  type: 'accent', icon: '🌸', label: 'Rose accent',   colors: ['#f472b6', '#ec4899'] },
  { id: 'accent-amber', type: 'accent', icon: '🟠', label: 'Amber accent',  colors: ['#f59e0b', '#d97706'] },
  { id: 'accent-sky',   type: 'accent', icon: '🔵', label: 'Sky accent',    colors: ['#38bdf8', '#0ea5e9'] },
  { id: 'accent-lime',  type: 'accent', icon: '🍏', label: 'Lime accent',   colors: ['#a3e635', '#84cc16'] },
  { id: 'accent-gold',  type: 'accent', icon: '🟡', label: 'Gold accent',   colors: ['#facc15', '#eab308'] },
  { id: 'confetti-stars',    type: 'confetti', icon: '⭐', label: 'Star confetti',    chars: ['⭐', '🌟'] },
  { id: 'confetti-hearts',   type: 'confetti', icon: '💜', label: 'Heart confetti',   chars: ['💜', '💙', '💚', '💛'] },
  { id: 'confetti-sparkles', type: 'confetti', icon: '✨', label: 'Sparkle confetti', chars: ['✨', '💫'] },
  { id: 'confetti-gold',     type: 'confetti', icon: '🪙', label: 'Gold confetti',    colors: ['#facc15', '#fde68a', '#eab308', '#fbbf24'] },
  { id: 'confetti-party',    type: 'confetti', icon: '🎉', label: 'Party confetti',   chars: ['🎉', '🎊', '🥳'] },
];
export const DEFAULT_ACCENT = ['#8b7cf6', '#7461ef'];
export const liveChests = s => (s.chests || []).filter(c => !c.deleted);
export const ownedUnlocks = s => new Set(liveChests(s).filter(c => c.kind === 'unlock').map(c => c.key));
export const BOOSTS = {
  next3: { icon: '⚡', label: 'XP boost', desc: 'Double XP on your next 3 tasks' },
  day:   { icon: '🌟', label: 'Golden boost', desc: 'Double XP for a whole day' },
};
export function chestReward(c) {
  if (c.kind === 'coins') return { icon: '🪙', text: `${c.key} coins` };
  if (c.kind === 'boost') { const b = BOOSTS[c.key] || BOOSTS.next3; return { icon: b.icon, text: `${b.label}: ${b.desc[0].toLowerCase()}${b.desc.slice(1)}` }; }
  if (c.kind === 'unlock') { const u = UNLOCKS.find(x => x.id === c.key); return u ? { icon: u.icon, text: `New: ${u.label}` } : { icon: '🎁', text: 'A surprise' }; }
  const list = c.kind === 'big' ? CHEST_BIG : CHEST_TREATS;
  const [icon, text] = list[c.key] || ['🎁', 'A treat of your choice'];
  return { icon, text };
}
// Pick something for a chest (not the same as `not`): coins, an XP boost or an unlock
export function drawChest(s, level, not) {
  const r = Math.random();
  if (goldenLevel(level)) {
    const opts = [{ kind: 'coins', key: 300 }, { kind: 'boost', key: 'day' }].filter(o => o.kind + o.key !== not);
    return opts[r < .5 ? 0 : opts.length - 1];
  }
  const owned = ownedUnlocks(s);
  const unlocks = UNLOCKS.filter(u => !owned.has(u.id) && 'unlock' + u.id !== not);
  if (unlocks.length && r < .3) return { kind: 'unlock', key: unlocks[Math.floor(Math.random() * unlocks.length)].id };
  if (r < .65 && not !== 'boostnext3') return { kind: 'boost', key: 'next3' };
  const amounts = [50, 75, 100, 150].filter(n => 'coins' + n !== not);
  return { kind: 'coins', key: amounts[Math.floor(Math.random() * amounts.length)] };
}
