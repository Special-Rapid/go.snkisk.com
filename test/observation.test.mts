import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import worker from "../src/index.ts";
import type { Observation } from "../src/observation.ts";

const name = "X-Snkisk-Audit-Receipt";
const hash = (value:string) => createHash("sha256").update(value).digest("hex");
const url = "https://go.snkisk.com/snkisk-status-check";
const id = "745bea47-d08d-4492-8a6d-08513fa62eb2";

test("one-use response correlation is independent of caller headers and link consumption", async () => {
  const runtime = new Miniflare(convertV4MiniflareOptions({
    modules:true, script:"export default {fetch(){return new Response(null)}}",
    d1Databases:["DB"], compatibilityDate:"2026-06-12",
    outboundService:()=>{throw new Error("No network expected");}
  }));
  try {
    const DB=await runtime.getD1Database("DB");
    const schema=readFileSync("schema.sql","utf8").split(";");
    for(const table of ["links","audience_entries"]) {
      const ddl=schema.find(s=>s.trim().startsWith("CREATE TABLE IF NOT EXISTS "+table+" ("));
      assert.ok(ddl);
      await DB.prepare(ddl).run();
    }
    await DB.prepare("INSERT INTO links(slug,target_url,manage_key) VALUES('snkisk-status-check','https://snkisk.com/','private')").run();
    const events:Observation[]=[];
    const pending:Promise<unknown>[]=[];
    const ctx={waitUntil(p:Promise<unknown>){pending.push(p);}};
    const env={DB, DEPLOYMENT:{id}, OBSERVATIONS:{async observeRedirect(event:Observation){events.push(event);}}};
    const seen=new Set<string>();
    for(const host of ["go","sinkaisoku","go"]) {
      const href=url.replace("go.snkisk.com",host==="go"?"go.snkisk.com":"sinkaisoku.com");
      const response=await worker.fetch(new Request(href,{headers:{[name]:"f".repeat(64),Cookie:"private"}}),env,ctx);
      assert.equal(response.status,302);
      assert.equal(response.headers.get("Location"),"https://snkisk.com/");
      assert.equal(response.headers.get("Cache-Control"),"no-store");
      const nonce=response.headers.get(name);
      assert.ok(nonce && /^[0-9a-f]{64}$/.test(nonce));
      assert.notEqual(nonce,"f".repeat(64));
      assert.ok(!seen.has(nonce));
      seen.add(nonce);
      await Promise.all(pending);
      const event=events.at(-1);
      assert.ok(event);
      assert.ok(Number.isSafeInteger(event.trace.start) && event.trace.start>0 && event.trace.start<=event.at);
      assert.deepEqual(event,{trace:{v:1,start:event.trace.start,
        steps:["validate","read","active","unlocked","public","unlimited","redirect"]},request:hash("request-v1:"+nonce).slice(0,32),resource:hash(href),
        measurement:hash("measurement-v1:"+nonce+":"+hash(href)).slice(0,32),target:host,deployment:id,
        at:event.at,method:"GET",status:302});
    }
    for(const href of [url+"?x=1",url.replace("go.","other."),url.replace("https:","http:"),url.replace("status","%73tatus")])
      assert.equal((await worker.fetch(new Request(href),env,ctx)).headers.has(name),false);
    assert.equal((await worker.fetch(new Request(url),{DB},ctx)).headers.has(name),false);
    const offline={...env,OBSERVATIONS:{async observeRedirect(){throw new Error("offline");}}};
    assert.equal((await worker.fetch(new Request(url),offline,ctx)).status,302);
    await Promise.all(pending);
    assert.equal(events.length,3);
    const count=()=>DB.prepare("SELECT open_count FROM links").first("open_count");
    assert.equal(await count(),0);
    await DB.prepare("UPDATE links SET max_open_count=2").run();
    const limited=await worker.fetch(new Request(url),env,ctx);
    assert.equal(limited.status,302);
    assert.equal(limited.headers.has(name),false);
    assert.equal(await count(),1);
  } finally { await runtime.dispose(); }
});
