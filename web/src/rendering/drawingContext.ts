// The part of the Canvas 2D API the illustrated map uses; svgContext.ts
// implements it too, so one drawing serves the screen, the PNG and the SVG.
export interface DrawingContext {
  fillStyle: string | CanvasGradient | CanvasPattern;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
  lineCap: CanvasLineCap;
  lineJoin: CanvasLineJoin;
  globalAlpha: number;

  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void;
  arc(x: number, y: number, radius: number, startAngle: number, endAngle: number): void;
  ellipse(
    x: number,
    y: number,
    radiusX: number,
    radiusY: number,
    rotation: number,
    startAngle: number,
    endAngle: number,
  ): void;
  rect(x: number, y: number, w: number, h: number): void;
  closePath(): void;

  setLineDash(segments: number[]): void;

  fill(fillRule?: CanvasFillRule): void;
  stroke(): void;
  clip(fillRule?: CanvasFillRule): void;

  save(): void;
  restore(): void;
  translate(x: number, y: number): void;
  rotate(angle: number): void;
  scale(x: number, y: number): void;
}

interface BlurGroups {
  blurredGroup(radius: number, draw: () => void): void;
}

/** A canvas draws the layer on a canvas of its own and lays it back with
 * `filter` (every current browser, Safari since 18). */
export function blurredLayer(ctx: DrawingContext, radius: number, draw: (layer: DrawingContext) => void): void {
  if ("blurredGroup" in ctx) {
    (ctx as DrawingContext & BlurGroups).blurredGroup(radius, () => draw(ctx));
    return;
  }
  const canvas = ctx as CanvasRenderingContext2D;
  const transform = canvas.getTransform();
  const layer = document.createElement("canvas");
  layer.width = canvas.canvas.width;
  layer.height = canvas.canvas.height;
  const layerCtx = layer.getContext("2d");
  if (!layerCtx) return;
  layerCtx.setTransform(transform);
  draw(layerCtx);
  canvas.save();
  canvas.setTransform(1, 0, 0, 1, 0, 0);
  canvas.filter = `blur(${radius * Math.hypot(transform.a, transform.b)}px)`;
  canvas.drawImage(layer, 0, 0);
  canvas.restore();
}

/** 32 Mpx, 128 MB: under every browser's canvas limit. */
const MAX_CANVAS_PIXELS = 2 ** 25;

/** Device pixels per map unit for a map shown at `zoom`, within the
 * browser's canvas limit. */
// ponytail: one canvas for the whole map, so a large map zoomed in blurs
// past MAX_CANVAS_PIXELS; drawing only the visible part would lift that.
export function canvasScale(zoom: number, width: number, height: number): number {
  return Math.min(
    (window.devicePixelRatio || 1) * zoom,
    Math.sqrt(MAX_CANVAS_PIXELS / Math.max(1, width * height)),
  );
}
