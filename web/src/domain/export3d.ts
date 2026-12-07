// glTF 2.0 binary, one hexagonal prism per cell (checked with the Khronos
// validator, three.js and Babylon.js). Written by hand: the format is small
// enough that a dependency would outweigh the writer.
import type { CellJSON } from "./hexmap";
import { Biome, BIOME_LABELS, drawnElevation, Orientation, BIOME_COLORS, resolveCssColor, waterSheetElevation } from "./hexmap";
import { downloadBlob } from "./export";
import { axialToPixel, ELEVATION_UNIT, HEX_SIZE, hexCorners } from "./layout";

/** The 3D view's proportions: ELEVATION_UNIT * exaggeration pixels per unit
 * of elevation against sqrt 3 * HEX_SIZE between centres. */
export function viewReliefMeters(exaggeration: number, hexSpacingMeters: number): number {
  return ((ELEVATION_UNIT * exaggeration) / (Math.sqrt(3) * HEX_SIZE)) * hexSpacingMeters;
}

export interface BuildMapGLBOptions {
  cells: CellJSON[];
  orientation: Orientation;
  hexSpacingMeters: number;
  /** A display scale: the generator's elevation is normalized. */
  reliefMeters: number;
}

function linearRGBA(hex: string): [number, number, number, number] {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return [channel(0), channel(1), channel(2), 1];
}

/** One primitive and material per biome, so modelling tools list the biomes
 * as materials. No normals: clients compute flat ones, which a prism wants. */
export function buildMapGLB({ cells, orientation, hexSpacingMeters, reliefMeters }: BuildMapGLBOptions): Uint8Array<ArrayBuffer> {
  const drawn = cells.filter((c) => c.biome !== Biome.None);
  if (drawn.length === 0) throw new Error("O mapa não tem células com bioma para exportar.");

  const size = hexSpacingMeters / Math.sqrt(3); // centre-to-corner radius
  const waterElevation = waterSheetElevation(cells);
  // Below 0 when land sits at sea level; the base follows so no prism is
  // inside out.
  const baseY = Math.min(0, waterElevation) * reliefMeters;

  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  const centres = drawn.map((c) => {
    const p = axialToPixel(c, size, orientation);
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minZ = Math.min(minZ, p.y); maxZ = Math.max(maxZ, p.y);
    return p;
  });
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;

  const byBiome = new Map<Biome, { positions: number[]; indices: number[] }>();
  drawn.forEach((cell, i) => {
    let prim = byBiome.get(cell.biome);
    if (!prim) byBiome.set(cell.biome, (prim = { positions: [], indices: [] }));
    const top = drawnElevation(cell, waterElevation) * reliefMeters;
    const base = prim.positions.length / 3;
    const corners = hexCorners(centres[i], size, orientation);
    for (const y of [top, baseY]) {
      for (const c of corners) prim.positions.push(c.x - cx, y, c.y - cz);
    }
    // glTF front faces are counter-clockwise: the fan is reversed.
    for (let k = 1; k < 5; k++) prim.indices.push(base, base + k + 1, base + k);
    for (let k = 0; k < 6; k++) {
      const a = base + k, b = base + ((k + 1) % 6);
      prim.indices.push(a, b, b + 6, a, b + 6, a + 6);
    }
  });

  const json = {
    asset: { version: "2.0", generator: "Mapa hexagonal de biomas" },
    scene: 0,
    scenes: [{
      nodes: [0],
      extras: { hexSpacingMeters, reliefMeters, orientation: orientation === Orientation.PointyTop ? "pointy-top" : "flat-top" },
    }],
    nodes: [{ name: "Mapa", mesh: 0 }],
    meshes: [{ name: "Mapa", primitives: [] as object[] }],
    materials: [] as object[],
    accessors: [] as object[],
    bufferViews: [] as object[],
    buffers: [{ byteLength: 0 }],
  };

  const chunks: ArrayBuffer[] = [];
  let byteOffset = 0;
  const addView = (data: Float32Array<ArrayBuffer> | Uint32Array<ArrayBuffer>, target: number) => {
    json.bufferViews.push({ buffer: 0, byteOffset, byteLength: data.byteLength, target });
    chunks.push(data.buffer);
    byteOffset += data.byteLength;
    return json.bufferViews.length - 1;
  };

  for (const [biome, prim] of byBiome) {
    const position = new Float32Array(prim.positions);
    // Required for POSITION; from the Float32 data, so they match exactly.
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    position.forEach((v, i) => {
      min[i % 3] = Math.min(min[i % 3], v);
      max[i % 3] = Math.max(max[i % 3], v);
    });
    json.accessors.push({ bufferView: addView(position, 34962), componentType: 5126, count: position.length / 3, type: "VEC3", min, max });
    const indices = new Uint32Array(prim.indices);
    json.accessors.push({ bufferView: addView(indices, 34963), componentType: 5125, count: indices.length, type: "SCALAR" });
    json.materials.push({
      name: BIOME_LABELS[biome],
      pbrMetallicRoughness: {
        baseColorFactor: linearRGBA(resolveCssColor(BIOME_COLORS[biome], "#999999")),
        metallicFactor: 0,
        roughnessFactor: 1,
      },
    });
    json.meshes[0].primitives.push({
      attributes: { POSITION: json.accessors.length - 2 },
      indices: json.accessors.length - 1,
      material: json.materials.length - 1,
    });
  }
  json.buffers[0].byteLength = byteOffset;

  const pad4 = (n: number) => (n + 3) & ~3;
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonLength = pad4(jsonBytes.length);
  const binLength = pad4(byteOffset);
  const total = 12 + 8 + jsonLength + 8 + binLength;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true); // "glTF"
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonLength, true);
  view.setUint32(16, 0x4e4f534a, true); // "JSON"
  out.set(jsonBytes, 20);
  out.fill(0x20, 20 + jsonBytes.length, 20 + jsonLength);
  const binStart = 20 + jsonLength;
  view.setUint32(binStart, binLength, true);
  view.setUint32(binStart + 4, 0x004e4942, true); // "BIN\0"
  let at = binStart + 8;
  for (const chunk of chunks) {
    out.set(new Uint8Array(chunk), at);
    at += chunk.byteLength;
  }
  return out;
}

export function downloadMapGLB(options: BuildMapGLBOptions, filename = "mapa-hexagonal.glb"): void {
  downloadBlob(buildMapGLB(options), filename, "model/gltf-binary");
}
