// Turns a hex-edge boundary into an organic outline: sawtooth smoothing
// flattens the grid's zigzag (told apart from real corners by the turn
// sign, which alternates only along the zigzag), then each corner is
// rounded by a seeded amount. Every draw comes from a position, not from the
// order along the chain, so a border that grows or is walked the other way
// keeps its shape where its hexes did not change.
import { arcLengths, type Point, type Polygon } from "../../domain/layout";
import { mix, randomAt } from "../seededRandom";

function lerp(a: Point, b: Point, t: number): Point {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

function turnAngle(prev: Point, curr: Point, next: Point): number {
  const v1x = curr.x - prev.x, v1y = curr.y - prev.y;
  const v2x = next.x - curr.x, v2y = next.y - curr.y;
  return Math.atan2(v1x * v2y - v1y * v2x, v1x * v2x + v1y * v2y);
}

/** `closed` false is an open chain between two junctions: its ends never
 * move, so neighbouring chains still meet exactly. */
function sawtoothSmoothPass(polygon: Polygon, factor: number, closed: boolean): Polygon {
  const n = polygon.length;
  const turnAt = (i: number): number => {
    if (!closed && (i === 0 || i === n - 1)) return 0; // no defined turn at an open chain's own endpoints
    return turnAngle(polygon[(i - 1 + n) % n], polygon[i], polygon[(i + 1) % n]);
  };
  const turns = polygon.map((_, i) => turnAt(i));
  const out: Point[] = [];
  for (let i = 0; i < n; i++) {
    if (!closed && (i === 0 || i === n - 1)) {
      out.push(polygon[i]); // pinned endpoint — never moves
      continue;
    }
    const t = turns[i];
    const tPrev = turns[(i - 1 + n) % n];
    const tNext = turns[(i + 1) % n];
    const isSawtooth = t !== 0 && Math.sign(t) === -Math.sign(tPrev) && Math.sign(t) === -Math.sign(tNext);
    if (!isSawtooth) {
      out.push(polygon[i]);
      continue;
    }
    const prev = polygon[(i - 1 + n) % n];
    const curr = polygon[i];
    const next = polygon[(i + 1) % n];
    const mid = { x: (prev.x + next.x) / 2, y: (prev.y + next.y) / 2 };
    out.push(lerp(curr, mid, factor));
  }
  return out;
}

/** No rounding or displacement: it never pulls a boundary inward, so it is
 * safe up to a clip line. */
export function sawtoothSmooth(polygon: Polygon, iterations: number, factor: number, closed: boolean): Polygon {
  let out = polygon;
  for (let i = 0; i < iterations; i++) out = sawtoothSmoothPass(out, factor, closed);
  return out;
}

export interface OrganicBoundaryParams {
  seed: number;
  /** Fraction of the shorter edge each cut reaches, drawn per corner. Well
   * below 0.5, so the cuts never meet. */
  minCornerCut?: number;
  maxCornerCut?: number;
  cornerSegments?: number;
  /** How far the control point may relax toward the chord, so same-shaped
   * hexes do not round identically; never sharper than the original. */
  maxRelax?: number;
  smoothPasses?: number;
  smoothFactor?: number;
}

const DEFAULTS: Required<OrganicBoundaryParams> = {
  seed: 0,
  minCornerCut: 0.3,
  maxCornerCut: 0.48,
  cornerSegments: 6,
  maxRelax: 0.6,
  smoothPasses: 4,
  smoothFactor: 0.5,
};

function quadraticBezier(p0: Point, p1: Point, p2: Point, segments: number, out: Point[]): void {
  for (let s = 1; s <= segments; s++) {
    const t = s / segments;
    const mt = 1 - t;
    out.push({
      x: mt * mt * p0.x + 2 * mt * t * p1.x + t * t * p2.x,
      y: mt * mt * p0.y + 2 * mt * t * p1.y + t * t * p2.y,
    });
  }
}

export function organicDisplace(polygon: Polygon, params: OrganicBoundaryParams, closed = true): Polygon {
  if (polygon.length < 3) return polygon;
  const { seed, minCornerCut, maxCornerCut, cornerSegments, maxRelax, smoothPasses, smoothFactor } = {
    ...DEFAULTS,
    ...params,
  };
  const smoothedIn = sawtoothSmooth(polygon, smoothPasses, smoothFactor, closed);
  const n = smoothedIn.length;

  const rounded: Point[] = [];
  for (let i = 0; i < n; i++) {
    if (!closed && (i === 0 || i === n - 1)) {
      rounded.push(smoothedIn[i]); // pinned junction endpoint — never rounded
      continue;
    }
    const prev = smoothedIn[(i - 1 + n) % n];
    const curr = smoothedIn[i];
    const next = smoothedIn[(i + 1) % n];

    // By the hex corner, before smoothing moved it.
    const rand = randomAt(seed, polygon[i].x, polygon[i].y);
    const lenIn = Math.hypot(curr.x - prev.x, curr.y - prev.y);
    const lenOut = Math.hypot(next.x - curr.x, next.y - curr.y);
    const cutFraction = minCornerCut + rand() * (maxCornerCut - minCornerCut);
    const cut = Math.min(lenIn, lenOut) * Math.min(cutFraction, 0.49);

    const cutIn = lerp(curr, prev, lenIn === 0 ? 0 : cut / lenIn);
    const cutOut = lerp(curr, next, lenOut === 0 ? 0 : cut / lenOut);

    // Scaled by the turn, so near-straight vertices stay straight.
    const turnSharpness = Math.min(1, Math.abs(turnAngle(prev, curr, next)) / (Math.PI / 3));
    const relax = rand() * maxRelax * turnSharpness;
    const control = lerp(curr, lerp(cutIn, cutOut, 0.5), relax);

    rounded.push(cutIn);
    quadraticBezier(cutIn, control, cutOut, cornerSegments, rounded);
  }

  return sawtoothSmooth(rounded, 1, smoothFactor, closed);
}

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

function valueNoise2D(seed: number, cell: number): (x: number, y: number) => number {
  const at = (i: number, j: number) => (mix(seed ^ Math.imul(i, 0x27d4eb2d) ^ Math.imul(j, 0x165667b1)) / 4294967296) * 2 - 1;
  return (x, y) => {
    const fx = x / cell, fy = y / cell;
    const i = Math.floor(fx), j = Math.floor(fy);
    const u = smoothstep(fx - i), v = smoothstep(fy - j);
    const top = at(i, j) * (1 - u) + at(i + 1, j) * u;
    const bottom = at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u;
    return top * (1 - v) + bottom * v;
  };
}

const MIN_SAMPLE_GAP = 0.3;

/** Where the chain crosses a fixed grid of lines `spacing` apart, plus its
 * ends, as arc positions: samples that depend on the curve's place on the
 * map, not on where the chain starts. */
function gridCrossings(points: Point[], s: number[], spacing: number): number[] {
  const at = [0];
  for (let k = 0; k + 1 < points.length; k++) {
    const a = points[k], b = points[k + 1];
    const ts: number[] = [];
    for (const [p, q] of [[a.x, b.x], [a.y, b.y]]) {
      if (p === q) continue;
      const lo = Math.min(p, q), hi = Math.max(p, q);
      for (let line = Math.ceil(lo / spacing) * spacing; line < hi; line += spacing) {
        if (line > lo) ts.push((line - p) / (q - p));
      }
    }
    ts.sort((x, y) => x - y);
    for (const t of ts) {
      const q = s[k] + (s[k + 1] - s[k]) * t;
      // A crossing next to the last one, near a grid corner, would leave a
      // sliver whose normal points anywhere.
      if (q - at[at.length - 1] >= spacing * MIN_SAMPLE_GAP) at.push(q);
    }
  }
  const end = s[s.length - 1];
  if (at.length > 1 && end - at[at.length - 1] < spacing * MIN_SAMPLE_GAP) at.pop();
  at.push(end);
  return at;
}

/** Box averages along the arc, over the curve itself and not over its
 * samples, read at the arc positions `at` (in order). The window shrinks
 * toward both ends, so they stay pinned. */
function arcAverage(points: Point[], s: number[], at: number[], radius: number): Point[] {
  const total = s[s.length - 1];
  // The curve's integral from its start, vertex by vertex.
  const fx = [0], fy = [0];
  for (let k = 0; k + 1 < points.length; k++) {
    const len = s[k + 1] - s[k];
    fx.push(fx[k] + (len * (points[k].x + points[k + 1].x)) / 2);
    fy.push(fy[k] + (len * (points[k].y + points[k + 1].y)) / 2);
  }
  const reader = () => {
    let k = 0;
    return (q: number) => {
      while (k + 2 < s.length && s[k + 1] < q) k++;
      const len = s[k + 1] - s[k];
      const u = Math.max(0, q - s[k]);
      const f = len === 0 ? 0 : u / len;
      const x = points[k].x + (points[k + 1].x - points[k].x) * f;
      const y = points[k].y + (points[k + 1].y - points[k].y) * f;
      return { x, y, ix: fx[k] + (u * (points[k].x + x)) / 2, iy: fy[k] + (u * (points[k].y + y)) / 2 };
    };
  };
  const center = reader(), low = reader(), high = reader();
  return at.map((q) => {
    const r = Math.min(radius, q, total - q);
    const c = center(q);
    if (r <= 1e-9) return { x: c.x, y: c.y };
    const a = low(q - r), b = high(q + r);
    return { x: (b.ix - a.ix) / (2 * r), y: (b.iy - a.iy) / (2 * r) };
  });
}

/** Removes bumps narrower than the window and keeps the course. */
export function smoothChain(chain: Polygon, radius: number, passes = 3, spacing = 3): Polygon {
  if (chain.length < 3 || radius <= 0) return chain;
  let points: Point[] = chain;
  let s = arcLengths(points);
  // A curve crosses a grid 4/pi times per side length on average.
  let at = gridCrossings(points, s, (spacing * 4) / Math.PI);
  for (let pass = 0; pass < passes; pass++) {
    points = arcAverage(points, s, at, radius);
    s = arcLengths(points);
    at = s;
  }
  return points;
}

export interface WaveDisplaceParams {
  seed: number;
  wavelength?: number;
  /** Or one per point, from its position (0-1) along the boundary. */
  amplitude?: number | ((t: number) => number);
  /** 1 or -1, so a border bulges the same way whichever way it is walked. */
  side?: number;
}

const WAVE_DEFAULTS: Required<Omit<WaveDisplaceParams, "seed" | "side">> = {
  wavelength: 70,
  amplitude: 14,
};

/** Matches the old waves' average size: a 2D value noise read along a line
 * varies less than a 1D one. Capped at the amplitude, which thin strips rely
 * on. */
const NOISE_2D_MATCH = 1.16;

/** Sweeping curves several hexes wide, which corner rounding (bounded by one
 * hex edge) cannot produce. The offset is a smooth field read at each point,
 * so it does not depend on where the chain starts. */
export function waveDisplace(polygon: Polygon, params: WaveDisplaceParams, closed = true): Polygon {
  const n = polygon.length;
  if (n < 3) return polygon;
  const { seed, wavelength, amplitude } = { ...WAVE_DEFAULTS, ...params };
  const side = params.side ?? 1;
  const field = valueNoise2D(seed, wavelength);
  let total = 0;
  for (let i = 0; i + 1 < n; i++) total += Math.hypot(polygon[i + 1].x - polygon[i].x, polygon[i + 1].y - polygon[i].y);
  const amplitudeAt = typeof amplitude === "number" ? () => amplitude : amplitude;

  let arcLength = 0;
  const out: Point[] = [];
  for (let i = 0; i < n; i++) {
    if (!closed && (i === 0 || i === n - 1)) {
      out.push(polygon[i]); // pinned junction endpoint — never moves
      if (i < n - 1) arcLength += Math.hypot(polygon[i + 1].x - polygon[i].x, polygon[i + 1].y - polygon[i].y);
      continue;
    }
    const prev = polygon[(i - 1 + n) % n];
    const curr = polygon[i];
    const next = polygon[(i + 1) % n];

    // Averaged over both edges, so the direction does not jump at a vertex.
    const edgeNormal = (a: Point, b: Point) => {
      const dx = b.x - a.x, dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      return len === 0 ? { x: 0, y: 0 } : { x: dy / len, y: -dx / len };
    };
    const n1 = edgeNormal(prev, curr);
    const n2 = edgeNormal(curr, next);
    const avgX = n1.x + n2.x, avgY = n1.y + n2.y;
    const avgLen = Math.hypot(avgX, avgY);
    const normal = avgLen === 0 ? { x: 0, y: 0 } : { x: avgX / avgLen, y: avgY / avgLen };

    const value = Math.max(-1, Math.min(1, field(curr.x, curr.y) * NOISE_2D_MATCH));
    const offset = value * side * amplitudeAt(total === 0 ? 0 : arcLength / total);
    out.push({ x: curr.x + normal.x * offset, y: curr.y + normal.y * offset });

    arcLength += Math.hypot(next.x - curr.x, next.y - curr.y);
  }
  return out;
}
