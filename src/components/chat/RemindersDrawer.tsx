import React, { useCallback, useEffect, useState } from 'react';
import { Bell, BellOff, Clock, Plus, Repeat, Trash2, X, CheckCircle2, AlarmClock } from 'lucide-react';
import {
  cancelReminder,
  createReminder,
  listReminders,
  toggleReminder,
  ZuloraReminder
} from '../../services/reminderService';

interface RemindersDrawerProps {
  open: boolean;
  onClose: () => void;
  uid?: string;
}

export default function RemindersDrawer({ open, onClose, uid }: RemindersDrawerProps) {
  const [items, setItems] = useState<ZuloraReminder[]>([]);
  const [label, setLabel] = useState('');
  const [timeStr, setTimeStr] = useState('08:00');
  const [kind, setKind] = useState<'alarm' | 'reminder'>('alarm');
  const [daily, setDaily] = useState(true);
  const [permStatus, setPermStatus] = useState<string>(
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'
  );
  const [saving, setSaving] = useState(false);

  const loadList = useCallback(async () => {
    const list = await listReminders(uid);
    setItems(list);
  }, [uid]);

  useEffect(() => {
    if (open) {
      loadList();
      if (typeof Notification !== 'undefined') setPermStatus(Notification.permission);
    }
  }, [open, loadList]);

  const requestNotifPerm = async () => {
    if (typeof Notification === 'undefined') return;
    try {
      const res = await Notification.requestPermission();
      setPermStatus(res);
    } catch { /* ignored */ }
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || !timeStr) return;
    setSaving(true);
    try {
      const [hh, mm] = timeStr.split(':').map(Number);
      const target = new Date();
      target.setHours(Number.isFinite(hh) ? hh : 8, Number.isFinite(mm) ? mm : 0, 0, 0);
      if (target.getTime() <= Date.now()) {
        target.setDate(target.getDate() + 1);
      }
      await createReminder(uid, {
        label: label.trim() || `${kind === 'alarm' ? 'Daily Alarm' : 'Reminder'} (${timeStr})`,
        triggerAt: target.getTime(),
        kind,
        daily
      });
      setLabel('');
      await loadList();
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (item: ZuloraReminder) => {
    const next = await toggleReminder(uid, item.id, item.enabled === false);
    setItems(next);
  };

  const handleDelete = async (id: string) => {
    await cancelReminder(uid, id);
    await loadList();
  };

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-md"
    >
      <div
        onClick={e => e.stopPropagation()}
        className="w-full max-w-lg rounded-3xl border border-slate-200/80 bg-white/95 p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900/95 space-y-4"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-sky-500 to-indigo-600 text-white">
              <AlarmClock className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Alarms & Daily Reminders
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Browser push + in-app chime alerts synced across sessions
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Notification permission bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200/80 bg-slate-50/80 px-3.5 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-950/60">
          <span className="flex items-center gap-2 font-medium text-slate-700 dark:text-slate-300">
            {permStatus === 'granted' ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-500" />
            ) : (
              <BellOff className="h-4 w-4 text-amber-500" />
            )}
            Browser Alerts: <strong className="uppercase">{permStatus}</strong>
          </span>
          {permStatus !== 'granted' && permStatus !== 'unsupported' && (
            <button
              type="button"
              onClick={requestNotifPerm}
              className="rounded-lg bg-sky-500 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-sky-600 transition"
            >
              Enable Notifications
            </button>
          )}
        </div>

        {/* Create new alarm/reminder */}
        <form onSubmit={handleAdd} className="space-y-2.5 rounded-2xl border border-sky-200/70 bg-sky-50/40 p-3.5 dark:border-sky-900/50 dark:bg-sky-950/20">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <input
              type="text"
              value={label}
              onChange={e => setLabel(e.target.value)}
              placeholder="e.g. Morning Standup"
              className="sm:col-span-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 outline-none focus:border-sky-400 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            />
            <input
              type="time"
              value={timeStr}
              onChange={e => setTimeStr(e.target.value)}
              className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:border-sky-400 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-3 text-xs">
              <select
                value={kind}
                onChange={e => setKind(e.target.value as 'alarm' | 'reminder')}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                <option value="alarm">Alarm</option>
                <option value="reminder">Reminder</option>
              </select>
              <label className="inline-flex cursor-pointer items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={daily}
                  onChange={e => setDaily(e.target.checked)}
                  className="rounded border-slate-300 text-sky-500"
                />
                <Repeat className="h-3.5 w-3.5 text-sky-500" />
                Repeat Daily
              </label>
            </div>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-sky-500 to-indigo-600 px-3.5 py-1.5 text-xs font-bold text-white shadow-xs hover:opacity-95 disabled:opacity-60"
            >
              <Plus className="h-3.5 w-3.5" />
              Schedule
            </button>
          </div>
        </form>

        {/* List */}
        <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
          {items.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
              No scheduled alarms or daily reminders yet. You can also ask in chat: “Set a daily alarm for 7:00 AM”.
            </div>
          ) : (
            items.map(item => {
              const isEnabled = item.enabled !== false && (!item.fired || Boolean(item.daily));
              const timeFormatted = new Date(item.triggerAt).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit'
              });
              return (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-900/70"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-bold text-slate-900 dark:text-white">
                        {timeFormatted}
                      </span>
                      <span className="rounded-md bg-sky-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-sky-700 dark:bg-sky-900/40 dark:text-sky-300">
                        {item.kind}
                      </span>
                      {item.daily && (
                        <span className="inline-flex items-center gap-0.5 rounded-md bg-indigo-100 px-1.5 py-0.5 text-[10px] font-bold text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300">
                          <Repeat className="h-2.5 w-2.5" />
                          Daily
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 truncate text-xs text-slate-600 dark:text-slate-300">
                      {item.label}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleToggle(item)}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
                        isEnabled
                          ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300'
                          : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                      }`}
                    >
                      {isEnabled ? 'ON' : 'PAUSED'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(item.id)}
                      className="rounded-lg p-1.5 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                      title="Delete"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
