import { describe, expect, it } from "vitest";
import { placeForestTrees } from "./forest";

const O = { x: 0, y: 0 };

const bigSquare = [
  { x: 0, y: 0 },
  { x: 200, y: 0 },
  { x: 200, y: 200 },
  { x: 0, y: 200 },
];

describe("placeForestTrees", () => {
  it("is deterministic for the same world seed and region id", () => {
    const a = placeForestTrees([bigSquare], { worldSeed: 42, origin: O });
    const b = placeForestTrees([bigSquare], { worldSeed: 42, origin: O });
    expect(a).toEqual(b);
  });

  it("differs across world seeds", () => {
    const a = placeForestTrees([bigSquare], { worldSeed: 1, origin: O });
    const b = placeForestTrees([bigSquare], { worldSeed: 2, origin: O });
    expect(a).not.toEqual(b);
  });

  // The forest grows to the right: trees along the unchanged stretch of the
  // front edge stay as they were.
  it("keeps the trees of the part of a region that did not change", () => {
    const wide = [{ x: 0, y: 0 }, { x: 300, y: 0 }, { x: 300, y: 200 }, { x: 0, y: 200 }];
    const left = (trees: ReturnType<typeof placeForestTrees>["trees"]) => trees.filter((t) => t.x < 140);
    const a = left(placeForestTrees([bigSquare], { worldSeed: 1, origin: O }).trees);
    const b = left(placeForestTrees([wide], { worldSeed: 1, origin: O }).trees);
    expect(a.length).toBeGreaterThan(5);
    expect(b).toEqual(a);
  });

  it("returns no trees or mass geometry for an empty loop list", () => {
    expect(placeForestTrees([], { worldSeed: 1, origin: O })).toEqual({ trees: [], backTrees: [], massFill: [], massOutline: [] });
  });

  it("gives every tree a positive scale within a sane range", () => {
    const { trees } = placeForestTrees([bigSquare], { worldSeed: 5, origin: O });
    for (const t of trees) {
      expect(t.scale).toBeGreaterThan(0);
      expect(t.scale).toBeLessThanOrEqual(1.3);
    }
  });

  it("produces a non-trivial number of trees along the bottom edge band", () => {
    const { trees } = placeForestTrees([bigSquare], { worldSeed: 5, origin: O });
    expect(trees.length).toBeGreaterThan(5);
  });

  it("keeps every tree near the downward-facing (bottom) edge, not scattered across the interior or along other edges", () => {
    // The inset moves a square's corner 10/√2 per axis, so the bottom edge
    // sits at y≈192.93; the band lies inward of it.
    const { trees } = placeForestTrees([bigSquare], { worldSeed: 5, origin: O });
    expect(trees.length).toBeGreaterThan(0);
    for (const t of trees) {
      expect(t.y).toBeGreaterThan(170);
      expect(t.y).toBeLessThanOrEqual(193 + 1e-6);
    }
  });

  it("also returns massFill: the boundary inset by MASS_INSET on every side", () => {
    const { massFill } = placeForestTrees([bigSquare], { worldSeed: 5, origin: O });
    expect(massFill).toHaveLength(1);
    expect(massFill[0]).toHaveLength(bigSquare.length);

    for (const p of massFill[0]) {
      expect(p.x).toBeGreaterThan(0);
      expect(p.x).toBeLessThan(200);
      expect(p.y).toBeGreaterThan(0);
      expect(p.y).toBeLessThan(200);
    }
  });

  it("scatters plain, unoutlined backTrees along the upward-facing (top) edge", () => {
    const { backTrees } = placeForestTrees([bigSquare], { worldSeed: 5, origin: O });
    expect(backTrees.length).toBeGreaterThan(0);
    for (const t of backTrees) {
      expect(t.y).toBeLessThan(40);
    }
  });

  it("places no trees for a loop with no edges at all (degenerate down to a point)", () => {
    const degenerate = [
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 0, y: 0 },
    ];
    expect(placeForestTrees([degenerate], { worldSeed: 1, origin: O }).trees).toEqual([]);
  });

  it("covers the whole front edge fairly uniformly, with no long bare stretch", () => {
    // A density-noise gate once blanked out long stretches of a front edge.
    const longRect = [
      { x: 0, y: 0 },
      { x: 600, y: 0 },
      { x: 600, y: 100 },
      { x: 0, y: 100 },
    ];
    const { trees } = placeForestTrees([longRect], { worldSeed: 7, origin: O });
    expect(trees.length).toBeGreaterThan(10);
    const xs = trees.map((t) => t.x).sort((a, b) => a - b);
    for (let i = 1; i < xs.length; i++) {
      expect(xs[i] - xs[i - 1]).toBeLessThan(30); // 3x the default minSpacing (10)
    }
  });

  it("never samples a tree past the region's own ORIGINAL (un-inset) edge", () => {
    // A band straddling the inset edge once put trees' feet in the water.
    const { trees } = placeForestTrees([bigSquare], { worldSeed: 5, origin: O });
    expect(trees.length).toBeGreaterThan(0);
    for (const t of trees) {
      expect(t.x).toBeGreaterThan(0);
      expect(t.x).toBeLessThan(200);
      expect(t.y).toBeGreaterThan(0);
      expect(t.y).toBeLessThan(200);
    }
  });

  it("classifies a hole's edges correctly: outlined (front) trees near the hole's TOP (forest above), plain (back) trees near its BOTTOM (forest below)", () => {
    // A hole's outward normal points into the forest: its top edge, forest
    // above, is a front edge (signOfLargestLoop flips it).
    const outer = [
      { x: 0, y: 0 },
      { x: 200, y: 0 },
      { x: 200, y: 200 },
      { x: 0, y: 200 },
    ];
    const hole = [
      { x: 50, y: 50 },
      { x: 50, y: 150 },
      { x: 150, y: 150 },
      { x: 150, y: 50 },
    ];
    const { trees, backTrees } = placeForestTrees([outer, hole], { worldSeed: 5, origin: O });

    const nearHole = (t: { x: number; y: number }) => t.x > 40 && t.x < 160 && t.y > 30 && t.y < 170;
    const frontNearHole = trees.filter(nearHole);
    const backNearHole = backTrees.filter(nearHole);
    expect(frontNearHole.length).toBeGreaterThan(0);
    expect(backNearHole.length).toBeGreaterThan(0);

    for (const t of frontNearHole) expect(t.y).toBeLessThan(100);
    for (const t of backNearHole) expect(t.y).toBeGreaterThan(100);
  });

  it("runs the mass to a joined border, with no trees or outline along it", () => {
    const bottom = Array.from({ length: 21 }, (_, i) => ({ x: 200 - i * 10, y: 200 }));
    const square = [{ x: 0, y: 0 }, { x: 200, y: 0 }, ...bottom];
    const joined = new Set(bottom.map((p) => `${p.x},${p.y}`));
    const plain = placeForestTrees([square], { worldSeed: 5, origin: O });
    const joinedForest = placeForestTrees([square], { worldSeed: 5, origin: O, joined });
    expect(Math.max(...joinedForest.massFill[0].map((p) => p.y))).toBeCloseTo(200);
    expect(Math.max(...plain.massFill[0].map((p) => p.y))).toBeLessThan(195);
    expect(joinedForest.trees.filter((t) => t.y > 170 && t.x > 50 && t.x < 150)).toHaveLength(0);
    for (const run of joinedForest.massOutline) {
      for (let i = 1; i < run.length; i++) {
        const midY = (run[i - 1].y + run[i].y) / 2;
        const midX = (run[i - 1].x + run[i].x) / 2;
        expect(midY > 199 && midX > 50 && midX < 150).toBe(false);
      }
    }
  });

  it("pulls the mass away from a hole (a lake, a mountain) instead of over it", () => {
    const outer = [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 200 }, { x: 0, y: 200 }];
    const hole = [{ x: 50, y: 50 }, { x: 50, y: 150 }, { x: 150, y: 150 }, { x: 150, y: 50 }];
    const { massFill } = placeForestTrees([outer, hole], { worldSeed: 5, origin: O });
    const xs = massFill[1].map((p) => p.x);
    expect(Math.min(...xs)).toBeLessThan(45);
    expect(Math.max(...xs)).toBeGreaterThan(155);
  });
  it("scales the trees by sizeScale and marks about altChance of them alt, keeping the same positions", () => {
    const base = placeForestTrees([bigSquare], { worldSeed: 5, origin: O });
    const jungle = placeForestTrees([bigSquare], { worldSeed: 5, origin: O, sizeScale: 1.2, altChance: 0.25 });
    expect(jungle.trees.map((t) => [t.x, t.y])).toEqual(base.trees.map((t) => [t.x, t.y]));
    jungle.trees.forEach((t, i) => expect(t.scale).toBeCloseTo(base.trees[i].scale * 1.2));
    expect(base.trees.some((t) => t.alt)).toBe(false);
    const all = [...jungle.trees, ...jungle.backTrees];
    const share = all.filter((t) => t.alt).length / all.length;
    expect(share).toBeGreaterThan(0.1);
    expect(share).toBeLessThan(0.45);
  });
});
