import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifySearchIntent,
  shouldAutoWebSearch,
  wantsWebImages,
  extractUrlsFromPrompt
} from '../lib/search/searchClassifier.js';
import { formatBrowseContext, sanitizeText } from '../lib/search/webBrowserCore.js';
import { isCodeGenerationPrompt, isWebsiteGenerationPrompt, isImageGenIntent } from '../services/aiModels.js';

describe('Zulora AI Search Classifier, Grounding, and Intent Routing Suite', () => {

  it('1. suppresses unnecessary web search on casual greetings and basic math', () => {
    for (const greeting of ['Hi', 'hii!', 'Hello', 'Hey Zulora', 'Good morning', 'Who are you?', 'How are you', 'Thanks!', '2 + 2']) {
      const intent = classifySearchIntent(greeting, { enableWebSearch: true });
      assert.strictEqual(intent.shouldSearch, false, `Expected no web search for "${greeting}"`);
      assert.strictEqual(intent.wantsImages, false);
    }
    assert.strictEqual(shouldAutoWebSearch('Hi'), false);
    assert.strictEqual(shouldAutoWebSearch('Hello'), false);
  });

  it('2. detects live URLs, domains, current events, and real-world photo requests automatically', () => {
    const urlIntent = classifySearchIntent('Tell me about zulora.in from internet');
    assert.strictEqual(urlIntent.shouldSearch, true);
    assert.deepStrictEqual(urlIntent.urls, ['https://zulora.in/']);

    // Ensure code filenames like index.html or app.ts are not treated as live websites
    assert.deepStrictEqual(extractUrlsFromPrompt('Fix the bug in src/index.html and app.ts'), []);

    const photoIntent = classifySearchIntent('Show me real photos of Saturn from NASA');
    assert.strictEqual(photoIntent.shouldSearch, true);
    assert.strictEqual(photoIntent.wantsImages, true);
    assert.strictEqual(wantsWebImages('Make it photo realistic like original'), true);

    const newsIntent = classifySearchIntent('What are the latest AI breakthroughs in 2026?');
    assert.strictEqual(newsIntent.shouldSearch, true);
  });

  it('3. distinguishes real web photo searches from synthetic AI image generation and boosts 3D/game prompts', () => {
    assert.strictEqual(isImageGenIntent('Show me real photos of Mars'), false);
    assert.strictEqual(isImageGenIntent('Make it photo realistic like original'), false);
    assert.strictEqual(isImageGenIntent('Generate an image of a cyberpunk cat'), true);

    assert.strictEqual(isCodeGenerationPrompt('Build an interactive 3D space shooter game using Three.js'), true);
    assert.strictEqual(isWebsiteGenerationPrompt('Create a 3D Three.js racing game with physics'), true);
  });

  it('4. bounds and sanitizes browse context so payloads never overflow or crash into fallback', () => {
    const hugeSnippet = '<script>alert(1)</script>' + 'x'.repeat(2500);
    const sanitized = sanitizeText(hugeSnippet, 480);
    assert.ok(sanitized.length <= 480);
    assert.ok(!sanitized.includes('<script>'));

    const longBrowse = {
      answer: 'A'.repeat(2000),
      results: Array.from({ length: 8 }, (_, idx) => ({
        title: `Result ${idx + 1}`,
        url: `https://example.com/page-${idx + 1}`,
        domain: 'example.com',
        snippet: 'B'.repeat(1200)
      })),
      images: [
        { url: 'https://science.nasa.gov/saturn.jpg', title: 'Saturn', domain: 'science.nasa.gov' }
      ],
      extracts: [
        { url: 'https://zulora.in/', domain: 'zulora.in', content: 'C'.repeat(3000) }
      ]
    };

    const ctx = formatBrowseContext(longBrowse, 5000);
    assert.ok(ctx.length <= 5040, `Expected context <= 5040 chars, got ${ctx.length}`);
    assert.ok(ctx.includes('https://zulora.in/'));
    assert.ok(ctx.includes('science.nasa.gov'));
  });
});
