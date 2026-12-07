/**
 * router.ts — Zulora AI Multi-Provider Intelligent Routing Gateway
 * =================================================================
 * Enforces multi-key round-robin rotation, adaptive latency thresholds,
 * token continuity mid-stream fallback, strict user model selection,
 * and high-token Auto routing (up to 65,536 tokens).
 */

import {
  GEMINI_KEYS,
  GROQ_KEYS,
  OPENROUTER_KEYS
} from '../config/keys';

export {
  GEMINI_KEYS,
  GROQ_KEYS,
  OPENROUTER_KEYS
};

export type ProviderId = 'gemini' | 'groq' | 'openrouter' | 'cerebras' | 'mistral';

export interface RouteResolution {
  provider: ProviderId;
  model: string;
  isAuto: boolean;
  strictModel: boolean;
  maxTokens: number;
  taskType: 'simple' | 'coding' | 'video' | 'research' | 'vision' | 'general';
  timeoutMs: number;
}

export interface KeyHealthState {
  failures: number;
  lastFailureAt: number;
  cooldownUntil: number;
  successCount: number;
  avgLatencyMs: number;
}

// Fast-query latency threshold vs heavy reasoning/vision/coding threshold
export const LATENCY_TIMEOUT_MS = 10_000;
export const HIGH_EFFORT_TIMEOUT_MS = 28_000;
export const KEY_COOLDOWN_MS = 60_000;
export const CODE_GENERATION_MAX_TOKENS = 65_536;

const cursors: Record<string, number> = {};
const keyHealthMap = new Map<string, KeyHealthState>();

function getKeyHealth(key: string): KeyHealthState {
  let state = keyHealthMap.get(key);
  if (!state) {
    state = { failures: 0, lastFailureAt: 0, cooldownUntil: 0, successCount: 0, avgLatencyMs: 0 };
    keyHealthMap.set(key, state);
  }
  return state;
}

export function markKeyFailure(key: string, retryAfterMs: number = KEY_COOLDOWN_MS): void {
  if (!key) return;
  const state = getKeyHealth(key);
  state.failures += 1;
  state.lastFailureAt = Date.now();
  const backoff = Math.min(15 * 60_000, KEY_COOLDOWN_MS * (2 ** Math.min(state.failures - 1, 4)));
  state.cooldownUntil = Date.now() + Math.max(backoff, retryAfterMs);
}

export function recordKeySuccess(key: string, latencyMs?: number): void {
  if (!key) return;
  const state = getKeyHealth(key);
  state.failures = Math.max(0, state.failures - 1);
  state.cooldownUntil = 0;
  state.successCount += 1;
  if (typeof latencyMs === 'number' && latencyMs > 0) {
    state.avgLatencyMs = state.avgLatencyMs
      ? Math.round(state.avgLatencyMs * 0.7 + latencyMs * 0.3)
      : latencyMs;
  }
}

export function isKeyHealthy(key: string): boolean {
  if (!key) return false;
  const state = keyHealthMap.get(key);
  if (!state) return true;
  if (state.cooldownUntil <= Date.now()) {
    state.cooldownUntil = 0;
    return true;
  }
  return false;
}

function advanceCursor(provider: string, poolSize: number): number {
  if (poolSize <= 0) return 0;
  const current = (cursors[provider] ?? 0) % poolSize;
  cursors[provider] = (current + 1) % poolSize;
  return current;
}

export function getRotatedKeys(
  provider: string,
  keys: readonly string[],
  failedKeys: ReadonlySet<string> = new Set(),
  includeCooling: boolean = false
): string[] {
  const validKeys = keys.filter(k => k && !failedKeys.has(k));
  if (validKeys.length === 0) return [];

  const healthy = validKeys.filter(k => isKeyHealthy(k));
  const cooling = validKeys.filter(k => !isKeyHealthy(k));
  const pool = includeCooling ? [...healthy, ...cooling] : (healthy.length > 0 ? healthy : validKeys);

  const start = advanceCursor(provider, pool.length);
  return [...pool.slice(start), ...pool.slice(0, start)];
}

export interface AccountRoutingOptions {
  pinnedAccount?: string;
  pinnedKeyIndex?: number;
  strictAccount?: boolean;
  allowMultiAccountFailover?: boolean;
  accountMap?: Record<string, string[]>;
}

/**
 * Selects keys respecting Strict Selected Account/Key Isolation when pinned,
 * or Multi-Account Key Rotation & Failover across healthy/cooling keys.
 */
export function selectScopedPoolKeys(
  provider: string,
  keys: readonly string[],
  options: AccountRoutingOptions & { failedKeys?: ReadonlySet<string>; includeCooling?: boolean } = {}
): string[] {
  const {
    pinnedAccount,
    pinnedKeyIndex,
    strictAccount = false,
    allowMultiAccountFailover = false,
    accountMap,
    failedKeys = new Set(),
    includeCooling = false
  } = options;

  const hasPinnedIdx = typeof pinnedKeyIndex === 'number' && Number.isInteger(pinnedKeyIndex) && pinnedKeyIndex >= 0;
  const isolate = Boolean((pinnedAccount || hasPinnedIdx || strictAccount) && !allowMultiAccountFailover);

  if (isolate) {
    if (hasPinnedIdx) {
      const candidate = keys[pinnedKeyIndex!];
      return candidate && !failedKeys.has(candidate) ? [candidate] : [];
    }
    if (pinnedAccount && accountMap && Array.isArray(accountMap[pinnedAccount])) {
      return accountMap[pinnedAccount].filter(k => k && !failedKeys.has(k));
    }
    if (strictAccount && accountMap) {
      const firstAccount = Object.keys(accountMap)[0];
      if (firstAccount) return (accountMap[firstAccount] || []).filter(k => k && !failedKeys.has(k));
    }
  }

  return getRotatedKeys(provider, keys, failedKeys, includeCooling);
}

export function createLatencyWatchdog(parentSignal?: AbortSignal, timeoutMs = LATENCY_TIMEOUT_MS) {
  const controller = new AbortController();
  let timedOut = false;
  let disarmed = false;

  const onParentAbort = () => {
    controller.abort(parentSignal?.reason);
  };

  if (parentSignal?.aborted) {
    controller.abort(parentSignal.reason);
  } else if (parentSignal) {
    parentSignal.addEventListener('abort', onParentAbort, { once: true });
  }

  const timeoutId = setTimeout(() => {
    if (!disarmed) {
      timedOut = true;
      controller.abort(new Error(`Latency watchdog: initial token exceeded ${timeoutMs}ms`));
    }
  }, timeoutMs);

  return {
    signal: controller.signal,
    isTimedOut: () => timedOut,
    disarm: () => {
      disarmed = true;
      clearTimeout(timeoutId);
    },
    cleanup: () => {
      disarmed = true;
      clearTimeout(timeoutId);
      if (parentSignal) {
        parentSignal.removeEventListener('abort', onParentAbort);
      }
    }
  };
}

export function buildContinuationContext(
  messages: Array<{ role: string; content: string }>,
  accumulatedText: string
): Array<{ role: string; content: string }> {
  if (!accumulatedText || !accumulatedText.trim()) {
    return messages;
  }

  const trimmedCutOff = accumulatedText.trim();
  const tailWindow = trimmedCutOff.slice(-4_000);
  const lastUserIdx = messages.map(m => m.role).lastIndexOf('user');
  if (lastUserIdx === -1) return messages;

  const prefix = messages.slice(0, lastUserIdx + 1);
  const continuationPrompt = `[CONTINUATION DIRECTIVE: Output reached segment boundary. Continue seamlessly from the exact ending below without repeating any existing characters or restarting:]\n...${tailWindow}`;

  return [
    ...prefix,
    { role: 'assistant', content: trimmedCutOff },
    { role: 'user', content: continuationPrompt }
  ];
}

export const CODING_REGEX = /\b(?:code|coding|function|class|component|refactor|debug|typescript|javascript|python|rust|golang|c\+\+|html|css|sql|regex|algorithm|api\s*route|backend|frontend|react|vue|svelte|nextjs|vite|portfolio|landing\s+page|3d\s*(?:game|scene|world|animation|model|engine|physics)|three\.?js|webgl|shader|physics\s*(?:engine|game|simulation)|game\s*(?:loop|engine|mechanics|dev)|build\s+(?:a\s+|an\s+|me\s+)?(?:[\w-]+\s+){0,4}(?:website|web\s*app|site|dashboard|application|saas|portfolio|landing\s*page|full[- ]stack|game|3d\s*\w+|simulation))\b/i;
export const VIDEO_REGEX = /\b(?:video|animation|motion|motion\s*graphics?|render|timeline|storyboard|gsap|canvas|keyframe|1080x1920|9:16|mp4|ffmpeg|ui\/ux\s*animation|lottie|threejs|webgl|shader|kinetic)\b/i;
export const RESEARCH_REGEX = /\b(?:research|deep\s*dive|in-depth|cite|citation|paper|sources|benchmark|analysis|audit|compare|investigate|thorough|market\s*analysis|competitive\s*analysis|landscape|evaluation|comprehensive|detailed\s*report|literature\s*review|whitepaper|latest|current|news)\b/i;

export function classifyTaskType(prompt: string, hasAttachments = false): 'simple' | 'coding' | 'video' | 'research' | 'vision' | 'general' {
  if (hasAttachments) return 'vision';
  const text = String(prompt || '').trim();
  if (VIDEO_REGEX.test(text)) return 'video';
  if (CODING_REGEX.test(text)) return 'coding';
  if (RESEARCH_REGEX.test(text)) return 'research';

  if (text.length < 300 && (text.match(/[.!?]+(?=\s|$)/g) || []).length <= 2) {
    return 'simple';
  }
  return 'general';
}

export function resolveModelRoute(
  preference: string = 'auto',
  prompt: string = '',
  hasAttachments: boolean = false,
  effortLevel: string = 'medium'
): RouteResolution {
  const raw = String(preference || 'auto').trim().toLowerCase();
  const effort = String(effortLevel || 'medium').toLowerCase();
  const taskType = classifyTaskType(prompt, hasAttachments);
  const isSimpleAutoPrompt = !hasAttachments && taskType === 'simple';
  // Never engage extended high-effort thinking for simple greetings or short casual prompts in Auto mode
  const highEffort = !isSimpleAutoPrompt && (effort === 'high' || effort === 'extra' || effort === 'max');

  // 1. Strict Explicit User Selection Overrides
  if (raw.includes('hydrogen') || raw === 'gemini-4-hydrogen' || raw === 'zulora-4-hydrogen' || raw === '4 hydrogen') {
    return {
      provider: 'gemini',
      model: 'gemini-4-hydrogen',
      isAuto: false,
      strictModel: true,
      maxTokens: CODE_GENERATION_MAX_TOKENS,
      taskType: hasAttachments ? 'vision' : 'coding',
      timeoutMs: HIGH_EFFORT_TIMEOUT_MS
    };
  }
  if (raw === 'gemini-3.8-flash' || raw === 'gemini-3.8' || raw === 'zulora 3.8 flash' || raw === 'zulora 3.8' || raw === 'gemini 3.8 flash' || raw === 'gemini 3.8' || raw === 'gemini' || raw === 'gemini flash' || raw === 'flash' || raw === 'think' || raw === 'pro' || raw.includes('3.8') || raw.includes('pro')) {
    return {
      provider: 'gemini',
      model: 'gemini-3.8-flash',
      isAuto: false,
      strictModel: true,
      maxTokens: CODE_GENERATION_MAX_TOKENS,
      taskType: hasAttachments ? 'vision' : 'coding',
      timeoutMs: HIGH_EFFORT_TIMEOUT_MS
    };
  }
  if (raw === 'gemini-3.5-flash-lite' || raw === 'gemini-3.5' || raw === 'zulora 3.5 flash lite' || raw === 'gemini 3.5 flash lite' || raw === 'flash lite' || raw === 'zulora lite' || raw === 'gemini lite' || raw === 'lite') {
    return {
      provider: 'gemini',
      model: 'gemini-3.5-flash-lite',
      isAuto: false,
      strictModel: true,
      maxTokens: hasAttachments ? 32_768 : 16_384,
      taskType: hasAttachments ? 'vision' : 'general',
      timeoutMs: hasAttachments ? HIGH_EFFORT_TIMEOUT_MS : LATENCY_TIMEOUT_MS
    };
  }
  if (raw === 'gemini-3.6-flash' || raw === 'zulora 3.6 flash' || raw === 'zulora 3.6' || raw === 'gemini-3.1-flash-lite') {
    const resolvedGemini = raw.includes('3.1') ? 'gemini-3.1-flash-lite' : 'gemini-3.6-flash';
    return {
      provider: 'gemini',
      model: resolvedGemini,
      isAuto: false,
      strictModel: true,
      maxTokens: 32_768,
      taskType: hasAttachments ? 'vision' : 'general',
      timeoutMs: HIGH_EFFORT_TIMEOUT_MS
    };
  }
  if ((raw === 'groq' || raw === 'groq lpu' || raw.includes('turbo lpu') || raw.includes('lpu') || raw.includes('groq')) && !hasAttachments) {
    return {
      provider: 'groq',
      model: 'llama-3.3-70b-versatile',
      isAuto: false,
      strictModel: true,
      maxTokens: 32_768,
      taskType: 'simple',
      timeoutMs: LATENCY_TIMEOUT_MS
    };
  }
  if ((raw === 'openrouter' || raw.includes('multi-cloud') || raw.includes('multi cloud') || raw === 'openrouter multi-provider' || raw.includes('openrouter')) && !hasAttachments) {
    return {
      provider: 'openrouter',
      model: 'meta-llama/llama-3.3-70b-instruct',
      isAuto: false,
      strictModel: true,
      maxTokens: 32_768,
      taskType: 'general',
      timeoutMs: HIGH_EFFORT_TIMEOUT_MS
    };
  }

  // 2. Smart Auto Waterfall
  // Vision, Coding, 3D/Games, Motion/Video, Research, or High Effort (non-simple) -> Zulora 3.8 Flash (65k tokens)
  if (taskType === 'vision' || taskType === 'coding' || taskType === 'video' || taskType === 'research' || highEffort) {
    return {
      provider: 'gemini',
      model: 'gemini-3.8-flash',
      isAuto: true,
      strictModel: false,
      maxTokens: CODE_GENERATION_MAX_TOKENS,
      taskType,
      timeoutMs: HIGH_EFFORT_TIMEOUT_MS
    };
  }

  // Fast / Standard Auto Queries (even if UI Effort slider was on High) -> Zulora 3.5 Flash Lite for instant sub-second replies
  return {
    provider: 'gemini',
    model: 'gemini-3.5-flash-lite',
    isAuto: true,
    strictModel: false,
    maxTokens: isSimpleAutoPrompt ? 4_096 : 16_384,
    taskType: isSimpleAutoPrompt ? 'simple' : 'general',
    timeoutMs: 6_500
  };
}

export default {
  resolveModelRoute,
  getRotatedKeys,
  markKeyFailure,
  recordKeySuccess,
  isKeyHealthy,
  classifyTaskType,
  createLatencyWatchdog,
  buildContinuationContext,
  LATENCY_TIMEOUT_MS,
  HIGH_EFFORT_TIMEOUT_MS,
  KEY_COOLDOWN_MS,
  CODE_GENERATION_MAX_TOKENS,
  GEMINI_KEYS,
  GROQ_KEYS,
  OPENROUTER_KEYS
};
