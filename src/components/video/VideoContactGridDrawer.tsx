import React, { useState } from 'react';
import { Film, X, ZoomIn } from 'lucide-react';

export interface VideoGridFrame {
  url: string;
  timestamp?: string;
}

export default function VideoContactGridDrawer({
  isOpen,
  onClose,
  title,
  duration,
  fps,
  frames = [],
  contactSheets = [],
}: {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  duration?: number;
  fps?: number;
  frames?: VideoGridFrame[];
  contactSheets?: string[];
}) {
  const [zoomed, setZoomed] = useState<{ url: string; label?: string } | null>(null);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[125] flex justify-end bg-slate-950/45 backdrop-blur-xs"
      onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Video Contact Grid & 3-FPS Frame Inspector"
        className="flex h-full w-full max-w-xl flex-col overflow-hidden border-l border-white/60 bg-gradient-to-br from-[#f8fdff] via-white to-[#edf7ff] shadow-2xl dark:border-slate-800 dark:from-[#091221] dark:via-[#0b1220] dark:to-[#101c31]"
      >
        <header className="flex items-center justify-between gap-3 border-b border-sky-100 px-5 py-4 dark:border-slate-800">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-sky-50 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-sky-700 dark:bg-sky-950/60 dark:text-sky-300">
              <Film className="h-3 w-3" /> Video Contact Grid ({fps ? `${fps} FPS` : '3 FPS'})
            </div>
            <h2 className="mt-1 truncate text-base font-bold text-slate-900 dark:text-white">
              {title || 'Video Frame & Contact-Sheet Inspector'}
            </h2>
            <p className="text-[11px] text-slate-500">
              {frames.length} extracted frames · {duration ? `${Number(duration).toFixed(1)}s` : 'Clip analyzed'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Video Frame Inspector"
            className="rounded-xl border border-slate-200 bg-white p-2 text-slate-500 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {contactSheets.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                Contact-Sheet Strips ({contactSheets.length})
              </h3>
              <div className="space-y-2.5">
                {contactSheets.map((sheetUrl, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setZoomed({ url: sheetUrl, label: `Contact Sheet #${idx + 1}` })}
                    className="group relative block w-full overflow-hidden rounded-2xl border border-slate-200 bg-slate-950 shadow-xs dark:border-slate-700"
                  >
                    <img src={sheetUrl} alt={`Contact sheet ${idx + 1}`} className="w-full object-contain" />
                    <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-lg bg-black/70 px-2 py-1 text-[10px] font-bold text-white opacity-0 transition group-hover:opacity-100">
                      <ZoomIn className="h-3 w-3" /> Enlarge
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}

          {frames.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                Sampled Frame Timeline ({frames.length} frames)
              </h3>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                {frames.map((vf, idx) => (
                  <button
                    key={`${vf.timestamp || idx}-${idx}`}
                    type="button"
                    onClick={() => setZoomed({ url: vf.url, label: vf.timestamp || `Frame #${idx + 1}` })}
                    className="group relative overflow-hidden rounded-xl border border-slate-200/80 bg-slate-950 dark:border-slate-700"
                  >
                    <img src={vf.url} alt={`Frame ${vf.timestamp || idx}`} className="h-20 w-full object-cover transition group-hover:scale-105" />
                    {vf.timestamp && (
                      <span className="absolute bottom-1 right-1 rounded bg-black/75 px-1.5 py-0.5 font-mono text-[9px] font-bold text-white">
                        {vf.timestamp}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      </aside>

      {zoomed && (
        <div
          className="fixed inset-0 z-[135] flex items-center justify-center bg-black/85 p-4"
          onClick={() => setZoomed(null)}
        >
          <div className="relative max-h-[90dvh] max-w-5xl space-y-2" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between text-xs font-bold text-white">
              <span>{zoomed.label}</span>
              <button type="button" onClick={() => setZoomed(null)} className="rounded-lg bg-white/15 p-1.5">
                <X className="h-4 w-4" />
              </button>
            </div>
            <img src={zoomed.url} alt={zoomed.label} className="max-h-[82dvh] rounded-2xl object-contain" />
          </div>
        </div>
      )}
    </div>
  );
}
