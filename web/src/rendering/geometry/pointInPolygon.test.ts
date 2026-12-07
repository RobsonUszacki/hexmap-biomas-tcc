import { describe, expect, it } from "vitest";
import { pointInPolygon, pointInPolygonWithHoles } from "./pointInPolygon";

const square = [
  { x: 0, y: 0 },
  { x: 10, y: 0 },
  { x: 10, y: 10 },
  { x: 0, y: 10 },
];

describe("pointInPolygon", () => {
  it("returns true for a point well inside", () => {
    expect(pointInPolygon({ x: 5, y: 5 }, square)).toBe(true);
  });

  it("returns false for a point well outside", () => {
    expect(pointInPolygon({ x: 20, y: 20 }, square)).toBe(false);
    expect(pointInPolygon({ x: -5, y: 5 }, square)).toBe(false);
  });

  it("returns false for a point outside on each axis", () => {
    expect(pointInPolygon({ x: 5, y: -1 }, square)).toBe(false);
    expect(pointInPolygon({ x: 5, y: 11 }, square)).toBe(false);
  });
});

describe("pointInPolygonWithHoles", () => {
  const hole = [
    { x: 3, y: 3 },
    { x: 7, y: 3 },
    { x: 7, y: 7 },
    { x: 3, y: 7 },
  ];

  it("is inside the outer loop but outside the hole", () => {
    expect(pointInPolygonWithHoles({ x: 1, y: 1 }, [square, hole])).toBe(true);
  });

  it("is outside once inside the hole (odd count breaks)", () => {
    expect(pointInPolygonWithHoles({ x: 5, y: 5 }, [square, hole])).toBe(false);
  });

  it("is outside the outer loop entirely", () => {
    expect(pointInPolygonWithHoles({ x: 50, y: 50 }, [square, hole])).toBe(false);
  });

  it("behaves like a single pointInPolygon call with no holes", () => {
    expect(pointInPolygonWithHoles({ x: 5, y: 5 }, [square])).toBe(true);
    expect(pointInPolygonWithHoles({ x: 50, y: 50 }, [square])).toBe(false);
  });
});
