// The illustrated-map convention (Perilous Shores): one solid mass, with
// outlined trees along its front (downward) edges and plain ones along the
// back. Sampling only those bands keeps the tree count proportional to the
// perimeter, not the area.
import { signedArea, type Point, type Polygon } from "../../domain/layout";
import { stableSample } from "../sampling/stableSample";
import { blurredLayer, type DrawingContext } from "../drawingContext";
import { fillLoops, traceLoops } from "./fillLoops";

export interface Tree {
  x: number;
  y: number;
  scale: number;
  rotation: number;
  alt: boolean;
}

export interface ForestPlacement {
  trees: Tree[];
  backTrees: Tree[];
  /** Inset by MASS_INSET, leaving a thin margin of the lighter ground. */
  massFill: Polygon[];
  /** Open polylines: joined borders are not outlined. */
  massOutline: Point[][];
}

export interface ForestPlacementParams {
  worldSeed: number;
  /** The viewport offset: trees are fixed to map positions (stableSample). */
  origin: Point;
  /** The only control of how many trees appear. */
  minSpacing?: number;
  sizeScale?: number;
  altChance?: number;
  /** Vertices ("x,y") on borders joined to a neighbouring forest or on the
   * map's frame: there the mass runs to the border, with no trees and no
   * outline. */
  joined?: Set<string>;
}

const DEFAULT_MIN_SPACING = 10;
const BAND_WIDTH = 12;

/** The bands are thinner than the spacing, and a field cut to a thin band
 * holds fewer points than a band packed on its own: these tighter spacings
 * give back the tree counts of the per-region sampler this replaced
 * (measured on five maps, front 56% and back 38% before). */
const FRONT_FIELD_SPACING = 0.75;
const BACK_FIELD_SPACING = 0.61;

/** Nearly 0, so the slanted lower sides of a region get trees too. */
const UPWARD_THRESHOLD = 0.05;

export function placeForestTrees(loops: Polygon[], params: ForestPlacementParams): ForestPlacement {
  const { worldSeed, origin } = params;
  // `??`, not a spread: a style without its own spacing passes undefined.
  const minSpacing = params.minSpacing ?? DEFAULT_MIN_SPACING;
  const sizeScale = params.sizeScale ?? 1;
  const altChance = params.altChance ?? 0;
  if (loops.length === 0) return { trees: [], backTrees: [], massFill: [], massOutline: [] };

  // A hole winds the other way: its front and back flip.
  const outerSign = signOfLargestLoop(loops);

  // Trees are sampled from the inset loop, so none stands in neighbouring
  // water. A hole is pushed outward, so the mass recedes from a lake inside.
  const joinedFlags = loops.map((loop) => loop.map((p) => params.joined?.has(`${p.x},${p.y}`) ?? false));
  const joinedPoints = loops.flatMap((loop, l) => loop.filter((_, i) => joinedFlags[l][i]));
  const distanceToJoined = joinedPoints.length > 0 ? nearJoinedDistance(joinedPoints) : null;
  const insetLoops = loops.map((loop, l) => {
    const sign = (signedArea(loop) >= 0 ? 1 : -1) === outerSign ? 1 : -1;
    return insetLoop(loop, (p, i) => sign * MASS_INSET * joinTaper(p, joinedFlags[l][i], distanceToJoined));
  });
  const onJoin = (l: number, i: number) => joinedFlags[l][i] && joinedFlags[l][(i + 1) % loops[l].length];

  const frontBands = edgeBands(insetLoops, BAND_WIDTH, "down", outerSign, onJoin);
  // Neighbouring quads overlap: even-odd would carve gaps.
  const frontCandidates = stableSample(frontBands, {
    worldSeed,
    tag: "forest-front",
    minDistance: minSpacing * FRONT_FIELD_SPACING,
    origin,
    combine: "union",
  });

  const trees: Tree[] = frontCandidates.map((p) => ({
    x: p.x,
    y: p.y,
    scale: (0.7 + p.rand() * 0.6) * sizeScale,
    rotation: (p.rand() - 0.5) * 0.35, // small tilt, ±~10deg
    alt: p.rand() < altChance,
  }));
  trees.sort((a, b) => a.y - b.y);

  const backBands = edgeBands(insetLoops, BAND_WIDTH * 0.7, "up", outerSign, onJoin);
  const backCandidates = stableSample(backBands, {
    worldSeed,
    tag: "forest-back",
    minDistance: minSpacing * 1.6 * BACK_FIELD_SPACING,
    origin,
    combine: "union",
  });
  const backTrees: Tree[] = backCandidates.map((p) => {
    const scale = (0.55 + p.rand() * 0.5) * sizeScale;
    return {
      x: p.x,
      // Just enough for the canopy to poke over the inset edge.
      y: p.y - TREE_SIZE * 0.25 * scale,
      scale,
      rotation: (p.rand() - 0.5) * 0.35,
      alt: p.rand() < altChance,
    };
  });

  const massFill = insetLoops;
  const massOutline = insetLoops.flatMap((loop, l) => outlineRuns(loop, (i) => onJoin(l, i)));

  return { trees, backTrees, massFill, massOutline };
}

const MASS_INSET = 10;
/** So the mass narrows into the join instead of stepping. */
const JOIN_TAPER = 16;

/** The distance to the nearest joined vertex: exact under JOIN_TAPER, and
 * Infinity or a farther one past it, all joinTaper reads. A grid of
 * JOIN_TAPER cells: every vertex against every joined one took over a
 * second at 160 x 160. */
function nearJoinedDistance(joinedPoints: Point[]): (p: Point) => number {
  const cellOf = (x: number, y: number) => `${Math.floor(x / JOIN_TAPER)},${Math.floor(y / JOIN_TAPER)}`;
  const grid = new Map<string, Point[]>();
  for (const q of joinedPoints) {
    const key = cellOf(q.x, q.y);
    const bucket = grid.get(key);
    if (bucket) bucket.push(q);
    else grid.set(key, [q]);
  }
  return (p) => {
    let min = Infinity;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (const q of grid.get(cellOf(p.x + dx * JOIN_TAPER, p.y + dy * JOIN_TAPER)) ?? []) {
          min = Math.min(min, Math.hypot(p.x - q.x, p.y - q.y));
        }
      }
    }
    return min;
  };
}

function joinTaper(p: Point, isJoined: boolean, distanceToJoined: ((p: Point) => number) | null): number {
  if (isJoined) return 0;
  if (!distanceToJoined) return 1;
  const t = Math.min(1, distanceToJoined(p) / JOIN_TAPER);
  return t * t * (3 - 2 * t);
}

function outlineRuns(loop: Polygon, skip: (i: number) => boolean): Point[][] {
  const n = loop.length;
  if (n < 2) return [];
  const start = loop.findIndex((_, i) => skip((i - 1 + n) % n) && !skip(i));
  if (start === -1) return skip(0) ? [] : [[...loop, loop[0]]];
  const runs: Point[][] = [];
  let run: Point[] = [];
  for (let k = 0; k < n; k++) {
    const i = (start + k) % n;
    if (skip(i)) {
      if (run.length > 0) runs.push(run);
      run = [];
      continue;
    }
    if (run.length === 0) run.push(loop[i]);
    run.push(loop[(i + 1) % n]);
  }
  if (run.length > 0) runs.push(run);
  return runs;
}

/** A cheap inset along the averaged normals: good enough for a thin
 * margin, and it cannot collapse a small region. */
function insetLoop(loop: Polygon, distance: (p: Point, i: number) => number): Polygon {
  const n = loop.length;
  if (n < 3) return loop;
  const orientationSign = signedArea(loop) >= 0 ? 1 : -1;

  return loop.map((curr, i) => {
    const prev = loop[(i - 1 + n) % n];
    const next = loop[(i + 1) % n];

    const inwardNormal = (a: Point, b: Point) => {
      const dx = b.x - a.x, dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len === 0) return { x: 0, y: 0 };
      return { x: (-dy / len) * orientationSign, y: (dx / len) * orientationSign };
    };

    const n1 = inwardNormal(prev, curr);
    const n2 = inwardNormal(curr, next);
    const avgX = n1.x + n2.x, avgY = n1.y + n2.y;
    const avgLen = Math.hypot(avgX, avgY);
    if (avgLen === 0) return curr;

    const d = distance(curr, i);
    return { x: curr.x + (avgX / avgLen) * d, y: curr.y + (avgY / avgLen) * d };
  });
}

function signOfLargestLoop(loops: Polygon[]): number {
  let maxArea = -Infinity;
  let sign = 1;
  for (const loop of loops) {
    const area = signedArea(loop);
    if (Math.abs(area) > maxArea) {
      maxArea = Math.abs(area);
      sign = area >= 0 ? 1 : -1;
    }
  }
  return sign;
}

/** A hole's outward normal points into the forest around it, so its top
 * edge is a front edge: `outerSign` flips the test. */
function edgeBands(
  loops: Polygon[],
  bandWidth: number,
  direction: "down" | "up",
  outerSign: number,
  skip: (loopIndex: number, edgeIndex: number) => boolean,
): Polygon[] {
  const sign = direction === "down" ? 1 : -1;
  const bands: Polygon[] = [];
  loops.forEach((loop, l) => {
    if (loop.length < 3) return;
    const loopSign = signedArea(loop) >= 0 ? 1 : -1;
    const isHole = loopSign !== outerSign;
    const orientationSign = (loopSign as number) * (isHole ? -1 : 1);

    for (let i = 0; i < loop.length; i++) {
      if (skip(l, i)) continue;
      const a = loop[i];
      const b = loop[(i + 1) % loop.length];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len === 0) continue;

      const nx = (dy / len) * orientationSign;
      const ny = (-dx / len) * orientationSign;
      if (ny * sign <= UPWARD_THRESHOLD) continue; // not clearly facing this direction

      // Inward of the inset edge, so no tree lands past the region's real edge.
      const inX = nx * bandWidth;
      const inY = ny * bandWidth;
      bands.push([
        { x: a.x, y: a.y },
        { x: b.x, y: b.y },
        { x: b.x - inX, y: b.y - inY },
        { x: a.x - inX, y: a.y - inY },
      ]);
    }
  });
  return bands;
}

const TREE_SIZE = 14;

const CANOPY_LOBES: readonly [number, number, number][] = [
  [0, -TREE_SIZE * 0.42, TREE_SIZE * 0.38],
  [-TREE_SIZE * 0.32, -TREE_SIZE * 0.18, TREE_SIZE * 0.3],
  [TREE_SIZE * 0.32, -TREE_SIZE * 0.18, TREE_SIZE * 0.3],
];
const TRUNK_HALF_WIDTH = TREE_SIZE * 0.07;
const TRUNK_TOP = TREE_SIZE * 0.02;
const TRUNK_BOTTOM = TREE_SIZE * 0.32;

// [apexY, baseY, half-width] per tier.
const CONIFER_TIERS: readonly [number, number, number][] = [
  [-TREE_SIZE * 0.9, -TREE_SIZE * 0.45, TREE_SIZE * 0.2],
  [-TREE_SIZE * 0.66, -TREE_SIZE * 0.18, TREE_SIZE * 0.27],
  [-TREE_SIZE * 0.42, TREE_SIZE * 0.1, TREE_SIZE * 0.34],
];
const CONIFER_TRUNK_HALF_WIDTH = TREE_SIZE * 0.06;

const JUNGLE_LOBES: readonly [number, number, number][] = [
  [TREE_SIZE * 0.02, -TREE_SIZE * 0.52, TREE_SIZE * 0.34],
  [-TREE_SIZE * 0.38, -TREE_SIZE * 0.34, TREE_SIZE * 0.28],
  [TREE_SIZE * 0.4, -TREE_SIZE * 0.3, TREE_SIZE * 0.26],
  [-TREE_SIZE * 0.2, -TREE_SIZE * 0.14, TREE_SIZE * 0.26],
  [TREE_SIZE * 0.22, -TREE_SIZE * 0.12, TREE_SIZE * 0.25],
];

const PALM_CROWN = { x: TREE_SIZE * 0.06, y: -TREE_SIZE * 0.6 };
const PALM_FRONDS: readonly [number, number][] = [
  [-TREE_SIZE * 0.5, TREE_SIZE * 0.08],
  [-TREE_SIZE * 0.42, -TREE_SIZE * 0.26],
  [-TREE_SIZE * 0.12, -TREE_SIZE * 0.4],
  [TREE_SIZE * 0.2, -TREE_SIZE * 0.38],
  [TREE_SIZE * 0.46, -TREE_SIZE * 0.2],
  [TREE_SIZE * 0.52, TREE_SIZE * 0.12],
];

export type TreeShape = "broadleaf" | "conifer" | "jungle" | "palm";

const TREE_SHAPES: Record<TreeShape, (ctx: DrawingContext) => void> = {
  broadleaf: (ctx) => {
    for (const [cx, cy, r] of CANOPY_LOBES) {
      ctx.moveTo(cx + r, cy);
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
    }
    ctx.rect(-TRUNK_HALF_WIDTH, TRUNK_TOP, TRUNK_HALF_WIDTH * 2, TRUNK_BOTTOM - TRUNK_TOP);
  },
  conifer: (ctx) => {
    for (const [apexY, baseY, halfWidth] of CONIFER_TIERS) {
      ctx.moveTo(0, apexY);
      ctx.lineTo(halfWidth, baseY);
      ctx.lineTo(-halfWidth, baseY);
      ctx.closePath();
    }
    ctx.rect(-CONIFER_TRUNK_HALF_WIDTH, TREE_SIZE * 0.1, CONIFER_TRUNK_HALF_WIDTH * 2, TREE_SIZE * 0.2);
  },
  jungle: (ctx) => {
    for (const [cx, cy, r] of JUNGLE_LOBES) {
      ctx.moveTo(cx + r, cy);
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
    }
    ctx.rect(-TRUNK_HALF_WIDTH, TRUNK_TOP, TRUNK_HALF_WIDTH * 2, TRUNK_BOTTOM - TRUNK_TOP);
  },
  palm: (ctx) => {
    const { x: cx, y: cy } = PALM_CROWN;
    ctx.moveTo(-TREE_SIZE * 0.05, TRUNK_BOTTOM);
    ctx.quadraticCurveTo(-TREE_SIZE * 0.16, -TREE_SIZE * 0.1, cx - TREE_SIZE * 0.03, cy);
    ctx.lineTo(cx + TREE_SIZE * 0.03, cy);
    ctx.quadraticCurveTo(-TREE_SIZE * 0.06, -TREE_SIZE * 0.1, TREE_SIZE * 0.05, TRUNK_BOTTOM);
    ctx.closePath();
    for (const [dx, dy] of PALM_FRONDS) {
      const midX = cx + dx * 0.5;
      const midY = cy + dy * 0.5 - TREE_SIZE * 0.12;
      const nx = -dy * 0.09;
      const ny = dx * 0.09;
      ctx.moveTo(cx, cy);
      ctx.quadraticCurveTo(midX + nx, midY + ny, cx + dx, cy + dy);
      ctx.quadraticCurveTo(midX - nx, midY - ny, cx, cy);
      ctx.closePath();
    }
  },
};

/** Stroked first at double width, then filled on top, so the fill hides the
 * seams between lobes and only the outer edge shows. */
function drawTree(
  ctx: DrawingContext,
  tree: Tree,
  shape: TreeShape,
  color: string,
  outlineColor?: string,
): void {
  ctx.save();
  ctx.translate(tree.x, tree.y);
  ctx.rotate(tree.rotation);
  ctx.scale(tree.scale, tree.scale);

  const drawSilhouette = () => {
    ctx.beginPath();
    TREE_SHAPES[shape](ctx);
  };

  if (outlineColor) {
    ctx.strokeStyle = outlineColor;
    ctx.lineWidth = TREE_SIZE * 0.07;
    ctx.lineJoin = "round";
    drawSilhouette();
    ctx.stroke();
  }

  ctx.fillStyle = color;
  drawSilhouette();
  ctx.fill();

  ctx.restore();
}

const MASS_OUTLINE_WIDTH = 1.6;

/** Every shape is stroked first, then all filled, so one outline runs around
 * the union and never between a tree and the mass. */
export function drawForestMass(
  ctx: DrawingContext,
  massLoops: Polygon[],
  massOutline: Point[][],
  backTrees: Tree[],
  shape: TreeShape,
  color: string,
  outlineColor: string,
  altShape?: TreeShape,
  blend: { loops: Polygon[]; color: string }[] = [],
): void {
  const traceMass = () => traceLoops(ctx, massLoops);
  const eachTree = (paint: () => void) => {
    for (const tree of backTrees) {
      ctx.save();
      ctx.translate(tree.x, tree.y);
      ctx.rotate(tree.rotation);
      ctx.scale(tree.scale, tree.scale);
      ctx.beginPath();
      TREE_SHAPES[tree.alt && altShape ? altShape : shape](ctx);
      paint();
      ctx.restore();
    }
  };

  ctx.save();
  ctx.strokeStyle = outlineColor;
  ctx.lineJoin = "round";
  ctx.lineWidth = MASS_OUTLINE_WIDTH;
  ctx.lineCap = "round";
  ctx.beginPath();
  for (const run of massOutline) {
    ctx.moveTo(run[0].x, run[0].y);
    for (let i = 1; i < run.length; i++) ctx.lineTo(run[i].x, run[i].y);
  }
  ctx.stroke();
  ctx.lineWidth = TREE_SIZE * 0.07;
  eachTree(() => ctx.stroke());

  ctx.fillStyle = color;
  traceMass();
  ctx.fill("evenodd");
  eachTree(() => ctx.fill());

  // The joined masses, blurred, over this one: its color shades into theirs
  // across the join.
  if (blend.length > 0) {
    traceMass();
    ctx.clip("evenodd");
    blurredLayer(ctx, JOIN_BLUR, (layer) => {
      fillLoops(layer, massLoops, color);
      for (const other of blend) fillLoops(layer, other.loops, other.color);
    });
  }
  ctx.restore();
}

const JOIN_BLUR = 10;

export function drawForest(
  ctx: DrawingContext,
  trees: Tree[],
  shape: TreeShape,
  color: string,
  outlineColor?: string,
  altShape?: TreeShape,
): void {
  for (const tree of trees) {
    drawTree(ctx, tree, tree.alt && altShape ? altShape : shape, color, outlineColor);
  }
}
