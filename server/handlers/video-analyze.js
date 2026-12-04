/**
 * video-analyze.js — Video Understanding Skill Endpoint (/api/video/analyze & /api/video/frames)
 * ============================================================================================
 * - Tier validation: Free max 40s, Pro/Ultra max 60s (via ffprobe/ffmpeg metadata)
 * - Adaptive frame extraction + scene-change keyframes + 4x4 contact sheets w/ MM:SS timestamps
 * - 16kHz mono .wav audio extraction + timestamped transcription (Whisper / Gemini)
 * - Two-pass Gemini multimodal timeline + motion analysis merged with transcript
 * - Follow-up get_frames(cacheId, startTime, endTime, fps) zoom inspection
 */

import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verifyRequestUser, getTokenUsageStatus } from './ai.js';
import { apiKeyPool } from './apiKeyPool.js';
import {
  TIER_VIDEO_LIMIT_SECONDS,
  cacheVideoForFollowup,
  extractAudioWavAndTranscribe,
  extractFramesAndContactSheets,
  getFramesTool,
  probeVideoMetadata,
  validateVideoUploadFormat
} from './video-processor.js';

export const config = {
  maxDuration: 120,
  api: { bodyParser: { sizeLimit: '50mb' } }
};

function respond(res, status, payload) {
  if (!res.destroyed && !res.writableEnded) res.status(status).json(payload);
}

async function resolveUserPlanTier(uid) {
  if (!uid) return 'free';
  try {
    const usage = await getTokenUsageStatus(uid);
    const tier = String(usage?.planTier || usage?.tier || 'free').toLowerCase();
    if (tier.includes('ultra')) return 'ultra';
    if (tier.includes('pro')) return 'pro';
    return 'free';
  } catch {
    return 'free';
  }
}

async function runGeminiMultimodalPass(parts, systemPrompt, userPrompt) {
  const candidates = apiKeyPool.candidates('gemini', { includeCooling: true });
  for (const { key, index } of candidates) {
    try {
      const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent?key=${key}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          system_instruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [...parts, { text: userPrompt }] }],
          generationConfig: { temperature: 0.2, maxOutputTokens: 16_384 }
        })
      });
      if (!response.ok) {
        apiKeyPool.failed('gemini', index);
        continue;
      }
      const data = await response.json();
      const text = data.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('').trim();
      if (text) {
        apiKeyPool.succeeded('gemini', index);
        return text;
      }
    } catch {
      apiKeyPool.failed('gemini', index);
    }
  }
  return '';
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return respond(res, 405, { error: 'Method not allowed.' });
  }

  let body = req.body || {};
  if (typeof body === 'string') {
    try { body = JSON.parse(body); }
    catch { return respond(res, 400, { error: 'Invalid JSON request.' }); }
  }

  const uid = await verifyRequestUser(req).catch(() => null);

  // Follow-up zoom inspection tool: get_frames(cacheId, startTime, endTime, fps)
  if (body.action === 'get_frames' || (body.cacheId && body.startTime !== undefined)) {
    try {
      const frames = await getFramesTool(String(body.cacheId), body.startTime, body.endTime, body.fps);
      let inspection = '';
      if (body.question && frames.length) {
        const inlineParts = frames.slice(0, 8).map(f => ({
          inlineData: { mimeType: 'image/jpeg', data: f.base64 }
        }));
        inspection = await runGeminiMultimodalPass(
          inlineParts,
          'Inspect these zoomed-in sequential video frames carefully. State only what is clearly visible; if uncertain or blurry, explicitly say so.',
          `Time range: ${body.startTime}s to ${body.endTime}s. Question: ${body.question}`
        );
      }
      return respond(res, 200, { ok: true, frames, inspection });
    } catch (error) {
      return respond(res, error?.status || 500, { error: error?.message || 'Could not inspect frames.' });
    }
  }

  const rawDataUrl = String(body.videoBase64 || body.video || '');
  const filename = String(body.filename || body.name || 'upload.mp4');
  const question = String(body.prompt || body.question || 'Provide a complete chronological timeline, motion summary, and spoken transcript analysis of this video.').trim();
  const base64Match = rawDataUrl.match(/^(?:data:([^;]+);base64,)?([A-Za-z0-9+/=\r\n]+)$/);
  if (!base64Match || !base64Match[2]) {
    return respond(res, 400, { error: 'Upload a valid MP4, MOV, WEBM, or MKV video payload.' });
  }

  const mimeType = base64Match[1] || String(body.mimeType || 'video/mp4');
  let ext;
  try {
    ext = validateVideoUploadFormat(filename, mimeType);
  } catch (err) {
    return respond(res, err.status || 400, { error: err.message });
  }

  const videoBuffer = Buffer.from(base64Match[2], 'base64');
  if (videoBuffer.length < 512) {
    return respond(res, 400, { error: 'Uploaded video file is empty or unreadable.' });
  }

  const wantsSse = Boolean(body.stream);
  const emitProgress = (stage, percent) => {
    if (!wantsSse || res.destroyed || res.writableEnded) return;
    res.write(`event: progress\ndata: ${JSON.stringify({ stage, percent })}\n\n`);
  };
  if (wantsSse) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive'
    });
  }

  const workDir = await mkdtemp(join(tmpdir(), 'zulora-vanalyze-'));
  const tempVideoPath = join(workDir, `input.${ext}`);

  try {
    await writeFile(tempVideoPath, videoBuffer);
    emitProgress('Probing video metadata...', 10);
    const metadata = await probeVideoMetadata(tempVideoPath);
    const tier = await resolveUserPlanTier(uid);
    const maxAllowedSeconds = TIER_VIDEO_LIMIT_SECONDS[tier] || TIER_VIDEO_LIMIT_SECONDS.free;

    if (metadata.duration > maxAllowedSeconds) {
      const upgradeError = {
        error: `Video duration (${metadata.duration.toFixed(1)}s) exceeds your ${tier.toUpperCase()} plan limit of ${maxAllowedSeconds}s.`,
        upgradeRequired: tier === 'free',
        duration: metadata.duration,
        maxAllowedSeconds,
        planTier: tier
      };
      if (wantsSse) {
        res.write(`event: error\ndata: ${JSON.stringify(upgradeError)}\n\n`);
        return res.end();
      }
      return respond(res, 403, upgradeError);
    }

    emitProgress('Extracting frames...', 30);
    const extracted = await extractFramesAndContactSheets(tempVideoPath, metadata, workDir);

    emitProgress('Transcribing audio...', 55);
    const audioResult = await extractAudioWavAndTranscribe(tempVideoPath, metadata, workDir);

    emitProgress('Analyzing timeline...', 75);
    const visualParts = (extracted.contactSheets.length
      ? extracted.contactSheets.map(s => ({ inlineData: { mimeType: 'image/jpeg', data: s.base64 } }))
      : extracted.frames.slice(0, 12).map(f => ({ inlineData: { mimeType: 'image/jpeg', data: f.base64 } })));

    // Pass 1: Chronological Timeline across contact sheets / scene keyframes
    const timelinePass = await runGeminiMultimodalPass(
      visualParts,
      'You are Zulora Video Analyst (Pass 1). Analyze the timestamped contact sheets strictly based on visible evidence. Build a precise MM:SS chronological timeline covering scene, people, objects, actions, on-screen text, and camera movement. Never invent details that cannot be clearly seen.',
      `Video specs: ${metadata.duration}s, ${metadata.width}x${metadata.height}, ${metadata.fps}fps, sampled at ${extracted.fps}fps. User question: ${question}`
    );

    // Pass 2: Neighboring frame motion & state delta + merged transcript
    const motionParts = extracted.sceneFrames.length
      ? extracted.sceneFrames.slice(0, 8).map(f => ({ inlineData: { mimeType: 'image/jpeg', data: f.base64 } }))
      : extracted.frames.filter((_, i) => i % Math.max(1, Math.floor(extracted.frames.length / 8)) === 0).slice(0, 8).map(f => ({ inlineData: { mimeType: 'image/jpeg', data: f.base64 } }));

    const mergedAnalysis = await runGeminiMultimodalPass(
      [...visualParts.slice(0, 2), ...motionParts.slice(0, 6)],
      'You are Zulora Video Analyst (Pass 2). Compare sequential frames for motion, state transitions, and subtle details, then merge cleanly with the timeline and transcript. Be strictly honest about any visual/audio uncertainty.',
      [
        `User Request: ${question}`,
        `Pass 1 Timeline:\n${timelinePass || '(Unavailable)'}`,
        `Audio Transcript:\n${audioResult.transcriptText}`
      ].join('\n\n')
    );

    const cacheId = `vcache_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    await cacheVideoForFollowup(cacheId, videoBuffer, ext, metadata, workDir);

    const payload = {
      ok: true,
      cacheId,
      planTier: tier,
      maxAllowedSeconds,
      metadata,
      sampledFps: extracted.fps,
      frameCount: extracted.frames.length,
      sceneChangeCount: extracted.sceneFrames.length,
      contactSheets: extracted.contactSheets.map(s => s.dataUrl),
      transcript: audioResult,
      timeline: timelinePass,
      analysis: mergedAnalysis || timelinePass || 'Video processed. Ask follow-up questions or inspect specific timestamps.'
    };

    emitProgress('Analysis complete', 100);
    if (wantsSse) {
      res.write(`event: done\ndata: ${JSON.stringify(payload)}\n\n`);
      return res.end();
    }
    return respond(res, 200, payload);
  } catch (error) {
    console.error('[video-analyze] Error:', error);
    const { rm } = await import('node:fs/promises');
    await rm(workDir, { recursive: true, force: true }).catch(() => {});
    const errPayload = { error: error?.message || 'Video analysis failed.' };
    if (wantsSse) {
      res.write(`event: error\ndata: ${JSON.stringify(errPayload)}\n\n`);
      return res.end();
    }
    return respond(res, error?.status || 500, errPayload);
  }
}
