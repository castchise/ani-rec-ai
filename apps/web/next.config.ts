import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  reactCompiler: true,
  images: {
    remotePatterns: [
      new URL("https://myanimelist.net/images/**"),
      new URL("https://cdn.simpleicons.org/**"),
    ],
  },
};

export default nextConfig;
