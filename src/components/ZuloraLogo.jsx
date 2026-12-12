import React from 'react';

/**
 * ZuloraLogo — Instant zero-latency inline vector Pearl & Azure brand emblem.
 * Eliminates external image network stalls and 404 fallbacks during first paint and route transitions.
 */
export const ZuloraLogo = ({
  className = 'w-10 h-10',
  alt = 'Zulora AI',
  glassmorphic = false
}) => {
  const containerClasses = glassmorphic
    ? `relative flex items-center justify-center p-1 rounded-2xl bg-white/25 dark:bg-white/10 backdrop-blur-xl border border-white/50 dark:border-white/20 shadow-xl ${className}`
    : `relative flex items-center justify-center overflow-hidden rounded-2xl shadow-sm bg-gradient-to-br from-sky-500 via-blue-600 to-indigo-700 ${className}`;

  return (
    <div className={containerClasses} role="img" aria-label={alt}>
      <svg
        viewBox="0 0 64 64"
        className={glassmorphic ? 'w-full h-full rounded-xl bg-gradient-to-br from-sky-500 via-blue-600 to-indigo-700 p-2' : 'w-3/4 h-3/4'}
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <linearGradient id="zuloraPearlGrad" x1="12" y1="8" x2="54" y2="56" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="65%" stopColor="#e0f2fe" />
            <stop offset="100%" stopColor="#7dd3fc" />
          </linearGradient>
        </defs>
        <circle cx="32" cy="32" r="24" stroke="rgba(255,255,255,0.22)" strokeWidth="2" />
        <path
          d="M20 19H44L25 45H45"
          stroke="url(#zuloraPearlGrad)"
          strokeWidth="6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="46" cy="18" r="3.5" fill="#38bdf8" stroke="#ffffff" strokeWidth="1.5" />
      </svg>
    </div>
  );
};

export default ZuloraLogo;
