import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  transpilePackages: ['@ipo/shared'],
  poweredByHeader: false,
  // Single-service hosting (e.g. Render): the website forwards /api/* to the API process.
  async rewrites() {
    const target = process.env.API_PROXY_TARGET;
    return target ? [{ source: '/api/:path*', destination: `${target}/api/:path*` }] : [];
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        ],
      },
    ];
  },
};

export default nextConfig;
