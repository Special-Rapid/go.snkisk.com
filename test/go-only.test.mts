import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture, target } from "../qa/runtime.mts";

test("domain policy applies at issuance and stays fixed for links and entries", async t => {
  const { request, create, db, close } = await fixture();
  t.after(close);
  const go = "https://go.snkisk.com";
  const policy = "/admin/issuance";
  const toggle = (revision:string, go_only:string) => new URLSearchParams({revision,go_only});
  assert.equal((await create("before",{entry_slug:"early",entry_label:"test"})).status,200);
  assert.equal((await create("initial",{entry_slug:"untouched",entry_label:"old"})).status,200);
  assert.ok([401,403].includes((await request(policy,"anonymous",toggle("0","1"))).status));
  assert.equal((await request(policy,"owner",toggle("0","2"))).status,400);
  const results = await Promise.all([1,2].map(async () =>
    (await request(policy,"owner",toggle("0","1"))).headers.get("location")));
  assert.deepEqual(results.sort(),["/admin/?domain=saved","/admin/?domain=stale"]);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM admin_audit_events WHERE action='issuance.domain'").first("n"),1);
  assert.equal((await request("/")).headers.get("location"),go+"/");
  for (const options of [{word_slug_enabled:"1"},{word_slug_enabled:"0"}]) {
    const result = await create("",options);
    assert.equal(result.status,200);
    assert.doesNotMatch(await result.text(),/https:\/\/sinkaisoku\.com\//);
  }
  assert.equal((await create("lockedcase",{passphrase:"fixture words"})).status,200);
  assert.equal((await request("/unlock/lockedcase","anonymous",new URLSearchParams({passphrase:"fixture words"}))).status,404);
  const beforeKey = await db.prepare("SELECT manage_key FROM links WHERE slug='before'").first("manage_key");
  const add = await request("/manage/before/entries/create","anonymous",
    new URLSearchParams({key:String(beforeKey),entry_slug:"later",entry_label:"test"}));
  assert.equal(add.status,200);
  const initialKey = await db.prepare("SELECT manage_key FROM links WHERE slug='initial'").first("manage_key");
  const changed = await request("/manage/initial","anonymous",
    new URLSearchParams({key:String(initialKey),slug:"改名",target_url:target}));
  assert.equal(changed.status,303);
  const location = new URL(go+"/manage/改名?key="+initialKey).href;
  assert.equal(changed.headers.get("location"),location);
  assert.equal((await request(location)).status,200);
  const edited = await request(go+"/manage/改名","anonymous",
    new URLSearchParams({key:String(initialKey),slug:"改名",target_url:target+"/edited"}));
  assert.equal(edited.status,200);
  assert.equal((await request(go+"/改名")).headers.get("location"),target+"/edited");
  const created = await create("during",{entry_slug:"child",entry_label:"test"});
  assert.equal(created.status,200);
  assert.match(await created.text(),/https:\/\/go\.snkisk\.com\/during/);
  const key = await db.prepare("SELECT manage_key FROM links WHERE slug='during'").first("manage_key");
  const admin = await request("/admin/links/during","owner");
  assert.match(await admin.text(),/https:\/\/go\.snkisk\.com\/during/);
  await assert.rejects(db.prepare("UPDATE links SET go_only=0 WHERE slug='during'").run());
  for (const enabled of [true,false]) {
    if (!enabled) {
      assert.equal((await request(policy,"owner",toggle("1","0"))).status,303);
      assert.equal((await create("after")).status,200);
      assert.equal((await request("/after")).status,302);
    }
    assert.equal((await request("/before")).status,302);
    for (const path of ["/during","/child","/later","/改名"]) {
      assert.equal((await request(path)).status,404);
      assert.equal((await request(go+path)).status,302);
    }
    assert.equal((await request("/early")).status,302);
    assert.equal((await request("/untouched")).status,302);
    const oldPage = await request("/manage/before?key="+beforeKey);
    assert.match(await oldPage.text(),/https:\/\/go\.snkisk\.com\/later/);
    const manage = "/manage/during?key="+key;
    assert.equal((await request(manage)).status,404);
    assert.equal((await request(go+manage)).status,200);
    assert.equal((await request("/delete/during","anonymous",new URLSearchParams({key:String(key)}))).status,403);
  }
});
