/**
 * webSearch.js — Unified Web Search & Real-Image Grounding Adapter
 * ================================================================
 * - Smart Intent: delegates to searchClassifier.js (skips greetings, catches URLs/live info/photos)
 * - Server: uses Tavily + Serper (webBrowserCore.js) first, falling back to DDG/Wikipedia/News RSS
 * - Browser: calls /api/search proxy for Tavily + Serper results + images
 */

import { classifySearchIntent, shouldAutoWebSearch as classifyShouldSearch, wantsWebImages } from '../lib/search/searchClassifier.js';

const SEARCH_CACHE = new Map();
const CACHE_TTL_MS = 5 * 60 * 1000;
const IS_SERVER = typeof window === 'undefined';

export { classifySearchIntent, wantsWebImages };

export function shouldAutoWebSearch(prompt = '', options = {}) {
  return classifyShouldSearch(prompt, options);
}

function decodeHtmlEntities(str = '') {
  return String(str)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num) || 32))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16) || 32));
}

function stripTags(html = '') {
  return decodeHtmlEntities(
    String(html)
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  ).replace(/\s+/g, ' ').trim();
}

function verifiedResult(title, snippet, rawUrl) {
  try {
    let url = new URL(String(rawUrl || '').trim());
    if (/^(?:www\.|html\.|lite\.)?duckduckgo\.com$/i.test(url.hostname) && url.pathname === '/l/') {
      const destination = url.searchParams.get('uddg');
      if (!destination) return null;
      url = new URL(destination);
    }
    const host = url.hostname.toLowerCase();
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      !host ||
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host === '0.0.0.0' ||
      /^127\.|^10\.|^192\.168\.|^169\.254\.|^172\.(?:1[6-9]|2\d|3[01])\./.test(host) ||
      /^(?:www\.|html\.|lite\.)?duckduckgo\.com$/i.test(host)
    ) {
      return null;
    }
    return {
      title: stripTags(title || host).slice(0, 140) || host,
      domain: host.replace(/^www\./, ''),
      snippet: stripTags(snippet || '').slice(0, 500),
      url: url.href
    };
  } catch {
    return null;
  }
}

function withTimeoutSignal(externalSignal, ms = 6_500) {
  const timeoutSignal = AbortSignal.timeout ? AbortSignal.timeout(ms) : undefined;
  if (externalSignal && timeoutSignal && AbortSignal.any) {
    return AbortSignal.any([externalSignal, timeoutSignal]);
  }
  return externalSignal || timeoutSignal;
}

async function fetchDuckDuckGoInstant(query, signal) {
  const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
  const res = await fetch(url, { signal: withTimeoutSignal(signal, 5_000) });
  if (!res.ok) throw new Error(`DDG Instant HTTP ${res.status}`);
  const data = await res.json();
  const results = [];
  const add = (title, snippet, rawUrl) => {
    const source = verifiedResult(title, snippet, rawUrl);
    if (source && !results.some(item => item.url === source.url)) results.push(source);
  };
  add(data.Heading || query, data.AbstractText, data.AbstractURL);
  const visitTopics = topics => {
    for (const topic of Array.isArray(topics) ? topics : []) {
      if (topic.FirstURL && topic.Text) add(topic.Text.split(' - ')[0], topic.Text, topic.FirstURL);
      if (Array.isArray(topic.Topics)) visitTopics(topic.Topics);
      if (results.length >= 6) return;
    }
  };
  visitTopics(data.RelatedTopics);
  visitTopics(data.Results);
  return results.slice(0, 6);
}

async function fetchWikipediaSearch(query, signal) {
  const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=4&format=json&utf8=1&origin=*`;
  const res = await fetch(url, { signal: withTimeoutSignal(signal, 5_000) });
  if (!res.ok) throw new Error(`Wikipedia HTTP ${res.status}`);
  const data = await res.json();
  const items = Array.isArray(data?.query?.search) ? data.query.search : [];
  return items
    .map(item => verifiedResult(
      item.title,
      item.snippet,
      `https://en.wikipedia.org/wiki/${encodeURIComponent(String(item.title || '').replace(/\s+/g, '_'))}`
    ))
    .filter(Boolean);
}

async function fetchDuckDuckGoHtml(query, signal) {
  const res = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, {
    method: 'GET',
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; ZuloraSearchBot/2.0; +https://zulora.in)',
      'Accept': 'text/html,application/xhtml+xml'
    },
    signal: withTimeoutSignal(signal, 6_000)
  });
  if (!res.ok) throw new Error(`DDG HTML HTTP ${res.status}`);
  const html = await res.text();
  const results = [];
  const blockRegex = /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]{0,800}?(?:<a[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>|<div[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/div>)?/gi;
  let match;
  while ((match = blockRegex.exec(html)) !== null && results.length < 6) {
    const rawHref = decodeHtmlEntities(match[1]);
    const source = verifiedResult(match[2], match[3] || match[4] || '', rawHref);
    if (source && !results.some(r => r.url === source.url)) results.push(source);
  }
  return results;
}

async function fetchGoogleNewsRss(query, signal) {
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-US&gl=US&ceid=US:en`;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ZuloraSearchBot/2.0)' },
    signal: withTimeoutSignal(signal, 5_000)
  });
  if (!res.ok) throw new Error(`Google News RSS HTTP ${res.status}`);
  const xml = await res.text();
  const items = [];
  const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
  let m;
  while ((m = itemRegex.exec(xml)) !== null && items.length < 5) {
    const block = m[1];
    const title = block.match(/<title><!\[CDATA\[([\s\S]*?)\]\]><\/title>|<title>([\s\S]*?)<\/title>/i);
    const link = block.match(/<link>([\s\S]*?)<\/link>/i);
    const pubDate = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i);
    const desc = block.match(/<description>([\s\S]*?)<\/description>/i);
    const titleText = stripTags(title?.[1] || title?.[2] || '');
    const snippetText = [pubDate?.[1] ? `[${stripTags(pubDate[1])}]` : '', stripTags(desc?.[1] || '')].filter(Boolean).join(' ');
    const source = verifiedResult(titleText, snippetText, link?.[1] || '');
    if (source && !items.some(i => i.url === source.url)) items.push(source);
  }
  return items;
}

async function fetchServerSearchApi(query, options = {}) {
  if (IS_SERVER) return null;
  const res = await fetch('/api/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query,
      includeImages: true,
      wantsImages: Boolean(options.wantsImages),
      urls: options.urls || []
    }),
    signal: withTimeoutSignal(options.signal, 12_000)
  });
  if (!res.ok) throw new Error(`Server search HTTP ${res.status}`);
  return res.json();
}

/**
 * Perform live web + image search via Tavily/Serper (with clean DDG/Wiki fallback).
 * Returns: { results, images, extracts, context, answer, source }
 */
export async function webSearch(query, { signal, wantsImages = false, urls = [], includeImages = true } = {}) {
  const cleanQuery = String(query || '').trim();
  const cacheKey = `${cleanQuery.toLowerCase()}|${wantsImages ? 'img' : 'txt'}|${(urls || []).join(',')}`;
  if (!cleanQuery) return { results: [], images: [], extracts: [], context: '' };

  const cached = SEARCH_CACHE.get(cacheKey);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) return cached.data;

  // 1. Primary path: Tavily + Serper via webBrowserCore on server, or /api/search from browser
  if (IS_SERVER) {
    try {
      const { smartBrowse, formatBrowseContext } = await import('../lib/search/webBrowserCore.js');
      const browseData = await smartBrowse(cleanQuery, {
        signal,
        wantsImages: wantsImages || wantsWebImages(cleanQuery),
        includeImages,
        urls
      });
      if (browseData.results?.length || browseData.extracts?.length || browseData.images?.length) {
        const resultObj = {
          results: browseData.results || [],
          images: browseData.images || [],
          extracts: browseData.extracts || [],
          answer: browseData.answer || '',
          source: browseData.source || 'tavily',
          context: formatBrowseContext(browseData, 5000)
        };
        SEARCH_CACHE.set(cacheKey, { ts: Date.now(), data: resultObj });
        return resultObj;
      }
    } catch (err) {
      if (signal?.aborted) throw err;
      console.warn('[webSearch] Tavily/Serper path failed, using fallback:', err?.message || err);
    }
  } else {
    try {
      const serverData = await fetchServerSearchApi(cleanQuery, { signal, wantsImages, urls });
      if (serverData && (serverData.results?.length || serverData.images?.length)) {
        const resultObj = {
          results: serverData.results || [],
          images: serverData.images || [],
          extracts: serverData.extracts || [],
          answer: serverData.answer || '',
          source: serverData.source || 'api',
          context: serverData.context || ''
        };
        SEARCH_CACHE.set(cacheKey, { ts: Date.now(), data: resultObj });
        return resultObj;
      }
    } catch (err) {
      if (signal?.aborted) throw err;
    }
  }

  // 2. Fallback: DDG / News RSS / Wikipedia
  const merged = [];
  const pushUnique = (list = []) => {
    for (const item of list) {
      if (item?.url && !merged.some(existing => existing.url === item.url)) merged.push(item);
    }
  };

  const settled = await Promise.allSettled([
    ...(IS_SERVER ? [fetchDuckDuckGoHtml(cleanQuery, signal), fetchGoogleNewsRss(cleanQuery, signal)] : []),
    fetchWikipediaSearch(cleanQuery, signal),
    fetchDuckDuckGoInstant(cleanQuery, signal)
  ]);
  for (const outcome of settled) {
    if (outcome.status === 'fulfilled') pushUnique(outcome.value);
  }

  const results = merged.slice(0, 6);
  const context = results.length
    ? `LIVE WEB SEARCH SOURCES for "${cleanQuery}" (cite inline as [1], [2]):\n` +
      results.map((r, i) => `[${i + 1}] ${r.title} (${r.domain})\n${r.snippet || 'No preview available.'}\nURL: ${r.url}`).join('\n\n').slice(0, 4800)
    : '';

  const data = { results, images: [], extracts: [], context, source: 'fallback' };
  if (results.length) SEARCH_CACHE.set(cacheKey, { ts: Date.now(), data });
  return data;
}

export function formatCitations(results = []) {
  if (!results.length) return '';
  return '\n\n---\n### Sources\n' + results.slice(0, 8).map((r, i) => {
    const hostname = (() => {
      try { return new URL(r.url).hostname.replace(/^www\./, ''); } catch { return r.url; }
    })();
    return `${i + 1}. [${r.title || hostname}](${r.url}) *(${hostname})*`;
  }).join('\n');
}

export default {
  webSearch,
  formatCitations,
  shouldAutoWebSearch,
  classifySearchIntent,
  wantsWebImages
};
