/**
 * api-keys.js — Developer API Key CRUD + Admin Telemetry Endpoint (/api/api-keys)
 */

import {
  ADMIN_EMAILS,
  activateUserApiKey,
  adminMutateKey,
  createUserApiKey,
  deleteUserApiKey,
  getAdminGatewayOverview,
  listUserApiKeysAndUsage,
  stopUserApiKey,
  verifyCallerUser
} from './apiKeysStore.js';

function respond(res, status, payload) {
  if (!res.destroyed && !res.writableEnded) res.status(status).json(payload);
}

export default async function handler(req, res) {
  const caller = await verifyCallerUser(req);
  if (!caller) {
    return respond(res, 401, { error: 'Sign in required to manage Zulora API keys.' });
  }

  let body = req.body || {};
  if (typeof body === 'string') {
    try { body = JSON.parse(body); }
    catch { return respond(res, 400, { error: 'Invalid JSON request body.' }); }
  }

  try {
    const isAdminQuery = Boolean(req.query?.admin === '1' || req.query?.admin === 'true' || body.admin);
    if (isAdminQuery) {
      if (!ADMIN_EMAILS.has(caller.email)) {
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
      const data = await listUserApiKeysAndUsage(caller.uid);
      return respond(res, 200, { ok: true, ...data });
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

    res.setHeader('Allow', 'GET, POST, PATCH, DELETE');
    return respond(res, 405, { error: 'Method not allowed.' });
  } catch (error) {
    console.error('[api-keys] Error:', error);
    return respond(res, error?.status || 500, { error: error?.message || 'API key operation failed.' });
  }
}
