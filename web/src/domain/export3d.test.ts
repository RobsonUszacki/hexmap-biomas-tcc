import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildMapGLB, viewReliefMeters } from "./export3d";
import { Biome, blankRectangularCells, Orientation, type CellJSON } from "./hexmap";

const biomes = [Biome.Water, Biome.Forest, Biome.Desert, Biome.Mountain, Biome.Forest, Biome.None];
const cells = (orientation: Orientation): CellJSON[] =>
  blankRectangularCells(3, 2, orientation).map((c, i) => ({ ...c, biome: biomes[i], elevation: 0.2 + 0.1 * i }));

function readGLB(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  expect(view.getUint32(0, true)).toBe(0x46546c67);
  expect(view.getUint32(4, true)).toBe(2);
  expect(view.getUint32(8, true)).toBe(bytes.byteLength);
  const jsonLength = view.getUint32(12, true);
  expect(view.getUint32(16, true)).toBe(0x4e4f534a);
  expect(jsonLength % 4).toBe(0);
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength)));
  const binStart = 20 + jsonLength;
  const binLength = view.getUint32(binStart, true);
  expect(view.getUint32(binStart + 4, true)).toBe(0x004e4942);
  expect(binStart + 8 + binLength).toBe(bytes.byteLength);
  const bin = bytes.slice(binStart + 8, binStart + 8 + binLength).buffer;
  return { json, bin };
}

beforeEach(() => {
  vi.stubGlobal("document", { documentElement: {} });
  vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "#4a9eef" }));
});
afterEach(() => vi.unstubAllGlobals());

describe("buildMapGLB", () => {
  it.each([
    [Orientation.PointyTop, 0.3],
    [Orientation.FlatTop, 0.3],
    [Orientation.FlatTop, 0],
  ])("writes one prism per cell, faces pointing out (%s, lowest land %s)", (orientation, lowestLand) => {
    const input = cells(orientation);
    input[1].elevation = lowestLand;
    const { json, bin } = readGLB(buildMapGLB({ cells: input, orientation, hexSpacingMeters: 10000, reliefMeters: 3000 }));

    const prims = json.meshes[0].primitives;
    expect(prims).toHaveLength(4);
    expect(json.materials.map((m: { name: string }) => m.name).sort()).toEqual(["Deserto", "Floresta", "Montanha", "Água"]);
    expect(json.buffers[0].byteLength).toBeLessThanOrEqual(bin.byteLength);

    let prisms = 0;
    for (const prim of prims) {
      const pos = json.accessors[prim.attributes.POSITION];
      const idx = json.accessors[prim.indices];
      const pv = json.bufferViews[pos.bufferView];
      const iv = json.bufferViews[idx.bufferView];
      const p = new Float32Array(bin, pv.byteOffset, pos.count * 3);
      const ix = new Uint32Array(bin, iv.byteOffset, idx.count);

      for (let a = 0; a < 3; a++) {
        const vals = Array.from(p).filter((_, i) => i % 3 === a);
        expect(pos.min[a]).toBe(Math.min(...vals));
        expect(pos.max[a]).toBe(Math.max(...vals));
      }

      expect(pos.count % 12).toBe(0);
      expect(idx.count).toBe((pos.count / 12) * 16 * 3);
      for (let prism = 0; prism < pos.count / 12; prism++) {
        prisms++;
        const v = (i: number) => [p[3 * i], p[3 * i + 1], p[3 * i + 2]];
        let cx = 0, cz = 0;
        for (let k = 0; k < 6; k++) { cx += v(prism * 12 + k)[0] / 6; cz += v(prism * 12 + k)[2] / 6; }
        for (let t = prism * 48; t < prism * 48 + 48; t += 3) {
          const [a, b, c] = [v(ix[t]), v(ix[t + 1]), v(ix[t + 2])];
          const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
          const w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
          const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
          const mid = [(a[0] + b[0] + c[0]) / 3, (a[2] + b[2] + c[2]) / 3];
          const outward = n[0] * (mid[0] - cx) + n[2] * (mid[1] - cz);
          if (t < prism * 48 + 12) expect(n[1]).toBeGreaterThan(0);
          // Zero-height prism: zero-area walls.
          else if (Math.hypot(...n) > 1e-6) expect(outward).toBeGreaterThan(0);
        }
      }
    }
    expect(prisms).toBe(5);
  });

  it("puts the water as one flat sheet under the lowest land, in metres", () => {
    const orientation = Orientation.FlatTop;
    const input = cells(orientation);
    input[0].elevation = 0.6; // water above some land: flattened below it
    const { json } = readGLB(buildMapGLB({ cells: input, orientation, hexSpacingMeters: 10000, reliefMeters: 3000 }));
    const water = json.meshes[0].primitives.find((pr: { material: number }) => json.materials[pr.material].name === "Água");
    const lowestLand = Math.min(...input.filter((c) => c.biome > Biome.Water).map((c) => c.elevation));
    expect(json.accessors[water.attributes.POSITION].max[1]).toBeCloseTo((lowestLand - 0.01) * 3000, 1);
    const all = json.meshes[0].primitives.map((pr: { attributes: { POSITION: number } }) => json.accessors[pr.attributes.POSITION]);
    const spanX = Math.max(...all.map((a: { max: number[] }) => a.max[0])) - Math.min(...all.map((a: { min: number[] }) => a.min[0]));
    expect(spanX).toBeCloseTo(2 * 10000 * (Math.sqrt(3) / 2) + 2 * (10000 / Math.sqrt(3)), 0);
  });

  it("refuses a map with no biome: an empty mesh and buffer are not valid glTF", () => {
    const orientation = Orientation.PointyTop;
    const blank = blankRectangularCells(3, 2, orientation);
    expect(() => buildMapGLB({ cells: blank, orientation, hexSpacingMeters: 10000, reliefMeters: 3000 })).toThrow();
  });
});

describe("viewReliefMeters", () => {
  it("keeps the 3D view's height to spacing ratio", () => {
    expect(viewReliefMeters(1, 10_000)).toBeCloseTo((22 / Math.sqrt(3)) * 10_000, 6);
    expect(viewReliefMeters(0.5, 10_000)).toBeCloseTo(63_508.5, 0);
    expect(viewReliefMeters(0, 10_000)).toBe(0);
  });
});
