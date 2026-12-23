import { createHash, createPublicKey, createSign, verify as verifySignature } from 'node:crypto';
import { apiKeyPool, availableProviders, providerKeys } from './apiKeyPool.js';
import { getAdminFirestoreSafe } from './firebaseAdmin.js';
import { ZULORA_GATEWAY_IDENTITY_PROMPT, sanitizeZuloraIdentityText } from './identity.js';
import { buildSystemPrompt, FLAGSHIP_SYSTEM_PROMPT } from '../../src/services/systemPrompt.js';
import { AI_STUDIO_SYSTEM_PROMPT } from '../../src/services/aiStudioPrompt.js';
import { GEMINI_PRO_MODEL_ID, isCodeGenerationPrompt, isWebsiteGenerationPrompt, normalizeGeminiModelId, toGeminiInlineData } from '../../src/services/aiModels.js';
import { isResearchQuery, ZULORA_RESEARCH_8_PART_PROMPT } from '../../src/lib/ai/researchFormatter.js';
import { WEBSITE_BUILD_SYSTEM_PROMPT } from '../../src/services/websiteBuildPrompt.js';
import { ANIMATION_BUILD_SYSTEM_PROMPT, GAME_BUILD_SYSTEM_PROMPT, isAnimationGenerationPrompt, isGameGenerationPrompt } from '../../src/services/gameAndMotionPrompts.js';
import { buildImagePrompt } from '../../src/services/imageGen.js';
import { refineVideoPrompt } from '../../src/services/videoPrompt.js';
import { shouldAutoWebSearch, webSearch } from '../../src/services/webSearch.js';
import { smartBrowse, formatBrowseContext } from '../../src/lib/search/webBrowserCore.js';
import { classifySearchIntent } from '../../src/lib/search/searchClassifier.js';

export const maxDuration = 300;
export const config = { maxDuration };

// Helper to push stream frames securely over SSE or WebSocket
export const publishStreamFrame = (res, stepData) => {
  try {
    if (res && typeof res.write === "function") {
      res.write(`data: ${JSON.stringify(stepData)}\n\n`);
      res.flush?.();
    }
  } catch (err) {
    console.error("Error publishing stream frame:", err);
  }
};

const CHAT_ORDER = ['groq', 'gemini', 'openrouter'];
const GEMINI_FLASH_MODEL = 'gemini-3.8-flash';
const GEMINI_CHAT_MODEL_FALLBACKS = Object.freeze([
  'gemini-4-hydrogen',
  'gemini-helium',
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',
  GEMINI_PRO_MODEL_ID,
  'gemini-3.1-flash-lite'
]);
const HYDROGEN_DAILY_LIMITS = Object.freeze({ free: 5, pro: 20, ultra: 50 });
const CHAT_WINDOW_MS = 4 * 60 * 60 * 1000;
const CHAT_REQUEST_LIMITS = Object.freeze({ free: 60, pro: 120, ultra: 300 });
const CHAT_REQUEST_LIMIT = CHAT_REQUEST_LIMITS.free;
const getChatRequestLimit = tier => CHAT_REQUEST_LIMITS[String(tier || 'free').toLowerCase()] || CHAT_REQUEST_LIMITS.free;
const TOKEN_LIMITS = { free: 70_000, pro: 200_000, ultra: 8_000_000 };
const CODE_GENERATION_MAX_TOKENS = 65_536;
const BRANDED_MODEL_NAMES = Object.freeze({
  'gemini-4-hydrogen': 'Zulora 4 Hydrogen',
  'gemini-helium': 'Zulora Helium',
  'gemini-3.8-flash': 'Zulora 3.8 Flash',
  'gemini-3.6-flash': 'Zulora 3.6 Flash',
  'gemini-3.5-flash-lite': 'Zulora 3.5 Flash Lite',
  'gemini-3.1-flash-lite': 'Zulora 3.1 Flash Lite',
  groq: 'Zulora Turbo LPU',
  openrouter: 'Zulora Multi-Cloud'
});
const brandModelName = (model = '') => {
  const key = String(model || '').trim().toLowerCase();
  if (BRANDED_MODEL_NAMES[key]) return BRANDED_MODEL_NAMES[key];
  if (key.includes('hydrogen')) return 'Zulora 4 Hydrogen';
  if (key.includes('helium')) return 'Zulora Helium';
  if (key.includes('3.8')) return 'Zulora 3.8 Flash';
  if (key.includes('3.6')) return 'Zulora 3.6 Flash';
  if (key.includes('3.5') && key.includes('lite')) return 'Zulora 3.5 Flash Lite';
  if (key.includes('3.1') && key.includes('lite')) return 'Zulora 3.1 Flash Lite';
  if (/groq|llama|qwen|gpt-oss/.test(key)) return 'Zulora Turbo LPU';
  if (/openrouter|multi/.test(key)) return 'Zulora Multi-Cloud';
  return key.startsWith('gemini') ? 'Zulora 3.8 Flash' : (model || 'Zulora AI');
};
const brandProviderLabel = (provider = '') => {
  const p = String(provider || '').toLowerCase();
  if (p.includes('turbo lpu') || p === 'groq') return 'Zulora Turbo LPU';
  if (p.includes('multi-cloud') || p === 'openrouter') return 'Zulora Multi-Cloud';
  if (p.includes('web grounding')) return 'Zulora Web Grounding';
  return 'Zulora AI';
};
const maskClientChatMetadata = (output, preference) => ({
  ...output,
  provider: brandProviderLabel(output?.provider),
  model: brandModelName(output?.model || preference || 'Zulora AI')
});
const TOKEN_WINDOW_MS = 4 * 60 * 60 * 1000;
let cachedFirestoreToken = null;
let cachedFirebaseCertificates = null;
const guestRequestWindows = new Map();
const GUEST_CHAT_LIMIT = 10;
const GUEST_WINDOW_MS = 24 * 60 * 60 * 1000;

async function reserveFirestoreGuestRequest(key, now) {
  const adminToken = await firestoreAccessToken();
  const projectId = process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || 'zulora-al';
  const documentName = `projects/${encodeURIComponent(projectId)}/databases/(default)/documents/guest_demo_limits/${key}`;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const transactionResponse = await fetchWithTimeout(`${firestoreRoot()}:beginTransaction`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ options: { readWrite: {} } })
    }, 4_000);
    if (!transactionResponse.ok) throw new Error('Could not begin the guest limit transaction.');
    const transaction = (await transactionResponse.json()).transaction;
    if (!transaction) throw new Error('Firestore did not return a guest limit transaction.');

    const readResponse = await fetchWithTimeout(`${firestoreRoot()}/guest_demo_limits/${key}?transaction=${encodeURIComponent(transaction)}`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    }, 4_000);
    if (!readResponse.ok && readResponse.status !== 404) throw new Error(`Could not read the guest limit (${readResponse.status}).`);
    const existing = readResponse.ok ? await readResponse.json() : null;
    const existingCount = Number(existing?.fields?.count?.integerValue) || 0;
    const existingReset = Number(existing?.fields?.resetAtMs?.integerValue) || 0;
    const count = (existingReset > now ? existingCount : 0) + 1;
    const resetAt = existingReset > now ? existingReset : now + GUEST_WINDOW_MS;
    const commit = await fetchWithTimeout(`${firestoreRoot()}:commit`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        transaction,
        writes: [{
          update: { name: documentName, fields: { count: { integerValue: String(count) }, resetAtMs: { integerValue: String(resetAt) } } },
          updateMask: { fieldPaths: ['count', 'resetAtMs'] },
          ...(!existing ? { currentDocument: { exists: false } } : {})
        }]
      })
    }, 4_000);
    if (commit.ok) return { allowed: count <= GUEST_CHAT_LIMIT, count, resetAt };
    const detail = await commit.json().catch(() => ({}));
    if (attempt === 2 || !/ABORTED|FAILED_PRECONDITION/i.test(JSON.stringify(detail))) {
      throw new Error(`Could not write the guest limit (${commit.status}).`);
    }
  }
  throw new Error('Guest request reservation retries were exhausted.');
}

async function reserveGuestRequest(req) {
  const forwarded = String(req.headers['x-vercel-forwarded-for'] || req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || '')
    .split(',').map(value => value.trim()).filter(Boolean);
  const address = forwarded.at(-1) || 'unknown';
  const key = createHash('sha256').update(address).digest('hex').slice(0, 40);
  const redisUrl = String(process.env.UPSTASH_REDIS_REST_URL || '').replace(/\/$/, '');
  const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN;

  if (redisUrl && redisToken) {
    try {
      const response = await fetchWithTimeout(`${redisUrl}/`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${redisToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify([
          'EVAL',
          "local count = redis.call('INCR', KEYS[1]); if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]); end; return {count, redis.call('TTL', KEYS[1])}",
          '1',
          `zulora:guest-demo:${key}`,
          String(Math.ceil(GUEST_WINDOW_MS / 1000))
        ])
      }, 3_000);
      if (response.ok) {
        const result = (await response.json()).result;
        const count = Array.isArray(result) ? Number(result[0]) || 0 : 0;
        const ttl = Array.isArray(result) ? Number(result[1]) || -1 : -1;
        if (!count) throw new Error('Upstash did not return a guest request count.');
        return { allowed: count <= GUEST_CHAT_LIMIT, count, resetAt: Date.now() + (ttl > 0 ? ttl * 1000 : GUEST_WINDOW_MS) };
      }
    } catch (error) {
      console.warn('Guest Redis rate limit fell back to instance memory:', error.message);
    }
  }

  if (firestoreAdminCredentials()) {
    try { return await reserveFirestoreGuestRequest(key, Date.now()); }
    catch (error) { console.warn('Guest Firestore rate limit fell back to instance memory:', error.message); }
  }

  const now = Date.now();
  const current = guestRequestWindows.get(key);
  const state = !current || current.resetAt <= now ? { count: 0, resetAt: now + GUEST_WINDOW_MS } : current;
  state.count += 1;
  guestRequestWindows.set(key, state);
  if (guestRequestWindows.size > 5_000) {
    for (const [entry, value] of guestRequestWindows) if (value.resetAt <= now) guestRequestWindows.delete(entry);
  }
  return { allowed: state.count <= GUEST_CHAT_LIMIT, count: state.count, resetAt: state.resetAt };
}

const json = (res, status, payload) => res.status(status).json(payload);
const bearer = req => String(req.headers.authorization || '').match(/^Bearer\s+(.+)$/i)?.[1] || '';
const safeError = (res, status, message, extra = {}) => json(res, status, { error: message, ...extra });
const safeProviderFailure = message => /(?:Gemini|Groq|Cerebras|OpenRouter|Mistral|ElevenLabs|provider|HTTP\s*\d{3}|API key|rate.?limit|timeout|timed out|network|fetch failed|overloaded|generation failed)/i.test(String(message || ''))
  ? 'The response could not be completed. Please try again.'
  : String(message || 'The response could not be completed. Please try again.');

function firestoreAdminCredentials() {
  const serviceAccountValue = String(
    process.env.FIREBASE_SERVICE_ACCOUNT ||
    process.env.FIREBASE_ADMIN_KEY ||
    process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON ||
    ''
  ).trim().replace(/^(['"])([\s\S]*)\1$/, '$2');
  let serviceAccount = {};
  if (serviceAccountValue) {
    try { serviceAccount = JSON.parse(serviceAccountValue); }
    catch {
      if (!serviceAccountValue.startsWith('{') && !serviceAccountValue.includes('BEGIN PRIVATE KEY')) {
        try { serviceAccount = JSON.parse(Buffer.from(serviceAccountValue, 'base64').toString('utf8')); }
        catch { /* ignore non-JSON */ }
      }
    }
  }
  const email = String(
    process.env.FIREBASE_ADMIN_CLIENT_EMAIL ||
    process.env.FIREBASE_CLIENT_EMAIL ||
    serviceAccount.client_email ||
    ''
  ).trim().replace(/^(['"])([\s\S]*)\1$/, '$2');
  const rawPrivateKey = String(
    process.env.FIREBASE_ADMIN_PRIVATE_KEY ||
    process.env.FIREBASE_PRIVATE_KEY ||
    serviceAccount.private_key ||
    (serviceAccountValue.includes('BEGIN PRIVATE KEY') ? serviceAccountValue : '')
  ).trim().replace(/^(['"])([\s\S]*)\1$/, '$2');
  const privateKey = rawPrivateKey.replace(/\\n/g, '\n');
  return email && privateKey ? { email, privateKey } : null;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 20_000) {
  const controller = new AbortController();
  const externalSignal = options.signal;
  const abortFromCaller = () => controller.abort(externalSignal?.reason);
  if (externalSignal?.aborted) controller.abort(externalSignal.reason);
  else externalSignal?.addEventListener('abort', abortFromCaller, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try { return await fetch(url, { ...options, signal: controller.signal }); }
  finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', abortFromCaller);
  }
}

async function fetchProviderWithRetry(url, options, timeoutMs = 16_000, maxAttempts = 3) {
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (options.signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
    let response;
    try {
      response = await fetchWithTimeout(url, options, timeoutMs);
    } catch (error) {
      if (options.signal?.aborted) throw error;
      if (attempt === maxAttempts - 1) throw error;
      await new Promise(resolve => setTimeout(resolve, 300 * (attempt + 1)));
      continue;
    }
    const retryable = [408, 425, 429].includes(response.status) || response.status >= 500;
    if (response.ok || !retryable || attempt === maxAttempts - 1) return response;
    const retryAfter = Number(response.headers.get('retry-after'));
    const wait = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 4_000) : 350 * (attempt + 1);
    await new Promise(resolve => setTimeout(resolve, wait));
  }
  throw new Error('Provider request retry limit exceeded.');
}

async function firebaseCertificates(forceRefresh = false) {
  if (!forceRefresh && cachedFirebaseCertificates?.expiresAt > Date.now()) return cachedFirebaseCertificates.certificates;
  const response = await fetchWithTimeout('https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com', {}, 8_000);
  if (!response.ok) throw new Error(`Firebase signing certificates returned HTTP ${response.status}.`);
  const certificates = await response.json();
  const maxAge = Number(response.headers.get('cache-control')?.match(/max-age=(\d+)/i)?.[1]) || 300;
  cachedFirebaseCertificates = { certificates, expiresAt: Date.now() + maxAge * 1000 };
  return certificates;
}

export async function verifyUserClaims(req) {
  const token = bearer(req);
  if (!token) return null;
  const [encodedHeader, encodedPayload, encodedSignature, extra] = token.split('.');
  if (!encodedHeader || !encodedPayload || !encodedSignature || extra !== undefined) return null;

  let header;
  let claims;
  try {
    header = JSON.parse(Buffer.from(encodedHeader, 'base64url').toString('utf8'));
    claims = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!header || typeof header !== 'object' || !claims || typeof claims !== 'object') return null;

  const projectId = process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || 'zulora-al';
  const now = Math.floor(Date.now() / 1000);
  if (
    header.alg !== 'RS256' || typeof header.kid !== 'string' ||
    claims.aud !== projectId || claims.iss !== `https://securetoken.google.com/${projectId}` ||
    typeof claims.sub !== 'string' || claims.sub.length < 1 || claims.sub.length > 128 ||
    !Number.isFinite(claims.exp) || claims.exp <= now ||
    !Number.isFinite(claims.iat) || claims.iat > now + 60 ||
    !Number.isFinite(claims.auth_time) || claims.auth_time > now + 60
  ) return null;

  let certificates = await firebaseCertificates();
  if (!certificates[header.kid]) certificates = await firebaseCertificates(true);
  const certificate = certificates[header.kid];
  if (!certificate) return null;
  const valid = verifySignature(
    'RSA-SHA256',
    Buffer.from(`${encodedHeader}.${encodedPayload}`),
    createPublicKey(certificate),
    Buffer.from(encodedSignature, 'base64url')
  );
  if (!valid) return null;
  return {
    uid: claims.sub,
    email: typeof claims.email === 'string' ? claims.email : '',
    displayName: typeof claims.name === 'string' ? claims.name : ''
  };
}

export async function verifyUser(req) {
  const verified = await verifyUserClaims(req);
  return verified ? verified.uid : null;
}

export const firestoreRoot = () => {
  const projectId = process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || 'zulora-al';
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents`;
};

const firestoreDoc = uid => `${firestoreRoot()}/users/${encodeURIComponent(uid)}`;

function base64Url(value) {
  return Buffer.from(value).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

export async function firestoreAccessToken() {
  if (cachedFirestoreToken?.expiresAt > Date.now() + 60_000) return cachedFirestoreToken.token;
  const credentials = firestoreAdminCredentials();
  if (!credentials) throw new Error('Firestore usage tracking is unavailable.');
  const { email, privateKey } = credentials;
  const now = Math.floor(Date.now() / 1000);
  const claims = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' })) + '.' + base64Url(JSON.stringify({
    iss: email, sub: email, aud: 'https://oauth2.googleapis.com/token',
    scope: 'https://www.googleapis.com/auth/datastore', iat: now, exp: now + 3600
  }));
  const signer = createSign('RSA-SHA256');
  signer.update(claims);
  const assertion = `${claims}.${signer.sign(privateKey, 'base64url')}`;
  const response = await fetchWithTimeout('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion })
  }, 8_000);
  if (!response.ok) throw new Error('Could not authorize the Firestore usage service.');
  const data = await response.json();
  if (!data.access_token) throw new Error('Google did not return a Firestore access token.');
  cachedFirestoreToken = { token: data.access_token, expiresAt: Date.now() + (Number(data.expires_in) || 3600) * 1000 };
  return cachedFirestoreToken.token;
}

function readValue(value) {
  if (!value) return null;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return Number(value.doubleValue);
  if ('booleanValue' in value) return value.booleanValue;
  if ('stringValue' in value) return value.stringValue;
  if ('arrayValue' in value) return (value.arrayValue.values || []).map(readValue);
  if ('mapValue' in value) return Object.fromEntries(Object.entries(value.mapValue.fields || {}).map(([key, field]) => [key, readValue(field)]));
  return null;
}

function readProfile(document) {
  return Object.fromEntries(Object.entries(document?.fields || {}).map(([key, value]) => [key, readValue(value)]));
}

function toFirestoreValue(value) {
  if (typeof value === 'number') return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'string') return { stringValue: value };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(toFirestoreValue) } };
  if (value && typeof value === 'object') return { mapValue: { fields: Object.fromEntries(Object.entries(value).map(([key, child]) => [key, toFirestoreValue(child)])) } };
  return { nullValue: null };
}

async function readUsageProfile(uid, token, transaction) {
  const suffix = transaction ? `?transaction=${encodeURIComponent(transaction)}` : '';
  const response = await fetchWithTimeout(`${firestoreDoc(uid)}${suffix}`, { headers: { Authorization: `Bearer ${token}` } }, 8_000);
  if (response.status === 404) return { error: 'User profile was not found. Sign in again to initialize your account.' };
  if (!response.ok) throw new Error('Could not read usage limits from Firestore.');
  return { profile: readProfile(await response.json()) };
}

async function readPlan(uid) {
  const adminToken = await firestoreAccessToken();
  const { profile, error } = await readUsageProfile(uid, adminToken);
  if (error) return { allowed: false, error };
  const values = [profile.planTier, profile.tier].map(value => String(value || '').toLowerCase().replace(/[ _-]/g, ''));
  const planTier = values.some(value => value.includes('ultra')) ? 'ultra' : values.some(value => value.includes('pro')) ? 'pro' : 'free';
  return { planTier };
}

function tokenUsageState(profile, now = Date.now()) {
  const usage = { ...(profile.usage || {}) };
  const rawTiers = [profile.planTier, profile.tier].map(value => String(value || '').toLowerCase().replace(/[ _-]/g, ''));
  const tier = rawTiers.some(value => value.includes('ultra')) ? 'ultra' : rawTiers.some(value => value.includes('pro')) ? 'pro' : 'free';
  const tokenEvents = (Array.isArray(usage.tokenEvents) ? usage.tokenEvents : [])
    .map((event, index) => ({
      id: String(event?.id || `${Number(event?.timestamp) || 0}:${index}`),
      timestamp: Number(event?.timestamp),
      tokens: Math.max(0, Math.ceil(Number(event?.tokens) || 0))
    }))
    .filter(event => Number.isFinite(event.timestamp) && event.timestamp <= now && event.timestamp > now - TOKEN_WINDOW_MS)
    .sort((left, right) => left.timestamp - right.timestamp);
  if (!tokenEvents.length) {
    const legacyStart = Number(usage.tokenWindowStart) || 0;
    const legacyTokens = Math.max(0, Number(usage.tokenUsed) || 0);
    if (legacyTokens && legacyStart <= now && legacyStart > now - TOKEN_WINDOW_MS) {
      tokenEvents.push({ id: `legacy:${legacyStart}`, timestamp: legacyStart, tokens: legacyTokens });
    }
  }
  const current = tokenEvents.reduce((total, event) => total + event.tokens, 0);
  const windowStart = tokenEvents[0]?.timestamp || now;
  const tokenResetAt = tokenEvents.length ? windowStart + TOKEN_WINDOW_MS : now;
  const chatRequestTimes = (Array.isArray(usage.chatRequestTimes) ? usage.chatRequestTimes : [])
    .map(Number).filter(timestamp => Number.isFinite(timestamp) && timestamp <= now && timestamp > now - CHAT_WINDOW_MS).sort((left, right) => left - right);
  const chatResetAt = chatRequestTimes.length ? chatRequestTimes[0] + CHAT_WINDOW_MS : now;
  const limit = TOKEN_LIMITS[tier];
  const chatLimit = getChatRequestLimit(tier);
  return {
    usage: { ...usage, tokenEvents, tokenUsed: current, tokenWindowStart: windowStart, chatRequestTimes },
    tier, current, limit, windowStart, resetAt: tokenResetAt,
    chatRequestTimes, chatResetAt, chatLimit, chatRemaining: Math.max(0, chatLimit - chatRequestTimes.length),
    allowed: current < limit
  };
}

async function readTokenUsageState(uid) {
  const token = await firestoreAccessToken();
  const { profile, error } = await readUsageProfile(uid, token);
  if (error) {
    // Gracefully return initialized free-tier state when a user's profile doc has not been created yet
    return tokenUsageState({ usage: {}, planTier: 'free' });
  }
  return tokenUsageState(profile);
}

async function incrementTokenUsage(uid, estimatedTokens = 1000, allowOverage = false, reservationId = null) {
  const adminToken = await firestoreAccessToken();
  const charge = Math.max(1, Math.min(40_000, Math.ceil(Number(estimatedTokens) || 1000)));
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const begin = await fetchWithTimeout(`${firestoreRoot()}:beginTransaction`, {
      method: 'POST', headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ options: { readWrite: {} } })
    }, 8_000);
    if (!begin.ok) throw new Error('Could not start Firestore token usage transaction.');
    const transaction = (await begin.json()).transaction;
    const { profile, error } = await readUsageProfile(uid, adminToken, transaction);
    if (error) {
      await fetchWithTimeout(`${firestoreRoot()}:rollback`, {
        method: 'POST', headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ transaction })
      }, 4_000).catch(() => {});
      return { allowed: true, reservationId: null, fallback: true };
    }
    const state = tokenUsageState(profile);
    const tokenEvents = [...state.usage.tokenEvents];
    const reservationIndex = reservationId ? tokenEvents.findIndex(event => event.id === reservationId) : -1;
    if (reservationIndex >= 0) tokenEvents[reservationIndex] = { ...tokenEvents[reservationIndex], tokens: charge };
    else tokenEvents.push({ id: `${uid}:${Date.now()}:${Math.random().toString(36).slice(2, 10)}`, timestamp: Date.now(), tokens: charge });
    const activeTokenEvents = tokenEvents.filter(event => event.timestamp > Date.now() - TOKEN_WINDOW_MS).sort((left, right) => left.timestamp - right.timestamp);
    const nextTokenCount = activeTokenEvents.reduce((total, event) => total + event.tokens, 0);
    if (!state.allowed && !allowOverage && reservationIndex < 0) return { allowed: false, usedPercent: 100, resetAt: state.resetAt, planTier: state.tier };
    const usage = { ...state.usage, tokenEvents: activeTokenEvents, tokenUsed: nextTokenCount, tokenWindowStart: activeTokenEvents[0]?.timestamp || Date.now() };
    const write = {
      update: { name: firestoreDoc(uid), fields: { usage: toFirestoreValue(usage) } },
      updateMask: { fieldPaths: ['usage'] }
    };
    const commit = await fetchWithTimeout(`${firestoreRoot()}:commit`, {
      method: 'POST', headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ transaction, writes: [write] })
    }, 8_000);
    if (commit.ok) return {
      allowed: true,
      usedTokens: nextTokenCount,
      processedTokens: charge,
      tokenLimit: state.limit,
      usedPercent: Math.max(0, Math.min(100, Math.floor((nextTokenCount / state.limit) * 100))),
      resetAt: activeTokenEvents.length ? new Date(activeTokenEvents[0].timestamp + TOKEN_WINDOW_MS).toISOString() : new Date(Date.now()).toISOString(),
      chatCount: state.chatRequestTimes.length,
      chatLimit: state.chatLimit,
      chatRemaining: state.chatRemaining,
      chatResetAt: state.chatResetAt ? new Date(state.chatResetAt).toISOString() : null,
      planTier: state.tier
    };
    const details = await commit.text();
    if (attempt < 2 && (commit.status === 409 || details.includes('ABORTED'))) continue;
    throw new Error('Firestore rejected the token usage update.');
  }
  throw new Error('Firestore token usage update could not be committed.');
}

export async function reserveVoiceUsage(uid, characterCount, requestId = '', requestFingerprint = '') {
  const adminToken = await firestoreAccessToken();
  const charge = Math.max(1, Math.min(5_000, Math.ceil(Number(characterCount) || 0)));
  const voiceLimits = { free: 60_000, pro: 120_000, ultra: 300_000 };
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const now = Date.now();
    const begin = await fetchWithTimeout(`${firestoreRoot()}:beginTransaction`, {
      method: 'POST', headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ options: { readWrite: {} } })
    }, 8_000);
    if (!begin.ok) throw new Error('Could not start the voice usage transaction.');
    const transaction = (await begin.json()).transaction;
    const { profile, error } = await readUsageProfile(uid, adminToken, transaction);
    if (error) {
      await fetchWithTimeout(`${firestoreRoot()}:rollback`, {
        method: 'POST', headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ transaction })
      }, 4_000).catch(() => {});
      return { allowed: true, reservationId: null, fallback: true };
    }
    const state = tokenUsageState(profile, now);
    const events = (Array.isArray(state.usage.voiceEvents) ? state.usage.voiceEvents : [])
      .filter(event => Number(event.timestamp) > now - CHAT_WINDOW_MS && Number(event.timestamp) <= now)
      .map(event => ({ timestamp: Number(event.timestamp), characters: Math.max(0, Number(event.characters) || 0), ...(event.requestId ? { requestId: String(event.requestId), requestFingerprint: String(event.requestFingerprint || '') } : {}) }));
    const used = events.reduce((total, event) => total + event.characters, 0);
    const limit = voiceLimits[state.tier];
    const priorRequest = requestId ? events.find(event => event.requestId === requestId) : null;
    if (priorRequest) {
      await fetchWithTimeout(`${firestoreRoot()}:rollback`, {
        method: 'POST', headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ transaction })
      }, 8_000).catch(() => {});
      if (priorRequest.requestFingerprint !== requestFingerprint) return { allowed: false, remainingCharacters: Math.max(0, limit - used) };
      return { allowed: true, duplicate: true, remainingCharacters: Math.max(0, limit - used) };
    }
    if (used + charge > limit) {
      await fetchWithTimeout(`${firestoreRoot()}:rollback`, {
        method: 'POST', headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ transaction })
      }, 8_000).catch(() => {});
      return { allowed: false, remainingCharacters: Math.max(0, limit - used), resetAt: events.length ? new Date(events[0].timestamp + CHAT_WINDOW_MS).toISOString() : new Date(now).toISOString() };
    }
    const nextEvents = [...events, { timestamp: now, characters: charge, ...(requestId ? { requestId, requestFingerprint } : {}) }];
    const usage = { ...state.usage, voiceEvents: nextEvents };
    const write = {
      update: { name: firestoreDoc(uid), fields: { usage: toFirestoreValue(usage) } },
      updateMask: { fieldPaths: ['usage'] }
    };
    const commit = await fetchWithTimeout(`${firestoreRoot()}:commit`, {
      method: 'POST', headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ transaction, writes: [write] })
    }, 8_000);
    if (commit.ok) return { allowed: true, remainingCharacters: limit - used - charge };
    const details = await commit.text();
    if (attempt < 2 && (commit.status === 409 || details.includes('ABORTED'))) continue;
    throw new Error('Firestore rejected the voice usage update.');
  }
  throw new Error('Firestore voice usage update could not be committed.');
}

async function registerPromptAttempt(uid, estimatedTokens = 9_000, allowOverage = false, now = Date.now()) {
  const adminToken = await firestoreAccessToken();
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const begin = await fetchWithTimeout(`${firestoreRoot()}:beginTransaction`, {
      method: 'POST', headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ options: { readWrite: {} } })
    }, 8_000);
    if (!begin.ok) throw new Error('Could not start the Firestore rate-limit transaction.');
    const transaction = (await begin.json()).transaction;
    const { profile, error } = await readUsageProfile(uid, adminToken, transaction);
    if (error) {
      await fetchWithTimeout(`${firestoreRoot()}:rollback`, {
        method: 'POST', headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ transaction })
      }, 4_000).catch(() => {});
      return { allowed: true, reservationId: null, fallback: true };
    }
    const state = tokenUsageState(profile, now);
    if (state.chatRequestTimes.length >= state.chatLimit) {
      await fetchWithTimeout(`${firestoreRoot()}:rollback`, {
        method: 'POST', headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ transaction })
      }, 8_000).catch(() => {});
      return { allowed: false, requestLimit: true, chatRemaining: 0, chatCount: state.chatRequestTimes.length, chatLimit: state.chatLimit, chatResetAt: new Date(state.chatResetAt).toISOString() };
    }
    const reservationTokens = Math.max(1, Math.min(40_000, Math.ceil(Number(estimatedTokens) || 9_000)));
    if (state.current + reservationTokens > state.limit && !allowOverage) {
      await fetchWithTimeout(`${firestoreRoot()}:rollback`, {
        method: 'POST', headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ transaction })
      }, 8_000).catch(() => {});
      return { allowed: false, tokenLimit: true, usedPercent: 100, resetAt: new Date(state.resetAt).toISOString(), planTier: state.tier };
    }
    const reservationId = `${uid}:${now}:${Math.random().toString(36).slice(2, 10)}`;
    const chatRequestTimes = [...state.chatRequestTimes, now];
    const tokenEvents = [...state.usage.tokenEvents, { id: reservationId, timestamp: now, tokens: reservationTokens }];
    const tokenCount = tokenEvents.reduce((total, event) => total + event.tokens, 0);
    const usage = {
      ...state.usage,
      chatRequestTimes,
      chatCount: chatRequestTimes.length,
      chatWindowStart: chatRequestTimes[0] || now,
      chatResetAt: chatRequestTimes[0] + CHAT_WINDOW_MS,
      tokenEvents,
      tokenUsed: tokenCount,
      tokenWindowStart: tokenEvents[0]?.timestamp || now
    };
    const write = {
      update: { name: firestoreDoc(uid), fields: { usage: toFirestoreValue(usage) } },
      updateMask: { fieldPaths: ['usage'] }
    };
    const commit = await fetchWithTimeout(`${firestoreRoot()}:commit`, {
      method: 'POST', headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ transaction, writes: [write] })
    }, 8_000);
    if (commit.ok) return {
      allowed: true, reservationId, chatCount: chatRequestTimes.length,
      chatLimit: state.chatLimit, chatRemaining: Math.max(0, state.chatLimit - chatRequestTimes.length),
      chatResetAt: new Date(chatRequestTimes[0] + CHAT_WINDOW_MS).toISOString(),
      usedTokens: tokenCount, tokenLimit: state.limit,
      resetAt: new Date(tokenEvents[0]?.timestamp + TOKEN_WINDOW_MS).toISOString(),
      planTier: state.tier
    };
    const details = await commit.text();
    if (attempt < 2 && (commit.status === 409 || details.includes('ABORTED'))) continue;
    throw new Error('Firestore rejected the rolling chat usage update.');
  }
  throw new Error('Firestore rolling chat usage update could not be committed.');
}

export async function verifyRequestUser(req) { return verifyUser(req); }

export async function recordUtrAndActivate(uid, utr, meta = {}) {
  const cleanUid = String(uid || '').trim();
  const cleanUtr = String(utr || '').trim();
  if (!cleanUid) {
    const err = new Error('Sign in before submitting your payment UTR.');
    err.status = 401;
    throw err;
  }
  if (!/^\d{12}$/.test(cleanUtr)) {
    const err = new Error('Enter a valid 12-digit UTR / transaction ID.');
    err.status = 400;
    throw err;
  }
  const now = Date.now();
  const requestedPlan = String(meta?.plan || 'pro').toLowerCase().includes('ultra') ? 'ultra' : 'pro';
  const planLabel = requestedPlan === 'ultra' ? 'Ultra Pro Max' : 'Pro';
  const amount = Number(meta?.amount) || (requestedPlan === 'ultra' ? 599 : 299);
  const mobileNumber = String(meta?.mobileNumber || '').trim();
  let email = String(meta?.email || '').trim();

  // Path 1: Use Admin SDK directly when available (most reliable, writes both collections)
  const adminDb = getAdminFirestoreSafe();
  if (adminDb) {
    const userSnap = await adminDb.collection('users').doc(cleanUid).get().catch(() => null);
    if (userSnap?.exists) {
      const profile = userSnap.data() || {};
      if (!email && profile.email) email = String(profile.email);
      const existingTier = [profile.planTier, profile.tier].map(value => String(value || '').toLowerCase().replace(/[ _-]/g, ''));
      if (existingTier.some(value => value.includes('ultra'))) {
        const activePlan = new Error('Your Ultra Pro Max plan is already active.');
        activePlan.status = 409;
        throw activePlan;
      }
    }
    const existingLog = await adminDb.collection('payments').doc('utr_logs').collection('entries').doc(cleanUtr).get().catch(() => null);
    const existingReq = await adminDb.collection('utr_requests').doc(cleanUtr).get().catch(() => null);
    if (existingLog?.exists || existingReq?.exists) {
      const duplicate = new Error('This 12-digit UTR has already been submitted.');
      duplicate.status = 409;
      throw duplicate;
    }
    const record = {
      uid: cleanUid,
      userId: cleanUid,
      utr: cleanUtr,
      plan: planLabel,
      planTier: requestedPlan,
      amount,
      email,
      mobileNumber,
      status: 'pending',
      createdAt: now,
      submittedAt: now,
      verificationMethod: 'upi-utr-submission'
    };
    const batch = adminDb.batch();
    batch.set(adminDb.collection('payments').doc('utr_logs'), { collection: 'utr_logs', updatedAt: now }, { merge: true });
    batch.set(adminDb.collection('payments').doc('utr_logs').collection('entries').doc(cleanUtr), record);
    batch.set(adminDb.collection('utr_requests').doc(cleanUtr), record);
    await batch.commit();
    return { activated: false, pending: true, plan: planLabel, planTier: requestedPlan, utr: cleanUtr, submittedAt: now };
  }

  // Path 2: Firestore REST API with explicit diagnostics
  let adminToken;
  try {
    adminToken = await firestoreAccessToken();
  } catch (authErr) {
    const cfgErr = new Error('Payment verification server is missing database credentials. Please contact support with your 12-digit UTR on WhatsApp (+91 6395211325).');
    cfgErr.status = 503;
    cfgErr.cause = authErr;
    throw cfgErr;
  }

  const profileRes = await readUsageProfile(cleanUid, adminToken).catch(() => ({ profile: null, error: null }));
  const profile = profileRes?.profile;
  if (profile) {
    if (!email && profile.email) email = String(profile.email);
    const existingTier = [profile.planTier, profile.tier].map(value => String(value || '').toLowerCase().replace(/[ _-]/g, ''));
    if (existingTier.some(value => value.includes('ultra'))) {
      const activePlan = new Error('Your Ultra Pro Max plan is already active.');
      activePlan.status = 409;
      throw activePlan;
    }
  }

  const paymentDoc = `${firestoreRoot()}/payments/utr_logs/entries/${encodeURIComponent(cleanUtr)}`;
  const utrRequestDoc = `${firestoreRoot()}/utr_requests/${encodeURIComponent(cleanUtr)}`;
  const paymentParent = `${firestoreRoot()}/payments/utr_logs`;
  const docFields = {
    uid: { stringValue: cleanUid },
    userId: { stringValue: cleanUid },
    utr: { stringValue: cleanUtr },
    plan: { stringValue: planLabel },
    planTier: { stringValue: requestedPlan },
    amount: { integerValue: String(amount) },
    email: { stringValue: email },
    mobileNumber: { stringValue: mobileNumber },
    status: { stringValue: 'pending' },
    createdAt: { integerValue: String(now) },
    submittedAt: { integerValue: String(now) },
    verificationMethod: { stringValue: 'upi-utr-submission' }
  };
  const writes = [
    {
      update: { name: paymentParent, fields: { collection: { stringValue: 'utr_logs' }, updatedAt: { integerValue: String(now) } } },
      updateMask: { fieldPaths: ['collection', 'updatedAt'] }
    },
    {
      update: { name: paymentDoc, fields: docFields },
      currentDocument: { exists: false }
    },
    {
      update: { name: utrRequestDoc, fields: docFields },
      currentDocument: { exists: false }
    }
  ];
  const commit = await fetchWithTimeout(`${firestoreRoot()}:commit`, {
    method: 'POST', headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ writes })
  }, 12_000);
  if (!commit.ok) {
    const details = await commit.text().catch(() => '');
    if (commit.status === 409 || details.includes('ALREADY_EXISTS') || details.includes('FAILED_PRECONDITION')) {
      const duplicate = new Error('This 12-digit UTR has already been submitted.');
      duplicate.status = 409;
      throw duplicate;
    }
    const dbErr = new Error(`Could not save UTR request (HTTP ${commit.status}). Please retry or send your UTR on WhatsApp (+91 6395211325).`);
    dbErr.status = commit.status >= 400 && commit.status < 600 ? commit.status : 503;
    throw dbErr;
  }
  return { activated: false, pending: true, plan: planLabel, planTier: requestedPlan, utr: cleanUtr, submittedAt: now };
}

export async function getTokenUsageStatus(uid) {
  const state = await readTokenUsageState(uid);
  return {
    usedPercent: Math.max(0, Math.min(100, Math.floor((state.current / state.limit) * 100))),
    usedTokens: state.current,
    tokenLimit: state.limit,
    resetAt: new Date(state.resetAt).toISOString(),
    blocked: !state.allowed,
    chatCount: state.chatRequestTimes.length,
    chatLimit: state.chatLimit,
    chatRemaining: state.chatRemaining,
    chatResetAt: state.chatRequestTimes.length ? new Date(state.chatResetAt).toISOString() : null,
    tier: state.tier
  };
}

const parseRetryAfter = response => {
  const seconds = Number(response.headers.get('retry-after'));
  return Number.isFinite(seconds) ? seconds * 1000 : 0;
};

function attachmentParts(attachments = []) {
  return attachments.map(toGeminiInlineData).filter(Boolean);
}

function plainMessages(messages, systemPrompt, highBudget = false) {
  const recent = (Array.isArray(messages) ? messages : []).slice(highBudget ? -12 : -8);
  let remainingChars = highBudget ? 32_000 : 8_000;
  const bounded = [];
  for (let index = recent.length - 1; index >= 0 && remainingChars > 0; index -= 1) {
    const item = recent[index];
    const isLatestTurn = index === recent.length - 1;
    let raw = String(item?.content || '');
    if (!isLatestTurn && raw.length > 2400) {
      raw = raw.replace(/```[^\r\n]*\r?\n[\s\S]{1200,}?```/g, '```code\n[Earlier code block omitted to avoid token bloat]\n```').slice(-3000);
    }
    const content = raw.slice(-remainingChars);
    if (!content) continue;
    bounded.unshift({ role: item.role === 'assistant' ? 'assistant' : 'user', content });
    remainingChars -= content.length;
  }
  return [
    { role: 'system', content: String(systemPrompt || '').slice(0, 14_000) },
    ...bounded
  ];
}

const activeWorkspaceSystemContext = () => '';

async function readProviderEventStream(
  response,
  readToken,
  onToken,
  streamState,
  onUsage = undefined,
  onGrounding = undefined,
  onFinishReason = undefined,
  timeouts = {}
) {
  if (!response.body) throw new Error('The model returned no response stream.');
  const firstTokenTimeoutMs = Number(timeouts.firstTokenTimeoutMs) || 18_000;
  const chunkTimeoutMs = Number(timeouts.chunkTimeoutMs) || 35_000;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let output = '';
  let activitySeen = false;
  const consume = frame => {
    const data = frame.split(/\r?\n/).filter(line => line.startsWith('data:'))
      .map(line => line.slice(5).trim()).join('\n');
    if (!data || data === '[DONE]') return;
    let event;
    try {
      event = JSON.parse(data);
    } catch {
      return; // Skip malformed or partial SSE line without killing the stream
    }
    activitySeen = true;
    if (event.usageMetadata || event.usage) onUsage?.(event.usageMetadata || event.usage);
    const candidate = event.candidates?.[0];
    if (candidate?.groundingMetadata) onGrounding?.(candidate.groundingMetadata);
    const finishReason = candidate?.finishReason || event.choices?.[0]?.finish_reason;
    if (finishReason) onFinishReason?.(finishReason);
    const token = readToken(event);
    if (typeof token === 'string' && token) {
      output += token;
      streamState.sent = true;
      onToken(token);
    }
    if (event.error?.message) throw new Error(event.error.message);
  };
  const readChunk = async () => {
    let timer;
    try {
      return await Promise.race([
        reader.read(),
        new Promise((_, reject) => {
          const timeoutMs = (streamState.sent || activitySeen) ? chunkTimeoutMs : firstTokenTimeoutMs;
          timer = setTimeout(() => reject(new Error('The model stream timed out waiting for response data.')), timeoutMs);
        })
      ]);
    } catch (error) {
      try { await reader.cancel(error); } catch { /* The provider may already have closed the stream. */ }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  };
  try {
    while (true) {
      const { value, done } = await readChunk();
      buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() || '';
      frames.forEach(consume);
      if (done) break;
    }
    if (buffer.trim()) consume(buffer);
  } finally {
    reader.releaseLock();
  }
  return output;
}

async function tryOpenAiProvider(provider, messages, options = {}) {
  const configs = {
    groq: {
      url: 'https://api.groq.com/openai/v1/chat/completions',
      models: [...new Set([options.model || 'llama-3.3-70b-versatile', 'qwen/qwen3-32b', 'openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'llama-3.1-8b-instant'])],
      label: 'Groq LPU',
      extraHeaders: {}
    },
    openrouter: {
      url: 'https://openrouter.ai/api/v1/chat/completions',
      models: [
        options.model || 'openrouter/auto',
        'openrouter/auto',
        'meta-llama/llama-3.3-70b-instruct:free',
        'google/gemini-2.0-flash-exp:free',
        'mistralai/mistral-small-3.1-24b-instruct:free',
        'deepseek/deepseek-chat-v3-0324:free',
        'meta-llama/llama-3.3-70b-instruct',
        'qwen/qwen-2.5-72b-instruct',
        'google/gemini-2.0-flash-001'
      ].filter((m, idx, arr) => arr.indexOf(m) === idx),
      label: 'OpenRouter',
      extraHeaders: { 'HTTP-Referer': 'https://zulora.in', 'X-Title': 'Zulora AI' }
    }
  };
  const config = configs[provider];
  if (!config) return null;
  const keys = apiKeyPool.candidates(provider, { includeCooling: Boolean(options.includeCoolingKeys) });
  const firstTokenTimeoutMs = options.timeoutMs || (options.coding ? 18_000 : 12_000);
  const requestedTokens = Number(options.maxTokens) || (options.coding ? 32_768 : 16_384);

  for (const modelName of config.models.slice(0, 5)) {
    const modelMaxTokens = modelName.includes('8b-instant') ? Math.min(requestedTokens, 8_192) : Math.min(requestedTokens, 32_768);
    const supportsGroqReasoning = provider === 'groq' && /(?:qwen|gpt-oss)/i.test(modelName);
    for (const { key, index } of keys) {
      let text = '';
      try {
        const headers = { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...config.extraHeaders };
        const requestBody = {
          model: modelName,
          messages,
          temperature: options.reasoning ? 0.6 : 0.7,
          ...(options.stream ? { stream: true, ...(provider === 'groq' || provider === 'openrouter' ? { stream_options: { include_usage: true } } : {}) } : {}),
          ...(options.reasoning && supportsGroqReasoning
            ? { max_completion_tokens: Math.min(requestedTokens, 16_384), reasoning_effort: 'high', reasoning_format: 'hidden' }
            : { max_tokens: modelMaxTokens })
        };
        const response = await fetchProviderWithRetry(config.url, {
          method: 'POST', headers, signal: options.signal,
          body: JSON.stringify(requestBody)
        }, options.stream ? firstTokenTimeoutMs : 22_000, 1);
        if (response.ok) {
          options.onProvider?.(config.label, modelName);
          let tokenUsage;
          if (options.stream) {
            text = await readProviderEventStream(
              response,
              event => event.choices?.[0]?.delta?.content,
              options.onToken,
              options.streamState,
              usage => { tokenUsage = normalizeTokenUsage(usage); },
              undefined,
              undefined,
              { firstTokenTimeoutMs, chunkTimeoutMs: 35_000 }
            );
          } else {
            const data = await response.json();
            text = data.choices?.[0]?.message?.content;
            tokenUsage = normalizeTokenUsage(data.usage);
          }
          if (typeof text === 'string' && (text.trim() || (options.stream && options.streamState?.sent))) {
            apiKeyPool.succeeded(provider, index);
            const inChars = messages.reduce((sum, m) => sum + String(m?.content || '').length, 0);
            return {
              text: text.trim(),
              tokenUsage: normalizeTokenUsage(tokenUsage, inChars, text.trim().length),
              provider: config.label,
              model: modelName
            };
          }
        }
        const errSnippet = await response.text().catch(() => '');
        console.warn(`${config.label} (${modelName}) HTTP ${response.status}: ${errSnippet.slice(0, 140)}`);
        if (response.status === 400 || response.status === 402 || response.status === 404) {
          // Model/credit mismatch for this model ID; advance to next model without poisoning healthy key
          apiKeyPool.advance(provider, index);
          break;
        }
        if (response.status === 401 || response.status === 429 || response.status >= 500) {
          apiKeyPool.failed(provider, index, parseRetryAfter(response));
        } else {
          apiKeyPool.advance(provider, index);
        }
      } catch (error) {
        if (options.signal?.aborted) throw error;
        console.warn(`${config.label} (${modelName}) error:`, error.message);
        apiKeyPool.failed(provider, index);
        if (options.stream && options.streamState?.sent && typeof text === 'string' && text.trim().length > 80) {
          const inChars = messages.reduce((sum, m) => sum + String(m?.content || '').length, 0);
          return {
            text: text.trim(),
            tokenUsage: normalizeTokenUsage(tokenUsage, inChars, text.trim().length),
            provider: config.label,
            model: modelName
          };
        }
      }
    }
  }
  return null;
}

async function tryGemini(messages, options = {}) {
  const parts = attachmentParts(options.attachments);
  const systemPrompt = messages.find(message => message.role === 'system')?.content || '';
  const nonSystemMessages = messages.filter(message => message.role !== 'system');
  const baseContents = nonSystemMessages.map((message, idx) => ({
    role: message.role === 'assistant' ? 'model' : 'user',
    parts: [
      { text: message.content },
      ...(message.role === 'user' && parts.length && idx === nonSystemMessages.length - 1
        ? parts.map(part => ({ inlineData: { mimeType: part.mimeType, data: part.data } }))
        : [])
    ]
  }));
  if (!baseContents.length) baseContents.push({ role: 'user', parts: [{ text: 'Hello' }] });
  const taskAffinityIndex = options.preferredStartIndex !== undefined
    ? options.preferredStartIndex
    : apiKeyPool.allocateTaskSlot('gemini', { includeCooling: Boolean(options.includeCoolingKeys) });
  const keys = apiKeyPool.candidates('gemini', {
    preferBest: Boolean(options.preferBestKey),
    includeCooling: Boolean(options.includeCoolingKeys),
    preferredStartIndex: taskAffinityIndex >= 0 ? taskAffinityIndex : undefined,
    pinnedAccount: options.pinnedAccount,
    pinnedKeyIndex: options.pinnedKeyIndex,
    strictAccount: Boolean(options.strictAccount),
    allowMultiAccountFailover: Boolean(options.allowMultiAccountFailover)
  }).slice(0, options.strictAccount && !options.allowMultiAccountFailover ? 7 : 12);
  const model = options.model || GEMINI_FLASH_MODEL_ID;
  const isHeavy = parts.length > 0 || options.coding || options.flagship || model === 'gemini-4-hydrogen' || model === 'gemini-helium' || model === 'gemini-3.8-flash' || (Number(options.maxTokens) || 0) >= 20_000;
  const firstTokenTimeoutMs = options.timeoutMs || ((model === 'gemini-4-hydrogen' || model === 'gemini-helium') ? 55_000 : isHeavy ? 36_000 : 10_000);
  const maxOutputTokens = options.maxTokens || (isHeavy ? CODE_GENERATION_MAX_TOKENS : 16_384);

  const streamTimeoutMs = isHeavy ? 48_000 : 30_000;
  let sawModelNotFound = false;
  let partialTextCarried = '';
  let carriedUsage = null;
  let lastSuccessfulIndex = 0;
  const extractGeminiPartText = partsList => {
    const arr = Array.isArray(partsList) ? partsList : [];
    return arr.filter(part => !part?.thought && typeof part?.text === 'string').map(part => part.text).join('');
  };
  for (let candidatePos = 0; candidatePos < keys.length; candidatePos += 1) {
    const { key, index } = keys[candidatePos];
    const startedAt = Date.now();
    let totalAccumulatedText = partialTextCarried;
    let attemptVisibleText = '';
    let attemptUsageSnapshot = null;
    const isKeyResume = Boolean(partialTextCarried.length > 0);
    const turnStreamState = options.streamState || { sent: false };
    try {
      // Silent automatic multi-key rotation without noisy key-switching progress logs
      const endpoint = options.stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
      const invokeGeminiTurn = async (turnContents, isContinuation = false) => {
        const localStreamState = { sent: false };
        const useSearchTool = Boolean(options.enableWebSearch && !parts.length && !isContinuation);
        const buildPayload = (includeSearch, includeTemp) => ({
          contents: turnContents,
          ...(systemPrompt ? { system_instruction: { parts: [{ text: systemPrompt }] } } : {}),
          ...(includeSearch ? { tools: [{ google_search: {} }] } : {}),
          generationConfig: {
            ...(includeTemp ? { temperature: 0.7 } : {}),
            maxOutputTokens
          }
        });
        let response = await fetchProviderWithRetry(`https://generativelanguage.googleapis.com/v1beta/models/${model}:${endpoint}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, signal: options.signal,
          body: JSON.stringify(buildPayload(useSearchTool, true))
        }, options.stream ? firstTokenTimeoutMs : 42_000, 1);
        // Retry same key & model cleanly on 400 (unsupported optional field/tool) or transient 503
        if (response.status === 400) {
          response = await fetchProviderWithRetry(`https://generativelanguage.googleapis.com/v1beta/models/${model}:${endpoint}`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, signal: options.signal,
            body: JSON.stringify(buildPayload(false, false))
          }, options.stream ? firstTokenTimeoutMs : 42_000, 1);
        } else if (response.status === 503 && !options.signal?.aborted) {
          await new Promise(resolve => setTimeout(resolve, 550));
          response = await fetchProviderWithRetry(`https://generativelanguage.googleapis.com/v1beta/models/${model}:${endpoint}`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, signal: options.signal,
            body: JSON.stringify(buildPayload(useSearchTool, true))
          }, options.stream ? firstTokenTimeoutMs : 42_000, 1);
        }
        return { response, localStreamState };
      };

      const initialContents = isKeyResume
        ? [
            ...baseContents,
            { role: 'model', parts: [{ text: partialTextCarried }] },
            { role: 'user', parts: [{ text: `Continue seamlessly from the exact cut-off point below without repeating any earlier text until completely finished:\n...${partialTextCarried.slice(-3_500)}` }] }
          ]
        : baseContents;

      const { response } = await invokeGeminiTurn(initialContents, isKeyResume);
      if (response.ok) {
        options.onProvider?.('Zulora AI', brandModelName(model));
        let data;
        let text = '';
        let finishReason = '';
        if (options.stream) {
          let usageMetadata = null;
          let groundingMetadata;
          text = await readProviderEventStream(
            response,
            event => extractGeminiPartText(event.candidates?.[0]?.content?.parts),
            token => {
              attemptVisibleText += token;
              totalAccumulatedText += token;
              partialTextCarried = totalAccumulatedText;
              lastSuccessfulIndex = index;
              turnStreamState.sent = true;
              options.onToken?.(token);
            },
            { sent: false },
            usage => {
              usageMetadata = mergeGeminiUsage(usageMetadata, usage);
              attemptUsageSnapshot = usageMetadata;
            },
            value => { groundingMetadata = value; },
            reason => { finishReason = reason; },
            { firstTokenTimeoutMs, chunkTimeoutMs: streamTimeoutMs }
          );
          data = { usageMetadata, candidates: [{ groundingMetadata, finishReason }] };
          if (!attemptVisibleText && text) {
            attemptVisibleText = text;
            totalAccumulatedText = isKeyResume ? `${partialTextCarried}${text}` : text;
          }
        } else {
          data = await response.json();
          text = extractGeminiPartText(data.candidates?.[0]?.content?.parts).trim();
          attemptVisibleText = text;
          attemptUsageSnapshot = data.usageMetadata || null;
          finishReason = data.candidates?.[0]?.finishReason || '';
          totalAccumulatedText = isKeyResume ? `${partialTextCarried}${text}` : text;
          lastSuccessfulIndex = index;
        }

        if (!attemptVisibleText.trim() && !isKeyResume) {
          console.warn(`Google Gemini (${model}) returned empty output text on Key #${index + 1}; rotating to next key.`);
          apiKeyPool.failed('gemini', index);
          continue;
        }

        partialTextCarried = totalAccumulatedText || partialTextCarried;
        let latestUsage = sumGeminiUsage(carriedUsage, data.usageMetadata) || data.usageMetadata || carriedUsage;
        carriedUsage = latestUsage;
        const grounding = data.candidates?.[0]?.groundingMetadata || {};
        const chunks = grounding.groundingChunks || [];
        const sources = chunks.map(chunk => chunk.web && ({ title: chunk.web.title || chunk.web.uri, url: chunk.web.uri })).filter(Boolean);

        // Auto-continue seamlessly up to 3 times if long generation (websites/3D games/animations/research) hits MAX_TOKENS
        let contAttempt = 0;
        while (finishReason === 'MAX_TOKENS' && isHeavy && totalAccumulatedText.length > 200 && contAttempt < 3 && !options.signal?.aborted) {
          contAttempt += 1;
          options.onProgress?.({
            label: `Continuing long build seamlessly (segment ${contAttempt + 1})...`,
            status: 'running',
            detail: `${totalAccumulatedText.length.toLocaleString()} chars generated`
          });
          const tail = totalAccumulatedText.slice(-3_500);
          const contContents = [
            ...baseContents,
            { role: 'model', parts: [{ text: totalAccumulatedText }] },
            { role: 'user', parts: [{ text: `Continue seamlessly from the exact cut-off point below without repeating any previous text until completely finished:\n...${tail}` }] }
          ];
          try {
            const { response: contRes } = await invokeGeminiTurn(contContents, true);
            if (!contRes.ok) break;
            let contText = '';
            let contFinish = '';
            if (options.stream) {
              let contUsage = null;
              contText = await readProviderEventStream(
                contRes,
                event => extractGeminiPartText(event.candidates?.[0]?.content?.parts),
                token => {
                  totalAccumulatedText += token;
                  partialTextCarried = totalAccumulatedText;
                  turnStreamState.sent = true;
                  options.onToken?.(token);
                },
                { sent: false },
                usage => { contUsage = mergeGeminiUsage(contUsage, usage); },
                undefined,
                reason => { contFinish = reason; },
                { firstTokenTimeoutMs, chunkTimeoutMs: streamTimeoutMs }
              );
              if (contUsage) latestUsage = sumGeminiUsage(latestUsage, contUsage);
              if (contText && !totalAccumulatedText.endsWith(contText)) totalAccumulatedText += contText;
            } else {
              const contData = await contRes.json();
              contText = extractGeminiPartText(contData.candidates?.[0]?.content?.parts) || '';
              contFinish = contData.candidates?.[0]?.finishReason || '';
              if (contData.usageMetadata) latestUsage = sumGeminiUsage(latestUsage, contData.usageMetadata);
              if (!contText) break;
              totalAccumulatedText += contText;
            }
            partialTextCarried = totalAccumulatedText;
            carriedUsage = latestUsage;
            if (!contText) break;
            finishReason = contFinish;
          } catch {
            break;
          }
        }

        if (totalAccumulatedText.trim().length > 0) {
          apiKeyPool.succeeded('gemini', index, Date.now() - startedAt);
          const inChars = messages.reduce((sum, m) => sum + String(m?.content || '').length, 0) + (parts.length * 1024);
          return {
            text: totalAccumulatedText,
            tokenUsage: normalizeTokenUsage(latestUsage, inChars, totalAccumulatedText.length),
            provider: 'Zulora AI',
            model,
            sources
          };
        }
      }
      console.warn(`Google Gemini (${model}) text request failed with HTTP ${response.status}.`);
      if (response.status === 404) {
        sawModelNotFound = true;
        apiKeyPool.advance('gemini', index);
        break;
      }
      if ([403, 408, 425, 429].includes(response.status) || response.status >= 500) options.onModelUnavailable?.(model, response.status);
      if ([401, 403, 408, 425, 429].includes(response.status) || response.status >= 500) {
        apiKeyPool.failed('gemini', index, parseRetryAfter(response));
      } else apiKeyPool.advance('gemini', index);
    } catch (error) {
      if (options.signal?.aborted) throw error;
      console.warn(`Google Gemini (${model}) text request failed on Key #${index + 1}:`, error.message);
      apiKeyPool.failed('gemini', index);
      if (attemptUsageSnapshot) {
        carriedUsage = sumGeminiUsage(carriedUsage, attemptUsageSnapshot);
      }
      if (totalAccumulatedText.trim().length > partialTextCarried.trim().length) {
        partialTextCarried = totalAccumulatedText;
      }
      // Continue loop to rotate to the next available Gemini API key & resume from partialTextCarried
      if (options.stream && turnStreamState.sent && partialTextCarried.trim().length === 0) {
        turnStreamState.sent = false;
      }
    }
  }
  if (partialTextCarried.trim().length > 40) {
    const inChars = messages.reduce((sum, m) => sum + String(m?.content || '').length, 0) + (parts.length * 1024);
    return {
      text: partialTextCarried,
      tokenUsage: normalizeTokenUsage(carriedUsage, inChars, partialTextCarried.length),
      provider: 'Zulora AI',
      model
    };
  }
  return null;
}

async function enforceHydrogenDailyQuota(uid) {
  if (!uid || !firestoreAdminCredentials()) {
    return { allowed: true, used: 0, limit: HYDROGEN_DAILY_LIMITS.free, planTier: 'free' };
  }
  try {
    const adminToken = await firestoreAccessToken();
    const projectId = process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || 'zulora-al';
    const dateKey = `daily_${new Date().toISOString().slice(0, 10)}`;
    const docName = `projects/${encodeURIComponent(projectId)}/databases/(default)/documents/users/${encodeURIComponent(uid)}/usage/${encodeURIComponent(dateKey)}`;
    const docUrl = `https://firestore.googleapis.com/v1/${docName}`;

    const [planResult, usageRes] = await Promise.all([
      readPlan(uid),
      fetchWithTimeout(docUrl, { headers: { Authorization: `Bearer ${adminToken}` } }, 5_000)
    ]);
    const tierRaw = String(planResult?.planTier || 'free').toLowerCase();
    const planTier = tierRaw.includes('ultra') ? 'ultra' : tierRaw.includes('pro') ? 'pro' : 'free';
    const limit = HYDROGEN_DAILY_LIMITS[planTier] || HYDROGEN_DAILY_LIMITS.free;

    const existing = usageRes.ok ? await usageRes.json() : null;
    const currentCount = Number(existing?.fields?.hydrogenCount?.integerValue || existing?.fields?.hydrogenCount?.doubleValue || 0) || 0;
    if (currentCount >= limit) {
      return { allowed: false, used: currentCount, limit, planTier, dateKey };
    }

    const nextCount = currentCount + 1;
    await fetchWithTimeout(`${docUrl}?updateMask.fieldPaths=dateKey&updateMask.fieldPaths=hydrogenCount&updateMask.fieldPaths=updatedAt`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fields: {
          dateKey: { stringValue: dateKey },
          hydrogenCount: { integerValue: String(nextCount) },
          updatedAt: { integerValue: String(Date.now()) }
        }
      })
    }, 5_000).catch(() => {});

    return { allowed: true, used: nextCount, limit, planTier, dateKey };
  } catch (error) {
    console.warn('Hydrogen daily quota lookup failed (failing open):', error?.message || error);
    return { allowed: true, used: 0, limit: HYDROGEN_DAILY_LIMITS.free, planTier: 'free', fallback: true };
  }
}

async function tryGeminiWithModelFallback(messages, options = {}) {
  const preferredModel = options.model || GEMINI_FLASH_MODEL;
  const fallbackList = preferredModel === 'gemini-4-hydrogen'
    ? ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.6-flash']
    : preferredModel === 'gemini-helium'
      ? ['gemini-helium', 'gemini-3.8-flash', 'gemini-3.6-flash']
      : preferredModel === 'gemini-3.8-flash'
        ? ['gemini-3.8-flash', 'gemini-3.6-flash']
        : preferredModel === 'gemini-3.6-flash'
          ? ['gemini-3.6-flash', 'gemini-3.5-flash-lite']
          : [...new Set([preferredModel, 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'])];

  // Pass 1: Rotate silently across all 7+ Gemini keys on the exact selected model
  const primaryResult = await tryGemini(messages, {
    ...options,
    model: preferredModel,
    includeCoolingKeys: true
  });
  if (primaryResult) return primaryResult;

  // Never switch mid-stream after tokens have already been emitted
  if (options.stream && options.streamState?.sent) {
    return null;
  }

  // Pass 2: Strict same-family Gemini failover (Hydrogen/Helium -> 3.8 Flash -> 3.6 Flash, NO Groq dump)
  for (const model of fallbackList.filter(m => m !== preferredModel)) {
    if (options.stream && options.streamState?.sent) break;
    const result = await tryGemini(messages, {
      ...options,
      model,
      maxTokens: Math.max(Number(options.maxTokens) || 0, CODE_GENERATION_MAX_TOKENS),
      timeoutMs: (model === 'gemini-4-hydrogen' || model === 'gemini-helium') ? 55_000 : 38_000,
      includeCoolingKeys: true
    });
    if (result) {
      return {
        ...result,
        provider: 'Zulora AI',
        model: brandModelName(model)
      };
    }
  }
  return null;
}

async function tryPollinationsText(messages, options = {}) {
  try {
    const userPrompt = [...(Array.isArray(messages) ? messages : [])].reverse().find(m => m.role === 'user')?.content || '';
    const sysPrompt = (Array.isArray(messages) ? messages : []).find(m => m.role === 'system')?.content || '';
    const combined = sysPrompt ? `${sysPrompt.slice(0, 1200)}\n\nUser: ${userPrompt}` : userPrompt;
    if (!combined.trim()) return null;
    const url = `https://text.pollinations.ai/${encodeURIComponent(combined.slice(0, 3500))}?model=mistral`;
    const res = await fetchWithTimeout(url, { method: 'GET', signal: options.signal }, 12_000);
    if (res.ok) {
      const text = await res.text();
      if (typeof text === 'string' && text.trim()) {
        const cleaned = text.trim();
        options.onProvider?.('Pollinations AI (Safety Net)', 'mistral');
        if (options.stream && options.onToken) {
          options.onToken(cleaned);
          if (options.streamState) options.streamState.sent = true;
        }
        return { text: cleaned, provider: 'Pollinations AI (Safety Net)', model: 'mistral' };
      }
    }
  } catch (err) {
    if (options.signal?.aborted) throw err;
    console.warn('[Pollinations safety net failed]:', err?.message || 'network timeout');
  }
  return null;
}

export async function generateTextWithWaterfall(prompt, systemPrompt = '') {
  const messages = [
    ...(systemPrompt ? [{ role: 'system', content: String(systemPrompt) }] : []),
    { role: 'user', content: String(prompt || '') }
  ];
  let gemini = null;
  try { gemini = await tryGeminiWithModelFallback(messages, { maxTokens: 1024 }); }
  catch (error) { console.warn('Gemini waterfall failed; trying alternate providers:', error?.message || 'provider error'); }
  if (gemini?.text) return gemini.text;
  for (const provider of ['groq', 'openrouter']) {
    try {
      const result = await tryOpenAiProvider(provider, messages, { maxTokens: 1024 });
      if (result?.text) return result.text;
    } catch (error) { console.warn(`${provider} waterfall failed:`, error?.message || 'provider error'); }
  }
  try {
    const pollinations = await tryPollinationsText(messages);
    if (pollinations?.text) return pollinations.text;
  } catch (error) { console.warn('Pollinations safety net fallback failed:', error?.message); }
  return "I'm temporarily processing requests at high load. Please ask again and I'll respond right away.";
}

function resolveEffortTokenBudget(effortLevel, coding, research) {
  const EFFORT_BUDGETS = { low: 4096, medium: 8192, high: 20000, extra: 45000, max: 65536 };
  let budget = EFFORT_BUDGETS[String(effortLevel || 'medium')] || 8192;
  if ((coding || research) && budget < 45000) budget = 65536;
  return budget;
}

function normalizeModelPreference(value) {
  const raw = String(value || 'auto').trim().toLowerCase();
  const geminiModel = normalizeGeminiModelId(raw);
  if (geminiModel) return geminiModel;
  const selected = raw.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  if (selected.includes('hydrogen') || selected === '4 hydrogen') return 'gemini-4-hydrogen';
  if (selected.includes('helium')) return 'gemini-helium';
  if (selected === 'think' || selected.includes('thinking') || selected.includes('3.5 pro ultra') || selected.includes('pro ultra') || /zulora 3\.1 pro(?: ultra)?/.test(selected)) return 'gemini-3.8-flash';
  if (selected === 'zulora 3.8 flash' || selected === 'zulora 3.8' || selected === 'gemini 3.8' || selected === 'gemini 3.8 flash') return 'gemini-3.8-flash';
  if (selected === 'zulora 3.6 flash' || selected === 'zulora 3.6' || selected === 'gemini 3.6' || selected === 'gemini 3.6 flash') return 'gemini-3.6-flash';
  if (selected === 'zulora 3.5 flash lite' || selected === 'zulora lite' || selected === 'flash lite' || selected === 'gemini 3.5 flash lite') return 'gemini-3.5-flash-lite';
  if (selected === 'llama' || (selected.includes('llama') && /(?:70b|3\.3)/.test(selected))) return 'groq';
  if (selected === 'groq' || selected.includes('groq') || selected.includes('turbo lpu') || selected.includes('turbo')) return 'groq';
  if (selected.includes('cerebras')) return 'cerebras';
  if (selected.includes('openrouter') || selected.includes('multi cloud')) return 'openrouter';
  if (selected.includes('mistral')) return 'mistral';
  if (selected === 'flash' || selected.includes('gemini flash') || selected.includes('zulora flash')) return 'gemini-3.8-flash';
  if (selected === 'gemini') return 'gemini-3.8-flash';
  if (selected === 'pro 3.14' || selected === 'zulora pro 3.14' || selected === 'pro' || selected === 'pro 314') return 'gemini-3.8-flash';
  if (selected === 'auto' || !selected) return 'auto';
  if (['high reason', 'high reasoning', 'reasoning'].includes(selected)) return 'gemini-3.8-flash';
  return raw;
}

function chooseChatOrder(preference) {
  const selectedProvider = ['groq', 'openrouter'].includes(preference) ? preference : 'gemini';
  return [selectedProvider, ...CHAT_ORDER.filter(provider => provider !== selectedProvider)];
}

async function generateChat(body, streamOptions = {}) {
  const requestedPreference = normalizeModelPreference(body.modelId || body.modelPreference || body.model);
  const rawEffortLevel = String(body.effortLevel || 'medium').toLowerCase();
  const latestUserPrompt = [...(Array.isArray(body.messages) ? body.messages : [])].reverse().find(message => message?.role === 'user')?.content || '';
  const gameBuild = isGameGenerationPrompt(latestUserPrompt);
  const motionBuild = isAnimationGenerationPrompt(latestUserPrompt);
  const websiteBuild = !gameBuild && !motionBuild && isWebsiteGenerationPrompt(latestUserPrompt);
  const coding = isCodeGenerationRequest({ messages: [{ role: 'user', content: latestUserPrompt }] }) || gameBuild || motionBuild;
  const researchMode = isResearchQuery(latestUserPrompt, requestedPreference);
  const rawAttachments = Array.isArray(body?.attachments) ? body.attachments : [];
  const videoFiles = Array.isArray(body?.videoFiles)
    ? body.videoFiles
    : rawAttachments.filter(att => String(att?.mimeType || att?.type || '').toLowerCase().startsWith('video/'));
  const attachments = attachmentParts(rawAttachments);
  if (rawAttachments.length && !attachments.length) throw new Error('The attached image or PDF format is unsupported. Use PNG, JPEG, WebP, GIF, or PDF.');
  const vision = attachments.length > 0 || videoFiles.length > 0;

  // Smart Auto Web Search & Real-World Image Discovery (blocks casual greetings/math automatically)
  const searchIntent = classifySearchIntent(latestUserPrompt, {
    enableWebSearch: Boolean(body.enableWebSearch),
    hasAttachments: vision,
    isCoding: coding || websiteBuild
  });
  const wantsWebSearch = searchIntent.shouldSearch;

  // Instant fast-path for casual greetings in Auto mode even when High Effort was left selected
  const isSimpleAutoPrompt =
    requestedPreference === 'auto' &&
    !vision &&
    !coding &&
    !websiteBuild &&
    !gameBuild &&
    !motionBuild &&
    !researchMode &&
    !wantsWebSearch &&
    latestUserPrompt.trim().length > 0 &&
    latestUserPrompt.trim().length < 220 &&
    (latestUserPrompt.match(/[.!?]+(?=\s|$)/g) || []).length <= 2;

  const simpleQuery = body.simpleQuery === true || isSimpleAutoPrompt;
  const effortLevel = isSimpleAutoPrompt ? 'low' : rawEffortLevel;
  const flagship = requestedPreference === 'gemini-4-hydrogen' || requestedPreference === 'gemini-helium' || requestedPreference === 'gemini-3.8-flash' || requestedPreference === 'think';
  const effortTokenBudget = resolveEffortTokenBudget(effortLevel, coding || websiteBuild, researchMode);

  if (requestedPreference === 'auto' && !vision && !wantsWebSearch) {
    const instantText = instantSmallTalkReply(body);
    if (instantText) {
      streamOptions.onProvider?.('Zulora 3.5 Flash Lite', 'gemini-3.5-flash-lite');
      if (streamOptions.stream && streamOptions.onToken) {
        streamOptions.onToken(instantText);
        if (streamOptions.streamState) streamOptions.streamState.sent = true;
      }
      return {
        text: instantText,
        provider: 'Zulora 3.5 Flash Lite',
        model: 'gemini-3.5-flash-lite',
        tokenUsage: {
          inputTokens: Math.max(1, Math.ceil(latestUserPrompt.length / 4)),
          outputTokens: Math.max(1, Math.ceil(instantText.length / 4)),
          totalTokens: Math.max(2, Math.ceil((latestUserPrompt.length + instantText.length) / 4))
        }
      };
    }
  }

  let searchResults = Array.isArray(body.searchResults) ? body.searchResults : [];
  let searchImages = Array.isArray(body.searchImages) ? body.searchImages : [];
  let researchContext = '';

  if (wantsWebSearch && !searchResults.length && (searchIntent.query || latestUserPrompt)) {
    try {
      const browseOut = await smartBrowse(searchIntent.query || latestUserPrompt, {
        signal: streamOptions.signal,
        urls: searchIntent.urls,
        wantsImages: searchIntent.wantsImages,
        includeImages: true,
        searchDepth: 'advanced',
        maxResults: 6
      });
      if (browseOut?.results?.length) {
        searchResults = browseOut.results;
      }
      if (browseOut?.images?.length) {
        searchImages = browseOut.images;
      }
      researchContext = formatBrowseContext(browseOut, 5000);
    } catch (err) {
      console.warn('[Chat] smartBrowse failed, trying webSearch fallback:', err?.message);
    }

    if (!searchResults.length) {
      try {
        const legacySearch = await webSearch(searchIntent.query || latestUserPrompt, {
          signal: streamOptions.signal,
          wantsImages: searchIntent.wantsImages,
          urls: searchIntent.urls
        });
        searchResults = legacySearch?.results || [];
        if (!searchImages.length && legacySearch?.images?.length) searchImages = legacySearch.images;
        if (!researchContext && legacySearch?.context) researchContext = String(legacySearch.context).slice(0, 5000);
      } catch (error) {
        console.warn('[Chat] Research search failed:', error?.message || 'search unavailable');
      }
    }
  }

  searchResults = searchResults.filter(source => {
    try { return ['https:', 'http:'].includes(new URL(source?.url).protocol); }
    catch { return false; }
  }).slice(0, 7).map(source => ({
    title: String(source.title || source.url).replace(/\s+/g, ' ').slice(0, 140),
    domain: source.domain || (() => { try { return new URL(source.url).hostname.replace(/^www\./, ''); } catch { return ''; } })(),
    snippet: String(source.snippet || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 480),
    url: String(source.url)
  }));

  searchImages = (Array.isArray(searchImages) ? searchImages : []).filter(img => {
    try { return ['https:', 'http:'].includes(new URL(img?.url).protocol); }
    catch { return false; }
  }).slice(0, 6);

  if (!researchContext && searchResults.length) {
    researchContext = `LIVE WEB SEARCH SOURCES. Synthesize a thorough, well-structured answer grounded in these results, cite inline as [1], [2], and provide clickable Markdown source links:\n${searchResults.map((source, index) => `[${index + 1}] ${source.title} (${source.domain})\n${source.snippet}\nURL: ${source.url}`).join('\n\n')}`.slice(0, 5000);
  }
  if (researchContext) {
    researchContext = `WEB GROUNDING INSTRUCTIONS: Use the retrieved live web evidence below to provide a detailed, accurate, structured answer. Cite claims inline ([1], [2]) and include clickable source links at the end.${searchImages.length ? ' Real web photographs are also displayed alongside your answer with domain attribution—reference them helpfully instead of saying you cannot show web photos.' : ''}\n\n${researchContext}`;
  }

  const complex = ['pro', 'think', 'gemini-4-hydrogen', 'gemini-helium', 'gemini-3.8-flash', 'high_reason', 'pro_314', 'pro_ultra'].includes(requestedPreference) ||
    ['high', 'extra', 'max'].includes(effortLevel) ||
    wantsWebSearch ||
    /\b(?:complex|think deeply|reason(?:ing)?|analy[sz]e|analysis|architecture|derive|evaluate|proof|step by step|high reason|diagram|portfolio|3d|three\.?js|webgl|game|animation)\b/i.test(latestUserPrompt);
  const isHeavyTask = vision || coding || websiteBuild || gameBuild || motionBuild || researchMode || complex;

  const systemPrompt = [
    ZULORA_GATEWAY_IDENTITY_PROMPT,
    buildSystemPrompt(body.contextMemory, new Date(), body.aiBrain, body.userVault),
    body.personalMemory ? String(body.personalMemory) : '',
    flagship || isHeavyTask ? FLAGSHIP_SYSTEM_PROMPT : '',
    body.studioMode ? AI_STUDIO_SYSTEM_PROMPT : '',
    websiteBuild ? WEBSITE_BUILD_SYSTEM_PROMPT : '',
    gameBuild ? GAME_BUILD_SYSTEM_PROMPT : '',
    motionBuild ? ANIMATION_BUILD_SYSTEM_PROMPT : '',
    researchMode ? ZULORA_RESEARCH_8_PART_PROMPT : '',
    researchContext
  ].filter(Boolean).join('\n\n');
  const messages = plainMessages(body.messages, systemPrompt, isHeavyTask);

  const strictModel = requestedPreference !== 'auto';
  const pinnedAccount = body.pinnedAccount || body.accountId || process.env.ZULORA_PINNED_ACCOUNT || '';
  const pinnedKeyIndex = body.pinnedKeyIndex ?? (process.env.ZULORA_PINNED_KEY_INDEX !== undefined ? Number(process.env.ZULORA_PINNED_KEY_INDEX) : undefined);
  const strictAccount = Boolean(body.strictAccount || pinnedAccount || Number.isInteger(Number(pinnedKeyIndex)) || process.env.ZULORA_STRICT_ACCOUNT === '1');
  const allowMultiAccountFailover = !strictAccount || Boolean(body.allowMultiAccountFailover);

  const preference = requestedPreference === 'auto'
    ? (isHeavyTask || vision || wantsWebSearch ? 'gemini-3.8-flash' : 'gemini-3.5-flash-lite')
    : requestedPreference;
  const isDirectGemini = String(preference).startsWith('gemini-');
  const geminiModel = isDirectGemini
    ? preference
    : (requestedPreference === 'gemini' || requestedPreference === 'auto')
      ? (isHeavyTask || vision || wantsWebSearch ? 'gemini-3.8-flash' : 'gemini-3.5-flash-lite')
      : 'gemini-3.8-flash';
  const groqModel = 'llama-3.3-70b-versatile';

  // Strictly keep Gemini flagship, Gemini manual selections, and Auto mode inside the Gemini
  // family (4-Hydrogen / Helium -> 3.8-Flash -> 3.6-Flash -> 3.5-Flash-Lite). Never dump into
  // Groq / Turbo LPU unless the user explicitly selected Turbo LPU mode.
  const order = (vision || isDirectGemini || requestedPreference === 'gemini' || requestedPreference === 'auto')
    ? ['gemini']
    : chooseChatOrder(preference);

  const geminiTimeoutMs = (geminiModel === 'gemini-4-hydrogen' || geminiModel === 'gemini-helium')
    ? 55_000
    : (isHeavyTask || geminiModel === 'gemini-3.8-flash' || geminiModel === 'gemini-3.6-flash')
      ? 38_000
      : 12_000;

  const resolvedMaxTokens = body.guestDemo && !coding && !websiteBuild
    ? 8_192
    : Math.max(effortTokenBudget, (isHeavyTask || geminiModel === 'gemini-4-hydrogen' || geminiModel === 'gemini-helium' || geminiModel === 'gemini-3.8-flash' || geminiModel === 'gemini-3.6-flash') ? CODE_GENERATION_MAX_TOKENS : 32_768);

  const mergeSources = (baseSources = [], groundingSources = []) => {
    const merged = [...baseSources];
    for (const s of groundingSources || []) {
      if (s?.url && !merged.some(existing => existing.url === s.url)) {
        merged.push(s);
      }
    }
    return merged.slice(0, 8);
  };

  for (let providerIdx = 0; providerIdx < order.length; providerIdx += 1) {
    const provider = order[providerIdx];
    // Never switch away from the user's selected model mid-response if tokens have already streamed
    if (providerIdx > 0 && streamOptions.streamState?.sent) break;
    try {
      const result = provider === 'gemini'
        ? await tryGeminiWithModelFallback(messages, {
            attachments: body.attachments,
            // Avoid redundant Google Search tool call when Tavily/Serper already grounded the query
            enableWebSearch: wantsWebSearch && !searchResults.length && !vision && !coding && !websiteBuild,
            model: geminiModel,
            strictModel,
            coding: coding || websiteBuild,
            flagship: flagship || isHeavyTask,
            preferBestKey: flagship || isHeavyTask,
            pinnedAccount,
            pinnedKeyIndex,
            strictAccount,
            allowMultiAccountFailover,
            timeoutMs: geminiTimeoutMs,
            maxTokens: resolvedMaxTokens,
            ...streamOptions
          })
        : await tryOpenAiProvider(provider, messages, {
            attachments: body.attachments,
            vision,
            coding: coding || websiteBuild,
            includeCoolingKeys: true,
            model: provider === 'groq' ? groqModel : undefined,
            reasoning: (preference === 'think' || effortLevel === 'high' || effortLevel === 'max') && provider === 'groq',
            timeoutMs: isHeavyTask ? 20_000 : 12_000,
            maxTokens: body.guestDemo && !coding ? 8_192 : Math.min(Math.max(effortTokenBudget, coding || websiteBuild ? 32_768 : 16_384), 32_768),
            ...streamOptions
          });
      if (result) {
        const finalSources = mergeSources(searchResults, result.sources);
        return {
          ...result,
          text: sanitizeZuloraIdentityText(result.text),
          provider: result.provider || 'Zulora AI',
          ...(wantsWebSearch || finalSources.length ? { sources: finalSources } : {}),
          ...(searchImages.length ? { images: searchImages } : {})
        };
      }
    } catch (error) {
      if (streamOptions.signal?.aborted) throw error;
      console.warn(`${provider} chat generation failed; trying the next fallback:`, error?.message || 'provider error');
    }
  }

  // Never send image uploads to a blind text-only fallback that hallucinates unseen image content
  if (vision) {
    throw new Error('Image analysis is temporarily busy. Please try again in a moment.');
  }

  // Only allow external text fallback when the user did NOT lock to a Gemini flagship/model
  if (!isDirectGemini && requestedPreference !== 'gemini' && requestedPreference !== 'auto') {
    try {
      const pollinationsResult = await tryPollinationsText(messages, streamOptions);
      if (pollinationsResult) {
        return {
          ...pollinationsResult,
          provider: 'Zulora AI',
          model: brandModelName(requestedPreference),
          ...(wantsWebSearch || searchResults.length ? { sources: searchResults } : {}),
          ...(searchImages.length ? { images: searchImages } : {})
        };
      }
    } catch (error) {
      if (streamOptions.signal?.aborted) throw error;
      console.warn('[Express safety net fallback failed]:', error?.message);
    }
  }

  if (searchResults.length) {
    const searchSummary = `Here is what live web search found for your query:\n\n${searchResults.map((s, i) => `**${i + 1}. [${s.title}](${s.url})**\n${s.snippet}`).join('\n\n')}`;
    if (streamOptions.stream && streamOptions.onToken) {
      streamOptions.onToken(searchSummary);
      if (streamOptions.streamState) streamOptions.streamState.sent = true;
    }
    return {
      text: searchSummary,
      provider: 'Zulora Web Grounding',
      model: geminiModel || requestedPreference || 'auto',
      sources: searchResults,
      ...(searchImages.length ? { images: searchImages } : {})
    };
  }
  throw Object.assign(new Error('Zulora AI engines are temporarily busy. Please retry in a moment.'), { status: 503 });
}

function parseDataImage(dataUrl) {
  const match = String(dataUrl || '').match(/^data:(image\/(?:png|jpe?g|webp));base64,([A-Za-z0-9+/=]+)$/i);
  return match ? { mimeType: match[1], data: match[2] } : null;
}

async function responseImage(response, pollinationsKey = '') {
  const type = response.headers.get('content-type') || '';
  if (type.includes('json')) {
    const data = await response.json();
    const encoded = data.data?.[0]?.b64_json || data.image || data.result?.image;
    const url = data.data?.[0]?.url || data.images?.[0]?.url;
    if (encoded) {
      const bytes = Buffer.from(String(encoded), 'base64');
      return verifiedImageDataUrl(bytes, data.mime_type || 'image/png');
    }
    if (url) {
      const generatedUrl = new URL(url);
      if (!isTrustedImageHost(generatedUrl)) throw new Error('Image provider returned an unsupported asset URL.');
      const imageResponse = await fetchWithTimeout(generatedUrl.href, {
        headers: pollinationsKey && ['gen.pollinations.ai', 'image.pollinations.ai'].includes(generatedUrl.hostname) ? { Authorization: `Bearer ${pollinationsKey}` } : {}
      }, 12_000);
      if (!imageResponse.ok) throw new Error('Generated image URL could not be fetched.');
      return responseImage(imageResponse, pollinationsKey);
    }
    throw new Error('Image provider returned no image.');
  }
  if (!type.startsWith('image/')) throw new Error('Image provider returned an unsupported response.');
  const bytes = Buffer.from(await response.arrayBuffer());
  return verifiedImageDataUrl(bytes, type.split(';')[0]);
}

function isTrustedImageHost(url) {
  if (url.protocol !== 'https:') return false;
  const host = url.hostname.toLowerCase();
  return ['gen.pollinations.ai', 'image.pollinations.ai', 'replicate.delivery', 'fal.media', 'fal.ai', 'huggingface.co']
    .some(domain => host === domain || host.endsWith(`.${domain}`));
}

function verifiedImageDataUrl(bytes, declaredType = '') {
  if (!Buffer.isBuffer(bytes) || bytes.length < 12) throw new Error('Image provider returned a corrupt or empty image.');
  if (bytes.length > 2_800_000) throw new Error('Image output exceeds the serverless response limit.');
  const mimeType = bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ? 'image/png'
    : bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff ? 'image/jpeg'
      : bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP' ? 'image/webp'
        : ['GIF87a', 'GIF89a'].includes(bytes.toString('ascii', 0, 6)) ? 'image/gif' : '';
  if (!mimeType) throw new Error('Image provider returned a corrupt or unsupported image payload.');
  const normalizedDeclared = String(declaredType || '').split(';')[0].toLowerCase();
  if (normalizedDeclared.startsWith('image/') && normalizedDeclared !== mimeType && normalizedDeclared !== 'image/jpg') {
    console.warn(`Image provider declared ${normalizedDeclared} but returned ${mimeType}; using the detected image format.`);
  }
  return `data:${mimeType};base64,${bytes.toString('base64')}`;
}

async function validateGeneratedImage(result) {
  const value = String(result || '');
  const dataMatch = value.match(/^data:(image\/(?:png|jpe?g|webp|gif));base64,([A-Za-z0-9+/=]+)$/i);
  if (dataMatch) return verifiedImageDataUrl(Buffer.from(dataMatch[2], 'base64'), dataMatch[1]);
  const url = new URL(value);
  if (!isTrustedImageHost(url)) throw new Error('Image provider returned an unsupported asset URL.');
  const response = await fetchWithTimeout(url.href, {}, 12_000);
  if (!response.ok) throw new Error(`Generated image asset returned HTTP ${response.status}.`);
  return responseImage(response);
}

async function geminiImageEdit(prompt, sourceImage, aspectRatio) {
  const source = parseDataImage(sourceImage);
  if (!source) return null;
  for (const { key, index } of apiKeyPool.candidates('gemini')) {
    try {
      const response = await fetchWithTimeout('https://generativelanguage.googleapis.com/v1beta/interactions', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({ model: 'gemini-3.1-flash-image', input: [
          { type: 'text', text: `${prompt}` },
          { type: 'image', mime_type: source.mimeType, data: source.data }
        ], response_format: { type: 'image', aspect_ratio: aspectRatio || '1:1' } })
      }, 20_000);
      if (response.ok) {
        const data = await response.json();
        const output = data.output_image || data.output?.find?.(item => item.type === 'image') || data.outputs?.find?.(item => item.type === 'image');
        if (output?.data && output.data.length * 0.75 <= 2_800_000) {
          apiKeyPool.succeeded('gemini', index);
          return `data:${output.mime_type || 'image/png'};base64,${output.data}`;
        }
      }
      apiKeyPool.failed('gemini', index, parseRetryAfter(response));
    } catch { apiKeyPool.failed('gemini', index); }
  }
  return null;
}

async function pollinationsImage(prompt, sourceImage, aspectRatio, seed, quality = 'quick') {
  const key = providerKeys.pollinations;
  if (sourceImage) {
    if (!key) return null;
    const source = parseDataImage(sourceImage);
    if (!source) throw new Error('Reference image must be PNG, JPEG, or WebP.');
    const form = new FormData();
    form.set('model', 'kontext');
    form.set('prompt', prompt);
    form.set('image', new Blob([Buffer.from(source.data, 'base64')], { type: source.mimeType }), 'reference-image');
    const response = await fetchWithTimeout('https://gen.pollinations.ai/v1/images/edits', {
      method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form
    }, 25_000);
    if (!response.ok) throw new Error('Pollinations image edit failed.');
    return responseImage(response, key);
  }
  const [ratioW, ratioH] = String(aspectRatio || '1:1').split(':').map(Number);
  const longest = quality === 'hd' ? 1536 : 1024;
  const width = ratioW >= ratioH ? longest : Math.round(longest * ratioW / ratioH);
  const height = ratioH >= ratioW ? longest : Math.round(longest * ratioH / ratioW);
  const url = key
    ? `https://gen.pollinations.ai/image/${encodeURIComponent(prompt)}?model=flux&width=${width}&height=${height}&seed=${encodeURIComponent(seed || 0)}&nologo=true`
    : `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=${width}&height=${height}&seed=${encodeURIComponent(seed || 0)}&nologo=true&model=flux`;
  const response = await fetchWithTimeout(url, { headers: key ? { Authorization: `Bearer ${key}` } : {} }, 28_000);
  if (!response.ok) throw new Error('Pollinations image generation failed.');
  return responseImage(response);
}

async function falRequest(model, input, maxWaitMs = 16_000) {
  if (!providerKeys.fal) return null;
  const response = await fetchWithTimeout(`https://queue.fal.run/${model}`, {
    method: 'POST', headers: { Authorization: `Key ${providerKeys.fal}`, 'Content-Type': 'application/json' }, body: JSON.stringify(input)
  }, Math.min(8_000, maxWaitMs));
  if (!response.ok) throw new Error('Fal request failed.');
  let result = await response.json();
  if (result.images?.[0]?.url || result.video?.url) return result;
  const statusUrl = result.status_url;
  const responseUrl = result.response_url;
  if (!result.request_id || !statusUrl || !responseUrl) throw new Error('Fal returned no generation request.');
  const deadline = Date.now() + Math.max(0, maxWaitMs - 8_000);
  while (Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 1_400));
    const status = await fetchWithTimeout(statusUrl, { headers: { Authorization: `Key ${providerKeys.fal}` } }, 6_000);
    if (!status.ok) throw new Error('Fal status request failed.');
    const state = await status.json();
    if (state.status === 'FAILED') throw new Error('Fal generation failed.');
    if (state.status === 'COMPLETED') {
      const output = await fetchWithTimeout(responseUrl, { headers: { Authorization: `Key ${providerKeys.fal}` } }, 8_000);
      if (!output.ok) throw new Error('Fal result could not be fetched.');
      result = await output.json();
      return result;
    }
  }
  throw new Error('Fal generation timed out.');
}

async function cloudflareImage(prompt, aspectRatio) {
  if (!providerKeys.cloudflareAccountId || !providerKeys.cloudflareToken) return null;
  const [ratioWidth, ratioHeight] = String(aspectRatio || '1:1').split(':').map(Number);
  const safeRatioWidth = Number.isFinite(ratioWidth) && ratioWidth > 0 ? ratioWidth : 1;
  const safeRatioHeight = Number.isFinite(ratioHeight) && ratioHeight > 0 ? ratioHeight : 1;
  const longEdge = 1024;
  const width = Math.max(256, Math.round((safeRatioWidth >= safeRatioHeight ? longEdge : longEdge * safeRatioWidth / safeRatioHeight) / 8) * 8);
  const height = Math.max(256, Math.round((safeRatioHeight >= safeRatioWidth ? longEdge : longEdge * safeRatioHeight / safeRatioWidth) / 8) * 8);
  const response = await fetchWithTimeout(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(providerKeys.cloudflareAccountId)}/ai/run/@cf/bytedance/stable-diffusion-xl-lightning`, {
    method: 'POST', headers: { Authorization: `Bearer ${providerKeys.cloudflareToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt, num_steps: 4, width, height })
  }, 24_000);
  if (!response.ok) throw new Error('Cloudflare image generation failed.');
  const data = await response.json();
  const image = data.result?.image || data.image;
  if (!image) throw new Error('Cloudflare returned no image.');
  return `data:image/png;base64,${image}`;
}

async function huggingfaceImage(prompt, modelId = 'black-forest-labs/FLUX.1-schnell', sourceImage = '') {
  if (!providerKeys.huggingface) return null;
  const source = sourceImage ? parseDataImage(sourceImage) : null;
  if (sourceImage && !source) throw new Error('Reference image must be PNG, JPEG, or WebP.');
  const requestBody = source
    ? { inputs: source.data, parameters: { prompt, guidance_scale: 3.5, num_inference_steps: 28 } }
    : { inputs: prompt };
  const response = await fetchWithTimeout(`https://router.huggingface.co/hf-inference/models/${modelId.split('/').map(encodeURIComponent).join('/')}`, {
    method: 'POST', headers: { Authorization: `Bearer ${providerKeys.huggingface}`, 'Content-Type': 'application/json' }, body: JSON.stringify(requestBody)
  }, 25_000);
  if (!response.ok) throw new Error('Hugging Face image generation failed.');
  return responseImage(response);
}

function falImageSize(aspectRatio) {
  return ({
    '1:1': 'square',
    '16:9': 'landscape_16_9',
    '9:16': 'portrait_16_9',
    '4:3': 'landscape_4_3',
    '3:4': 'portrait_4_3'
  })[aspectRatio] || 'square';
}

async function replicateImage(prompt, aspectRatio) {
  if (!providerKeys.replicate) return null;
  const response = await fetchWithTimeout('https://api.replicate.com/v1/models/black-forest-labs/flux-schnell/predictions', {
    method: 'POST', headers: { Authorization: `Bearer ${providerKeys.replicate}`, 'Content-Type': 'application/json', Prefer: 'wait=20' },
    body: JSON.stringify({ input: { prompt, aspect_ratio: aspectRatio || '1:1', num_outputs: 1 } })
  }, 24_000);
  if (!response.ok) throw new Error('Replicate image generation failed.');
  let data = await response.json();
  if (data.status !== 'succeeded' && data.urls?.get) {
    const poll = await fetchWithTimeout(data.urls.get, { headers: { Authorization: `Bearer ${providerKeys.replicate}` } }, 20_000);
    if (!poll.ok) throw new Error('Replicate image result failed.');
    data = await poll.json();
  }
  const url = Array.isArray(data.output) ? data.output[0] : data.output;
  if (!url || data.status === 'failed') throw new Error('Replicate returned no image.');
  return url;
}

async function resolveSourceImageDataUrl(sourceImage) {
  const raw = String(sourceImage || '').trim();
  if (!raw) return '';
  if (parseDataImage(raw)) return raw;
  if (/^https:\/\//i.test(raw)) {
    try {
      const url = new URL(raw);
      const allowedHost = ['res.cloudinary.com', 'firebasestorage.googleapis.com', 'storage.googleapis.com', 'gen.pollinations.ai', 'image.pollinations.ai']
        .some(h => url.hostname === h || url.hostname.endsWith(`.${h}`));
      if (!allowedHost) return '';
      const response = await fetchWithTimeout(url.href, {}, 12_000);
      if (!response.ok) return '';
      const bytes = Buffer.from(await response.arrayBuffer());
      return verifiedImageDataUrl(bytes, response.headers.get('content-type') || 'image/png');
    } catch {
      return '';
    }
  }
  return '';
}

async function generateImage(body) {
  const prompt = String(body.prompt || '').trim();
  const rawSourceImage = String(body.sourceImage || '');
  const sourceImage = rawSourceImage ? await resolveSourceImageDataUrl(rawSourceImage) : '';
  const imageEngine = String(body.imageEngine || 'flux-quick');
  if (!prompt) throw new Error('Write a prompt before generating an image.');
  const requestedSeed = Number(body.seed);
  const seed = Number.isInteger(requestedSeed) && requestedSeed >= 0
    ? requestedSeed
    : Math.floor(Math.random() * 1_000_000);
  const hasImageProvider = sourceImage
    ? availableProviders().includes('gemini') || Boolean(providerKeys.pollinations || providerKeys.huggingface)
    : true; // The legacy Pollinations image endpoint is the no-key last resort.
  if (!hasImageProvider) throw new Error(`No image-${sourceImage ? 'editing' : 'generation'} providers are configured. Add server-side provider credentials in the deployment environment; do not use VITE_* names.`);
  const fullPrompt = buildImagePrompt(prompt, body.style, body.negativePrompt);
  const attempts = [];
  const selectedHfModel = imageEngine === 'hf-sdxl'
    ? 'stabilityai/stable-diffusion-xl-base-1.0'
    : imageEngine === 'hf-image-edit'
      ? 'black-forest-labs/FLUX.1-Kontext-dev'
      : 'black-forest-labs/FLUX.1-dev';
  if (sourceImage) {
    if (imageEngine === 'pollinations-hd' || imageEngine === 'hf-flux-dev' || imageEngine === 'hf-sdxl') {
      throw new Error('The selected model supports text-to-image generation, not reference-image editing.');
    }
    if (imageEngine === 'hf-image-edit') attempts.push([
      'Hugging Face Image-to-Image',
      'black-forest-labs/FLUX.1-Kontext-dev',
      () => huggingfaceImage(fullPrompt, 'black-forest-labs/FLUX.1-Kontext-dev', sourceImage)
    ]);
    attempts.push(['Gemini 3.1 Flash Image', 'gemini-3.1-flash-image', () => geminiImageEdit(fullPrompt, sourceImage, body.aspectRatio)]);
    attempts.push(['Pollinations', 'kontext', () => pollinationsImage(fullPrompt, sourceImage, body.aspectRatio, seed)]);
  } else {
    if (imageEngine === 'hf-flux-dev' || imageEngine === 'hf-sdxl') {
      attempts.push(['Hugging Face Inference API', selectedHfModel, () => huggingfaceImage(fullPrompt, selectedHfModel)]);
    } else {
      if (providerKeys.huggingface) attempts.push(['Hugging Face Inference API', 'black-forest-labs/FLUX.1-schnell', () => huggingfaceImage(fullPrompt, 'black-forest-labs/FLUX.1-schnell')]);
      if (imageEngine === 'pollinations-hd') attempts.push(['Pollinations HD', 'flux-hd', () => pollinationsImage(fullPrompt, '', body.aspectRatio, seed, 'hd')]);
      else attempts.push(['Pollinations', 'flux', () => pollinationsImage(fullPrompt, '', body.aspectRatio, seed)]);
    }
    if (imageEngine !== 'hf-flux-dev' && imageEngine !== 'hf-sdxl' && !providerKeys.huggingface) {
      attempts.push(['Hugging Face Inference API', 'black-forest-labs/FLUX.1-schnell', () => huggingfaceImage(fullPrompt)]);
    }
    if (imageEngine !== 'pollinations-hd') attempts.push(['Pollinations HD', 'flux-hd', () => pollinationsImage(fullPrompt, '', body.aspectRatio, seed, 'hd')]);
    attempts.push(['Fal AI', 'fal-ai/flux/schnell', async () => { const data = await falRequest('fal-ai/flux/schnell', { prompt: fullPrompt, image_size: falImageSize(body.aspectRatio) }); return data?.images?.[0]?.url || null; }]);
    attempts.push(['Cloudflare Workers AI', 'stable-diffusion-xl-lightning', () => cloudflareImage(fullPrompt, body.aspectRatio)]);
    attempts.push(['Replicate', 'black-forest-labs/flux-schnell', () => replicateImage(fullPrompt, body.aspectRatio)]);
  }
  for (const [provider, model, run] of attempts) {
    try {
      const candidate = await run();
      if (candidate) {
        const url = await validateGeneratedImage(candidate);
        return { url, provider, model, prompt, enhancedPrompt: fullPrompt, seed, aspectRatio: body.aspectRatio || '1:1' };
      }
    } catch (error) { console.warn(`${provider} image attempt failed:`, error.message); }
  }
  throw new Error(sourceImage ? 'Image editing providers are unavailable. Check Gemini and Pollinations server keys.' : 'All configured image providers are unavailable.');
}

async function replicateVideo(prompt, deadline) {
  if (!providerKeys.replicate) return null;
  const remaining = () => Math.max(0, deadline - Date.now());
  if (remaining() < 1_000) return null;
  const response = await fetchWithTimeout('https://api.replicate.com/v1/models/minimax/video-01/predictions', {
    method: 'POST', headers: { Authorization: `Bearer ${providerKeys.replicate}`, 'Content-Type': 'application/json', Prefer: 'wait=12' },
    body: JSON.stringify({ input: { prompt, prompt_optimizer: true } })
  }, Math.min(14_000, remaining()));
  if (!response.ok) throw new Error('Replicate video generation failed.');
  let data = await response.json();
  while (!['succeeded', 'failed', 'canceled'].includes(data.status) && data.urls?.get && remaining() > 2_000) {
    await new Promise(resolve => setTimeout(resolve, Math.min(2_500, remaining())));
    if (remaining() < 1_000) break;
    const poll = await fetchWithTimeout(data.urls.get, { headers: { Authorization: `Bearer ${providerKeys.replicate}` } }, Math.min(8_000, remaining()));
    if (!poll.ok) throw new Error('Replicate video result failed.');
    data = await poll.json();
  }
  const url = Array.isArray(data.output) ? data.output[0] : data.output;
  if (!url || data.status !== 'succeeded') throw new Error('Replicate video generation did not finish before the request deadline.');
  return url;
}

async function huggingfaceVideo(prompt, duration, aspectRatio, deadline) {
  if (!providerKeys.huggingface) return null;
  const remaining = Math.max(0, deadline - Date.now());
  if (remaining < 2_000) return null;
  const modelId = process.env.HUGGINGFACE_VIDEO_MODEL || 'Lightricks/LTX-Video';
  const url = `https://router.huggingface.co/hf-inference/models/${modelId.split('/').map(encodeURIComponent).join('/')}`;
  const response = await fetchWithTimeout(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${providerKeys.huggingface}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ inputs: prompt, parameters: { num_frames: Math.min(97, Math.max(49, (Number(duration) || 4) * 12)), aspect_ratio: aspectRatio || '16:9' } })
  }, Math.min(18_000, remaining));
  if (!response.ok) throw new Error(`Hugging Face video generation failed (HTTP ${response.status}).`);
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('json')) {
    const data = await response.json();
    const candidate = data.video?.url || data.video_url || data.videoUrl || data.url || data.output?.url;
    if (!candidate) throw new Error('Hugging Face returned no video payload.');
    const resultUrl = new URL(candidate);
    const allowed = ['huggingface.co', 'hf.co', 'replicate.delivery', 'fal.media']
      .some(host => resultUrl.hostname === host || resultUrl.hostname.endsWith(`.${host}`));
    if (resultUrl.protocol !== 'https:' || !allowed) throw new Error('Hugging Face returned an unsupported video URL.');
    return resultUrl.href;
  }
  if (!contentType.startsWith('video/')) throw new Error('Hugging Face returned a non-video response.');
  const bytes = Buffer.from(await response.arrayBuffer());
  const isMp4 = bytes.length >= 12 && bytes.toString('ascii', 4, 8) === 'ftyp';
  const isWebm = bytes.length >= 4 && bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
  if ((!isMp4 && !isWebm) || bytes.length < 128 || bytes.length > 3_000_000) throw new Error('Hugging Face returned a corrupt or oversized video.');
  return `data:${contentType.split(';')[0]};base64,${bytes.toString('base64')}`;
}

async function falVideo(prompt, duration, modelId, deadline) {
  const remaining = Math.max(0, deadline - Date.now());
  if (remaining < 2_000) return null;
  const modelInput = modelId.includes('hunyuan')
    ? { prompt, aspect_ratio: '16:9', resolution: '480p', num_frames: Number(duration) > 6 ? 121 : 85 }
    : { prompt };
  const data = await falRequest(modelId, modelInput, Math.min(18_000, remaining));
  return data?.video?.url || data?.video_url || null;
}

async function pollinationsVideo(prompt, duration, aspectRatio, deadline) {
  const key = providerKeys.pollinations;
  const remaining = () => Math.max(0, deadline - Date.now());
  if (remaining() < 2_000) return null;
  const encodedPrompt = encodeURIComponent(prompt);
  const common = `duration=${Math.min(Number(duration) || 4, 8)}&aspectRatio=${encodeURIComponent(aspectRatio || '16:9')}`;
  const urls = [
    `https://gen.pollinations.ai/video/${encodedPrompt}?model=google/veo-3.1-fast&${common}`
  ];
  let lastError;
  for (const url of urls) {
    if (remaining() < 2_000) break;
    try {
      const headers = key ? { Authorization: `Bearer ${key}` } : {};
      const response = await fetchWithTimeout(url, { headers }, Math.min(key ? 28_000 : 20_000, remaining()));
      if (!response.ok) throw new Error(`Pollinations video generation failed (HTTP ${response.status}).`);
      const contentType = response.headers.get('content-type') || '';
      if (contentType.includes('json')) {
        const data = await response.json();
        const candidate = data.video?.url || data.video_url || data.videoUrl || data.mediaUrl || data.url || data.output?.url;
        if (candidate) return candidate;
        throw new Error('Pollinations returned no valid video URL.');
      }
      const bytes = Buffer.from(await response.arrayBuffer());
      const isMp4 = bytes.length >= 12 && bytes.toString('ascii', 4, 8) === 'ftyp';
      const isWebm = bytes.length >= 4 && bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
      if ((!contentType.startsWith('video/') && !isMp4 && !isWebm) || (!isMp4 && !isWebm)) throw new Error('Pollinations returned an unsupported or corrupt video response.');
      if (bytes.length < 1 || bytes.length > 30 * 1024 * 1024) throw new Error('Pollinations video output is outside the supported size.');
      const mimeType = isWebm ? 'video/webm' : 'video/mp4';
      const form = new FormData();
      form.set('file', new Blob([bytes], { type: mimeType }), 'zulora-generated.mp4');
      if (remaining() > 1_500) {
        const uploadHeaders = key ? { Authorization: `Bearer ${key}` } : {};
        const upload = await fetchWithTimeout('https://media.pollinations.ai/upload', { method: 'POST', headers: uploadHeaders, body: form }, Math.min(8_000, remaining()));
        if (upload.ok) {
          const stored = await upload.json();
          const storedUrl = stored.url || stored.mediaUrl;
          if (storedUrl && new URL(storedUrl).protocol === 'https:') return storedUrl;
        }
      }
      if (bytes.length <= 2_500_000) return `data:${mimeType};base64,${bytes.toString('base64')}`;
      // Let the browser stream or download the provider's MP4 when upload hosting is unavailable.
      return url;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error('Pollinations video generation timed out.');
}

async function validateVideoCandidate(candidate, timeoutMs = 7_000) {
  const value = String(candidate || '');
  const data = value.match(/^data:video\/(mp4|webm);base64,([A-Za-z0-9+/=]+)$/i);
  if (data) {
    const bytes = Buffer.from(data[2], 'base64');
    const valid = bytes.length >= 128 && ((data[1].toLowerCase() === 'mp4' && bytes.toString('ascii', 4, 8) === 'ftyp') || (data[1].toLowerCase() === 'webm' && bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))));
    if (!valid) throw new Error('Video provider returned a corrupt video payload.');
    return value;
  }
  const url = new URL(value);
  const trustedHost = ['gen.pollinations.ai', 'image.pollinations.ai', 'media.pollinations.ai', 'replicate.delivery', 'fal.media', 'fal.ai', 'huggingface.co', 'hf.co']
    .some(host => url.hostname === host || url.hostname.endsWith(`.${host}`));
  if (url.protocol !== 'https:' || !trustedHost) throw new Error('Video provider returned an unsupported asset URL.');
  const response = await fetchWithTimeout(url.href, { headers: { Range: 'bytes=0-31' } }, timeoutMs);
  if (!response.ok) throw new Error(`Generated video asset returned HTTP ${response.status}.`);
  const contentType = response.headers.get('content-type') || '';
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Generated video asset returned no payload.');
  let bytes = new Uint8Array();
  try {
    const first = await reader.read();
    bytes = first.value || bytes;
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  const isMp4 = bytes.length >= 8 && String.fromCharCode(...bytes.slice(4, 8)) === 'ftyp';
  const isWebm = bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
  if ((!contentType.startsWith('video/') && contentType !== 'application/octet-stream') || (!isMp4 && !isWebm)) {
    throw new Error('Video provider returned a corrupt or unsupported video asset.');
  }
  return url.href;
}

async function generateVideo(body, onProgress = () => {}) {
  const prompt = refineVideoPrompt(body.prompt);
  if (!prompt) throw new Error('Write a prompt before generating a video.');
  const enriched = [prompt, body.cameraAngle ? `Camera movement: ${body.cameraAngle}.` : '', body.motionSpeed ? `Motion intensity: ${body.motionSpeed}/10.` : ''].filter(Boolean).join(' ');
  const deadline = Date.now() + 56_000;
  const falModels = [
    ['fal-ai/luma-dream-machine/ray-2-flash', 'Luma Dream Machine Ray 2 Flash'],
    ['fal-ai/hunyuan-video-v1.5/text-to-video', 'HunyuanVideo 1.5']
  ];
  const attempts = [
    ...falModels.map(([modelId, model]) => ['Fal AI', model, () => falVideo(enriched, body.duration, modelId, deadline)]),
    ['Replicate', 'minimax-video-01', () => replicateVideo(enriched, Math.min(deadline, Date.now() + 20_000))],
    ['Pollinations', 'veo-3.1-fast', () => pollinationsVideo(enriched, body.duration, body.aspectRatio, deadline)],
    ['Hugging Face Video API', process.env.HUGGINGFACE_VIDEO_MODEL || 'Lightricks/LTX-Video', () => huggingfaceVideo(enriched, body.duration, body.aspectRatio, Math.min(deadline, Date.now() + 16_000))]
  ];
  for (const [provider, model, run] of attempts) {
    if (Date.now() >= deadline) break;
    try {
      onProgress({ provider, phase: 'Generating video', message: `Submitting your prompt to ${provider}.` });
      const candidate = await run();
      if (candidate) {
        onProgress({ provider, phase: 'Preparing playback', message: 'The provider returned a video. Checking the video file.' });
        const url = await validateVideoCandidate(candidate, Math.min(7_000, Math.max(1_000, deadline - Date.now())));
        const generatedDuration = provider === 'Replicate' ? 6 : Math.min(Number(body.duration) || 6, provider === 'Pollinations' ? 8 : 10);
        onProgress({ provider, phase: 'Video ready', message: 'Your generated video is ready.' });
        return { url, provider, model, duration: generatedDuration, prompt };
      }
    } catch (error) {
      onProgress({ provider, phase: 'Trying another provider', message: `${provider} could not finish this request. Trying the next video provider.` });
      console.warn(`${provider} ${model} video attempt failed:`, error.message);
    }
  }
  throw new Error('Pollinations, Replicate, Hugging Face, and Fal AI video providers are unavailable. Configure the matching server API keys, then retry.');
}

function mergeGeminiUsage(prev, next) {
  if (!next || typeof next !== 'object') return prev || null;
  const p = prev || {};
  const promptTokenCount = Math.max(Number(p.promptTokenCount) || 0, Number(next.promptTokenCount ?? next.prompt_tokens ?? next.inputTokens) || 0);
  const nextOut = (Number(next.candidatesTokenCount) || 0) + (Number(next.thoughtsTokenCount) || 0);
  const prevOut = Number(p.candidatesTokenCount) || 0;
  const candidatesTokenCount = Math.max(prevOut, nextOut, Number(next.completion_tokens ?? next.outputTokens) || 0);
  const totalTokenCount = Math.max(Number(p.totalTokenCount) || 0, Number(next.totalTokenCount ?? next.total_tokens ?? next.totalTokens) || 0, promptTokenCount + candidatesTokenCount);
  return { promptTokenCount, candidatesTokenCount, totalTokenCount };
}

function sumGeminiUsage(a, b) {
  if (!a) return b || null;
  if (!b) return a || null;
  const promptTokenCount = (Number(a.promptTokenCount) || 0) + (Number(b.promptTokenCount) || 0);
  const candidatesTokenCount = (Number(a.candidatesTokenCount) || 0) + (Number(b.candidatesTokenCount) || 0) + (Number(b.thoughtsTokenCount) || 0);
  return {
    promptTokenCount,
    candidatesTokenCount,
    totalTokenCount: Math.max((Number(a.totalTokenCount) || 0) + (Number(b.totalTokenCount) || 0), promptTokenCount + candidatesTokenCount)
  };
}

function normalizeTokenUsage(usage, fallbackInputChars = 0, fallbackOutputChars = 0) {
  const u = usage && typeof usage === 'object' ? usage : {};
  let inputTokens = Math.max(0, Number(u.promptTokenCount ?? u.prompt_tokens ?? u.inputTokens) || 0);
  let outputTokens = Math.max(
    0,
    (Number(u.candidatesTokenCount ?? u.completion_tokens ?? u.outputTokens) || 0) +
      (Number(u.thoughtsTokenCount) || 0)
  );
  let totalTokens = Math.max(0, Number(u.totalTokenCount ?? u.total_tokens ?? u.totalTokens) || 0);
  if (!inputTokens && fallbackInputChars > 0) {
    inputTokens = Math.max(1, Math.ceil(fallbackInputChars / 4));
  }
  if (!outputTokens && totalTokens > inputTokens) {
    outputTokens = totalTokens - inputTokens;
  }
  if (!outputTokens && fallbackOutputChars > 0) {
    outputTokens = Math.max(1, Math.ceil(fallbackOutputChars / 4));
  }
  if (outputTokens > 0 && !inputTokens) {
    inputTokens = Math.max(1, Math.ceil(Math.max(16, fallbackInputChars) / 4));
  }
  totalTokens = Math.max(totalTokens, inputTokens + outputTokens);
  if (!totalTokens) return undefined;
  return { inputTokens, outputTokens, totalTokens };
}

function estimateRequestTokens(type, body, output = {}) {
  if (type === 'image') return 2_048;
  if (type === 'video') return 4_096;
  if (Number(output.tokenUsage?.totalTokens) > 0) return Math.ceil(Number(output.tokenUsage.totalTokens));
  const inputChars = (Array.isArray(body.messages) ? body.messages : [])
    .reduce((total, message) => total + String(message?.content || '').length, 0);
  const imageChars = (Array.isArray(body.attachments) ? body.attachments : []).reduce((total, item) => total + String(item?.base64 || '').length, 0);
  const outputChars = String(output.text || '').length;
  return Math.max(1, Math.ceil((inputChars + outputChars) / 4) + Math.ceil(imageChars / 5_000));
}

function isCodeGenerationRequest(body) {
  const messages = Array.isArray(body?.messages) ? body.messages : [];
  const latestPrompt = [...messages].reverse().find(message => message?.role === 'user')?.content || body?.prompt || '';
  return isCodeGenerationPrompt(latestPrompt);
}

function estimatedReservationTokens(body) {
  const messages = Array.isArray(body?.messages) ? body.messages : [];
  const textCharacters = messages.slice(-8).reduce((total, message) => total + Math.min(String(message?.content || '').length, 4_000), 0);
  const imageCharacters = (Array.isArray(body?.attachments) ? body.attachments : [])
    .reduce((total, attachment) => total + String(attachment?.base64 || '').length, 0);
  const inputEstimate = Math.max(64, Math.ceil(textCharacters / 4) + Math.ceil(imageCharacters / 5_000));
  const codeGeneration = isCodeGenerationRequest(body);
  return codeGeneration
    ? Math.min(20_000, Math.max(4_000, inputEstimate + 4_096))
    : Math.min(8_000, Math.max(512, inputEstimate + 1_024));
}

function instantSmallTalkReply(body) {
  const prompt = [...(Array.isArray(body?.messages) ? body.messages : [])]
    .reverse()
    .find(message => message?.role === 'user')?.content;
  const normalized = String(prompt || '').trim().toLowerCase().replace(/[.!?]+$/g, '').replace(/\s+/g, ' ');
  if (/^(?:h+i+|hello+|he+y+|hlw+|yo+|namaste|hlo+|good morning|good afternoon|good evening)$/.test(normalized)) {
    return 'Hi! How can I help you today?';
  }
  if (/^(?:who are you|what are you|introduce yourself)$/.test(normalized)) {
    return "I'm Zulora AI, your assistant for research, live web browsing, coding, 3D/motion creation, and media generation.";
  }
  if (/^(?:how are you|how's it going|how are things)$/.test(normalized)) {
    return "I'm here and ready to help. What would you like to work on?";
  }
  if (/^(?:thanks|thank you|thx)$/.test(normalized)) return "You're welcome!";
  return '';
}

function beginChatEventStream(req, res) {
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  const controller = new AbortController();
  const abortDisconnectedRequest = () => {
    if (!res.writableEnded) controller.abort(new DOMException('The client disconnected.', 'AbortError'));
  };
  req.once('aborted', abortDisconnectedRequest);
  res.once('close', abortDisconnectedRequest);
  const send = (event, data) => {
    if (controller.signal.aborted || res.destroyed || res.writableEnded) return;
    try {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      res.flush?.();
    } catch (error) {
      console.error('Error sending SSE event:', error);
    }
  };
  const cleanup = () => {
    req.off('aborted', abortDisconnectedRequest);
    res.off('close', abortDisconnectedRequest);
  };
  const end = () => {
    cleanup();
    if (!res.writableEnded) res.end();
    return res;
  };
  const stream = { controller, signal: controller.signal, send, cleanup, end };
  send('status', { status: 'connected' });
  return stream;
}

async function streamInstantReply(res, text, eventStream) {
  const send = eventStream?.send || ((event, data) => {
    if (!res.destroyed && !res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  });
  if (!eventStream) {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    send('status', { status: 'connected' });
  }
  send('provider', { provider: 'Zulora AI', model: 'Zulora Instant Reply' });
  for (const part of text.match(/\S+\s*/g) || [text]) {
    if (res.destroyed || res.writableEnded) return;
    send('token', { token: part });
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  send('done', { text, status: 'success', provider: 'Zulora AI', model: 'Zulora Instant Reply', usage: { type: 'chat', tracked: false, source: 'instant-response' } });
  if (eventStream) eventStream.end();
  else res.end();
  return res;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return safeError(res, 405, 'Method not allowed.');
  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { return safeError(res, 400, 'Invalid JSON request.'); }
  }
  if (!body || typeof body !== 'object') return safeError(res, 400, 'Invalid request.');
  const usageOnly = body.action === 'usage';
  const allowanceOnly = body.action === 'allowance';
  const isChatRoute = req.query?.route === 'chat' || req.url?.includes('/chat');
  const wantsStream = body.stream !== false && (Boolean(body.stream) || req.headers.accept?.includes('text/event-stream') || isChatRoute || req.headers['x-stream'] === 'true');
  const streamChat = body.action === 'chat-stream' || ((body.action === 'chat' || isChatRoute) && wantsStream);
  const streamGuestChat = body.action === 'guest-chat-stream' || (body.action === 'guest-chat' && wantsStream);
  const streamVideo = body.action === 'video-stream';
  const quotaOnly = usageOnly || allowanceOnly;
  const type = quotaOnly
    ? (['chat', 'image', 'video'].includes(body.usageType) ? body.usageType : null)
    : (body.action === 'chat' || streamChat || streamGuestChat || isChatRoute) ? 'chat' : body.action === 'image' ? 'image' : (body.action === 'video' || streamVideo) ? 'video' : null;
  if (!type) return safeError(res, 400, 'Unsupported generation action.');
  let eventStream = null;
  const rejectRequest = (status, message, extra = {}) => {
    if (!eventStream) return safeError(res, status, message, extra);
    eventStream.send('error', { error: message, status, ...extra });
    eventStream.end();
    return res;
  };
  let uid;
  if (type === 'chat' && (streamChat || streamGuestChat)) eventStream = beginChatEventStream(req, res);
  if (streamGuestChat) {
    body = { ...body, guestDemo: true, modelPreference: 'auto' };
    let limit;
    try { limit = await reserveGuestRequest(req); }
    catch (error) {
      console.warn('Guest chat request limit fell back to fail-open:', error?.message || error);
      limit = { allowed: true, count: 1, resetAt: Date.now() + GUEST_WINDOW_MS };
    }
    if (!limit.allowed) return rejectRequest(429, 'You have used all 10 free demo questions. Sign in with Google to unlock unlimited access.', { guestLimit: GUEST_CHAT_LIMIT, resetAt: new Date(limit.resetAt).toISOString() });
  } else {
    const token = bearer(req);
    if (!token) return rejectRequest(401, 'Sign in to use Zulora AI.');
    try { uid = await verifyUser(req); }
    catch { return rejectRequest(503, 'Could not verify sign-in. Please retry.'); }
    if (!uid) return rejectRequest(401, 'Your sign-in session has expired. Sign in again.');
  }
  const preference = normalizeModelPreference(body.modelId || body.modelPreference || body.model);
  const highTierRequest = preference === 'gemini-4-hydrogen' || preference === 'gemini-helium' || preference === 'think' || preference === 'pro' || preference === 'gemini-3.1-pro-preview' || preference === 'gemini-3.8-flash';
  const flagshipRequest = type === 'chat' && highTierRequest && isCodeGenerationRequest(body);

  try {
    if (allowanceOnly) {
      if (!firestoreAdminCredentials()) return json(res, 200, { allowance: null, quotaSource: 'client' });
      let before;
      let bucket;
      try {
        before = await readPlan(uid);
        if (before.error) return json(res, 200, { allowance: null, quotaSource: 'client' });
        bucket = await readTokenUsageState(uid);
      } catch (error) {
        console.warn('Server quota preflight fell back to the client store:', error.message);
        return json(res, 200, { allowance: null, quotaSource: 'client' });
      }
      const status = {
        usedPercent: Math.max(0, Math.min(100, Math.floor((bucket.current / bucket.limit) * 100))),
        usedTokens: bucket.current, tokenLimit: bucket.limit,
        resetAt: new Date(bucket.resetAt).toISOString(), tier: bucket.tier,
        chatCount: bucket.chatRequestTimes.length,
        chatLimit: bucket.chatLimit,
        chatRemaining: bucket.chatRemaining,
        chatResetAt: bucket.chatRequestTimes.length ? new Date(bucket.chatResetAt).toISOString() : null
      };
      if (type === 'chat' && bucket.chatRemaining <= 0) return rejectRequest(429, `You have used all ${bucket.chatLimit} chat requests in this rolling 4-hour window.`, { upgradeRequired: false, usage: { ...status, blocked: true } });
      if (!bucket.allowed && !flagshipRequest) return rejectRequest(429, 'Your four-hour AI credit allocation is used. It refreshes automatically as earlier usage expires.', { upgradeRequired: false, usage: { ...status, blocked: true } });
      return json(res, 200, { allowance: { type, allowed: true, planTier: before.planTier, usage: { ...status, blocked: false } } });
    }

    if (usageOnly) {
      if (!firestoreAdminCredentials()) return json(res, 200, { usage: { type, tracked: false, source: 'client' } });
      try {
        const updated = await incrementTokenUsage(uid, body.estimatedTokens || (type === 'image' ? 2_048 : type === 'video' ? 4_096 : 1_000));
        return json(res, 200, { usage: { type, tracked: true, ...updated } });
      } catch (error) {
        console.warn('Server usage write fell back to the client store:', error.message);
        return json(res, 200, { usage: { type, tracked: false, source: 'client' } });
      }
    }

    let usageTrackingAvailable = false;
    let profileTier = null;
    let chatReservationId = null;
    if (!streamGuestChat && firestoreAdminCredentials()) {
      try {
        if (type === 'chat') {
          if (preference === 'gemini-4-hydrogen') {
            const hQuota = await enforceHydrogenDailyQuota(uid);
            if (!hQuota.allowed) {
              const tierLabel = hQuota.planTier === 'pro' ? 'Pro' : hQuota.planTier === 'ultra' ? 'Ultra' : 'Free';
              return rejectRequest(
                429,
                `Daily Zulora 4 Hydrogen limit reached (${hQuota.used}/${hQuota.limit} used today on ${tierLabel} plan). Switch to Zulora 3.8 Flash, Zulora 3.5 Flash Lite, or upgrade to Pro for 20/day.`,
                {
                  hydrogenLimitReached: true,
                  usedCount: hQuota.used,
                  dailyLimit: hQuota.limit,
                  planTier: hQuota.planTier
                }
              );
            }
          }

          if (preference === 'think' && !flagshipRequest) {
            const before = await readPlan(uid);
            profileTier = before.planTier;
            if (!before.error && profileTier) {
              const normalizedTier = String(profileTier).toLowerCase().replace(/[ _-]/g, '');
              if (!normalizedTier.includes('pro') && !normalizedTier.includes('ultra')) {
                return rejectRequest(403, 'The Zulora 3.1 Pro Ultra model requires a Pro or Ultra subscription for non-code requests.', { upgradeRequired: true });
              }
            }
          }

          // This atomic reservation performs the request and token quota check
          // in one transaction, avoiding the previous duplicate readPlan and
          // token-state preflight round trips.
          const promptRate = await registerPromptAttempt(uid, estimatedReservationTokens(body), flagshipRequest);
          if (!promptRate.allowed) {
            if (promptRate.requestLimit) return rejectRequest(429, `You have used all ${promptRate.chatLimit || CHAT_REQUEST_LIMIT} chat requests in this rolling 4-hour window.`, { upgradeRequired: false, usage: { blocked: true, ...promptRate } });
            return rejectRequest(429, 'Your four-hour AI credit allocation is used. It refreshes automatically as earlier usage expires.', { upgradeRequired: false, usage: { blocked: true, ...promptRate } });
          }
          chatReservationId = promptRate.reservationId || null;
        }
        usageTrackingAvailable = type !== 'chat' || Boolean(chatReservationId);
      } catch (error) {
        console.warn('Firestore rolling chat limit fallback (continuing unblocked):', error?.message || error);
        usageTrackingAvailable = false;
      }
    }

    if (streamChat || streamGuestChat) {
      const activeProvider = { provider: 'Zulora AI', model: preference };
      let announcedProvider = '';
      const requestController = eventStream.controller;
      const sendEvent = eventStream.send;
      const streamState = { sent: false };
      try {
        const output = await generateChat(body, {
          stream: true,
          signal: requestController.signal,
          streamState,
          onProvider: (provider, model) => {
            activeProvider.provider = brandProviderLabel(provider);
            activeProvider.model = brandModelName(model || preference);
            const providerKey = `${activeProvider.provider}:${activeProvider.model}`;
            if (providerKey !== announcedProvider) {
              announcedProvider = providerKey;
              sendEvent('provider', activeProvider);
            }
          },
          onProgress: progress => sendEvent('progress', progress),
          onToken: tokenValue => {
            const providerKey = `${activeProvider.provider}:${activeProvider.model}`;
            if (providerKey !== announcedProvider) {
              announcedProvider = providerKey;
              sendEvent('provider', activeProvider);
            }
            sendEvent('token', { token: tokenValue });
          },
          onReset: () => sendEvent('reset', {})
        });
        if (requestController.signal.aborted) return res.end();
        let usage = { type, tracked: false };
        if (usageTrackingAvailable) {
          try {
            const tokenUpdate = await incrementTokenUsage(uid, estimateRequestTokens(type, body, output), flagshipRequest, chatReservationId);
            usage = { type, tracked: true, ...tokenUpdate };
          } catch (error) {
            console.warn('Firestore usage write fell back to the client store:', error?.message || 'Could not save usage.');
          }
        }
        sendEvent('done', { ...maskClientChatMetadata(output, preference), usage });
      } catch (error) {
        if (requestController.signal.aborted) return res.end();
        console.error('[chat-stream] All model providers failed:', error?.message);
        const msg = error?.message || 'Could not reach any AI model provider cleanly. Please retry in a moment.';
        sendEvent('error', { error: msg, status: error?.status || 503 });
      } finally {
        eventStream.cleanup();
      }
      return eventStream.end();
    }

    if (streamVideo) {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      const sendEvent = (name, data) => {
        try {
          if (!res.headersSent) res.flushHeaders?.();
          res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
          res.flush?.();
        } catch (err) {
          console.error("Error sending SSE event:", err);
        }
      };
      try {
        const output = await generateVideo(body, progress => sendEvent('progress', progress));
        let usage = { type, tracked: false };
        if (usageTrackingAvailable) {
          try {
            const tokenUpdate = await incrementTokenUsage(uid, estimateRequestTokens(type, body, output), flagshipRequest, chatReservationId);
            usage = { type, tracked: true, ...tokenUpdate };
          } catch (error) {
            console.warn('Firestore usage write fell back to the client store:', error?.message || 'Could not save usage.');
          }
        }
        sendEvent('done', { ...output, usage });
      } catch (error) {
        sendEvent('error', { error: error?.message || 'Video generation failed.', status: error?.status || 502, upgradeRequired: Boolean(error?.payload?.upgradeRequired) });
      }
      return res.end();
    }

    const output = type === 'chat' ? await generateChat(body) : type === 'image' ? await generateImage(body) : await generateVideo(body);
    const clientOutput = type === 'chat' ? maskClientChatMetadata(output, preference) : output;
    if (type === 'chat') {
      res.setHeader('X-AI-Provider', 'Zulora AI');
      res.setHeader('X-AI-Model', clientOutput.model || preference);
    }
    let usage = { type, tracked: false };
    if (usageTrackingAvailable) {
      try {
        const tokenUpdate = await incrementTokenUsage(uid, estimateRequestTokens(type, body, output), flagshipRequest, chatReservationId);
        usage = { type, tracked: true, ...tokenUpdate };
      } catch (error) {
        console.warn('Server usage write fell back to the client store:', error?.message || 'Could not save usage.');
      }
    }
    return json(res, 200, { ...clientOutput, usage });
  } catch (error) {
    const rawMessage = error?.message || 'The response could not be completed. Please try again.';
    console.error('Zulora generation request failed:', type, rawMessage);
    const isSetup = /FIREBASE_|Firebase|Firestore|usage service|User profile was not found|No (?:text|video)-generation providers are configured|No image-(?:generation|editing) providers are configured/.test(rawMessage);
    return rejectRequest(isSetup ? 503 : 502, safeProviderFailure(rawMessage));
  }
}
