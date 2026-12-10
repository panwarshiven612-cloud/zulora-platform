import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  BookOpen,
  Check,
  Code2,
  Copy,
  CreditCard,
  Globe,
  KeyRound,
  Layers,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Terminal,
  Trash2,
  Zap
} from 'lucide-react';
import {
  ApiDocsPanel,
  ApiLogsPanel,
  BillingHistoryItem,
  GatewayLogItem,
  ModelsEndpointsPanel,
  PlanBillingPanel,
  WebhookConfig,
  WebhooksAlertsPanel
} from './developer/DeveloperConsoleTabs';
import { useAuth } from '../context/AuthContext';
import {
  ApiKeyListResponse,
  ZULORA_API_MODELS,
  ZULORA_PUBLIC_GATEWAY_URL,
  ZuloraPublicModelId
} from '../lib/api-keys/gateway';

const MODEL_IDS: ZuloraPublicModelId[] = [
  'zulora-3.5-flash-lite',
  'zulora-3.6-lite',
  'zulora-3.8-flash',
  'zulora-4-hydrogen'
];

export default function DeveloperApiPortal() {
  const { currentUser, isPro, setIsPricingModalOpen } = useAuth();
  const [data, setData] = useState<ApiKeyListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [keyLabel, setKeyLabel] = useState('');
  const [creating, setCreating] = useState(false);
  const [busyKeyId, setBusyKeyId] = useState<string | null>(null);
  const [revealedSecret, setRevealedSecret] = useState<{ label: string; key: string } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [snippetTab, setSnippetTab] = useState<'curl' | 'fetch' | 'openai'>('curl');
  const [snippetModel, setSnippetModel] = useState<ZuloraPublicModelId>('zulora-3.5-flash-lite');
  const [consoleTab, setConsoleTab] = useState<'keys' | 'logs' | 'docs' | 'billing' | 'models' | 'webhooks'>('keys');
  const [consoleLogs, setConsoleLogs] = useState<GatewayLogItem[]>([]);
  const [billingHistory, setBillingHistory] = useState<BillingHistoryItem[]>([]);
  const [webhookCfg, setWebhookCfg] = useState<WebhookConfig>({
    webhookUrl: '',
    quotaAlertEnabled: true,
    quotaThresholdPercent: 80,
    failureAlertEnabled: true,
    revocationAlertEnabled: true,
    spikeAlertEnabled: true,
    spikeThresholdPerHour: 120
  });

  const getToken = useCallback(async () => {
    if (!currentUser) return null;
    return currentUser.getIdToken();
  }, [currentUser]);

  const parseApiResponse = useCallback(async (res: Response, fallbackMessage: string) => {
    const rawText = await res.text().catch(() => '');
    let data: any = null;
    if (rawText) {
      try {
        data = JSON.parse(rawText);
      } catch {
        data = null;
      }
    }
    if (!res.ok || !data?.ok) {
      const serverMsg =
        (data && typeof data === 'object' && (data.error || data.message)) ||
        (rawText && !rawText.trim().startsWith('<') ? rawText.trim().slice(0, 220) : '') ||
        `${fallbackMessage} (HTTP ${res.status})`;
      throw new Error(serverMsg);
    }
    return data;
  }, []);

  const fetchKeys = useCallback(async () => {
    if (!currentUser) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const token = await getToken();
      const res = await fetch('/api/api-keys', {
        headers: {
          Authorization: `Bearer ${token}`
        }
      });
      const json = await parseApiResponse(res, 'Failed to load API keys');
      setData(json);
      if (Array.isArray(json.logs)) setConsoleLogs(json.logs);
      if (Array.isArray(json.billingHistory)) setBillingHistory(json.billingHistory);
      if (json.webhooks && typeof json.webhooks === 'object') {
        setWebhookCfg(prev => ({ ...prev, ...json.webhooks }));
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to fetch developer API keys');
    } finally {
      setLoading(false);
    }
  }, [currentUser, getToken, parseApiResponse]);

  useEffect(() => {
    fetchKeys();
  }, [fetchKeys]);

  const copyText = useCallback(async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => {
        setCopiedId(prev => (prev === id ? null : prev));
      }, 2000);
    } catch {
      // Clipboard write unavailable
    }
  }, []);

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser || creating) return;
    setCreating(true);
    setError(null);
    try {
      const token = await getToken();
      const label = keyLabel.trim() || 'Primary App Key';
      const res = await fetch('/api/api-keys', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          action: 'create',
          label
        })
      });
      const json = await parseApiResponse(res, 'Failed to create API key');
      if (json.apiKey) {
        setRevealedSecret({
          label: json.label || label,
          key: json.apiKey
        });
      }
      setKeyLabel('');
      await fetchKeys();
    } catch (err: any) {
      setError(err?.message || 'Could not generate API key');
    } finally {
      setCreating(false);
    }
  };

  const handleKeyAction = async (keyId: string, action: 'activate' | 'stop') => {
    if (!currentUser || busyKeyId) return;
    setBusyKeyId(keyId);
    setError(null);
    try {
      const token = await getToken();
      const res = await fetch('/api/api-keys', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          keyId,
          isActive: action === 'activate'
        })
      });
      await parseApiResponse(res, `Failed to ${action} API key`);
      await fetchKeys();
    } catch (err: any) {
      setError(err?.message || `Unable to ${action} key`);
    } finally {
      setBusyKeyId(null);
    }
  };

  const handleDeleteKey = async (keyId: string, label: string) => {
    if (!currentUser || busyKeyId) return;
    if (!window.confirm(`Delete API key "${label}"? Existing apps using it will stop immediately.`)) return;
    setBusyKeyId(keyId);
    setError(null);
    try {
      const token = await getToken();
      const res = await fetch(`/api/api-keys?keyId=${encodeURIComponent(keyId)}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${token}`
        }
      });
      await parseApiResponse(res, 'Failed to delete API key');
      await fetchKeys();
    } catch (err: any) {
      setError(err?.message || 'Unable to delete API key');
    } finally {
      setBusyKeyId(null);
    }
  };

  const keys = Array.isArray(data?.keys) ? data.keys : [];
  const activeKey = keys.find(k => k?.isActive && !k?.suspended) || null;
  const planIsPro = data?.plan?.isPro ?? isPro;
  const maxStoredKeys = planIsPro ? 5 : 3;
  const byModel = data?.usage?.byModel || {};

  const bonusTokens = Number(data?.usage?.bonusTokens || 0);
  const flashLiteUsed = Number(byModel['zulora-3.5-flash-lite']?.requests || 0);
  const flashLiteTokens = Number(byModel['zulora-3.5-flash-lite']?.tokens || byModel['zulora-3.5-flash-lite']?.totalTokens || 0);
  const flashLiteRemainingReqs = Math.max(0, 100 - flashLiteUsed);
  const flashLiteRemainingTokens = Math.max(0, 200_000 + bonusTokens - flashLiteTokens);

  const lite36Used = Number(byModel['zulora-3.6-lite']?.requests || 0);
  const lite36Tokens = Number(byModel['zulora-3.6-lite']?.tokens || byModel['zulora-3.6-lite']?.totalTokens || 0);
  const lite36RemainingReqs = Math.max(0, 50 - lite36Used);
  const lite36RemainingTokens = Math.max(0, 200_000 + bonusTokens - lite36Tokens);

  const searchesUsed = Number(data?.usage?.searches || 0);
  const searchesRemaining = Math.max(0, 50 - searchesUsed);

  const snippetText = useMemo(() => {
    const activeSecretHint = revealedSecret?.key || 'zl_live_YOUR_API_KEY';
    const webSearchExtra =
      snippetModel === 'zulora-3.8-flash' || snippetModel === 'zulora-4-hydrogen'
        ? ',\n    "web_search": true'
        : '';

    if (snippetTab === 'curl') {
      return `curl -X POST "${ZULORA_PUBLIC_GATEWAY_URL}" \\
  -H "Authorization: Bearer ${activeSecretHint}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${snippetModel}",
    "messages": [
      { "role": "system", "content": "You are a helpful assistant." },
      { "role": "user", "content": "Build a clean landing page hero section." }
    ],
    "temperature": 0.7${webSearchExtra}
  }'`;
    }

    if (snippetTab === 'fetch') {
      return `const response = await fetch("${ZULORA_PUBLIC_GATEWAY_URL}", {
  method: "POST",
  headers: {
    "Authorization": "Bearer ${activeSecretHint}",
    "Content-Type": "application/json"
  },
  body: JSON.stringify({
    model: "${snippetModel}",
    messages: [
      { role: "user", content: "Explain event-driven microservices cleanly." }
    ],
    stream: false${snippetModel === 'zulora-3.8-flash' || snippetModel === 'zulora-4-hydrogen' ? ',\n    web_search: true' : ''}
  })
});

const data = await response.json();
console.log(data.choices[0].message.content);`;
    }

    return `import OpenAI from "openai";

const client = new OpenAI({
  apiKey: "${activeSecretHint}",
  baseURL: "https://zulora.in/api/v1"
});

const completion = await client.chat.completions.create({
  model: "${snippetModel}",
  messages: [
    { role: "user", content: "Write a production TypeScript rate limiter." }
  ]
});

console.log(completion.choices[0].message.content);`;
  }, [revealedSecret?.key, snippetModel, snippetTab]);

  return (
    <div className="h-full overflow-y-auto px-4 py-6 sm:px-8">
      <div className="mx-auto max-w-6xl space-y-6 pb-16">
        {/* Hero Header */}
        <div className="relative overflow-hidden rounded-3xl border border-sky-200/80 bg-white/85 p-6 shadow-[0_20px_60px_rgba(14,165,233,0.08)] backdrop-blur-xl dark:border-sky-900/50 dark:bg-slate-900/80">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="space-y-2">
              <div className="inline-flex items-center gap-2 rounded-full border border-sky-200 bg-sky-50 px-3 py-1 text-xs font-bold uppercase tracking-wider text-sky-700 dark:border-sky-800 dark:bg-sky-950/60 dark:text-sky-300">
                <KeyRound className="h-3.5 w-3.5" />
                Zulora Developer API Gateway
              </div>
              <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl dark:text-white">
                Generate Your API Keys
              </h1>
              <p className="max-w-2xl text-sm text-slate-600 dark:text-slate-300">
                Connect your apps, bots, and backends directly to Zulora models through an OpenAI-compatible REST endpoint. Only one key can be <span className="font-semibold text-emerald-600 dark:text-emerald-400">ACTIVE</span> at a time for predictable security and quota control.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="rounded-2xl border border-slate-200 bg-slate-50/90 px-4 py-2.5 text-xs dark:border-slate-700 dark:bg-slate-800/80">
                <div className="font-semibold text-slate-500 dark:text-slate-400">Public Endpoint</div>
                <div className="mt-0.5 flex items-center gap-2 font-mono font-semibold text-slate-900 dark:text-sky-300">
                  <span>{ZULORA_PUBLIC_GATEWAY_URL}</span>
                  <button
                    type="button"
                    onClick={() => copyText('endpoint', ZULORA_PUBLIC_GATEWAY_URL)}
                    className="rounded-lg p-1 text-slate-500 hover:bg-sky-100 hover:text-sky-600 dark:hover:bg-sky-900/40"
                    title="Copy Endpoint URL"
                  >
                    {copiedId === 'endpoint' ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>

              <div className={`rounded-2xl border px-4 py-2.5 text-xs font-bold ${
                planIsPro
                  ? 'border-amber-300/80 bg-amber-50 text-amber-800 dark:border-amber-700/50 dark:bg-amber-950/40 dark:text-amber-300'
                  : 'border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-800 dark:bg-sky-950/50 dark:text-sky-300'
              }`}>
                <div className="text-[10px] uppercase tracking-wider opacity-80">Current API Tier</div>
                <div className="mt-0.5 flex items-center gap-1.5 text-sm">
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>{planIsPro ? 'Zulora Pro Developer' : 'Free Developer Tier'}</span>
                </div>
              </div>

              {!planIsPro && (
                <button
                  type="button"
                  onClick={() => (setIsPricingModalOpen as unknown as (open: boolean) => void)?.(true)}
                  className="inline-flex items-center gap-1.5 rounded-2xl bg-gradient-to-r from-sky-500 to-indigo-600 px-4 py-2.5 text-xs font-bold text-white shadow-md transition hover:brightness-110"
                >
                  <Zap className="h-3.5 w-3.5" />
                  Upgrade for Pro Models
                </button>
              )}
            </div>
          </div>
        </div>

        {error && (
          <div className="flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50/90 p-4 text-sm text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Developer Console Module Navigation */}
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200/80 bg-white/85 p-1.5 shadow-xs backdrop-blur-xl dark:border-slate-800 dark:bg-slate-900/80">
          {[
            { id: 'keys', label: 'API Keys & Usage', icon: KeyRound },
            { id: 'logs', label: 'API Logs', icon: Activity },
            { id: 'docs', label: 'Documentation', icon: BookOpen },
            { id: 'billing', label: 'Plan & Billing', icon: CreditCard },
            { id: 'models', label: 'Models & Endpoints', icon: Layers },
            { id: 'webhooks', label: 'Webhooks & Alerts', icon: Bell }
          ].map(tab => {
            const Icon = tab.icon;
            const active = consoleTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setConsoleTab(tab.id as any)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                  active
                    ? 'bg-gradient-to-r from-sky-500 to-indigo-600 text-white shadow-sm'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {consoleTab === 'logs' && (
          <ApiLogsPanel logs={consoleLogs} onRefresh={fetchKeys} refreshing={loading} />
        )}

        {consoleTab === 'docs' && (
          <ApiDocsPanel
            selectedModel={snippetModel}
            apiKeyHint={revealedSecret?.key || ''}
          />
        )}

        {consoleTab === 'billing' && (
          <PlanBillingPanel
            planIsPro={planIsPro}
            usage={data?.usage}
            billingHistory={billingHistory}
            onUpgrade={() => (setIsPricingModalOpen as unknown as (open: boolean) => void)?.(true)}
          />
        )}

        {consoleTab === 'models' && (
          <ModelsEndpointsPanel
            planIsPro={planIsPro}
            selectedModel={snippetModel}
            onSelectModel={m => {
              setSnippetModel(m);
              setConsoleTab('docs');
            }}
          />
        )}

        {consoleTab === 'webhooks' && (
          <WebhooksAlertsPanel
            key={String(webhookCfg.updatedAt || 'init')}
            initialConfig={webhookCfg}
            onSave={async nextCfg => {
              const token = await getToken();
              const res = await fetch('/api/api-keys', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({ action: 'save-webhooks', webhooks: nextCfg })
              });
              const json = await parseApiResponse(res, 'Failed to save webhook configuration');
              if (json.webhooks) setWebhookCfg(json.webhooks);
            }}
            onTest={async () => {
              const token = await getToken();
              const res = await fetch('/api/api-keys', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({ action: 'test-webhook' })
              });
              await parseApiResponse(res, 'Failed to dispatch test webhook');
            }}
          />
        )}

        {consoleTab === 'keys' && (
        <>

        {/* Revealed 1-Time API Secret */}
        {revealedSecret && (
          <div className="rounded-3xl border-2 border-emerald-300 bg-emerald-50/95 p-5 shadow-lg dark:border-emerald-700/70 dark:bg-emerald-950/40">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="flex items-center gap-2 text-sm font-bold text-emerald-800 dark:text-emerald-300">
                  <ShieldAlert className="h-4 w-4" />
                  Copy Your New API Key ({revealedSecret.label})
                </div>
                <p className="mt-1 text-xs text-emerald-700 dark:text-emerald-400">
                  Store this key securely right now. For security, Zulora hashes every key and will never show the full secret again.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRevealedSecret(null)}
                className="self-start rounded-xl border border-emerald-300 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-700 dark:text-emerald-300"
              >
                Dismiss
              </button>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-200 bg-white px-4 py-3 font-mono text-xs font-semibold text-slate-900 dark:border-emerald-800 dark:bg-slate-950 dark:text-emerald-300">
              <span className="break-all">{revealedSecret.key}</span>
              <button
                type="button"
                onClick={() => copyText('secret', revealedSecret.key)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 font-sans text-xs font-bold text-white hover:bg-emerald-500"
              >
                {copiedId === 'secret' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedId === 'secret' ? 'Copied' : 'Copy Key'}
              </button>
            </div>
          </div>
        )}

        {/* Quota Cards */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-slate-200/80 bg-white/85 p-4 backdrop-blur-md dark:border-slate-800 dark:bg-slate-900/75">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
              <span>Active Key Slot (1 Max)</span>
              <KeyRound className="h-4 w-4 text-sky-500" />
            </div>
            <div className="mt-2 text-lg font-extrabold text-slate-900 dark:text-white">
              {activeKey ? activeKey.label : 'No Active Key'}
            </div>
            <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {activeKey ? (
                <span className="font-mono text-emerald-600 dark:text-emerald-400">ACTIVE · {activeKey.keyPrefix}</span>
              ) : (
                <span>Activate or generate a key below</span>
              )}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200/80 bg-white/85 p-4 backdrop-blur-md dark:border-slate-800 dark:bg-slate-900/75">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
              <span>zulora-3.5-flash-lite</span>
              <Activity className="h-4 w-4 text-sky-500" />
            </div>
            <div className="mt-2 text-lg font-extrabold text-slate-900 dark:text-white">
              {flashLiteUsed.toLocaleString()} {planIsPro ? 'reqs' : '/ 100 reqs'}
            </div>
            <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {planIsPro
                ? `Tokens today: ${flashLiteTokens.toLocaleString()}`
                : `${flashLiteRemainingReqs} reqs · ${flashLiteRemainingTokens.toLocaleString()} tok left`}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200/80 bg-white/85 p-4 backdrop-blur-md dark:border-slate-800 dark:bg-slate-900/75">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
              <span>zulora-3.6-lite</span>
              <Activity className="h-4 w-4 text-indigo-500" />
            </div>
            <div className="mt-2 text-lg font-extrabold text-slate-900 dark:text-white">
              {lite36Used.toLocaleString()} {planIsPro ? 'reqs' : '/ 50 reqs'}
            </div>
            <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {planIsPro
                ? `Tokens today: ${lite36Tokens.toLocaleString()}`
                : `${lite36RemainingReqs} reqs · ${lite36RemainingTokens.toLocaleString()} tok left`}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200/80 bg-white/85 p-4 backdrop-blur-md dark:border-slate-800 dark:bg-slate-900/75">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
              <span>Pro Live Web Search</span>
              <Globe className="h-4 w-4 text-emerald-500" />
            </div>
            <div className="mt-2 text-lg font-extrabold text-slate-900 dark:text-white">
              {planIsPro ? `${searchesUsed} / 50 searches` : 'Pro Tier Only'}
            </div>
            <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {planIsPro ? `${searchesRemaining} remaining today (3.8 & 4)` : 'Upgrade to Pro to unlock 3.8 & 4'}
            </div>
          </div>
        </div>

        {/* Create Key & Manage Keys */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="lg:col-span-7 space-y-4">
            <div className="rounded-3xl border border-slate-200/80 bg-white/90 p-5 shadow-sm backdrop-blur-xl dark:border-slate-800 dark:bg-slate-900/80">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">
                    Your API Keys ({keys.length} / {maxStoredKeys} Stored)
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Generating or activating a key automatically stops any previously active key so only 1 key runs at a time.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={fetchKeys}
                  disabled={loading}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>

              <form onSubmit={handleCreateKey} className="mt-4 flex flex-col gap-2 sm:flex-row">
                <input
                  type="text"
                  value={keyLabel}
                  onChange={e => setKeyLabel(e.target.value)}
                  maxLength={48}
                  placeholder="Key label (e.g., Next.js Backend, Mobile App)"
                  className="flex-1 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm text-slate-900 outline-none focus:border-sky-400 focus:bg-white dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
                <button
                  type="submit"
                  disabled={creating || keys.length >= maxStoredKeys}
                  className="inline-flex items-center justify-center gap-1.5 rounded-2xl bg-sky-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Plus className="h-4 w-4" />
                  {creating ? 'Generating...' : 'Generate Key'}
                </button>
              </form>

              <div className="mt-5 space-y-3">
                {loading ? (
                  <div className="rounded-2xl border border-dashed border-slate-200 p-8 text-center text-sm text-slate-500 dark:border-slate-800">
                    Loading developer keys...
                  </div>
                ) : keys.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-sky-200 bg-sky-50/40 p-8 text-center dark:border-sky-900/50 dark:bg-sky-950/20">
                    <KeyRound className="mx-auto h-8 w-8 text-sky-500" />
                    <div className="mt-2 text-sm font-semibold text-slate-800 dark:text-slate-200">
                      No API keys generated yet
                    </div>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      Create your first key above to start calling Zulora models from external apps.
                    </p>
                  </div>
                ) : (
                  keys.map(k => {
                    const isBusy = busyKeyId === k.id;
                    const isSuspended = Boolean(k.suspended);
                    const isActive = Boolean(k.isActive) && !isSuspended;
                    const lifetimeTokens = Number(k.inputTokensTotal || 0) + Number(k.outputTokensTotal || 0);
                    return (
                      <div
                        key={k.id}
                        className={`rounded-2xl border p-4 transition ${
                          isActive
                            ? 'border-emerald-300 bg-emerald-50/40 dark:border-emerald-800/70 dark:bg-emerald-950/20'
                            : isSuspended
                              ? 'border-rose-300 bg-rose-50/40 dark:border-rose-900/60 dark:bg-rose-950/20'
                              : 'border-slate-200 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-800/50'
                        }`}
                      >
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="truncate text-sm font-bold text-slate-900 dark:text-white">
                                {k.label}
                              </span>
                              <span
                                className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide ${
                                  isActive
                                    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/60 dark:text-emerald-300'
                                    : isSuspended
                                      ? 'bg-rose-100 text-rose-700 dark:bg-rose-900/60 dark:text-rose-300'
                                      : 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-300'
                                }`}
                              >
                                {isActive ? 'ACTIVE' : isSuspended ? 'SUSPENDED' : 'STOPPED / INACTIVE'}
                              </span>
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
                              <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">
                                {k.keyPrefix}
                              </span>
                              <span>Lifetime: {(k.requestsTotal || 0).toLocaleString()} reqs · {lifetimeTokens.toLocaleString()} tok</span>
                              {k.lastUsedAt && (
                                <span>Last used: {new Date(k.lastUsedAt).toLocaleString()}</span>
                              )}
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-2">
                            {isActive ? (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleKeyAction(k.id, 'stop')}
                                className="inline-flex items-center gap-1 rounded-xl border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-800 hover:bg-amber-100 disabled:opacity-50 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-300"
                              >
                                <PauseCircle className="h-3.5 w-3.5" />
                                Stop
                              </button>
                            ) : !isSuspended ? (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleKeyAction(k.id, 'activate')}
                                className="inline-flex items-center gap-1 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-700 hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                              >
                                <PlayCircle className="h-3.5 w-3.5" />
                                Activate
                              </button>
                            ) : null}

                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleDeleteKey(k.id, k.label)}
                              className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-50 dark:border-rose-900/60 dark:bg-slate-900 dark:text-rose-400 dark:hover:bg-rose-950/40"
                              title="Delete Key"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Available Models & Tier Quotas */}
            <div className="rounded-3xl border border-slate-200/80 bg-white/90 p-5 shadow-sm backdrop-blur-xl dark:border-slate-800 dark:bg-slate-900/80">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Zulora Gateway Models & Daily Limits
              </h2>
              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                {MODEL_IDS.map(modelId => {
                  const cfg = ZULORA_API_MODELS[modelId];
                  const locked = cfg.tier === 'pro' && !planIsPro;
                  return (
                    <div
                      key={modelId}
                      className={`rounded-2xl border p-4 ${
                        locked
                          ? 'border-slate-200 bg-slate-50/70 opacity-85 dark:border-slate-800 dark:bg-slate-950/40'
                          : 'border-sky-200/80 bg-sky-50/40 dark:border-sky-900/50 dark:bg-sky-950/20'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-bold text-sky-700 dark:text-sky-300">
                          {cfg.id}
                        </span>
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                          cfg.tier === 'pro'
                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-300'
                            : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/60 dark:text-emerald-300'
                        }`}>
                          {cfg.tier === 'pro' ? 'Pro' : 'Free + Pro'}
                        </span>
                      </div>
                      <div className="mt-1 text-sm font-bold text-slate-900 dark:text-white">
                        {cfg.displayName}
                      </div>
                      <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                        {cfg.description}
                      </p>
                      <div className="mt-3 flex flex-wrap gap-2 text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                        <span className="rounded-lg bg-white/90 px-2 py-0.5 dark:bg-slate-800">
                          {cfg.rpmLimit} RPM
                        </span>
                        <span className="rounded-lg bg-white/90 px-2 py-0.5 dark:bg-slate-800">
                          {cfg.dailyRequestLimit ? `${cfg.dailyRequestLimit}/day` : 'Pro Quota'}
                        </span>
                        <span className="rounded-lg bg-white/90 px-2 py-0.5 dark:bg-slate-800">
                          {cfg.supportsWebSearch ? `${cfg.dailySearchLimit} searches/day` : 'No Web Search'}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Code Snippets */}
          <div className="lg:col-span-5">
            <div className="sticky top-4 rounded-3xl border border-slate-200/80 bg-slate-950 p-5 text-slate-100 shadow-xl dark:border-slate-800">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-bold text-white">
                  <Terminal className="h-4 w-4 text-sky-400" />
                  Quickstart API Integration
                </div>
                <select
                  value={snippetModel}
                  onChange={e => setSnippetModel(e.target.value as ZuloraPublicModelId)}
                  className="rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-mono text-sky-300 outline-none"
                >
                  {MODEL_IDS.map(m => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                </select>
              </div>

              <div className="mt-4 flex items-center gap-2 border-b border-slate-800 pb-3">
                {[
                  { id: 'curl', label: 'cURL', icon: Terminal },
                  { id: 'fetch', label: 'Fetch JS', icon: Code2 },
                  { id: 'openai', label: 'OpenAI SDK', icon: Sparkles }
                ].map(tab => {
                  const Icon = tab.icon;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setSnippetTab(tab.id as any)}
                      className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                        snippetTab === tab.id
                          ? 'bg-sky-500 text-white'
                          : 'bg-slate-900 text-slate-400 hover:text-white'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              <div className="relative mt-4">
                <button
                  type="button"
                  onClick={() => copyText('snippet', snippetText)}
                  className="absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900/90 px-2.5 py-1 text-[11px] font-semibold text-slate-300 hover:bg-slate-800"
                >
                  {copiedId === 'snippet' ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                  {copiedId === 'snippet' ? 'Copied' : 'Copy'}
                </button>
                <pre className="max-h-[420px] overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/90 p-4 pt-10 font-mono text-xs leading-relaxed text-sky-100">
                  <code>{snippetText}</code>
                </pre>
              </div>

              <div className="mt-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-3.5 text-xs text-slate-300">
                <div className="font-semibold text-sky-300">OpenAI SDK Drop-In Compatible</div>
                <p className="mt-1 text-slate-400">
                  Point any OpenAI-compatible client to <code className="text-sky-300">https://zulora.in/api/v1</code> and pass your <code className="text-sky-300">zl_live_*</code> bearer token. Supports both JSON and <code className="text-sky-300">stream: true</code> SSE responses.
                </p>
              </div>
            </div>
          </div>
        </div>
        </>
        )}
      </div>
    </div>
  );
}
