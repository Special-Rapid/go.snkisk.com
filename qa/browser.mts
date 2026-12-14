import { once } from "node:events";
import { createServer } from "node:http";
import assert from "node:assert/strict";
import { join } from "node:path";
import jsQR from "jsqr";
import { chromium, firefox, webkit, type Page } from "playwright";
import { type Fixture, origin, target } from "./runtime.mts";

const admin = "/admin/links";
const error = "test-service-unavailable";
const delayed = "window-1";
const current = "京都";
function latch() {
  let resolve: () => void = () => {
    throw new Error("not initialized");
  };
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  const wait = async () => {
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        promise,
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error("Search did not settle")),
            10000,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  };
  return { wait, resolve };
}

async function checkCode(page: Page, dir: string, site: string) {
  await page.goto(site + "/fixture/receipt");
  const code = page.locator(".qr img");
  const raster = await code.evaluate(async (img: HTMLImageElement) => {
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 512;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("canvas unavailable");
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, 512, 512);
    ctx.drawImage(img, 24, 24, 464, 464);
    return Array.from(ctx.getImageData(0, 0, 512, 512).data);
  });
  const data = jsQR(Uint8ClampedArray.from(raster), 512, 512);
  assert.equal(data?.data, origin + "/first");
  await code.screenshot({ path: join(dir, "short-url-qr.png") });
}

async function capture(page: Page, out: string, id: string) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.allSettled(
      document
        .getAnimations()
        .filter((a) => a.effect?.getTiming().iterations === 1)
        .map((a) => a.finished),
    );
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
  });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - innerWidth,
  );
  assert.ok(overflow <= 1, id + " overflow " + overflow);
  await page.screenshot({
    path: join(out, id + ".png"),
    caret: "hide",
    fullPage: true,
  });
}

export async function checkBrowser(
  system: Fixture,
  receipt: string,
  out: string,
) {
  assert.equal((await system.create(current)).status, 200);
  const engine = process.env["QA_BROWSER"] ?? "chromium";
  assert.ok(
    engine === "chromium" || engine === "webkit" || engine === "firefox",
    "Unknown QA_BROWSER",
  );
  const browser = await { chromium, webkit, firefox }[engine].launch();
  const evidence: object[] = [];
  try {
    for (const width of [320, 1280]) {
      const ctx = await browser.newContext({
        viewport: { width, height: 850 },
        locale: "ja-JP",
        timezoneId: "Asia/Tokyo",
        colorScheme: "light",
        reducedMotion: "reduce",
        serviceWorkers: "block",
      });
      const errors: string[] = [];
      const requests: URL[] = [];
      const release = latch(),
        started = latch(),
        done = latch();
      const page = await ctx.newPage();
      page.setDefaultTimeout(8000);
      page.on("pageerror", (e) => errors.push(e.name));
      const server = createServer((req, res) => {
        async function respond() {
          const url = new URL(req.url ?? "/", site);
          if (req.headers.host !== new URL(site).host || url.origin !== site) {
            res.writeHead(403).end();
            return;
          }
          if (url.pathname === "/fixture/receipt") {
            res
              .writeHead(200, {
                "content-type": "text/html; charset=utf-8",
                "cache-control": "no-store",
              })
              .end(receipt);
            return;
          }
          const query = url.searchParams.get("q");
          const search = url.pathname === admin && query !== null;
          if (search) requests.push(url);
          if (search && query === error) {
            res.writeHead(503).end("Offline");
            return;
          }
          const path = url.pathname + url.search;
          if (
            req.method !== "GET" &&
            !(req.method === "POST" && url.pathname === "/admin/new")
          ) {
            res.writeHead(405).end();
            return;
          }
          let form: URLSearchParams | undefined;
          if (req.method === "POST") {
            let raw = "";
            req.setEncoding("utf8");
            for await (const chunk of req) {
              if (
                typeof chunk !== "string" ||
                raw.length + chunk.length > 16384
              )
                throw new Error("Invalid local form");
              raw += chunk;
            }
            form = new URLSearchParams(raw);
          }
          const r = await system.request(
            path,
            url.pathname.startsWith("/admin/") ? "owner" : "anonymous",
            form,
          );
          const body = Buffer.from(await r.arrayBuffer());
          const headers: Record<string, string> = {
            "content-type": r.headers.get("content-type") ?? "text/plain",
            "cache-control": "no-store",
          };
          const redirect = r.headers.get("location");
          if (redirect) {
            const to = new URL(redirect);
            if (
              to.origin !== origin ||
              !to.pathname.startsWith("/admin/links/")
            )
              throw new Error("Unexpected redirect");
            headers["location"] = site + to.pathname + to.search;
          }
          if (search && query === delayed) {
            started.resolve();
            await release.wait();
          }
          res.writeHead(r.status, headers).end(body);
          if (search && query === delayed) done.resolve();
        }
        void respond().catch((e: unknown) => {
          errors.push(e instanceof Error ? e.name : "local request failed");
          res.writeHead(500).end();
        });
      });
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const bound = server.address();
      assert.ok(bound && typeof bound === "object");
      const site = "http://127.0.0.1:" + bound.port;
      await ctx.route("**/*", (route) => {
        if (new URL(route.request().url()).origin === site)
          return route.continue();
        errors.push("unexpected external origin");
        return route.abort();
      });
      try {
        if (width === 320) await checkCode(page, out, site);
        console.log(width, "admin creation");
        const slug = "made-" + width;
        await page.goto(site + "/admin/new");
        await page.locator("#target_url").fill(target);
        await page.locator("[name=custom_slug]").fill(slug);
        await page.locator("[data-create-submit]").click();
        await page.waitForURL((url) => url.pathname === admin + "/" + slug);
        const dates = page
          .locator(".card > dl.meta")
          .first()
          .locator("time[data-local-time]");
        assert.equal(
          await dates.count(),
          2,
          "detail must contain two real time elements",
        );
        for (const t of await dates.all())
          assert.match(await t.innerText(), /現地時間.*Asia\/Tokyo/);
        await page.locator("[data-language-toggle] button[value=en]").click();
        for (const t of await dates.all())
          assert.match(await t.innerText(), /Local time.*Asia\/Tokyo/);
        await page.reload();
        await page.waitForFunction(
          () => document.documentElement.lang === "en",
        );
        for (const t of await dates.all())
          assert.match(await t.innerText(), /Local time.*Asia\/Tokyo/);
        await page.locator("[data-language-toggle] button[value=ja]").click();
        for (const t of await dates.all())
          assert.match(await t.innerText(), /現地時間.*Asia\/Tokyo/);
        const count = await system.db
          .prepare(
            "SELECT COUNT(*) AS n FROM admin_audit_events WHERE link_slug=? AND action='link.create'",
          )
          .bind(slug)
          .first("n");
        assert.equal(count, 1);
        assert.equal(
          (await system.request("/" + slug)).headers.get("location"),
          target,
        );
        console.log(width, "admin search");
        await page.goto(site + admin);
        const q = page.locator("#q"),
          state = page.locator("#state");
        const status = page.locator("[data-admin-filter-status]"),
          results = page.locator("[data-admin-results]");
        // Add fields only to native FormData. The visible form remains the real one.
        await page.locator("form[data-admin-filter]").evaluate((form) => {
          form.addEventListener("formdata", (event) => {
            if (!(event instanceof FormDataEvent))
              throw new Error("No FormData");
            event.formData.append("extra", "");
            event.formData.append("extra", "検索 & +?");
            event.formData.append(
              "extra",
              new File(["synthetic"], "example.txt"),
            );
            event.formData.append("extra", "last");
          });
        });
        await q.fill(delayed);
        await started.wait();
        assert.equal(await results.getAttribute("aria-busy"), "true");
        await q.fill(current);
        await page.waitForURL((url) => url.searchParams.get("q") === current);
        const latest = requests.at(-1);
        assert.ok(latest);
        assert.deepEqual(
          [...latest.searchParams],
          [
            ["q", current],
            ["state", "all"],
            ["extra", ""],
            ["extra", "検索 & +?"],
            ["extra", "last"],
          ],
        );
        assert.equal(new URL(page.url()).search, latest.search);
        assert.equal(
          await q.evaluate((node) => node === document.activeElement),
          true,
        );
        assert.equal(await results.getAttribute("aria-busy"), null);
        assert.match(await status.innerText(), /更新/);
        release.resolve();
        await done.wait();
        assert.equal(await results.locator("tbody tr").count(), 1);
        assert.ok((await results.innerText()).includes(current));
        assert.equal(await q.inputValue(), current);
        assert.equal(new URL(page.url()).search, latest.search);
        const localTime = results.locator("time[data-local-time]");
        assert.equal(
          await localTime.count(),
          1,
          "search results must contain a real time element",
        );
        assert.match(await localTime.innerText(), /現地時間.*Asia\/Tokyo/);
        assert.doesNotMatch(await results.innerText(), /<time|&lt;time/);
        await capture(page, out, "search-" + width);

        const prior = requests.length;
        // Model one complete IME session. A native fill can start and commit
        // a second composition in Firefox, which legitimately triggers search.
        await q.evaluate((el: HTMLInputElement) => {
          el.dispatchEvent(
            new CompositionEvent("compositionstart", { bubbles: true }),
          );
          el.value = "入力中";
          el.dispatchEvent(
            new InputEvent("input", {
              bubbles: true,
              isComposing: true,
              inputType: "insertCompositionText",
              data: el.value,
            }),
          );
        });
        // Cover the entire 350 ms debounce interval.
        await page.waitForTimeout(440);
        assert.equal(requests.length, prior);
        await q.evaluate((el: HTMLInputElement, value) => {
          el.value = value;
          el.dispatchEvent(
            new CompositionEvent("compositionend", {
              bubbles: true,
              data: value,
            }),
          );
        }, error);
        await page
          .locator("[data-admin-filter-status]")
          .filter({ hasText: "再試行" })
          .waitFor();
        assert.equal(await results.getAttribute("aria-busy"), null);
        assert.ok((await results.innerText()).includes(current));
        assert.equal(new URL(page.url()).search, latest.search);
        await capture(page, out, "failed-" + width);
        await q.fill(slug);
        await state.selectOption("active");
        await page.waitForURL(
          (url) =>
            url.searchParams.get("q") === slug &&
            url.searchParams.get("state") === "active",
        );
        assert.equal(await results.locator("tbody tr").count(), 1);
        assert.ok((await results.innerText()).includes(slug));
        await page.locator("[data-theme-toggle] button[value=dark]").click();
        await page.locator("[data-language-toggle] button[value=en]").click();
        assert.equal(await q.inputValue(), slug);
        const checkEnglish = async () => {
          assert.equal(await page.locator("h1").innerText(), "Links");
          assert.deepEqual(await state.locator("option").allTextContents(), [
            "All",
            "Active",
            "Scheduled",
            "Expired",
            "Limit reached",
            "Paused",
            "Deleted",
          ]);
          assert.match(await localTime.innerText(), /Local time.*Asia\/Tokyo/);
          assert.ok((await results.innerText()).includes(target));
          assert.doesNotMatch(
            await page.locator(".card").innerText(),
            /[一-龠ぁ-んァ-ヶ]/u,
          );
          assert.equal(await q.inputValue(), slug);
          assert.equal(await state.inputValue(), "active");
        };
        await checkEnglish();
        await page.reload();
        await page.waitForFunction(
          () =>
            document.documentElement.lang === "en" &&
            document.documentElement.dataset["theme"] === "dark",
        );
        assert.equal(await q.inputValue(), slug);
        assert.equal(await state.inputValue(), "active");
        assert.ok((await results.innerText()).includes(slug));
        await checkEnglish();
        await capture(page, out, "recovered-en-" + width);
        if (width === 1280) {
          const breaks = await results
            .locator("thead th")
            .evaluateAll((headings) =>
              headings
                .filter((cell) => {
                  const text = document.createRange();
                  text.selectNodeContents(cell);
                  return text.getClientRects().length > 1;
                })
                .map((cell) => cell.textContent),
            );
          assert.deepEqual(
            breaks,
            [],
            "English headers should fit on one line",
          );
        }
        await q.fill(error);
        await status
          .filter({ hasText: "Select Filter to try again." })
          .waitFor();
        assert.ok((await results.innerText()).includes(target));
        assert.equal(new URL(page.url()).searchParams.get("q"), slug);
        await q.fill("no-matching-path-here");
        await results.getByText("No matching links.").waitFor();
        await q.fill(slug);
        await page.waitForURL((url) => url.searchParams.get("q") === slug);
        await checkEnglish();
        assert.equal(await status.innerText(), "Search results updated.");
        await page.locator("[data-language-toggle] button[value=ja]").click();
        assert.equal(await state.locator("option:checked").innerText(), "有効");
        assert.match(await localTime.innerText(), /現地時間.*Asia\/Tokyo/);
        assert.equal(await q.inputValue(), slug);
        assert.ok((await results.innerText()).includes(target));
        await capture(page, out, "back-ja-" + width);
        assert.deepEqual(errors, []);
        const originalFont = await results
          .locator("tbody a")
          .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        await page.locator("html").evaluate((el) => {
          el.style.fontSize = "200%";
        });
        async function checkLarge(language: "ja" | "en") {
          // Font changes may reach different parts of the document on
          // different frames. Check the actual content before capturing.
          await page.waitForFunction(
            ({ font, language }) => {
              const link = document.querySelector(
                "[data-admin-results] tbody a",
              );
              const time = document.querySelector("[data-admin-results] time");
              return (
                document.documentElement.lang === language &&
                link &&
                time &&
                [link, time].every(
                  (el) =>
                    Math.abs(parseFloat(getComputedStyle(el).fontSize) - font) <
                    0.2,
                )
              );
            },
            { font: originalFont * 2, language },
          );
          await capture(
            page,
            out,
            (language === "ja" ? "text-200-" : "text-200-en-") + width,
          );
          const layout = await results.locator("tbody a").evaluate((el) => ({
            font: getComputedStyle(el).fontSize,
            width: el.getBoundingClientRect().width,
            cell: el.parentElement
              ? getComputedStyle(el.parentElement).display
              : null,
          }));
          console.log(engine, width, language, "200%", layout);
          assert.equal(layout.cell, "grid");
          assert.ok(layout.width > 180);
          assert.equal(
            await results.evaluate(
              (el) => el.scrollWidth <= el.clientWidth + 1,
            ),
            true,
          );
          const overflow = await page
            .locator("[data-theme-lang-toggle-group] button")
            .evaluateAll((nodes) =>
              nodes
                .filter(
                  (el) =>
                    el.scrollWidth > el.clientWidth + 1 ||
                    el.scrollHeight > el.clientHeight + 1,
                )
                .map((el) => el.textContent),
            );
          assert.deepEqual(overflow, []);
          assert.deepEqual(
            await page
              .locator("[data-theme-lang-toggle-group] button")
              .evaluateAll((nodes) =>
                nodes
                  .filter((el) => {
                    const text = document.createRange();
                    text.selectNodeContents(el);
                    return text.getClientRects().length > 1;
                  })
                  .map((el) => el.textContent),
              ),
            [],
            "Keep language and theme labels intact",
          );
          if (width === 320) {
            const size = await localTime.evaluate(
              (el) => el.getBoundingClientRect().width,
            );
            assert.ok(
              size > 200,
              "The date needs a full row at large text sizes: " + size,
            );
          }
          assert.deepEqual(errors, []);
        }
        await checkLarge("ja");
        await page.locator("[data-language-toggle] button[value=en]").click();
        await checkEnglish();
        await checkLarge("en");
        await page.locator("html").evaluate((el) => {
          el.style.fontSize = "";
        });
        await page.goto(
          site +
            admin +
            "?" +
            new URLSearchParams({
              q: slug,
              state: "active",
              notice: "リンクを強制削除しました。短縮パスは再利用できません。",
            }),
        );
        assert.equal(
          await page.locator(".success").innerText(),
          "Link deleted. Its short path cannot be reused.",
        );
        await page.locator("[data-language-toggle] button[value=ja]").click();
        assert.match(
          await page.locator(".success").innerText(),
          /リンクを強制削除しました/,
        );
        await page.locator("[data-language-toggle] button[value=en]").click();
        await page.reload();
        assert.equal(
          await page.locator(".success").innerText(),
          "Link deleted. Its short path cannot be reused.",
        );
        await Promise.all([
          page.waitForResponse(
            (r) =>
              r.request().isNavigationRequest() &&
              new URL(r.url()).pathname === admin,
          ),
          q.press("Enter"),
        ]);
        await page.waitForURL(
          (url) =>
            !url.searchParams.has("notice") &&
            url.searchParams.get("q") === slug,
        );
        await checkEnglish();
        assert.deepEqual(errors, []);
        evidence.push({
          engine,
          width,
          filtered: true,
          duplicateText: true,
          fileExcluded: true,
          failedThenRecovered: true,
          language: "en",
          theme: "dark",
          access: "fixture",
          queries: requests.length,
        });
      } catch (e) {
        console.error({ width, path: new URL(page.url()).pathname, errors });
        throw e;
      } finally {
        release.resolve();
        server.closeAllConnections();
        await new Promise<void>((resolve) => server.close(() => resolve()));
        await ctx.close();
      }
    }
  } finally {
    await browser.close();
  }
  return evidence;
}
