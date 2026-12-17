import { firestoreService } from './firestoreService';

async function readJsonSafe(response) {
  const rawText = await response.text().catch(() => '');
  if (!rawText) return {};
  try {
    return JSON.parse(rawText);
  } catch {
    return rawText && !rawText.trim().startsWith('<') ? { error: rawText.trim().slice(0, 220) } : {};
  }
}

export class GenerationApiError extends Error {
  constructor(message, status, payload = {}) {
    super(message);
    this.name = 'GenerationApiError';
    this.status = status;
    this.payload = payload;
  }
}

/** Calls the authenticated server route when it is available (production/Vercel). */
export async function requestGeneration(action, payload, currentUser, endpoint = '/api/ai', externalSignal) {
  let token = '';
  if (currentUser?.getIdToken) {
    try {
      token = await currentUser.getIdToken();
    } catch {
      token = '';
    }
  }

  let response;
  const timeoutMs = action === 'video' ? 90_000 : action === 'image' ? 60_000 : 120_000;
  const controller = new AbortController();
  const abortFromCaller = () => controller.abort(externalSignal?.reason);
  if (externalSignal?.aborted) controller.abort(externalSignal.reason);
  else externalSignal?.addEventListener('abort', abortFromCaller, { once: true });
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      body: JSON.stringify({ action: !currentUser?.uid && action === 'chat' ? 'guest-chat' : action, ...payload }),
      signal: controller.signal
    });
  } catch (error) {
    if (error?.name === 'AbortError') {
      if (externalSignal?.aborted) throw error;
      throw new GenerationApiError(`${action} generation timed out; switching to available fallbacks.`, 504);
    }
    return null;
  } finally {
    window.clearTimeout(timer);
    externalSignal?.removeEventListener('abort', abortFromCaller);
  }

  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('application/json') || response.status === 404) return null;

  const data = await readJsonSafe(response);
  if (!response.ok) {
    throw new GenerationApiError(data.error || `Generation request failed (HTTP ${response.status}).`, response.status, data);
  }
  if (data && typeof data === 'object') {
    data.provider ||= response.headers.get('x-ai-provider') || undefined;
    data.model ||= response.headers.get('x-ai-model') || undefined;
  }
  return data;
}

export async function requestLimits(currentUser) {
  if (!currentUser?.getIdToken) return null;
  let token;
  try { token = await currentUser.getIdToken(); } catch { return null; }
  try {
    const response = await fetch('/api/limits', { cache: 'no-store', headers: { Authorization: `Bearer ${token}` } });
    if (response.status === 404) return null;
    const data = await readJsonSafe(response);
    return response.ok ? data?.usage || null : null;
  } catch { return null; }
}

export async function requestConnectorModel(payload, currentUser, signal) {
  if (!currentUser?.getIdToken) return null;
  let token;
  try { token = await currentUser.getIdToken(); }
  catch { return null; }
  let response;
  try {
    response = await fetch('/api/connector-model', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(payload),
      signal
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    return null;
  }
  if (response.status === 404) return null;
  const data = await readJsonSafe(response);
  if (!response.ok) throw new GenerationApiError(data.error || 'The connector model request failed.', response.status, data);
  return data;
}

export async function requestVoiceAudio(text, voiceId, currentUser) {
  if (!currentUser?.getIdToken) return null;
  let token;
  try { token = await currentUser.getIdToken(); }
  catch { return null; }
  const requestId = globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  const voicePayload = { text, voiceId, requestId };
  const openWebSocket = tokenValue => new Promise(resolve => {
    const chunks = [];
    let finished = false;
    let timeout;
    let socket;
    const partialAudio = () => chunks.length ? new Blob(chunks, { type: 'audio/mpeg' }) : null;
    const finish = result => {
      if (finished) return;
      finished = true;
      window.clearTimeout(timeout);
      try { socket?.close(); } catch { /* The connection may already be closed. */ }
      resolve(result);
    };
    const query = new URLSearchParams({
      model_id: 'eleven_flash_v2_5',
      output_format: 'mp3_44100_128',
      single_use_token: tokenValue,
      inactivity_timeout: '30',
      auto_mode: 'true'
    });
    try {
      socket = new WebSocket(`wss://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}/stream-input?${query}`);
    } catch { finish(null); return; }
    timeout = window.setTimeout(() => finish(partialAudio()), 10_000);
    socket.onopen = () => {
      try {
        socket.send(JSON.stringify({
          text: ' ',
          voice_settings: { stability: 0.48, similarity_boost: 0.78, style: 0.28, use_speaker_boost: true }
        }));
        socket.send(JSON.stringify({ text: `${text} `, try_trigger_generation: true }));
        socket.send(JSON.stringify({ text: '' }));
      } catch { finish(null); }
    };
    socket.onmessage = event => {
      let data;
      try { data = JSON.parse(String(event.data || '')); }
      catch { finish(null); return; }
      if (data.error) { finish(null); return; }
      if (data.audio) {
        try {
          const binary = atob(data.audio);
          const bytes = new Uint8Array(binary.length);
          for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
          chunks.push(bytes);
        } catch { finish(null); return; }
      }
      if (data.is_final) finish(chunks.length ? new Blob(chunks, { type: 'audio/mpeg' }) : null);
    };
    socket.onerror = () => finish(partialAudio());
    socket.onclose = () => { if (!finished) finish(partialAudio()); };
  });

  let useRestFallback = false;
  const reconnectDelays = [300, 600, 1_200];
  for (let attempt = 0; attempt <= reconnectDelays.length; attempt += 1) {
    let tokenResponse;
    try {
      tokenResponse = await fetch('/api/voice-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(voicePayload)
      });
    } catch {
      if (attempt < reconnectDelays.length) {
        await new Promise(resolve => window.setTimeout(resolve, reconnectDelays[attempt]));
        continue;
      }
      useRestFallback = true;
      break;
    }
    if (tokenResponse.status === 404) { useRestFallback = true; break; }
    if (!tokenResponse.ok) {
      const data = await tokenResponse.json().catch(() => ({}));
      if ([408, 425, 429, 500, 502, 503, 504].includes(tokenResponse.status) && attempt < reconnectDelays.length) {
        await new Promise(resolve => window.setTimeout(resolve, reconnectDelays[attempt]));
        continue;
      }
      if ([408, 425, 429, 500, 502, 503, 504].includes(tokenResponse.status)) { useRestFallback = true; break; }
      throw new GenerationApiError(data.error || 'Voice synthesis failed.', tokenResponse.status, data);
    }
    const tokenPayload = await tokenResponse.json().catch(() => ({}));
    if (!tokenPayload.token) { useRestFallback = true; break; }
    const blob = await openWebSocket(tokenPayload.token);
    if (blob?.size) return blob;
    useRestFallback = true;
    if (attempt < reconnectDelays.length) {
      await new Promise(resolve => window.setTimeout(resolve, reconnectDelays[attempt]));
      useRestFallback = false;
    }
  }

  // Recover a failed or disconnected WebSocket through ElevenLabs REST streaming.
  if (!useRestFallback) return null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let response;
    try {
      response = await fetch('/api/voice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(voicePayload)
      });
    } catch {
      if (attempt === 1) return null;
      await new Promise(resolve => window.setTimeout(resolve, 180));
      continue;
    }
    if (response.ok) return response.blob();
    if (response.status === 404) return null;
    if ([408, 425, 429, 500, 502, 503, 504].includes(response.status) && attempt === 0) {
      await new Promise(resolve => window.setTimeout(resolve, 180));
      continue;
    }
    const data = await response.json().catch(() => ({}));
    throw new GenerationApiError(data.error || 'Voice synthesis failed.', response.status, data);
  }
  return null;
}

export async function requestVoiceOptions(currentUser) {
  if (!currentUser?.getIdToken) return null;
  let token;
  try { token = await currentUser.getIdToken(); }
  catch { return null; }
  try {
    const response = await fetch('/api/voices', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
    if (!response.ok) return null;
    const payload = await response.json().catch(() => ({}));
    return Array.isArray(payload.voices) && payload.voices.length ? payload.voices : null;
  } catch { return null; }
}

/** Requests chat output as authenticated server-sent events with transient network & stream-drop recovery. */
export async function requestGenerationStream(payload, currentUser, onToken, onReset, onProvider, signal, guest = false, onProgress = undefined) {
  let token = '';
  const isGuest = guest || !currentUser?.uid;
  if (currentUser?.getIdToken) {
    try { token = await currentUser.getIdToken(); }
    catch { token = ''; }
  }

  const runAttempt = async (attemptPayload, canResetOnRetry = true) => {
    let response = null;
    const retryDelays = [450, 1000];
    for (let attempt = 0; attempt <= retryDelays.length; attempt += 1) {
      if (signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
      try {
        response = await fetch('/api/ai', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          body: JSON.stringify({ action: isGuest ? 'guest-chat-stream' : 'chat-stream', ...attemptPayload }),
          signal
        });
        break;
      } catch (error) {
        if (signal?.aborted || error?.name === 'AbortError') throw error;
        if (attempt < retryDelays.length) {
          await new Promise(resolve => window.setTimeout(resolve, retryDelays[attempt]));
          continue;
        }
        return null;
      }
    }
    if (!response) return null;

    const contentType = response.headers.get('content-type') || '';
    if (response.status === 404) return null;
    if (!response.ok && !contentType.includes('text/event-stream')) {
      const data = await response.json().catch(() => ({}));
      const msg = response.status === 413
        ? 'Attached media payload exceeded the 4.5 MB request limit. Please use a shorter clip or smaller file.'
        : (data.error || `Generation request failed (HTTP ${response.status}).`);
      throw new GenerationApiError(msg, response.status, data);
    }
    if (!contentType.includes('text/event-stream') || !response.body) {
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new GenerationApiError(data.error || `Generation request failed (HTTP ${response.status}).`, response.status, data);
      }
      return null;
    }

    const headerProvider = response.headers.get('x-ai-provider');
    const headerModel = response.headers.get('x-ai-model');
    if (headerProvider || headerModel) onProvider?.({ provider: headerProvider || '', model: headerModel || '' });

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finalResult = null;
    let accumulatedText = '';
    let lastRoute = { provider: headerProvider || '', model: headerModel || '' };
    const consumeFrame = frame => {
      const lines = frame.split(/\r?\n/);
      const event = lines.find(line => line.startsWith('event:'))?.slice(6).trim() || 'message';
      const data = lines.filter(line => line.startsWith('data:')).map(line => line.slice(5).trim()).join('\n');
      if (!data) return;
      let value;
      try { value = JSON.parse(data); } catch { value = { token: data }; }
      if (event === 'token') {
        const tokenValue = String(value.token || '');
        if (tokenValue) accumulatedText += tokenValue;
        onToken?.(tokenValue);
      }
      if (event === 'reset' && canResetOnRetry) {
        accumulatedText = '';
        onReset?.();
      }
      if (event === 'provider') {
        lastRoute = { provider: value.provider || lastRoute.provider, model: value.model || lastRoute.model };
        onProvider?.(value);
      }
      if (event === 'progress') {
        onProgress?.(value);
      }
      if (event === 'done') finalResult = value;
      if (event === 'error') throw new GenerationApiError(value.error || 'The streamed response failed.', value.status || 502, value);
    };

    let streamReadError = null;
    try {
      while (true) {
        const { value, done } = await reader.read();
        buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
        const frames = buffer.split(/\r?\n\r?\n/);
        buffer = frames.pop() || '';
        frames.forEach(consumeFrame);
        if (done) break;
      }
      if (buffer.trim()) consumeFrame(buffer);
    } catch (readErr) {
      if (signal?.aborted || readErr?.name === 'AbortError') throw readErr;
      streamReadError = readErr;
    } finally {
      try { reader.releaseLock(); } catch { /* already released */ }
    }

    if (finalResult) return finalResult;
    if (accumulatedText && !signal?.aborted) {
      return { partial: true, text: accumulatedText, provider: lastRoute.provider, model: lastRoute.model, error: streamReadError };
    }
    if (streamReadError) throw streamReadError;
    return null;
  };

  const firstAttempt = await runAttempt(payload, true);
  if (!firstAttempt || !firstAttempt.partial || signal?.aborted) return firstAttempt;

  const baseMessages = Array.isArray(payload.messages) ? payload.messages : [];
  const continuedMessages = [
    ...baseMessages,
    { role: 'assistant', content: firstAttempt.text },
    { role: 'user', content: `[Continue cleanly from exactly where you left off without repeating earlier text:]\n...${firstAttempt.text.slice(-1500)}` }
  ];
  const continuation = await runAttempt({ ...payload, messages: continuedMessages }, false).catch(() => null);
  if (continuation?.text) {
    return {
      ...continuation,
      text: `${firstAttempt.text}${continuation.text}`,
      provider: continuation.provider || firstAttempt.provider,
      model: continuation.model || firstAttempt.model
    };
  }
  return {
    text: firstAttempt.text,
    provider: firstAttempt.provider || 'Zulora AI',
    model: firstAttempt.model || payload.modelPreference || 'auto'
  };
}

/** Streams real text-to-video provider status from the authenticated video route. */
export async function requestVideoGeneration(payload, currentUser, onProgress, endpoint = '/api/video') {
  if (!currentUser?.getIdToken) return null;
  let token;
  try { token = await currentUser.getIdToken(); }
  catch { return null; }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 57_000);
  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ action: 'video-stream', ...payload }),
      signal: controller.signal
    });
  } catch (error) {
    window.clearTimeout(timer);
    if (error?.name === 'AbortError') throw new GenerationApiError('Video generation timed out. Try again.', 504);
    return null;
  }

  const contentType = response.headers.get('content-type') || '';
  if (response.status === 404) {
    window.clearTimeout(timer);
    return null;
  }
  if (!contentType.includes('text/event-stream') || !response.body) {
    try {
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new GenerationApiError(data.error || `Video request failed (HTTP ${response.status}).`, response.status, data);
      data.provider ||= response.headers.get('x-ai-provider') || undefined;
      return data;
    } finally {
      window.clearTimeout(timer);
    }
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let result = null;
  const consumeFrame = frame => {
    const lines = frame.split(/\r?\n/);
    const event = lines.find(line => line.startsWith('event:'))?.slice(6).trim() || 'message';
    const data = lines.filter(line => line.startsWith('data:')).map(line => line.slice(5).trim()).join('\n');
    if (!data) return;
    let value;
    try { value = JSON.parse(data); } catch { value = { message: data }; }
    if (event === 'progress') onProgress?.(value);
    if (event === 'done') result = value;
    if (event === 'error') throw new GenerationApiError(value.error || 'Video generation failed.', value.status || 502, value);
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() || '';
      frames.forEach(consumeFrame);
      if (done) break;
    }
    if (buffer.trim()) consumeFrame(buffer);
  } finally {
    reader.releaseLock();
    window.clearTimeout(timer);
  }
  if (!result) throw new GenerationApiError('The video status stream ended before a video was ready.', 502);
  return result;
}

export async function checkGenerationAllowance(type, currentUser, requestContext = {}) {
  let result = null;
  try { result = await requestGeneration('allowance', { usageType: type, ...requestContext }, currentUser); }
  catch (error) {
    if (error instanceof GenerationApiError && [403, 429].includes(error.status)) {
      return {
        allowed: false,
        upgradeRequired: Boolean(error.payload?.upgradeRequired),
        usage: error.payload?.usage,
        tier: error.payload?.planTier
      };
    }
    if (error instanceof GenerationApiError && error.status === 401) throw error;
    console.warn(`[Allowance] Server preflight fallback for ${type}:`, error?.message || error);
    result = null;
  }
  const serverAllowance = result?.allowance || null;
  if (serverAllowance && !serverAllowance.allowed) return serverAllowance;
  if (!currentUser?.uid) return serverAllowance;
  try {
    const clientAllowance = await firestoreService.checkUsageAllowance(currentUser.uid, type, { skipTokenLimit: Boolean(requestContext.skipTokenLimit) });
    if (clientAllowance && !clientAllowance.allowed) return clientAllowance;
    return serverAllowance || clientAllowance || null;
  } catch (error) {
    console.warn(`[Allowance] Client usage check fallback for ${type}:`, error?.message || error);
    return serverAllowance || { type, allowed: true, quotaSource: 'fallback' };
  }
}

export async function trackSuccessfulUsage(type, currentUser, estimatedTokens = undefined) {
  try {
    const result = await requestGeneration('usage', { usageType: type, estimatedTokens }, currentUser);
    return result?.usage || { type, tracked: false };
  } catch (error) {
    if (error instanceof GenerationApiError && (error.status === 401 || error.status === 403)) throw error;
    console.warn(`[Usage] Could not sync ${type} quota to the server (continuing):`, error?.message || error);
    return { type, tracked: false };
  }
}
