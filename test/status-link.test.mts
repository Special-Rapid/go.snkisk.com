import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.ts";

for (const host of ["go.snkisk.com", "sinkaisoku.com"]) {
  test(host + ": status link is fixed and confined to the public form", async () => {
    const env = { get DB(): D1Database { throw new Error("No database expected"); } };
    const home = await worker.fetch(new Request(`https://${host}/?url=https://example.org/private`), env);
    const text = await home.text();
    assert.equal(home.status, 200);
    assert.equal(text.split('href="https://status.snkisk.com/"').length, 2);
    assert.ok(text.includes('href="https://status.snkisk.com/" target="_blank" rel="noopener noreferrer"'));
    const docs = await worker.fetch(new Request(`https://docs.${host}/query`), env);
    assert.equal(docs.status, 200);
    assert.ok(!(await docs.text()).includes("https://status.snkisk.com/"));
  });
}
