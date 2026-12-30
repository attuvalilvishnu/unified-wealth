/** @type {import('next').NextConfig} */
const nextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  experimental: {
    // Going back to a page opened in the last 30 seconds shows it at once instead of reloading it.
    // Syncing and saving still refresh it straight away.
    staleTimes: { dynamic: 30 },
  },
  serverExternalPackages: ['unpdf'],
  // Pages that were renamed; keeps bookmarks and old notifications working.
  async redirects() {
    return [
      { source: '/holdings', destination: '/positions', permanent: true },
      { source: '/holdings/:symbol', destination: '/positions/:symbol', permanent: true },
      { source: '/messages', destination: '/community', permanent: true },
      // Calculator and Analyse became the Plan page's tabs
      { source: '/calculator', destination: '/plan', permanent: true },
      { source: '/analyse', destination: '/plan?tab=securities', permanent: true },
      // Swing signals became Trading signals, with Swing and Intraday tabs
      { source: '/swing', destination: '/signals', permanent: true },
    ];
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=()',
          },
        ],
      },
    ];
  },
};

export default nextConfig;
