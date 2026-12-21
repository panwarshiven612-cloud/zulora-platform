/**
 * ZULORA AI — Client-Side API Waterfall Router
 * =============================================
 * Complete Multi-Engine Resilience & Dynamic Fallback Pool
 * 
 * - Sends text generation through the authenticated server-side provider waterfall
 * - Keeps text-provider keys out of browser code and bundles
 * - Uses only explicitly listed browser media settings for client-side fallbacks
 * - Bulletproof Image Studio (Pollinations FLUX -> Fal AI -> HuggingFace -> Cloudflare -> High-Res fallback)
 * - Video Studio delegates to the Pollinations-first server video router, with Fal AI / Replicate fallbacks
 * - Returns both `url` and `imageUrl`/`videoUrl` so all studio consumers work seamlessly
 *
 * Founded & Created by Shiven Panwar — Zulora AI
 */
import { requestGeneration, requestGenerationStream, trackSuccessfulUsage, checkGenerationAllowance, GenerationApiError } from './generationApi';

// Effort token budget resolver (inline, avoids TS import in .js file)
function resolveTokenBudget(effortLevel, coding, research) {
  const EFFORT_BUDGETS = { low: 4096, medium: 16384, high: 32768, extra: 50000, max: 65536 };
  let budget = EFFORT_BUDGETS[String(effortLevel || 'medium')] || 16384;
  if ((coding || research) && budget < 45000) budget = 65536;
  return budget;
}
import { generateVideo as generateVideoWithProviders } from './videoService';
import { buildSystemPrompt, FLAGSHIP_SYSTEM_PROMPT } from './systemPrompt';
import { classifySearchIntent, shouldAutoWebSearch, webSearch, formatCitations } from './webSearch';
import { AI_STUDIO_SYSTEM_PROMPT } from './aiStudioPrompt';
import { GEMINI_FLASH_MODEL_ID, GEMINI_MODELS, GEMINI_PRO_MODEL_ID, isCodeGenerationPrompt, isWebsiteGenerationPrompt, normalizeGeminiModelId, toGeminiInlineData } from './aiModels';
import { WEBSITE_BUILD_SYSTEM_PROMPT } from './websiteBuildPrompt';
import { ANIMATION_BUILD_SYSTEM_PROMPT, GAME_BUILD_SYSTEM_PROMPT, isAnimationGenerationPrompt, isGameGenerationPrompt } from './gameAndMotionPrompts';
import { buildImagePrompt } from './imageGen';
import { buildHydrogenQuotaMessage, checkHydrogenDailyQuota, recordHydrogenDailyUsage } from '../lib/ai/quota';
import { isHydrogenModel } from '../lib/ai/models';

// ─ SAFE ENVIRONMENT EXTRACTOR ─
// Only browser-safe media variables are read here. Text-model credentials stay
// in the server router and are never serialized into this Vite bundle.
const clientEnv = {
  VITE_GEMINI_FLASH_MODEL: import.meta.env.VITE_GEMINI_FLASH_MODEL,
  VITE_HF_API_KEY: import.meta.env.VITE_HF_API_KEY,
  VITE_HUGGINGFACE_API_KEY: import.meta.env.VITE_HUGGINGFACE_API_KEY,
  VITE_REPLICATE_API_TOKEN: import.meta.env.VITE_REPLICATE_API_TOKEN,
  VITE_REPLICATE_KEY: import.meta.env.VITE_REPLICATE_KEY,
  VITE_FAL_KEY: import.meta.env.VITE_FAL_KEY,
  VITE_CLOUDFLARE_ACCOUNT_ID: import.meta.env.VITE_CLOUDFLARE_ACCOUNT_ID,
  VITE_CLOUDFLARE_API_TOKEN: import.meta.env.VITE_CLOUDFLARE_API_TOKEN
};
const getEnv = key => String(clientEnv[key] || '').trim();
export const GROQ_MODELS = Object.freeze({
  primary: 'llama-3.3-70b-versatile',
});
const GEMINI_FLASH_MODEL = getEnv('VITE_GEMINI_FLASH_MODEL') || GEMINI_FLASH_MODEL_ID;
export { GEMINI_MODELS };

// ─ DYNAMIC GEMINI KEY POOL ─
import { GEMINI_KEYS } from '../lib/config/keys.js';
export const getGeminiKeyPool = () => [...GEMINI_KEYS];

// ─ SECONDARY ENGINE KEYS ─
const GROQ_KEY = '';
const HF_IMAGE_KEY = getEnv('VITE_HF_API_KEY') || getEnv('VITE_HUGGINGFACE_API_KEY');
const REPLICATE_IMAGE_KEY = getEnv('VITE_REPLICATE_API_TOKEN') || getEnv('VITE_REPLICATE_KEY');
const FAL_KEY = getEnv('VITE_FAL_KEY');
const CLOUDFLARE_ACCT = getEnv('VITE_CLOUDFLARE_ACCOUNT_ID');
const CLOUDFLARE_TOKEN = getEnv('VITE_CLOUDFLARE_API_TOKEN');

// Round-robin tracking index
let activeGeminiIdx = 0;
const geminiKeyPerformance = new Map();
const CODE_GENERATION_MAX_TOKENS = 65_536;

const providerSystemPrompt = options => [
  buildSystemPrompt(options.contextMemory, undefined, options.aiBrain, options.userVault),
  options.studioMode ? AI_STUDIO_SYSTEM_PROMPT : '',
  options.websiteBuild ? WEBSITE_BUILD_SYSTEM_PROMPT : '',
  options.gameBuild ? GAME_BUILD_SYSTEM_PROMPT : '',
  options.motionBuild ? ANIMATION_BUILD_SYSTEM_PROMPT : '',
  // MODULE 7: Inject web search grounding
  options.flagship ? FLAGSHIP_SYSTEM_PROMPT : '',
  options._searchContext ? `\nWEB SEARCH RESULTS (cite inline as [1],[2] markers):\n${options._searchContext}` : '',
].filter(Boolean).join('\n\n');

// ─ MODEL TIERS ─
export const MODEL_TIERS = {
  auto: {
    id: 'auto',
    label: 'Auto (Smart Adaptive)',
    shortLabel: 'Auto',
    description: 'Automatically selects the optimal Zulora engine',
    badge: '✦',
    color: 'text-sky-500',
    geminiModel: 'gemini-3.8-flash',
    groqModel: GROQ_MODELS.primary,
    maxTokens: 65536,
    tier: 'free',
  },
  'gemini-4-hydrogen': {
    id: 'gemini-4-hydrogen',
    label: 'Zulora 4 Hydrogen',
    shortLabel: '4 Hydrogen',
    description: 'Flagship deep-build engine (65k tokens)',
    badge: 'Flagship',
    color: 'text-violet-500',
    geminiModel: 'gemini-4-hydrogen',
    groqModel: GROQ_MODELS.primary,
    maxTokens: 65536,
    tier: 'free',
  },
  'gemini-helium': {
    id: 'gemini-helium',
    label: 'Zulora Helium',
    shortLabel: 'Helium',
    description: 'Flagship deep-reasoning & 3D architecture engine (65k tokens)',
    badge: 'Flagship',
    color: 'text-sky-500',
    geminiModel: 'gemini-helium',
    groqModel: GROQ_MODELS.primary,
    maxTokens: 65536,
    tier: 'free',
  },
  'gemini-3.8-flash': {
    id: 'gemini-3.8-flash',
    label: 'Zulora 3.8 Flash',
    shortLabel: '3.8 Flash',
    description: 'High capacity 65k token budget for coding, web apps & motion graphics',
    badge: '65k Tokens',
    color: 'text-amber-500',
    geminiModel: 'gemini-3.8-flash',
    groqModel: GROQ_MODELS.primary,
    maxTokens: 65536,
    tier: 'free',
  },
  'gemini-3.5-flash-lite': {
    id: 'gemini-3.5-flash-lite',
    label: 'Zulora 3.5 Flash Lite',
    shortLabel: '3.5 Lite',
    description: 'Lightweight, highly optimized engine for everyday queries',
    badge: '⚡',
    color: 'text-emerald-500',
    geminiModel: 'gemini-3.5-flash-lite',
    groqModel: GROQ_MODELS.primary,
    maxTokens: 16384,
    tier: 'free',
  },
  'gemini-3.6-flash': {
    id: 'gemini-3.6-flash',
    label: 'Zulora 3.6 Flash',
    shortLabel: '3.6 Flash',
    description: 'High throughput with strong reasoning across text and images',
    badge: '⚡',
    color: 'text-sky-400',
    geminiModel: 'gemini-3.6-flash',
    groqModel: GROQ_MODELS.primary,
    maxTokens: 32768,
    tier: 'free',
  },
  'gemini-3.1-flash-lite': {
    id: 'gemini-3.1-flash-lite',
    label: 'Zulora 3.1 Flash Lite',
    shortLabel: '3.1 Lite',
    description: 'Rapid real-time token streaming and responsive search',
    badge: '⚡',
    color: 'text-teal-500',
    geminiModel: 'gemini-3.1-flash-lite',
    groqModel: GROQ_MODELS.primary,
    maxTokens: 8192,
    tier: 'free',
  },
  'gemini-2.5-pro': {
    id: 'gemini-2.5-pro',
    label: 'Zulora Pro Engine',
    shortLabel: 'Pro',
    description: 'Advanced reasoning, full-stack code synthesis & complex problem solving',
    badge: '🧠',
    color: 'text-purple-500',
    geminiModel: GEMINI_PRO_MODEL_ID,
    groqModel: GROQ_MODELS.primary,
    maxTokens: 65536,
    tier: 'pro',
  },
  groq: {
    id: 'groq',
    label: 'Zulora Turbo LPU',
    shortLabel: 'Turbo LPU',
    description: 'Ultra-fast hardware LPU acceleration',
    badge: '⚡',
    color: 'text-orange-500',
    geminiModel: 'gemini-3.8-flash',
    groqModel: GROQ_MODELS.primary,
    maxTokens: 32768,
    tier: 'free',
  },
  cerebras: {
    id: 'cerebras',
    label: 'Zulora Hyper Speed',
    shortLabel: 'Hyper',
    description: 'Accelerated wafer-scale inference',
    badge: '⚡',
    color: 'text-rose-500',
    geminiModel: 'gemini-3.8-flash',
    groqModel: 'llama3.1-70b',
    maxTokens: 8192,
    tier: 'free',
  },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter Multi-Provider',
    shortLabel: 'OpenRouter',
    description: 'Global redundant open-source model routing',
    badge: '✦',
    color: 'text-indigo-500',
    geminiModel: 'gemini-3.8-flash',
    groqModel: 'meta-llama/llama-3.3-70b-instruct',
    maxTokens: 8192,
    tier: 'free',
  },
  think: {
    id: 'think',
    label: 'Zulora 3.1 Pro Ultra',
    shortLabel: 'Pro Ultra',
    description: 'Extended reasoning & complex analysis',
    badge: '🧠',
    color: 'text-amber-500',
    geminiModel: GEMINI_PRO_MODEL_ID,
    groqModel: GROQ_MODELS.primary,
    maxTokens: 16384,
    tier: 'pro',
  },
};

// ─ TIMEOUT FETCH HELPER ─
const fetchWithTimeout = async (url, options = {}, timeoutMs = 15000) => {
  const controller = new AbortController();
  const externalSignal = options.signal;
  const abortFromCaller = () => controller.abort(externalSignal?.reason);
  if (externalSignal?.aborted) controller.abort(externalSignal.reason);
  else externalSignal?.addEventListener('abort', abortFromCaller, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    return res;
  } catch (err) {
    throw err;
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', abortFromCaller);
  }
};

async function readClientEventStream(response, readText, options = {}) {
  if (!response.body) throw new Error('The provider did not return a readable stream.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let output = '';
  const consumeFrame = frame => {
    const data = frame.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trim()).join('\n');
    if (!data || data === '[DONE]') return;
    let event;
    try { event = JSON.parse(data); }
    catch { throw new Error('The provider returned an invalid stream frame.'); }
    if (event.error) throw new Error(event.error.message || 'The provider stream failed.');
    const text = String(readText(event) || '');
    if (!text) return;
    output += text;
    if (options.streamState) options.streamState.sent = true;
    options.onToken?.(text);
  };
  const readChunk = async () => {
    let timer;
    try {
      return await Promise.race([
        reader.read(),
        new Promise((_, reject) => { timer = window.setTimeout(() => reject(new Error('The provider stream stalled.')), 12_000); })
      ]);
    } catch (error) {
      try { await reader.cancel(error); } catch { /* The provider may already have closed the stream. */ }
      throw error;
    } finally {
      window.clearTimeout(timer);
    }
  };
  try {
    while (true) {
      const { value, done } = await readChunk();
      buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() || '';
      frames.forEach(consumeFrame);
      if (done) break;
    }
    if (buffer.trim()) consumeFrame(buffer);
  } finally {
    reader.releaseLock();
  }
  return output;
}

async function readOpenAiText(response, options = {}) {
  if (options.onToken) return readClientEventStream(response, event => event.choices?.[0]?.delta?.content, options);
  return (await response.json()).choices?.[0]?.message?.content || '';
}

const blobToDataUrl = blob => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result || ''));
  reader.onerror = () => reject(new Error('Could not decode the image provider response.'));
  reader.readAsDataURL(blob);
});

async function browserHuggingFaceImage(prompt, modelId, sourceImage = '') {
  if (!HF_IMAGE_KEY) throw new Error('No Hugging Face browser key is configured.');
  const imageMatch = String(sourceImage || '').match(/^data:(image\/(?:png|jpe?g|webp));base64,([A-Za-z0-9+/=]+)$/i);
  if (sourceImage && !imageMatch) throw new Error('Reference image must be a PNG, JPEG, or WebP data URL.');
  const body = imageMatch
    ? { inputs: imageMatch[2], parameters: { prompt, guidance_scale: 3.5, num_inference_steps: 28 } }
    : { inputs: prompt };
  const response = await fetchWithTimeout(`https://router.huggingface.co/hf-inference/models/${modelId.split('/').map(encodeURIComponent).join('/')}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${HF_IMAGE_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  }, 30_000);
  if (!response.ok) throw new Error(`Hugging Face image request failed (HTTP ${response.status}).`);
  const contentType = response.headers.get('content-type') || '';
  if (!contentType.startsWith('image/')) throw new Error('Hugging Face returned a non-image payload.');
  const blob = await response.blob();
  if (blob.size < 2_000) throw new Error('Hugging Face returned an empty image.');
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob);
    bitmap.close?.();
  }
  return blobToDataUrl(blob);
}

async function browserReplicateImage(prompt, aspectRatio) {
  if (!REPLICATE_IMAGE_KEY) throw new Error('No Replicate browser key is configured.');
  const response = await fetchWithTimeout('https://api.replicate.com/v1/models/black-forest-labs/flux-schnell/predictions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${REPLICATE_IMAGE_KEY}`, 'Content-Type': 'application/json', Prefer: 'wait=15' },
    body: JSON.stringify({ input: { prompt, aspect_ratio: aspectRatio || '1:1', num_outputs: 1 } })
  }, 20_000);
  if (!response.ok) throw new Error(`Replicate image request failed (HTTP ${response.status}).`);
  let data = await response.json();
  const pollUrl = data.urls?.get;
  for (let attempt = 0; pollUrl && data.status !== 'succeeded' && data.status !== 'failed' && attempt < 4; attempt += 1) {
    await new Promise(resolve => window.setTimeout(resolve, 1_200));
    const poll = await fetchWithTimeout(pollUrl, { headers: { Authorization: `Bearer ${REPLICATE_IMAGE_KEY}` } }, 8_000);
    if (!poll.ok) throw new Error('Replicate image result could not be fetched.');
    data = await poll.json();
  }
  const url = Array.isArray(data.output) ? data.output[0] : data.output;
  if (!url || data.status === 'failed') throw new Error('Replicate returned no generated image.');
  return String(url);
}

// MODULE 1: Adaptive Dynamic Context & Thinking Tokens Allocation
const isComplexPrompt = (prompt, options = {}) => {
  if (options.coding || options.flagship || options.connectorContext || options.complex || options.analysis) return true;
  return /\b(?:complex|think deeply|reason(?:ing)?|analy[sz]e|analysis|audit|architecture|derive|evaluate|proof|step by step|high reason|calendar|schedule|meeting|email|inbox|workflow|automate|draft)\b/i.test(String(prompt || ''));
};

const compactPastTurnContent = (text = '', keepFull = false) => {
  const raw = String(text || '');
  if (keepFull || raw.length <= 2400) return raw;
  // Compact huge code/HTML blocks from earlier turns so follow-up questions never trigger 157k+ input token spikes
  return raw.replace(/```[^\r\n]*\r?\n[\s\S]{1200,}?```/g, (block) => {
    const langMatch = block.match(/^```([^\r\n]*)/);
    const lang = langMatch?.[1]?.trim() || 'code';
    return `\`\`\`${lang}\n[Earlier generated ${lang} artifact omitted to keep context lean — ask to regenerate or modify if needed]\n\`\`\``;
  }).slice(-3500);
};

const buildHistory = (contextMessages = [], isComplex = false) => {
  const msgs = Array.isArray(contextMessages) ? contextMessages : [];
  const maxTurns = isComplex ? 12 : 8;
  const recent = msgs.slice(-maxTurns);
  let remainingChars = isComplex ? 28_000 : 6_000;
  const pruned = [];
  for (let i = recent.length - 1; i >= 0 && remainingChars > 0; i -= 1) {
    const message = recent[i];
    const isLatestTurn = i === recent.length - 1;
    const text = compactPastTurnContent(message?.content || '', isComplex && isLatestTurn);
    const sliceLen = Math.min(text.length, remainingChars);
    const content = text.slice(-sliceLen);
    if (content) {
      pruned.unshift({ role: message.role === 'assistant' ? 'assistant' : 'user', content });
      remainingChars -= content.length;
    }
  }
  return pruned;
};

const isCodingPrompt = prompt => isCodeGenerationPrompt(prompt);
const normalizeModelPreference = value => {
  const raw = String(value || 'auto').trim().toLowerCase();
  const modelId = normalizeGeminiModelId(raw);
  if (modelId) return modelId;
  const selected = raw.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  if (selected.includes('hydrogen') || selected === '4 hydrogen') return 'gemini-4-hydrogen';
  if (selected.includes('helium')) return 'gemini-helium';
  if (selected === 'think' || selected.includes('thinking') || selected.includes('3.5 pro ultra') || selected.includes('pro ultra') || /zulora 3\.1 pro(?: ultra)?/.test(selected) || ['high reason', 'high reasoning', 'reasoning'].includes(selected)) return 'gemini-3.8-flash';
  if (selected === 'gemini 3.8 flash' || selected === 'zulora 3.8 flash' || selected === 'zulora 3.8' || selected === 'gemini 3.8' || selected === 'flash' || selected.includes('gemini flash') || selected.includes('zulora flash')) return 'gemini-3.8-flash';
  if (selected === 'gemini 3.6 flash' || selected === 'zulora 3.6 flash' || selected === 'zulora 3.6' || selected === 'gemini 3.6') return 'gemini-3.6-flash';
  if (selected === 'gemini 3.5 flash lite' || selected === 'zulora 3.5 flash lite' || selected === 'gemini 3.5' || selected === 'flash lite' || selected === 'zulora lite' || selected === 'gemini lite' || selected === 'lite') return 'gemini-3.5-flash-lite';
  if (selected === 'llama' || (selected.includes('llama') && /(?:70b|3\.3)/.test(selected))) return 'groq';
  if (selected === 'groq' || selected.includes('groq') || selected.includes('turbo lpu') || selected.includes('turbo')) return 'groq';
  if (selected.includes('cerebras')) return 'cerebras';
  if (selected.includes('openrouter') || selected.includes('multi cloud')) return 'openrouter';
  if (selected.includes('mistral')) return 'mistral';
  if (selected === 'gemini') return 'gemini-3.8-flash';
  if (selected === 'pro' || selected === 'pro 314' || selected === 'zulora pro 3.14') return 'gemini-3.8-flash';
  if (selected === 'auto' || !selected) return 'auto';
  return raw;
};

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const retryableProviderError = error => {
  const message = error?.message || '';
  return !/HTTP \d{3}/i.test(message) && /network|fetch|timeout|aborted/i.test(message);
};
const withProviderRetry = async (operation, attempts = 2, signal) => {
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (signal?.aborted) throw error;
      if (attempt + 1 >= attempts || !retryableProviderError(error)) break;
      await pause(350 * (attempt + 1));
    }
  }
  throw lastError;
};
const syncUsage = async (result, type, currentUser) => {
  if (result?.usage?.tracked) return result;
  const estimatedTokens = type === 'chat' ? Math.max(1, Number(result?.tokenUsage?.totalTokens) || Math.ceil(String(result?.text || '').length / 4) + 256) : undefined;
  return { ...result, usage: await trackSuccessfulUsage(type, currentUser, estimatedTokens) };
};
const isQuotaAuthorityError = error => error instanceof GenerationApiError &&
  (error.status === 401 || error.status === 403 || error.status === 429 || Boolean(error.payload?.upgradeRequired));
const ensureGenerationAllowance = async (type, currentUser, requestContext = {}) => {
  let allowance = null;
  try {
    allowance = await checkGenerationAllowance(type, currentUser, requestContext);
  } catch (error) {
    if (error instanceof GenerationApiError && [401, 403, 429].includes(error.status)) throw error;
    console.warn(`[Quota] Proceeding cleanly without preflight for ${type}:`, error?.message || error);
    return;
  }
  if (allowance && !allowance.allowed) {
    const hardLimit = Boolean(allowance.usage?.blocked || allowance.upgradeRequired);
    throw new GenerationApiError(
      hardLimit ? 'Your rolling usage limit is reached. Capacity returns automatically as earlier usage expires.' : `${type} request is currently unavailable.`,
      hardLimit ? 429 : 403,
      { ...allowance, upgradeRequired: hardLimit }
    );
  }
};

// ─ PROVIDER ADAPTERS ─

/**
 * Gemini Adapter with Dual-Endpoint Failover
 */
const tryGeminiKey = async (key, prompt, contextMessages, tier = 'pro', options = {}) => {
  if (!key) throw new Error('Empty Gemini key');
  const tierConfig = MODEL_TIERS[tier] || MODEL_TIERS.think;
  const model = String(tier).startsWith('gemini-') ? tier : tierConfig.geminiModel;

  const messages = [
    { role: 'system', content: providerSystemPrompt(options) },
    ...buildHistory(contextMessages, isComplexPrompt(prompt, options)),
    { role: 'user', content: prompt },
  ];
  const inlineParts = (options.attachments || []).map(toGeminiInlineData).filter(Boolean)
    .map(({ mimeType, data }) => ({ inlineData: { mimeType, data } }));

  // Multimodal requests use Google's native endpoint so image/PDF bytes are sent inline.
  if (!inlineParts.length) try {
    const res = await fetchWithTimeout(
      'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
      {
        method: 'POST',
        signal: options.signal,
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${key}`
        },
        body: JSON.stringify({
          model,
          messages,
          max_tokens: options.coding || options.flagship ? (options.maxTokens || CODE_GENERATION_MAX_TOKENS) : tierConfig.maxTokens,
          ...(options.onToken ? { stream: true } : {}),
          temperature: 0.7
        })
      },
      12000
    );

    if (res.ok) {
      options.onProvider?.({ provider: 'Zulora AI', model: tierConfig.label || 'Zulora AI' });
      const text = await readOpenAiText(res, options);
      if (text && text.trim().length > 0) {
        return {
          text,
          model: tierConfig.label || model,
          provider: 'Zulora AI'
        };
      }
    }
    if (!res.ok && ([401, 403, 408, 425, 429].includes(res.status) || res.status >= 500)) {
      const err = await res.json().catch(() => ({}));
      const providerError = new Error(`Gemini HTTP ${res.status}: ${err.error?.message || res.statusText}`);
      providerError.status = res.status;
      throw providerError;
    }
  } catch (openaiErr) {
    if (options.signal?.aborted) throw openaiErr;
    if (openaiErr?.status) throw openaiErr;
    if (options.streamState?.sent) {
      options.onReset?.();
      options.streamState.sent = false;
    }
  }

  // 2. Try Native Google generateContent endpoint
  const nativeRes = await fetchWithTimeout(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:${options.onToken ? 'streamGenerateContent?alt=sse' : 'generateContent'}?key=${key}`,
    {
      method: 'POST',
      signal: options.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          ...contextMessages.map((m) => ({
            role: m.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: m.content }]
          })),
          { role: 'user', parts: [{ text: prompt }, ...inlineParts] }
        ],
        system_instruction: { parts: [{ text: providerSystemPrompt(options) }] },
        generationConfig: {
          maxOutputTokens: options.coding || options.flagship ? (options.maxTokens || CODE_GENERATION_MAX_TOKENS) : tierConfig.maxTokens,
          temperature: 0.7
        }
      })
    },
    15000
  );

  if (!nativeRes.ok) {
    const errData = await nativeRes.json().catch(() => ({}));
    throw new Error(`Gemini HTTP ${nativeRes.status}: ${errData.error?.message || nativeRes.statusText}`);
  }

  options.onProvider?.({ provider: 'Zulora AI', model: tierConfig.label || 'Zulora AI' });
  const text = options.onToken
    ? await readClientEventStream(nativeRes, event => event.candidates?.[0]?.content?.parts?.map(part => part.text || '').join(''), options)
    : (await nativeRes.json()).candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text || text.trim().length === 0) throw new Error('Engine returned empty output');

  return {
    text,
    model: tierConfig.label || model,
    provider: 'Zulora AI'
  };
};

async function tryGeminiKeyWaterfall(prompt, contextMessages, preferredModel, options, errors) {
  const keys = getGeminiKeyPool();
  if (!keys.length) return null;
  const models = preferredModel === 'gemini-4-hydrogen'
    ? ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.6-flash']
    : preferredModel === 'gemini-helium'
      ? ['gemini-helium', 'gemini-3.8-flash', 'gemini-3.6-flash']
      : preferredModel === 'gemini-3.8-flash'
        ? ['gemini-3.8-flash', 'gemini-3.6-flash']
        : options.strictModel
          ? [preferredModel, 'gemini-3.8-flash', 'gemini-3.6-flash']
          : [...new Set([preferredModel, 'gemini-3.8-flash', 'gemini-3.6-flash', GEMINI_PRO_MODEL_ID])];
  for (let modelIndex = 0; modelIndex < models.length; modelIndex += 1) {
    const model = models[modelIndex];
    const candidates = keys.map((key, index) => ({ key, index }));
    if (options.preferBestKey) candidates.sort((left, right) => {
      const score = item => {
        const value = geminiKeyPerformance.get(item.index);
        return value ? value.averageMs + value.failures * 25_000 - Math.min(value.successes, 5) * 500 : 0;
      };
      return score(left) - score(right) || ((left.index - activeGeminiIdx + keys.length) % keys.length) - ((right.index - activeGeminiIdx + keys.length) % keys.length);
    });
    for (const { key, index: keyIndex } of candidates) {
      const startedAt = Date.now();
      try {
        const result = await tryGeminiKey(key, prompt, contextMessages, model, {
          ...options,
          maxTokens: Math.max(Number(options.maxTokens) || 0, CODE_GENERATION_MAX_TOKENS)
        });
        const elapsed = Date.now() - startedAt;
        const previous = geminiKeyPerformance.get(keyIndex) || { successes: 0, failures: 0, averageMs: elapsed };
        geminiKeyPerformance.set(keyIndex, { successes: previous.successes + 1, failures: Math.max(0, previous.failures - 1), averageMs: Math.round(previous.averageMs * 0.7 + elapsed * 0.3) });
        activeGeminiIdx = (keyIndex + 1) % keys.length;
        return result;
      } catch (error) {
        if (options.signal?.aborted) throw error;
        const previous = geminiKeyPerformance.get(keyIndex) || { successes: 0, failures: 0, averageMs: 100_000 };
        geminiKeyPerformance.set(keyIndex, { ...previous, failures: previous.failures + 1 });
        errors.push(`${model} (Gemini key ${keyIndex + 1}/${keys.length}): ${error.message}`);
        if (options.streamState?.sent) {
          options.onReset?.();
          options.streamState.sent = false;
        }
        activeGeminiIdx = (keyIndex + 1) % keys.length;
      }
    }
  }
  return null;
}

// Legacy connector waterfall purged — pure chat/search/media execution only

// ─ MASTER UNIFIED ROUTER ─
async function readDocxText(file) {
  if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot unpack DOCX files. Save the document as PDF or plain text and attach that instead.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let endRecord = -1;
  for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 65_557); offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50 && offset + 22 + view.getUint16(offset + 20, true) === bytes.length) {
      endRecord = offset;
      break;
    }
  }
  if (endRecord < 0) throw new Error('This DOCX file is not a valid Word document.');

  const entryCount = view.getUint16(endRecord + 10, true);
  let cursor = view.getUint32(endRecord + 16, true);
  const decoder = new TextDecoder();
  for (let index = 0; index < entryCount && cursor + 46 <= bytes.length; index += 1) {
    if (view.getUint32(cursor, true) !== 0x02014b50) break;
    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const entryName = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength));
    cursor += 46 + nameLength + extraLength + commentLength;
    if (entryName !== 'word/document.xml') continue;

    if (view.getUint32(localOffset, true) !== 0x04034b50) throw new Error('Could not read the main text in this DOCX file.');
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const compressed = bytes.slice(dataStart, dataStart + compressedSize);
    let xml;
    if (method === 0) xml = decoder.decode(compressed);
    else if (method === 8) {
      const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      xml = await new Response(stream).text();
    } else throw new Error('This DOCX compression format is not supported.');

    const documentXml = new DOMParser().parseFromString(xml, 'application/xml');
    if (documentXml.querySelector('parsererror')) throw new Error('Could not read the text in this DOCX file.');
    const paragraphs = Array.from(documentXml.getElementsByTagNameNS('*', 'p')).map(paragraph =>
      Array.from(paragraph.getElementsByTagNameNS('*', 't')).map(node => node.textContent || '').join('')
    ).filter(Boolean);
    if (!paragraphs.length) throw new Error('This DOCX file does not contain readable text.');
    return paragraphs.join('\n');
  }
  throw new Error('Could not find readable document text in this DOCX file.');
}

export const apiRouter = {
  /**
   * Flexible generateChat supporting both:
   * 1. generateChat(prompt, contextMessages, options)
   * 2. generateChat({ prompt, messages, modelPreference, enableWebSearch })
   */
  async generateChat(arg1, arg2 = [], arg3 = {}) {
    let prompt = '';
    let contextMessages = [];
    let options = {};

    if (typeof arg1 === 'object' && arg1 !== null && !Array.isArray(arg1)) {
      prompt = arg1.prompt || (arg1.messages && arg1.messages[arg1.messages.length - 1]?.content) || '';
      contextMessages = (arg1.messages && arg1.messages.slice(0, -1)) || [];
      options = {
        model: arg1.modelPreference || arg1.model || 'auto',
        webSearch: arg1.enableWebSearch || false,
        userId: arg1.userId,
        currentUser: arg1.currentUser,
        contextMemory: arg1.contextMemory || [],
        aiBrain: arg1.aiBrain || null,
        attachments: arg1.attachments || [],
        computerAgent: Boolean(arg1.computerAgent),
        computerVision: Boolean(arg1.computerVision)
      };
    } else {
      prompt = String(arg1 || '');
      contextMessages = Array.isArray(arg2) ? arg2 : [];
      options = typeof arg3 === 'object' ? arg3 : {};
    }

    prompt = String(prompt || '').slice(-60_000);

    const requestedTier = normalizeModelPreference(options.model);
    if (isHydrogenModel(requestedTier)) {
      const hQuota = await checkHydrogenDailyQuota(options.userId || options.currentUser?.uid, options.planTier || 'free', Boolean(options.isPro)).catch(() => null);
      if (hQuota && !hQuota.allowed) {
        throw new GenerationApiError(buildHydrogenQuotaMessage(hQuota), 429, {
          hydrogenLimitReached: true,
          usedCount: hQuota.used,
          dailyLimit: hQuota.limit,
          planTier: hQuota.tierLabel
        });
      }
    }
    const hasMediaAttachments = (options.attachments || []).some(item => /^(?:image|video)\//i.test(String(item.mimeType || '')));
    const vision = hasMediaAttachments;
    const coding = isCodingPrompt(prompt);
    const gameBuild = isGameGenerationPrompt(prompt);
    const motionBuild = isAnimationGenerationPrompt(prompt);
    const websiteBuild = !gameBuild && !motionBuild && isWebsiteGenerationPrompt(prompt);
    const simpleQuery = Boolean(options.simpleQuery);
    const directGeminiModel = String(requestedTier).startsWith('gemini-');
    const flagship = requestedTier === 'gemini-4-hydrogen' || requestedTier === 'gemini-helium' || requestedTier === 'think' || requestedTier === 'gemini-2.5-pro' || requestedTier === 'gemini-3.8-flash';
    const isMotionOrResearch = motionBuild || gameBuild || /\b(?:video|animation|motion|motion\s*graphics?|render|timeline|storyboard|gsap|canvas|keyframe|1080x1920|9:16|mp4|ffmpeg|ui\/ux\s*animation|lottie|threejs|three\.?js|webgl|shader|kinetic|3d\s*game|game|physics|simulation|research|deep\s*dive|in-depth|cite|citation|paper|sources|benchmark|analysis|audit|compare|investigate|thorough|diagram|html5|svg)\b/i.test(prompt);
    const effortNormRaw = String(options.effortLevel || options.effort || 'medium').toLowerCase();
    const isAutoSimpleFast =
      requestedTier === 'auto' &&
      !vision &&
      !coding &&
      !websiteBuild &&
      !gameBuild &&
      !motionBuild &&
      !isMotionOrResearch &&
      !options.webSearch &&
      prompt.trim().length > 0 &&
      prompt.trim().length < 220 &&
      (prompt.match(/[.!?]+(?=\s|$)/g) || []).length <= 2;
    const effortNorm = isAutoSimpleFast ? 'low' : effortNormRaw;
    const isComplex = coding || websiteBuild || gameBuild || motionBuild || isMotionOrResearch || vision || (!isAutoSimpleFast && (effortNorm === 'high' || effortNorm === 'extra' || effortNorm === 'max'));
    const strictModel = requestedTier !== 'auto';
    const autoTier = isComplex ? 'gemini-3.8-flash' : 'gemini-3.5-flash-lite';
    const tier = vision
      ? (directGeminiModel ? requestedTier : 'gemini-3.8-flash')
      : requestedTier === 'auto' ? autoTier : requestedTier;
    const highTierCodeRequest = (coding || websiteBuild || gameBuild || motionBuild || isMotionOrResearch) && (flagship || requestedTier === 'gemini-3.8-flash' || requestedTier === 'auto' || requestedTier === 'pro');
    const tokenBudget = resolveTokenBudget(effortNorm, coding || websiteBuild || gameBuild || motionBuild, isMotionOrResearch);
    options = { ...options, strictModel, coding, websiteBuild, gameBuild, motionBuild, flagship: highTierCodeRequest || isComplex, maxTokens: Math.max(tokenBudget, isComplex ? CODE_GENERATION_MAX_TOKENS : 16_384), tier, preferBestKey: flagship || isComplex, streamState: options.streamState || { sent: false } };

    // Smart Auto Search & Real-World Image Discovery (blocks greetings like "Hi")
    const searchIntent = classifySearchIntent(prompt, {
      enableWebSearch: Boolean(options.webSearch),
      hasAttachments: vision,
      isCoding: coding || websiteBuild
    });
    let webCitations = [];
    let webImages = [];
    if (searchIntent.shouldSearch && (searchIntent.query || prompt)) {
      options.onProgress?.({
        label: searchIntent.urls?.length ? 'Reading source pages...' : 'Searching live web via Tavily & Serper...',
        status: 'running'
      });
      try {
        const searchOut = await webSearch(searchIntent.query || prompt, {
          signal: options.signal,
          wantsImages: searchIntent.wantsImages,
          urls: searchIntent.urls
        });
        if (searchOut?.context) options = { ...options, _searchContext: searchOut.context };
        if (Array.isArray(searchOut?.results)) webCitations = searchOut.results;
        if (Array.isArray(searchOut?.images)) webImages = searchOut.images;
        options.onProgress?.({
          label: searchOut?.results?.length ? `Found ${searchOut.results.length} verified sources` : 'Web search checked',
          status: 'done'
        });
      } catch (searchErr) {
        if (options.signal?.aborted) throw searchErr;
        console.warn('[Chat] Web search failed:', searchErr.message);
        options.onProgress?.({ label: 'Proceeding with model knowledge', status: 'done' });
      }
    }
    const messages = [...buildHistory(contextMessages, isComplex), { role: 'user', content: prompt }];

    // Stream first, then let the server's authenticated request path enforce limits.
    if (!simpleQuery && !options.onToken) {
      await ensureGenerationAllowance('chat', options.currentUser, {
        modelPreference: requestedTier,
        messages,
        coding,
        skipTokenLimit: highTierCodeRequest
      });
    }

    let emittedStreamTokens = false;
    try {
      const chatPayload = {
        messages,
        contextMemory: options.contextMemory,
        personalMemory: options.personalMemory || '',
        aiBrain: options.aiBrain || null,
        userVault: options.userVault || null,
        studioMode: Boolean(options.studioMode),
        modelId: requestedTier,
        model: requestedTier,
        modelPreference: requestedTier,
        strictModel,
        enableWebSearch: Boolean(options.webSearch),
        searchResults: webCitations,
        searchImages: webImages,
        attachments: options.attachments || [],
        simpleQuery,
        coding: coding || websiteBuild || isMotionOrResearch,
        flagship: highTierCodeRequest || flagship,
        effortLevel: options.effortLevel || 'medium',
        effortTokenBudget: resolveTokenBudget(options.effortLevel || 'medium', coding || websiteBuild, isMotionOrResearch)
      };
      const serverResult = options.onToken
        ? await requestGenerationStream(chatPayload, options.currentUser, token => {
          if (token) emittedStreamTokens = true;
          options.onToken(token);
        }, () => {
          emittedStreamTokens = false;
          options.onReset?.();
        }, route => options.onProvider?.(route), options.signal, Boolean(options.guestMode && !options.currentUser?.uid), progress => options.onProgress?.(progress))
        : await requestGeneration('chat', chatPayload, options.currentUser, '/api/chat', options.signal);
      if (serverResult?.text || (emittedStreamTokens && serverResult)) {
        const mergedSources = (Array.isArray(serverResult?.sources) && serverResult.sources.length)
          ? serverResult.sources
          : webCitations;
        const mergedImages = (Array.isArray(serverResult?.images) && serverResult.images.length)
          ? serverResult.images
          : webImages;
        const safeFallbackIn = Math.max(1, Math.ceil(Math.min(String(prompt || '').length, 24_000) / 4));
        const safeFallbackOut = Math.max(1, Math.ceil(String(serverResult?.text || '').length / 4));
        const rawTok = serverResult?.tokenUsage || {};
        const normIn = Number(rawTok.inputTokens) || safeFallbackIn;
        const normOut = Number(rawTok.outputTokens) || safeFallbackOut;
        const streamOutput = {
          text: serverResult?.text || '',
          model: serverResult?.model || (requestedTier === 'auto' ? autoTier : requestedTier),
          provider: serverResult?.provider || 'Zulora AI',
          ...(serverResult?.usage ? { usage: serverResult.usage } : {}),
          tokenUsage: {
            inputTokens: normIn,
            outputTokens: normOut,
            totalTokens: Number(rawTok.totalTokens) || (normIn + normOut)
          },
          ...(mergedSources.length ? { sources: mergedSources } : {}),
          ...(mergedImages.length ? { images: mergedImages } : {})
        };
        if (isHydrogenModel(requestedTier) || isHydrogenModel(streamOutput.model)) {
          recordHydrogenDailyUsage(options.userId || options.currentUser?.uid).catch(() => {});
        }
        return await syncUsage(streamOutput, 'chat', options.currentUser);
      }
      if (options.guestMode && !options.currentUser?.uid && !import.meta.env.DEV) {
        throw new GenerationApiError('The demo service is temporarily unavailable. Please retry in a moment.', 503);
      }
    } catch (error) {
      if (options.signal?.aborted) throw error;
      if (error instanceof GenerationApiError && error.status === 413) throw error;
      if (isQuotaAuthorityError(error) || (options.guestMode && !import.meta.env.DEV)) throw error;
      if (options.onToken && emittedStreamTokens) {
        options.onReset?.();
        emittedStreamTokens = false;
      }
      if (options.onToken && error instanceof GenerationApiError && (error.status === 401 || error.status === 403)) throw error;
      if (vision) throw error;
      console.warn('[Chat] Server generation route unavailable:', error.message);
    }
    if (options.signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
    if (vision) {
      throw new Error('Could not complete image analysis right now. Please try again with a PNG, JPEG, or WebP image.');
    }

    // Only allow external direct fallback if the user did NOT lock to a Zulora flagship/Gemini/Auto engine
    if (!directGeminiModel && requestedTier !== 'auto') {
      try {
        console.warn('[Chat] Server unreachable; executing express fallback...');
        const lastUser = [...messages].reverse().find(m => m.role === 'user')?.content || prompt;
        const fallbackPrompt = String(lastUser || prompt).slice(0, 2200);
        const fallbackRes = await fetch(`https://text.pollinations.ai/${encodeURIComponent(fallbackPrompt)}?model=mistral`);
        if (fallbackRes.ok) {
          const text = await fallbackRes.text();
          if (text && text.trim()) {
            const clientFallbackResult = {
              text: text.trim(),
              provider: 'Zulora AI',
              model: MODEL_TIERS[requestedTier]?.label || 'Zulora Express Engine',
              ...(webCitations.length ? { sources: webCitations } : {}),
              ...(webImages.length ? { images: webImages } : {})
            };
            if (options.onToken) options.onToken(text.trim());
            return await syncUsage(clientFallbackResult, 'chat', options.currentUser);
          }
        }
      } catch (fallbackErr) {
        console.warn('[Chat] Express fallback encountered error:', fallbackErr.message);
      }
    }

    if (webCitations.length) {
      return {
        text: `Here is what live web search retrieved:\n\n${webCitations.map((s, i) => `**${i + 1}. [${s.title}](${s.url})**\n${s.snippet || ''}`).join('\n\n')}`,
        provider: 'Zulora Web Grounding',
        model: MODEL_TIERS[requestedTier]?.label || 'Zulora Web Grounding',
        sources: webCitations,
        ...(webImages.length ? { images: webImages } : {})
      };
    }

    throw new GenerationApiError('Zulora AI engines are temporarily busy. Please retry in a moment.', 503);
  },

  // ─ IMAGE STUDIO GENERATION ─
  /**
   * Flexible generateImage supporting both:
   * 1. generateImage(prompt, options)
   * 2. generateImage({ prompt, style, aspectRatio, ... })
   */
  async generateImage(arg1, arg2 = {}) {
    let prompt = '';
    let options = {};

    if (typeof arg1 === 'object' && arg1 !== null) {
      prompt = arg1.prompt || '';
      options = arg1;
    } else {
      prompt = String(arg1 || '');
      options = arg2 || {};
    }

    prompt = String(prompt || '').trim();
    if (!prompt) throw new Error('Please provide a prompt to generate an image.');

    const {
      width = 1024,
      height = 1024,
      aspectRatio = '1:1',
      currentUser
    } = options;
    const imageEngine = options.imageEngine || 'flux-quick';
    await ensureGenerationAllowance('image', currentUser);

    try {
      const serverResult = await requestGeneration('image', {
        prompt,
        style: options.style || '',
        negativePrompt: options.negativePrompt || '',
        aspectRatio,
        imageEngine,
        seed: options.seed,
        width,
        height,
        sourceImage: options.sourceImage || '',
        operation: options.operation || (options.sourceImage ? 'edit' : 'generate')
      }, currentUser, '/api/ai', options.signal);
      if (serverResult?.url) return await syncUsage(serverResult, 'image', currentUser);
    } catch (error) {
      if (options.signal?.aborted) throw error;
      if (isQuotaAuthorityError(error)) throw error;
      console.warn('[Image] Server generation route unavailable; trying browser providers:', error.message);
    }

    let targetWidth = width;
    let targetHeight = height;
    if (aspectRatio === '16:9') { targetWidth = 1280; targetHeight = 720; }
    else if (aspectRatio === '9:16') { targetWidth = 720; targetHeight = 1280; }
    else if (aspectRatio === '4:3') { targetWidth = 1024; targetHeight = 768; }
    else if (aspectRatio === '3:4') { targetWidth = 768; targetHeight = 1024; }
    if (imageEngine === 'pollinations-hd') {
      targetWidth = Math.round(targetWidth * 1.5);
      targetHeight = Math.round(targetHeight * 1.5);
    }

    const requestedSeed = Number(options.seed);
    const seed = Number.isInteger(requestedSeed) && requestedSeed >= 0
      ? requestedSeed
      : Math.floor(Math.random() * 1_000_000);
    // Keep each generation call isolated to the current Image Studio prompt.
    const cleanPrompt = String(prompt).trim();
    const styledPrompt = buildImagePrompt(cleanPrompt, options.style, options.negativePrompt) || cleanPrompt;
    const encoded = encodeURIComponent(styledPrompt);

    const referenceImage = options.sourceImage || (options.sourceImageBase64
      ? `data:${options.sourceImageMimeType || 'image/png'};base64,${options.sourceImageBase64}`
      : '');
    if (referenceImage) {
      if (HF_IMAGE_KEY) {
        const model = 'black-forest-labs/FLUX.1-Kontext-dev';
        try {
          const imageUrl = await browserHuggingFaceImage(styledPrompt, model, referenceImage);
          return await syncUsage({
            url: imageUrl, imageUrl, provider: 'Hugging Face Image-to-Image API', model,
            prompt: prompt.trim(), enhancedPrompt: styledPrompt, seed
          }, 'image', currentUser);
        } catch (error) {
          console.warn('[Image] Hugging Face reference edit failed; falling back to text-prompt synthesis:', error.message);
        }
      }
    }

    if (!referenceImage && HF_IMAGE_KEY && imageEngine !== 'hf-flux-dev' && imageEngine !== 'hf-sdxl') {
      try {
        const model = 'black-forest-labs/FLUX.1-schnell';
        const imageUrl = await browserHuggingFaceImage(styledPrompt, model);
        return await syncUsage({
          url: imageUrl, imageUrl, provider: 'Hugging Face Inference API', model,
          prompt: prompt.trim(), enhancedPrompt: styledPrompt, seed
        }, 'image', currentUser);
      } catch (error) {
        console.warn('[Image] Hugging Face primary failed; switching to Pollinations:', error.message);
      }
    }

    if (imageEngine === 'hf-flux-dev' || imageEngine === 'hf-sdxl') {
      const model = imageEngine === 'hf-sdxl'
        ? 'stabilityai/stable-diffusion-xl-base-1.0'
        : 'black-forest-labs/FLUX.1-dev';
      try {
        const imageUrl = await browserHuggingFaceImage(styledPrompt, model);
        return await syncUsage({
          url: imageUrl, imageUrl, provider: 'Hugging Face Inference API', model,
          prompt: prompt.trim(), enhancedPrompt: styledPrompt, seed
        }, 'image', currentUser);
      } catch (error) {
        console.warn('[Image] Selected Hugging Face model failed; switching providers:', error.message);
      }
    }

    // ─ Engine 1: Pollinations FLUX ─
    try {
      const selectedPollinationsModel = imageEngine === 'pollinations-hd' ? 'flux-hd' : 'flux';
      const fluxUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(styledPrompt)}?width=${targetWidth}&height=${targetHeight}&seed=${seed}&nologo=true&model=${selectedPollinationsModel}`;
      const fluxRes = await fetchWithTimeout(fluxUrl, {}, 18000);
      const fluxType = fluxRes.headers.get('content-type') || '';
      const fluxBlob = fluxType.startsWith('image/') ? await fluxRes.blob() : null;
      if (!fluxRes.ok || !fluxBlob || fluxBlob.size < 2000) throw new Error('Pollinations returned an empty image.');
      return await syncUsage({
        url: fluxUrl,
        imageUrl: fluxUrl,
        provider: referenceImage ? 'Pollinations prompt-only edit fallback' : 'Pollinations FLUX',
        model: imageEngine === 'pollinations-hd' ? 'Pollinations HD FLUX' : 'FLUX.1-Schnell',
        prompt: prompt.trim(),
        enhancedPrompt: styledPrompt,
        seed
      }, 'image', currentUser);
    } catch (e) {
      console.warn('[Image] Pollinations primary failed:', e.message);
    }

    if (HF_IMAGE_KEY) {
      try {
        const model = 'black-forest-labs/FLUX.1-schnell';
        const imageUrl = await browserHuggingFaceImage(styledPrompt, model);
        return await syncUsage({
          url: imageUrl, imageUrl, provider: 'Hugging Face Inference API', model,
          prompt: prompt.trim(), enhancedPrompt: styledPrompt, seed
        }, 'image', currentUser);
      } catch (error) {
        console.warn('[Image] Hugging Face fallback failed:', error.message);
      }
    }

    // ─ Engine 2: Fal AI FLUX Schnell ─
    if (FAL_KEY) {
      try {
        const falRes = await fetchWithTimeout(
          'https://fal.run/fal-ai/flux/schnell',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Key ${FAL_KEY}`
            },
            body: JSON.stringify({
              prompt: styledPrompt,
              image_size: { width: targetWidth, height: targetHeight },
              num_inference_steps: 4,
              seed
            })
          },
          25000
        );
        if (falRes.ok) {
          const falData = await falRes.json();
          const imgUrl = falData.images?.[0]?.url;
          if (typeof imgUrl === 'string' && imgUrl.trim()) {
            return await syncUsage({
              url: imgUrl,
              imageUrl: imgUrl,
              provider: 'Fal AI',
              model: 'FLUX.1-Schnell',
              prompt: prompt.trim(),
              enhancedPrompt: styledPrompt,
              seed
            }, 'image', currentUser);
          }
        }
      } catch (falErr) {
        console.warn('[Image] Fal AI failed:', falErr.message);
      }
    }

    // ─ Engine 4: Cloudflare Workers AI FLUX ─
    if (CLOUDFLARE_ACCT && CLOUDFLARE_TOKEN) {
      try {
        const cfRes = await fetchWithTimeout(
          `https://api.cloudflare.com/client/v4/accounts/${CLOUDFLARE_ACCT}/ai/run/@cf/black-forest-labs/flux-1-schnell`,
          {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${CLOUDFLARE_TOKEN}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({ prompt: styledPrompt, num_steps: 4 })
          },
          25000
        );
        if (cfRes.ok) {
          const cfData = await cfRes.json();
          if (typeof cfData.result?.image === 'string' && cfData.result.image.trim()) {
            const dataUrl = `data:image/png;base64,${cfData.result.image}`;
            return await syncUsage({
              url: dataUrl,
              imageUrl: dataUrl,
              provider: 'Cloudflare AI',
              model: 'FLUX.1-Schnell',
              prompt: prompt.trim(),
              enhancedPrompt: styledPrompt,
              seed
            }, 'image', currentUser);
          }
        }
      } catch (cfErr) {
        console.warn('[Image] Cloudflare failed:', cfErr.message);
      }
    }

    // ─ Final Deterministic High-Definition Fallback ─
    if (REPLICATE_IMAGE_KEY) {
      try {
        const model = 'black-forest-labs/flux-schnell';
        const imageUrl = await browserReplicateImage(styledPrompt, aspectRatio);
        return await syncUsage({
          url: imageUrl, imageUrl, provider: 'Replicate', model,
          prompt: prompt.trim(), enhancedPrompt: styledPrompt, seed
        }, 'image', currentUser);
      } catch (error) {
        console.warn('[Image] Replicate fallback failed:', error.message);
      }
    }

    // ─ Resilient Pollinations Failover (Guaranteed image generation) ─
    const fallbackPollinationsUrl = `https://image.pollinations.ai/prompt/${encoded}?width=${targetWidth}&height=${targetHeight}&seed=${seed}&nologo=true&model=flux`;
    return await syncUsage({
      url: fallbackPollinationsUrl,
      imageUrl: fallbackPollinationsUrl,
      provider: referenceImage ? 'Pollinations prompt-only edit fallback' : 'Pollinations AI',
      model: 'FLUX.1-Schnell',
      prompt: prompt.trim(),
      enhancedPrompt: styledPrompt,
      seed
    }, 'image', currentUser);
  },

  // ─ VIDEO STUDIO GENERATION ─
  /**
   * Flexible generateVideo supporting both:
   * 1. generateVideo(prompt, options)
   * 2. generateVideo({ prompt, motionSpeed, cameraAngle, duration })
   */
  async generateVideo(arg1, arg2 = {}) {
    return generateVideoWithProviders(arg1, arg2);
  },

  // ─ MULTIMODAL FILE READER ─
  async readFileContent(file) {
    if (!file) return '';
    const maxBytes = 50 * 1024 * 1024;
    if (file.size > maxBytes) {
      throw new Error(`File is too large (${(file.size / 1024 / 1024).toFixed(1)} MB). Maximum allowed size is 50 MB.`);
    }

    const mimeType = String(file.type || '').toLowerCase();
    const extension = String(file.name || '').split('.').pop().toLowerCase();
    if (extension === 'docx' || mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
      return readDocxText(file);
    }
    if (extension === 'doc' || mimeType === 'application/msword') {
      throw new Error('Legacy .doc files cannot be reliably extracted in the browser. Save this document as PDF or DOCX and attach it again.');
    }

    const textTypes = ['text/', 'application/json', 'application/xml', 'application/javascript', 'application/typescript'];
    const isText = textTypes.some((type) => mimeType.startsWith(type)) ||
      /\.(txt|md|csv|json|js|jsx|ts|tsx|py|java|cpp|c|cs|go|rs|php|rb|sh|yaml|yml|html|css|sql|xml)$/i.test(file.name);

    if (isText) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (e) => resolve(e.target.result);
        reader.onerror = () => reject(new Error('Failed reading text file'));
        reader.readAsText(file);
      });
    }

    if (mimeType.startsWith('image/')) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (e) => resolve(`[Attached image: ${file.name}]\n${e.target.result}`);
        reader.onerror = () => reject(new Error('Failed reading image file'));
        reader.readAsDataURL(file);
      });
    }

    if (mimeType === 'application/pdf' || extension === 'pdf') {
      return `[Attached PDF: ${file.name} (${(file.size / 1024).toFixed(0)} KB). You may ask questions regarding its structure or contents.]`;
    }

    return `[Attached file: ${file.name} (${(file.size / 1024).toFixed(0)} KB)]`;
  }
};

export default apiRouter;


