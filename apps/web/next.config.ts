import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // The site is exported as static files into `out/`. `server/main.ts` serves them and the live rate.
  output: "export",
  // The kit is used from source: the real-money tab runs the same buyer a developer would.
  transpilePackages: ["@confam/sdk"],
  // The app lives in a pnpm workspace; trace files from the repository root.
  outputFileTracingRoot: fileURLToPath(new URL("../..", import.meta.url)),
};

export default config;
