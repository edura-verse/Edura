import type { MetadataRoute } from 'next';

// Only the public site is for search engines; the API and signed-in screens are not. The internal
// portal's hidden path is deliberately not named here (robots.txt is public).
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: '*', allow: '/', disallow: '/api/' } };
}
