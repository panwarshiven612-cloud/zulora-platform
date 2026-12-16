import aiHandler from '../server/handlers/ai.js';
import apiKeysHandler from '../server/handlers/api-keys.js';
import limitsHandler from '../server/handlers/limits.js';
import mediaDownloadHandler from '../server/handlers/media-download.js';
import notificationsSendHandler from '../server/handlers/notifications-send.js';
import paymentUtrHandler from '../server/handlers/payments/utr.js';
import paymentPlayVerifyHandler from '../server/handlers/payments/play-verify.js';
import searchHandler from '../server/handlers/search.js';
import swarmExecuteHandler from '../server/handlers/swarm-execute.js';
import telegramHandler from '../server/handlers/telegram.js';
import videoHandler from '../server/handlers/video.js';
import videoAnalyzeHandler from '../server/handlers/video-analyze.js';
import videoEditHandler from '../server/handlers/video-edit.js';
import videoRenderHandler from '../server/handlers/video-render.js';
import v1ChatCompletionsHandler from '../server/handlers/v1-chat-completions.js';
import v1ModelsHandler from '../server/handlers/v1-models.js';
import voiceHandler from '../server/handlers/voice.js';
import voiceTokenHandler from '../server/handlers/voice-token.js';
import voicesHandler from '../server/handlers/voices.js';

export const maxDuration = 300;
export const config = {
  maxDuration,
  api: { bodyParser: { sizeLimit: '10mb' } }
};

const ROUTES = Object.freeze({
  ai: aiHandler,
  'api-keys': apiKeysHandler,
  chat: aiHandler,
  search: searchHandler,
  'swarm/execute': swarmExecuteHandler,
  limits: limitsHandler,
  'media/download': mediaDownloadHandler,
  'media-download': mediaDownloadHandler,
  'media/image': aiHandler,
  'media/video': videoHandler,
  'notifications/send': notificationsSendHandler,
  'payments/utr': paymentUtrHandler,
  'payments/play-verify': paymentPlayVerifyHandler,
  telegram: telegramHandler,
  'telegram/generate-code': telegramHandler,
  'telegram/generate_code': telegramHandler,
  'telegram/check-linked': telegramHandler,
  'telegram/check_linked': telegramHandler,
  'telegram-webhook': telegramHandler,
  video: videoHandler,
  'video/analyze': videoAnalyzeHandler,
  'video/frames': videoAnalyzeHandler,
  'video/edit': videoEditHandler,
  'video-render': videoRenderHandler,
  'video-render/generate': videoRenderHandler,
  'video-render/status': videoRenderHandler,
  'video-render/download': videoRenderHandler,
  'video-render/preview': videoRenderHandler,
  'v1/chat/completions': v1ChatCompletionsHandler,
  'v1/chat/completions/models': v1ModelsHandler,
  'v1/chat/completions/v1/models': v1ModelsHandler,
  'v1/models': v1ModelsHandler,
  voice: voiceHandler,
  'voice-token': voiceTokenHandler,
  voices: voicesHandler
});

function routePath(req) {
  const requested = req.query?.route ?? req.query?.path ?? '';
  const joined = Array.isArray(requested) ? requested.join('/') : String(requested);
  return joined.replace(/^\/+|\/+$/g, '').split('?')[0];
}

function normalizeLegacyAction(req, route) {
  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); }
    catch { return; }
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return;
  if (route === 'chat' && !body.action) req.body = { ...body, action: 'chat' };
  if (route === 'media/image') req.body = { ...body, action: 'image' };
}

const ALLOWED_ORIGINS = new Set([
  'https://zulora.in',
  'https://www.zulora.in',
  'https://localhost',
  'http://localhost',
  'http://localhost:3000',
  'http://localhost:5173',
  'capacitor://localhost'
]);

function applyCorsHeaders(req, res) {
  const origin = String(req?.headers?.origin || '').trim();
  if (ALLOWED_ORIGINS.has(origin) || /^https:\/\/[\w-]+\.zulora\.in$/i.test(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, x-api-key, Content-Type, Accept, X-Zulora-Client');
  res.setHeader('Access-Control-Allow-Credentials', 'true');
}

export default async function handler(req, res) {
  try {
    applyCorsHeaders(req, res);
    const route = routePath(req);
    if (req.method === 'OPTIONS' && !route.startsWith('v1/')) {
      return res.status(204).end();
    }
    let target = ROUTES[route];
    if (!target) {
      if (route.startsWith('video-render/')) target = videoRenderHandler;
      else if (route.startsWith('media/download/')) target = mediaDownloadHandler;
    }
    if (!target) return res.status(404).json({ error: 'API route not found.' });

    normalizeLegacyAction(req, route);
    return await target(req, res);
  } catch (error) {
    console.error('[api/index] Unhandled route error:', error);
    if (!res.destroyed && !res.writableEnded) {
      const status = Number.isInteger(error?.status) && error.status >= 400 && error.status < 600
        ? error.status
        : 500;
      res.setHeader('Content-Type', 'application/json');
      return res.status(status).json({
        error: error?.message || 'Internal server error.'
      });
    }
  }
}
