import { describe, expect, it } from "vitest";
import { distanceToBoundary } from "./distanceToBoundary";

const square = [
  { x: 0, y: 0 },
  { x: 10, y: 0 },
  { x: 10, y: 10 },
  { x: 0, y: 10 },
];

describe("distanceToBoundary", () => {
  it("returns the perpendicular distance to the nearest edge for an interior point", () => {
    // Center of a 10x10 square: nearest edge is any side, all 5 away.
    expect(distanceToBoundary({ x: 5, y: 5 }, [square])).toBeCloseTo(5, 6);
  });

  it("returns 0 for a point exactly on an edge", () => {
    expect(distanceToBoundary({ x: 5, y: 0 }, [square])).toBeCloseTo(0, 6);
  });

  it("returns 0 for a point exactly on a vertex", () => {
    expect(distanceToBoundary({ x: 0, y: 0 }, [square])).toBeCloseTo(0, 6);
  });

  it("is closer to the nearer edge for an off-center point", () => {
    // (1, 5): nearest edge is the left side (x=0), distance 1.
    expect(distanceToBoundary({ x: 1, y: 5 }, [square])).toBeCloseTo(1, 6);
  });

  it("works for points outside the polygon too (unsigned distance)", () => {
    expect(distanceToBoundary({ x: -3, y: 5 }, [square])).toBeCloseTo(3, 6);
  });

  it("considers hole boundaries as well as the outer loop", () => {
    const hole = [
      { x: 4, y: 4 },
      { x: 6, y: 4 },
      { x: 6, y: 6 },
      { x: 4, y: 6 },
    ];
    // (5,5) is the hole's center: nearest boundary is the hole's edge (1
    // away), much closer than the outer square's edges (5 away).
    expect(distanceToBoundary({ x: 5, y: 5 }, [square, hole])).toBeCloseTo(1, 6);
  });
});
