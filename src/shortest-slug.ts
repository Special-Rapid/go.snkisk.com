import { randomIndex } from "./random-index.ts";

const alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const symbols = [...alphabet];

// Count whole branches, never enumerate all suffixes. The ledger is append-only.
// Include only extra exclusions absent from it so overlaps count exactly once.
const occupancy = `
  WITH occupied(slug) AS (
    SELECT slug FROM issued_slugs
    WHERE slug >= ?1 AND slug < ?2 AND length(slug) = ?3
      AND slug NOT GLOB '*[^A-Za-z0-9]*'
    UNION ALL
    SELECT value FROM json_each(?4)
    WHERE value >= ?1 AND value < ?2 AND length(value) = ?3
      AND NOT EXISTS (SELECT 1 FROM issued_slugs WHERE slug = value)
  )
  SELECT substr(slug, ?5, 1) AS symbol, count(*) AS used
  FROM occupied GROUP BY symbol`;

function exclusions(reserved: ReadonlySet<string>, pending: readonly string[]) {
  const extra = new Set(pending.filter(s => /^[a-zA-Z0-9]+$/.test(s)));
  for (const word of reserved) {
    if (word.length > 7 || !/^[a-z0-9]+$/.test(word)) continue;
    let variants = [""];
    for (const c of word) variants = variants.flatMap(p => [p + c, p + c.toUpperCase()]);
    for (const variant of variants) extra.add(variant);
  }
  return extra;
}

export async function shortestSlug(db: D1Database, reserved: ReadonlySet<string>, pending: readonly string[]) {
  const extra = exclusions(reserved, pending);
  const singles = await db.prepare(
    "SELECT value AS slug FROM json_each(?) WHERE NOT EXISTS (SELECT 1 FROM issued_slugs WHERE slug = value)"
  ).bind(JSON.stringify(symbols.filter(c => !extra.has(c)))).all<{slug: string}>();
  const single = singles.results.length ? singles.results[randomIndex(singles.results.length)] : undefined;
  if (single) return single.slug;

  // Seven characters already exceed the number of rows a D1 database can hold.
  // An insert racing the final selection is resolved by the existing D1 triggers.
  for (let length = 2; length <= 7; length++) {
    let prefix = "";
    const blocked = JSON.stringify([...extra].filter(s => s.length === length));
    while (prefix.length < length) {
      const rows = await db.prepare(occupancy)
        .bind(prefix + "0", prefix + "{", length, blocked, prefix.length + 1)
        .all<{symbol: string; used: number}>();
      const counts = new Map(rows.results.map(row => [row.symbol, row.used]));
      const capacity = alphabet.length ** (length - prefix.length - 1);
      const free = symbols.filter(c => (counts.get(c) ?? 0) < capacity);
      if (!free.length) {
        if (!prefix) break;
        // Another writer filled the chosen branch. Retry from the shortest length.
        return null;
      }
      const symbol = free[randomIndex(free.length)];
      if (symbol === undefined) throw new Error("Missing slug symbol");
      prefix += symbol;
    }
    if (prefix.length === length) return prefix;
  }
  return null;
}
