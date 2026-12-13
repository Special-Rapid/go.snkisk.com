import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';

// This migration has three plain statements and no triggers or string literals.
async function migration() {
  const file = new URL('../migrations/0007_open_limit.sql', import.meta.url);
  const sql = (await readFile(file, 'utf8')).replace(/^[ \t]*--.*$/gm, '').trim();
  assert.doesNotMatch(sql, /['"`]/);
  const statements = sql.split(';').map(statement => statement.trim());
  assert.equal(statements.pop(), '');
  assert.equal(statements.length, 3);
  return statements;
}

test('0007 preserves remaining uses and can retry a failed local D1 batch', async () => {
  const runtime = new Miniflare(convertV4MiniflareOptions({
    modules: true,
    script: 'export default { fetch() { return new Response(null, { status: 404 }); } };',
    compatibilityDate: '2026-06-12',
    d1Databases: ['DB'],
    outboundService: () => { throw new Error('Database fixture does not use the network'); },
  }));
  try {
    const db = await runtime.getD1Database('DB');
    // Minimal pre-0007 projection, not a snapshot of a deployed database.
    await db.prepare('CREATE TABLE links (id INTEGER PRIMARY KEY, one_time INTEGER NOT NULL DEFAULT 0, used_at TEXT)').run();
    const timestamp = '2026-07-25 09:00:00';
    const rows = [
      { id: 1, one_time: 1, used_at: null },
      { id: 2, one_time: 1, used_at: timestamp },
      { id: 3, one_time: 0, used_at: null },
      { id: 4, one_time: 0, used_at: timestamp },
    ];
    await db.batch(rows.map(row =>
      db.prepare('INSERT INTO links (id, one_time, used_at) VALUES (?, ?, ?)').bind(row.id, row.one_time, row.used_at)));
    const read = async () => (await db.prepare('SELECT * FROM links ORDER BY id').all()).results;
    assert.deepEqual(await read(), rows);
    const statements = await migration();
    const prepare = () => statements.map(statement => db.prepare(statement));

    // Fail after the schema change and backfill, then check both were rolled back.
    await assert.rejects(
      db.batch([...prepare(), db.prepare('INSERT INTO links (id) VALUES (1)')]),
      /UNIQUE constraint failed: links\.id/i,
    );
    assert.deepEqual(await read(), rows);

    await db.batch(prepare());
    const migrated = [
      { ...rows[0], max_open_count: 1, open_count: 0 },
      { ...rows[1], max_open_count: 1, open_count: 1 },
      { ...rows[2], max_open_count: null, open_count: 0 },
      { ...rows[3], max_open_count: null, open_count: 0 },
    ];
    assert.deepEqual(await read(), migrated);

    await assert.rejects(
      db.prepare('UPDATE links SET open_count = NULL WHERE id = 1').run(),
      /NOT NULL constraint failed: links\.open_count/i,
    );
    await db.prepare('INSERT INTO links (id) VALUES (5)').run();
    assert.deepEqual(await read(), [
      ...migrated,
      { id: 5, one_time: 0, used_at: null, max_open_count: null, open_count: 0 },
    ]);
  } finally {
    await runtime.dispose();
  }
});
