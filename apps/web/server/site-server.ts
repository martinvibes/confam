import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { join } from "node:path";
import { promisify } from "node:util";
import { brotliCompress, gzip } from "node:zlib";
import { cacheControlFor, candidates, compressible, typeOf } from "./site-files";

export interface SiteServerOptions {
  /** The folder `next build` exported the site into. */
  root: string;
  /** Reads the rates. The answer is served as JSON at `/api/rate`. */
  rate: () => Promise<unknown>;
}

type Encoding = "br" | "gzip";

interface Asset {
  file: string;
  body: Buffer;
  etag: string;
  /** The body in each encoding a browser has asked for so far. */
  encoded: Map<Encoding, Promise<Buffer>>;
}

const COMPRESS: Record<Encoding, (body: Buffer) => Promise<Buffer>> = {
  br: promisify(brotliCompress),
  gzip: promisify(gzip),
};
/** Below this a response fits in one packet either way. */
const WORTH_COMPRESSING = 1024;
const ALWAYS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-frame-options": "DENY",
};

function encodingFor(request: IncomingMessage): Encoding | undefined {
  const accepts = String(request.headers["accept-encoding"] ?? "");
  if (/\bbr\b/.test(accepts)) return "br";
  if (/\bgzip\b/.test(accepts)) return "gzip";
  return undefined;
}

/**
 * The whole production server: a folder of static files and one live answer, the rate. The site is
 * small, so each file is read once and kept in memory with its compressed forms.
 */
export function createSiteServer({ root, rate }: SiteServerOptions): Server {
  const assets = new Map<string, Asset>();

  /** Only files that exist are remembered, so requests for made-up paths cannot grow the map. */
  async function load(file: string): Promise<Asset | undefined> {
    const known = assets.get(file);
    if (known) return known;
    try {
      const body = await readFile(join(root, file));
      const etag = `W/"${createHash("sha1").update(body).digest("base64url").slice(0, 20)}"`;
      const asset: Asset = { file, body, etag, encoded: new Map() };
      assets.set(file, asset);
      return asset;
    } catch {
      return undefined;
    }
  }

  async function sendAsset(request: IncomingMessage, response: ServerResponse, status: number, asset: Asset) {
    const headers: Record<string, string | number> = {
      ...ALWAYS,
      "content-type": typeOf(asset.file),
      "cache-control": status === 200 ? cacheControlFor(asset.file) : "no-cache",
      etag: asset.etag,
      vary: "accept-encoding",
    };
    if (status === 200 && request.headers["if-none-match"] === asset.etag) {
      response.writeHead(304, headers).end();
      return;
    }

    let body = asset.body;
    const encoding = encodingFor(request);
    if (encoding && compressible(asset.file) && body.length >= WORTH_COMPRESSING) {
      let encoded = asset.encoded.get(encoding);
      if (!encoded) {
        encoded = COMPRESS[encoding](asset.body);
        asset.encoded.set(encoding, encoded);
      }
      body = await encoded;
      headers["content-encoding"] = encoding;
    }
    headers["content-length"] = body.length;
    response.writeHead(status, headers).end(request.method === "HEAD" ? undefined : body);
  }

  async function answer(request: IncomingMessage, response: ServerResponse) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405, { ...ALWAYS, allow: "GET, HEAD" }).end();
      return;
    }
    // Taken as written, not parsed as a URL: a parser would quietly resolve ".." before it is checked.
    const pathname = (request.url ?? "/").split("?")[0] ?? "/";

    if (pathname === "/api/rate") {
      const body = JSON.stringify(await rate());
      response
        .writeHead(200, {
          ...ALWAYS,
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
        })
        .end(request.method === "HEAD" ? undefined : body);
      return;
    }

    for (const file of candidates(pathname)) {
      const asset = await load(file);
      if (asset) return sendAsset(request, response, 200, asset);
    }
    const notFound = await load("404.html");
    if (notFound) return sendAsset(request, response, 404, notFound);
    response.writeHead(404, { ...ALWAYS, "content-type": "text/plain; charset=utf-8" }).end("Not found");
  }

  return createServer((request, response) => {
    answer(request, response).catch((error) => {
      process.stderr.write(`${request.method} ${request.url} failed: ${error}\n`);
      if (!response.headersSent) response.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
      response.end("Something went wrong on our side.");
    });
  });
}
