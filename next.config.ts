import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Embedded Postgres loads its own .wasm from disk, so it must not be bundled.
  serverExternalPackages: ["@electric-sql/pglite"],
  outputFileTracingIncludes: { "/**": ["./drizzle/**/*", "./node_modules/@electric-sql/pglite/dist/*"] },
  // Bottom-left is where the sidebar shows the "Mock data" badge.
  devIndicators: { position: "top-right" },
  // The Slack approval link opens the dashboard on the owner's phone over the local network.
  allowedDevOrigins: ["192.168.*.*", "10.*.*.*", "172.*.*.*"],
};

export default nextConfig;
