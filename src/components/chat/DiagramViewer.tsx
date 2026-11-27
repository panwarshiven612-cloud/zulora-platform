import React, { useMemo, useState, useEffect, useRef } from 'react';
import { ZoomIn, ZoomOut, RotateCcw, Maximize2, X } from 'lucide-react';

export interface DiagramViewerProps {
  code: string;
  language?: string;
  title?: string;
}

function buildDiagramDocument(code: string, isSvg: boolean): string {
  const resizeObserverScript = `
    <script>
      (function () {
        var lastH = 0;
        function notify() {
          var el = document.getElementById('diagram-stage') || document.body;
          if (!el) return;
          var h = Math.max(220, Math.min(820, Math.ceil(el.scrollHeight || el.getBoundingClientRect().height || 320)));
          if (Math.abs(h - lastH) > 4) {
            lastH = h;
            try { window.parent.postMessage({ zuloraDiagramHeight: h }, '*'); } catch (e) {}
          }
        }
        window.addEventListener('load', function () {
          notify();
          setTimeout(notify, 150);
          setTimeout(notify, 500);
        });
        if (typeof ResizeObserver !== 'undefined') {
          try {
            var ro = new ResizeObserver(notify);
            ro.observe(document.documentElement);
          } catch (e) {}
        }
      })();
    </script>`;

  if (isSvg) {
    return `<!doctype html>
<html>
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <style>
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 12px;
      width: 100%;
      background: #ffffff;
      color: #0f172a;
      font-family: Inter, system-ui, -apple-system, sans-serif;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: auto;
    }
    #diagram-stage {
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    svg {
      max-width: 100%;
      width: 100%;
      height: auto;
      display: block;
    }
  </style>
</head>
<body>
  <div id="diagram-stage">${code}</div>
  ${resizeObserverScript}
</body>
</html>`;
  }

  let html = String(code || '').trim();
  if (!/<html[\s>]/i.test(html)) {
    html = `<!doctype html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}html,body{margin:0;padding:12px;background:#ffffff;color:#0f172a;font-family:Inter,system-ui,-apple-system,sans-serif;overflow-x:auto}svg,canvas{max-width:100%;height:auto;display:block;margin:auto}</style></head><body><div id="diagram-stage">${html}</div>${resizeObserverScript}</body></html>`;
  } else if (/<\/body>/i.test(html)) {
    html = html.replace(/<\/body>/i, `${resizeObserverScript}</body>`);
  } else {
    html = `${html}${resizeObserverScript}`;
  }
  return html;
}

/**
 * DiagramViewer — Crisp, clean inline interactive diagram canvas for explanations
 * (physics ray diagrams, waveforms, schematics, architecture diagrams).
 * Provides zoom & fullscreen inspection with zero download/raw-code clutter.
 */
export default function DiagramViewer({ code, language = 'svg', title }: DiagramViewerProps) {
  const normalizedLang = String(language || 'svg').toLowerCase();
  const isSvg = normalizedLang === 'svg' || (/^<svg[\s>]/i.test(code.trim()) && !/<html/i.test(code));

  const [zoom, setZoom] = useState(1);
  const [fullscreen, setFullscreen] = useState(false);
  const [frameHeight, setFrameHeight] = useState(340);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  const srcDoc = useMemo(() => buildDiagramDocument(code, isSvg), [code, isSvg]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (iframeRef.current && event.source === iframeRef.current.contentWindow && event.data?.zuloraDiagramHeight) {
        const nextHeight = Number(event.data.zuloraDiagramHeight);
        if (Number.isFinite(nextHeight) && nextHeight >= 180 && nextHeight <= 820) {
          setFrameHeight(nextHeight);
        }
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const zoomIn = () => setZoom(z => Math.min(2.4, Number((z + 0.25).toFixed(2))));
  const zoomOut = () => setZoom(z => Math.max(0.6, Number((z - 0.25).toFixed(2))));
  const resetZoom = () => setZoom(1);

  return (
    <figure className="my-3.5 overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-sm dark:border-slate-700/70 dark:bg-slate-900">
      {/* Subtle compact zoom bar */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/80 px-3 py-1.5 dark:border-slate-800 dark:bg-slate-950/60">
        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
          {title || 'Interactive Diagram'}
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={zoomOut}
            title="Zoom out"
            aria-label="Zoom out diagram"
            className="rounded-lg p-1 text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={resetZoom}
            title="Reset zoom"
            className="rounded-lg px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-slate-600 transition hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            onClick={zoomIn}
            title="Zoom in"
            aria-label="Zoom in diagram"
            className="rounded-lg p-1 text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          {zoom !== 1 && (
            <button
              type="button"
              onClick={resetZoom}
              title="Reset view"
              aria-label="Reset diagram zoom"
              className="rounded-lg p-1 text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setFullscreen(true)}
            title="Expand diagram"
            aria-label="Expand diagram"
            className="rounded-lg p-1 text-slate-500 transition hover:bg-slate-200/70 hover:text-sky-600 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-sky-400"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Inline zoomable diagram stage */}
      <div className="w-full overflow-auto bg-white">
        <div
          className="origin-top-left transition-transform duration-150"
          style={{
            transform: `scale(${zoom})`,
            width: zoom > 1 ? `${(100 / zoom).toFixed(2)}%` : '100%'
          }}
        >
          <iframe
            ref={iframeRef}
            title={title || 'Visual Diagram'}
            srcDoc={srcDoc}
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            className="w-full border-0 bg-white block"
            style={{ height: `${frameHeight}px` }}
          />
        </div>
      </div>

      {fullscreen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Expanded diagram view"
          className="fixed inset-0 z-[130] flex items-center justify-center bg-slate-950/90 p-3 backdrop-blur-md sm:p-6"
          onClick={() => setFullscreen(false)}
        >
          <div
            className="flex h-full w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-white shadow-2xl"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-semibold text-slate-800">
              <span>{title || 'Diagram View'}</span>
              <div className="flex items-center gap-1.5">
                <button type="button" onClick={zoomOut} className="rounded-lg p-1.5 hover:bg-slate-200" aria-label="Zoom out">
                  <ZoomOut className="h-4 w-4" />
                </button>
                <span className="px-1.5 tabular-nums">{Math.round(zoom * 100)}%</span>
                <button type="button" onClick={zoomIn} className="rounded-lg p-1.5 hover:bg-slate-200" aria-label="Zoom in">
                  <ZoomIn className="h-4 w-4" />
                </button>
                <button type="button" onClick={resetZoom} className="rounded-lg p-1.5 hover:bg-slate-200" aria-label="Reset zoom">
                  <RotateCcw className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setFullscreen(false)}
                  aria-label="Close expanded diagram"
                  className="ml-2 rounded-lg p-1.5 text-slate-500 hover:bg-slate-200 hover:text-slate-900"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-auto bg-white p-2">
              <div style={{ transform: `scale(${zoom})`, transformOrigin: 'top center', height: '100%' }}>
                <iframe
                  title={`${title || 'Diagram'} Fullscreen`}
                  srcDoc={srcDoc}
                  sandbox="allow-scripts"
                  referrerPolicy="no-referrer"
                  className="h-full min-h-[72vh] w-full border-0 bg-white"
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </figure>
  );
}
