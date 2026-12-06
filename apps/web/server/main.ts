/**
 * Starts the production site. `next build` exports it as a folder of static files; this serves that
 * folder and answers `/api/rate`, the one thing that has to be live, because Textile does not let a
 * browser read its prices directly. One small process with no framework fits a host with a low memory
 * limit, where the Next server does not.
 */
import { fileURLToPath } from "node:url";
import { cached } from "@confam/sdk/cached";
import { getRate } from "../src/lib/rate";
import { createSiteServer } from "./site-server";

/** Textile allows 60 previews a minute from one address, and a reading takes one per currency. */
const FRESH_MS = 15_000;
/** A reading that fell back to the last known figures is tried again sooner. */
const RETRY_MS = 3_000;

const root = fileURLToPath(new URL("../out/", import.meta.url));
const port = Number(process.env.PORT ?? 3210);
const rate = cached(getRate, (reading) => (reading.stale ? RETRY_MS : FRESH_MS));

const server = createSiteServer({ root, rate });
server.listen(port, () => process.stdout.write(`Confam is listening on port ${port}\n`));

// A host sends SIGTERM before replacing the process. Finish what is in flight, then go.
process.on("SIGTERM", () => {
  server.close(() => process.exit(0));
  server.closeIdleConnections();
});
