import React, { useState } from 'react';
import {
  Activity,
  Bell,
  BookOpen,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  Globe,
  Layers,
  Lock,
  RefreshCw,
  Send,
  ShieldCheck,
  Terminal,
  Zap,
  AlertTriangle
} from 'lucide-react';
import { ZULORA_API_MODELS, ZULORA_PUBLIC_GATEWAY_URL, ZuloraPublicModelId } from '../../lib/api-keys/gateway';

export interface GatewayLogItem {
  id: string;
  timestamp: number;
  endpoint: string;
  status: number;
  latencyMs: number;
  model: string;
  inputTokens: number;
  outputTokens: number;
  errorMessage?: string;
}

export interface WebhookConfig {
  webhookUrl: string;
  quotaAlertEnabled: boolean;
  quotaThresholdPercent: number;
  failureAlertEnabled: boolean;
  revocationAlertEnabled: boolean;
  spikeAlertEnabled: boolean;
  spikeThresholdPerHour: number;
  updatedAt?: number | null;
}

export interface BillingHistoryItem {
  id: string;
  date: number;
  plan: string;
  amount: string;
  reference: string;
  status: string;
}

function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch { /* ignored */ }
  };
  return (
    <button
      type="button"
      onClick={copy}
      className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900/90 px-2.5 py-1 text-[11px] font-semibold text-slate-300 hover:bg-slate-800 transition"
    >
      {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
      {copied ? 'Copied' : label}
    </button>
  );
}

/* ============================================================
   1. API LOGS PANEL (Zero Raw Secrets Ever Stored/Displayed)
   ============================================================ */
export function ApiLogsPanel({
  logs,
  onRefresh,
  refreshing
}: {
  logs: GatewayLogItem[];
  onRefresh: () => void;
  refreshing: boolean;
}) {
  const [filter, setFilter] = useState<'all' | 'ok' | 'err'>('all');
  const filtered = logs.filter(l =>
    filter === 'ok' ? l.status >= 200 && l.status < 300 : filter === 'err' ? l.status >= 400 : true
  );

  return (
    <div className="space-y-4 rounded-3xl border border-slate-200/80 bg-white/90 p-5 shadow-sm backdrop-blur-xl dark:border-slate-800 dark:bg-slate-900/80">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-white">
            <Activity className="h-4 w-4 text-sky-500" />
            API Request Logs
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Real-time gateway telemetry with timestamp, endpoint, status, latency, and In/Out token breakdown.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-[11px] font-bold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
            <Lock className="h-3 w-3" />
            Secret-Safe: Raw API keys never logged
          </div>
          {(['all', 'ok', 'err'] as const).map(f => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className={`rounded-xl px-2.5 py-1 text-xs font-semibold transition ${
                filter === f
                  ? 'bg-sky-500 text-white'
                  : 'border border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              {f === 'all' ? 'All' : f === 'ok' ? '200 OK' : 'Errors'}
            </button>
          ))}
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-slate-200/80 dark:border-slate-800">
        <table className="w-full min-w-[680px] text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50/90 text-[10px] font-bold uppercase tracking-wide text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
              <th className="px-3.5 py-2.5">Timestamp</th>
              <th className="px-3.5 py-2.5">Endpoint</th>
              <th className="px-3.5 py-2.5">Model</th>
              <th className="px-3.5 py-2.5">Status</th>
              <th className="px-3.5 py-2.5">Latency</th>
              <th className="px-3.5 py-2.5">Tokens (In / Out)</th>
              <th className="px-3.5 py-2.5">Details / Error</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/80">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  No API gateway requests recorded yet matching this filter.
                </td>
              </tr>
            ) : (
              filtered.map(log => (
                <tr key={log.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                  <td className="px-3.5 py-2.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    {log.timestamp ? new Date(log.timestamp).toLocaleString() : '—'}
                  </td>
                  <td className="px-3.5 py-2.5 font-mono text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                    {log.endpoint}
                  </td>
                  <td className="px-3.5 py-2.5 font-mono text-[11px] text-sky-600 dark:text-sky-400">
                    {log.model}
                  </td>
                  <td className="px-3.5 py-2.5">
                    <span
                      className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        log.status >= 200 && log.status < 300
                          ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300'
                          : log.status >= 400 && log.status < 500
                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300'
                            : 'bg-rose-100 text-rose-700 dark:bg-rose-900/50 dark:text-rose-300'
                      }`}
                    >
                      {log.status}
                    </span>
                  </td>
                  <td className="px-3.5 py-2.5 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                    {log.latencyMs > 0 ? `${log.latencyMs} ms` : '—'}
                  </td>
                  <td className="px-3.5 py-2.5 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                    {log.inputTokens.toLocaleString()} / {log.outputTokens.toLocaleString()}
                  </td>
                  <td className="max-w-xs truncate px-3.5 py-2.5 text-[11px] text-rose-600 dark:text-rose-400">
                    {log.errorMessage || <span className="text-slate-400">OK</span>}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ============================================================
   2. API DOCUMENTATION PANEL
   ============================================================ */
export function ApiDocsPanel({
  selectedModel,
  apiKeyHint
}: {
  selectedModel: ZuloraPublicModelId;
  apiKeyHint: string;
}) {
  const [lang, setLang] = useState<'curl' | 'js' | 'python'>('curl');
  const keyPlaceholder = apiKeyHint || 'zl_live_YOUR_API_KEY';

  const curlCode = `curl -X POST "${ZULORA_PUBLIC_GATEWAY_URL}" \\
  -H "Authorization: Bearer ${keyPlaceholder}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${selectedModel}",
    "messages": [
      { "role": "system", "content": "You are Zulora AI." },
      { "role": "user", "content": "Explain quantum tunneling clearly." }
    ],
    "stream": false
  }'`;

  const jsCode = `const response = await fetch("${ZULORA_PUBLIC_GATEWAY_URL}", {
  method: "POST",
  headers: {
    "x-api-key": "${keyPlaceholder}",
    "Content-Type": "application/json"
  },
  body: JSON.stringify({
    model: "${selectedModel}",
    messages: [{ role: "user", content: "Build a clean REST rate limiter in TypeScript." }],
    stream: false
  })
});

const data = await response.json();
console.log(data.choices[0].message.content, data.usage);`;

  const pythonCode = `import requests

resp = requests.post(
    "${ZULORA_PUBLIC_GATEWAY_URL}",
    headers={
        "Authorization": "Bearer ${keyPlaceholder}",
        "Content-Type": "application/json",
    },
    json={
        "model": "${selectedModel}",
        "messages": [{"role": "user", "content": "Summarize key clean energy trends."}],
    },
    timeout=60,
)
resp.raise_for_status()
data = resp.json()
print(data["choices"][0]["message"]["content"])`;

  const codeMap = { curl: curlCode, js: jsCode, python: pythonCode };

  return (
    <div className="space-y-5 rounded-3xl border border-slate-200/80 bg-white/90 p-5 shadow-sm backdrop-blur-xl dark:border-slate-800 dark:bg-slate-900/80">
      <div>
        <h2 className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-white">
          <BookOpen className="h-4 w-4 text-sky-500" />
          Zulora Public API Documentation
        </h2>
        <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
          Drop-in OpenAI-compatible REST gateway supporting both standard JSON and <code className="rounded bg-slate-100 px-1 py-0.5 font-mono dark:bg-slate-800">stream: true</code> SSE responses.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/50 space-y-2">
          <div className="text-xs font-bold uppercase tracking-wide text-sky-600 dark:text-sky-400">
            1. Authentication Headers
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300">
            Pass your single <span className="font-semibold text-emerald-600 dark:text-emerald-400">ACTIVE</span> key using either standard header:
          </p>
          <div className="space-y-1.5 font-mono text-[11px]">
            <div className="rounded-xl bg-slate-900 px-3 py-2 text-sky-200">
              Authorization: Bearer zl_live_...
            </div>
            <div className="rounded-xl bg-slate-900 px-3 py-2 text-sky-200">
              x-api-key: zl_live_...
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/50 space-y-2">
          <div className="text-xs font-bold uppercase tracking-wide text-sky-600 dark:text-sky-400">
            2. Endpoint Reference
          </div>
          <div className="space-y-2 text-xs">
            <div className="rounded-xl border border-slate-200 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-900">
              <div className="font-mono font-bold text-slate-900 dark:text-white">
                POST /api/v1/chat/completions
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500">
                Execute multi-turn chat, coding, reasoning, or Pro live web search completions.
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-900">
              <div className="font-mono font-bold text-slate-900 dark:text-white">
                GET /api/v1/models
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500">
                Discover available Zulora model IDs, tiers, and capabilities.
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-800 bg-slate-950 p-4 text-slate-100">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            {[
              { id: 'curl', label: 'cURL' },
              { id: 'js', label: 'JavaScript (Fetch)' },
              { id: 'python', label: 'Python' }
            ].map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setLang(tab.id as any)}
                className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                  lang === tab.id ? 'bg-sky-500 text-white' : 'bg-slate-900 text-slate-400 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <CopyButton text={codeMap[lang]} />
        </div>
        <pre className="mt-3 overflow-x-auto font-mono text-xs leading-relaxed text-sky-100">
          <code>{codeMap[lang]}</code>
        </pre>
      </div>
    </div>
  );
}

/* ============================================================
   3. PLAN & BILLING PANEL
   ============================================================ */
export function PlanBillingPanel({
  planIsPro,
  usage,
  billingHistory,
  onUpgrade
}: {
  planIsPro: boolean;
  usage: any;
  billingHistory: BillingHistoryItem[];
  onUpgrade: () => void;
}) {
  const inputToday = Number(usage?.inputTokens || 0);
  const outputToday = Number(usage?.outputTokens || 0);
  const requestsToday = Number(usage?.requests || 0);
  const searchesToday = Number(usage?.searches || 0);

  return (
    <div className="space-y-5 rounded-3xl border border-slate-200/80 bg-white/90 p-5 shadow-sm backdrop-blur-xl dark:border-slate-800 dark:bg-slate-900/80">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-white">
            <CreditCard className="h-4 w-4 text-sky-500" />
            Plan, Quotas & Billing
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Track live API quotas, Free vs Pro limits, and subscription invoices.
          </p>
        </div>
        {!planIsPro && (
          <button
            type="button"
            onClick={onUpgrade}
            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-sky-500 to-indigo-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:brightness-110"
          >
            <Zap className="h-3.5 w-3.5" />
            Upgrade to Zulora Pro
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-sky-200/80 bg-sky-50/50 p-4 dark:border-sky-900/50 dark:bg-sky-950/20">
          <div className="text-[11px] font-bold uppercase text-sky-700 dark:text-sky-400">Current Tier</div>
          <div className="mt-1 text-lg font-extrabold text-slate-900 dark:text-white">
            {planIsPro ? 'Zulora Pro Developer' : 'Free Developer Tier'}
          </div>
          <div className="mt-1 text-xs text-slate-600 dark:text-slate-300">
            {planIsPro ? 'Up to 5 keys · Flagship 4 Hydrogen & 3.8 Flash unlocked' : 'Up to 3 keys · 1 Active at a time'}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200/80 bg-white p-4 dark:border-slate-800 dark:bg-slate-950/50">
          <div className="text-[11px] font-bold uppercase text-slate-500">Requests & Searches Today</div>
          <div className="mt-1 text-lg font-extrabold text-slate-900 dark:text-white">
            {requestsToday.toLocaleString()} reqs
          </div>
          <div className="mt-1 text-xs text-slate-600 dark:text-slate-400">
            Web Searches used: {searchesToday} / {planIsPro ? '50 per model' : '0 (Pro)'}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200/80 bg-white p-4 dark:border-slate-800 dark:bg-slate-950/50">
          <div className="text-[11px] font-bold uppercase text-slate-500">Tokens Consumed Today</div>
          <div className="mt-1 text-lg font-extrabold text-slate-900 dark:text-white">
            {(inputToday + outputToday).toLocaleString()}
          </div>
          <div className="mt-1 text-xs text-slate-600 dark:text-slate-400">
            In: {inputToday.toLocaleString()} · Out: {outputToday.toLocaleString()}
          </div>
        </div>
      </div>

      <div>
        <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          Billing & Upgrade History
        </h3>
        <div className="mt-2 overflow-x-auto rounded-2xl border border-slate-200/80 dark:border-slate-800">
          <table className="w-full min-w-[500px] text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[10px] font-bold uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-950/50">
                <th className="px-3.5 py-2.5">Date</th>
                <th className="px-3.5 py-2.5">Plan</th>
                <th className="px-3.5 py-2.5">Amount</th>
                <th className="px-3.5 py-2.5">Reference</th>
                <th className="px-3.5 py-2.5">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/80">
              {billingHistory.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                    No billing transactions recorded yet on this account.
                  </td>
                </tr>
              ) : (
                billingHistory.map(item => (
                  <tr key={item.id}>
                    <td className="px-3.5 py-2.5">{item.date ? new Date(item.date).toLocaleDateString() : '—'}</td>
                    <td className="px-3.5 py-2.5 font-semibold">{item.plan}</td>
                    <td className="px-3.5 py-2.5">{item.amount}</td>
                    <td className="px-3.5 py-2.5 font-mono text-[11px]">{item.reference}</td>
                    <td className="px-3.5 py-2.5">
                      <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold uppercase text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">
                        {item.status}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/* ============================================================
   4. MODEL & ENDPOINT SELECTION PANEL
   ============================================================ */
export function ModelsEndpointsPanel({
  planIsPro,
  selectedModel,
  onSelectModel
}: {
  planIsPro: boolean;
  selectedModel: ZuloraPublicModelId;
  onSelectModel: (model: ZuloraPublicModelId) => void;
}) {
  const endpoints = [
    { method: 'POST', path: 'https://zulora.in/api/v1/chat/completions', desc: 'OpenAI-compatible chat & streaming SSE completions' },
    { method: 'GET', path: 'https://zulora.in/api/v1/models', desc: 'List available Zulora model aliases & tier capabilities' }
  ];
  const models = Object.values(ZULORA_API_MODELS);

  return (
    <div className="space-y-5 rounded-3xl border border-slate-200/80 bg-white/90 p-5 shadow-sm backdrop-blur-xl dark:border-slate-800 dark:bg-slate-900/80">
      <div>
        <h2 className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-white">
          <Layers className="h-4 w-4 text-sky-500" />
          Model & Endpoint Catalog
        </h2>
        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
          Active API endpoints, supported capabilities, rate caps, and one-click model selection.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {endpoints.map(ep => (
          <div key={ep.path} className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-950/50">
            <div className="flex items-center justify-between gap-2">
              <span className="rounded-md bg-sky-500 px-2 py-0.5 text-[10px] font-bold text-white">{ep.method}</span>
              <CopyButton text={ep.path} label="Copy URL" />
            </div>
            <div className="mt-2 truncate font-mono text-xs font-bold text-slate-900 dark:text-sky-300">
              {ep.path}
            </div>
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">{ep.desc}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {models.map(cfg => {
          const isSelected = selectedModel === cfg.id;
          const locked = cfg.tier === 'pro' && !planIsPro;
          return (
            <div
              key={cfg.id}
              className={`rounded-2xl border p-4 transition ${
                isSelected
                  ? 'border-sky-500 bg-sky-50/70 dark:border-sky-500 dark:bg-sky-950/30'
                  : 'border-slate-200/80 bg-white dark:border-slate-800 dark:bg-slate-950/40'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs font-bold text-sky-700 dark:text-sky-300">{cfg.id}</span>
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                  cfg.tier === 'pro'
                    ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300'
                    : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300'
                }`}>
                  {cfg.tier === 'pro' ? 'Pro' : 'Free + Pro'}
                </span>
              </div>
              <div className="mt-1 text-sm font-bold text-slate-900 dark:text-white">{cfg.displayName}</div>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">{cfg.description}</p>
              <div className="mt-3 flex flex-wrap gap-1.5 text-[10px] font-semibold">
                <span className="rounded-lg bg-slate-100 px-2 py-0.5 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                  {cfg.rpmLimit} RPM
                </span>
                <span className="rounded-lg bg-slate-100 px-2 py-0.5 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                  SSE Streaming
                </span>
                {cfg.supportsWebSearch && (
                  <span className="rounded-lg bg-sky-100 px-2 py-0.5 text-sky-700 dark:bg-sky-900/40 dark:text-sky-300">
                    {cfg.dailySearchLimit} Live Searches/day
                  </span>
                )}
              </div>
              <div className="mt-3 flex items-center justify-between border-t border-slate-200/60 pt-2.5 dark:border-slate-800">
                <span className="text-[11px] text-slate-500">
                  {locked ? 'Requires Pro upgrade' : 'Available on active key'}
                </span>
                <button
                  type="button"
                  onClick={() => onSelectModel(cfg.id)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
                    isSelected
                      ? 'bg-sky-500 text-white'
                      : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                  }`}
                >
                  {isSelected ? 'Selected' : 'Use in Examples'}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ============================================================
   5. WEBHOOKS & ALERTS PANEL
   ============================================================ */
export function WebhooksAlertsPanel({
  initialConfig,
  onSave,
  onTest
}: {
  initialConfig: WebhookConfig;
  onSave: (cfg: WebhookConfig) => Promise<void>;
  onTest: () => Promise<void>;
}) {
  const [cfg, setCfg] = useState<WebhookConfig>(initialConfig);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setNotice(null);
    setErr(null);
    try {
      await onSave(cfg);
      setNotice('Webhook & alert thresholds saved.');
    } catch (e: any) {
      setErr(e?.message || 'Could not save webhook settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setNotice(null);
    setErr(null);
    try {
      await onTest();
      setNotice('Test webhook alert dispatched.');
    } catch (e: any) {
      setErr(e?.message || 'Test alert failed.');
    } finally {
      setTesting(false);
    }
  };

  return (
    <form
      onSubmit={handleSave}
      className="space-y-4 rounded-3xl border border-slate-200/80 bg-white/90 p-5 shadow-sm backdrop-blur-xl dark:border-slate-800 dark:bg-slate-900/80"
    >
      <div>
        <h2 className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-white">
          <Bell className="h-4 w-4 text-sky-500" />
          Webhooks & Operational Alerts
        </h2>
        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
          Receive automated HTTPS JSON alerts when quotas hit limits, error spikes occur, or API keys are revoked. Zero raw secrets are included in webhook payloads.
        </p>
      </div>

      <div>
        <label className="text-xs font-bold text-slate-700 dark:text-slate-200">
          HTTPS Webhook Endpoint URL
        </label>
        <input
          type="url"
          value={cfg.webhookUrl}
          onChange={e => setCfg(prev => ({ ...prev, webhookUrl: e.target.value }))}
          placeholder="https://api.yourapp.com/webhooks/zulora"
          className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-mono text-slate-800 outline-none focus:border-sky-400 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
        />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="flex items-start gap-2.5 rounded-2xl border border-slate-200/80 bg-slate-50/70 p-3.5 text-xs dark:border-slate-800 dark:bg-slate-950/50">
          <input
            type="checkbox"
            checked={cfg.quotaAlertEnabled}
            onChange={e => setCfg(prev => ({ ...prev, quotaAlertEnabled: e.target.checked }))}
            className="mt-0.5 rounded border-slate-300 text-sky-500"
          />
          <div className="space-y-1">
            <div className="font-bold text-slate-900 dark:text-white">Quota Limit Warnings</div>
            <p className="text-[11px] text-slate-500">Alert at {cfg.quotaThresholdPercent}% and 100% daily cap.</p>
          </div>
        </label>

        <label className="flex items-start gap-2.5 rounded-2xl border border-slate-200/80 bg-slate-50/70 p-3.5 text-xs dark:border-slate-800 dark:bg-slate-950/50">
          <input
            type="checkbox"
            checked={cfg.failureAlertEnabled}
            onChange={e => setCfg(prev => ({ ...prev, failureAlertEnabled: e.target.checked }))}
            className="mt-0.5 rounded border-slate-300 text-sky-500"
          />
          <div className="space-y-1">
            <div className="font-bold text-slate-900 dark:text-white">Failed Requests / 5xx Errors</div>
            <p className="text-[11px] text-slate-500">Alert immediately on gateway stream/upstream failures.</p>
          </div>
        </label>

        <label className="flex items-start gap-2.5 rounded-2xl border border-slate-200/80 bg-slate-50/70 p-3.5 text-xs dark:border-slate-800 dark:bg-slate-950/50">
          <input
            type="checkbox"
            checked={cfg.revocationAlertEnabled}
            onChange={e => setCfg(prev => ({ ...prev, revocationAlertEnabled: e.target.checked }))}
            className="mt-0.5 rounded border-slate-300 text-sky-500"
          />
          <div className="space-y-1">
            <div className="font-bold text-slate-900 dark:text-white">Key Stopped / Revoked Events</div>
            <p className="text-[11px] text-slate-500">Notify security channels when any active key stops or suspends.</p>
          </div>
        </label>

        <label className="flex items-start gap-2.5 rounded-2xl border border-slate-200/80 bg-slate-50/70 p-3.5 text-xs dark:border-slate-800 dark:bg-slate-950/50">
          <input
            type="checkbox"
            checked={cfg.spikeAlertEnabled}
            onChange={e => setCfg(prev => ({ ...prev, spikeAlertEnabled: e.target.checked }))}
            className="mt-0.5 rounded border-slate-300 text-sky-500"
          />
          <div className="space-y-1">
            <div className="font-bold text-slate-900 dark:text-white">Unusual Usage Spike</div>
            <p className="text-[11px] text-slate-500">Trigger above {cfg.spikeThresholdPerHour} requests/hour.</p>
          </div>
        </label>
      </div>

      {notice && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
          <CheckCircle2 className="h-4 w-4" />
          {notice}
        </div>
      )}
      {err && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300">
          <AlertTriangle className="h-4 w-4" />
          {err}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-sky-500 to-indigo-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:brightness-110 disabled:opacity-60"
        >
          <ShieldCheck className="h-3.5 w-3.5" />
          {saving ? 'Saving...' : 'Save Alert Rules'}
        </button>
        <button
          type="button"
          disabled={testing || !cfg.webhookUrl}
          onClick={handleTest}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
        >
          <Send className="h-3.5 w-3.5" />
          {testing ? 'Sending...' : 'Send Test Webhook'}
        </button>
      </div>
    </form>
  );
}
