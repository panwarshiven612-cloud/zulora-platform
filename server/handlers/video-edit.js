/**
 * video-edit.js — Frame-by-Frame Natural-Language MP4 Video Editor (/api/video/edit)
 * ===================================================================================
 * Supports trimming segments, timestamped text/caption overlays, speed adjustments,
 * and visual filters (B&W, sepia, vibrant, contrast, sharpen) via ffmpeg-static.
 * Returns playable/downloadable .mp4 (Cloudinary URL when available or inline base64 data URL).
 */

import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ffmpegPath from 'ffmpeg-static';
import { verifyRequestUser, getTokenUsageStatus } from './ai.js';
import { TIER_VIDEO_LIMIT_SECONDS, probeVideoMetadata, validateVideoUploadFormat } from './video-processor.js';

export const config = {
  maxDuration: 120,
  api: { bodyParser: { sizeLimit: '50mb' } }
};

function respond(res, status, payload) {
  if (!res.destroyed && !res.writableEnded) res.status(status).json(payload);
}

function runFfmpegEdit(args, timeoutMs = 90_000) {
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpegPath, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    const timer = setTimeout(() => {
      try { proc.kill('SIGKILL'); } catch { /* exited */ }
      reject(new Error('Video editing timed out. Try a shorter clip or simpler filter.'));
    }, timeoutMs);
    proc.stderr.on('data', d => { if (stderr.length < 16_000) stderr += d.toString(); });
    proc.once('error', err => { clearTimeout(timer); reject(err); });
    proc.once('close', code => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(stderr.trim() || `FFmpeg exited with code ${code}`));
    });
  });
}

export function parseVideoEditInstructions(instruction = '', explicit = {}) {
  const text = String(instruction || '');
  const trimMatch = text.match(/\b(?:trim|cut|clip)\b[^\d]*(?:from\s*)?(\d+(?:\.\d+)?)\s*s?\s*(?:to|-|and)\s*(\d+(?:\.\d+)?)/i);
  const startSec = explicit.startSec !== undefined ? Number(explicit.startSec) : (trimMatch ? Number(trimMatch[1]) : 0);
  const endSec = explicit.endSec !== undefined ? Number(explicit.endSec) : (trimMatch ? Number(trimMatch[2]) : null);

  const speedMatch = text.match(/(\d+(?:\.\d+)?)\s*x\b|\b(slow\s*mo|faster|speed\s*up)\b/i);
  let speed = Number(explicit.speed) || 1;
  if (speedMatch) {
    if (speedMatch[1]) speed = Number(speedMatch[1]);
    else if (/slow/i.test(speedMatch[2])) speed = 0.65;
    else speed = 1.5;
  }
  speed = Math.max(0.25, Math.min(3, speed));

  const captionMatch = text.match(/\b(?:text|caption|title|overlay|add)\s*[:"]\s*([^"\n]{2,80})["']?/i);
  const captionText = String(explicit.captionText || captionMatch?.[1] || '').replace(/[:'\\]/g, '').trim();

  const filters = [];
  if (/\b(?:black\s*(?:&|and)?\s*white|b&w|grayscale|monochrome)\b/i.test(text) || explicit.filter === 'grayscale') {
    filters.push('hue=s=0');
  } else if (/\bsepia|vintage|retro\b/i.test(text) || explicit.filter === 'sepia') {
    filters.push('colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131');
  } else if (/\bvibrant|pop|cinematic|saturation\b/i.test(text) || explicit.filter === 'vibrant') {
    filters.push('eq=contrast=1.12:saturation=1.35:brightness=0.02');
  }
  if (/\bsharpen|crisp\b/i.test(text)) {
    filters.push('unsharp=5:5:0.8:3:3:0.4');
  }

  return {
    startSec: Math.max(0, startSec || 0),
    endSec: endSec && endSec > (startSec || 0) ? endSec : null,
    speed,
    captionText,
    filters
  };
}

async function uploadEditedMp4(filePath, signal) {
  const cloudCandidates = [
    process.env.CLOUDINARY_CLOUD_NAME || process.env.VITE_CLOUDINARY_CLOUD_NAME || 'g2udlmgl',
    't3dkhv0z'
  ].filter((c, i, a) => c && a.indexOf(c) === i);
  const presetCandidates = [
    process.env.CLOUDINARY_UPLOAD_PRESET || process.env.VITE_CLOUDINARY_PRESET || 'zulora_unsigned',
    'ml_default'
  ].filter((p, i, a) => p && a.indexOf(p) === i);
  const bytes = await readFile(filePath);
  for (const cloudName of cloudCandidates) {
    for (const uploadPreset of presetCandidates) {
      try {
        const form = new FormData();
        form.append('file', new Blob([bytes], { type: 'video/mp4' }), `zulora-edited-${Date.now()}.mp4`);
        form.append('upload_preset', uploadPreset);
        form.append('folder', 'zulora/edited-video');
        form.append('tags', 'zulora_30d_ttl');
        const res = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/video/upload`, {
          method: 'POST',
          body: form,
          signal
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.secure_url) {
          return { url: data.secure_url, publicId: data.public_id || '', bytes: bytes.length, storage: 'cloudinary' };
        }
      } catch { /* try next preset/cloud */ }
    }
  }

  if (bytes.length <= 12_000_000) {
    return { url: `data:video/mp4;base64,${bytes.toString('base64')}`, bytes: bytes.length, storage: 'inline' };
  }
  throw new Error('Edited MP4 exceeds inline transfer limit and cloud upload failed.');
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return respond(res, 405, { error: 'Method not allowed.' });
  }
  if (!ffmpegPath) return respond(res, 503, { error: 'FFmpeg encoder unavailable on this server.' });

  let body = req.body || {};
  if (typeof body === 'string') {
    try { body = JSON.parse(body); }
    catch { return respond(res, 400, { error: 'Invalid JSON payload.' }); }
  }

  const uid = await verifyRequestUser(req).catch(() => null);
  const rawDataUrl = String(body.videoBase64 || body.video || '');
  const videoUrl = String(body.videoUrl || '').trim();
  const filename = String(body.filename || body.name || 'clip.mp4');
  const instruction = String(body.instruction || body.prompt || '').trim();
  const match = rawDataUrl.match(/^(?:data:([^;]+);base64,)?([A-Za-z0-9+/=\r\n]+)$/);
  const hasRemoteUrl = /^https:\/\/[^\s]+$/i.test(videoUrl);
  if (!match?.[2] && !hasRemoteUrl) return respond(res, 400, { error: 'Provide a valid MP4/MOV/WEBM/MKV video or Cloudinary video URL.' });

  let ext;
  try { ext = validateVideoUploadFormat(filename, match?.[1] || body.mimeType || 'video/mp4'); }
  catch (err) { return respond(res, 400, { error: err.message }); }

  const workDir = await mkdtemp(join(tmpdir(), 'zulora-vedit-'));
  const inputPath = join(workDir, `in.${ext}`);
  const outputPath = join(workDir, 'edited.mp4');

  try {
    if (match?.[2]) {
      await writeFile(inputPath, Buffer.from(match[2], 'base64'));
    } else {
      const remoteResp = await fetch(videoUrl, { signal: AbortSignal.timeout(25_000) });
      if (!remoteResp.ok) throw new Error(`Could not fetch uploaded video URL (HTTP ${remoteResp.status}).`);
      const remoteBuf = Buffer.from(await remoteResp.arrayBuffer());
      if (remoteBuf.length < 512) throw new Error('Persisted video stream was empty.');
      await writeFile(inputPath, remoteBuf);
    }
    const metadata = await probeVideoMetadata(inputPath);
    const usage = uid ? await getTokenUsageStatus(uid).catch(() => null) : null;
    const tier = String(usage?.planTier || 'free').toLowerCase().includes('pro') ? 'pro' : 'free';
    const maxSec = TIER_VIDEO_LIMIT_SECONDS[tier] || 40;
    if (metadata.duration > maxSec) {
      return respond(res, 403, { error: `Video exceeds ${maxSec}s ${tier} plan limit.`, upgradeRequired: tier === 'free' });
    }

    const plan = body.action === 'trim'
      ? {
          filters: [],
          speed: 1,
          captionText: '',
          startSec: Math.max(0, Number(body.startSec) || 0),
          endSec: Number(body.endSec) > Number(body.startSec || 0) ? Number(body.endSec) : null
        }
      : parseVideoEditInstructions(instruction, body);
    const vf = [...plan.filters];
    if (plan.speed !== 1) vf.push(`setpts=${(1 / plan.speed).toFixed(4)}*PTS`);
    if (plan.captionText) {
      vf.push(`drawtext=text='${plan.captionText}':x=(w-text_w)/2:y=h-th-48:fontsize=36:fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=10`);
    }

    const args = ['-hide_banner', '-loglevel', 'error', '-y'];
    if (plan.startSec > 0) args.push('-ss', String(plan.startSec));
    if (plan.endSec) args.push('-to', String(plan.endSec));
    args.push('-i', inputPath);
    if (vf.length) args.push('-vf', vf.join(','));
    if (plan.speed !== 1 && metadata.hasAudio && plan.speed >= 0.5 && plan.speed <= 2.0) {
      args.push('-af', `atempo=${plan.speed}`);
    } else if (!metadata.hasAudio) {
      args.push('-an');
    }
    args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', outputPath);

    await runFfmpegEdit(args);
    const outStat = await stat(outputPath);
    if (outStat.size < 1000) throw new Error('Edited MP4 output was empty.');
    const uploaded = await uploadEditedMp4(outputPath);

    return respond(res, 200, {
      ok: true,
      url: uploaded.url,
      downloadUrl: uploaded.url,
      bytes: uploaded.bytes,
      appliedEdits: plan,
      metadata
    });
  } catch (error) {
    return respond(res, error?.status || 500, { error: error?.message || 'Video editing failed.' });
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}
