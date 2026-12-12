import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";

for (const host of ["go.snkisk.com", "sinkaisoku.com"]) {
  test(host + ": status link is fixed and confined to the public form", async () => {
    const env = { get DB(): D1Database { throw new Error("No database expected"); } };
    const home = await worker.fetch(new Request(`https://${host}/?url=https://example.org/private`), env);
    const text = await home.text();
    assert.equal(home.status, 200);
    const links = Array.from(text.matchAll(/<a [^>]*data-service-guide="status"[^>]*>/g), m => m[0]);
    assert.deepEqual(links, ['<a href="https://status.snkisk.com/" target="_blank" rel="noopener noreferrer" data-service-guide="status">']);
    const docs = await worker.fetch(new Request(`https://docs.${host}/query`), env);
    assert.equal(docs.status, 200);
    assert.doesNotMatch(await docs.text(), /<a [^>]*data-service-guide="status"/);
  });
}
