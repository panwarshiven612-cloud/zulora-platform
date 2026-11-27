import { webSearch } from '../../src/services/webSearch.js';

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  const rawQuery = req.method === 'POST'
    ? (req.body?.q ?? req.body?.query ?? '')
    : (req.query?.q ?? req.query?.query ?? '');
  const query = String(rawQuery || '').trim();

  if (!query) {
    return res.status(400).json({ error: 'Search query (q) is required.', results: [], context: '' });
  }

  try {
    const controller = new AbortController();
    req.once?.('aborted', () => controller.abort());
    const data = await webSearch(query, { signal: controller.signal, fetchSnippets: true });
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({
      query,
      results: data.results || [],
      context: data.context || ''
    });
  } catch (err) {
    console.warn('[SearchAPI] Search failed:', err?.message || err);
    return res.status(200).json({ query, results: [], context: '' });
  }
}
