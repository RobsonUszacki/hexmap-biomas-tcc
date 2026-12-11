// The hexagonal grid drawn over the illustrated map. HexGrid (on screen) and
// drawIllustratedMap (PNG and SVG) call the same drawHexGrid, so they match.
import type { Point } from "../domain/layout";
import type { DrawingContext } from "./drawingContext";

export type GridLineKind = "solid" | "dashed" | "dotted";

export interface GridStyle {
  /** In map units (a hexagon's radius is 24). */
  width: number;
  kind: GridLineKind;
  color: string;
  opacity: number;
}

export const GRID_KINDS: [GridLineKind, string][] = [
  ["solid", "Reto"],
  ["dashed", "Tracejado"],
  ["dotted", "Pontilhado"],
];

export const DEFAULT_GRID_STYLE: GridStyle = { width: 1.5, kind: "solid", color: "#000000", opacity: 0.35 };

export type Segment = [x1: number, y1: number, x2: number, y2: number];

/** The hexagons' edges, a shared one once: stroked twice it would show darker
 * at opacity < 1 and garble dashes. */
export function hexEdges(hexagons: Point[][]): Segment[] {
  const seen = new Set<string>();
  const edges: Segment[] = [];
  const at = (p: Point) => `${Math.round(p.x * 100)},${Math.round(p.y * 100)}`;
  for (const corners of hexagons) {
    for (let i = 0; i < corners.length; i++) {
      const a = corners[i];
      const b = corners[(i + 1) % corners.length];
      const [ka, kb] = [at(a), at(b)];
      const key = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push([a.x, a.y, b.x, b.y]);
    }
  }
  return edges;
}

// One path of every edge cost far more than one per few hundred (see
// HexGrid's note on 25 600 hexagons).
const EDGES_PER_STROKE = 500;

export function drawHexGrid(ctx: DrawingContext, edges: Segment[], { width, kind, color, opacity }: GridStyle): void {
  if (edges.length === 0) return;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.globalAlpha = opacity;
  ctx.lineWidth = width;
  ctx.lineJoin = "round";
  ctx.lineCap = kind === "dotted" ? "round" : "butt";
  ctx.setLineDash(kind === "dashed" ? [width * 4, width * 3] : kind === "dotted" ? [0, width * 2.5] : []);
  for (let i = 0; i < edges.length; i += EDGES_PER_STROKE) {
    ctx.beginPath();
    for (const [x1, y1, x2, y2] of edges.slice(i, i + EDGES_PER_STROKE)) {
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
    }
    ctx.stroke();
  }
  ctx.restore();
}
