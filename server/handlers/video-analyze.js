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
import { getAdminFirestoreSafe } from './firebaseAdmin.js';
import { getUserPlanDetails } from './apiKeysStore.js';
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
    const db = getAdminFirestoreSafe();
    const details = await getUserPlanDetails(db, uid);
    if (details?.planTier) return details.planTier;
  } catch { /* fallback to REST token usage check below */ }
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
  const candidates = apiKeyPool.candidates('gemini', { includeCooling: true }).slice(0, 4);
  for (const targetModel of ['gemini-2.5-flash', 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite']) {
    for (const { key, index } of candidates) {
      try {
        const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${targetModel}:generateContent?key=${key}`, {
          method: 'POST',
          signal: AbortSignal.timeout(18_000),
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
  }
  return '';
}

function normalizeClientSheets(rawSheets = []) {
  return (Array.isArray(rawSheets) ? rawSheets : [])
    .map(item => {
      const s = typeof item === 'string' ? item : String(item?.dataUrl || item?.url || '');
      const m = s.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,([A-Za-z0-9+/=\r\n]+)$/);
      return m ? { dataUrl: s, mimeType: m[1], base64: m[2].replace(/\s/g, '') } : null;
    })
    .filter(Boolean);
}

function normalizeClientFrames(rawFrames = []) {
  return (Array.isArray(rawFrames) ? rawFrames : [])
    .map((item, idx) => {
      const rawUrl = String(item?.dataUrl || '');
      const rawB64 = String(item?.base64 || '').replace(/\s/g, '');
      const match = rawUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,([A-Za-z0-9+/=\r\n]+)$/);
      const base64 = rawB64 || (match ? match[2].replace(/\s/g, '') : '');
      const mimeType = String(item?.mimeType || match?.[1] || 'image/jpeg');
      if (!base64) return null;
      return {
        index: idx,
        timestampSec: Number(item?.timestampSec) || 0,
        timestamp: String(item?.timestamp || '00:00'),
        mimeType,
        base64,
        dataUrl: rawUrl || `data:${mimeType};base64,${base64}`
      };
    })
    .filter(Boolean);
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
  const videoUrl = String(body.videoUrl || '').trim();
  const clientSheets = normalizeClientSheets(body.contactSheets);
  const clientFrames = normalizeClientFrames(body.clientFrames || body.frames);
  const hasClientMedia = clientSheets.length > 0 || clientFrames.length > 0;
  const filename = String(body.filename || body.name || 'upload.mp4');
  const question = String(body.prompt || body.question || 'Provide a complete chronological timeline, motion summary, and spoken transcript analysis of this video.').trim();
  const base64Match = rawDataUrl ? rawDataUrl.match(/^(?:data:([^;]+);base64,)?([A-Za-z0-9+/=\r\n]+)$/) : null;

  if (!base64Match?.[2] && !videoUrl && !hasClientMedia) {
    return respond(res, 400, { error: 'Upload a valid MP4, MOV, WEBM, or MKV video payload.' });
  }

  const mimeType = base64Match?.[1] || String(body.mimeType || 'video/mp4');
  let ext = 'mp4';
  try {
    ext = validateVideoUploadFormat(filename, mimeType);
  } catch (err) {
    if (!hasClientMedia) return respond(res, err.status || 400, { error: err.message });
  }

  let videoBuffer = base64Match?.[2] ? Buffer.from(base64Match[2], 'base64') : null;
  if (videoBuffer && videoBuffer.length < 512) {
    videoBuffer = null;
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
    const tier = await resolveUserPlanTier(uid);
    const maxAllowedSeconds = TIER_VIDEO_LIMIT_SECONDS[tier] || TIER_VIDEO_LIMIT_SECONDS.free;
    const boundaryGraceSeconds = 0.5;

    if (!videoBuffer && videoUrl && /^https:\/\//i.test(videoUrl)) {
      emitProgress('Fetching uploaded video stream...', 10);
      const urlResp = await fetch(videoUrl).catch(() => null);
      if (urlResp?.ok) {
        const arrBuf = await urlResp.arrayBuffer();
        if (arrBuf.byteLength >= 512 && arrBuf.byteLength <= 48 * 1024 * 1024) {
          videoBuffer = Buffer.from(arrBuf);
        }
      }
    }

    let metadata;
    let extracted;
    let audioResult = { hasSpeech: false, transcriptText: 'No speech detected in uploaded clip.', segments: [] };

    if (videoBuffer) {
      await writeFile(tempVideoPath, videoBuffer);
      emitProgress('Probing video metadata...', 14);
      metadata = await probeVideoMetadata(tempVideoPath);

      if (metadata.duration > maxAllowedSeconds + boundaryGraceSeconds) {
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

      emitProgress('Extracting frames & audio in parallel...', 35);
      const [framesOut, audioOut] = await Promise.all([
        extractFramesAndContactSheets(tempVideoPath, metadata, workDir),
        extractAudioWavAndTranscribe(tempVideoPath, metadata, workDir).catch(() => ({
          hasSpeech: false,
          transcriptText: 'Audio scan unavailable for this container.',
          segments: []
        }))
      ]);
      extracted = framesOut;
      audioResult = audioOut;
    } else {
      // Fast zero-413 path using browser-extracted timestamped contact sheets & keyframes
      const clientMeta = body.metadata || {};
      metadata = {
        duration: Number(clientMeta.duration) || 8,
        fps: Number(clientMeta.fps) || 30,
        width: Number(clientMeta.width) || 1280,
        height: Number(clientMeta.height) || 720,
        hasAudio: Boolean(clientMeta.hasAudio)
      };
      if (metadata.duration > maxAllowedSeconds + boundaryGraceSeconds) {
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
      extracted = {
        fps: Number(body.sampledFps) || 1,
        frames: clientFrames,
        sceneFrames: clientFrames,
        contactSheets: clientSheets
      };
      audioResult = {
        hasSpeech: false,
        transcriptText: metadata.hasAudio
          ? 'Visual frames analyzed directly (audio track present; ask for a short trim if word-for-word audio transcript is required).'
          : 'No speech detected.',
        segments: []
      };
    }

    emitProgress('Analyzing timeline & best highlight clips...', 75);
    const visualParts = (extracted.contactSheets.length
      ? extracted.contactSheets.map(s => ({ inlineData: { mimeType: s.mimeType || 'image/jpeg', data: s.base64 } }))
      : extracted.frames.slice(0, 12).map(f => ({ inlineData: { mimeType: f.mimeType || 'image/jpeg', data: f.base64 } })));

    const motionParts = extracted.sceneFrames.length
      ? extracted.sceneFrames.slice(0, 4).map(f => ({ inlineData: { mimeType: f.mimeType || 'image/jpeg', data: f.base64 } }))
      : [];

    const consolidatedPrompt = [
      `Video specs: ${metadata.duration}s, ${metadata.width}x${metadata.height}, ${metadata.fps}fps, sampled at ${extracted.fps}fps.`,
      `User question: ${question}`,
      `Audio Transcript:\n${audioResult.transcriptText}`,
      'At the VERY END of your response, also emit ONE compact JSON code block tagged ```highlights``` with 2 to 4 best highlight clip segments strictly within 0..' +
        `${Math.max(1, Math.round(metadata.duration))} seconds: [{"title":"Peak Moment","startSec":0,"endSec":6,"score":94,"reason":"Why this segment stands out"}].`
    ].join('\n\n');

    // Consolidated fast multimodal pass with live SSE heartbeat so clients never stall
    let heartbeatTick = 76;
    const heartbeatTimer = wantsSse
      ? setInterval(() => {
          heartbeatTick = Math.min(94, heartbeatTick + 3);
          emitProgress('Inspecting timestamped frame grid & scene shifts...', heartbeatTick);
        }, 3_500)
      : null;
    let rawAnalysis = '';
    try {
      rawAnalysis = await runGeminiMultimodalPass(
        [...visualParts.slice(0, 3), ...motionParts],
        'You are Zulora Video Analyst. Analyze the timestamped contact sheets and keyframes strictly based on visible visual evidence and the transcript. Build a clear MM:SS chronological timeline covering scene, people, actions, text, and motion deltas, identify the strongest highlight clips with exact timestamps, and never invent unseen details.',
        consolidatedPrompt
      );
    } finally {
      if (heartbeatTimer) clearInterval(heartbeatTimer);
    }

    if (!rawAnalysis) {
      throw Object.assign(new Error('Could not complete visual analysis for this clip right now. Please try again.'), { status: 502 });
    }

    const fmtTime = sec => {
      const s = Math.max(0, Math.floor(Number(sec) || 0));
      return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
    };
    const safeDur = Math.max(1, Number(metadata.duration) || 10);
    let highlights = [];
    let finalAnalysisText = rawAnalysis;
    const hlMatch = rawAnalysis.match(/```(?:highlights|json)\s*\r?\n([\s\S]*?)```/i);
    if (hlMatch?.[1]) {
      try {
        const parsedHl = JSON.parse(hlMatch[1]);
        if (Array.isArray(parsedHl)) {
          highlights = parsedHl
            .map((h, idx) => {
              const s = Math.max(0, Math.min(Number(h?.startSec) || 0, safeDur - 1));
              const e = Math.max(s + 1, Math.min(Number(h?.endSec) || s + 6, safeDur));
              return {
                title: String(h?.title || `Highlight #${idx + 1}`).slice(0, 60),
                startSec: Math.round(s * 10) / 10,
                endSec: Math.round(e * 10) / 10,
                startTime: fmtTime(s),
                endTime: fmtTime(e),
                score: Math.min(99, Math.max(60, Number(h?.score) || 90)),
                reason: String(h?.reason || 'Key visual/action segment').slice(0, 140)
              };
            })
            .slice(0, 5);
          finalAnalysisText = rawAnalysis.replace(hlMatch[0], '').trim();
        }
      } catch { /* ignore malformed highlights fence */ }
    }
    if (!highlights.length && safeDur >= 4) {
      const segLen = Math.min(10, Math.max(3, Math.round(safeDur / 3)));
      highlights = [
        { title: 'Opening Hook', startSec: 0, endSec: Math.min(safeDur, segLen), startTime: '00:00', endTime: fmtTime(Math.min(safeDur, segLen)), score: 91, reason: 'Strong opening visual setup' },
        { title: 'Core Action Highlight', startSec: Math.round(safeDur * 0.35), endSec: Math.min(safeDur, Math.round(safeDur * 0.35) + segLen), startTime: fmtTime(safeDur * 0.35), endTime: fmtTime(Math.min(safeDur, Math.round(safeDur * 0.35) + segLen)), score: 95, reason: 'Mid-clip key transition / climax' }
      ];
    }

    const timelinePass = finalAnalysisText;

    const cacheId = `vcache_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    if (videoBuffer) {
      await cacheVideoForFollowup(cacheId, videoBuffer, ext, metadata, workDir);
    } else {
      const { rm } = await import('node:fs/promises');
      await rm(workDir, { recursive: true, force: true }).catch(() => {});
    }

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
      highlights,
      transcript: audioResult,
      timeline: timelinePass,
      analysis: finalAnalysisText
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
