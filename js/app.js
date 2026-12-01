import {
  DIFFICULTY, WEEKDAYS, ACHIEVEMENTS, today, addDays, weekStart, fmtDate, parseDate,
  isScheduled, scheduleLabel, liveTasks, todayItems, anytimeItems, backlogItems,
  computeStats, levelInfo,
} from './logic.js?v=4';
import {
  getState, update, onChange, uid, now, initSync, syncNow, signIn, signOut,
  syncInfo, onSyncChange, syncEnabled, exportData, importData,
} from './store.js?v=4';

const $ = (sel, el = document) => el.querySelector(sel);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const VIEWS_LIST = ['today', 'tasks', 'progress', 'achievements', 'settings'];

let view = 'today';
try { const v = localStorage.getItem('lifequest:view'); if (VIEWS_LIST.includes(v)) view = v; } catch { /* ignore */ }
let charts = [];
let loginMessage = '';

// ======================================================================
// Rendering
// ======================================================================
function render() {
  const s = getState();
  const stats = computeStats(s);
  const lv = levelInfo(stats.totalXP);
  $('#levelPill').innerHTML = `Lv <b>${lv.level}</b> · ${stats.totalXP.toLocaleString()} XP`;
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('active', b.dataset.view === view));

  charts.forEach(c => c.destroy());
  charts = [];
  $('#view').innerHTML = VIEWS[view](s, stats, lv);
  if (view === 'progress') {
    drawCharts(stats);
    const sc = $('.heat-scroll');
    if (sc) sc.scrollLeft = sc.scrollWidth;
  }
}

function levelBar(lv) {
  const pct = Math.round((lv.into / lv.need) * 100);
  return `<div class="lvl">
    <div class="lvl-row"><span>Level <b>${lv.level}</b></span><span>${lv.into} / ${lv.need} XP to level ${lv.level + 1}</span></div>
    <div class="bar"><i style="width:${pct}%"></i></div>
  </div>`;
}

function itemRow({ task, date, done }) {
  const d = DIFFICULTY[task.difficulty];
  const xp = done ? done.xp : d.xp;
  return `<div class="item ${done ? 'done' : ''}">
    <button class="check" data-action="${done ? 'undo' : 'complete'}" data-task="${task.id}" data-date="${date}"
      ${done ? `data-comp="${done.id}"` : ''} aria-label="${done ? 'Mark as not done' : 'Mark as done'}">✓</button>
    <div class="body">
      <div class="title">${esc(task.title)}</div>
      <div class="meta"><span class="tag ${task.difficulty}">${d.label}</span> ${esc(scheduleLabel(task))}</div>
    </div>
    <div class="xp">+${xp} XP</div>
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
      <button class="btn small ghost" data-action="let-go" data-task="${task.id}" data-date="${date}" title="Remove from backlog without XP">Let go</button>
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

const VIEWS = {
  // ---------------------------------------------------------------- Today
  today(s, stats, lv) {
    const t = today();
    const items = todayItems(s, t).sort((a, b) => !!a.done - !!b.done);
    const any = anytimeItems(s, t).sort((a, b) => !!a.done - !!b.done);
    const back = backlogItems(s, t);
    const doneCount = items.filter(i => i.done).length;
    const hasTasks = liveTasks(s).length > 0;

    return `
      <section class="card">
        <div class="hero-top">
          <div><div class="greet">${greeting()}</div><div class="muted">${fmtDate(t, true)}</div></div>
          <div class="today-xp"><b>+${stats.dailyXP[t] || 0}</b><span>XP today</span></div>
        </div>
        ${levelBar(lv)}
      </section>

      ${back.length ? `<div class="banner">🌙 ${back.length} ${back.length === 1 ? 'task is' : 'tasks are'} waiting in your backlog. No rush, pick ${back.length === 1 ? 'it' : 'one'} up whenever you're ready.</div>` : ''}

      <div class="section"><span>Today</span><span>${items.length ? `${doneCount}/${items.length} done` : ''}</span></div>
      ${items.length ? items.map(itemRow).join('') : `<div class="empty">${hasTasks
        ? 'Nothing scheduled for today ✨'
        : 'No tasks yet. Tap <b>+</b> to add your first one.'}</div>`}

      ${any.length ? `<div class="section"><span>Any time</span></div>${any.map(itemRow).join('')}` : ''}

      ${back.length ? `<div class="section"><span>Backlog</span><span>${back.length}</span></div>${back.map(backlogRow).join('')}` : ''}

      ${doneCount && doneCount === items.length && !back.length ? `<div class="empty" style="margin-top:14px">🎉 Everything for today is done. Nice work!</div>` : ''}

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
        <div class="meta"><span class="tag ${x.difficulty}">${DIFFICULTY[x.difficulty].label}</span> ${esc(scheduleLabel(x))}</div>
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

    return `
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

  // ---------------------------------------------------------------- Progress
  progress(s, stats, lv) {
    return `
      <div class="tiles">
        <div class="tile"><b>${lv.level}</b><span>Level</span></div>
        <div class="tile"><b>${stats.totalXP.toLocaleString()}</b><span>Total XP</span></div>
        <div class="tile"><b>${stats.streak}</b><span>Day streak</span></div>
        <div class="tile"><b>${stats.taskCount}</b><span>Tasks done</span></div>
        <div class="tile"><b>${stats.maxDayXP}</b><span>Best day (XP)</span></div>
      </div>

      <section class="card">
        <h3>Your year</h3>
        ${heatmap(stats)}
      </section>

      <div class="chart-grid">
        <section class="card"><h3>XP, last 30 days</h3><div class="chart-box"><canvas id="c30"></canvas></div></section>
        <section class="card"><h3>By difficulty</h3><div class="chart-box"><canvas id="cDiff"></canvas></div></section>
      </div>
      <section class="card"><h3>XP per week</h3><div class="chart-box"><canvas id="cWeeks"></canvas></div></section>`;
  },

  // ---------------------------------------------------------------- Achievements
  achievements(s, stats) {
    const unlocked = ACHIEVEMENTS.filter(a => s.achievements[a.id]).length;
    const cards = ACHIEVEMENTS.map(a => {
      const got = s.achievements[a.id];
      const val = Math.min(a.value(stats), a.target);
      const pct = Math.round((val / a.target) * 100);
      return `<div class="badge ${got ? 'unlocked' : 'locked'}">
        <div class="icon">${a.icon}</div>
        <div>
          <div class="bname">${a.name}</div>
          <div class="bdesc">${a.desc}</div>
          <div class="bar"><i style="width:${got ? 100 : pct}%"></i></div>
          <div class="bmeta">${got ? `Unlocked ${fmtDate(got.slice(0, 10))}` : `${val.toLocaleString()} / ${a.target.toLocaleString()}`}</div>
        </div>
      </div>`;
    }).join('');
    return `<div class="section" style="margin-top:4px"><span>Achievements</span><span>${unlocked} / ${ACHIEVEMENTS.length}</span></div>
      <div class="badges">${cards}</div>`;
  },

  // ---------------------------------------------------------------- Settings
  settings(s) {
    const si = syncInfo();
    let syncHtml;
    if (!syncEnabled()) {
      syncHtml = `<p class="muted" style="margin:0">Sync isn't set up yet, so your data is only saved in <b>this browser</b>.
        Follow <b>SETUP.md</b> in the project to connect Supabase (about 10 minutes) and use Life Quest on all your devices.</p>`;
    } else if (!si.email) {
      syncHtml = `<p class="muted" style="margin:0">Log in to sync your data across devices. You'll get a login link by email, no password needed.</p>
        <form class="login" id="loginForm">
          <input type="email" name="email" placeholder="you@example.com" required autocomplete="email">
          <button class="btn primary" type="submit">Send login link</button>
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
        </div>`;
    }

    return `
      <section class="card"><h3>☁️ Sync</h3>${syncHtml}</section>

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
          Each level needs a bit more XP than the one before (100, 150, 200…).<br>
          Missed tasks go to the backlog. Doing them still gives full XP, or you can let them go.
        </div>
      </section>`;
  },
};

// ======================================================================
// Heatmap & charts
// ======================================================================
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

function drawCharts(stats) {
  if (!window.Chart) {
    document.querySelectorAll('.chart-box').forEach(b => { b.innerHTML = '<p class="small">Charts could not load (are you offline?).</p>'; });
    return;
  }
  const css = getComputedStyle(document.documentElement);
  const v = n => css.getPropertyValue(n).trim();
  Chart.defaults.color = v('--muted');
  Chart.defaults.borderColor = v('--border');
  Chart.defaults.font.family = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  const t = today();

  // Last 30 days
  const days = Array.from({ length: 30 }, (_, i) => addDays(t, i - 29));
  charts.push(new Chart($('#c30'), {
    type: 'bar',
    data: {
      labels: days.map(d => parseDate(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })),
      datasets: [{ data: days.map(d => stats.dailyXP[d] || 0), backgroundColor: v('--accent'), borderRadius: 4 }],
    },
    options: {
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 8 } }, y: { beginAtZero: true, ticks: { precision: 0 } } },
    },
  }));

  // By difficulty
  const keys = Object.keys(DIFFICULTY);
  const total = keys.reduce((n, k) => n + stats.byDiff[k], 0);
  charts.push(new Chart($('#cDiff'), {
    type: 'doughnut',
    data: {
      labels: keys.map(k => DIFFICULTY[k].label),
      datasets: [{
        data: total ? keys.map(k => stats.byDiff[k]) : [1],
        backgroundColor: total ? keys.map(k => DIFFICULTY[k].color) : [v('--surface-2')],
        borderColor: v('--surface'), borderWidth: 3,
      }],
    },
    options: {
      maintainAspectRatio: false, cutout: '62%',
      plugins: { legend: { display: !!total, position: 'bottom', labels: { boxWidth: 10, padding: 12 } }, tooltip: { enabled: !!total } },
    },
  }));

  // Per week (12 weeks)
  const ws = weekStart(t);
  const weeks = Array.from({ length: 12 }, (_, i) => addDays(ws, (i - 11) * 7));
  const weekXP = weeks.map(w => Array.from({ length: 7 }, (_, i) => stats.dailyXP[addDays(w, i)] || 0).reduce((a, b) => a + b, 0));
  charts.push(new Chart($('#cWeeks'), {
    type: 'line',
    data: {
      labels: weeks.map(w => parseDate(w).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })),
      datasets: [{
        data: weekXP, borderColor: v('--accent'), backgroundColor: 'rgba(139,124,246,.15)',
        fill: true, tension: .3, pointRadius: 3, pointBackgroundColor: v('--accent'),
      }],
    },
    options: {
      maintainAspectRatio: false,
      plugins: { legend: { display: false }, tooltip: { callbacks: { title: i => `Week of ${i[0].label}` } } },
      scales: { x: { grid: { display: false } }, y: { beginAtZero: true, ticks: { precision: 0 } } },
    },
  }));
}

// ======================================================================
// Actions
// ======================================================================
function complete(task, date, fromBacklog, el) {
  if (!task) return;
  const rect = el?.getBoundingClientRect();
  const before = computeStats(getState()).level;
  const xp = DIFFICULTY[task.difficulty].xp;
  update(s => {
    s.completions.push({
      id: uid(), taskId: task.id, taskTitle: task.title, date, doneOn: today(),
      completedAt: now(), updatedAt: now(), kind: 'done', xp, difficulty: task.difficulty, fromBacklog,
    });
  });
  celebrate(rect, xp);
  const after = computeStats(getState()).level;
  if (after > before) toast(`🎉 <b>Level up!</b> You're now level ${after}.`, true);
}

function undo(compId) {
  update(s => {
    const c = s.completions.find(x => x.id === compId);
    if (c) { c.deleted = true; c.updatedAt = now(); }
  });
}

function letGo(task, date) {
  if (!task) return;
  update(s => {
    s.completions.push({
      id: uid(), taskId: task.id, taskTitle: task.title, date, doneOn: today(),
      completedAt: now(), updatedAt: now(), kind: 'skipped', xp: 0, difficulty: task.difficulty, fromBacklog: true,
    });
  });
  toast('Let go. That\'s okay 💜');
}

function checkAchievements() {
  const s = getState();
  const stats = computeStats(s);
  const fresh = ACHIEVEMENTS.filter(a => !s.achievements[a.id] && a.value(stats) >= a.target);
  if (!fresh.length) return;
  update(st => { fresh.forEach(a => { st.achievements[a.id] = now(); }); });
  fresh.forEach(a => toast(`${a.icon} Achievement unlocked: <b>${esc(a.name)}</b>`, true));
}

// ---------- feedback ----------
function toast(html, big = false) {
  const el = document.createElement('div');
  el.className = 'toast' + (big ? ' big' : '');
  el.innerHTML = html;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), big ? 4500 : 2800);
}

function celebrate(rect, xp) {
  if (!getState().settings.celebrate || !rect) return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;

  const f = document.createElement('div');
  f.className = 'float-xp';
  f.textContent = `+${xp} XP`;
  f.style.left = `${x + 18}px`; f.style.top = `${y - 12}px`;
  document.body.appendChild(f);
  f.animate([{ transform: 'translateY(0)', opacity: 1 }, { transform: 'translateY(-46px)', opacity: 0 }],
    { duration: 1000, easing: 'ease-out' }).onfinish = () => f.remove();

  const colors = ['#8b7cf6', '#4ade80', '#facc15', '#fb923c', '#f87171', '#60a5fa'];
  for (let i = 0; i < 22; i++) {
    const p = document.createElement('i');
    p.className = 'confetti';
    p.style.left = `${x}px`; p.style.top = `${y}px`;
    p.style.background = colors[i % colors.length];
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
let editing = null, fType = 'daily', fDays = new Set(), fDiff = 'easy';

$('#dayChips').innerHTML = WEEKDAYS.map(w => `<button type="button" data-day="${w.d}" title="${w.long}">${w.short}</button>`).join('');
$('#diffSeg').innerHTML = Object.entries(DIFFICULTY).map(([k, d]) =>
  `<button type="button" data-diff="${k}">${d.label}<small>${d.xp} XP</small></button>`).join('');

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
  if (!editing) toast(`Added <b>${esc(title)}</b>`);
});

// ======================================================================
// Global events
// ======================================================================
document.addEventListener('click', e => {
  const tab = e.target.closest('#tabs button');
  if (tab) {
    view = tab.dataset.view;
    try { localStorage.setItem('lifequest:view', view); } catch { /* ignore */ }
    render();
    window.scrollTo(0, 0);
    return;
  }
  const b = e.target.closest('[data-action]');
  if (!b) return;
  const task = getState().tasks.find(t => t.id === b.dataset.task);
  switch (b.dataset.action) {
    case 'complete': complete(task, b.dataset.date, false, b); break;
    case 'complete-backlog': complete(task, b.dataset.date, true, b); break;
    case 'undo': undo(b.dataset.comp); break;
    case 'let-go': letGo(task, b.dataset.date); break;
    case 'new-task': openTaskDialog(); break;
    case 'edit-task': openTaskDialog(task); break;
    case 'heat-day': {
      const stats = computeStats(getState());
      const ds = b.dataset.date;
      document.querySelectorAll('.heat i.sel').forEach(x => x.classList.remove('sel'));
      b.classList.add('sel');
      const n = stats.dailyCount[ds] || 0;
      $('#heatDetail').textContent = `${fmtDate(ds, true)}: ${stats.dailyXP[ds] || 0} XP · ${n} ${n === 1 ? 'task' : 'tasks'}`;
      break;
    }
    case 'sync-now': syncNow(); break;
    case 'sign-out': signOut(); break;
    case 'export': exportData(); break;
  }
});

document.addEventListener('change', e => {
  if (e.target.id === 'celebrateToggle') {
    const on = e.target.checked;
    update(s => { s.settings.celebrate = on; s.settings.updatedAt = now(); });
  }
  if (e.target.id === 'importFile' && e.target.files[0]) {
    e.target.files[0].text().then(txt => {
      try { importData(txt); toast('Backup loaded ✓'); } catch { toast('That file doesn\'t look like a Life Quest backup.'); }
    });
  }
});

document.addEventListener('submit', async e => {
  if (e.target.id !== 'loginForm') return;
  e.preventDefault();
  const email = e.target.elements.email.value.trim();
  if (!email) return;
  const btn = e.target.querySelector('button');
  btn.disabled = true; btn.textContent = 'Sending…';
  const { error } = await signIn(email);
  loginMessage = error ? `Couldn't send: ${error.message}` : `Check your email (${email}) and tap the link. You can close this tab after.`;
  render();
});

onSyncChange(si => {
  const dot = $('#syncDot');
  dot.className = 'sync-dot ' + (si.email ? si.status : '');
  dot.title = si.email ? ({ synced: 'Synced', syncing: 'Syncing…', error: 'Sync problem: ' + si.error }[si.status] || 'Connected') : 'Saved on this device';
  if (view === 'settings') render();
});

onChange(() => { render(); checkAchievements(); });

// Re-render when the day changes (e.g. app left open overnight)
let lastDay = today();
setInterval(() => { if (today() !== lastDay) { lastDay = today(); render(); } }, 60_000);

render();
checkAchievements();
initSync();
