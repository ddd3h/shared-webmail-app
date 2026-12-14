const path = require('path');
const { detectAppVersion } = require('./scripts/lib/app-version.cjs');

// vX.Y comes from the latest tag, Z from the commits since it (see scripts/lib/app-version.cjs).
const APP_VERSION = detectAppVersion({ dir: __dirname });

const isDev = process.env.NODE_ENV === 'development';

// Security headers applied to every route.
// CSP uses 'unsafe-inline' for scripts/styles because Next.js App Router
// requires inline script injection for hydration when nonces are not used.
// 'unsafe-eval' is added in development only — React DevTools and Turbopack
// require eval() for source maps and stack reconstruction; never used in prod.
const SECURITY_HEADERS = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Frame-Options', value: 'DENY' },
  {
    key: 'Permissions-Policy',
    value: 'camera=(), microphone=(), geolocation=(), payment=()',
  },
  // Other sites' windows can't keep a handle on ours, and other sites can't embed our files
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
  { key: 'X-Permitted-Cross-Domain-Policies', value: 'none' },
  // Not for search engines or AI: nothing here is public, and nothing should be indexed, cached or used for training
  { key: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive, nosnippet, noimageai, noai' },
  {
    // 2-year HSTS — only effective over HTTPS; harmless over HTTP (browsers ignore it)
    key: 'Strict-Transport-Security',
    value: 'max-age=63072000; includeSubDomains; preload',
  },
  {
    key: 'Content-Security-Policy',
    value: [
      "default-src 'self'",
      isDev ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'" : "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline'",
      // Email HTML bodies may reference external images — keep broad
      "img-src 'self' data: blob: https:",
      "font-src 'self' data:",
      // Collaborative editing (y-websocket): allow the collab server origin.
      // dev → ws://localhost:1234, prod → any wss: (e.g. wss://<domain>/collab)
      isDev
        ? `connect-src 'self' https://openrouter.ai ws://localhost:1234 ws://127.0.0.1:1234${process.env.NEXT_PUBLIC_COLLAB_WS_URL ? ' ' + new URL(process.env.NEXT_PUBLIC_COLLAB_WS_URL).origin : ''}`
        : "connect-src 'self' https://openrouter.ai wss:",
      "worker-src 'self' blob:",
      "frame-src 'none'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join('; '),
  },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Docker/本番向け: standalone出力でイメージサイズを最小化
  output: 'standalone',

  // Keep ws external so the in-process collab server (src/lib/collab/embedded.ts)
  // gets a working ws module copied into the standalone node_modules.
  // Same for the local embedding model: onnxruntime-node is a native library and cannot be bundled.
  serverExternalPackages: ['ws', '@huggingface/transformers', 'onnxruntime-node'],

  // The standalone build copies only what it can trace; the native part of the local embedding model is loaded by name at run
  // time, so it is listed here (linux only, and without the GPU libraries: about 1/10 of the package).
  outputFileTracingIncludes: {
    '/api/**/*': [
      './assets/fonts/**/*',
      './node_modules/onnxruntime-node/dist/**/*',
      './node_modules/onnxruntime-node/lib/**/*',
      './node_modules/onnxruntime-node/package.json',
      './node_modules/onnxruntime-common/**/*',
      './node_modules/onnxruntime-node/bin/napi-v6/linux/*/onnxruntime_binding.node',
      './node_modules/onnxruntime-node/bin/napi-v6/linux/*/libonnxruntime.so.1',
      './node_modules/onnxruntime-node/bin/napi-v6/linux/*/libonnxruntime_providers_shared.so',
    ],
  },
  outputFileTracingExcludes: {
    '/api/**/*': [
      './node_modules/onnxruntime-node/bin/napi-v6/darwin/**/*',
      './node_modules/onnxruntime-node/bin/napi-v6/win32/**/*',
      './node_modules/onnxruntime-web/**/*',
    ],
  },

  // Suppress server identity disclosure
  poweredByHeader: false,

  // Baked into the browser bundle at build time: the version the UI shows.
  env: APP_VERSION ? { NEXT_PUBLIC_APP_VERSION: APP_VERSION } : {},

  // Caching model of Next.js 16: nothing is cached unless the code says so ("use cache" + cacheLife / cacheTag).
  cacheComponents: true,
  partialPrefetching: true,

  experimental: {
    // keep the security upgrade reminder on for this app
    agentUpgrade: 'security',
    // proxy.ts buffers every request body, capped at 10MB by default — over that
    // the body is silently truncated and req.formData() throws. Attachment
    // uploads allow 10 files × 10MB (see src/lib/attachment-limits.ts), so the
    // cap has to clear that plus multipart overhead.
    proxyClientMaxBodySize: '110mb',
  },

  // Force a single yjs instance to prevent "Yjs was already imported" error
  // when both ESM and CJS variants are loaded in the same bundle.
  webpack(config) {
    config.resolve.alias['yjs'] = path.resolve(__dirname, 'node_modules/yjs');
    return config;
  },

  turbopack: {
    resolveAlias: {
      yjs: './node_modules/yjs',
    },
  },

  async headers() {
    return [
      // Apply security headers to every route
      {
        source: '/(.*)',
        headers: SECURITY_HEADERS,
      },
      // Pictures fetched from elsewhere (a sender's SVG logo can carry a script): opened on their own, they may run nothing at all.
      // Set here, after the page policy above, because that one would otherwise replace the policy the route sends.
      ...['/api/sender-icon', '/api/users/:id/avatar', '/api/user/avatar'].map(source => ({
        source,
        headers: [{ key: 'Content-Security-Policy', value: "default-src 'none'; style-src 'unsafe-inline'; sandbox" }],
      })),
      // Answers that hold personal or financial data must never be kept by a browser or a shared cache
      ...['/api/auth/:path*', '/api/security/:path*', '/api/admin/:path*', '/api/bank-accounts/:path*', '/api/transfers/:path*', '/api/profile/:path*'].map(source => ({
        source,
        headers: [{ key: 'Cache-Control', value: 'no-store, max-age=0' }],
      })),
      // Service Worker must not be cached and must be allowed at root scope
      {
        source: '/sw.js',
        headers: [
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Service-Worker-Allowed', value: '/' },
        ],
      },
    ];
  },
  // '*' matches exactly one dot-separated segment, so '192.168.*.*' allows any
  // host on the local 192.168.x.x LAN (not just one IP) to reach the dev server.
  allowedDevOrigins: ['100.114.62.43', '192.168.*.*'],
};

module.exports = nextConfig;
