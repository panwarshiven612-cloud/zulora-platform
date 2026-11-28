/**
 * cleanResponseText.js — Response Math, Formatting & Visual Block Classifier
 * =========================================================================
 * 1. cleanMathAndFormatting(markdown):
 *    Eliminates raw LaTeX delimiters ($...$, $$...$$, \(...\), \[...\]) and
 *    raw commands (\text{...}, \frac{...}{...}, \times, \Omega, etc.) inside
 *    Markdown prose, lists, and tables while preserving code blocks and real
 *    dollar currency ($50, $19.99, $2.5B) verbatim.
 * 2. classifyVisualBlock(code, language, promptContext):
 *    Distinguishes inline Explanation Diagrams ('diagram') from full interactive
 *    Websites / Portfolios / Web Apps ('sandbox') and Motion Videos ('motion').
 */

const SUPERSCRIPTS = {
  '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴',
  '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹',
  '+': '⁺', '-': '⁻', '=': '⁼', '(': '⁽', ')': '⁾',
  'n': 'ⁿ', 'i': 'ⁱ', 'x': 'ˣ', 'y': 'ʸ', 'k': 'ᵏ',
  't': 'ᵗ', 'm': 'ᵐ', 'a': 'ᵃ', 'b': 'ᵇ', 'c': 'ᶜ', 'd': 'ᵈ'
};

const SUBSCRIPTS = {
  '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄',
  '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉',
  '+': '₊', '-': '₋', '=': '₌', '(': '₍', ')': '₎',
  'a': 'ₐ', 'e': 'ₑ', 'o': 'ₒ', 'x': 'ₓ', 'h': 'ₕ',
  'k': 'ₖ', 'l': 'ₗ', 'm': 'ₘ', 'n': 'ₙ', 'p': 'ₚ',
  's': 'ₛ', 't': 'ₜ', 'i': 'ᵢ', 'r': 'ᵣ', 'u': 'ᵤ', 'v': 'ᵥ'
};

const LATEX_SYMBOLS = [
  [/\\leftrightarrow/g, '↔'],
  [/\\Leftrightarrow/g, '⇔'],
  [/\\rightarrow|\\longrightarrow|\\to(?![a-zA-Z])/g, '→'],
  [/\\leftarrow|\\longleftarrow/g, '←'],
  [/\\Rightarrow/g, '⇒'],
  [/\\Leftarrow/g, '⇐'],
  [/\\uparrow/g, '↑'],
  [/\\downarrow/g, '↓'],
  [/\\times/g, '×'],
  [/\\cdot/g, '·'],
  [/\\div/g, '÷'],
  [/\\pm/g, '±'],
  [/\\mp/g, '∓'],
  [/\\approx/g, '≈'],
  [/\\simeq|\\cong/g, '≅'],
  [/\\neq|\\ne(?![a-zA-Z])/g, '≠'],
  [/\\equiv/g, '≡'],
  [/\\leq|\\le(?![a-zA-Z])/g, '≤'],
  [/\\geq|\\ge(?![a-zA-Z])/g, '≥'],
  [/\\ll(?![a-zA-Z])/g, '≪'],
  [/\\gg(?![a-zA-Z])/g, '≫'],
  [/\\propto/g, '∝'],
  [/\\infty/g, '∞'],
  [/\\degree|\\circ(?![a-zA-Z])/g, '°'],
  [/\\angle/g, '∠'],
  [/\\perp/g, '⊥'],
  [/\\parallel/g, '∥'],
  [/\\triangle/g, 'Δ'],
  [/\\Delta/g, 'Δ'],
  [/\\delta/g, 'δ'],
  [/\\Omega/g, 'Ω'],
  [/\\omega/g, 'ω'],
  [/\\Sigma/g, 'Σ'],
  [/\\sigma/g, 'σ'],
  [/\\Pi/g, 'Π'],
  [/\\pi/g, 'π'],
  [/\\Phi/g, 'Φ'],
  [/\\phi|\\varphi/g, 'φ'],
  [/\\Theta/g, 'Θ'],
  [/\\theta/g, 'θ'],
  [/\\Lambda/g, 'Λ'],
  [/\\lambda/g, 'λ'],
  [/\\Gamma/g, 'Γ'],
  [/\\gamma/g, 'γ'],
  [/\\alpha/g, 'α'],
  [/\\beta/g, 'β'],
  [/\\epsilon|\\varepsilon/g, 'ε'],
  [/\\zeta/g, 'ζ'],
  [/\\eta/g, 'η'],
  [/\\iota/g, 'ι'],
  [/\\kappa/g, 'κ'],
  [/\\mu/g, 'μ'],
  [/\\nu/g, 'ν'],
  [/\\xi/g, 'ξ'],
  [/\\rho/g, 'ρ'],
  [/\\tau/g, 'τ'],
  [/\\psi/g, 'ψ'],
  [/\\chi/g, 'χ'],
  [/\\sum/g, '∑'],
  [/\\prod/g, '∏'],
  [/\\int/g, '∫'],
  [/\\oint/g, '∮'],
  [/\\partial/g, '∂'],
  [/\\nabla/g, '∇'],
  [/\\forall/g, '∀'],
  [/\\exists/g, '∃'],
  [/\\in(?![a-zA-Z])/g, '∈'],
  [/\\notin/g, '∉'],
  [/\\subset/g, '⊂'],
  [/\\subseteq/g, '⊆'],
  [/\\cup/g, '∪'],
  [/\\cap/g, '∩'],
  [/\\therefore/g, '∴'],
  [/\\because/g, '∵'],
  [/\\dots|\\ldots|\\cdots/g, '…'],
  [/\\quad|\\qquad/g, '  '],
  [/\\[,;:!]/g, ' '],
  [/\\%/g, '%'],
  [/\\&/g, '&'],
  [/\\#/g, '#'],
  [/\\_/g, '_']
];

function toSuper(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s === '°') return '°';
  const chars = [...s];
  if (chars.every(c => SUPERSCRIPTS[c])) {
    return chars.map(c => SUPERSCRIPTS[c]).join('');
  }
  return `^(${s})`;
}

function toSub(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const chars = [...s];
  if (chars.every(c => SUBSCRIPTS[c])) {
    return chars.map(c => SUBSCRIPTS[c]).join('');
  }
  // Keep readable plain text without bare underscores that can trigger Markdown italics
  return s;
}

function readBalancedBraces(str, startIndex) {
  if (str[startIndex] !== '{') return null;
  let depth = 0;
  for (let i = startIndex; i < str.length; i++) {
    if (str[i] === '{') depth++;
    else if (str[i] === '}') {
      depth--;
      if (depth === 0) {
        return { content: str.slice(startIndex + 1, i), endIndex: i + 1 };
      }
    }
  }
  return null;
}

function replaceLatexCommandWithTwoArgs(input, cmdPattern, formatter) {
  let out = input;
  let guard = 0;
  while (guard++ < 25) {
    const match = cmdPattern.exec(out);
    if (!match) break;
    const first = readBalancedBraces(out, match.index + match[0].length);
    if (!first) break;
    let secondStart = first.endIndex;
    while (secondStart < out.length && /\s/.test(out[secondStart])) secondStart++;
    const second = readBalancedBraces(out, secondStart);
    if (!second) break;
    const replacement = formatter(first.content, second.content);
    out = out.slice(0, match.index) + replacement + out.slice(second.endIndex);
    cmdPattern.lastIndex = 0;
  }
  return out;
}

function replaceLatexCommandWithOneArg(input, cmdPattern, formatter) {
  let out = input;
  let guard = 0;
  while (guard++ < 40) {
    const match = cmdPattern.exec(out);
    if (!match) break;
    const arg = readBalancedBraces(out, match.index + match[0].length);
    if (!arg) break;
    const replacement = formatter(arg.content);
    out = out.slice(0, match.index) + replacement + out.slice(arg.endIndex);
    cmdPattern.lastIndex = 0;
  }
  return out;
}

/**
 * Converts a LaTeX math body into clean, readable Unicode math text.
 */
export function convertLatexExpr(expr) {
  let s = String(expr || '').trim();
  if (!s) return '';

  // Remove \left and \right sizing wrappers
  s = s.replace(/\\(?:left|right|big|Big|bigg|Bigg)\s*([()[\]{}|.]?)/g, '$1');
  s = s.replace(/\\\{/g, '{').replace(/\\\}/g, '}');

  // Unwrap \text{...}, \mathrm{...}, \mathbf{...}, \textbf{...}, \textit{...}, \operatorname{...}, \units{...}
  s = replaceLatexCommandWithOneArg(s, /\\(?:text|textrm|textsf|textbf|textit|mathrm|mathbf|mathit|mathsf|mathcal|operatorname|boldsymbol|units?|si)\s*/g, inner => {
    const cleaned = inner.trim();
    return cleaned ? ` ${cleaned} ` : '';
  });

  // Convert \frac{a}{b}, \dfrac{a}{b}, \tfrac{a}{b}
  s = replaceLatexCommandWithTwoArgs(s, /\\(?:d|t|c)?frac\s*/g, (numRaw, denRaw) => {
    const num = convertLatexExpr(numRaw);
    const den = convertLatexExpr(denRaw);
    const simpleToken = val => /^[a-zA-Z0-9α-ωΑ-Ω₀-₉⁰-⁹._]+$/.test(val.trim());
    const n = simpleToken(num) ? num : `(${num})`;
    const d = simpleToken(den) ? den : `(${den})`;
    return `${n}/${d}`;
  });

  // Convert \sqrt{x}
  s = replaceLatexCommandWithOneArg(s, /\\sqrt\s*/g, inner => `√(${convertLatexExpr(inner)})`);

  // Convert \overline{x}, \bar{x}, \hat{x}, \vec{x}
  s = replaceLatexCommandWithOneArg(s, /\\(?:overline|bar)\s*/g, inner => `${convertLatexExpr(inner)}̄`);
  s = replaceLatexCommandWithOneArg(s, /\\(?:hat|vec)\s*/g, inner => convertLatexExpr(inner));

  // Substitute LaTeX symbol commands
  for (const [pattern, replacement] of LATEX_SYMBOLS) {
    s = s.replace(pattern, replacement);
  }

  // Common trig/log/function names
  s = s.replace(/\\(sin|cos|tan|cot|sec|csc|arcsin|arccos|arctan|sinh|cosh|tanh|log|ln|exp|lim|max|min|arg|det|gcd)\b/g, '$1');

  // Degree superscript shortcut
  s = s.replace(/\^\s*\{\s*°\s*\}|\^\s*°/g, '°');

  // Exponents ^{...} and ^x
  s = s.replace(/\^\s*\{([^}]+)\}/g, (_, exp) => toSuper(exp));
  s = s.replace(/\^([0-9nijkxy+\-=()])/g, (_, exp) => toSuper(exp));

  // Subscripts _{...} and _x
  s = s.replace(/_\s*\{([^}]+)\}/g, (_, sub) => toSub(sub));
  s = s.replace(/(^|[a-zA-Zα-ωΑ-Ω0-9)])_([a-zA-Z0-9]+)/g, (_, lead, sub) => `${lead}${toSub(sub)}`);

  // Strip leftover braces around simple expressions
  s = s.replace(/\{([^{}]+)\}/g, '$1');

  // Normalize spacing around units like "-10 V" or "5 kΩ"
  s = s.replace(/\s{2,}/g, ' ').trim();
  // Remove stray space before punctuation or superscripts
  s = s.replace(/\s+([,.;:!?°²³¹⁰⁴⁵⁶⁷⁸⁹%])/g, '$1');
  // Add crisp space between number and trailing alphabetic unit if jammed like -10V -> -10 V? Only keep concise
  s = s.replace(/([0-9])\s+(V|mV|kV|A|mA|μA|uA|W|mW|kW|Hz|kHz|MHz|GHz|Ω|kΩ|MΩ|F|μF|nF|pF|H|mH|μH|s|ms|μs|ns)\b/g, '$1 $2');

  return s;
}

const CURRENCY_CHECK_REGEX = /^\s*\d[\d,]*(?:\.\d+)?(?:\s*(?:k|m|b|t|K|M|B|T|million|billion|trillion|\/[a-z]+))?(?:\s*[-–to]+\s*\$?\d[\d,]*(?:\.\d+)?(?:\s*(?:k|m|b|t|K|M|B|T|million|billion))?)?\s*$/;

function looksLikeLatexOrMath(inner) {
  const s = String(inner || '').trim();
  if (!s) return false;
  if (CURRENCY_CHECK_REGEX.test(s)) return false;
  if (/\\(?:text|mathrm|mathbf|frac|sqrt|times|cdot|div|pm|approx|neq|leq|geq|to|rightarrow|Rightarrow|Omega|omega|mu|alpha|beta|gamma|delta|Delta|theta|lambda|pi|sigma|Sigma|phi|infty|circ|degree|sin|cos|tan|log|ln|sum|int|partial|nabla|left|right)\b/.test(s)) {
    return true;
  }
  if (/[=<>±×÷≈≠≤≥√^_{}]/.test(s)) return true;
  // Single variable/unit expression inside $...$ like $-10\text{V}$ or $-10V$ or $x$ or $f_c$
  if (/^[+-]?\d+(?:\.\d+)?\s*[A-Za-zΩμ°]+$/.test(s)) return true;
  if (/^[a-zA-Z](?:[a-zA-Z0-9]*)[+-/*=^_]/.test(s)) return true;
  if (/^[+-]?[a-zA-Z]$/.test(s)) return true;
  return false;
}

function cleanProseSegment(segment) {
  let text = String(segment || '');
  if (!text) return text;

  // 1. Display math $$ ... $$ and \[ ... \]
  text = text.replace(/\$\$([\s\S]+?)\$\$/g, (_, inner) => convertLatexExpr(inner));
  text = text.replace(/\\\[([\s\S]+?)\\\]/g, (_, inner) => convertLatexExpr(inner));

  // 2. Inline math \( ... \)
  text = text.replace(/\\\((.+?)\\\)/g, (_, inner) => convertLatexExpr(inner));

  // 3. Inline math $ ... $ (preserving real currency like $50 or $100 - $200)
  text = text.replace(/\$([^\$\r\n]{1,220}?)\$/g, (full, inner) => {
    if (!looksLikeLatexOrMath(inner)) return full;
    return convertLatexExpr(inner);
  });

  // 4. Catch broken/unclosed raw LaTeX tokens left outside matching $ delimiters
  //    e.g., "$-10\text{V}" or "\text{Gain}" or "\frac{a}{b}"
  text = text.replace(/\$(?=[+-]?(?:\d|\\|[a-zA-Z]_|\())([^\r\n|]{1,80})/g, (full, tail) => {
    if (/\\(?:text|mathrm|frac|sqrt|times|Omega|mu|alpha|beta|theta|pi|Delta|rightarrow|pm|approx|neq|leq|geq)/.test(tail) || /[_{}^]/.test(tail)) {
      return convertLatexExpr(tail);
    }
    return full;
  });

  if (/\\(?:text|textrm|mathrm|mathbf|frac|dfrac|sqrt|times|cdot|div|pm|approx|neq|leq|geq|rightarrow|Rightarrow|Omega|omega|mu|alpha|beta|gamma|delta|Delta|theta|lambda|pi|sigma|Sigma|phi|infty)\b/.test(text)) {
    text = convertLatexExprWithPreservedMarkdown(text);
  }

  return text;
}

function convertLatexExprWithPreservedMarkdown(text) {
  // Only convert standalone LaTeX commands without clobbering markdown formatting (newlines, tables, lists, links)
  let s = text;
  s = replaceLatexCommandWithOneArg(s, /\\(?:text|textrm|textsf|textbf|textit|mathrm|mathbf|mathit|mathsf|mathcal|operatorname|boldsymbol|units?|si)\s*/g, inner => inner.trim());
  s = replaceLatexCommandWithTwoArgs(s, /\\(?:d|t|c)?frac\s*/g, (numRaw, denRaw) => `${convertLatexExpr(numRaw)}/${convertLatexExpr(denRaw)}`);
  s = replaceLatexCommandWithOneArg(s, /\\sqrt\s*/g, inner => `√(${convertLatexExpr(inner)})`);
  for (const [pattern, replacement] of LATEX_SYMBOLS) {
    s = s.replace(pattern, replacement);
  }
  s = s.replace(/\^\s*\{([^}]+)\}/g, (_, exp) => toSuper(exp));
  s = s.replace(/_\s*\{([^}]+)\}/g, (_, sub) => toSub(sub));
  return s;
}

/**
 * Strips raw LaTeX artifacts across prose, headings, lists, and tables
 * while strictly leaving fenced code blocks and inline code spans untouched.
 */
export function cleanMathAndFormatting(markdown) {
  const raw = String(markdown || '');
  if (!raw) return raw;

  // Split by fenced code blocks (```...```) OR inline code (`...`)
  const tokenRegex = /(```[\s\S]*?```|`[^`\r\n]+`)/g;
  const parts = raw.split(tokenRegex);

  return parts.map((part, idx) => {
    // Odd indices are matched code blocks / inline code — leave untouched!
    if (idx % 2 === 1) return part;
    return cleanProseSegment(part);
  }).join('');
}

/**
 * Classifies an HTML/SVG/CSS/JS fenced block into:
 * - 'diagram': Inline visual diagram for explanations (no download clutter)
 * - 'sandbox': Website / Portfolio / Web App with interactive preview + code sandbox
 * - 'code': Plain code snippet (non-renderable or explicit code dump)
 */
export function classifyVisualBlock(code, language = '', promptContext = '') {
  const lang = String(language || '').toLowerCase().trim();
  const src = String(code || '').trim();
  const prompt = String(promptContext || '').toLowerCase();

  if (!src) return 'code';

  // Explicit prompt signals
  const wantsWebsiteOrPortfolio = /\b(?:website|web\s*site|webpage|landing\s+page|portfolio|web\s*app|dashboard|e-?commerce|saas|personal\s+site|ui\s+clone|3d\s*game|game|three\.?js|webgl|simulation)\b/i.test(prompt);
  const wantsCodeExplicitly = /\b(?:give me the code|show me the code|source code|raw html|code only|write html|write css|write javascript|how to code)\b/i.test(prompt);
  const wantsDiagram = /\b(?:diagram|schematic|waveform|ray\s+diagram|circuit|optics|flowchart|flow\s*chart|architecture|block\s+diagram|blockdiagram|topology|cycle|graph|chart|plot|visuali[sz]e|illustrate|explain\s+with)\b/i.test(prompt);

  // If pure SVG
  if (lang === 'svg' || (/^<svg[\s>]/i.test(src) && !/<html/i.test(src))) {
    return (wantsWebsiteOrPortfolio || wantsCodeExplicitly) ? 'sandbox' : 'diagram';
  }

  // Analyze HTML content structure
  if (lang === 'html') {
    const looksLikeFullWebsite = (
      (/<nav[\s>]/i.test(src) && (/<footer[\s>]/i.test(src) || /<section[\s>]/i.test(src))) ||
      /\b(?:hero|portfolio|pricing|testimonials|navbar|contact-form|addEventListener\(['"]submit)/i.test(src) ||
      src.length > 9000
    ) && !(/\b(?:viewBox|ray|convex|concave|waveform|oscilloscope|circuit|schematic|architecture-diagram|flowchart)\b/i.test(src) && !wantsWebsiteOrPortfolio);

    if (wantsWebsiteOrPortfolio || looksLikeFullWebsite) {
      return 'sandbox';
    }

    const hasVisualMarkup = /<svg[\s>]|<canvas[\s>]|@keyframes|grid-template|flex|draw|ctx\./i.test(src);
    if ((wantsDiagram || hasVisualMarkup) && !wantsCodeExplicitly && !wantsWebsiteOrPortfolio) {
      // Compact/focused HTML diagram inside an explanation -> clean inline diagram viewer
      if (wantsDiagram || /<svg[\s>]/i.test(src) || !/<(?:nav|footer|form)\b/i.test(src)) {
        return 'diagram';
      }
    }

    return 'sandbox';
  }

  if (['css', 'js', 'javascript'].includes(lang)) {
    return 'sandbox';
  }

  return 'code';
}

export default {
  cleanMathAndFormatting,
  convertLatexExpr,
  classifyVisualBlock
};
