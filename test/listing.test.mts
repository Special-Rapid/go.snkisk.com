import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import worker from "../src/index.ts";
import { listingResponse } from "../src/listing.ts";

const version = { id: "745bea47-d08d-4492-8a6d-08513fa62eb2" };
const env = { DEPLOYMENT: version, get DB(): D1Database { throw new Error("Unexpected database access"); } };
const site = "https://go.snkisk.com/";
for (const path of ["service.json", "portfolio/1.0.0/motion.json", "portfolio/1.1.0/motion.json"]) {
  test(path + " matches the Git bytes on the primary host", async () => {
    const bytes = readFileSync(path);
    const response = await worker.fetch(new Request(site + path), env);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Content-Type"), "application/json");
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.deepEqual(new Uint8Array(await response.arrayBuffer()), new Uint8Array(bytes));
    if (path === "service.json") {
      assert.equal(response.headers.get("X-Registry-SHA256"), createHash("sha256").update(bytes).digest("hex"));
      assert.equal(response.headers.get("X-Registry-Version"), version.id);
    }
    const head = await worker.fetch(new Request(site + path, { method: "HEAD" }), env);
    assert.equal(head.status, 200);
    assert.equal(await head.text(), "");
    for (const host of ["docs.go.snkisk.com", "sinkaisoku.com"]) {
      const other = await worker.fetch(new Request("https://" + host + "/" + path), env);
      assert.notEqual(await other.text(), bytes.toString());
    }
  });
}

test("missing metadata fails closed and ordinary slugs remain available", async () => {
  const response = await worker.fetch(new Request(site + "service.json"), { get DB(): D1Database { throw new Error(); } });
  assert.equal(response.status, 503);
  for (const path of ["/portfolio", "/service", "/portfolio/2.0.0/motion.json"]) {
    assert.equal(await listingResponse(path, "GET", env), null);
  }
});
