export function randomIndex(length: number): number {
  if (!Number.isInteger(length) || length < 1 || length > 2 ** 32) {
    throw new RangeError("The index range must fit in an unsigned 32-bit integer.");
  }
  const mask = 2 ** Math.ceil(Math.log2(length)) - 1;
  const buffer = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buffer);
    // Discard excess values from the power-of-two range instead of
    // folding them into indices that already had another representation.
    const value = buffer[0];
    if (value === undefined) throw new RangeError("Missing random value");
    const index = (value & mask) >>> 0;
    if (index < length) return index;
  }
}
