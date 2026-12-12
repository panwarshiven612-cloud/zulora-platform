import React, { useState } from 'react';

const LOGO_SOURCES = [
  '/assets/zulora-logo.png',
  '/assets/logo.jpg',
  'https://i.postimg.cc/wxXPzmkp/file-00000000a3608208b2ebb7552f63ec28.png'
];

/**
 * ZuloraLogo — Renders the official Zulora AI brand emblem from cached local asset immediately.
 */
export const ZuloraLogo = ({
  className = 'w-10 h-10',
  imgClassName = 'w-full h-full object-cover',
  alt = 'Zulora AI',
  glassmorphic = false
}) => {
  const [sourceIndex, setSourceIndex] = useState(0);

  const containerClasses = glassmorphic
    ? `relative flex items-center justify-center p-1 rounded-2xl bg-white/25 dark:bg-white/10 backdrop-blur-xl border border-white/50 dark:border-white/20 shadow-xl ${className}`
    : `relative overflow-hidden rounded-2xl ${className}`;

  const currentSrc = LOGO_SOURCES[Math.min(sourceIndex, LOGO_SOURCES.length - 1)];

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
          if (sourceIndex < LOGO_SOURCES.length - 1) {
            setSourceIndex(prev => prev + 1);
          }
        }}
      />
    </div>
  );
};

export default ZuloraLogo;
