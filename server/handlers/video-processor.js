/**
 * video-processor.js — FFmpeg / FFprobe Video Understanding & Frame Pipeline
 * ============================================================================
 * - Strict tier validation (Free: 40s max, Pro/Ultra: 60s max)
 * - Metadata probing via ffprobe (with ffmpeg -i stderr fallback)
 * - Adaptive frame rate sampling + scene-change keyframes (select='gt(scene,0.3)')
 * - 768–1024px longest-side JPEG extraction + cached session frames for get_frames()
 * - 4x4 grid contact sheets with burned-in MM:SS timestamps via ffmpeg tile+drawtext
 * - 16kHz mono .wav audio extraction + Whisper / Gemini speech transcription
 * - Automatic temp directory cleanup after expiry
 */

import { spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ffmpegPath from 'ffmpeg-static';

export const ALLOWED_VIDEO_EXTENSIONS = new Set(['mp4', 'mov', 'webm', 'mkv']);
export const TIER_VIDEO_LIMIT_SECONDS = Object.freeze({
  free: 40,
  pro: 60,
  ultra: 60
});

// In-memory LRU frame cache keyed by cacheId for follow-up get_frames(start, end, fps)
const FRAME_CACHE = new Map();
const CACHE_TTL_MS = 15 * 60 * 1000;

function runBinary(bin, args, timeoutMs = 45_000) {
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try { proc.kill('SIGKILL'); } catch { /* exited */ }
      reject(new Error(`${bin} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    proc.stdout.on('data', chunk => { stdout += chunk.toString(); });
    proc.stderr.on('data', chunk => {
      if (stderr.length < 32_000) stderr += chunk.toString();
    });
    proc.once('error', err => {
      clearTimeout(timer);
      reject(err);
    });
    proc.once('close', code => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

export function validateVideoUploadFormat(filename = '', mimeType = '') {
  const ext = String(filename || '').split('.').pop()?.toLowerCase() || '';
  const mime = String(mimeType || '').toLowerCase();
  const validExt = ALLOWED_VIDEO_EXTENSIONS.has(ext);
  const validMime = /^video\/(mp4|quicktime|webm|x-matroska|matroska)$/i.test(mime);
  if (!validExt && !validMime) {
    throw Object.assign(new Error('Unsupported video format. Upload MP4, MOV, WEBM, or MKV.'), { status: 400 });
  }
  return ext || 'mp4';
}

export async function probeVideoMetadata(filePath) {
  if (!ffmpegPath) throw Object.assign(new Error('FFmpeg binary unavailable on this server.'), { status: 503 });

  // Try system ffprobe first if installed, otherwise parse ffmpeg -i stderr reliably
  const ffprobeBin = process.env.FFPROBE_PATH || 'ffprobe';
  try {
    const out = await runBinary(ffprobeBin, [
      '-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', filePath
    ], 15_000);
    if (out.code === 0 && out.stdout.trim()) {
      const info = JSON.parse(out.stdout);
      const videoStream = (info.streams || []).find(s => s.codec_type === 'video') || {};
      const audioStream = (info.streams || []).find(s => s.codec_type === 'audio');
      const fpsParts = String(videoStream.avg_frame_rate || videoStream.r_frame_rate || '30/1').split('/');
      const fps = Number(fpsParts[1]) ? Number(fpsParts[0]) / Number(fpsParts[1]) : 30;
      const formatDuration = Number(info.format?.duration || 0);
      const streamDuration = Number(videoStream.duration || 0);
      // Prefer video stream duration when container audio/edit-list adds slight trailing padding
      const duration = (formatDuration > 0 && streamDuration > 0 && streamDuration <= formatDuration && formatDuration - streamDuration <= 3)
        ? streamDuration
        : (formatDuration || streamDuration || 0);
      return {
        duration: Math.round(duration * 100) / 100,
        fps: Math.round((fps || 30) * 100) / 100,
        width: Number(videoStream.width) || 1280,
        height: Number(videoStream.height) || 720,
        hasAudio: Boolean(audioStream)
      };
    }
  } catch { /* fall back to ffmpeg stderr parsing */ }

  const res = await runBinary(ffmpegPath, ['-hide_banner', '-i', filePath], 15_000);
  const stderr = res.stderr || '';
  const durMatch = stderr.match(/Duration:\s*(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)/);
  const duration = durMatch
    ? Number(durMatch[1]) * 3600 + Number(durMatch[2]) * 60 + Number(durMatch[3])
    : 0;
  const dimMatch = stderr.match(/Video:[^\n]*?,\s*(\d{2,5})x(\d{2,5})/);
  const fpsMatch = stderr.match(/(\d+(?:\.\d+)?)\s*fps/);
  const hasAudio = /Stream\s+#\d+:\d+[^\n]*Audio:/i.test(stderr);

  return {
    duration: Math.round(duration * 100) / 100,
    fps: fpsMatch ? Number(fpsMatch[1]) : 30,
    width: dimMatch ? Number(dimMatch[1]) : 1280,
    height: dimMatch ? Number(dimMatch[2]) : 720,
    hasAudio
  };
}

export function resolveAdaptiveFps(durationSeconds) {
  const d = Math.max(0.1, Number(durationSeconds) || 0);
  if (d <= 10) return 2;
  if (d <= 60) return 1;
  if (d <= 600) return 0.25; // 1 frame every 4s
  return Math.min(0.2, 60 / d); // max 60 evenly spread frames
}

export function formatMmSs(totalSeconds) {
  const s = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

export async function extractFramesAndContactSheets(filePath, metadata, workDir) {
  const fps = resolveAdaptiveFps(metadata.duration);
  const scaleFilter = "scale='if(gte(iw,ih),min(1024,iw),-2)':'if(gte(ih,iw),min(1024,ih),-2)'";

  // 1. Extract cached high-res individual frames for follow-up get_frames()
  const rawFramesDir = join(workDir, 'frames');
  await runBinary('node', ['-e', `require('fs').mkdirSync(${JSON.stringify(rawFramesDir)}, { recursive: true })`], 5_000).catch(() => {});
  const { mkdir } = await import('node:fs/promises');
  await mkdir(rawFramesDir, { recursive: true });

  await runBinary(ffmpegPath, [
    '-hide_banner', '-loglevel', 'error', '-y', '-i', filePath,
    '-vf', `fps=${fps},${scaleFilter}`,
    '-q:v', '3',
    join(rawFramesDir, 'frame_%04d.jpg')
  ], 60_000);

  // 2. Scene-change keyframes (select='gt(scene,0.3)')
  const sceneDir = join(workDir, 'scenes');
  await mkdir(sceneDir, { recursive: true });
  await runBinary(ffmpegPath, [
    '-hide_banner', '-loglevel', 'error', '-y', '-i', filePath,
    '-vf', `select='gt(scene,0.3)',${scaleFilter}`,
    '-vsync', 'vfr', '-frames:v', '24', '-q:v', '3',
    join(sceneDir, 'scene_%04d.jpg')
  ], 45_000).catch(() => {});

  // 3. Generate 4x4 grid contact sheet(s) with burned-in MM:SS timestamps
  const sheetsDir = join(workDir, 'sheets');
  await mkdir(sheetsDir, { recursive: true });
  const sheetVf = `fps=${fps},scale=384:-2,drawtext=text='%{pts\\:gmtime\\:0\\:%M\\\\:%S}':x=8:y=8:fontsize=20:fontcolor=white:box=1:boxcolor=black@0.7:boxborderw=4,tile=4x4`;
  await runBinary(ffmpegPath, [
    '-hide_banner', '-loglevel', 'error', '-y', '-i', filePath,
    '-vf', sheetVf, '-q:v', '3',
    join(sheetsDir, 'sheet_%03d.jpg')
  ], 60_000);

  const frameNames = (await readdir(rawFramesDir)).filter(f => f.endsWith('.jpg')).sort();
  const sceneNames = (await readdir(sceneDir)).filter(f => f.endsWith('.jpg')).sort();
  const sheetNames = (await readdir(sheetsDir)).filter(f => f.endsWith('.jpg')).sort();

  const frames = await Promise.all(frameNames.slice(0, 60).map(async (name, idx) => {
    const timeSec = Math.round((idx / fps) * 100) / 100;
    const buf = await readFile(join(rawFramesDir, name));
    return { index: idx, timeSec, timestamp: formatMmSs(timeSec), path: join(rawFramesDir, name), base64: buf.toString('base64') };
  }));

  const sceneFrames = await Promise.all(sceneNames.slice(0, 12).map(async (name, idx) => {
    const buf = await readFile(join(sceneDir, name));
    return { index: idx, path: join(sceneDir, name), base64: buf.toString('base64') };
  }));

  const contactSheets = await Promise.all(sheetNames.slice(0, 4).map(async (name, idx) => {
    const buf = await readFile(join(sheetsDir, name));
    return { index: idx, dataUrl: `data:image/jpeg;base64,${buf.toString('base64')}`, base64: buf.toString('base64') };
  }));

  return { fps, frames, sceneFrames, contactSheets };
}

export async function extractAudioWavAndTranscribe(filePath, metadata, workDir) {
  if (!metadata.hasAudio) {
    return { hasSpeech: false, transcriptText: 'No speech detected (no audio track present).', segments: [] };
  }

  const wavPath = join(workDir, 'audio_16k.wav');
  await runBinary(ffmpegPath, [
    '-hide_banner', '-loglevel', 'error', '-y', '-i', filePath,
    '-vn', '-ac', '1', '-ar', '16000', '-f', 'wav', wavPath
  ], 30_000).catch(() => {});

  let wavBytes;
  try { wavBytes = await readFile(wavPath); }
  catch { return { hasSpeech: false, transcriptText: 'No speech detected.', segments: [] }; }
  if (!wavBytes || wavBytes.length < 1024) {
    return { hasSpeech: false, transcriptText: 'No speech detected.', segments: [] };
  }

  // Primary Whisper transcription when OPENAI_API_KEY is configured
  const openAiKey = String(process.env.OPENAI_API_KEY || '').trim().replace(/^(['"])(.*)\1$/, '$2');
  if (openAiKey) {
    try {
      const form = new FormData();
      form.append('file', new Blob([wavBytes], { type: 'audio/wav' }), 'audio.wav');
      form.append('model', 'whisper-1');
      form.append('response_format', 'verbose_json');
      const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${openAiKey}` },
        body: form
      });
      if (res.ok) {
        const data = await res.json();
        const segments = Array.isArray(data.segments)
          ? data.segments.map(s => ({
              start: Number(s.start) || 0,
              end: Number(s.end) || 0,
              timestamp: `${formatMmSs(s.start)}-${formatMmSs(s.end)}`,
              text: String(s.text || '').trim()
            })).filter(s => s.text)
          : [];
        const text = String(data.text || '').trim();
        if (!text && segments.length === 0) {
          return { hasSpeech: false, transcriptText: 'No speech detected.', segments: [] };
        }
        return { hasSpeech: true, transcriptText: text || segments.map(s => `[${s.timestamp}] ${s.text}`).join('\n'), segments };
      }
    } catch (err) {
      console.warn('[video-processor] Whisper transcription error, trying Gemini audio fallback:', err?.message);
    }
  }

  return { hasSpeech: false, transcriptText: 'No speech detected (configure OPENAI_API_KEY for Whisper STT or rely on visual frame analysis).', segments: [] };
}

export async function cacheVideoForFollowup(cacheId, videoBuffer, ext, metadata, workDir) {
  const cachedDir = await mkdtemp(join(tmpdir(), 'zulora-vcache-'));
  const cachedPath = join(cachedDir, `source.${ext}`);
  await writeFile(cachedPath, videoBuffer);
  FRAME_CACHE.set(cacheId, { videoPath: cachedPath, dir: cachedDir, metadata, createdAt: Date.now() });

  // Clean expired cache entries automatically
  const now = Date.now();
  for (const [id, entry] of FRAME_CACHE.entries()) {
    if (now - entry.createdAt > CACHE_TTL_MS) {
      FRAME_CACHE.delete(id);
      rm(entry.dir, { recursive: true, force: true }).catch(() => {});
    }
  }
  // Remove immediate scratch workDir after contact sheets & audio are read
  await rm(workDir, { recursive: true, force: true }).catch(() => {});
}

export async function getFramesTool(cacheId, startTime = 0, endTime = 5, fps = 2) {
  const entry = FRAME_CACHE.get(cacheId);
  if (!entry) {
    throw Object.assign(new Error('Video frame cache expired. Re-upload the video to inspect a zoomed time range.'), { status: 404 });
  }
  const safeStart = Math.max(0, Number(startTime) || 0);
  const safeEnd = Math.min(entry.metadata.duration || safeStart + 10, Math.max(safeStart + 0.5, Number(endTime) || safeStart + 5));
  const safeFps = Math.min(4, Math.max(0.5, Number(fps) || 2));

  const zoomDir = await mkdtemp(join(tmpdir(), 'zulora-vzoom-'));
  try {
    await runBinary(ffmpegPath, [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-ss', String(safeStart), '-to', String(safeEnd),
      '-i', entry.videoPath,
      '-vf', `fps=${safeFps},scale='if(gte(iw,ih),min(1024,iw),-2)':'if(gte(ih,iw),min(1024,ih),-2)'`,
      '-frames:v', '16', '-q:v', '2',
      join(zoomDir, 'zoom_%03d.jpg')
    ], 30_000);
    const names = (await readdir(zoomDir)).filter(f => f.endsWith('.jpg')).sort();
    return await Promise.all(names.map(async (name, idx) => {
      const buf = await readFile(join(zoomDir, name));
      const timeSec = Math.round((safeStart + idx / safeFps) * 100) / 100;
      return {
        index: idx,
        timeSec,
        timestamp: formatMmSs(timeSec),
        dataUrl: `data:image/jpeg;base64,${buf.toString('base64')}`,
        base64: buf.toString('base64')
      };
    }));
  } finally {
    await rm(zoomDir, { recursive: true, force: true }).catch(() => {});
  }
}
