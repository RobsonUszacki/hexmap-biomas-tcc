import { describe, expect, it } from "vitest";
import { Orientation } from "../domain/hexmap";
import { axialToPixel, hexCorners } from "../domain/layout";
import { hexEdges } from "./hexGrid";

const hexes = (cells: [number, number][]) =>
  cells.map(([q, r]) => hexCorners(axialToPixel({ q, r }, 24, Orientation.FlatTop), 24, Orientation.FlatTop));

describe("hexEdges", () => {
  it("draws a shared edge once", () => {
    expect(hexEdges(hexes([[0, 0]]))).toHaveLength(6);
    expect(hexEdges(hexes([[0, 0], [1, 0]]))).toHaveLength(11);
    const flower: [number, number][] = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]];
    expect(hexEdges(hexes(flower))).toHaveLength(30);
  });
});
