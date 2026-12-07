// Large loops (thousands of vertices once smoothed) go through a cached grid
// of their segments (segmentIndex.ts).
import type { Point, Polygon } from "../../domain/layout";
import { indexedDistance, segmentIndexOf } from "./segmentIndex";

function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq === 0) return Math.hypot(p.x - a.x, p.y - a.y);

  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq;
  t = Math.max(0, Math.min(1, t));
  const projX = a.x + t * dx;
  const projY = a.y + t * dy;
  return Math.hypot(p.x - projX, p.y - projY);
}

/** Unsigned. A caller that only compares against a threshold passes it as
 * `cap`, and the search stops there. */
export function distanceToBoundary(point: Point, loops: Polygon[], cap = Infinity): number {
  const index = segmentIndexOf(loops);
  if (index) return indexedDistance(index, point, distanceToSegment, cap);
  let min = Infinity;
  for (const loop of loops) {
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i];
      const b = loop[(i + 1) % loop.length];
      min = Math.min(min, distanceToSegment(point, a, b));
    }
  }
  return Math.min(min, cap);
}
