import type { Point, Polygon } from "../../domain/layout";
import type { EdgeGraph } from "./edgeGraph";

/** Consecutive chains share their junction point exactly: kept once. */
export function assembleRegionLoops(
  regionId: number,
  graph: EdgeGraph,
  chainPoints: Map<string, Point[]>,
): Polygon[] {
  const loopSteps = graph.regionLoops.get(regionId);
  if (!loopSteps) return [];

  return loopSteps.map((steps) => {
    const loop: Polygon = [];
    for (const step of steps) {
      const points = chainPoints.get(step.chainId);
      if (!points) continue;
      const ordered = step.reversed ? [...points].reverse() : points;
      const toAdd = loop.length === 0 ? ordered : ordered.slice(1);
      for (const p of toAdd) loop.push(p);
    }
    if (loop.length > 1 && loop[0].x === loop[loop.length - 1].x && loop[0].y === loop[loop.length - 1].y) {
      loop.pop();
    }
    return loop;
  });
}
