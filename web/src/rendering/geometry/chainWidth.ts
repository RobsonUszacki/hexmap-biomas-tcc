// How thick the regions beside each chain are, along it: what bounds how far
// each stretch can be displaced before a one-hex strip is pinched to a line,
// without holding back the rest of a long chain.
import type { Point, Polygon } from "../../domain/layout";
import type { EdgeGraph } from "./edgeGraph";
import { pointInPolygonWithHoles } from "./pointInPolygon";
import { assembleRegionLoops } from "./regionAssembly";
import { indexedRayHit, segmentIndexOf } from "./segmentIndex";

/** widthAlong caps every width here and minWidth only matters far below it,
 * so a ray stops looking past it. */
const MAX_WIDTH = 1000;

export interface WidthProfile {
  at: number[];
  width: number[];
  length: number;
}

function rayHit(o: Point, d: Point, a: Point, b: Point): number {
  const ex = b.x - a.x, ey = b.y - a.y;
  const den = d.x * ey - d.y * ex;
  if (Math.abs(den) < 1e-12) return Infinity;
  const wx = a.x - o.x, wy = a.y - o.y;
  const t = (wx * ey - wy * ex) / den;
  const u = (wx * d.y - wy * d.x) / den;
  return t > 1e-6 && u >= 0 && u <= 1 ? t : Infinity;
}

/** Measured on the raw hex edges, before displacement; map-edge chains are
 * left out. */
export function chainWidths(graph: EdgeGraph): Map<string, WidthProfile> {
  const raw = new Map([...graph.chains].map(([id, chain]) => [id, chain.points]));
  const profiles = new Map<string, WidthProfile>();
  for (const [regionId, loopSteps] of graph.regionLoops) {
    const loops: Polygon[] = assembleRegionLoops(regionId, graph, raw);
    const segments = loops.flatMap((loop) => loop.map((a, i) => [a, loop[(i + 1) % loop.length]] as const));
    // A grid over the region's segments, for a large one: every edge against
    // every segment was O(P²) and took seconds at 160 x 160.
    const index = segmentIndexOf(loops);
    const chainIds = new Set(loopSteps.flat().map((step) => step.chainId));
    for (const id of chainIds) {
      const chain = graph.chains.get(id);
      if (!chain || chain.regionB === null) continue;
      let profile = profiles.get(id);
      if (!profile) {
        profile = { at: [], width: [], length: 0 };
        for (let i = 0; i + 1 < chain.points.length; i++) {
          const a = chain.points[i], b = chain.points[i + 1];
          const len = Math.hypot(b.x - a.x, b.y - a.y);
          profile.at.push(profile.length + len / 2);
          profile.width.push(Infinity);
          profile.length += len;
        }
        profile.at = profile.at.map((s) => s / (profile!.length || 1));
        profiles.set(id, profile);
      }
      for (let i = 0; i + 1 < chain.points.length; i++) {
        const a = chain.points[i], b = chain.points[i + 1];
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        if (len === 0) continue;
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        let d = { x: -(b.y - a.y) / len, y: (b.x - a.x) / len };
        if (!pointInPolygonWithHoles({ x: mid.x + d.x, y: mid.y + d.y }, loops)) d = { x: -d.x, y: -d.y };
        if (index) {
          profile.width[i] = Math.min(profile.width[i], indexedRayHit(index, mid, d, rayHit, MAX_WIDTH));
        } else {
          for (const [p, q] of segments) profile.width[i] = Math.min(profile.width[i], rayHit(mid, d, p, q));
        }
      }
    }
  }
  return profiles;
}

function widthNear(profile: WidthProfile, t: number, reach: number): number {
  const span = reach / (profile.length || 1);
  let min = Infinity;
  profile.at.forEach((at, i) => {
    if (Math.abs(at - t) <= span) min = Math.min(min, profile.width[i]);
  });
  return min;
}

/** Smoothed, so a displacement scaled by it does not step where an edge's
 * ray changes target. */
export function widthAlong(profile: WidthProfile, reach: number): (t: number) => number {
  const n = Math.max(16, Math.ceil(profile.length / 6));
  let samples = Array.from({ length: n + 1 }, (_, k) => Math.min(MAX_WIDTH, widthNear(profile, k / n, reach)));
  const r = Math.max(1, Math.round((reach / (profile.length || 1)) * n));
  for (let pass = 0; pass < 2; pass++) {
    samples = samples.map((_, i) => {
      let sum = 0, count = 0;
      for (let j = Math.max(0, i - r); j <= Math.min(n, i + r); j++) {
        sum += samples[j];
        count++;
      }
      return sum / count;
    });
  }
  return (t) => {
    const x = Math.min(n, Math.max(0, t * n));
    const i = Math.min(n - 1, Math.floor(x));
    return samples[i] + (samples[i + 1] - samples[i]) * (x - i);
  };
}

export function minWidth(profile: WidthProfile | undefined): number {
  return profile ? profile.width.reduce((a, b) => Math.min(a, b), Infinity) : Infinity;
}
