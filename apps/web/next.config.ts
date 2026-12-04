import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // The app lives in a pnpm workspace; trace files from the repository root.
  outputFileTracingRoot: fileURLToPath(new URL("../..", import.meta.url)),
};

export default config;
