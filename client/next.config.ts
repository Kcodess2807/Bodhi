import type { NextConfig } from "next";

// Only for requests made to this site's own /api. The browser talks to the
// backend directly, sockets included, at NEXT_PUBLIC_API_URL.
const BACKEND_URL =
  process.env.BACKEND_URL || process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

const nextConfig: NextConfig = {
  // Without this the dev server compiles all of its several thousand icons.
  modularizeImports: {
    "hugeicons-react": {
      transform: "hugeicons-react/icons/{{member}}",
      skipDefaultConversion: true,
    },
  },
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${BACKEND_URL}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
