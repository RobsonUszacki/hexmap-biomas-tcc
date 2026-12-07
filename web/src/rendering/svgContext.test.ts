import { describe, expect, it } from "vitest";
import { SvgContext } from "./svgContext";

describe("SvgContext", () => {
  it("writes a fill as a <path> with the same points, color and rule", () => {
    const ctx = new SvgContext();
    ctx.beginPath();
    ctx.moveTo(1, 2);
    ctx.lineTo(3, 4);
    ctx.quadraticCurveTo(5, 6, 7, 8);
    ctx.closePath();
    ctx.fillStyle = "#123456";
    ctx.fill("evenodd");
    expect(ctx.toSVG(10, 10)).toContain(`<path d="M1,2l2,2q2,2 4,4z" fill="#123456" fill-rule="evenodd"/>`);
  });

  it("applies the transform to the points and scales the stroke width", () => {
    const ctx = new SvgContext();
    ctx.translate(10, 20);
    ctx.scale(2, 2);
    ctx.beginPath();
    ctx.rect(0, 0, 1, 1);
    ctx.lineWidth = 1.5;
    ctx.globalAlpha = 0.5;
    ctx.stroke();
    const svg = ctx.toSVG(10, 10);
    expect(svg).toContain(`d="M10,20l2,0l0,2l-2,0z"`);
    expect(svg).toContain(`stroke-width="3"`);
    expect(svg).toContain(`opacity="0.5"`);
  });

  it("writes a dashed stroke's pattern, scaled, until restore clears it", () => {
    const ctx = new SvgContext();
    ctx.scale(2, 2);
    ctx.save();
    ctx.setLineDash([3, 1]);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(5, 0);
    ctx.stroke();
    ctx.restore();
    ctx.stroke();
    const svg = ctx.toSVG(10, 10);
    expect(svg.match(/stroke-dasharray="6 2"/g)).toHaveLength(1);
  });

  it("draws a full circle as arcs back to its start", () => {
    const ctx = new SvgContext();
    ctx.beginPath();
    ctx.arc(0, 0, 5, 0, Math.PI * 2);
    ctx.fill();
    const d = /d="([^"]+)"/.exec(ctx.toSVG(10, 10))![1];
    expect(d.startsWith("M5,0")).toBe(true);
    const ends = [...d.matchAll(/a5 5 0 0 1 (-?[\d.]+),?(-?[\d.]+)/g)];
    expect(ends).toHaveLength(4);
    expect(ends.reduce((sum, m) => sum + Number(m[1]), 0)).toBe(0);
    expect(ends.reduce((sum, m) => sum + Number(m[2]), 0)).toBe(0);
  });

  it("writes offsets that add up to the rounded points, with no drift", () => {
    const ctx = new SvgContext();
    ctx.beginPath();
    for (let i = 0; i <= 1000; i++) ctx.lineTo(i * 0.3337, 100 - i * 0.0713);
    ctx.stroke();
    const d = /d="([^"]+)"/.exec(ctx.toSVG(10, 10))![1];
    const numbers = d.match(/-?[\d.]+/g)!.map(Number);
    let x = 0, y = 0;
    for (let i = 0; i < numbers.length; i += 2) {
      x = Math.round((x + numbers[i]) * 100) / 100;
      y = Math.round((y + numbers[i + 1]) * 100) / 100;
    }
    expect(x).toBe(Math.round(1000 * 0.3337 * 100) / 100);
    expect(y).toBe(Math.round((100 - 1000 * 0.0713) * 100) / 100);
  });

  it("puts elements in a row under one clip group and leaves default attributes out", () => {
    const ctx = new SvgContext();
    ctx.beginPath();
    ctx.rect(0, 0, 5, 5);
    ctx.clip();
    ctx.fill();
    ctx.stroke();
    const svg = ctx.toSVG(10, 10);
    expect(svg.match(/clip-path=/g)).toHaveLength(1);
    expect(svg).not.toContain("stroke-linecap");
    expect(svg).not.toContain("stroke-linejoin");
  });

  it("chains clips and undoes them, with the style, on restore", () => {
    const ctx = new SvgContext();
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, 5, 5);
    ctx.clip();
    ctx.beginPath();
    ctx.rect(1, 1, 5, 5);
    ctx.clip("evenodd");
    ctx.fillStyle = "red";
    ctx.fill();
    ctx.restore();
    ctx.fill();
    const svg = ctx.toSVG(10, 10);
    expect(svg).toContain(`<clipPath id="clip0"><path d="M0,0l5,0l0,5l-5,0z"/></clipPath>`);
    expect(svg).toContain(`<clipPath id="clip1" clip-path="url(#clip0)">`);
    expect(svg).toContain(`<g clip-path="url(#clip1)">
<path d="M1,1l5,0l0,5l-5,0z" fill="red"/>
</g>`);
    expect(svg).toContain(`fill="#000000"/>`);
  });
});
