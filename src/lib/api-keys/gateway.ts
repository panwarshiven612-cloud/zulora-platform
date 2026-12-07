export type ZuloraPublicModelId =
  | 'zulora-3.5-flash-lite'
  | 'zulora-3.6-lite'
  | 'zulora-3.8-flash'
  | 'zulora-4-hydrogen';

export interface ZuloraApiModelConfig {
  id: ZuloraPublicModelId;
  displayName: string;
  tier: 'free' | 'pro';
  rpmLimit: number;
  dailyRequestLimit: number | null;
  dailyTokenLimit: number | null;
  dailySearchLimit: number | null;
  supportsWebSearch: boolean;
  description: string;
}

export const ZULORA_PUBLIC_GATEWAY_URL = 'https://zulora.in/api/v1/chat/completions';

export const ZULORA_API_MODELS: Record<ZuloraPublicModelId, ZuloraApiModelConfig> = {
  'zulora-3.5-flash-lite': {
    id: 'zulora-3.5-flash-lite',
    displayName: 'Zulora 3.5 Flash Lite',
    tier: 'free',
    rpmLimit: 10,
    dailyRequestLimit: 100,
    dailyTokenLimit: 200_000,
    dailySearchLimit: 0,
    supportsWebSearch: false,
    description: 'Ultra-low-latency general chat, Q&A, summaries, and lightweight coding.'
  },
  'zulora-3.6-lite': {
    id: 'zulora-3.6-lite',
    displayName: 'Zulora 3.6 Lite',
    tier: 'free',
    rpmLimit: 10,
    dailyRequestLimit: 50,
    dailyTokenLimit: 200_000,
    dailySearchLimit: 0,
    supportsWebSearch: false,
    description: 'Balanced reasoning, structured outputs, and everyday developer tasks.'
  },
  'zulora-3.8-flash': {
    id: 'zulora-3.8-flash',
    displayName: 'Zulora 3.8 Flash',
    tier: 'pro',
    rpmLimit: 60,
    dailyRequestLimit: null,
    dailyTokenLimit: null,
    dailySearchLimit: 50,
    supportsWebSearch: true,
    description: 'High-capability coding, deep analysis, and integrated live web search.'
  },
  'zulora-4-hydrogen': {
    id: 'zulora-4-hydrogen',
    displayName: 'Zulora 4 Hydrogen',
    tier: 'pro',
    rpmLimit: 30,
    dailyRequestLimit: null,
    dailyTokenLimit: null,
    dailySearchLimit: 50,
    supportsWebSearch: true,
    description: 'Flagship multi-step architecture, complex reasoning, and web-grounded synthesis.'
  }
};

export interface UserApiKeyRecord {
  id: string;
  label: string;
  keyPrefix: string;
  isActive: boolean;
  suspended: boolean;
  createdAt: number;
  lastUsedAt?: number | null;
  requestsTotal?: number;
  inputTokensTotal?: number;
  outputTokensTotal?: number;
  searchesTotal?: number;
  modelStats?: Record<string, {
    requests?: number;
    inputTokens?: number;
    outputTokens?: number;
    searches?: number;
  }>;
}

export interface ApiKeyDailyUsageSummary {
  dateKey?: string;
  requests?: number;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  searches?: number;
  bonusTokens?: number;
  byModel?: Record<string, {
    requests?: number;
    inputTokens?: number;
    outputTokens?: number;
    tokens?: number;
    totalTokens?: number;
    searches?: number;
  }>;
}

export interface ApiKeyListResponse {
  ok: boolean;
  dateKey: string;
  plan: {
    uid: string;
    email: string;
    displayName: string;
    planTier: 'free' | 'pro' | 'ultra';
    isPro: boolean;
    proActivatedAt?: string | number | null;
    proExpiresAt?: string | number | null;
    proDurationDays?: number;
  };
  keys: UserApiKeyRecord[];
  usage: ApiKeyDailyUsageSummary;
}
