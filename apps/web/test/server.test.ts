import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cached } from "../server/cached";
import { candidates } from "../server/site-files";
import { createSiteServer } from "../server/site-server";

describe("cached", () => {
  const counter = () => {
    let reads = 0;
    return async () => ++reads;
  };

  it("reads once while the value is fresh", async () => {
    let clock = 0;
    const get = cached(
      counter(),
      () => 1_000,
      () => clock,
    );
    expect(await get()).toBe(1);
    clock = 999;
    expect(await get()).toBe(1);
  });

  it("reads again once the value has aged out", async () => {
    let clock = 0;
    const get = cached(
      counter(),
      () => 1_000,
      () => clock,
    );
    await get();
    clock = 1_000;
    expect(await get()).toBe(2);
  });

  it("shares one read between callers that arrive together", async () => {
    const get = cached(
      counter(),
      () => 1_000,
      () => 0,
    );
    expect(await Promise.all([get(), get(), get()])).toEqual([1, 1, 1]);
  });

  it("lets the value decide how long it is kept", async () => {
    let clock = 0;
    const get = cached(
      counter(),
      (value) => (value === 1 ? 10 : 1_000),
      () => clock,
    );
    await get();
    clock = 10;
    expect(await get()).toBe(2);
    clock = 500;
    expect(await get()).toBe(2);
  });

  it("does not keep a failed read", async () => {
    let calls = 0;
    const get = cached(
      async () => {
        if (++calls === 1) throw new Error("down");
        return "up";
      },
      () => 1_000,
      () => 0,
    );
    await expect(get()).rejects.toThrow("down");
    expect(await get()).toBe("up");
  });
});

describe("candidates", () => {
  it("answers the root with the home page", () => {
    expect(candidates("/")).toEqual(["index.html"]);
  });

  it("answers a file path with that file", () => {
    expect(candidates("/_next/static/chunks/app.js")).toEqual(["_next/static/chunks/app.js"]);
  });

  it("answers a page path with the page's file, with or without a trailing slash", () => {
    expect(candidates("/about")).toEqual(["about.html", "about/index.html"]);
    expect(candidates("/about/")).toEqual(["about.html", "about/index.html"]);
  });

  it("refuses anything that would leave the site folder", () => {
    expect(candidates("/../secret.txt")).toEqual([]);
    expect(candidates("/a/../../secret.txt")).toEqual([]);
    expect(candidates("/%2e%2e/secret.txt")).toEqual([]);
    expect(candidates("/a\\..\\..\\secret.txt")).toEqual([]);
  });

  it("serves .well-known, the one hidden folder that is meant to be public", () => {
    expect(candidates("/.well-known/agent-registration.json")).toEqual([
      ".well-known/agent-registration.json",
    ]);
    expect(candidates("/.well-known/../.env")).toEqual([]);
    expect(candidates("/.well-known/.secret")).toEqual([]);
  });

  it("refuses hidden files, null bytes and broken encoding", () => {
    expect(candidates("/.env")).toEqual([]);
    expect(candidates("/a/.git/config")).toEqual([]);
    expect(candidates("/a%00.html")).toEqual([]);
    expect(candidates("/%E0%A4%A")).toEqual([]);
  });
});

describe("site server", () => {
  let server: Server;
  let origin: string;
  let folder: string;
  const RATE = { cngnPerUsdt: "1450000000", stale: false };

  /** Sends the path exactly as written. `fetch` would tidy ".." away before it left. */
  const raw = (path: string) =>
    new Promise<{ status: number; body: string }>((resolve, reject) => {
      const { port } = server.address() as AddressInfo;
      const outgoing = httpRequest({ host: "127.0.0.1", port, path }, (incoming) => {
        let body = "";
        incoming.on("data", (chunk) => {
          body += chunk;
        });
        incoming.on("end", () => resolve({ status: incoming.statusCode ?? 0, body }));
      });
      outgoing.on("error", reject);
      outgoing.end();
    });

  beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), "confam-site-"));
    const root = join(folder, "out");
    mkdirSync(join(root, "_next/static"), { recursive: true });
    writeFileSync(
      join(root, "index.html"),
      `<!doctype html><title>Home</title>${"<p>money</p>".repeat(200)}`,
    );
    writeFileSync(join(root, "404.html"), "<!doctype html><title>Not found</title>");
    writeFileSync(join(root, "_next/static/app.js"), "console.log('app')");
    writeFileSync(join(folder, "secret.txt"), "outside the site");
    server = createSiteServer({ root, rate: async () => RATE });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    rmSync(folder, { recursive: true, force: true });
  });

  it("serves the home page, compressed, and asks browsers to check back each time", async () => {
    const response = await fetch(`${origin}/`, { headers: { "accept-encoding": "gzip" } });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(response.headers.get("content-encoding")).toBe("gzip");
    expect(response.headers.get("cache-control")).toBe("no-cache");
    expect(await response.text()).toContain("<title>Home</title>");
  });

  it("lets browsers keep the fingerprinted build files for good", async () => {
    const response = await fetch(`${origin}/_next/static/app.js`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
  });

  it("answers 304 when the browser already has the file", async () => {
    const first = await fetch(`${origin}/`);
    const etag = first.headers.get("etag");
    expect(etag).toBeTruthy();
    const second = await fetch(`${origin}/`, { headers: { "if-none-match": etag ?? "" } });
    expect(second.status).toBe(304);
  });

  it("serves the live rate, never cached by the browser", async () => {
    const response = await fetch(`${origin}/api/rate`);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual(RATE);
  });

  it("answers an unknown page with the not-found page", async () => {
    const response = await fetch(`${origin}/nowhere`);
    expect(response.status).toBe(404);
    expect(await response.text()).toContain("Not found");
  });

  it("never serves a file from outside the site folder", async () => {
    const response = await raw("/../secret.txt");
    expect(response.status).toBe(404);
    expect(response.body).not.toContain("outside the site");
  });

  it("answers HEAD without a body and refuses other methods", async () => {
    const head = await fetch(`${origin}/`, { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
    const post = await fetch(`${origin}/`, { method: "POST" });
    expect(post.status).toBe(405);
    expect(post.headers.get("allow")).toBe("GET, HEAD");
  });
});
