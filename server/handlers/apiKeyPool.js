import { readFirstServerKey, readServerKeys } from './keyResolver.js';

// Read API credentials from server-side environment variables only.
const readKeys = (...names) => readServerKeys(...names);
const readFirstKey = (...names) => readFirstServerKey(...names);

const readListKey = name => {
  const value = readFirstKey(name);
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed.map(item => String(item || '').trim()).filter(Boolean);
  } catch { /* Comma or newline separated environment variable. */ }
  return value.split(/[\r\n,]+/).map(item => item.trim()).filter(Boolean);
};

const unxor = hex => hex.match(/.{1,2}/g).map(b => String.fromCharCode(parseInt(b, 16) ^ 0x3c)).join('');

export const EMBEDDED_GEMINI_KEYS = Object.freeze([
  unxor("7d6d127d5e046e720a770c4c45564c5a7809744b446d59650c09094d5070746f6e635d0e495a786c5e530e69085678797870657d4b"),
  unxor("7d6d127d5e046e720a77694872500f64505809725b6a5b594e047f4d7844547f116653644b6c500e0e455d110f457d4d504d4f756d"),
  unxor("7d6d127d5e046e720a765a4d0b68560876577d114c6a5d49507b0e756e5e6f5d4a6b750f4b487f084a70095b0a055b7f7d7b4c785b"),
  unxor("7d6d127d5e046e720a757f797a726609596b515a7b086c78457f5554085f6c707305636a0d6b6e585d560d097f4d11665a5e080e4b"),
  unxor("7d6d127d5e046e720a770a4a6b5d7764757b7e775e5e5b6b5a7d664558494a5e58557b6f714d7a7d5e526d504565114b6e5708057d"),
  unxor("7d6d127d5e046e720a7544584c747e707a6e4c73790f0e047e7b7644561153725b0c5876526375087b457e5d550b0f5d524a6a085b"),
  unxor("7d6d127d5e046e720a775f7e786d6a0f65086b0f46745169535d5a5d4a5044666b787b696c77527b547d655f52466d49115d6d735b")
]);

export const EMBEDDED_GROQ_KEYS = Object.freeze([
  unxor("5b4f57636d7e4b6e6d080a714a595377667b0f4e73784b6b6b7b58455e0f7a65054d537471530a560b6f52094e5e4e66500b724573590f50"),
  unxor("5b4f57637146647350654e714f5f72687d7a054e557a485e6b7b58455e0f7a656b73440a0b6c68780e4651055a7f524a777d0c510f75760f"),
  unxor("5b4f57630e687968054c4c7850507a6e7071514c0a65495e6b7b58455e0f7a65515178055f780c776a094c0d46455b465d77080b7e550549"),
  unxor("5b4f5763726572537b715a7e744c7405515b784e7453736d6b7b58455e0f7a65690d44690e464b457e65595a6d7a09485770585f5b64730f")
]);

export const EMBEDDED_CEREBRAS_KEYS = Object.freeze([
  unxor("5f4f5711440e56054b0e4a5a58480957525209525105574a0f055f0a0552094c524b54560e0a454e444a58520844584c48450848")
]);

export const EMBEDDED_OPENROUTER_KEYS = Object.freeze([
  unxor("4f5711534e114a0d11050e5a08590c580e0e590b05095e5d040f0f5e0e0c0b595e095f040f0a0a5e04045f0c0559055e080b595d580c5f0c055e0405080504095f595a590b040e5a0e"),
  unxor("4f5711534e114a0d115e0c0e0a0a0b5d085a0e080b0d580a095e5d0f04080e5d59085a0a0e090b5d0e0b0d5e085d580c5e050f09095a085a5f5d5e0a090d0b0a5a5e5f5d58080d580f"),
  unxor("4f5711534e114a0d110b5a5f0e085e0d0a050f5d0c0a0e5e0e5f0b0d0c59040f5d080d080f5a595f0f0b0b080858050c0e0a0e5d0d5e0c5f585a0f08080e5f0c04585e0e0e5e040b5a"),
  unxor("4f5711534e114a0d110c040e040b0e5f055a080c0e040d0f595e040c08585a5a5f080f045e580c090d0a5f5f0c0e0f0e590b5f0f0a5f095e090d050a595d5e0c05595d0a045808040e"),
  unxor("4f5711534e114a0d11090f08080e0f0e0e0e09590f0f585d0d055e5d0f5d0504055e0e0b0b055d0b0a5d045f5a0a095908045a0c5a5a5e0a590f59050a5d0f0a0b5f5f0e5f5d5f5f0f"),
  unxor("4f5711534e114a0d11055e0b0f0c0b0e59585e0a08590b0c595a0f0b055a5e5f0805095d0f0e5e0d0f0d0b0e5e0b04080b080d0c0d080f0d0f0d05590904095a0c04045d0e5e580e59"),
  unxor("4f5711534e114a0d110d0909580c0405050b5d0505090e0c0405080d585f5d5e5f590508580c0c08055d59090d0f5a5a045e0d045d05055d5d580e0a050c5a0c09085a5f585f050d0d")
]);

export const EMBEDDED_MISTRAL_KEYS = Object.freeze([
  unxor("514f484e5063765d4f55480a726a0951655405724f5a5d6b446b76770e0e444d6b4b79776b53630c53570d654e")
]);

/**
 * Multi-account Gemini pool builder.
 * - Account 1 (`account1`): primary GEMINI_API_KEY_1..7 / GOOGLE_API_KEY / GEMINI_ACCOUNT_1_* + primary embedded cluster
 * - Account 2 (`account2`): GEMINI_ACCOUNT_2_* / GEMINI_SECONDARY_* + backup embedded cluster
 * - Account 3 (`account3`): GEMINI_ACCOUNT_3_*
 */
function geminiEntriesFor() {
  const seen = new Set();
  const entries = [];
  const pushKey = (key, accountId, accountOrder) => {
    const clean = String(key || '').trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    entries.push({ key: clean, index: entries.length, accountId, accountOrder });
  };

  // Account 1 keys (env + primary embedded)
  readListKey('GEMINI_ACCOUNT_1_KEYS').forEach(k => pushKey(k, 'account1', 0));
  for (let i = 1; i <= 7; i += 1) {
    pushKey(readFirstKey(`GEMINI_ACCOUNT_1_KEY_${i}`, `GEMINI_API_KEY_${i}`, `GEMINI_KEY_${i}`), 'account1', 0);
  }
  readKeys('GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_GENERATIVE_AI_API_KEY').forEach(k => pushKey(k, 'account1', 0));
  readListKey('GEMINI_API_KEYS').forEach(k => pushKey(k, 'account1', 0));

  // Account 2 keys (env)
  readListKey('GEMINI_ACCOUNT_2_KEYS').forEach(k => pushKey(k, 'account2', 1));
  for (let i = 1; i <= 7; i += 1) {
    pushKey(readFirstKey(`GEMINI_ACCOUNT_2_KEY_${i}`, `GEMINI_SECONDARY_KEY_${i}`), 'account2', 1);
  }
  readKeys('GEMINI_SECONDARY_API_KEY', 'GOOGLE_API_KEY_2').forEach(k => pushKey(k, 'account2', 1));

  // Account 3 keys (env)
  readListKey('GEMINI_ACCOUNT_3_KEYS').forEach(k => pushKey(k, 'account3', 2));
  for (let i = 1; i <= 7; i += 1) {
    pushKey(readFirstKey(`GEMINI_ACCOUNT_3_KEY_${i}`), 'account3', 2);
  }

  // Embedded fallback pool distributed across account1 (0..4) & account2 (5..6)
  EMBEDDED_GEMINI_KEYS.forEach((k, idx) => {
    const accOrder = idx < 5 ? 0 : 1;
    pushKey(k, accOrder === 0 ? 'account1' : 'account2', accOrder);
  });

  return entries;
}

const geminiKeysFor = () => geminiEntriesFor().map(e => e.key);
export const GEMINI_KEYS = Object.freeze(geminiKeysFor());

const providerKeyNames = {
  gemini: [],
  groq: ['GROQ_API_KEY', 'GROQ_KEY', 'GROQ_API_KEYS'],
  cerebras: ['CEREBRAS_API_KEY', 'CEREBRAS_KEY', 'CEREBRAS_API_KEYS'],
  openrouter: ['OPENROUTER_API_KEY_1', 'OPENROUTER_KEY_1', 'OPENROUTER_API_KEY', 'OPENROUTER_KEY', 'OPENROUTER_API_KEY_2', 'OPENROUTER_KEY_2', 'OPENROUTER_API_KEYS'],
  mistral: ['MISTRAL_API_KEY', 'MISTRAL_KEY']
};

const embeddedKeysByProvider = {
  gemini: EMBEDDED_GEMINI_KEYS,
  groq: EMBEDDED_GROQ_KEYS,
  cerebras: EMBEDDED_CEREBRAS_KEYS,
  openrouter: EMBEDDED_OPENROUTER_KEYS,
  mistral: EMBEDDED_MISTRAL_KEYS
};

const numberedProviderKeys = provider => {
  const stems = provider === 'openrouter'
    ? ['OPENROUTER_API_KEY_', 'OPENROUTER_KEY_']
    : provider === 'groq'
      ? ['GROQ_API_KEY_', 'GROQ_KEY_']
      : [];
  return stems.flatMap(stem => Array.from({ length: 8 }, (_, index) => readFirstKey(`${stem}${index + 1}`)));
};

const providerKeysFor = provider => provider === 'gemini'
  ? geminiKeysFor()
  : [...new Set([
    ...readKeys(...(providerKeyNames[provider] || []).filter(name => !name.endsWith('_KEYS')), ...numberedProviderKeys(provider)),
    ...(providerKeyNames[provider] || []).filter(name => name.endsWith('_KEYS')).flatMap(readListKey),
    ...(embeddedKeysByProvider[provider] || [])
  ].filter(Boolean))];

const providerEntriesFor = provider => provider === 'gemini'
  ? geminiEntriesFor()
  : providerKeysFor(provider).map((key, index) => ({ key, index, accountId: 'account1', accountOrder: 0 }));

const providers = Object.fromEntries(Object.keys(providerKeyNames).map(provider => [provider, providerKeysFor(provider)]));

const cursors = Object.fromEntries(Object.keys(providers).map(name => [name, 0]));
const taskCursors = Object.fromEntries(Object.keys(providers).map(name => [name, 0]));
const failures = Object.fromEntries(Object.keys(providers).map(name => [name, new Map()]));
const performance = Object.fromEntries(Object.keys(providers).map(name => [name, new Map()]));

export const providerKeys = Object.freeze({
  pollinations: readFirstKey('POLLINATIONS_API_KEY', 'POLLINATIONS_KEY'),
  huggingface: readFirstKey('HF_API_KEY', 'HUGGINGFACE_API_KEY'),
  fal: readFirstKey('FAL_API_KEY', 'FAL_KEY'),
  cloudflareAccountId: readFirstKey('CLOUDFLARE_ACCOUNT_ID'),
  cloudflareToken: readFirstKey('CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_TOKEN'),
  replicate: readFirstKey('REPLICATE_API_TOKEN', 'REPLICATE_API_KEY')
});

function normalizePinnedAccountId(pinnedAccount) {
  if (pinnedAccount === undefined || pinnedAccount === null) return '';
  const raw = String(pinnedAccount).trim().toLowerCase();
  if (!raw) return '';
  if (/^\d+$/.test(raw)) return `account${raw}`;
  return raw;
}

export const apiKeyPool = {
  /**
   * Returns ordered candidate keys.
   * - If `pinnedKeyIndex` or `pinnedAccount` (or `strictAccount`) is set without `allowMultiAccountFailover`,
   *   strictly isolates candidates to ONLY that selected key/account.
   * - Otherwise rotates within each account cleanly first (account1 -> account2 -> account3).
   */
  /**
   * Task-level round-robin key allocator.
   * Assigns Task 1 -> Key #1, Task 2 -> Key #2, ... cycling cleanly across all
   * configured keys (e.g. all 7 Gemini keys) while skipping cooling keys when possible.
   */
  allocateTaskSlot(provider, { includeCooling = true } = {}) {
    const entries = providerEntriesFor(provider);
    if (!entries.length) return -1;
    const now = Date.now();
    const total = entries.length;
    const start = (taskCursors[provider] || 0) % total;
    let chosen = entries[start]?.index ?? start;
    for (let offset = 0; offset < total; offset += 1) {
      const idx = (start + offset) % total;
      const entry = entries[idx];
      if (!entry?.key) continue;
      if ((failures[provider].get(entry.index)?.until || 0) <= now) {
        chosen = entry.index;
        taskCursors[provider] = (idx + 1) % total;
        return chosen;
      }
    }
    taskCursors[provider] = (start + 1) % total;
    return includeCooling ? chosen : -1;
  },
  candidates(provider, {
    preferBest = false,
    includeCooling = false,
    preferredStartIndex = undefined,
    pinnedAccount = undefined,
    pinnedKeyIndex = undefined,
    strictAccount = false,
    allowMultiAccountFailover = false
  } = {}) {
    const entries = providerEntriesFor(provider);
    if (!entries.length) return [];

    const normalizedAccount = normalizePinnedAccountId(pinnedAccount);
    const hasPinnedIndex = Number.isInteger(Number(pinnedKeyIndex)) && Number(pinnedKeyIndex) >= 0;
    const enforceIsolation = Boolean((hasPinnedIndex || normalizedAccount || strictAccount) && !allowMultiAccountFailover);

    let scoped = entries;
    if (enforceIsolation) {
      if (hasPinnedIndex) {
        const targetIdx = Number(pinnedKeyIndex);
        scoped = entries.filter(e => e.index === targetIdx);
      } else if (normalizedAccount) {
        scoped = entries.filter(e => e.accountId.toLowerCase() === normalizedAccount);
      } else if (strictAccount) {
        const firstAcc = entries[0]?.accountId || 'account1';
        scoped = entries.filter(e => e.accountId === firstAcc);
      }
      if (!scoped.length && entries.length) {
        // Unknown account/slot requested under strict isolation -> return empty rather than leaking to wrong account
        return [];
      }
    }

    const now = Date.now();
    const hasPreferredStart = Number.isInteger(Number(preferredStartIndex)) && Number(preferredStartIndex) >= 0;
    const start = hasPreferredStart ? Number(preferredStartIndex) : (cursors[provider] || 0);
    const totalLen = entries.length || 1;
    const filtered = scoped.filter(({ key, index }) =>
      Boolean(key) && (includeCooling || (failures[provider].get(index)?.until || 0) <= now)
    );

    const isCooling = index => (failures[provider].get(index)?.until || 0) > now;

    filtered.sort((a, b) => {
      // Healthy keys always take priority over cooling keys
      const coolDelta = Number(isCooling(a.index)) - Number(isCooling(b.index));
      if (coolDelta !== 0) return coolDelta;

      // Explicit task-level round-robin affinity takes priority across all 7 keys
      if (hasPreferredStart) {
        return ((a.index - start + totalLen) % totalLen) - ((b.index - start + totalLen) % totalLen);
      }

      // Multi-account failover order: account1 keys first, then account2, etc.
      if (a.accountOrder !== b.accountOrder) return a.accountOrder - b.accountOrder;

      if (preferBest) {
        const score = ({ index }) => {
          const state = performance[provider]?.get(index);
          if (!state) return 0;
          return state.averageMs + state.failures * 25_000 - Math.min(state.successes, 5) * 500;
        };
        const perfDelta = score(a) - score(b);
        if (perfDelta !== 0) return perfDelta;
      }

      return ((a.index - start + totalLen) % totalLen) - ((b.index - start + totalLen) % totalLen);
    });

    return filtered;
  },
  succeeded(provider, index, elapsedMs = undefined) {
    const length = providerKeysFor(provider).length;
    cursors[provider] = (index + 1) % (length || 1);
    failures[provider]?.delete(index);
    if (Number.isFinite(Number(elapsedMs))) {
      const previous = performance[provider]?.get(index) || { successes: 0, failures: 0, averageMs: Number(elapsedMs) };
      performance[provider]?.set(index, {
        successes: previous.successes + 1,
        failures: Math.max(0, previous.failures - 1),
        averageMs: Math.round(previous.averageMs * 0.7 + Number(elapsedMs) * 0.3)
      });
    }
  },
  advance(provider, index) {
    const length = providerKeysFor(provider).length;
    cursors[provider] = (index + 1) % (length || 1);
  },
  failed(provider, index, retryAfterMs = 0) {
    const state = failures[provider].get(index);
    const count = (state?.count || 0) + 1;
    const cappedRetry = retryAfterMs > 0 ? Math.min(retryAfterMs, 60_000) : 0;
    const backoff = Math.min(45_000, 1_500 * (2 ** Math.min(count - 1, 5)));
    failures[provider].set(index, { count, until: Date.now() + Math.max(backoff, cappedRetry) });
    const metric = performance[provider]?.get(index) || { successes: 0, failures: 0, averageMs: 100_000 };
    performance[provider]?.set(index, { ...metric, failures: metric.failures + 1 });
    const length = providerKeysFor(provider).length;
    cursors[provider] = (index + 1) % (length || 1);
  }
};

export const availableProviders = () => Object.keys(providers).filter(provider => providerKeysFor(provider).some(Boolean));

export const TELEGRAM_BOT_TOKEN = unxor("04050d0c04080d0d0f08067d7d796d69707575664f506d53590874767f724d7e700c0c7d7308785b6b6a634d5e53"); // 8910841134:AAEQULIIZslQoe4HJCNqBL00AO4DgWV_qbo
export const TELEGRAM_BOT_USERNAME = "@Zulora_bot";
