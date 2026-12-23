import React, { useState, useEffect, useRef, useCallback, memo } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { PrismLight as SyntaxHighlighter } from 'react-syntax-highlighter';
import { oneDark } from 'react-syntax-highlighter/dist/esm/styles/prism';
import clike from 'react-syntax-highlighter/dist/esm/languages/prism/clike';
import markup from 'react-syntax-highlighter/dist/esm/languages/prism/markup';
import javascript from 'react-syntax-highlighter/dist/esm/languages/prism/javascript';
import jsx from 'react-syntax-highlighter/dist/esm/languages/prism/jsx';
import typescript from 'react-syntax-highlighter/dist/esm/languages/prism/typescript';
import tsx from 'react-syntax-highlighter/dist/esm/languages/prism/tsx';
import python from 'react-syntax-highlighter/dist/esm/languages/prism/python';
import bash from 'react-syntax-highlighter/dist/esm/languages/prism/bash';
import json from 'react-syntax-highlighter/dist/esm/languages/prism/json';
import css from 'react-syntax-highlighter/dist/esm/languages/prism/css';
import sql from 'react-syntax-highlighter/dist/esm/languages/prism/sql';
import yaml from 'react-syntax-highlighter/dist/esm/languages/prism/yaml';
import markdown from 'react-syntax-highlighter/dist/esm/languages/prism/markdown';
import {
  Send,
  Search,
  Paperclip,
  Camera,
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  Copy,
  Check,
  Globe,
  Cpu,
  Bot,
  User,
  ExternalLink,
  Layers,
  RefreshCw,
  Image as ImageIcon,
  X,
  ChevronRight,
  StopCircle,
  Lightbulb,
  Code2,
  BarChart3,
  ThumbsUp,
  ThumbsDown,
  MoreHorizontal,
  ArrowDown,
  Plus,
  Pencil,
  Radio,
  Link,
  ChevronDown,
  Play,
  Bell,
  FileText,
  Cloud,
  Zap,
  Crown,
} from 'lucide-react';
import { onAuthStateChanged } from 'firebase/auth';
import { doc, setDoc } from 'firebase/firestore';
import { useAuth } from '../context/AuthContext';
import { apiRouter } from '../services/apiRouter';
import { classifySearchIntent } from '../lib/search/searchClassifier';
import { isCodeGenerationPrompt, isImageGenIntent, isWebsiteGenerationPrompt } from '../services/aiModels';
import { firestoreService, deriveChatTitle } from '../services/firestoreService';
import { db } from '../services/firebase';
import { readFileAsDataUrl, imageFileToDataUrl } from '../services/imageUtils';
import CodeArtifactRunner from './CodeArtifactRunner';
import DiagramViewer from './chat/DiagramViewer';
import SourcesDrawer from './chat/SourcesDrawer';
import { cleanMathAndFormatting, classifyVisualBlock } from '../lib/formatters/cleanResponseText';
import ModelSelector from './ModelSelector';
import { DEFAULT_EFFORT, EFFORT_STORAGE_KEY, getEffortOption, resolveTokenBudget } from './chat/EffortSelector';
import { requestNotificationPermission, sendCompletionNotification } from '../lib/firebase/notifications';
import ChatInput from './chat/ChatInput';
import GuestGateModal from './GuestGateModal';
import { AdBanner } from './ads/AdBanner';
import { SponsoredCard } from './ads/SponsoredCard';
import { guestGate } from '../services/guestGate';
import { backgroundTaskManager } from '../services/backgroundTaskManager';
import { runFullVideoPipeline } from '../services/videoEditAgent';
import { MotionArtifact, detectMotionArtifact } from './chat/MotionArtifact';
import ClarifyingOptionsCard, { detectClarifyingOptions } from './chat/ClarifyingOptionsCard';
import ThoughtProcess from './chat/ThoughtProcess';
import ResponseProcess from './chat/ResponseProcess';
import { getUserPersonalContext, saveUserConversationContext, indexUserFact, learnInteractionPattern } from '../lib/ai/memory';
import SwarmSandboxDrawer from './SwarmSandboxDrawer';
import { SWARM_AGENT_ROSTER } from '../lib/ai/swarm/types';
import { checkSwarmDailyQuota, recordSwarmDailyUsage, buildSwarmQuotaMessage } from '../lib/ai/swarm/quota';
import BuilderWorkspace from './builder/BuilderWorkspace';
import FileDownloadCard from './chat/FileDownloadCard';
import { detectRequestedExportFormats, downloadArtifactBlob, generateExportArtifact, saveGeneratedArtifactRecord } from '../lib/files/generator';
import { parseReminderRequest, createReminder, syncAndArmReminders } from '../services/reminderService';
import { analyzeUploadedVideo, buildVideoContextSummary, MAX_INLINE_VIDEO_BYTES } from '../lib/video/processor';
import { formatZuloraModelDisplay } from '../lib/ai/models';
import { WeatherSummaryCard, ProductShowcaseGrid, StructuredCalloutCard, BentoGridCards } from './chat/RichAnswerBlocks';
import VideoContactGridDrawer from './video/VideoContactGridDrawer';
import RemindersDrawer from './chat/RemindersDrawer';
import ZuloraDriveModal from './drive/ZuloraDriveModal';
import ZuloraLogo from './ZuloraLogo';
import { driveAuth } from '../config/firebaseDrive';
import { uploadGeneratedAssetToDrive, zuloraDriveService } from '../services/zuloraDriveService';
import { CLOUDINARY_TTL_MS, purgeExpiredLocalGalleryMedia, uploadToCloudinary } from '../services/cloudinaryService';
import { requestLimits } from '../services/generationApi';

/* ============================================================
   CONSTANTS
   ============================================================ */
const LOGO_URL = '/assets/zulora-logo.png';
const CHAT_MODEL_PREFERENCE_KEY = 'zulora_chat_model_preference';
const readStoredModelPreference = key => {
  try { return localStorage.getItem(key) || ''; }
  catch { return ''; }
};
const ATTACHMENT_MIME_BY_EXTENSION = {
  bmp: 'image/bmp', gif: 'image/gif', jpeg: 'image/jpeg', jpg: 'image/jpeg', png: 'image/png', svg: 'image/svg+xml', webp: 'image/webp',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mpeg: 'video/mpeg', mpg: 'video/mpeg',
  csv: 'text/csv', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  json: 'application/json', md: 'text/markdown', pdf: 'application/pdf', txt: 'text/plain'
};
const attachmentMimeType = file => {
  const declared = String(file?.type || '').toLowerCase();
  const extension = String(file?.name || '').split('.').pop().toLowerCase();
  if (declared && declared !== 'application/octet-stream' && !(extension === 'pdf' && declared === 'application/x-pdf')) return declared;
  return ATTACHMENT_MIME_BY_EXTENSION[extension] || declared;
};
const normalizeAttachmentFile = file => {
  const mimeType = attachmentMimeType(file);
  return mimeType && mimeType !== file.type
    ? new File([file], file.name, { type: mimeType, lastModified: Number(file.lastModified) || Date.now() })
    : file;
};
const isImageAttachment = file => attachmentMimeType(file).startsWith('image/');
const isPdfAttachment = file => attachmentMimeType(file) === 'application/pdf';
const getZuloraEngineLabel = (model = '', provider = '', effort = '') =>
  formatZuloraModelDisplay(model, provider, effort);
const estimateStreamTokenCount = text => {
  const trimmed = String(text || '').trim();
  return trimmed ? Math.ceil(trimmed.length / 4) : 0;
};

// MODULE 2: In-chat media generation intent detection
const IMAGE_EDIT_REGEX = /\b(?:edit|modify|change|update|transform|enhance|improve|fix|crop|resize|adjust|remove|add|relight|replace|upscale|restyle|colorize|blur|annotate|clean\s*up|convert)\s+(?:this\s+|the\s+)?(?:image|photo|picture|background|lighting|sky|object|person|face|color|style|portrait)\b/i;
const VIDEO_GEN_REGEX = /\b(?:generate|create|make|produce|render|animate|show me)\s+(?:a\s+)?(?:video|animation|clip|motion|reel|short|cinematic|film|movie|timelapse)\b/i;
const requestedVideoAspectRatio = prompt => {
  if (/\b(?:16\s*:\s*9|landscape|widescreen|horizontal)\b/i.test(prompt)) return '16:9';
  if (/\b(?:1\s*:\s*1|square)\b/i.test(prompt)) return '1:1';
  return '9:16';
};
const requestedVideoDuration = prompt => {
  const match = String(prompt || '').match(/\b(\d{1,2})\s*(?:seconds?|secs?|s)\b/i);
  return match ? Math.max(5, Math.min(60, Number(match[1]))) : 8;
};

const isImageEditIntent = (prompt, hasImageAttachment) => hasImageAttachment && IMAGE_EDIT_REGEX.test(String(prompt || ''));
const isVideoGenIntent = prompt => VIDEO_GEN_REGEX.test(String(prompt || ''));
const isVideoEditIntent = prompt =>
  !/\b(?:best\s+clips?|highlights?|key\s+moments?|find\s+clips?|extract\s+(?:the\s+)?best)\b/i.test(String(prompt || '')) &&
  /\b(?:caption|subtitle|kinetic|motion graphics?|transcribe|trim|crop|add text|overlay|remove audio|replace audio|slow down|speed up|grayscale|sepia|amplify|boost\s+(?:audio|volume|sound|video|clarity|brightness)|louder|loudnorm|brighten|sharpen|enhance\s+(?:video|audio|sound|clarity))\b/i.test(String(prompt || ''));
const MAX_INLINE_ATTACHMENT_BYTES = 50 * 1024 * 1024; // 50 MB
const safeChatError = error => {
  const message = String(error?.message || 'Connection interrupted. Please try again.');
  return /(?:Gemini|Groq|Cerebras|OpenRouter|Mistral|ElevenLabs|provider|HTTP\s*\d{3}|\b(?:401|403|408|425|429|500|503)\b|API key|rate.?limit|timeout|timed out|network|fetch failed|overloaded|generation failed)/i.test(message)
    ? 'Connection interrupted. Please try again.'
    : message;
};
const attachWebCitations = (content, sources = []) => {
  const text = String(content || '');
  if (/^#{1,3}\s*sources\b/im.test(text)) return text;
  const validSources = sources.filter(source => {
    try { return ['https:', 'http:'].includes(new URL(source.url).protocol); } catch { return false; }
  }).slice(0, 8);
  if (!validSources.length) return text;
  const missing = validSources.filter(source => !text.includes(`](${new URL(source.url).href})`) && !text.includes(new URL(source.url).href));
  if (!missing.length) return text;
  return `${text.trim()}\n\n---\n### Sources\n${missing.map((source, idx) => {
    const url = new URL(source.url).href;
    const hostname = new URL(url).hostname.replace(/^www\./, '');
    const title = String(source.title || hostname).replace(/[\[\]\\]/g, '').trim();
    return `${idx + 1}. [${title || hostname}](${url}) *(${hostname})*`;
  }).join('\n')}`;
};

const COMPLEX_CHAT_INTENT = /\b(?:research|deep dive|latest|recent news|source|citation|compare|benchmark|analy[sz]e|audit|architecture|implement|build|code|script|debug|step by step|multi[- ]step|workflow|generate|create|render|animate|video|image|photo|picture|3d|three\.?js|webgl|game|write me|plan|tell me about)\b/i;
const isSimpleChatRequest = (prompt, { attachments = [], webSearch = false } = {}) => {
  const text = String(prompt || '').trim();
  if (!text || attachments.length || webSearch || text.length > 360 || isCodeGenerationPrompt(text)
    || isImageGenIntent(text) || isVideoGenIntent(text)
    || classifySearchIntent(text, { enableWebSearch: webSearch, hasAttachments: Boolean(attachments.length) }).shouldSearch
    || COMPLEX_CHAT_INTENT.test(text)) return false;
  return (text.match(/[.!?]+(?=\s|$)/g) || []).length <= 3;
};

[
  ['clike', clike], ['markup', markup], ['javascript', javascript], ['jsx', jsx],
  ['typescript', typescript], ['tsx', tsx], ['python', python], ['bash', bash],
  ['json', json], ['css', css], ['sql', sql], ['yaml', yaml], ['markdown', markdown]
].forEach(([name, language]) => SyntaxHighlighter.registerLanguage(name, language));

const SUGGESTION_CARDS = [
  {
    icon: Globe,
    iconColor: 'text-sky-500',
    bgColor: 'bg-sky-50 dark:bg-sky-950/30',
    borderColor: 'border-sky-100 dark:border-sky-900/40',
    title: 'Research latest AI breakthroughs',
    subtitle: 'Summarize 2026 AI developments',
    query: 'What are the major AI architecture breakthroughs and LLM innovations happening in 2026? Provide a well-structured summary.',
  },
  {
    icon: Code2,
    iconColor: 'text-emerald-500',
    bgColor: 'bg-emerald-50 dark:bg-emerald-950/30',
    borderColor: 'border-emerald-100 dark:border-emerald-900/40',
    title: 'Write a Python web scraper',
    subtitle: 'With retry logic & error handling',
    query: 'Write a production-ready Python web scraper using httpx and BeautifulSoup with retry logic, rate limiting, and proper error handling. Include docstrings.',
  },
  {
    icon: BarChart3,
    iconColor: 'text-violet-500',
    bgColor: 'bg-violet-50 dark:bg-violet-950/30',
    borderColor: 'border-violet-100 dark:border-violet-900/40',
    title: 'Analyze market strategies',
    subtitle: 'Strategic business analysis',
    query: 'Provide a strategic SWOT analysis and market positioning framework for a new SaaS AI platform launching in 2026.',
  },
  {
    icon: Lightbulb,
    iconColor: 'text-amber-500',
    bgColor: 'bg-amber-50 dark:bg-amber-950/30',
    borderColor: 'border-amber-100 dark:border-amber-900/40',
    title: 'Design a SaaS database schema',
    subtitle: 'Multi-tenant with billing',
    query: 'Design a scalable PostgreSQL schema for a multi-tenant AI SaaS platform with user tiers, credit billing, sessions, and audit logs. Use proper indexing.',
  },
];

/* ============================================================
   CODE BLOCK COMPONENT
   ============================================================ */
const CodeBlock = memo(({ language, value }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = useCallback(() => {
    if (!navigator.clipboard?.writeText) return;
    navigator.clipboard.writeText(value).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }).catch(error => console.warn('Could not copy code:', error));
  }, [value]);

  const isAsciiBoxArt = (!language || ['text', 'plaintext', 'ascii'].includes(language.toLowerCase())) &&
    (/(?:\+-{3,}\+|┌─{3,}┐|└─{3,}┘|│[^\n]{4,}│)/.test(value));

  if (isAsciiBoxArt) {
    return (
      <div className="my-3 overflow-x-auto rounded-2xl border border-sky-200/70 bg-gradient-to-br from-slate-50 to-sky-50/50 p-3.5 shadow-xs dark:border-slate-800 dark:from-slate-900 dark:to-slate-950">
        <div className="mb-1.5 flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-sky-600 dark:text-sky-400">
          <span>Architecture Layout</span>
          <button
            onClick={handleCopy}
            className="flex items-center gap-1 text-slate-500 hover:text-sky-600 transition-colors"
          >
            {copied ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
        </div>
        <pre className="m-0 overflow-x-auto font-mono text-xs leading-relaxed text-slate-700 dark:text-slate-300">
          {value}
        </pre>
      </div>
    );
  }

  return (
    <div className="code-block-wrapper my-3">
      <div className="code-block-header">
        <span className="lang-label">{language || 'code'}</span>
        <button
          onClick={handleCopy}
          className="flex items-center gap-1.5 text-slate-400 hover:text-slate-200 transition-colors px-2 py-0.5 rounded hover:bg-white/5"
        >
          {copied ? (
            <>
              <Check className="w-3 h-3 text-emerald-400" />
              <span className="text-emerald-400">Copied!</span>
            </>
          ) : (
            <>
              <Copy className="w-3 h-3" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <div className="max-w-full overflow-x-auto scroll-smooth">
        <SyntaxHighlighter
          style={oneDark}
          language={language || 'text'}
          PreTag="div"
          customStyle={{
            margin: 0,
            minWidth: 'max-content',
            borderRadius: 0,
            padding: '1rem',
            fontSize: '0.835rem',
            lineHeight: '1.6',
            background: '#0d1117',
          }}
          codeTagProps={{
            style: { fontFamily: "'JetBrains Mono', monospace" },
          }}
        >
          {value}
        </SyntaxHighlighter>
      </div>
    </div>
  );
});

CodeBlock.displayName = 'CodeBlock';

/* ============================================================
   MARKDOWN RENDERER
   ============================================================ */
const MarkdownContent = memo(({ content, promptContext = '', inlineImages = [], onOpenBuilder, onQuickPrompt }) => {
  const cleanedContent = React.useMemo(() => cleanMathAndFormatting(content), [content]);
  const imagesPool = React.useMemo(
    () => (Array.isArray(inlineImages) ? inlineImages.filter(img => img?.url && /^https?:\/\//i.test(img.url)) : []),
    [inlineImages]
  );
  const headingImageCursorRef = useRef(0);
  headingImageCursorRef.current = 0;

  const renderInlineTopicImage = (headingText = '') => {
    if (!imagesPool.length || headingImageCursorRef.current >= Math.min(imagesPool.length, 4)) return null;
    const words = String(headingText || '').toLowerCase().split(/\W+/).filter(w => w.length > 3);
    let chosenIdx = imagesPool.findIndex((img, idx) =>
      idx >= headingImageCursorRef.current && words.some(w => `${img.title || ''} ${img.domain || ''}`.toLowerCase().includes(w))
    );
    if (chosenIdx < 0) chosenIdx = headingImageCursorRef.current;
    const img = imagesPool[chosenIdx];
    headingImageCursorRef.current = Math.max(headingImageCursorRef.current + 1, chosenIdx + 1);
    if (!img) return null;
    const domain = img.domain || (() => { try { return new URL(img.sourceUrl || img.url).hostname.replace(/^www\./, ''); } catch { return 'web'; } })();
    const cleanHeading = String(headingText || '').replace(/^\d+\.\s*/, '').trim();
    return (
      <figure className="my-2.5 flex items-center gap-3 overflow-hidden rounded-xl border border-slate-200/80 bg-white/85 p-2 shadow-xs dark:border-slate-700/70 dark:bg-slate-900/70 max-w-lg">
        <a href={img.sourceUrl || img.url} target="_blank" rel="noopener noreferrer" className="h-20 w-24 shrink-0 overflow-hidden rounded-lg bg-slate-950/10">
          <img
            src={img.thumbnailUrl || img.url}
            alt={img.title || cleanHeading || 'Reference visual'}
            loading="lazy"
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover transition-transform duration-300 hover:scale-105"
          />
        </a>
        <figcaption className="min-w-0 flex-1 space-y-1">
          <div className="truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
            {img.title || cleanHeading || 'Reference visual'}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <a href={img.sourceUrl || img.url} target="_blank" rel="noopener noreferrer" className="font-semibold text-sky-600 dark:text-sky-400 hover:underline">
              {domain}
            </a>
            {onQuickPrompt && cleanHeading && (
              <button
                type="button"
                onClick={() => onQuickPrompt(`Give detailed specs, pros/cons, and alternatives for: ${cleanHeading}`)}
                className="rounded-md border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10px] font-bold text-sky-700 hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-300 transition"
              >
                Inspect / Compare
              </button>
            )}
          </div>
        </figcaption>
      </figure>
    );
  };
  return (
    <div className="prose-chat min-w-0 max-w-full overflow-x-auto">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          code({ node, inline, className, children, ...props }) {
            const match = /language-([\w-]+)/.exec(className || '');
            const lang = match ? match[1].toLowerCase() : '';
            const rawCode = String(children).replace(/\n$/, '');
            if (!inline && (match || rawCode.includes('\n'))) {
              if (lang === 'zulora-weather') {
                try {
                  const parsed = JSON.parse(rawCode);
                  if (parsed && parsed.location) return <WeatherSummaryCard data={parsed} />;
                } catch { /* fall through while streaming partial JSON */ }
              }
              if (lang === 'zulora-cards' || lang === 'zulora-products') {
                try {
                  const parsed = JSON.parse(rawCode);
                  if (parsed && Array.isArray(parsed.items)) {
                    return <ProductShowcaseGrid data={parsed} inlineImages={imagesPool} onQuickPrompt={onQuickPrompt} />;
                  }
                } catch { /* fall through while streaming partial JSON */ }
              }
              if (lang === 'zulora-callout') {
                try {
                  const parsed = JSON.parse(rawCode);
                  if (parsed && parsed.content) return <StructuredCalloutCard data={parsed} />;
                } catch { /* fall through */ }
              }
              if (lang === 'zulora-bento') {
                try {
                  const parsed = JSON.parse(rawCode);
                  if (parsed && Array.isArray(parsed.items)) return <BentoGridCards data={parsed} />;
                } catch { /* fall through */ }
              }
              if (['html', 'css', 'js', 'javascript', 'svg'].includes(lang)) {
                const blockKind = classifyVisualBlock(rawCode, lang, promptContext);
                if (blockKind === 'diagram') {
                  return <DiagramViewer language={lang} code={rawCode} />;
                }
                if (blockKind === 'sandbox') {
                  return <CodeArtifactRunner language={lang} code={rawCode} onOpenBuilder={(c, l) => onOpenBuilder?.({ code: c, language: l, title: promptContext?.slice(0, 60) || 'Interactive Build' })} />;
                }
              }
              return (
                <CodeBlock
                  language={lang}
                  value={rawCode}
                />
              );
            }
            return (
              <code className={className} {...props}>
                {children}
              </code>
            );
          },
          pre({ children }) { return <>{children}</>; },
          a({ href, children }) {
            return (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="text-sky-500 hover:text-sky-400 underline underline-offset-2 inline-flex items-center gap-0.5"
              >
                {children}
                <ExternalLink className="w-3 h-3 inline ml-0.5" />
              </a>
            );
          },
          table({ children }) {
            return (
              <div className="table-responsive-wrapper my-3 w-full max-w-full min-w-0 overflow-x-auto scroll-smooth rounded-xl border border-slate-200/70 bg-white/75 dark:border-slate-800 dark:bg-slate-900/60">
                <table className="w-full border-collapse text-xs sm:text-sm">
                  {children}
                </table>
              </div>
            );
          },
          th({ children }) {
            return (
              <th className="min-w-[85px] max-w-[260px] whitespace-normal break-words px-3 py-2 bg-sky-50/70 dark:bg-sky-950/35 border border-sky-100 dark:border-sky-900/40 text-left font-semibold text-slate-800 dark:text-slate-200">
                {children}
              </th>
            );
          },
          td({ children }) {
            return (
              <td className="min-w-[85px] max-w-[260px] whitespace-normal break-words px-3 py-2 border border-slate-200/60 dark:border-slate-700/40 text-slate-700 dark:text-slate-300 align-top">
                {children}
              </td>
            );
          },
          blockquote({ children }) {
            return (
              <blockquote className="border-l-3 border-sky-400 pl-4 my-3 text-slate-500 dark:text-slate-400 italic bg-sky-50/30 dark:bg-sky-950/10 py-2 pr-2 rounded-r">
                {children}
              </blockquote>
            );
          },
          h1: ({ children }) => <h1 className="text-xl font-bold mt-4 mb-2 text-slate-900 dark:text-white">{children}</h1>,
          h2: ({ children }) => (
            <>
              <h2 className="text-lg font-bold mt-4 mb-2 text-slate-900 dark:text-white">{children}</h2>
              {renderInlineTopicImage(String(children || ''))}
            </>
          ),
          h3: ({ children }) => <h3 className="text-base font-semibold mt-3 mb-1.5 text-slate-800 dark:text-slate-100">{children}</h3>,
          ul: ({ children }) => <ul className="list-disc pl-5 my-2 space-y-1">{children}</ul>,
          ol: ({ children }) => <ol className="list-decimal pl-5 my-2 space-y-1">{children}</ol>,
          li: ({ children }) => <li className="text-slate-700 dark:text-slate-300">{children}</li>,
          p: ({ children }) => <p className="mb-2 last:mb-0 text-slate-700 dark:text-slate-300 leading-relaxed">{children}</p>,
          hr: () => <hr className="my-4 border-slate-200 dark:border-slate-700" />,
          strong: ({ children }) => <strong className="font-semibold text-slate-900 dark:text-white">{children}</strong>,
          img({ src, alt, ...props }) {
            return (
              <div className="my-3.5 rounded-2xl overflow-hidden glass-pearl dark:glass-dark border border-slate-200/80 dark:border-slate-800/80 shadow-xl max-w-lg">
                <img
                  src={src}
                  alt={alt || 'Generated by Zulora AI'}
                  className="w-full h-auto object-cover rounded-t-2xl"
                  loading="lazy"
                  {...props}
                />
                <div className="px-4 py-2 bg-slate-900/90 backdrop-blur-md flex items-center justify-between text-xs text-slate-300 border-t border-slate-800">
                  <span className="font-semibold text-sky-400">Generated by Zulora AI</span>
                  <a
                    href={src}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-slate-400 hover:text-white transition-colors flex items-center gap-1 font-medium"
                    title="Open full image"
                  >
                    <span>Open</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              </div>
            );
          },
        }}
      >
        {cleanedContent}
      </ReactMarkdown>
    </div>
  );
});

MarkdownContent.displayName = 'MarkdownContent';

/* ============================================================
   TYPING INDICATOR
   ============================================================ */
const TypingIndicator = () => (
  <div className="flex items-start gap-3 animate-fade-slide">
    <div className="flex-shrink-0 w-8 h-8 rounded-xl overflow-hidden ring-2 ring-sky-500/30">
      <ZuloraLogo variant="star" className="w-8 h-8 rounded-xl" />
    </div>
    <div className="glass-pearl dark:glass-dark rounded-2xl rounded-tl-sm px-4 py-3 flex items-center gap-2 border border-white/60 dark:border-slate-700/60">
      <span className="text-xs text-slate-500 dark:text-slate-400 mr-1">Thinking</span>
      <span className="typing-dot" />
      <span className="typing-dot" />
      <span className="typing-dot" />
    </div>
  </div>
);

/* ============================================================
   MESSAGE BUBBLE
   ============================================================ */
const MessageBubble = memo(({ message, index, promptContext = '', isPro = false, onCopy, onSpeak, onEdit, isSpeaking, copiedIndex, attachmentPreviews = [], exportArtifacts = [], onOpenBuilder, onOpenSwarmSandbox, onOpenContactGrid, onReconnect, onSwitchModel, onOpenPricing, onSendOptionAnswer, onResumeChatCheckpoint, onExportPdf }) => {
  const isUser = message.role === 'user';
  const timestamp = message.timestamp
    ? new Date(message.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : '';

  const [showActions, setShowActions] = useState(false);

  return (
    <div
      className={`group flex items-start gap-3 ${isUser ? 'flex-row-reverse animate-fade-slide' : ''}`}
      onMouseEnter={() => setShowActions(true)}
      onMouseLeave={() => setShowActions(false)}
    >
      {/* Avatar */}
      <div className={`flex-shrink-0 w-8 h-8 rounded-xl overflow-hidden shadow-sm ${isUser ? 'ring-2 ring-sky-500/20' : 'ring-2 ring-sky-500/30'}`}>
        {isUser ? (
          <div className="w-full h-full bg-gradient-to-br from-sky-500 to-indigo-600 flex items-center justify-center">
            <User className="w-4 h-4 text-white" />
          </div>
        ) : (
          <ZuloraLogo variant="star" className="w-8 h-8 rounded-xl" />
        )}
      </div>

      {/* Content */}
      <div className={`flex flex-col min-w-0 max-w-[95%] sm:max-w-[90%] lg:max-w-[85%] w-full gap-1 ${isUser ? 'items-end' : 'items-start'}`}>
        {/* Header */}
        <div className={`flex items-center gap-2 px-1 ${isUser ? 'flex-row-reverse' : ''}`}>
          <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">
            {isUser ? 'You' : 'Zulora AI'}
          </span>
          {message.model && !isUser && (
            <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium border ${getZuloraEngineLabel(message.model, message.provider, message.effortLevel).startsWith('Zulora Turbo LPU')
              ? 'bg-orange-100 dark:bg-orange-950/40 text-orange-700 dark:text-orange-300 border-orange-200/60 dark:border-orange-800/40'
              : 'bg-sky-100 dark:bg-sky-950/40 text-sky-600 dark:text-sky-400 border-sky-200/50 dark:border-sky-800/40'}`}>
              {getZuloraEngineLabel(message.model, message.provider, message.effortLevel)}
            </span>
          )}
          {timestamp && (
            <span className="text-[10px] text-slate-400 dark:text-slate-600">{timestamp}</span>
          )}
        </div>

        {/* Message Body: clean editorial reading flow for AI responses, crisp pill for user */}
        <div
          className={`relative min-w-0 max-w-full transition-colors duration-200
            ${isUser
              ? 'overflow-hidden rounded-2xl rounded-tr-sm px-4 py-3 shadow-sm bg-gradient-to-br from-sky-500 to-sky-600 text-white'
              : 'w-full px-1 py-1.5 text-slate-800 dark:text-slate-100'
            }`}
        >
          {isUser ? (
            <>
              <p className="text-sm leading-relaxed whitespace-pre-wrap break-words">{message.displayContent || message.content}</p>
              {(() => {
                const persistedMedia = Array.isArray(message.mediaAttachments)
                  ? message.mediaAttachments.filter(att => att?.url)
                  : [];
                const displayAttachments = attachmentPreviews.length > 0 ? attachmentPreviews : persistedMedia;
                if (!displayAttachments.length) return null;
                return (
                  <div className="mt-3 grid max-w-md grid-cols-1 gap-2 sm:grid-cols-2">
                    {displayAttachments.map((attachment, attachmentIndex) => (
                      <div key={`${attachment.name || 'media'}-${attachmentIndex}`} className="overflow-hidden rounded-xl border border-white/30 bg-slate-950/15">
                        {attachment.mimeType?.startsWith('image/') ? (
                          <a href={attachment.url} target="_blank" rel="noreferrer" aria-label={`Open ${attachment.name || 'image'}`}>
                            <img src={attachment.url} alt={attachment.name || 'Uploaded image'} className="max-h-64 w-full object-contain" />
                          </a>
                        ) : attachment.mimeType?.startsWith('video/') ? (
                          <video src={attachment.url} controls playsInline preload="metadata" aria-label={attachment.name || 'Uploaded video'} className="max-h-64 w-full bg-black object-contain" />
                        ) : (
                          <a href={attachment.url} target="_blank" rel="noreferrer" className="flex items-center gap-2 px-3 py-2 text-xs font-semibold text-white underline">
                            <Paperclip className="h-4 w-4 shrink-0" /><span className="truncate">{attachment.name || 'Attachment'}</span>
                          </a>
                        )}
                        <p className="truncate px-2 py-1 text-[10px] text-white/80">{attachment.name || 'Media'}</p>
                      </div>
                    ))}
                  </div>
                );
              })()}
              
            </>
          ) : (
            <>
              <ThoughtProcess 
                steps={message.thinkingSteps} 
                isStreaming={message.streaming} 
                queryTime={message.queryTime}
                model={message.model}
                provider={message.provider}
              />
              {(() => {
                const rawContent = String(message.content || '');
                const optResult = !message.streaming && message.role === 'assistant' ? detectClarifyingOptions(rawContent) : null;
                const displaySource = optResult?.hasOptions ? optResult.cleanedText : rawContent;
                const art = !message.streaming && message.role === 'assistant' ? detectMotionArtifact(displaySource) : null;
                return (
                  <>
                    {art && art.hasArtifact ? (
                      <>
                        <MotionArtifact htmlCode={art.htmlCode} title={art.title} />
                        <MarkdownContent content={art.cleanedText} promptContext={promptContext} inlineImages={message.images} onOpenBuilder={onOpenBuilder} onQuickPrompt={onSendOptionAnswer} />
                      </>
                    ) : (
                      <MarkdownContent content={displaySource} promptContext={promptContext} inlineImages={message.images} onOpenBuilder={onOpenBuilder} onQuickPrompt={onSendOptionAnswer} />
                    )}
                    {optResult?.hasOptions && optResult.payload && onSendOptionAnswer && (
                      <ClarifyingOptionsCard payload={optResult.payload} onSubmit={onSendOptionAnswer} />
                    )}
                  </>
                );
              })()}
              {Array.isArray(exportArtifacts) && exportArtifacts.map((artifact, idx) => (
                <FileDownloadCard key={`${artifact.filename}-${idx}`} artifact={artifact} />
              ))}
              {!message.streaming && (
                <SourcesDrawer
                  sources={message.sources}
                  images={message.images}
                />
              )}
              {message.swarmRun && onOpenSwarmSandbox && (
                <div className="mt-3">
                  <button
                    type="button"
                    onClick={() => onOpenSwarmSandbox(message.swarmRun)}
                    className="inline-flex items-center gap-2 rounded-xl border border-sky-300 bg-sky-50/90 px-3.5 py-2 text-xs font-bold text-sky-700 shadow-xs transition hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/50 dark:text-sky-300"
                  >
                    <Layers className="h-3.5 w-3.5 text-sky-500" />
                    Open Live Swarm Sandbox ({message.swarmRun.squadSize || 8} Agents · {(message.swarmRun.tokenUsage?.totalTokens || 0).toLocaleString()} tok)
                  </button>
                </div>
              )}
              {message.generatedVideoUrl && (
                <div className="mt-3 space-y-2">
                  <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-black dark:border-slate-800 shadow-md">
                    <video
                      src={message.generatedVideoUrl}
                      controls
                      autoPlay
                      loop
                      className="max-h-96 w-full rounded-xl object-contain"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={message.generatedVideoDownloadUrl || message.generatedVideoUrl}
                      download="zulora_video.mp4"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-600 text-white text-xs font-semibold shadow-xs transition"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download MP4 (1080p)
                    </a>
                    <a
                      href={message.generatedVideoUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-700/60 shadow-xs transition"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Open Full Screen
                    </a>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          if (!driveAuth.currentUser) await zuloraDriveService.connect();
                          await uploadGeneratedAssetToDrive({ type: 'video', url: message.generatedVideoUrl, fileName: `zulora-video-${Date.now()}.mp4`, folderPath: 'Zulora Videos' });
                          window.dispatchEvent(new CustomEvent('zulora-toast', { detail: { title: 'Saved to Zulora Drive', message: 'Video uploaded to your drive.zulora.in workspace.' } }));
                        } catch (err) {
                          window.dispatchEvent(new CustomEvent('zulora-toast', { detail: { title: 'Zulora Drive', message: err?.message || 'Could not upload video to Drive.' } }));
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-sky-200 dark:border-sky-800 bg-sky-50/80 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 text-xs font-semibold hover:bg-sky-100 shadow-xs transition"
                    >
                      <Cloud className="w-3.5 h-3.5" />
                      Save to Drive
                    </button>
                  </div>
                  {Array.isArray(message.videoStoryboard?.scenes) && message.videoStoryboard.scenes.length > 0 && <details className="rounded-lg border border-slate-200/80 px-3 py-2 text-xs dark:border-slate-700/70">
                    <summary className="cursor-pointer font-semibold text-slate-600 dark:text-slate-300">Storyboard · {message.videoStoryboard.totalDuration || message.videoStoryboard.scenes.at(-1)?.end || '?'}s</summary>
                    <ol className="mt-2 space-y-1.5 text-slate-500 dark:text-slate-400">
                      {message.videoStoryboard.scenes.map((scene, sceneIndex) => <li key={`${scene.id || sceneIndex}-${scene.start}`}>
                        <span className="font-semibold">{scene.start}–{scene.end}s</span> · {scene.caption || scene.text || scene.hero || 'Scene'}
                      </li>)}
                    </ol>
                  </details>}
                </div>
              )}
              {((Array.isArray(message.videoFrames) && message.videoFrames.length > 0) || (Array.isArray(message.images) && message.images.length > 0 && message.provider === 'Zulora Video Analyst')) && onOpenContactGrid && (
                <div className="mt-3">
                  <button
                    type="button"
                    onClick={() => onOpenContactGrid(message)}
                    className="inline-flex items-center gap-2 rounded-xl border border-sky-200 bg-sky-50/85 px-3 py-1.5 text-xs font-bold text-sky-700 shadow-xs transition hover:bg-sky-100 dark:border-sky-800/80 dark:bg-sky-950/50 dark:text-sky-300"
                  >
                    <Layers className="h-3.5 w-3.5 text-sky-500" />
                    Inspect 3-FPS Contact Grid &amp; Frames ({message.videoFrames?.length || message.images?.length || 0} slices)
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
              {message.generatedImageUrl && (
                <div className="mt-3 rounded-2xl border border-slate-200/80 bg-white/85 p-3 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="inline-flex items-center gap-1.5 font-bold text-slate-800 dark:text-slate-100">
                      <Sparkles className="h-3.5 w-3.5 text-sky-500" />
                      Deliverable Summary · Image Asset
                    </span>
                    <span className="rounded-md bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                      Ready{message.queryTime ? ` · ${message.queryTime}s` : ''}
                    </span>
                  </div>
                  <div className="overflow-hidden rounded-xl border border-slate-200/80 dark:border-slate-800 shadow-md bg-slate-100/60 dark:bg-slate-900/60">
                    <img
                      src={message.generatedImageUrl}
                      alt="Generated"
                      decoding="async"
                      className="max-h-96 w-full rounded-xl object-contain"
                      onError={event => {
                        const target = event.currentTarget;
                        if (target.dataset.retried) return;
                        target.dataset.retried = '1';
                        if (/^https?:\/\//i.test(target.src)) {
                          const sep = target.src.includes('?') ? '&' : '?';
                          target.src = `${target.src}${sep}_r=${Date.now()}`;
                        }
                      }}
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={message.generatedImageUrl}
                      download="zulora_image.png"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-600 text-white text-xs font-semibold shadow-xs transition"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download Image
                    </a>
                    <a
                      href={message.generatedImageUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-700/60 shadow-xs transition"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Open Full Resolution
                    </a>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          if (!driveAuth.currentUser) await zuloraDriveService.connect();
                          await uploadGeneratedAssetToDrive({ type: 'image', url: message.generatedImageUrl, fileName: `zulora-image-${Date.now()}.png`, folderPath: 'Zulora Images' });
                          window.dispatchEvent(new CustomEvent('zulora-toast', { detail: { title: 'Saved to Zulora Drive', message: 'Image uploaded to your drive.zulora.in workspace.' } }));
                        } catch (err) {
                          window.dispatchEvent(new CustomEvent('zulora-toast', { detail: { title: 'Zulora Drive', message: err?.message || 'Could not upload image to Drive.' } }));
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-sky-200 dark:border-sky-800 bg-sky-50/80 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 text-xs font-semibold hover:bg-sky-100 shadow-xs transition"
                    >
                      <Cloud className="w-3.5 h-3.5" />
                      Save to Drive
                    </button>
                  </div>
                </div>
              )}
              
              {message.streaming && (
                <div className="mt-2 inline-flex items-center gap-2 rounded-full border border-sky-200/50 bg-sky-50/50 px-2.5 py-1 text-[10px] font-semibold text-sky-600 dark:border-sky-900/50 dark:bg-sky-950/30 dark:text-sky-400">
                  <span className="animate-pulse">⚡</span>
                  <span>
                    {message.streamMetrics?.tokens > 0
                      ? `Generating (${message.streamMetrics.tokens.toLocaleString()} tokens · ${message.streamMetrics.tokensPerSec} tok/s)`
                      : 'Thinking & preparing response...'}
                  </span>
                  <span aria-hidden="true" className="inline-block h-3 ml-0.5 align-middle border-r-2 border-sky-500 animate-pulse" />
                </div>
              )}
              {!message.streaming && message.resumeCheckpoint && onResumeChatCheckpoint && (
                <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-sky-200/80 bg-sky-50/70 px-3 py-2 text-xs dark:border-sky-800/70 dark:bg-sky-950/30">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    Paused at {(message.resumeCheckpoint.partialText?.length || 0).toLocaleString()} chars · checkpoint saved
                  </span>
                  <button
                    type="button"
                    onClick={() => onResumeChatCheckpoint(message.resumeCheckpoint)}
                    className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-sky-500 to-indigo-600 px-3 py-1 text-[11px] font-bold text-white shadow-xs hover:opacity-95 transition"
                  >
                    <Play className="h-3 w-3" />
                    Continue
                  </button>
                </div>
              )}
              {!message.streaming && message.tokenUsage && (
                <div className="mt-2 inline-flex flex-wrap items-center gap-2 rounded-full border border-slate-200/70 bg-slate-50/70 px-2.5 py-0.5 text-[10px] font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
                  <span>In: {(Number(message.tokenUsage.inputTokens) || 0).toLocaleString()} tok</span>
                  <span>·</span>
                  <span>Out: {(Number(message.tokenUsage.outputTokens) || 0).toLocaleString()} tok</span>
                  {message.queryTime && (
                    <>
                      <span>·</span>
                      <span>{message.queryTime}s</span>
                    </>
                  )}
                </div>
              )}
              {message.hydrogenLimitNotice && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onSwitchModel?.('gemini-3.8-flash')}
                    className="px-3 py-1.5 rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-400/40 text-xs font-semibold hover:bg-amber-500/25 transition"
                  >
                    Switch to Zulora 3.8 Flash
                  </button>
                  <button
                    type="button"
                    onClick={() => onSwitchModel?.('gemini-3.5-flash-lite')}
                    className="px-3 py-1.5 rounded-xl bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-400/40 text-xs font-semibold hover:bg-emerald-500/25 transition"
                  >
                    Switch to Zulora 3.5 Flash Lite
                  </button>
                  {!isPro && (
                    <button
                      type="button"
                      onClick={() => onOpenPricing?.()}
                      className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-sky-500 to-indigo-600 text-white text-xs font-semibold shadow-xs hover:opacity-95 transition"
                    >
                      Upgrade to Pro (20/day)
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </div>


        {isUser && (
          <div className={`flex items-center px-1 transition-opacity duration-200 ${showActions ? 'opacity-100' : 'opacity-100 sm:opacity-0'}`}>
            <button
              onClick={() => onEdit(message.displayContent || message.content)}
              className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[11px] font-medium text-slate-400 transition hover:bg-slate-100 hover:text-sky-600 dark:hover:bg-slate-800/60 dark:hover:text-sky-400"
              title="Edit and resend this prompt"
            >
              <Pencil className="h-3.5 w-3.5" />
              <span>Edit Prompt</span>
            </button>
          </div>
        )}

        {/* Action Bar — AI messages only */}
        {!isUser && (
          <div className={`flex items-center gap-1 px-1 transition-opacity duration-200 ${showActions ? 'opacity-100' : 'opacity-0'}`}>
            <button
              onClick={() => onCopy(message.content, index)}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/60 transition-all"
              title="Copy"
            >
              {copiedIndex === index ? (
                <Check className="w-3.5 h-3.5 text-emerald-500" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
            </button>
            <button
              onClick={() => onSpeak(message.content, index)}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/60 transition-all"
              title={isSpeaking === index ? 'Stop' : 'Read aloud'}
            >
              {isSpeaking === index ? (
                <VolumeX className="w-3.5 h-3.5 text-sky-500" />
              ) : (
                <Volume2 className="w-3.5 h-3.5" />
              )}
            </button>
            <button
              onClick={() => onExportPdf?.(message, promptContext)}
              className="p-1.5 rounded-lg text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 transition-all"
              title="Download as PDF"
            >
              <FileText className="w-3.5 h-3.5" />
            </button>
            <button className="p-1.5 rounded-lg text-slate-400 hover:text-green-500 hover:bg-slate-100 dark:hover:bg-slate-800/60 transition-all" title="Good response">
              <ThumbsUp className="w-3.5 h-3.5" />
            </button>
            <button className="p-1.5 rounded-lg text-slate-400 hover:text-red-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 transition-all" title="Bad response">
              <ThumbsDown className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
});

MessageBubble.displayName = 'MessageBubble';

/* ============================================================
   WELCOME / EMPTY STATE
   ============================================================ */
const WelcomeScreen = ({ user, onSuggestion }) => (
  <div className="flex-1 flex flex-col items-center justify-center p-6 md:p-10 space-y-8 animate-scale-in">
    {/* Hero */}
    <div className="text-center space-y-3">
      <div className="relative inline-flex">
        <ZuloraLogo variant="star" className="w-16 h-16 rounded-2xl shadow-xl ring-2 ring-sky-500/30" />
        <div className="absolute -inset-1.5 rounded-2xl bg-sky-500/20 blur-xl -z-10" />
      </div>
      <div className="space-y-1">
        <h1 className="text-2xl md:text-3xl font-black text-slate-900 dark:text-white">
          Hello, <span className="azure-gradient-text">{user?.displayName?.split(' ')[0] || 'Guest'}</span> {'\u{1F44B}'} How can Zulora AI help you today?
        </h1>
        <p className="text-slate-500 dark:text-slate-400 text-sm md:text-base">Ask a question or choose a prompt to get started.</p>
      </div>
    </div>

    {/* Suggestion Cards */}
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 w-full max-w-5xl xl:max-w-6xl 2xl:max-w-7xl mx-auto">
      {SUGGESTION_CARDS.map((card, i) => (
        <button
          key={i}
          onClick={() => onSuggestion(card.query)}
          className={`text-left p-4 rounded-xl border ${card.bgColor} ${card.borderColor} glass-card-hover cursor-pointer transition-all duration-200 group`}
        >
          <div className="flex items-start gap-3">
            <div className={`p-2 rounded-lg ${card.bgColor} border ${card.borderColor}`}>
              <card.icon className={`w-4 h-4 ${card.iconColor}`} />
            </div>
            <div className="space-y-0.5 min-w-0">
              <p className="font-semibold text-slate-800 dark:text-slate-200 text-sm leading-tight group-hover:text-sky-600 dark:group-hover:text-sky-400 transition-colors">
                {card.title}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-500">{card.subtitle}</p>
            </div>
            <ChevronRight className="w-4 h-4 text-slate-400 ml-auto flex-shrink-0 opacity-0 group-hover:opacity-100 transition-opacity" />
          </div>
        </button>
      ))}
    </div>
  </div>
);

/* ============================================================
   MAIN CHAT INTERFACE
   ============================================================ */
export const ChatInterface = ({ activeSession, onUpdateSession, onNewChat, onOpenVoiceAssistant, pendingLibraryAsset, onLibraryAssetConsumed, guestMode = false, onNavigate, onOpenRewards }) => {
  const { currentUser, userProfile, isPro, tier, usage, setIsUsageModalOpen, setIsPricingModalOpen, checkUsage, recordUsage } = useAuth();
  const [liveLimits, setLiveLimits] = useState(null);

  const [messages, setMessages] = useState([]);
  const [inputPrompt, setInputPrompt] = useState('');
  const [loading, setLoading] = useState(false);
  const [showThinking, setShowThinking] = useState(false);
  const [mediaAnalysisStatus, setMediaAnalysisStatus] = useState('');
  const [modelPreference, setModelPreference] = useState(() => readStoredModelPreference('zulora_chat_model_preference') || readStoredModelPreference(`${CHAT_MODEL_PREFERENCE_KEY}_guest`) || 'auto');
  const [enableWebSearch, setEnableWebSearch] = useState(false);
  const [attachments, setAttachments] = useState([]);
  const [attachmentPreviewUrls, setAttachmentPreviewUrls] = useState(() => new Map());
  const [messageMedia, setMessageMedia] = useState(() => new Map());
  const [isListening, setIsListening] = useState(false);
  const [copiedIndex, setCopiedIndex] = useState(null);
  const [isSpeakingIndex, setIsSpeakingIndex] = useState(null);
  const [showModelMenu, setShowModelMenu] = useState(false);
  const [effortLevel, setEffortLevel] = useState(() => { try { return localStorage.getItem(EFFORT_STORAGE_KEY) || DEFAULT_EFFORT; } catch { return DEFAULT_EFFORT; } });
  const [showEffortMenu, setShowEffortMenu] = useState(false);
  const [showScrollBtn, setShowScrollBtn] = useState(false);
  const [isAtBottom, setIsAtBottom] = useState(true);
  const [queryTime, setQueryTime] = useState(null);
  const [showGuestUpgrade, setShowGuestUpgrade] = useState(false);
  const [guestUsage, setGuestUsage] = useState(() => guestGate.check());
  const [showMoreTools, setShowMoreTools] = useState(false);
  const [builderArtifact, setBuilderArtifact] = useState(null);
  const [exportArtifactsMap, setExportArtifactsMap] = useState(() => new Map());
  const [swarmMode, setSwarmMode] = useState(false);
  const [swarmDrawerOpen, setSwarmDrawerOpen] = useState(false);
  const [swarmState, setSwarmState] = useState(null);
  const [swarmQuota, setSwarmQuota] = useState({ allowed: true, used: 0, limit: 5, remaining: 5, tierLabel: 'Free' });
  const [remindersOpen, setRemindersOpen] = useState(false);
  const [driveOpen, setDriveOpen] = useState(false);
  const [contactGridModal, setContactGridModal] = useState(null);
  const [savingChatDrive, setSavingChatDrive] = useState(false);
  const lastPersistedVideoUrlRef = useRef('');
  const lastPersistedImageUrlRef = useRef('');
  const lastPersistedImagePublicIdRef = useRef('');
  const imageEditLockRef = useRef(new Set());
  const lastLimitsFetchAtRef = useRef(0);

  useEffect(() => {
    purgeExpiredLocalGalleryMedia(currentUser?.uid || 'guest');
  }, [currentUser?.uid]);

  const refreshSwarmQuota = useCallback(async () => {
    const effectiveIsPro = Boolean(isPro || userProfile?.isPro || /pro|ultra/i.test(String(userProfile?.planTier || userProfile?.tier || '')));
    const q = await checkSwarmDailyQuota(currentUser?.uid, userProfile?.planTier || 'free', effectiveIsPro);
    setSwarmQuota(q);
    return q;
  }, [currentUser?.uid, isPro, userProfile?.isPro, userProfile?.planTier, userProfile?.tier]);

  const executeSwarmPipeline = useCallback(async ({
    promptText,
    checkpointData = null,
    controller,
    targetAssistantId,
    targetSessionId,
    targetSessionTitle,
    baseMessages,
    stepPushFn
  }) => {
    const startTime = Date.now();
    const isResume = Boolean(checkpointData);
    const effectiveIsPro = Boolean(isPro || userProfile?.isPro || /pro|ultra/i.test(String(userProfile?.planTier || userProfile?.tier || '')));
    if (!isResume) {
      const qCheck = await checkSwarmDailyQuota(currentUser?.uid, userProfile?.planTier || 'free', effectiveIsPro);
      setSwarmQuota(qCheck);
      if (!qCheck.allowed && !effectiveIsPro) {
        const quotaMsg = {
          id: targetAssistantId,
          role: 'assistant',
          content: buildSwarmQuotaMessage(qCheck),
          timestamp: Date.now(),
          model: 'Zulora Swarm · Quota',
          provider: 'Zulora Swarm'
        };
        setMessages([...baseMessages.filter(m => m.id !== targetAssistantId), quotaMsg]);
        setIsPricingModalOpen(true);
        return;
      }
    }

    const doneSet = new Set(Array.isArray(checkpointData?.completedAgents) ? checkpointData.completedAgents : []);
    const initialSquad = (effectiveIsPro ? SWARM_AGENT_ROSTER : SWARM_AGENT_ROSTER.filter(a => !a.proOnly))
      .map(a => ({ ...a, status: doneSet.has(a.id) ? 'done' : 'queued', note: doneSet.has(a.id) ? 'Restored from checkpoint' : '' }));
    let liveSwarm = {
      runId: checkpointData?.runId || `swarm_${Date.now()}`,
      prompt: checkpointData?.prompt || promptText,
      domain: checkpointData?.domain || 'app',
      tier: effectiveIsPro ? 'pro' : 'free',
      squadSize: initialSquad.length,
      agents: initialSquad,
      feed: Array.isArray(checkpointData?.searches) && checkpointData.blueprint
        ? [{ id: `resume_${Date.now()}`, agentId: 'lead_planner', agentName: 'Checkpoint Manager', section: 'resume', title: `Resuming from ${checkpointData.step}`, content: 'Continuing cleanly without losing completed work.', timestamp: Date.now() }]
        : [],
      searches: Array.isArray(checkpointData?.searches) ? checkpointData.searches : [],
      artifactCode: String(checkpointData?.artifactCode || ''),
      architectureMarkdown: String(checkpointData?.blueprint || ''),
      qaChecks: Array.isArray(checkpointData?.qaChecks) ? checkpointData.qaChecks : [],
      critiquePassCount: Number(checkpointData?.critiquePassCount || 0),
      tokenUsage: checkpointData?.tokenUsage || { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
      status: 'running',
      checkpoint: checkpointData || undefined
    };

    const persistCheckpoint = (cp) => {
      if (!cp) return;
      try { localStorage.setItem(`zulora_swarm_checkpoint_${currentUser?.uid || 'guest'}`, JSON.stringify(cp)); } catch { /* ignore */ }
    };

    setSwarmState({ ...liveSwarm });
    setSwarmDrawerOpen(true);
    stepPushFn?.(isResume ? `Resuming Swarm from checkpoint (${checkpointData?.step})...` : `Deploying ${initialSquad.length}-Agent Autonomous Swarm squad...`, 'running');

    let completedPayload = null;
    let streamedCodeBuf = String(checkpointData?.artifactCode || '');

    try {
      const idToken = currentUser?.getIdToken ? await currentUser.getIdToken().catch(() => '') : '';
      const swarmResp = await fetch('/api/swarm/execute', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(idToken ? { Authorization: `Bearer ${idToken}` } : {})
        },
        body: JSON.stringify({
          prompt: promptText,
          enableWebSearch: Boolean(enableWebSearch),
          planTier: effectiveIsPro ? 'pro' : (userProfile?.planTier || 'free'),
          isResume,
          ...(checkpointData ? { checkpoint: checkpointData } : {})
        })
      });

      const contentType = swarmResp.headers.get('content-type') || '';
      if (!swarmResp.ok || !contentType.includes('text/event-stream') || !swarmResp.body) {
        const errRaw = await swarmResp.text().catch(() => '');
        let errJson = null;
        try { errJson = errRaw ? JSON.parse(errRaw) : null; } catch { errJson = null; }
        if (errJson?.swarmLimitReached) setIsPricingModalOpen(true);
        throw new Error(errJson?.error || `Swarm failed (HTTP ${swarmResp.status})`);
      }

      const reader = swarmResp.body.getReader();
      const decoder = new TextDecoder();
      let sseBuf = '';

      while (true) {
        const { value, done } = await reader.read();
        sseBuf += decoder.decode(value || new Uint8Array(), { stream: !done });
        const frames = sseBuf.split('\n\n');
        sseBuf = frames.pop() || '';
        for (const frame of frames) {
          const eventMatch = frame.match(/^event:\s*([^\r\n]+)/m);
          const dataLines = frame.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trim());
          if (!eventMatch || !dataLines.length) continue;
          const evtName = eventMatch[1].trim();
          let payload = null;
          try { payload = JSON.parse(dataLines.join('\n')); } catch { continue; }

          if (evtName === 'swarm_init') {
            liveSwarm = {
              ...liveSwarm,
              runId: payload.runId || liveSwarm.runId,
              domain: payload.domain || liveSwarm.domain,
              tier: payload.tier || liveSwarm.tier,
              squadSize: payload.squadSize || liveSwarm.squadSize,
              agents: Array.isArray(payload.agents) ? payload.agents : liveSwarm.agents
            };
          } else if (evtName === 'agent_status') {
            liveSwarm = {
              ...liveSwarm,
              agents: liveSwarm.agents.map(a =>
                a.id === payload.agentId ? { ...a, status: payload.status, note: payload.note || a.note } : a
              )
            };
            if (payload.status === 'running') {
              stepPushFn?.(`${payload.name}: ${payload.note || 'Working...'}`, 'running');
            }
          } else if (evtName === 'search_event') {
            liveSwarm = { ...liveSwarm, searches: [...liveSwarm.searches, payload] };
          } else if (evtName === 'blackboard_update') {
            liveSwarm = {
              ...liveSwarm,
              feed: [...liveSwarm.feed, payload],
              ...(payload.section === 'strategyPlan' ? { architectureMarkdown: payload.content } : {})
            };
          } else if (evtName === 'code_chunk') {
            if (payload.reset) {
              streamedCodeBuf = payload.delta || '';
            } else {
              if (payload.refinementPass && payload.refinementPass > liveSwarm.critiquePassCount) {
                streamedCodeBuf = '';
              }
              streamedCodeBuf += payload.delta || '';
            }
            liveSwarm = {
              ...liveSwarm,
              critiquePassCount: payload.refinementPass || liveSwarm.critiquePassCount,
              artifactCode: streamedCodeBuf
            };
          } else if (evtName === 'qa_report') {
            liveSwarm = {
              ...liveSwarm,
              qaChecks: Array.isArray(payload.checks) ? payload.checks : liveSwarm.qaChecks,
              critiquePassCount: payload.passCount || liveSwarm.critiquePassCount
            };
          } else if (evtName === 'checkpoint') {
            liveSwarm = { ...liveSwarm, checkpoint: payload };
            persistCheckpoint(payload);
          } else if (evtName === 'swarm_complete') {
            completedPayload = payload;
            liveSwarm = {
              ...liveSwarm,
              artifactCode: payload.artifactCode || liveSwarm.artifactCode,
              architectureMarkdown: payload.architectureMarkdown || liveSwarm.architectureMarkdown,
              qaChecks: Array.isArray(payload.qaChecks) ? payload.qaChecks : liveSwarm.qaChecks,
              tokenUsage: payload.tokenUsage || liveSwarm.tokenUsage,
              elapsedMs: payload.elapsedMs,
              status: 'completed'
            };
          } else if (evtName === 'error') {
            liveSwarm = { ...liveSwarm, status: payload.stopped ? 'stopped' : 'error', errorMessage: payload.error };
            setSwarmState({ ...liveSwarm });
            if (!payload.stopped) throw new Error(payload.error || 'Swarm error');
          }
          setSwarmState({ ...liveSwarm });
        }
        if (done) break;
      }

      if (!isResume) {
        await recordSwarmDailyUsage(currentUser?.uid);
        await refreshSwarmQuota().catch(() => {});
        await recordUsage('chat', false, Number(liveSwarm.tokenUsage?.totalTokens) || 2500).catch(() => {});
        refreshLiveLimits().catch(() => {});
      }

      const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
      setQueryTime(elapsed);
      const aiMsg = {
        id: targetAssistantId,
        role: 'assistant',
        content: completedPayload?.summary || 'Swarm execution completed. Open the Live Swarm Sandbox to preview, inspect code, or download.',
        timestamp: Date.now(),
        model: `Zulora Swarm · ${liveSwarm.squadSize} Agents`,
        provider: 'Zulora Swarm',
        queryTime: elapsed,
        swarmRun: liveSwarm
      };
      const finalMessages = [...baseMessages.filter(m => m.id !== targetAssistantId), aiMsg];
      setMessages(finalMessages);
      if (currentUser?.uid) {
        await firestoreService.saveChatSession(currentUser.uid, targetSessionId, { id: targetSessionId, title: targetSessionTitle, messages: finalMessages, updatedAt: Date.now(), model: modelPreference, modelPreference, pending: false, generationState: 'complete' }).catch(console.warn);
      }
      onUpdateSession?.({ id: targetSessionId, title: targetSessionTitle, messages: finalMessages, updatedAt: Date.now(), model: modelPreference, modelPreference, pending: false, generationState: 'complete' });
    } catch (swarmErr) {
      const stoppedByUser = swarmErr?.name === 'AbortError' || controller.signal.aborted;
      const fallbackCheckpoint = liveSwarm.checkpoint || {
        runId: liveSwarm.runId,
        step: streamedCodeBuf ? 'phase2_partial' : liveSwarm.architectureMarkdown ? 'phase1_planned' : 'init',
        prompt: promptText,
        domain: liveSwarm.domain,
        blueprint: liveSwarm.architectureMarkdown,
        researchSummary: '',
        searches: liveSwarm.searches,
        artifactCode: streamedCodeBuf,
        qaChecks: liveSwarm.qaChecks,
        critiquePassCount: liveSwarm.critiquePassCount,
        completedAgents: liveSwarm.agents.filter(a => a.status === 'done').map(a => a.id),
        tokenUsage: liveSwarm.tokenUsage,
        updatedAt: Date.now()
      };
      persistCheckpoint(fallbackCheckpoint);
      liveSwarm = {
        ...liveSwarm,
        artifactCode: streamedCodeBuf,
        checkpoint: fallbackCheckpoint,
        status: stoppedByUser ? 'stopped' : 'error',
        errorMessage: stoppedByUser
          ? 'Swarm paused cleanly. Your partial build & checkpoint were saved—click Resume From Checkpoint to continue.'
          : (swarmErr?.message || 'Swarm interrupted cleanly. Click Resume From Checkpoint to continue from where it stopped.')
      };
      setSwarmState({ ...liveSwarm });
      const pausedMsg = {
        id: targetAssistantId,
        role: 'assistant',
        content: `### Zulora Swarm Paused — Checkpoint Saved\n\n${liveSwarm.errorMessage}\n\nClick **Open Live Swarm Sandbox** below and choose **Resume From Checkpoint** to finish without restarting from scratch.`,
        timestamp: Date.now(),
        model: `Zulora Swarm · Checkpoint`,
        provider: 'Zulora Swarm',
        swarmRun: liveSwarm
      };
      setMessages([...baseMessages.filter(m => m.id !== targetAssistantId), pausedMsg]);
    }
  }, [currentUser, enableWebSearch, isPro, modelPreference, onUpdateSession, refreshSwarmQuota, setIsPricingModalOpen, userProfile]);

  useEffect(() => {
    refreshSwarmQuota().catch(() => {});
  }, [refreshSwarmQuota]);

  const messagesEndRef = useRef(null);
  const messagesContainerRef = useRef(null);
  const fileInputRef = useRef(null);
  const cameraInputRef = useRef(null);
  const preparedAttachmentDataRef = useRef(new Map());
  const messagePreviewUrlsRef = useRef(new Set());
  const lastActiveSessionIdRef = useRef(activeSession?.id || '');
  const recognitionRef = useRef(null);
  const textareaRef = useRef(null);
  const speechRef = useRef(null);
  const sendingRef = useRef(false);
  const thinkingTimerRef = useRef(null);
  const activeStreamCleanupsRef = useRef(new Set());
  const activeRequestsRef = useRef(new Map());
  const activeGenerationControllerRef = useRef(null);
  const chatMountedRef = useRef(true);
  // App-switch stream persistence: tracks page visibility without aborting active streams
  const isHiddenRef = useRef(false);
  const userRequestedStopRef = useRef(false);
  const modelPreferenceKey = `${CHAT_MODEL_PREFERENCE_KEY}_${currentUser?.uid || 'guest'}`;
  const skipModelPreferenceWriteRef = useRef(false);

  useEffect(() => {
    skipModelPreferenceWriteRef.current = true;
    const stored = readStoredModelPreference(modelPreferenceKey) || readStoredModelPreference('zulora_chat_model_preference');
    const sessionModel = activeSession?.modelPreference || activeSession?.model;
    if (stored) {
      setModelPreference(stored);
      return;
    }
    if (typeof sessionModel === 'string' && sessionModel.trim()) {
      setModelPreference(sessionModel);
    } else {
      setModelPreference('auto');
    }
  }, [activeSession?.id, modelPreferenceKey]);

  useEffect(() => {
    if (skipModelPreferenceWriteRef.current) {
      skipModelPreferenceWriteRef.current = false;
      return;
    }
    try {
      localStorage.setItem(modelPreferenceKey, modelPreference);
      localStorage.setItem('zulora_chat_model_preference', modelPreference);
    } catch { /* The selected model remains active for this chat session. */ }
  }, [modelPreference, modelPreferenceKey]);

  const handleModelPreferenceChange = useCallback(nextModel => {
    setModelPreference(nextModel);
    try {
      localStorage.setItem(modelPreferenceKey, nextModel);
      localStorage.setItem('zulora_chat_model_preference', nextModel);
    } catch { /* The selected model remains active for this chat session. */ }
    if (activeSession?.id) {
      onUpdateSession?.({ ...activeSession, model: nextModel, modelPreference: nextModel, updatedAt: Date.now() });
    }
  }, [activeSession, modelPreferenceKey, onUpdateSession]);

  const stopGeneration = useCallback(() => {
    const controller = activeGenerationControllerRef.current;
    if (!controller) return;
    userRequestedStopRef.current = true;
    controller.abort();
    activeGenerationControllerRef.current = null;
    sendingRef.current = false;
    setLoading(false);
    setShowThinking(false);
    setMediaAnalysisStatus('');
    setTimeout(() => { userRequestedStopRef.current = false; }, 0);
  }, []);

  useEffect(() => {
    chatMountedRef.current = true;
    return () => {
      chatMountedRef.current = false;
      clearTimeout(thinkingTimerRef.current);
      if (userRequestedStopRef.current) {
        activeGenerationControllerRef.current?.abort();
      }
      for (const cleanup of activeStreamCleanupsRef.current) cleanup();
      activeStreamCleanupsRef.current.clear();
    };
  }, []);

      // Real-time credit & token quota refresh (throttled to prevent /api/limits loops)
      const refreshLiveLimits = useCallback(async (event) => {
        if (!currentUser?.uid) return;
        if (event?.detail && Number.isFinite(Number(event.detail.usedTokens))) {
          setLiveLimits(prev => ({ ...(prev || {}), ...event.detail }));
        }
        const nowMs = Date.now();
        if (event && nowMs - lastLimitsFetchAtRef.current < 2_500) return;
        lastLimitsFetchAtRef.current = nowMs;
        try {
          const next = await requestLimits(currentUser);
          if (next) setLiveLimits(next);
        } catch { /* fallback to context usage */ }
      }, [currentUser?.uid]);

      useEffect(() => {
        refreshLiveLimits();
        window.addEventListener('zulora-usage-updated', refreshLiveLimits);
        const timer = window.setInterval(refreshLiveLimits, 15_000);
        return () => {
          window.removeEventListener('zulora-usage-updated', refreshLiveLimits);
          window.clearInterval(timer);
        };
      }, [refreshLiveLimits]);

  const effectiveTier = String(tier || 'free').toLowerCase();
  const creditSummary = React.useMemo(() => {
    const tokenLimit = Number(liveLimits?.tokenLimit) || (effectiveTier === 'ultra' ? 8_000_000 : effectiveTier === 'pro' ? 200_000 : 70_000);
    const usedTokens = Math.max(0, Number(liveLimits?.usedTokens ?? usage?.tokenUsed) || 0);
    const remainingTokens = Math.max(0, tokenLimit - usedTokens);
    const usedPercent = Math.max(0, Math.min(100, Math.floor((usedTokens / Math.max(1, tokenLimit)) * 100)));
    const chatLimit = Number(liveLimits?.chatLimit) || (effectiveTier === 'ultra' ? 300 : effectiveTier === 'pro' ? 120 : 60);
    const chatCount = Math.max(0, Number(liveLimits?.chatCount ?? usage?.chatCount) || 0);
    const chatRemaining = Math.max(0, Number(liveLimits?.chatRemaining ?? (chatLimit - chatCount)));
    const expiresMs = userProfile?.proExpiresAt ? Date.parse(String(userProfile.proExpiresAt)) : 0;
    const subscriptionDaysLeft = (effectiveTier === 'pro' || effectiveTier === 'ultra') && Number.isFinite(expiresMs) && expiresMs > Date.now()
      ? Math.max(1, Math.ceil((expiresMs - Date.now()) / 86_400_000))
      : null;
    const planLabel = effectiveTier === 'ultra' ? 'Ultra Pro Max' : effectiveTier === 'pro' ? 'Pro' : 'Free';
    return {
      tier: effectiveTier,
      planLabel,
      tokenLimit,
      usedTokens,
      remainingTokens,
      usedPercent,
      chatLimit,
      chatCount,
      chatRemaining,
      subscriptionDaysLeft,
    };
  }, [effectiveTier, liveLimits, usage, userProfile?.proExpiresAt]);

  // Re-arm active PWA reminders & alarms on login / load
  useEffect(() => {
    syncAndArmReminders(currentUser?.uid).catch(() => {});
  }, [currentUser?.uid]);

  // Image Studio -> Chat live sync listener
  useEffect(() => {
    const handleStudioImage = event => {
      const detail = event?.detail || {};
      if (!detail.url) return;
      const studioMsg = {
        id: `studio_${Date.now()}`,
        role: 'assistant',
        content: `Imported from **Zulora Image Studio**${detail.style ? ` (${detail.style})` : ''}:\n\n> ${detail.prompt || 'Studio Generated Image'}\n\nYou can ask me to edit, restyle, animate, or build a website/app using this image.`,
        timestamp: Date.now(),
        model: 'Zulora Image Studio',
        provider: 'Image Studio Sync',
        generatedImageUrl: detail.url
      };
      setMessages(prev => {
        const next = [...prev, studioMsg];
        const sid = activeSession?.id || `chat_${Date.now()}`;
        if (currentUser?.uid) {
          firestoreService.saveChatSession(currentUser.uid, sid, {
            id: sid,
            title: activeSession?.title || 'Studio Image Session',
            messages: next,
            updatedAt: Date.now(),
            pending: false,
            generationState: 'complete'
          }).catch(() => {});
        }
        onUpdateSession?.({ id: sid, title: activeSession?.title || 'Studio Image Session', messages: next, updatedAt: Date.now(), pending: false, generationState: 'complete' });
        return next;
      });
    };
    window.addEventListener('zulora-insert-studio-image', handleStudioImage);
    return () => window.removeEventListener('zulora-insert-studio-image', handleStudioImage);
  }, [activeSession?.id, activeSession?.title, currentUser?.uid, onUpdateSession]);

  // Request notification permission for background push completion alerts
  useEffect(() => {
    if (currentUser?.uid && typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'default') {
      requestNotificationPermission(currentUser.uid, db).catch(() => {});
    }
  }, [currentUser?.uid]);

  useEffect(() => {
    const nextSessionId = activeSession?.id || '';
    const previousSessionId = lastActiveSessionIdRef.current;
    if (previousSessionId !== nextSessionId && (previousSessionId || !nextSessionId)) {
      setMessageMedia(new Map());
      for (const url of messagePreviewUrlsRef.current) URL.revokeObjectURL(url);
      messagePreviewUrlsRef.current.clear();
    }
    lastActiveSessionIdRef.current = nextSessionId;
    const savedVideoAsset = activeSession?.mediaAssets?.videoUrl
      || (Array.isArray(activeSession?.messages) ? [...activeSession.messages].reverse().find(m =>
        m?.videoSourceUrl
        || m?.videoContext?.videoUrl
        || (Array.isArray(m?.mediaAttachments) && m.mediaAttachments.some(a => a?.mimeType?.startsWith('video/') && a?.url))
      ) : null);
    const matchedVideoAttachment = Array.isArray(savedVideoAsset?.mediaAttachments)
      ? savedVideoAsset.mediaAttachments.find(a => a?.mimeType?.startsWith('video/') && a?.url)?.url
      : '';
    lastPersistedVideoUrlRef.current = typeof savedVideoAsset === 'string'
      ? savedVideoAsset
      : (savedVideoAsset?.videoSourceUrl || savedVideoAsset?.videoContext?.videoUrl || matchedVideoAttachment || '');
    const savedImgAsset = activeSession?.mediaAssets?.imageUrl
      || (Array.isArray(activeSession?.messages) ? [...activeSession.messages].reverse().find(m =>
        m?.cloudinaryImageUrl
        || m?.generatedImageUrl
        || (Array.isArray(m?.mediaAttachments) && m.mediaAttachments.some(a => a?.mimeType?.startsWith('image/') && a?.url))
      ) : null);
    const matchedImageAttachment = Array.isArray(savedImgAsset?.mediaAttachments)
      ? savedImgAsset.mediaAttachments.find(a => a?.mimeType?.startsWith('image/') && a?.url)?.url
      : '';
    lastPersistedImageUrlRef.current = typeof savedImgAsset === 'string'
      ? savedImgAsset
      : (savedImgAsset?.cloudinaryImageUrl || savedImgAsset?.generatedImageUrl || matchedImageAttachment || '');
    const sessionIsProcessing = Array.from(activeRequestsRef.current.values()).includes(nextSessionId);
    setLoading(sessionIsProcessing);
    setShowThinking(sessionIsProcessing);
  }, [activeSession?.id]);

  useEffect(() => () => {
    for (const url of messagePreviewUrlsRef.current) URL.revokeObjectURL(url);
    messagePreviewUrlsRef.current.clear();
  }, []);

  useEffect(() => {
    const previews = new Map();
    attachments.forEach(file => {
      if (isImageAttachment(file) || attachmentMimeType(file).startsWith('video/')) previews.set(file, URL.createObjectURL(file));
    });
    setAttachmentPreviewUrls(previews);
    return () => previews.forEach(url => URL.revokeObjectURL(url));
  }, [attachments]);

  // Sync messages when activeSession changes without interrupting an active live stream
  useEffect(() => {
    if (Array.isArray(activeSession?.messages)) {
      const sessionIsLive = Array.from(activeRequestsRef.current.values()).includes(activeSession.id);
      if (sessionIsLive) return;
      setMessages(activeSession.messages
        .filter(message => message && typeof message === 'object')
        .map(message => message.streaming
          ? { ...message, streaming: false, interrupted: true }
          : message));
    } else {
      setMessages([]);
    }
  }, [activeSession?.id, activeSession?.messages]);

  // App-switch stream persistence: track page visibility so we can suppress
  // spurious AbortError disconnects when the user backgrounds the browser tab
  useEffect(() => {
    const onVisibilityChange = () => { isHiddenRef.current = document.hidden; };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, []);

  // Scroll to bottom when messages update
  useEffect(() => {
    if (isAtBottom) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, loading]);

  // Track scroll position
  const handleScroll = useCallback(() => {
    const container = messagesContainerRef.current;
    if (!container) return;
    const distFromBottom = container.scrollHeight - container.scrollTop - container.clientHeight;
    setShowScrollBtn(distFromBottom > 120);
    setIsAtBottom(distFromBottom < 60);
  }, []);

  // Auto-resize textarea
  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = Math.min(ta.scrollHeight, 180) + 'px';
  }, [inputPrompt]);

  // Initialize Speech Recognition
  useEffect(() => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (SpeechRecognition) {
      const recognition = new SpeechRecognition();
      recognition.continuous = false;
      recognition.interimResults = false;
      recognition.lang = 'en-US';
      recognition.onresult = (e) => {
        const transcript = e.results[0][0].transcript;
        setInputPrompt(prev => prev ? `${prev} ${transcript}` : transcript);
        setIsListening(false);
      };
      recognition.onerror = () => setIsListening(false);
      recognition.onend = () => setIsListening(false);
      recognitionRef.current = recognition;
    }
  }, []);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  const toggleListening = () => {
    if (!recognitionRef.current) return;
    if (isListening) {
      recognitionRef.current.stop();
      setIsListening(false);
    } else {
      recognitionRef.current.start();
      setIsListening(true);
    }
  };

  const handleCopy = useCallback((text, index) => {
    if (!navigator.clipboard?.writeText) return;
    navigator.clipboard.writeText(text).then(() => {
      setCopiedIndex(index);
      setTimeout(() => setCopiedIndex(null), 2000);
    }).catch(error => console.warn('Could not copy chat text:', error));
  }, []);

  const handleEditPrompt = useCallback(text => {
    const value = String(text || '');
    setInputPrompt(value);
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(value.length, value.length);
    });
  }, []);

  const handleSpeak = useCallback((text, index) => {
    if (!window.speechSynthesis) return;
    if (isSpeakingIndex === index) {
      window.speechSynthesis.cancel();
      setIsSpeakingIndex(null);
      return;
    }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text.replace(/[#*`_]/g, ''));
    utter.rate = 0.95;
    utter.pitch = 1;
    utter.onend = () => setIsSpeakingIndex(null);
    utter.onerror = () => setIsSpeakingIndex(null);
    speechRef.current = utter;
    window.speechSynthesis.speak(utter);
    setIsSpeakingIndex(index);
  }, [isSpeakingIndex]);

  const getAttachmentDataUrl = useCallback((file, signal) => {
    let pending = preparedAttachmentDataRef.current.get(file);
    if (!pending) {
      if (isPdfAttachment(file) && file.size > 3 * 1024 * 1024) {
        pending = Promise.reject(new Error('PDFs must be 3 MB or smaller to attach. Save a smaller copy and try again.'));
      } else if (isImageAttachment(file)) {
        // Compress high-res images safely under 1.2 MB so base64 JSON stays well within serverless limits
        pending = imageFileToDataUrl(file, { maxDimension: 1800, maxBytes: 1_200_000, signal });
      } else {
        pending = readFileAsDataUrl(file, signal);
      }
      preparedAttachmentDataRef.current.set(file, pending);
      pending.catch(() => preparedAttachmentDataRef.current.delete(file));
    }
    return pending;
  }, []);

  const addAttachments = useCallback(files => {
    const incoming = Array.from(files || []).filter(Boolean).map(normalizeAttachmentFile);
    setAttachments(previous => {
      const added = incoming.slice(0, Math.max(0, 10 - previous.length));
      added.forEach(file => {
        // Instant client-side Base64 conversion without waiting for send
        getAttachmentDataUrl(file).catch(() => {});
      });
      return [...previous, ...added];
    });
  }, [getAttachmentDataUrl]);

  useEffect(() => {
    if (!pendingLibraryAsset?.url) return undefined;
    let cancelled = false;
    const insertAsset = async () => {
      if (String(pendingLibraryAsset.type || '').startsWith('video/')) {
        setInputPrompt(previous => `${previous}${previous.trim() ? '\n\n' : ''}Use this video from my Zulora Library as context: ${pendingLibraryAsset.name || 'video'} (${pendingLibraryAsset.url})`);
        onLibraryAssetConsumed?.();
        return;
      }
      try {
        const response = await fetch(pendingLibraryAsset.url);
        if (!response.ok) throw new Error(`File request returned HTTP ${response.status}.`);
        const blob = await response.blob();
        const type = blob.type || pendingLibraryAsset.type || 'application/octet-stream';
        const name = pendingLibraryAsset.name || pendingLibraryAsset.fileName || 'library-file';
        const file = new File([blob], name, { type });
        if (cancelled) return;
        addAttachments([file]);
      } catch (error) {
        if (!cancelled) setInputPrompt(previous => `${previous}${previous.trim() ? '\n\n' : ''}Use this Zulora Library asset as context: ${pendingLibraryAsset.name || 'file'} (${pendingLibraryAsset.url})`);
        console.warn('Could not attach Library file bytes; added its link to the prompt instead:', error.message);
      } finally {
        if (!cancelled) onLibraryAssetConsumed?.();
      }
    };
    insertAsset();
    return () => { cancelled = true; };
  }, [pendingLibraryAsset, addAttachments, onLibraryAssetConsumed]);

  const handleFileSelect = event => {
    const selectedFiles = Array.from(event.currentTarget.files || []).map(normalizeAttachmentFile)
      .slice(0, Math.max(0, 10 - attachments.length));
    try {
      addAttachments(selectedFiles);
    } finally {
      event.currentTarget.value = null;
    }
  };

  const handlePaste = useCallback(event => {
    const imageFiles = Array.from(event.clipboardData?.items || [])
      .filter(item => item.kind === 'file' && item.type.startsWith('image/'))
      .map(item => item.getAsFile())
      .filter(Boolean)
      .map((file, index) => new File([file], `clipboard-image-${Date.now()}-${index}.${file.type.split('/')[1]?.replace('jpeg', 'jpg') || 'png'}`, { type: file.type }));
    if (!imageFiles.length) return;
    event.preventDefault();
    addAttachments(imageFiles);
  }, [addAttachments]);

  const handleDrop = useCallback(event => {
    event.preventDefault();
    const files = Array.from(event.dataTransfer?.files || []).map(normalizeAttachmentFile);
    addAttachments(files);
  }, [addAttachments]);

  const removeAttachment = (idx) => {
    if (attachments[idx]) {
      preparedAttachmentDataRef.current.delete(attachments[idx]);
    }
    setAttachments(prev => prev.filter((_, i) => i !== idx));
  };

  const buildContextMessages = useCallback(() => {
    // Native Google connector results are handled directly by the connector
    // engine. Window history cleanly to the latest 10 turns and trim massive old
    // code blocks so follow-ups never inflate input tokens.
    const windowed = messages
      .filter(message => message.provider !== 'Native API Connectors')
      .slice(-10)
      .map((message, idx, arr) => {
        const isLast = idx === arr.length - 1;
        let text = String(message.content || '');
        if (!isLast && text.length > 2600) {
          text = text.replace(/```[^\r\n]*\r?\n[\s\S]{1200,}?```/g, (block) => {
            const lang = block.match(/^```([^\r\n]*)/)?.[1]?.trim() || 'code';
            return `\`\`\`${lang}\n[Earlier ${lang} output omitted for token efficiency]\n\`\`\``;
          }).slice(-3000);
        }
        const videoNote = message?.videoContext?.summary ? `\n\n${message.videoContext.summary}` : '';
        return { role: message.role, content: `${text}${videoNote}`.trim(), hasVideoNote: Boolean(videoNote) };
      });

    const sessionVideoSummary = activeSession?.videoContext?.summary;
    const hasVideoNoteInWindow = windowed.some(m => m.hasVideoNote);
    const cleaned = windowed.map(({ role, content }) => ({ role, content }));
    if (sessionVideoSummary && !hasVideoNoteInWindow) {
      cleaned.unshift({ role: 'user', content: sessionVideoSummary });
    }
    return cleaned;
  }, [messages, activeSession?.videoContext?.summary]);

  const sendMessage = useCallback(async (promptOverride = null) => {
    if (sendingRef.current) return;
    if (currentUser?.blocked || (typeof userProfile !== "undefined" && userProfile?.blocked)) {
      const blockedNotice = {
        id: `blocked_${Date.now()}`,
        role: 'assistant',
        content: '⚠️ **Account Suspended**: Your Zulora AI account has been suspended by an administrator. Please contact support at `zulora.help@gmail.com` for assistance.',
        timestamp: Date.now(),
        model: 'Access Control',
        provider: 'Zulora Security'
      };
      setMessages(prev => [...prev, blockedNotice]);
      return;
    }
    const hasAttachments = attachments && attachments.length > 0;
    let candidate = typeof promptOverride === 'string' ? promptOverride : inputPrompt;
    if (!candidate && typeof document !== 'undefined') {
      const textareaEl = document.getElementById('chat-textarea');
      if (textareaEl && textareaEl.value) {
        candidate = textareaEl.value;
      }
    }
    const basePrompt = String(candidate ?? '').trim() || (hasAttachments ? 'Please analyze the attached image or document.' : '');
    if (!basePrompt) return;

    console.log('Sending message:', basePrompt);

    // Immediately reset input and file states for instant responsive feedback
    const activeAttachedFiles = [...attachments];
    setInputPrompt('');
    setAttachments([]);
    if (typeof document !== 'undefined') {
      const textareaEl = document.getElementById('chat-textarea');
      if (textareaEl) textareaEl.value = '';
    }

    const codeGenerationRequest = isCodeGenerationPrompt(basePrompt);
    const hasSessionVideoContext = Boolean(activeSession?.videoContext?.summary || messages.some(m => m?.videoContext?.summary));
    const simpleQuery = !hasSessionVideoContext && isSimpleChatRequest(basePrompt, { attachments: activeAttachedFiles, webSearch: enableWebSearch });
    const generationController = new AbortController();
    activeGenerationControllerRef.current = generationController;
    setMediaAnalysisStatus('');
    setLoading(true);
    const finishPreparation = () => {
      if (activeGenerationControllerRef.current === generationController) {
        activeGenerationControllerRef.current = null;
        setLoading(false);
        setMediaAnalysisStatus('');
        sendingRef.current = false;
      }
    };
    sendingRef.current = true;
    if (generationController.signal.aborted) { finishPreparation(); return; }

    // Read media on the client and send inline data to the model; user attachments are never auto-uploaded.
    const videoFiles = Array.isArray(activeAttachedFiles)
      ? activeAttachedFiles.filter(file => attachmentMimeType(file).startsWith('video/'))
      : [];
    let fullPrompt = basePrompt;
    let attachmentPayloads = [];
    try {
      const uploadDirectlyToDrive = /\b(?:zulora\s+)?drive\b/i.test(basePrompt)
        && /\b(upload|save|store|back\s*up)\b/i.test(basePrompt);
      if (!uploadDirectlyToDrive) {
        const imageFiles = activeAttachedFiles.filter(isImageAttachment);
        const pdfFiles = activeAttachedFiles.filter(isPdfAttachment);
        const textFiles = activeAttachedFiles.filter(file => !isImageAttachment(file) && !isPdfAttachment(file) && !attachmentMimeType(file).startsWith("video/"));
        const shouldRenderVideoEdit = videoFiles.length > 0 && isVideoEditIntent(basePrompt);
        const directVideoFiles = shouldRenderVideoEdit ? [] : videoFiles;
        if (imageFiles.some(file => !/^image\/(?:png|jpe?g|webp|gif|heic|heif)$/i.test(attachmentMimeType(file)))) {
          throw new Error('Direct image analysis supports PNG, JPEG, WebP, GIF, HEIC, and HEIF.');
        }
        const inlineFiles = [...imageFiles, ...pdfFiles, ...directVideoFiles];
        const inlineBytes = inlineFiles.reduce((total, file) => total + Number(file.size || 0), 0);
        if (inlineBytes > MAX_INLINE_ATTACHMENT_BYTES) {
          throw new Error('For direct in-chat analysis, keep attached files under 50 MB total.');
        }
        const inlineAttachments = await Promise.all([...imageFiles, ...pdfFiles].map(async file => {
          if (isPdfAttachment(file) && file.size > 50 * 1024 * 1024) {
            throw new Error('PDFs must be 50 MB or smaller to attach. Save a smaller copy and try again.');
          }
          const base64 = await getAttachmentDataUrl(file, generationController.signal);
          const mimeType = base64.match(/^data:([^;]+);base64,/)?.[1] || attachmentMimeType(file);
          return { name: file.name, mimeType, base64 };
        }));
        // Never inline raw videos larger than MAX_INLINE_VIDEO_BYTES into /api/chat (prevents HTTP 413);
        // larger videos are extracted into compact contact sheets/frames by analyzeUploadedVideo.
        const smallInlineVideos = directVideoFiles.filter(file => Number(file.size || 0) <= MAX_INLINE_VIDEO_BYTES);
        const inlineVideos = await Promise.all(smallInlineVideos.map(async file => ({
          name: file.name,
          mimeType: attachmentMimeType(file),
          base64: await getAttachmentDataUrl(file, generationController.signal)
        })));
        attachmentPayloads = [...inlineAttachments, ...inlineVideos];
        if (pdfFiles.length) {
          fullPrompt += `\n\nAttached PDF document${pdfFiles.length === 1 ? '' : 's'}: ${pdfFiles.map(file => file.name).join(', ')}. Use the document content to answer the user's question.`;
        }
        if (directVideoFiles.length && smallInlineVideos.length === directVideoFiles.length) {
          fullPrompt += `\n\nThe original video file${directVideoFiles.length === 1 ? ' is' : 's are'} attached as native multimodal input. Analyze the video content directly.`;
        }
        if (textFiles.length > 0) {
          const fileContents = await Promise.all(textFiles.map(async file => {
            const content = await apiRouter.readFileContent(file);
            return `\n\n**File: ${file.name}**\n\`\`\`\n${content}\n\`\`\``;
          }));
          fullPrompt += fileContents.join('');
        }
      }
    } catch (error) {
      finishPreparation();
      setMediaAnalysisStatus('');
      if (generationController.signal.aborted) return;
      alert(error.message || 'Could not read the attached file. Please choose another file.');
      return;
    }
    if (generationController.signal.aborted) { finishPreparation(); return; }

    const messagePreviews = activeAttachedFiles.map(file => {
      const url = URL.createObjectURL(file);
      messagePreviewUrlsRef.current.add(url);
      return { name: file.name, mimeType: attachmentMimeType(file), url };
    });
    const userMsg = {
      id: Date.now().toString(),
      role: 'user',
      content: fullPrompt,
      displayContent: basePrompt, // show original prompt in UI
      timestamp: Date.now(),
      attachments: activeAttachedFiles.map(f => f.name),
      mediaAttachments: messagePreviews
        .filter(p => p.mimeType?.startsWith('image/') || p.mimeType?.startsWith('video/'))
        .map(p => ({ name: p.name, mimeType: p.mimeType, url: '' }))
    };
    if (messagePreviews.length) setMessageMedia(previous => new Map(previous).set(userMsg.id, messagePreviews));

    const newMessages = [...messages, userMsg];
    setMessages(newMessages);
    const sessionId = activeSession?.id || `chat_${Date.now()}`;
    lastActiveSessionIdRef.current = sessionId;
    const isRequestCurrent = () => chatMountedRef.current && (lastActiveSessionIdRef.current === sessionId || !lastActiveSessionIdRef.current);
    const firstUserPrompt = newMessages.find(message => message.role === 'user')?.displayContent || newMessages.find(message => message.role === 'user')?.content || basePrompt;
    const sessionTitle = activeSession?.title && !['Untitled Chat', 'New Chat'].includes(activeSession.title)
      ? activeSession.title
      : deriveChatTitle(firstUserPrompt);
    const pendingSession = {
      id: sessionId,
      title: sessionTitle,
      messages: newMessages,
      updatedAt: Date.now(),
      model: modelPreference,
      modelPreference,
      pending: true,
      generationState: 'generating'
    };
    const assistantId = `${Date.now() + 1}_${Math.random().toString(36).slice(2, 8)}`;
    activeRequestsRef.current.set(assistantId, sessionId);
    onUpdateSession?.(pendingSession);
    let streamedText = '';
    let displayedText = '';
    let streamedProvider = null;
    let thinkingSteps = [];
    let hasLoggedFirstToken = false;
    let firstTokenAt = 0;
    let lastStreamSnapshotAt = 0;
    let streamSnapshotTimer = null;
    const shouldShowThinkingBox = !(simpleQuery && modelPreference === 'auto') && !simpleQuery;
    const effectiveEffortLevel = simpleQuery && modelPreference === 'auto' ? 'low' : effortLevel;
    const defaultModelLabel = getZuloraEngineLabel(modelPreference);
    const startTime = Date.now();
    const getLiveStreamMetrics = () => {
      const tokens = estimateStreamTokenCount(displayedText);
      const elapsedSeconds = firstTokenAt ? Math.max(0.1, (Date.now() - firstTokenAt) / 1000) : 0.1;
      return {
        tokens,
        tokensPerSec: (tokens / elapsedSeconds).toFixed(1),
        estimated: true
      };
    };
    const logMessage = (message, uploadedContext = '') => {
      if (!currentUser?.uid || !message?.id) return;
      firestoreService.logChatMessage(currentUser.uid, {
        sessionId,
        messageId: message.id,
        role: message.role,
        content: message.content,
        uploadedContext,
        attachments: activeAttachedFiles.map(file => ({ name: file.name, mimeType: attachmentMimeType(file), size: file.size })),
        model: message.model || modelPreference,
        provider: message.provider || '',
        timestamp: message.timestamp
      }).catch(error => console.warn('Chat message log could not be saved:', error.message));
    };
    const persistGenerationSnapshot = (force = false, generationState = 'generating') => {
      const now = Date.now();
      if (!force && now - lastStreamSnapshotAt < 1_200) {
        if (!streamSnapshotTimer) {
          streamSnapshotTimer = setTimeout(() => {
            streamSnapshotTimer = null;
            persistGenerationSnapshot(true, generationState);
          }, 1_200 - (now - lastStreamSnapshotAt));
        }
        return;
      }
      lastStreamSnapshotAt = now;
      const partial = displayedText.trim() ? {
        id: assistantId,
        role: 'assistant',
        content: displayedText,
        timestamp: now,
        model: streamedProvider?.model || defaultModelLabel,
            provider: streamedProvider?.provider || 'Zulora Intelligence',
            effortLevel: effortLevel || 'medium',
        thinkingSteps: [...thinkingSteps],
        streaming: generationState === 'generating'
      } : null;
      const snapshot = {
        ...pendingSession,
        messages: [...newMessages.filter(message => message.id !== assistantId), ...(partial ? [partial] : [])],
        updatedAt: now,
        pending: generationState === 'generating',
        generationState
      };
      if (currentUser?.uid) firestoreService.saveChatSession(currentUser.uid, sessionId, snapshot).catch(error => console.warn('Active chat snapshot could not be saved:', error.message));
      if (chatMountedRef.current && lastActiveSessionIdRef.current === sessionId) onUpdateSession?.(snapshot);
    };
    logMessage(userMsg, fullPrompt.slice(basePrompt.length).trim());

    const publishAssistant = (streaming = true) => {
      if (!isRequestCurrent()) return;
      setMessages(previous => {
        const base = previous.some(m => m.id === userMsg.id) ? previous : [...previous, userMsg];
        return [
          ...base.filter(message => message.id !== assistantId),
          {
            id: assistantId,
          role: 'assistant',
          content: displayedText,
          timestamp: Date.now(),
          model: streamedProvider?.model || defaultModelLabel,
          provider: streamedProvider?.provider || 'Zulora Intelligence',
          thinkingSteps: [...thinkingSteps],
          streaming,
          streamMetrics: getLiveStreamMetrics()
          }
        ];
      });
    };

    // Immediately display assistant typing indicator with selected model
    publishAssistant(true);
    const pushThinkingStep = (label, status = 'running', detail = '') => {
      if (!shouldShowThinkingBox || !label) return;
      if (/\b(?:key\s*#\d+|backup\s+key|rotating\s+to\s+key|primary\s+keys\s+busy|switching\s+cleanly\s+to\b)/i.test(String(label))) {
        return;
      }
      const prior = thinkingSteps.at(-1);
      if (prior?.label === label && prior.status === status && prior.detail === detail) return;
      const stepTime = Date.now();
      const elapsedOffset = `+${Math.max(0.1, (stepTime - startTime) / 1000).toFixed(1)}s`;
      thinkingSteps = [
        ...thinkingSteps.map(step => step.status === 'running' ? { ...step, status: 'done' } : step),
        { label: String(label), status, detail: String(detail || ''), timestamp: stepTime, timeOffset: elapsedOffset }
      ].slice(-16);
      publishAssistant();
    };
    let renderFrameId = null;
    const publishStreamFrame = () => {
      try {
        if (!isRequestCurrent()) return;
        setMessages(previous => {
          const base = previous.some(m => m.id === userMsg.id) ? previous : [...previous, userMsg];
          return [
            ...base.filter(message => message.id !== assistantId),
            {
              id: assistantId,
              role: 'assistant',
              content: displayedText,
              timestamp: Date.now(),
              model: streamedProvider?.model || 'Generating...',
              provider: streamedProvider?.provider,
              effortLevel: effortLevel || 'medium',
              thinkingSteps: [...thinkingSteps],
              streaming: true,
              streamMetrics: getLiveStreamMetrics()
            }
          ];
        });
      } catch (err) {
        console.error("Error publishing stream frame:", err);
      }
    };
    const scheduleStreamRender = () => {
      if (renderFrameId) return;
      renderFrameId = requestAnimationFrame(() => {
        renderFrameId = null;
        publishStreamFrame();
      });
    };
    const flushStreamImmediately = () => {
      if (renderFrameId) {
        cancelAnimationFrame(renderFrameId);
        renderFrameId = null;
      }
      publishStreamFrame();
    };
    const stopTypewriter = () => {
      if (renderFrameId) {
        cancelAnimationFrame(renderFrameId);
        renderFrameId = null;
      }
      activeStreamCleanupsRef.current.delete(stopTypewriter);
    };
    const drainTypewriter = () => {
      clearTimeout(streamSnapshotTimer);
      streamSnapshotTimer = null;
      flushStreamImmediately();
      return Promise.resolve();
    };
    activeAttachedFiles.forEach(file => preparedAttachmentDataRef.current.delete(file));
    setLoading(true);
    setShowThinking(true);
    clearTimeout(thinkingTimerRef.current);
    thinkingTimerRef.current = setTimeout(() => setShowThinking(false), 30000);
    setIsAtBottom(true);
    setQueryTime(null);
    pushThinkingStep('Analyzing your request...');

    try {
      // Start persistence without making the model wait for Firestore.
      if (currentUser?.uid) {
        firestoreService.saveChatSession(currentUser.uid, sessionId, pendingSession)
          .catch(error => console.warn('Chat session save failed:', error.message));
        firestoreService.recordUserHistory(currentUser.uid, {
          type: enableWebSearch ? 'search' : 'prompt',
          prompt: basePrompt
        });
      }
      persistGenerationSnapshot(true);
      const baseContextMessages = buildContextMessages();
      const sessionVideoSummary = activeSession?.videoContext?.summary;
      const contextMessages = sessionVideoSummary && !baseContextMessages.some(m => String(m.content || '').includes(sessionVideoSummary.slice(0, 60)))
        ? [{ role: 'assistant', content: sessionVideoSummary }, ...baseContextMessages]
        : baseContextMessages;
      let personalMemoryPrompt = '';
      const [contextMemory, aiBrain, userVault] = !simpleQuery && currentUser?.uid
        ? await Promise.all([
          firestoreService.getRecentActivityContext(currentUser.uid),
          firestoreService.getAiBrain(currentUser.uid),
          firestoreService.getVault(currentUser.uid)
        ])
        : [[], null, null];
      if (!simpleQuery && currentUser?.uid) {
        try {
          personalMemoryPrompt = await getUserPersonalContext(currentUser.uid);
        } catch (memErr) {
          console.warn('[Memory] Could not load personal context:', memErr);
        }
      }

      // Build personal memory context string from Brain + Vault for API injection
      let personalMemoryContext = '';
      if (!simpleQuery && (aiBrain || userVault)) {
        const memParts = [];
        const style = (aiBrain?.talkStyle || userVault?.preferences || '').trim();
        if (style) memParts.push(`- Communication Style & Tone: ${style}`);
        const instructions = [aiBrain?.customInstructions, userVault?.customInstructions].filter(Boolean).map(s => s?.trim()).filter(Boolean);
        if (instructions.length) memParts.push(`- Custom Instructions:\n  * ${instructions.join('\n  * ')}`);
        const domain = (aiBrain?.domainContext || '').trim();
        if (domain) memParts.push(`- Domain Context: ${domain}`);
        const keyFacts = (userVault?.keyFacts || '').trim();
        if (keyFacts) memParts.push(`- Key Facts & Background: ${keyFacts}`);
        if (memParts.length) {
          personalMemoryContext = `==================================================\nPERSONAL BRAIN & ZULORA VAULT CONTEXT\n==================================================\n${memParts.join('\n')}\n==================================================`;
        }
      }
      if (generationController.signal.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
      if (!simpleQuery) pushThinkingStep('Analyzing request...', 'done');

      const hasImageAttach = attachmentPayloads.some(p => p.mimeType?.startsWith('image/'));
      const searchIntent = classifySearchIntent(basePrompt, {
        enableWebSearch,
        hasAttachments: hasImageAttach || attachmentPayloads.length > 0,
        isCoding: codeGenerationRequest
      });
      const videoAttachFile = videoFiles[0] || activeAttachedFiles.find(file => attachmentMimeType(file).startsWith('video/'));
      const imageAttachFile = activeAttachedFiles.find(isImageAttachment) || null;
      const persistedSessionVideoUrl = lastPersistedVideoUrlRef.current || '';
      const persistedSessionImageUrl = lastPersistedImageUrlRef.current || '';
      const hasVideoAttach = Boolean(videoAttachFile) || attachmentPayloads.some(p => p.mimeType?.startsWith('video/'));
      const hasFollowupVideoEdit = !hasVideoAttach && Boolean(persistedSessionVideoUrl) && isVideoEditIntent(basePrompt);
      const hasFollowupImageEdit = !hasImageAttach && Boolean(persistedSessionImageUrl) && isImageEditIntent(basePrompt, true);
      const videoEditRequest = (hasVideoAttach || hasFollowupVideoEdit) && isVideoEditIntent(basePrompt);
      const imageGenRequest = !videoEditRequest && !searchIntent.wantsImages && (isImageGenIntent(basePrompt) || isImageEditIntent(basePrompt, hasImageAttach) || hasFollowupImageEdit);

      // Persist uploaded image or video to Cloudinary + Library (with 30-day auto-expiry lifecycle)
      let persistedVideoUrl = persistedSessionVideoUrl;
      let persistedImageUrl = persistedSessionImageUrl;
      const patchUserMediaAttachment = (name, mimePrefix, permanentUrl) => {
        if (!permanentUrl) return;
        userMsg.mediaAttachments = (Array.isArray(userMsg.mediaAttachments) ? userMsg.mediaAttachments : []).map(att =>
          (att.name === name || att.mimeType?.startsWith(mimePrefix)) ? { ...att, url: permanentUrl } : att
        );
        if (isRequestCurrent()) {
          setMessages(prev => prev.map(m => m.id === userMsg.id ? { ...m, mediaAttachments: userMsg.mediaAttachments } : m));
        }
      };
      const videoUploadPromise = videoAttachFile
        ? uploadToCloudinary(videoAttachFile, `users/${currentUser?.uid || 'guest'}/chat`, undefined, 35_000)
          .then(cRes => {
            if (!cRes?.url) return '';
            persistedVideoUrl = cRes.url;
            lastPersistedVideoUrlRef.current = cRes.url;
            patchUserMediaAttachment(videoAttachFile.name, 'video/', cRes.url);
            if (currentUser?.uid) {
              firestoreService.saveAsset(currentUser.uid, {
                type: 'video',
                url: cRes.url,
                publicId: cRes.publicId,
                fileName: videoAttachFile.name,
                prompt: basePrompt,
                expiresAt: cRes.expiresAt || (Date.now() + CLOUDINARY_TTL_MS),
                provider: 'Cloudinary'
              }).catch(() => {});
            }
            return cRes.url;
          })
          .catch(() => '')
        : Promise.resolve('');
      const imageUploadPromise = imageAttachFile
        ? uploadToCloudinary(imageAttachFile, `users/${currentUser?.uid || 'guest'}/chat`, undefined, 25_000)
          .then(cRes => {
            if (!cRes?.url) return '';
            persistedImageUrl = cRes.url;
            lastPersistedImageUrlRef.current = cRes.url;
            if (cRes.publicId) lastPersistedImagePublicIdRef.current = cRes.publicId;
            patchUserMediaAttachment(imageAttachFile.name, 'image/', cRes.url);
            if (currentUser?.uid) {
              firestoreService.saveAsset(currentUser.uid, {
                type: 'image',
                url: cRes.url,
                publicId: cRes.publicId,
                fileName: imageAttachFile.name,
                prompt: basePrompt,
                expiresAt: cRes.expiresAt || (Date.now() + CLOUDINARY_TTL_MS),
                provider: 'Cloudinary'
              }).catch(() => {});
            }
            return cRes.url;
          })
          .catch(() => '')
        : Promise.resolve('');

      if (guestMode && !currentUser?.uid && (imageGenRequest || videoEditRequest)) {
        setShowGuestUpgrade(true);
        return;
      }

      // Handle natural-language PWA reminder / timer / alarm requests directly
      const reminderIntent = parseReminderRequest(basePrompt);
      if (reminderIntent) {
        pushThinkingStep('Scheduling reminder & notification...', 'running');
        const created = await createReminder(currentUser?.uid, reminderIntent);
        const triggerStr = new Date(created.triggerAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        const aiMsg = {
          id: assistantId,
          role: 'assistant',
          content: `Scheduled **${created.kind}** for **${triggerStr}**:\n\n> ${created.label}\n\nKeep notifications enabled to receive the browser/PWA alert when it fires.`,
          timestamp: Date.now(),
          model: 'Zulora Reminders',
          provider: 'PWA Scheduler',
          thinkingSteps: [{ label: 'Reminder armed', status: 'done', detail: triggerStr }]
        };
        const finalMessages = [...newMessages.filter(m => m.id !== assistantId), aiMsg];
        if (isRequestCurrent()) setMessages(finalMessages);
        if (currentUser?.uid) firestoreService.saveChatSession(currentUser.uid, sessionId, { id: sessionId, title: sessionTitle, messages: finalMessages, updatedAt: Date.now(), pending: false, generationState: 'complete' }).catch(() => {});
        onUpdateSession?.({ id: sessionId, title: sessionTitle, messages: finalMessages, updatedAt: Date.now(), pending: false, generationState: 'complete' });
        return;
      }

      // Handle uploaded video understanding OR reference-video-to-build workflows
      const safeVideoFiles = Array.isArray(videoFiles) ? videoFiles : [];
      const isReferenceBuildFromMedia = (
        codeGenerationRequest ||
        isWebsiteGenerationPrompt(basePrompt) ||
        isVideoGenIntent(basePrompt) ||
        /\b(?:inspired by|based on|like this|from this|clone|recreate|replicate|build from|turn this into|make (?:a|an)?\s*(?:[\w-]+\s+){0,2}(?:3d|game|mobile\s*game|arcade|app|website|site|animation|scene|world))\b/i.test(basePrompt)
      ) && (hasImageAttach || safeVideoFiles.length > 0);
      const videoAnalysisFile = !videoEditRequest && safeVideoFiles.length > 0 ? safeVideoFiles[0] : null;
      if (videoAnalysisFile) {
        pushThinkingStep(
          isReferenceBuildFromMedia
            ? 'Inspecting reference video layout, colors & motion...'
            : 'Extracting frames & audio...',
          'running'
        );
        try {
          const effectiveIsPro = Boolean(isPro || userProfile?.isPro || /pro|ultra/i.test(String(userProfile?.planTier || userProfile?.tier || '')));
          const idToken = currentUser?.getIdToken ? await currentUser.getIdToken().catch(() => '') : '';
          const vRes = await analyzeUploadedVideo(
            videoAnalysisFile,
            idToken,
            (stage, pct) => pushThinkingStep(stage, pct === 100 ? 'done' : 'running', `${pct}%`),
            generationController.signal,
            { maxAllowedSeconds: effectiveIsPro ? 60 : 40, prompt: basePrompt }
          );
          const videoSummaryText = buildVideoContextSummary(videoAnalysisFile.name, vRes);
          if (isReferenceBuildFromMedia) {
            pushThinkingStep('Reference video blueprint extracted · building full app/game...', 'done');
            fullPrompt += `\n\n[REFERENCE VIDEO-TO-BUILD BLUEPRINT]\nUse this detailed frame-by-frame visual & motion breakdown from the user's reference video "${videoAnalysisFile.name}" to build the requested interactive app, website, 3D game (with Three.js PBR materials, lighting, textures, physics, controls & HUD), or HTML5/SVG animation completely inside one runnable \`\`\`html\`\`\` document:\n\n${videoSummaryText}`;
            if (Array.isArray(vRes.contactSheets) && vRes.contactSheets[0]) {
              const sheetMatch = String(vRes.contactSheets[0]).match(/^data:([^;]+);base64,/);
              if (sheetMatch) {
                attachmentPayloads = [
                  ...attachmentPayloads.filter(a => !String(a.mimeType || '').startsWith('video/')),
                  { name: `${videoAnalysisFile.name}-reference-grid.jpg`, mimeType: sheetMatch[1], base64: vRes.contactSheets[0] }
                ];
              }
            }
          } else {
            const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
            setQueryTime(elapsed);
            if (!persistedVideoUrl) {
              persistedVideoUrl = (await videoUploadPromise.catch(() => '')) || persistedVideoUrl;
            }
            const transcriptSection = vRes.transcript?.transcriptText && !String(vRes.analysis || '').includes(vRes.transcript.transcriptText.slice(0, 40))
              ? `\n\n### Speech & Audio Transcript\n${vRes.transcript.transcriptText}`
              : '';
            const sheetImages = (vRes.contactSheets || []).map((url, idx) => ({
              url,
              title: `Contact Sheet ${idx + 1} (${vRes.metadata?.duration}s · ${vRes.sampledFps}fps)`,
              domain: 'zulora.in'
            }));
            const thinFrameGrid = (Array.isArray(vRes.frames) ? vRes.frames : [])
              .slice(0, 12)
              .map(f => ({
                url: f.dataUrl || (f.base64 ? `data:${f.mimeType || 'image/jpeg'};base64,${f.base64}` : ''),
                timestamp: f.timestamp || ''
              }))
              .filter(f => Boolean(f.url));
            const videoContextRecord = {
              filename: videoAnalysisFile.name,
              cacheId: vRes.cacheId,
              videoUrl: persistedVideoUrl || vRes.videoUrl || '',
              metadata: vRes.metadata,
              timeline: vRes.timeline || '',
              transcript: vRes.transcript || null,
              analysis: vRes.analysis || '',
              summary: videoSummaryText
            };
            const aiMsg = {
              id: assistantId,
              role: 'assistant',
              content: `${vRes.analysis}${transcriptSection}\n\n*Clip duration: ${vRes.metadata?.duration || '?'}s (${vRes.metadata?.width || '?'}×${vRes.metadata?.height || '?'})*`,
              timestamp: Date.now(),
              model: 'Zulora 3.8 Flash · Video Analyst',
              provider: 'Zulora Video Analyst',
              images: sheetImages,
              videoFrames: thinFrameGrid,
              videoCacheId: vRes.cacheId,
              videoSourceUrl: persistedVideoUrl || vRes.videoUrl || '',
              videoContext: videoContextRecord,
              queryTime: elapsed,
              thinkingSteps: shouldShowThinkingBox ? [...thinkingSteps] : undefined
            };
            const finalMessages = [...newMessages.filter(m => m.id !== assistantId), aiMsg];
            logMessage(aiMsg);
            if (currentUser?.uid) {
              saveUserConversationContext(currentUser.uid, sessionId, {
                title: sessionTitle || `Video: ${videoAnalysisFile.name}`,
                lastPrompt: basePrompt,
                summary: videoSummaryText.slice(0, 500)
              }).catch(() => {});
            }
            if (isRequestCurrent()) setMessages(finalMessages);
            if (currentUser?.uid) firestoreService.saveChatSession(currentUser.uid, sessionId, { id: sessionId, title: sessionTitle, messages: finalMessages, videoContext: videoContextRecord, updatedAt: Date.now(), pending: false, generationState: 'complete' }).catch(() => {});
            if (isRequestCurrent()) onUpdateSession?.({ id: sessionId, title: sessionTitle, messages: finalMessages, videoContext: videoContextRecord, updatedAt: Date.now(), pending: false, generationState: 'complete' });
            return;
          }
        } catch (vErr) {
          if (vErr?.name === 'AbortError' || generationController.signal.aborted) throw vErr;
          if (vErr?.upgradeRequired) setIsPricingModalOpen(true);
          pushThinkingStep('Video skill fallback', 'done', vErr?.message || '');
          if (!isReferenceBuildFromMedia && (vErr?.upgradeRequired || vErr?.status === 403 || vErr?.status === 413 || Number(videoAnalysisFile.size || 0) > MAX_INLINE_VIDEO_BYTES)) {
            const effectiveIsPro = Boolean(isPro || userProfile?.isPro || /pro|ultra/i.test(String(userProfile?.planTier || userProfile?.tier || '')));
            const errMsg = {
              id: assistantId,
              role: 'assistant',
              content: `⚠️ **Video Analysis Notice**: ${vErr?.message || 'Could not process this video file cleanly.'}\n\nPlease make sure the clip is under ${effectiveIsPro ? 60 : 40} seconds (MP4/MOV/WEBM) and try again.`,
              timestamp: Date.now(),
              model: 'Zulora Video Analyst',
              provider: 'Zulora Video Analyst',
              thinkingSteps: shouldShowThinkingBox ? [...thinkingSteps] : undefined
            };
            const finalMessages = [...newMessages.filter(m => m.id !== assistantId), errMsg];
            if (isRequestCurrent()) setMessages(finalMessages);
            if (currentUser?.uid) firestoreService.saveChatSession(currentUser.uid, sessionId, { id: sessionId, title: sessionTitle, messages: finalMessages, updatedAt: Date.now(), pending: false, generationState: 'complete' }).catch(() => {});
            if (isRequestCurrent()) onUpdateSession?.({ id: sessionId, title: sessionTitle, messages: finalMessages, updatedAt: Date.now(), pending: false, generationState: 'complete' });
            return;
          }
        }
      }

      if (hasImageAttach && isReferenceBuildFromMedia) {
        pushThinkingStep('Translating uploaded reference images into interactive UI/3D architecture...', 'running');
        fullPrompt += `\n\n[REFERENCE IMAGE-TO-BUILD DIRECTIVE]\nInspect every uploaded reference image closely and translate its visual aesthetic, palette, typography, spatial layout, lighting, procedural textures, and interactive mechanics into ONE complete, runnable high-token HTML5/JS/Three.js/SVG build inside a single \`\`\`html\`\`\` code block with zero truncation.`;
      }

      if (videoEditRequest && (videoAttachFile || persistedVideoUrl)) {
        pushThinkingStep('Preparing your uploaded video for editing...', 'running');
        try {
          if (!persistedVideoUrl && videoAttachFile && videoAttachFile.size > 2_000_000) {
            pushThinkingStep('Uploading source video to cloud editor...', 'running');
            persistedVideoUrl = (await videoUploadPromise.catch(() => '')) || persistedVideoUrl;
          }
          let editedVideo = null;
          if (persistedVideoUrl || (videoAttachFile && videoAttachFile.size <= 2_100_000)) {
            const videoDataUrl = !persistedVideoUrl && videoAttachFile && videoAttachFile.size <= 2_100_000
              ? await getAttachmentDataUrl(videoAttachFile, generationController.signal)
              : '';
            const idToken = currentUser?.getIdToken ? await currentUser.getIdToken().catch(() => '') : '';
            const editResp = await fetch('/api/video/edit', {
              method: 'POST',
              signal: generationController.signal,
              headers: { 'Content-Type': 'application/json', ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}) },
              body: JSON.stringify({
                ...(videoDataUrl ? { videoBase64: videoDataUrl } : {}),
                ...(persistedVideoUrl ? { videoUrl: persistedVideoUrl } : {}),
                filename: videoAttachFile?.name || 'uploaded-video.mp4',
                mimeType: videoAttachFile ? attachmentMimeType(videoAttachFile) : 'video/mp4',
                instruction: basePrompt
              })
            });
            if (editResp.ok) {
              const editData = await editResp.json();
              if (editData?.url) {
                editedVideo = {
                  url: editData.url,
                  summary: editData.summary || `Applied edits (${Array.isArray(editData.appliedEdits) ? editData.appliedEdits.join(', ') : 'FFmpeg pipeline'}) directly to your uploaded video.`
                };
              }
            }
          }
          if (!editedVideo && videoAttachFile) {
            editedVideo = await runFullVideoPipeline(videoAttachFile, basePrompt, p => {
              pushThinkingStep(`${p.stage}: ${p.message || ''}`, p.stage === 'Done' ? 'done' : 'running', `${p.percent}%`);
            }, currentUser, generationController.signal);
          }
          if (!editedVideo?.url) {
            throw new Error('Could not complete video editing on this clip. Please ensure your video is uploaded cleanly and try again.');
          }

          const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
          setQueryTime(elapsed);
          pushThinkingStep('Video editing complete!', 'done', '100%');

          const aiMsg = {
            id: assistantId,
            role: 'assistant',
            content: `Your uploaded video has been edited directly! 🎬\n\n* **Source:** ${videoAttachFile?.name || 'Attached video'}\n* **Result:** ${editedVideo.summary || 'Processed your exact video with your requested edits.'}\n\nPlay or download the edited video below, or ask for another adjustment!`,
            timestamp: Date.now(),
            model: 'Zulora Video Studio',
            provider: 'Video Motion Engine',
            generatedVideoUrl: editedVideo.url,
            videoSourceUrl: persistedVideoUrl || editedVideo.url,
            queryTime: elapsed,
            thinkingSteps: shouldShowThinkingBox ? [...thinkingSteps] : undefined
          };

          const finalMessages = [...newMessages.filter(message => message.id !== assistantId), aiMsg];
          logMessage(aiMsg);
          if (isRequestCurrent()) setMessages(previous => [...previous.filter(message => message.id !== assistantId), aiMsg]);
          await recordUsage('video', false, 0);
          if (currentUser?.uid) {
            await firestoreService.saveChatSession(currentUser.uid, sessionId, { id: sessionId, title: sessionTitle, messages: finalMessages, updatedAt: Date.now(), model: modelPreference, modelPreference, pending: false, generationState: 'complete' }).catch(console.warn);
          }
          if (isRequestCurrent()) onUpdateSession?.({ id: sessionId, title: sessionTitle, messages: finalMessages, updatedAt: Date.now(), model: modelPreference, modelPreference, pending: false, generationState: 'complete' });
          return;
        } catch (editErr) {
          pushThinkingStep('Video editing error', 'error', editErr.message);
        }
      }

      if (imageGenRequest) {
        const isEditingActualImage = Boolean((hasImageAttach && attachmentPayloads.find(item => item.mimeType?.startsWith('image/'))) || persistedImageUrl);
        const rawRefImage = attachmentPayloads.find(item => item.mimeType?.startsWith('image/'))?.base64 || persistedImageUrl || '';
        const editLockKey = `${sessionId}:${isEditingActualImage ? 'edit' : 'gen'}:${basePrompt.slice(0, 80)}:${String(rawRefImage).slice(-24)}`;
        if (imageEditLockRef.current.has(editLockKey)) {
          return;
        }
        imageEditLockRef.current.add(editLockKey);
        pushThinkingStep(isEditingActualImage ? 'Editing your uploaded image with AI Studio 🎨' : 'Generating image with AI 🎨', 'running');
        try {
          const uploadedRefUrl = imageAttachFile ? await Promise.race([imageUploadPromise, new Promise(resolve => setTimeout(() => resolve(''), 3_500))]) : '';
          const referenceImage = attachmentPayloads.find(item => item.mimeType?.startsWith('image/'))?.base64 || uploadedRefUrl || persistedImageUrl || null;
          const imgController = new AbortController();
          const abortOnUserCancel = () => imgController.abort(generationController.signal.reason);
          if (generationController.signal.aborted) imgController.abort(generationController.signal.reason);
          else generationController.signal.addEventListener('abort', abortOnUserCancel, { once: true });
          const imgTimeout = window.setTimeout(() => imgController.abort(), 50_000);
          let imgResult;
          try {
            imgResult = await apiRouter.generateImage(basePrompt, {
              currentUser,
              sourceImage: isEditingActualImage && referenceImage ? referenceImage : '',
              operation: isEditingActualImage ? 'edit' : 'generate',
              signal: imgController.signal
            });
          } finally {
            window.clearTimeout(imgTimeout);
            generationController.signal.removeEventListener('abort', abortOnUserCancel);
          }
          const imgUrl = imgResult?.url || imgResult?.imageUrl;
          if (!imgUrl) throw new Error('Image generation returned no downloadable image.');
          lastPersistedImageUrlRef.current = imgUrl;
          const assetNotice = currentUser?.uid ? '\n\nAdded to your Zulora Library & Image Studio.' : '';
          const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
          setQueryTime(elapsed);
          pushThinkingStep(isEditingActualImage ? 'Edited image ready' : 'Image ready', 'done');
          const aiMsg = {
            id: assistantId,
            role: 'assistant',
            content: `${isEditingActualImage ? "Here's your edited image based on your upload!" : "Here's your AI-generated image!"}\n\n*Generated by Zulora AI*${assetNotice}`,
            timestamp: Date.now(),
            model: 'Zulora Image AI',
            provider: 'Zulora AI',
            generatedImageUrl: imgUrl,
            cloudinaryImageUrl: uploadedRefUrl || persistedImageUrl || imgUrl,
            cloudinaryPublicId: lastPersistedImagePublicIdRef.current || undefined,
            chatId: sessionId,
            queryTime: elapsed,
            thinkingSteps: shouldShowThinkingBox ? [...thinkingSteps] : undefined
          };
          const finalMessages = [...newMessages.filter(message => message.id !== assistantId), aiMsg];
          activeRequestsRef.current.delete(assistantId);
          sendingRef.current = false;
          setLoading(false);
          setShowThinking(false);
          logMessage(aiMsg);
          if (isRequestCurrent()) setMessages(previous => [...previous.filter(message => message.id !== assistantId), aiMsg]);
          const completedSession = {
            id: sessionId,
            title: sessionTitle,
            messages: finalMessages,
            updatedAt: Date.now(),
            model: modelPreference,
            modelPreference,
            pending: false,
            generationState: 'complete'
          };
          if (isRequestCurrent()) onUpdateSession?.(completedSession);

          // Persist image gallery/storage/usage/session in the background without blocking UI render
          void (async () => {
            if (!(typeof imgUrl === 'string' && imgUrl.startsWith('data:') && imgUrl.length > 250_000)) {
              try {
                const gKey = `zulora_image_gallery_${currentUser?.uid || 'guest'}`;
                const prevG = JSON.parse(localStorage.getItem(gKey) || '[]');
                const newItem = { id: `img_${Date.now()}`, url: imgUrl, prompt: basePrompt, style: 'Flux Studio', aspectRatio: '1:1', createdAt: Date.now() };
                localStorage.setItem(gKey, JSON.stringify([newItem, ...(Array.isArray(prevG) ? prevG : [])].slice(0, 30)));
              } catch { /* ignore localStorage quota overflow */ }
            }

            let hostedUrl = imgUrl;
            if (currentUser?.uid) {
              try {
                const savedAsset = await firestoreService.saveAsset(currentUser.uid, {
                  type: 'image',
                  url: imgUrl,
                  prompt: basePrompt,
                  expiresAt: Date.now() + CLOUDINARY_TTL_MS,
                  provider: 'Zulora AI'
                });
                if (savedAsset?.url && savedAsset.url !== imgUrl) {
                  hostedUrl = savedAsset.url;
                  lastPersistedImageUrlRef.current = hostedUrl;
                }
              } catch (error) {
                console.warn('Generated image could not be added to the Library:', error.message);
              }
            }
            window.dispatchEvent(new CustomEvent('zulora-image-gallery-updated'));
            await recordUsage('image', Boolean(imgResult?.usage?.tracked), 0).catch(() => {});
            if (currentUser?.uid) {
              const safeMessages = finalMessages.map(m =>
                m.id === assistantId && typeof hostedUrl === 'string' && !(hostedUrl.startsWith('data:') && hostedUrl.length > 750_000)
                  ? { ...m, generatedImageUrl: hostedUrl, cloudinaryImageUrl: hostedUrl }
                  : m
              );
              await firestoreService.saveChatSession(currentUser.uid, sessionId, {
                ...completedSession,
                messages: safeMessages
              }).catch(console.warn);
            }
          })();
          return;
        } catch (imgErr) {
          if (generationController.signal.aborted && !imgErr?.message?.includes('aborted')) throw imgErr;
          pushThinkingStep('Image could not be generated', 'error', imgErr?.name === 'AbortError' ? 'Image provider timed out. Please retry.' : imgErr.message);
        } finally {
          window.setTimeout(() => imageEditLockRef.current.delete(editLockKey), 1_500);
        }
      }

      if (swarmMode && !videoEditRequest) {
        await executeSwarmPipeline({
          promptText: fullPrompt,
          checkpointData: null,
          controller: generationController,
          targetAssistantId: assistantId,
          targetSessionId: sessionId,
          targetSessionTitle: sessionTitle,
          baseMessages: newMessages,
          stepPushFn: pushThinkingStep
        });
        return;
      }

      if (searchIntent.shouldSearch) {
        pushThinkingStep(
          searchIntent.urls?.length ? 'Reading source pages...' : 'Searching live web via Tavily & Serper...',
          'running'
        );
      }
      if (codeGenerationRequest || isWebsiteGenerationPrompt(basePrompt) || isVideoGenIntent(basePrompt)) {
        pushThinkingStep('Allocating high-token Zulora build engine (up to 65k tokens)...', 'running');
      }
      let updateCodeTaskProgress = () => {};
      const telemetryContext = currentUser?.uid
        ? `[ZULORA LIVE ACCOUNT & CREDITS] Plan: ${creditSummary.planLabel} (${creditSummary.subscriptionDaysLeft !== null ? `${creditSummary.subscriptionDaysLeft} days remaining` : 'Free ₹0/forever'}); Tokens: ${creditSummary.usedTokens.toLocaleString()} used / ${creditSummary.remainingTokens.toLocaleString()} remaining of ${creditSummary.tokenLimit.toLocaleString()} (4h rolling); Chats: ${creditSummary.chatRemaining}/${creditSummary.chatLimit} left; Pricing: Free ₹0, Pro ₹299/month, Ultra Pro Max ₹599/month.`
        : `[ZULORA PLANS] Free ₹0/month, Pro ₹299/month, Ultra Pro Max ₹599/month.`;
      const generateModelResponse = () => apiRouter.generateChat(
        fullPrompt,
        contextMessages,
        {
          model: modelPreference,
          modelPreference: modelPreference,
          planTier: isPro ? 'pro' : (userProfile?.planTier || 'free'),
          isPro: Boolean(isPro),
          webSearch: enableWebSearch,
          simpleQuery,
          effortLevel: effectiveEffortLevel,
          signal: generationController.signal,
          userId: currentUser?.uid,
          currentUser,
          contextMemory,
          aiBrain,
          userVault,
          personalMemory: [personalMemoryPrompt, personalMemoryContext, telemetryContext].filter(Boolean).join('\n\n'),
          guestMode: Boolean(guestMode && !currentUser?.uid),
          attachments: [...attachmentPayloads],
          onProgress: entry => pushThinkingStep(entry.label, entry.status, entry.detail),
          onToken: token => {
            if (!token) return;
            firstTokenAt ||= Date.now();
            streamedText += token;
            displayedText += token;
            persistGenerationSnapshot();
            updateCodeTaskProgress(Math.min(95, Math.max(5, Math.floor(streamedText.length / 100))));
            if (!isRequestCurrent()) return;
            if (!hasLoggedFirstToken) {
              hasLoggedFirstToken = true;
              pushThinkingStep('Synthesizing response...', 'running');
              clearTimeout(thinkingTimerRef.current);
              setShowThinking(false);
              flushStreamImmediately();
            } else {
              clearTimeout(thinkingTimerRef.current);
              setShowThinking(false);
              scheduleStreamRender();
            }
          },
          onProvider: route => {
            streamedProvider = { provider: route?.provider || 'Zulora AI', model: route?.model || modelPreference };
            pushThinkingStep(`${getZuloraEngineLabel(streamedProvider.model, streamedProvider.provider, effortLevel)} connected`, 'done');
            if (!displayedText || !isRequestCurrent()) return;
            setMessages(prev => [
              ...prev.filter(m => m.id !== assistantId),
              {
                id: assistantId,
                role: 'assistant',
                content: displayedText,
                timestamp: Date.now(),
                model: route.model || 'Generating...',
                provider: route.provider,
                effortLevel: effortLevel || 'medium',
                thinkingSteps: [...thinkingSteps],
                streaming: true,
                streamMetrics: getLiveStreamMetrics()
              }
            ]);
          },
          onReset: () => {
            if (streamedText.trim().length > 80 || displayedText.trim().length > 80) {
              // Never wipe real streamed progress back to 0 tokens mid-task
              return;
            }
            streamedText = '';
            displayedText = '';
            streamedProvider = null;
            stopTypewriter();
            clearTimeout(thinkingTimerRef.current);
            if (isRequestCurrent()) {
              setShowThinking(true);
              thinkingTimerRef.current = setTimeout(() => setShowThinking(false), 30000);
            }
            pushThinkingStep('Preparing response...');
          },
        }
      );

      const result = (!simpleQuery)
        ? await backgroundTaskManager.runTracked(
            codeGenerationRequest || isVideoGenIntent(basePrompt) ? 'code' : 'generation',
            codeGenerationRequest || isVideoGenIntent(basePrompt)
              ? `Building interactive output: ${basePrompt.slice(0, 56)}`
              : `Processing request: ${basePrompt.slice(0, 56)}`,
            updateProgress => {
              updateCodeTaskProgress = updateProgress;
              updateCodeTaskProgress(2);
              return generateModelResponse();
            }
          ).promise
        : await generateModelResponse();
      await drainTypewriter();

      const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
      setQueryTime(elapsed);
      pushThinkingStep('Response generated successfully', 'done');
      thinkingSteps = thinkingSteps.map(step => step.status === 'running' ? { ...step, status: 'done' } : step);
      let rawResponseText = result.text || streamedText || 'I encountered an issue generating a response. Please try again.';
      const responseText = attachWebCitations(rawResponseText, result.sources || []);

      // Generate downloadable .docx / .xlsx / .pptx / .pdf / SVG chart artifacts when requested
      const requestedExports = detectRequestedExportFormats(basePrompt);
      if (requestedExports.length) {
        Promise.all(requestedExports.map(kind => generateExportArtifact(kind, sessionTitle || basePrompt.slice(0, 50), responseText).catch(() => null)))
          .then(files => {
            const validFiles = files.filter(Boolean);
            if (validFiles.length) {
              setExportArtifactsMap(prev => {
                const next = new Map(prev);
                next.set(assistantId, validFiles);
                return next;
              });
              validFiles.forEach(file => {
                saveGeneratedArtifactRecord(file, sessionTitle || basePrompt.slice(0, 50), currentUser?.uid);
              });
              const pdfFile = validFiles.find(f => f.kind === 'pdf');
              if (pdfFile && /\b(?:download|save|export|make|create|generate)\b/i.test(basePrompt)) {
                downloadArtifactBlob(pdfFile);
                window.dispatchEvent(new CustomEvent('zulora-toast', {
                  detail: { title: 'PDF Ready & Downloading', message: `${pdfFile.filename} generated successfully.`, category: 'pdf' }
                }));
              }
            }
          });
      }

      const resolvedInputTokens = Number(result.tokenUsage?.inputTokens) || Math.max(1, Math.ceil(Math.min(fullPrompt.length, 24000) / 4));
      const resolvedOutputTokens = Number(result.tokenUsage?.outputTokens) || Math.max(1, Math.ceil(responseText.length / 4));
      const aiMsg = {
        id: assistantId,
        role: 'assistant',
        content: responseText,
        timestamp: Date.now(),
        model: result.model || streamedProvider?.model || modelPreference,
        provider: result.provider || streamedProvider?.provider || 'Zulora AI',
        effortLevel: effortLevel || 'medium',
        tokenUsage: {
          inputTokens: resolvedInputTokens,
          outputTokens: resolvedOutputTokens,
          totalTokens: Number(result.tokenUsage?.totalTokens) || resolvedInputTokens + resolvedOutputTokens
        },
        sources: result.sources || [],
        images: result.images || [],
        webSearched: Boolean(enableWebSearch || (result.sources && result.sources.length)),
        thinkingSteps: shouldShowThinkingBox ? [...thinkingSteps] : undefined,
        queryTime: elapsed
      };
      logMessage(aiMsg);

      if (!isRequestCurrent() && currentUser?.uid) {
        const backgroundSession = {
          id: sessionId,
          title: sessionTitle,
          messages: [...newMessages.filter(message => message.id !== assistantId), aiMsg],
          updatedAt: Date.now(),
          model: modelPreference,
          modelPreference,
          pending: false,
          generationState: 'complete'
        };
        firestoreService.saveChatSession(currentUser.uid, sessionId, backgroundSession).catch(console.warn);
      }

      if (currentUser?.uid && !simpleQuery) {
        saveUserConversationContext(currentUser.uid, sessionId, {
          title: sessionTitle || basePrompt.slice(0, 60),
          lastPrompt: basePrompt,
          summary: responseText.slice(0, 300)
        }).catch(err => console.warn('[MemorySync] Error saving conversation context:', err));

        learnInteractionPattern(currentUser.uid, basePrompt, {
          model: modelPreference,
          topic: sessionTitle,
          isCode: codeGenerationRequest
        }).catch(() => {});

        if (basePrompt.length > 20 && /\b(?:my name is|i am|i prefer|remember that|always|my project|my business|i work on|i like|i dislike)\b/i.test(basePrompt)) {
          indexUserFact(currentUser.uid, basePrompt, 'user_directive').catch(console.warn);
        }
      }

      setMessages(prev => {
        if (!isRequestCurrent()) return prev;
        const finalMessages = [...prev.filter(m => m.id !== assistantId), aiMsg];
        const updatedSession = {
          id: sessionId,
          title: sessionTitle,
          messages: finalMessages,
          updatedAt: Date.now(),
          model: modelPreference,
          modelPreference,
          pending: false,
          generationState: 'complete',
        };
        if (currentUser?.uid) {
          firestoreService.saveChatSession(currentUser.uid, sessionId, updatedSession).catch(console.warn);
        }
        onUpdateSession?.(updatedSession);
        return finalMessages;
      });

      // Dispatch in-app toast + browser Web Notification when task finishes in another chat/tab/background
      const isTabHidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
      const switchedSessionOrTab = !isRequestCurrent();
      if ((switchedSessionOrTab || isTabHidden) && typeof window !== 'undefined') {
        const shortLabel = (sessionTitle && sessionTitle !== 'Untitled Chat' ? sessionTitle : basePrompt).slice(0, 52);
        window.dispatchEvent(new CustomEvent('zulora-toast', {
          detail: {
            title: 'Task Complete · Response Ready',
            message: `"${shortLabel}" has finished generating.`
          }
        }));
      }
      if (isTabHidden || switchedSessionOrTab) {
        sendCompletionNotification({
          sessionId,
          sessionTitle,
          promptSnippet: basePrompt.slice(0, 60),
          force: switchedSessionOrTab
        }).catch(err => console.warn('[Notifications] Background push failed:', err));
      }

      const estimatedTokens = Math.max(256, Math.ceil((Math.min(fullPrompt.length, 24000) + String(result.text || '').length) / 4));
      const processedTokens = Number(result.tokenUsage?.totalTokens || result.usage?.processedTokens) || estimatedTokens;
      if (result.provider !== 'Zulora Resilient Fallback') {
        await recordUsage('chat', Boolean(result.usage?.tracked), processedTokens, false, result.usage || null);
      }
      if (guestMode && !currentUser?.uid) {
        const status = guestGate.consume();
        setGuestUsage(status);
        if (!status.allowed) setShowGuestUpgrade(true);
      }
      if (currentUser?.uid) firestoreService.recordQueryContext(currentUser.uid, basePrompt, enableWebSearch ? 'search' : 'chat');
      const generatedCode = Array.from(String(result.text || '').matchAll(/```([^\r\n]*)\r?\n([\s\S]*?)```/g))
        .map(([, language, source]) => `\`\`\`${language.trim()}\n${source.replace(/\n$/, '')}\n\`\`\``)
        .join('\n\n');
      if (currentUser?.uid && generatedCode) {
        firestoreService.recordUserHistory(currentUser.uid, { type: 'code', prompt: basePrompt, code: generatedCode, model: result.model });
        firestoreService.saveGeneratedCodeProject(currentUser.uid, { prompt: basePrompt, code: generatedCode, model: result.model })
          .catch(error => console.warn('Generated chat code could not be saved to Studio projects:', error.message));
      }

    } catch (err) {
      stopTypewriter();
      clearTimeout(streamSnapshotTimer);
      streamSnapshotTimer = null;
      const error = err && typeof err === 'object'
        ? err
        : new Error(String(err || 'Unknown error'));
      if (generationController.signal.aborted || error.name === 'AbortError') {
        const requestCanCommitStop = activeGenerationControllerRef.current === generationController
          || activeGenerationControllerRef.current === null;
        if (!requestCanCommitStop) return;
        // If page was backgrounded (app-switch) and abort came from network drop, silently discard
        if (isHiddenRef.current && displayedText) return;
        clearTimeout(streamSnapshotTimer);
        const partialText = displayedText || streamedText;
        const stoppedAssistant = partialText ? {
          id: assistantId,
          role: 'assistant',
          content: partialText,
          timestamp: Date.now(),
          model: streamedProvider?.model || defaultModelLabel,
          provider: streamedProvider?.provider || 'Zulora Intelligence',
          streaming: false,
          interrupted: true,
          ...(partialText.length > 80 ? {
            resumeCheckpoint: {
              prompt: basePrompt,
              partialText,
              modelPreference
            }
          } : {})
        } : null;
        const stoppedMessages = [...newMessages.filter(message => message.id !== assistantId), ...(stoppedAssistant ? [stoppedAssistant] : [])];
        const stoppedSession = {
          ...pendingSession,
          messages: stoppedMessages,
          updatedAt: Date.now(),
          pending: false,
          generationState: 'stopped'
        };
        if (currentUser?.uid) firestoreService.saveChatSession(currentUser.uid, sessionId, stoppedSession).catch(console.warn);
        if (stoppedAssistant) logMessage(stoppedAssistant);
        if (isRequestCurrent()) {
          setMessages(stoppedMessages);
          onUpdateSession?.(stoppedSession);
        }
        return;
      }
      console.error('Chat error:', error);
      if (error.status === 429 && error.payload?.hydrogenLimitReached) {
        const limitMsg = {
          id: assistantId,
          role: 'assistant',
          content: String(error.message || 'You have reached your daily limit on Zulora 4 Hydrogen. Switch to Zulora 3.8 Flash, Zulora 3.5 Flash Lite, or upgrade to Pro.'),
          timestamp: Date.now(),
          model: 'Zulora 4 Hydrogen · Quota Notice',
          provider: 'Zulora Quota',
          hydrogenLimitNotice: true
        };
        const limitMessages = [...newMessages.filter(m => m.id !== assistantId), limitMsg];
        if (isRequestCurrent()) setMessages(limitMessages);
        if (currentUser?.uid) firestoreService.saveChatSession(currentUser.uid, sessionId, { ...pendingSession, messages: limitMessages, pending: false, generationState: 'complete', updatedAt: Date.now() }).catch(console.warn);
        if (isRequestCurrent()) onUpdateSession?.({ ...pendingSession, messages: limitMessages, pending: false, generationState: 'complete', updatedAt: Date.now() });
        return;
      }
      if (error.status === 429 || (error.payload?.upgradeRequired && error.payload?.usage?.blocked)) {
        const quotaSession = { ...pendingSession, messages: newMessages, pending: false, generationState: 'error', updatedAt: Date.now() };
        if (currentUser?.uid) firestoreService.saveChatSession(currentUser.uid, sessionId, quotaSession).catch(console.warn);
        if (isRequestCurrent()) onUpdateSession?.(quotaSession);
        if (isRequestCurrent()) setMessages(prev => prev.filter(m => m.id !== assistantId));
        if (guestMode && !currentUser?.uid) {
          setGuestUsage({ allowed: false, remaining: 0, count: guestGate.GUEST_LIMIT });
          setShowGuestUpgrade(true);
        }
        else setIsUsageModalOpen(true);
        return;
      }
      if (error.status === 403) {
        if (error.payload?.upgradeRequired) setIsPricingModalOpen(true);
        else setIsUsageModalOpen(true);
      }
      const userError = safeChatError(error);
      const errorMsg = {
        id: assistantId,
        role: 'assistant',
        content: streamedText || (userError || "Connection interrupted. Please try again."),
        timestamp: Date.now(),
        model: 'Error',
        thinkingSteps: shouldShowThinkingBox ? [...thinkingSteps.map(step => step.status === 'running' ? { ...step, status: 'done' } : step), { label: 'Request completed with warnings', status: 'done', detail: userError }] : undefined,
      };
      if (streamedText) {
        errorMsg.content = `${streamedText}\n\n_Response interrupted: ${userError}_`;
        if (streamedText.length > 80) {
          errorMsg.resumeCheckpoint = {
            prompt: basePrompt,
            partialText: streamedText,
            modelPreference
          };
        }
      }
      logMessage(errorMsg);
      const failedSession = {
        ...pendingSession,
        messages: [...newMessages.filter(message => message.id !== assistantId), errorMsg],
        pending: false,
        generationState: 'error',
        updatedAt: Date.now()
      };
      if (currentUser?.uid) firestoreService.saveChatSession(currentUser.uid, sessionId, failedSession).catch(console.warn);
      if (isRequestCurrent()) setMessages(prev => {
        const failedMessages = [...prev.filter(m => m.id !== assistantId), errorMsg];
        if (currentUser?.uid) {
          onUpdateSession?.(failedSession);
        }
        return failedMessages;
      });
    } finally {
      clearTimeout(thinkingTimerRef.current);
      clearTimeout(streamSnapshotTimer);
      setMediaAnalysisStatus('');
      activeRequestsRef.current.delete(assistantId);
      if (activeGenerationControllerRef.current === generationController) {
        activeGenerationControllerRef.current = null;
        const activeSessionId = lastActiveSessionIdRef.current;
        const sessionStillProcessing = Array.from(activeRequestsRef.current.values()).includes(activeSessionId);
        if (isRequestCurrent()) setShowThinking(sessionStillProcessing);
        setLoading(sessionStillProcessing);
      }
      sendingRef.current = false;
    }
  }, [inputPrompt, loading, messages, modelPreference, enableWebSearch, swarmMode, executeSwarmPipeline, refreshSwarmQuota, attachments, currentUser, activeSession, buildContextMessages, getAttachmentDataUrl, isPro, userProfile, recordUsage, setIsUsageModalOpen, setIsPricingModalOpen, onUpdateSession]);

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  return (
    <div className="flex-1 min-h-0 min-w-0 flex flex-row h-full overflow-hidden relative">
      <div className="flex-1 min-h-0 min-w-0 flex flex-col h-full overflow-hidden relative">

      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200/60 bg-white/55 px-3 py-2 dark:border-slate-800/70 dark:bg-slate-950/25 sm:px-5">
        <div className="min-w-0"><p className="truncate text-xs font-bold text-slate-800 dark:text-slate-200">Zulora AI Chat</p><p className="hidden text-[10px] text-slate-400 sm:block">{guestMode ? `${guestUsage.remaining} free demo questions remaining` : 'Live web research, 3D/code synthesis & media studio ready'}</p></div>
        {!guestMode && messages.length > 0 && (
          <button
            type="button"
            disabled={savingChatDrive}
            onClick={async () => {
              setSavingChatDrive(true);
              try {
                if (!driveAuth.currentUser) await zuloraDriveService.connect();
                const transcriptMd = messages
                  .map(m => `### ${m.role === 'user' ? 'You' : 'Zulora AI'}\n${m.displayContent || m.content || ''}\n`)
                  .join('\n---\n\n');
                const safeName = `${(activeSession?.title || 'zulora-chat').replace(/[^a-z0-9-_]+/gi, '-').slice(0, 50)}.md`;
                const file = new File([transcriptMd], safeName, { type: 'text/markdown' });
                await zuloraDriveService.uploadFileToDrive(file, 'Saved Chats');
                window.dispatchEvent(new CustomEvent('zulora-toast', { detail: { title: 'Chat Saved to Zulora Drive', message: `${safeName} uploaded cleanly.` } }));
              } catch (err) {
                window.dispatchEvent(new CustomEvent('zulora-toast', { detail: { title: 'Zulora Drive Notice', message: err?.message || 'Could not save chat to Drive.' } }));
              } finally {
                setSavingChatDrive(false);
              }
            }}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-sky-200/80 bg-sky-50/80 px-2.5 py-1 text-[11px] font-bold text-sky-700 hover:bg-sky-100 disabled:opacity-50 dark:border-sky-800/70 dark:bg-sky-950/40 dark:text-sky-300"
          >
            <Cloud className="h-3.5 w-3.5 text-sky-500" />
            <span>{savingChatDrive ? 'Saving...' : 'Save Chat to Drive'}</span>
          </button>
        )}
      </header>

      {/* Messages Area */}
      <div
        ref={messagesContainerRef}
        onScroll={handleScroll}
        className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-4 md:px-6 py-4 sm:py-6 scroll-smooth"
      >
        <div className="w-full max-w-5xl xl:max-w-6xl 2xl:max-w-7xl mx-auto flex-1 flex flex-col space-y-6">
          {messages.length === 0 ? (
            <WelcomeScreen
              user={{ displayName: currentUser?.displayName || (guestMode ? 'Guest' : 'Shiven') }}
              onSuggestion={(q) => sendMessage(q)}
            />
          ) : (
            <>
              {messages.map((msg, i) => {
                const isCompletedAssistant = msg.role === 'assistant' && !msg.streaming;
                const isLastCompletedAssistant = isCompletedAssistant && (
                  i === messages.length - 1 || 
                  messages.slice(i + 1).every(m => m.role === 'user' || (m.role === 'assistant' && m.streaming))
                );

                return (
                  <React.Fragment key={msg.id || i}>
                    <MessageBubble
                      message={msg}
                      index={i}
                      isPro={Boolean(isPro)}
                      promptContext={messages.slice(0, i).reverse().find(m => m.role === 'user')?.displayContent || messages.slice(0, i).reverse().find(m => m.role === 'user')?.content || ''}
                      onCopy={handleCopy}
                      onSpeak={handleSpeak}
                      onEdit={handleEditPrompt}
                      isSpeaking={isSpeakingIndex}
                      copiedIndex={copiedIndex}
                      attachmentPreviews={messageMedia.get(msg.id) || []}
                      exportArtifacts={exportArtifactsMap.get(msg.id) || []}
                      onOpenBuilder={setBuilderArtifact}
                      onOpenContactGrid={msgObj => {
                        setContactGridModal({
                          open: true,
                          title: msgObj.videoContext?.filename || 'Analyzed Video',
                          duration: msgObj.videoContext?.metadata?.duration,
                          fps: msgObj.videoContext?.sampledFps || 3,
                          frames: Array.isArray(msgObj.videoFrames) ? msgObj.videoFrames : [],
                          contactSheets: Array.isArray(msgObj.images) ? msgObj.images.map(im => im.url).filter(Boolean) : [],
                        });
                      }}
                      onOpenSwarmSandbox={runData => {
                        setSwarmState(runData);
                        setSwarmDrawerOpen(true);
                      }}
                      onSwitchModel={handleModelPreferenceChange}
                      onOpenPricing={() => setIsPricingModalOpen(true)}
                      onSendOptionAnswer={text => sendMessage(text)}
                      onExportPdf={async (msgObj, titlePrompt) => {
                        try {
                          const art = await generateExportArtifact('pdf', titlePrompt?.slice(0, 50) || 'Zulora Notes', msgObj.content || '');
                          saveGeneratedArtifactRecord(art, titlePrompt?.slice(0, 50) || 'Zulora Notes', currentUser?.uid);
                          setExportArtifactsMap(prev => {
                            const next = new Map(prev);
                            next.set(msgObj.id, [...(next.get(msgObj.id) || []).filter(a => a.kind !== 'pdf'), art]);
                            return next;
                          });
                          await downloadArtifactBlob(art);
                          window.dispatchEvent(new CustomEvent('zulora-toast', {
                            detail: { title: 'PDF Downloaded', message: `${art.filename} saved to your device.`, category: 'pdf' }
                          }));
                        } catch (e) {
                          console.warn('PDF export failed:', e);
                        }
                      }}
                      onResumeChatCheckpoint={cp => {
                        if (!cp?.partialText || loading) return;
                        sendMessage(
                          `Continue seamlessly from where my previous response paused without repeating any earlier text:\n\nOriginal request: ${cp.prompt}\n\nExact ending before pause:\n${cp.partialText.slice(-2800)}`
                        );
                      }}
                    />
                    {isLastCompletedAssistant && !loading && (
                      <div className="w-full pl-0 sm:pl-11 pr-0 sm:pr-2 mt-1">
                        <SponsoredCard
                          userId={currentUser?.uid || 'guest'}
                          tier={isPro ? 'pro' : (userProfile?.planTier || 'free')}
                          contextPrompt={msg.content}
                        />
                      </div>
                    )}
                  </React.Fragment>
                );
              })}
              {loading && showThinking && <TypingIndicator />}
            </>
          )}
          <div ref={messagesEndRef} />
        </div>
      </div>

      {/* Scroll to Bottom Button */}
      {showScrollBtn && (
        <button
          onClick={scrollToBottom}
          className="absolute bottom-28 right-6 w-9 h-9 rounded-full azure-gradient-btn text-white flex items-center justify-center shadow-lg z-10 animate-scale-in"
        >
          <ArrowDown className="w-4 h-4" />
        </button>
      )}

      {/* ─── Input Area ─── */}
      <div className="chat-composer-wrapper relative z-30 shrink-0 border-t border-slate-200/70 bg-white/80 px-2.5 pt-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] backdrop-blur-xl dark:border-slate-800/70 dark:bg-[#070b14]/90 sm:px-4 sm:py-4 sm:pb-4 md:px-6">

        {/* Input Box */}
        <ChatInput
          inputPrompt={inputPrompt}
          setInputPrompt={setInputPrompt}
          onSendMessage={sendMessage}
          handleSendMessage={sendMessage}
          attachments={attachments}
          onRemoveAttachment={removeAttachment}
          modelPreference={modelPreference}
          onModelChange={handleModelPreferenceChange}
          showModelMenu={showModelMenu}
          onToggleModelMenu={event => {
            event.stopPropagation();
            setShowEffortMenu(false);
            setShowModelMenu(value => !value);
          }}
          onCloseModelMenu={() => setShowModelMenu(false)}
          effortLevel={effortLevel}
          onEffortChange={level => { setEffortLevel(level); try { localStorage.setItem(EFFORT_STORAGE_KEY, level); } catch {} }}
          showEffortMenu={showEffortMenu}
          onToggleEffortMenu={event => {
            event.stopPropagation();
            setShowModelMenu(false);
            setShowEffortMenu(v => !v);
          }}
          onCloseEffortMenu={() => setShowEffortMenu(false)}
          isListening={isListening}
          onToggleListening={toggleListening}
          onOpenVoiceAssistant={onOpenVoiceAssistant}
          fileInputRef={fileInputRef}
          cameraInputRef={cameraInputRef}
          onFileSelect={handleFileSelect}
          attachmentPreviewUrls={attachmentPreviewUrls}
          isSendDisabled={false}
          isGenerating={loading}
          onStopGeneration={stopGeneration}
          mediaAnalysisStatus={mediaAnalysisStatus}
          showMoreTools={showMoreTools}
          onToggleMoreTools={() => setShowMoreTools(value => !value)}
          enableWebSearch={enableWebSearch}
          onToggleWebSearch={() => setEnableWebSearch(value => !value)}
          swarmMode={swarmMode}
          onToggleSwarmMode={() => setSwarmMode(value => !value)}
          swarmBadgeLabel={(isPro || userProfile?.isPro || /pro|ultra/i.test(String(userProfile?.planTier || userProfile?.tier || ''))) ? '15x PRO' : `${swarmQuota.remaining}/5`}
          onOpenReminders={() => setRemindersOpen(true)}
          onOpenDrive={() => setDriveOpen(true)}
        />

        {/* ChatGPT-style bottom non-intrusive Ad Banner */}
        <AdBanner
          onOpenRewards={onOpenRewards}
          tier={isPro ? 'pro' : (userProfile?.planTier || 'free')}
        />

        {/* Disclaimer */}
        <p className="text-center text-[10px] text-slate-400 dark:text-slate-600 mt-2">
          Zulora AI can make mistakes. Consider checking important information.
        </p>
      </div>

      {/* Note: ModelSelector and EffortSelector manage outside-click closing via document listeners */}
      
      {builderArtifact && (
        <BuilderWorkspace
          code={builderArtifact.code}
          language={builderArtifact.language}
          title={builderArtifact.title}
          onClose={() => setBuilderArtifact(null)}
          onRevise={(revPrompt) => sendMessage(revPrompt)}
        />
      )}

      {guestMode && showGuestUpgrade && <GuestGateModal
        onSignIn={() => { setShowGuestUpgrade(false); onNavigate?.('/login'); }}
        onClose={() => setShowGuestUpgrade(false)}
        reason="Sign in with Google to unlock unlimited access"
        limitReached={!guestUsage.allowed}
      />}
      </div>

      <SwarmSandboxDrawer
        state={swarmState}
        isOpen={swarmDrawerOpen}
        onClose={() => setSwarmDrawerOpen(false)}
        onStopSwarm={() => {
          stopGeneration();
          setSwarmState(prev => (prev && prev.status === 'running' ? { ...prev, status: 'stopped' } : prev));
        }}
        onResumeFromCheckpoint={async stateToResume => {
          if (!stateToResume?.checkpoint || loading) return;
          const resumeController = new AbortController();
          activeGenerationControllerRef.current = resumeController;
          setLoading(true);
          const sessionId = activeSession?.id || `chat_${Date.now()}`;
          try {
            await executeSwarmPipeline({
              promptText: stateToResume.checkpoint.prompt || stateToResume.prompt,
              checkpointData: stateToResume.checkpoint,
              controller: resumeController,
              targetAssistantId: `swarm_resume_${Date.now()}`,
              targetSessionId: sessionId,
              targetSessionTitle: activeSession?.title || 'Swarm Build',
              baseMessages: messages,
              stepPushFn: null
            });
          } finally {
            setLoading(false);
            if (activeGenerationControllerRef.current === resumeController) {
              activeGenerationControllerRef.current = null;
            }
          }
        }}
      />
      <RemindersDrawer
        open={remindersOpen}
        onClose={() => setRemindersOpen(false)}
        uid={currentUser?.uid}
      />
      <ZuloraDriveModal
        open={driveOpen}
        onClose={() => setDriveOpen(false)}
        onAttachDriveFile={file => addAttachments([file])}
      />
      <VideoContactGridDrawer
        isOpen={Boolean(contactGridModal?.open)}
        onClose={() => setContactGridModal(null)}
        title={contactGridModal?.title}
        duration={contactGridModal?.duration}
        fps={contactGridModal?.fps}
        frames={contactGridModal?.frames || []}
        contactSheets={contactGridModal?.contactSheets || []}
      />
    </div>
  );
};

export default ChatInterface;




