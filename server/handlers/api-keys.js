/**
 * api-keys.js — Developer API Key CRUD + Admin Telemetry Endpoint (/api/api-keys)
 */

import {
  ADMIN_EMAILS,
  activateUserApiKey,
  adminMutateKey,
  createUserApiKey,
  deleteUserApiKey,
  dispatchUserWebhookAlert,
  getAdminGatewayOverview,
  listUserApiKeysAndUsage,
  listUserGatewayConsoleExtras,
  saveUserWebhookConfig,
  stopUserApiKey,
  verifyCallerUser
} from './apiKeysStore.js';

function respond(res, status, payload) {
  if (!res.destroyed && !res.writableEnded) {
    res.setHeader('Content-Type', 'application/json');
    res.status(status).json(payload);
  }
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') {
    res.setHeader('Allow', 'GET, POST, PATCH, DELETE, OPTIONS');
    return respond(res, 204, { ok: true });
  }

  try {
    const caller = await verifyCallerUser(req);
    if (!caller) {
      return respond(res, 401, { error: 'Sign in required to manage Zulora API keys.' });
    }

    let body = req.body || {};
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch {
        return respond(res, 400, { error: 'Invalid JSON request body.' });
      }
    }

    const isAdminQuery = Boolean(req.query?.admin === '1' || req.query?.admin === 'true' || body.admin);
    if (isAdminQuery) {
      const callerEmail = String(caller.email || '').toLowerCase().trim();
      if (!ADMIN_EMAILS.has(callerEmail)) {
        return respond(res, 403, { error: 'Admin access required.' });
      }
      if (req.method === 'GET') {
        const overview = await getAdminGatewayOverview();
        return respond(res, 200, { ok: true, ...overview });
      }
      if (req.method === 'POST' || req.method === 'PATCH') {
        const out = await adminMutateKey(body.action, {
          keyId: body.keyId,
          uid: body.uid,
          bonusTokens: body.bonusTokens
        });
        return respond(res, 200, out);
      }
    }

    if (req.method === 'GET') {
      const [data, extras] = await Promise.all([
        listUserApiKeysAndUsage(caller.uid, caller),
        listUserGatewayConsoleExtras(caller.uid).catch(() => ({ logs: [], webhooks: {}, billingHistory: [] }))
      ]);
      return respond(res, 200, { ok: true, ...data, ...extras });
    }

    if (req.method === 'POST') {
      const action = String(body.action || 'create').toLowerCase();
      if (action === 'activate') {
        const out = await activateUserApiKey(caller.uid, String(body.keyId || ''));
        return respond(res, 200, out);
      }
      if (action === 'stop') {
        const out = await stopUserApiKey(caller.uid, String(body.keyId || ''));
        return respond(res, 200, out);
      }
      if (action === 'save-webhooks') {
        const saved = await saveUserWebhookConfig(caller.uid, body.webhooks || body);
        return respond(res, 200, { ok: true, webhooks: saved });
      }
      if (action === 'test-webhook') {
        const result = await dispatchUserWebhookAlert(caller.uid, 'test_alert', { message: 'Zulora Developer Console webhook connectivity test.' });
        return respond(res, 200, { ok: true, result });
      }
      const created = await createUserApiKey(caller.uid, caller.email, caller.displayName, body.label);
      return respond(res, 201, { ok: true, ...created });
    }

    if (req.method === 'PATCH') {
      const out = body.isActive
        ? await activateUserApiKey(caller.uid, String(body.keyId || ''))
        : await stopUserApiKey(caller.uid, String(body.keyId || ''));
      return respond(res, 200, out);
    }

    if (req.method === 'DELETE') {
      const keyId = String(body.keyId || req.query?.keyId || '');
      const out = await deleteUserApiKey(caller.uid, keyId);
      return respond(res, 200, out);
    }

    res.setHeader('Allow', 'GET, POST, PATCH, DELETE, OPTIONS');
    return respond(res, 405, { error: 'Method not allowed.' });
  } catch (error) {
    console.error('[api-keys] Error:', error);
    const status = Number.isInteger(error?.status) && error.status >= 400 && error.status < 600
      ? error.status
      : 500;
    return respond(res, status, {
      error: error?.message || 'API key operation failed.',
      ...(error?.code ? { code: error.code } : {})
    });
  }
}
