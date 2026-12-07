import { describe, expect, it } from "vitest";
import { stableSample } from "./stableSample";
import { mulberry32 } from "../seededRandom";

const square = (x0: number, y0: number, s: number) => [
  { x: x0, y: y0 },
  { x: x0 + s, y: y0 },
  { x: x0 + s, y: y0 + s },
  { x: x0, y: y0 + s },
];
const base = { worldSeed: 7, tag: "t", minDistance: 10, origin: { x: 0, y: 0 } };
const key = (p: { x: number; y: number }) => `${p.x.toFixed(6)},${p.y.toFixed(6)}`;

describe("stableSample", () => {
  it("keeps the minimum spacing, to 3%", () => {
    const pts = stableSample([square(0, 0, 300)], base);
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        expect(Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y)).toBeGreaterThanOrEqual(9.7 - 1e-9);
      }
    }
  });

  // The point of the sampler: a smaller or shifted query returns exactly the
  // big query's points inside it.
  it("gives the same points whatever area is asked for", () => {
    const big = new Set(stableSample([square(0, 0, 300)], base).map(key));
    const small = stableSample([square(120, 80, 60)], base);
    expect(small.length).toBeGreaterThan(10);
    for (const p of small) expect(big.has(key(p))).toBe(true);
  });

  it("matches the big query exactly on random small ones", () => {
    const big = stableSample([square(0, 0, 400)], base);
    const all = new Set(big.map(key));
    const rnd = mulberry32(3);
    for (let q = 0; q < 100; q++) {
      const s = 20 + rnd() * 80, x = rnd() * (400 - s), y = rnd() * (400 - s);
      const small = stableSample([square(x, y, s)], base);
      for (const p of small) expect(all.has(key(p))).toBe(true);
      expect(small.length).toBe(big.filter((p) => p.x > x && p.x < x + s && p.y > y && p.y < y + s).length);
    }
  });

  it("moves with the origin, so a grown map keeps its points", () => {
    const a = stableSample([square(0, 0, 100)], base).map(key);
    const b = stableSample([square(50, 30, 100)], { ...base, origin: { x: 50, y: 30 } })
      .map((p) => key({ x: p.x - 50, y: p.y - 30 }));
    expect(b).toEqual(a);
  });

  it("gives each point the same draws whatever area is asked for", () => {
    const draw = (pts: ReturnType<typeof stableSample>) => new Map(pts.map((p) => [key(p), p.rand()]));
    const big = draw(stableSample([square(0, 0, 300)], base));
    for (const [k, v] of draw(stableSample([square(120, 80, 60)], base))) expect(big.get(k)).toBe(v);
  });

  // Bridson's sampler, which this replaced, put 1012-1028 points here.
  it("is about as dense as Bridson's sampler", () => {
    const n = stableSample([square(0, 0, 400)], base).length;
    expect(n).toBeGreaterThan(970);
    expect(n).toBeLessThan(1070);
  });
});
