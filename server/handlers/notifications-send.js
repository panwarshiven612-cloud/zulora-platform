/**
 * notifications-send.js — Firebase Cloud Messaging (FCM) Server Dispatch (/api/notifications/send)
 * =================================================================================================
 * Initializes firebase-admin cleanly, loads device tokens from Firestore (or request payload),
 * sends via admin.messaging().send() / sendEachForMulticast(), and prunes stale registration tokens.
 */

import admin from 'firebase-admin';
import { verifyRequestUser } from './ai.js';

function getAdminApp() {
  if (admin.apps.length > 0) return admin.app();
  const projectId = process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || 'zulora-al';
  const clientEmail = process.env.FIREBASE_ADMIN_CLIENT_EMAIL || process.env.FIREBASE_CLIENT_EMAIL || '';
  const privateKey = String(process.env.FIREBASE_ADMIN_PRIVATE_KEY || process.env.FIREBASE_PRIVATE_KEY || '').replace(/\\n/g, '\n');

  if (!clientEmail || !privateKey) {
    throw Object.assign(
      new Error('Firebase Admin credentials (FIREBASE_ADMIN_CLIENT_EMAIL / FIREBASE_ADMIN_PRIVATE_KEY) are missing on server.'),
      { status: 503 }
    );
  }

  return admin.initializeApp({
    credential: admin.credential.cert({ projectId, clientEmail, privateKey }),
    projectId
  });
}

function respond(res, status, payload) {
  if (!res.destroyed && !res.writableEnded) res.status(status).json(payload);
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return respond(res, 405, { error: 'Method not allowed.' });
  }

  let body = req.body || {};
  if (typeof body === 'string') {
    try { body = JSON.parse(body); }
    catch { return respond(res, 400, { error: 'Invalid JSON request body.' }); }
  }

  // Authenticate caller via Firebase ID token or server webhook secret
  const authHeader = String(req.headers.authorization || '');
  const cronSecret = String(process.env.CRON_SECRET || process.env.ZULORA_INTERNAL_SECRET || '').trim();
  const isInternalAuthorized = Boolean(cronSecret && authHeader === `Bearer ${cronSecret}`);

  let verifiedUid = null;
  if (!isInternalAuthorized) {
    verifiedUid = await verifyRequestUser(req).catch(() => null);
    if (!verifiedUid) {
      return respond(res, 401, { error: 'Sign in required to send push notifications.' });
    }
  }

  const targetUid = isInternalAuthorized && body.uid ? String(body.uid) : (verifiedUid || String(body.uid || ''));
  const title = String(body.title || 'Zulora AI').slice(0, 120);
  const messageBody = String(body.body || 'Your Zulora AI update is ready.').slice(0, 500);
  const targetUrl = String(body.url || (body.sessionId ? `/dashboard?session=${encodeURIComponent(String(body.sessionId))}` : '/dashboard'));
  const rawData = (body.data && typeof body.data === 'object') ? body.data : {};
  const dataPayload = Object.fromEntries(
    Object.entries({
      ...rawData,
      url: targetUrl,
      ...(body.sessionId ? { sessionId: String(body.sessionId) } : {}),
      sentAt: String(Date.now())
    }).map(([k, v]) => [String(k), String(v)])
  );

  try {
    const app = getAdminApp();
    const db = app.firestore();
    const messaging = app.messaging();

    // Collect registration tokens from payload + Firestore
    const tokenSet = new Set();
    if (typeof body.token === 'string' && body.token.trim()) tokenSet.add(body.token.trim());
    if (Array.isArray(body.tokens)) {
      body.tokens.forEach(t => {
        if (typeof t === 'string' && t.trim()) tokenSet.add(t.trim());
      });
    }

    if (targetUid) {
      const [userSnap, settingsSnap] = await Promise.all([
        db.collection('users').doc(targetUid).get().catch(() => null),
        db.collection('users').doc(targetUid).collection('settings').doc('fcm_token').get().catch(() => null)
      ]);
      const userData = userSnap?.data?.() || {};
      if (typeof userData.fcmToken === 'string' && userData.fcmToken.trim()) tokenSet.add(userData.fcmToken.trim());
      if (Array.isArray(userData.fcmTokens)) {
        userData.fcmTokens.forEach(t => { if (typeof t === 'string' && t.trim()) tokenSet.add(t.trim()); });
      }
      const settingsToken = settingsSnap?.data?.()?.token;
      if (typeof settingsToken === 'string' && settingsToken.trim()) tokenSet.add(settingsToken.trim());
    }

    const tokens = Array.from(tokenSet);
    if (!tokens.length) {
      return respond(res, 404, { error: 'No registered FCM device tokens found for this user.' });
    }

    const baseMessage = {
      notification: { title, body: messageBody },
      data: dataPayload,
      webpush: {
        headers: { Urgency: 'high' },
        fcmOptions: { link: targetUrl },
        notification: {
          title,
          body: messageBody,
          icon: '/favicon.ico',
          badge: '/favicon.ico',
          tag: body.sessionId ? `zulora-complete-${body.sessionId}` : 'zulora-push'
        }
      }
    };

    if (tokens.length === 1) {
      const messageId = await messaging.send({ token: tokens[0], ...baseMessage });
      return respond(res, 200, { ok: true, sentCount: 1, failedCount: 0, messageId });
    }

    const batch = await messaging.sendEachForMulticast({ tokens, ...baseMessage });
    const invalidTokens = [];
    const errors = [];
    batch.responses.forEach((r, idx) => {
      if (!r.success) {
        const code = r.error?.code || 'unknown';
        errors.push({ index: idx, code, message: r.error?.message || 'Send failed' });
        if (code === 'messaging/registration-token-not-registered' || code === 'messaging/invalid-registration-token') {
          invalidTokens.push(tokens[idx]);
        }
      }
    });

    if (invalidTokens.length && targetUid) {
      await db.collection('users').doc(targetUid).set({
        fcmTokens: admin.firestore.FieldValue.arrayRemove(...invalidTokens)
      }, { merge: true }).catch(() => {});
    }

    if (errors.length) {
      console.warn('[notifications-send] Partial/failed FCM multicast delivery:', errors);
    }

    return respond(res, batch.successCount > 0 ? 200 : 502, {
      ok: batch.successCount > 0,
      sentCount: batch.successCount,
      failedCount: batch.failureCount,
      prunedTokens: invalidTokens.length,
      ...(errors.length ? { errors } : {})
    });
  } catch (error) {
    console.error('[notifications-send] FCM error:', error);
    return respond(res, error?.status || 500, {
      error: error?.message || 'Failed to deliver FCM push notification.'
    });
  }
}
