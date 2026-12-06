/**
 * quota.ts — Zulora 4 Hydrogen Daily Quota Tracker (5/day Free, 20/day Pro)
 * ============================================================================
 * Tracks daily requests per user under `users/{uid}/usage/daily_{YYYY-MM-DD}`
 * in Firestore (with safe localStorage offline fallback).
 */

import { doc, getDoc, setDoc, increment } from 'firebase/firestore';
import { db } from '../../services/firebase';

export const HYDROGEN_DAILY_LIMITS = {
  free: 5,
  pro: 20,
  ultra: 50
} as const;

export function getTodayUtcKey(now = new Date()): string {
  return `daily_${now.toISOString().slice(0, 10)}`;
}

export function resolveHydrogenLimit(planTier: string = 'free', isPro: boolean = false): number {
  const tier = String(planTier || '').toLowerCase();
  if (tier.includes('ultra')) return HYDROGEN_DAILY_LIMITS.ultra;
  if (isPro || tier.includes('pro')) return HYDROGEN_DAILY_LIMITS.pro;
  return HYDROGEN_DAILY_LIMITS.free;
}

export interface HydrogenQuotaStatus {
  allowed: boolean;
  used: number;
  limit: number;
  remaining: number;
  dateKey: string;
  tierLabel: 'Free' | 'Pro' | 'Ultra';
}

export async function checkHydrogenDailyQuota(
  uid?: string,
  planTier: string = 'free',
  isPro: boolean = false
): Promise<HydrogenQuotaStatus> {
  const dateKey = getTodayUtcKey();
  const limit = resolveHydrogenLimit(planTier, isPro);
  const tierLabel = limit >= HYDROGEN_DAILY_LIMITS.ultra ? 'Ultra' : limit >= HYDROGEN_DAILY_LIMITS.pro ? 'Pro' : 'Free';
  const localKey = `zulora_hydrogen_${uid || 'guest'}_${dateKey}`;

  let used = 0;
  try {
    if (typeof localStorage !== 'undefined') {
      used = Math.max(0, Number(localStorage.getItem(localKey) || 0));
    }
  } catch { /* ignore */ }

  if (uid) {
    try {
      const ref = doc(db, 'users', uid, 'usage', dateKey);
      const snap = await getDoc(ref);
      if (snap.exists()) {
        const remoteCount = Math.max(0, Number(snap.data()?.hydrogenCount || 0));
        used = Math.max(used, remoteCount);
      }
    } catch {
      // Fall back to local cache / server check cleanly
    }
  }

  return {
    allowed: used < limit,
    used,
    limit,
    remaining: Math.max(0, limit - used),
    dateKey,
    tierLabel
  };
}

export async function recordHydrogenDailyUsage(uid?: string): Promise<void> {
  const dateKey = getTodayUtcKey();
  const localKey = `zulora_hydrogen_${uid || 'guest'}_${dateKey}`;
  try {
    if (typeof localStorage !== 'undefined') {
      const next = (Number(localStorage.getItem(localKey) || 0) || 0) + 1;
      localStorage.setItem(localKey, String(next));
    }
  } catch { /* ignore */ }

  if (uid) {
    try {
      const ref = doc(db, 'users', uid, 'usage', dateKey);
      await setDoc(ref, {
        dateKey,
        hydrogenCount: increment(1),
        updatedAt: Date.now()
      }, { merge: true });
    } catch {
      // Server Firestore write also handles quota accounting cleanly
    }
  }
}

export function buildHydrogenQuotaMessage(status: { used: number; limit: number; tierLabel: string }): string {
  const isFree = status.tierLabel === 'Free';
  return [
    `### Daily Zulora 4 Hydrogen Limit Reached (${status.used}/${status.limit} used today)`,
    '',
    `You have used all **${status.limit} daily requests** included on your **${status.tierLabel}** plan for **Zulora 4 Hydrogen**.`,
    '',
    '**Your options right now:**',
    '- **Switch to Zulora 3.8 Flash** — high-capacity 65k-token engine for 3D games, coding & websites (no daily Hydrogen cap).',
    '- **Switch to Zulora 3.5 Flash Lite** or **Zulora Turbo LPU** — fast responses for everyday questions.',
    isFree ? '- **Upgrade to Zulora Pro** to unlock **20 Zulora 4 Hydrogen runs/day** plus full Pro perks.' : '- Your daily Zulora 4 Hydrogen counter automatically resets at **00:00 UTC**.'
  ].join('\n');
}
