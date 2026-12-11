import { describe, expect, it } from "vitest";
import { Biome, CellOrigin, type CellJSON } from "../../domain/hexmap";
import { anchorId, extractRegions } from "./extractRegions";

function cell(
  q: number,
  r: number,
  biome: Biome,
  regionId?: number,
): CellJSON {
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

describe("extractRegions", () => {
  it("groups the 3x3 F/./F sample into 2 forest regions", () => {
    // F F .
    // F F F
    // . F F
    // regionId 0 is the connected top-left/middle blob (6 cells),
    // regionId 1 is the disconnected top-right cell alone — matching the
    // fixture from the task description ("2 ForestRegions").
    const cells: CellJSON[] = [
      cell(0, 0, Biome.Forest, 0),
      cell(1, 0, Biome.Forest, 0),
      cell(2, 0, Biome.None),
      cell(0, 1, Biome.Forest, 0),
      cell(1, 1, Biome.Forest, 0),
      cell(2, 1, Biome.Forest, 1),
      cell(0, 2, Biome.None),
      cell(1, 2, Biome.Forest, 0),
      cell(2, 2, Biome.Forest, 0),
    ];

    const regions = extractRegions(cells);

    expect(regions).toHaveLength(2);
    const byId = new Map(regions.map((r) => [r.id, r]));
    expect(byId.get(anchorId(0, 0))?.cells).toHaveLength(6);
    expect(byId.get(anchorId(2, 1))?.cells).toHaveLength(1);
    for (const region of regions) {
      expect(region.biome).toBe(Biome.Forest);
    }
  });

  it("excludes cells with Biome.None even if they somehow carry a regionId", () => {
    const cells: CellJSON[] = [cell(0, 0, Biome.None, 0)];
    expect(extractRegions(cells)).toHaveLength(0);
  });

  it("groups cells without a regionId (painted before generating) by touching and biome", () => {
    const cells: CellJSON[] = [
      cell(0, 0, Biome.Forest),
      cell(1, 0, Biome.Forest),
      cell(1, -1, Biome.Water),
      cell(5, 5, Biome.Forest),
    ];
    const regions = extractRegions(cells);
    expect(regions.map((r) => [r.biome, r.cells.length]).sort()).toEqual([
      [Biome.Forest, 1],
      [Biome.Forest, 2],
      [Biome.Water, 1],
    ].sort());
    expect(regions.find((r) => r.cells.length === 2)?.id).toBe(anchorId(0, 0));
  });

  it("keeps distinct biomes separate even when adjacent regionIds collide across a real grid", () => {
    const cells: CellJSON[] = [
      cell(0, 0, Biome.Water, 0),
      cell(1, 0, Biome.Mountain, 1),
    ];
    const regions = extractRegions(cells);
    expect(regions).toHaveLength(2);
    expect(regions.find((r) => r.id === anchorId(0, 0))?.biome).toBe(Biome.Water);
    expect(regions.find((r) => r.id === anchorId(1, 0))?.biome).toBe(Biome.Mountain);
  });

  it("returns the same regions and cell order whatever order the cells arrive in", () => {
    const cells: CellJSON[] = [
      cell(0, 0, Biome.Water, 0),
      cell(1, 0, Biome.Water, 0),
      cell(0, 1, Biome.Mountain, 1),
      cell(1, 1, Biome.Mountain, 1),
    ];
    expect(extractRegions([...cells].reverse())).toEqual(extractRegions(cells));
  });

  it("keeps a region's id when the server renumbers the regions", () => {
    const cells: CellJSON[] = [
      cell(0, 0, Biome.Water, 0),
      cell(1, 0, Biome.Water, 0),
      cell(-1, 1, Biome.Mountain, 1),
    ];
    const renumbered = cells.map((c) => ({ ...c, regionId: 7 - c.regionId! }));
    const shape = (list: CellJSON[]) => extractRegions(list).map((r) => [r.id, r.cells.map((c) => [c.q, c.r])]);
    expect(shape(renumbered)).toEqual(shape(cells));
    expect(extractRegions(cells).map((r) => r.id)).toEqual([anchorId(-1, 1), anchorId(0, 0)]);
  });
});
