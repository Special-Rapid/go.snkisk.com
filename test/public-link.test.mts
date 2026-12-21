import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import worker from "../src/index.ts";

const destination = "https://example.test/destination";
const retry = /<a [^>]*href=""[^>]*>もう一度試す<\/a>/;

async function fixture(t: TestContext, host: string) {
  const runtime = new Miniflare(convertV4MiniflareOptions({
    modules: true, script: "export default {fetch(){return new Response(null)}}",
    d1Databases: ["DB"], compatibilityDate: "2026-06-12",
    outboundService: () => { throw new Error("No network expected"); },
  }));
  t.after(() => runtime.dispose());
  const db = await runtime.getD1Database("DB");
  const schema = readFileSync("schema.sql", "utf8").trim().split(/\n(?=CREATE |INSERT OR IGNORE )/);
  for (const statement of schema) await db.prepare(statement).run();
  const insert = () => db.prepare(
    "INSERT INTO links(slug,target_url,manage_key,max_open_count) VALUES('fixture-link',?,'fixture',2)"
  ).bind(destination).run();
  const count = () => db.prepare("SELECT open_count FROM links").first("open_count");
  function open(failAt = 0) {
    let accesses = 0;
    return worker.fetch(new Request(`https://${host}/fixture-link?ref=test`), {
      get DB() {
        if (++accesses === failAt) throw new Error("synthetic storage outage");
        return db;
      },
    });
  }
  return { db, insert, count, open };
}

for (const host of ["go.snkisk.com", "sinkaisoku.com"]) {
  for (const failedRead of [1, 2]) {
    test(`${host} lookup ${failedRead} fails before any write and recovers on request`, async (t) => {
      const { insert, count, open } = await fixture(t, host);
      // A miss on the direct link triggers the second (audience) lookup.
      if (failedRead === 1) await insert();
      const log = t.mock.method(console, "error", () => {});
      const failure = await open(failedRead);
      assert.equal(failure.status, 500);
      assert.equal(failure.headers.get("cache-control"), "no-store");
      assert.equal(failure.headers.get("location"), null);
      const html = await failure.text();
      assert.match(html, retry);
      assert.doesNotMatch(html, /synthetic storage outage/);
      assert.deepEqual(log.mock.calls.map(call => call.arguments), [["Public link lookup failed"]]);
      if (failedRead === 2) await insert();
      assert.equal(await count(), 0);
      const recovered = await open();
      assert.equal(recovered.status, 302);
      assert.equal(recovered.headers.get("location"), destination);
      assert.equal(await count(), 1);
    });
  }

  test(`${host} expired and unknown links have no retry action`, async (t) => {
    const { db, insert, open } = await fixture(t, host);
    const missing = await open();
    assert.equal(missing.status, 404);
    assert.equal(missing.headers.get("location"), null);
    const body = await missing.text();
    assert.match(body, /この短縮URLは存在しません。/);
    assert.doesNotMatch(body, retry);
    await insert();
    await db.prepare("UPDATE links SET expires_at='2000-01-01T00:00:00Z'").run();
    const expired = await open();
    assert.equal(expired.status, 200);
    assert.equal(expired.headers.get("location"), null);
    const ended = await expired.text();
    assert.match(ended, /<h1>このリンクは利用できません<\/h1>/);
    assert.doesNotMatch(ended, retry);
  });

  test(`${host} counter write failure stays outside lookup recovery`, async (t) => {
    const { insert, count, open } = await fixture(t, host);
    await insert();
    await assert.rejects(open(2), /synthetic storage outage/);
    assert.equal(await count(), 0);
  });
}
