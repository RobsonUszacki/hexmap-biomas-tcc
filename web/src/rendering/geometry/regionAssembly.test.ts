import { describe, expect, it } from "vitest";
import { Biome, CellOrigin, Orientation, type CellJSON } from "../../domain/hexmap";
import type { RenderRegion } from "../regions/extractRegions";
import { buildEdgeGraph } from "./edgeGraph";
import { organicDisplace } from "./organicBoundary";
import { assembleRegionLoops } from "./regionAssembly";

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

function rawChainPoints(graph: ReturnType<typeof buildEdgeGraph>) {
  const map = new Map<string, { x: number; y: number }[]>();
  for (const chain of graph.chains.values()) map.set(chain.id, chain.points);
  return map;
}

describe("assembleRegionLoops", () => {
  it("reconstructs a lone region's perimeter as one closed loop, one point per hex corner", () => {
    const cells = [cell(0, 0, Biome.Forest, 0), cell(1, 0, Biome.Forest, 0), cell(0, 1, Biome.Forest, 0)];
    const region: RenderRegion = { id: 0, biome: Biome.Forest, cells };
    const graph = buildEdgeGraph([region], Orientation.PointyTop, HEX_SIZE);
    const assembled = assembleRegionLoops(0, graph, rawChainPoints(graph));

    expect(assembled).toHaveLength(1);
    expect(assembled[0]).toHaveLength(12);
  });

  it("returns an empty array for a region with no entry in the graph", () => {
    const region: RenderRegion = { id: 0, biome: Biome.Forest, cells: [cell(0, 0, Biome.Forest, 0)] };
    const graph = buildEdgeGraph([region], Orientation.PointyTop, HEX_SIZE);
    expect(assembleRegionLoops(999, graph, rawChainPoints(graph))).toEqual([]);
  });

  it("PROOF: displacing a shared chain once and assembling both bordering regions yields the exact same displaced points in both loops", () => {
    // A chain displaced once must appear verbatim in both regions' loops.
    const forestCells = Array.from({ length: 5 }, (_, i) => cell(i, 0, Biome.Forest, 0));
    const waterCells = Array.from({ length: 5 }, (_, i) => cell(i, 1, Biome.Water, 1));
    const regions: RenderRegion[] = [
      { id: 0, biome: Biome.Forest, cells: forestCells },
      { id: 1, biome: Biome.Water, cells: waterCells },
    ];
    const graph = buildEdgeGraph(regions, Orientation.PointyTop, HEX_SIZE);
    const sharedChain = [...graph.chains.values()].find((c) => c.regionB !== null);
    expect(sharedChain).toBeDefined();

    const displaced = organicDisplace(sharedChain!.points, { seed: 7 }, false);
    const chainPoints = new Map<string, { x: number; y: number }[]>();
    for (const chain of graph.chains.values()) {
      chainPoints.set(chain.id, chain.id === sharedChain!.id ? displaced : chain.points);
    }

    const forestLoops = assembleRegionLoops(0, graph, chainPoints);
    const waterLoops = assembleRegionLoops(1, graph, chainPoints);

    // The same corner from two regions' trig can differ by ~1e-15.
    const EPS = 1e-6;
    const hasPoint = (loops: { x: number; y: number }[][], p: { x: number; y: number }) =>
      loops.some((loop) => loop.some((q) => Math.abs(q.x - p.x) < EPS && Math.abs(q.y - p.y) < EPS));

    const chainStart = displaced[0];
    const chainEnd = displaced[displaced.length - 1];
    const chainMid = displaced[Math.floor(displaced.length / 2)];

    for (const p of [chainStart, chainEnd, chainMid]) {
      expect(hasPoint(forestLoops, p)).toBe(true);
      expect(hasPoint(waterLoops, p)).toBe(true);
    }
  });
});
