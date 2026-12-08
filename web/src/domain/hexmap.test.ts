import { describe, expect, it } from "vitest";
import { Biome, blankRectangularCells, CellOrigin, coordKey, cutRectangle, keepUnchangedCells, Orientation, translateCells, type CellJSON } from "./hexmap";

const cell = (q: number, biome: Biome): CellJSON => ({
  q, r: 0, biome, elevation: 0.5, temperature: 0.5, humidity: 0.5, regionId: q, origin: CellOrigin.Generated, preserved: false,
});

describe("keepUnchangedCells", () => {
  it("keeps the old object for an equal cell, takes the new one for a changed cell, and returns a new array", () => {
    const prev = [cell(0, Biome.Forest), cell(1, Biome.Forest)];
    const next = [cell(0, Biome.Forest), cell(1, Biome.Plain)];
    const kept = keepUnchangedCells(prev, next);
    expect(kept[0]).toBe(prev[0]);
    expect(kept[1]).toBe(next[1]);
    expect(kept).not.toBe(prev);
  });
});

describe("blankRectangularCells with a noise origin", () => {
  // As hexmap.Project.Expand after growing 3 left and 1 up: an odd count,
  // so the corner line of hexagons is the shifted one.
  it("numbers from the corner and covers the rectangle in noise space", () => {
    for (const orientation of [Orientation.PointyTop, Orientation.FlatTop]) {
      const corner = orientation === Orientation.PointyTop ? { q: -3 + 1, r: -1 } : { q: -3, r: -1 + 2 };
      const cells = blankRectangularCells(9, 5, orientation, corner);
      expect(cells).toHaveLength(45);
      expect(cells.some((c) => c.q === 0 && c.r === 0)).toBe(true);
      const inNoise = new Set(translateCells(cells, corner).map(coordKey));
      for (let col = -3; col < 6; col++) {
        for (let row = -1; row < 4; row++) {
          const q = orientation === Orientation.PointyTop ? col - (row - (row & 1)) / 2 : col;
          const r = orientation === Orientation.PointyTop ? row : row - (col - (col & 1)) / 2;
          expect(inNoise.has(coordKey({ q, r }))).toBe(true);
        }
      }
    }
  });
});

describe("cutRectangle", () => {
  // Odd cuts flip which line of hexagons is shifted: the kept cells must
  // still be the inner rectangle, at the same places in the noise.
  it.each([Orientation.FlatTop, Orientation.PointyTop])("keeps every remaining cell in place in the noise (%s)", (orientation) => {
    const origin = { q: 3, r: -2 };
    const all = blankRectangularCells(9, 7, orientation, origin);
    const margins = { left: 1, top: 3, right: 2, bottom: 1 };
    const cut = cutRectangle(all, origin, 9, 7, margins, orientation);
    expect(cut.kept).toHaveLength(6 * 3);
    expect(cut.hidden).toHaveLength(9 * 7 - 6 * 3);
    const inNoise = (cells: CellJSON[], o: { q: number; r: number }) => new Set(translateCells(cells, o).map(coordKey));
    const expected = inNoise(blankRectangularCells(6, 3, orientation, cut.origin), cut.origin);
    expect(inNoise(cut.kept, cut.origin)).toEqual(expected);
    // The kept cells are the original ones, now numbered from the new corner.
    const before = inNoise(all, origin);
    for (const key of inNoise(cut.kept, cut.origin)) expect(before.has(key)).toBe(true);
  });
});
