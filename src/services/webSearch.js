/**
 * webSearch.js — Live Multi-Source Web Search & Page Snippet Extractor
 * =====================================================================
 * - Server (Node): Queries DuckDuckGo Lite/HTML, Google News RSS, Wikipedia API,
 *   and DuckDuckGo Instant API in parallel, plus fetches clean live page text
 *   snippets from top verified URLs with strict SSRF protection.
 * - Browser: Queries /api/search (live server search) with CORS-safe Wikipedia,
 *   HN Algolia, and DuckDuckGo Instant API fallbacks.
 * - Caching: 5-minute TTL cache to prevent redundant lookups.
 */

const SEARCH_CACHE = new Map();
const CACHE_TTL_MS = 5 * 60 * 1000;
const IS_SERVER = typeof window === 'undefined';

export function shouldAutoWebSearch(prompt = '') {
  const text = String(prompt || '').trim();
  if (!text || text.length < 4) return false;
  return /\b(?:latest|today|yesterday|this week|this month|this year|current|currently|right now|recent|news|headline|update|updates|release date|price of|stock price|weather|score|match|winner|won|2025|2026|2027|search the web|look up|find online|verify online|what happened)\b/i.test(text);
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
      title: stripTags(title || host).slice(0, 180) || host,
      snippet: stripTags(snippet || '').slice(0, 1_200),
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
  const res = await fetch(url, { signal: withTimeoutSignal(signal, 5_500) });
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
  const res = await fetch(url, { signal: withTimeoutSignal(signal, 5_500) });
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
    signal: withTimeoutSignal(signal, 6_500)
  });
  if (!res.ok) throw new Error(`DDG HTML HTTP ${res.status}`);
  const html = await res.text();
  const results = [];
  const blockRegex = /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]{0,800}?(?:<a[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>|<div[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/div>)?/gi;
  let match;
  while ((match = blockRegex.exec(html)) !== null && results.length < 8) {
    const rawHref = decodeHtmlEntities(match[1]);
    const title = match[2];
    const snippet = match[3] || match[4] || '';
    const source = verifiedResult(title, snippet, rawHref);
    if (source && !results.some(r => r.url === source.url)) results.push(source);
  }
  return results;
}

async function fetchGoogleNewsRss(query, signal) {
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-US&gl=US&ceid=US:en`;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ZuloraSearchBot/2.0)' },
    signal: withTimeoutSignal(signal, 5_500)
  });
  if (!res.ok) throw new Error(`Google News RSS HTTP ${res.status}`);
  const xml = await res.text();
  const items = [];
  const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
  let m;
  while ((m = itemRegex.exec(xml)) !== null && items.length < 6) {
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

async function fetchHnAlgolia(query, signal) {
  const url = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(query)}&hitsPerPage=4`;
  const res = await fetch(url, { signal: withTimeoutSignal(signal, 4_500) });
  if (!res.ok) return [];
  const data = await res.json();
  return (Array.isArray(data?.hits) ? data.hits : [])
    .map(hit => verifiedResult(hit.title || hit.story_title, hit.story_text || `HN discussion (${hit.points || 0} points)`, hit.url || `https://news.ycombinator.com/item?id=${hit.objectID}`))
    .filter(Boolean);
}

async function extractLivePageSnippet(source, signal) {
  if (!IS_SERVER || !source?.url) return source;
  // Skip redirect-only domains that require JS to resolve
  if (/news\.google\.com/i.test(source.url)) return source;
  try {
    const res = await fetch(source.url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; ZuloraSearchBot/2.0)',
        'Accept': 'text/html,application/xhtml+xml,text/plain'
      },
      signal: withTimeoutSignal(signal, 3_500)
    });
    if (!res.ok) return source;
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('text/html') && !contentType.includes('text/plain')) return source;
    const rawHtml = (await res.text()).slice(0, 120_000);
    // Extract meaningful paragraphs
    const pMatches = [...rawHtml.matchAll(/<p[^>]*>([\s\S]{40,900}?)<\/p>/gi)]
      .map(m => stripTags(m[1]))
      .filter(t => t.length >= 40 && !/cookie|privacy policy|accept all|subscribe|javascript/i.test(t));
    const extracted = pMatches.slice(0, 4).join(' ').slice(0, 1_100);
    if (extracted && extracted.length > (source.snippet || '').length) {
      return { ...source, snippet: extracted };
    }
  } catch {
    // Non-fatal: keep search snippet
  }
  return source;
}

async function fetchServerSearchApi(query, signal) {
  if (IS_SERVER) return [];
  const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`, {
    signal: withTimeoutSignal(signal, 8_000)
  });
  if (!res.ok) throw new Error(`Server search HTTP ${res.status}`);
  const data = await res.json();
  return Array.isArray(data?.results)
    ? data.results.map(r => verifiedResult(r.title, r.snippet, r.url)).filter(Boolean)
    : [];
}

/**
 * Perform a multi-source live web search and return { results, context }
 * results: Array<{ title, snippet, url }>
 * context: string for injecting into LLM prompt
 */
export async function webSearch(query, { signal, fetchSnippets = IS_SERVER } = {}) {
  const cleanQuery = String(query || '').trim();
  const cacheKey = cleanQuery.toLowerCase();
  if (!cacheKey) return { results: [], context: '' };

  const cached = SEARCH_CACHE.get(cacheKey);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) return cached.data;

  const merged = [];
  const pushUnique = (list = []) => {
    for (const item of list) {
      if (item?.url && !merged.some(existing => existing.url === item.url)) {
        merged.push(item);
      }
    }
  };

  if (IS_SERVER) {
    const settled = await Promise.allSettled([
      fetchDuckDuckGoHtml(cleanQuery, signal),
      fetchGoogleNewsRss(cleanQuery, signal),
      fetchWikipediaSearch(cleanQuery, signal),
      fetchDuckDuckGoInstant(cleanQuery, signal)
    ]);
    for (const outcome of settled) {
      if (outcome.status === 'fulfilled') pushUnique(outcome.value);
    }
  } else {
    // Browser path: prefer /api/search so Node does HTML + News + snippet extraction cleanly
    try {
      const serverResults = await fetchServerSearchApi(cleanQuery, signal);
      pushUnique(serverResults);
    } catch (e) {
      if (signal?.aborted) throw e;
    }

    if (merged.length < 3) {
      const settled = await Promise.allSettled([
        fetchDuckDuckGoInstant(cleanQuery, signal),
        fetchWikipediaSearch(cleanQuery, signal),
        fetchHnAlgolia(cleanQuery, signal)
      ]);
      for (const outcome of settled) {
        if (outcome.status === 'fulfilled') pushUnique(outcome.value);
      }
    }
  }

  let results = merged.slice(0, 8);
  if (fetchSnippets && IS_SERVER && results.length > 0 && !signal?.aborted) {
    const topEnriched = await Promise.all(
      results.slice(0, 3).map(r => extractLivePageSnippet(r, signal))
    );
    results = [...topEnriched, ...results.slice(3)];
  }

  const context = results.length
    ? `Live web search results for "${cleanQuery}":\n` +
      results.map((r, i) => `[${i + 1}] ${r.title}\n${r.snippet || 'No preview available.'}\nSource: ${r.url}`).join('\n\n')
    : '';

  const data = { results, context };
  if (results.length) SEARCH_CACHE.set(cacheKey, { ts: Date.now(), data });
  return data;
}

/**
 * Format citation links from search results for markdown display.
 */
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
  shouldAutoWebSearch
};
