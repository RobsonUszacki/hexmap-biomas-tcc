// Flat marks lie flat, so they need no depth order.
import { drawWaves } from "./coast";
import type { ScatterMark } from "./scatter";
import type { DrawingContext } from "../drawingContext";

export type MarkKind = "waves" | "marsh" | "dunes" | "snowPatches" | "grass";

/** The cold row of the table runs up to 0.40. */
function tundraCold(temperature: number | undefined): number {
  return Math.min(1, Math.max(0, (0.4 - (temperature ?? 0.2)) / 0.4));
}

function tuft(ctx: DrawingContext, x: number, y: number, s: number): void {
  ctx.moveTo(x, y);
  ctx.lineTo(x - 2 * s, y - 4 * s);
  ctx.moveTo(x, y);
  ctx.lineTo(x, y - 5 * s);
  ctx.moveTo(x, y);
  ctx.lineTo(x + 2 * s, y - 4 * s);
}

export function drawMarks(
  ctx: DrawingContext,
  kind: MarkKind,
  marks: ScatterMark[],
  color: string,
  accent?: string,
): void {
  if (kind === "waves") {
    drawWaves(ctx, marks, color);
    return;
  }
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineCap = "round";
  ctx.lineWidth = 1;
  for (const mark of marks) MARK_DRAWERS[kind](ctx, mark, accent ?? color);
  ctx.restore();
}

const MARK_DRAWERS: Record<Exclude<MarkKind, "waves">, (ctx: DrawingContext, mark: ScatterMark, accent: string) => void> = {
  marsh: (ctx, { x, y, scale: s, variant }, accent) => {
    if (variant >= 0.88) {
      ctx.fillStyle = accent;
      ctx.globalAlpha = 0.6;
      ctx.beginPath();
      ctx.ellipse(x, y, 5 * s, 1.8 * s, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      return;
    }
    ctx.beginPath();
    const dashes = variant < 0.3 ? 3 : 2;
    for (let i = 0; i < dashes; i++) {
      const half = (3.5 - i) * s;
      const dx = (i % 2 === 0 ? -1 : 1) * s;
      ctx.moveTo(x + dx - half, y + i * 2.5 * s);
      ctx.lineTo(x + dx + half, y + i * 2.5 * s);
    }
    if (variant >= 0.6) {
      ctx.moveTo(x, y);
      ctx.lineTo(x - 2.5 * s, y - 5.5 * s);
      ctx.moveTo(x, y);
      ctx.lineTo(x, y - 7 * s);
      ctx.moveTo(x, y);
      ctx.lineTo(x + 2.5 * s, y - 5.5 * s);
    }
    ctx.stroke();
  },
  // Only tilted with the wind: a dune upside down reads as a hole.
  dunes: (ctx, { x, y, scale: s, variant, angle }, accent) => {
    const w = 8 * s;
    const h = 3 * s;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.sin(angle) * 0.45);
    ctx.beginPath();
    ctx.moveTo(-w, 0);
    ctx.quadraticCurveTo(0, -2 * h, w, 0);
    for (let t = 0.5; t <= 0.9; t += 0.1) {
      const cx = (2 * t - 1) * w;
      const cy = -4 * h * t * (1 - t);
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx - 0.35 * h, cy + 0.9 * h);
    }
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 0.8;
    ctx.stroke();
    ctx.lineWidth = 1;
    ctx.fillStyle = accent;
    ctx.globalAlpha = 0.35;
    ctx.beginPath();
    for (let i = 1; i <= 3; i++) {
      const dx = (((variant * 7.3 * i) % 1) - 0.5) * 18;
      const dy = (((variant * 3.7 * i) % 1) - 0.2) * 9;
      ctx.moveTo(dx + 0.6, dy);
      ctx.arc(dx, dy, 0.6, 0, Math.PI * 2);
    }
    ctx.fill();
    ctx.restore();
  },
  // The ground is nearly white already, so a patch carries a faint outline.
  snowPatches: (ctx, { x, y, scale: s, variant, temperature }, accent) => {
    const cold = tundraCold(temperature);
    if (variant >= 0.35 + 0.45 * cold) {
      ctx.globalAlpha = 0.55;
      ctx.beginPath();
      tuft(ctx, x, y, s * 1.2);
      ctx.stroke();
      ctx.globalAlpha = 1;
      return;
    }
    const r = (4.5 + 6 * cold) * s;
    const points = Array.from({ length: 7 }, (_, i) => {
      const a = (i / 7) * Math.PI * 2;
      const k = r * (0.7 + 0.3 * ((variant * 13.7 * (i + 1)) % 1));
      return { x: x + Math.cos(a) * k * 1.4, y: y + Math.sin(a) * k * 0.8 };
    });
    const mid = (i: number) => {
      const a = points[i % 7];
      const b = points[(i + 1) % 7];
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    };
    ctx.beginPath();
    ctx.moveTo(mid(0).x, mid(0).y);
    for (let i = 1; i <= 7; i++) {
      const p = points[i % 7];
      const m = mid(i);
      ctx.quadraticCurveTo(p.x, p.y, m.x, m.y);
    }
    ctx.closePath();
    ctx.fillStyle = accent;
    ctx.fill();
    ctx.globalAlpha = 0.3;
    ctx.lineWidth = 0.7;
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.lineWidth = 1;
  },
  // Sparse: the plain is often the largest biome, and dense marks read as
  // noise.
  grass: (ctx, { x, y, scale: s, variant }) => {
    ctx.globalAlpha = 0.3;
    ctx.beginPath();
    tuft(ctx, x, y, s * 1.1);
    if (variant < 0.4) tuft(ctx, x + 4 * s, y + 1.5 * s, s * 0.8);
    ctx.stroke();
    ctx.globalAlpha = 1;
  },
};
