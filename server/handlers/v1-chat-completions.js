/**
 * v1-chat-completions.js — Zulora Public OpenAI-Compatible API Gateway (/api/v1/chat/completions)
 */

import {
  executeGatewayChat,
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
  try {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');

    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }
    if (req.method !== 'POST') {
      return sendError(res, 405, 'Method not allowed. Use POST /api/v1/chat/completions.');
    }

    const authHeader = String(req.headers.authorization || '');
    const match = authHeader.match(/^Bearer\s+(zl_live_[A-Za-z0-9_]+)$/i);
    if (!match?.[1]) {
      return sendError(res, 401, 'Missing or invalid Zulora API key. Pass Authorization: Bearer zl_live_...', 'authentication_error', 'missing_api_key');
    }

    let body = req.body || {};
    if (typeof body === 'string') {
      try { body = JSON.parse(body); }
      catch { return sendError(res, 400, 'Malformed JSON request payload.'); }
    }

    let ctx;
    try {
      ctx = await executeGatewayChat({ rawKey: match[1], body });
    } catch (err) {
      return sendError(res, err?.status || 401, err?.message || 'API gateway request rejected.', err?.status === 401 ? 'authentication_error' : 'rate_limit_error', err?.code || null, err?.retryAfter || null);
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
      await recordGatewayUsage(ctx, usage);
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
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify({ error: { message: err?.message || 'Stream failed.', type: 'server_error' } })}\n\n`);
        res.end();
      }
      return;
    }
  }

  try {
    const usage = await runBackendModelForGateway(ctx, null);
    await recordGatewayUsage(ctx, usage);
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
    return sendError(res, err?.status || 503, err?.message || 'Zulora API inference failed.', 'server_error');
  }
  } catch (outerErr) {
    console.error('[v1-chat-completions] Unexpected error:', outerErr);
    return sendError(res, outerErr?.status || 500, outerErr?.message || 'Internal API gateway error.', 'server_error');
  }
}
