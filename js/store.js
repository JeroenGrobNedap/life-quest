// State storage: always saved on this device (localStorage), and synced to
// Supabase when configured + signed in. Merging is per-item (newest wins),
// so using two devices at the same time doesn't lose anything.
import { CONFIG } from './config.js?v=10';

const KEY = 'lifequest:v1';
const SUPABASE_ESM = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';

const empty = () => ({
  version: 1,
  tasks: [],
  completions: [],
  goals: [],
  goalLogs: [],
  away: [],
  lowEnergy: [],
  achievements: {},
  flags: {},
  settings: { celebrate: true, timezone: '', reminders: { daily: true, dailyTime: '09:00' }, updatedAt: '' },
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
    goals: Array.isArray(d?.goals) ? d.goals : [],
    goalLogs: Array.isArray(d?.goalLogs) ? d.goalLogs : [],
    away: Array.isArray(d?.away) ? d.away : [],
    lowEnergy: Array.isArray(d?.lowEnergy) ? d.lowEnergy : [],
    achievements: d?.achievements || {},
    flags: d?.flags || {},
    settings: {
      ...e.settings, ...(d?.settings || {}),
      reminders: { ...e.settings.reminders, ...(d?.settings?.reminders || {}) },
    },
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
// Keep the earliest date per key (achievements, flags)
function mergeEarliest(a = {}, b = {}) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) if (!out[k] || v < out[k]) out[k] = v;
  return out;
}
export function merge(a, b) {
  a = normalize(a); b = normalize(b);
  return {
    ...b, ...a, // keep any fields a newer app version added
    version: 1,
    tasks: mergeById(a.tasks, b.tasks),
    completions: mergeById(a.completions, b.completions),
    goals: mergeById(a.goals, b.goals),
    goalLogs: mergeById(a.goalLogs, b.goalLogs),
    away: mergeById(a.away, b.away),
    lowEnergy: mergeById(a.lowEnergy, b.lowEnergy),
    achievements: mergeEarliest(a.achievements, b.achievements),
    flags: mergeEarliest(a.flags, b.flags),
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
export async function signInPassword(email, password) {
  if (!supabase) return { error: { message: 'Sync is not set up' } };
  return supabase.auth.signInWithPassword({ email, password });
}
export async function setPassword(password) {
  if (!supabase || !user) return { error: { message: 'Log in first' } };
  return supabase.auth.updateUser({ password });
}
export async function signOut() {
  if (supabase) await supabase.auth.signOut();
}

// ---------- push notifications ----------
const pushSupported = () =>
  'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isStandalone = () =>
  matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

export function registerServiceWorker() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}

function b64ToBytes(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}

// 'unsupported' | 'needs-install' | 'signed-out' | 'denied' | 'off' | 'on'
export async function pushStatus() {
  if (!pushSupported()) return isIOS() && !isStandalone() ? 'needs-install' : 'unsupported';
  if (!user) return 'signed-out';
  if (Notification.permission === 'denied') return 'denied';
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  return sub ? 'on' : 'off';
}

export async function enablePush() {
  if (!supabase || !user) throw new Error('Log in first');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Notifications were not allowed');
  await navigator.serviceWorker.register('sw.js');
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: b64ToBytes(CONFIG.vapidPublicKey),
    });
  }
  await saveSubscription(sub);
}

// Store this device's subscription on the server (safe to repeat)
async function saveSubscription(sub) {
  const { error } = await supabase.from('push_subscriptions').upsert({
    endpoint: sub.endpoint, user_id: user.id, subscription: sub.toJSON(),
  });
  if (error) throw error;
}

export async function disablePush() {
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  if (supabase && user) await supabase.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
  await sub.unsubscribe();
}

export async function sendTestPush() {
  if (!supabase || !user) throw new Error('Log in first');
  // Make sure the server knows this device (it may have failed to save earlier)
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (sub) await saveSubscription(sub);
  const { data, error } = await supabase.functions.invoke('send-reminders', { body: { test: true } });
  if (error) {
    let msg = error.message;
    try { const b = await error.context?.json(); if (b?.error) msg = b.error; } catch { /* ignore */ }
    throw new Error(msg);
  }
  if (!data?.sent) throw new Error(data?.error || 'No notification was sent');
  return data;
}
