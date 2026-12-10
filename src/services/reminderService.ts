/**
 * reminderService.ts — Natural-Language PWA Reminders, Timers & Alarms
 * =====================================================================
 * Parses natural-language reminder/timer/alarm requests from chat, persists
 * schedules in Firestore `users/{uid}/reminders` (+ localStorage fallback),
 * schedules active timeouts, plays a gentle chime, and triggers Service Worker /
 * Web Notifications + in-app toast alerts.
 */

import { addDoc, collection, deleteDoc, doc, getDocs, limit, orderBy, query, updateDoc } from 'firebase/firestore';
import { db } from './firebase';

export interface ZuloraReminder {
  id: string;
  label: string;
  triggerAt: number;
  createdAt: number;
  kind: 'timer' | 'alarm' | 'reminder';
  daily?: boolean;
  enabled?: boolean;
  fired?: boolean;
}

const LOCAL_KEY_PREFIX = 'zulora_reminders_';
const activeTimeouts = new Map<string, number>();

function playReminderChime() {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    [880, 1174.66].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.08, ctx.currentTime + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + idx * 0.14 + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + idx * 0.14);
      osc.stop(ctx.currentTime + idx * 0.14 + 0.36);
    });
  } catch { /* audio autoplay blocked */ }
}

export async function fireReminderNotification(reminder: ZuloraReminder) {
  playReminderChime();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('zulora-toast', {
      detail: {
        title: reminder.kind === 'alarm' ? 'Alarm' : reminder.kind === 'timer' ? 'Timer Complete' : 'Reminder',
        message: reminder.label
      }
    }));
  }
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission === 'default') {
    try { await Notification.requestPermission(); } catch { return; }
  }
  if (Notification.permission !== 'granted') return;

  const title = reminder.kind === 'alarm' ? 'Zulora Alarm' : reminder.kind === 'timer' ? 'Timer Finished' : 'Zulora Reminder';
  const options = {
    body: reminder.label,
    icon: '/favicon.ico',
    badge: '/favicon.ico',
    tag: `zulora-reminder-${reminder.id}`,
    renotify: true,
    data: { url: '/dashboard', reminderId: reminder.id }
  };

  if ('serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.getRegistration('/firebase-messaging-sw.js') || await navigator.serviceWorker.ready;
      if (reg && 'showNotification' in reg) {
        await (reg as any).showNotification(title, options);
        return;
      }
    } catch { /* fallback to DOM Notification */ }
  }
  try { new Notification(title, options); } catch { /* ignored */ }
}

/**
 * Parse prompts like:
 * - "Remind me in 5 minutes to check deployment"
 * - "Set a timer for 30 seconds"
 * - "Remind me at 6 PM to test Zulora ads"
 * - "Set an alarm for 07:30 AM"
 */
export function parseReminderRequest(prompt: string, now = Date.now()): { label: string; triggerAt: number; kind: 'timer' | 'alarm' | 'reminder'; daily?: boolean } | null {
  const text = String(prompt || '').trim();
  if (!/\b(?:remind\s+me|set\s+(?:a|an)?\s*(?:timer|alarm|reminder)|wake\s+me\s+up)\b/i.test(text)) {
    return null;
  }

  const daily = /\b(?:every\s+day|daily|each\s+morning|every\s+morning|every\s+night)\b/i.test(text);

  // Relative duration: "in 5 minutes", "for 45 seconds", "in 2 hours"
  const relMatch = text.match(/\b(?:in|for)\s+(\d+(?:\.\d+)?)\s*(sec(?:ond)?s?|min(?:ute)?s?|hrs?|hours?)\b/i);
  if (relMatch) {
    const qty = Number(relMatch[1]);
    const unit = relMatch[2].toLowerCase();
    const mult = unit.startsWith('s') ? 1000 : unit.startsWith('h') ? 3_600_000 : 60_000;
    const ms = Math.max(1000, Math.round(qty * mult));
    const afterMatch = text.slice((relMatch.index || 0) + relMatch[0].length).replace(/^\s*(?:to|about|that)\s+/i, '').trim();
    const kind = /\balarm\b/i.test(text) ? 'alarm' : /\btimer\b/i.test(text) ? 'timer' : 'reminder';
    return {
      label: afterMatch || `${relMatch[1]} ${relMatch[2]} ${kind}`,
      triggerAt: now + ms,
      kind,
      daily: false
    };
  }

  // Wall-clock time: "at 6 PM", "for 18:30", "at 7:15 am"
  const clockMatch = text.match(/\b(?:at|for)\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i);
  if (clockMatch) {
    let hours = Number(clockMatch[1]);
    const minutes = Number(clockMatch[2] || 0);
    const meridiem = clockMatch[3]?.toLowerCase();
    if (meridiem === 'pm' && hours < 12) hours += 12;
    if (meridiem === 'am' && hours === 12) hours = 0;
    if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;

    const target = new Date(now);
    target.setHours(hours, minutes, 0, 0);
    if (target.getTime() <= now) {
      target.setDate(target.getDate() + 1);
    }
    const afterClock = text.slice((clockMatch.index || 0) + clockMatch[0].length).replace(/^\s*(?:to|about|that|every\s+day|daily)\s+/i, '').trim();
    const kind = /\balarm\b/i.test(text) ? 'alarm' : 'reminder';
    return {
      label: afterClock || `${kind === 'alarm' ? 'Alarm' : 'Reminder'} for ${target.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
      triggerAt: target.getTime(),
      kind,
      daily
    };
  }

  return null;
}

export function parseReminderRequestPublic(prompt: string, now = Date.now()) {
  return parseReminderRequest(prompt, now);
}

function saveLocalReminders(uid: string | undefined, items: ZuloraReminder[]) {
  try {
    localStorage.setItem(`${LOCAL_KEY_PREFIX}${uid || 'guest'}`, JSON.stringify(items.slice(0, 40)));
  } catch { /* ignored */ }
}

function readLocalReminders(uid: string | undefined): ZuloraReminder[] {
  try {
    return JSON.parse(localStorage.getItem(`${LOCAL_KEY_PREFIX}${uid || 'guest'}`) || '[]');
  } catch {
    return [];
  }
}

function scheduleTimeout(reminder: ZuloraReminder, uid?: string) {
  if (typeof window === 'undefined' || reminder.enabled === false) return;
  if (reminder.fired && !reminder.daily) return;
  const existing = activeTimeouts.get(reminder.id);
  if (existing) window.clearTimeout(existing);
  const now = Date.now();
  let nextTrigger = Number(reminder.triggerAt) || now;
  while (reminder.daily && nextTrigger <= now) {
    nextTrigger += 86_400_000;
  }
  const delay = Math.max(0, nextTrigger - now);
  if (delay > 24 * 60 * 60 * 1000) return; // avoid 32-bit setTimeout overflow
  const timerId = window.setTimeout(async () => {
    activeTimeouts.delete(reminder.id);
    await fireReminderNotification(reminder);
    if (reminder.daily && reminder.enabled !== false) {
      const tomorrowAt = nextTrigger + 86_400_000;
      const rolled: ZuloraReminder = { ...reminder, triggerAt: tomorrowAt, fired: false };
      saveLocalReminders(uid, readLocalReminders(uid).map(r => (r.id === reminder.id ? rolled : r)));
      if (uid && uid !== 'guest') {
        updateDoc(doc(db, 'users', uid, 'reminders', reminder.id), { triggerAt: tomorrowAt, fired: false }).catch(() => {});
      }
      scheduleTimeout(rolled, uid);
    } else {
      saveLocalReminders(uid, readLocalReminders(uid).map(r => (r.id === reminder.id ? { ...r, fired: true } : r)));
      if (uid && uid !== 'guest') {
        updateDoc(doc(db, 'users', uid, 'reminders', reminder.id), { fired: true }).catch(() => {});
      }
    }
  }, delay);
  activeTimeouts.set(reminder.id, timerId);
}

export async function createReminder(
  uid: string | undefined,
  input: { label: string; triggerAt: number; kind: 'timer' | 'alarm' | 'reminder'; daily?: boolean }
): Promise<ZuloraReminder> {
  const createdAt = Date.now();
  let id = `rem_${createdAt}_${Math.random().toString(36).slice(2, 7)}`;
  const record: ZuloraReminder = { id, ...input, daily: Boolean(input.daily), enabled: true, createdAt, fired: false };

  if (uid && uid !== 'guest') {
    try {
      const ref = await addDoc(collection(db, 'users', uid, 'reminders'), {
        label: record.label,
        triggerAt: record.triggerAt,
        kind: record.kind,
        daily: Boolean(record.daily),
        enabled: true,
        createdAt,
        fired: false
      });
      record.id = ref.id;
    } catch (err) {
      console.warn('[ReminderService] Firestore write fallback to localStorage:', err);
    }
  }

  const existing = readLocalReminders(uid);
  saveLocalReminders(uid, [record, ...existing.filter(r => r.id !== record.id)]);

  if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'default') {
    Notification.requestPermission().catch(() => {});
  }
  scheduleTimeout(record, uid);
  return record;
}

export async function listReminders(uid?: string): Promise<ZuloraReminder[]> {
  let list: ZuloraReminder[] = [];
  if (uid && uid !== 'guest') {
    try {
      const q = query(collection(db, 'users', uid, 'reminders'), orderBy('triggerAt', 'asc'), limit(40));
      const snap = await getDocs(q);
      list = snap.docs.map(d => ({ enabled: true, ...(d.data() as any), id: d.id }));
    } catch { /* fallback to local */ }
  }
  if (!list.length) {
    list = readLocalReminders(uid);
  }
  return list.sort((a, b) => Number(a.triggerAt) - Number(b.triggerAt));
}

export async function toggleReminder(uid: string | undefined, id: string, enabled: boolean): Promise<ZuloraReminder[]> {
  const items = await listReminders(uid);
  const now = Date.now();
  const updated = items.map(item => {
    if (item.id !== id) return item;
    let triggerAt = Number(item.triggerAt) || now;
    if (enabled && triggerAt <= now) {
      while (triggerAt <= now) triggerAt += 86_400_000;
    }
    const next: ZuloraReminder = { ...item, enabled, triggerAt, fired: false };
    if (!enabled) {
      const t = activeTimeouts.get(id);
      if (t) {
        window.clearTimeout(t);
        activeTimeouts.delete(id);
      }
    } else {
      scheduleTimeout(next, uid);
    }
    return next;
  });
  saveLocalReminders(uid, updated);
  if (uid && uid !== 'guest') {
    const target = updated.find(i => i.id === id);
    updateDoc(doc(db, 'users', uid, 'reminders', id), {
      enabled,
      ...(target ? { triggerAt: target.triggerAt, fired: false } : {})
    }).catch(() => {});
  }
  return updated;
}

export async function syncAndArmReminders(uid?: string): Promise<ZuloraReminder[]> {
  const list = await listReminders(uid);
  const now = Date.now();
  const active = list.filter(item => item.enabled !== false && (item.daily || (!item.fired && Number(item.triggerAt) > now - 30_000)));
  active.forEach(item => scheduleTimeout(item, uid));
  return active;
}

export async function cancelReminder(uid: string | undefined, id: string): Promise<void> {
  const timerId = activeTimeouts.get(id);
  if (timerId) {
    window.clearTimeout(timerId);
    activeTimeouts.delete(id);
  }
  if (uid && uid !== 'guest') {
    await deleteDoc(doc(db, 'users', uid, 'reminders', id)).catch(() => {});
  }
  saveLocalReminders(uid, readLocalReminders(uid).filter(r => r.id !== id));
}
