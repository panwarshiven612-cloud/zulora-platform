/**
 * apiKeysStore.js — Zulora Developer API Key Gateway, Quota Engine & Telemetry
 * ==============================================================================
 * - SHA-256 hashed zl_live_* keys stored in Firestore `api_keys`
 * - Enforces max 3 stored keys for Free users & strictly ONE active key at a time per user
 * - OpenAI-compatible secret model mapping (zulora-3.5-flash-lite, zulora-3.6-lite,
 *   zulora-3.8-flash, zulora-4-hydrogen) with zero upstream provider leakage
 * - Strict Free vs Pro RPM, daily response, daily token (200k/day), and web search (50/day) limits
 */

import { createHash, randomBytes } from 'node:crypto';
import admin from 'firebase-admin';
import { apiKeyPool } from './apiKeyPool.js';
import { verifyRequestUser, verifyUserClaims } from './ai.js';
import { smartBrowse, formatBrowseContext } from '../../src/lib/search/webBrowserCore.js';
import { webSearch } from '../../src/services/webSearch.js';

export const ADMIN_EMAILS = new Set(['panwarshiven612@gmail.com', 'zulora.help@gmail.com']);

export const API_MODELS = Object.freeze({
  'zulora-3.5-flash-lite': {
    id: 'zulora-3.5-flash-lite',
    backendModels: ['gemini-3.5-flash-lite'],
    proOnly: false,
    rpmFree: 10,
    rpmPro: 60,
    dailyRequestsFree: 100,
    dailyTokensFree: 200_000,
    dailySearchesPro: 0,
    maxOutputTokens: 16_384
  },
  'zulora-3.6-lite': {
    id: 'zulora-3.6-lite',
    backendModels: ['gemini-3.6-flash', 'gemini-3.5-flash-lite'],
    proOnly: false,
    rpmFree: 10,
    rpmPro: 60,
    dailyRequestsFree: 50,
    dailyTokensFree: 200_000,
    dailySearchesPro: 0,
    maxOutputTokens: 32_768
  },
  'zulora-3.8-flash': {
    id: 'zulora-3.8-flash',
    backendModels: ['gemini-3.8-flash', 'gemini-3.6-flash'],
    proOnly: true,
    rpmFree: 0,
    rpmPro: 60,
    dailyRequestsFree: 0,
    dailyTokensFree: 0,
    dailySearchesPro: 50,
    maxOutputTokens: 65_536
  },
  'zulora-4-hydrogen': {
    id: 'zulora-4-hydrogen',
    backendModels: ['gemini-4-hydrogen', 'gemini-3.8-flash'],
    proOnly: true,
    rpmFree: 0,
    rpmPro: 60,
    dailyRequestsFree: 0,
    dailyTokensFree: 0,
    dailySearchesPro: 50,
    maxOutputTokens: 65_536
  }
});

// Per-instance RPM sliding window supplemented by Firestore persistence when available
const rpmBuckets = new Map();

function stripWrappingQuotes(value) {
  const s = String(value || '').trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1).trim();
  }
  return s;
}

function parseServiceAccountBlob(rawValue) {
  const raw = stripWrappingQuotes(rawValue);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') return parsed;
  } catch { /* try base64 JSON next */ }
  if (!raw.startsWith('{') && !raw.includes('BEGIN PRIVATE KEY')) {
    try {
      const decoded = Buffer.from(raw, 'base64').toString('utf8');
      const parsed = JSON.parse(decoded);
      if (parsed && typeof parsed === 'object') return parsed;
    } catch { /* ignore non-JSON */ }
  }
  return {};
}

export function resolveFirebaseAdminConfig() {
  const rawBlob =
    process.env.FIREBASE_SERVICE_ACCOUNT ||
    process.env.FIREBASE_ADMIN_KEY ||
    process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON ||
    '';
  const sa = parseServiceAccountBlob(rawBlob);
  const projectId = stripWrappingQuotes(
    process.env.FIREBASE_PROJECT_ID ||
    process.env.VITE_FIREBASE_PROJECT_ID ||
    sa.project_id ||
    'zulora-al'
  );
  const clientEmail = stripWrappingQuotes(
    process.env.FIREBASE_ADMIN_CLIENT_EMAIL ||
    process.env.FIREBASE_CLIENT_EMAIL ||
    sa.client_email ||
    ''
  );
  const rawKey =
    process.env.FIREBASE_ADMIN_PRIVATE_KEY ||
    process.env.FIREBASE_PRIVATE_KEY ||
    sa.private_key ||
    (String(rawBlob).includes('BEGIN PRIVATE KEY') ? rawBlob : '');
  const privateKey = stripWrappingQuotes(rawKey).replace(/\\n/g, '\n');
  return { projectId, clientEmail, privateKey };
}

export function getAdminFirestore() {
  try {
    if (admin.apps.length > 0) {
      return admin.app().firestore();
    }
    const { projectId, clientEmail, privateKey } = resolveFirebaseAdminConfig();
    if (!clientEmail || !privateKey) {
      throw Object.assign(
        new Error('Server database credentials are not configured. Set FIREBASE_SERVICE_ACCOUNT or FIREBASE_ADMIN_CLIENT_EMAIL / FIREBASE_ADMIN_PRIVATE_KEY.'),
        { status: 503, code: 'database_unavailable' }
      );
    }
    const app = admin.initializeApp({
      credential: admin.credential.cert({ projectId, clientEmail, privateKey }),
      projectId
    });
    return app.firestore();
  } catch (err) {
    if (err?.code === 'app/duplicate-app' || String(err?.message || '').includes('already exists')) {
      return admin.app().firestore();
    }
    if (err?.status) throw err;
    throw Object.assign(
      new Error(`Database initialization failed: ${err?.message || 'Unknown error'}`),
      { status: 503, code: 'database_unavailable' }
    );
  }
}

export function hashApiKey(rawKey) {
  return createHash('sha256').update(String(rawKey || '').trim()).digest('hex');
}

export function todayUtcDate() {
  return new Date().toISOString().slice(0, 10);
}

export async function getUserPlanDetails(db, uid) {
  const snap = await db.collection('users').doc(uid).get().catch(() => null);
  const data = snap?.data?.() || {};
  const tierRaw = String(data.planTier || data.tier || (data.isPro ? 'pro' : 'free')).toLowerCase();
  const isUltra = tierRaw.includes('ultra');
  const isPro = isUltra || tierRaw.includes('pro') || data.isPro === true;
  return {
    uid,
    email: String(data.email || ''),
    displayName: String(data.displayName || data.name || ''),
    planTier: isUltra ? 'ultra' : isPro ? 'pro' : 'free',
    isPro,
    proActivatedAt: data.proActivatedAt || data.subscriptionStart || null,
    proExpiresAt: data.proExpiresAt || data.proValidUntil || null,
    proDurationDays: data.proDurationDays || (isPro ? 30 : 0)
  };
}

export function resolveModelSpec(requestedModel = 'zulora-3.5-flash-lite') {
  const clean = String(requestedModel || 'zulora-3.5-flash-lite').trim().toLowerCase().replace(/^zulora[-\s]*/i, 'zulora-');
  if (API_MODELS[clean]) return API_MODELS[clean];
  if (clean.includes('hydrogen') || clean.includes('4')) return API_MODELS['zulora-4-hydrogen'];
  if (clean.includes('3.8')) return API_MODELS['zulora-3.8-flash'];
  if (clean.includes('3.6')) return API_MODELS['zulora-3.6-lite'];
  return API_MODELS['zulora-3.5-flash-lite'];
}

export function checkAndRecordRpm(uid, modelId, limitPerMinute) {
  const now = Date.now();
  const bucketKey = `${uid}:${modelId}`;
  const windowStart = now - 60_000;
  const timestamps = (rpmBuckets.get(bucketKey) || []).filter(ts => ts > windowStart);
  if (timestamps.length >= limitPerMinute) {
    const retryAfterSec = Math.max(1, Math.ceil((timestamps[0] + 60_000 - now) / 1000));
    return { allowed: false, current: timestamps.length, limit: limitPerMinute, retryAfterSec };
  }
  timestamps.push(now);
  rpmBuckets.set(bucketKey, timestamps);
  return { allowed: true, current: timestamps.length, limit: limitPerMinute };
}

export async function listUserApiKeysAndUsage(uid, callerFallback = null) {
  const db = getAdminFirestore();
  const dateKey = todayUtcDate();
  const [keysSnap, usageSnap, plan] = await Promise.all([
    db.collection('api_keys').where('uid', '==', uid).get(),
    db.collection('api_key_usage').doc(`${uid}_${dateKey}`).get(),
    getUserPlanDetails(db, uid).catch(() => ({
      uid,
      email: callerFallback?.email || '',
      displayName: callerFallback?.displayName || '',
      planTier: 'free',
      isPro: false,
      proActivatedAt: null,
      proExpiresAt: null,
      proDurationDays: 0
    }))
  ]);

  const keys = keysSnap.docs
    .map(docSnap => {
      const d = docSnap.data() || {};
      return {
        id: docSnap.id,
        label: String(d.label || 'Default Key'),
        keyPrefix: String(d.keyPrefix || 'zl_live_...'),
        isActive: Boolean(d.isActive) && !d.suspended,
        suspended: Boolean(d.suspended),
        createdAt: Number(d.createdAt || 0),
        lastUsedAt: Number(d.lastUsedAt || 0) || null,
        requestsTotal: Number(d.requestsTotal || 0),
        inputTokensTotal: Number(d.inputTokensTotal || 0),
        outputTokensTotal: Number(d.outputTokensTotal || 0),
        searchesTotal: Number(d.searchesTotal || 0),
        modelStats: d.modelStats || {}
      };
    })
    .sort((a, b) => b.createdAt - a.createdAt);

  const usage = usageSnap.exists ? usageSnap.data() || {} : {};
  return { keys, usage, dateKey, plan };
}

export async function createUserApiKey(uid, email = '', displayName = '', label = 'Primary App Key') {
  const db = getAdminFirestore();
  const plan = await getUserPlanDetails(db, uid);
  const maxKeys = plan.isPro ? 5 : 3;

  const existingSnap = await db.collection('api_keys').where('uid', '==', uid).get();
  if (existingSnap.size >= maxKeys) {
    throw Object.assign(
      new Error(`Maximum of ${maxKeys} stored API keys reached on your ${plan.planTier.toUpperCase()} plan. Delete an old key first.`),
      { status: 400 }
    );
  }

  const rawKey = `zl_live_${randomBytes(24).toString('hex')}`;
  const keyHash = hashApiKey(rawKey);
  const keyPrefix = `${rawKey.slice(0, 14)}...${rawKey.slice(-4)}`;
  const now = Date.now();
  const cleanLabel = String(label || 'API Key').trim().slice(0, 48) || 'API Key';

  // Enforce strictly ONE active key at any single time for this user
  const batch = db.batch();
  for (const docSnap of existingSnap.docs) {
    if (docSnap.data()?.isActive) {
      batch.update(docSnap.ref, { isActive: false, deactivatedAt: now });
    }
  }

  const newDocRef = db.collection('api_keys').doc();
  batch.set(newDocRef, {
    uid,
    email: email || plan.email || '',
    name: displayName || plan.displayName || '',
    label: cleanLabel,
    keyHash,
    keyPrefix,
    isActive: true,
    suspended: false,
    planTier: plan.planTier,
    createdAt: now,
    lastUsedAt: null,
    requestsTotal: 0,
    inputTokensTotal: 0,
    outputTokensTotal: 0,
    searchesTotal: 0,
    modelStats: {}
  });
  await batch.commit();

  return {
    id: newDocRef.id,
    apiKey: rawKey,
    keyPrefix,
    label: cleanLabel,
    isActive: true,
    createdAt: now
  };
}

export async function activateUserApiKey(uid, keyId) {
  const db = getAdminFirestore();
  const snap = await db.collection('api_keys').where('uid', '==', uid).get();
  const target = snap.docs.find(d => d.id === keyId);
  if (!target) throw Object.assign(new Error('API key not found.'), { status: 404 });
  if (target.data()?.suspended) {
    throw Object.assign(new Error('This API key has been suspended by an administrator.'), { status: 403 });
  }

  const now = Date.now();
  const batch = db.batch();
  for (const d of snap.docs) {
    batch.update(d.ref, {
      isActive: d.id === keyId,
      ...(d.id === keyId ? { activatedAt: now } : { deactivatedAt: now })
    });
  }
  await batch.commit();
  return { ok: true, activeKeyId: keyId };
}

export async function stopUserApiKey(uid, keyId) {
  const db = getAdminFirestore();
  const ref = db.collection('api_keys').doc(keyId);
  const snap = await ref.get();
  if (!snap.exists || snap.data()?.uid !== uid) {
    throw Object.assign(new Error('API key not found.'), { status: 404 });
  }
  await ref.update({ isActive: false, deactivatedAt: Date.now() });
  return { ok: true, stoppedKeyId: keyId };
}

export async function deleteUserApiKey(uid, keyId) {
  const db = getAdminFirestore();
  const ref = db.collection('api_keys').doc(keyId);
  const snap = await ref.get();
  if (!snap.exists || snap.data()?.uid !== uid) {
    throw Object.assign(new Error('API key not found.'), { status: 404 });
  }
  await ref.delete();
  return { ok: true, deletedKeyId: keyId };
}

export async function verifyCallerUser(req) {
  const claims = await verifyUserClaims(req).catch(() => null);
  const uid = claims?.uid || (await verifyRequestUser(req).catch(() => null));
  if (!uid) return null;

  let plan = null;
  try {
    const db = getAdminFirestore();
    plan = await getUserPlanDetails(db, uid);
  } catch {
    plan = null;
  }

  return {
    uid,
    email: plan?.email || claims?.email || '',
    displayName: plan?.displayName || claims?.displayName || '',
    planTier: plan?.planTier || 'free',
    isPro: Boolean(plan?.isPro),
    proActivatedAt: plan?.proActivatedAt || null,
    proExpiresAt: plan?.proExpiresAt || null,
    proDurationDays: plan?.proDurationDays || 0
  };
}

export async function getAdminGatewayOverview() {
  const db = getAdminFirestore();
  const dateKey = todayUtcDate();
  const [keysSnap, usageSnap, usersSnap] = await Promise.all([
    db.collection('api_keys').get(),
    db.collection('api_key_usage').where('dateKey', '==', dateKey).get().catch(() => ({ docs: [] })),
    db.collection('users').limit(250).get().catch(() => ({ docs: [] }))
  ]);

  const usersByUid = new Map();
  usersSnap.docs.forEach(d => usersByUid.set(d.id, d.data() || {}));

  const usageByUid = new Map();
  let requestsToday = 0;
  let inputTokensToday = 0;
  let outputTokensToday = 0;
  let searchesToday = 0;

  usageSnap.docs.forEach(d => {
    const u = d.data() || {};
    if (u.uid) usageByUid.set(u.uid, u);
    requestsToday += Number(u.requests || 0);
    inputTokensToday += Number(u.inputTokens || 0);
    outputTokensToday += Number(u.outputTokens || 0);
    searchesToday += Number(u.searches || 0);
  });

  const keys = keysSnap.docs.map(d => {
    const k = d.data() || {};
    const profile = usersByUid.get(k.uid) || {};
    const tierRaw = String(profile.planTier || profile.tier || k.planTier || (profile.isPro ? 'pro' : 'free')).toLowerCase();
    const planTier = tierRaw.includes('ultra') ? 'ultra' : (tierRaw.includes('pro') || profile.isPro) ? 'pro' : 'free';
    return {
      id: d.id,
      uid: k.uid,
      email: k.email || profile.email || 'Unknown',
      name: k.name || profile.displayName || 'Zulora User',
      planTier,
      proActivatedAt: profile.proActivatedAt || null,
      proExpiresAt: profile.proExpiresAt || null,
      label: k.label || 'API Key',
      keyPrefix: k.keyPrefix || 'zl_live_...',
      isActive: Boolean(k.isActive) && !k.suspended,
      suspended: Boolean(k.suspended),
      createdAt: Number(k.createdAt || 0),
      lastUsedAt: Number(k.lastUsedAt || 0) || null,
      requestsTotal: Number(k.requestsTotal || 0),
      inputTokensTotal: Number(k.inputTokensTotal || 0),
      outputTokensTotal: Number(k.outputTokensTotal || 0),
      searchesTotal: Number(k.searchesTotal || 0),
      modelStats: k.modelStats || {}
    };
  }).sort((a, b) => b.createdAt - a.createdAt);

  // Aggregate per-user table rows
  const userRowsMap = new Map();
  for (const keyItem of keys) {
    const existing = userRowsMap.get(keyItem.uid) || {
      uid: keyItem.uid,
      name: keyItem.name,
      email: keyItem.email,
      planTier: keyItem.planTier,
      proActivatedAt: keyItem.proActivatedAt,
      proExpiresAt: keyItem.proExpiresAt,
      keysGenerated: 0,
      activeKeyPrefix: '',
      activeKeyId: '',
      suspended: false,
      requestsToday: 0,
      tokensToday: 0,
      searchesToday: 0,
      requestsTotal: 0,
      tokensTotal: 0,
      searchesTotal: 0,
      byModel: {},
      keys: []
    };
    existing.keysGenerated += 1;
    if (keyItem.isActive) {
      existing.activeKeyPrefix = keyItem.keyPrefix;
      existing.activeKeyId = keyItem.id;
    }
    if (keyItem.suspended) existing.suspended = true;
    existing.requestsTotal += keyItem.requestsTotal;
    existing.tokensTotal += keyItem.inputTokensTotal + keyItem.outputTokensTotal;
    existing.searchesTotal += keyItem.searchesTotal;
    existing.keys.push(keyItem);
    userRowsMap.set(keyItem.uid, existing);
  }

  for (const [uid, row] of userRowsMap.entries()) {
    const u = usageByUid.get(uid) || {};
    row.requestsToday = Number(u.requests || 0);
    row.tokensToday = Number(u.totalTokens || 0);
    row.searchesToday = Number(u.searches || 0);
    row.byModel = u.byModel || {};
  }

  const totals = {
    totalKeys: keys.length,
    activeKeys: keys.filter(k => k.isActive).length,
    suspendedKeys: keys.filter(k => k.suspended).length,
    requestsToday,
    inputTokensToday,
    outputTokensToday,
    totalTokensToday: inputTokensToday + outputTokensToday,
    searchesToday,
    totalTokensAllTime: keys.reduce((s, k) => s + k.inputTokensTotal + k.outputTokensTotal, 0),
    totalRequestsAllTime: keys.reduce((s, k) => s + k.requestsTotal, 0)
  };

  return { dateKey, totals, keys, users: Array.from(userRowsMap.values()) };
}

export async function adminMutateKey(action, { keyId, uid, bonusTokens = 100_000 }) {
  const db = getAdminFirestore();
  if (action === 'suspend' && keyId) {
    await db.collection('api_keys').doc(keyId).update({ suspended: true, isActive: false, updatedAt: Date.now() });
    return { ok: true };
  }
  if (action === 'unsuspend' && keyId) {
    await db.collection('api_keys').doc(keyId).update({ suspended: false, updatedAt: Date.now() });
    return { ok: true };
  }
  if (action === 'stop' && keyId) {
    await db.collection('api_keys').doc(keyId).update({ isActive: false, updatedAt: Date.now() });
    return { ok: true };
  }
  if (action === 'reset-quota' && uid) {
    const dateKey = todayUtcDate();
    await db.collection('api_key_usage').doc(`${uid}_${dateKey}`).set({
      uid,
      dateKey,
      bonusTokens: admin.firestore.FieldValue.increment(Number(bonusTokens) || 100_000),
      updatedAt: Date.now()
    }, { merge: true });
    return { ok: true };
  }
  throw Object.assign(new Error('Invalid admin key action.'), { status: 400 });
}

export async function executeGatewayChat({ rawKey, body }) {
  const db = getAdminFirestore();
  const keyHash = hashApiKey(rawKey);
  const keySnap = await db.collection('api_keys').where('keyHash', '==', keyHash).limit(1).get();
  if (keySnap.empty) {
    throw Object.assign(new Error('Invalid Zulora API key.'), { status: 401, code: 'invalid_api_key' });
  }

  const keyDoc = keySnap.docs[0];
  const keyData = keyDoc.data() || {};
  if (keyData.suspended) {
    throw Object.assign(new Error('This API key has been suspended by a Zulora administrator.'), { status: 403, code: 'key_suspended' });
  }
  if (!keyData.isActive) {
    throw Object.assign(
      new Error('This API key is inactive/stopped. Only one active API key is permitted per account at a time—activate this key or use your latest active key.'),
      { status: 401, code: 'key_inactive' }
    );
  }

  const uid = String(keyData.uid);
  const plan = await getUserPlanDetails(db, uid);
  const spec = resolveModelSpec(body.model || body.modelId);

  if (spec.proOnly && !plan.isPro) {
    throw Object.assign(
      new Error(`Model "${spec.id}" requires a Zulora Pro subscription. Free API keys support zulora-3.5-flash-lite and zulora-3.6-lite.`),
      { status: 403, code: 'pro_required' }
    );
  }

  const rpmLimit = plan.isPro ? spec.rpmPro : spec.rpmFree;
  const rpmCheck = checkAndRecordRpm(uid, spec.id, rpmLimit);
  if (!rpmCheck.allowed) {
    throw Object.assign(
      new Error(`Rate limit exceeded for ${spec.id}: max ${rpmLimit} requests/minute. Retry in ${rpmCheck.retryAfterSec}s.`),
      { status: 429, code: 'rate_limit_exceeded', retryAfter: rpmCheck.retryAfterSec }
    );
  }

  const dateKey = todayUtcDate();
  const usageRef = db.collection('api_key_usage').doc(`${uid}_${dateKey}`);
  const usageSnap = await usageRef.get();
  const usageData = usageSnap.exists ? (usageSnap.data() || {}) : {};
  const modelUsage = usageData.byModel?.[spec.id] || {};
  const bonusTokens = Number(usageData.bonusTokens || 0);

  const usedRequests = Number(modelUsage.requests || 0);
  const usedModelTokens = Number(modelUsage.totalTokens || 0);
  const usedModelSearches = Number(modelUsage.searches || 0);

  if (!plan.isPro) {
    if (usedRequests >= spec.dailyRequestsFree) {
      throw Object.assign(
        new Error(`Daily request limit reached for ${spec.id} (${usedRequests}/${spec.dailyRequestsFree} responses today on Free plan).`),
        { status: 429, code: 'daily_requests_exceeded' }
      );
    }
    const tokenCap = spec.dailyTokensFree + bonusTokens;
    if (usedModelTokens >= tokenCap) {
      throw Object.assign(
        new Error(`Daily token cap reached for ${spec.id} (${usedModelTokens.toLocaleString()}/${tokenCap.toLocaleString()} combined tokens today).`),
        { status: 429, code: 'daily_tokens_exceeded' }
      );
    }
  }

  const wantsSearch = Boolean(body.web_search || body.enableWebSearch || (Array.isArray(body.tools) && body.tools.some(t => t?.type === 'web_search')));
  let searchSources = [];
  let webContextText = '';
  let searchCount = 0;

  if (wantsSearch) {
    if (!plan.isPro) {
      throw Object.assign(new Error('Live web search via API requires Zulora Pro (zulora-3.8-flash or zulora-4-hydrogen).'), {
        status: 403,
        code: 'search_pro_required'
      });
    }
    if (spec.dailySearchesPro <= 0) {
      throw Object.assign(new Error(`Web search is available on zulora-3.8-flash and zulora-4-hydrogen (Pro tier).`), {
        status: 400,
        code: 'search_unsupported_model'
      });
    }
    if (usedModelSearches >= spec.dailySearchesPro) {
      throw Object.assign(
        new Error(`Daily web search quota reached for ${spec.id} (${usedModelSearches}/${spec.dailySearchesPro} searches used today).`),
        { status: 429, code: 'daily_search_exceeded' }
      );
    }
  }

  const messages = Array.isArray(body.messages) ? body.messages : [];
  if (!messages.length) {
    throw Object.assign(new Error('Request must include a non-empty messages array.'), { status: 400, code: 'invalid_request' });
  }

  const lastUserPrompt = [...messages].reverse().find(m => m?.role === 'user')?.content || '';
  if (wantsSearch && lastUserPrompt) {
    try {
      const browseOut = await smartBrowse(String(lastUserPrompt), { includeAnswer: true, includeImages: false, maxResults: 5 });
      searchSources = (browseOut?.results || []).map(r => ({ title: r.title, url: r.url, domain: r.domain, snippet: r.snippet }));
      webContextText = formatBrowseContext(browseOut, 4000);
      searchCount = 1;
    } catch {
      const fallback = await webSearch(String(lastUserPrompt)).catch(() => null);
      if (fallback?.results?.length) {
        searchSources = fallback.results;
        webContextText = String(fallback.context || '').slice(0, 4000);
        searchCount = 1;
      }
    }
  }

  const sysMsg = [
    ...messages.filter(m => m?.role === 'system').map(m => String(m.content || '')),
    webContextText ? `LIVE WEB EVIDENCE (cite inline cleanly):\n${webContextText}` : ''
  ].filter(Boolean).join('\n\n');

  const contents = messages
    .filter(m => m?.role !== 'system')
    .slice(-16)
    .map(m => ({
      role: m?.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: String(m?.content || '') }]
    }));

  const maxOutputTokens = Math.min(Number(body.max_tokens || body.maxOutputTokens) || 8_192, spec.maxOutputTokens);
  const temperature = Number.isFinite(Number(body.temperature)) ? Number(body.temperature) : 0.7;

  return {
    db,
    keyDoc,
    uid,
    spec,
    dateKey,
    usageRef,
    contents,
    sysMsg,
    maxOutputTokens,
    temperature,
    searchSources,
    searchCount
  };
}

export async function runBackendModelForGateway(ctx, onChunk) {
  const candidates = apiKeyPool.candidates('gemini', { includeCooling: true }).slice(0, 3);
  const stream = Boolean(onChunk);

  for (const backendModel of ctx.spec.backendModels) {
    for (const { key, index } of candidates) {
      const endpoint = stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
      try {
        const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${backendModel}:${endpoint}`, {
          method: 'POST',
          signal: AbortSignal.timeout(35_000),
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify({
            contents: ctx.contents,
            ...(ctx.sysMsg ? { system_instruction: { parts: [{ text: ctx.sysMsg }] } } : {}),
            generationConfig: { temperature: ctx.temperature, maxOutputTokens: ctx.maxOutputTokens }
          })
        });

        if (response.status === 404) {
          apiKeyPool.advance('gemini', index);
          break;
        }
        if (!response.ok) {
          apiKeyPool.failed('gemini', index);
          continue;
        }

        let outputText = '';
        let promptTokens = 0;
        let completionTokens = 0;

        if (stream && response.body) {
          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let buf = '';
          while (true) {
            const { value, done } = await reader.read();
            buf += decoder.decode(value || new Uint8Array(), { stream: !done });
            const lines = buf.split('\n');
            buf = lines.pop() || '';
            for (const line of lines) {
              const trimmed = line.trim();
              if (!trimmed.startsWith('data:')) continue;
              const raw = trimmed.slice(5).trim();
              if (!raw || raw === '[DONE]') continue;
              try {
                const parsed = JSON.parse(raw);
                const chunk = parsed.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
                if (chunk) {
                  outputText += chunk;
                  onChunk(chunk);
                }
                const um = parsed.usageMetadata;
                if (um) {
                  promptTokens = Number(um.promptTokenCount || promptTokens);
                  completionTokens = Number(um.candidatesTokenCount || completionTokens);
                }
              } catch { /* ignore partial frame */ }
            }
            if (done) break;
          }
        } else {
          const data = await response.json();
          outputText = data.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
          const um = data.usageMetadata || {};
          promptTokens = Number(um.promptTokenCount || 0);
          completionTokens = Number(um.candidatesTokenCount || 0);
        }

        if (!outputText) continue;
        apiKeyPool.succeeded('gemini', index);

        if (!promptTokens) {
          const charsIn = ctx.contents.reduce((s, c) => s + String(c.parts?.[0]?.text || '').length, 0) + ctx.sysMsg.length;
          promptTokens = Math.max(1, Math.ceil(charsIn / 4));
        }
        if (!completionTokens) {
          completionTokens = Math.max(1, Math.ceil(outputText.length / 4));
        }
        return { text: outputText, promptTokens, completionTokens, totalTokens: promptTokens + completionTokens };
      } catch {
        apiKeyPool.failed('gemini', index);
      }
    }
  }

  throw Object.assign(new Error('Zulora inference cluster is temporarily unavailable. Please retry in a moment.'), { status: 503 });
}

export async function recordGatewayUsage(ctx, usage) {
  const { db, keyDoc, uid, spec, dateKey, usageRef, searchCount } = ctx;
  const now = Date.now();
  const inTok = Math.max(0, Number(usage.promptTokens || 0));
  const outTok = Math.max(0, Number(usage.completionTokens || 0));
  const totTok = Math.max(inTok + outTok, Number(usage.totalTokens || 0));
  const inc = admin.firestore.FieldValue.increment;

  await Promise.allSettled([
    usageRef.set({
      uid,
      dateKey,
      requests: inc(1),
      inputTokens: inc(inTok),
      outputTokens: inc(outTok),
      totalTokens: inc(totTok),
      searches: inc(searchCount),
      updatedAt: now,
      byModel: {
        [spec.id]: {
          requests: inc(1),
          inputTokens: inc(inTok),
          outputTokens: inc(outTok),
          totalTokens: inc(totTok),
          searches: inc(searchCount)
        }
      }
    }, { merge: true }),
    keyDoc.ref.set({
      lastUsedAt: now,
      requestsTotal: inc(1),
      inputTokensTotal: inc(inTok),
      outputTokensTotal: inc(outTok),
      searchesTotal: inc(searchCount),
      modelStats: {
        [spec.id]: {
          requests: inc(1),
          tokens: inc(totTok),
          searches: inc(searchCount)
        }
      }
    }, { merge: true }),
    db.collection('api_key_logs').add({
      uid,
      keyId: keyDoc.id,
      model: spec.id,
      inputTokens: inTok,
      outputTokens: outTok,
      totalTokens: totTok,
      searchCount,
      timestamp: now
    })
  ]);
}
