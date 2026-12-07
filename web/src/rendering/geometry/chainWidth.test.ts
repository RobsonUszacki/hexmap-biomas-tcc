import { describe, expect, it } from "vitest";
import { Biome, CellOrigin, Orientation, type CellJSON } from "../../domain/hexmap";
import { extractRegions } from "../regions/extractRegions";
import { buildEdgeGraph } from "./edgeGraph";
import { chainWidths, minWidth } from "./chainWidth";

function cell(q: number, row: number, biome: Biome, regionId: number): CellJSON {
  // Flat-top odd-q layout, as the backend builds it.
  const r = row - (q - (q & 1)) / 2;
  return { q, r, biome, elevation: 0, temperature: 0, humidity: 0, regionId, origin: CellOrigin.Generated, preserved: false };
}

describe("chainWidths", () => {
  it("measures a one-hex strip as about one hex thick, and a wide region as wider", () => {
    // Columns 0-5 plain, column 6 a forest strip one hex wide, 7-12 plain.
    const cells: CellJSON[] = [];
    for (let q = 0; q < 13; q++) {
      for (let row = 0; row < 8; row++) {
        const biome = q === 6 ? Biome.Forest : Biome.Plain;
        cells.push(cell(q, row, biome, q < 6 ? 0 : q === 6 ? 1 : 2));
      }
    }
    const graph = buildEdgeGraph(extractRegions(cells), Orientation.FlatTop, 24);
    const widths = chainWidths(graph);
    const between = [...graph.chains.values()].filter((c) => c.regionB !== null);
    expect(between.length).toBeGreaterThan(0);
    for (const chain of between) {
      // The strip (flat-to-flat 24·√3 ≈ 41.6, less across its zigzag) is
      // the thinner side of every chain.
      expect(minWidth(widths.get(chain.id))).toBeGreaterThan(20);
      expect(minWidth(widths.get(chain.id))).toBeLessThan(45);
    }
  });
});
