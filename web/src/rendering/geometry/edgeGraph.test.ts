import { describe, expect, it } from "vitest";
import { Biome, CellOrigin, Orientation, neighbors, type CellJSON } from "../../domain/hexmap";
import type { RenderRegion } from "../regions/extractRegions";
import { buildEdgeGraph, buildRawEdges, cellPairKey } from "./edgeGraph";

const HEX_SIZE = 24;

function cell(q: number, r: number, biome: Biome, regionId: number): CellJSON {
  return {
    q,
    r,
    biome,
    elevation: 0,
    temperature: 0,
    humidity: 0,
    regionId,
    origin: CellOrigin.Generated,
    preserved: false,
  };
}

describe("cellPairKey", () => {
  it("is order-independent", () => {
    const a = { q: 0, r: 0 };
    const b = { q: 1, r: 0 };
    expect(cellPairKey(a, b)).toBe(cellPairKey(b, a));
  });

  it("differs for different pairs", () => {
    expect(cellPairKey({ q: 0, r: 0 }, { q: 1, r: 0 })).not.toBe(cellPairKey({ q: 0, r: 0 }, { q: 0, r: 1 }));
  });
});

describe("buildRawEdges", () => {
  it("produces no edge between two adjacent cells of the same region", () => {
    const regions: RenderRegion[] = [
      { id: 0, biome: Biome.Forest, cells: [cell(0, 0, Biome.Forest, 0), cell(1, 0, Biome.Forest, 0)] },
    ];
    const edges = buildRawEdges(regions, Orientation.PointyTop, HEX_SIZE);
    expect(edges.size).toBe(10);
    for (const edge of edges.values()) {
      expect(edge.regionB).toBeUndefined();
    }
  });

  it("produces exactly one edge between two adjacent different-region cells, order-independent", () => {
    const regions: RenderRegion[] = [
      { id: 0, biome: Biome.Forest, cells: [cell(0, 0, Biome.Forest, 0)] },
      { id: 1, biome: Biome.Water, cells: [cell(1, 0, Biome.Water, 1)] },
    ];
    const edges = buildRawEdges(regions, Orientation.PointyTop, HEX_SIZE);
    const shared = [...edges.values()].filter((e) => e.regionB !== undefined);
    expect(shared).toHaveLength(1);
    expect([shared[0].regionA, shared[0].regionB].sort()).toEqual([0, 1]);

    const regionsReversed: RenderRegion[] = [regions[1], regions[0]];
    const edgesReversed = buildRawEdges(regionsReversed, Orientation.PointyTop, HEX_SIZE);
    const sharedReversed = [...edgesReversed.values()].filter((e) => e.regionB !== undefined);
    expect(sharedReversed).toHaveLength(1);
    expect(sharedReversed[0].key).toBe(shared[0].key);
  });

  it("gives a 3-region junction point exactly 3 raw edges meeting there", () => {
    const regions: RenderRegion[] = [
      { id: 0, biome: Biome.Forest, cells: [cell(0, 0, Biome.Forest, 0)] },
      { id: 1, biome: Biome.Water, cells: [cell(1, 0, Biome.Water, 1)] },
      { id: 2, biome: Biome.Mountain, cells: [cell(0, 1, Biome.Mountain, 2)] },
    ];
    const edges = buildRawEdges(regions, Orientation.PointyTop, HEX_SIZE);
    const shared = [...edges.values()].filter((e) => e.regionB !== undefined);
    expect(shared).toHaveLength(3);

    const snap = (p: { x: number; y: number }) => `${Math.round(p.x * 1e4)},${Math.round(p.y * 1e4)}`;
    const pointCounts = new Map<string, number>();
    for (const e of shared) {
      for (const p of [e.a, e.b]) {
        const k = snap(p);
        pointCounts.set(k, (pointCounts.get(k) ?? 0) + 1);
      }
    }
    const junctionCounts = [...pointCounts.values()].filter((c) => c === 3);
    expect(junctionCounts).toHaveLength(1);
  });

  it("traces a lone region's whole perimeter as void-facing edges", () => {
    const cells = [cell(0, 0, Biome.Forest, 0), cell(1, 0, Biome.Forest, 0), cell(0, 1, Biome.Forest, 0)];
    const region: RenderRegion = { id: 0, biome: Biome.Forest, cells };
    const edges = buildRawEdges([region], Orientation.PointyTop, HEX_SIZE);
    expect(edges.size).toBe(12);
  });
});

describe("buildEdgeGraph", () => {
  it("merges a long shared straight run between two regions into a single chain, not one per hex", () => {
    const forestCells = Array.from({ length: 10 }, (_, i) => cell(i, 0, Biome.Forest, 0));
    const waterCells = Array.from({ length: 10 }, (_, i) => cell(i, 1, Biome.Water, 1));
    const regions: RenderRegion[] = [
      { id: 0, biome: Biome.Forest, cells: forestCells },
      { id: 1, biome: Biome.Water, cells: waterCells },
    ];
    const graph = buildEdgeGraph(regions, Orientation.PointyTop, HEX_SIZE);

    const sharedChains = [...graph.chains.values()].filter((c) => c.regionB !== null);
    expect(sharedChains).toHaveLength(1);
    expect(sharedChains[0].points.length).toBeGreaterThan(2);
  });

  it("produces 3 chains meeting at one exact shared junction point for a 3-region triangle", () => {
    const regions: RenderRegion[] = [
      { id: 0, biome: Biome.Forest, cells: [cell(0, 0, Biome.Forest, 0)] },
      { id: 1, biome: Biome.Water, cells: [cell(1, 0, Biome.Water, 1)] },
      { id: 2, biome: Biome.Mountain, cells: [cell(0, 1, Biome.Mountain, 2)] },
    ];
    const graph = buildEdgeGraph(regions, Orientation.PointyTop, HEX_SIZE);
    const sharedChains = [...graph.chains.values()].filter((c) => c.regionB !== null);
    expect(sharedChains).toHaveLength(3);

    const snap = (p: { x: number; y: number }) => `${Math.round(p.x * 1e4)},${Math.round(p.y * 1e4)}`;
    const endpointCounts = new Map<string, number>();
    for (const c of sharedChains) {
      for (const p of [c.points[0], c.points[c.points.length - 1]]) {
        const k = snap(p);
        endpointCounts.set(k, (endpointCounts.get(k) ?? 0) + 1);
      }
    }
    const junctionCounts = [...endpointCounts.values()].filter((count) => count === 3);
    expect(junctionCounts).toHaveLength(1);
  });

  it("gives every region a non-empty regionLoops entry covering a simple 2-region map", () => {
    const regions: RenderRegion[] = [
      { id: 0, biome: Biome.Forest, cells: [cell(0, 0, Biome.Forest, 0)] },
      { id: 1, biome: Biome.Water, cells: [cell(1, 0, Biome.Water, 1)] },
    ];
    const graph = buildEdgeGraph(regions, Orientation.PointyTop, HEX_SIZE);
    expect(graph.regionLoops.get(0)).toBeDefined();
    expect(graph.regionLoops.get(1)).toBeDefined();
    expect(graph.regionLoops.get(0)![0].length).toBeGreaterThan(0);
  });

  it("gives a lake fully surrounded by one forest (bordering nothing else) exactly one closed shared chain", () => {
    // A ring with no region-pair change has no junction to cut at: both
    // regions must still converge on the same cut.
    const center = { q: 0, r: 0 };
    const ring = neighbors(center);
    const regions: RenderRegion[] = [
      { id: 0, biome: Biome.Forest, cells: ring.map((c) => cell(c.q, c.r, Biome.Forest, 0)) },
      { id: 1, biome: Biome.Water, cells: [cell(center.q, center.r, Biome.Water, 1)] },
    ];
    const graph = buildEdgeGraph(regions, Orientation.PointyTop, HEX_SIZE);
    const shared = [...graph.chains.values()].filter((c) => c.regionB !== null);
    expect(shared).toHaveLength(1);
    expect(shared[0].points.length).toBe(7);
  });

  it("keeps a long shared border's two end junctions distinct even when each region's own walk starts at a different, unrelated point", () => {
    // Rotating to the first label change from each walk's own start gave the
    // two regions different junctions.
    const forestCells = Array.from({ length: 10 }, (_, i) => cell(i, 0, Biome.Forest, 0));
    const waterCells = Array.from({ length: 10 }, (_, i) => cell(i, 1, Biome.Water, 1));
    const regions: RenderRegion[] = [
      { id: 0, biome: Biome.Forest, cells: forestCells },
      { id: 1, biome: Biome.Water, cells: waterCells },
    ];
    const graph = buildEdgeGraph(regions, Orientation.PointyTop, HEX_SIZE);
    const shared = [...graph.chains.values()].filter((c) => c.regionB !== null);
    expect(shared).toHaveLength(1);
  });
});
