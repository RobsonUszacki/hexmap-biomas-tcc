// Groups cells by the backend's regionId. The id is the anchor, the first
// cell in (q, r) order, not regionId: the server numbers regions in
// sequence, so painting one cell would renumber almost every region, and
// the id seeds the region's drawing and keys its placement cache.
import { Biome, type CellJSON } from "../../domain/hexmap";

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

  for (const cell of ordered) {
    if (cell.biome === Biome.None || cell.regionId === undefined) continue;

    let region = byId.get(cell.regionId);
    if (!region) {
      region = { id: anchorId(cell.q, cell.r), biome: cell.biome, cells: [] };
      byId.set(cell.regionId, region);
    }
    region.cells.push(cell);
  }

  return Array.from(byId.values());
}
