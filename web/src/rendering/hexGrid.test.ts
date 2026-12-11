import { describe, expect, it } from "vitest";
import { Orientation } from "../domain/hexmap";
import { axialToPixel, hexCorners } from "../domain/layout";
import { drawHexGrid, hexEdges } from "./hexGrid";
import { SvgContext } from "./svgContext";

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

it("writes the opacity and dashes into the SVG", () => {
  const ctx = new SvgContext();
  drawHexGrid(ctx, hexEdges(hexes([[0, 0]])), { width: 2, kind: "dotted", color: "#112233", opacity: 0.35 });
  const svg = ctx.toSVG(100, 100);
  expect(svg).toContain('stroke="#112233"');
  expect(svg).toContain("stroke-dasharray=");
  expect(svg).toMatch(/opacity="0\.35"/);
});
