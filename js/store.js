// State storage: always saved on this device (localStorage), and synced to
// Supabase when configured + signed in. Merging is per-item (newest wins),
// so using two devices at the same time doesn't lose anything.
import { CONFIG } from './config.js?v=4';

const KEY = 'lifequest:v1';
const SUPABASE_ESM = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';

const empty = () => ({
  version: 1,
  tasks: [],
  completions: [],
  achievements: {},
  settings: { celebrate: true, updatedAt: '' },
});

export const uid = () =>
  (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
export const now = () => new Date().toISOString();

let state = load();
const listeners = new Set();

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return normalize(JSON.parse(raw));
  } catch { /* storage unavailable */ }
  return empty();
}
function normalize(d) {
  const e = empty();
  return {
    ...e, ...d,
    tasks: Array.isArray(d?.tasks) ? d.tasks : [],
    completions: Array.isArray(d?.completions) ? d.completions : [],
    achievements: d?.achievements || {},
    settings: { ...e.settings, ...(d?.settings || {}) },
  };
}
function persist() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* ignore */ }
}
const emit = () => listeners.forEach(fn => fn(state));

export const getState = () => state;
export const onChange = fn => listeners.add(fn);
export function update(fn) {
  fn(state);
  persist();
  emit();
  scheduleSync();
}

// ---------- merge ----------
function mergeById(a = [], b = []) {
  const m = new Map();
  for (const x of [...a, ...b]) {
    const cur = m.get(x.id);
    if (!cur || (x.updatedAt || '') > (cur.updatedAt || '')) m.set(x.id, x);
  }
  return [...m.values()];
}
export function merge(a, b) {
  a = normalize(a); b = normalize(b);
  const achievements = { ...a.achievements };
  for (const [k, v] of Object.entries(b.achievements)) {
    if (!achievements[k] || v < achievements[k]) achievements[k] = v;
  }
  return {
    version: 1,
    tasks: mergeById(a.tasks, b.tasks),
    completions: mergeById(a.completions, b.completions),
    achievements,
    settings: (b.settings.updatedAt || '') > (a.settings.updatedAt || '') ? b.settings : a.settings,
  };
}

// ---------- backup ----------
export function exportData() {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `life-quest-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
export function importData(json) {
  state = merge(state, JSON.parse(json));
  persist();
  emit();
  scheduleSync();
}

// ---------- sync ----------
let supabase = null, user = null, syncing = false, pending = false, timer = null;
const syncListeners = new Set();
const info = { status: 'local', email: null, error: null, lastSync: null };

export const syncEnabled = () => !!(CONFIG.supabaseUrl && CONFIG.supabaseAnonKey);
export const syncInfo = () => info;
export const onSyncChange = fn => syncListeners.add(fn);
const emitSync = () => syncListeners.forEach(fn => fn(info));

export async function initSync() {
  if (!syncEnabled()) return;
  try {
    const { createClient } = await import(SUPABASE_ESM);
    supabase = createClient(CONFIG.supabaseUrl, CONFIG.supabaseAnonKey);
    const { data } = await supabase.auth.getSession();
    setUser(data.session?.user);
    supabase.auth.onAuthStateChange((_event, session) => setUser(session?.user));
    window.addEventListener('focus', () => syncNow());
    document.addEventListener('visibilitychange', () => { if (!document.hidden) syncNow(); });
  } catch (e) {
    info.status = 'error'; info.error = 'Could not load sync: ' + (e.message || e);
    emitSync();
  }
}

function setUser(u) {
  const changed = (u?.id || null) !== (user?.id || null);
  user = u || null;
  info.email = user?.email || null;
  if (!user) info.status = 'signed-out';
  emitSync();
  // Run after the auth callback finishes (calling Supabase inside it can stall)
  if (user && changed) setTimeout(syncNow, 0);
}

function scheduleSync() {
  if (!user) return;
  clearTimeout(timer);
  timer = setTimeout(syncNow, 1200);
}

export async function syncNow() {
  if (!supabase || !user) return;
  if (syncing) { pending = true; return; }
  syncing = true; info.status = 'syncing'; emitSync();
  let step = 'read';
  try {
    const { data, error } = await supabase
      .from('life_quest').select('data').eq('user_id', user.id).maybeSingle();
    if (error) throw error;
    if (data?.data) {
      const merged = merge(state, data.data);
      if (JSON.stringify(merged) !== JSON.stringify(state)) { state = merged; persist(); emit(); }
    }
    step = 'save';
    const { error: e2 } = await supabase
      .from('life_quest').upsert({ user_id: user.id, data: state, updated_at: now() });
    if (e2) throw e2;
    info.status = 'synced'; info.error = null; info.lastSync = new Date();
  } catch (e) {
    info.status = 'error';
    info.error = `${e.message || e} (step: ${step}, role: ${await tokenRole()})`;
  } finally {
    syncing = false; emitSync();
    if (pending) { pending = false; syncNow(); }
  }
}

// Which database role the current login token uses (for error messages)
async function tokenRole() {
  try {
    const { data } = await supabase.auth.getSession();
    const t = data.session?.access_token;
    if (!t) return 'no session';
    const p = t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(p)).role || 'unknown';
  } catch { return 'unknown'; }
}

export async function signIn(email) {
  if (!supabase) return { error: { message: 'Sync is not set up' } };
  const redirect = location.origin + location.pathname;
  return supabase.auth.signInWithOtp({ email, options: { emailRedirectTo: redirect } });
}
export async function signOut() {
  if (supabase) await supabase.auth.signOut();
}
