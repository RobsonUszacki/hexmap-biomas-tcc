// Axial-to-pixel conversion (redblobgames.com/grids/hexagons). The Go side
// stores coordinates only.
import type { AxialCoord, CellJSON } from "./hexmap";
import { axialToOffset, coordKey, Orientation } from "./hexmap";

export { axialToOffset };

export interface Point {
  x: number;
  y: number;
}

/** One or more closed loops (outer edge plus holes), filled even-odd. */
export type Polygon = Point[];

/** The 2D grid and the illustrated canvas under it must agree to align. The
 * drawn hexagon is slightly smaller, so the gaps read as grid lines. */
export const HEX_SIZE = 24;
export const HEX_DRAW_SIZE = HEX_SIZE * 0.95;
export const GRID_LINE_WIDTH = 0.5;

/** Large, because the yawed plane is already hundreds of pixels tall: about
 * a third of the scene's height makes elevation read as terrain. */
export const ELEVATION_UNIT = HEX_SIZE * 22;

const SQRT3 = Math.sqrt(3);

export function axialToPixel(
  c: AxialCoord,
  size: number,
  orientation: Orientation,
): Point {
  const { col, row } = axialToOffset(c, orientation);
  if (orientation === Orientation.PointyTop) {
    return {
      x: size * SQRT3 * (col + (row & 1 ? 0.5 : 0)),
      y: size * (1.5 * row),
    };
  }
  return {
    x: size * (1.5 * col),
    y: size * SQRT3 * (row + (col & 1 ? 0.5 : 0)),
  };
}

/** The hexagon containing a point: axialToPixel's inverse, which is the
 * plain axial formula, rounded in cube coordinates. */
export function pixelToAxial(p: Point, size: number, orientation: Orientation): AxialCoord {
  const q = orientation === Orientation.PointyTop ? ((SQRT3 / 3) * p.x - p.y / 3) / size : ((2 / 3) * p.x) / size;
  const r = orientation === Orientation.PointyTop ? ((2 / 3) * p.y) / size : (-p.x / 3 + (SQRT3 / 3) * p.y) / size;
  const s = -q - r;
  let rq = Math.round(q), rr = Math.round(r);
  const rs = Math.round(s);
  const dq = Math.abs(rq - q), dr = Math.abs(rr - r), ds = Math.abs(rs - s);
  if (dq > dr && dq > ds) rq = -rr - rs;
  else if (dr > ds) rr = -rq - rs;
  // +0 turns -0 into 0, so the coordinate keys match.
  return { q: rq + 0, r: rr + 0 };
}

export function hexCorners(
  center: Point,
  size: number,
  orientation: Orientation,
): Point[] {
  const corners: Point[] = [];
  const startAngle = orientation === Orientation.PointyTop ? -30 : 0;
  for (let i = 0; i < 6; i++) {
    const angleDeg = startAngle + 60 * i;
    const angleRad = (Math.PI / 180) * angleDeg;
    corners.push({
      x: center.x + size * Math.cos(angleRad),
      y: center.y + size * Math.sin(angleRad),
    });
  }
  return corners;
}

export function cornersToPoints(corners: Point[]): string {
  return corners.map((p) => `${p.x},${p.y}`).join(" ");
}

/** With screen y growing downward, the corner sweep runs opposite to the
 * direction order, for both orientations. */
export function sideNeighborDirectionIndex(side: number): number {
  return (6 - side) % 6;
}

export interface MapViewport {
  /** Every renderer sharing a surface must apply this exact offset, or they
   * will not line up pixel for pixel. */
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
}

export function computeMapViewport(
  cells: CellJSON[],
  orientation: Orientation,
  hexSize: number,
  hexDrawSize: number,
): MapViewport {
  if (cells.length === 0) {
    return { offsetX: 0, offsetY: 0, width: 0, height: 0 };
  }

  const { minX, minY, maxX, maxY } = hexCornerBounds(cells, orientation, hexSize, hexDrawSize);
  const padding = hexSize;
  return {
    offsetX: -minX + padding,
    offsetY: -minY + padding,
    width: maxX - minX + padding * 2,
    height: maxY - minY + padding * 2,
  };
}

/** Positive when counter-clockwise in a y-up frame (clockwise on screen). */
export function signedArea(loop: Polygon): number {
  let sum = 0;
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i];
    const b = loop[(i + 1) % loop.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}

/** The distance along the polyline at each of its points. */
export function arcLengths(points: Point[]): number[] {
  const out = [0];
  for (let i = 1; i < points.length; i++) {
    out.push(out[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y));
  }
  return out;
}

export interface ClipBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function hexCornerBounds(
  cells: AxialCoord[],
  orientation: Orientation,
  hexSize: number,
  drawSize: number,
): ClipBounds {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const cell of cells) {
    const center = axialToPixel({ q: cell.q, r: cell.r }, hexSize, orientation);
    for (const c of hexCorners(center, drawSize, orientation)) {
      minX = Math.min(minX, c.x);
      minY = Math.min(minY, c.y);
      maxX = Math.max(maxX, c.x);
      maxY = Math.max(maxY, c.y);
    }
  }
  return { minX, minY, maxX, maxY };
}

/** On the shifting axis the clip sits on the outermost centres, halving the
 * deeper hexes; on the other, past them, cutting only the tips. Shared with
 * the river overlay, so rivers stop at the same edge. */
export function mapClipBounds(
  cells: CellJSON[],
  orientation: Orientation,
  hexSize: number,
): ClipBounds | null {
  if (cells.length === 0) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const cell of cells) {
    const { x, y } = axialToPixel({ q: cell.q, r: cell.r }, hexSize, orientation);
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  const isPointyTop = orientation === Orientation.PointyTop;
  const marginX = isPointyTop ? 0 : hexSize / 2;
  const marginY = isPointyTop ? hexSize / 2 : 0;
  return { minX: minX - marginX, minY: minY - marginY, maxX: maxX + marginX, maxY: maxY + marginY };
}

export interface GridGeometry {
  geometryByKey: Map<string, { center: Point; corners: Point[] }>;
  centersByKey: Map<string, Point>;
  mapClip: { x: number; y: number; width: number; height: number } | null;
  width: number;
  height: number;
  /** Where the 2D map's (0, 0) falls in axialToPixel's space. */
  origin: Point;
}

/** The 2D map's frame: HexGrid draws in it, and the figures script measures
 * cells in it. */
export function gridGeometry(cells: CellJSON[], orientation: Orientation): GridGeometry {
  if (cells.length === 0) {
    return { geometryByKey: new Map(), centersByKey: new Map(), mapClip: null, width: 0, height: 0, origin: { x: 0, y: 0 } };
  }
  const { minX, minY, maxX, maxY } = hexCornerBounds(cells, orientation, HEX_SIZE, HEX_DRAW_SIZE);
  const padding = HEX_SIZE;
  const geometryByKey: GridGeometry["geometryByKey"] = new Map();
  const centersByKey: GridGeometry["centersByKey"] = new Map();
  for (const cell of cells) {
    const raw = axialToPixel({ q: cell.q, r: cell.r }, HEX_SIZE, orientation);
    const center = { x: raw.x - minX + padding, y: raw.y - minY + padding };
    const key = coordKey(cell);
    geometryByKey.set(key, { center, corners: hexCorners(center, HEX_SIZE, orientation) });
    centersByKey.set(key, center);
  }
  // A river leaving the map runs past the cut, so it is clipped there too.
  const clip = mapClipBounds(cells, orientation, HEX_SIZE);
  const mapClip = clip && {
    x: clip.minX - minX + padding,
    y: clip.minY - minY + padding,
    width: clip.maxX - clip.minX,
    height: clip.maxY - clip.minY,
  };
  return {
    geometryByKey,
    centersByKey,
    mapClip,
    width: maxX - minX + padding * 2,
    height: maxY - minY + padding * 2,
    origin: { x: minX - padding, y: minY - padding },
  };
}
