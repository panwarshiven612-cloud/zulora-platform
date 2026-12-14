import React, { useState } from 'react';
import { Scissors, Download, Play, Copy, Check, Film, Loader2, Sparkles } from 'lucide-react';
import { trimVideoInBrowser, VideoHighlightSegment } from '../../lib/video/processor';

interface VideoHighlightClipperProps {
  filename: string;
  duration: number;
  highlights: VideoHighlightSegment[];
  sourceFile?: File | null;
  sourceUrl?: string;
  authToken?: string;
}

export default function VideoHighlightClipper({
  filename,
  duration,
  highlights,
  sourceFile,
  sourceUrl,
  authToken
}: VideoHighlightClipperProps) {
  const safeDuration = Math.max(1, Number(duration) || 10);
  const initialStart = highlights[0]?.startSec ?? 0;
  const initialEnd = highlights[0]?.endSec ?? Math.min(safeDuration, 10);

  const [startSec, setStartSec] = useState<number>(initialStart);
  const [endSec, setEndSec] = useState<number>(initialEnd);
  const [clipping, setClipping] = useState(false);
  const [clipStatus, setClipStatus] = useState('');
  const [clipUrl, setClipUrl] = useState('');
  const [clipExt, setClipExt] = useState('mp4');
  const [clipError, setClipError] = useState('');
  const [copiedCmd, setCopiedCmd] = useState(false);

  const validStart = Math.max(0, Math.min(Number(startSec) || 0, safeDuration - 0.5));
  const validEnd = Math.max(validStart + 0.5, Math.min(Number(endSec) || safeDuration, safeDuration));
  const ffmpegCmd = `ffmpeg -ss ${validStart.toFixed(1)} -to ${validEnd.toFixed(1)} -i "${filename}" -c:v libx264 -c:a aac -movflags +faststart highlight_clip.mp4`;

  const selectHighlight = (seg: VideoHighlightSegment) => {
    setStartSec(Math.max(0, Number(seg.startSec) || 0));
    setEndSec(Math.min(safeDuration, Math.max((Number(seg.startSec) || 0) + 1, Number(seg.endSec) || safeDuration)));
    setClipUrl('');
    setClipError('');
  };

  const handleCopyCmd = async () => {
    try {
      await navigator.clipboard.writeText(ffmpegCmd);
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 1800);
    } catch { /* ignored */ }
  };

  const handleExtractClip = async () => {
    if (clipping) return;
    if (!sourceFile && !sourceUrl) {
      setClipError('Upload or attach this video once so its Cloudinary media link stays ready for clipping.');
      return;
    }
    setClipping(true);
    setClipError('');
    setClipStatus('Preparing clip segment...');
    try {
      // Server FFmpeg trim via persisted Cloudinary URL OR compact inline buffer
      if (sourceUrl || (sourceFile && sourceFile.size <= 2_100_000)) {
        try {
          setClipStatus('Trimming high-precision MP4 on Zulora server...');
          let dataUrl = '';
          if (sourceFile && sourceFile.size <= 2_100_000) {
            dataUrl = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result || ''));
              reader.onerror = () => reject(new Error('Failed to read local file'));
              reader.readAsDataURL(sourceFile);
            });
          }
          const resp = await fetch('/api/video/edit', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(authToken ? { Authorization: `Bearer ${authToken}` } : {})
            },
            body: JSON.stringify({
              action: 'trim',
              ...(dataUrl ? { videoBase64: dataUrl } : {}),
              ...(sourceUrl ? { videoUrl: sourceUrl } : {}),
              filename,
              mimeType: sourceFile?.type || 'video/mp4',
              startSec: validStart,
              endSec: validEnd,
              instruction: `trim from ${validStart}s to ${validEnd}s`
            })
          });
          if (resp.ok) {
            const data = await resp.json();
            if (data?.url) {
              setClipUrl(data.url);
              setClipExt('mp4');
              setClipStatus('Ready to preview & download (MP4)');
              setClipping(false);
              return;
            }
          }
        } catch {
          // Fallback to instant in-browser trimmer below
        }
      }

      setClipStatus('Extracting highlight clip directly in browser...');
      const blob = await trimVideoInBrowser(sourceFile || (sourceUrl as string), validStart, validEnd, pct => {
        setClipStatus(`Capturing clip frames (${pct}%)...`);
      });
      const ext = blob.type.includes('mp4') ? 'mp4' : 'webm';
      const url = URL.createObjectURL(blob);
      setClipUrl(url);
      setClipExt(ext);
      setClipStatus(`Clip extracted (${validStart.toFixed(1)}s–${validEnd.toFixed(1)}s)`);
    } catch (err: any) {
      setClipError(err?.message || 'Could not extract clip in browser. Use the FFmpeg command below.');
    } finally {
      setClipping(false);
    }
  };

  return (
    <div className="mt-3 rounded-2xl border border-sky-200/80 bg-gradient-to-br from-white/95 via-sky-50/50 to-indigo-50/40 p-3.5 shadow-sm dark:border-sky-800/60 dark:from-slate-900/90 dark:via-sky-950/30 dark:to-slate-900/80 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
          <Scissors className="h-4 w-4 text-sky-500" />
          Best Clips & Highlight Extractor
        </div>
        <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-bold text-sky-700 dark:bg-sky-900/50 dark:text-sky-300">
          {highlights.length} Highlights · {safeDuration.toFixed(1)}s total
        </span>
      </div>

      {highlights.length > 0 && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {highlights.map((seg, idx) => {
            const active = Math.abs(validStart - seg.startSec) < 0.4 && Math.abs(validEnd - seg.endSec) < 0.4;
            return (
              <button
                key={`${seg.startTime}-${idx}`}
                type="button"
                onClick={() => selectHighlight(seg)}
                className={`flex flex-col items-start rounded-xl border p-2.5 text-left transition ${
                  active
                    ? 'border-sky-500 bg-sky-50/90 dark:border-sky-500 dark:bg-sky-950/45'
                    : 'border-slate-200/80 bg-white/80 hover:border-sky-300 dark:border-slate-800 dark:bg-slate-900/60'
                }`}
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1 rounded-md bg-sky-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-sky-700 dark:text-sky-300">
                    <Film className="h-3 w-3" />
                    {seg.startTime} – {seg.endTime}
                  </span>
                  <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-amber-600 dark:text-amber-400">
                    <Sparkles className="h-2.5 w-2.5" />
                    {seg.score || 92}%
                  </span>
                </div>
                <div className="mt-1 text-xs font-bold text-slate-900 dark:text-white line-clamp-1">
                  {seg.title}
                </div>
                {seg.reason && (
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">
                    {seg.reason}
                  </p>
                )}
              </button>
            );
          })}
        </div>
      )}

      <div className="flex flex-wrap items-end gap-2.5 rounded-xl border border-slate-200/70 bg-white/80 p-2.5 dark:border-slate-800 dark:bg-slate-950/50">
        <label className="flex flex-col text-[10px] font-bold uppercase text-slate-500">
          Start (sec)
          <input
            type="number"
            min={0}
            max={Math.max(0, safeDuration - 0.5)}
            step={0.5}
            value={validStart}
            onChange={e => setStartSec(Number(e.target.value))}
            className="mt-1 w-20 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
          />
        </label>
        <label className="flex flex-col text-[10px] font-bold uppercase text-slate-500">
          End (sec)
          <input
            type="number"
            min={0.5}
            max={safeDuration}
            step={0.5}
            value={validEnd}
            onChange={e => setEndSec(Number(e.target.value))}
            className="mt-1 w-20 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
          />
        </label>
        <button
          type="button"
          onClick={handleExtractClip}
          disabled={clipping}
          className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-sky-500 to-indigo-600 px-3.5 py-2 text-xs font-bold text-white shadow-xs hover:opacity-95 disabled:opacity-60 transition"
        >
          {clipping ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
          {clipping ? 'Extracting...' : `Extract Clip (${(validEnd - validStart).toFixed(1)}s)`}
        </button>
        {clipStatus && (
          <span className="text-[11px] font-medium text-sky-600 dark:text-sky-400">
            {clipStatus}
          </span>
        )}
      </div>

      {clipError && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300">
          {clipError}
        </div>
      )}

      {clipUrl && (
        <div className="space-y-2 rounded-xl border border-emerald-200/80 bg-emerald-50/40 p-2.5 dark:border-emerald-900/60 dark:bg-emerald-950/20">
          <video src={clipUrl} controls className="max-h-56 w-full rounded-lg bg-black object-contain" />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
              Clip Ready ({validStart.toFixed(1)}s – {validEnd.toFixed(1)}s)
            </span>
            <a
              href={clipUrl}
              download={`zulora-highlight-${Math.round(validStart)}s-${Math.round(validEnd)}s.${clipExt}`}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 transition"
            >
              <Download className="h-3.5 w-3.5" />
              Download Clip (.{clipExt})
            </a>
          </div>
        </div>
      )}

      <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200/60 bg-slate-900/95 px-3 py-2 text-[10px] text-slate-300">
        <code className="truncate font-mono">{ffmpegCmd}</code>
        <button
          type="button"
          onClick={handleCopyCmd}
          className="inline-flex shrink-0 items-center gap-1 rounded-md bg-slate-800 px-2 py-1 text-[10px] font-semibold text-sky-300 hover:bg-slate-700"
        >
          {copiedCmd ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
          {copiedCmd ? 'Copied' : 'FFmpeg'}
        </button>
      </div>
    </div>
  );
}
