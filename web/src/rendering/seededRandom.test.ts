import { describe, expect, it } from "vitest";
import { hashSeed, mulberry32, seededRandom } from "./seededRandom";

describe("mulberry32", () => {
  it("is deterministic for the same seed", () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    const seqA = Array.from({ length: 10 }, () => a());
    const seqB = Array.from({ length: 10 }, () => b());
    expect(seqA).toEqual(seqB);
  });

  it("differs across seeds", () => {
    const a = mulberry32(1)();
    const b = mulberry32(2)();
    expect(a).not.toBe(b);
  });

  it("stays within [0, 1)", () => {
    const rand = mulberry32(7);
    for (let i = 0; i < 1000; i++) {
      const v = rand();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

describe("hashSeed", () => {
  it("is deterministic for the same parts", () => {
    expect(hashSeed(123, 5, "forest")).toBe(hashSeed(123, 5, "forest"));
  });

  it("differs when regionId or tag differs", () => {
    const base = hashSeed(123, 5, "forest");
    expect(hashSeed(123, 6, "forest")).not.toBe(base);
    expect(hashSeed(123, 5, "mountain")).not.toBe(base);
    expect(hashSeed(124, 5, "forest")).not.toBe(base);
  });
});

describe("seededRandom", () => {
  it("produces the same sequence for the same key parts", () => {
    const a = seededRandom(1, 2, "boundary");
    const b = seededRandom(1, 2, "boundary");
    expect(a()).toBe(b());
  });
});
