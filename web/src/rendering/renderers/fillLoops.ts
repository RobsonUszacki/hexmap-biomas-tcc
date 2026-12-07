// "evenodd" matches pointInPolygonWithHoles, so islands in lakes nest.
import type { Polygon } from "../../domain/layout";
import type { DrawingContext } from "../drawingContext";

export function traceLoops(ctx: DrawingContext, loops: Polygon[]): void {
  ctx.beginPath();
  for (const loop of loops) {
    if (loop.length === 0) continue;
    ctx.moveTo(loop[0].x, loop[0].y);
    for (let i = 1; i < loop.length; i++) ctx.lineTo(loop[i].x, loop[i].y);
    ctx.closePath();
  }
}

export function fillLoops(ctx: DrawingContext, loops: Polygon[], color: string): void {
  if (loops.length === 0) return;
  traceLoops(ctx, loops);
  ctx.fillStyle = color;
  ctx.fill("evenodd");
}
