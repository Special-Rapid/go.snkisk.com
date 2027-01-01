import { fixture } from "../qa/runtime.mts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import files from "../src/status/distribution.json" with { type: "json" };
import worker from "../src/index.ts";

for (const host of ["go.snkisk.com", "sinkaisoku.com"]) {
  test(host + ": status link is fixed and confined to the public form", async t => {
    const runtime = host === "sinkaisoku.com" ? await fixture() : null;
    t.after(async () => runtime?.close());
    const env = { get DB() { if (!runtime) throw new Error("No database expected"); return runtime.db; } };
    const home = await worker.fetch(new Request(`https://${host}/?url=https://example.org/private`), env);
    const text = await home.text();
    assert.equal(home.status, 200);
    assert.equal(text.includes("<snkisk-status "),host === "go.snkisk.com");
    const connect = home.headers.get("Content-Security-Policy")?.split(";")
      .map(part => part.trim().split(/\s+/)).find(parts => parts[0] === "connect-src");
    assert.deepEqual(connect, host === "go.snkisk.com"
      ? ["connect-src", "'self'", "https://status.snkisk.com/widget/v1.json", "https://status.snkisk.com/widget/events"]
      : undefined);
    const links = Array.from(text.matchAll(/<a [^>]*data-service-guide="status"[^>]*>/g), m => m[0]);
    assert.deepEqual(links, ['<a href="https://status.snkisk.com/" target="_blank" rel="noopener noreferrer" data-service-guide="status">']);
    const docs = await worker.fetch(new Request(`https://docs.${host}/query`), env);
    assert.equal(docs.status, 200);
    assert.doesNotMatch(await docs.text(), /<a [^>]*data-service-guide="status"/);
  });
}


test("status distribution matches pinned files without using the database", async () => {
  const env = { get DB(): D1Database { throw new Error("No database expected"); } };
  for (const [file, digest] of Object.entries({
    "widget-1.0.0.css": "abe889b5bb29eb5c16e9c4ecfdd7c59199143f575aab6f4949731dd1854506ed",
    "widget-1.0.0.js": "12b2c105c6ba4e24a2263d24a14049a69ffd8857ed036153e0e299e0e570d3e0",
    "widget-1.1.0.js": "e10b8c33d9a2c9a9c253d143c682df4a79ef42ad83afe7e604e1d4a74cda46e8"
})) {
    const url = "https://go.snkisk.com/assets/status/" + file;
    const res = await worker.fetch(new Request(url),env);
    assert.equal(res.status,200);
    if (file !== "widget-1.0.0.js" && file !== "widget-1.1.0.js" && file !== "widget-1.0.0.css") {
      assert.fail("Unexpected status asset");
    }
    assert.equal(createHash("sha256").update(files[file]).digest("hex"),digest);
    assert.equal(await res.text(),files[file]);
    assert.equal(await (await worker.fetch(new Request(url,{method:"HEAD"}),env)).text(),"");
  }
});
