import type { Point, Polygon } from "../../domain/layout";
import { indexedInside, segmentIndexOf } from "./segmentIndex";

/** Boundary points may go either way, which is fine for sampling. */
export function pointInPolygon(point: Point, polygon: Polygon): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i];
    const b = polygon[j];
    const intersects =
      a.y > point.y !== b.y > point.y &&
      point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x;
    if (intersects) inside = !inside;
  }
  return inside;
}

export function pointInPolygonWithHoles(point: Point, loops: Polygon[]): boolean {
  const index = segmentIndexOf(loops);
  if (index) return indexedInside(index, point);
  let insideCount = 0;
  for (const loop of loops) {
    if (pointInPolygon(point, loop)) insideCount++;
  }
  return insideCount % 2 === 1;
}
