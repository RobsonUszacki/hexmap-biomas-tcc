// Clipping on the geometry instead of the canvas: a canvas clip per peak took
// close to half the illustrated map's drawing time, and each one became a
// clipPath in the SVG.
import type { Point, Polygon } from "../../domain/layout";
import { pointInPolygon } from "./pointInPolygon";

/** Where segment pq crosses segment rs: the parameter along pq, or null. */
function crossing(p: Point, q: Point, r: Point, s: Point): number | null {
  const dx = q.x - p.x, dy = q.y - p.y;
  const ex = s.x - r.x, ey = s.y - r.y;
  const den = dx * ey - dy * ex;
  if (den === 0) return null;
  const t = ((r.x - p.x) * ey - (r.y - p.y) * ex) / den;
  const u = ((r.x - p.x) * dy - (r.y - p.y) * dx) / den;
  return t > 0 && t < 1 && u >= 0 && u < 1 ? t : null;
}

/** The pieces of segment ab inside the polygon. */
export function clipSegment(a: Point, b: Point, polygon: Polygon): [Point, Point][] {
  const ts = [0, 1];
  for (let i = 0; i < polygon.length; i++) {
    const t = crossing(a, b, polygon[i], polygon[(i + 1) % polygon.length]);
    if (t !== null) ts.push(t);
  }
  ts.sort((x, y) => x - y);
  const at = (t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  const pieces: [Point, Point][] = [];
  let open: number | null = null;
  for (let i = 0; i + 1 < ts.length; i++) {
    const inside = ts[i + 1] > ts[i] && pointInPolygon(at((ts[i] + ts[i + 1]) / 2), polygon);
    if (inside && open === null) open = ts[i];
    if (!inside && open !== null) {
      pieces.push([at(open), at(ts[i])]);
      open = null;
    }
  }
  if (open !== null) pieces.push([at(open), b]);
  return pieces;
}

/** The part of the polygon above a polyline (smaller y) whose x increases and
 * spans the polygon. Sutherland-Hodgman against one boundary, following the
 * polyline's own corners from each exit to the next entry. */
export function clipAbove(polygon: Polygon, line: Point[]): Point[] {
  const lineY = (x: number): number => {
    if (x <= line[0].x) return line[0].y;
    for (let i = 1; i < line.length; i++) {
      if (x <= line[i].x) {
        const a = line[i - 1], b = line[i];
        return a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x);
      }
    }
    return line[line.length - 1].y;
  };
  const inside = (p: Point) => p.y < lineY(p.x);
  const start = polygon.findIndex(inside);
  if (start < 0) return [];

  const out: Point[] = [];
  let exitX = 0;
  for (let k = 0; k < polygon.length; k++) {
    const p = polygon[(start + k) % polygon.length];
    const q = polygon[(start + k + 1) % polygon.length];
    if (inside(p)) out.push(p);
    const ts: number[] = [];
    for (let i = 0; i + 1 < line.length; i++) {
      const t = crossing(p, q, line[i], line[i + 1]);
      if (t !== null) ts.push(t);
    }
    ts.sort((x, y) => x - y);
    let isIn = inside(p);
    for (const t of ts) {
      const c = { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t };
      if (isIn) {
        out.push(c);
        exitX = c.x;
      } else {
        const between = line.filter((v) => (v.x - exitX) * (v.x - c.x) < 0);
        if (c.x < exitX) between.reverse();
        out.push(...between, c);
      }
      isIn = !isIn;
    }
  }
  return out;
}
