import React, { useState } from 'react';

export const ZULORA_BRAND_LOGO_URL = '/assets/zulora-logo.png';
export const ZULORA_STAR_LOGO_URL =
  'https://i.postimg.cc/wxXPzmkp/file-00000000a3608208b2ebb7552f63ec28.png';

const BRAND_SOURCES = [
  ZULORA_BRAND_LOGO_URL,
  '/assets/logo.jpg',
  ZULORA_STAR_LOGO_URL,
];

const STAR_SOURCES = [
  ZULORA_STAR_LOGO_URL,
  ZULORA_BRAND_LOGO_URL,
  '/assets/logo.jpg',
];

/**
 * ZuloraLogo — Renders either the official Zulora brand emblem (`variant="brand"`)
 * or the Zulora AI Star avatar (`variant="star"`) with instant cached fallback.
 */
export const ZuloraLogo = ({
  className = 'w-10 h-10',
  imgClassName = 'w-full h-full object-cover',
  alt = 'Zulora AI',
  glassmorphic = false,
  variant = 'brand',
}) => {
  const [sourceIndex, setSourceIndex] = useState(0);
  const sources = variant === 'star' ? STAR_SOURCES : BRAND_SOURCES;

  const containerClasses = glassmorphic
    ? `relative flex items-center justify-center p-1 rounded-2xl bg-white/25 dark:bg-white/10 backdrop-blur-xl border border-white/50 dark:border-white/20 shadow-xl ${className}`
    : `relative overflow-hidden rounded-2xl ${className}`;

  const currentSrc = sources[Math.min(sourceIndex, sources.length - 1)];

  return (
    <div className={containerClasses}>
      <img
        src={currentSrc}
        alt={alt}
        loading="eager"
        decoding="sync"
        fetchPriority="high"
        className={imgClassName}
        onError={() => {
          if (sourceIndex < sources.length - 1) {
            setSourceIndex(prev => prev + 1);
          }
        }}
      />
    </div>
  );
};

export default ZuloraLogo;
