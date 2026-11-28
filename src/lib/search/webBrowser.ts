/**
 * webBrowser.ts — Zulora AI Live Web Browser
 * Uses Tavily Search + Extract API (primary) and Serper (secondary/image fallback).
 * All keys read server-side only via process.env — never bundled to client.
 */

const IS_SERVER = typeof window === 'undefined';

const TAVILY_BASE = 'https://api.tavily.com';
const SERPER_BASE = 'https://google.serper.dev';

// ─── Types ───────────────────────────────────────────────────────────────────

export interface SearchResult {
  title: string;
  url: string;
  domain: string;
  snippet: string;
  score?: number;
  publishedDate?: string;
}

export interface SearchImageResult {
  url: string;
  title?: string;
  source?: string;
  domain?: string;
}

export interface ExtractResult {
  url: string;
  title?: string;
  content: string;
  domain: string;
  raw_content?: string;
}

export interface BrowseResponse {
  answer?: string;
  results: SearchResult[];
  images?: SearchImageResult[];
  citations?: string[];
  query: string;
  source: 'tavily' | 'serper' | 'fallback';
}

export interface ExtractResponse {
  extracts: ExtractResult[];
  failedUrls?: string[];
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function getDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

function sanitize(text: string, maxLen = 300): string {
  return (text || '')
    .replace(/\s+/g, ' ')
    .replace(/[^\x20-\x7E\u00A0-\uFFFF]/g, '')
    .trim()
    .slice(0, maxLen);
}

// ─── Tavily Search ───────────────────────────────────────────────────────────

/**
 * Runs a Tavily search with optional AI answer, images, and max 6 results.
 * Server-side only — reads TAVILY_API_KEY from process.env.
 */
export async function tavilySearch(
  query: string,
  options: {
    includeAnswer?: boolean;
    includeImages?: boolean;
    maxResults?: number;
    searchDepth?: 'basic' | 'advanced';
    topic?: 'general' | 'news' | 'finance';
  } = {}
): Promise<BrowseResponse> {
  if (!IS_SERVER) throw new Error('tavilySearch must only be called server-side.');

  const apiKey = process.env.TAVILY_API_KEY;
  if (!apiKey || apiKey === 'your_tavily_key_here') {
    throw new Error('TAVILY_API_KEY not configured.');
  }

  const payload = {
    api_key: apiKey,
    query,
    include_answer: options.includeAnswer !== false,
    include_images: options.includeImages !== false,
    max_results: Math.min(options.maxResults ?? 6, 10),
    search_depth: options.searchDepth ?? 'basic',
    topic: options.topic ?? 'general',
  };

  const res = await fetch(`${TAVILY_BASE}/search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(12_000),
  });

  if (!res.ok) {
    const err = await res.text().catch(() => '');
    throw new Error(`Tavily search failed ${res.status}: ${err.slice(0, 200)}`);
  }

  const data = await res.json() as {
    answer?: string;
    results?: Array<{ title: string; url: string; content: string; score?: number; published_date?: string }>;
    images?: Array<string | { url: string; description?: string }>;
    query?: string;
  };

  const results: SearchResult[] = (data.results || []).map(r => ({
    title: sanitize(r.title, 120),
    url: r.url,
    domain: getDomain(r.url),
    snippet: sanitize(r.content, 500),
    score: r.score,
    publishedDate: r.published_date,
  }));

  const images: SearchImageResult[] = (data.images || []).map(img => {
    if (typeof img === 'string') return { url: img, domain: getDomain(img) };
    return { url: img.url, title: img.description, domain: getDomain(img.url) };
  }).filter(i => i.url?.startsWith('http'));

  return {
    answer: data.answer ? sanitize(data.answer, 1200) : undefined,
    results,
    images,
    citations: results.map(r => r.url),
    query,
    source: 'tavily',
  };
}

// ─── Tavily Extract (page reader) ────────────────────────────────────────────

/**
 * Extracts full text from one or more URLs using Tavily Extract API.
 * Supports reading specific web pages like Claude's browsing tool.
 * Server-side only.
 */
export async function tavilyExtract(urls: string[]): Promise<ExtractResponse> {
  if (!IS_SERVER) throw new Error('tavilyExtract must only be called server-side.');

  const apiKey = process.env.TAVILY_API_KEY;
  if (!apiKey || apiKey === 'your_tavily_key_here') {
    throw new Error('TAVILY_API_KEY not configured.');
  }

  if (!urls.length) return { extracts: [] };

  const payload = { api_key: apiKey, urls: urls.slice(0, 5) };

  const res = await fetch(`${TAVILY_BASE}/extract`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(20_000),
  });

  if (!res.ok) {
    const err = await res.text().catch(() => '');
    throw new Error(`Tavily extract failed ${res.status}: ${err.slice(0, 200)}`);
  }

  const data = await res.json() as {
    results?: Array<{ url: string; raw_content?: string; title?: string }>;
    failed_results?: Array<{ url: string; error?: string }>;
  };

  const extracts: ExtractResult[] = (data.results || []).map(r => ({
    url: r.url,
    title: r.title,
    content: sanitize(r.raw_content || '', 8000),
    raw_content: r.raw_content,
    domain: getDomain(r.url),
  }));

  return {
    extracts,
    failedUrls: (data.failed_results || []).map(f => f.url),
  };
}

// ─── Serper Image Search ─────────────────────────────────────────────────────

/**
 * Retrieves real web images via Serper Google Image Search.
 * Falls back gracefully on error.
 * Server-side only.
 */
export async function serperImageSearch(query: string, num = 6): Promise<SearchImageResult[]> {
  if (!IS_SERVER) throw new Error('serperImageSearch must only be called server-side.');

  const apiKey = process.env.SERPER_API_KEY;
  if (!apiKey || apiKey === 'your_serper_key_here') return [];

  try {
    const res = await fetch(`${SERPER_BASE}/images`, {
      method: 'POST',
      headers: { 'X-API-KEY': apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ q: query, num: Math.min(num, 10) }),
      signal: AbortSignal.timeout(8_000),
    });

    if (!res.ok) return [];

    const data = await res.json() as {
      images?: Array<{ imageUrl?: string; title?: string; source?: string }>;
    };

    return (data.images || [])
      .filter(i => i.imageUrl?.startsWith('http'))
      .map(i => ({
        url: i.imageUrl!,
        title: i.title,
        source: i.source,
        domain: getDomain(i.imageUrl!),
      }))
      .slice(0, num);
  } catch {
    return [];
  }
}

// ─── Serper Text Search (fallback) ───────────────────────────────────────────

/**
 * Runs a Serper Google Search as fallback when Tavily is unavailable.
 * Server-side only.
 */
export async function serperSearch(query: string, num = 6): Promise<BrowseResponse> {
  if (!IS_SERVER) throw new Error('serperSearch must only be called server-side.');

  const apiKey = process.env.SERPER_API_KEY;
  if (!apiKey || apiKey === 'your_serper_key_here') {
    throw new Error('SERPER_API_KEY not configured.');
  }

  const res = await fetch(`${SERPER_BASE}/search`, {
    method: 'POST',
    headers: { 'X-API-KEY': apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ q: query, num: Math.min(num, 10) }),
    signal: AbortSignal.timeout(10_000),
  });

  if (!res.ok) {
    const err = await res.text().catch(() => '');
    throw new Error(`Serper search failed ${res.status}: ${err.slice(0, 200)}`);
  }

  const data = await res.json() as {
    answerBox?: { answer?: string; snippet?: string };
    organic?: Array<{ title: string; link: string; snippet?: string; date?: string; position?: number }>;
    images?: Array<{ imageUrl?: string; title?: string; source?: string }>;
  };

  const answerText = data.answerBox?.answer || data.answerBox?.snippet;

  const results: SearchResult[] = (data.organic || []).map(r => ({
    title: sanitize(r.title, 120),
    url: r.link,
    domain: getDomain(r.link),
    snippet: sanitize(r.snippet || '', 400),
    score: r.position ? (1 / r.position) : undefined,
    publishedDate: r.date,
  }));

  const images: SearchImageResult[] = (data.images || [])
    .filter(i => i.imageUrl?.startsWith('http'))
    .map(i => ({ url: i.imageUrl!, title: i.title, domain: getDomain(i.imageUrl!) }));

  return {
    answer: answerText ? sanitize(answerText, 800) : undefined,
    results,
    images,
    citations: results.map(r => r.url),
    query,
    source: 'serper',
  };
}

// ─── Smart Browse (auto Tavily → Serper fallback) ────────────────────────────

/**
 * Unified browser entry point. Tries Tavily first, then Serper, then returns empty.
 * Also fetches Serper images in parallel when includeImages=true.
 */
export async function smartBrowse(
  query: string,
  options: {
    includeImages?: boolean;
    includeAnswer?: boolean;
    maxResults?: number;
    searchDepth?: 'basic' | 'advanced';
    topic?: 'general' | 'news' | 'finance';
  } = {}
): Promise<BrowseResponse> {
  if (!IS_SERVER) {
    // Client-side: delegate to /api/search proxy
    const res = await fetch('/api/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, ...options }),
    });
    if (!res.ok) return { query, results: [], source: 'fallback' };
    return res.json();
  }

  let primary: BrowseResponse | null = null;

  // 1. Try Tavily
  try {
    primary = await tavilySearch(query, options);
  } catch (err) {
    console.warn('[webBrowser] Tavily failed, falling back to Serper:', (err as Error).message);
  }

  // 2. Fall back to Serper
  if (!primary || !primary.results.length) {
    try {
      primary = await serperSearch(query, options.maxResults);
    } catch (err) {
      console.warn('[webBrowser] Serper also failed:', (err as Error).message);
      return { query, results: [], source: 'fallback' };
    }
  }

  // 3. Enrich with Serper images if Tavily returned none
  if (options.includeImages !== false && (!primary.images || !primary.images.length)) {
    try {
      primary.images = await serperImageSearch(query, 4);
    } catch {
      // non-fatal
    }
  }

  return primary;
}

// ─── Format citations for LLM injection ──────────────────────────────────────

/**
 * Builds a compact source-grounded context string for LLM system prompt injection.
 * Hard-capped at maxChars to prevent payload overflow.
 */
export function formatBrowseContext(res: BrowseResponse, maxChars = 6000): string {
  if (!res.results.length && !res.answer) return '';

  const lines: string[] = [];

  if (res.answer) {
    lines.push(`## Direct Answer\n${res.answer}\n`);
  }

  lines.push('## Web Search Results');
  for (const [i, r] of res.results.entries()) {
    lines.push(`${i + 1}. **${r.title}** — ${r.domain}\n   ${r.snippet}\n   Source: ${r.url}`);
  }

  const raw = lines.join('\n');
  return raw.length > maxChars ? raw.slice(0, maxChars) + '\n... [truncated]' : raw;
}
