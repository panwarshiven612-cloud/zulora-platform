/**
 * play-verify.js — Google Play Billing Verification & Queue Handler (/api/payments/play-verify)
 * ============================================================================================
 * Records Google Play Billing subscription receipts submitted from the Capacitor Android app
 * so digital Pro / Ultra Pro Max subscriptions flow through compliant Android Play Billing.
 */

import { getAdminFirestoreSafe } from '../firebaseAdmin.js';
import { verifyRequestUser } from '../ai.js';

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); }
    catch { return res.status(400).json({ error: 'Invalid JSON request.' }); }
  }

  try {
    const uid = await verifyRequestUser(req);
    if (!uid) {
      return res.status(401).json({ error: 'Sign in before verifying a Google Play subscription.' });
    }

    const productId = String(body?.productId || '').trim();
    const purchaseToken = String(body?.purchaseToken || '').trim();
    const orderId = String(body?.orderId || '').trim();
    const planTier = productId.includes('ultra') ? 'ultra' : 'pro';

    if (!productId || !purchaseToken) {
      return res.status(400).json({ error: 'Missing Google Play productId or purchaseToken.' });
    }

    const db = getAdminFirestoreSafe();
    const now = Date.now();
    await db.collection('payments').doc('play_logs').collection('entries').add({
      uid,
      email: String(body?.email || '').trim(),
      productId,
      planTier,
      orderId,
      purchaseTokenPreview: `${purchaseToken.slice(0, 12)}***`,
      purchaseTokenHashLength: purchaseToken.length,
      platform: 'android',
      status: 'pending_verification',
      createdAt: now
    });

    await db.collection('transactions').add({
      userId: uid,
      email: String(body?.email || '').trim(),
      plan: planTier === 'ultra' ? 'Ultra Pro Max' : 'Pro',
      amount: planTier === 'ultra' ? 599 : 299,
      utr: orderId || `GP-${now.toString(36).toUpperCase()}`,
      source: 'google_play_billing',
      productId,
      status: 'pending',
      createdAt: now
    }).catch(() => {});

    return res.status(200).json({
      ok: true,
      status: 'pending_verification',
      planTier,
      message: 'Google Play subscription receipt recorded. Activation updates automatically once Play billing validation clears.'
    });
  } catch (error) {
    return res.status(error?.status || 500).json({
      error: error?.message || 'Could not process Google Play purchase receipt.'
    });
  }
}
