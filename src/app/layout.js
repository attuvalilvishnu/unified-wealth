import './globals.css';

export const metadata = {
  title: 'UnifiedWealth — Personal Portfolio Management',
  description:
    'Consolidate Questrade, Wealthsimple, CSV imports, and manual investments into one unified CAD/USD portfolio dashboard.',
};

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" data-theme="dark" suppressHydrationWarning>
      <body>{children}</body>
    </html>
  );
}
