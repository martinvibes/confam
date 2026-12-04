import { extname } from "node:path";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json",
  ".ico": "image/x-icon",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};

/**
 * The files that could answer a request path, in the order to try them, relative to the site folder.
 * Empty when the path is one this server never serves: anything that climbs out of the folder, hidden
 * files other than those in `.well-known`, and paths that do not decode.
 */
export function candidates(pathname: string): string[] {
  let path: string;
  try {
    path = decodeURIComponent(pathname);
  } catch {
    return [];
  }
  if (path.includes("\0") || path.includes("\\")) return [];

  const parts = path.split("/").filter(Boolean);
  // One rule covers "..", "." and dotfiles such as ".env". The exception is the folder standards
  // publish under, and only as the first step of the path.
  const hidden = (part: string, index: number) =>
    part.startsWith(".") && !(index === 0 && part === ".well-known");
  if (parts.some(hidden)) return [];
  if (parts.length === 0) return ["index.html"];

  const file = parts.join("/");
  return extname(file) ? [file] : [`${file}.html`, `${file}/index.html`];
}

export const typeOf = (file: string) => TYPES[extname(file)] ?? "application/octet-stream";

/** Text shrinks well. Images and fonts are compressed already. */
export const compressible = (file: string) =>
  /^(text\/|application\/(json|xml|manifest)|image\/svg)/.test(typeOf(file));

/**
 * Next puts a fingerprint in the name of every file under `_next/static`, so a browser may keep those
 * for good. A page has to be checked each time, or a new deploy would not show.
 */
export function cacheControlFor(file: string): string {
  if (file.startsWith("_next/static/")) return "public, max-age=31536000, immutable";
  return extname(file) === ".html" ? "no-cache" : "public, max-age=3600";
}
