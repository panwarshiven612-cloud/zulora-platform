import React, { useMemo, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Code2,
  Copy,
  Download,
  ExternalLink,
  FolderArchive,
  Globe,
  Layers,
  Loader2,
  Maximize2,
  Minimize2,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  StopCircle,
  X
} from 'lucide-react';
import type { SwarmBlackboardState } from '../lib/ai/swarm/types';

/** Builds a pure-JS uncompressed (STORE method 0) ZIP Blob cleanly with CRC32 */
function createZipBlob(files: Array<{ name: string; content: string }>): Blob {
  const enc = new TextEncoder();
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf: Uint8Array) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i += 1) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };

  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = enc.encode(file.name);
    const dataBytes = enc.encode(file.content);
    const crc = crc32(dataBytes);

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    localParts.push(local, dataBytes);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    centralParts.push(central);

    offset += local.length + dataBytes.length;
  }

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);

  return new Blob([...localParts, ...centralParts, eocd] as BlobPart[], { type: 'application/zip' });
}

interface SwarmSandboxDrawerProps {
  state: SwarmBlackboardState | null;
  isOpen: boolean;
  onClose: () => void;
  onStopSwarm?: () => void;
  onResumeFromCheckpoint?: (state: SwarmBlackboardState) => void;
}

export default function SwarmSandboxDrawer({
  state,
  isOpen,
  onClose,
  onStopSwarm,
  onResumeFromCheckpoint
}: SwarmSandboxDrawerProps) {
  const [activeTab, setActiveTab] = useState<'feed' | 'code' | 'preview'>('feed');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [previewKey, setPreviewKey] = useState(0);
  const [copied, setCopied] = useState(false);

  const agents = useMemo(() => (Array.isArray(state?.agents) ? state.agents : []), [state?.agents]);
  const feed = useMemo(() => (Array.isArray(state?.feed) ? state.feed : []), [state?.feed]);
  const searches = useMemo(() => (Array.isArray(state?.searches) ? state.searches : []), [state?.searches]);
  const qaChecks = useMemo(() => (Array.isArray(state?.qaChecks) ? state.qaChecks : []), [state?.qaChecks]);

  const doneCount = agents.filter(a => a.status === 'done').length;
  const totalAgents = agents.length || 1;
  const progressPct = Math.round((doneCount / totalAgents) * 100);
  const hasPreviewableHtml = Boolean(state?.artifactCode && /<html|<body|<canvas|<div|<!doctype/i.test(state.artifactCode));
  const canResume = Boolean((state?.status === 'stopped' || state?.status === 'error') && state?.checkpoint && onResumeFromCheckpoint);

  if (!isOpen || !state) return null;

  const copyCode = async () => {
    if (!state.artifactCode) return;
    try {
      await navigator.clipboard.writeText(state.artifactCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch { /* ignore */ }
  };

  const downloadHtml = () => {
    if (!state.artifactCode) return;
    const blob = new Blob([state.artifactCode], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `zulora-swarm-${state.domain || 'build'}.html`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const downloadZip = () => {
    if (!state.artifactCode) return;
    const zipBlob = createZipBlob([
      { name: 'index.html', content: state.artifactCode },
      { name: 'ARCHITECTURE.md', content: state.architectureMarkdown || `# Zulora Swarm Build\n\nPrompt: ${state.prompt}` },
      {
        name: 'README.md',
        content: `# Zulora Autonomous Swarm Build\n\n- Domain: ${state.domain}\n- Agents: ${state.squadSize}\n- Tokens Used: ${state.tokenUsage?.totalTokens || 0}\n\nOpen \`index.html\` in any modern browser to run immediately.`
      }
    ]);
    const url = URL.createObjectURL(zipBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `zulora-swarm-${state.domain || 'bundle'}.zip`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <aside
      aria-label="Zulora Swarm Live Sandbox"
      className={`${
        isFullscreen
          ? 'fixed inset-0 z-[120]'
          : 'fixed inset-0 z-50 lg:static lg:z-auto lg:w-[54%] xl:w-[56%] lg:shrink-0'
      } flex flex-col border-l border-sky-200/80 bg-[#f8fafc]/95 text-slate-900 shadow-2xl backdrop-blur-2xl dark:border-slate-800 dark:bg-[#080d1a]/98 dark:text-slate-100`}
    >
      {/* Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-sky-100 bg-white/85 px-4 py-3 dark:border-slate-800 dark:bg-slate-900/90">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-sky-500 to-indigo-600 text-white shadow-sm">
            <Layers className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="truncate text-xs font-extrabold tracking-tight text-slate-900 dark:text-white">
                Zulora Swarm Sandbox
              </span>
              <span className="rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10px] font-bold text-sky-700 dark:border-sky-800 dark:bg-sky-950/60 dark:text-sky-300">
                {state.squadSize} Agents · {String(state.tier || 'free').toUpperCase()}
              </span>
              {state.status === 'running' && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                  <Loader2 className="h-2.5 w-2.5 animate-spin" />
                  Live
                </span>
              )}
            </div>
            <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
              {doneCount}/{totalAgents} specialists complete · {(state.tokenUsage?.totalTokens || 0).toLocaleString()} tokens
              {state.elapsedMs ? ` · ${(state.elapsedMs / 1000).toFixed(1)}s` : ''}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {state.status === 'running' && onStopSwarm && (
            <button
              type="button"
              onClick={onStopSwarm}
              className="inline-flex items-center gap-1 rounded-xl border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-[11px] font-bold text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-300"
            >
              <StopCircle className="h-3.5 w-3.5" />
              Stop Swarm
            </button>
          )}
          {canResume && (
            <button
              type="button"
              onClick={() => onResumeFromCheckpoint?.(state)}
              className="inline-flex items-center gap-1 rounded-xl bg-gradient-to-r from-sky-500 to-indigo-600 px-3 py-1.5 text-[11px] font-bold text-white shadow-sm hover:brightness-110"
            >
              <Play className="h-3 w-3" />
              Resume From Checkpoint
            </button>
          )}
          <button
            type="button"
            onClick={() => setIsFullscreen(v => !v)}
            className="rounded-xl border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
            title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen Sandbox'}
          >
            {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
            title="Close Sandbox"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Tabs + Quick Export */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/70 bg-slate-50/80 px-4 py-2 dark:border-slate-800 dark:bg-slate-900/60">
        <div className="flex items-center gap-1">
          {[
            { id: 'feed', label: 'Agent Pipeline', icon: Activity },
            { id: 'code', label: 'Code & Spec', icon: Code2 },
            { id: 'preview', label: 'Live Preview', icon: Play }
          ].map(tab => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id as any)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                  active
                    ? 'bg-sky-600 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {state.artifactCode && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={copyCode}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              {copied ? <CheckCircle2 className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
            <button
              type="button"
              onClick={downloadHtml}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              title="Download standalone HTML"
            >
              <Download className="h-3 w-3" />
              .html
            </button>
            <button
              type="button"
              onClick={downloadZip}
              className="inline-flex items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1 text-[11px] font-bold text-sky-700 hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/50 dark:text-sky-300"
              title="Download ZIP bundle (index.html + ARCHITECTURE.md + README.md)"
            >
              <FolderArchive className="h-3 w-3" />
              .zip
            </button>
          </div>
        )}
      </div>

      {/* Body Area */}
      <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
        {/* TAB 1: LIVE AGENT PIPELINE & BLACKBOARD */}
        {activeTab === 'feed' && (
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {/* Progress Bar */}
            <div className="rounded-2xl border border-sky-200/70 bg-white/90 p-3.5 dark:border-slate-800 dark:bg-slate-900/80">
              <div className="flex items-center justify-between text-xs font-bold">
                <span className="flex items-center gap-1.5 text-slate-800 dark:text-white">
                  <Sparkles className="h-3.5 w-3.5 text-sky-500" />
                  Swarm Blackboard Progress
                </span>
                <span className="text-sky-600 dark:text-sky-400">{progressPct}%</span>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-sky-500 to-indigo-600 transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>

            {canResume && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-300/80 bg-amber-50/90 px-4 py-3 text-xs dark:border-amber-800/60 dark:bg-amber-950/35">
                <div>
                  <div className="font-bold text-amber-900 dark:text-amber-200">
                    Checkpoint Saved ({state.checkpoint?.step || 'paused'} · {(state.checkpoint?.artifactCode?.length || 0).toLocaleString()} code chars preserved)
                  </div>
                  <div className="text-[11px] text-amber-700 dark:text-amber-300">
                    Resume directly from where execution paused without repeating completed agent steps.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onResumeFromCheckpoint?.(state)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3.5 py-2 text-[11px] font-bold text-white shadow-xs hover:bg-sky-500"
                >
                  <Play className="h-3.5 w-3.5" />
                  Resume From Checkpoint
                </button>
              </div>
            )}

            {state.errorMessage && (
              <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
                {state.errorMessage}
              </div>
            )}

            {/* Agent Squad Grid */}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {agents.map(agent => {
                const isRunning = agent.status === 'running' || agent.status === 'retrying';
                const isDone = agent.status === 'done';
                return (
                  <div
                    key={agent.id}
                    className={`rounded-xl border p-2.5 text-xs transition ${
                      isRunning
                        ? 'border-sky-400 bg-sky-50/90 shadow-xs dark:border-sky-700 dark:bg-sky-950/40'
                        : isDone
                          ? 'border-emerald-200 bg-emerald-50/50 dark:border-emerald-900/50 dark:bg-emerald-950/20'
                          : 'border-slate-200/80 bg-white/75 dark:border-slate-800 dark:bg-slate-900/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-bold text-slate-900 dark:text-white">{agent.name}</span>
                      {isRunning ? (
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-sky-500" />
                      ) : isDone ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                      ) : (
                        <span className="text-[10px] font-semibold uppercase text-slate-400">Queued</span>
                      )}
                    </div>
                    <div className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                      {agent.note || agent.role}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Live Search Sources */}
            {searches.length > 0 && (
              <div className="rounded-2xl border border-sky-200/80 bg-white/90 p-3.5 dark:border-slate-800 dark:bg-slate-900/80">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
                  <Globe className="h-3.5 w-3.5 text-sky-500" />
                  Live Web Grounding ({searches.reduce((s, q) => s + q.resultsCount, 0)} sources)
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {searches.flatMap(s => s.sources || []).slice(0, 6).map((src, i) => (
                    <a
                      key={i}
                      href={src.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex max-w-[240px] items-center gap-1 truncate rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-sky-700 hover:bg-sky-50 dark:border-slate-700 dark:bg-slate-800 dark:text-sky-300"
                    >
                      <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                      <span className="truncate">{src.title || src.url}</span>
                    </a>
                  ))}
                </div>
              </div>
            )}

            {/* QA Checks */}
            {qaChecks.length > 0 && (
              <div className="rounded-2xl border border-emerald-200/80 bg-white/90 p-3.5 dark:border-emerald-900/50 dark:bg-slate-900/80">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
                  <ShieldCheck className="h-4 w-4 text-emerald-500" />
                  Autonomous QA &amp; Critic Checks
                </div>
                <div className="mt-2 space-y-1.5">
                  {qaChecks.map((qc, idx) => (
                    <div key={idx} className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="text-slate-700 dark:text-slate-300">{qc.check}</span>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        qc.status === 'FAILED'
                          ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                          : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                      }`}>
                        {qc.status}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Blackboard Shared Activity Feed */}
            <div className="space-y-2.5">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Shared Blackboard Feed ({feed.length})
              </div>
              {feed.map(item => (
                <div
                  key={item.id}
                  className="rounded-2xl border border-slate-200/80 bg-white/90 p-3.5 text-xs shadow-xs dark:border-slate-800 dark:bg-slate-900/80"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-sky-700 dark:text-sky-300">{item.agentName}</span>
                    <span className="text-[10px] font-mono text-slate-400">{item.section}</span>
                  </div>
                  <div className="mt-1 font-semibold text-slate-900 dark:text-white">{item.title}</div>
                  <pre className="mt-1.5 max-h-48 overflow-y-auto whitespace-pre-wrap font-sans text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
                    {item.content}
                  </pre>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 2: LIVE CODE & ARCHITECTURE */}
        {activeTab === 'code' && (
          <div className="flex-1 overflow-y-auto bg-slate-950 p-4 text-slate-100 space-y-4">
            {state.architectureMarkdown && (
              <details open={!state.artifactCode} className="rounded-2xl border border-slate-800 bg-slate-900/90 p-3.5 text-xs">
                <summary className="cursor-pointer font-bold text-sky-300">
                  Swarm Architecture &amp; Engineering Blueprint
                </summary>
                <pre className="mt-2 whitespace-pre-wrap font-sans leading-relaxed text-slate-300">
                  {state.architectureMarkdown}
                </pre>
              </details>
            )}
            <div className="rounded-2xl border border-slate-800 bg-slate-900 overflow-hidden">
              <div className="flex items-center justify-between border-b border-slate-800 px-3.5 py-2 text-[11px] text-slate-400">
                <span className="font-mono text-sky-300">index.html</span>
                <span>{state.artifactCode ? `${state.artifactCode.split('\n').length} lines · ${state.artifactCode.length.toLocaleString()} chars` : 'Streaming from Swarm engineers...'}</span>
              </div>
              <pre className="max-h-[65vh] overflow-auto p-3.5 font-mono text-[11px] leading-relaxed text-emerald-100">
                <code>{state.artifactCode || 'Waiting for Core Frontend Engineer to begin synthesis...'}</code>
              </pre>
            </div>
          </div>
        )}

        {/* TAB 3: LIVE INTERACTIVE PREVIEW */}
        {activeTab === 'preview' && (
          <div className="flex-1 flex flex-col min-h-0 bg-white dark:bg-slate-950">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-3.5 py-2 text-xs">
              <span className="font-semibold text-slate-600 dark:text-slate-300">
                {hasPreviewableHtml ? 'Interactive Runtime Sandbox' : 'Waiting for complete HTML output...'}
              </span>
              <button
                type="button"
                onClick={() => setPreviewKey(k => k + 1)}
                disabled={!hasPreviewableHtml}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-45 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <RefreshCw className="h-3 w-3" />
                Reload
              </button>
            </div>
            {hasPreviewableHtml ? (
              <iframe
                key={previewKey}
                title="Zulora Swarm Live Preview"
                srcDoc={state.artifactCode}
                sandbox="allow-scripts allow-pointer-lock allow-forms allow-modals"
                className="flex-1 w-full border-0 bg-white"
              />
            ) : (
              <div className="flex-1 grid place-items-center p-8 text-center text-xs text-slate-500">
                <div>
                  <Loader2 className="mx-auto h-7 w-7 animate-spin text-sky-500" />
                  <p className="mt-2 font-semibold text-slate-700 dark:text-slate-300">
                    The Swarm squad is actively engineering and verifying your build...
                  </p>
                  <p className="mt-1 text-[11px] text-slate-400">
                    Switch to Agent Pipeline or Code &amp; Spec to watch agents collaborate live.
                  </p>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
