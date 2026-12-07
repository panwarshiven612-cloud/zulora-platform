/**
 * v1-models.js — OpenAI-Compatible Models List Endpoint (/api/v1/models)
 */

import {
  extractGatewayApiKey,
  listGatewayModels,
  verifyGatewayApiKey
} from './apiKeysStore.js';

function respond(res, status, payload) {
  if (!res.destroyed && !res.writableEnded) {
    res.setHeader('Content-Type', 'application/json');
    res.status(status).json(payload);
  }
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, x-api-key, Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }
  if (req.method !== 'GET') {
    return respond(res, 405, {
      error: { message: 'Method not allowed. Use GET /api/v1/models.', type: 'invalid_request_error' }
    });
  }

  try {
    const rawKey = extractGatewayApiKey(req);
    await verifyGatewayApiKey(rawKey);
    return respond(res, 200, {
      object: 'list',
      data: listGatewayModels()
    });
  } catch (err) {
    return respond(res, err?.status || 401, {
      error: {
        message: err?.message || 'Authentication required.',
        type: err?.status === 403 ? 'permission_error' : 'authentication_error',
        ...(err?.code ? { code: err.code } : {})
      }
    });
  }
}
