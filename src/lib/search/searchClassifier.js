/**
 * searchClassifier.js — Intelligent Search Intent & URL/Image Classifier
 * =======================================================================
 * Shared across Node serverless handlers, Vite client routing, and tests.
 * Zero external dependencies so it executes anywhere safely.
 */

const CASUAL_GREETING_REGEX = /^(?:hi+|h[iî]+|hello+|hey+|heyy+|hlw+|hlo|yo+|sup|hola|namaste|salam|good\s+(?:morning|afternoon|evening|night)|how\s+are\s+you(?:\s+doing)?|how'?s\s+it\s+going|who\s+are\s+you|what\s+are\s+you|what'?s\s+up|thanks|thank\s+you|thx|ty|ok(?:ay)?|cool|nice|great|awesome|bye|goodbye|test|testing)(?:\s+(?:zulora|ai|there|bro|friend))?[!.?,\s]*$/i;

const CODE_OR_FILE_EXTENSIONS = /\.(?:js|jsx|ts|tsx|mjs|cjs|html|htm|css|scss|sass|less|json|md|txt|py|java|cpp|cc|c|h|cs|go|rs|php|rb|sh|yaml|yml|xml|sql|svg|png|jpe?g|webp|gif|mp4|webm|mov|pdf|docx?|xlsx?|csv|zip|apk)$/i;

const PURE_CODE_OR_BUILD_REGEX = /\b(?:write|build|create|code|implement|debug|fix|refactor|generate|design|make)\s+(?:a\s+|an\s+|me\s+)?(?:[\w-]+\s+){0,4}(?:python|javascript|typescript|react|html|css|sql|regex|algorithm|function|component|class|script|website|web\s*app|landing\s+page|portfolio|dashboard|3d\s*game|game|three\.?js|webgl|shader|animation|motion\s*graphic|canvas)\b/i;

const EXPLICIT_SEARCH_REGEX = /\b(?:search\s+(?:the\s+)?(?:web|internet|online|google)|look\s*up|find\s+online|browse|from\s+(?:the\s+)?(?:web|internet)|check\s+online|verify\s+online|live\s+(?:web|info|data|news|updates?)|website\s+info|tell\s+me\s+about\s+[a-z0-9-]+\.[a-z]{2,})\b/i;

const LIVE_FACT_OR_NEWS_REGEX = /\b(?:latest|today|yesterday|tonight|this\s+week|this\s+month|this\s+year|current|currently|right\s+now|recent|recently|breaking|news|headline|headlines|update|updates|release\s+date|launched|launch\s+date|price\s+of|stock\s+price|share\s+price|crypto\s+price|bitcoin\s+price|weather|forecast|temperature\s+(?:in|at|for)|score|live\s+score|match\s+result|winner|who\s+won|standing|rankings?|ceo\s+of|president\s+of|prime\s+minister|founded|owner\s+of|2025|2026|2027|what\s+happened|trending)\b/i;

const PRODUCT_SHOPPING_REGEX = /\b(?:best\s+(?:laptops?|phones?|smartphones?|tablets?|monitors?|headphones?|earbuds?|cameras?|watches?|pcs?|gpus?)|(?:laptops?|phones?|smartphones?)\s+under\s+[₹$€£]?\d[\d,k]*|budget\s+(?:laptops?|phones?|smartphones?|pcs?|builds?)|top\s+\d+\s+(?:laptops?|phones?|smartphones?|products?|websites?|tools?))\b/i;

const REAL_WEB_IMAGE_REGEX = /\b(?:real\s+(?:[\w-]+\s+){0,2}(?:photos?|pictures?|images?|pics?|snapshots?)|(?:original|actual|authentic|nasa|spacex|wikipedia|google|live|web|internet)\s+(?:[\w-]+\s+){0,2}(?:photos?|pictures?|images?)|photo\s*realistic\s+like\s+original|(?:show|find|get|fetch|give)\s+(?:me\s+)?(?:real|actual|original|live|web)\s+(?:photos?|pictures?|images?)\s+(?:of|from)\b)/i;

const KNOWN_TLDS = '(?:com|org|net|io|ai|in|co|dev|app|edu|gov|info|biz|me|tv|xyz|uk|us|de|fr|jp|ca|au|tech|cloud|online|site|store|blog)';

/**
 * Extracts valid HTTP/HTTPS URLs and real website domains (e.g. zulora.in)
 * while ignoring filenames such as index.html, style.css, or script.ts.
 */
export function extractUrlsFromPrompt(prompt = '') {
  const text = String(prompt || '').trim();
  if (!text) return [];

  const urls = [];
  const seenHosts = new Set();

  const pushUrl = (raw) => {
    try {
      const normalized = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
      const u = new URL(normalized);
      const host = u.hostname.toLowerCase();
      if (!host || !host.includes('.') || CODE_OR_FILE_EXTENSIONS.test(u.pathname === '/' ? host : u.pathname)) {
        return;
      }
      if (/^(?:localhost|127\.0\.0\.1|0\.0\.0\.0)$/i.test(host)) return;
      if (!seenHosts.has(u.href)) {
        seenHosts.add(u.href);
        urls.push(u.href);
      }
    } catch {
      // ignore malformed URL candidate
    }
  };

  // 1. Explicit http(s) URLs
  for (const m of text.matchAll(/https?:\/\/[^\s<>"'`)\]]+/gi)) {
    pushUrl(m[0].replace(/[.,!?;:]+$/, ''));
  }

  // 2. Bare website domains like zulora.in, openai.com, science.nasa.gov
  const domainRegex = new RegExp(`\\b([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\\.[a-z0-9-]+)*\\.${KNOWN_TLDS})(\\/[^\\s<>"'\`)\\]]*)?\\b`, 'gi');
  for (const m of text.matchAll(domainRegex)) {
    const candidate = `${m[1]}${m[2] || ''}`.replace(/[.,!?;:]+$/, '');
    if (!CODE_OR_FILE_EXTENSIONS.test(candidate)) {
      pushUrl(candidate);
    }
  }

  return urls.slice(0, 5);
}

/**
 * Detects whether the user wants real-world web photographs / images retrieved.
 */
export function wantsWebImages(prompt = '') {
  const text = String(prompt || '').trim();
  if (!text || CASUAL_GREETING_REGEX.test(text)) return false;
  return REAL_WEB_IMAGE_REGEX.test(text);
}

/**
 * Strips greeting/conversational wrappers to produce a focused web search query.
 */
export function buildCleanSearchQuery(prompt = '', urls = []) {
  const raw = String(prompt || '').replace(/\s+/g, ' ').trim();
  if (!raw) return '';
  if (urls.length && raw.length < 120) return raw;
  return raw
    .replace(/^(?:please\s+|can\s+you\s+|could\s+you\s+|tell\s+me\s+|search\s+(?:the\s+)?(?:web|internet)\s+for\s+)/i, '')
    .trim()
    .slice(0, 320);
}

/**
 * Master search intent classifier.
 * Determines whether to invoke Tavily/Serper search, extract URLs, or fetch real web images.
 */
export function classifySearchIntent(prompt = '', options = {}) {
  const text = String(prompt || '').trim();
  const manualToggle = Boolean(options.enableWebSearch ?? options.webSearch);
  const hasAttachments = Boolean(options.hasAttachments);
  const isCodingOr3D = Boolean(options.isCoding);

  if (!text || text.length < 2) {
    return { shouldSearch: false, wantsImages: false, urls: [], reason: 'empty', query: '' };
  }

  // Never dump web results on greetings/small talk like "Hi" or "Hello"
  if (CASUAL_GREETING_REGEX.test(text)) {
    return { shouldSearch: false, wantsImages: false, urls: [], reason: 'casual-greeting', query: '' };
  }

  // Never run web search on simple arithmetic queries like "what is 12 * 14"
  if (/^(?:what\s+is\s+)?[\d\s+\-*/^().=%?]+$/i.test(text)) {
    return { shouldSearch: false, wantsImages: false, urls: [], reason: 'simple-math', query: '' };
  }

  const urls = extractUrlsFromPrompt(text);
  const wantsImages = wantsWebImages(text);
  const query = buildCleanSearchQuery(text, urls);

  // Explicit URL or website lookup always triggers browsing + page extraction
  if (urls.length > 0) {
    return { shouldSearch: true, wantsImages, urls, reason: 'url-detected', query };
  }

  // Real-world photo search request
  if (wantsImages) {
    return { shouldSearch: true, wantsImages: true, urls: [], reason: 'real-image-request', query };
  }

  // Explicit manual toggle ON (non-greeting)
  if (manualToggle) {
    return { shouldSearch: true, wantsImages: /\b(?:image|photo|picture|visual)\b/i.test(text), urls: [], reason: 'manual-toggle', query };
  }

  // Explicit search request ("search online", "from the internet", "check online")
  if (EXPLICIT_SEARCH_REGEX.test(text)) {
    return { shouldSearch: true, wantsImages: false, urls: [], reason: 'explicit-search', query };
  }

  // Skip web search for pure coding/website/3D game builds unless live info is explicitly requested
  if (!hasAttachments && (isCodingOr3D || PURE_CODE_OR_BUILD_REGEX.test(text))) {
    return { shouldSearch: false, wantsImages: false, urls: [], reason: 'code-or-3d-build', query: '' };
  }

  // Product / shopping / laptop / phone comparisons benefit from live pricing + thumbnail visuals
  if (!hasAttachments && PRODUCT_SHOPPING_REGEX.test(text)) {
    return { shouldSearch: true, wantsImages: true, urls: [], reason: 'product-lookup', query };
  }

  // Live/current facts, news, prices, weather, entities ("tell me about OpenAI", "latest NASA", etc.)
  if (!hasAttachments && LIVE_FACT_OR_NEWS_REGEX.test(text)) {
    return { shouldSearch: true, wantsImages: false, urls: [], reason: 'live-fact-or-news', query };
  }

  // Website / product / company / real-world entity factual questions ("tell me about zulora", "who is ...")
  if (!hasAttachments && /\b(?:tell\s+me\s+about|what\s+is\s+the\s+latest|who\s+is\s+the\s+(?:ceo|founder|owner|president|pm)|latest\s+version|official\s+website)\b/i.test(text)) {
    return { shouldSearch: true, wantsImages: false, urls: [], reason: 'entity-lookup', query };
  }

  return { shouldSearch: false, wantsImages: false, urls: [], reason: 'general-llm', query: '' };
}

export function shouldAutoWebSearch(prompt = '', options = {}) {
  return classifySearchIntent(prompt, options).shouldSearch;
}

export default {
  classifySearchIntent,
  shouldAutoWebSearch,
  wantsWebImages,
  extractUrlsFromPrompt,
  buildCleanSearchQuery
};
