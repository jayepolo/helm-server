import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Standalone output keeps the image small: the runner stage copies only
  // .next/standalone, .next/static and the migration files.
  output: "standalone",
};

export default nextConfig;
