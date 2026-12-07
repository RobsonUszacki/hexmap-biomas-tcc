import { describe, expect, it } from "vitest";
import { Biome, CellOrigin, Orientation, type CellJSON } from "../domain/hexmap";
import { buildIllustratedScene, clearPlacementCache } from "./illustratedScene";

function cell(q: number, r: number, biome: Biome, regionId: number): CellJSON {
  return { q, r, biome, elevation: 0, temperature: 0.1, humidity: 0, regionId, origin: CellOrigin.Generated, preserved: false };
}

describe("buildIllustratedScene", () => {
  it("draws a mountain inside a taiga after the taiga, though the taiga reaches lower", () => {
    const cells: CellJSON[] = [];
    for (let q = 0; q < 7; q++) {
      for (let row = 0; row < 7; row++) {
        // Flat-top odd-q layout, as the backend builds it (axial r = row - (q - (q & 1)) / 2).
        const r = row - (q - (q & 1)) / 2;
        const inner = q >= 2 && q <= 4 && row >= 2 && row <= 4;
        cells.push(cell(q, r, inner ? Biome.Mountain : Biome.Taiga, inner ? 1 : 0));
      }
    }
    const { reliefOrder } = buildIllustratedScene(cells, Orientation.FlatTop, 3);
    expect(reliefOrder.map((g) => g.region.biome)).toEqual([Biome.Taiga, Biome.Mountain]);
  });

  it("runs a forest's mass to the map's frame, with no trees or outline there", () => {
    const cells: CellJSON[] = [];
    for (let q = 0; q < 6; q++) {
      for (let row = 0; row < 6; row++) cells.push(cell(q, row - (q - (q & 1)) / 2, Biome.Forest, 0));
    }
    clearPlacementCache();
    const [forest] = buildIllustratedScene(cells, Orientation.FlatTop, 5).regionGeometry;
    // The whole outline is frame: the mass is the full outline, uninset.
    expect(forest.organicLoops).toEqual(forest.fullLoops);
    expect(forest.massOutline).toEqual([]);
    expect(forest.elements).toEqual([]);
    expect(forest.backTrees).toEqual([]);
  });

  it("reuses cached placements without changing the scene", () => {
    // Four blocks (forest, mountain, plain, water), then one forest cell
    // painted plain: the scene from a half-warm cache must equal a cold one.
    const blocks = [Biome.Forest, Biome.Mountain, Biome.Plain, Biome.Water];
    const map = (painted: boolean): CellJSON[] => {
      const cells: CellJSON[] = [];
      for (let q = 0; q < 12; q++) {
        for (let row = 0; row < 10; row++) {
          const r = row - (q - (q & 1)) / 2;
          let block = (q < 6 ? 0 : 1) + (row < 5 ? 0 : 2);
          if (painted && q === 3 && row === 4) block = 2;
          cells.push(cell(q, r, blocks[block], block));
        }
      }
      return cells;
    };
    clearPlacementCache();
    const cold = buildIllustratedScene(map(true), Orientation.FlatTop, 7);
    clearPlacementCache();
    buildIllustratedScene(map(false), Orientation.FlatTop, 7);
    const warm = buildIllustratedScene(map(true), Orientation.FlatTop, 7);
    expect(warm).toEqual(cold);
  });
});
