import { describe, expect, it } from "vitest";
import { clipAbove, clipSegment } from "./clip";
import { signedArea } from "../../domain/layout";

const square = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
// An L: the segment along y = 8 leaves it and comes back.
const ell = [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 6 }, { x: 10, y: 6 }, { x: 10, y: 10 }, { x: 0, y: 10 }];

describe("clipSegment", () => {
  it("keeps the part inside", () => {
    expect(clipSegment({ x: -5, y: 5 }, { x: 5, y: 5 }, square)).toEqual([[{ x: 0, y: 5 }, { x: 5, y: 5 }]]);
  });

  it("splits a segment that leaves a concave polygon and comes back", () => {
    expect(clipSegment({ x: 2, y: -2 }, { x: 2, y: 12 }, ell)).toEqual([[{ x: 2, y: 0 }, { x: 2, y: 10 }]]);
    const pieces = clipSegment({ x: -1, y: 3 }, { x: 11, y: 3 }, ell);
    expect(pieces).toHaveLength(1);
    expect(pieces[0][0].x).toBeCloseTo(0);
    expect(pieces[0][1].x).toBeCloseTo(4);
  });

  it("returns nothing for a segment outside", () => {
    expect(clipSegment({ x: 20, y: 0 }, { x: 30, y: 5 }, square)).toEqual([]);
  });
});

describe("clipAbove", () => {
  it("cuts along a straight line", () => {
    const top = clipAbove(square, [{ x: -5, y: 4 }, { x: 15, y: 4 }]);
    expect(Math.abs(signedArea(top))).toBeCloseTo(40);
  });

  it("follows the line's corners between exit and entry", () => {
    // A V dipping to y = 8 at x = 5: the area above it is 10 * 2 + 5 * 6 = 50.
    const top = clipAbove(square, [{ x: -5, y: 2 }, { x: 0, y: 2 }, { x: 5, y: 8 }, { x: 10, y: 2 }, { x: 15, y: 2 }]);
    expect(Math.abs(signedArea(top))).toBeCloseTo(50);
  });

  it("keeps all or nothing when the line misses the polygon", () => {
    expect(clipAbove(square, [{ x: -5, y: 20 }, { x: 15, y: 20 }])).toEqual(square);
    expect(clipAbove(square, [{ x: -5, y: -1 }, { x: 15, y: -1 }])).toEqual([]);
  });
});
