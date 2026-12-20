import assert from "node:assert/strict";
import { test } from "node:test";
import { fixture, target } from "../qa/runtime.mts";

const alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

test("automatic paths use the last available character exactly once under contention", async () => {
  const { db, request, create, close } = await fixture();
  try {
    assert.equal((await create("a")).status, 200);
    await db.prepare("UPDATE links SET slug='b' WHERE slug='a'").run();
    await db.prepare("DELETE FROM links WHERE slug='b'").run();
    await db.prepare("INSERT INTO issued_slugs(slug) SELECT value FROM json_each(?)")
      .bind(JSON.stringify([...alphabet].filter(c => !["a", "b", "A"].includes(c)))).run();
    const responses = await Promise.all([create(""), create("")]);
    assert.deepEqual(responses.map(r => r.status), [200, 200]);
    const rows = await db.prepare("SELECT slug FROM links ORDER BY length(slug)").all<{slug:string}>();
    const paths = rows.results.map(r => r.slug);
    assert.equal(paths.length, 2);
    assert.equal(paths[0], "A");
    assert.match(paths[1] ?? "", /^[a-zA-Z0-9]{2}$/);
    for (const path of paths) {
      const response = await request("/" + path);
      assert.equal(response.status, 302);
      assert.equal(response.headers.get("location"), target);
    }
    assert.equal((await create("a")).status, 400);
    assert.equal((await create("b")).status, 400);
    assert.equal((await create("manual-path")).status, 200);
  } finally {
    await close();
  }
});

test("the pending audience takes the last single and the parent takes the last pair", async () => {
  const { db, create, close } = await fixture();
  try {
    await db.prepare(`
      WITH chars AS (SELECT value AS c FROM json_each(?))
      INSERT INTO issued_slugs(slug)
      SELECT c FROM chars WHERE c != 'x'
      UNION ALL SELECT a.c || b.c FROM chars a, chars b WHERE a.c || b.c != 'Z9'
    `).bind(JSON.stringify([...alphabet])).run();
    assert.equal((await create("", { entry_slug: "x", entry_label: "Team" })).status, 200);
    assert.equal(await db.prepare("SELECT slug FROM audience_entries").first("slug"), "x");
    assert.equal(await db.prepare("SELECT slug FROM links").first("slug"), "Z9");
    assert.equal((await create("")).status, 200);
    assert.equal(await db.prepare("SELECT max(length(slug)) AS size FROM links").first("size"), 3);
    assert.equal((await create("Api")).status, 400);
    assert.equal((await create("", { word_slug_enabled: "1" })).status, 200);
    assert.equal(await db.prepare("SELECT count(*) AS n FROM audience_entries").first("n"), 4);
  } finally {
    await close();
  }
});
