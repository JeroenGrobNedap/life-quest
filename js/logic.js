// Pure game logic: dates, schedules, XP, levels, backlog, goals and achievements.

export const DIFFICULTY = {
  easy:       { label: 'Easy',       xp: 10,  color: '#4ade80' },
  medium:     { label: 'Medium',     xp: 25,  color: '#facc15' },
  hard:       { label: 'Hard',       xp: 50,  color: '#fb923c' },
  impossible: { label: 'Impossible', xp: 100, color: '#f87171' },
};
export const GOAL_XP_MULTIPLIER = 5;
export const goalReward = g => (DIFFICULTY[g.difficulty]?.xp || 10) * GOAL_XP_MULTIPLIER;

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
export const liveCompletions = s => s.completions.filter(c => !c.deleted);

const findCompletion = (s, taskId, date) =>
  s.completions.find(c => !c.deleted && c.taskId === taskId && c.date === date);
const onceCompletion = (s, taskId) =>
  s.completions.find(c => !c.deleted && c.taskId === taskId);

// Was this occurrence actually done (not let go)?
function doneOn(s, task, date) {
  const c = task.type === 'once' ? onceCompletion(s, task.id) : findCompletion(s, task.id, date);
  return !!c && c.kind === 'done';
}

export function todayItems(s, ds) {
  return liveTasks(s)
    .filter(t => isScheduled(t, ds))
    .map(t => ({ task: t, date: ds, done: t.type === 'once' ? onceCompletion(s, t.id) : findCompletion(s, t.id, ds) }))
    .filter(i => !i.done || i.done.kind !== 'skipped');
}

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
    let start = maxDate(t.createdDate || ds, t.scheduleFrom, floor);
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

// ---------- goals ----------
export const GOAL_TYPES = {
  count:  { label: 'Count',        icon: '🔢' },
  streak: { label: 'Streak',       icon: '🔥' },
  rate:   { label: 'Completion %', icon: '📊' },
};

// Returns { value, target, pct, status: 'active'|'achieved'|'ended', text, sub }
export function goalProgress(s, g, ds, dailyXP) {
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
      for (let d = start; d <= ds; d = addDays(d, 1)) {
        if ((dailyXP[d] || 0) >= min) { run++; best = Math.max(best, run); }
        else if (d < ds) run = 0; // today isn't over yet
      }
      sub = `Days with ${min}+ XP in a row · best ${best}`;
    } else {
      const task = s.tasks.find(t => t.id === g.taskId);
      if (task) {
        for (const o of occurrences([task], start, ds)) {
          if (doneOn(s, task, o.date)) { run++; best = Math.max(best, run); }
          else if (o.date < ds) run = 0;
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
    const pool = g.scope && g.scope !== 'all'
      ? s.tasks.filter(t => t.id === g.scope)
      : liveTasks(s);
    // Today's open items don't count against you until the day is over
    const occ = occurrences(pool, start, until).filter(o => o.date < ds || doneOn(s, o.task, o.date));
    const done = occ.filter(o => doneOn(s, o.task, o.date)).length;
    value = occ.length ? Math.round((done / occ.length) * 100) : 0;
    text = `${value}% / ${target}%`;
    sub = `${done} of ${occ.length} done so far`;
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

// ---------- stats ----------
export function computeStats(s) {
  const live = liveCompletions(s);
  const done = live.filter(c => c.kind === 'done');
  const dailyXP = {}, dailyCount = {}, byDiff = { easy: 0, medium: 0, hard: 0, impossible: 0 };
  const perTask = {}, impPerDay = {};
  let totalXP = 0, early = 0, owl = 0, midnight = 0;

  for (const c of done) {
    totalXP += c.xp;
    dailyXP[c.doneOn] = (dailyXP[c.doneOn] || 0) + c.xp;
    dailyCount[c.doneOn] = (dailyCount[c.doneOn] || 0) + 1;
    if (byDiff[c.difficulty] != null) byDiff[c.difficulty]++;
    perTask[c.taskId] = (perTask[c.taskId] || 0) + 1;
    if (c.difficulty === 'impossible') impPerDay[c.doneOn] = (impPerDay[c.doneOn] || 0) + 1;
    if (c.completedAt) {
      const h = new Date(c.completedAt).getHours();
      if (h < 4) midnight++;
      else if (h < 9) early++;
      if (h >= 22) owl++;
    }
  }
  // Bonus XP from finished goals
  for (const c of live.filter(c => c.kind === 'goal')) {
    totalXP += c.xp;
    dailyXP[c.doneOn] = (dailyXP[c.doneOn] || 0) + c.xp;
  }

  const t = today();
  let d = (dailyXP[t] || 0) > 0 ? t : addDays(t, -1), streak = 0;
  while ((dailyXP[d] || 0) > 0) { streak++; d = addDays(d, -1); }

  const activeDays = Object.keys(dailyCount).sort();
  let comebacks = 0;
  for (let i = 1; i < activeDays.length; i++) if (daysBetween(activeDays[i - 1], activeDays[i]) >= 4) comebacks++;

  let weekendMax = 0;
  for (const day of Object.keys(dailyXP)) {
    if (parseDate(day).getDay() === 6) weekendMax = Math.max(weekendMax, dailyXP[day] + (dailyXP[addDays(day, 1)] || 0));
  }

  const tasks = liveTasks(s);
  // Days where everything scheduled (3+) was done
  let fullDays = 0;
  for (const day of activeDays) {
    const occ = occurrences(tasks, day, day);
    if (occ.length >= 3 && occ.every(o => doneOn(s, o.task, o.date))) fullDays++;
  }
  // Finished calendar weeks (Mon–Sun) where everything scheduled (3+) was done
  let perfectWeeks = 0;
  const lastWeek = addDays(weekStart(t), -7);
  for (let w = 0; w < 52; w++) {
    const ws = addDays(lastWeek, -7 * w);
    const occ = occurrences(tasks, ws, addDays(ws, 6));
    if (occ.length >= 3 && occ.every(o => doneOn(s, o.task, o.date))) perfectWeeks++;
  }

  const goalsDone = liveGoals(s).filter(g => g.completedAt);
  const stats = {
    totalXP, dailyXP, dailyCount, byDiff, streak,
    taskCount: done.length,
    impossibleCount: byDiff.impossible,
    backlogCleared: done.filter(c => c.fromBacklog).length,
    maxDayXP: Math.max(0, ...Object.values(dailyXP)),
    bestRun50: bestRun(dailyXP, 50),
    activeDays: activeDays.length,
    comebacks,
    letGo: live.filter(c => c.kind === 'skipped').length,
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
  return stats;
}

// ---------- achievements ----------
export const ACHIEVEMENT_GROUPS = [
  { id: 'milestones',  name: 'Milestones' },
  { id: 'consistency', name: 'Consistency' },
  { id: 'gentle',      name: 'Gentle wins 💜' },
  { id: 'habits',      name: 'Habits & timing' },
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
  A('gentle', 'cleanslate',    '🧼', 'Clean Slate',           'Empty your whole backlog',                 1,     s => s.cleanSlate),
  A('gentle', 'backlog10',     '🧹', 'Backlog Buster',        'Finish 10 tasks from your backlog',        10,    s => s.backlogCleared),
  A('gentle', 'show7',         '🌤️', 'Showing Up',            'Do something on 7 different days',         7,     s => s.activeDays),
  A('gentle', 'show30',        '🌻', 'Regular',               'Do something on 30 different days',        30,    s => s.activeDays),
  A('gentle', 'show100',       '🌳', 'Deep Roots',            'Do something on 100 different days',       100,   s => s.activeDays),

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
