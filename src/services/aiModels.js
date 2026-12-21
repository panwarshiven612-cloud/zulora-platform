export const GEMINI_MODELS = Object.freeze([
  { id: 'gemini-4-hydrogen', label: 'Zulora 4 Hydrogen', tier: 'flagship', speed: 'deep' },
  { id: 'gemini-helium', label: 'Zulora Helium', tier: 'flagship', speed: 'deep' },
  { id: 'gemini-3.8-flash', label: 'Zulora 3.8 Flash', tier: 'stable', speed: 'fast' },
  { id: 'gemini-3.5-flash-lite', label: 'Zulora 3.5 Flash Lite', tier: 'stable', speed: 'fast' },
  { id: 'gemini-3.6-flash', label: 'Zulora 3.6 Flash', tier: 'stable', speed: 'fast' },
  { id: 'gemini-3.1-flash-lite', label: 'Zulora 3.1 Flash Lite', tier: 'stable', speed: 'fast' }
]);

export const GEMINI_HYDROGEN_MODEL_ID = 'gemini-4-hydrogen';
export const GEMINI_HELIUM_MODEL_ID = 'gemini-helium';
export const GEMINI_FLASH_MODEL_ID = 'gemini-3.8-flash';
export const GEMINI_FAST_MODEL_ID = 'gemini-3.5-flash-lite';
export const GEMINI_BEST_MODEL_ID = 'gemini-4-hydrogen';
export const GEMINI_PRO_MODEL_ID = 'gemini-3.8-flash';
export const GEMINI_PRO_MODEL_FALLBACKS = Object.freeze([
  'gemini-4-hydrogen',
  'gemini-helium',
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite'
]);

export const GEMINI_MODEL_FALLBACKS = Object.freeze([
  'gemini-3.8-flash',
  'gemini-3.5-flash-lite'
]);

const GEMINI_MODEL_IDS = new Set(GEMINI_MODELS.map(model => model.id));

export function toGeminiInlineData(attachment) {
  const source = String(attachment?.base64 || attachment?.url || '');
  const match = source.match(/^data:([^;,]+);base64,([A-Za-z0-9+/=\r\n]+)$/i);
  let mimeType = String(attachment?.mimeType || match?.[1] || '').toLowerCase().trim();
  if (mimeType === 'image/jpg') mimeType = 'image/jpeg';

  const rawData = match
    ? match[2].replace(/\s/g, '')
    : (attachment?.data ? String(attachment.data).replace(/\s/g, '') : '');

  if (!rawData || !(/^(?:image\/(?:png|jpeg|webp|gif|heic|heif)|application\/pdf|video\/(?:mp4|webm|mpeg|quicktime))$/i.test(mimeType))) {
    return null;
  }
  return { mimeType, data: rawData };
}

export function normalizeGeminiModelId(value) {
  const id = String(value || '').trim().toLowerCase();
  return GEMINI_MODEL_IDS.has(id) ? id : null;
}

export function estimateTextTokens(value) {
  return Math.max(0, Math.ceil(String(value || '').length / 4));
}

/**
 * Strict image generation & media viewing intent detection.
 * Excludes inline technical diagrams/charts/ray diagrams/schematics which should
 * render cleanly inline as HTML/SVG instead of calling an image generator.
 */
export function isImageGenIntent(value) {
  const p = String(value || '').trim().toLowerCase();
  if (!p) return false;

  // Negative checks: real-world web photo lookup, explanations, code, or technical/scientific diagrams
  if (/\b(?:how to|explain|what is|why is|code an? image|html image|img tag|read image|ocr|analy[sz]e(?:\s+this)?\s+image|describe(?:\s+this)?\s+image|extract text|what(?:'s| is) in (?:this|the) image|diagram|flowchart|flow\s*chart|schematic|waveform|oscilloscope|ray\s+diagram|circuit|architecture\s+diagram|block\s+diagram|real\s+(?:[\w-]+\s+){0,2}(?:photo|picture|image|pic|snapshot)s?|(?:original|actual|authentic|nasa|spacex|wikipedia|google|live|web|internet)\s+(?:[\w-]+\s+){0,2}(?:photo|picture|image)s?|photo\s*realistic\s+like\s+original|(?:find|search)\s+(?:real\s+)?(?:photo|picture|image)s?)\b/i.test(p)) {
    return false;
  }

  // 1. Explicit triggers: "show image", "photo of", "picture of", "generate image", "create image", "draw image", "ai image"
  if (/\b(?:show\s+(?:me\s+)?(?:an?\s+)?(?:ai\s+)?image|photo\s+of|picture\s+of|image\s+of|generate\s+(?:an?\s+)?(?:ai\s+|flux\s+|4k\s+|hd\s+)?(?:image|photo|picture|art|poster|wallpaper|logo)|create\s+(?:an?\s+)?(?:ai\s+|4k\s+|hd\s+)?(?:image|photo|picture|art|poster|wallpaper|logo)|draw\s+(?:an?\s+)?(?:image|picture|portrait|sketch)|make\s+(?:an?\s+)?(?:ai\s+|4k\s+|hd\s+)?(?:image|photo|picture|wallpaper|poster|logo)|paint\s+(?:an?\s+)?(?:image|picture|portrait)|imagine\s+(?:a|an)\b)\b/i.test(p)) {
    return true;
  }

  // 2. "Show [anything] image/photo/picture"
  if (/\bshow\s+(?:me\s+)?.*?\b(?:image|photo|picture|wallpaper|artwork|portrait|drawing|sketch)\b/i.test(p)) {
    return true;
  }

  // 3. "[action] ... [image keyword]"
  if (/\b(?:generate|create|render|draw|paint|design|sketch|make)\b.*?\b(?:image|photo|picture|wallpaper|illustration|artwork|portrait|logo|avatar|drawing)\b/i.test(p)) {
    return true;
  }

  // 4. "Photo of ...", "Picture of ...", "Image of ..." anywhere
  if (/\b(?:photo|picture|image|illustration|painting|wallpaper)\s+of\b/i.test(p)) {
    return true;
  }

  // 5. Short queries ending with image keyword
  const words = p.split(/\s+/);
  if (words.length <= 6 && /\b(?:image|photo|picture|wallpaper|artwork)$/i.test(p)) {
    return true;
  }

  return false;
}

export function isCodeGenerationPrompt(value) {
  if (isImageGenIntent(value)) return false;
  return /(?:\bcode\b|\bhtml\b|\bcss\b|\bjavascript\b|\btypescript\b|\breact\b|\bfunction\b|\bfrontend\b|\bweb development\b|\bthree\.?js\b|\bwebgl\b|\b3d\s*(?:game|scene|world|animation|physics|simulation|model)\b|\b(?:game|physics)\s*(?:engine|loop|simulation)\b|\bbuild\s+(?:a\s+|an\s+|me\s+)?(?:[\w-]+\s+){0,4}(?:website|web\s*app|application|app|site|ui|tool|dashboard|portfolio|landing\s+page|game|3d\s*\w+|animation|simulation)\b|\bwebsite\b|\bwebpage\b|\bweb app\b|\blanding page\b|\bportfolio\b|\binteractive app\b|\bcomplete application\b)/i.test(String(value || ''));
}

export function isWebsiteGenerationPrompt(value) {
  const prompt = String(value || '');
  return /\b(?:build|create|make|design|develop|generate|code)\b.{0,80}\b(?:website|web\s*site|webpage|landing\s+page|web\s+app|portfolio|dashboard|saas|site|3d\s*game|game|three\.?js|webgl|animation|motion\s+scene|simulation)\b/i.test(prompt)
    || /\b(?:website|webpage|landing\s+page|portfolio|3d\s*game|webgl)\b.{0,70}\b(?:from\s+scratch|with\s+html|single[- ]file|responsive|interactive|full)\b/i.test(prompt);
}
