import { describe, expect, it } from "vitest";
import { distanceToBoundary } from "../geometry/distanceToBoundary";
import { pointInPolygonWithHoles } from "../geometry/pointInPolygon";
import { placeScatter } from "./scatter";

const bigSquare = [
  { x: 0, y: 0 },
  { x: 400, y: 0 },
  { x: 400, y: 400 },
  { x: 0, y: 400 },
];
const O = { x: 0, y: 0 };
const params = { worldSeed: 7, origin: O, tag: "test", minSpacing: 40, margin: 20 };

describe("placeScatter", () => {
  it("is deterministic, and differs by tag", () => {
    expect(placeScatter([bigSquare], params)).toEqual(placeScatter([bigSquare], params));
    expect(placeScatter([bigSquare], { ...params, tag: "other" })).not.toEqual(placeScatter([bigSquare], params));
  });

  it("keeps every mark inside the polygon and at least margin from its edge", () => {
    for (const m of placeScatter([bigSquare], params)) {
      expect(pointInPolygonWithHoles(m, [bigSquare])).toBe(true);
      expect(distanceToBoundary(m, [bigSquare])).toBeGreaterThanOrEqual(20);
    }
  });

  it("places a count that grows with the area, bounded by the spacing", () => {
    const marks = placeScatter([bigSquare], params);
    // A 360x360 usable square at spacing 40: well under one per 40x40 cell.
    expect(marks.length).toBeGreaterThan(20);
    expect(marks.length).toBeLessThan(110);
  });

  it("sorts by y", () => {
    const marks = placeScatter([bigSquare], params);
    for (let i = 1; i < marks.length; i++) expect(marks[i].y).toBeGreaterThanOrEqual(marks[i - 1].y);
  });

  it("shares one angle per layer, within the jitter, and reads the temperature", () => {
    const marks = placeScatter([bigSquare], { ...params, temperatureAt: (p) => p.x / 400 });
    const angles = marks.map((m) => m.angle);
    expect(Math.max(...angles) - Math.min(...angles)).toBeLessThanOrEqual(Math.PI / 6 + 1e-9);
    for (const m of marks) expect(m.temperature).toBeCloseTo(m.x / 400);
  });

  it("returns nothing for a region thinner than twice the margin", () => {
    const strip = [{ x: 0, y: 0 }, { x: 400, y: 0 }, { x: 400, y: 30 }, { x: 0, y: 30 }];
    expect(placeScatter([strip], params)).toEqual([]);
  });
});
