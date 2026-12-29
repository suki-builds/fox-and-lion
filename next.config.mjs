/** @type {import('next').NextConfig} */
const nextConfig = {
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'images.prismic.io',
      },
    ],
    // Deliberately small and matched to the layout's actual widths
    // (cover crop ~1200px, article body ~680px, card thumbnails) instead
    // of Next's default 8 device sizes - every extra breakpoint is a
    // separate cache entry, and a separate first-time fetch against
    // Prismic's origin. See the bandwidth note in the migration plan -
    // this replaced a hand-rolled image proxy after the DatoCMS free-tier
    // asset bandwidth got exhausted in a single day.
    deviceSizes: [384, 680, 1200],
    imageSizes: [96, 132, 220],
    // Every quality= used in the site has to be listed here.
    qualities: [75, 85, 90],
    // Long-lived, matching the old proxy's `max-age=31536000, immutable` -
    // no reason to ever re-validate a Prismic asset against its origin.
    minimumCacheTTL: 31536000,
  },
  poweredByHeader: false,
  // Stops other sites framing this one, browsers guessing file types, and
  // full page addresses leaking to outside links.
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: "frame-ancestors 'self'; object-src 'none'; base-uri 'self'; form-action 'self'" },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
          { key: 'Strict-Transport-Security', value: 'max-age=63072000' },
        ],
      },
    ];
  },
  // Careers moved from /jobs to /careers - permanent redirect so existing
  // backlinks/bookmarks/search results don't 404.
  async redirects() {
    return [
      {
        source: '/jobs',
        destination: '/careers',
        permanent: true,
      },
      {
        source: '/jobs/:path*',
        destination: '/careers/:path*',
        permanent: true,
      },
    ];
  },
};

export default nextConfig;
