import assert from "node:assert/strict";
import { test } from "node:test";
import { fixture, target } from "../qa/runtime.mts";

test("issuer totals and daily domain totals count only external redirects", async () => {
  const { db, request, create, close } = await fixture();
  try {
    const admin = async () => (await request("/admin/", "owner")).text();
    assert.match(await admin(), /この期間に記録された転送はありません/);
    assert.equal((await create("new", { entry_slug: "friend", entry_label: "Family" })).status, 200);
    for (const slug of ["old", "snkisk-status-check"]) {
      await db.prepare("INSERT INTO links(slug, target_url, manage_key) VALUES (?, ?, 'test')")
        .bind(slug, target).run();
    }
    const state = () => db.prepare("SELECT slug, redirect_total, redirect_host FROM links ORDER BY slug").all();
    for (const url of ["/new", "/friend", "https://go.snkisk.com/new", "/old", "/snkisk-status-check"]) {
      assert.equal((await request(url)).status, 302);
    }
    assert.equal((await request("/missing")).status, 404);
    assert.deepEqual((await state()).results, [
      { slug: "new", redirect_total: 3, redirect_host: null },
      { slug: "old", redirect_total: null, redirect_host: null },
      { slug: "snkisk-status-check", redirect_total: null, redirect_host: null },
    ]);
    const totals = await admin();
    assert.match(totals, /1 \(25\.0%\)/);
    assert.match(totals, /3 \(75\.0%\)/);
    assert.equal((await request("/admin/", "other")).status, 403);
    const key = await db.prepare("SELECT manage_key FROM links WHERE slug='new'").first<string>("manage_key");
    assert.ok(key);
    assert.match(await (await request("/manage/new?key=" + key)).text(), /転送成功回数（累計）<\/span> <strong>3/);
    assert.doesNotMatch(await (await request("/manage/new?key=wrong")).text(), /<span>転送成功回数（累計）/);
    assert.doesNotMatch(await (await request("/manage/old?key=test")).text(), /<span>転送成功回数（累計）/);
  } finally {
    await close();
  }
});

test("quota and usage stay atomic when redirects race or daily counts fail", async () => {
  const { db, request, create, close } = await fixture();
  try {
    const fallback = "https://destination.invalid/next";
    assert.equal((await create("burst", { max_open_count: "2", limit_reached_target_enabled: "1", limit_reached_target_url: fallback })).status, 200);
    const state = () => db.prepare("SELECT open_count,redirect_total FROM links WHERE slug='burst'").first();
    await db.prepare("CREATE TRIGGER fail_daily BEFORE INSERT ON redirect_days BEGIN SELECT RAISE(ABORT, 'unavailable'); END").run();
    assert.equal((await request("/burst")).status, 500);
    assert.deepEqual(await state(), { open_count: 0, redirect_total: 0 });
    await db.prepare("DROP TRIGGER fail_daily").run();
    const results = await Promise.all(Array.from({length: 6}, async () => (await request("/burst")).headers.get("location")));
    assert.equal(results.filter(url => url === target).length, 2);
    assert.equal(results.filter(url => url === fallback).length, 4);
    assert.deepEqual(await state(), { open_count: 2, redirect_total: 6 });
    assert.equal(await db.prepare("SELECT sum(sink_count) AS n FROM redirect_days").first("n"), 6);
  } finally {
    await close();
  }
});

test("migration preserves old links, excludes prior paths and expires days by JST", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const { readFileSync } = await import("node:fs");
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("CREATE TABLE links(id INTEGER PRIMARY KEY, slug TEXT, open_count INTEGER)");
    db.exec("INSERT INTO links VALUES (1, 'previous', 4)");
    db.exec(readFileSync("migrations/0010_redirect_usage.sql", "utf8"));
    db.exec("INSERT INTO links(id,slug,open_count) VALUES(2,'old-worker',0)");
    db.exec("INSERT INTO redirect_days(day) VALUES(date('now','+9 hours','-30 days')), (date('now','+9 hours','-29 days'))");
    db.exec("UPDATE links SET redirect_host='go.snkisk.com',redirect_total=redirect_total+1 WHERE id=1");
    assert.equal(db.prepare("SELECT count(*) AS n FROM links WHERE redirect_total IS NULL AND redirect_host IS NULL").get()?.['n'], 2);
    assert.equal(db.prepare("SELECT open_count FROM links WHERE id=1").get()?.['open_count'], 4);
    assert.equal(db.prepare("SELECT count(*) AS n FROM redirect_days").get()?.['n'], 2);
    assert.equal(db.prepare("SELECT go_count FROM redirect_days WHERE day=date('now','+9 hours')").get()?.['go_count'], 1);
  } finally {
    db.close();
  }
});
