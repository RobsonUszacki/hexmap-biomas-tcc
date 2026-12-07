// Blue noise fixed to the map rather than to a region: each grid cell
// proposes a candidate at a jitter hashed from (seed, tag, cell, pass), and a
// candidate survives where it outranks every other one within minDistance,
// over several passes. The field is computed in fixed tiles that depend only
// on the seed, so a region gets the same points wherever its neighbours
// change. Positions are measured from the axial origin, not the canvas, so a
// grown map keeps the old points.
import type { Point, Polygon } from "../../domain/layout";
import { pointInPolygon, pointInPolygonWithHoles } from "../geometry/pointInPolygon";
import { hashSeed, mix, mulberry32 } from "../seededRandom";

export interface FieldPoint extends Point {
  /** The point's own draws (size, shape, variant), fixed by its position. */
  rand: () => number;
}

export interface StableSampleParams {
  worldSeed: number;
  tag: string;
  minDistance: number;
  /** What the loops' coordinates add to field coordinates: the viewport
   * offset. */
  origin: Point;
  /** "union": overlapping pieces (forest.ts's edge bands), where even-odd
   * would cancel a point inside two of them. */
  combine?: "holes" | "union";
}

const PASSES = 6;
/** Six passes reach 94% of Bridson's density; a 3% tighter spacing makes up
 * the rest, so trees and peaks stay as many as before. */
const BRIDSON_MATCH = 0.97;
/** Field tile side, in pixels: the fastest first draw measured among 128 to
 * 1024 (smaller repeats the margin, larger fills field nobody asked for). */
const TILE = 256;
const TILE_CACHE_LIMIT = 4000;
/** How far past its tile a tile's field is computed, in spacings. A tile's
 * points depend only on the seed and the tile, so this only decides how well
 * spacing holds across a seam: 4 left no pair too close over 1400 px squares
 * (2 left a few), against the exact 2 * PASSES + 1. */
const MARGIN = 4;

interface Tile {
  xs: Float64Array;
  ys: Float64Array;
  /** The point's own hash, for its draws. */
  ids: Uint32Array;
}

// Kept across scenes: painting a cell reuses every tile.
const tiles = new Map<string, Tile>();

function computeTile(seed: number, r: number, tx: number, ty: number): Tile {
  // One candidate per cell at most within r of another: a ±2 cell scan.
  const c = r / Math.SQRT2;
  const margin = MARGIN * r;
  const x0 = tx * TILE, y0 = ty * TILE;
  const ix0 = Math.floor((x0 - margin) / c);
  const iy0 = Math.floor((y0 - margin) / c);
  const w = Math.floor((x0 + TILE + margin) / c) - ix0 + 1;
  const h = Math.floor((y0 + TILE + margin) / c) - iy0 + 1;
  const n = w * h;
  const keptX = new Float64Array(n).fill(NaN);
  const keptY = new Float64Array(n);
  const candX = new Float64Array(n);
  const candY = new Float64Array(n);
  const candP = new Float64Array(n);
  const r2 = r * r;

  for (let pass = 0; pass < PASSES; pass++) {
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const k = j * w + i;
        candP[k] = -1;
        if (!Number.isNaN(keptX[k])) continue;
        let hh = mix(seed ^ Math.imul(i + ix0, 0x27d4eb2d) ^ Math.imul(j + iy0, 0x165667b1) ^ Math.imul(pass + 1, 0x9e3779b9));
        const x = (i + ix0 + hh / 4294967296) * c;
        hh = mix(hh + 1);
        const y = (j + iy0 + hh / 4294967296) * c;
        hh = mix(hh + 1);
        let blocked = false;
        for (let dj = -2; dj <= 2 && !blocked; dj++) {
          const jj = j + dj;
          if (jj < 0 || jj >= h) continue;
          for (let di = -2; di <= 2; di++) {
            const ii = i + di;
            if (ii < 0 || ii >= w) continue;
            const q = jj * w + ii;
            if (Number.isNaN(keptX[q])) continue;
            const dx = keptX[q] - x, dy = keptY[q] - y;
            if (dx * dx + dy * dy < r2) {
              blocked = true;
              break;
            }
          }
        }
        if (blocked) continue;
        candX[k] = x;
        candY[k] = y;
        candP[k] = hh;
      }
    }
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const k = j * w + i;
        const p = candP[k];
        if (p < 0) continue;
        let wins = true;
        for (let dj = -2; dj <= 2 && wins; dj++) {
          const jj = j + dj;
          if (jj < 0 || jj >= h) continue;
          for (let di = -2; di <= 2; di++) {
            const ii = i + di;
            if (ii < 0 || ii >= w || (di === 0 && dj === 0)) continue;
            const q = jj * w + ii;
            const pq = candP[q];
            if (pq < 0) continue;
            // Ties by cell, so the rule stays a strict order.
            if (pq < p || (pq === p && q > k)) continue;
            const dx = candX[q] - candX[k], dy = candY[q] - candY[k];
            if (dx * dx + dy * dy < r2) {
              wins = false;
              break;
            }
          }
        }
        if (wins) {
          keptX[k] = candX[k];
          keptY[k] = candY[k];
        }
      }
    }
  }

  const xs: number[] = [], ys: number[] = [], ids: number[] = [];
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const k = j * w + i;
      const x = keptX[k];
      if (Number.isNaN(x) || x < x0 || x >= x0 + TILE || keptY[k] < y0 || keptY[k] >= y0 + TILE) continue;
      xs.push(x);
      ys.push(keptY[k]);
      ids.push(mix(seed ^ Math.imul(i + ix0, 0x632be5ab) ^ Math.imul(j + iy0, 0x85157af5)));
    }
  }
  return { xs: Float64Array.from(xs), ys: Float64Array.from(ys), ids: Uint32Array.from(ids) };
}

export function clearFieldTiles(): void {
  tiles.clear();
}

function boundsOf(loop: Polygon, origin: Point) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of loop) {
    minX = Math.min(minX, p.x - origin.x);
    minY = Math.min(minY, p.y - origin.y);
    maxX = Math.max(maxX, p.x - origin.x);
    maxY = Math.max(maxY, p.y - origin.y);
  }
  return { minX, minY, maxX, maxY };
}

function eachPointIn(seed: number, r: number, b: ReturnType<typeof boundsOf>, visit: (tile: Tile, k: number) => void): void {
  for (let ty = Math.floor(b.minY / TILE); ty <= Math.floor(b.maxY / TILE); ty++) {
    for (let tx = Math.floor(b.minX / TILE); tx <= Math.floor(b.maxX / TILE); tx++) {
      const key = `${seed}:${tx}:${ty}`;
      let tile = tiles.get(key);
      if (!tile) {
        if (tiles.size >= TILE_CACHE_LIMIT) tiles.clear();
        tile = computeTile(seed, r, tx, ty);
        tiles.set(key, tile);
      }
      for (let k = 0; k < tile.xs.length; k++) {
        const x = tile.xs[k], y = tile.ys[k];
        if (x >= b.minX && x <= b.maxX && y >= b.minY && y <= b.maxY) visit(tile, k);
      }
    }
  }
}

export function stableSample(loops: Polygon[], params: StableSampleParams): FieldPoint[] {
  const { worldSeed, tag, minDistance, origin, combine = "holes" } = params;
  const seed = hashSeed(worldSeed, tag, minDistance);
  const r = minDistance * BRIDSON_MATCH;
  const out: FieldPoint[] = [];
  const add = (tile: Tile, k: number) => out.push({ x: tile.xs[k] + origin.x, y: tile.ys[k] + origin.y, rand: mulberry32(tile.ids[k]) });
  if (combine === "union") {
    // Piece by piece: the bands are many and small, and a point in two
    // overlapping pieces counts once.
    const seen = new Set<string>();
    for (const loop of loops) {
      const b = boundsOf(loop, origin);
      if (!isFinite(b.minX) || b.maxX <= b.minX || b.maxY <= b.minY) continue;
      eachPointIn(seed, r, b, (tile, k) => {
        const p = { x: tile.xs[k] + origin.x, y: tile.ys[k] + origin.y };
        const id = `${tile.xs[k]},${tile.ys[k]}`;
        if (seen.has(id) || !pointInPolygon(p, loop)) return;
        seen.add(id);
        add(tile, k);
      });
    }
    return out;
  }
  if (loops.length === 0) return out;
  const all = loops.map((loop) => boundsOf(loop, origin));
  const b = {
    minX: Math.min(...all.map((x) => x.minX)), minY: Math.min(...all.map((x) => x.minY)),
    maxX: Math.max(...all.map((x) => x.maxX)), maxY: Math.max(...all.map((x) => x.maxY)),
  };
  if (!isFinite(b.minX) || b.maxX <= b.minX || b.maxY <= b.minY) return out;
  eachPointIn(seed, r, b, (tile, k) => {
    if (pointInPolygonWithHoles({ x: tile.xs[k] + origin.x, y: tile.ys[k] + origin.y }, loops)) add(tile, k);
  });
  return out;
}
