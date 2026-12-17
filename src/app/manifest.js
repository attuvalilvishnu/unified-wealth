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
      {
        src: '/icon.svg',
        sizes: 'any',
        type: 'image/svg+xml',
      },
    ],
  };
}
