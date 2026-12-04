import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Globe, ChevronDown, ArrowUpRight, Image as ImageIcon, ExternalLink, X } from 'lucide-react';

export interface GroundingSource {
  title?: string;
  url?: string;
  domain?: string;
  snippet?: string;
  type?: 'web' | 'vault' | 'drive' | 'doc';
}

export interface WebImageItem {
  url: string;
  thumbnailUrl?: string;
  title?: string;
  source?: string;
  domain?: string;
  sourceUrl?: string;
}

export interface SourcesDrawerProps {
  sources?: GroundingSource[];
  images?: WebImageItem[];
  defaultOpen?: boolean;
  className?: string;
}

function resolveDomain(url = '', explicitDomain = '') {
  if (explicitDomain) return explicitDomain;
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function isSafeHttpUrl(url = '') {
  try {
    return ['https:', 'http:'].includes(new URL(url).protocol);
  } catch {
    return false;
  }
}

export const SourcesDrawer: React.FC<SourcesDrawerProps> = ({
  sources = [],
  images = [],
  defaultOpen = false,
  className = ''
}) => {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const [lightboxImage, setLightboxImage] = useState<WebImageItem | null>(null);
  const [brokenImages, setBrokenImages] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (!lightboxImage) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxImage(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxImage]);

  const validSources = (Array.isArray(sources) ? sources : [])
    .filter(s => s && isSafeHttpUrl(typeof s === 'string' ? s : s.url || ''));
  const validImages = (Array.isArray(images) ? images : [])
    .filter(img => img?.url && isSafeHttpUrl(img.url) && !brokenImages.has(img.url));

  if (validSources.length === 0 && validImages.length === 0) {
    return null;
  }

  const domainBadges = [...new Set(
    validSources.slice(0, 4).map(s => resolveDomain(typeof s === 'string' ? s : s.url, typeof s === 'object' ? s.domain : '')).filter(Boolean)
  )];

  return (
    <div className={`mt-3.5 space-y-3 ${className}`}>
      {/* Real Web Images Strip with Source Domain Badges */}
      {validImages.length > 0 && (
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
            <ImageIcon className="w-3.5 h-3.5 text-sky-500" />
            <span>Web Images ({validImages.length})</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {validImages.slice(0, 6).map((img, idx) => {
              const domain = resolveDomain(img.sourceUrl || img.url, img.domain);
              const linkUrl = img.sourceUrl && isSafeHttpUrl(img.sourceUrl) ? img.sourceUrl : img.url;
              return (
                <div
                  key={`${img.url}-${idx}`}
                  className="group relative overflow-hidden rounded-xl border border-slate-200/80 dark:border-slate-700/70 bg-slate-900/5 dark:bg-slate-900/60 shadow-xs hover:shadow-md transition-all"
                >
                  <button
                    type="button"
                    onClick={() => setLightboxImage(img)}
                    className="block w-full aspect-[4/3] overflow-hidden bg-slate-950/10 cursor-zoom-in"
                    title={img.title || 'View image'}
                  >
                    <img
                      src={img.thumbnailUrl || img.url}
                      alt={img.title || domain || 'Web image'}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      onError={() => {
                        setBrokenImages(prev => {
                          const next = new Set(prev);
                          next.add(img.url);
                          return next;
                        });
                      }}
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                    />
                  </button>
                  <div className="flex items-center justify-between gap-1.5 px-2 py-1.5 bg-white/95 dark:bg-slate-900/95 border-t border-slate-200/60 dark:border-slate-800 text-[10px]">
                    <span className="truncate font-medium text-slate-600 dark:text-slate-300">
                      {domain || 'web source'}
                    </span>
                    <a
                      href={linkUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="shrink-0 text-sky-600 dark:text-sky-400 hover:text-sky-500 inline-flex items-center gap-0.5"
                      title="Open original source"
                    >
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Collapsible Clickable Sources & Citations Drawer */}
      {validSources.length > 0 && (
        <div className="rounded-xl border border-sky-200/80 dark:border-sky-800/50 bg-sky-50/55 dark:bg-sky-950/20 overflow-hidden">
          <button
            type="button"
            onClick={() => setIsOpen(v => !v)}
            aria-expanded={isOpen}
            className="w-full px-3 py-2 text-xs font-semibold text-sky-800 dark:text-sky-300 flex items-center justify-between gap-2 hover:bg-sky-100/60 dark:hover:bg-sky-900/30 transition-colors text-left cursor-pointer"
          >
            <div className="flex items-center gap-2 min-w-0 flex-wrap">
              <Globe className="w-3.5 h-3.5 text-sky-500 shrink-0" />
              <span>Sources ({validSources.length})</span>
              {!isOpen && domainBadges.length > 0 && (
                <div className="hidden sm:flex items-center gap-1 flex-wrap">
                  {domainBadges.map(dom => (
                    <span
                      key={dom}
                      className="px-1.5 py-0.5 rounded-md text-[10px] font-medium bg-white/80 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 border border-slate-200/70 dark:border-slate-700/70"
                    >
                      {dom}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <div className="flex items-center gap-1 shrink-0 text-[11px] font-medium text-sky-600 dark:text-sky-400">
              <span>{isOpen ? 'Hide' : 'View links'}</span>
              <ChevronDown className={`w-3.5 h-3.5 transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`} />
            </div>
          </button>

          {isOpen && (
            <div className="px-3 pb-3 pt-2 space-y-2 border-t border-sky-200/60 dark:border-sky-800/40 bg-white/70 dark:bg-slate-900/50">
              {validSources.map((src, idx) => {
                const url = typeof src === 'string' ? src : src.url!;
                const title = typeof src === 'string' ? src : (src.title || url);
                const domain = resolveDomain(url, typeof src === 'object' ? src.domain : '');
                const snippet = typeof src === 'object' ? src.snippet : '';
                return (
                  <a
                    key={`${url}-${idx}`}
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="group flex items-start gap-2.5 p-2 rounded-lg border border-slate-200/70 dark:border-slate-800 bg-white dark:bg-slate-900/80 hover:border-sky-400 dark:hover:border-sky-600 transition-all"
                  >
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-sky-100 dark:bg-sky-900/50 text-[10px] font-bold text-sky-700 dark:text-sky-300">
                      {idx + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        {domain && (
                          <img
                            src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=32`}
                            alt=""
                            className="w-3.5 h-3.5 rounded-xs shrink-0"
                            onError={e => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }}
                          />
                        )}
                        <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 group-hover:text-sky-600 dark:group-hover:text-sky-400 truncate">
                          {title}
                        </span>
                        <ArrowUpRight className="w-3.5 h-3.5 shrink-0 text-slate-400 group-hover:text-sky-500" />
                      </div>
                      {domain && (
                        <span className="text-[10px] text-sky-600/90 dark:text-sky-400/90 font-medium block mt-0.5 truncate">
                          {domain}
                        </span>
                      )}
                      {snippet && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2 mt-0.5 leading-snug">
                          {snippet}
                        </p>
                      )}
                    </div>
                  </a>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Lightbox Modal for Web Image Preview (portal prevents header/composer overlap) */}
      {lightboxImage && typeof document !== 'undefined' && createPortal(
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setLightboxImage(null)}
          className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-950/90 p-4 backdrop-blur-md"
        >
          <div
            onClick={e => e.stopPropagation()}
            className="relative max-w-4xl w-full rounded-2xl overflow-hidden bg-slate-900 border border-slate-700 shadow-2xl"
          >
            <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-800 text-xs text-slate-300">
              <span className="truncate font-medium">
                {lightboxImage.title || resolveDomain(lightboxImage.sourceUrl || lightboxImage.url, lightboxImage.domain)}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={lightboxImage.sourceUrl && isSafeHttpUrl(lightboxImage.sourceUrl) ? lightboxImage.sourceUrl : lightboxImage.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-500/20 text-sky-300 hover:bg-sky-500/30 font-semibold"
                >
                  Open Source <ExternalLink className="w-3 h-3" />
                </a>
                <button
                  type="button"
                  onClick={() => setLightboxImage(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
                  aria-label="Close image preview"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="bg-black flex items-center justify-center max-h-[80vh]">
              <img
                src={lightboxImage.url}
                alt={lightboxImage.title || 'Web image'}
                referrerPolicy="no-referrer"
                className="max-h-[80vh] w-auto object-contain"
              />
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};

export default SourcesDrawer;
