import assert from "node:assert/strict";
import { now, origin, target, type Fixture } from "./runtime.mts";

const iso = (ms: number) => new Date(now + ms).toISOString();
function endText(html: string) {
  const lead = html.match(/<p class="lead" data-no-i18n>(.*?)<\/p>/u)?.[1];
  assert.ok(lead);
  return lead.replaceAll("<span data-no-i18n>", "").replaceAll("</span>", "");
}
const alternate = "https://destination.invalid/next";

export async function checkLinks({ db, request, create }: Fixture) {
  for (const path of ["/admin/links", "/api/admin/links", "/admin/new"]) {
    for (const role of ["anonymous", "other"] as const) {
      assert.equal((await request(path, role)).status, 403);
    }
    assert.equal((await request(path, "owner")).status, 200);
  }
  const rejected = await create("rejected", {
    "cf-turnstile-response": "invalid",
  });
  assert.equal(rejected.status, 400);
  assert.equal(
    await db.prepare("SELECT COUNT(*) FROM links").first("COUNT(*)"),
    0,
  );
  for (const invalid of ["0", "-1", "1.5", "1e3", "1000001"]) {
    assert.equal(
      (await create("invalid", { max_open_count: invalid })).status,
      400,
    );
  }
  const created = await create("first", {
    max_open_count: "2",
    ended_message: "Fixture finished",
  });
  assert.equal(created.status, 200);
  const receipt = await created.text();
  assert.ok(receipt.includes('class="qr"'));
  assert.equal((await create("first", { target_url: alternate })).status, 400);
  const stats = (slug: string) =>
    db
      .prepare(
        "SELECT open_count AS used, used_at IS NOT NULL AS ended FROM links WHERE slug=?",
      )
      .bind(slug)
      .first<{ used: number; ended: number }>();
  const opens = await Promise.all(
    Array.from({ length: 7 }, async () => {
      const response = await request("/first");
      const location = response.headers.get("location");
      if (response.status === 302) {
        assert.equal(location, target);
        assert.equal(response.headers.get("cache-control"), "no-store");
        return "redirect";
      }
      assert.equal(response.status, 200);
      assert.equal(location, null);
      assert.equal(endText(await response.text()), "Fixture finished");
      return "ended";
    }),
  );
  assert.equal(opens.filter((o) => o === "redirect").length, 2);
  assert.equal(opens.filter((o) => o === "ended").length, 5);
  assert.deepEqual(await stats("first"), { used: 2, ended: 1 });
  console.log("Access, creation and 7 concurrent requests for 2 opens passed");

  assert.equal(
    (
      await create("protected-link", {
        passphrase: "fixture words",
        max_open_count: "2",
      })
    ).status,
    200,
  );
  const locked = await request("/protected-link");
  assert.equal(locked.status, 200);
  assert.ok((await locked.text()).includes('name="passphrase"'));
  for (const passphrase of ["", "incorrect", "fixture words"]) {
    const r = await request(
      "/unlock/protected-link",
      "anonymous",
      new URLSearchParams({ passphrase }),
    );
    if (passphrase === "fixture words") {
      assert.equal(r.status, 302);
      assert.equal(r.headers.get("location"), origin + "/protected-link");
    } else {
      assert.equal(r.status, 200);
      assert.ok((await r.text()).includes("合言葉が正しくありません"));
      assert.equal(r.headers.get("location"), null);
    }
  }
  assert.deepEqual(await stats("protected-link"), { used: 0, ended: 0 });

  // Exercise endpoint logic against an independent model. D1 checks expiry
  // in the conditional write, using the same instant as the Worker.
  let cases = 0;
  async function windowCheck(
    start: number,
    switchAt: number,
    end: number,
    limit: number,
    parallel = 1,
  ) {
    const slug = "window-" + ++cases;
    await db
      .prepare(
        `INSERT INTO links (slug,target_url,manage_key,max_open_count,unlock_at,
      scheduled_target_url,switch_at,expires_at,ended_message)
      VALUES(?,?,?,?,?,?,?,?,?)`,
      )
      .bind(
        slug,
        target,
        crypto.randomUUID(),
        limit,
        iso(start),
        alternate,
        iso(switchAt),
        iso(end),
        "Window ended",
      )
      .run();
    const open = end > 0 && start <= 0;
    const allowed = open ? Math.min(limit, parallel) : 0;
    const responses = await Promise.all(
      Array.from({ length: parallel }, async () => {
        const response = await request("/" + slug);
        // Consume each stream as it arrives, even while other requests are pending.
        return { response, body: await response.text() };
      }),
    );
    // Arrival order is unspecified. Validate each result and the total separately.
    const label = slug + " " + JSON.stringify({ start, switchAt, end, limit, parallel });
    let redirects = 0;
    for (const { response, body } of responses) {
      const location = response.headers.get("location");
      if (response.status === 302) {
        redirects++;
        assert.equal(location, switchAt <= 0 ? alternate : target, label);
        assert.equal(response.headers.get("cache-control"), "no-store", label);
      } else {
        assert.equal(location, null, label);
        assert.equal(response.status, start > 0 ? 423 : 200, label);
        if (response.status === 200)
          assert.equal(endText(body), "Window ended", label);
      }
    }
    assert.equal(redirects, allowed, label);
    assert.deepEqual(await stats(slug), {
      used: allowed,
      ended: Number(allowed === limit),
    }, label);
  }
  for (const offset of [-1, 0, 1]) {
    await windowCheck(offset, 1000, 2000, 1);
    await windowCheck(-1000, offset, 1000, 1);
    await windowCheck(-2000, -1000, offset, 1);
  }
  let seed = 7919;
  const pick = (n: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed * n) / 2 ** 32);
  };
  for (let i = 0; i < 96; i++) {
    const start = pick(6001) - 4000;
    const switchAt = start + 1 + pick(2000);
    await windowCheck(start, switchAt, switchAt + 1 + pick(2000), 1 + pick(4));
  }
  const singleCases = cases;
  for (const offset of [-1, 0, 1]) {
    for (const limit of [1, 2, 7, 12, 13]) {
      await windowCheck(offset, 1000, 2000, limit, 12);
      await windowCheck(-1000, offset, 1000, limit, 12);
      await windowCheck(-2000, -1000, offset, limit, 12);
    }
  }
  assert.equal(singleCases, 105);
  assert.equal(cases - singleCases, 45);
  console.log("Passphrase, start, switch and expiry passed", cases);
  const more = await create("alternate", {
    max_open_count: "1",
    limit_reached_target_enabled: "1",
    limit_reached_target_url: alternate,
  });
  assert.equal(more.status, 200);
  const destinations = await Promise.all(
    Array.from({ length: 5 }, async () => {
      const res = await request("/alternate");
      assert.equal(res.status, 302);
      return res.headers.get("location");
    }),
  );
  assert.equal(destinations.filter((d) => d === target).length, 1);
  assert.equal(destinations.filter((d) => d === alternate).length, 4);
  assert.deepEqual(await stats("alternate"), { used: 1, ended: 1 });
  return { receipt, cases };
}
