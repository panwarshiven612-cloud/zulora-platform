import React, { useEffect, useRef, useState } from 'react';
import { Crown, Pause, Play, Volume2, VolumeX } from 'lucide-react';

interface RewardMediaPlayerProps {
  title: string;
  description: string;
  mediaUrl?: string;
  durationSeconds: number;
  secondsLeft: number;
}

const isVideoAsset = (url: string) => /\.(mp4|webm|mov|m4v)(\?|$)/i.test(url);

export const RewardMediaPlayer: React.FC<RewardMediaPlayerProps> = ({
  title,
  description,
  mediaUrl = '',
  durationSeconds,
  secondsLeft,
}) => {
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(true);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const cleanUrl = String(mediaUrl || '').trim();
  const hasRealVideo = Boolean(cleanUrl && isVideoAsset(cleanUrl));
  const elapsedPercent = Math.min(100, Math.max(0, ((durationSeconds - secondsLeft) / Math.max(1, durationSeconds)) * 100));

  useEffect(() => {
    if (!hasRealVideo || !videoRef.current) return;
    if (paused) videoRef.current.pause();
    else videoRef.current.play().catch(() => {});
  }, [hasRealVideo, paused]);

  // Real animated 60fps Canvas showcase player when no MP4/WEBM campaign file is configured
  useEffect(() => {
    if (hasRealVideo) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let startTime = performance.now();
    let img: HTMLImageElement | null = null;
    let imgLoaded = false;

    if (cleanUrl) {
      img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => { imgLoaded = true; };
      img.src = cleanUrl;
    }

    const slides = [
      { badge: 'ZULORA 4 HYDROGEN', headline: '65K High-Token Creation Engine', sub: 'Full 3D Worlds · Interactive Apps · Live Animations', accent: '#38bdf8' },
      { badge: 'UNIFIED ZULORA DRIVE', headline: 'Instant Cloud Asset & PDF Sync', sub: 'Import media from drive.zulora.in & export PDFs anywhere', accent: '#818cf8' },
      { badge: 'LIVE VOICE & VIDEO AI', headline: 'Zero-Lag Voice + Video Grid Vision', sub: 'Sub-second speech turnaround & 60s Pro clip analysis', accent: '#34d399' },
    ];

    const renderFrame = (now: number) => {
      const w = canvas.width;
      const h = canvas.height;
      const t = paused ? 0 : (now - startTime) / 1000;

      // Dynamic animated sky/aurora mesh backdrop
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, '#070c18');
      grad.addColorStop(0.55, '#0c1c38');
      grad.addColorStop(1, '#151034');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      // Optional campaign image Ken Burns backdrop
      if (img && imgLoaded) {
        const zoom = 1.04 + Math.sin(t * 0.7) * 0.04;
        const dw = w * zoom;
        const dh = h * zoom;
        ctx.save();
        ctx.globalAlpha = 0.42;
        ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
        ctx.restore();
      }

      // Animated orbital light nodes
      for (let i = 0; i < 14; i += 1) {
        const px = ((i * 73 + t * (28 + (i % 4) * 11)) % (w + 60)) - 30;
        const py = h * 0.25 + Math.sin(t * 1.4 + i * 0.9) * (h * 0.28) + (i % 3) * 18;
        const radius = 2.5 + (i % 4) * 1.6;
        ctx.beginPath();
        ctx.arc(px, py, radius, 0, Math.PI * 2);
        ctx.fillStyle = i % 2 === 0 ? 'rgba(56,189,248,0.45)' : 'rgba(167,139,250,0.4)';
        ctx.fill();
      }

      // Slide cycle every 3.4s
      const slideIdx = Math.floor(t / 3.4) % slides.length;
      const slide = slides[slideIdx];
      const slideProgress = (t % 3.4) / 3.4;
      const alpha = slideProgress < 0.12 ? slideProgress / 0.12 : slideProgress > 0.88 ? (1 - slideProgress) / 0.12 : 1;

      ctx.save();
      ctx.globalAlpha = Math.max(0.15, Math.min(1, alpha));
      ctx.textAlign = 'center';

      // Pill badge
      ctx.fillStyle = 'rgba(15, 23, 42, 0.75)';
      ctx.strokeStyle = slide.accent;
      ctx.lineWidth = 1.5;
      const bw = 210;
      const bh = 26;
      ctx.beginPath();
      ctx.roundRect(w / 2 - bw / 2, 26, bw, bh, 13);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = slide.accent;
      ctx.font = 'bold 11px system-ui, -apple-system, sans-serif';
      ctx.fillText(slide.badge, w / 2, 43);

      // Headline & Sub
      ctx.fillStyle = '#ffffff';
      ctx.font = '800 20px system-ui, -apple-system, sans-serif';
      ctx.fillText(title && slideIdx === 0 ? title.slice(0, 36) : slide.headline, w / 2, h / 2 + 4);

      ctx.fillStyle = '#bae6fd';
      ctx.font = '500 12px system-ui, -apple-system, sans-serif';
      ctx.fillText((description && slideIdx === 0 ? description : slide.sub).slice(0, 60), w / 2, h / 2 + 30);

      // Waveform equalizer bars at bottom
      const barCount = 24;
      const startX = w / 2 - (barCount * 10) / 2;
      for (let b = 0; b < barCount; b += 1) {
        const amp = 6 + Math.abs(Math.sin(t * 4.5 + b * 0.45)) * 18;
        ctx.fillStyle = slide.accent;
        ctx.fillRect(startX + b * 10, h - 22 - amp, 5, amp);
      }
      ctx.restore();

      if (!paused) rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(rafId);
  }, [hasRealVideo, cleanUrl, paused, title, description]);

  return (
    <div className="relative overflow-hidden rounded-xl border border-slate-700/80 bg-slate-950 shadow-inner">
      {hasRealVideo ? (
        <video
          ref={videoRef}
          src={cleanUrl}
          autoPlay
          muted={muted}
          loop
          playsInline
          className="mx-auto h-48 w-full bg-black object-contain"
        />
      ) : (
        <canvas
          ref={canvasRef}
          width={640}
          height={240}
          className="block h-48 w-full object-cover"
        />
      )}

      {/* Top overlay status */}
      <div className="pointer-events-none absolute left-2.5 top-2.5 flex items-center gap-1.5 rounded-full bg-black/65 px-2.5 py-1 text-[10px] font-bold text-emerald-300 backdrop-blur-md">
        <Crown className="h-3 w-3 text-amber-400" />
        <span>LIVE AD STREAM · {secondsLeft}s</span>
      </div>

      {/* Interactive Player Controls */}
      <div className="flex items-center gap-2 border-t border-slate-800 bg-slate-900/95 px-3 py-2">
        <button
          type="button"
          onClick={() => setPaused(p => !p)}
          aria-label={paused ? 'Play campaign media' : 'Pause campaign media'}
          className="rounded-lg bg-white/10 p-1.5 text-white hover:bg-white/20"
        >
          {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
        </button>
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800">
          <div
            className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-sky-400 transition-all duration-500"
            style={{ width: `${elapsedPercent}%` }}
          />
        </div>
        {hasRealVideo && (
          <button
            type="button"
            onClick={() => setMuted(m => !m)}
            aria-label={muted ? 'Unmute audio' : 'Mute audio'}
            className="rounded-lg bg-white/10 p-1.5 text-white hover:bg-white/20"
          >
            {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
          </button>
        )}
      </div>
    </div>
  );
};
