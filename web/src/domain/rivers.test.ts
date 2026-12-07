import { describe, expect, it } from "vitest";
import { Orientation, coordKey, neighbors } from "./hexmap";
import type { Point } from "./layout";
import { axialToPixel } from "./layout";
import type { RiverJSON } from "./rivers";
import { bankEnd, riverOutline, riverPaths, riverStrokeWidth } from "./rivers";

const HEX_SIZE = 24;
const BOTH_ORIENTATIONS = [Orientation.PointyTop, Orientation.FlatTop];

function centersFor(coords: { q: number; r: number }[], orientation: Orientation) {
  return new Map(
    coords.map((c) => [coordKey(c), axialToPixel(c, HEX_SIZE, orientation)]),
  );
}

function angleDeg(from: Point, to: Point): number {
  return (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI;
}

function lineAngleBetween(a: number, b: number): number {
  const d = Math.abs(a - b) % 180;
  return d > 90 ? 180 - d : d;
}

describe("riverPaths — direction of travel", () => {
  // Rivers were once drawn on the side two cells share, perpendicular to
  // the flow.
  it("draws each step along the line of travel, not perpendicular to it", () => {
    for (const orientation of BOTH_ORIENTATIONS) {
      for (const neighbor of neighbors({ q: 0, r: 0 })) {
        const centers = centersFor([{ q: 0, r: 0 }, neighbor], orientation);
        const rivers: RiverJSON[] = [
          { edges: [{ fromQ: 0, fromR: 0, toQ: neighbor.q, toR: neighbor.r, flow: 1 }] },
        ];

        const [path] = riverPaths(rivers, centers, orientation, HEX_SIZE);
        expect(path, `neighbor ${neighbor.q},${neighbor.r}`).toBeDefined();

        const pts = path.points;
        const a = centers.get(coordKey({ q: 0, r: 0 }))!;
        const b = centers.get(coordKey(neighbor))!;

        const travel = angleDeg(a, b);
        const drawn = angleDeg(pts[0], pts[pts.length - 1]);
        expect(
          lineAngleBetween(travel, drawn),
          `neighbor ${neighbor.q},${neighbor.r} drawn at ${drawn.toFixed(0)}° vs travel ${travel.toFixed(0)}°`,
        ).toBeLessThan(1);
      }
    }
  });

  it("runs from one hexagon's centre to the next hexagon's centre", () => {
    for (const orientation of BOTH_ORIENTATIONS) {
      const neighbor = neighbors({ q: 0, r: 0 })[0];
      const centers = centersFor([{ q: 0, r: 0 }, neighbor], orientation);
      const rivers: RiverJSON[] = [
        { edges: [{ fromQ: 0, fromR: 0, toQ: neighbor.q, toR: neighbor.r, flow: 1 }] },
      ];

      const [path] = riverPaths(rivers, centers, orientation, HEX_SIZE);
      const pts = path.points;
      const a = centers.get(coordKey({ q: 0, r: 0 }))!;
      const b = centers.get(coordKey(neighbor))!;

      expect(pts[0].x).toBeCloseTo(a.x, 2);
      expect(pts[0].y).toBeCloseTo(a.y, 2);
      expect(pts[pts.length - 1].x).toBeCloseTo(b.x, 2);
      expect(pts[pts.length - 1].y).toBeCloseTo(b.y, 2);
    }
  });

  it("stays within the corridor of the cells it passes through", () => {
    // The smoothing must never bulge the river into a cell its course skips.
    const course = [
      { q: 0, r: 0 },
      { q: 1, r: 0 },
      { q: 1, r: 1 },
      { q: 2, r: 1 },
    ];
    const centers = centersFor(course, Orientation.PointyTop);
    const rivers: RiverJSON[] = [
      {
        edges: course.slice(0, -1).map((c, i) => ({
          fromQ: c.q,
          fromR: c.r,
          toQ: course[i + 1].q,
          toR: course[i + 1].r,
          flow: 1,
        })),
      },
    ];

    const [path] = riverPaths(rivers, centers, Orientation.PointyTop, HEX_SIZE);
    for (const p of path.points) {
      const nearest = Math.min(
        ...course.map((c) => {
          const centre = centers.get(coordKey(c))!;
          return Math.hypot(p.x - centre.x, p.y - centre.y);
        }),
      );
      expect(nearest).toBeLessThanOrEqual(HEX_SIZE);
    }
  });
});

describe("riverPaths — continuity and structure", () => {
  it("joins consecutive steps into one continuous path", () => {
    const course = [
      { q: 0, r: 0 },
      { q: 1, r: 0 },
      { q: 2, r: 0 },
      { q: 3, r: 0 },
    ];
    const centers = centersFor(course, Orientation.PointyTop);
    const rivers: RiverJSON[] = [
      {
        edges: course.slice(0, -1).map((c, i) => ({
          fromQ: c.q,
          fromR: c.r,
          toQ: course[i + 1].q,
          toR: course[i + 1].r,
          flow: 1,
        })),
      },
    ];

    const paths = riverPaths(rivers, centers, Orientation.PointyTop, HEX_SIZE);
    expect(paths).toHaveLength(1);

    const pts = paths[0].points;
    const first = centers.get(coordKey(course[0]))!;
    const last = centers.get(coordKey(course[course.length - 1]))!;
    expect(pts[0].x).toBeCloseTo(first.x, 2);
    expect(pts[pts.length - 1].x).toBeCloseTo(last.x, 2);
  });

  it("splits into separate widths at a confluence, meeting at the joint", () => {
    const course = [
      { q: 0, r: 0 },
      { q: 1, r: 0 },
      { q: 2, r: 0 },
    ];
    const centers = centersFor(course, Orientation.PointyTop);
    const rivers: RiverJSON[] = [
      {
        edges: [
          { fromQ: 0, fromR: 0, toQ: 1, toR: 0, flow: 1 },
          { fromQ: 1, fromR: 0, toQ: 2, toR: 0, flow: 3 },
        ],
      },
    ];

    const paths = riverPaths(rivers, centers, Orientation.PointyTop, HEX_SIZE);
    expect(paths).toHaveLength(2);
    expect(paths[0].flow).toBe(1);
    expect(paths[1].flow).toBe(3);

    const endOfThin = paths[0].points.at(-1)!;
    const startOfWide = paths[1].points[0];
    expect(endOfThin.x).toBeCloseTo(startOfWide.x, 2);
    expect(endOfThin.y).toBeCloseTo(startOfWide.y, 2);
  });

  it("draws a shared stretch once, so merged courses do not stack strokes", () => {
    const course = [
      { q: 0, r: 0 },
      { q: 1, r: 0 },
    ];
    const centers = centersFor(course, Orientation.PointyTop);
    const shared = { fromQ: 0, fromR: 0, toQ: 1, toR: 0, flow: 2 };
    const rivers: RiverJSON[] = [{ edges: [shared] }, { edges: [shared] }];

    expect(riverPaths(rivers, centers, Orientation.PointyTop, HEX_SIZE)).toHaveLength(1);
  });

  it("skips steps whose cells are not on the map", () => {
    const centers = centersFor([{ q: 0, r: 0 }], Orientation.PointyTop);
    const rivers: RiverJSON[] = [
      { edges: [{ fromQ: 9, fromR: 9, toQ: 9, toR: 10, flow: 1 }] },
    ];
    expect(riverPaths(rivers, centers, Orientation.PointyTop, HEX_SIZE)).toHaveLength(0);
  });

  it("draws a river leaving the map out to the edge of its border hexagon", () => {
    for (const orientation of BOTH_ORIENTATIONS) {
      const onMap = [
        { q: 0, r: 0 },
        { q: 1, r: 0 },
      ];
      const offMap = { q: 2, r: 0 };
      const centers = centersFor(onMap, orientation);
      const rivers: RiverJSON[] = [
        {
          edges: [
            { fromQ: 0, fromR: 0, toQ: 1, toR: 0, flow: 1 },
            { fromQ: 1, fromR: 0, toQ: 2, toR: 0, flow: 1 },
          ],
        },
      ];

      const [path] = riverPaths(rivers, centers, orientation, HEX_SIZE);
      const points = path.points;
      const end = points[points.length - 1];
      const last = centers.get(coordKey(onMap[1]))!;
      const beyond = axialToPixel(offMap, HEX_SIZE, orientation);
      expect(end.x).toBeCloseTo((last.x + beyond.x) / 2, 2);
      expect(end.y).toBeCloseTo((last.y + beyond.y) / 2, 2);
    }
  });

  it("returns nothing for an empty overlay", () => {
    const centers = centersFor([{ q: 0, r: 0 }], Orientation.PointyTop);
    expect(riverPaths([], centers, Orientation.PointyTop, HEX_SIZE)).toHaveLength(0);
  });
});

describe("riverStrokeWidth", () => {
  it("grows with flow, so a trunk reads wider than its headwaters", () => {
    expect(riverStrokeWidth(9, HEX_SIZE)).toBeGreaterThan(riverStrokeWidth(1, HEX_SIZE));
  });

  it("grows sublinearly, so a large trunk does not render as a blob", () => {
    expect(riverStrokeWidth(16, HEX_SIZE)).toBeLessThan(riverStrokeWidth(1, HEX_SIZE) * 16);
    expect(riverStrokeWidth(16, HEX_SIZE)).toBeCloseTo(riverStrokeWidth(1, HEX_SIZE) * 4, 6);
  });

  it("stays narrower than a hexagon, so a river reads as a line on the terrain", () => {
    expect(riverStrokeWidth(64, HEX_SIZE)).toBeLessThan(HEX_SIZE);
  });

  it("never falls below the single-source width", () => {
    expect(riverStrokeWidth(0, HEX_SIZE)).toBe(riverStrokeWidth(1, HEX_SIZE));
  });
});

describe("riverPaths — shape", () => {
  const straight = [0, 1, 2, 3, 4, 5].map((q) => ({ q, r: 0 }));
  const centers = centersFor(straight, Orientation.PointyTop);
  const course = (flow = 1): RiverJSON[] => [
    {
      edges: straight.slice(0, -1).map((c, i) => ({
        fromQ: c.q, fromR: c.r, toQ: straight[i + 1].q, toR: straight[i + 1].r, flow,
      })),
    },
  ];
  const y0 = centers.get(coordKey(straight[0]))!.y;

  it("makes a straight run of hexagons wander instead of drawing a ruler line", () => {
    const [path] = riverPaths(course(), centers, Orientation.PointyTop, HEX_SIZE);
    const off = Math.max(...path.points.map((p) => Math.abs(p.y - y0)));
    expect(off).toBeGreaterThan(HEX_SIZE * 0.1);
    expect(off).toBeLessThan(HEX_SIZE * 0.4);
  });

  it("is deterministic, so a map redraws the same way every time", () => {
    expect(riverPaths(course(), centers, Orientation.PointyTop, HEX_SIZE)).toEqual(
      riverPaths(course(), centers, Orientation.PointyTop, HEX_SIZE),
    );
  });

  it("does not repeat one swing per hexagon: its turns are fewer than its steps", () => {
    // A per-step S-curve gave two sign changes per step.
    const [path] = riverPaths(course(), centers, Orientation.PointyTop, HEX_SIZE);
    const off = path.points.map((p) => p.y - y0).filter((v) => Math.abs(v) > 1);
    let crossings = 0;
    for (let i = 1; i < off.length; i++) if (Math.sign(off[i]) !== Math.sign(off[i - 1])) crossings++;
    expect(crossings).toBeLessThan(straight.length - 1);
  });

  it("starts as a thread at its source and widens downstream", () => {
    const [path] = riverPaths(course(), centers, Orientation.PointyTop, HEX_SIZE);
    expect(path.widths[0]).toBeLessThan(path.widths[path.widths.length - 1] * 0.5);
    for (let i = 1; i < path.widths.length; i++) expect(path.widths[i]).toBeGreaterThanOrEqual(path.widths[i - 1]);
  });

  it("keeps a full width past a confluence", () => {
    const [, wide] = riverPaths(
      [{ edges: [{ fromQ: 0, fromR: 0, toQ: 1, toR: 0, flow: 1 }, { fromQ: 1, fromR: 0, toQ: 2, toR: 0, flow: 3 }] }],
      centers,
      Orientation.PointyTop,
      HEX_SIZE,
    );
    expect(new Set(wide.widths).size).toBe(1);
  });

  it("outlines the water as one closed shape around the centre line", () => {
    const [path] = riverPaths(course(), centers, Orientation.PointyTop, HEX_SIZE);
    expect(path.d.startsWith("M ")).toBe(true);
    expect(path.d.endsWith(" Z")).toBe(true);
    const outline = riverOutline(path.points, path.widths, 0);
    expect(outline.length).toBeGreaterThan(path.points.length * 2);
  });

  it("stops the inked banks before a mouth, leaving the river open into the water", () => {
    const [path] = riverPaths(course(), centers, Orientation.PointyTop, HEX_SIZE);
    const last = path.points.length - 1;
    expect(bankEnd(path, false, HEX_SIZE)).toBe(last);
    const mouth = bankEnd(path, true, HEX_SIZE);
    expect(mouth).toBeLessThan(last);
    const end = path.points[last];
    expect(Math.hypot(path.points[mouth].x - end.x, path.points[mouth].y - end.y)).toBeGreaterThan(HEX_SIZE * 0.8);
  });
});
