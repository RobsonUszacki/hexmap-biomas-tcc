import { describe, expect, it } from "vitest";
import { Orientation } from "./hexmap";
import { axialToPixel, hexCorners, pixelToAxial } from "./layout";

describe("pixelToAxial", () => {
  it("finds the cell of its center and of points just inside its corners, in both orientations", () => {
    for (const orientation of [Orientation.FlatTop, Orientation.PointyTop]) {
      for (let q = -3; q <= 3; q++) {
        for (let r = -3; r <= 3; r++) {
          const center = axialToPixel({ q, r }, 24, orientation);
          expect(pixelToAxial(center, 24, orientation)).toEqual({ q, r });
          for (const corner of hexCorners(center, 24, orientation)) {
            const inside = { x: center.x + (corner.x - center.x) * 0.9, y: center.y + (corner.y - center.y) * 0.9 };
            expect(pixelToAxial(inside, 24, orientation)).toEqual({ q, r });
          }
        }
      }
    }
  });
});
