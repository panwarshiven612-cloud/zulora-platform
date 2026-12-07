/**
 * quota.ts — Zulora Autonomous Swarm Daily Quota (5/day Free, 50/day Pro/Ultra)
 */

import { doc, getDoc, increment, setDoc } from 'firebase/firestore';
import { db } from '../../../services/firebase';

export const SWARM_DAILY_LIMITS = {
  free: 5,
  pro: 50,
  ultra: 100
} as const;

export function getSwarmTodayKey(now = new Date()): string {
  return `swarm_${now.toISOString().slice(0, 10)}`;
}

export function resolveSwarmLimit(planTier: string = 'free', isPro: boolean = false): number {
  const tier = String(planTier || '').toLowerCase();
  if (tier.includes('ultra')) return SWARM_DAILY_LIMITS.ultra;
  if (isPro || tier.includes('pro')) return SWARM_DAILY_LIMITS.pro;
  return SWARM_DAILY_LIMITS.free;
}

export interface SwarmQuotaStatus {
  allowed: boolean;
  used: number;
  limit: number;
  remaining: number;
  dateKey: string;
  tierLabel: 'Free' | 'Pro' | 'Ultra';
}

export async function checkSwarmDailyQuota(
  uid?: string,
  planTier: string = 'free',
  isPro: boolean = false
): Promise<SwarmQuotaStatus> {
  const dateKey = getSwarmTodayKey();
  const limit = resolveSwarmLimit(planTier, isPro);
  const tierLabel = limit >= SWARM_DAILY_LIMITS.ultra ? 'Ultra' : limit >= SWARM_DAILY_LIMITS.pro ? 'Pro' : 'Free';
  const localKey = `zulora_swarm_${uid || 'guest'}_${dateKey}`;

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
        used = Math.max(used, Number(snap.data()?.swarmCount || 0));
      }
    } catch { /* fallback cleanly */ }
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

export async function recordSwarmDailyUsage(uid?: string): Promise<void> {
  const dateKey = getSwarmTodayKey();
  const localKey = `zulora_swarm_${uid || 'guest'}_${dateKey}`;
  try {
    if (typeof localStorage !== 'undefined') {
      const next = (Number(localStorage.getItem(localKey) || 0) || 0) + 1;
      localStorage.setItem(localKey, String(next));
    }
  } catch { /* ignore */ }

  if (uid) {
    try {
      await setDoc(doc(db, 'users', uid, 'usage', dateKey), {
        dateKey,
        swarmCount: increment(1),
        updatedAt: Date.now()
      }, { merge: true });
    } catch { /* ignore */ }
  }
}

export function buildSwarmQuotaMessage(status: { used: number; limit: number; tierLabel: string }): string {
  return [
    `### Daily Multi-Agent Swarm Limit Reached (${status.used}/${status.limit} runs today)`,
    '',
    `You have completed all **${status.limit} Multi-Agent Swarm runs** included today on your **${status.tierLabel}** plan.`,
    '',
    '- **Upgrade to Zulora Pro** to unlock the full **13-Agent Swarm Squad**, `65,536`-token high-craft output budgets, priority live web search, and full Three.js/animation synthesis.',
    '- Standard Zulora Chat remains available right now while your Swarm quota refreshes at **00:00 UTC**.'
  ].join('\n');
}
