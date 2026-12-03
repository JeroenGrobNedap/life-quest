import {
  DIFFICULTY, WEEKDAYS, ACHIEVEMENTS, ACHIEVEMENT_GROUPS, GOAL_TYPES, today, addDays, daysBetween,
  weekStart, fmtDate, parseDate, isScheduled, scheduleLabel, liveTasks, liveGoals, todayItems,
  anytimeItems, backlogItems, computeStats, levelInfo, goalProgress, goalReward,
  buildIndex, HONEST_XP, partialXP, VERSIONS, taskVersions, versionRank, skipReason, DEFAULT_SKIP_REASONS, isLowEnergy, liveAway, lowEnergyVersion,
  liveRoutines, DAY_PARTS, currentDayPart, ROUTINE_BONUS, routineOf, compFor, liveCompletions, liveGrand, grandProgress, grandBonus, EX_TYPES, liveWorkouts, workoutXP,
  PERIODS, periodStats, titleFor, nextTitle, levelCoins, goldenLevel, PERKS, PERK_NAP_DAYS, UNLOCKS, DEFAULT_ACCENT,
  liveChests, ownedUnlocks, chestReward, drawChest, BOOSTS,
} from './logic.js?v=21';
import {
  getState, update, onChange, uid, now, initSync, syncNow, signIn, signOut, signInPassword, setPassword,
  syncInfo, onSyncChange, syncEnabled, exportData, importData,
  registerServiceWorker, pushStatus, enablePush, disablePush, sendTestPush, isIOS,
} from './store.js?v=21';

const $ = (sel, el = document) => el.querySelector(sel);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const VIEWS_LIST = ['today', 'tasks', 'goals', 'progress', 'achievements', 'settings'];

let view = 'today';
let period = 'week'; // Progress / Exercise filter; starts on This week
let chartMode = 'xp';  // Progress chart: 'xp' or 'pct' (% of the day done)
try { chartMode = localStorage.getItem('lifequest:chartMode') === 'pct' ? 'pct' : 'xp'; } catch { /* ignore */ }
try { const v = localStorage.getItem('lifequest:view'); if (VIEWS_LIST.includes(v)) view = v; } catch { /* ignore */ }
let charts = [];
let loginMessage = '';
let loginEmail = '';
let pushBusy = false;
let pushMessage = '';

// ======================================================================
// Rendering
// ======================================================================
function render() {
  const s = getState();
  const stats = computeStats(s);
  const lv = levelInfo(stats.totalXP);
  $('#levelPill').innerHTML = `Lv <b>${lv.level}</b> · ${titleFor(lv.level)} · ${stats.totalXP.toLocaleString()} XP`;
  applyLook(s);
  const hl = $('#honestXPLabel'); if (hl) hl.textContent = `+${honestXP(stats)} XP for being honest`;
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('active', b.dataset.view === view));

  charts.forEach(c => c.destroy());
  charts = [];
  const ps = view === 'progress' || view === 'exercise' ? periodStats(s, stats, period) : null;
  $('#view').innerHTML = VIEWS[view](s, stats, lv, ps);
  if (view === 'progress') {
    drawCharts(ps);
    const sc = $('.heat-scroll');
    if (sc) sc.scrollLeft = sc.scrollWidth;
  }
  if (view === 'settings') renderPushCard();
  if (view === 'exercise') drawExercise(ps);
}

function bar(pct) {
  return `<div class="bar"><i style="width:${Math.round(Math.min(1, Math.max(0, pct)) * 100)}%"></i></div>`;
}

function grandMini(s) {
  return liveGrand(s).filter(g => !g.claimedAt).slice(0, 2).map(g => {
    const p = grandProgress(s, g);
    return `<button class="grand-mini" data-action="go" data-view="achievements">
      <span>${esc(g.icon || '🌠')} ${esc(g.title)}</span><span>${p.reached ? '🎉 Ready to claim!' : `${Math.round(p.pct * 100)}%`}</span>
      <div class="grand-bar thin"><i style="width:${(p.pct * 100).toFixed(1)}%"></i></div></button>`;
  }).join('');
}

function levelBar(lv, s) {
  const waiting = waitingChests(s, lv.level).length;
  return `<div class="lvl">
    <div class="lvl-row"><span>Level <b>${lv.level}</b> · ${titleFor(lv.level)}</span><span>${lv.into} / ${lv.need} XP to level ${lv.level + 1}</span></div>
    ${bar(lv.into / lv.need)}
    ${waiting ? `<button class="chest-mini" data-action="go" data-view="achievements">🎁 ${waiting} level-up chest${waiting > 1 ? 's' : ''} to open</button>` : ''}
  </div>`;
}

const partIcon = (s, t) => {
  const r = routineOf(s, t.id);
  if (r) return ` · 🔁 ${esc(r.title)}`;
  const p = DAY_PARTS.find(x => x.key === (t.dayPart || ''));
  return t.dayPart ? ` · ${p.icon}` : '';
};
const bell = t => t.reminderTime ? ` <span class="bell">· 🔔 ${esc(t.reminderTime)}</span>` : '';

const STATUS_ICON = { done: '✓', partial: '◐', skip: '⤼', 'skip-free': '⤼', moved: '➜', away: '🏖', rest: '🌙', open: '✓' };
const STATUS_CLASS = { done: 'done', partial: 'partial', skip: 'skipped', 'skip-free': 'skipped', moved: 'moved', away: 'away', rest: 'rest', open: '' };

function statusText(s, it) {
  const c = it.comp;
  switch (it.status) {
    case 'partial': return '◐ Did part of it';
    case 'done': {
      if (!c?.version || c.version === 'normal') return '';
      const v = c.version === 'easy' ? it.task.easier : it.task.harder;
      return `${VERSIONS[c.version].icon} ${VERSIONS[c.version].label} version${v?.text ? `: ${esc(v.text)}` : ''}`;
    }
    case 'skip-free':
    case 'skip': {
      const r = skipReason(s, c.reason);
      return `${r.icon} ${esc(r.label)}${c.note ? ` · ${esc(c.note)}` : ''} · ${it.status === 'skip-free' ? '🎟️ free pass' : 'counts as missed'}`;
    }
    case 'moved': return '➜ Moved to tomorrow';
    case 'away': return '🏖️ Away, paused';
    case 'rest': return '🌙 Resting today, paused';
    default: return '';
  }
}

// Extra buttons for the easier / harder version, or to upgrade a done one
function versionButtons(it, mainKey = 'normal') {
  const { task, date, comp, status } = it;
  const vs = taskVersions(task);
  if (vs.length < 2) return '';
  let list = [];
  if (!comp) list = vs.filter(v => v.key !== mainKey).map(v =>
    `<button class="vbtn ${v.key}" data-action="complete" data-version="${v.key}" data-task="${task.id}" data-date="${date}">
      ${VERSIONS[v.key].icon} ${esc(v.text)} <b>+${v.xp}</b></button>`);
  else if (status === 'done') {
    const cur = comp.xp || 0;
    list = vs.filter(v => versionRank(v.key) > versionRank(comp.version) && v.xp > cur).map(v =>
      `<button class="vbtn up ${v.key}" data-action="upgrade" data-version="${v.key}" data-task="${task.id}" data-comp="${comp.id}"
        title="Did more after all? Upgrade to: ${esc(v.text)}">⬆ ${VERSIONS[v.key].icon} ${v.key === 'normal' ? 'Did the normal version' : esc(v.text)} <b>+${v.xp - cur}</b></button>`);
  }
  return list.length ? `<div class="versions">${list.join('')}</div>` : '';
}

// Today's list, split into parts of the day, with routines as light groups
function todayList(s, items) {
  const routines = liveRoutines(s);
  const usesParts = routines.length || items.some(i => i.task.dayPart);
  const ORDER = { open: 0, moved: 2, 'skip-free': 2, skip: 2, partial: 3, done: 3 };
  const loose = list => list.sort((a, b) => ORDER[a.status] - ORDER[b.status]).map(i => itemRow(s, i)).join('');
  if (!usesParts) return loose(items);

  const now = currentDayPart();
  const inRoutine = new Map(); // routine id → its items, in routine order
  const rest = [];
  for (const i of items) {
    const r = routineOf(s, i.task.id);
    if (r) { if (!inRoutine.has(r.id)) inRoutine.set(r.id, []); inRoutine.get(r.id).push(i); }
    else rest.push(i);
  }
  return DAY_PARTS.map(p => {
    const rs = routines.filter(r => (r.dayPart || '') === p.key && inRoutine.has(r.id));
    const ls = rest.filter(i => (i.task.dayPart || '') === p.key);
    if (!rs.length && !ls.length) return '';
    const blocks = rs.map(r => routineBlock(s, r, inRoutine.get(r.id))).join('');
    return `<div class="part ${p.key === now ? 'now' : ''}">
      <div class="part-head">${p.icon} ${p.label}${p.key === now ? ' <span class="now-pill">now</span>' : ''}</div>
      ${blocks}${loose(ls)}
    </div>`;
  }).join('');
}

const NEUTRAL_ST = new Set(['skip-free', 'moved', 'away', 'rest']);
const isDoneSt = st => st === 'done' || st === 'partial';

function routineBlock(s, r, list) {
  const order = r.taskIds || [];
  list.sort((a, b) => order.indexOf(a.task.id) - order.indexOf(b.task.id));
  const counted = list.filter(i => !NEUTRAL_ST.has(i.status));
  const done = counted.filter(i => isDoneSt(i.status)).length;
  const complete = counted.length > 0 && done === counted.length && done >= 2;
  const next = list.find(i => i.status === 'open');
  return `<div class="routine ${complete ? 'complete' : ''}">
    <div class="routine-head"><span>🔁 <b>${esc(r.title)}</b></span>
      <span class="small">${done}/${counted.length}${complete ? ` · ✓ +${ROUTINE_BONUS} bonus` : ` · +${ROUTINE_BONUS} bonus when all done`}</span></div>
    ${list.map(i => itemRow(s, i, i === next)).join('')}
  </div>`;
}

// Give (or take back) today's routine bonuses. Safe to call often.
function syncRoutineBonuses() {
  const s = getState();
  const t = today();
  const ix = buildIndex(s);
  const items = todayItems(s, t, ix);
  const changes = [];
  for (const r of liveRoutines(s)) {
    const list = items.filter(i => (r.taskIds || []).includes(i.task.id) && !NEUTRAL_ST.has(i.status));
    const done = list.filter(i => isDoneSt(i.status)).length;
    const complete = list.length > 0 && done === list.length && done >= 2;
    const id = `routine-${r.id}-${t}`;
    const c = s.completions.find(x => x.id === id);
    const has = c && !c.deleted;
    if (complete !== !!has) changes.push({ r, id, complete });
  }
  if (!changes.length) return;
  update(st => {
    for (const { r, id, complete } of changes) {
      const c = st.completions.find(x => x.id === id);
      if (c) { c.deleted = !complete; c.updatedAt = now(); if (complete) { c.doneOn = t; c.completedAt = now(); } }
      else if (complete) st.completions.push({
        id, kind: 'bonus', source: 'routine', routineId: r.id, taskTitle: r.title, xp: ROUTINE_BONUS,
        date: t, doneOn: t, completedAt: now(), updatedAt: now(),
      });
    }
  });
  changes.filter(c => c.complete).forEach(c => toast(`🔁 <b>${esc(c.r.title)}</b> complete! +${ROUTINE_BONUS} bonus XP`, true));
}

function itemRow(s, it, isNext = false) {
  const { task, date, comp, status, movedFrom } = it;
  // Low-energy day: the circle does the easier version
  const lowEasy = !comp && isLowEnergy(s, date) && lowEnergyVersion(task);
  const mainKey = lowEasy ? 'easy' : 'normal';
  const shownDiff = (status === 'done' && comp?.difficulty) || (lowEasy ? task.easier.difficulty : task.difficulty);
  const d = DIFFICULTY[shownDiff] || DIFFICULTY[task.difficulty];
  const st = lowEasy ? `🌙 Low-energy day: 🪶 ${esc(task.easier.text)}` : statusText(s, it);
  const when = movedFrom ? `Moved from ${fmtDate(movedFrom)}` : esc(scheduleLabel(task));
  const canMore = !comp;
  const lucky = date === today() && diceFor(s, date)?.taskId === task.id;
  return `<div class="item ${STATUS_CLASS[status] || ''}${isNext ? ' next' : ''}${lucky ? ' lucky' : ''}">
    <button class="check" data-action="${comp ? 'undo' : 'complete'}" data-task="${task.id}" data-date="${date}"
      ${lowEasy ? 'data-version="easy"' : ''} ${comp ? `data-comp="${comp.id}"` : ''} aria-label="${comp ? 'Undo' : 'Mark as done'}">${STATUS_ICON[status] || '✓'}</button>
    <div class="body">
      <div class="title">${esc(task.title)}</div>
      <div class="meta"><span class="tag ${shownDiff}">${d.label}</span> ${when}${bell(task)}${lucky ? ' <span class="lucky-tag">🎲 2× XP</span>' : ''}</div>
      ${st ? `<div class="status-line">${st}</div>` : ''}
      ${versionButtons(it, mainKey)}
    </div>
    <div class="xp">${comp ? (comp.xp ? `+${comp.xp} XP` : '') : `+${d.xp} XP`}</div>
    ${canMore ? `<button class="more" data-action="more" data-task="${task.id}" data-date="${date}" aria-label="More options: part done, move, couldn't do it">⋯</button>` : ''}
  </div>`;
}

function backlogRow({ task, date, count }) {
  const d = DIFFICULTY[task.difficulty];
  const when = count > 1 ? `missed ${count}×, last on ${fmtDate(date)}` : `from ${fmtDate(date)}`;
  return `<div class="item backlog">
    <div class="body">
      <div class="title">${esc(task.title)}</div>
      <div class="meta"><span class="tag ${task.difficulty}">${d.label}</span> ${when}</div>
    </div>
    <div class="row-actions">
      <button class="btn small primary" data-action="complete-backlog" data-task="${task.id}" data-date="${date}">Done · +${d.xp}</button>
      <button class="btn small ghost" data-action="more" data-backlog="1" data-task="${task.id}" data-date="${date}">Let go…</button>
    </div>
  </div>`;
}

function greeting() {
  const h = new Date().getHours();
  if (h < 6) return 'Good night 🌙';
  if (h < 12) return 'Good morning ☀️';
  if (h < 18) return 'Good afternoon 🌤️';
  return 'Good evening 🌆';
}

function deadlineText(g, t) {
  if (!g.deadline) return '';
  const left = daysBetween(t, g.deadline);
  if (left < 0) return `ended ${fmtDate(g.deadline)}`;
  if (left === 0) return 'ends today';
  if (left === 1) return '1 day left';
  return `${left} days left`;
}

const VIEWS = {
  // ---------------------------------------------------------------- Today
  today(s, stats, lv) {
    const t = today();
    const ix = buildIndex(s);
    const ORDER = { open: 0, moved: 2, 'skip-free': 2, skip: 2, partial: 3, done: 3 };
    const all = todayItems(s, t, ix);
    const items = all.filter(i => i.status !== 'away' && i.status !== 'rest').sort((a, b) => ORDER[a.status] - ORDER[b.status]);
    const paused = all.filter(i => i.status === 'away' || i.status === 'rest');
    const any = anytimeItems(s, t, ix).sort((a, b) => !!a.comp - !!b.comp);
    const back = backlogItems(s, t, ix);
    const doneCount = items.filter(i => i.status === 'done' || i.status === 'partial').length;
    const skipCount = items.filter(i => i.status === 'skip' || i.status === 'skip-free' || i.status === 'moved').length;
    const openCount = items.filter(i => i.status === 'open').length;
    const hasTasks = liveTasks(s).length > 0;
    const low = isLowEnergy(s, t);
    const holiday = liveAway(s).find(a => a.all && t >= a.from && t <= a.to);
    const goals = liveGoals(s)
      .map(g => ({ g, p: goalProgress(s, g, t, stats.dailyXP, ix) }))
      .filter(x => x.p.status === 'active')
      .slice(0, 3);

    return `
      <section class="card">
        <div class="hero-top">
          <div><div class="greet">${greeting()}</div><div class="muted">${fmtDate(t, true)}</div></div>
          <div class="today-xp"><b>+${stats.dailyXP[t] || 0}</b><span>XP today</span></div>
        </div>
        ${levelBar(lv, s)}
        ${grandMini(s)}
        ${!holiday ? `<div class="hero-actions">
          ${openCount || back.length || any.some(i => !i.comp) ? `<button class="btn small primary" data-action="what-now">🧭 What now?</button>` : ''}
          ${diceFor(s, t) ? `<span class="dice-done">🎲 ${esc(diceFor(s, t).title)}: ${perkOn('golden', stats) ? 3 : 2}× XP</span>${canReroll(s, stats) ? `<button class="btn small ghost" data-action="reroll-dice" title="Perk: re-roll once a day">🔄 Re-roll</button>` : ''}` : openCount ? `<button class="btn small ghost" data-action="roll-dice">🎲 Roll the dice</button>` : ''}
          ${activeBoost(s) ? `<span class="boost-active">${boostText(activeBoost(s))}</span>` : boostTokens(s).length ? `<button class="btn small ghost" data-action="go" data-view="achievements">⚡ Boost ready</button>` : ''}
          <button class="btn small ${low ? 'primary' : 'ghost'}" data-action="low-energy" aria-pressed="${low}">🔋 ${low ? 'Low-energy day: on' : 'Low-energy day'}</button>
        </div>` : ''}
      </section>

      ${holiday ? `<div class="banner away-banner">🏖️ Holiday until ${fmtDate(holiday.to)}${holiday.note ? ` (${esc(holiday.note)})` : ''}. Nothing counts against you. Enjoy!</div>` : ''}
      ${low && !holiday ? `<div class="banner">🌙 Low-energy day: only Easy tasks and 🪶 easier versions today. The rest is paused and won't count against you.</div>` : ''}

      ${recapPrompt(s)}
      ${goals.length ? `<section class="card" data-action="go" data-view="goals" style="cursor:pointer">
        <h3>🎯 Goals</h3>
        <div class="mini-goals">${goals.map(({ g, p }) => `<div class="mini-goal">
          <span>${esc(g.title)}</span><span>${esc(p.text)}</span>${bar(p.pct)}</div>`).join('')}</div>
      </section>` : ''}

      ${back.length ? `<div class="banner">🌙 ${back.length} ${back.length === 1 ? 'task is' : 'tasks are'} waiting in your backlog. No rush, pick ${back.length === 1 ? 'it' : 'one'} up whenever you're ready.</div>` : ''}

      <div class="section"><span>Today</span><span>${items.length ? `${doneCount} done${skipCount ? ` · ${skipCount} skipped/moved` : ''} · ${items.length} total` : ''}</span></div>
      ${items.length ? todayList(s, items) : `<div class="empty">${!hasTasks
        ? 'No tasks yet. Tap <b>+</b> to add your first one.'
        : paused.length ? 'Everything is paused today. Rest well 💜' : 'Nothing scheduled for today ✨'}</div>`}
      ${items.length ? `<p class="hint">Tap the circle when it's done. Tap <b>⋯</b> for <i>part done</i>, <i>move to tomorrow</i> or <i>couldn't do it</i>.</p>` : ''}

      ${paused.length ? `<details><summary>Paused today (${paused.length}): ${holiday ? 'holiday' : low ? 'low-energy day' : 'away'}</summary>${paused.map(i => itemRow(s, i)).join('')}</details>` : ''}

      ${any.length ? `<div class="section"><span>Any time</span></div>${any.map(i => itemRow(s, i)).join('')}` : ''}

      ${back.length ? `<div class="section"><span>Backlog</span><span>${back.length}</span></div>${back.map(backlogRow).join('')}` : ''}

      ${items.length && !openCount && !back.length ? `<div class="empty" style="margin-top:14px">🎉 Everything for today is handled. Nice work!</div>` : ''}

      <button class="fab" data-action="new-task" aria-label="Add task">+</button>`;
  },

  // ---------------------------------------------------------------- Tasks
  tasks(s) {
    const tasks = liveTasks(s);
    const t = today();
    const ws = weekStart(t);
    const dailyCount = tasks.filter(x => x.type === 'daily').length;

    const week = Array.from({ length: 7 }, (_, i) => {
      const ds = addDays(ws, i);
      const list = tasks.filter(x => x.type !== 'daily' && isScheduled(x, ds));
      const name = parseDate(ds).toLocaleDateString('en-GB', { weekday: 'short' });
      return `<div class="week-day ${ds === t ? 'is-today' : ''}">
        <div class="dname">${name}</div>
        <div class="dtasks">${list.length ? list.map(x => `<span class="pill">${esc(x.title)}</span>`).join('') : '<span class="muted">·</span>'}</div>
      </div>`;
    }).join('');

    const row = x => `<button class="item" data-action="edit-task" data-task="${x.id}">
      <div class="body">
        <div class="title">${esc(x.title)}</div>
        <div class="meta"><span class="tag ${x.difficulty}">${DIFFICULTY[x.difficulty].label}</span> ${esc(scheduleLabel(x))}${bell(x)}${x.easier?.text ? ' · 🪶' : ''}${x.harder?.text ? ' · 💪' : ''}${partIcon(s, x)}</div>
      </div>
      <div class="xp">+${DIFFICULTY[x.difficulty].xp}</div><span class="chev">›</span>
    </button>`;

    const isDone = x => s.completions.some(c => !c.deleted && c.taskId === x.id);
    const groups = [
      ['Daily', tasks.filter(x => x.type === 'daily')],
      ['Weekly', tasks.filter(x => x.type === 'weekly')],
      ['Monthly', tasks.filter(x => x.type === 'monthly')],
      ['One-time', tasks.filter(x => x.type === 'once' && !isDone(x))],
    ];
    const finishedOnce = tasks.filter(x => x.type === 'once' && isDone(x));

    const awayList = liveAway(s).filter(a => a.to >= t).sort((a, b) => a.from.localeCompare(b.from));
    const awayRow = a => {
      const n = a.all ? 'Holiday · all tasks' : `Away · ${(a.taskIds || []).length} ${(a.taskIds || []).length === 1 ? 'task' : 'tasks'}`;
      const range = a.from === a.to ? fmtDate(a.from) : `${fmtDate(a.from)} – ${fmtDate(a.to)}`;
      return `<button class="away-row ${a.from <= t ? 'now' : ''}" data-action="edit-away" data-away="${a.id}">
        <span>🏖️ <b>${n}</b><br><span class="small">${range}${a.note ? ` · ${esc(a.note)}` : ''}</span></span><span class="chev">›</span></button>`;
    };

    const routines = liveRoutines(s);
    const routineRow = r => {
      const names = (r.taskIds || []).map(id => tasks.find(x => x.id === id)?.title).filter(Boolean);
      const part = DAY_PARTS.find(p => p.key === (r.dayPart || ''));
      return `<button class="away-row" data-action="edit-routine" data-routine="${r.id}">
        <span>🔁 <b>${esc(r.title)}</b> <span class="small">· ${part.icon} ${part.label}</span><br><span class="small">${names.map(esc).join(' → ') || 'No tasks yet'}</span></span><span class="chev">›</span></button>`;
    };

    return `
      <section class="card">
        <h3>🔁 Routines</h3>
        ${routines.length ? routines.map(routineRow).join('') : '<p class="small" style="margin-top:0">Group tasks you do one after another, like a morning routine. Each task stays separate; finishing them all gives a small bonus.</p>'}
        <button class="btn small" data-action="new-routine">+ New routine</button>
      </section>

      <section class="card">
        <h3>🏖️ Time away</h3>
        ${awayList.length ? awayList.map(awayRow).join('') : '<p class="small" style="margin-top:0">Going away or on holiday? Plan it here and those days are paused: no backlog, no broken streaks.</p>'}
        <button class="btn small" data-action="new-away">+ Plan time away</button>
      </section>

      <section class="card">
        <h3>This week</h3>
        <div class="week">${week}</div>
        ${dailyCount ? `<div class="small" style="margin-top:8px">+ ${dailyCount} daily ${dailyCount === 1 ? 'task' : 'tasks'} every day</div>` : ''}
      </section>
      ${tasks.length ? '' : '<div class="empty">No tasks yet. Tap <b>+</b> to add one.</div>'}
      ${groups.filter(([, l]) => l.length).map(([name, l]) =>
        `<div class="section"><span>${name}</span><span>${l.length}</span></div>${l.map(row).join('')}`).join('')}
      ${finishedOnce.length ? `<details><summary>Finished one-time tasks (${finishedOnce.length})</summary>${finishedOnce.map(row).join('')}</details>` : ''}
      <button class="fab" data-action="new-task" aria-label="Add task">+</button>`;
  },

  // ---------------------------------------------------------------- Exercise
  exercise(s, stats, lv, p) {
    const t = today();
    const fmt = m => m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}` : `${m}m`;
    const list = liveWorkouts(s).sort((a, b) => (b.date + (b.at || '')).localeCompare(a.date + (a.at || '')));
    const planned = liveTasks(s).filter(x => x.exercise);
    const ws = weekStart(t);
    const weekDays = Array.from({ length: 7 }, (_, i) => addDays(ws, i));
    const plannedRows = planned.map(x => {
      const days = weekDays.filter(d => isScheduled(x, d));
      const done = days.filter(d => liveWorkouts(s).some(w => w.taskId === x.id && w.date === d) || s.completions.some(c => !c.deleted && c.taskId === x.id && c.date === d && (c.kind === 'done' || c.kind === 'partial'))).length;
      return `<button class="away-row" data-action="edit-task" data-task="${x.id}"><span>🏋️ <b>${esc(x.title)}</b><br><span class="small">${esc(scheduleLabel(x))}${days.length ? ` · this week ${done}/${days.length}` : ''}</span></span>
        <span class="tag ${x.difficulty}">${DIFFICULTY[x.difficulty].label} · ${DIFFICULTY[x.difficulty].xp} XP</span></button>`;
    }).join('');
    const row = w => `<button class="workout" data-action="edit-workout" data-workout="${w.id}">
      <span class="wicon">${esc(w.icon || '✨')}</span>
      <span class="wbody"><b>${esc(w.label || 'Workout')}</b><br><span class="small">${fmtDate(w.date)}${w.taskTitle ? ` · ${esc(w.taskTitle)}` : ' · extra workout'}</span></span>
      <span class="wmin">${w.minutes ? fmt(w.minutes) : '–'}</span></button>`;
    return `
      <button class="btn primary" data-action="log-workout" style="width:100%;margin:0 0 12px">+ Log a workout</button>
      ${periodBar(p)}
      <div class="tiles">
        <div class="tile"><b>${fmt(p.exMinutes)}</b><span>Minutes</span></div>
        <div class="tile"><b>${p.workouts}</b><span>Workouts</span></div>
        <div class="tile"><b>${stats.exWeekStreak}</b><span>Weeks in a row</span></div>
        <div class="tile"><b>${fmt(stats.exMinutes)}</b><span>All time</span></div>
      </div>
      <section class="card"><h3>Minutes per ${p.unit}</h3><div class="chart-box"><canvas id="cEx"></canvas></div></section>
      ${Object.keys(p.exByType).length ? `<section class="card"><h3>By type</h3>${hbars(Object.entries(p.exByType).sort((a, b) => b[1] - a[1]).map(([k, m]) => [esc(k), m]))}<p class="small" style="margin-bottom:0">Minutes.</p></section>` : ''}
      <section class="card"><h3>🏋️ Exercise tasks</h3>
        ${plannedRows || '<p class="small" style="margin:0">Turn on <b>🏋️ This is exercise</b> in a task (e.g. Gym on Monday and Thursday). It then shows here, and ticking it off lets you note what you did.</p>'}
      </section>
      <section class="card"><h3>Recent workouts</h3>
        ${list.length ? list.slice(0, 15).map(row).join('') : '<p class="small" style="margin:0">No workouts yet. Every walk counts 🚶</p>'}
      </section>`;
  },

  // ---------------------------------------------------------------- Goals
  goals(s, stats) {
    const t = today();
    const all = liveGoals(s).map(g => ({ g, p: goalProgress(s, g, t, stats.dailyXP) }));
    const active = all.filter(x => x.p.status === 'active');
    const finished = all.filter(x => x.p.status !== 'active')
      .sort((a, b) => (b.g.completedAt || b.g.deadline || '').localeCompare(a.g.completedAt || a.g.deadline || ''));

    const card = ({ g, p }) => {
      const type = GOAL_TYPES[g.type];
      const meta = [type.label, deadlineText(g, t), `+${goalReward(g)} XP`].filter(Boolean).join(' · ');
      let status = '';
      if (p.status === 'achieved') status = `<span class="status done">Reached 🎉</span>`;
      else if (p.status === 'ended') status = `<span class="status">Time's up</span>`;
      else if (g.type === 'rate') status = p.value >= p.target ? `<span class="status good">On track</span>` : `<span class="status">Below target</span>`;
      else status = `<span class="status">${Math.round(p.pct * 100)}%</span>`;

      const counter = g.type === 'count' && p.status === 'active' ? `<div class="counter">
          <button class="btn small ghost" data-action="goal-add" data-goal="${g.id}" data-amount="-1" aria-label="Minus one">−1</button>
          <button class="btn small primary" data-action="goal-add" data-goal="${g.id}" data-amount="1" aria-label="Plus one">+1</button>
        </div>` : '';

      return `<div class="goal ${p.status}">
        <div class="goal-head">
          <div class="gicon">${type.icon}</div>
          <div class="gbody"><div class="gtitle">${esc(g.title)}</div><div class="gmeta">${esc(meta)}</div></div>
          ${status}
          <button class="goal-edit" data-action="edit-goal" data-goal="${g.id}" aria-label="Edit goal">✎</button>
        </div>
        ${bar(p.pct)}
        <div class="goal-foot">
          <div><div class="gval">${esc(p.text)}</div>${p.sub ? `<div class="gsub">${esc(p.sub)}</div>` : ''}</div>
          ${counter}
        </div>
        ${p.status === 'ended' ? `<div class="gsub" style="margin-top:6px">You still made progress 💜 Edit the goal to give yourself more time.</div>` : ''}
      </div>`;
    };

    return `
      ${active.length ? active.map(card).join('') : `<div class="empty">No goals yet. Tap <b>+</b> to set one.<br>
        <span class="small">Examples: "Read 12 books", "Walk 14 times in a row", "Finish 80% of my tasks this month".</span></div>`}
      ${finished.length ? `<details ${active.length ? '' : 'open'}><summary>Finished goals (${finished.length})</summary>${finished.map(card).join('')}</details>` : ''}
      <button class="fab" data-action="new-goal" aria-label="Add goal">+</button>`;
  },

  // ---------------------------------------------------------------- Progress
  progress(s, stats, lv, p) {
    const unit = { day: 'day', week: 'week', month: 'month' }[p.unit];
    return `
      <div class="recap-links">
        <button class="btn small" data-action="recap" data-week="${weekStart(today())}">📅 This week so far</button>
        <button class="btn small ghost" data-action="recap" data-week="${addDays(weekStart(today()), -7)}">Last week's recap</button>
      </div>
      <div class="tiles">
        <div class="tile"><b>${lv.level}</b><span>Level</span></div>
        <div class="tile"><b>${stats.totalXP.toLocaleString()}</b><span>Total XP</span></div>
        <div class="tile"><b>${stats.streak}</b><span>Day streak</span></div>
      </div>

      ${periodBar(p)}
      <div class="tiles">
        <div class="tile"><b>${p.xp.toLocaleString()}</b><span>XP</span></div>
        <div class="tile"><b>${p.tasks}</b><span>Tasks done</span></div>
        <div class="tile"><b>${p.activeDays}</b><span>Active days</span></div>
        <div class="tile"><b>${p.bestDay}</b><span>Best day (XP)</span></div>
        <div class="tile"><b>${p.goals}</b><span>Goals reached</span></div>
        <div class="tile"><b>${p.pct == null ? '–' : p.pct + '%'}</b><span>Of tasks done</span></div>
      </div>

      <div class="chart-grid">
        <section class="card">
          <div class="chart-head"><h3>${chartMode === 'pct' ? `% done per ${unit}` : `XP per ${unit}`}</h3>
            <div class="mini-seg"><button type="button" data-action="chart-mode" data-mode="xp" class="${chartMode === 'xp' ? 'on' : ''}">XP</button><button type="button" data-action="chart-mode" data-mode="pct" class="${chartMode === 'pct' ? 'on' : ''}">%</button></div></div>
          <div class="chart-box"><canvas id="cXP"></canvas></div>
          ${chartMode === 'pct' ? '<p class="small" style="margin-bottom:0">How much of the XP from your scheduled tasks you earned. Holidays, low-energy pauses and moved tasks don\'t count.</p>' : ''}
        </section>
        <section class="card"><h3>By difficulty</h3><div class="chart-box"><canvas id="cDiff"></canvas></div></section>
      </div>

      ${honestyCard(s, p)}
      ${focusCard(stats, p)}

      <section class="card">
        <h3>Your year</h3>
        ${heatmap(stats)}
      </section>`;
  },

  // ---------------------------------------------------------------- Achievements
  achievements(s, stats, lv) {
    const unlocked = ACHIEVEMENTS.filter(a => s.achievements[a.id]).length;
    const badge = a => {
      const got = s.achievements[a.id];
      if (a.secret && !got) {
        return `<div class="badge locked secret"><div class="icon">❔</div><div>
          <div class="bname">Secret achievement</div>
          <div class="bdesc">Keep playing to discover it.</div></div></div>`;
      }
      const val = Math.min(a.value(stats), a.target);
      return `<div class="badge ${got ? 'unlocked' : 'locked'}">
        <div class="icon">${a.icon}</div>
        <div>
          <div class="bname">${a.name}</div>
          <div class="bdesc">${esc(a.desc)}</div>
          ${bar(got ? 1 : val / a.target)}
          <div class="bmeta">${got ? `Unlocked ${fmtDate(got.slice(0, 10))}` : `${val.toLocaleString()} / ${a.target.toLocaleString()}`}</div>
        </div>
      </div>`;
    };
    return `${levelCard(s, stats, lv)}
      ${grandCard(s, stats)}
      ${shopCard(s, stats)}
      <div class="section" style="margin-top:4px"><span>Achievements</span><span>${unlocked} / ${ACHIEVEMENTS.length}</span></div>
      ${ACHIEVEMENT_GROUPS.map(gr => {
        const list = ACHIEVEMENTS.filter(a => a.group === gr.id);
        const got = list.filter(a => s.achievements[a.id]).length;
        return `<div class="section"><span>${gr.name}</span><span>${got} / ${list.length}</span></div>
          <div class="badges">${list.map(badge).join('')}</div>`;
      }).join('')}`;
  },

  // ---------------------------------------------------------------- Settings
  settings(s) {
    const si = syncInfo();
    let syncHtml;
    if (!syncEnabled()) {
      syncHtml = `<p class="muted" style="margin:0">Sync isn't set up yet, so your data is only saved in <b>this browser</b>.
        Follow <b>SETUP.md</b> in the project to connect Supabase.</p>`;
    } else if (!si.email) {
      syncHtml = `<p class="muted" style="margin:0">Log in to sync your data across devices.</p>
        <form class="login-form" id="loginForm">
          <input type="email" name="email" placeholder="you@example.com" required autocomplete="username" value="${esc(loginEmail)}">
          <input type="password" name="password" placeholder="Password" autocomplete="current-password">
          <button class="btn primary" type="submit">Log in</button>
          <button class="btn ghost small" type="button" data-action="magic-link">No password yet? Email me a login link</button>
        </form>
        ${loginMessage ? `<p class="small">${esc(loginMessage)}</p>` : ''}
        ${si.error ? `<p class="err">${esc(si.error)}</p>` : ''}`;
    } else {
      const status = { syncing: 'Syncing…', synced: 'All synced ✓', error: 'Sync problem' }[si.status] || 'Connected';
      syncHtml = `<p style="margin:0 0 4px">Logged in as <b>${esc(si.email)}</b></p>
        <p class="small" style="margin:0 0 12px">${status}${si.lastSync ? ` · last sync ${si.lastSync.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}</p>
        ${si.error ? `<p class="err">${esc(si.error)}</p>` : ''}
        <div class="btn-row">
          <button class="btn" data-action="sync-now">Sync now</button>
          <button class="btn ghost" data-action="sign-out">Log out</button>
        </div>
        <form class="login-form" id="passwordForm" style="margin-top:16px">
          <div><b>Password</b><div class="small">Set a password so you can log in on other devices without waiting for an email.</div></div>
          <input type="email" name="email" value="${esc(si.email)}" autocomplete="username" hidden>
          <input type="password" name="password" placeholder="New password (at least 8 characters)" minlength="8" autocomplete="new-password" required>
          <button class="btn" type="submit">Save password</button>
        </form>
        ${loginMessage ? `<p class="small">${esc(loginMessage)}</p>` : ''}`;
    }
    const r = s.settings.reminders || {};

    return `
      <section class="card"><h3>☁️ Sync</h3>${syncHtml}</section>

      <section class="card">
        <h3>🔔 Reminders</h3>
        <div id="pushCard"><p class="small">Checking…</p></div>
        <div class="setting" style="margin-top:14px">
          <div><div>Daily check-in</div><div class="small">A gentle morning note with what's on today, if anything is waiting</div></div>
          <label class="switch"><input type="checkbox" id="dailyToggle" ${r.daily !== false ? 'checked' : ''}><span></span></label>
        </div>
        <div class="setting">
          <div class="small">Check-in time</div>
          <input type="time" id="dailyTime" value="${esc(r.dailyTime || '09:00')}">
        </div>
        <div class="setting">
          <div><div>Weekly recap</div><div class="small">A note on Sunday at 19:00 when your weekly recap is ready</div></div>
          <label class="switch"><input type="checkbox" id="weeklyToggle" ${r.weekly !== false ? 'checked' : ''}><span></span></label>
        </div>
        <p class="small" style="margin-bottom:0">Per-task reminders: open a task and set a 🔔 reminder time.</p>
      </section>

      <section class="card">
        <h3>⤼ Skip reasons</h3>
        <p class="small" style="margin-top:0">The reasons you can pick when you couldn't do a task.</p>
        <div>${skipReasons().map(r => `<span class="reason-chip">${esc(r.icon)} ${esc(r.label)}${r.id !== 'other'
          ? `<button data-action="remove-reason" data-reason="${esc(r.id)}" aria-label="Remove ${esc(r.label)}">×</button>` : '<span style="width:8px"></span>'}</span>`).join('')}</div>
        <form class="reason-add" id="reasonForm">
          <input name="icon" maxlength="4" placeholder="🙂" autocomplete="off" aria-label="Emoji">
          <input name="label" maxlength="30" placeholder="New reason, e.g. Weather" autocomplete="off" aria-label="Reason">
          <button class="btn" type="submit">Add</button>
        </form>
        ${s.settings.skipReasons ? '<button class="btn ghost small" data-action="reset-reasons" style="margin-top:8px;padding-left:0">Reset to defaults</button>' : ''}
      </section>

      ${lookCard(s)}

      <section class="card">
        <h3>Preferences</h3>
        <div class="setting">
          <div><div>Celebrations</div><div class="small">Confetti and a "+XP" pop when you finish a task</div></div>
          <label class="switch"><input type="checkbox" id="celebrateToggle" ${s.settings.celebrate ? 'checked' : ''}><span></span></label>
        </div>
      </section>

      <section class="card">
        <h3>Backup</h3>
        <p class="small" style="margin-top:0">Download all your data as a file, or load a backup. Loading merges it with what's here, so nothing is lost.</p>
        <div class="btn-row">
          <button class="btn" data-action="export">Download backup</button>
          <label class="btn">Load backup<input type="file" accept="application/json,.json" id="importFile" hidden></label>
        </div>
      </section>

      <section class="card">
        <h3>How XP works</h3>
        <div class="small">
          ${Object.values(DIFFICULTY).map(d => `${d.label}: <b>${d.xp} XP</b>`).join(' · ')}<br>
          Tasks can have a 🪶 easier and a 💪 harder version, each with its own XP. Did more later? Tap ⬆ to upgrade.<br>
          Reaching a goal gives 5× bonus XP (e.g. a Hard goal = 250 XP).<br>
          Each level needs a bit more XP than the one before (100, 150, 200…).<br>
          Missed tasks go to the backlog. Doing them still gives full XP, or you can let them go.
        </div>
      </section>`;
  },
};

async function renderPushCard() {
  const el = $('#pushCard');
  if (!el) return;
  const st = await pushStatus();
  if (!$('#pushCard')) return;
  const msg = pushMessage ? `<p class="small">${esc(pushMessage)}</p>` : '';
  const html = {
    'unsupported': `<p class="small" style="margin:0">This browser can't show push notifications. Try Chrome, Firefox, Edge or Safari.</p>`,
    'needs-install': `<div class="notice">📱 On iPhone, notifications only work from the Home Screen app:<br>
      1. Tap <b>Share</b> (the square with the arrow)<br>
      2. Tap <b>Add to Home Screen</b><br>
      3. Open Life Quest from your Home Screen and come back here.</div>`,
    'signed-out': `<p class="small" style="margin:0">Log in above first, then you can turn on reminders.</p>`,
    'denied': `<div class="notice">Notifications are blocked for this site. Allow them in your ${isIOS() ? 'iPhone Settings → Notifications → Life Quest' : 'browser\'s site settings'}, then come back here.</div>`,
    'off': `<p class="small" style="margin-top:0">Reminders are off on this device. Turn them on for each device where you want them.</p>
      <button class="btn primary" data-action="push-on" ${pushBusy ? 'disabled' : ''}>Turn on notifications</button>`,
    'on': `<p style="margin:0 0 10px">✓ Notifications are on for this device</p>
      <div class="btn-row">
        <button class="btn" data-action="push-test" ${pushBusy ? 'disabled' : ''}>Send test notification</button>
        <button class="btn ghost" data-action="push-off" ${pushBusy ? 'disabled' : ''}>Turn off</button>
      </div>`,
  }[st];
  el.innerHTML = html + msg;
}

async function pushAction(fn, okMessage) {
  pushBusy = true; pushMessage = ''; renderPushCard();
  try { await fn(); pushMessage = okMessage; }
  catch (e) { pushMessage = '⚠️ ' + (e.message || e); }
  pushBusy = false;
  renderPushCard();
}

// ======================================================================
// Heatmap & charts
// ======================================================================
function hbars(entries) {
  const max = Math.max(1, ...entries.map(e => e[1]));
  return `<div class="hbars">${entries.map(([label, n]) =>
    `<div class="hbar"><span>${label}</span>${bar(n / max)}<b>${n}</b></div>`).join('')}</div>`;
}

const REWARD_IDEAS = [
  ['📺', 'One episode of a show', 100], ['🍫', 'A nice snack', 50], ['🎮', 'One hour of gaming', 150],
  ['☕', 'Fancy coffee out', 200], ['🥡', 'Order takeaway', 500], ['🛍️', 'Buy something small I want', 1000],
];
const coinsOf = stats => stats.totalXP + stats.coinBonus + stats.levelCoins + stats.chestCoins - stats.coinsSpent;

// ---------- levels: perks, chests, look ----------
const perkOn = (id, stats = computeStats(getState())) => stats.perks.awake.includes(id);
const honestXP = (stats) => perkOn('honest', stats) ? 10 : HONEST_XP;
const priceOf = (r, stats) => perkOn('discount', stats) ? Math.round(r.cost * 0.9) : r.cost;
const waitingChests = (s, level) => {
  const have = new Set(liveChests(s).map(c => c.level));
  const out = [];
  for (let l = 2; l <= level; l++) if (!have.has(l)) out.push(l);
  return out;
};

function levelUpToast(after) {
  const perk = PERKS.find(p => p.level === after);
  const newTitle = titleFor(after) !== titleFor(after - 1);
  toast(`🎉 <b>Level up!</b> You're now level ${after}${newTitle ? ` and a <b>${titleFor(after)}</b>` : ''}.
    +${levelCoins(after)} 🪙${levelCoins(after) > 20 ? ' (special level!)' : ''} and a ${goldenLevel(after) ? '✨ golden ' : ''}chest 🎁 on the Rewards tab.
    ${perk ? `<br>New perk: ${perk.icon} <b>${perk.name}</b>` : ''}`, true);
}

function applyLook(s) {
  const owned = ownedUnlocks(s);
  const u = UNLOCKS.find(x => x.id === s.settings.accent && owned.has(x.id));
  const [a, b] = u ? u.colors : DEFAULT_ACCENT;
  const root = document.documentElement.style;
  if (root.getPropertyValue('--accent') !== a) { root.setProperty('--accent', a); root.setProperty('--accent-strong', b); }
}

function levelCard(s, stats, lv) {
  const waiting = waitingChests(s, lv.level);
  const nt = nextTitle(lv.level);
  const nextPerk = PERKS.find(p => p.level > lv.level);
  const next = lv.level + 1;
  const pk = stats.perks;
  const perkRow = p => {
    const st = !pk.unlocked.includes(p.id) ? 'locked' : pk.awake.includes(p.id) ? 'awake' : 'asleep';
    return `<div class="perk ${st}"><span class="picon">${p.icon}</span><span><b>${p.name}</b><br><span class="small">${p.desc}</span></span>
      <span class="pstate">${st === 'locked' ? `Lv ${p.level}` : st === 'awake' ? '✓' : '💤'}</span></div>`;
  };
  const history = liveChests(s).sort((a, b) => b.level - a.level);
  return `<section class="card level-card">
    <div class="level-top">
      <div><div class="small">Level ${lv.level}</div><div class="level-title">${titleFor(lv.level)}</div></div>
      <div class="small" style="text-align:right">${lv.into} / ${lv.need} XP<br>to level ${next}</div>
    </div>
    ${bar(lv.into / lv.need)}
    <p class="small" style="margin:8px 0 0">Level ${next} gives <b>+${levelCoins(next)} 🪙</b>${levelCoins(next) > 20 ? ' (special level!)' : ''} and a ${goldenLevel(next) ? '✨ golden ' : ''}chest${nextPerk?.level === next ? `, plus the <b>${nextPerk.name}</b> perk` : ''}${nt?.[0] === next ? `, and you become a <b>${nt[1]}</b>` : ''}.</p>
    ${waiting.length ? `<button class="btn primary chest-btn" data-action="open-chest">🎁 Open ${goldenLevel(waiting[0]) ? 'golden ' : ''}chest · level ${waiting[0]}${waiting.length > 1 ? ` <span class="small">(${waiting.length} waiting)</span>` : ''}</button>` : ''}
    ${bagHtml(s)}
    <div class="section"><span>⚡ Perks</span><span>${pk.awake.length} / ${PERKS.length}</span></div>
    ${PERKS.map(perkRow).join('')}
    <p class="small" style="margin-bottom:0">${pk.asleep
      ? `💤 ${pk.asleep} perk${pk.asleep > 1 ? 's are' : ' is'} asleep. Each day you do something wakes one up.`
      : pk.unlocked.length ? `After ${PERK_NAP_DAYS} quiet days your highest perk takes a nap. Holidays and low-energy days don't count.` : `Your first perk comes at level 5.`}</p>
    ${history.length ? `<details style="margin-top:10px"><summary class="small">Chest history (${history.length})</summary>
      ${history.map(c => { const r = chestReward(c); return `<div class="purchase"><span>${r.icon} ${esc(r.text)} <span class="small">· level ${c.level}</span></span></div>`; }).join('')}
    </details>` : ''}
  </section>`;
}

const chestDialog = () => $('#chestDialog');
function openChest() {
  const s = getState();
  const lvl = levelInfo(computeStats(s).totalXP).level;
  const l = waitingChests(s, lvl)[0];
  if (!l) return;
  const pick = drawChest(s, l);
  update(st => {
    st.chests = st.chests || [];
    const rec = { id: 'chest-' + l, level: l, ...pick, rerolled: false, usedAt: null, usedDate: null, left: null, deleted: false, openedAt: now(), updatedAt: now() };
    const old = st.chests.find(x => x.id === rec.id); // a chest given back to re-open
    if (old) Object.assign(old, rec); else st.chests.push(rec);
  });
  showChest('chest-' + l, true);
}
function showChest(id, fresh) {
  const s = getState();
  const c = liveChests(s).find(x => x.id === id);
  if (!c) return;
  const r = chestReward(c);
  const more = waitingChests(s, levelInfo(computeStats(s).totalXP).level).length;
  $('#chestBody').innerHTML = `<div class="chest-reveal ${goldenLevel(c.level) ? 'golden' : ''}">
      <div class="small">${goldenLevel(c.level) ? '✨ Golden chest' : 'Chest'} · level ${c.level}</div>
      <div class="chest-icon">${r.icon}</div>
      <div class="chest-text">${esc(r.text)}</div>
      <div class="small">${c.kind === 'unlock' ? 'Pick it in Settings → Look.' : c.kind === 'boost' ? 'Saved in your bag on the Rewards tab. Use it whenever you like.' : c.kind === 'coins' ? 'Added to your coins for the shop.' : 'You earned this 💜'}</div>
    </div>
    <div class="dialog-actions">
      ${!c.rerolled ? `<button type="button" class="btn ghost" data-action="reroll-chest" data-chest="${c.id}">🔄 Re-roll (once)</button>` : ''}
      <span class="spacer"></span>
      ${more ? `<button type="button" class="btn" data-action="open-chest">Open next (${more})</button>` : ''}
      <button type="button" class="btn primary" data-action="close-chest">Nice!</button>
    </div>`;
  if (!chestDialog().open) chestDialog().showModal();
  if (fresh) setTimeout(() => celebrate($('.chest-icon')?.getBoundingClientRect(), 0), 120);
}
function rerollChest(id) {
  const s = getState();
  const c = liveChests(s).find(x => x.id === id);
  if (!c || c.rerolled) return;
  const pick = drawChest(s, c.level, c.kind + c.key);
  update(st => { const x = st.chests.find(y => y.id === id); Object.assign(x, pick, { rerolled: true, updatedAt: now() }); });
  showChest(id, true);
}

// ---------- XP boosts from chests ----------
const boostTokens = s => liveChests(s).filter(c => c.kind === 'boost' && !c.usedAt);
function activeBoost(s) {
  return liveChests(s).find(c => c.kind === 'boost' && c.usedAt &&
    (c.key === 'day' ? c.usedDate === today() : (c.left || 0) > 0)) || null;
}
function useBoost(id) {
  const s = getState();
  if (activeBoost(s)) { toast('One boost at a time. Finish this one first ⚡'); return; }
  const c = boostTokens(s).find(x => x.id === id);
  if (!c) return;
  update(st => { const x = st.chests.find(y => y.id === id); Object.assign(x, { usedAt: now(), usedDate: today(), left: x.key === 'day' ? null : 3, updatedAt: now() }); });
  toast(c.key === 'day' ? '🌟 Golden boost on: double XP for the rest of today!' : '⚡ XP boost on: your next 3 tasks give double XP!', true);
}
function boostText(b) {
  return b.key === 'day' ? '🌟 Double XP all day' : `⚡ Double XP: ${b.left} task${b.left === 1 ? '' : 's'} left`;
}
function bagHtml(s) {
  const tokens = boostTokens(s), active = activeBoost(s);
  if (!tokens.length && !active) return '';
  return `<div class="section"><span>🎒 Your bag</span><span>${tokens.length}</span></div>
    ${active ? `<div class="boost-active">${boostText(active)}</div>` : ''}
    ${tokens.map(c => { const b = BOOSTS[c.key] || BOOSTS.next3; return `<div class="perk awake"><span class="picon">${b.icon}</span><span><b>${b.label}</b><br><span class="small">${b.desc}</span></span>
      <button class="btn small ${active ? 'ghost' : 'primary'}" data-action="use-boost" data-chest="${c.id}" ${active ? 'disabled' : ''}>Use</button></div>`; }).join('')}`;
}

// Chests used to hold real-life treats. Those can be opened again for the new loot.
function giveBackTreatChests() {
  const s = getState();
  const old = liveChests(s).filter(c => c.kind === 'treat' || c.kind === 'big');
  if (!old.length) return;
  update(st => { for (const c of st.chests) if (c.kind === 'treat' || c.kind === 'big') { c.deleted = true; c.updatedAt = now(); } });
  setTimeout(() => toast(`🎁 Chests got new loot! ${old.length} chest${old.length > 1 ? 's are' : ' is'} ready to open again on the Rewards tab.`, true), 800);
}

function canReroll(s, stats) {
  const d = diceFor(s, today());
  if (!d || d.rerolled || !perkOn('reroll', stats)) return false;
  const task = s.tasks.find(x => x.id === d.taskId);
  const comp = task && compFor(buildIndex(s), task, today());
  return !comp;
}
function rerollDice() {
  const s = getState(), t = today();
  const d = diceFor(s, t);
  if (!canReroll(s, computeStats(s))) return;
  const open = todayItems(s, t).filter(i => i.status === 'open' && i.date === t && i.task.id !== d.taskId);
  if (!open.length) { toast('No other open task to roll for 🙂'); return; }
  const pick = open[Math.floor(Math.random() * open.length)];
  update(st => { const x = st.dice.find(y => y.id === d.id); Object.assign(x, { taskId: pick.task.id, title: pick.task.title, rerolled: true, updatedAt: now() }); });
  toast(`🎲 New lucky task: <b>${esc(pick.task.title)}</b>`, true);
}

// Days of XP at the recent pace (last 28 days)
function paceText(stats, left) {
  let xp = 0;
  for (let i = 0; i < 28; i++) xp += stats.dailyXP[addDays(today(), -i)] || 0;
  const perDay = xp / 28;
  if (perDay < 1) return 'Earn some XP and I can estimate how long it takes';
  const days = Math.ceil(left / perDay);
  if (days <= 1) return 'About a day to go at your current pace';
  if (days < 14) return `About ${days} days to go at your current pace`;
  if (days < 70) return `About ${Math.round(days / 7)} weeks to go at your current pace`;
  return `About ${Math.round(days / 30)} months to go at your current pace`;
}

function grandCard(s, stats) {
  const all = liveGrand(s);
  const active = all.filter(g => !g.claimedAt);
  const shelf = all.filter(g => g.claimedAt).sort((a, b) => b.claimedAt.localeCompare(a.claimedAt));
  const one = g => {
    const p = grandProgress(s, g);
    return `<div class="grand ${p.reached ? 'ready' : ''}">
      <button class="grand-head" data-action="edit-grand" data-grand="${g.id}" title="Edit">
        <span class="gicon">${esc(g.icon || '🌠')}</span>
        <span><b>${esc(g.title)}</b><br><span class="small">${p.xp.toLocaleString()} / ${g.target.toLocaleString()} XP · +${grandBonus(g).toLocaleString()} 🪙 bonus</span></span>
      </button>
      <div class="grand-bar"><i style="width:${(p.pct * 100).toFixed(1)}%"></i></div>
      ${p.reached
        ? `<button class="btn primary" data-action="claim-grand" data-grand="${g.id}">🎉 You did it! Claim it</button>`
        : `<div class="small">${Math.round(p.pct * 100)}% · ${paceText(stats, g.target - p.xp)}</div>`}
    </div>`;
  };
  return `<section class="card">
    <h3>🌠 Grand rewards</h3>
    <p class="small" style="margin-top:0">Something big to work toward, like a 3D printer. It fills with the XP you earn after adding it. No coins are spent, and you get a coin bonus when you claim it.</p>
    ${active.map(one).join('')}
    <button class="btn small" data-action="new-grand">+ Add grand reward</button>
    ${shelf.length ? `<div class="section"><span>🏆 Trophy shelf</span><span>${shelf.length}</span></div>
      <div class="shelf">${shelf.map(g => `<div class="trophy"><span class="gicon">${esc(g.icon || '🌠')}</span><span><b>${esc(g.title)}</b><br><span class="small">${g.target.toLocaleString()} XP · claimed ${fmtDate(g.claimedAt.slice(0, 10))}</span></span></div>`).join('')}</div>` : ''}
  </section>`;
}

function claimGrand(id, el) {
  const g = liveGrand(getState()).find(x => x.id === id);
  if (!g || g.claimedAt) return;
  update(s => { const x = s.grand.find(y => y.id === id); x.claimedAt = now(); x.updatedAt = now(); });
  const rect = el?.getBoundingClientRect();
  celebrate(rect, 0); setTimeout(() => celebrate(rect, 0), 350); setTimeout(() => celebrate(rect, 0), 700);
  toast(`🌠 <b>${esc(g.title)}</b> is yours! You earned every bit of it. +${grandBonus(g).toLocaleString()} 🪙`, true);
}

function shopCard(s, stats) {
  const coins = coinsOf(stats);
  const rewards = (s.rewards || []).filter(r => !r.deleted).sort((a, b) => a.cost - b.cost);
  const ideas = REWARD_IDEAS.filter(([, t]) => !rewards.some(r => r.title === t));
  const recent = (s.purchases || []).filter(p => !p.deleted).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 5);
  const row = r => {
    const cost = priceOf(r, stats);
    const can = coins >= cost;
    return `<div class="reward ${can ? 'can' : ''}">
      <button class="reward-name" data-action="edit-reward" data-reward="${r.id}" title="Edit"><span class="ricon">${esc(r.icon || '🎁')}</span> ${esc(r.title)}</button>
      <button class="btn small ${can ? 'primary' : 'ghost'}" data-action="buy-reward" data-reward="${r.id}" ${can ? '' : 'disabled'}>
        ${can ? `Get · ${cost} 🪙` : `${cost - coins} 🪙 to go`}</button>
    </div>`;
  };
  return `<section class="card">
    <div class="shop-top"><h3 style="margin:0">🎁 Reward shop</h3><div class="coins"><b>${coins.toLocaleString()}</b> 🪙</div></div>
    <p class="small" style="margin-top:4px">Every XP gives 1 coin, and every new level gives bonus coins. Spending coins never lowers your XP or level.${perkOn('discount', stats) ? ' 🏷️ Your discount perk takes 10% off.' : ''}</p>
    ${rewards.map(row).join('')}
    ${ideas.length ? `${rewards.length ? '<details><summary class="small">Ideas</summary>' : `<p class="small">Add rewards you'd really enjoy. Some ideas (tap to add):</p>`}
      <div class="chips idea-chips">${ideas.map(([i, t, c]) => `<button class="vbtn" data-action="add-reward-idea" data-icon="${i}" data-title="${esc(t)}" data-cost="${c}">${i} ${esc(t)} <b>${c}</b></button>`).join('')}</div>
      ${rewards.length ? '</details>' : ''}` : ''}
    <button class="btn small" data-action="new-reward" style="margin-top:8px">+ Add reward</button>
    ${recent.length ? `<details style="margin-top:10px"><summary class="small">Recently enjoyed</summary>
      ${recent.map(p => `<div class="purchase"><span>${esc(p.icon || '🎁')} ${esc(p.title)} <span class="small">· ${fmtDate(p.at.slice(0, 10))} · ${p.cost} 🪙</span></span>
        ${p.at.slice(0, 10) === today() ? `<button class="btn small ghost" data-action="undo-purchase" data-purchase="${p.id}">Undo</button>` : ''}</div>`).join('')}
    </details>` : ''}
  </section>`;
}

function buyReward(id, el) {
  const s = getState();
  const r = (s.rewards || []).find(x => x.id === id);
  if (!r) return;
  const stats = computeStats(s), cost = priceOf(r, stats);
  if (coinsOf(stats) < cost) return;
  if (!confirm(`Spend ${cost} coins on "${r.title}"?`)) return;
  update(st => {
    st.purchases = st.purchases || [];
    st.purchases.push({ id: uid(), rewardId: r.id, title: r.title, icon: r.icon, cost, at: now(), updatedAt: now() });
  });
  celebrate(el?.getBoundingClientRect(), 0, true);
  toast(`${esc(r.icon || '🎁')} Enjoy <b>${esc(r.title)}</b>! You earned it.`, true);
}

function lookCard(s) {
  const owned = ownedUnlocks(s);
  const accents = UNLOCKS.filter(u => u.type === 'accent' && owned.has(u.id));
  const confetti = UNLOCKS.filter(u => u.type === 'confetti' && owned.has(u.id));
  const curA = accents.some(u => u.id === s.settings.accent) ? s.settings.accent : '';
  const curC = confetti.some(u => u.id === s.settings.confetti) ? s.settings.confetti : '';
  return `<section class="card">
    <h3>🎨 Look</h3>
    <div class="small" style="margin-bottom:6px">Accent colour</div>
    <div class="chips look-chips">
      <button type="button" class="vbtn ${curA ? '' : 'on'}" data-action="set-look" data-kind="accent" data-id=""><i class="swatch" style="background:${DEFAULT_ACCENT[0]}"></i> Violet</button>
      ${accents.map(u => `<button type="button" class="vbtn ${curA === u.id ? 'on' : ''}" data-action="set-look" data-kind="accent" data-id="${u.id}"><i class="swatch" style="background:${u.colors[0]}"></i> ${u.label.replace(' accent', '')}</button>`).join('')}
    </div>
    <div class="small" style="margin:12px 0 6px">Confetti</div>
    <div class="chips look-chips">
      <button type="button" class="vbtn ${curC ? '' : 'on'}" data-action="set-look" data-kind="confetti" data-id="">🎊 Classic</button>
      ${confetti.map(u => `<button type="button" class="vbtn ${curC === u.id ? 'on' : ''}" data-action="set-look" data-kind="confetti" data-id="${u.id}">${u.icon} ${u.label.replace(' confetti', '')}</button>`).join('')}
    </div>
    <p class="small" style="margin-bottom:0">${owned.size} / ${UNLOCKS.length} unlocked. Open level-up chests on the Rewards tab to find more.</p>
  </section>`;
}

function periodBar(p) {
  return `<div class="period-bar">
    <div class="seg period-seg">${PERIODS.map(x => `<button type="button" data-action="period" data-period="${x.id}" class="${x.id === p.key ? 'on' : ''}">${x.label}</button>`).join('')}</div>
    <div class="small period-dates">${fmtDate(p.from)} – ${fmtDate(p.end || p.to)}</div>
  </div>`;
}

function focusCard(stats, p) {
  if (!stats.focusSessions) return `<section class="card"><h3>⏱️ Focus time</h3>
    <p class="small" style="margin:0">Start a timer from a task's <b>⋯</b> menu: <i>Just 2 minutes</i> or a focus timer. Your minutes show up here.</p></section>`;
  const fmt = m => m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
  const top = Object.entries(p.focusByTask).sort((a, b) => b[1] - a[1]).slice(0, 5);
  return `<section class="card">
    <h3>⏱️ Focus time</h3>
    <div class="tiles" style="margin-bottom:12px">
      <div class="tile"><b>${fmt(p.focusMinutes)}</b><span>${esc(p.label)}</span></div>
      <div class="tile"><b>${p.focusSessions}</b><span>Timers</span></div>
      <div class="tile"><b>${p.quickStarts}</b><span>2-minute starts</span></div>
      <div class="tile"><b>${fmt(stats.focusMinutes)}</b><span>All time</span></div>
    </div>
    ${top.length ? `<h4 class="small">Where your focus went</h4>${hbars(top.map(([t, m]) => [esc(t), m]))}
    <p class="small" style="margin-bottom:0">Minutes per task.</p>` : '<p class="small" style="margin:0">No timers in this period.</p>'}
  </section>`;
}

function honestyCard(s, stats) { // stats = the period's numbers
  const reasons = Object.entries(stats.skipsByReason).sort((a, b) => b[1] - a[1])
    .map(([id, n]) => { const r = skipReason(s, id); return [`${esc(r.icon)} ${esc(r.label)}`, n]; });
  const tasks = Object.entries(stats.skipsByTask).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([t, n]) => [esc(t), n]);
  return `<section class="card">
    <h3>🤝 Honesty & flexibility</h3>
    <div class="tiles" style="margin-bottom:12px">
      <div class="tile"><b>${stats.honestSkips}</b><span>Honest skips</span></div>
      <div class="tile"><b>${stats.freePasses}</b><span>Free passes used</span></div>
      <div class="tile"><b>${stats.partials}</b><span>Part done</span></div>
      <div class="tile"><b>${stats.moves}</b><span>Moved</span></div>
      <div class="tile"><b>${stats.awayDays}</b><span>Days away</span></div>
      <div class="tile"><b>${stats.lowEnergyDays}</b><span>Low-energy days</span></div>
      <div class="tile"><b>${stats.snoozes}</b><span>Snoozes</span></div>
    </div>
    ${reasons.length ? `<div class="section" style="margin-top:4px"><span>Why tasks were skipped</span></div>${hbars(reasons)}
      <div class="section"><span>Most skipped tasks</span></div>${hbars(tasks)}`
      : '<p class="small" style="margin:0">No skips in this period. When you tap ⋯ → "Couldn\'t do it", it shows up here.</p>'}
    ${stats.snoozes ? `<div class="section"><span>Most snoozed tasks</span></div>${hbars(Object.entries(stats.snoozesByTask).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([t, n]) => [esc(t), n]))}` : ''}
  </section>`;
}

function heatLevel(xp) {
  if (!xp) return 0;
  if (xp < 25) return 1;
  if (xp < 50) return 2;
  if (xp < 100) return 3;
  return 4;
}

function heatmap(stats) {
  const t = today();
  const start = weekStart(addDays(t, -364));
  const weeks = [];
  for (let w = 0; addDays(start, w * 7) <= t; w++) weeks.push(addDays(start, w * 7));

  let cells = '', months = '';
  weeks.forEach((ws, w) => {
    const first = parseDate(ws);
    if (first.getDate() <= 7) {
      months += `<span style="grid-column:${w + 1}">${first.toLocaleDateString('en-GB', { month: 'short' })}</span>`;
    }
    for (let i = 0; i < 7; i++) {
      const ds = addDays(ws, i);
      if (ds > t) { cells += '<i class="future"></i>'; continue; }
      const xp = stats.dailyXP[ds] || 0;
      cells += `<i class="l${heatLevel(xp)}" data-action="heat-day" data-date="${ds}" title="${fmtDate(ds)}: ${xp} XP"></i>`;
    }
  });

  return `<div class="heat-outer">
      <div class="heat-days"><span></span><span>Mon</span><span></span><span>Wed</span><span></span><span>Fri</span><span></span><span>Sun</span></div>
      <div class="heat-scroll">
        <div class="heat-months" style="grid-template-columns:repeat(${weeks.length},12px)">${months}</div>
        <div class="heat">${cells}</div>
      </div>
    </div>
    <div class="heat-foot">
      <span id="heatDetail">Tap a square to see that day.</span>
      <span class="legend">Less <i style="background:var(--g0)"></i><i style="background:var(--g1)"></i><i style="background:var(--g2)"></i><i style="background:var(--g3)"></i><i style="background:var(--g4)"></i> More</span>
    </div>`;
}

function drawExercise(p) {
  if (!window.Chart || !$('#cEx')) return;
  const css = getComputedStyle(document.documentElement);
  Chart.defaults.color = css.getPropertyValue('--muted').trim();
  Chart.defaults.borderColor = css.getPropertyValue('--border').trim();
  charts.push(new Chart($('#cEx'), lineChart(p, p.exSeries, css.getPropertyValue('--easy').trim(), i => `${i.raw} minutes`)));
}

// Line chart for a period (gaps where there's nothing to show, e.g. later this week)
function lineChart(p, data, color, label, y = {}) {
  const many = p.buckets.length > 31;
  return {
    type: 'line',
    data: {
      labels: p.buckets.map(b => b.label),
      datasets: [{
        data, borderColor: color, backgroundColor: color + '26', fill: true, cubicInterpolationMode: 'monotone',
        pointRadius: many ? 0 : 3, pointHoverRadius: 5, pointBackgroundColor: color, spanGaps: false,
      }],
    },
    options: {
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: { legend: { display: false }, tooltip: { callbacks: { title: i => bucketTitle(p, i[0].dataIndex), label } } },
      scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 10 } }, y: { beginAtZero: true, ...y, ticks: { precision: 0, ...(y.ticks || {}) } } },
    },
  };
}

function bucketTitle(p, i) {
  const b = p.buckets[i];
  if (b.week) return `Week of ${fmtDate(b.from)}`;
  if (p.unit === 'month') return parseDate(b.from).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  return fmtDate(b.from);
}

function drawCharts(p) {
  if (!window.Chart) {
    document.querySelectorAll('.chart-box').forEach(b => { b.innerHTML = '<p class="small">Charts could not load (are you offline?).</p>'; });
    return;
  }
  const css = getComputedStyle(document.documentElement);
  const v = n => css.getPropertyValue(n).trim();
  Chart.defaults.color = v('--muted');
  Chart.defaults.borderColor = v('--border');
  Chart.defaults.font.family = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

  const pct = chartMode === 'pct';
  charts.push(new Chart($('#cXP'), lineChart(p,
    pct ? p.pctSeries : p.xpSeries, v('--accent'),
    pct ? i => `${i.raw}% done` : i => `${i.raw} XP`,
    pct ? { max: 100, ticks: { callback: x => x + '%' } } : {})));

  const keys = Object.keys(DIFFICULTY);
  const total = keys.reduce((n, k) => n + p.byDiff[k], 0);
  charts.push(new Chart($('#cDiff'), {
    type: 'doughnut',
    data: {
      labels: keys.map(k => DIFFICULTY[k].label),
      datasets: [{
        data: total ? keys.map(k => p.byDiff[k]) : [1],
        backgroundColor: total ? keys.map(k => DIFFICULTY[k].color) : [v('--surface-2')],
        borderColor: v('--surface'), borderWidth: 3,
      }],
    },
    options: {
      maintainAspectRatio: false, cutout: '62%',
      plugins: { legend: { display: !!total, position: 'bottom', labels: { boxWidth: 10, padding: 12 } }, tooltip: { enabled: !!total } },
    },
  }));
}

// ======================================================================
// Actions
// ======================================================================
// Runs a change and marks "Clean Slate" if it emptied the backlog
function withBacklogCheck(fn) {
  const before = backlogItems(getState(), today()).length;
  update(fn);
  if (before > 0 && backlogItems(getState(), today()).length === 0 && !getState().flags?.cleanSlate) {
    update(s => { s.flags = s.flags || {}; s.flags.cleanSlate = now(); });
    toast('🧼 Backlog empty. Clean slate!');
  }
}

// Save what happened with a task on a day: done, partial, skipped or moved
function record(task, date, kind, extra = {}, el) {
  if (!task) return;
  const rect = el?.getBoundingClientRect();
  const before = computeStats(getState()).level;
  const id = uid();
  withBacklogCheck(s => {
    s.completions.push({
      id, taskId: task.id, taskTitle: task.title, date, doneOn: today(),
      completedAt: now(), updatedAt: now(), kind, difficulty: task.difficulty, fromBacklog: false, xp: 0, ...extra,
    });
  });
  if (kind === 'done' || kind === 'partial') celebrate(rect, extra.xp, kind === 'partial');
  const after = computeStats(getState()).level;
  if (after > before) levelUpToast(after);
  if (task.exercise && (kind === 'done' || kind === 'partial')) setTimeout(() => openWorkout({ task, compId: id, date }), 450);
  return id;
}

function complete(task, date, fromBacklog, el, versionKey = 'normal') {
  const v = taskVersions(task).find(x => x.key === versionKey) || taskVersions(task).find(x => x.key === 'normal');
  const extra = { xp: v.xp, fromBacklog };
  if (fromBacklog && perkOn('backlog')) Object.assign(extra, { xp: v.xp + 10, perkBonus: 10 });
  const boost = activeBoost(getState());
  if (boost) Object.assign(extra, { xp: extra.xp + v.xp, boostMult: 2, boostId: boost.id });
  if (v.key !== 'normal') Object.assign(extra, { version: v.key, difficulty: v.difficulty });
  if (boost && boost.key !== 'day') update(st => { const x = st.chests.find(y => y.id === boost.id); x.left = Math.max(0, (x.left || 0) - 1); x.updatedAt = now(); });
  record(task, date, 'done', extra, el);
  if (boost && boost.key !== 'day' && !activeBoost(getState())) setTimeout(() => toast('⚡ Boost used up. Nice work!'), 600);
}

// Did more after all: switch a done check-off to a bigger version and add the XP difference
function upgrade(task, compId, versionKey, el) {
  const c = getState().completions.find(x => x.id === compId);
  const v = taskVersions(task).find(x => x.key === versionKey);
  if (!c || !v) return;
  const gain = v.xp * (c.boostMult || 1) + (c.perkBonus || 0) - (c.xp || 0);
  const before = computeStats(getState()).level;
  update(s => {
    const x = s.completions.find(y => y.id === compId);
    Object.assign(x, { version: v.key, difficulty: v.difficulty, xp: v.xp * (x.boostMult || 1) + (x.perkBonus || 0), updatedAt: now() });
  });
  if (gain > 0) celebrate(el?.getBoundingClientRect(), gain, false);
  const after = computeStats(getState()).level;
  if (after > before) levelUpToast(after);
}

function undo(compId) {
  update(s => {
    const c = s.completions.find(x => x.id === compId);
    if (c) { c.deleted = true; c.updatedAt = now(); }
    const b = c?.boostId && (s.chests || []).find(x => x.id === c.boostId);
    if (b && b.key !== 'day') { b.left = Math.min(3, (b.left || 0) + 1); b.updatedAt = now(); }
    // A workout noted for this check-off goes too
    for (const w of s.workouts || []) if (w.compId === compId && !w.deleted) { w.deleted = true; w.updatedAt = now(); }
  });
}

function moveToTomorrow(task, date) {
  const tomorrow = addDays(today(), 1);
  if (task.type === 'once') {
    update(s => { const t = s.tasks.find(x => x.id === task.id); t.dueDate = tomorrow; t.updatedAt = now(); });
  } else {
    const existing = getState().completions.find(c => !c.deleted && c.kind === 'moved' && c.taskId === task.id && c.date === date);
    if (existing) update(s => { const c = s.completions.find(x => x.id === existing.id); c.movedTo = tomorrow; c.updatedAt = now(); });
    else record(task, date, 'moved', { movedTo: tomorrow });
  }
  toast(`➜ <b>${esc(task.title)}</b> moved to tomorrow`);
}

function toggleLowEnergy() {
  const t = today();
  const on = !isLowEnergy(getState(), t);
  update(s => {
    s.lowEnergy = s.lowEnergy || [];
    const id = 'le-' + t;
    const x = s.lowEnergy.find(e => e.id === id);
    if (x) { x.on = on; x.updatedAt = now(); }
    else s.lowEnergy.push({ id, date: t, on, updatedAt: now() });
  });
  toast(on ? '🌙 Low-energy day. Only Easy tasks and easier versions today, be kind to yourself.' : '🔋 Low-energy day turned off');
}

// ---------- options sheet (⋯) ----------
const sheet = $('#sheetDialog');
let sheetCtx = null;

function skipReasons() {
  return getState().settings.skipReasons?.length ? getState().settings.skipReasons : DEFAULT_SKIP_REASONS;
}

function openSheet(task, date, backlog) {
  if (!task) return;
  sheetCtx = { task, date, backlog };
  const s = getState();
  const ix = buildIndex(s);
  const usedFree = [...ix.byKey.values()].some(c => c.kind === 'skipped' && c.date === date);
  $('#sheetTitle').textContent = task.title;
  $('#sheetSub').textContent = backlog ? `From ${fmtDate(date)}` : (date === today() ? 'Today' : fmtDate(date));
  $('#sheetPartialXP').textContent = `+${partialXP(task.difficulty)} XP`;
  $('#sheetMoveBtn').hidden = backlog || (task.type === 'once' && !task.dueDate);
  $('#sheetReasons').innerHTML = skipReasons().map(r =>
    `<button type="button" class="reason" data-reason="${esc(r.id)}">${esc(r.icon)} ${esc(r.label)}</button>`).join('');
  $('#sheetOther').hidden = true;
  $('#sheetNote').value = '';
  $('#sheetFreeInfo').innerHTML = usedFree
    ? `You already used the free pass for ${date === today() ? 'today' : 'that day'}, so this one counts as missed for streaks and goals (you still get +${honestXP()} XP).`
    : `🎟️ Free pass available: this skip won't break streaks or goals.`;
  sheet.showModal();
}

function skipWith(reason, note) {
  const { task, date, backlog } = sheetCtx;
  sheet.close();
  const xp = honestXP();
  record(task, date, 'skipped', { xp, reason, note: note || '', fromBacklog: !!backlog });
  toast(`🤝 Thanks for being honest. +${xp} XP`);
}

sheet.addEventListener('click', e => {
  if (e.target === sheet) { sheet.close(); return; }
  const b = e.target.closest('button');
  if (!b || !sheetCtx) return;
  const { task, date, backlog } = sheetCtx;
  if (b.dataset.reason) {
    if (b.dataset.reason === 'other') { $('#sheetOther').hidden = false; $('#sheetNote').focus(); return; }
    skipWith(b.dataset.reason);
    return;
  }
  if (b.dataset.focus) { sheet.close(); startTimer(task, date, !!backlog, 'focus', +b.dataset.focus); return; }
  switch (b.dataset.sheet) {
    case 't2': sheet.close(); startTimer(task, date, !!backlog, '2min', 2); return;
    case 'partial': sheet.close(); record(task, date, 'partial', { xp: partialXP(task.difficulty), fromBacklog: !!backlog }, b); break;
    case 'move': sheet.close(); moveToTomorrow(task, date); break;
    case 'other-save': skipWith('other', $('#sheetNote').value.trim()); break;
    case 'close': sheet.close(); break;
  }
});
$('#sheetNote').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); skipWith('other', e.target.value.trim()); } });

function addToGoal(goalId, amount, el) {
  const rect = el?.getBoundingClientRect();
  update(s => {
    s.goalLogs = s.goalLogs || [];
    s.goalLogs.push({ id: uid(), goalId, amount, at: now(), updatedAt: now() });
  });
  if (amount > 0 && getState().settings.celebrate && rect) floatText(rect, `+${amount}`);
}

// Award goals that were just reached (bonus XP), and achievements
function checkProgress() {
  giveBackTreatChests();
  syncRoutineBonuses();
  syncDiceBonus();
  const s = getState();
  const t = today();
  let stats = computeStats(s);
  const reached = liveGoals(s).filter(g => !g.completedAt && goalProgress(s, g, t, stats.dailyXP).status === 'achieved');
  if (reached.length) {
    update(st => {
      for (const r of reached) {
        const g = st.goals.find(x => x.id === r.id);
        g.completedAt = now(); g.updatedAt = now();
        const id = 'goal-' + g.id; // same id on every device, so it's never counted twice
        if (!st.completions.some(c => c.id === id)) {
          st.completions.push({
            id, kind: 'goal', goalId: g.id, taskTitle: g.title, xp: goalReward(g),
            date: t, doneOn: t, completedAt: now(), updatedAt: now(),
          });
        }
      }
    });
    reached.forEach(g => toast(`🎯 <b>Goal reached:</b> ${esc(g.title)}! +${goalReward(g)} XP`, true));
    stats = computeStats(getState());
  }

  const nowReached = liveGrand(getState()).filter(g => !g.claimedAt && !g.reachedAt && grandProgress(getState(), g).reached);
  if (nowReached.length) {
    update(st => nowReached.forEach(g => { const x = st.grand.find(y => y.id === g.id); x.reachedAt = now(); x.updatedAt = now(); }));
    nowReached.forEach(g => toast(`🌠 <b>${esc(g.title)}</b> reached! Go to Rewards to claim it 🎉`, true));
  }

  const fresh = ACHIEVEMENTS.filter(a => !getState().achievements[a.id] && a.value(stats) >= a.target);
  if (!fresh.length) return;
  update(st => { fresh.forEach(a => { st.achievements[a.id] = now(); }); });
  // Several at once (e.g. after an update) → one calm message instead of a pile
  if (fresh.length > 3) {
    toast(`🏆 <b>${fresh.length} new achievements</b> unlocked: ${fresh.map(a => a.icon).join(' ')}<br><span class="small">See them under Badges.</span>`, true);
  } else {
    fresh.forEach(a => toast(`${a.icon} ${a.secret ? 'Secret achievement' : 'Achievement'} unlocked: <b>${esc(a.name)}</b>`, true));
  }
}

// ---------- feedback ----------
function toast(html, big = false) {
  const el = document.createElement('div');
  el.className = 'toast' + (big ? ' big' : '');
  el.innerHTML = html;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), big ? 4500 : 2800);
}

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

function floatText(rect, text) {
  if (reducedMotion()) return;
  const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
  const f = document.createElement('div');
  f.className = 'float-xp';
  f.textContent = text;
  f.style.left = `${x + 18}px`; f.style.top = `${y - 12}px`;
  document.body.appendChild(f);
  f.animate([{ transform: 'translateY(0)', opacity: 1 }, { transform: 'translateY(-46px)', opacity: 0 }],
    { duration: 1000, easing: 'ease-out' }).onfinish = () => f.remove();
}

function celebrate(rect, xp, small = false) {
  if (!getState().settings.celebrate || !rect || reducedMotion()) return;
  if (xp) floatText(rect, `+${xp} XP`);
  const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
  const st = getState();
  const style = ownedUnlocks(st).has(st.settings.confetti) ? UNLOCKS.find(u => u.id === st.settings.confetti) : null;
  const colors = style?.colors || ['#8b7cf6', '#4ade80', '#facc15', '#fb923c', '#f87171', '#60a5fa'];
  for (let i = 0; i < (small ? 8 : 22); i++) {
    const p = document.createElement('i');
    p.className = 'confetti';
    p.style.left = `${x}px`; p.style.top = `${y}px`;
    if (style?.chars) { p.className = 'confetti emoji'; p.textContent = style.chars[i % style.chars.length]; }
    else p.style.background = colors[i % colors.length];
    document.body.appendChild(p);
    const angle = Math.random() * Math.PI * 2, dist = 40 + Math.random() * 70;
    p.animate([
      { transform: 'translate(0,0) rotate(0)', opacity: 1 },
      { transform: `translate(${Math.cos(angle) * dist}px, ${Math.sin(angle) * dist + 40}px) rotate(${Math.random() * 540}deg)`, opacity: 0 },
    ], { duration: 700 + Math.random() * 400, easing: 'cubic-bezier(.2,.7,.4,1)' }).onfinish = () => p.remove();
  }
}

// ======================================================================
// Task dialog
// ======================================================================
const dialog = $('#taskDialog');
const form = $('#taskForm');
let editing = null, fType = 'daily', fDays = new Set(), fDiff = 'easy', fEasyDiff = 'easy', fHardDiff = 'hard', fPart = '';

$('#dayChips').innerHTML = WEEKDAYS.map(w => `<button type="button" data-day="${w.d}" title="${w.long}">${w.short}</button>`).join('');
const diffButtons = (mult, attr = 'diff') => Object.entries(DIFFICULTY).map(([k, d]) =>
  `<button type="button" data-${attr}="${k}">${d.label}<small>${d.xp * mult} XP</small></button>`).join('');
$('#diffSeg').innerHTML = diffButtons(1);
$('#easierSeg').innerHTML = diffButtons(1, 'ediff');
$('#harderSeg').innerHTML = diffButtons(1, 'hdiff');
const DIFF_KEYS = Object.keys(DIFFICULTY);
const stepDiff = (k, n) => DIFF_KEYS[Math.min(DIFF_KEYS.length - 1, Math.max(0, DIFF_KEYS.indexOf(k) + n))];

function openTaskDialog(task) {
  editing = task || null;
  form.reset();
  $('#dialogTitle').textContent = task ? 'Edit task' : 'New task';
  form.elements.taskName.value = task?.title || '';
  fType = task?.type || 'daily';
  fDays = new Set(task?.days?.length ? task.days : [new Date().getDay()]);
  fDiff = task?.difficulty || 'easy';
  form.elements.dayOfMonth.value = task?.dayOfMonth || new Date().getDate();
  form.elements.dueDate.value = task?.dueDate || '';
  form.elements.reminderTime.value = task?.reminderTime || '';
  form.elements.easierText.value = task?.easier?.text || '';
  form.elements.harderText.value = task?.harder?.text || '';
  fEasyDiff = task?.easier?.difficulty || stepDiff(fDiff, -1);
  fHardDiff = task?.harder?.difficulty || stepDiff(fDiff, 1);
  $('#versionsBox').open = !!(task?.easier?.text || task?.harder?.text);
  fPart = task?.dayPart || '';
  form.elements.exercise.checked = !!task?.exercise;
  const inR = task && routineOf(getState(), task.id);
  $('#partHint').hidden = !inR;
  if (inR) $('#partHint').textContent = `This task is in the routine "${inR.title}", so it shows where that routine is.`;
  $('#deleteTaskBtn').hidden = !task;
  syncForm();
  dialog.showModal();
  if (!task) form.elements.taskName.focus();
}

function syncForm() {
  form.querySelectorAll('#typeSeg button').forEach(b => b.classList.toggle('on', b.dataset.type === fType));
  form.querySelectorAll('.when').forEach(el => el.classList.toggle('show', el.dataset.when === fType));
  form.querySelectorAll('#dayChips button').forEach(b => b.classList.toggle('on', fDays.has(+b.dataset.day)));
  form.querySelectorAll('#diffSeg button').forEach(b => b.classList.toggle('on', b.dataset.diff === fDiff));
  form.querySelectorAll('#partSeg button').forEach(b => b.classList.toggle('on', b.dataset.part === fPart));
  form.querySelectorAll('#easierSeg button').forEach(b => b.classList.toggle('on', b.dataset.ediff === fEasyDiff));
  form.querySelectorAll('#harderSeg button').forEach(b => b.classList.toggle('on', b.dataset.hdiff === fHardDiff));
}

form.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.type) { fType = b.dataset.type; syncForm(); }
  else if (b.dataset.day) {
    const d = +b.dataset.day;
    fDays.has(d) ? fDays.delete(d) : fDays.add(d);
    syncForm();
  } else if (b.dataset.diff) { fDiff = b.dataset.diff; syncForm(); }
  else if (b.dataset.part != null) { fPart = b.dataset.part; syncForm(); }
  else if (b.dataset.ediff) { fEasyDiff = b.dataset.ediff; syncForm(); }
  else if (b.dataset.hdiff) { fHardDiff = b.dataset.hdiff; syncForm(); }
});

$('#cancelTaskBtn').addEventListener('click', () => dialog.close());
dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close(); });

$('#deleteTaskBtn').addEventListener('click', () => {
  if (!editing) return;
  if (!confirm(`Delete "${editing.title}"? The XP you already earned stays.`)) return;
  update(s => {
    const t = s.tasks.find(x => x.id === editing.id);
    if (t) { t.deleted = true; t.updatedAt = now(); }
  });
  dialog.close();
});

form.addEventListener('submit', e => {
  e.preventDefault();
  const title = form.elements.taskName.value.trim();
  if (!title) { form.elements.taskName.focus(); return; }
  if (fType === 'weekly' && fDays.size === 0) { toast('Pick at least one day 🙂'); return; }
  const dom = Math.min(31, Math.max(1, parseInt(form.elements.dayOfMonth.value, 10) || 1));
  const data = {
    title,
    type: fType,
    difficulty: fDiff,
    days: fType === 'weekly' ? [...fDays].sort() : [],
    dayOfMonth: fType === 'monthly' ? dom : null,
    dueDate: fType === 'once' ? (form.elements.dueDate.value || null) : null,
    reminderTime: form.elements.reminderTime.value || null,
    dayPart: fPart || null,
    exercise: form.elements.exercise.checked,
    easier: form.elements.easierText.value.trim() ? { text: form.elements.easierText.value.trim(), difficulty: fEasyDiff } : null,
    harder: form.elements.harderText.value.trim() ? { text: form.elements.harderText.value.trim(), difficulty: fHardDiff } : null,
  };
  update(s => {
    if (editing) {
      const t = s.tasks.find(x => x.id === editing.id);
      if (!t) return;
      const scheduleChanged = t.type !== data.type || String(t.days) !== String(data.days) || t.dayOfMonth !== data.dayOfMonth;
      Object.assign(t, data, { updatedAt: now() });
      // Don't turn old days into "missed" items when the schedule changes
      if (scheduleChanged) t.scheduleFrom = today();
    } else {
      s.tasks.push({ id: uid(), ...data, createdAt: now(), createdDate: today(), updatedAt: now() });
    }
  });
  dialog.close();
  if (!editing) toast(`Added <b>${esc(title)}</b>${data.reminderTime ? ` · 🔔 ${esc(data.reminderTime)}` : ''}`);
});

// ======================================================================
// Goal dialog
// ======================================================================
const gDialog = $('#goalDialog');
const gForm = $('#goalForm');
let gEditing = null, gType = 'count', gDiff = 'medium';
const GOAL_HINTS = {
  count: 'Count something up yourself, e.g. books read or € saved.',
  streak: 'Do a task every time it\'s scheduled, or earn enough XP, a number of times in a row.',
  rate: 'Finish at least a percentage of your scheduled tasks before the end date.',
};
$('#goalDiffSeg').innerHTML = diffButtons(5);

function taskOptions(selected, first) {
  return first + liveTasks(getState()).filter(t => t.type !== 'once')
    .map(t => `<option value="${t.id}" ${t.id === selected ? 'selected' : ''}>${esc(t.title)} (${esc(scheduleLabel(t))})</option>`).join('');
}

function openGoalDialog(goal) {
  gEditing = goal || null;
  gForm.reset();
  $('#goalDialogTitle').textContent = goal ? 'Edit goal' : 'New goal';
  gForm.elements.goalName.value = goal?.title || '';
  gType = goal?.type || 'count';
  gDiff = goal?.difficulty || 'medium';
  gForm.elements.countTarget.value = goal?.type === 'count' ? goal.target : 10;
  gForm.elements.countUnit.value = goal?.unit || '';
  $('#streakSource').innerHTML = taskOptions(goal?.taskId, `<option value="xp" ${goal?.source === 'xp' ? 'selected' : ''}>Days with enough XP</option>`);
  gForm.elements.streakTarget.value = goal?.type === 'streak' ? goal.target : 7;
  gForm.elements.xpThreshold.value = goal?.xpThreshold || 50;
  $('#rateScope').innerHTML = taskOptions(goal?.scope, `<option value="all" ${!goal?.scope || goal.scope === 'all' ? 'selected' : ''}>All my tasks</option>`);
  gForm.elements.ratePct.value = goal?.targetPct || 80;
  gForm.elements.startDate.value = goal?.startDate || today();
  gForm.elements.deadline.value = goal?.deadline || '';
  $('#deleteGoalBtn').hidden = !goal;
  syncGoalForm();
  gDialog.showModal();
  if (!goal) gForm.elements.goalName.focus();
}

function syncGoalForm() {
  gForm.querySelectorAll('#goalTypeSeg button').forEach(b => b.classList.toggle('on', b.dataset.gtype === gType));
  gForm.querySelectorAll('.gwhen').forEach(el => el.classList.toggle('show', el.dataset.gwhen === gType));
  gForm.querySelectorAll('#goalDiffSeg button').forEach(b => b.classList.toggle('on', b.dataset.diff === gDiff));
  $('#goalTypeHint').textContent = GOAL_HINTS[gType];
  $('#xpThresholdField').style.display = $('#streakSource').value === 'xp' ? '' : 'none';
  $('#deadlineLabel').innerHTML = gType === 'rate' ? 'End date' : 'Deadline <em>(optional)</em>';
}

gForm.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.gtype) { gType = b.dataset.gtype; syncGoalForm(); }
  else if (b.dataset.diff) { gDiff = b.dataset.diff; syncGoalForm(); }
});
$('#streakSource').addEventListener('change', syncGoalForm);
$('#cancelGoalBtn').addEventListener('click', () => gDialog.close());
gDialog.addEventListener('click', e => { if (e.target === gDialog) gDialog.close(); });

$('#deleteGoalBtn').addEventListener('click', () => {
  if (!gEditing) return;
  if (!confirm(`Delete the goal "${gEditing.title}"? Bonus XP you already got stays.`)) return;
  update(s => {
    const g = s.goals.find(x => x.id === gEditing.id);
    if (g) { g.deleted = true; g.updatedAt = now(); }
  });
  gDialog.close();
});

gForm.addEventListener('submit', e => {
  e.preventDefault();
  const f = gForm.elements;
  const title = f.goalName.value.trim();
  if (!title) { f.goalName.focus(); return; }
  const int = (v, min, max, def) => Math.min(max, Math.max(min, parseInt(v, 10) || def));
  const data = { title, type: gType, difficulty: gDiff, deadline: f.deadline.value || null };

  if (gType === 'count') Object.assign(data, { target: int(f.countTarget.value, 1, 1e9, 10), unit: f.countUnit.value.trim() });
  if (gType === 'streak') {
    const src = f.streakSource.value;
    Object.assign(data, {
      target: int(f.streakTarget.value, 2, 10000, 7),
      source: src === 'xp' ? 'xp' : 'task',
      taskId: src === 'xp' ? null : src,
      xpThreshold: int(f.xpThreshold.value, 10, 10000, 50),
      startDate: gEditing?.startDate || today(),
    });
  }
  if (gType === 'rate') {
    if (!data.deadline) { toast('Pick an end date for this goal 🙂'); f.deadline.focus(); return; }
    const start = f.startDate.value || today();
    if (data.deadline < start) { toast('The end date should be after the start date'); return; }
    Object.assign(data, { scope: f.rateScope.value, targetPct: int(f.ratePct.value, 1, 100, 80), startDate: start });
  }

  update(s => {
    s.goals = s.goals || [];
    if (gEditing) {
      const g = s.goals.find(x => x.id === gEditing.id);
      if (g) Object.assign(g, data, { updatedAt: now() });
    } else {
      s.goals.push({ id: uid(), ...data, createdAt: now(), updatedAt: now() });
    }
  });
  gDialog.close();
  if (!gEditing) toast(`🎯 New goal: <b>${esc(title)}</b>`);
});

// ======================================================================
// Away dialog
// ======================================================================
const aDialog = $('#awayDialog');
const aForm = $('#awayForm');
let aEditing = null;

function openAwayDialog(away) {
  aEditing = away || null;
  aForm.reset();
  $('#awayTitle').textContent = away ? 'Edit time away' : 'Plan time away';
  aForm.elements.from.value = away?.from || today();
  aForm.elements.to.value = away?.to || addDays(today(), 2);
  aForm.elements.all.checked = away ? !!away.all : true;
  aForm.elements.note.value = away?.note || '';
  const chosen = new Set(away?.taskIds || []);
  $('#awayTasks').innerHTML = liveTasks(getState()).filter(t => t.type !== 'once' || t.dueDate).map(t =>
    `<label><input type="checkbox" value="${t.id}" ${chosen.has(t.id) ? 'checked' : ''}> ${esc(t.title)} <span class="small">· ${esc(scheduleLabel(t))}</span></label>`).join('')
    || '<p class="small">No tasks yet.</p>';
  $('#deleteAwayBtn').hidden = !away;
  syncAwayForm();
  aDialog.showModal();
}
const syncAwayForm = () => { $('#awayTaskField').hidden = $('#awayAll').checked; };
$('#awayAll').addEventListener('change', syncAwayForm);
$('#cancelAwayBtn').addEventListener('click', () => aDialog.close());
aDialog.addEventListener('click', e => { if (e.target === aDialog) aDialog.close(); });
$('#deleteAwayBtn').addEventListener('click', () => {
  if (!aEditing || !confirm('Delete this time away?')) return;
  update(s => { const a = s.away.find(x => x.id === aEditing.id); if (a) { a.deleted = true; a.updatedAt = now(); } });
  aDialog.close();
});
aForm.addEventListener('submit', e => {
  e.preventDefault();
  const f = aForm.elements;
  const from = f.from.value, to = f.to.value;
  if (!from || !to) { toast('Pick both dates 🙂'); return; }
  if (to < from) { toast('"Until" should be on or after "From"'); return; }
  const all = f.all.checked;
  const taskIds = all ? [] : [...aForm.querySelectorAll('#awayTasks input:checked')].map(i => i.value);
  if (!all && !taskIds.length) { toast('Pick at least one task, or choose "All tasks"'); return; }
  const data = { from, to, all, taskIds, note: f.note.value.trim() };
  update(s => {
    s.away = s.away || [];
    if (aEditing) { const a = s.away.find(x => x.id === aEditing.id); if (a) Object.assign(a, data, { updatedAt: now() }); }
    else s.away.push({ id: uid(), ...data, createdAt: now(), updatedAt: now() });
  });
  aDialog.close();
  if (!aEditing) toast(all ? '🏖️ Holiday planned. Enjoy!' : '🏖️ Time away planned');
});

// ======================================================================
// Timers: "just 2 minutes" and focus timer
// ======================================================================
const TIMER_KEY = 'lifequest:timer';
let timer = null, audio = null;
try { timer = JSON.parse(localStorage.getItem(TIMER_KEY) || 'null'); } catch { timer = null; }
const saveTimer = () => { try { timer ? localStorage.setItem(TIMER_KEY, JSON.stringify(timer)) : localStorage.removeItem(TIMER_KEY); } catch { /* ignore */ } };

function startTimer(task, date, backlog, mode, minutes, version) {
  if (timer && !confirm(`A timer for "${timer.title}" is still running. Stop it and start this one?`)) return;
  if (timer) logSession();
  try { audio = audio || new (window.AudioContext || window.webkitAudioContext)(); audio.resume?.(); } catch { audio = null; }
  const t = Date.now();
  timer = { taskId: task.id, title: task.title, date, backlog, version: version || null, mode, start: t, end: t + minutes * 60000, ended: false };
  saveTimer();
  renderTimer();
  toast(mode === '2min' ? '⏱️ Just 2 minutes. You can stop after that.' : `🎯 Focus for ${minutes} minutes`);
}

function chime() {
  try { navigator.vibrate?.([120, 80, 120]); } catch { /* ignore */ }
  if (!audio) return;
  const t0 = audio.currentTime;
  [659.25, 880].forEach((f, i) => {
    const o = audio.createOscillator(), g = audio.createGain();
    o.type = 'sine'; o.frequency.value = f;
    g.gain.setValueAtTime(0, t0 + i * 0.35);
    g.gain.linearRampToValueAtTime(0.18, t0 + i * 0.35 + 0.03);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + i * 0.35 + 1.2);
    o.connect(g).connect(audio.destination);
    o.start(t0 + i * 0.35); o.stop(t0 + i * 0.35 + 1.3);
  });
}

async function notifyLocal(title, body) {
  if (!document.hidden || !('Notification' in window) || Notification.permission !== 'granted') return;
  try { const reg = await navigator.serviceWorker?.getRegistration(); reg ? reg.showNotification(title, { body, tag: 'timer' }) : new Notification(title, { body }); } catch { /* ignore */ }
}

// Save the minutes spent (once per timer)
function logSession() {
  if (!timer) return;
  const minutes = Math.max(1, Math.round((Math.min(Date.now(), timer.ended ? timer.endedAt || Date.now() : Date.now()) - timer.start) / 60000));
  const t = timer;
  update(s => {
    s.sessions = s.sessions || [];
    s.sessions.push({ id: uid(), taskId: t.taskId, taskTitle: t.title, date: today(), minutes, startedWith: t.firstMode || t.mode, at: now(), updatedAt: now() });
  });
}

function timerEnd() {
  if (!timer || timer.ended) return;
  timer.ended = true; timer.endedAt = Date.now();
  saveTimer();
  chime();
  notifyLocal(timer.mode === '2min' ? '⏱️ 2 minutes done!' : '🎯 Focus time is up', `${timer.title}: how did it go?`);
  renderTimer();
}

const mmss = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

function renderTimer() {
  const bar = $('#timerBar');
  document.body.classList.toggle('has-timer', !!timer);
  if (!timer) { bar.hidden = true; bar.innerHTML = ''; return; }
  bar.hidden = false;
  const left = timer.end - Date.now();
  if (!timer.ended && left > 0) {
    bar.className = 'timer-bar';
    bar.innerHTML = `<span class="tb-icon">${timer.mode === '2min' ? '⏱️' : '🎯'}</span>
      <span class="tb-text"><b>${esc(timer.title)}</b><span class="small">${timer.mode === '2min' ? 'Just starting' : 'Focus'}</span></span>
      <span class="tb-time">${mmss(left)}</span>
      <button class="btn small ghost" data-timer="stop">Stop</button>`;
    return;
  }
  bar.className = 'timer-bar ended';
  const two = timer.mode === '2min' && !timer.firstMode;
  bar.innerHTML = `<div class="tb-q">${two ? '⏱️ <b>2 minutes done!</b> Want to keep going?' : `🎯 <b>${esc(timer.title)}</b>: how did it go?`}</div>
    <div class="tb-actions">
      <button class="btn small primary" data-timer="done">✓ Done</button>
      ${two
        ? `<span class="small">Keep going:</span><button class="btn small" data-timer="more" data-min="5">5</button><button class="btn small" data-timer="more" data-min="15">15</button><button class="btn small" data-timer="more" data-min="25">25 min</button>
           <button class="btn small ghost" data-timer="part">Stop here (part done)</button>`
        : `<button class="btn small" data-timer="more" data-min="5">+5 min</button>
           <button class="btn small ghost" data-timer="part">◐ Part done</button>
           <button class="btn small ghost" data-timer="notyet">Not yet</button>`}
    </div>`;
}

$('#timerBar').addEventListener('click', e => {
  const b = e.target.closest('[data-timer]');
  if (!b || !timer) return;
  const s = getState();
  const task = s.tasks.find(t => t.id === timer.taskId);
  const handled = task && compFor(buildIndex(s), task, timer.date);
  const finish = () => { logSession(); timer = null; saveTimer(); renderTimer(); };
  switch (b.dataset.timer) {
    case 'stop': timer.end = Date.now(); timerEnd(); break;
    case 'more':
      if (timer.mode === '2min') { timer.firstMode = '2min'; timer.mode = 'focus'; }
      timer.ended = false; timer.end = Date.now() + +b.dataset.min * 60000;
      saveTimer(); renderTimer(); break;
    case 'done': { const t = timer; finish(); if (task && !handled) complete(task, t.date, t.backlog, b, t.version || undefined); break; }
    case 'part': { const t = timer; finish(); if (task && !handled) record(task, t.date, 'partial', { xp: partialXP(task.difficulty), fromBacklog: t.backlog }, b); else toast('Time saved ⏱️'); break; }
    case 'notyet': finish(); toast('⏱️ Time saved. Every minute counts.'); break;
  }
});

setInterval(() => {
  if (!timer || timer.ended) return;
  if (Date.now() >= timer.end) timerEnd(); else { const el = $('#timerBar .tb-time'); if (el) el.textContent = mmss(timer.end - Date.now()); }
}, 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && timer && !timer.ended && Date.now() >= timer.end) timerEnd(); });

// ======================================================================
// "What now?" picker
// ======================================================================
const picker = $('#pickDialog');
let pickEnergy = null, lastPick = null, pickNow = null, pickOnly = false;

function openPicker() { pickEnergy = null; lastPick = null; renderPicker(); picker.showModal(); }

function pickCandidates() {
  const s = getState(), t = today(), ix = buildIndex(s);
  const items = todayItems(s, t, ix).filter(i => i.status === 'open');
  // In a routine, only suggest the next task in its order
  const skip = new Set();
  for (const r of liveRoutines(s)) {
    const mine = items.filter(i => (r.taskIds || []).includes(i.task.id))
      .sort((a, b) => r.taskIds.indexOf(a.task.id) - r.taskIds.indexOf(b.task.id));
    mine.slice(1).forEach(i => skip.add(i));
  }
  const list = items.filter(i => !skip.has(i)).map(i => ({ ...i, backlog: false }));
  anytimeItems(s, t, ix).filter(i => !i.comp).forEach(i => list.push({ ...i, backlog: false }));
  backlogItems(s, t, ix).forEach(i => list.push({ task: i.task, date: i.date, backlog: true }));
  return list;
}

function chooseVersion(task, energy, date) {
  const vs = taskVersions(task);
  const has = k => vs.find(v => v.key === k);
  if (energy === 'low' && has('easy')) return has('easy');
  if (energy === 'lots' && has('hard')) return has('hard');
  if (isLowEnergy(getState(), date) && lowEnergyVersion(task)) return has('easy');
  return has('normal');
}

function weight(c, v, energy) {
  const x = v.xp;
  let w = 1;
  if (energy === 'low') w *= x <= 10 ? 4 : x <= 25 ? 2 : x <= 50 ? 0.4 : 0.1;
  if (energy === 'ok') w *= x >= 100 ? 0.5 : 1;
  if (energy === 'lots') w *= x >= 50 ? 3 : 1;
  const part = c.task.dayPart || routineOf(getState(), c.task.id)?.dayPart;
  if (part) w *= part === currentDayPart() ? 2.5 : 0.5;
  if (c.backlog) w *= 0.6;
  return w;
}

function pickOne() {
  let list = pickCandidates().map(c => ({ c, v: chooseVersion(c.task, pickEnergy, c.date) }));
  // Low energy: leave out the big ones (unless that's all there is)
  if (pickEnergy === 'low' && list.some(x => x.v.xp <= 25)) list = list.filter(x => x.v.xp <= 25);
  pickOnly = list.length === 1;
  if (list.length > 1 && lastPick) list = list.filter(x => !(x.c.task.id === lastPick.task.id && x.c.date === lastPick.date));
  if (!list.length) return null;
  const ws = list.map(x => weight(x.c, x.v, pickEnergy));
  let r = Math.random() * ws.reduce((a, b) => a + b, 0);
  for (let i = 0; i < list.length; i++) { r -= ws[i]; if (r <= 0) return list[i]; }
  return list[list.length - 1];
}

function renderPicker() {
  const body = $('#pickBody');
  if (!pickEnergy) {
    body.innerHTML = `<p class="small">How much energy do you have right now?</p>
      <div class="energy-row">
        <button class="sheet-btn" data-energy="low"><span>🪫 Low</span><small>Something small</small></button>
        <button class="sheet-btn" data-energy="ok"><span>🙂 Okay</span><small>A normal task</small></button>
        <button class="sheet-btn" data-energy="lots"><span>💪 Lots</span><small>Bring it on</small></button>
      </div>`;
    return;
  }
  pickNow = pickOne();
  if (!pickNow) { body.innerHTML = `<p>Nothing left to pick. Everything is handled ✨</p>`; return; }
  const { c, v } = pickNow;
  lastPick = c;
  const d = DIFFICULTY[v.difficulty];
  body.innerHTML = `<div class="pick-card">
      <div class="small">${pickOnly ? 'This is the only one that fits right now:' : c.backlog ? `From your backlog (${fmtDate(c.date)})` : 'How about:'}</div>
      <div class="pick-title">${v.key !== 'normal' ? VERSIONS[v.key].icon + ' ' : ''}${esc(c.task.title)}</div>
      ${v.key !== 'normal' ? `<div class="small">${VERSIONS[v.key].label} version: ${esc(v.text)}</div>` : ''}
      <div class="meta"><span class="tag ${v.difficulty}">${d.label}</span> <b class="xp">+${v.xp} XP</b></div>
    </div>
    <div class="pick-actions">
      <button class="btn primary" data-pick="start">⏱️ Start with 2 minutes</button>
      <button class="btn" data-pick="done">✓ Already did it</button>
      <button class="btn ghost" data-pick="another">🔀 Another one</button>
      <button class="btn ghost" data-pick="energy">Change energy</button>
    </div>`;
}

picker.addEventListener('click', e => {
  if (e.target === picker) { picker.close(); return; }
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.energy) { pickEnergy = b.dataset.energy; renderPicker(); return; }
  const p = pickNow;
  switch (b.dataset.pick) {
    case 'close': picker.close(); break;
    case 'another': renderPicker(); break;
    case 'energy': pickEnergy = null; renderPicker(); break;
    case 'start': picker.close(); startTimer(p.c.task, p.c.date, p.c.backlog, '2min', 2, p.v.key !== 'normal' ? p.v.key : null); break;
    case 'done': picker.close(); complete(p.c.task, p.c.date, p.c.backlog, b, p.v.key); break;
  }
});

// ======================================================================
// Reward dialog
// ======================================================================
const wDialog = $('#rewardDialog');
const wForm = $('#rewardForm');
let wEditing = null;
function openRewardDialog(r) {
  wEditing = r || null;
  wForm.reset();
  $('#rewardTitle').textContent = r ? 'Edit reward' : 'New reward';
  wForm.elements.icon.value = r?.icon || '';
  wForm.elements.name.value = r?.title || '';
  wForm.elements.cost.value = r?.cost || 100;
  $('#deleteRewardBtn').hidden = !r;
  wDialog.showModal();
  if (!r) wForm.elements.name.focus();
}
$('#cancelRewardBtn').addEventListener('click', () => wDialog.close());
wDialog.addEventListener('click', e => { if (e.target === wDialog) wDialog.close(); });
$('#deleteRewardBtn').addEventListener('click', () => {
  if (!wEditing || !confirm(`Delete the reward "${wEditing.title}"?`)) return;
  update(s => { const r = s.rewards.find(x => x.id === wEditing.id); if (r) { r.deleted = true; r.updatedAt = now(); } });
  wDialog.close();
});
wForm.addEventListener('submit', e => {
  e.preventDefault();
  const title = wForm.elements.name.value.trim();
  if (!title) { wForm.elements.name.focus(); return; }
  const data = { title, icon: wForm.elements.icon.value.trim() || '🎁', cost: Math.max(1, Math.min(100000, parseInt(wForm.elements.cost.value, 10) || 100)) };
  update(s => {
    s.rewards = s.rewards || [];
    if (wEditing) { const r = s.rewards.find(x => x.id === wEditing.id); if (r) Object.assign(r, data, { updatedAt: now() }); }
    else s.rewards.push({ id: uid(), ...data, updatedAt: now() });
  });
  wDialog.close();
});

// ======================================================================
// Workout sheet: after an exercise task, an extra workout, or editing one
// ======================================================================
const woDialog = $('#workoutDialog');
const woForm = $('#workoutForm');
let woCtx = null, woType = null;
$('#exMins').innerHTML = [10, 20, 30, 45, 60, 90].map(m => `<button type="button" data-min="${m}">${m}</button>`).join('');

function exTypeList() {
  const custom = [...new Set(liveWorkouts(getState()).filter(w => w.typeId === 'custom').map(w => w.label))].slice(0, 6)
    .map(l => ({ id: 'custom', icon: '✨', label: l }));
  return [...EX_TYPES, ...custom];
}

// ctx: { task, compId, date } | { workout } | {}
function openWorkout(ctx) {
  woCtx = ctx;
  const s = getState();
  const w = ctx.workout;
  const task = ctx.task || (w?.taskId && s.tasks.find(x => x.id === w.taskId));
  woForm.reset();
  // Defaults: last workout for this task, or a timer used today
  const last = task && liveWorkouts(s).filter(x => x.taskId === task.id).sort((a, b) => (b.at || '').localeCompare(a.at || ''))[0];
  const timed = task && (s.sessions || []).filter(x => !x.deleted && x.taskId === task.id && x.date === today()).reduce((a, x) => a + x.minutes, 0);
  const src = w || last;
  woType = src ? { id: src.typeId, icon: src.icon, label: src.label } : null;
  woForm.elements.minutes.value = w?.minutes || timed || last?.minutes || '';
  woForm.elements.date.value = w?.date || ctx.date || today();
  woForm.elements.custom.value = woType?.id === 'custom' ? woType.label : '';
  $('#workoutTitle').textContent = w ? '🏋️ Edit workout' : task ? `🏋️ ${task.title}` : '🏋️ Log a workout';
  $('#workoutSub').textContent = w ? '' : task ? 'Nice! What did you do?' : 'A workout that wasn\'t a planned task. It gives XP by how long it was.';
  $('#deleteWorkoutBtn').hidden = !w;
  $('#skipWorkoutBtn').hidden = !!w;
  $('#skipWorkoutBtn').textContent = task && !w ? 'Skip details' : 'Cancel';
  renderWorkoutForm();
  woDialog.showModal();
}

function renderWorkoutForm() {
  $('#exTypes').innerHTML = exTypeList().map(t =>
    `<button type="button" data-wtype="${t.id}" data-label="${esc(t.label)}" data-icon="${esc(t.icon)}" class="${woType && woType.label === t.label ? 'on' : ''}">${t.icon} ${esc(t.label)}</button>`).join('');
  const m = parseInt(woForm.elements.minutes.value, 10) || 0;
  woForm.querySelectorAll('#exMins button').forEach(b => b.classList.toggle('on', +b.dataset.min === m));
  const extra = !woCtx.task && !(woCtx.workout?.taskId);
  $('#workoutXP').textContent = extra ? (m ? `+${workoutXP(m)} XP for this workout (under 15 min: 10 · 15+: 25 · 30+: 50 · 60+: 100)` : 'Under 15 min: 10 XP · 15+: 25 · 30+: 50 · 60+: 100') : 'The XP comes from the task itself.';
}

woForm.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.wtype) { woType = { id: b.dataset.wtype, icon: b.dataset.icon, label: b.dataset.label }; woForm.elements.custom.value = ''; renderWorkoutForm(); }
  else if (b.dataset.min) { woForm.elements.minutes.value = b.dataset.min; renderWorkoutForm(); }
});
woForm.elements.minutes.addEventListener('input', renderWorkoutForm);
woForm.elements.custom.addEventListener('input', e => { if (e.target.value.trim()) { woType = { id: 'custom', icon: '✨', label: e.target.value.trim() }; renderWorkoutForm(); woForm.elements.custom.focus(); } });
woDialog.addEventListener('click', e => { if (e.target === woDialog) woDialog.close(); });
$('#skipWorkoutBtn').addEventListener('click', () => {
  // For a ticked-off exercise task, still count it as a workout (without details)
  const c = woCtx;
  woDialog.close();
  if (c?.task && c.compId) saveWorkout({ typeId: 'other', icon: '🏋️', label: c.task.title, minutes: null, date: c.date });
});
$('#deleteWorkoutBtn').addEventListener('click', () => {
  const w = woCtx?.workout;
  if (!w || !confirm('Delete this workout?')) return;
  update(s => {
    const x = s.workouts.find(y => y.id === w.id); if (x) { x.deleted = true; x.updatedAt = now(); }
    const c = s.completions.find(y => y.id === 'wo-' + w.id); if (c) { c.deleted = true; c.updatedAt = now(); }
  });
  woDialog.close();
});

function saveWorkout(d) {
  const c = woCtx || {};
  const s = getState();
  const task = c.task || (c.workout?.taskId && s.tasks.find(x => x.id === c.workout.taskId));
  const extra = !task;
  const id = c.workout?.id || uid();
  const before = computeStats(s).level;
  update(st => {
    st.workouts = st.workouts || [];
    const data = { ...d, taskId: task?.id || null, taskTitle: task?.title || null, compId: c.compId || c.workout?.compId || null };
    const w = st.workouts.find(x => x.id === id);
    if (w) Object.assign(w, data, { updatedAt: now() });
    else st.workouts.push({ id, ...data, at: now(), updatedAt: now() });
    // Extra workouts earn their own XP
    if (extra) {
      const xp = workoutXP(d.minutes || 0);
      const comp = st.completions.find(x => x.id === 'wo-' + id);
      const cdata = { kind: 'bonus', source: 'workout', taskTitle: `${d.icon} ${d.label}`, xp, date: d.date, doneOn: d.date, deleted: false };
      if (comp) Object.assign(comp, cdata, { updatedAt: now() });
      else st.completions.push({ id: 'wo-' + id, ...cdata, completedAt: now(), updatedAt: now() });
    }
  });
  if (extra && !c.workout) {
    toast(`${esc(d.icon)} Workout logged! +${workoutXP(d.minutes || 0)} XP`, true);
    const after = computeStats(getState()).level;
    if (after > before) levelUpToast(after);
  } else if (!c.workout) toast(`${esc(d.icon)} Workout noted 💪`);
}

woForm.addEventListener('submit', e => {
  e.preventDefault();
  const custom = woForm.elements.custom.value.trim();
  const type = custom ? { id: 'custom', icon: '✨', label: custom } : woType;
  if (!type) { toast('Pick what you did 🙂'); return; }
  const minutes = Math.max(0, Math.min(600, parseInt(woForm.elements.minutes.value, 10) || 0)) || null;
  if (!woCtx.task && !woCtx.workout?.taskId && !minutes) { toast('How many minutes? 🙂'); return; }
  saveWorkout({ typeId: type.id, icon: type.icon, label: type.label, minutes, date: woForm.elements.date.value || today() });
  woDialog.close();
});

// ======================================================================
// Grand reward dialog
// ======================================================================
const gwDialog = $('#grandDialog');
const gwForm = $('#grandForm');
let gwEditing = null;
function openGrandDialog(g) {
  gwEditing = g || null;
  gwForm.reset();
  $('#grandTitle').textContent = g ? 'Edit grand reward' : 'New grand reward';
  gwForm.elements.icon.value = g?.icon || '';
  gwForm.elements.name.value = g?.title || '';
  gwForm.elements.target.value = g?.target || 20000;
  $('#deleteGrandBtn').hidden = !g;
  syncGrandHint();
  gwDialog.showModal();
  if (!g) gwForm.elements.name.focus();
}
function syncGrandHint() {
  const t = Math.max(100, parseInt(gwForm.elements.target.value, 10) || 0);
  $('#grandHint').textContent = `${paceText(computeStats(getState()), t)}. Bonus when you claim it: +${Math.round(t / 10).toLocaleString()} 🪙`;
}
gwForm.elements.target.addEventListener('input', syncGrandHint);
gwForm.addEventListener('click', e => {
  const b = e.target.closest('[data-gtarget]');
  if (b) { gwForm.elements.target.value = b.dataset.gtarget; syncGrandHint(); }
});
$('#cancelGrandBtn').addEventListener('click', () => gwDialog.close());
gwDialog.addEventListener('click', e => { if (e.target === gwDialog) gwDialog.close(); });
$('#deleteGrandBtn').addEventListener('click', () => {
  if (!gwEditing || !confirm(`Delete the grand reward "${gwEditing.title}"? Your XP stays.`)) return;
  update(s => { const g = s.grand.find(x => x.id === gwEditing.id); if (g) { g.deleted = true; g.updatedAt = now(); } });
  gwDialog.close();
});
gwForm.addEventListener('submit', e => {
  e.preventDefault();
  const title = gwForm.elements.name.value.trim();
  if (!title) { gwForm.elements.name.focus(); return; }
  const data = { title, icon: gwForm.elements.icon.value.trim() || '🌠', target: Math.max(100, Math.min(10000000, parseInt(gwForm.elements.target.value, 10) || 20000)) };
  update(s => {
    s.grand = s.grand || [];
    if (gwEditing) { const g = s.grand.find(x => x.id === gwEditing.id); if (g) Object.assign(g, data, { updatedAt: now() }); }
    else s.grand.push({ id: uid(), ...data, createdAt: now(), updatedAt: now() });
  });
  gwDialog.close();
  if (!gwEditing) toast(`🌠 <b>${esc(title)}</b> added. Every task brings it closer!`);
});

// ======================================================================
// Daily dice: one task a day gives double XP
// ======================================================================
const diceFor = (s, d) => (s.dice || []).find(x => !x.deleted && x.date === d);

function rollDice(el) {
  const s = getState(), t = today();
  if (diceFor(s, t)) return;
  const open = todayItems(s, t).filter(i => i.status === 'open' && i.date === t);
  if (!open.length) { toast('Nothing open to roll for today 🙂'); return; }
  el.disabled = true; el.classList.add('rolling');
  setTimeout(() => {
    const pick = open[Math.floor(Math.random() * open.length)];
    update(st => { st.dice = st.dice || []; st.dice.push({ id: 'dice-' + t, date: t, taskId: pick.task.id, title: pick.task.title, updatedAt: now() }); });
    toast(`🎲 Today's lucky task: <b>${esc(pick.task.title)}</b>. Double XP!`, true);
  }, 700);
}

// Give the dice bonus (same XP again) while today's dice task is done
function syncDiceBonus() {
  const s = getState(), t = today();
  const dice = diceFor(s, t);
  if (!dice) return;
  const task = s.tasks.find(x => x.id === dice.taskId);
  const comp = task && compFor(buildIndex(s), task, t);
  const want = comp && (comp.kind === 'done' || comp.kind === 'partial') ? (comp.xp || 0) * (perkOn('golden') ? 2 : 1) : 0;
  const id = 'dice-bonus-' + t;
  const c = s.completions.find(x => x.id === id);
  const have = c && !c.deleted ? c.xp : 0;
  if (want === have) return;
  update(st => {
    const x = st.completions.find(y => y.id === id);
    if (x) Object.assign(x, { xp: want || x.xp, deleted: !want, doneOn: t, updatedAt: now() });
    else st.completions.push({ id, kind: 'bonus', source: 'dice', taskTitle: dice.title, xp: want, date: t, doneOn: t, completedAt: now(), updatedAt: now() });
  });
  if (want > have && !have) toast(`🎲 Lucky task done: +${want} bonus XP!`);
}

// ======================================================================
// Reminder sheet (opened from a notification): done, start or snooze
// ======================================================================
const remindDialog = $('#remindDialog');
let remindCtx = null;

function handleOpenUrl(url) {
  let u;
  try { u = new URL(url, location.href); } catch { return; }
  const taskId = u.searchParams.get('remind');
  if (u.searchParams.get('recap')) { openRecap(u.searchParams.get('recap')); return; }
  if (!taskId) return;
  const s = getState();
  const task = s.tasks.find(t => t.id === taskId && !t.deleted);
  const date = u.searchParams.get('date') || today();
  if (!task) return;
  remindCtx = { task, date };
  const comp = compFor(buildIndex(s), task, date);
  $('#remindTitle').textContent = task.title;
  $('#remindSub').textContent = comp ? 'Already handled for today ✓' : `${scheduleLabel(task)} · +${DIFFICULTY[task.difficulty].xp} XP`;
  remindDialog.querySelectorAll('[data-remind=done],[data-remind=start],[data-snooze]').forEach(b => { b.disabled = !!comp; });
  if (!remindDialog.open) remindDialog.showModal();
}

remindDialog.addEventListener('click', e => {
  if (e.target === remindDialog) { remindDialog.close(); return; }
  const b = e.target.closest('button');
  if (!b || !remindCtx) return;
  const { task, date } = remindCtx;
  if (b.dataset.snooze) {
    const min = +b.dataset.snooze;
    update(s => {
      s.snoozes = s.snoozes || [];
      s.snoozes.push({ id: uid(), taskId: task.id, taskTitle: task.title, date, minutes: min,
        until: new Date(Date.now() + min * 60000).toISOString(), at: now(), updatedAt: now() });
    });
    syncNow(); // so the reminder server knows right away
    remindDialog.close();
    toast(`😴 I'll remind you about <b>${esc(task.title)}</b> in ${min >= 60 ? `${min / 60} ${min === 60 ? 'hour' : 'hours'}` : `${min} minutes`}`);
    return;
  }
  switch (b.dataset.remind) {
    case 'done': remindDialog.close(); complete(task, date, date < today(), b); break;
    case 'start': remindDialog.close(); startTimer(task, date, date < today(), '2min', 2); break;
    case 'more': remindDialog.close(); openSheet(task, date, date < today()); break;
    case 'close': remindDialog.close(); break;
  }
});

navigator.serviceWorker?.addEventListener('message', e => { if (e.data?.type === 'open-url') handleOpenUrl(e.data.url); });

// ======================================================================
// Weekly recap
// ======================================================================
// Which week's recap to offer on Today: from Sunday 17:00 the current week, on Monday the week before
function recapWeek() {
  const t = today(), day = parseDate(t).getDay();
  if (day === 0 && new Date().getHours() >= 17) return weekStart(t);
  if (day === 1) return addDays(weekStart(t), -7);
  return null;
}
function recapPrompt(s) {
  const ws = recapWeek();
  if (!ws || s.flags?.['recap-' + ws]) return '';
  if (!liveCompletions(s).some(c => c.doneOn >= ws && c.doneOn <= addDays(ws, 6))) return '';
  return `<div class="banner recap-banner"><span>📅 Your weekly recap is ready</span>
    <span><button class="btn small primary" data-action="recap" data-week="${ws}">View</button>
    <button class="btn small ghost" data-action="recap-dismiss" data-week="${ws}" aria-label="Hide">×</button></span></div>`;
}

function weekNumbers(s, ws) {
  const to = addDays(ws, 6);
  const inWeek = d => d >= ws && d <= to;
  const live = liveCompletions(s).filter(c => inWeek(c.doneOn || c.date));
  const did = live.filter(c => c.kind === 'done' || c.kind === 'partial');
  const perDay = {};
  for (const c of live) if (c.xp) perDay[c.doneOn] = (perDay[c.doneOn] || 0) + c.xp;
  const best = Object.entries(perDay).sort((a, b) => b[1] - a[1])[0];
  const perTask = {};
  for (const c of did) perTask[c.taskTitle] = (perTask[c.taskTitle] || 0) + 1;
  const top = Object.entries(perTask).sort((a, b) => b[1] - a[1])[0];
  return {
    xp: Object.values(perDay).reduce((a, b) => a + b, 0),
    tasks: did.length,
    days: new Set(did.map(c => c.doneOn)).size,
    best, top,
    easier: did.filter(c => c.version === 'easy').length,
    harder: did.filter(c => c.version === 'hard').length,
    partials: did.filter(c => c.kind === 'partial').length,
    honest: live.filter(c => c.kind === 'skipped').length,
    routines: live.filter(c => c.kind === 'bonus' && c.source === 'routine').length,
    dice: live.filter(c => c.kind === 'bonus' && c.source === 'dice').length,
    focus: (s.sessions || []).filter(x => !x.deleted && inWeek(x.date)).reduce((a, x) => a + (x.minutes || 0), 0),
    rewards: (s.purchases || []).filter(p => !p.deleted && inWeek(p.at.slice(0, 10))).length,
  };
}

function openRecap(ws) {
  const s = getState();
  const w = weekNumbers(s, ws), prev = weekNumbers(s, addDays(ws, -7));
  const isNow = ws === weekStart(today());
  const range = `${fmtDate(ws)} – ${fmtDate(addDays(ws, 6))}`;
  const lines = [];
  if (w.best) lines.push(`⭐ Best day: <b>${fmtDate(w.best[0], true)}</b> with ${w.best[1]} XP`);
  if (w.top && w.top[1] > 1) lines.push(`🔁 Most done: <b>${esc(w.top[0])}</b> (${w.top[1]}×)`);
  if (w.routines) lines.push(`🔁 Finished a whole routine ${w.routines}×`);
  if (w.harder) lines.push(`💪 Did the harder version ${w.harder}×`);
  if (w.easier) lines.push(`🪶 Did the easier version ${w.easier}×: still counts!`);
  if (w.partials) lines.push(`◐ Did part of a task ${w.partials}×`);
  if (w.focus) lines.push(`⏱️ ${w.focus} minutes of focus time`);
  if (w.honest) lines.push(`🤝 ${w.honest} honest ${w.honest === 1 ? 'skip' : 'skips'}`);
  if (w.dice) lines.push(`🎲 Finished your lucky task ${w.dice}×`);
  if (w.rewards) lines.push(`🎁 Treated yourself ${w.rewards}×`);
  let compare = '';
  if (!isNow && prev.xp) {
    if (w.xp > prev.xp) compare = `📈 ${w.xp - prev.xp} XP more than the week before. Nice!`;
    else if (w.xp < prev.xp) compare = `🌙 A quieter week than the one before, and that's okay. Rest is part of it.`;
    else compare = '⚖️ Just as much as the week before. Steady!';
  }
  const close = !w.tasks ? 'This week was quiet. That happens. Next week is a fresh start 🌱'
    : w.days >= 5 ? 'You kept showing up. That is what really counts 💜'
    : 'Every week counts, even imperfect ones 💜';
  $('#recapBody').innerHTML = `<h2 id="recapTitle">📅 ${isNow ? 'This week so far' : 'Your week'}</h2>
    <div class="small">${range}</div>
    <div class="tiles" style="margin:14px 0">
      <div class="tile"><b>${w.xp}</b><span>XP</span></div>
      <div class="tile"><b>${w.tasks}</b><span>Tasks done</span></div>
      <div class="tile"><b>${w.days}/7</b><span>Active days</span></div>
    </div>
    ${lines.length ? `<ul class="recap-list">${lines.map(l => `<li>${l}</li>`).join('')}</ul>` : ''}
    ${compare ? `<p>${compare}</p>` : ''}
    <p class="recap-close">${close}</p>`;
  const d = $('#recapDialog');
  d.showModal();
  if (ws === recapWeek()) update(x => { x.flags = x.flags || {}; if (!x.flags['recap-' + ws]) x.flags['recap-' + ws] = now(); });
}
$('#recapClose').addEventListener('click', () => $('#recapDialog').close());
$('#recapDialog').addEventListener('click', e => { if (e.target.id === 'recapDialog') e.target.close(); });

// ======================================================================
// Routine dialog
// ======================================================================
const rDialog = $('#routineDialog');
const rForm = $('#routineForm');
let rEditing = null, rPart = 'morning';

function openRoutineDialog(r) {
  rEditing = r || null;
  rForm.reset();
  $('#routineTitle').textContent = r ? 'Edit routine' : 'New routine';
  rForm.elements.name.value = r?.title || '';
  rPart = r ? (r.dayPart || '') : 'morning';
  const s = getState();
  const chosen = r?.taskIds || [];
  const tasks = liveTasks(s).filter(t => t.type !== 'once' || t.dueDate);
  const ordered = [...chosen.map(id => tasks.find(t => t.id === id)).filter(Boolean), ...tasks.filter(t => !chosen.includes(t.id))];
  $('#routineTasks').innerHTML = ordered.map(t => {
    const other = routineOf(s, t.id);
    const note = other && other.id !== r?.id ? ` <span class="small">· now in "${esc(other.title)}"</span>` : '';
    return `<div class="rrow"><label><input type="checkbox" value="${t.id}" ${chosen.includes(t.id) ? 'checked' : ''}> ${esc(t.title)} <span class="small">· ${esc(scheduleLabel(t))}</span>${note}</label>
      <span class="rmove"><button type="button" data-move="-1" aria-label="Move up">↑</button><button type="button" data-move="1" aria-label="Move down">↓</button></span></div>`;
  }).join('') || '<p class="small">No tasks yet. Add some tasks first.</p>';
  $('#deleteRoutineBtn').hidden = !r;
  syncRoutineForm();
  rDialog.showModal();
  if (!r) rForm.elements.name.focus();
}
const syncRoutineForm = () => rForm.querySelectorAll('#rPartSeg button').forEach(b => b.classList.toggle('on', b.dataset.rpart === rPart));
rForm.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.rpart != null) { rPart = b.dataset.rpart; syncRoutineForm(); }
  else if (b.dataset.move) {
    const row = b.closest('.rrow');
    const sib = +b.dataset.move < 0 ? row.previousElementSibling : row.nextElementSibling;
    if (sib) +b.dataset.move < 0 ? sib.before(row) : sib.after(row);
    row.querySelector('input').checked = true;
  }
});
$('#cancelRoutineBtn').addEventListener('click', () => rDialog.close());
rDialog.addEventListener('click', e => { if (e.target === rDialog) rDialog.close(); });
$('#deleteRoutineBtn').addEventListener('click', () => {
  if (!rEditing || !confirm(`Delete the routine "${rEditing.title}"? The tasks themselves stay.`)) return;
  update(s => { const r = s.routines.find(x => x.id === rEditing.id); if (r) { r.deleted = true; r.updatedAt = now(); } });
  rDialog.close();
});
rForm.addEventListener('submit', e => {
  e.preventDefault();
  const title = rForm.elements.name.value.trim();
  if (!title) { rForm.elements.name.focus(); return; }
  const taskIds = [...rForm.querySelectorAll('#routineTasks input:checked')].map(i => i.value);
  if (taskIds.length < 2) { toast('Pick at least 2 tasks for a routine 🙂'); return; }
  update(s => {
    s.routines = s.routines || [];
    const id = rEditing?.id || uid();
    // A task can only be in one routine
    for (const r of s.routines) {
      if (r.id === id || r.deleted) continue;
      const keep = (r.taskIds || []).filter(x => !taskIds.includes(x));
      if (keep.length !== (r.taskIds || []).length) { r.taskIds = keep; r.updatedAt = now(); }
    }
    const data = { title, dayPart: rPart || null, taskIds };
    if (rEditing) { const r = s.routines.find(x => x.id === id); if (r) Object.assign(r, data, { updatedAt: now() }); }
    else s.routines.push({ id, ...data, createdAt: now(), updatedAt: now() });
  });
  rDialog.close();
  if (!rEditing) toast(`🔁 Routine <b>${esc(title)}</b> added`);
});

// ======================================================================
// Global events
// ======================================================================
function go(v) {
  view = v;
  try { localStorage.setItem('lifequest:view', view); } catch { /* ignore */ }
  render();
  window.scrollTo(0, 0);
  $('#view').scrollTop = 0; // phones scroll inside <main>
}

// After ticking something off, the list shifts. Ignore a second tap that lands
// on the row that just moved under your finger.
let lastTick = 0;
const tooSoon = () => { const n = Date.now(); if (n - lastTick < 900) return true; lastTick = n; return false; };

document.addEventListener('click', e => {
  const tab = e.target.closest('#tabs button');
  if (tab) { go(tab.dataset.view); return; }
  const b = e.target.closest('[data-action]');
  if (!b) return;
  const st = getState();
  const task = st.tasks.find(t => t.id === b.dataset.task);
  const goal = (st.goals || []).find(g => g.id === b.dataset.goal);
  switch (b.dataset.action) {
    case 'go': go(b.dataset.view); break;
    case 'complete': if (!tooSoon()) complete(task, b.dataset.date, false, b, b.dataset.version); break;
    case 'upgrade': upgrade(task, b.dataset.comp, b.dataset.version, b); break;
    case 'complete-backlog': if (!tooSoon()) complete(task, b.dataset.date, true, b); break;
    case 'undo': undo(b.dataset.comp); break;
    case 'more': openSheet(task, b.dataset.date, !!b.dataset.backlog); break;
    case 'low-energy': toggleLowEnergy(); break;
    case 'new-task': openTaskDialog(); break;
    case 'edit-task': openTaskDialog(task); break;
    case 'new-goal': openGoalDialog(); break;
    case 'new-away': openAwayDialog(); break;
    case 'new-routine': openRoutineDialog(); break;
    case 'what-now': openPicker(); break;
    case 'recap': openRecap(b.dataset.week); break;
    case 'recap-dismiss': update(x => { x.flags = x.flags || {}; x.flags['recap-' + b.dataset.week] = now(); }); break;
    case 'new-reward': openRewardDialog(); break;
    case 'edit-reward': openRewardDialog((st.rewards || []).find(r => r.id === b.dataset.reward)); break;
    case 'add-reward-idea': update(x => { x.rewards = x.rewards || []; x.rewards.push({ id: uid(), icon: b.dataset.icon, title: b.dataset.title, cost: +b.dataset.cost, updatedAt: now() }); }); break;
    case 'new-grand': openGrandDialog(); break;
    case 'log-workout': openWorkout({}); break;
    case 'period': period = b.dataset.period; render(); break;
    case 'chart-mode': chartMode = b.dataset.mode; try { localStorage.setItem('lifequest:chartMode', chartMode); } catch { /* ignore */ } render(); break;
    case 'edit-workout': openWorkout({ workout: liveWorkouts(st).find(w => w.id === b.dataset.workout) }); break;
    case 'edit-grand': openGrandDialog(liveGrand(st).find(g => g.id === b.dataset.grand)); break;
    case 'claim-grand': claimGrand(b.dataset.grand, b); break;
    case 'buy-reward': buyReward(b.dataset.reward, b); break;
    case 'undo-purchase': update(x => { const p = x.purchases.find(y => y.id === b.dataset.purchase); if (p) { p.deleted = true; p.updatedAt = now(); } }); toast('Coins given back 🪙'); break;
    case 'roll-dice': rollDice(b); break;
    case 'reroll-dice': rerollDice(); break;
    case 'open-chest': openChest(); break;
    case 'use-boost': useBoost(b.dataset.chest); break;
    case 'reroll-chest': rerollChest(b.dataset.chest); break;
    case 'close-chest': chestDialog().close(); break;
    case 'set-look': update(x => { x.settings[b.dataset.kind] = b.dataset.id; x.settings.updatedAt = now(); }); if (b.dataset.kind === 'confetti') celebrate(b.getBoundingClientRect(), 0, true); break;
    case 'edit-routine': openRoutineDialog(liveRoutines(st).find(r => r.id === b.dataset.routine)); break;
    case 'edit-away': openAwayDialog((st.away || []).find(a => a.id === b.dataset.away)); break;
    case 'remove-reason': removeReason(b.dataset.reason); break;
    case 'reset-reasons': update(x => { x.settings.skipReasons = null; x.settings.updatedAt = now(); }); break;
    case 'edit-goal': openGoalDialog(goal); break;
    case 'goal-add': addToGoal(b.dataset.goal, +b.dataset.amount, b); break;
    case 'heat-day': {
      const stats = computeStats(st);
      const ds = b.dataset.date;
      document.querySelectorAll('.heat i.sel').forEach(x => x.classList.remove('sel'));
      b.classList.add('sel');
      const n = stats.dailyCount[ds] || 0;
      const sk = stats.dailySkips[ds] || 0;
      $('#heatDetail').textContent = `${fmtDate(ds, true)}: ${stats.dailyXP[ds] || 0} XP · ${n} ${n === 1 ? 'task' : 'tasks'}${sk ? ` · ${sk} skipped` : ''}`;
      break;
    }
    case 'sync-now': syncNow(); break;
    case 'sign-out': loginMessage = ''; signOut(); break;
    case 'magic-link': sendMagicLink(); break;
    case 'export': exportData(); break;
    case 'push-on': pushAction(enablePush, 'Done! Tap "Send test notification" to check it works.'); break;
    case 'push-off': pushAction(disablePush, 'Notifications are off for this device.'); break;
    case 'push-test': pushAction(sendTestPush, 'Sent! It should appear within a few seconds.'); break;
  }
});

document.addEventListener('change', e => {
  const id = e.target.id;
  if (id === 'celebrateToggle') {
    const on = e.target.checked;
    update(s => { s.settings.celebrate = on; s.settings.updatedAt = now(); });
  }
  if (id === 'dailyToggle' || id === 'dailyTime' || id === 'weeklyToggle') {
    const daily = $('#dailyToggle').checked;
    const dailyTime = $('#dailyTime').value || '09:00';
    const weekly = $('#weeklyToggle').checked;
    update(s => { s.settings.reminders = { ...(s.settings.reminders || {}), daily, dailyTime, weekly }; s.settings.updatedAt = now(); });
  }
  if (id === 'importFile' && e.target.files[0]) {
    e.target.files[0].text().then(txt => {
      try { importData(txt); toast('Backup loaded ✓'); } catch { toast('That file doesn\'t look like a Life Quest backup.'); }
    });
  }
});

function removeReason(id) {
  update(s => { s.settings.skipReasons = skipReasons().filter(r => r.id !== id); s.settings.updatedAt = now(); });
}

document.addEventListener('submit', async e => {
  const f = e.target;
  if (f.id === 'reasonForm') {
    e.preventDefault();
    const label = f.elements.label.value.trim();
    if (!label) return;
    const icon = f.elements.icon.value.trim() || '⤼';
    update(s => {
      const list = skipReasons().filter(r => r.id !== 'other');
      list.push({ id: 'r-' + uid().slice(0, 8), icon, label });
      list.push(skipReasons().find(r => r.id === 'other') || DEFAULT_SKIP_REASONS.at(-1));
      s.settings.skipReasons = list; s.settings.updatedAt = now();
    });
    return;
  }
  if (f.id !== 'loginForm' && f.id !== 'passwordForm') return;
  e.preventDefault();
  const email = f.elements.email.value.trim();
  const password = f.elements.password.value;
  const btn = f.querySelector('button[type=submit]');

  if (f.id === 'passwordForm') {
    if (password.length < 8) { loginMessage = 'Use at least 8 characters.'; render(); return; }
    btn.disabled = true; btn.textContent = 'Saving…';
    const { error } = await setPassword(password);
    loginMessage = error ? `Couldn't save the password: ${error.message}` : '✓ Password saved. On other devices, log in with your email and this password.';
    render();
    return;
  }

  if (!email) return;
  loginEmail = email;
  if (!password) { loginMessage = 'Type your password, or tap "Email me a login link".'; render(); return; }
  btn.disabled = true; btn.textContent = 'Logging in…';
  const { error } = await signInPassword(email, password);
  loginMessage = error
    ? (/invalid/i.test(error.message) ? 'Email or password is not right. No password yet? Set one on a device where you are logged in, or use the login link.' : `Couldn't log in: ${error.message}`)
    : '';
  render();
});

async function sendMagicLink() {
  const input = $('#loginForm input[name=email]');
  const email = input?.value.trim();
  if (!email) { loginMessage = 'Type your email first.'; render(); return; }
  loginEmail = email;
  const { error } = await signIn(email);
  loginMessage = error
    ? (/rate limit/i.test(error.message) ? 'Too many login emails were sent. Wait about an hour, or log in with a password.' : `Couldn't send: ${error.message}`)
    : `Check your email (${email}) and tap the link.`;
  render();
}

onSyncChange(si => {
  const dot = $('#syncDot');
  dot.className = 'sync-dot ' + (si.email ? si.status : '');
  dot.title = si.email ? ({ synced: 'Synced', syncing: 'Syncing…', error: 'Sync problem: ' + si.error }[si.status] || 'Connected') : 'Saved on this device';
  // Don't wipe what you're typing (e.g. a password) when a sync finishes
  const typing = document.activeElement?.matches?.('#view input');
  if (view === 'settings' && !typing) render();
});

onChange(() => { render(); checkProgress(); });

// The reminder server needs to know your time zone
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
if (tz && getState().settings.timezone !== tz) {
  update(s => { s.settings.timezone = tz; s.settings.updatedAt = now(); });
}

// Re-render when the day changes (e.g. app left open overnight)
let lastDay = today();
setInterval(() => { if (today() !== lastDay) { lastDay = today(); render(); checkProgress(); } }, 60_000);

registerServiceWorker();
renderTimer();
// Opened from a notification? Show the matching sheet, then tidy the address bar
if (/[?&](remind|recap)=/.test(location.search)) {
  const url = location.href;
  history.replaceState(null, '', location.pathname);
  setTimeout(() => handleOpenUrl(url), 300);
}
if (timer && !timer.ended && Date.now() >= timer.end) timerEnd();
render();
checkProgress();
initSync();
