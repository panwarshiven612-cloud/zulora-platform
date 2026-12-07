/**
 * notifications-send.js — Firebase Cloud Messaging (FCM) Server Dispatch (/api/notifications/send)
 * =================================================================================================
 * Uses modular firebase-admin v14 helpers, loads device tokens from Firestore (or request payload),
 * supports single-user push and Admin broadcast audiences ('all' | 'pro'), and prunes stale tokens.
 */

import { verifyRequestUser, verifyUserClaims } from './ai.js';
import { FieldValue, getAdminFirestoreSafe, getAdminMessagingSafe } from './firebaseAdmin.js';

const ADMIN_EMAILS = new Set(['panwarshiven612@gmail.com', 'zulora.help@gmail.com']);

function respond(res, status, payload) {
  if (!res.destroyed && !res.writableEnded) {
    res.setHeader('Content-Type', 'application/json');
    res.status(status).json(payload);
  }
}

function collectTokensFromUser(userData, tokenSet) {
  if (!userData || typeof userData !== 'object') return;
  if (typeof userData.fcmToken === 'string' && userData.fcmToken.trim()) {
    tokenSet.add(userData.fcmToken.trim());
  }
  if (Array.isArray(userData.fcmTokens)) {
    userData.fcmTokens.forEach(t => {
      if (typeof t === 'string' && t.trim()) tokenSet.add(t.trim());
    });
  }
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') {
    res.setHeader('Allow', 'POST, OPTIONS');
    return respond(res, 204, { ok: true });
  }
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, OPTIONS');
    return respond(res, 405, { error: 'Method not allowed.' });
  }

  try {
    let body = req.body || {};
    if (typeof body === 'string') {
      try { body = JSON.parse(body); }
      catch { return respond(res, 400, { error: 'Invalid JSON request body.' }); }
    }

    const authHeader = String(req.headers.authorization || '');
    const cronSecret = String(process.env.CRON_SECRET || process.env.ZULORA_INTERNAL_SECRET || '').trim();
    const isInternalAuthorized = Boolean(cronSecret && authHeader === `Bearer ${cronSecret}`);

    let claims = null;
    let verifiedUid = null;
    if (!isInternalAuthorized) {
      claims = await verifyUserClaims(req).catch(() => null);
      verifiedUid = claims?.uid || (await verifyRequestUser(req).catch(() => null));
      if (!verifiedUid) {
        return respond(res, 401, { error: 'Sign in required to send push notifications.' });
      }
    }

    const isBroadcast = Boolean(body.broadcast);
    const audience = String(body.audience || 'all').toLowerCase();
    const callerEmail = String(claims?.email || '').toLowerCase().trim();
    if (isBroadcast && !isInternalAuthorized && !ADMIN_EMAILS.has(callerEmail)) {
      return respond(res, 403, { error: 'Administrator access required for broadcast notifications.' });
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

    const db = getAdminFirestoreSafe();
    const messaging = getAdminMessagingSafe();

    const tokenSet = new Set();
    if (typeof body.token === 'string' && body.token.trim()) tokenSet.add(body.token.trim());
    if (Array.isArray(body.tokens)) {
      body.tokens.forEach(t => {
        if (typeof t === 'string' && t.trim()) tokenSet.add(t.trim());
      });
    }

    if (isBroadcast) {
      const usersSnap = await db.collection('users').limit(500).get().catch(() => ({ docs: [] }));
      const docs = Array.isArray(usersSnap?.docs) ? usersSnap.docs : [];
      for (const docSnap of docs) {
        const u = docSnap?.data?.() || {};
        const tierStr = String(u.planTier || u.tier || '').toLowerCase();
        const userIsPro = Boolean(u.isPro) || tierStr.includes('pro') || tierStr.includes('ultra');
        if (audience === 'pro' && !userIsPro) continue;
        collectTokensFromUser(u, tokenSet);
      }
    } else if (targetUid) {
      const [userSnap, settingsSnap] = await Promise.all([
        db.collection('users').doc(targetUid).get().catch(() => null),
        db.collection('users').doc(targetUid).collection('settings').doc('fcm_token').get().catch(() => null)
      ]);
      collectTokensFromUser(userSnap?.data?.() || {}, tokenSet);
      const settingsToken = settingsSnap?.data?.()?.token;
      if (typeof settingsToken === 'string' && settingsToken.trim()) tokenSet.add(settingsToken.trim());
    }

    const tokens = Array.from(tokenSet);
    if (!tokens.length) {
      return respond(res, 200, {
        ok: true,
        sentCount: 0,
        failedCount: 0,
        noTokens: true,
        message: 'No registered FCM device tokens found yet.'
      });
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
      try {
        const messageId = await messaging.send({ token: tokens[0], ...baseMessage });
        return respond(res, 200, { ok: true, sentCount: 1, failedCount: 0, messageId });
      } catch (singleErr) {
        const code = singleErr?.code || 'send_failed';
        if ((code === 'messaging/registration-token-not-registered' || code === 'messaging/invalid-registration-token') && targetUid && !isBroadcast) {
          await db.collection('users').doc(targetUid).set({
            fcmTokens: FieldValue.arrayRemove(tokens[0])
          }, { merge: true }).catch(() => {});
        }
        return respond(res, 200, {
          ok: true,
          sentCount: 0,
          failedCount: 1,
          errorCode: code,
          message: singleErr?.message || 'Push token is no longer active.'
        });
      }
    }

    // FCM sendEachForMulticast supports up to 500 tokens per batch
    let sentCount = 0;
    let failedCount = 0;
    const invalidTokens = [];
    const errors = [];

    for (let offset = 0; offset < tokens.length; offset += 500) {
      const slice = tokens.slice(offset, offset + 500);
      const batch = await messaging.sendEachForMulticast({ tokens: slice, ...baseMessage });
      sentCount += Number(batch.successCount || 0);
      failedCount += Number(batch.failureCount || 0);
      (Array.isArray(batch.responses) ? batch.responses : []).forEach((r, idx) => {
        if (!r.success) {
          const code = r.error?.code || 'unknown';
          if (errors.length < 10) {
            errors.push({ index: offset + idx, code, message: r.error?.message || 'Send failed' });
          }
          if (code === 'messaging/registration-token-not-registered' || code === 'messaging/invalid-registration-token') {
            invalidTokens.push(slice[idx]);
          }
        }
      });
    }

    if (invalidTokens.length && targetUid && !isBroadcast) {
      await db.collection('users').doc(targetUid).set({
        fcmTokens: FieldValue.arrayRemove(...invalidTokens)
      }, { merge: true }).catch(() => {});
    }

    return respond(res, 200, {
      ok: sentCount > 0 || tokens.length === 0,
      sentCount,
      failedCount,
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
