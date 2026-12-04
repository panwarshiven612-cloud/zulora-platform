import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PrismLight as SyntaxHighlighter } from 'react-syntax-highlighter';
import { oneDark } from 'react-syntax-highlighter/dist/esm/styles/prism';
import markup from 'react-syntax-highlighter/dist/esm/languages/prism/markup';
import javascript from 'react-syntax-highlighter/dist/esm/languages/prism/javascript';
import css from 'react-syntax-highlighter/dist/esm/languages/prism/css';
import { AlertTriangle, Check, CheckCircle2, Code2, Columns2, Copy, Download, Eye, Maximize2, Monitor, PanelRightOpen, Smartphone, Tablet, X } from 'lucide-react';
import { preparePreviewDocument } from '../services/previewDocument';

SyntaxHighlighter.registerLanguage('markup', markup);
SyntaxHighlighter.registerLanguage('javascript', javascript);
SyntaxHighlighter.registerLanguage('css', css);

const LANGUAGE_CONFIG = {
  html: { highlighter: 'markup', filename: 'index.html' },
  css: { highlighter: 'css', filename: 'styles.css' },
  js: { highlighter: 'javascript', filename: 'script.js' },
  javascript: { highlighter: 'javascript', filename: 'script.js' },
  svg: { highlighter: 'markup', filename: 'graphic.svg' }
};

function injectRuntimeVerifier(htmlDoc) {
  const verifierScript = `<script>(function(){window.addEventListener('error',function(e){try{window.parent.postMessage({zuloraSandboxError:String(e.message||'Runtime error')},'*');}catch(_){}});window.addEventListener('unhandledrejection',function(e){try{window.parent.postMessage({zuloraSandboxError:String((e.reason&&e.reason.message)||e.reason||'Unhandled rejection')},'*');}catch(_){}});window.addEventListener('load',function(){try{window.parent.postMessage({zuloraSandboxReady:true},'*');}catch(_){}});})();</script>`;
  if (/<\/body>/i.test(htmlDoc)) return htmlDoc.replace(/<\/body>/i, `${verifierScript}</body>`);
  return `${htmlDoc}${verifierScript}`;
}

function createPreview(code, language) {
  if (language === 'html' || language === 'svg') return injectRuntimeVerifier(preparePreviewDocument(code));
  if (language === 'css') {
    return injectRuntimeVerifier(preparePreviewDocument(`<!doctype html><html><head><style>body{margin:0;min-height:100vh;padding:2rem;box-sizing:border-box;font:15px system-ui;background:#0b1120;color:#e2e8f0}.preview-sample{max-width:520px;margin:2rem auto;padding:2rem;border:1px solid #ffffff22;border-radius:24px;background:#ffffff0d;backdrop-filter:blur(18px)}${code}</style></head><body><main class="preview-sample"><h1>Style preview</h1><p>This sample shows the CSS from the code block.</p><button>Example action</button></main></body></html>`));
  }
  const safeScript = code.replace(/<\/script/gi, '<\\/script');
  return injectRuntimeVerifier(preparePreviewDocument(`<!doctype html><html><head><style>body{margin:0;min-height:100vh;padding:2rem;box-sizing:border-box;font:15px system-ui;background:#0b1120;color:#e2e8f0}#app{max-width:720px;margin:auto;padding:2rem;border:1px solid #ffffff22;border-radius:24px;background:#ffffff0d}</style></head><body><main id="app"><h1>JavaScript preview</h1><p>Script output appears in this sandbox.</p></main><script>${safeScript}\n</script></body></html>`));
}

function CodeView({ code, language, maxHeightClass = 'max-h-[min(65vh,620px)]' }) {
  return (
    <div className={`${maxHeightClass} overflow-auto bg-[#0d1117]`}>
      <SyntaxHighlighter
        language={LANGUAGE_CONFIG[language]?.highlighter || 'markup'}
        style={oneDark}
        showLineNumbers
        wrapLongLines
        PreTag="div"
        customStyle={{ margin: 0, padding: '1rem 0', background: '#0d1117', fontSize: '0.8rem', lineHeight: '1.55' }}
        codeTagProps={{ style: { fontFamily: "'JetBrains Mono', monospace" } }}
        lineNumberStyle={{ minWidth: '3.25em', paddingRight: '1em', color: '#64748b', textAlign: 'right' }}
      >
        {code}
      </SyntaxHighlighter>
    </div>
  );
}

const VIEWPORT_WIDTHS = {
  desktop: 'w-full',
  tablet: 'w-[768px] max-w-full mx-auto shadow-2xl border-x border-slate-700/60',
  mobile: 'w-[390px] max-w-full mx-auto shadow-2xl border-x border-slate-700/60'
};

export default function CodeArtifactRunner({ code, language = 'html', defaultTab = 'preview', onOpenBuilder }) {
  const normalizedLanguage = String(language).toLowerCase();
  const [tab, setTab] = useState(defaultTab);
  const [viewport, setViewport] = useState('desktop');
  const [copied, setCopied] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [sandboxErrors, setSandboxErrors] = useState([]);
  const [sandboxVerified, setSandboxVerified] = useState(false);
  const inlineIframeRef = useRef(null);
  const fullscreenIframeRef = useRef(null);
  const srcDoc = useMemo(() => createPreview(code, normalizedLanguage), [code, normalizedLanguage]);
  const filename = LANGUAGE_CONFIG[normalizedLanguage]?.filename || 'artifact.html';

  useEffect(() => {
    setSandboxErrors([]);
    setSandboxVerified(false);
  }, [srcDoc]);

  useEffect(() => {
    const onMessage = event => {
      const fromOwnFrame = (inlineIframeRef.current && event.source === inlineIframeRef.current.contentWindow)
        || (fullscreenIframeRef.current && event.source === fullscreenIframeRef.current.contentWindow);
      if (!fromOwnFrame) return;
      if (event.data?.zuloraSandboxError) {
        setSandboxErrors(prev => prev.includes(event.data.zuloraSandboxError) ? prev : [...prev.slice(-4), String(event.data.zuloraSandboxError)]);
      } else if (event.data?.zuloraSandboxReady) {
        setSandboxVerified(true);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  useEffect(() => {
    if (!fullscreen) return;
    const onKeyDown = e => { if (e.key === 'Escape') setFullscreen(false); };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [fullscreen]);

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
    } catch {
      const field = document.createElement('textarea');
      field.value = code;
      field.setAttribute('readonly', '');
      field.style.position = 'fixed';
      field.style.opacity = '0';
      document.body.appendChild(field);
      field.select();
      try { setCopied(document.execCommand('copy')); }
      catch { setCopied(false); }
      field.remove();
    }
    window.setTimeout(() => setCopied(false), 1800);
  };

  const downloadCode = () => {
    const blob = new Blob([code], { type: normalizedLanguage === 'html' ? 'text/html' : normalizedLanguage === 'svg' ? 'image/svg+xml' : 'text/plain' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const preview = (expanded = false) => (
    <div className="w-full overflow-x-auto bg-[#0b1120]">
      <iframe
        ref={expanded ? fullscreenIframeRef : inlineIframeRef}
        title={`${normalizedLanguage.toUpperCase()} sandbox preview`}
        srcDoc={srcDoc}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        className={`block border-0 bg-[#0b1120] transition-all duration-200 ${VIEWPORT_WIDTHS[viewport] || 'w-full'} ${expanded ? 'h-full min-h-[70vh]' : 'h-[400px] sm:h-[480px]'}`}
      />
    </div>
  );

  const fullscreenOverlay = fullscreen && typeof document !== 'undefined'
    ? createPortal(
      <div role="dialog" aria-modal="true" aria-label="Fullscreen sandbox preview" className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-950/90 p-2 backdrop-blur-md sm:p-5" onClick={() => setFullscreen(false)}>
        <div className="flex h-[92dvh] w-full max-w-7xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-[#0b1120] shadow-2xl" onClick={e => e.stopPropagation()}>
          <div className="flex shrink-0 items-center justify-between border-b border-slate-800 px-4 py-3 text-sm font-semibold text-slate-200">
            <span>{filename} · Interactive Sandbox</span>
            <button type="button" onClick={() => setFullscreen(false)} aria-label="Close fullscreen preview" className="rounded-lg p-2 text-slate-400 transition-colors hover:bg-slate-800 hover:text-white"><X className="h-4 w-4" /></button>
          </div>
          <div className="min-h-0 flex-1 overflow-auto">{preview(true)}</div>
        </div>
      </div>,
      document.body
    )
    : null;

  return (
    <section className="my-4 overflow-hidden rounded-2xl border border-sky-200/70 bg-white/85 shadow-lg shadow-slate-900/5 backdrop-blur-xl dark:border-slate-700/70 dark:bg-slate-950/85">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 px-2.5 py-2 dark:border-slate-800 sm:px-3">
        <div className="flex items-center gap-1 rounded-xl bg-slate-100/80 p-1 dark:bg-slate-900">
          <button type="button" onClick={() => setTab('preview')} aria-pressed={tab === 'preview'} className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors ${tab === 'preview' ? 'bg-white text-sky-600 shadow-sm dark:bg-slate-800 dark:text-sky-400' : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'}`}>
            <Eye className="h-3.5 w-3.5" /> Sandbox
          </button>
          <button type="button" onClick={() => setTab('split')} aria-pressed={tab === 'split'} className={`hidden md:inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors ${tab === 'split' ? 'bg-white text-sky-600 shadow-sm dark:bg-slate-800 dark:text-sky-400' : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'}`}>
            <Columns2 className="h-3.5 w-3.5" /> Split
          </button>
          <button type="button" onClick={() => setTab('code')} aria-pressed={tab === 'code'} className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors ${tab === 'code' ? 'bg-white text-sky-600 shadow-sm dark:bg-slate-800 dark:text-sky-400' : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'}`}>
            <Code2 className="h-3.5 w-3.5" /> Code
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {tab !== 'code' && (
            <div className="hidden sm:flex items-center gap-0.5 rounded-lg bg-slate-100/80 p-0.5 mr-1 dark:bg-slate-900">
              <button type="button" onClick={() => setViewport('desktop')} title="Desktop width" className={`rounded-md p-1 transition ${viewport === 'desktop' ? 'bg-white text-sky-600 shadow-xs dark:bg-slate-800 dark:text-sky-400' : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'}`}>
                <Monitor className="h-3.5 w-3.5" />
              </button>
              <button type="button" onClick={() => setViewport('tablet')} title="Tablet width" className={`rounded-md p-1 transition ${viewport === 'tablet' ? 'bg-white text-sky-600 shadow-xs dark:bg-slate-800 dark:text-sky-400' : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'}`}>
                <Tablet className="h-3.5 w-3.5" />
              </button>
              <button type="button" onClick={() => setViewport('mobile')} title="Mobile width" className={`rounded-md p-1 transition ${viewport === 'mobile' ? 'bg-white text-sky-600 shadow-xs dark:bg-slate-800 dark:text-sky-400' : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'}`}>
                <Smartphone className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
          <button type="button" onClick={copyCode} className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-sky-600 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-sky-400">
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}{copied ? 'Copied' : 'Copy Code'}
          </button>
          <button type="button" onClick={downloadCode} className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-sky-600 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-sky-400">
            <Download className="h-3.5 w-3.5" /> Download File
          </button>
          <button type="button" onClick={() => setFullscreen(true)} disabled={tab === 'code'} className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-sky-600 disabled:cursor-not-allowed disabled:opacity-40 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-sky-400">
            <Maximize2 className="h-3.5 w-3.5" /> Fullscreen
          </button>
          {typeof onOpenBuilder === 'function' && (
            <button type="button" onClick={() => onOpenBuilder(code, normalizedLanguage)} className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500/15 px-2.5 py-1.5 text-xs font-semibold text-sky-600 transition-colors hover:bg-sky-500/25 dark:text-sky-300">
              <PanelRightOpen className="h-3.5 w-3.5" /> Builder
            </button>
          )}
        </div>
      </div>

      {tab === 'preview' && preview()}
      {tab === 'code' && <CodeView code={code} language={normalizedLanguage} />}
      {tab === 'split' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-800">
          <div className="min-w-0">{preview()}</div>
          <div className="min-w-0"><CodeView code={code} language={normalizedLanguage} maxHeightClass="h-[400px] sm:h-[480px]" /></div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 px-3 py-1.5 text-[10px] text-slate-400 dark:border-slate-800">
        <span>{filename}</span>
        {sandboxErrors.length > 0 ? (
          <span className="inline-flex items-center gap-1 font-medium text-amber-500" title={sandboxErrors.join(' | ')}>
            <AlertTriangle className="h-3 w-3" /> {sandboxErrors.length} runtime warning{sandboxErrors.length > 1 ? 's' : ''}
          </span>
        ) : sandboxVerified ? (
          <span className="inline-flex items-center gap-1 font-medium text-emerald-500">
            <CheckCircle2 className="h-3 w-3" /> Sandbox verified · 0 errors
          </span>
        ) : (
          <span>Interactive Sandbox</span>
        )}
      </div>

      {fullscreenOverlay}
    </section>
  );
}
