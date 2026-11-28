/**
 * webBrowserCore.js — Live Tavily + Serper Web Search, Page Reader & Image Search
 * ===============================================================================
 * Server-side only key access (process.env.TAVILY_API_KEY / process.env.SERPER_API_KEY).
 * Never exposes keys to browser bundles; client calls fall back to POST /api/search.
 */

import { classifySearchIntent } from './searchClassifier.js';

const IS_SERVER = typeof window === 'undefined';
const TAVILY_BASE = 'https://api.tavily.com';
const SERPER_BASE = 'https://google.serper.dev';

const CACHE = new Map();
const CACHE_TTL_MS = 4 * 60 * 1000;

function readServerEnv(name) {
  if (!IS_SERVER || typeof process === 'undefined' || !process.env) return '';
  return String(process.env[name] || '').trim();
}

export function getDomain(url = '') {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return String(url || '');
  }
}

export function sanitizeText(text = '', maxLen = 480) {
  return String(text || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[^\x20-\x7E\u00A0-\uFFFF]/g, '')
    .trim()
    .slice(0, maxLen);
}

function isSafeHttpUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || '').trim());
    const host = u.hostname.toLowerCase();
    if (!['http:', 'https:'].includes(u.protocol) || !host) return false;
    if (host === 'localhost' || host.endsWith('.local') || /^127\.|^10\.|^192\.168\.|^169\.254\./.test(host)) return false;
    return u.href;
  } catch {
    return '';
  }
}

function mergeTimeoutSignal(externalSignal, timeoutMs) {
  const timeoutSignal = AbortSignal.timeout ? AbortSignal.timeout(timeoutMs) : undefined;
  if (externalSignal && timeoutSignal && AbortSignal.any) {
    return AbortSignal.any([externalSignal, timeoutSignal]);
  }
  return externalSignal || timeoutSignal;
}

/**
 * Primary web search via Tavily (search_depth: "advanced", include_answer, include_images).
 */
export async function tavilySearch(query, options = {}) {
  if (!IS_SERVER) throw new Error('tavilySearch must only be called server-side.');
  const apiKey = readServerEnv('TAVILY_API_KEY');
  if (!apiKey || apiKey === 'your_tavily_key_here') throw new Error('TAVILY_API_KEY not configured.');

  const payload = {
    api_key: apiKey,
    query: String(query || '').slice(0, 320),
    search_depth: options.searchDepth || 'advanced',
    include_answer: options.includeAnswer !== false,
    include_images: options.includeImages !== false,
    max_results: Math.min(Number(options.maxResults) || 6, 8),
    topic: options.topic || 'general'
  };

  const res = await fetch(`${TAVILY_BASE}/search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: mergeTimeoutSignal(options.signal, 11_000)
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Tavily HTTP ${res.status}: ${errText.slice(0, 160)}`);
  }

  const data = await res.json();
  const results = (Array.isArray(data.results) ? data.results : [])
    .map(item => {
      const url = isSafeHttpUrl(item.url);
      if (!url) return null;
      return {
        title: sanitizeText(item.title || getDomain(url), 140),
        url,
        domain: getDomain(url),
        snippet: sanitizeText(item.content || '', 500),
        score: item.score,
        publishedDate: item.published_date
      };
    })
    .filter(Boolean);

  const images = (Array.isArray(data.images) ? data.images : [])
    .map(img => {
      const rawUrl = typeof img === 'string' ? img : img?.url;
      const url = isSafeHttpUrl(rawUrl);
      if (!url) return null;
      return {
        url,
        title: typeof img === 'object' ? sanitizeText(img.description || '', 120) : '',
        domain: getDomain(url),
        sourceUrl: url
      };
    })
    .filter(Boolean);

  return {
    answer: data.answer ? sanitizeText(data.answer, 900) : undefined,
    results,
    images,
    citations: results.map(r => r.url),
    query,
    source: 'tavily'
  };
}

/**
 * Extracts full readable text from explicit URLs via Tavily Extract.
 */
export async function tavilyExtract(urls = [], options = {}) {
  if (!IS_SERVER) throw new Error('tavilyExtract must only be called server-side.');
  const apiKey = readServerEnv('TAVILY_API_KEY');
  if (!apiKey || apiKey === 'your_tavily_key_here') throw new Error('TAVILY_API_KEY not configured.');

  const safeUrls = (Array.isArray(urls) ? urls : []).map(isSafeHttpUrl).filter(Boolean).slice(0, 5);
  if (!safeUrls.length) return { extracts: [], failedUrls: [] };

  const res = await fetch(`${TAVILY_BASE}/extract`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ api_key: apiKey, urls: safeUrls }),
    signal: mergeTimeoutSignal(options.signal, 14_000)
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Tavily extract HTTP ${res.status}: ${errText.slice(0, 160)}`);
  }

  const data = await res.json();
  const extracts = (Array.isArray(data.results) ? data.results : [])
    .map(item => {
      const url = isSafeHttpUrl(item.url);
      if (!url) return null;
      return {
        url,
        title: sanitizeText(item.title || getDomain(url), 140),
        content: sanitizeText(item.raw_content || item.content || '', 1400),
        domain: getDomain(url)
      };
    })
    .filter(Boolean);

  return {
    extracts,
    failedUrls: (Array.isArray(data.failed_results) ? data.failed_results : []).map(f => f.url).filter(Boolean)
  };
}

/**
 * Retrieves real web photos via Serper Google Image Search.
 */
export async function serperImageSearch(query, num = 6, options = {}) {
  if (!IS_SERVER) throw new Error('serperImageSearch must only be called server-side.');
  const apiKey = readServerEnv('SERPER_API_KEY');
  if (!apiKey || apiKey === 'your_serper_key_here') return [];

  try {
    const res = await fetch(`${SERPER_BASE}/images`, {
      method: 'POST',
      headers: { 'X-API-KEY': apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ q: String(query || '').slice(0, 260), num: Math.min(Number(num) || 6, 8) }),
      signal: mergeTimeoutSignal(options.signal, 8_000)
    });
    if (!res.ok) return [];
    const data = await res.json();
    return (Array.isArray(data.images) ? data.images : [])
      .map(img => {
        const url = isSafeHttpUrl(img.imageUrl);
        if (!url) return null;
        const link = isSafeHttpUrl(img.link) || url;
        return {
          url,
          thumbnailUrl: isSafeHttpUrl(img.thumbnailUrl) || url,
          title: sanitizeText(img.title || '', 120),
          source: sanitizeText(img.source || '', 80),
          domain: getDomain(link || url),
          sourceUrl: link
        };
      })
      .filter(Boolean)
      .slice(0, num);
  } catch {
    return [];
  }
}

/**
 * Fallback Google Web Search via Serper.
 */
export async function serperSearch(query, num = 6, options = {}) {
  if (!IS_SERVER) throw new Error('serperSearch must only be called server-side.');
  const apiKey = readServerEnv('SERPER_API_KEY');
  if (!apiKey || apiKey === 'your_serper_key_here') throw new Error('SERPER_API_KEY not configured.');

  const res = await fetch(`${SERPER_BASE}/search`, {
    method: 'POST',
    headers: { 'X-API-KEY': apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ q: String(query || '').slice(0, 260), num: Math.min(Number(num) || 6, 8) }),
    signal: mergeTimeoutSignal(options.signal, 9_000)
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Serper HTTP ${res.status}: ${errText.slice(0, 160)}`);
  }

  const data = await res.json();
  const answerText = data.answerBox?.answer || data.answerBox?.snippet || data.knowledgeGraph?.description;
  const results = (Array.isArray(data.organic) ? data.organic : [])
    .map(item => {
      const url = isSafeHttpUrl(item.link);
      if (!url) return null;
      return {
        title: sanitizeText(item.title || getDomain(url), 140),
        url,
        domain: getDomain(url),
        snippet: sanitizeText(item.snippet || '', 480),
        score: item.position ? 1 / item.position : undefined,
        publishedDate: item.date
      };
    })
    .filter(Boolean);

  const images = (Array.isArray(data.images) ? data.images : [])
    .map(img => {
      const url = isSafeHttpUrl(img.imageUrl);
      if (!url) return null;
      return {
        url,
        title: sanitizeText(img.title || '', 120),
        domain: getDomain(img.link || url),
        sourceUrl: isSafeHttpUrl(img.link) || url
      };
    })
    .filter(Boolean);

  return {
    answer: answerText ? sanitizeText(answerText, 800) : undefined,
    results,
    images,
    citations: results.map(r => r.url),
    query,
    source: 'serper'
  };
}

/**
 * Unified smart browse:
 * - On browser: calls POST /api/search proxy cleanly
 * - On server: runs Tavily search (+ /extract for explicit URLs) with Serper fallback & real web images
 */
export async function smartBrowse(query, options = {}) {
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery) return { query: '', results: [], images: [], extracts: [], source: 'fallback' };

  if (!IS_SERVER) {
    const res = await fetch('/api/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: cleanQuery, ...options }),
      signal: options.signal
    });
    if (!res.ok) return { query: cleanQuery, results: [], images: [], extracts: [], source: 'fallback' };
    return res.json();
  }

  const intent = classifySearchIntent(cleanQuery, { enableWebSearch: true });
  const targetUrls = Array.isArray(options.urls) && options.urls.length ? options.urls : intent.urls;
  const wantImgSearch = Boolean(options.wantsImages || intent.wantsImages);
  const cacheKey = `${cleanQuery.toLowerCase()}|${targetUrls.join(',')}|${wantImgSearch ? 'img' : 'txt'}`;
  const cached = CACHE.get(cacheKey);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) return cached.data;

  const tasks = {
    tavily: tavilySearch(cleanQuery, {
      includeAnswer: options.includeAnswer !== false,
      includeImages: options.includeImages !== false,
      maxResults: options.maxResults || 6,
      searchDepth: options.searchDepth || 'advanced',
      topic: options.topic || 'general',
      signal: options.signal
    }).catch(err => {
      console.warn('[webBrowser] Tavily search failed:', err?.message || err);
      return null;
    }),
    extracts: targetUrls.length
      ? tavilyExtract(targetUrls, { signal: options.signal }).catch(err => {
          console.warn('[webBrowser] Tavily extract failed:', err?.message || err);
          return { extracts: [] };
        })
      : Promise.resolve({ extracts: [] }),
    serperImages: (wantImgSearch || options.includeImages !== false)
      ? serperImageSearch(cleanQuery, wantImgSearch ? 6 : 4, { signal: options.signal })
      : Promise.resolve([])
  };

  const [tavilyOut, extractOut, serperImagesOut] = await Promise.all([
    tasks.tavily,
    tasks.extracts,
    tasks.serperImages
  ]);

  let primary = tavilyOut;
  if (!primary || !primary.results?.length) {
    try {
      const serperOut = await serperSearch(cleanQuery, options.maxResults || 6, { signal: options.signal });
      if (serperOut?.results?.length) primary = serperOut;
    } catch (err) {
      console.warn('[webBrowser] Serper search failed:', err?.message || err);
    }
  }

  const results = [...(primary?.results || [])];
  const extracts = [...(extractOut?.extracts || [])];

  // Ensure extracted URLs appear in results so users get clickable source links
  for (const ext of extracts) {
    if (ext?.url && !results.some(r => r.url === ext.url)) {
      results.unshift({
        title: ext.title || ext.domain,
        url: ext.url,
        domain: ext.domain,
        snippet: ext.content.slice(0, 480)
      });
    }
  }

  // Merge deduplicated real web images (prefer Serper rich metadata, then Tavily)
  const imageMap = new Map();
  for (const img of [...serperImagesOut, ...(primary?.images || [])]) {
    if (img?.url && !imageMap.has(img.url)) {
      imageMap.set(img.url, img);
    }
  }
  const images = [...imageMap.values()].slice(0, 6);

  const response = {
    answer: primary?.answer,
    results: results.slice(0, 7),
    extracts: extracts.slice(0, 4),
    images,
    citations: results.slice(0, 7).map(r => r.url),
    query: cleanQuery,
    source: primary?.source || (extracts.length ? 'tavily' : 'fallback')
  };

  if (response.results.length || response.extracts.length || response.images.length) {
    CACHE.set(cacheKey, { ts: Date.now(), data: response });
    if (CACHE.size > 100) {
      const firstKey = CACHE.keys().next().value;
      if (firstKey) CACHE.delete(firstKey);
    }
  }

  return response;
}

/**
 * Formats retrieved web search results + page extracts into clean, bounded plain-text context
 * (capped strictly at maxChars so it never overflows LLM prompt/token limits or triggers fallback).
 */
export function formatBrowseContext(res, maxChars = 5000) {
  if (!res) return '';
  const results = Array.isArray(res.results) ? res.results : [];
  const extracts = Array.isArray(res.extracts) ? res.extracts : [];
  const images = Array.isArray(res.images) ? res.images : [];
  if (!results.length && !res.answer && !extracts.length && !images.length) return '';

  const sections = [];
  if (res.answer) {
    sections.push(`WEB SUMMARY: ${sanitizeText(res.answer, 650)}`);
  }

  if (extracts.length) {
    const extractBlock = ['EXTRACTED LIVE PAGE CONTENT:'];
    for (const ext of extracts.slice(0, 2)) {
      extractBlock.push(`- URL: ${ext.url} (${ext.domain})\n  ${sanitizeText(ext.content, 900)}`);
    }
    sections.push(extractBlock.join('\n'));
  }

  if (images.length) {
    const imgBlock = ['RETRIEVED REAL WEB IMAGES (displayed inline to user with source domain badges):'];
    images.slice(0, 4).forEach((img, idx) => {
      imgBlock.push(`- Image ${idx + 1}: ${img.title || img.domain} (${img.domain})`);
    });
    sections.push(imgBlock.join('\n'));
  }

  if (results.length) {
    const usedSoFar = sections.join('\n\n').length;
    const budgetForSources = Math.max(1200, maxChars - usedSoFar - 120);
    const perSnippetCap = Math.min(420, Math.max(180, Math.floor(budgetForSources / Math.min(results.length, 6)) - 140));
    const sourceBlock = ['LIVE WEB SEARCH SOURCES (cite claims as [1], [2] and include clickable links at the end):'];
    results.slice(0, 6).forEach((r, idx) => {
      sourceBlock.push(`[${idx + 1}] ${sanitizeText(r.title, 120)} (${r.domain})\n    ${sanitizeText(r.snippet, perSnippetCap)}\n    URL: ${r.url}`);
    });
    sections.push(sourceBlock.join('\n'));
  }

  const combined = sections.join('\n\n').trim();
  return combined.length > maxChars ? `${combined.slice(0, maxChars)}\n... [truncated]` : combined;
}

export default {
  tavilySearch,
  tavilyExtract,
  serperSearch,
  serperImageSearch,
  smartBrowse,
  formatBrowseContext
};
