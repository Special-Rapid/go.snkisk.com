import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fixture } from "./runtime.mts";
import { checkLinks } from "./links.mts";
import { checkBrowser } from "./browser.mts";

const out = "output/browser";
await mkdir(out, { recursive: true });
const system = await fixture();
try {
  const { receipt, cases } = await checkLinks(system);
  const browsers = await checkBrowser(system, receipt, out);
  assert.equal(system.calls.other, 0);
  assert.ok(system.calls.certs > 0 && system.calls.forms > 0);
  const evidence = {
    browsers,
    cases,
    parallel: 7,
    allowed: 2,
    alternate: 4,
    qr: "decoded",
    outbound: system.calls,
  };
  console.log("Isolated browser and D1 checks passed", evidence);
  await writeFile(
    join(out, "results.json"),
    JSON.stringify(evidence, null, 2) + "\n",
  );
} finally {
  await system.close();
}
