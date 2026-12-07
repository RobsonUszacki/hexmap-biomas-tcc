import { describe, expect, it } from "vitest";
import { pointInPolygonWithHoles } from "../geometry/pointInPolygon";
import { FOOT, placeMountainPeaks, snowCapFraction } from "./mountain";

const O = { x: 0, y: 0 };
const bigSquare = [
  { x: 0, y: 0 },
  { x: 200, y: 0 },
  { x: 200, y: 200 },
  { x: 0, y: 200 },
];

describe("placeMountainPeaks", () => {
  it("is deterministic for the same world seed", () => {
    const a = placeMountainPeaks([bigSquare], { worldSeed: 42, origin: O });
    const b = placeMountainPeaks([bigSquare], { worldSeed: 42, origin: O });
    expect(a).toEqual(b);
  });

  it("differs across world seeds", () => {
    const a = placeMountainPeaks([bigSquare], { worldSeed: 1, origin: O });
    const b = placeMountainPeaks([bigSquare], { worldSeed: 2, origin: O });
    expect(a).not.toEqual(b);
  });

  // The region grows to the right: peaks away from the moved edge stay as
  // they were, shape and all.
  it("keeps the peaks of the part of a region that did not change", () => {
    const wide = [{ x: 0, y: 0 }, { x: 300, y: 0 }, { x: 300, y: 200 }, { x: 0, y: 200 }];
    const left = (peaks: ReturnType<typeof placeMountainPeaks>) => peaks.filter((p) => p.x < 140);
    const a = left(placeMountainPeaks([bigSquare], { worldSeed: 1, origin: O }));
    const b = left(placeMountainPeaks([wide], { worldSeed: 1, origin: O }));
    expect(a.length).toBeGreaterThan(20);
    expect(b).toEqual(a);
  });

  it("keeps every peak anchor inside the polygon", () => {
    const peaks = placeMountainPeaks([bigSquare], { worldSeed: 5, origin: O });
    for (const p of peaks) {
      expect(pointInPolygonWithHoles({ x: p.x, y: p.y }, [bigSquare])).toBe(true);
    }
  });

  it("returns no peaks for an empty loop list", () => {
    expect(placeMountainPeaks([], { worldSeed: 1, origin: O })).toEqual([]);
  });

  it("is sorted by ascending y (painter's algorithm depth order)", () => {
    const peaks = placeMountainPeaks([bigSquare], { worldSeed: 5, origin: O });
    for (let i = 1; i < peaks.length; i++) {
      expect(peaks[i].y).toBeGreaterThanOrEqual(peaks[i - 1].y);
    }
  });

  it("scales interior peaks taller than boundary-hugging peaks on average", () => {
    const peaks = placeMountainPeaks([bigSquare], { worldSeed: 7, origin: O });
    const near = peaks.filter((p) => Math.min(p.x, p.y, 200 - p.x, 200 - p.y) < 10);
    const far = peaks.filter((p) => Math.min(p.x, p.y, 200 - p.x, 200 - p.y) > 60);
    expect(near.length).toBeGreaterThan(0);
    expect(far.length).toBeGreaterThan(0);
    const avg = (arr: typeof peaks) => arr.reduce((sum, p) => sum + p.height, 0) / arr.length;
    expect(avg(far)).toBeGreaterThan(avg(near));
  });

  it("never lets a peak's height fall below the foothill floor", () => {
    const peaks = placeMountainPeaks([bigSquare], { worldSeed: 3, origin: O });
    // ±15% shape variance on the foothill floor (22 * 0.5). Edge foothills,
    // which shrink to fit their base, are exempt.
    const minAllowed = 22 * 0.5 * 0.85;
    for (const p of peaks.filter((p) => p.x > 40 && p.x < 160 && p.y > 40 && p.y < 160)) {
      expect(p.height).toBeGreaterThanOrEqual(minAllowed - 1e-9);
    }
  });

  it("keeps every peak's base inside the region, with foothills along the edge", () => {
    const peaks = placeMountainPeaks([bigSquare], { worldSeed: 5, origin: O });
    for (const p of peaks) {
      for (const q of p.outline.slice(FOOT - 1, FOOT + 2)) {
        expect(pointInPolygonWithHoles(q, [bigSquare])).toBe(true);
      }
    }
    const nearEdge = peaks.filter((p) => Math.min(p.x, p.y, 200 - p.x, 200 - p.y) < 8);
    expect(nearEdge.length).toBeGreaterThan(5);
  });

  it("gives every peak a positive width", () => {
    const peaks = placeMountainPeaks([bigSquare], { worldSeed: 5, origin: O });
    for (const p of peaks) {
      expect(p.width).toBeGreaterThan(0);
    }
  });

  it("gives every peak a jagged multi-point outline, not a plain 3-point triangle", () => {
    const peaks = placeMountainPeaks([bigSquare], { worldSeed: 5, origin: O });
    expect(peaks.length).toBeGreaterThan(0);
    for (const p of peaks) {
      expect(p.outline.length).toBeGreaterThan(3);
    }
  });

  it("keeps each peak's outline deterministic and distinct in shape from its neighbors", () => {
    const a = placeMountainPeaks([bigSquare], { worldSeed: 9, origin: O });
    const b = placeMountainPeaks([bigSquare], { worldSeed: 9, origin: O });
    expect(a).toEqual(b);

    expect(a.length).toBeGreaterThan(1);
    const relative = (peak: (typeof a)[number]) => peak.outline.map((pt) => ({ x: pt.x - peak.x, y: pt.y - peak.y }));
    expect(relative(a[0])).not.toEqual(relative(a[1]));
  });

  it("gives every peak some interior hachure strokes (the sketched-rock-face look)", () => {
    const peaks = placeMountainPeaks([bigSquare], { worldSeed: 5, origin: O });
    expect(peaks.length).toBeGreaterThan(0);
    for (const p of peaks) {
      expect(p.hatchLines.length).toBeGreaterThan(0);
      for (const [from, to] of p.hatchLines) {
        expect(Number.isFinite(from.x)).toBe(true);
        expect(Number.isFinite(to.y)).toBe(true);
      }
    }
  });

  it("gives no peak snow without a temperature, or in a warm region", () => {
    const none = placeMountainPeaks([bigSquare], { worldSeed: 5, origin: O });
    const warm = placeMountainPeaks([bigSquare], { worldSeed: 5, origin: O, temperatureAt: () => 0.6 });
    expect(none.every((p) => p.snow.length === 0)).toBe(true);
    expect(warm.every((p) => p.snow.length === 0)).toBe(true);
  });

  it("caps every snow-peak peak, and keeps the outline of the snowless placement", () => {
    const plain = placeMountainPeaks([bigSquare], { worldSeed: 5, origin: O });
    const cold = placeMountainPeaks([bigSquare], { worldSeed: 5, origin: O, temperatureAt: () => 0.1 });
    expect(cold.every((p) => p.snow.length > 0)).toBe(true);
    expect(cold.map((p) => p.outline)).toEqual(plain.map((p) => p.outline));
  });
});

describe("snowCapFraction", () => {
  it("grows with height and cold, and vanishes on a warm mountain", () => {
    expect(snowCapFraction(1, 0.1)).toBeGreaterThan(snowCapFraction(0.25, 0.1));
    expect(snowCapFraction(0.5, 0.05)).toBeGreaterThan(snowCapFraction(0.5, 0.2));
    expect(snowCapFraction(1, 0.25)).toBeGreaterThan(0);
    expect(snowCapFraction(0.25, 0.25)).toBe(0);
    expect(snowCapFraction(1, 0.5)).toBe(0);
    expect(snowCapFraction(1, 0)).toBeLessThanOrEqual(0.6);
  });
});
