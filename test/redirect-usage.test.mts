import assert from "node:assert/strict";
import { test } from "node:test";
import worker from "../src/index.ts";
import { scheduleRedirect } from "../src/redirect-usage.ts";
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
    const state = () => db.prepare("SELECT slug, redirect_total FROM links ORDER BY slug").all();
    for (const url of ["/new", "/friend", "https://go.snkisk.com/new", "/old", "/snkisk-status-check"]) {
      assert.equal((await request(url)).status, 302);
    }
    assert.equal((await request("/missing")).status, 404);
    assert.deepEqual((await state()).results, [
      { slug: "new", redirect_total: 3 },
      { slug: "old", redirect_total: null },
      { slug: "snkisk-status-check", redirect_total: null },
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

test("failed analytics do not block redirects or restore consumed quota", async () => {
  const { db, request, create, close } = await fixture();
  try {
    const fallback = "https://destination.invalid/next";
    assert.equal((await create("burst", { max_open_count: "2", limit_reached_target_enabled: "1", limit_reached_target_url: fallback })).status, 200);
    const state = () => db.prepare("SELECT open_count,redirect_total FROM links WHERE slug='burst'").first();
    await db.prepare("CREATE TRIGGER fail_daily BEFORE INSERT ON redirect_days BEGIN SELECT RAISE(ABORT, 'unavailable'); END").run();
    const background: Promise<unknown>[] = [];
    const response = await worker.fetch(new Request("https://sinkaisoku.com/burst"), { DB: db }, {
      waitUntil(task) { background.push(task); },
    });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get("location"), target);
    assert.equal(background.length, 1);
    await Promise.all(background);
    assert.equal(await db.prepare("SELECT count(*) AS n FROM redirect_days").first("n"), 0);
    assert.deepEqual(await state(), { open_count: 1, redirect_total: 0 });
    await db.prepare("DROP TRIGGER fail_daily").run();
    const results = await Promise.all(Array.from({length: 6}, async () => (await request("/burst")).headers.get("location")));
    assert.equal(results.filter(url => url === target).length, 1);
    assert.equal(results.filter(url => url === fallback).length, 5);
    for (let i = 0; i < 100 && (await state())?.['redirect_total'] !== 6; i++) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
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
    assert.equal(db.prepare("SELECT count(*) AS n FROM links WHERE redirect_total IS NULL").get()?.['n'], 2);
    assert.equal(db.prepare("SELECT open_count FROM links WHERE id=1").get()?.['open_count'], 4);
    db.exec("DELETE FROM redirect_days WHERE day < date('now','+9 hours','-29 days')");
    assert.equal(db.prepare("SELECT count(*) AS n FROM redirect_days").get()?.['n'], 1);
  } finally {
    db.close();
  }
});

test("limits pending work and attributes delayed writes to the admission day", async () => {
  const { db, create, close } = await fixture();
  try {
    await create("bounded");
    const id = await db.prepare("SELECT id FROM links WHERE slug='bounded'").first<number>("id");
    assert.ok(id);
    const pending: Promise<unknown>[] = [];
    const ctx = { waitUntil(task: Promise<unknown>) { pending.push(task); } };
    for (let i = 0; i < 10; i++) scheduleRedirect(ctx, db, id, "go.snkisk.com", "2026-12-30");
    assert.equal(pending.length, 8);
    await Promise.all(pending);
    scheduleRedirect(ctx, db, id, "sinkaisoku.com", "2026-12-31");
    await Promise.all(pending);
    assert.deepEqual((await db.prepare("SELECT * FROM redirect_days ORDER BY day").all()).results, [
      { day: "2026-12-30", go_count: 8, sink_count: 0 },
      { day: "2026-12-31", go_count: 0, sink_count: 1 },
    ]);
    assert.equal(await db.prepare("SELECT redirect_total FROM links WHERE id=?").bind(id).first("redirect_total"), 9);
  } finally { await close(); }
});
