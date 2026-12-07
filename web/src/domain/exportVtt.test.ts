import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildMapSVG } from "./export";
import { buildFguModule, buildFoundryScene, buildZip, FGU_GRID_SIZE, vttImageOptions, vttLayout } from "./exportVtt";
import { Biome, blankRectangularCells, Orientation, type CellJSON } from "./hexmap";
import { axialToOffset } from "./layout";

const cells = (w: number, h: number, orientation: Orientation): CellJSON[] =>
  blankRectangularCells(w, h, orientation).map((c) => ({ ...c, biome: Biome.Forest }));

/** HexagonalGrid#getCenterPoint as Foundry writes it (v12 on), kept apart
 * from layout.ts so the test checks the export against Foundry. */
function foundryCentre(i: number, j: number, size: number, type: number) {
  const across = (2 / Math.sqrt(3)) * size; // corner to corner
  if (type === 2 || type === 3) {
    const even = type === 3;
    return { x: (j + (even === (i % 2 === 1) ? 0 : 0.5)) * size, y: across * (0.75 * i + 0.5) };
  }
  const even = type === 5;
  return { x: across * (0.75 * j + 0.5), y: (i + (even === (j % 2 === 1) ? 0 : 0.5)) * size };
}

/** HexagonalGrid#calculateDimensions in Foundry's float order, moved back by
 * the background offset as Scene#getDimensions does. */
function foundryImageOrigin(scene: ReturnType<typeof buildFoundryScene>) {
  const columns = scene.grid.type >= 4;
  const size = scene.grid.size;
  const sizeX = columns ? (2 * size) / Math.sqrt(3) : size;
  const sizeY = columns ? size : (2 * size) / Math.sqrt(3);
  const strideX = columns ? 0.75 * sizeX : sizeX;
  const strideY = columns ? sizeY : 0.75 * sizeY;
  const { padding, width, height } = scene;
  let x = Math.ceil((padding * width) * (1 / strideX)) * strideX;
  let y = Math.ceil((padding * height) * (1 / strideY)) * strideY;
  if (Math.round(columns ? x / strideX : y / strideY) % 2 !== 0) {
    if (columns) y += sizeY / 2;
    else x += sizeX / 2;
  }
  return { x: x - scene.background.offsetX, y: y - scene.background.offsetY };
}

beforeEach(() => {
  vi.stubGlobal("document", { documentElement: {} });
  vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "#2d7645" }));
});
afterEach(() => vi.unstubAllGlobals());

describe("VTT export", () => {
  it.each([Orientation.PointyTop, Orientation.FlatTop])("draws every hexagon on the cell Foundry's grid puts there (%s)", (orientation) => {
    const input = cells(7, 5, orientation);
    const scene = buildFoundryScene({ cells: input, orientation, layout: vttLayout(input, orientation), kmPerHex: 10 });
    const { size, type } = scene.grid;
    expect(Number.isInteger(size)).toBe(true);
    expect(scene.padding).toBeGreaterThan(0);
    expect(type).toBe(orientation === Orientation.PointyTop ? 2 : 4);
    expect(scene.background).not.toHaveProperty("src");
    // Not a pre-V10 scene, whose hex grid Foundry shrinks.
    expect(scene._stats.coreVersion).toMatch(/^1[3-9]\./);
    expect(scene.flags.core.legacyHex).toBe(false);

    const svg = buildMapSVG(vttImageOptions(input, orientation, size));
    const page = /width="([\d.]+)" height="([\d.]+)"/.exec(svg)!;
    expect([scene.width, scene.height]).toEqual([Math.ceil(Number(page[1])), Math.ceil(Number(page[2]))]);
    const at = foundryImageOrigin(scene);

    const centres = [...svg.matchAll(/points="([^"]+)"/g)].map(([, pts]) => {
      const xy = pts.split(" ").map((p) => p.split(",").map(Number));
      return { x: xy.reduce((s, p) => s + p[0], 0) / 6, y: xy.reduce((s, p) => s + p[1], 0) / 6 };
    });
    const flagged = scene.flags.world.mapaHexagonal.cells;
    expect(centres).toHaveLength(flagged.length);
    expect(svg.match(/<svg/g)).toHaveLength(flagged.length + 1);
    expect(svg).not.toContain("var(");
    expect(svg).toMatch(/<clipPath id="map-clip"><rect x="0" y="0"/);
    flagged.forEach((cell, k) => {
      const expected = foundryCentre(cell.i, cell.j, size, type);
      expect(Math.abs(centres[k].x + at.x - expected.x)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(centres[k].y + at.y - expected.y)).toBeLessThanOrEqual(0.5);
    });
  });

  it.each([
    [Orientation.PointyTop, 3],
    [Orientation.FlatTop, 5],
  ])("switches to the even grid type when the map starts on a shifted line (%s)", (orientation, evenType) => {
    const input = cells(4, 4, orientation).filter((c) => axialToOffset(c, orientation)[orientation === Orientation.PointyTop ? "row" : "col"] >= 1);
    const scene = buildFoundryScene({ cells: input, orientation, layout: vttLayout(input, orientation), kmPerHex: 10 });
    expect(scene.grid.type).toBe(evenType);
    const svg = buildMapSVG(vttImageOptions(input, orientation, scene.grid.size));
    const at = foundryImageOrigin(scene);
    const centres = [...svg.matchAll(/points="([^"]+)"/g)].map(([, pts]) => {
      const xy = pts.split(" ").map((p) => p.split(",").map(Number));
      return { x: xy.reduce((s, p) => s + p[0], 0) / 6, y: xy.reduce((s, p) => s + p[1], 0) / 6 };
    });
    scene.flags.world.mapaHexagonal.cells.forEach((cell, k) => {
      const expected = foundryCentre(cell.i, cell.j, scene.grid.size, evenType);
      expect(Math.abs(centres[k].x + at.x - expected.x)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(centres[k].y + at.y - expected.y)).toBeLessThanOrEqual(0.5);
    });
  });

  it("refuses an empty grid", () => {
    expect(() => vttLayout([], Orientation.PointyTop)).toThrow();
  });

  it("shrinks the grid on big maps to keep the image loadable, never below Foundry's minimum", () => {
    expect(vttLayout(cells(30, 20, Orientation.PointyTop), Orientation.PointyTop).gridSize).toBe(100);
    const big = vttLayout(cells(160, 120, Orientation.FlatTop), Orientation.FlatTop);
    expect(Math.max(big.width, big.height)).toBeLessThanOrEqual(8192);
    expect(big.gridSize).toBeGreaterThanOrEqual(20);
    expect(vttLayout(cells(1000, 10, Orientation.FlatTop), Orientation.FlatTop).gridSize).toBe(20);
  });
});

describe("buildZip", () => {
  it("lists every file in the central directory, pointing at its local header", () => {
    const files = [
      { name: "mapas-hexagonais/mapa.png", data: new Uint8Array([1, 2, 3, 4, 5]) },
      { name: "mapas-hexagonais/LEIA-ME.txt", data: new TextEncoder().encode("olá") },
    ];
    const zip = buildZip(files);
    const view = new DataView(zip.buffer);
    const eocd = zip.length - 22;
    expect(view.getUint32(eocd, true)).toBe(0x06054b50);
    expect(view.getUint16(eocd + 10, true)).toBe(2);
    const cdSize = view.getUint32(eocd + 12, true);
    let at = view.getUint32(eocd + 16, true);
    expect(at + cdSize).toBe(eocd);
    for (const f of files) {
      expect(view.getUint32(at, true)).toBe(0x02014b50);
      const nameLength = view.getUint16(at + 28, true);
      expect(new TextDecoder().decode(zip.subarray(at + 46, at + 46 + nameLength))).toBe(f.name);
      const crc = view.getUint32(at + 16, true);
      const local = view.getUint32(at + 42, true);
      expect(view.getUint32(local, true)).toBe(0x04034b50);
      expect(view.getUint32(local + 14, true)).toBe(crc);
      expect(view.getUint32(local + 18, true)).toBe(f.data.length);
      // Month and day 0 are invalid.
      const date = view.getUint16(local + 12, true);
      expect((date >> 5) & 0xf).toBeGreaterThanOrEqual(1);
      expect(date & 0x1f).toBeGreaterThanOrEqual(1);
      expect(view.getUint16(at + 14, true)).toBe(date);
      const dataStart = local + 30 + view.getUint16(local + 26, true);
      expect([...zip.subarray(dataStart, dataStart + f.data.length)]).toEqual([...f.data]);
      at += 46 + nameLength;
    }
  });
});

describe("buildFguModule", () => {
  it("draws its image at a size Fantasy Grounds' integer hexagon steps exactly", () => {
    // FG's imagecontrol docs: half height floor(S/2), quarter width
    // floor(S * tan 30° / 2).
    const S = FGU_GRID_SIZE;
    expect(2 * Math.floor(S / 2)).toBe(S);
    const rowError = Math.abs(3 * Math.floor((S * Math.tan(Math.PI / 6)) / 2) - (S * Math.sqrt(3)) / 2);
    expect(rowError * 39).toBeLessThan(2); // the far row of a 40x40 map
    expect(vttLayout(cells(40, 40, Orientation.PointyTop), Orientation.PointyTop, S).gridSize).toBe(S);
  });

  it.each([
    [Orientation.PointyTop, "hexrow"],
    [Orientation.FlatTop, "hexcolumn"],
  ])("packs definition, image and a hex image record (%s)", async (orientation, gridType) => {
    const input = cells(4, 3, orientation);
    const layout = vttLayout(input, orientation);
    const mod = buildFguModule("mapa-7", layout, orientation, new Uint8Array([9, 9]));
    const view = new DataView(mod.buffer);
    const eocd = mod.length - 22;
    let at = view.getUint32(eocd + 16, true);
    const files: Record<string, string> = {};
    for (let k = 0; k < view.getUint16(eocd + 10, true); k++) {
      const nameLength = view.getUint16(at + 28, true);
      const name = new TextDecoder().decode(mod.subarray(at + 46, at + 46 + nameLength));
      const local = view.getUint32(at + 42, true);
      const start = local + 30 + view.getUint16(local + 26, true);
      files[name] = new TextDecoder().decode(mod.subarray(start, start + view.getUint32(at + 20, true)));
      at += 46 + nameLength;
    }
    expect(Object.keys(files).sort()).toEqual(["db.xml", "definition.xml", "images/mapa-7.png"]);
    expect(files["definition.xml"]).toContain("<ruleset>Any</ruleset>");
    expect(files["db.xml"]).toContain(`<gridtype>${gridType}</gridtype>`);
    expect(files["db.xml"]).toContain(`<gridsize>${layout.gridSize},${layout.gridSize}</gridsize>`);
    expect(files["db.xml"]).toContain(`<gridoffset>${gridType === "hexrow" ? "-50,-29" : "-29,-50"}</gridoffset>`);
    expect(files["db.xml"]).toContain("<bitmap>images/mapa-7.png</bitmap>");
  });
});
