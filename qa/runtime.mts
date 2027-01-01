import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";

export const host = "sinkaisoku.com";
export const origin = "https://" + host;
export const target = "https://destination.invalid/article";
export const now = Date.parse("2030-04-05T09:00:00.000Z");
const issuer = "https://access.invalid";
const audience = "shortener-fixture";
const proof = "synthetic-form";
const destination = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), "shortener-"));
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const publicPart = {
    ...(await exportJWK(publicKey)),
    kid: "qa",
    alg: "RS256",
  };
  // Short-lived synthetic credentials exist only in this test process.
  const sign = (aud: string) =>
    new SignJWT({ sub: "test-owner" })
      .setProtectedHeader({ alg: "RS256", kid: "qa" })
      .setIssuer(issuer)
      .setAudience(aud)
      .setExpirationTime(now / 1000 + 120)
      .sign(privateKey);
  const owner = await sign(audience);
  const wrong = await sign("other");
  const calls = { certs: 0, forms: 0, other: 0 };
  let mf: Miniflare | undefined;
  try {
    execFileSync("wrangler", ["deploy", "--dry-run", "--outdir", dir], {
      stdio: ["ignore", "ignore", "inherit"],
      timeout: 90_000,
      env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
    });
    const bundle = await readFile(join(dir, "index.js"), "utf8");
    // This lexical clock is confined to the disposable module. Cover both
    // Date.now() checks and new Date() parameters used by D1 writes.
    const clock = `const Date=class extends globalThis.Date {
      constructor(...args){ if(args.length) super(...args); else super(${now}); }
      static now(){return ${now};}
    };\n`;
    const runtime = new Miniflare(
      convertV4MiniflareOptions({
        modules: true,
        script: clock + bundle,
        compatibilityDate: "2026-06-12",
        d1Databases: ["DB"],
        bindings: {
          ACCESS_TEAM_DOMAIN: "access.invalid",
          ACCESS_ADMIN_AUDS: audience,
          TURNSTILE_HOSTNAMES: host,
          TURNSTILE_SECRET: "test-only",
        },
        outboundService: async (request) => {
          if (
            request.url === issuer + "/cdn-cgi/access/certs" &&
            request.method === "GET"
          ) {
            calls.certs++;
            return Response.json({ keys: [publicPart] });
          }
          if (request.url === destination && request.method === "POST") {
            calls.forms++;
            const fields = new URLSearchParams(await request.text());
            return Response.json({
              success: fields.get("response") === proof,
              action: "turnstile-spin-v2",
              hostname: host,
            });
          }
          calls.other++;
          return new Response(null, { status: 503 });
        },
      }),
    );
    mf = runtime;
    const db = await runtime.getD1Database("DB");
    const schema = await readFile(
      new URL("../schema.sql", import.meta.url),
      "utf8",
    );
    // D1 exec accepts one statement per line. Keep complete trigger bodies.
    const statements = schema.trim().split(/\n(?=CREATE |INSERT OR IGNORE )/);
    for (const statement of statements) {
      assert.match(statement.trim(), /;$/);
      await db.exec(statement.replace(/\s+/g, " ").trim());
    }
    const triggers = await db
      .prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='trigger'")
      .first("n");
    assert.equal(triggers, (schema.match(/^CREATE TRIGGER /gm) ?? []).length);
    async function request(
      path: string,
      role: "anonymous" | "owner" | "other" = "anonymous",
      form?: URLSearchParams,
    ) {
      const url = new URL(path, origin);
      assert.ok(url.origin === origin || url.origin === "https://go.snkisk.com");
      const headers: Record<string, string> = {};
      if (role !== "anonymous")
        headers["Cf-Access-Jwt-Assertion"] = role === "owner" ? owner : wrong;
      if (form) headers["Origin"] = url.origin;
      if (form) headers["Content-Type"] = "application/x-www-form-urlencoded";
      return runtime.dispatchFetch(url.href, {
        headers,
        redirect: "manual",
        method: form ? "POST" : "GET",
        ...(form ? { body: form.toString() } : {}),
      });
    }
    const create = (slug: string, options: Record<string, string> = {}) =>
      request(
        "/create",
        "anonymous",
        new URLSearchParams({
          target_url: target,
          custom_slug: slug,
          "cf-turnstile-response": proof,
          ...options,
        }),
      );
    return {
      request,
      db,
      create,
      calls,
      async close() {
        try {
          await runtime.dispose();
        } finally {
          await rm(dir, { recursive: true, force: true });
        }
      },
    };
  } catch (error) {
    try {
      await mf?.dispose();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
    throw error;
  }
}
export type Fixture = Awaited<ReturnType<typeof fixture>>;
