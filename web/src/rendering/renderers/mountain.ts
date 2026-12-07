// A mountain region reads as one range: Poisson-sampled peaks, taller away
// from the edge, drawn in depth order.
import type { Point, Polygon } from "../../domain/layout";
import { clipAbove, clipSegment } from "../geometry/clip";
import { distanceToBoundary } from "../geometry/distanceToBoundary";
import { pointInPolygonWithHoles } from "../geometry/pointInPolygon";
import { stableSample } from "../sampling/stableSample";
import type { DrawingContext } from "../drawingContext";

export interface Peak {
  x: number;
  y: number;
  height: number;
  width: number;
  /** Baked in at placement, so redrawing yields the same silhouette. From the
   * apex down the right side to the front foot (index FOOT) and back up. */
  outline: Point[];
  hatchLines: [Point, Point][];
  /** The engraved lines on the shaded right face. */
  faceHatch: [Point, Point][];
  snow: Point[];
  /** The snow on the right face. */
  snowShade: Point[];
}

export interface PeakColors {
  base: string;
  shade: string;
  outline: string;
  snow: string;
  snowShade: string;
}

export interface MountainPlacementParams {
  worldSeed: number;
  /** The viewport offset: peaks are fixed to map positions (stableSample). */
  origin: Point;
  temperatureAt?: (p: Point) => number;
}

const PLACEMENT = {
  /** 12 left bare ground between the bases once peaks became narrower. */
  minSpacing: 9,
  maxHeight: 22,
  /** Closer to the edge than this, peaks shrink toward foothill size. */
  interiorDistance: 24,
  /** Height and width shrink together, so a foothill is a small mountain, not
   * a squashed one. Below 0.5 the ground showed along the range's edge. */
  foothillFraction: 0.5,
};

export function placeMountainPeaks(loops: Polygon[], params: MountainPlacementParams): Peak[] {
  const { worldSeed, origin, temperatureAt } = params;
  const { minSpacing, maxHeight, interiorDistance, foothillFraction } = PLACEMENT;
  if (loops.length === 0) return [];

  const candidates = stableSample(loops, { worldSeed, tag: "peaks", minDistance: minSpacing, origin });

  const buildPeak = (p: Point, heightFraction: number, rand: () => number): Peak | null => {
    const height = maxHeight * heightFraction * (0.85 + rand() * 0.3);
    // Width proportional to height keeps every peak the same shape.
    const fullWidth = height * (0.55 + rand() * 0.3);
    const fullOutline = buildPeakOutline(p.x, p.y, height, fullWidth, rand);
    // The peak may rise over the region behind it, but its base stands on its
    // own ground.
    const scale = baseFitScale(fullOutline, loops);
    if (scale === 0) return null;
    const foot = fullOutline[FOOT];
    const outline = fullOutline.map((q) => ({ x: foot.x + (q.x - foot.x) * scale, y: foot.y + (q.y - foot.y) * scale }));
    const width = fullWidth * scale;
    const hatchLines = buildHatchLines(outline, rand).flatMap(([a, b]) => clipSegment(a, b, outline));
    const face = outline.slice(0, FOOT + 1);
    const faceHatch = buildFaceHatch(outline, width).flatMap(([a, b]) => clipSegment(a, b, face));
    const cap = temperatureAt ? snowCapFraction(heightFraction, temperatureAt(p)) : 0;
    const snowLine = cap > 0 ? buildSnowLine(outline[0], p.x, height * scale, width, cap, rand) : null;
    const snow = snowLine ? clipAbove(outline, snowLine) : [];
    const snowShade = snowLine ? clipAbove(face, snowLine) : [];
    return { x: p.x, y: p.y, height: height * scale, width, outline, hatchLines, faceHatch, snow, snowShade };
  };

  const peaks: Peak[] = [];
  for (const p of candidates) {
    const t = Math.min(1, distanceToBoundary(p, loops, interiorDistance) / interiorDistance);
    const peak = buildPeak(p, foothillFraction + (1 - foothillFraction) * t, p.rand);
    if (peak) peaks.push(peak);
  }

  // Foothills fill the edge band where the main peaks' bases leave ground
  // showing.
  const foothills = stableSample(loops, { worldSeed, tag: "foothills", minDistance: minSpacing * FOOTHILL_SPACING, origin });
  for (const q of foothills) {
    if (distanceToBoundary(q, loops, interiorDistance * FOOTHILL_BAND) >= interiorDistance * FOOTHILL_BAND) continue;
    const peak = buildPeak(q, foothillFraction * FOOTHILL_HEIGHT, q.rand);
    if (peak) peaks.push(peak);
  }

  // Painter's algorithm: nearer (larger y) peaks overlap farther ones.
  return peaks.sort((a, b) => a.y - b.y);
}

const FOOTHILL_SPACING = 0.6;
const FOOTHILL_HEIGHT = 0.6;
const FOOTHILL_BAND = 0.5;

const BASE_MARGIN = 2;
const SHRINK = 0.8;
const MAX_SHRINKS = 3;

function baseFitScale(outline: Point[], loops: Polygon[]): number {
  const foot = outline[FOOT];
  const left = outline[FOOT + 1];
  const right = outline[FOOT - 1];
  const mid = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const base = [left, mid(left, foot), mid(foot, right), right];
  if (!pointInPolygonWithHoles(foot, loops)) return 0;
  for (let k = 0, scale = 1; k <= MAX_SHRINKS; k++, scale *= SHRINK) {
    const fits = base.every((q) => {
      const s = { x: foot.x + (q.x - foot.x) * scale, y: foot.y + (q.y - foot.y) * scale };
      return pointInPolygonWithHoles(s, loops) && distanceToBoundary(s, loops, BASE_MARGIN) >= BASE_MARGIN;
    });
    if (fits) return scale;
  }
  return 0;
}

/** procgen.SnowPeakMaxTemperature. */
const SNOW_PEAK_MAX_TEMPERATURE = 0.2;
/** Thinner caps read as a stray white pixel. */
const MIN_SNOW_CAP = 0.1;
const MAX_SNOW_CAP = 0.6;

/** A mountain just warmer than the snow-peak threshold gets snow only on its
 * tallest peaks, so the change to snow peak is gradual. */
export function snowCapFraction(heightFraction: number, temperature: number): number {
  const cold = (SNOW_PEAK_MAX_TEMPERATURE - temperature) / SNOW_PEAK_MAX_TEMPERATURE;
  const cap = Math.min(MAX_SNOW_CAP, 0.45 * heightFraction + 0.6 * cold);
  return cap < MIN_SNOW_CAP ? 0 : cap;
}

/** The snow's lower edge, left to right and wider than the peak. */
function buildSnowLine(apex: Point, x: number, height: number, width: number, cap: number, rand: () => number): Point[] {
  const lineY = apex.y + height * cap;
  const left = x - width * 1.4;
  const right = x + width * 1.4;
  const steps = 3 + Math.floor(rand() * 3);
  const zigzag: Point[] = [];
  for (let i = steps + 1; i >= 0; i--) {
    const dip = i % 2 === 0 ? 0.5 + rand() * 0.5 : -(0.3 + rand() * 0.4);
    zigzag.push({ x: left + ((right - left) * i) / (steps + 1), y: lineY + dip * height * 0.08 });
  }
  return zigzag.reverse();
}

const SLOPE_STEPS = 4;

/** A cumulative random walk down each slope reads as uneven rock;
 * independent jitter reads as a shaky straight line. */
function buildPeakOutline(x: number, y: number, height: number, width: number, rand: () => number): Point[] {
  const apex: Point = { x: x + (rand() * 2 - 1) * width * 0.15, y: y - height };
  // Seen from above at an angle: the base is a shallow V with the front foot
  // on the anchor's row, so depth sorting by y still holds.
  const backY = y - width * BASE_DEPTH;
  const leftCorner: Point = { x: x - width * (1 + (rand() * 2 - 1) * 0.2), y: backY };
  const rightCorner: Point = { x: x + width * (1 + (rand() * 2 - 1) * 0.2), y: backY };
  const foot: Point = { x: x + (rand() * 2 - 1) * width * 0.25, y };

  const rightSide = walkSlope(apex, rightCorner, width, rand);
  const leftSide = walkSlope(apex, leftCorner, width, rand).reverse();

  return [apex, ...rightSide, rightCorner, foot, leftCorner, ...leftSide];
}

const BASE_DEPTH = 0.35;

export const FOOT = 2 + SLOPE_STEPS;

function walkSlope(from: Point, to: Point, width: number, rand: () => number): Point[] {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  const perpX = len === 0 ? 0 : -dy / len;
  const perpY = len === 0 ? 0 : dx / len;

  const points: Point[] = [];
  let drift = 0;
  for (let i = 1; i <= SLOPE_STEPS; i++) {
    const t = i / (SLOPE_STEPS + 1);
    drift += (rand() * 2 - 1) * width * 0.1;
    points.push({
      x: from.x + dx * t + perpX * drift,
      y: from.y + dy * t + perpY * drift,
    });
  }
  return points;
}

const HATCH_COUNT_PER_SIDE = 3;

function buildHatchLines(outline: Point[], rand: () => number): [Point, Point][] {
  const apex = outline[0];
  const rightSide = outline.slice(1, 1 + SLOPE_STEPS);
  const leftSide = outline.slice(FOOT + 2).reverse();
  const lines: [Point, Point][] = [];

  for (const side of [rightSide, leftSide]) {
    if (side.length === 0) continue;
    for (let h = 0; h < HATCH_COUNT_PER_SIDE; h++) {
      // Skips the apex, where a hatch would float above the peak.
      const t = (h + 1) / (HATCH_COUNT_PER_SIDE + 1);
      const idx = Math.min(side.length - 1, Math.floor(t * side.length));
      const anchor = side[idx];
      const dx = anchor.x - apex.x;
      const dy = anchor.y - apex.y;
      const len = Math.hypot(dx, dy) || 1;
      const strokeLen = len * (0.18 + rand() * 0.12);
      const jitter = (rand() * 2 - 1) * len * 0.08;
      const end: Point = {
        x: anchor.x - (dx / len) * jitter + (dx / len) * strokeLen * 0.3,
        y: anchor.y + strokeLen,
      };
      lines.push([anchor, end]);
    }
  }
  return lines;
}

function pathFromPoints(ctx: DrawingContext, points: Point[]): void {
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
  ctx.closePath();
}

const FACE_HATCH_SPACING = 1.7;

/** Lines parallel to the slope, as engraved maps shade a mountain; long
 * enough to cross the whole right face, which then cuts them. */
function buildFaceHatch(outline: Point[], width: number): [Point, Point][] {
  const apex = outline[0];
  const corner = outline[1 + SLOPE_STEPS];
  const dx = corner.x - apex.x, dy = corner.y - apex.y;
  const len = Math.hypot(dx, dy);
  if (len === 0) return [];
  const ux = dx / len, uy = dy / len;
  const foot = outline[FOOT];
  let nx = -uy, ny = ux;
  if ((foot.x - apex.x) * nx + (foot.y - apex.y) * ny < 0) {
    nx = -nx;
    ny = -ny;
  }
  const lines: [Point, Point][] = [];
  for (let k = 0; k * FACE_HATCH_SPACING < width * 1.5; k++) {
    const ox = apex.x + nx * k * FACE_HATCH_SPACING, oy = apex.y + ny * k * FACE_HATCH_SPACING;
    lines.push([{ x: ox - ux * len * 0.2, y: oy - uy * len * 0.2 }, { x: ox + ux * len * 1.2, y: oy + uy * len * 1.2 }]);
  }
  return lines;
}

function strokeSegments(ctx: DrawingContext, segments: [Point, Point][]): void {
  ctx.beginPath();
  for (const [from, to] of segments) {
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
  }
  ctx.stroke();
}

function drawPeak(ctx: DrawingContext, peak: Peak, colors: PeakColors): void {
  ctx.save();
  pathFromPoints(ctx, peak.outline);
  ctx.strokeStyle = colors.outline;
  ctx.lineWidth = peak.width * 0.06;
  ctx.lineJoin = "round";
  ctx.stroke();
  ctx.fillStyle = colors.base;
  ctx.fill();

  pathFromPoints(ctx, peak.outline.slice(0, FOOT + 1));
  ctx.fillStyle = colors.shade;
  ctx.fill();
  ctx.lineWidth = 0.55;
  ctx.globalAlpha = 0.7;
  strokeSegments(ctx, peak.faceHatch);
  ctx.globalAlpha = 1;

  ctx.beginPath();
  ctx.moveTo(peak.outline[0].x, peak.outline[0].y);
  ctx.lineTo(peak.outline[FOOT].x, peak.outline[FOOT].y);
  ctx.lineWidth = Math.max(0.6, peak.width * 0.04);
  ctx.lineCap = "round";
  ctx.stroke();

  ctx.lineWidth = Math.max(0.6, peak.width * 0.035);
  strokeSegments(ctx, peak.hatchLines);

  if (peak.snow.length > 0) {
    pathFromPoints(ctx, peak.snow);
    ctx.fillStyle = colors.snow;
    ctx.fill();
  }
  if (peak.snowShade.length > 0) {
    pathFromPoints(ctx, peak.snowShade);
    ctx.fillStyle = colors.snowShade;
    ctx.fill();
  }
  ctx.restore();
}

/** Expects peaks depth-sorted, as placeMountainPeaks returns them. */
export function drawMountains(ctx: DrawingContext, peaks: Peak[], colors: PeakColors): void {
  for (const peak of peaks) {
    drawPeak(ctx, peak, colors);
  }
}
