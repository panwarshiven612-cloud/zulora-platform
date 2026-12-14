/**
 * processor.ts — Shared Video Understanding Types, Tier Limits & Client Bridge
 */

export const VIDEO_TIER_MAX_SECONDS: Record<'free' | 'pro' | 'ultra', number> = {
  free: 40,
  pro: 60,
  ultra: 60
};

// Keep JSON bodies safely under Vercel's 4.5 MB serverless limit (raw ~2.1 MB -> base64 ~2.8 MB)
export const MAX_INLINE_VIDEO_BYTES = 2_100_000;

export interface VideoMetadata {
  duration: number;
  fps: number;
  width: number;
  height: number;
  hasAudio: boolean;
}

export interface VideoClientFrame {
  timestampSec: number;
  timestamp: string;
  mimeType: string;
  dataUrl: string;
  base64: string;
}

export interface VideoHighlightSegment {
  title: string;
  startSec: number;
  endSec: number;
  startTime: string;
  endTime: string;
  score?: number;
  reason?: string;
}

export interface VideoAnalysisResponse {
  ok: boolean;
  cacheId: string;
  planTier: string;
  maxAllowedSeconds: number;
  metadata: VideoMetadata;
  sampledFps: number;
  frameCount: number;
  sceneChangeCount: number;
  contactSheets: string[];
  frames?: Array<{ timestamp?: string; timestampSec?: number; mimeType?: string; dataUrl?: string; base64?: string }>;
  highlights?: VideoHighlightSegment[];
  transcript: {
    hasSpeech: boolean;
    transcriptText: string;
    segments: Array<{ start: number; end: number; timestamp: string; text: string }>;
  };
  timeline: string;
  analysis: string;
}

export function resolveAdaptiveFpsClient(durationSeconds: number): number {
  const d = Math.max(0.1, Number(durationSeconds) || 0);
  if (d <= 10) return 2;
  if (d <= 60) return 1;
  if (d <= 600) return 0.25;
  return Math.min(0.2, 60 / d);
}

function formatMmSsClient(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

function probeAndSampleVideoInBrowser(
  file: File,
  maxAllowedSeconds: number,
  onProgress?: (stage: string, percent: number) => void,
  signal?: AbortSignal
): Promise<{
  metadata: VideoMetadata;
  sampledFps: number;
  frames: VideoClientFrame[];
  contactSheets: string[];
}> {
  return new Promise((resolve, reject) => {
    if (typeof document === 'undefined' || typeof URL === 'undefined') {
      reject(new Error('Browser video extractor unavailable.'));
      return;
    }
    const objectUrl = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    video.setAttribute('playsinline', 'true');
    video.setAttribute('webkit-playsinline', 'true');
    video.crossOrigin = 'anonymous';
    video.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:2px;height:2px;opacity:0.01;pointer-events:none;';
    try { document.body?.appendChild(video); } catch { /* ignore */ }

    let settled = false;
    let startedSampling = false;
    let metadataTimer: number | null = window.setTimeout(() => {
      if (!startedSampling) {
        fail(new Error('Video metadata loading timed out on this device.'));
      }
    }, 8_000);

    const cleanup = () => {
      if (metadataTimer !== null) {
        window.clearTimeout(metadataTimer);
        metadataTimer = null;
      }
      signal?.removeEventListener('abort', onAbort);
      try {
        video.onloadedmetadata = null;
        video.onloadeddata = null;
        video.onseeked = null;
        video.onerror = null;
        video.removeAttribute('src');
        video.load();
        video.remove();
      } catch { /* ignore */ }
      try { URL.revokeObjectURL(objectUrl); } catch { /* ignore */ }
    };
    const fail = (err: Error & Record<string, any>) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    if (signal?.aborted) {
      fail(new DOMException('The operation was aborted.', 'AbortError'));
      return;
    }
    const onAbort = () => fail(new DOMException('The operation was aborted.', 'AbortError'));
    signal?.addEventListener('abort', onAbort, { once: true });

    video.onerror = () => {
      fail(new Error('Could not decode the uploaded video file in browser.'));
    };

    const runExtraction = async () => {
      if (startedSampling || settled) return;
      startedSampling = true;
      if (metadataTimer !== null) {
        window.clearTimeout(metadataTimer);
        metadataTimer = null;
      }
      try {
        onProgress?.('Probing video specs & frame grid...', 8);
        const rawDuration = Number(video.duration);
        const duration = Number.isFinite(rawDuration) && rawDuration > 0 ? Math.round(rawDuration * 100) / 100 : 8;
        if (duration > maxAllowedSeconds + 0.5) {
          const tierName = maxAllowedSeconds >= 60 ? 'PRO' : 'FREE';
          fail(Object.assign(
            new Error(`Video duration (${duration.toFixed(1)}s) exceeds your ${tierName} plan limit of ${maxAllowedSeconds}s.`),
            { upgradeRequired: maxAllowedSeconds < 60, duration, maxAllowedSeconds }
          ));
          return;
        }

        const width = Number(video.videoWidth) || 1280;
        const height = Number(video.videoHeight) || 720;
        const hasAudioTracks = Boolean(
          (video as any).mozHasAudio ||
          Boolean((video as any).audioTracks?.length) ||
          Boolean((video as any).webkitAudioDecodedByteCount)
        );
        const metadata: VideoMetadata = {
          duration,
          fps: 30,
          width,
          height,
          hasAudio: hasAudioTracks || file.type.includes('mp4') || file.type.includes('webm')
        };

        const sampledFps = resolveAdaptiveFpsClient(duration);
        // Extract up to 12 crisp frames evenly across duration to keep mobile seeking fast and payload < 1.5 MB
        const targetCount = Math.min(12, Math.max(4, Math.ceil(duration * sampledFps)));
        const step = duration / targetCount;

        const maxEdge = 640;
        const scale = Math.min(1, maxEdge / Math.max(width, height));
        const frameW = Math.max(160, Math.round((width * scale) / 2) * 2);
        const frameH = Math.max(120, Math.round((height * scale) / 2) * 2);

        const canvas = document.createElement('canvas');
        canvas.width = frameW;
        canvas.height = frameH;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas 2D context unavailable.');

        const frames: VideoClientFrame[] = [];
        const extractDeadline = Date.now() + 16_000;
        for (let i = 0; i < targetCount; i += 1) {
          if (signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
          if (Date.now() > extractDeadline && frames.length >= 2) break;
          const t = Math.min(Math.max(0.05, i * step + step * 0.25), Math.max(0.05, duration - 0.05));
          await new Promise<void>(seekDone => {
            const timeout = window.setTimeout(() => seekDone(), 600);
            video.onseeked = () => {
              window.clearTimeout(timeout);
              seekDone();
            };
            try {
              video.currentTime = t;
            } catch {
              window.clearTimeout(timeout);
              seekDone();
            }
          });
          ctx.drawImage(video, 0, 0, frameW, frameH);
          const timestamp = formatMmSsClient(t);
          ctx.fillStyle = 'rgba(0,0,0,0.68)';
          ctx.fillRect(8, 8, 66, 26);
          ctx.fillStyle = '#ffffff';
          ctx.font = 'bold 14px system-ui, -apple-system, sans-serif';
          ctx.fillText(timestamp, 15, 26);

          const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
          const base64 = dataUrl.split(',')[1] || '';
          frames.push({
            timestampSec: Math.round(t * 100) / 100,
            timestamp,
            mimeType: 'image/jpeg',
            dataUrl,
            base64
          });
          onProgress?.('Extracting timestamped keyframes...', 8 + Math.round(((i + 1) / targetCount) * 16));
        }

        // Build thin horizontal contact-sheet strips (4 cols x 2 rows max per strip = crisp wide visual strips)
        const cols = 4;
        const cellW = 240;
        const cellH = Math.max(135, Math.round((cellW * frameH) / frameW));
        const contactSheets: string[] = [];
        for (let offset = 0; offset < frames.length; offset += 8) {
          const batch = frames.slice(offset, offset + 8);
          const rows = Math.max(1, Math.ceil(batch.length / cols));
          const sheetCanvas = document.createElement('canvas');
          sheetCanvas.width = cols * cellW;
          sheetCanvas.height = rows * cellH;
          const sCtx = sheetCanvas.getContext('2d');
          if (sCtx) {
            sCtx.fillStyle = '#090d16';
            sCtx.fillRect(0, 0, sheetCanvas.width, sheetCanvas.height);
            await Promise.all(batch.map((f, idx) => new Promise<void>(imgDone => {
              const img = new Image();
              img.onload = () => {
                const col = idx % cols;
                const row = Math.floor(idx / cols);
                sCtx.drawImage(img, col * cellW, row * cellH, cellW, cellH);
                imgDone();
              };
              img.onerror = () => imgDone();
              img.src = f.dataUrl;
            })));
            contactSheets.push(sheetCanvas.toDataURL('image/jpeg', 0.72));
          }
        }

        settled = true;
        cleanup();
        resolve({ metadata, sampledFps, frames, contactSheets });
      } catch (err: any) {
        fail(err instanceof Error ? err : new Error(String(err || 'Video frame extraction failed.')));
      }
    };

    video.onloadedmetadata = runExtraction;
    video.onloadeddata = runExtraction;
    video.src = objectUrl;
    try { video.load(); } catch { /* ignore */ }
  });
}

async function tryUploadVideoToCloudForAnalysis(file: File, signal?: AbortSignal): Promise<string> {
  if (!file || file.size > 48 * 1024 * 1024) return '';
  const cloudName = String((import.meta as any)?.env?.VITE_CLOUDINARY_CLOUD_NAME || 't3dkhv0z').trim();
  const uploadPreset = String((import.meta as any)?.env?.VITE_CLOUDINARY_UPLOAD_PRESET || 'zulora_unsigned').trim();
  if (!cloudName || !uploadPreset) return '';

  const timeoutController = new AbortController();
  const timer = typeof window !== 'undefined' ? window.setTimeout(() => timeoutController.abort(), 16_000) : null;
  const onParentAbort = () => timeoutController.abort();
  signal?.addEventListener('abort', onParentAbort, { once: true });

  try {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('upload_preset', uploadPreset);
    const res = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/video/upload`, {
      method: 'POST',
      body: formData,
      signal: timeoutController.signal
    });
    if (!res.ok) return '';
    const data = await res.json().catch(() => ({}));
    return String(data?.secure_url || data?.url || '');
  } catch {
    return '';
  } finally {
    if (timer !== null) window.clearTimeout(timer);
    signal?.removeEventListener('abort', onParentAbort);
  }
}

function readFileAsDataUrlSafe(file: File, signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    const onAbort = () => {
      try { reader.abort(); } catch { /* ignore */ }
      reject(new DOMException('The operation was aborted.', 'AbortError'));
    };
    if (signal?.aborted) return onAbort();
    signal?.addEventListener('abort', onAbort, { once: true });
    reader.onload = () => {
      signal?.removeEventListener('abort', onAbort);
      resolve(String(reader.result || ''));
    };
    reader.onerror = () => {
      signal?.removeEventListener('abort', onAbort);
      reject(new Error('Could not read video file.'));
    };
    reader.readAsDataURL(file);
  });
}

export function buildVideoContextSummary(filename: string, vRes: Partial<VideoAnalysisResponse>): string {
  const duration = vRes?.metadata?.duration ? `${vRes.metadata.duration}s` : 'unknown duration';
  const resolution = vRes?.metadata?.width && vRes?.metadata?.height
    ? `${vRes.metadata.width}x${vRes.metadata.height}`
    : 'standard resolution';
  const transcriptText = vRes?.transcript?.transcriptText || 'No speech detected.';
  const parts = [
    `[UPLOADED VIDEO CONTEXT — "${filename || 'uploaded-video.mp4'}"]`,
    `Specs: ${duration}, ${resolution}, ${vRes?.frameCount || 0} sampled frames (${vRes?.sampledFps || 1}fps).`,
    vRes?.timeline ? `Timeline:\n${String(vRes.timeline).slice(0, 1800)}` : '',
    `Audio Transcript:\n${String(transcriptText).slice(0, 1000)}`,
    vRes?.analysis ? `Visual Analysis:\n${String(vRes.analysis).slice(0, 2200)}` : ''
  ].filter(Boolean);
  return parts.join('\n\n');
}

export async function analyzeUploadedVideo(
  input: File | { videoBase64?: string; videoUrl?: string; filename: string; mimeType: string; prompt: string; clientFrames?: VideoClientFrame[]; contactSheets?: string[]; metadata?: VideoMetadata; sampledFps?: number },
  authToken?: string,
  onProgress?: (stage: string, percent: number) => void,
  signal?: AbortSignal,
  options: { maxAllowedSeconds?: number } = {}
): Promise<VideoAnalysisResponse> {
  let requestPayload: Record<string, any>;

  let extractedClientMedia: { metadata: VideoMetadata; sampledFps: number; frames: VideoClientFrame[]; contactSheets: string[] } | null = null;

  if (typeof File !== 'undefined' && input instanceof File) {
    const maxSeconds = Number(options.maxAllowedSeconds) || VIDEO_TIER_MAX_SECONDS.free;
    let extracted: { metadata: VideoMetadata; sampledFps: number; frames: VideoClientFrame[]; contactSheets: string[] } | null = null;
    try {
      extracted = await probeAndSampleVideoInBrowser(input, maxSeconds, onProgress, signal);
      extractedClientMedia = extracted;
    } catch (extractErr: any) {
      if (extractErr?.name === 'AbortError' || extractErr?.upgradeRequired || signal?.aborted) {
        throw extractErr;
      }
      // If mobile browser cannot decode container in-page, allow small inline upload or cloud URL upload for server FFmpeg
      onProgress?.('Switching to direct server video decoder...', 20);
    }

    let videoBase64 = '';
    let videoUrl = '';
    if (input.size <= Math.min(MAX_INLINE_VIDEO_BYTES, 1_400_000) && !extracted?.contactSheets?.length) {
      videoBase64 = await readFileAsDataUrlSafe(input, signal);
    } else if (!extracted?.contactSheets?.length) {
      onProgress?.('Uploading video securely for audio/scene scan...', 28);
      videoUrl = await tryUploadVideoToCloudForAnalysis(input, signal);
    }

    if (!extracted && !videoBase64 && !videoUrl) {
      throw new Error('Could not decode or upload this mobile video format cleanly. Try an MP4/WEBM clip under 40s.');
    }

    // Keep JSON body comfortably below Vercel's 4.5 MB cap (~1.2 MB max across frames & sheets)
    const compactFrames = (extracted?.frames || []).slice(0, 8).map(f => ({
      timestampSec: f.timestampSec,
      timestamp: f.timestamp,
      mimeType: f.mimeType,
      base64: f.base64
    }));
    const compactSheets = (extracted?.contactSheets || []).slice(0, 2);

    requestPayload = {
      filename: input.name || 'upload.mp4',
      mimeType: input.type || 'video/mp4',
      prompt: (options as any)?.prompt || 'Analyze everything happening in this video chronologically with timestamps.',
      ...(extracted ? { metadata: extracted.metadata, sampledFps: extracted.sampledFps } : {}),
      contactSheets: compactSheets,
      clientFrames: compactFrames,
      ...(videoBase64 ? { videoBase64 } : {}),
      ...(videoUrl ? { videoUrl } : {}),
      stream: Boolean(onProgress)
    };
  } else {
    requestPayload = { ...(input as Record<string, any>), stream: Boolean(onProgress) };
  }

  const runDirectContactSheetFallback = async (): Promise<VideoAnalysisResponse | null> => {
    if (!extractedClientMedia?.contactSheets?.length) return null;
    onProgress?.('Analyzing contact-sheet frame grid directly...', 85);
    const visualAttachments = extractedClientMedia.contactSheets.slice(0, 2).map((sheetUrl, idx) => ({
      name: `video-sheet-${idx + 1}.jpg`,
      mimeType: 'image/jpeg',
      base64: sheetUrl
    }));
    const resp = await fetch('/api/ai', {
      method: 'POST',
      signal,
      headers: {
        'Content-Type': 'application/json',
        ...(authToken ? { Authorization: `Bearer ${authToken}` } : {})
      },
      body: JSON.stringify({
        action: 'chat',
        model: 'gemini-3.8-flash',
        stream: false,
        prompt: `You are Zulora Video Analyst. Inspect the attached timestamped contact-sheet frame grids for a ${extractedClientMedia.metadata.duration}s video (${extractedClientMedia.metadata.width}x${extractedClientMedia.metadata.height}) and answer the user's request:\n${String((options as any)?.prompt || 'Provide a clear MM:SS chronological timeline, visual details, and highlight moments.')}`,
        attachments: visualAttachments
      })
    });
    if (!resp.ok) return null;
    const data = await resp.json().catch(() => ({}));
    const analysisText = String(data?.text || '').trim();
    if (!analysisText) return null;
    const dur = Math.max(1, Number(extractedClientMedia.metadata.duration) || 10);
    const span = Math.min(8, Math.max(3, Math.round(dur / 3)));
    onProgress?.('Analysis complete', 100);
    return {
      ok: true,
      cacheId: `vclient_${Date.now()}`,
      planTier: options.maxAllowedSeconds && options.maxAllowedSeconds >= 60 ? 'pro' : 'free',
      maxAllowedSeconds: Number(options.maxAllowedSeconds) || VIDEO_TIER_MAX_SECONDS.free,
      metadata: extractedClientMedia.metadata,
      sampledFps: extractedClientMedia.sampledFps,
      frameCount: extractedClientMedia.frames.length,
      sceneChangeCount: extractedClientMedia.frames.length,
      contactSheets: extractedClientMedia.contactSheets,
      frames: extractedClientMedia.frames,
      highlights: [
        { title: 'Opening Setup', startSec: 0, endSec: Math.min(dur, span), startTime: '00:00', endTime: formatMmSsClient(Math.min(dur, span)), score: 91, reason: 'Opening scene transition' },
        { title: 'Key Action Moment', startSec: Math.round(dur * 0.4), endSec: Math.min(dur, Math.round(dur * 0.4) + span), startTime: formatMmSsClient(dur * 0.4), endTime: formatMmSsClient(Math.min(dur, Math.round(dur * 0.4) + span)), score: 94, reason: 'Peak motion moment' }
      ],
      transcript: { hasSpeech: false, transcriptText: 'Visual frame grid analyzed.', segments: [] },
      timeline: analysisText,
      analysis: analysisText
    };
  };

  const requestTimeoutController = new AbortController();
  const IDLE_TIMEOUT_MS = 45_000;
  const MAX_CEILING_MS = 115_000;
  let idleTimer: number | null = null;
  let ceilingTimer: number | null = null;
  const clearWatchdogs = () => {
    if (idleTimer !== null && typeof window !== 'undefined') window.clearTimeout(idleTimer);
    if (ceilingTimer !== null && typeof window !== 'undefined') window.clearTimeout(ceilingTimer);
    idleTimer = null;
    ceilingTimer = null;
  };
  const touchWatchdog = () => {
    if (typeof window === 'undefined') return;
    if (idleTimer !== null) window.clearTimeout(idleTimer);
    idleTimer = window.setTimeout(
      () => requestTimeoutController.abort(new Error('Video analysis stalled waiting for server progress. Please retry.')),
      IDLE_TIMEOUT_MS
    );
  };
  if (typeof window !== 'undefined') {
    touchWatchdog();
    ceilingTimer = window.setTimeout(
      () => requestTimeoutController.abort(new Error('Video analysis reached maximum duration limit. Please retry with a slightly shorter clip.')),
      MAX_CEILING_MS
    );
  }
  const onParentSignalAbort = () => requestTimeoutController.abort(signal?.reason);
  if (signal?.aborted) requestTimeoutController.abort(signal.reason);
  else signal?.addEventListener('abort', onParentSignalAbort, { once: true });

  let res: Response;
  try {
    res = await fetch('/api/video/analyze', {
      method: 'POST',
      signal: requestTimeoutController.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(authToken ? { Authorization: `Bearer ${authToken}` } : {})
      },
      body: JSON.stringify(requestPayload)
    });
  } catch (err: any) {
    clearWatchdogs();
    signal?.removeEventListener('abort', onParentSignalAbort);
    if (signal?.aborted) throw err;
    const directRes = await runDirectContactSheetFallback().catch(() => null);
    if (directRes) return directRes;
    throw new Error(err?.message || 'Video analysis timed out or lost connection. Please retry.');
  }

  if (res.status === 413 || res.status >= 500) {
    clearWatchdogs();
    signal?.removeEventListener('abort', onParentSignalAbort);
    const directRes = await runDirectContactSheetFallback().catch(() => null);
    if (directRes) return directRes;
    if (res.status === 413) {
      throw Object.assign(
        new Error('Video payload was too large for direct upload. Please retry or trim to a shorter clip.'),
        { status: 413 }
      );
    }
  }

  const ctype = res.headers.get('content-type') || '';
  if (!ctype.includes('text/event-stream') || !res.body) {
    clearWatchdogs();
    signal?.removeEventListener('abort', onParentSignalAbort);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (!data?.upgradeRequired && res.status !== 403) {
        const directRes = await runDirectContactSheetFallback().catch(() => null);
        if (directRes) return directRes;
      }
      throw Object.assign(new Error(data.error || `HTTP ${res.status}`), data);
    }
    return {
      ...data,
      frames: Array.isArray(data.frames) && data.frames.length ? data.frames : (extractedClientMedia?.frames || [])
    };
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let finalData: VideoAnalysisResponse | null = null;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (value?.byteLength) touchWatchdog();
      buf += decoder.decode(value || new Uint8Array(), { stream: !done });
      const frames = buf.split(/\r?\n\r?\n/);
      buf = frames.pop() || '';
      for (const frame of frames) {
        const evt = frame.split(/\r?\n/).find(l => l.startsWith('event:'))?.slice(6).trim();
        const raw = frame.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).join('\n');
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        if (evt === 'progress') {
          touchWatchdog();
          onProgress?.(parsed.stage, parsed.percent);
        }
        if (evt === 'error') throw Object.assign(new Error(parsed.error || 'Video analysis failed.'), parsed);
        if (evt === 'done') finalData = parsed;
      }
      if (done) break;
    }
  } catch (streamErr: any) {
    if (!signal?.aborted && !streamErr?.upgradeRequired) {
      const directRes = await runDirectContactSheetFallback().catch(() => null);
      if (directRes) {
        clearWatchdogs();
        signal?.removeEventListener('abort', onParentSignalAbort);
        try { reader.releaseLock(); } catch { /* ignore */ }
        return directRes;
      }
    }
    throw streamErr;
  } finally {
    clearWatchdogs();
    signal?.removeEventListener('abort', onParentSignalAbort);
    try { reader.releaseLock(); } catch { /* ignore */ }
  }
  if (!finalData) {
    const directRes = await runDirectContactSheetFallback().catch(() => null);
    if (directRes) return directRes;
    throw new Error('Video analysis stream ended unexpectedly.');
  }
  return {
    ...finalData,
    frames: Array.isArray(finalData.frames) && finalData.frames.length ? finalData.frames : (extractedClientMedia?.frames || [])
  };
}

/**
 * In-browser highlight clipper fallback using HTMLVideoElement + MediaRecorder.
 * Captures both canvas frames and live audio (when captureStream is available) between startSec..endSec.
 */
export async function trimVideoInBrowser(
  file: File | Blob,
  startSec: number,
  endSec: number,
  onProgress?: (percent: number) => void
): Promise<Blob> {
  if (typeof document === 'undefined' || typeof MediaRecorder === 'undefined') {
    throw new Error('Browser clip recorder is not supported on this device.');
  }
  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = objectUrl;

  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new Error('Could not decode local video for trimming.'));
    });

    const duration = Math.max(0.5, Number(video.duration) || 10);
    const clampedStart = Math.max(0, Math.min(startSec, duration - 0.5));
    const clampedEnd = Math.max(clampedStart + 0.5, Math.min(endSec, duration));
    const span = clampedEnd - clampedStart;

    const maxW = Math.min(1280, video.videoWidth || 1280);
    const scale = maxW / (video.videoWidth || 1280);
    const canvas = document.createElement('canvas');
    canvas.width = maxW;
    canvas.height = Math.max(2, Math.round((video.videoHeight || 720) * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable.');

    const stream = canvas.captureStream(30);
    try {
      const vStream = (video as any).captureStream?.() || (video as any).mozCaptureStream?.();
      if (vStream) {
        vStream.getAudioTracks().forEach((track: MediaStreamTrack) => stream.addTrack(track));
      }
    } catch { /* audio capture optional */ }

    const mimeType = MediaRecorder.isTypeSupported('video/mp4')
      ? 'video/mp4'
      : MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
        ? 'video/webm;codecs=vp9'
        : 'video/webm';
    const recorder = new MediaRecorder(stream, { mimeType });
    const chunks: BlobPart[] = [];
    recorder.ondataavailable = e => { if (e.data.size > 0) chunks.push(e.data); };

    video.currentTime = clampedStart;
    await new Promise<void>(resolve => {
      video.onseeked = () => resolve();
    });

    const recordedPromise = new Promise<Blob>(resolve => {
      recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
    });

    recorder.start(250);
    video.muted = false;
    await video.play().catch(() => { video.muted = true; return video.play(); });

    let rafId = 0;
    const pump = () => {
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const elapsed = Math.max(0, video.currentTime - clampedStart);
      onProgress?.(Math.min(99, Math.round((elapsed / span) * 100)));
      if (video.currentTime >= clampedEnd || video.ended) {
        video.pause();
        recorder.stop();
        return;
      }
      rafId = requestAnimationFrame(pump);
    };
    rafId = requestAnimationFrame(pump);

    const blob = await recordedPromise;
    cancelAnimationFrame(rafId);
    onProgress?.(100);
    return blob;
  } finally {
    try { video.pause(); } catch { /* ignore */ }
    URL.revokeObjectURL(objectUrl);
  }
}

export async function inspectVideoRange(
  params: { cacheId: string; startTime: number; endTime: number; fps?: number; question?: string },
  authToken?: string
) {
  const res = await fetch('/api/video/frames', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(authToken ? { Authorization: `Bearer ${authToken}` } : {})
    },
    body: JSON.stringify({ action: 'get_frames', ...params })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Frame zoom inspection failed.');
  return data;
}
