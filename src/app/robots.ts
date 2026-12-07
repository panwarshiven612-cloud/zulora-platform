export interface RobotsConfig {
  rules: Array<{
    userAgent: string | string[];
    allow?: string | string[];
    disallow?: string | string[];
  }>;
  sitemap?: string | string[];
  host?: string;
}

export default function robots(): RobotsConfig {
  return {
    rules: [
      {
        userAgent: '*',
        allow: ['/', '/terms', '/privacy.html', '/dashboard', '/chat', '/image', '/video'],
        disallow: ['/admin', '/api/', '/_next/', '/dist/', '/settings']
      },
      {
        userAgent: 'Googlebot',
        allow: ['/', '/terms', '/privacy.html'],
        disallow: ['/admin', '/api/', '/settings']
      }
    ],
    sitemap: 'https://zulora.in/sitemap.xml',
    host: 'https://zulora.in'
  };
}
