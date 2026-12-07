import React from 'react';

export interface Metadata {
  metadataBase?: URL;
  title?: string | { default: string; template: string };
  description?: string;
  keywords?: string[];
  authors?: Array<{ name: string; url?: string }>;
  alternates?: {
    canonical?: string;
  };
  robots?: {
    index?: boolean;
    follow?: boolean;
    googleBot?: Record<string, any>;
  };
  openGraph?: Record<string, any>;
  twitter?: Record<string, any>;
  other?: Record<string, string>;
  [key: string]: any;
}

const OG_IMAGE = 'https://i.postimg.cc/wxXPzmkp/file-00000000a3608208b2ebb7552f63ec28.png';

export const metadata: Metadata = {
  metadataBase: new URL('https://zulora.in'),
  title: {
    default: "Zulora AI — India's Next-Gen AI Studio | Multi-Model Chat, 3D Games, Video & Developer API",
    template: '%s | Zulora AI'
  },
  description:
    'Zulora AI (zulora.in) by Shiven Panwar offers multi-model AI chat (Zulora 4 Hydrogen, 3.8 Flash, Turbo LPU), live web research, full-stack & 3D game building, FLUX image studio, video understanding, and an OpenAI-compatible Developer API Gateway.',
  keywords: [
    'Zulora AI',
    'zulora.in',
    'Shiven Panwar',
    'Zulora 4 Hydrogen',
    'AI studio India',
    'OpenAI compatible API gateway',
    'free AI image generator',
    '3D game builder AI',
    'AI video analysis'
  ],
  authors: [{ name: 'Shiven Panwar', url: 'https://zulora.in' }],
  alternates: {
    canonical: 'https://zulora.in/'
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-video-preview': -1,
      'max-image-preview': 'large',
      'max-snippet': -1
    }
  },
  openGraph: {
    type: 'website',
    url: 'https://zulora.in/',
    siteName: 'Zulora AI',
    locale: 'en_IN',
    title: "Zulora AI — Multi-Model Chat, 3D & Web Builder, Video Studio & Developer API",
    description:
      'Build complete websites, 3D WebGL games, animations, analyze videos up to 60s, search the live web, and integrate Zulora models via /api/v1.',
    images: [{ url: OG_IMAGE, width: 1200, height: 630, alt: 'Zulora AI Studio' }]
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Zulora AI — Multi-Model AI Studio & Developer API Gateway',
    description:
      'Unified AI workspace with Zulora 4 Hydrogen, 3.8 Flash, Turbo LPU, 3D game synthesis, video analysis, and OpenAI-compatible REST API.',
    creator: '@ZuloraAI',
    images: [OG_IMAGE]
  },
  other: {
    'google-adsense-account': 'ca-pub-8102315442541393'
  }
};

const STRUCTURED_DATA = [
  {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'Zulora AI',
    url: 'https://zulora.in/',
    applicationCategory: ['DeveloperApplication', 'MultimediaApplication', 'UtilitiesApplication'],
    operatingSystem: 'Web, Android',
    description:
      'Unified AI workspace for multi-model chat, live web research, full-stack websites, Three.js 3D games, image/video studio, and OpenAI-compatible Developer API.',
    offers: [
      { '@type': 'Offer', name: 'Free Tier', price: '0', priceCurrency: 'INR' },
      { '@type': 'Offer', name: 'Zulora Pro', price: '299', priceCurrency: 'INR' }
    ]
  },
  {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: 'Zulora AI',
    url: 'https://zulora.in/',
    logo: OG_IMAGE,
    founder: { '@type': 'Person', name: 'Shiven Panwar', jobTitle: 'Founder & CEO' },
    contactPoint: {
      '@type': 'ContactPoint',
      email: 'zulora.help@gmail.com',
      telephone: '+91-6395211325',
      contactType: 'customer support',
      availableLanguage: ['English', 'Hindi']
    }
  },
  {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: 'Zulora AI',
    url: 'https://zulora.in/',
    potentialAction: {
      '@type': 'SearchAction',
      target: 'https://zulora.in/?q={search_term_string}',
      'query-input': 'required name=search_term_string'
    }
  }
];

export default function RootLayout({
  children
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <head>
        <meta name="google-adsense-account" content="ca-pub-8102315442541393" />
        <script
          async
          src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-8102315442541393"
          crossOrigin="anonymous"
        />
        {STRUCTURED_DATA.map((schema, idx) => (
          <script
            key={idx}
            type="application/ld+json"
            dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }}
          />
        ))}
      </head>
      <body>{children}</body>
    </html>
  );
}
