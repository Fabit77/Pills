import type { NextConfig } from "next";

const fansOrigin = process.env.PILLS_FANS_INTERNAL_ORIGIN || "https://pills-fans-web.vercel.app";

const nextConfig: NextConfig = {
  async rewrites() {
    return [
      { source: "/collection", destination: `${fansOrigin}/collection` },
      { source: "/collection/:path*", destination: `${fansOrigin}/collection/:path*` },
      { source: "/explore", destination: `${fansOrigin}/explore` },
      { source: "/explore/:path*", destination: `${fansOrigin}/explore/:path*` },
      { source: "/profile", destination: `${fansOrigin}/profile` },
      { source: "/profile/:path*", destination: `${fansOrigin}/profile/:path*` },
      { source: "/collect/:path*", destination: `${fansOrigin}/collect/:path*` },
      { source: "/claim/:path*", destination: `${fansOrigin}/claim/:path*` },
      { source: "/api/collectibles/claim", destination: `${fansOrigin}/api/collectibles/claim` },
      { source: "/api/explore/creators", destination: `${fansOrigin}/api/explore/creators` },
    ];
  },
};

export default nextConfig;
