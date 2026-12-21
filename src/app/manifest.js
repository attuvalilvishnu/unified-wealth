export default function manifest() {
  return {
    name: 'UnifiedWealth',
    short_name: 'UnifiedWealth',
    description: 'Personal wealth & Canadian registered account portfolio tracker',
    start_url: '/dashboard',
    display: 'standalone',
    background_color: '#0a0d12',
    theme_color: '#0a0d12',
    icons: [
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' },
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      // Edge to edge, for Android to cut into its own shape.
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
