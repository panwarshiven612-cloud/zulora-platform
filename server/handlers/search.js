import { smartBrowse, formatBrowseContext } from '../../src/lib/search/webBrowserCore.js';
import { webSearch } from '../../src/services/webSearch.js';

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }

  const rawQuery = req.method === 'POST'
    ? (body?.q ?? body?.query ?? '')
    : (req.query?.q ?? req.query?.query ?? '');
  const query = String(rawQuery || '').trim();

  if (!query) {
    return res.status(400).json({ error: 'Search query (q) is required.', results: [], images: [], context: '' });
  }

  try {
    const controller = new AbortController();
    req.once?.('aborted', () => controller.abort());

    const browseOut = await smartBrowse(query, {
      signal: controller.signal,
      includeAnswer: body?.includeAnswer !== false,
      includeImages: body?.includeImages !== false,
      wantsImages: Boolean(body?.wantsImages),
      urls: Array.isArray(body?.urls) ? body.urls : undefined,
      maxResults: Number(body?.maxResults) || 6,
      searchDepth: body?.searchDepth || 'advanced'
    });

    if (browseOut.results?.length || browseOut.images?.length || browseOut.extracts?.length) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json({
        query,
        answer: browseOut.answer || '',
        results: browseOut.results || [],
        extracts: browseOut.extracts || [],
        images: browseOut.images || [],
        context: formatBrowseContext(browseOut, 5000),
        source: browseOut.source || 'tavily'
      });
    }

    const legacy = await webSearch(query, { signal: controller.signal });
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({
      query,
      results: legacy.results || [],
      images: legacy.images || [],
      context: legacy.context || '',
      source: legacy.source || 'fallback'
    });
  } catch (err) {
    console.warn('[SearchAPI] Search failed:', err?.message || err);
    return res.status(200).json({ query, results: [], images: [], context: '' });
  }
}
