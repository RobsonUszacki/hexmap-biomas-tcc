// Spread over a region's interior: the count grows with the area, so the
// spacing is large. Each element keeps `margin` from the boundary, so it
// never needs depth ordering against other regions.
import type { Point, Polygon } from "../../domain/layout";
import { distanceToBoundary } from "../geometry/distanceToBoundary";
import { stableSample } from "../sampling/stableSample";
import { seededRandom } from "../seededRandom";

export interface ScatterMark {
  x: number;
  y: number;
  scale: number;
  variant: number;
  /** One draw per map and layer, give or take ANGLE_JITTER: dunes facing
   * one wind. */
  angle: number;
  temperature?: number;
}

const ANGLE_JITTER = Math.PI / 12;

export interface ScatterParams {
  worldSeed: number;
  /** The viewport offset: marks are fixed to map positions (stableSample). */
  origin: Point;
  /** So two layers never share a field. */
  tag: string;
  minSpacing: number;
  margin: number;
  temperatureAt?: (p: Point) => number;
}

/** Sorted by y, so drawing in order puts nearer elements on top. */
export function placeScatter(loops: Polygon[], params: ScatterParams): ScatterMark[] {
  const { worldSeed, origin, tag, minSpacing, margin, temperatureAt } = params;
  const angle = seededRandom(worldSeed, tag, "angle")() * Math.PI * 2;
  return stableSample(loops, { worldSeed, tag, minDistance: minSpacing, origin })
    .filter((p) => distanceToBoundary(p, loops, margin) >= margin)
    .map((p) => ({
      x: p.x,
      y: p.y,
      scale: 0.8 + p.rand() * 0.4,
      variant: p.rand(),
      angle: angle + (p.rand() * 2 - 1) * ANGLE_JITTER,
      ...(temperatureAt && { temperature: temperatureAt(p) }),
    }))
    .sort((a, b) => a.y - b.y);
}
