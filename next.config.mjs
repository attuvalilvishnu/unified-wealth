/** @type {import('next').NextConfig} */
const nextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  serverExternalPackages: ['unpdf'],
  // Pages that were renamed; keeps bookmarks and old notifications working.
  async redirects() {
    return [
      { source: '/holdings', destination: '/positions', permanent: true },
      { source: '/holdings/:symbol', destination: '/positions/:symbol', permanent: true },
      { source: '/messages', destination: '/community', permanent: true },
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
