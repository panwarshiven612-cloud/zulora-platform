/**
 * firebaseAdmin.js — Shared Modular Firebase Admin v14 Helper
 * =============================================================
 * Compatible with firebase-admin v12–v14+ ESM exports (getApps, getApp,
 * initializeApp, cert, getFirestore, FieldValue, getMessaging).
 * Avoids removed legacy properties like admin.apps.length.
 */

import { cert, getApp, getApps, initializeApp } from 'firebase-admin/app';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';

export { FieldValue };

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
  } catch { /* fallback to base64 JSON */ }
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

export function hasFirebaseAdminCredentials() {
  const { clientEmail, privateKey } = resolveFirebaseAdminConfig();
  return Boolean(clientEmail && privateKey);
}

export function getAdminAppSafe() {
  try {
    const existingApps = getApps();
    if (Array.isArray(existingApps) && existingApps.length > 0) {
      return existingApps[0];
    }
    const { projectId, clientEmail, privateKey } = resolveFirebaseAdminConfig();
    if (!clientEmail || !privateKey) {
      throw Object.assign(
        new Error('Server database credentials are not configured. Set FIREBASE_SERVICE_ACCOUNT or FIREBASE_ADMIN_CLIENT_EMAIL / FIREBASE_ADMIN_PRIVATE_KEY.'),
        { status: 503, code: 'database_unavailable' }
      );
    }
    return initializeApp({
      credential: cert({ projectId, clientEmail, privateKey }),
      projectId
    });
  } catch (err) {
    if (err?.code === 'app/duplicate-app' || String(err?.message || '').includes('already exists')) {
      return getApp();
    }
    if (err?.status) throw err;
    throw Object.assign(
      new Error(`Database initialization failed: ${err?.message || 'Unknown error'}`),
      { status: 503, code: 'database_unavailable' }
    );
  }
}

export function getAdminFirestoreSafe() {
  const app = getAdminAppSafe();
  return getFirestore(app);
}

export function getAdminMessagingSafe() {
  const app = getAdminAppSafe();
  return getMessaging(app);
}
