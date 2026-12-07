// Each element stays inside its own region, so they are drawn with the flat
// biomes, in y order, without the relief's depth sort.
import { drawForest, type Tree } from "./forest";
import type { ScatterMark } from "./scatter";
import type { DrawingContext } from "../drawingContext";

export type ScatterKind = "swampTrees" | "desertPlants" | "plainTrees";

const PLAIN_GROUPS: readonly (readonly [number, number][])[] = [
  [[0, 0]],
  [[-4, -1], [4, 1]],
  [[0, -3], [-5, 1], [5, 2]],
];

/** Desert starts at 0.61: this keeps cacti off its cool fringe. */
const CACTUS_MIN_TEMPERATURE = 0.64;

function deadTree(ctx: DrawingContext, x: number, y: number, s: number, color: string): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.3 * s;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + 0.5 * s, y - 9 * s);
  ctx.moveTo(x + 0.2 * s, y - 4.5 * s);
  ctx.lineTo(x - 4 * s, y - 8 * s);
  ctx.moveTo(x + 0.4 * s, y - 7 * s);
  ctx.lineTo(x + 4 * s, y - 10 * s);
  ctx.moveTo(x + 0.5 * s, y - 8.5 * s);
  ctx.lineTo(x - 1.5 * s, y - 11 * s);
  ctx.stroke();
}

export function drawScatterElements(
  ctx: DrawingContext,
  kind: ScatterKind,
  elements: ScatterMark[],
  color: string,
  outlineColor: string,
): void {
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const element of elements) ELEMENT_DRAWERS[kind](ctx, element, color, outlineColor);
  ctx.restore();
}

const ELEMENT_DRAWERS: Record<
  ScatterKind,
  (ctx: DrawingContext, element: ScatterMark, color: string, outlineColor: string) => void
> = {
  // Dead trees in the lighter fill: dark lines vanish on the swamp's ground.
  swampTrees: (ctx, { x, y, scale: s, variant }, color, outlineColor) => {
    if (variant < 0.5) {
      deadTree(ctx, x, y, s, color);
      return;
    }
    ctx.beginPath();
    ctx.moveTo(x - 6 * s, y - 2 * s);
    ctx.quadraticCurveTo(x - 5 * s, y - 11 * s, x, y - 11 * s);
    ctx.quadraticCurveTo(x + 5 * s, y - 11 * s, x + 6 * s, y - 2 * s);
    ctx.lineTo(x + 3 * s, y - 4 * s);
    ctx.lineTo(x, y - 2 * s);
    ctx.lineTo(x - 3 * s, y - 4 * s);
    ctx.closePath();
    ctx.strokeStyle = outlineColor;
    ctx.lineWidth = 1.6 * s;
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 0.8 * s;
    ctx.beginPath();
    for (const dx of [-4, -1.5, 1.5, 4]) {
      ctx.moveTo(x + dx * s, y - 6 * s);
      ctx.lineTo(x + dx * 1.1 * s, y - 1 * s);
    }
    ctx.stroke();
  },
  desertPlants: (ctx, { x, y, scale: s, variant, temperature }, color, outlineColor) => {
    if (variant >= 0.65 || (temperature ?? 1) < CACTUS_MIN_TEMPERATURE) {
      deadTree(ctx, x, y, s, outlineColor);
      return;
    }
    const cactus = () => {
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x, y - 11 * s);
      ctx.moveTo(x, y - 4.5 * s);
      ctx.lineTo(x - 3 * s, y - 4.5 * s);
      ctx.lineTo(x - 3 * s, y - 8 * s);
      ctx.moveTo(x, y - 6 * s);
      ctx.lineTo(x + 3 * s, y - 6 * s);
      ctx.lineTo(x + 3 * s, y - 9.5 * s);
    };
    ctx.strokeStyle = outlineColor;
    ctx.lineWidth = 3.4 * s;
    cactus();
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2 * s;
    cactus();
    ctx.stroke();
  },
  plainTrees: (ctx, { x, y, scale: s, variant }, color, outlineColor) => {
    if (variant >= 0.5) return;
    const group = PLAIN_GROUPS[variant < 0.25 ? 0 : variant < 0.4 ? 1 : 2];
    const trees: Tree[] = group.map(([dx, dy]) => ({
      x: x + dx * s,
      y: y + dy * s,
      scale: 0.6 * s,
      rotation: 0,
      alt: false,
    }));
    drawForest(ctx, trees, "broadleaf", color, outlineColor);
  },
};
