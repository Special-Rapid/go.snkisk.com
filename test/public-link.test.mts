import assert from "node:assert/strict";
import test from "node:test";
import worker from "../src/index.ts";

const active = {
  slug: "fixture-link", target_url: "https://example.test/destination",
  expires_at: null, unlock_at: null, scheduled_target_url: null,
  passphrase_hash: null, max_open_count: null, preview_mode: "none",
};
const retry = /<a [^>]*href=""[^>]*>もう一度試す<\/a>/;

function fixture(host: string, execute: (sql: string) => unknown) {
  const DB = {
    prepare(sql: string) {
      return { bind: () => ({ first: async () => execute(sql) }) };
    },
  } as unknown as D1Database;
  return () => worker.fetch(new Request(`https://${host}/fixture-link?ref=test`), { DB });
}

for (const host of ["go.snkisk.com", "sinkaisoku.com"]) {
  for (const failedRead of [1, 2]) {
    test(`${host} lookup ${failedRead} fails before any write and recovers on request`, async (t) => {
      const log = t.mock.method(console, "error", () => {});
      const queries: string[] = [];
      const open = fixture(host, sql => {
        queries.push(sql);
        if (queries.length < failedRead) return null;
        if (queries.length === failedRead) throw new Error("synthetic storage outage");
        return active;
      });
      const failure = await open();
      assert.equal(failure.status, 500);
      assert.equal(failure.headers.get("cache-control"), "no-store");
      assert.equal(failure.headers.get("location"), null);
      const html = await failure.text();
      assert.match(html, retry);
      assert.doesNotMatch(html, /synthetic storage outage/);
      assert.deepEqual(log.mock.calls.map(call => call.arguments), [["Public link lookup failed"]]);
      assert.equal(queries.length, failedRead);
      const recovered = await open();
      assert.equal(recovered.status, 302);
      assert.equal(recovered.headers.get("location"), active.target_url);
      assert.equal(queries.length, failedRead + 1);
      for (const sql of queries) assert.match(sql, /^SELECT /);
    });
  }

  test(`${host} expired and unknown links have no retry action`, async () => {
    for (const row of [null, { ...active, expires_at: "2000-01-01T00:00:00Z" }]) {
      const response = await fixture(host, () => row)();
      assert.equal(response.status, row ? 200 : 404);
      assert.equal(response.headers.get("location"), null);
      const body = await response.text();
      assert.match(body, row ? /<h1>このリンクは利用できません<\/h1>/ : /この短縮URLは存在しません。/);
      assert.doesNotMatch(body, retry);
    }
  });

  test(`${host} counter write failure stays outside lookup recovery`, async () => {
    let writes = 0;
    const open = fixture(host, sql => {
      if (sql.startsWith("SELECT ")) return { ...active, max_open_count: 2, open_count: 0 };
      assert.match(sql, /^UPDATE links /);
      writes++;
      throw new Error("unknown write outcome");
    });
    await assert.rejects(open(), /unknown write outcome/);
    assert.equal(writes, 1);
  });
}
