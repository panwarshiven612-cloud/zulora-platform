/**
 * processor.ts — Shared Video Understanding Types, Tier Limits & Client Bridge
 */

export const VIDEO_TIER_MAX_SECONDS: Record<'free' | 'pro' | 'ultra', number> = {
  free: 40,
  pro: 60,
  ultra: 60
};

export interface VideoMetadata {
  duration: number;
  fps: number;
  width: number;
  height: number;
  hasAudio: boolean;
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

export async function analyzeUploadedVideo(
  payload: { videoBase64: string; filename: string; mimeType: string; prompt: string },
  authToken?: string,
  onProgress?: (stage: string, percent: number) => void,
  signal?: AbortSignal
): Promise<VideoAnalysisResponse> {
  const res = await fetch('/api/video/analyze', {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
      ...(authToken ? { Authorization: `Bearer ${authToken}` } : {})
    },
    body: JSON.stringify({ ...payload, stream: Boolean(onProgress) })
  });

  const ctype = res.headers.get('content-type') || '';
  if (!ctype.includes('text/event-stream') || !res.body) {
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), data);
    return data;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let finalData: VideoAnalysisResponse | null = null;
  while (true) {
    const { value, done } = await reader.read();
    buf += decoder.decode(value || new Uint8Array(), { stream: !done });
    const frames = buf.split(/\r?\n\r?\n/);
    buf = frames.pop() || '';
    for (const frame of frames) {
      const evt = frame.split(/\r?\n/).find(l => l.startsWith('event:'))?.slice(6).trim();
      const raw = frame.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).join('\n');
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (evt === 'progress') onProgress?.(parsed.stage, parsed.percent);
      if (evt === 'error') throw Object.assign(new Error(parsed.error || 'Video analysis failed.'), parsed);
      if (evt === 'done') finalData = parsed;
    }
    if (done) break;
  }
  if (!finalData) throw new Error('Video analysis stream ended unexpectedly.');
  return finalData;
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
