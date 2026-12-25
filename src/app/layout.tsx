import './globals.css';
import type { ReactNode } from 'react';
import AgentGuard from '@/components/AgentGuard';
import SWClient from './sw-client';

export const metadata = {
  robots: { index: false, follow: false, nocache: true, noarchive: true, nosnippet: true, noimageindex: true },
  title: '共有メールワークスペース',
  description: 'IMAP/SMTP ベースの共有メール運用システム',
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: '共有メール'
  }
};

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#ffffff'
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ja" suppressHydrationWarning>
      <head>
        <link rel="manifest" href="/manifest.webmanifest" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="default" />
        <meta name="apple-mobile-web-app-title" content="共有メール" />
        {/* Safari uses apple-touch-icon, not manifest icons */}
        <link rel="apple-touch-icon" href="/icon-192.png" />
      </head>
      <body className="min-h-screen" suppressHydrationWarning>
        {children}
        <SWClient />
        <AgentGuard />
      </body>
    </html>
  );
}
