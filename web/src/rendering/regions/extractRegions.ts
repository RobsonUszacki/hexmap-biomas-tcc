// Groups cells by the backend's regionId. The id is the anchor, the first
// cell in (q, r) order, not regionId: the server numbers regions in
// sequence, so painting one cell would renumber almost every region, and
// the id seeds the region's drawing and keys its placement cache.
import { Biome, coordKey, neighbors, type CellJSON } from "../../domain/hexmap";

export interface RenderRegion {
  id: number;
  biome: Biome;
  cells: CellJSON[];
}

/** Never -1, the void in edgeGraph.ts. */
export function anchorId(q: number, r: number): number {
  return (q + 32768) * 65536 + (r + 32768);
}

/** In (q, r) order whatever order the list holds: the edge graph walks it,
 * and its chain direction seeds the boundary displacement. */
export function extractRegions(cells: CellJSON[]): RenderRegion[] {
  const byId = new Map<number, RenderRegion>();
  const ordered = [...cells].sort((a, b) => a.q - b.q || a.r - b.r);
  const unassigned: CellJSON[] = [];

  for (const cell of ordered) {
    if (cell.biome === Biome.None) continue;
    if (cell.regionId === undefined) {
      unassigned.push(cell);
      continue;
    }

    let region = byId.get(cell.regionId);
    if (!region) {
      region = { id: anchorId(cell.q, cell.r), biome: cell.biome, cells: [] };
      byId.set(cell.regionId, region);
    }
    region.cells.push(cell);
  }

  return [...byId.values(), ...groupTouching(unassigned)];
}

/** Cells painted before the first generation have no regionId (the backend
 * assigns it): a run of touching cells of one biome is one region. */
function groupTouching(cells: CellJSON[]): RenderRegion[] {
  const byKey = new Map(cells.map((c) => [coordKey(c), c]));
  const seen = new Set<string>();
  const regions: RenderRegion[] = [];
  // In (q, r) order, so the first cell of a run is its anchor.
  for (const start of cells) {
    if (seen.has(coordKey(start))) continue;
    const region: RenderRegion = { id: anchorId(start.q, start.r), biome: start.biome, cells: [] };
    const stack = [start];
    seen.add(coordKey(start));
    while (stack.length > 0) {
      const cell = stack.pop()!;
      region.cells.push(cell);
      for (const n of neighbors(cell)) {
        const next = byKey.get(coordKey(n));
        if (next && next.biome === start.biome && !seen.has(coordKey(next))) {
          seen.add(coordKey(next));
          stack.push(next);
        }
      }
    }
    region.cells.sort((a, b) => a.q - b.q || a.r - b.r);
    regions.push(region);
  }
  return regions;
}
