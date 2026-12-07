import { 
  GEMINI_KEYS, 
  GROQ_KEYS, 
  OPENROUTER_KEYS, 
  getRotatedKeys,
  selectScopedPoolKeys,
  markKeyFailure,
  recordKeySuccess,
  isKeyHealthy,
  resolveModelRoute,
  classifyTaskType,
  createLatencyWatchdog,
  buildContinuationContext,
  LATENCY_TIMEOUT_MS,
  HIGH_EFFORT_TIMEOUT_MS,
  CODE_GENERATION_MAX_TOKENS
} from '../../../lib/ai/router';
import { MASTER_SYSTEM_PROMPT } from '../../../lib/llm/prompts/systemPrompt';
import { buildInjectedConnectorContext, ConnectorContextPayload } from '../../../lib/connectors';
import { isResearchQuery, formatResearchPrompt, getResearchTokenBudget, RESEARCH_TOKEN_BUDGET } from '../../../lib/ai/researchFormatter';
import { shouldAutoWebSearch, webSearch } from '../../../services/webSearch';
import { smartBrowse, formatBrowseContext } from '../../../lib/search/webBrowser';
import { classifySearchIntent } from '../../../lib/search/searchClassifier';
import { toGeminiInlineData } from '../../../services/aiModels';
import { buildHydrogenQuotaMessage, checkHydrogenDailyQuota, recordHydrogenDailyUsage } from '../../../lib/ai/quota';
import { isHydrogenModel } from '../../../lib/ai/models';
import { sanitizeZuloraIdentityText } from '../../../../server/handlers/identity.js';

// Dynamic effort-level token budget resolver scaling up to 65,536 tokens
function resolveEffortTokenBudget(effortLevel: string, coding: boolean = false): number {
  const EFFORT_BUDGETS: Record<string, number> = { low: 4096, medium: 16384, high: 32768, extra: 50000, max: 65536 };
  let budget = EFFORT_BUDGETS[effortLevel] ?? 16384;
  if (coding && budget < 45000) budget = 65536;
  return budget;
}

export const runtime = 'edge';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

interface StreamStats {
  tokenCount: number;
  signal?: AbortSignal;
  responseText: string;
  firstTokenAt?: number;
}

function estimateTokenCount(text: string): number {
  const trimmed = text.trim();
  return trimmed ? Math.ceil(trimmed.length / 4) : 0;
}

function emitProviderChunk(
  chunk: string,
  controller: ReadableStreamDefaultController,
  encoder: TextEncoder,
  stats: StreamStats
) {
  if (!chunk || stats.signal?.aborted) return;
  stats.responseText += chunk;
  stats.tokenCount = estimateTokenCount(stats.responseText);
  stats.firstTokenAt ||= Date.now();
  const elapsedSeconds = Math.max(0.1, (Date.now() - stats.firstTokenAt) / 1000);
  const payload = JSON.stringify({
    token: chunk,
    tokenCount: stats.tokenCount,
    tokensPerSec: Number((stats.tokenCount / elapsedSeconds).toFixed(1)),
    estimated: true
  });
  controller.enqueue(encoder.encode(['event: token', `data: ${payload}`, '', ''].join('\n')));
}

// 2-Second Latency Switcher linked abort signal
function linkedFetchSignal(parent?: AbortSignal, timeoutMs = LATENCY_TIMEOUT_MS) {
  const fetchController = new AbortController();
  let disarmed = false;
  const abortFromParent = () => fetchController.abort(parent?.reason);
  if (parent?.aborted) fetchController.abort(parent.reason);
  else parent?.addEventListener('abort', abortFromParent, { once: true });
  const timeoutId = setTimeout(() => {
    if (!disarmed) {
      fetchController.abort(new Error(`Latency threshold exceeded: ${timeoutMs}ms`));
    }
  }, timeoutMs);
  return {
    signal: fetchController.signal,
    disarm: () => {
      disarmed = true;
      clearTimeout(timeoutId);
    },
    cleanup: () => {
      disarmed = true;
      clearTimeout(timeoutId);
      parent?.removeEventListener('abort', abortFromParent);
    }
  };
}

async function streamFromGemini(
  messages: Array<{ role: string; content: string }>,
  model: string,
  controller: ReadableStreamDefaultController,
  encoder: TextEncoder,
  stats: StreamStats,
  systemInstruction?: string,
  maxOutputTokens: number = 16384,
  options: {
    strictModel?: boolean;
    attachments?: any[];
    timeoutMs?: number;
    enableWebSearch?: boolean;
    pinnedAccount?: string;
    pinnedKeyIndex?: number;
    strictAccount?: boolean;
    allowMultiAccountFailover?: boolean;
    onResolved?: (info: { model: string; keyIndex: number }) => void;
  } = {}
): Promise<boolean> {
  const effectiveMessages = stats.responseText 
    ? buildContinuationContext(messages, stats.responseText)
    : messages;

  const inlineParts = (options.attachments || [])
    .map(toGeminiInlineData)
    .filter(Boolean)
    .map((p: any) => ({ inlineData: { mimeType: p.mimeType, data: p.data } }));

  const nonSystem = effectiveMessages.filter(m => m.role !== 'system');
  const contents = nonSystem.map((m, idx) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [
      { text: String(m.content || '') },
      ...(m.role === 'user' && inlineParts.length && idx === nonSystem.length - 1 ? inlineParts : [])
    ]
  }));

  const systemMessage = systemInstruction || messages.find(m => m.role === 'system')?.content || MASTER_SYSTEM_PROMPT;
  const normalizedRawModel = String(model || 'gemini-3.8-flash').trim().toLowerCase();
  const normalizedTargetModel =
    normalizedRawModel.includes('hydrogen')
      ? 'gemini-4-hydrogen'
      : normalizedRawModel === 'gemini-3.5-flash-lite' || normalizedRawModel.includes('3.5')
        ? 'gemini-3.5-flash-lite'
        : normalizedRawModel === 'gemini-3.6-flash' || normalizedRawModel.includes('3.6')
          ? 'gemini-3.6-flash'
          : normalizedRawModel === 'gemini-3.1-flash-lite' || normalizedRawModel.includes('3.1')
            ? 'gemini-3.1-flash-lite'
            : 'gemini-3.8-flash';
  const candidateModels = options.strictModel
    ? (normalizedTargetModel === 'gemini-4-hydrogen'
        ? ['gemini-4-hydrogen', 'gemini-3.8-flash']
        : normalizedTargetModel === 'gemini-3.8-flash'
          ? ['gemini-3.8-flash', 'gemini-3.6-flash']
          : normalizedTargetModel === 'gemini-3.6-flash'
            ? ['gemini-3.6-flash', 'gemini-3.8-flash']
            : [normalizedTargetModel])
    : normalizedTargetModel === 'gemini-3.5-flash-lite'
      ? ['gemini-3.5-flash-lite', 'gemini-3.8-flash']
      : ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'];
  const rotatedKeys = selectScopedPoolKeys('gemini', GEMINI_KEYS, {
    pinnedAccount: options.pinnedAccount,
    pinnedKeyIndex: options.pinnedKeyIndex,
    strictAccount: options.strictAccount,
    allowMultiAccountFailover: options.allowMultiAccountFailover,
    includeCooling: true
  });
  const timeoutMs = options.timeoutMs || (
    normalizedTargetModel === 'gemini-4-hydrogen'
      ? 42_000
      : normalizedTargetModel === 'gemini-3.8-flash' || inlineParts.length > 0
        ? 32_000
        : LATENCY_TIMEOUT_MS
  );

  for (const targetModel of candidateModels) {
    for (let keyIdx = 0; keyIdx < rotatedKeys.length; keyIdx += 1) {
      const key = rotatedKeys[keyIdx];
      if (stats.signal?.aborted) return false;
      if (!key) continue;
      const startedAt = Date.now();
      const fetchSignal = linkedFetchSignal(stats.signal, timeoutMs);
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${targetModel}:streamGenerateContent?alt=sse&key=${key}`;

        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: contents.length ? contents : [{ role: 'user', parts: [{ text: 'Hello' }] }],
            ...(systemMessage ? { system_instruction: { parts: [{ text: systemMessage }] } } : {}),
            ...(options.enableWebSearch && !inlineParts.length ? { tools: [{ google_search: {} }] } : {}),
            generationConfig: {
              temperature: 0.7,
              maxOutputTokens: Math.max(16384, maxOutputTokens)
            }
          }),
          signal: fetchSignal.signal
        });

        if (res.status === 404) {
          fetchSignal.cleanup();
          break;
        }
        if (res.status === 429 || res.status === 401 || res.status === 403 || res.status >= 500 || !res.ok || !res.body) {
          fetchSignal.cleanup();
          markKeyFailure(key);
          continue;
        }

        (options as any).onResolved?.({ model: targetModel, keyIndex: keyIdx + 1 });

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let receivedAnyChunk = false;

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if (!receivedAnyChunk) {
            receivedAnyChunk = true;
            fetchSignal.disarm();
            recordKeySuccess(key, Date.now() - startedAt);
          }
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';

          for (const line of lines) {
            const trimmed = line.trim();
            if (trimmed.startsWith('data:')) {
              const jsonStr = trimmed.slice(5).trim();
              if (!jsonStr || jsonStr === '[DONE]') continue;
              try {
                const data = JSON.parse(jsonStr);
                const textChunk = data.candidates?.[0]?.content?.parts?.[0]?.text;
                if (textChunk) {
                  emitProviderChunk(textChunk, controller, encoder, stats);
                }
              } catch {
                // skip unparseable fragments
              }
            }
          }
        }
        fetchSignal.cleanup();

        if (receivedAnyChunk) {
          return true;
        }
      } catch {
        fetchSignal.cleanup();
        markKeyFailure(key);
        if (stats.signal?.aborted) return false;
        if (stats.responseText.trim().length > 80) return true;
      }
    }
  }
  return false;
}

async function streamFromOpenAiCompatible(
  endpoint: string,
  key: string,
  model: string,
  messages: Array<{ role: string; content: string }>,
  controller: ReadableStreamDefaultController,
  encoder: TextEncoder,
  stats: StreamStats,
  systemInstruction?: string,
  maxTokens: number = 16384,
  extraHeaders: Record<string, string> = {}
): Promise<boolean> {
  if (stats.signal?.aborted || !key) return false;
  const startedAt = Date.now();
  const cappedMaxTokens = Math.min(Math.max(2048, maxTokens), model.includes('8b') ? 8192 : 32768);
  const fetchSignal = linkedFetchSignal(stats.signal, HIGH_EFFORT_TIMEOUT_MS);

  try {
    const effectiveMessages = stats.responseText 
      ? buildContinuationContext(messages, stats.responseText)
      : messages;

    const formattedMessages = [...effectiveMessages];
    if (systemInstruction && !formattedMessages.some(m => m.role === 'system')) {
      formattedMessages.unshift({ role: 'system', content: systemInstruction });
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
        ...extraHeaders
      },
      body: JSON.stringify({
        model,
        messages: formattedMessages,
        stream: true,
        temperature: 0.7,
        max_tokens: cappedMaxTokens
      }),
      signal: fetchSignal.signal
    });

    if (res.status === 402 || res.status === 404 || res.status === 400) {
      // Model/credit mismatch for this model ID; do not blacklist a healthy key across all models
      fetchSignal.cleanup();
      return false;
    }
    if (res.status === 429 || res.status === 401 || res.status === 403 || res.status >= 500 || !res.ok || !res.body) {
      fetchSignal.cleanup();
      markKeyFailure(key);
      return false;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let receivedAnyToken = false;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!receivedAnyToken) {
        receivedAnyToken = true;
        fetchSignal.disarm();
        recordKeySuccess(key, Date.now() - startedAt);
      }
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith('data:')) {
          const jsonStr = trimmed.slice(5).trim();
          if (!jsonStr || jsonStr === '[DONE]') continue;
          try {
            const data = JSON.parse(jsonStr);
            const token = data.choices?.[0]?.delta?.content;
            if (token) {
              emitProviderChunk(token, controller, encoder, stats);
            }
          } catch {
            // skip
          }
        }
      }
    }
    fetchSignal.cleanup();

    return receivedAnyToken;
  } catch {
    fetchSignal.cleanup();
    markKeyFailure(key);
    return stats.responseText.trim().length > 80;
  }
}

export async function POST(req: Request) {
  let body: {
    messages?: Array<{ role: string; content: string }>;
    prompt?: string;
    model?: string;
    modelId?: string;
    modelPreference?: string;
    stream?: boolean;
    workspaceContext?: ConnectorContextPayload['workspaceContext'];
    driveContext?: ConnectorContextPayload['driveContext'];
    searchContext?: ConnectorContextPayload['searchContext'];
    context?: string;
    personalMemory?: string;
    effortLevel?: string;
    coding?: boolean;
  };

  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON request payload' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  const rawMessages = Array.isArray(body.messages) ? body.messages : [{ role: 'user', content: String(body.prompt || '') }];
  const mappedMessages = rawMessages.map((m: { role?: string; content?: string }, idx: number) => {
    const isCurrentPrompt = idx === rawMessages.length - 1;
    let content = String(m.content || '');
    if (!isCurrentPrompt) {
      content = content.replace(/\[\s*(?:send_email|sheets_create|drive_upload)[\s\S]*?\]/gi, '');
      if (content.length > 2600) {
        content = content.replace(/```[^\r\n]*\r?\n[\s\S]{1200,}?```/g, '```code\n[Earlier code block omitted for token efficiency]\n```').slice(-3000);
      }
    }
    return { role: m.role || 'user', content };
  });
  const recentWindow = mappedMessages.slice(-10);
  let charBudget = 28_000;
  const messages: Array<{ role: string; content: string }> = [];
  for (let i = recentWindow.length - 1; i >= 0 && charBudget > 0; i -= 1) {
    const item = recentWindow[i];
    const trimmedContent = item.content.slice(-charBudget);
    if (trimmedContent) {
      messages.unshift({ role: item.role, content: trimmedContent });
      charBudget -= trimmedContent.length;
    }
  }

  const lastUserPrompt = messages.filter(m => m.role === 'user').pop()?.content || '';

  // Inject Connector Context
  const injectedConnectorText = buildInjectedConnectorContext({
    workspaceContext: body.workspaceContext,
    driveContext: body.driveContext,
    searchContext: body.searchContext
  });

  let effectiveSystemPrompt = MASTER_SYSTEM_PROMPT;
  if (body.personalMemory) {
    effectiveSystemPrompt += `\n\n${body.personalMemory}`;
  } else if ((body as any).aiBrain || (body as any).userVault) {
    const aiBrain = (body as any).aiBrain || {};
    const userVault = (body as any).userVault || {};
    const memParts = [
      aiBrain.talkStyle && `Tone/Style: ${aiBrain.talkStyle}`,
      aiBrain.customInstructions && `Instructions: ${aiBrain.customInstructions}`,
      userVault.preferences && `User Preferences: ${userVault.preferences}`,
      userVault.keyFacts && `Key Facts: ${userVault.keyFacts}`
    ].filter(Boolean);
    if (memParts.length) {
      effectiveSystemPrompt += `\n\n[USER PERSONAL BRAIN & VAULT CONTEXT]:\n${memParts.join('\n')}`;
    }
  }

  if (Array.isArray((body as any).contextMemory) && (body as any).contextMemory.length) {
    const recent = (body as any).contextMemory.slice(-6).join('\n');
    effectiveSystemPrompt += `\n\n[RECENT CHAT CONTEXT MEMORY]:\n${recent}`;
  }

  if (injectedConnectorText) {
    effectiveSystemPrompt += `\n\nWEB CONTEXT:\n${injectedConnectorText}`;
  }
  if (body.context) {
    effectiveSystemPrompt += `\n\nADDITIONAL REQUEST CONTEXT:\n${body.context}`;
  }

  // Model Routing & Task Classification - Strict Binding to Client Selection
  const requestedModel = body.modelId || body.modelPreference || body.model || 'auto';
  const bodyAttachments = Array.isArray((body as any)?.attachments) ? (body as any).attachments : [];
  const videoFiles = Array.isArray((body as any)?.videoFiles)
    ? (body as any).videoFiles
    : bodyAttachments.filter((att: any) => String(att?.mimeType || att?.type || '').toLowerCase().startsWith('video/'));
  const hasAttachments = Boolean(body.driveContext) || bodyAttachments.length > 0 || videoFiles.length > 0;
  const requestedEffortLevel = String(body.effortLevel || 'medium').toLowerCase();
  const resolved = resolveModelRoute(requestedModel, lastUserPrompt, hasAttachments, requestedEffortLevel);
  const { provider: initialProvider, model: initialModel, isAuto, strictModel, maxTokens, taskType, timeoutMs } = resolved;
  const isSimpleAuto = isAuto && taskType === 'simple' && !hasAttachments;
  const effortLevel = isSimpleAuto ? 'low' : requestedEffortLevel;
  let provider = initialProvider;
  let model = initialModel;

  const getInstantSmallTalkReply = (text: string): string | null => {
    const clean = String(text || '').trim().toLowerCase().replace(/[!?.~,]+$/g, '').trim();
    if (!clean || clean.length > 48) return null;
    if (/^(h+i+|h+e+l+o+|h+e+y+|y+o+|s+u+p+|h+y+|namaste+|hola+|good\s+(morning|afternoon|evening))$/i.test(clean)) {
      return 'Hi! How can I help you today?';
    }
    if (/^(how\s+are\s+you(\s+doing)?|how'?s\s+it\s+going|what'?s\s+up|kya\s+haal(\s+hai)?)$/i.test(clean)) {
      return "I'm doing great and ready to help! What would you like to work on?";
    }
    if (/^(who\s+are\s+you|what\s+is\s+your\s+name|introduce\s+yourself)$/i.test(clean)) {
      return "I'm Zulora AI. Ask me anything or start building right away!";
    }
    return null;
  };

  const strictModelResolved = Boolean(strictModel);
  const pinnedAccount = String((body as any).pinnedAccount || (body as any).accountId || req.headers.get('x-zulora-account') || '').trim() || undefined;
  const rawPinnedKeyIndex = (body as any).pinnedKeyIndex ?? req.headers.get('x-zulora-key-index');
  const pinnedKeyIndex = rawPinnedKeyIndex !== undefined && rawPinnedKeyIndex !== null && rawPinnedKeyIndex !== ''
    ? Number(rawPinnedKeyIndex)
    : undefined;
  const strictAccount = Boolean((body as any).strictAccount || pinnedAccount || (pinnedKeyIndex !== undefined && Number.isInteger(pinnedKeyIndex)));
  const allowMultiAccountFailover = !strictAccount || Boolean((body as any).allowMultiAccountFailover);
  if (isHydrogenModel(model)) {
    const uid = String((body as any).userId || '').trim();
    const planTier = String((body as any).planTier || 'free').trim();
    const hStatus = await checkHydrogenDailyQuota(uid || undefined, planTier, planTier.toLowerCase().includes('pro')).catch(() => null);
    if (hStatus && !hStatus.allowed) {
      return new Response(
        JSON.stringify({
          error: buildHydrogenQuotaMessage(hStatus),
          hydrogenLimitReached: true,
          usedCount: hStatus.used,
          dailyLimit: hStatus.limit,
          planTier: hStatus.tierLabel
        }),
        { status: 429, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (hStatus?.allowed && uid) {
      recordHydrogenDailyUsage(uid).catch(() => {});
    }
  }
  const effortBudget = resolveEffortTokenBudget(effortLevel, taskType === 'coding' || Boolean(body.coding));
  const wantsStream = body.stream !== false;

  // Smart Automatic Web Search & Image Discovery (no search on greetings/simple math)
  const searchIntent = classifySearchIntent(lastUserPrompt, {
    enableWebSearch: Boolean((body as any).enableWebSearch),
    hasAttachments,
    isCoding: taskType === 'coding' || taskType === 'video'
  });
  const wantsWebSearch = searchIntent.shouldSearch;
  if (isAuto && wantsWebSearch) {
    provider = 'gemini';
    model = 'gemini-3.8-flash';
  }
  let searchSources: any[] = Array.isArray((body as any).searchResults) ? (body as any).searchResults : [];
  let searchImages: any[] = Array.isArray((body as any).searchImages) ? (body as any).searchImages : [];
  if (wantsWebSearch && !searchSources.length && (searchIntent.query || lastUserPrompt)) {
    try {
      const browseOut = await smartBrowse(searchIntent.query || lastUserPrompt, {
        includeAnswer: true,
        includeImages: true,
        wantsImages: searchIntent.wantsImages,
        urls: searchIntent.urls,
        maxResults: 6,
        searchDepth: 'advanced',
      });
      const browseContext = formatBrowseContext(browseOut, 5000);
      if (browseContext) effectiveSystemPrompt += `\n\n${browseContext}`;
      searchSources = (browseOut.results || []).map(r => ({
        title: r.title,
        url: r.url,
        domain: r.domain,
        snippet: r.snippet,
      }));
      searchImages = browseOut.images || [];
    } catch {
      try {
        const searchOut = await webSearch(searchIntent.query || lastUserPrompt);
        if (searchOut?.context) effectiveSystemPrompt += `\n\n${searchOut.context}`;
        searchSources = searchOut?.results || [];
        searchImages = searchOut?.images || [];
      } catch {}
    }
  }

  // Deep Research 8-Part Structured Output Injection & Token Budget Scaling
  const isResearch = isResearchQuery(lastUserPrompt, requestedModel) || taskType === 'research';
  if (isResearch) {
    effectiveSystemPrompt = formatResearchPrompt(effectiveSystemPrompt, injectedConnectorText);
  }
  const researchBudget = isResearch ? getResearchTokenBudget(effortLevel) : 0;
  const finalTokenBudget = isSimpleAuto
    ? Math.min(maxTokens || 2048, 4096)
    : Math.max(maxTokens, effortBudget, researchBudget, CODE_GENERATION_MAX_TOKENS);

  const instantSmallTalk = isSimpleAuto && messages.length <= 2 ? getInstantSmallTalkReply(lastUserPrompt) : null;
  if (instantSmallTalk) {
    const fastModel = 'gemini-3.5-flash-lite';
    const fastProvider = 'Zulora 3.5 Flash Lite';
    if (!wantsStream) {
      return new Response(JSON.stringify({
        text: instantSmallTalk,
        model: fastModel,
        provider: fastProvider,
        fastPath: true
      }), {
        headers: { 'Content-Type': 'application/json' }
      });
    }
    const encoder = new TextEncoder();
    const fastStream = new ReadableStream({
      start(controller) {
        const emitFast = (event: string, value: unknown) => {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(value)}\n\n`));
        };
        emitFast('ping', { ok: true, timestamp: Date.now() });
        emitFast('provider', { provider: fastProvider, model: fastModel, taskType: 'simple' });
        emitFast('chunk', { text: instantSmallTalk });
        emitFast('done', {
          done: true,
          text: instantSmallTalk,
          model: fastModel,
          provider: fastProvider,
          tokenCount: Math.max(1, Math.ceil(instantSmallTalk.length / 4)),
          estimated: true,
          fastPath: true
        });
        controller.close();
      }
    });
    return new Response(fastStream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform, no-store, must-revalidate',
        'X-AI-Model': fastModel,
        'X-AI-Provider': fastProvider
      }
    });
  }

  // Non-streaming fallback
  if (!wantsStream) {
    for (const key of getRotatedKeys('gemini', GEMINI_KEYS).slice(0, 3)) {
      try {
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: messages.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
            system_instruction: { parts: [{ text: effectiveSystemPrompt }] }
          })
        });
        if (res.ok) {
          const data = await res.json();
          const text = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
          return new Response(JSON.stringify({
            text,
            model,
            provider: 'Google Gemini',
            ...(searchSources.length ? { sources: searchSources } : {}),
            ...(searchImages.length ? { images: searchImages } : {})
          }), {
            headers: { 'Content-Type': 'application/json' }
          });
        }
      } catch {}
    }

    return new Response(JSON.stringify({ error: 'No AI model provider responded cleanly. Please retry in a moment.', model, provider }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  // Real-time Ultra-Fast SSE Token Streaming (<0.5s Latency)
  const encoder = new TextEncoder();
  const abortController = new AbortController();
  const abortFromRequest = () => abortController.abort(req.signal.reason);
  if (req.signal.aborted) abortController.abort(req.signal.reason);
  else req.signal.addEventListener('abort', abortFromRequest, { once: true });

  let heartbeatTimer: any = null;

  const stream = new ReadableStream({
    async start(controller: ReadableStreamDefaultController) {
      const stats: StreamStats = { tokenCount: 0, responseText: '', signal: abortController.signal };

      const emit = (event: string, value: unknown) => {
        if (!abortController.signal.aborted) {
          try {
            controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(value)}\n\n`));
          } catch {}
        }
      };

      // Flush immediate initial SSE ping (<50ms) to lock connection and bypass proxy buffering
      try {
        controller.enqueue(encoder.encode(': ping\n\n'));
      } catch {}
      emit('ping', { ok: true, timestamp: Date.now() });
      emit('provider', { provider, model, taskType });
      if (!isSimpleAuto) {
        emit('thinking', { status: 'thinking' });
      }

      // Active heartbeat every 15s to keep stream alive
      heartbeatTimer = setInterval(() => {
        if (!abortController.signal.aborted) {
          try {
            controller.enqueue(encoder.encode(': heartbeat\n\n'));
          } catch {
            clearInterval(heartbeatTimer);
          }
        } else {
          clearInterval(heartbeatTimer);
        }
      }, 15000);

      let streamed = false;
      let activeProvider: string = provider;
      let activeModel: string = model;

      // 1. Strict Primary Engine Dispatch
      if (provider === 'gemini') {
        streamed = await streamFromGemini(messages, model, controller, encoder, stats, effectiveSystemPrompt, finalTokenBudget, {
          strictModel: strictModelResolved,
          attachments: bodyAttachments,
          timeoutMs,
          pinnedAccount,
          pinnedKeyIndex,
          strictAccount,
          allowMultiAccountFailover,
          enableWebSearch: wantsWebSearch && !searchSources.length && !hasAttachments && taskType !== 'coding',
          onResolved: ({ model: resolvedModel, keyIndex }) => {
            activeModel = resolvedModel;
            activeProvider = `Zulora Engine (Node #${keyIndex})`;
            emit('provider', { provider: activeProvider, model: activeModel });
          }
        });
      } else if (provider === 'groq') {
        const rotatedGroqKeys = getRotatedKeys('groq', GROQ_KEYS, new Set(), true);
        for (let kIdx = 0; kIdx < rotatedGroqKeys.length; kIdx += 1) {
          const groqKey = rotatedGroqKeys[kIdx];
          if (streamed) break;
          for (const gModel of ['llama-3.3-70b-versatile', 'openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'llama-3.1-8b-instant']) {
            if (streamed) break;
            activeModel = gModel;
            activeProvider = `Zulora Turbo LPU (Node #${kIdx + 1})`;
            streamed = await streamFromOpenAiCompatible('https://api.groq.com/openai/v1/chat/completions', groqKey, activeModel, messages, controller, encoder, stats, effectiveSystemPrompt, finalTokenBudget);
            if (streamed) emit('provider', { provider: activeProvider, model: activeModel });
          }
        }
      } else if (provider === 'openrouter') {
        const orHeaders = { 'HTTP-Referer': 'https://zulora.in', 'X-Title': 'Zulora AI' };
        const orModels = [
          'openrouter/auto',
          'meta-llama/llama-3.3-70b-instruct:free',
          'google/gemini-2.0-flash-exp:free',
          'mistralai/mistral-small-3.1-24b-instruct:free',
          'deepseek/deepseek-chat-v3-0324:free',
          'meta-llama/llama-3.3-70b-instruct',
          'qwen/qwen-2.5-72b-instruct',
          'google/gemini-2.0-flash-001'
        ];
        const rotatedOrKeys = getRotatedKeys('openrouter', OPENROUTER_KEYS, new Set(), true);
        for (const orModel of orModels) {
          if (streamed) break;
          for (let kIdx = 0; kIdx < rotatedOrKeys.length; kIdx += 1) {
            const orKey = rotatedOrKeys[kIdx];
            if (streamed) break;
            activeModel = orModel;
            activeProvider = `Zulora Multi-Cloud (Node #${kIdx + 1})`;
            streamed = await streamFromOpenAiCompatible('https://openrouter.ai/api/v1/chat/completions', orKey, activeModel, messages, controller, encoder, stats, effectiveSystemPrompt, finalTokenBudget, orHeaders);
            if (streamed) emit('provider', { provider: activeProvider, model: activeModel });
          }
        }
      }

      if (abortController.signal.aborted) {
        clearInterval(heartbeatTimer);
        return;
      }

      // 2. Intelligent Failover Waterfall with Token Continuity (never switch provider mid-task if tokens already streamed)
      if (!streamed && !stats.responseText && !(strictAccount && !allowMultiAccountFailover)) {
        if (!stats.responseText) {
          emit('thinking', { status: 'reconnecting', message: 'Switching to next healthy model cluster...' });
        }

        // Waterfall routing maintaining token continuity
        if (!isAuto) {
          if (provider === 'gemini') {
            activeProvider = 'Zulora Turbo LPU (Fallback)';
            activeModel = 'llama-3.3-70b-versatile';
            emit('provider', { provider: activeProvider, model: activeModel });
            for (const groqKey of getRotatedKeys('groq', GROQ_KEYS)) {
              if (streamed) break;
              streamed = await streamFromOpenAiCompatible('https://api.groq.com/openai/v1/chat/completions', groqKey, activeModel, messages, controller, encoder, stats, effectiveSystemPrompt, finalTokenBudget);
            }
          } else if (provider === 'groq') {
            activeProvider = 'Zulora Engine (Fallback)';
            activeModel = 'gemini-3.8-flash';
            emit('provider', { provider: activeProvider, model: activeModel });
            streamed = await streamFromGemini(messages, activeModel, controller, encoder, stats, effectiveSystemPrompt, finalTokenBudget);
          } else if (provider === 'openrouter') {
            activeProvider = 'Zulora Engine (Fallback)';
            activeModel = 'gemini-3.8-flash';
            emit('provider', { provider: activeProvider, model: activeModel });
            streamed = await streamFromGemini(messages, activeModel, controller, encoder, stats, effectiveSystemPrompt, finalTokenBudget);
          }
        } else {
          // Auto Mode Waterfall
          if (taskType === 'simple') {
            activeProvider = 'Zulora Turbo LPU';
            activeModel = 'llama-3.3-70b-versatile';
            emit('provider', { provider: activeProvider, model: activeModel });
            for (const groqKey of getRotatedKeys('groq', GROQ_KEYS)) {
              if (streamed) break;
              streamed = await streamFromOpenAiCompatible('https://api.groq.com/openai/v1/chat/completions', groqKey, activeModel, messages, controller, encoder, stats, effectiveSystemPrompt, 16384);
            }
          }

          if (!streamed) {
            activeProvider = 'Zulora 3.8 Flash';
            activeModel = 'gemini-3.8-flash';
            emit('provider', { provider: activeProvider, model: activeModel });
            streamed = await streamFromGemini(messages, activeModel, controller, encoder, stats, effectiveSystemPrompt, finalTokenBudget);
          }

          if (!streamed) {
            activeProvider = 'Zulora Turbo LPU';
            activeModel = 'llama-3.3-70b-versatile';
            emit('provider', { provider: activeProvider, model: activeModel });
            for (const groqKey of getRotatedKeys('groq', GROQ_KEYS)) {
              if (streamed) break;
              streamed = await streamFromOpenAiCompatible('https://api.groq.com/openai/v1/chat/completions', groqKey, activeModel, messages, controller, encoder, stats, effectiveSystemPrompt, finalTokenBudget);
            }
          }

          if (!streamed) {
            activeProvider = 'Zulora Multi-Cloud';
            const orHeaders = { 'HTTP-Referer': 'https://zulora.in', 'X-Title': 'Zulora AI' };
            for (const orModel of ['openrouter/auto', 'meta-llama/llama-3.3-70b-instruct:free', 'google/gemini-2.0-flash-exp:free', 'meta-llama/llama-3.3-70b-instruct']) {
              if (streamed) break;
              const rotatedOrKeys = getRotatedKeys('openrouter', OPENROUTER_KEYS, new Set(), true).slice(0, 3);
              for (let kIdx = 0; kIdx < rotatedOrKeys.length; kIdx += 1) {
                const orKey = rotatedOrKeys[kIdx];
                if (streamed) break;
                activeModel = orModel;
                activeProvider = `Zulora Multi-Cloud (Node #${kIdx + 1})`;
                streamed = await streamFromOpenAiCompatible('https://openrouter.ai/api/v1/chat/completions', orKey, activeModel, messages, controller, encoder, stats, effectiveSystemPrompt, finalTokenBudget, orHeaders);
                if (streamed) emit('provider', { provider: activeProvider, model: activeModel });
              }
            }
          }
        }

        if (!streamed && !stats.responseText) {
          if (searchSources.length) {
            const grounded = `Here is what live web search retrieved:\n\n${searchSources.map((s: any, i: number) => `**${i + 1}. [${s.title}](${s.url})**\n${s.snippet || ''}`).join('\n\n')}`;
            emitProviderChunk(grounded, controller, encoder, stats);
            streamed = true;
          } else {
            emit('error', { error: 'All model clusters are temporarily unavailable. Please retry in a moment.', status: 503 });
            clearInterval(heartbeatTimer);
            if (!abortController.signal.aborted) controller.close();
            req.signal.removeEventListener('abort', abortFromRequest);
            return;
          }
        }
      }

      // Signal completion with accumulated response text and stats
      emit('done', {
        done: true,
        text: sanitizeZuloraIdentityText(stats.responseText || ''),
        model: activeModel,
        provider: activeProvider,
        ...(searchSources.length ? { sources: searchSources } : {}),
        ...(searchImages.length ? { images: searchImages } : {}),
        tokenCount: stats.tokenCount,
        estimated: true
      });
      clearInterval(heartbeatTimer);
      if (!abortController.signal.aborted) controller.close();
      req.signal.removeEventListener('abort', abortFromRequest);
    },
    cancel(reason) {
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      abortController.abort(reason);
      req.signal.removeEventListener('abort', abortFromRequest);
    }
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform, no-store, must-revalidate',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
      'Transfer-Encoding': 'chunked',
      'X-AI-Model': model,
      'X-AI-Provider': provider
    }
  });
}
