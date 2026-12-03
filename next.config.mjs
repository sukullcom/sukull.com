/** @type {import('next').NextConfig} */

import withBundleAnalyzerFactory from '@next/bundle-analyzer';

/**
 * Bundle analyzer is opt-in via env var so CI / regular builds don't pay
 * the extra time cost. Run locally with `npm run analyze`.
 */
const withBundleAnalyzer = withBundleAnalyzerFactory({
  enabled: process.env.ANALYZE === 'true',
  openAnalyzer: false,
});

// Cross-origin API access is handled at the middleware layer (see
// `middleware.ts → applyApiCors`). The previous implementation set a
// static `Access-Control-Allow-Origin` header here by comma-joining
// multiple origins — that syntax is NOT valid per the Fetch spec: the
// header accepts a single origin or the literal `*`. Browsers silently
// rejected the joined value on any real cross-origin request (mobile
// fetch, future subdomains), so we moved to per-request Origin
// reflection against an allow-list, which is the same model the
// payment-server uses.

const nextConfig = {
  reactStrictMode: true,
  optimizeFonts: true,
  swcMinify: true,
  experimental: {
    // `optimizeCss` (critters) has caused prerender failures on Windows
    // ("Element type is invalid: ... undefined") while still reporting a
    // successful compile. Keep disabled until we adopt a stable CSS path
    // on Next 15+ or critters is fixed for our tree.
    optimizeCss: false,
    serverComponentsExternalPackages: ["@supabase/supabase-js"],
    // Dinamik sayfalar istemci önbelleğinden bayat gösterilmesin (Next 15 varsayılanı).
    staleTimes: { dynamic: 0 },
  },
  /**
   * Legacy endpoint rewrites.
   *
   * `rewrites()` happens at the edge with no lambda invocation — the request
   * is proxied to the consolidated handler without an extra 301 + round-trip.
   * The old route.ts files used NextResponse.redirect() which forced a second
   * network request from the client; a pure rewrite is strictly cheaper.
   */
  async rewrites() {
    return [
      // Eski tarayıcılar /favicon.ico'ya doğrudan istek atar.
      // Statik maskot PNG (Satori yok, önbellek `?v=` ile kırılır).
      {
        source: '/favicon.ico',
        destination: '/icons/pwa-512.png?v=5',
      },
      {
        source: '/api/schools/search',
        destination: '/api/schools?action=search',
      },
      {
        source: '/api/schools/leaderboard',
        destination: '/api/schools?action=leaderboard',
      },
      // Admin application listings were previously served from dedicated
      // routes that 307-redirected to the consolidated handler. After
      // removing those wrappers the canonical endpoint is a query-param
      // variant; these rewrites preserve the old URL shape for any
      // external tooling / bookmarks while avoiding the extra redirect.
      // `[id]` subroutes still resolve normally because rewrites only
      // match the exact source path.
      {
        source: '/api/admin/teacher-applications',
        destination: '/api/admin?action=teacher-applications',
      },
    ];
  },
  // CORS for `/api/*` is set in `middleware.ts` so we can reflect the
  // request Origin instead of pinning a single static value. See the
  // note above `nextConfig`.
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'sukull.com',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'http',
        hostname: 'localhost',
        port: '3000',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 'lh3.googleusercontent.com',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 'avatars.githubusercontent.com',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 'img.youtube.com',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 'i.ytimg.com',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 'cdn.jsdelivr.net',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 'avataaars.io',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: '*.supabase.co',
        port: '',
        pathname: '/**',
      },
    ],
    formats: ['image/avif', 'image/webp'],
    // Avatars, course thumbnails, mascots and most images are effectively
    // immutable per-URL (when an avatar changes, the URL changes too —
    // Supabase-storage uploads generate a new key; Google OAuth provides a
    // cacheable CDN URL). 1-minute TTL caused Vercel Image Optimization to
    // re-fetch and re-encode on nearly every request. Bumping to 1 year
    // (the max allowed) turns this into a one-time encoding cost per image.
    // If a URL ever needs to expire sooner, pass cache-control headers at
    // the source (Supabase can do this per-object).
    minimumCacheTTL: 31_536_000,
    // SVG support is enabled only because our own `public/*.svg` mascots and
    // icons need to flow through `next/image`. **User-uploaded SVGs are
    // explicitly rejected at the upload boundary** (`app/api/upload/image/route.ts`)
    // to prevent XSS via embedded <script> payloads. The CSP below still
    // sandboxes any SVG rendered by next/image (no scripts, no forms, no
    // plugins) as defence-in-depth against a compromised first-party asset.
    dangerouslyAllowSVG: true,
    contentSecurityPolicy: "default-src 'self'; script-src 'none'; sandbox;",
  },
  compiler: {
    removeConsole: process.env.NODE_ENV === "production",
  },
  eslint: {
    ignoreDuringBuilds: false,
  },
  typescript: {
    ignoreBuildErrors: false,
  },
  output: process.env.NODE_ENV === 'production' ? 'standalone' : undefined,
  async headers() {
    return [
      // Yüklü PWA manifest'i güncellemek için kısa önbellek.
      {
        source: '/manifest.webmanifest',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=0, must-revalidate',
          },
        ],
      },
      // Air Harp el takip modeli + WASM (~22 MB). Dosya adları paket sürümüyle
      // değişmediği için bir günlük önbellek + SWR: güncellemede en geç ertesi gün yenilenir.
      {
        source: '/vendor/air-harp/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=86400, stale-while-revalidate=604800',
          },
        ],
      },
      // Air Piano piyano örnekleri (~1,9 MB, değişmez).
      {
        source: '/vendor/air-piano/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=604800, stale-while-revalidate=2592000',
          },
        ],
      },
      // İkon dosyaları — sürüm query (`?v=5`) değişince yeni dosya gelir.
      {
        source: '/icons/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=3600, must-revalidate',
          },
        ],
      },
    ];
  },
};

export default withBundleAnalyzer(nextConfig);
