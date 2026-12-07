// A grid index over a region's boundary segments, cached per loops array:
// the samplers query thousands of points.
import type { Point, Polygon } from "../../domain/layout";

type Segment = readonly [Point, Point];

interface SegmentIndex {
  minX: number;
  minY: number;
  cols: number;
  rows: number;
  cells: Segment[][];
  rowSegments: Segment[][];
}

const CELL = 16;
/** Below this many vertices, brute force is as fast. */
const MIN_VERTICES = 64;

const cache = new WeakMap<Polygon[], SegmentIndex | null>();

function build(loops: Polygon[]): SegmentIndex | null {
  const segments: Segment[] = [];
  for (const loop of loops) {
    for (let i = 0; i < loop.length; i++) segments.push([loop[i], loop[(i + 1) % loop.length]]);
  }
  if (segments.length < MIN_VERTICES) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [a] of segments) {
    minX = Math.min(minX, a.x); maxX = Math.max(maxX, a.x);
    minY = Math.min(minY, a.y); maxY = Math.max(maxY, a.y);
  }
  const cols = Math.max(1, Math.ceil((maxX - minX) / CELL) + 1);
  const rows = Math.max(1, Math.ceil((maxY - minY) / CELL) + 1);
  const cells: Segment[][] = Array.from({ length: cols * rows }, () => []);
  const rowSegments: Segment[][] = Array.from({ length: rows }, () => []);
  const col = (x: number) => Math.min(cols - 1, Math.max(0, Math.floor((x - minX) / CELL)));
  const row = (y: number) => Math.min(rows - 1, Math.max(0, Math.floor((y - minY) / CELL)));
  for (const s of segments) {
    const [a, b] = s;
    const c0 = col(Math.min(a.x, b.x)), c1 = col(Math.max(a.x, b.x));
    const r0 = row(Math.min(a.y, b.y)), r1 = row(Math.max(a.y, b.y));
    for (let r = r0; r <= r1; r++) {
      rowSegments[r].push(s);
      for (let c = c0; c <= c1; c++) cells[r * cols + c].push(s);
    }
  }
  return { minX, minY, cols, rows, cells, rowSegments };
}

/** The loops must not change after their first query. */
export function segmentIndexOf(loops: Polygon[]): SegmentIndex | null {
  let index = cache.get(loops);
  if (index === undefined) {
    index = build(loops);
    cache.set(loops, index);
  }
  return index;
}

function forRing(index: SegmentIndex, c: number, r0: number, ring: number, visit: (s: Segment) => void): boolean {
  const { cols, rows, cells } = index;
  let any = false;
  for (let r = r0 - ring; r <= r0 + ring; r++) {
    if (r < 0 || r >= rows) continue;
    const edge = r === r0 - ring || r === r0 + ring;
    for (let cc = c - ring; cc <= c + ring; cc += edge ? 1 : 2 * ring || 1) {
      if (cc < 0 || cc >= cols) continue;
      any = true;
      for (const s of cells[r * cols + cc]) visit(s);
    }
  }
  return any;
}

/** Rings of cells outward until no unvisited cell can hold a closer
 * segment. */
export function indexedDistance(index: SegmentIndex, p: Point, segmentDistance: (p: Point, a: Point, b: Point) => number, cap = Infinity): number {
  const c = Math.floor((p.x - index.minX) / CELL);
  const r0 = Math.floor((p.y - index.minY) / CELL);
  const cc = Math.min(index.cols - 1, Math.max(0, c));
  const rr = Math.min(index.rows - 1, Math.max(0, r0));
  const offset = Math.max(Math.abs(c - cc), Math.abs(r0 - rr));
  let best = Infinity;
  for (let ring = 0; ; ring++) {
    const visited = forRing(index, cc, rr, ring, (s) => {
      best = Math.min(best, segmentDistance(p, s[0], s[1]));
    });
    const unvisited = (ring - offset) * CELL;
    if (best <= unvisited || unvisited >= cap) return Math.min(best, cap);
    if (!visited && ring > index.cols + index.rows) return best;
  }
}

/** Counts crossings only among the segments of p's row, with the same rule
 * as the brute-force test. */
export function indexedInside(index: SegmentIndex, p: Point): boolean {
  const r = Math.floor((p.y - index.minY) / CELL);
  if (r < 0 || r >= index.rows) return false;
  let inside = false;
  for (const [a, b] of index.rowSegments[r]) {
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** The nearest `hit` along the ray from o in the unit direction d, walking
 * the cells it crosses in order (Amanatides–Woo). Up to `cap` it is the same
 * value as testing every segment; past it, Infinity or a farther hit. */
export function indexedRayHit(
  index: SegmentIndex,
  o: Point,
  d: Point,
  hit: (o: Point, d: Point, a: Point, b: Point) => number,
  cap: number,
): number {
  const { minX, minY, cols, rows, cells } = index;
  let c = Math.floor((o.x - minX) / CELL);
  let r = Math.floor((o.y - minY) / CELL);
  const stepC = d.x > 0 ? 1 : -1;
  const stepR = d.y > 0 ? 1 : -1;
  let tMaxX = d.x !== 0 ? (minX + (c + (d.x > 0 ? 1 : 0)) * CELL - o.x) / d.x : Infinity;
  let tMaxY = d.y !== 0 ? (minY + (r + (d.y > 0 ? 1 : 0)) * CELL - o.y) / d.y : Infinity;
  const tDeltaX = d.x !== 0 ? CELL / Math.abs(d.x) : Infinity;
  const tDeltaY = d.y !== 0 ? CELL / Math.abs(d.y) : Infinity;
  let best = Infinity;
  for (;;) {
    if (c >= 0 && c < cols && r >= 0 && r < rows) {
      for (const [a, b] of cells[r * cols + c]) best = Math.min(best, hit(o, d, a, b));
    }
    const exit = Math.min(tMaxX, tMaxY);
    // The margin keeps a hit rounded onto the next cell's side in play.
    if (best <= exit - 1e-6 || exit > cap) return best;
    if (tMaxX < tMaxY) {
      c += stepC;
      tMaxX += tDeltaX;
    } else {
      r += stepR;
      tMaxY += tDeltaY;
    }
    if (c < 0 || c >= cols || r < 0 || r >= rows) {
      // Past the grid only if moving away from it on that axis.
      if ((c < 0 && stepC < 0) || (c >= cols && stepC > 0) || (r < 0 && stepR < 0) || (r >= rows && stepR > 0)) return best;
    }
  }
}
