import { describe, expect, it } from "vitest";
import { mulberry32 } from "../seededRandom";
import type { Point, Polygon } from "../../domain/layout";
import { distanceToBoundary } from "./distanceToBoundary";
import { pointInPolygonWithHoles } from "./pointInPolygon";

/** A wobbly ring of `n` vertices around (cx, cy). */
function ring(cx: number, cy: number, radius: number, n: number, rand: () => number): Polygon {
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    const r = radius * (0.8 + 0.4 * rand());
    return { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r };
  });
}

function bruteDistance(p: Point, loops: Polygon[]): number {
  let min = Infinity;
  for (const loop of loops) {
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i], b = loop[(i + 1) % loop.length];
      const dx = b.x - a.x, dy = b.y - a.y;
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
      min = Math.min(min, Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy));
    }
  }
  return min;
}

function bruteInside(p: Point, loops: Polygon[]): boolean {
  let inside = false;
  for (const loop of loops) {
    for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
      const a = loop[i], b = loop[j];
      if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
  }
  return inside;
}

describe("segment index (large loops)", () => {
  it("gives the same distances and inside tests as checking every edge", () => {
    const rand = mulberry32(9);
    // An outer outline and a hole, large enough to be indexed.
    const loops = [ring(200, 200, 180, 600, rand), ring(220, 190, 60, 200, rand)];
    for (let k = 0; k < 2000; k++) {
      const p = { x: -50 + rand() * 500, y: -50 + rand() * 500 };
      expect(distanceToBoundary(p, loops)).toBeCloseTo(bruteDistance(p, loops), 9);
      expect(pointInPolygonWithHoles(p, loops)).toBe(bruteInside(p, loops));
    }
  });

  it("with a cap, gives exactly the uncapped distance limited to the cap", () => {
    const rand = mulberry32(11);
    const loops = [ring(200, 200, 180, 600, rand), ring(220, 190, 60, 200, rand)];
    for (let k = 0; k < 2000; k++) {
      const p = { x: -50 + rand() * 500, y: -50 + rand() * 500 };
      const cap = rand() * 40;
      expect(distanceToBoundary(p, loops, cap)).toBe(Math.min(distanceToBoundary(p, loops), cap));
    }
  });
});
