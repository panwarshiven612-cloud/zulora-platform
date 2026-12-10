/**
 * v1-chat-completions.js — Zulora Public OpenAI-Compatible API Gateway (/api/v1/chat/completions)
 */

import {
  dispatchUserWebhookAlert,
  executeGatewayChat,
  extractGatewayApiKey,
  recordGatewayLog,
  recordGatewayUsage,
  runBackendModelForGateway
} from './apiKeysStore.js';

export const config = { maxDuration: 120 };

function sendError(res, status, message, type = 'invalid_request_error', code = null, retryAfter = null) {
  if (retryAfter) res.setHeader('Retry-After', String(retryAfter));
  if (!res.destroyed && !res.writableEnded) {
    res.status(status).json({ error: { message, type, ...(code ? { code } : {}) } });
  }
}

export default async function handler(req, res) {
  const reqStartedAt = Date.now();
  try {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, x-api-key, Content-Type');

    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }
    if (req.method !== 'POST') {
      return sendError(res, 405, 'Method not allowed. Use POST /api/v1/chat/completions.');
    }

    const rawKey = extractGatewayApiKey(req);
    if (!/^zl_live_[A-Za-z0-9_]+$/i.test(rawKey)) {
      return sendError(res, 401, 'Missing or invalid Zulora API key. Pass Authorization: Bearer zl_live_... or x-api-key header.', 'authentication_error', 'missing_api_key');
    }

    let body = req.body || {};
    if (typeof body === 'string') {
      try { body = JSON.parse(body); }
      catch { return sendError(res, 400, 'Malformed JSON request payload.'); }
    }

    let ctx;
    try {
      ctx = await executeGatewayChat({ rawKey, body });
    } catch (err) {
      const errStatus = err?.status || 401;
      recordGatewayLog({
        uid: err?.uid || null,
        endpoint: '/api/v1/chat/completions',
        status: errStatus,
        latencyMs: Date.now() - reqStartedAt,
        model: String(body?.model || body?.modelId || 'zulora-3.5-flash-lite'),
        errorMessage: err?.message || 'API gateway request rejected.'
      }).catch(() => {});
      if (err?.uid && errStatus === 429) {
        dispatchUserWebhookAlert(err.uid, 'quota_limit', { model: body?.model || 'zulora-3.5-flash-lite', code: err?.code }).catch(() => {});
      }
      return sendError(res, errStatus, err?.message || 'API gateway request rejected.', errStatus === 401 ? 'authentication_error' : 'rate_limit_error', err?.code || null, err?.retryAfter || null);
    }

  const completionId = `chatcmpl-zl-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  const created = Math.floor(Date.now() / 1000);
  res.setHeader('X-Zulora-Model', ctx.spec.id);

  if (body.stream) {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const writeChunk = chunk => {
      if (res.destroyed || res.writableEnded) return;
      const frame = {
        id: completionId,
        object: 'chat.completion.chunk',
        created,
        model: ctx.spec.id,
        choices: [{ index: 0, delta: { content: chunk }, finish_reason: null }]
      };
      res.write(`data: ${JSON.stringify(frame)}\n\n`);
      res.flush?.();
    };

    try {
      const usage = await runBackendModelForGateway(ctx, writeChunk);
      await recordGatewayUsage(ctx, usage, Date.now() - reqStartedAt);
      res.write(`data: ${JSON.stringify({
        id: completionId,
        object: 'chat.completion.chunk',
        created,
        model: ctx.spec.id,
        choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
        usage: {
          prompt_tokens: usage.promptTokens,
          completion_tokens: usage.completionTokens,
          total_tokens: usage.totalTokens
        },
        ...(ctx.searchSources.length ? { sources: ctx.searchSources } : {})
      })}\n\n`);
      res.write('data: [DONE]\n\n');
      return res.end();
    } catch (err) {
      recordGatewayLog({
        uid: ctx.uid,
        keyId: ctx.keyDoc?.id,
        endpoint: '/api/v1/chat/completions',
        status: err?.status || 500,
        latencyMs: Date.now() - reqStartedAt,
        model: ctx.spec?.id,
        errorMessage: err?.message || 'Stream failed.'
      }).catch(() => {});
      dispatchUserWebhookAlert(ctx.uid, 'failed_request', { endpoint: '/api/v1/chat/completions', status: err?.status || 500 }).catch(() => {});
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify({ error: { message: err?.message || 'Stream failed.', type: 'server_error' } })}\n\n`);
        res.end();
      }
      return;
    }
  }

  try {
    const usage = await runBackendModelForGateway(ctx, null);
    await recordGatewayUsage(ctx, usage, Date.now() - reqStartedAt);
    return res.status(200).json({
      id: completionId,
      object: 'chat.completion',
      created,
      model: ctx.spec.id,
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: usage.text },
          finish_reason: 'stop'
        }
      ],
      usage: {
        prompt_tokens: usage.promptTokens,
        completion_tokens: usage.completionTokens,
        total_tokens: usage.totalTokens
      },
      ...(ctx.searchSources.length ? { sources: ctx.searchSources } : {})
    });
  } catch (err) {
    recordGatewayLog({
      uid: ctx.uid,
      keyId: ctx.keyDoc?.id,
      endpoint: '/api/v1/chat/completions',
      status: err?.status || 503,
      latencyMs: Date.now() - reqStartedAt,
      model: ctx.spec?.id,
      errorMessage: err?.message || 'Zulora API inference failed.'
    }).catch(() => {});
    dispatchUserWebhookAlert(ctx.uid, 'failed_request', { endpoint: '/api/v1/chat/completions', status: err?.status || 503 }).catch(() => {});
    return sendError(res, err?.status || 503, err?.message || 'Zulora API inference failed.', 'server_error');
  }
  } catch (outerErr) {
    console.error('[v1-chat-completions] Unexpected error:', outerErr);
    return sendError(res, outerErr?.status || 500, outerErr?.message || 'Internal API gateway error.', 'server_error');
  }
}
