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
import { apiKeyPool } from './apiKeyPool.js';
import { verifyRequestUser, verifyUserClaims } from './ai.js';
import { FieldValue, getAdminFirestoreSafe, hasFirebaseAdminCredentials } from './firebaseAdmin.js';
import { ZULORA_GATEWAY_IDENTITY_PROMPT, sanitizeZuloraIdentityText } from './identity.js';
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
    backendModels: ['gemini-3.8-flash', 'gemini-4-hydrogen', 'gemini-3.6-flash'],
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
    backendModels: ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.6-flash'],
    proOnly: true,
    rpmFree: 0,
    rpmPro: 60,
    dailyRequestsFree: 0,
    dailyTokensFree: 0,
    dailySearchesPro: 50,
    maxOutputTokens: 65_536
  },
  'zulora-helium': {
    id: 'zulora-helium',
    backendModels: ['gemini-helium', 'gemini-3.8-flash', 'gemini-3.6-flash'],
    proOnly: true,
    rpmFree: 0,
    rpmPro: 60,
    dailyRequestsFree: 0,
    dailyTokensFree: 0,
    dailySearchesPro: 50,
    maxOutputTokens: 65_536
  },
  'zulora-turbo-lpu': {
    id: 'zulora-turbo-lpu',
    backendProvider: 'groq',
    backendModels: ['llama-3.3-70b-versatile', 'openai/gpt-oss-120b', 'llama-3.1-8b-instant'],
    proOnly: false,
    rpmFree: 10,
    rpmPro: 60,
    dailyRequestsFree: 100,
    dailyTokensFree: 200_000,
    dailySearchesPro: 0,
    maxOutputTokens: 32_768
  }
});

export function extractGatewayApiKey(req) {
  const authHeader = String(req?.headers?.authorization || '').trim();
  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  if (bearerMatch?.[1]) return bearerMatch[1].trim();
  const xApiKey = String(req?.headers?.['x-api-key'] || '').trim();
  if (xApiKey) return xApiKey;
  return '';
}

export async function verifyGatewayApiKey(rawKey) {
  const cleanKey = String(rawKey || '').trim();
  if (!cleanKey || !/^zl_live_[A-Za-z0-9_]+$/i.test(cleanKey)) {
    throw Object.assign(
      new Error('Missing or invalid Zulora API key. Pass Authorization: Bearer zl_live_... or x-api-key header.'),
      { status: 401, code: 'invalid_api_key' }
    );
  }
  const db = getAdminFirestore();
  const keyHash = hashApiKey(cleanKey);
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
      new Error('This API key is inactive/stopped. Activate this key in your Zulora Developer Portal.'),
      { status: 401, code: 'key_inactive' }
    );
  }
  return { db, keyDoc, keyData, uid: String(keyData.uid) };
}

export function listGatewayModels() {
  return Object.values(API_MODELS).map(spec => ({
    id: spec.id,
    object: 'model',
    created: 1700000000,
    owned_by: 'zulora',
    tier: spec.proOnly ? 'pro' : 'free',
    context_window: spec.backendProvider === 'groq' ? 131_072 : 1_000_000,
    max_output_tokens: spec.maxOutputTokens
  }));
}

function extractMessageText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map(part => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object') {
          if (typeof part.text === 'string') return part.text;
          if (typeof part.content === 'string') return part.content;
        }
        return '';
      })
      .filter(Boolean)
      .join('\n');
  }
  if (content && typeof content === 'object' && typeof content.text === 'string') {
    return content.text;
  }
  return String(content || '');
}
const rpmBuckets = new Map();

export function getAdminFirestore() {
  return getAdminFirestoreSafe();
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
  if (clean.includes('turbo') || clean.includes('lpu') || clean.includes('llama')) return API_MODELS['zulora-turbo-lpu'];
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
  const dateKey = todayUtcDate();
  const fallbackPlan = {
    uid,
    email: callerFallback?.email || '',
    displayName: callerFallback?.displayName || '',
    planTier: 'free',
    isPro: false,
    proActivatedAt: null,
    proExpiresAt: null,
    proDurationDays: 0
  };
  if (!hasFirebaseAdminCredentials()) {
    return {
      keys: [],
      usage: { byModel: {}, requests: 0, totalTokens: 0, searches: 0, bonusTokens: 0 },
      dateKey,
      plan: fallbackPlan,
      degraded: true,
      warning: 'Developer API key database credentials are not configured on this server.'
    };
  }
  const db = getAdminFirestore();
  const [keysSnap, usageSnap, plan] = await Promise.all([
    db.collection('api_keys').where('uid', '==', uid).get().catch(() => ({ docs: [] })),
    db.collection('api_key_usage').doc(`${uid}_${dateKey}`).get().catch(() => null),
    getUserPlanDetails(db, uid).catch(() => fallbackPlan)
  ]);

  const rawDocs = Array.isArray(keysSnap?.docs) ? keysSnap.docs : [];
  const keys = rawDocs
    .map(docSnap => {
      const d = docSnap?.data?.() || {};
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

  const usage = usageSnap?.exists ? (usageSnap.data?.() || {}) : {};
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
  dispatchUserWebhookAlert(uid, 'key_revoked', { action: 'stopped', keyPrefix: snap.data()?.keyPrefix || 'zl_live_***' }).catch(() => {});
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

  const keyDocs = Array.isArray(keysSnap?.docs) ? keysSnap.docs : [];
  const usageDocs = Array.isArray(usageSnap?.docs) ? usageSnap.docs : [];
  const userDocs = Array.isArray(usersSnap?.docs) ? usersSnap.docs : [];

  const usersByUid = new Map();
  userDocs.forEach(d => usersByUid.set(d.id, d.data?.() || {}));

  const usageByUid = new Map();
  let requestsToday = 0;
  let inputTokensToday = 0;
  let outputTokensToday = 0;
  let searchesToday = 0;

  usageDocs.forEach(d => {
    const u = d.data?.() || {};
    if (u.uid) usageByUid.set(u.uid, u);
    requestsToday += Number(u.requests || 0);
    inputTokensToday += Number(u.inputTokens || 0);
    outputTokensToday += Number(u.outputTokens || 0);
    searchesToday += Number(u.searches || 0);
  });

  const keys = keyDocs.map(d => {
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
  if (action === 'sync-user-plan' && uid) {
    const rawPlan = String(payload?.plan || payload?.planTier || 'pro').toLowerCase();
    const isUltra = rawPlan.includes('ultra') || rawPlan.includes('max') || rawPlan.includes('enterprise');
    const isProTier = isUltra || rawPlan.includes('pro');
    const normalizedTier = isUltra ? 'ultra' : isProTier ? 'pro' : 'free';
    const planLabel = isUltra ? 'Ultra Pro Max' : isProTier ? 'Pro' : 'Free Tier';
    const now = Date.now();
    await db.collection('users').doc(String(uid)).set({
      plan: normalizedTier,
      tier: normalizedTier,
      planTier: planLabel,
      isPro: isProTier,
      proMax: isUltra,
      planUpdatedAt: now,
      ...(isProTier ? { proActivatedAt: now } : {})
    }, { merge: true });
    const keysSnap = await db.collection('api_keys').where('uid', '==', String(uid)).get().catch(() => ({ docs: [] }));
    const batch = db.batch();
    for (const kDoc of keysSnap.docs || []) {
      batch.set(kDoc.ref, { planTier: normalizedTier, updatedAt: now }, { merge: true });
    }
    if ((keysSnap.docs || []).length > 0) await batch.commit();
    return { ok: true, uid: String(uid), planTier: normalizedTier, syncedKeys: (keysSnap.docs || []).length };
  }
  if (action === 'reset-quota' && uid) {
    const dateKey = todayUtcDate();
    await db.collection('api_key_usage').doc(`${uid}_${dateKey}`).set({
      uid,
      dateKey,
      bonusTokens: FieldValue.increment(Number(bonusTokens) || 100_000),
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

  const lastUserMsg = [...messages].reverse().find(m => m?.role === 'user');
  const lastUserPrompt = extractMessageText(lastUserMsg?.content);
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

  const clientSystemPrompts = messages
    .filter(m => m?.role === 'system' || m?.role === 'developer')
    .map(m => extractMessageText(m.content))
    .filter(Boolean);
  const sysMsg = [
    ZULORA_GATEWAY_IDENTITY_PROMPT,
    ...clientSystemPrompts,
    webContextText ? `LIVE WEB EVIDENCE (cite inline cleanly):\n${webContextText}` : ''
  ].filter(Boolean).join('\n\n');

  const openAiMessages = messages
    .filter(m => m?.role !== 'system' && m?.role !== 'developer')
    .slice(-16)
    .map(m => ({
      role: m?.role === 'assistant' ? 'assistant' : 'user',
      content: extractMessageText(m?.content)
    }));

  const contents = openAiMessages.map(m => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }]
  }));

  const requestedMax = Number(body.max_completion_tokens || body.max_tokens || body.maxOutputTokens) || 8_192;
  const maxOutputTokens = Math.min(requestedMax, spec.maxOutputTokens);
  const temperature = Number.isFinite(Number(body.temperature)) ? Number(body.temperature) : 0.7;

  return {
    db,
    keyDoc,
    uid,
    spec,
    dateKey,
    usageRef,
    contents,
    openAiMessages,
    sysMsg,
    maxOutputTokens,
    temperature,
    searchSources,
    searchCount
  };
}

async function runGroqGateway(ctx, onChunk) {
  const candidates = apiKeyPool.candidates('groq', { includeCooling: true });
  const stream = Boolean(onChunk);
  const payloadMessages = [
    ...(ctx.sysMsg ? [{ role: 'system', content: ctx.sysMsg }] : []),
    ...(ctx.openAiMessages || [])
  ];
  for (const backendModel of ctx.spec.backendModels) {
    for (const { key, index } of candidates) {
      try {
        const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          signal: AbortSignal.timeout(18_000),
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${key}`
          },
          body: JSON.stringify({
            model: backendModel,
            messages: payloadMessages,
            temperature: ctx.temperature,
            max_tokens: ctx.maxOutputTokens,
            stream,
            ...(stream ? { stream_options: { include_usage: true } } : {})
          })
        });
        if (!response.ok) {
          apiKeyPool.failed('groq', index);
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
                const chunk = parsed.choices?.[0]?.delta?.content || '';
                if (chunk) {
                  outputText += chunk;
                  onChunk(chunk);
                }
                if (parsed.usage) {
                  promptTokens = Number(parsed.usage.prompt_tokens || promptTokens);
                  completionTokens = Number(parsed.usage.completion_tokens || completionTokens);
                }
              } catch { /* ignore partial frame */ }
            }
            if (done) break;
          }
        } else {
          const data = await response.json();
          outputText = data.choices?.[0]?.message?.content || '';
          promptTokens = Number(data.usage?.prompt_tokens || 0);
          completionTokens = Number(data.usage?.completion_tokens || 0);
        }
        if (!outputText) continue;
        apiKeyPool.succeeded('groq', index);
        if (!promptTokens) {
          const charsIn = payloadMessages.reduce((s, m) => s + String(m.content || '').length, 0);
          promptTokens = Math.max(1, Math.ceil(charsIn / 4));
        }
        if (!completionTokens) {
          completionTokens = Math.max(1, Math.ceil(outputText.length / 4));
        }
        return { text: sanitizeZuloraIdentityText(outputText), promptTokens, completionTokens, totalTokens: promptTokens + completionTokens };
      } catch {
        apiKeyPool.failed('groq', index);
      }
    }
  }
  throw Object.assign(new Error('Zulora inference cluster is temporarily unavailable. Please retry in a moment.'), { status: 503 });
}

export async function runBackendModelForGateway(ctx, onChunk) {
  if (ctx.spec?.backendProvider === 'groq') {
    return runGroqGateway(ctx, onChunk);
  }
  const taskStartIdx = apiKeyPool.allocateTaskSlot('gemini', { includeCooling: true });
  const candidates = apiKeyPool.candidates('gemini', {
    includeCooling: true,
    preferredStartIndex: taskStartIdx >= 0 ? taskStartIdx : undefined
  });
  const stream = Boolean(onChunk);

  const extractChunkText = parts =>
    (Array.isArray(parts) ? parts : []).filter(p => !p?.thought && typeof p?.text === 'string').map(p => p.text).join('');

  const attemptTimeoutMs = ctx.spec?.proOnly ? 45_000 : 24_000;
  let carriedText = '';
  let carriedPromptTokens = 0;
  let carriedCompletionTokens = 0;

  for (const backendModel of ctx.spec.backendModels) {
    for (const { key, index } of candidates) {
      const endpoint = stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
      const isResumeTurn = Boolean(carriedText.length > 0);
      const turnContents = isResumeTurn
        ? [
            ...ctx.contents,
            { role: 'model', parts: [{ text: carriedText }] },
            { role: 'user', parts: [{ text: `Continue seamlessly from the exact cut-off point below without repeating earlier characters:\n...${carriedText.slice(-3_500)}` }] }
          ]
        : ctx.contents;
      let outputText = '';
      try {
        let response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${backendModel}:${endpoint}`, {
          method: 'POST',
          signal: AbortSignal.timeout(attemptTimeoutMs),
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify({
            contents: turnContents,
            ...(ctx.sysMsg ? { system_instruction: { parts: [{ text: ctx.sysMsg }] } } : {}),
            generationConfig: { temperature: ctx.temperature, maxOutputTokens: ctx.maxOutputTokens }
          })
        });
        if (response.status === 400) {
          response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${backendModel}:${endpoint}`, {
            method: 'POST',
            signal: AbortSignal.timeout(attemptTimeoutMs),
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
            body: JSON.stringify({
              contents: turnContents,
              ...(ctx.sysMsg ? { system_instruction: { parts: [{ text: ctx.sysMsg }] } } : {}),
              generationConfig: { maxOutputTokens: ctx.maxOutputTokens }
            })
          });
        } else if (response.status === 503) {
          await new Promise(r => setTimeout(r, 500));
          response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${backendModel}:${endpoint}`, {
            method: 'POST',
            signal: AbortSignal.timeout(attemptTimeoutMs),
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
            body: JSON.stringify({
              contents: turnContents,
              ...(ctx.sysMsg ? { system_instruction: { parts: [{ text: ctx.sysMsg }] } } : {}),
              generationConfig: { temperature: ctx.temperature, maxOutputTokens: ctx.maxOutputTokens }
            })
          });
        }

        if (response.status === 404) {
          apiKeyPool.advance('gemini', index);
          break;
        }
        if (!response.ok) {
          apiKeyPool.failed('gemini', index);
          continue;
        }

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
                const chunk = extractChunkText(parsed.candidates?.[0]?.content?.parts);
                if (chunk) {
                  outputText += chunk;
                  carriedText += chunk;
                  onChunk(chunk);
                }
                const um = parsed.usageMetadata;
                if (um) {
                  promptTokens = Math.max(promptTokens, Number(um.promptTokenCount || 0));
                  const candOut = Number(um.candidatesTokenCount || 0) + Number(um.thoughtsTokenCount || 0);
                  const inferredOut = !candOut && Number(um.totalTokenCount || 0) > promptTokens
                    ? Number(um.totalTokenCount) - promptTokens
                    : candOut;
                  completionTokens = Math.max(completionTokens, inferredOut);
                }
              } catch { /* ignore partial frame */ }
            }
            if (done) break;
          }
        } else {
          const data = await response.json();
          outputText = extractChunkText(data.candidates?.[0]?.content?.parts);
          if (outputText) carriedText = isResumeTurn ? `${carriedText}${outputText}` : outputText;
          const um = data.usageMetadata || {};
          promptTokens = Number(um.promptTokenCount || 0);
          completionTokens = Number(um.candidatesTokenCount || 0) + Number(um.thoughtsTokenCount || 0);
          if (!completionTokens && Number(um.totalTokenCount || 0) > promptTokens) {
            completionTokens = Number(um.totalTokenCount) - promptTokens;
          }
        }

        if (!outputText && !carriedText) continue;
        apiKeyPool.succeeded('gemini', index);

        const finalText = carriedText || outputText;
        if (!promptTokens) {
          const charsIn = ctx.contents.reduce((s, c) => s + String(c.parts?.[0]?.text || '').length, 0) + ctx.sysMsg.length;
          promptTokens = Math.max(1, Math.ceil(charsIn / 4));
        }
        if (!completionTokens) {
          completionTokens = Math.max(1, Math.ceil(finalText.length / 4));
        }
        const totalIn = carriedPromptTokens + promptTokens;
        const totalOut = carriedCompletionTokens + completionTokens;
        return { text: sanitizeZuloraIdentityText(finalText), promptTokens: totalIn, completionTokens: totalOut, totalTokens: totalIn + totalOut };
      } catch {
        carriedPromptTokens += Math.max(1, Math.ceil((ctx.sysMsg.length + 256) / 4));
        carriedCompletionTokens += Math.ceil(outputText.length / 4);
        apiKeyPool.failed('gemini', index);
      }
    }
  }

  if (carriedText.trim().length > 40) {
    const fallbackIn = carriedPromptTokens || Math.max(1, Math.ceil((ctx.contents.reduce((s, c) => s + String(c.parts?.[0]?.text || '').length, 0) + ctx.sysMsg.length) / 4));
    const fallbackOut = carriedCompletionTokens || Math.max(1, Math.ceil(carriedText.length / 4));
    return { text: sanitizeZuloraIdentityText(carriedText), promptTokens: fallbackIn, completionTokens: fallbackOut, totalTokens: fallbackIn + fallbackOut };
  }

  throw Object.assign(new Error('Zulora inference cluster is temporarily unavailable. Please retry in a moment.'), { status: 503 });
}

export function sanitizeGatewayLogText(raw = '') {
  return String(raw || '')
    .replace(/(zl_live_[A-Za-z0-9_]{4})[A-Za-z0-9_]+/gi, '$1***')
    .replace(/Bearer\s+[A-Za-z0-9._\-]+/gi, 'Bearer [REDACTED]')
    .replace(/(x-api-key|authorization)\s*[:=]\s*[^\s,;]+/gi, '$1: [REDACTED]')
    .replace(/AIza[0-9A-Za-z\-_]{12,}/g, '[REDACTED_KEY]')
    .replace(/gsk_[0-9A-Za-z\-_]{12,}/g, '[REDACTED_KEY]')
    .slice(0, 320);
}

export async function recordGatewayLog(entry = {}) {
  try {
    if (!hasFirebaseAdminCredentials()) return;
    const db = getAdminFirestore();
    const uid = entry.uid ? String(entry.uid) : null;
    const safeErr = sanitizeGatewayLogText(entry.errorMessage || '');
    await db.collection('api_key_logs').add({
      ...(uid ? { uid } : {}),
      ...(entry.keyId ? { keyId: String(entry.keyId) } : {}),
      endpoint: String(entry.endpoint || '/api/v1/chat/completions'),
      status: Number(entry.status || 200),
      latencyMs: Math.max(0, Math.round(Number(entry.latencyMs) || 0)),
      model: String(entry.model || 'zulora-3.5-flash-lite'),
      inputTokens: Math.max(0, Number(entry.inputTokens) || 0),
      outputTokens: Math.max(0, Number(entry.outputTokens) || 0),
      totalTokens: Math.max(0, Number(entry.totalTokens) || (Number(entry.inputTokens) || 0) + (Number(entry.outputTokens) || 0)),
      searchCount: Math.max(0, Number(entry.searchCount) || 0),
      ...(safeErr ? { errorMessage: safeErr } : {}),
      timestamp: Date.now()
    });
  } catch { /* never fail request path because of log persistence */ }
}

export async function dispatchUserWebhookAlert(uid, eventType, details = {}) {
  if (!uid || !hasFirebaseAdminCredentials()) return { delivered: false, reason: 'unavailable' };
  try {
    const db = getAdminFirestore();
    const snap = await db.collection('api_webhook_configs').doc(String(uid)).get();
    if (!snap.exists) return { delivered: false, reason: 'not_configured' };
    const cfg = snap.data() || {};
    const url = String(cfg.webhookUrl || '').trim();
    if (!/^https:\/\//i.test(url)) return { delivered: false, reason: 'invalid_url' };

    const enabledMap = {
      quota_limit: cfg.quotaAlertEnabled !== false,
      failed_request: cfg.failureAlertEnabled !== false,
      key_revoked: cfg.revocationAlertEnabled !== false,
      usage_spike: cfg.spikeAlertEnabled !== false,
      test_alert: true
    };
    if (!enabledMap[eventType]) return { delivered: false, reason: 'rule_disabled' };

    const safePayload = {
      event: eventType,
      source: 'zulora.in',
      timestamp: new Date().toISOString(),
      uid: String(uid),
      details: JSON.parse(sanitizeGatewayLogText(JSON.stringify(details || {})).replace(/\[REDACTED[^\]]*\]/g, 'REDACTED') || '{}')
    };
    const resp = await fetch(url, {
      method: 'POST',
      signal: AbortSignal.timeout(5_000),
      headers: { 'Content-Type': 'application/json', 'X-Zulora-Event': eventType },
      body: JSON.stringify(safePayload)
    });
    return { delivered: resp.ok, status: resp.status };
  } catch (err) {
    return { delivered: false, reason: sanitizeGatewayLogText(err?.message || 'dispatch_failed') };
  }
}

export async function getUserWebhookConfig(uid) {
  const defaults = {
    webhookUrl: '',
    quotaAlertEnabled: true,
    quotaThresholdPercent: 80,
    failureAlertEnabled: true,
    revocationAlertEnabled: true,
    spikeAlertEnabled: true,
    spikeThresholdPerHour: 120,
    updatedAt: null
  };
  if (!uid || !hasFirebaseAdminCredentials()) return defaults;
  try {
    const db = getAdminFirestore();
    const snap = await db.collection('api_webhook_configs').doc(String(uid)).get();
    if (!snap.exists) return defaults;
    return { ...defaults, ...(snap.data() || {}) };
  } catch {
    return defaults;
  }
}

export async function saveUserWebhookConfig(uid, input = {}) {
  const webhookUrl = String(input.webhookUrl || '').trim();
  if (webhookUrl && !/^https:\/\/[^\s]+$/i.test(webhookUrl)) {
    throw Object.assign(new Error('Webhook URL must be a valid HTTPS endpoint.'), { status: 400 });
  }
  const db = getAdminFirestore();
  const payload = {
    uid: String(uid),
    webhookUrl,
    quotaAlertEnabled: Boolean(input.quotaAlertEnabled ?? true),
    quotaThresholdPercent: Math.max(50, Math.min(100, Number(input.quotaThresholdPercent) || 80)),
    failureAlertEnabled: Boolean(input.failureAlertEnabled ?? true),
    revocationAlertEnabled: Boolean(input.revocationAlertEnabled ?? true),
    spikeAlertEnabled: Boolean(input.spikeAlertEnabled ?? true),
    spikeThresholdPerHour: Math.max(10, Math.min(10000, Number(input.spikeThresholdPerHour) || 120)),
    updatedAt: Date.now()
  };
  await db.collection('api_webhook_configs').doc(String(uid)).set(payload, { merge: true });
  return payload;
}

export async function listUserGatewayConsoleExtras(uid) {
  if (!uid || !hasFirebaseAdminCredentials()) {
    return { logs: [], webhooks: await getUserWebhookConfig(uid), billingHistory: [] };
  }
  const db = getAdminFirestore();
  const [logsSnap, webhooks, utrSnap] = await Promise.all([
    db.collection('api_key_logs').where('uid', '==', String(uid)).get().catch(() => ({ docs: [] })),
    getUserWebhookConfig(uid),
    db.collection('utr_requests').where('uid', '==', String(uid)).get().catch(() => ({ docs: [] }))
  ]);

  const logs = (Array.isArray(logsSnap?.docs) ? logsSnap.docs : [])
    .map(docSnap => {
      const d = docSnap.data?.() || {};
      return {
        id: docSnap.id,
        timestamp: Number(d.timestamp || 0),
        endpoint: String(d.endpoint || '/api/v1/chat/completions'),
        status: Number(d.status || 200),
        latencyMs: Number(d.latencyMs || 0),
        model: String(d.model || 'zulora-3.5-flash-lite'),
        inputTokens: Number(d.inputTokens || 0),
        outputTokens: Number(d.outputTokens || 0),
        errorMessage: d.errorMessage ? sanitizeGatewayLogText(d.errorMessage) : ''
      };
    })
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, 50);

  const billingHistory = (Array.isArray(utrSnap?.docs) ? utrSnap.docs : [])
    .map(docSnap => {
      const d = docSnap.data?.() || {};
      return {
        id: docSnap.id,
        date: Number(d.createdAt || d.updatedAt || 0),
        plan: String(d.plan || d.planTier || 'Pro Plan'),
        amount: d.amount ? `₹${d.amount}` : 'Pro Subscription',
        reference: sanitizeGatewayLogText(String(d.utr || docSnap.id)),
        status: String(d.status || 'submitted')
      };
    })
    .sort((a, b) => b.date - a.date)
    .slice(0, 20);

  return { logs, webhooks, billingHistory };
}

export async function recordGatewayUsage(ctx, usage, latencyMs = 0) {
  const { db, keyDoc, uid, spec, dateKey, usageRef, searchCount } = ctx;
  const now = Date.now();
  const inTok = Math.max(0, Number(usage.promptTokens || 0));
  const outTok = Math.max(0, Number(usage.completionTokens || 0));
  const totTok = Math.max(inTok + outTok, Number(usage.totalTokens || 0));
  const inc = FieldValue.increment;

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
      endpoint: '/api/v1/chat/completions',
      status: 200,
      latencyMs: Math.max(0, Math.round(Number(latencyMs) || 0)),
      model: spec.id,
      inputTokens: inTok,
      outputTokens: outTok,
      totalTokens: totTok,
      searchCount,
      timestamp: now
    })
  ]);
}
