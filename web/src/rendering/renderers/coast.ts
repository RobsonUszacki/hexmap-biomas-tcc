// Water is filled like any flat biome; on top go the illustrated-map
// conventions: lines parallel to the shore, fainter away from it, and
// sparse wave marks.
import type { Point, Polygon } from "../../domain/layout";
import type { OrganicBoundaryParams } from "../geometry/organicBoundary";
import { traceLoops } from "./fillLoops";
import type { ScatterMark } from "./scatter";
import type { DrawingContext } from "../drawingContext";

/** Gentler corner rounding for any chain touching water. */
export const COASTLINE_DEFAULTS: Required<Omit<OrganicBoundaryParams, "seed">> = {
  minCornerCut: 0.22,
  maxCornerCut: 0.38,
  cornerSegments: 6,
  maxRelax: 0.5,
  smoothPasses: 4,
  smoothFactor: 0.5,
};

/** [distance from shore, opacity, dash], outermost first. The patterns
 * differ, so neighbouring lines' gaps never line up. */
const SHORE_LINES: readonly [number, number, number[]][] = [
  [18, 0.2, [7, 16, 11, 22, 5, 18]],
  [12, 0.32, [12, 10, 18, 14, 8, 12]],
  [6, 0.5, [22, 6, 14, 8, 30, 7]],
];
/** A small lake would fill up with rings: only the innermost line. */
export const SMALL_LAKE_CELLS = 8;
const SHORE_LINE_WIDTH = 1.2;

function strokeChains(ctx: DrawingContext, chains: Point[][]): void {
  ctx.beginPath();
  for (const chain of chains) {
    if (chain.length < 2) continue;
    ctx.moveTo(chain[0].x, chain[0].y);
    for (let i = 1; i < chain.length; i++) ctx.lineTo(chain[i].x, chain[i].y);
  }
  ctx.stroke();
}

/** No polygon offsetting: the shore is stroked at 2d + w in the line color,
 * then at 2d - w in the water color, leaving a ring of width w at d; the
 * clip drops the half on land. */
export function drawShoreLines(
  ctx: DrawingContext,
  loops: Polygon[],
  shore: Point[][],
  waterColor: string,
  lineColor: string,
  smallLake: boolean,
): void {
  if (shore.length === 0) return;
  ctx.save();
  traceLoops(ctx, loops);
  ctx.clip("evenodd");
  ctx.lineJoin = "round";
  for (const [d, alpha, dash] of smallLake ? SHORE_LINES.slice(-1) : SHORE_LINES) {
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = lineColor;
    ctx.lineWidth = 2 * d + SHORE_LINE_WIDTH;
    ctx.lineCap = "butt";
    ctx.setLineDash(dash);
    strokeChains(ctx, shore);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = waterColor;
    ctx.lineWidth = 2 * d - SHORE_LINE_WIDTH;
    ctx.lineCap = "round";
    ctx.setLineDash([]);
    strokeChains(ctx, shore);
  }
  ctx.restore();
}

/** One dark ink for the coast and the river banks, as hand-drawn maps. */
export const INK_COLOR = "#2b2a20";
export const RIVER_BANK_WIDTH = 0.8;
const COAST_INK_WIDTH = 1.6;

/** One path with round joins: pieces of varying width left steps and blobs
 * where they met. */
export function drawCoastInk(ctx: DrawingContext, shore: Point[][]): void {
  if (shore.length === 0) return;
  ctx.save();
  ctx.strokeStyle = INK_COLOR;
  ctx.lineWidth = COAST_INK_WIDTH;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  strokeChains(ctx, shore);
  ctx.restore();
}

export function drawWaves(ctx: DrawingContext, waves: ScatterMark[], color: string): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.globalAlpha = 0.45;
  ctx.lineWidth = 1.1;
  ctx.lineCap = "round";
  ctx.beginPath();
  for (const { x, y, scale } of waves) {
    const half = 5 * scale;
    ctx.moveTo(x - half, y);
    ctx.quadraticCurveTo(x - half / 2, y - 3 * scale, x, y);
    ctx.quadraticCurveTo(x + half / 2, y + 3 * scale, x + half, y);
  }
  ctx.stroke();
  ctx.restore();
}
