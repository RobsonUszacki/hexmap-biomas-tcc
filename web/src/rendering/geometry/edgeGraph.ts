// Each border between two regions (or a region and the void) is recorded
// once and chained junction to junction, so the displacement runs once per
// shared border and three-biome junctions leave no gaps.
import {
  axialToPixel,
  hexCorners,
  sideNeighborDirectionIndex,
  type Point,
} from "../../domain/layout";
import { coordKey, neighbors, type AxialCoord, type Orientation } from "../../domain/hexmap";
import type { RenderRegion } from "../regions/extractRegions";

// Corners from adjacent cells match only up to float noise.
const SNAP = 1e4;
function pointKey(p: Point): string {
  return `${Math.round(p.x * SNAP)},${Math.round(p.y * SNAP)}`;
}

export function cellPairKey(a: AxialCoord, b: AxialCoord): string {
  const [lo, hi] = a.q !== b.q ? (a.q < b.q ? [a, b] : [b, a]) : a.r <= b.r ? [a, b] : [b, a];
  return `${coordKey(lo)}|${coordKey(hi)}`;
}

export interface RawEdge {
  key: string;
  a: Point;
  b: Point;
  regionA: number;
  regionB?: number;
}

export function buildRawEdges(
  regions: RenderRegion[],
  orientation: Orientation,
  hexSize: number,
): Map<string, RawEdge> {
  const regionOf = new Map<string, number>();
  for (const region of regions) {
    for (const cell of region.cells) regionOf.set(coordKey(cell), region.id);
  }

  const edges = new Map<string, RawEdge>();
  for (const region of regions) {
    for (const cell of region.cells) {
      const center = axialToPixel({ q: cell.q, r: cell.r }, hexSize, orientation);
      const corners = hexCorners(center, hexSize, orientation);
      const cellNeighbors = neighbors({ q: cell.q, r: cell.r });

      for (let side = 0; side < 6; side++) {
        const dir = cellNeighbors[sideNeighborDirectionIndex(side)];
        const neighborRegionId = regionOf.get(coordKey(dir));
        if (neighborRegionId === region.id) continue; // interior edge, never a line

        const key = cellPairKey(cell, dir);
        if (edges.has(key)) continue; // already added from the other side

        edges.set(key, {
          key,
          a: corners[side],
          b: corners[(side + 1) % 6],
          regionA: region.id,
          regionB: neighborRegionId,
        });
      }
    }
  }
  return edges;
}

/** The id comes from the region pair plus the start, never one region
 * alone: the chain belongs to both, and its displacement seed derives from
 * the id. */
export interface EdgeChain {
  id: string;
  points: Point[];
  regionA: number;
  regionB: number | null;
}

export interface RegionLoopStep {
  chainId: string;
  reversed: boolean;
}

export interface EdgeGraph {
  chains: Map<string, EdgeChain>;
  regionLoops: Map<number, RegionLoopStep[][]>;
}

function pairLabel(regionA: number, regionB: number | undefined): string {
  const b = regionB ?? -1;
  return regionA <= b ? `${regionA},${b}` : `${b},${regionA}`;
}

export function buildEdgeGraph(
  regions: RenderRegion[],
  orientation: Orientation,
  hexSize: number,
): EdgeGraph {
  const rawEdges = buildRawEdges(regions, orientation, hexSize);

  const outgoingByRegion = new Map<number, Map<string, RawEdge>>();
  for (const edge of rawEdges.values()) {
    for (const region of [edge.regionA, edge.regionB]) {
      if (region === undefined) continue;
      const forward = region === edge.regionA;
      const start = forward ? edge.a : edge.b;
      let byPoint = outgoingByRegion.get(region);
      if (!byPoint) {
        byPoint = new Map();
        outgoingByRegion.set(region, byPoint);
      }
      byPoint.set(pointKey(start), edge);
    }
  }

  const chains = new Map<string, EdgeChain>();
  const regionLoops = new Map<number, RegionLoopStep[][]>();

  for (const region of regions) {
    const outgoing = outgoingByRegion.get(region.id);
    if (!outgoing || outgoing.size === 0) continue;

    const visited = new Set<string>();
    const loops: RegionLoopStep[][] = [];

    for (const startKey of outgoing.keys()) {
      if (visited.has(startKey)) continue;

      // The whole ring first: cutting into chains needs it (see the rotation).
      type Hop = { from: Point; to: Point; label: string; otherRegion: number | undefined };
      const hops: Hop[] = [];
      let currentKey = startKey;
      for (let i = 0; i < outgoing.size + 1; i++) {
        if (visited.has(currentKey)) break;
        visited.add(currentKey);
        const edge = outgoing.get(currentKey);
        if (!edge) break;

        const forward = edge.regionA === region.id;
        const from = forward ? edge.a : edge.b;
        const to = forward ? edge.b : edge.a;
        const otherRegion = forward ? edge.regionB : edge.regionA;
        hops.push({ from, to, label: pairLabel(region.id, otherRegion), otherRegion });

        currentKey = pointKey(to);
        if (currentKey === startKey) break;
      }
      if (hops.length === 0) continue;

      // Cut at a real label change, not wherever the walk started: both regions
      // then cut a shared run at the same point.
      const isClosedRing = hops.length > 1 && pointKey(hops[0].from) === pointKey(hops[hops.length - 1].to);
      if (isClosedRing) {
        let rotateIdx = -1;
        for (let i = 1; i < hops.length; i++) {
          if (hops[i].label === hops[i - 1].label) continue;
          if (rotateIdx === -1 || pointKey(hops[i].from) < pointKey(hops[rotateIdx].from)) {
            rotateIdx = i;
          }
        }
        if (rotateIdx === -1) {
          rotateIdx = 0;
          for (let i = 1; i < hops.length; i++) {
            if (pointKey(hops[i].from) < pointKey(hops[rotateIdx].from)) rotateIdx = i;
          }
        }
        if (rotateIdx > 0) {
          hops.push(...hops.splice(0, rotateIdx));
        }
      }

      const loop: RegionLoopStep[] = [];
      let currentPoints: Point[] = [hops[0].from, hops[0].to];
      let currentPairLabel = hops[0].label;
      let currentRegionB = hops[0].otherRegion;

      const flush = () => {
        if (currentPoints.length < 2) return; // a single point is not a line
        // Canonical order: the two regions walk the chain in opposite directions.
        const endA = pointKey(currentPoints[0]);
        const endB = pointKey(currentPoints[currentPoints.length - 1]);
        const [loEnd, hiEnd] = endA <= endB ? [endA, endB] : [endB, endA];
        const id = `${currentPairLabel}@${loEnd}~${hiEnd}`;
        if (!chains.has(id)) {
          const [lo, hi] =
            currentRegionB === undefined || region.id <= currentRegionB
              ? [region.id, currentRegionB]
              : [currentRegionB, region.id];
          chains.set(id, {
            id,
            points: currentPoints,
            regionA: lo,
            regionB: hi ?? null,
          });
        }
        const stored = chains.get(id)!;
        const reversed = pointKey(stored.points[0]) !== endA;
        loop.push({ chainId: id, reversed });
      };

      for (let i = 1; i < hops.length; i++) {
        if (hops[i].label !== currentPairLabel) {
          flush();
          currentPoints = [hops[i].from];
          currentPairLabel = hops[i].label;
          currentRegionB = hops[i].otherRegion;
        }
        currentPoints.push(hops[i].to);
      }
      flush();

      if (loop.length >= 1) loops.push(loop);
    }

    if (loops.length > 0) regionLoops.set(region.id, loops);
  }

  return { chains, regionLoops };
}
