import { test } from "node:test";
import assert from "node:assert/strict";
import { galleryImage } from "../src/gallery.ts";

test("only pinned gallery paths fetch a public image and altered bytes fail closed", async t => {
  const url = "https://go.snkisk.com/portfolio/1.1.0/617c589a678d1b7a2c3c29b66200c063922dfd97d17779b683d58b44e2484843.jpeg";
  const upstream = t.mock.method(globalThis, "fetch", async () =>
    new Response(new Uint8Array(86744), { headers: { "Content-Type": "image/jpeg", "Content-Length": "86744" } }));
  assert.equal(await galleryImage(new Request(url + ".bak")), null);
  assert.equal(await galleryImage(new Request(url.replace("https://go.snkisk.com", "https://example.org"))), null);
  assert.equal(await galleryImage(new Request(url, { method: "POST" })), null);
  assert.equal(upstream.mock.callCount(), 0);
  const response = await galleryImage(new Request(url + "?test=1"));
  assert.equal(response?.status, 502);
  assert.equal(response?.headers.get("cache-control"), "no-store");
  assert.equal(upstream.mock.callCount(), 1);
  assert.equal(upstream.mock.calls[0]?.arguments[0], "https://images.snkisk.com/snkisk.com/images/617c589a678d1b7a2c3c29b66200c063922dfd97d17779b683d58b44e2484843.jpg");
});

test("rejects redirects and cancels an oversized decoded image", async t => {
  const request = new Request("https://go.snkisk.com/portfolio/1.1.0/617c589a678d1b7a2c3c29b66200c063922dfd97d17779b683d58b44e2484843.jpeg");
  let cancelled = false;
  const upstream = t.mock.method(globalThis, "fetch", async () =>
    new Response(null, { status: 302, headers: { Location: "https://example.org/" } }));
  assert.equal((await galleryImage(request))?.status, 502);
  assert.equal(upstream.mock.calls[0]?.arguments[1]?.redirect, "manual");
  upstream.mock.mockImplementation(async () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(86744));
      controller.enqueue(new Uint8Array(1));
    },
    cancel() { cancelled = true; },
  }), { headers: { "Content-Type": "image/jpeg", "Content-Length": "86744" } }));
  assert.equal((await galleryImage(request))?.status, 502);
  assert.equal(cancelled, true);
});
