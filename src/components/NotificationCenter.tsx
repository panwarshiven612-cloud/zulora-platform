import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  BellRing,
  CheckCheck,
  Clock,
  CreditCard,
  FileText,
  Film,
  Plug2,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';

export type NotificationCategory =
  | 'task'
  | 'pdf'
  | 'video'
  | 'connector'
  | 'reminder'
  | 'billing'
  | 'system';

export interface ZuloraNotification {
  id: string;
  title: string;
  message: string;
  category: NotificationCategory;
  read: boolean;
  createdAt: number;
  actionTab?: string;
}

const STORAGE_KEY = 'zulora_notifications_v1';
const CHANGE_EVENT = 'zulora-notifications-changed';
const MAX_ITEMS = 40;

const inferCategory = (title: string, message: string, explicit?: string): NotificationCategory => {
  if (
    explicit === 'task' ||
    explicit === 'pdf' ||
    explicit === 'video' ||
    explicit === 'connector' ||
    explicit === 'reminder' ||
    explicit === 'billing' ||
    explicit === 'system'
  ) {
    return explicit;
  }
  const haystack = `${title} ${message}`.toLowerCase();
  if (/\b(pdf|document|report|docx|xlsx|pptx|artifact)\b/.test(haystack)) return 'pdf';
  if (/\b(video|clip|reel|frame|image|studio|render)\b/.test(haystack)) return 'video';
  if (/\b(connector|drive|instagram|twitter|x |facebook|youtube|linkedin|webhook|post)\b/.test(haystack)) return 'connector';
  if (/\b(alarm|reminder|schedule|timer)\b/.test(haystack)) return 'reminder';
  if (/\b(pro|billing|utr|wallet|quota|credit|campaign)\b/.test(haystack)) return 'billing';
  if (/\b(task|agent|swarm|completed|ready)\b/.test(haystack)) return 'task';
  return 'system';
};

export function readZuloraNotifications(): ZuloraNotification[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(item => item && item.id && item.title) : [];
  } catch {
    return [];
  }
}

function writeZuloraNotifications(items: ZuloraNotification[]) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items.slice(0, MAX_ITEMS)));
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
  } catch {
    // Ignore storage quota issues.
  }
}

export function pushZuloraNotification(input: {
  title: string;
  message?: string;
  category?: string;
  actionTab?: string;
  desktopPush?: boolean;
}) {
  if (typeof window === 'undefined') return;
  const title = String(input.title || 'Zulora Update').trim();
  const message = String(input.message || '').trim();
  const category = inferCategory(title, message, input.category);
  const nextItem: ZuloraNotification = {
    id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    title,
    message,
    category,
    read: false,
    createdAt: Date.now(),
    actionTab: input.actionTab,
  };
  const existing = readZuloraNotifications();
  const duplicateRecent = existing[0]
    && existing[0].title === nextItem.title
    && existing[0].message === nextItem.message
    && Date.now() - existing[0].createdAt < 2500;
  if (!duplicateRecent) {
    writeZuloraNotifications([nextItem, ...existing]);
  }
  if (
    input.desktopPush !== false
    && typeof Notification !== 'undefined'
    && Notification.permission === 'granted'
    && document.hidden
  ) {
    try {
      new Notification(title, {
        body: message || 'Open Zulora AI to view updates.',
        icon: '/assets/zulora-logo.png',
      });
    } catch {
      // Ignore browser notification restrictions.
    }
  }
}

const CATEGORY_META: Record<NotificationCategory, { label: string; badgeClass: string; Icon: React.ComponentType<{ className?: string }> }> = {
  task: { label: 'Tasks', badgeClass: 'bg-sky-100 text-sky-700 dark:bg-sky-900/50 dark:text-sky-300', Icon: Sparkles },
  pdf: { label: 'PDF / Docs', badgeClass: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/50 dark:text-indigo-300', Icon: FileText },
  video: { label: 'Media', badgeClass: 'bg-violet-100 text-violet-700 dark:bg-violet-900/50 dark:text-violet-300', Icon: Film },
  connector: { label: 'Connectors', badgeClass: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300', Icon: Plug2 },
  reminder: { label: 'Reminders', badgeClass: 'bg-amber-100 text-amber-700 dark:bg-amber-900/50 dark:text-amber-300', Icon: Clock },
  billing: { label: 'Billing', badgeClass: 'bg-cyan-100 text-cyan-700 dark:bg-cyan-900/50 dark:text-cyan-300', Icon: CreditCard },
  system: { label: 'System', badgeClass: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300', Icon: BellRing },
};

const formatRelativeTime = (ts: number) => {
  const diffSec = Math.max(1, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(ts).toLocaleDateString();
};

export default function NotificationCenter({ onNavigateTab }: { onNavigateTab?: (tab: string) => void }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<ZuloraNotification[]>(() => readZuloraNotifications());
  const [filter, setFilter] = useState<'all' | NotificationCategory>('all');
  const [pushPermission, setPushPermission] = useState<string>(() =>
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'
  );
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const sync = () => setItems(readZuloraNotifications());
    window.addEventListener(CHANGE_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(CHANGE_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  const unreadCount = useMemo(() => items.filter(i => !i.read).length, [items]);
  const visibleItems = useMemo(
    () => (filter === 'all' ? items : items.filter(i => i.category === filter)),
    [items, filter]
  );

  const markAllRead = () => {
    const updated = items.map(item => ({ ...item, read: true }));
    setItems(updated);
    writeZuloraNotifications(updated);
  };

  const clearAll = () => {
    setItems([]);
    writeZuloraNotifications([]);
  };

  const requestPush = async () => {
    if (typeof Notification === 'undefined') return;
    try {
      const result = await Notification.requestPermission();
      setPushPermission(result);
      if (result === 'granted') {
        pushZuloraNotification({
          title: 'Browser alerts enabled',
          message: 'Zulora AI will notify you when PDFs, videos, swarm builds, or reminders finish.',
          category: 'system',
          desktopPush: false,
        });
      }
    } catch {
      // Ignore permission rejection.
    }
  };

  return (
    <div className="relative" ref={panelRef}>
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        aria-label="Open notifications"
        aria-expanded={open}
        title="Notifications & Activity Alerts"
        className="relative flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200/60 text-slate-500 transition-all hover:border-sky-400/60 hover:bg-sky-50 hover:text-sky-600 dark:border-slate-700/50 dark:text-slate-400 dark:hover:bg-sky-950/30 dark:hover:text-sky-300"
      >
        <Bell className="h-3.5 w-3.5" />
        {unreadCount > 0 && (
          <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-sky-500 px-1 text-[9px] font-bold text-white shadow-sm">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-full z-[70] mt-2 w-[min(23rem,calc(100vw-1rem))] overflow-hidden rounded-2xl border border-white/80 bg-white/95 shadow-2xl backdrop-blur-2xl dark:border-slate-700/70 dark:bg-slate-900/95">
          <div className="flex items-center justify-between border-b border-slate-200/70 px-3.5 py-2.5 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <BellRing className="h-4 w-4 text-sky-500" />
              <span className="text-xs font-bold text-slate-900 dark:text-white">Notification Center</span>
              {unreadCount > 0 && (
                <span className="rounded-full bg-sky-100 px-1.5 py-0.5 text-[10px] font-bold text-sky-700 dark:bg-sky-950 dark:text-sky-300">
                  {unreadCount} new
                </span>
              )}
            </div>
            <div className="flex items-center gap-1">
              {items.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={markAllRead}
                    title="Mark all as read"
                    className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-sky-600 dark:hover:bg-slate-800"
                  >
                    <CheckCheck className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={clearAll}
                    title="Clear all notifications"
                    className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-rose-500 dark:hover:bg-slate-800"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close notifications"
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {pushPermission !== 'granted' && pushPermission !== 'unsupported' && (
            <div className="flex items-center justify-between gap-2 border-b border-sky-200/60 bg-sky-50/70 px-3.5 py-2 text-[11px] dark:border-sky-900/50 dark:bg-sky-950/30">
              <span className="text-slate-700 dark:text-slate-300">Enable desktop/mobile alerts for PDFs &amp; tasks</span>
              <button
                type="button"
                onClick={requestPush}
                className="shrink-0 rounded-lg bg-sky-500 px-2.5 py-1 text-[10px] font-bold text-white hover:bg-sky-600"
              >
                Allow
              </button>
            </div>
          )}

          <div className="flex gap-1 overflow-x-auto border-b border-slate-200/60 px-3 py-2 dark:border-slate-800">
            {(['all', 'task', 'pdf', 'video', 'connector', 'reminder', 'billing'] as const).map(cat => (
              <button
                key={cat}
                type="button"
                onClick={() => setFilter(cat)}
                className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-semibold transition ${
                  filter === cat
                    ? 'bg-sky-500 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                {cat === 'all' ? 'All' : CATEGORY_META[cat].label}
              </button>
            ))}
          </div>

          <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80">
            {visibleItems.length === 0 ? (
              <div className="px-4 py-8 text-center">
                <Bell className="mx-auto mb-2 h-6 w-6 text-slate-300 dark:text-slate-600" />
                <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">No alerts yet</p>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  Completed PDFs, video edits, connectors, and reminders appear here.
                </p>
              </div>
            ) : (
              visibleItems.map(item => {
                const meta = CATEGORY_META[item.category] || CATEGORY_META.system;
                const Icon = meta.Icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      const updated = items.map(n => (n.id === item.id ? { ...n, read: true } : n));
                      setItems(updated);
                      writeZuloraNotifications(updated);
                      if (item.actionTab && onNavigateTab) {
                        onNavigateTab(item.actionTab);
                        setOpen(false);
                      }
                    }}
                    className={`flex w-full items-start gap-2.5 px-3.5 py-2.5 text-left transition hover:bg-slate-50 dark:hover:bg-slate-800/50 ${
                      !item.read ? 'bg-sky-50/40 dark:bg-sky-950/20' : ''
                    }`}
                  >
                    <span className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-xl ${meta.badgeClass}`}>
                      <Icon className="h-3.5 w-3.5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="truncate text-xs font-bold text-slate-900 dark:text-white">{item.title}</p>
                        <span className="shrink-0 text-[10px] text-slate-400">{formatRelativeTime(item.createdAt)}</span>
                      </div>
                      {item.message && (
                        <p className="mt-0.5 line-clamp-2 text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
                          {item.message}
                        </p>
                      )}
                    </div>
                    {!item.read && <span className="mt-2 h-2 w-2 shrink-0 rounded-full bg-sky-500" />}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
