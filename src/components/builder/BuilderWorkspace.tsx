import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle, Check, CheckCircle2, CloudUpload, Code2, Copy, Download, Eye,
  Maximize2, Monitor, RefreshCw, Send, Smartphone, Sparkles, Tablet, X
} from 'lucide-react';
import { preparePreviewDocument } from '../../services/previewDocument';
import { zuloraDriveService } from '../../services/zuloraDriveService';
import { driveAuth } from '../../config/firebaseDrive';

export interface BuilderWorkspaceProps {
  code: string;
  language?: string;
  title?: string;
  onClose: () => void;
  onRevise?: (revisionPrompt: string, currentCode: string) => void;
}

const VIEWPORT_MAP = {
  desktop: 'w-full h-full',
  tablet: 'w-[768px] max-w-full h-full mx-auto border-x border-slate-700',
  mobile: 'w-[390px] max-w-full h-full mx-auto border-x border-slate-700'
};

export default function BuilderWorkspace({
  code,
  language = 'html',
  title = 'Live Builder Preview',
  onClose,
  onRevise
}: BuilderWorkspaceProps) {
  const [viewport, setViewport] = useState<'desktop' | 'tablet' | 'mobile'>('desktop');
  const [viewMode, setViewMode] = useState<'split' | 'preview' | 'code'>('split');
  const [revisionInput, setRevisionInput] = useState('');
  const [copied, setCopied] = useState(false);
  const [driveStatus, setDriveStatus] = useState('');
  const [savingDrive, setSavingDrive] = useState(false);
  const [consoleErrors, setConsoleErrors] = useState<string[]>([]);
  const [verifiedReady, setVerifiedReady] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  const srcDoc = useMemo(() => {
    const base = language === 'html' || language === 'svg'
      ? preparePreviewDocument(code)
      : preparePreviewDocument(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><pre>${String(code || '').replace(/</g, '&lt;')}</pre></body></html>`);
    const probe = `<script>(function(){window.addEventListener('error',function(e){try{window.parent.postMessage({zuloraBuilderError:String(e.message||'Runtime error')},'*');}catch(_){}});window.addEventListener('unhandledrejection',function(e){try{window.parent.postMessage({zuloraBuilderError:String((e.reason&&e.reason.message)||e.reason||'Unhandled rejection')},'*');}catch(_){}});window.addEventListener('load',function(){try{window.parent.postMessage({zuloraBuilderReady:true},'*');}catch(_){}});})();</script>`;
    return /<\/body>/i.test(base) ? base.replace(/<\/body>/i, `${probe}</body>`) : `${base}${probe}`;
  }, [code, language]);

  useEffect(() => {
    setConsoleErrors([]);
    setVerifiedReady(false);
  }, [srcDoc]);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (!iframeRef.current || e.source !== iframeRef.current.contentWindow) return;
      if (e.data?.zuloraBuilderError) {
        setConsoleErrors(prev => prev.includes(e.data.zuloraBuilderError) ? prev : [...prev.slice(-4), String(e.data.zuloraBuilderError)]);
      } else if (e.data?.zuloraBuilderReady) {
        setVerifiedReady(true);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('message', onMessage);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('message', onMessage);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  const handleDownload = () => {
    const blob = new Blob([code], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${String(title || 'zulora-build').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.html`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  const handleSaveToDrive = async () => {
    setSavingDrive(true);
    setDriveStatus('');
    try {
      if (!driveAuth.currentUser) {
        await zuloraDriveService.connect();
      }
      const file = new File([code], `zulora-build-${Date.now()}.html`, { type: 'text/html' });
      const saved = await zuloraDriveService.uploadFileToDrive(file, 'Zulora-Builds');
      setDriveStatus(`Saved to Drive: ${saved.name}`);
    } catch (err: any) {
      setDriveStatus(err?.message || 'Could not save to Zulora Drive.');
    } finally {
      setSavingDrive(false);
    }
  };

  const submitRevision = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = revisionInput.trim();
    if (!trimmed || !onRevise) return;
    onRevise(`Update the previous HTML/code build seamlessly based on this change request: "${trimmed}". Keep working parts intact and output the complete revised single-file implementation.\n\nCurrent code reference:\n\`\`\`${language}\n${code.slice(0, 24_000)}\n\`\`\``, code);
    setRevisionInput('');
    onClose();
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="Split-Screen Live Builder" className="fixed inset-0 z-[9999] flex flex-col bg-[#070b14] text-slate-100">
      {/* Top Toolbar */}
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-950/90 px-4 py-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <Sparkles className="h-4 w-4 text-sky-400 shrink-0" />
          <span className="truncate text-sm font-bold">{title}</span>
          {consoleErrors.length > 0 ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-300 border border-amber-500/30" title={consoleErrors.join(' | ')}>
              <AlertTriangle className="h-3 w-3" /> {consoleErrors.length} error{consoleErrors.length > 1 ? 's' : ''}
            </span>
          ) : verifiedReady ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-300 border border-emerald-500/30">
              <CheckCircle2 className="h-3 w-3" /> Verified · 0 errors
            </span>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center rounded-lg bg-slate-900 p-0.5 border border-slate-800">
            {(['split', 'preview', 'code'] as const).map(mode => (
              <button key={mode} type="button" onClick={() => setViewMode(mode)} className={`px-2.5 py-1 rounded-md text-xs font-semibold capitalize transition ${viewMode === mode ? 'bg-sky-500 text-white' : 'text-slate-400 hover:text-white'}`}>
                {mode}
              </button>
            ))}
          </div>

          <div className="hidden sm:flex items-center rounded-lg bg-slate-900 p-0.5 border border-slate-800">
            <button type="button" onClick={() => setViewport('desktop')} className={`p-1.5 rounded-md ${viewport === 'desktop' ? 'bg-slate-800 text-sky-400' : 'text-slate-400'}`} title="Desktop"><Monitor className="h-3.5 w-3.5" /></button>
            <button type="button" onClick={() => setViewport('tablet')} className={`p-1.5 rounded-md ${viewport === 'tablet' ? 'bg-slate-800 text-sky-400' : 'text-slate-400'}`} title="Tablet"><Tablet className="h-3.5 w-3.5" /></button>
            <button type="button" onClick={() => setViewport('mobile')} className={`p-1.5 rounded-md ${viewport === 'mobile' ? 'bg-slate-800 text-sky-400' : 'text-slate-400'}`} title="Mobile"><Smartphone className="h-3.5 w-3.5" /></button>
          </div>

          <button type="button" onClick={() => { navigator.clipboard?.writeText(code); setCopied(true); setTimeout(() => setCopied(false), 1800); }} className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-semibold hover:bg-slate-800">
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />} {copied ? 'Copied' : 'Copy'}
          </button>

          <button type="button" onClick={handleDownload} className="inline-flex items-center gap-1 rounded-lg bg-sky-500 hover:bg-sky-600 px-3 py-1.5 text-xs font-bold text-white">
            <Download className="h-3.5 w-3.5" /> Download HTML
          </button>

          <button type="button" onClick={handleSaveToDrive} disabled={savingDrive} className="inline-flex items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 px-3 py-1.5 text-xs font-semibold text-sky-300 disabled:opacity-50">
            <CloudUpload className="h-3.5 w-3.5" /> {savingDrive ? 'Saving...' : 'Save to Zulora Drive'}
          </button>

          <button type="button" onClick={onClose} aria-label="Close Builder Workspace" className="ml-1 rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>
      </header>

      {driveStatus && (
        <div className="bg-sky-950/70 border-b border-sky-800/60 px-4 py-1.5 text-xs text-sky-200 flex items-center justify-between">
          <span>{driveStatus}</span>
          <button type="button" onClick={() => setDriveStatus('')} className="text-sky-400 hover:text-white"><X className="h-3.5 w-3.5" /></button>
        </div>
      )}

      {/* Main Split Workspace */}
      <div className="min-h-0 flex-1 grid grid-cols-1 lg:grid-cols-12">
        {viewMode !== 'code' && (
          <div className={`${viewMode === 'split' ? 'lg:col-span-7' : 'lg:col-span-12'} min-h-0 overflow-auto bg-[#0b1120] p-2`}>
            <iframe
              ref={iframeRef}
              title="Zulora Live Builder Preview"
              srcDoc={srcDoc}
              sandbox="allow-scripts"
              referrerPolicy="no-referrer"
              className={`block border-0 rounded-xl bg-white ${VIEWPORT_MAP[viewport]}`}
            />
          </div>
        )}

        {viewMode !== 'preview' && (
          <div className={`${viewMode === 'split' ? 'lg:col-span-5 border-t lg:border-t-0 lg:border-l border-slate-800' : 'lg:col-span-12'} min-h-0 flex flex-col bg-[#0d1117]`}>
            <div className="flex items-center justify-between px-4 py-2 border-b border-slate-800 text-xs text-slate-400">
              <span className="inline-flex items-center gap-1.5 font-mono"><Code2 className="h-3.5 w-3.5 text-sky-400" /> Source ({code.length.toLocaleString()} chars)</span>
              {consoleErrors.length > 0 && onRevise && (
                <button
                  type="button"
                  onClick={() => {
                    onRevise(`Fix these runtime errors in the build:\n${consoleErrors.join('\n')}\n\nCode:\n\`\`\`${language}\n${code.slice(0, 24_000)}\n\`\`\``, code);
                    onClose();
                  }}
                  className="inline-flex items-center gap-1 rounded-md bg-amber-500/20 px-2 py-0.5 text-[11px] font-semibold text-amber-300 hover:bg-amber-500/30"
                >
                  <RefreshCw className="h-3 w-3" /> Auto-Fix Errors
                </button>
              )}
            </div>
            <pre className="min-h-0 flex-1 overflow-auto p-4 text-xs leading-relaxed text-emerald-300 font-mono whitespace-pre-wrap break-words">
              {code}
            </pre>
          </div>
        )}
      </div>

      {/* Bottom Iterative Revision Bar */}
      {onRevise && (
        <form onSubmit={submitRevision} className="flex items-center gap-2 border-t border-slate-800 bg-slate-950 px-4 py-2.5">
          <Eye className="h-4 w-4 text-sky-400 shrink-0" />
          <input
            type="text"
            value={revisionInput}
            onChange={e => setRevisionInput(e.target.value)}
            placeholder="Request an iterative revision (e.g., 'Change theme to dark emerald, add score leaderboard, boost particle speed')..."
            className="flex-1 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
          />
          <button type="submit" disabled={!revisionInput.trim()} className="inline-flex items-center gap-1.5 rounded-xl bg-sky-500 hover:bg-sky-600 disabled:opacity-40 px-4 py-2 text-xs font-bold text-white">
            <Send className="h-3.5 w-3.5" /> Apply Change
          </button>
        </form>
      )}
    </div>,
    document.body
  );
}
