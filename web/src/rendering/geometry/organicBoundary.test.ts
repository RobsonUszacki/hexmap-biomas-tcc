import { describe, expect, it } from "vitest";
import { hexCorners, type Point, type Polygon } from "../../domain/layout";
import { Biome, CellOrigin, Orientation, type CellJSON } from "../../domain/hexmap";
import { organicDisplace, smoothChain, waveDisplace } from "./organicBoundary";
import { buildEdgeGraph } from "./edgeGraph";
import { assembleRegionLoops } from "./regionAssembly";
import type { RenderRegion } from "../regions/extractRegions";

const HEX_SIZE = 24;

function samplePolygon(): Polygon {
  return hexCorners({ x: 0, y: 0 }, HEX_SIZE, Orientation.PointyTop);
}

function polygonArea(points: { x: number; y: number }[]): number {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

function distanceToPolygon(p: { x: number; y: number }, polygon: Polygon): number {
  let min = Infinity;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    const dx = b.x - a.x, dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    let t = lenSq === 0 ? 0 : ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
    t = Math.max(0, Math.min(1, t));
    const projX = a.x + t * dx, projY = a.y + t * dy;
    min = Math.min(min, Math.hypot(p.x - projX, p.y - projY));
  }
  return min;
}

describe("organicDisplace", () => {
  it("is deterministic for the same seed", () => {
    const polygon = samplePolygon();
    const a = organicDisplace(polygon, { seed: 42 });
    const b = organicDisplace(polygon, { seed: 42 });
    expect(a).toEqual(b);
  });

  it("differs across seeds", () => {
    const polygon = samplePolygon();
    const a = organicDisplace(polygon, { seed: 1 });
    const b = organicDisplace(polygon, { seed: 2 });
    expect(a).not.toEqual(b);
  });

  it("produces more vertices than the input (each corner rounded into an arc)", () => {
    const polygon = samplePolygon();
    const result = organicDisplace(polygon, { seed: 1 });
    expect(result.length).toBeGreaterThan(polygon.length);
  });

  it("stays close to the original polygon's own edges (corner rounding, not free displacement)", () => {
    const polygon = samplePolygon();
    const result = organicDisplace(polygon, { seed: 1 });
    // Near the hexagon's own boundary, unlike the old free-roaming displacement.
    for (const p of result) {
      expect(distanceToPolygon(p, polygon)).toBeLessThan(HEX_SIZE * 0.3);
    }
  });

  it("keeps roughly the same enclosed area as the raw polygon", () => {
    const polygon = samplePolygon();
    const rawArea = polygonArea(polygon);
    // The arc can pass the original vertex as easily as fall short: area is
    // only roughly the same.
    for (const seed of [1, 2, 3, 4, 5]) {
      const organicArea = polygonArea(organicDisplace(polygon, { seed }));
      expect(organicArea).toBeGreaterThan(rawArea * 0.8);
      expect(organicArea).toBeLessThan(rawArea * 1.2);
    }
  });

  it("returns the input unchanged for degenerate polygons (<3 points)", () => {
    expect(organicDisplace([], { seed: 1 })).toEqual([]);
    expect(organicDisplace([{ x: 0, y: 0 }], { seed: 1 })).toEqual([{ x: 0, y: 0 }]);
  });

  it("varies the rounding amount per corner rather than uniformly", () => {
    const polygon = samplePolygon();
    const result = organicDisplace(polygon, { seed: 9, cornerSegments: 4 });
    // 1 cut-in point + cornerSegments arc points per corner.
    const pointsPerCorner = 5;
    const cutDistances = polygon.map((vertex, i) => {
      const cutIn = result[i * pointsPerCorner];
      return Math.hypot(cutIn.x - vertex.x, cutIn.y - vertex.y);
    });
    const allEqual = cutDistances.every((d) => Math.abs(d - cutDistances[0]) < 1e-6);
    expect(allEqual).toBe(false);
  });

  it("respects a custom corner-cut range", () => {
    const polygon = samplePolygon();
    const tight = organicDisplace(polygon, { seed: 1, minCornerCut: 0.05, maxCornerCut: 0.1 });
    const wide = organicDisplace(polygon, { seed: 1, minCornerCut: 0.3, maxCornerCut: 0.45 });
    expect(polygonArea(wide)).toBeLessThan(polygonArea(tight));
  });

  it("flattens the hex-grid sawtooth along a long straight coastline", () => {
    // A straight row of hexes has a top edge alternating between two y-levels:
    // without sawtooth smoothing it reads as a chain of hex-sized bumps.
    function cell(q: number, r: number): CellJSON {
      return {
        q,
        r,
        biome: Biome.Forest,
        elevation: 0,
        temperature: 0,
        humidity: 0,
        regionId: 0,
        origin: CellOrigin.Generated,
        preserved: false,
      };
    }
    const cells = Array.from({ length: 10 }, (_, i) => cell(i, 0));
    const region: RenderRegion = { id: 0, biome: Biome.Forest, cells };
    const graph = buildEdgeGraph([region], Orientation.PointyTop, HEX_SIZE);
    const rawChains = new Map([...graph.chains.values()].map((c) => [c.id, c.points]));
    const [loop] = assembleRegionLoops(0, graph, rawChains);

    const organic = organicDisplace(loop, { seed: 1 });
    const midSpanTop = organic.filter((p) => p.y < -2 && p.x > 60 && p.x < 320);
    expect(midSpanTop.length).toBeGreaterThan(4);
    const deviation = Math.max(...midSpanTop.map((p) => p.y)) - Math.min(...midSpanTop.map((p) => p.y));
    expect(deviation).toBeLessThan(1);
  });

  it("leaves an isolated hexagon's real corners untouched by sawtooth smoothing", () => {
    // A real corner turns the same way every time: smoothing must leave it.
    const polygon = samplePolygon();
    const rawArea = polygonArea(polygon);
    const organic = organicDisplace(polygon, { seed: 1 });
    expect(polygonArea(organic)).toBeGreaterThan(rawArea * 0.85);
  });

  it("never rounds a corner into a spike sharper than the original hex vertex", () => {
    // Relaxing only toward the chord: an earlier signed bulge overshot into a
    // spike sharper than the hex corner.
    const polygon = samplePolygon();
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
      const organic = organicDisplace(polygon, { seed });
      const maxDist = Math.max(...organic.map((p) => Math.hypot(p.x, p.y)));
      expect(maxDist).toBeLessThanOrEqual(HEX_SIZE + 1e-6);
    }
  });

  it("closed=false never moves the first or last point of an open chain", () => {
    const chain: Polygon = [
      { x: 0, y: 0 },
      { x: 24, y: 12 },
      { x: 48, y: 0 },
      { x: 72, y: 12 },
      { x: 96, y: 0 },
    ];
    for (const seed of [1, 2, 3, 4, 5]) {
      const result = organicDisplace(chain, { seed }, false);
      expect(result[0]).toEqual(chain[0]);
      expect(result[result.length - 1]).toEqual(chain[chain.length - 1]);
    }
  });

});

describe("waveDisplace", () => {
  function longRect(): Polygon {
    return [
      { x: 0, y: 0 },
      { x: 600, y: 0 },
      { x: 600, y: 100 },
      { x: 0, y: 100 },
    ];
  }

  it("is deterministic for the same seed", () => {
    const a = waveDisplace(longRect(), { seed: 42 });
    const b = waveDisplace(longRect(), { seed: 42 });
    expect(a).toEqual(b);
  });

  it("differs across seeds", () => {
    const a = waveDisplace(longRect(), { seed: 1 });
    const b = waveDisplace(longRect(), { seed: 2 });
    expect(a).not.toEqual(b);
  });

  it("produces a wide, multi-hex-scale wave, not per-vertex independent jitter", () => {
    // Per-vertex noise would scatter neighbours by uncorrelated amounts.
    const rect: Polygon = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 20, y: 0 },
      { x: 600, y: 0 },
      { x: 600, y: 100 },
      { x: 0, y: 100 },
    ];
    const result = waveDisplace(rect, { seed: 3, wavelength: 70, amplitude: 14 });
    const offsetOf = (p: Point) => p.y; // top edge's normal is pure -y, so any y-deviation is the wave offset
    const d01 = Math.abs(offsetOf(result[0]) - offsetOf(result[1]));
    const d12 = Math.abs(offsetOf(result[1]) - offsetOf(result[2]));
    expect(d01).toBeLessThan(14);
    expect(d12).toBeLessThan(14);
  });

  it("never displaces a vertex by more than the configured amplitude", () => {
    const result = waveDisplace(longRect(), { seed: 7, amplitude: 14 });
    for (let i = 0; i < result.length; i++) {
      const orig = longRect()[i];
      const dist = Math.hypot(result[i].x - orig.x, result[i].y - orig.y);
      expect(dist).toBeLessThanOrEqual(14 + 1e-6);
    }
  });

  it("returns the input unchanged for degenerate polygons (<3 points)", () => {
    expect(waveDisplace([], { seed: 1 })).toEqual([]);
    expect(waveDisplace([{ x: 0, y: 0 }], { seed: 1 })).toEqual([{ x: 0, y: 0 }]);
  });

  it("closed=false never moves the first or last point of an open chain", () => {
    const chain: Polygon = [
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      { x: 100, y: 0 },
      { x: 150, y: 0 },
      { x: 200, y: 0 },
    ];
    for (const seed of [1, 2, 3, 4, 5]) {
      const result = waveDisplace(chain, { seed, amplitude: 14 }, false);
      expect(result[0]).toEqual(chain[0]);
      expect(result[result.length - 1]).toEqual(chain[chain.length - 1]);
    }
  });
});

// A border that grows past one end, as when the grid is expanded: away from
// the new end, the whole pipeline puts the same points, also walked backwards
// (with the wave's side flipped, as the scene does).
describe("a growing chain", () => {
  const zigzag = (n: number): Point[] => Array.from({ length: n }, (_, i) => ({ x: i * 12, y: i % 2 === 0 ? 0 : 7 }));
  const pipeline = (chain: Point[], side = 1) =>
    waveDisplace(smoothChain(organicDisplace(chain, { seed: 5 }, false), 20), { seed: 9, amplitude: 10, side }, false);
  // Further than smoothing and rounding reach from either end of the short chain.
  const middle = (points: Point[]) => points.filter((p) => p.x > 120 && p.x < 240);
  const shared = (a: Point[], b: Point[]) =>
    a.filter((p) => b.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < 1e-6)).length / a.length;

  it("keeps its shape away from the new end", () => {
    const short = middle(pipeline(zigzag(31)));
    expect(short.length).toBeGreaterThan(30);
    expect(shared(short, middle(pipeline(zigzag(51))))).toBe(1);
  });

  it("is the same walked either way", () => {
    const forward = middle(pipeline(zigzag(31)));
    expect(shared(forward, middle(pipeline(zigzag(31).reverse(), -1)))).toBeGreaterThan(0.9);
  });
});
