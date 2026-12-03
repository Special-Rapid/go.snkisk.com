import assert from "node:assert/strict";
import { test } from "node:test";
import { randomIndex } from "../src/random-index.ts";

test("random index retries samples outside the alphabet instead of folding them in", (t) => {
  const values = [63, 62, 61, 64];
  const draw = t.mock.method(crypto, "getRandomValues", (buffer: Uint32Array) => {
    const value = values.shift();
    assert.notEqual(value, undefined);
    buffer[0] = value!;
    return buffer;
  });
  assert.equal(randomIndex(62), 61);
  assert.equal(draw.mock.callCount(), 3);
  assert.equal(randomIndex(62), 0);
});

test("random index handles both ends of its supported range", (t) => {
  t.mock.method(crypto, "getRandomValues", (buffer: Uint32Array) => {
    buffer[0] = 0xffffffff;
    return buffer;
  });
  assert.equal(randomIndex(1), 0);
  assert.equal(randomIndex(2 ** 32), 0xffffffff);
  assert.throws(() => randomIndex(0), RangeError);
});
