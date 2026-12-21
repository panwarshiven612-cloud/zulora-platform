/**
 * models.ts — Canonical Zulora AI Model Registry & Display Rebranding
 * =====================================================================
 * Maps internal provider/model identifiers to pure Zulora user-facing labels
 * while keeping backend model routing intact.
 */

export interface ZuloraModelMeta {
  id: string;
  backendModel: string;
  provider: 'gemini' | 'groq' | 'openrouter' | 'auto';
  displayName: string;
  shortName: string;
  badge: string;
  maxOutputTokens: number;
  dailyLimitFree?: number;
  dailyLimitPro?: number;
  description: string;
}

export const ZULORA_MODELS: Record<string, ZuloraModelMeta> = {
  auto: {
    id: 'auto',
    backendModel: 'auto',
    provider: 'auto',
    displayName: 'Auto (Smart Adaptive)',
    shortName: 'Auto',
    badge: 'Adaptive',
    maxOutputTokens: 65_536,
    description: 'Routes quick Q&A to Zulora 3.5 Flash Lite / Turbo LPU, and complex 3D/code builds to Zulora 3.8 Flash'
  },
  'gemini-4-hydrogen': {
    id: 'gemini-4-hydrogen',
    backendModel: 'gemini-4-hydrogen',
    provider: 'gemini',
    displayName: 'Zulora 4 Hydrogen',
    shortName: '4 Hydrogen',
    badge: '5/day Free · 20/day Pro',
    maxOutputTokens: 65_536,
    dailyLimitFree: 5,
    dailyLimitPro: 20,
    description: 'Flagship deep-build engine (65k tokens) for complex 3D games, full apps & research'
  },
  'gemini-helium': {
    id: 'gemini-helium',
    backendModel: 'gemini-helium',
    provider: 'gemini',
    displayName: 'Zulora Helium',
    shortName: 'Helium',
    badge: 'Flagship 65k',
    maxOutputTokens: 65_536,
    description: 'Deep reasoning & architectural synthesis engine (65k tokens) for 3D worlds, apps & research'
  },
  'gemini-3.8-flash': {
    id: 'gemini-3.8-flash',
    backendModel: 'gemini-3.8-flash',
    provider: 'gemini',
    displayName: 'Zulora 3.8 Flash',
    shortName: 'Zulora 3.8',
    badge: '65k Tokens',
    maxOutputTokens: 65_536,
    description: 'High token budget (65k) for websites, 3D graphics, animations & deep coding'
  },
  'gemini-3.6-flash': {
    id: 'gemini-3.6-flash',
    backendModel: 'gemini-3.6-flash',
    provider: 'gemini',
    displayName: 'Zulora 3.6 Flash',
    shortName: 'Zulora 3.6',
    badge: 'Balanced',
    maxOutputTokens: 32_768,
    description: 'Balanced multimodal speed and strong coding/reasoning quality'
  },
  'gemini-3.5-flash-lite': {
    id: 'gemini-3.5-flash-lite',
    backendModel: 'gemini-3.5-flash-lite',
    provider: 'gemini',
    displayName: 'Zulora 3.5 Flash Lite',
    shortName: 'Flash Lite',
    badge: 'Fast Lite',
    maxOutputTokens: 16_384,
    description: 'Lightweight, crisp reasoning for everyday tasks and quick answers'
  },
  groq: {
    id: 'groq',
    backendModel: 'llama-3.3-70b-versatile',
    provider: 'groq',
    displayName: 'Zulora Turbo LPU',
    shortName: 'Turbo LPU',
    badge: 'Ultra Fast',
    maxOutputTokens: 32_768,
    description: 'Sub-second LPU hardware acceleration for rapid responses'
  },
  openrouter: {
    id: 'openrouter',
    backendModel: 'openrouter/auto',
    provider: 'openrouter',
    displayName: 'Zulora Multi-Cloud',
    shortName: 'Multi-Cloud',
    badge: 'Multi-LLM',
    maxOutputTokens: 32_768,
    description: 'Multi-provider decentralized model routing with resilient failover'
  }
};

export function isHydrogenModel(model?: string): boolean {
  const m = String(model || '').trim().toLowerCase();
  return m === 'gemini-4-hydrogen' || m === 'zulora-4-hydrogen' || m === 'zulora 4 hydrogen' || m === '4 hydrogen' || m.includes('hydrogen');
}

export function isHeliumModel(model?: string): boolean {
  const m = String(model || '').trim().toLowerCase();
  return m === 'gemini-helium' || m === 'zulora-helium' || m === 'zulora helium' || m.includes('helium');
}

export function normalizeZuloraModelId(value?: string): string {
  const raw = String(value || 'auto').trim().toLowerCase();
  const clean = raw.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  if (!clean || clean === 'auto' || clean === 'zulora auto') return 'auto';
  if (clean.includes('hydrogen') || clean === 'gemini 4 hydrogen' || clean === 'zulora 4 hydrogen' || clean === '4 hydrogen') {
    return 'gemini-4-hydrogen';
  }
  if (clean.includes('helium') || clean === 'gemini helium' || clean === 'zulora helium') {
    return 'gemini-helium';
  }
  if (clean === 'gemini 3.8 flash' || clean === 'zulora 3.8 flash' || clean === 'zulora 3.8' || clean === 'gemini 3.8' || clean === 'gemini' || clean === 'think' || clean === 'pro' || clean === 'deep research') {
    return 'gemini-3.8-flash';
  }
  if (clean === 'gemini 3.6 flash' || clean === 'zulora 3.6 flash' || clean === 'zulora 3.6' || clean === 'gemini 3.6') {
    return 'gemini-3.6-flash';
  }
  if (clean === 'gemini 3.5 flash lite' || clean === 'zulora 3.5 flash lite' || clean === 'gemini 3.5 flash' || clean === 'gemini 3.5' || clean === 'flash lite' || clean === 'zulora lite' || clean === 'lite') {
    return 'gemini-3.5-flash-lite';
  }
  if (clean === 'gemini 3.1 flash lite' || clean === 'zulora 3.1 flash lite') {
    return 'gemini-3.1-flash-lite';
  }
  if (clean.includes('groq') || clean.includes('turbo lpu') || clean === 'lpu') return 'groq';
  if (clean.includes('openrouter') || clean.includes('multi cloud') || clean === 'multicloud') return 'openrouter';
  return raw;
}

/**
 * Formats any internal model or provider string into clean Zulora branding
 * (never exposing raw "Gemini", "Groq", or "OpenRouter" names in the frontend UI).
 */
export function formatZuloraModelDisplay(model = '', provider = '', effort = ''): string {
  const rawModel = String(model || '').trim();
  const rawProvider = String(provider || '').trim();
  const value = `${rawModel} ${rawProvider}`.toLowerCase().replace(/[_-]+/g, ' ');

  if (/instant reply/.test(value)) return 'Zulora Instant Reply';
  if (/video studio|motion engine|zulora video engine/.test(value)) return 'Zulora Motion Studio';
  if (/video analyst/.test(value)) return 'Zulora 3.8 Flash · Video Analyst';
  if (/selecting model|generating/.test(value) || !rawModel || rawModel.toLowerCase() === 'auto') {
    return 'Selecting Zulora Engine';
  }

  const mLow = rawModel.toLowerCase();
  if (mLow.includes('hydrogen')) {
    return 'Zulora 4 Hydrogen · Flagship';
  }
  if (mLow.includes('helium')) {
    return 'Zulora Helium · Flagship';
  }
  if (/^(?:pro|think)$/.test(mLow) || mLow === 'gemini-3.8-flash' || mLow === 'gemini 3.8 flash' || mLow === 'zulora 3.8 flash' || (mLow.includes('3.8') && mLow.includes('flash'))) {
    const effortText = effort ? `${effort.charAt(0).toUpperCase() + effort.slice(1)} Effort (65k Tokens)` : 'High Effort (65k Tokens)';
    return `Zulora 3.8 Flash | ${effortText}`;
  }
  if (mLow === 'gemini-3.6-flash' || mLow === 'gemini 3.6 flash' || mLow === 'zulora 3.6 flash' || (mLow.includes('3.6') && mLow.includes('flash'))) {
    return 'Zulora 3.6 Flash | Balanced';
  }
  if (mLow === 'gemini-3.5-flash-lite' || mLow === 'gemini 3.5 flash lite' || mLow === 'zulora 3.5 flash lite' || (mLow.includes('3.5') && mLow.includes('lite'))) {
    return 'Zulora 3.5 Flash Lite | Ultra Fast';
  }
  if (mLow === 'gemini-3.1-flash-lite' || (mLow.includes('3.1') && mLow.includes('lite'))) {
    return 'Zulora 3.1 Flash Lite';
  }
  if (mLow === 'groq' || mLow === 'turbo lpu' || (/groq|llama|gpt-oss/.test(value) && /groq|turbo lpu/i.test(value))) {
    return 'Zulora Turbo LPU';
  }
  if (mLow === 'openrouter' || mLow === 'multi-cloud' || /openrouter|multi-cloud/i.test(value)) {
    return 'Zulora Multi-Cloud';
  }

  if (mLow.startsWith('gemini-') || mLow.startsWith('gemini ')) {
    const suffix = rawModel.replace(/^gemini[-\s]*/i, '').replace(/[-_]+/g, ' ')
      .replace(/\b(flash|lite|pro|hydrogen|helium|preview)\b/gi, w => w[0].toUpperCase() + w.slice(1).toLowerCase());
    return `Zulora ${suffix}`;
  }

  if (/pollinations/.test(value)) return 'Zulora Express Engine';
  if (/zulora resilient fallback|fallback cluster|system safe/.test(value)) return 'Zulora Adaptive Safety';

  return rawModel
    .replace(/\s*\(fallback\)\s*/gi, '')
    .replace(/\bGoogle\s+Gemini\b/gi, 'Zulora AI')
    .replace(/\bGemini\b/gi, 'Zulora')
    .replace(/\bGroq\s*(?:LPU|cluster)?\b/gi, 'Zulora Turbo LPU')
    .replace(/\bOpenRouter\b/gi, 'Zulora Multi-Cloud')
    .trim();
}
