// Writes SVG from the same drawing code as the canvas. Points go through
// the current transform as they are added, as on a canvas; each clip also
// carries the one before it, since a canvas clip intersects. Paths are written
// relative, from points already rounded, so the offsets add up exactly.
import type { DrawingContext } from "./drawingContext";

type Matrix = [number, number, number, number, number, number];

type Style = Pick<DrawingContext, "fillStyle" | "strokeStyle" | "lineWidth" | "lineCap" | "lineJoin" | "globalAlpha">;

/** Quarter turns at most, so each arc's large-arc flag is always 0. */
const ARC_PIECE = Math.PI / 2;

function num(v: number): string {
  return String(Math.round(v * 100) / 100);
}

type Hundredths = [number, number];

/** A coordinate in hundredths, with no leading zero. */
function hundredths(v: number): string {
  const s = String(v / 100);
  if (s.startsWith("0.")) return s.slice(1);
  return s.startsWith("-0.") ? `-${s.slice(2)}` : s;
}

function pair([x, y]: Hundredths): string {
  const b = hundredths(y);
  return `${hundredths(x)}${b.startsWith("-") ? "" : ","}${b}`;
}

export class SvgContext implements DrawingContext {
  fillStyle: Style["fillStyle"] = "#000000";
  strokeStyle: Style["strokeStyle"] = "#000000";
  lineWidth = 1;
  lineCap: CanvasLineCap = "butt";
  lineJoin: CanvasLineJoin = "miter";
  globalAlpha = 1;

  private matrix: Matrix = [1, 0, 0, 1, 0, 0];
  private lineDash: number[] = [];
  private clipId: string | null = null;
  private stack: { style: Style; matrix: Matrix; clipId: string | null; lineDash: number[] }[] = [];
  private path: string[] = [];
  private current: Hundredths | null = null;
  private subpathStart: Hundredths | null = null;
  private defs: string[] = [];
  private body: string[] = [];
  /** The clip of the open <g>, so elements in a row share one attribute. */
  private groupClip: string | null = null;

  // ponytail: assumes uniform scale (the map only scales uniformly): line
  // widths and radii scale by one factor; a non-uniform scale would need
  // stroke transforms.
  private get scaleFactor(): number {
    const [a, b] = this.matrix;
    return Math.hypot(a, b);
  }

  private get rotation(): number {
    const [a, b] = this.matrix;
    return Math.atan2(b, a);
  }

  private point(x: number, y: number): Hundredths {
    const [a, b, c, d, e, f] = this.matrix;
    return [Math.round((a * x + c * y + e) * 100), Math.round((b * x + d * y + f) * 100)];
  }

  /** The point relative to the current one, which it then becomes. */
  private step(p: Hundredths): string {
    const from = this.current;
    this.current = p;
    return from ? pair([p[0] - from[0], p[1] - from[1]]) : pair(p);
  }

  private command(letter: string, p: Hundredths): void {
    // A path's first point is always an absolute move.
    this.path.push(`${this.current ? letter : "M"}${this.step(p)}`);
  }

  private multiply(n: Matrix): void {
    const [a, b, c, d, e, f] = this.matrix;
    const [na, nb, nc, nd, ne, nf] = n;
    this.matrix = [
      a * na + c * nb,
      b * na + d * nb,
      a * nc + c * nd,
      b * nc + d * nd,
      a * ne + c * nf + e,
      b * ne + d * nf + f,
    ];
  }

  save(): void {
    const { fillStyle, strokeStyle, lineWidth, lineCap, lineJoin, globalAlpha } = this;
    this.stack.push({
      style: { fillStyle, strokeStyle, lineWidth, lineCap, lineJoin, globalAlpha },
      matrix: [...this.matrix],
      clipId: this.clipId,
      lineDash: this.lineDash,
    });
  }

  restore(): void {
    const saved = this.stack.pop();
    if (!saved) return;
    Object.assign(this, saved.style);
    this.matrix = saved.matrix;
    this.clipId = saved.clipId;
    this.lineDash = saved.lineDash;
  }

  translate(x: number, y: number): void {
    this.multiply([1, 0, 0, 1, x, y]);
  }

  rotate(angle: number): void {
    const cos = Math.cos(angle), sin = Math.sin(angle);
    this.multiply([cos, sin, -sin, cos, 0, 0]);
  }

  scale(x: number, y: number): void {
    this.multiply([x, 0, 0, y, 0, 0]);
  }

  setLineDash(segments: number[]): void {
    this.lineDash = [...segments];
  }

  beginPath(): void {
    this.path = [];
    this.current = null;
    this.subpathStart = null;
  }

  moveTo(x: number, y: number): void {
    this.command("m", this.point(x, y));
    this.subpathStart = this.current;
  }

  lineTo(x: number, y: number): void {
    if (!this.current) this.moveTo(x, y);
    else this.command("l", this.point(x, y));
  }

  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void {
    if (!this.current) this.moveTo(cpx, cpy);
    const from = this.current!;
    const c = this.point(cpx, cpy);
    this.path.push(`q${pair([c[0] - from[0], c[1] - from[1]])} ${this.step(this.point(x, y))}`);
  }

  closePath(): void {
    if (!this.current) return;
    this.path.push("z");
    this.current = this.subpathStart;
  }

  rect(x: number, y: number, w: number, h: number): void {
    this.moveTo(x, y);
    this.lineTo(x + w, y);
    this.lineTo(x + w, y + h);
    this.lineTo(x, y + h);
    this.closePath();
  }

  arc(x: number, y: number, radius: number, startAngle: number, endAngle: number): void {
    this.ellipse(x, y, radius, radius, 0, startAngle, endAngle);
  }

  ellipse(x: number, y: number, rx: number, ry: number, rotation: number, startAngle: number, endAngle: number): void {
    let sweep = endAngle - startAngle;
    if (sweep >= Math.PI * 2) sweep = Math.PI * 2;
    else if (sweep < 0) sweep = (sweep % (Math.PI * 2)) + Math.PI * 2;
    const cos = Math.cos(rotation), sin = Math.sin(rotation);
    const at = (t: number) => {
      const px = rx * Math.cos(t), py = ry * Math.sin(t);
      return this.point(x + px * cos - py * sin, y + px * sin + py * cos);
    };
    const opensSubpath = !this.current;
    this.command("l", at(startAngle));
    if (opensSubpath) this.subpathStart = this.current;
    const s = this.scaleFactor;
    const degrees = ((rotation + this.rotation) * 180) / Math.PI;
    const pieces = Math.max(1, Math.ceil(sweep / ARC_PIECE - 1e-9));
    for (let i = 1; i <= pieces; i++) {
      const t = startAngle + (sweep * i) / pieces;
      this.path.push(`a${num(rx * s)} ${num(ry * s)} ${num(degrees)} 0 1 ${this.step(at(t))}`);
    }
  }

  private opacity(): string {
    return this.globalAlpha < 1 ? ` opacity="${num(this.globalAlpha)}"` : "";
  }

  private closeGroup(): void {
    if (this.groupClip) this.body.push(`</g>`);
    this.groupClip = null;
  }

  private emit(element: string): void {
    if (this.clipId !== this.groupClip) {
      this.closeGroup();
      if (this.clipId) this.body.push(`<g clip-path="url(#${this.clipId})">`);
      this.groupClip = this.clipId;
    }
    this.body.push(element);
  }

  fill(fillRule?: CanvasFillRule): void {
    if (this.path.length === 0) return;
    const rule = fillRule === "evenodd" ? ` fill-rule="evenodd"` : "";
    this.emit(`<path d="${this.path.join("")}" fill="${String(this.fillStyle)}"${rule}${this.opacity()}/>`);
  }

  stroke(): void {
    if (this.path.length === 0) return;
    const dash = this.lineDash.length
      ? ` stroke-dasharray="${this.lineDash.map((v) => num(v * this.scaleFactor)).join(" ")}"`
      : "";
    const cap = this.lineCap === "butt" ? "" : ` stroke-linecap="${this.lineCap}"`;
    const join = this.lineJoin === "miter" ? "" : ` stroke-linejoin="${this.lineJoin}"`;
    this.emit(
      `<path d="${this.path.join("")}" fill="none" stroke="${String(this.strokeStyle)}"` +
        ` stroke-width="${num(this.lineWidth * this.scaleFactor)}"${dash}${cap}${join}${this.opacity()}/>`,
    );
  }

  clip(fillRule?: CanvasFillRule): void {
    const id = `clip${this.defs.length}`;
    const outer = this.clipId ? ` clip-path="url(#${this.clipId})"` : "";
    const rule = fillRule === "evenodd" ? ` clip-rule="evenodd"` : "";
    this.defs.push(`<clipPath id="${id}"${outer}><path d="${this.path.join("")}"${rule}/></clipPath>`);
    this.clipId = id;
  }

  /** The clip applies after the blur, as on a canvas. */
  blurredGroup(radius: number, draw: () => void): void {
    const id = `blur${this.defs.length}`;
    this.defs.push(`<filter id="${id}"><feGaussianBlur stdDeviation="${num(radius * this.scaleFactor)}"/></filter>`);
    const clip = this.clipId ? ` clip-path="url(#${this.clipId})"` : "";
    this.closeGroup();
    this.body.push(`<g filter="url(#${id})"${clip}>`);
    const outerClip = this.clipId;
    this.clipId = null;
    draw();
    this.closeGroup();
    this.clipId = outerClip;
    this.body.push(`</g>`);
  }

  toSVG(width: number, height: number): string {
    this.closeGroup();
    return [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
      `<defs>${this.defs.join("\n")}</defs>`,
      ...this.body,
      `</svg>`,
    ].join("\n");
  }
}
