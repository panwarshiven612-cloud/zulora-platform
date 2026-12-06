import { getTokenUsageStatus, verifyRequestUser } from './ai.js';

const reply = (res, status, payload) => {
  if (res.destroyed || res.writableEnded) return;
  res.setHeader('Content-Type', 'application/json');
  return res.status(status).json(payload);
};

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') {
    res.setHeader('Allow', 'GET, OPTIONS');
    return reply(res, 204, { ok: true });
  }
  if (req.method !== 'GET') {
    return reply(res, 405, { error: 'Method not allowed.' });
  }
  try {
    let uid = null;
    try {
      uid = await verifyRequestUser(req);
    } catch (authError) {
      console.warn('[/api/limits] Auth verification fallback:', authError?.message || authError);
      return reply(res, 401, { usage: null, error: 'Invalid or expired authentication token.' });
    }
    if (!uid) {
      return reply(res, 401, { usage: null, error: 'Sign in to view usage.' });
    }
    const usage = await getTokenUsageStatus(uid);
    return reply(res, 200, { ok: true, usage });
  } catch (error) {
    console.warn('[/api/limits] Rolling usage status fallback:', error?.message || error);
    return reply(res, 200, {
      ok: true,
      usage: null,
      degraded: true,
      error: 'Rolling usage metrics are temporarily unavailable.'
    });
  }
}
