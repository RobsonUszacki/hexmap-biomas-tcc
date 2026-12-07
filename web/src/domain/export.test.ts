import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildMapSVG, downloadMapPNG, exportPixelRatio, readProjectFile } from "./export";
import {
  Biome,
  blankRectangularCells,
  Orientation,
  type CellJSON,
  type ProjectJSON,
} from "./hexmap";

const file = (text: string) => new File([text], "mapa.json", { type: "application/json" });

describe("readProjectFile", () => {
  it("reopens exactly what downloadProjectJSON saved", async () => {
    const project: ProjectJSON = {
      width: 3,
      height: 2,
      orientation: Orientation.PointyTop,
      seed: 42,
      params: {
        humidityLevel: 0.5,
        spatialVariation: 0.25,
        allowedBiomes: [],
        paintedInfluence: 0.3,
        riverAmount: 0.5,
        temperature: 0.5,
      },
      cells: blankRectangularCells(3, 2, Orientation.PointyTop),
    };
    expect(await readProjectFile(file(JSON.stringify(project, null, 2)))).toEqual(project);
  });

  it.each([
    ["not JSON", "{oops"],
    ["a JSON scalar", "42"],
    ["null", "null"],
    ["no cells", `{"width":1,"height":1}`],
    ["cells not an array", `{"width":1,"height":1,"cells":{}}`],
    ["width as string", `{"width":"1","height":1,"cells":[]}`],
  ])("rejects %s with a readable error", async (_, text) => {
    await expect(readProjectFile(file(text))).rejects.toThrow(/"mapa\.json"/);
  });
});

// Node has no DOM or canvas: stub only what export.ts touches.
const biomes = [Biome.Water, Biome.Forest, Biome.Desert, Biome.Mountain, Biome.Plain, Biome.SnowPeak];
const cells = (orientation: Orientation): CellJSON[] =>
  blankRectangularCells(3, 2, orientation).map((c, i) => ({ ...c, biome: biomes[i] }));

const svgSize = (svg: string) => {
  const m = /<svg [^>]*width="([\d.]+)" height="([\d.]+)"/.exec(svg)!;
  return { width: Number(m[1]), height: Number(m[2]) };
};

const downloads: { blob: Blob; name: string }[] = [];
let lastBlob: Blob;

beforeEach(() => {
  downloads.length = 0;
  const palette = new Map<string, string>([["--map-grid-line", "#1f2a24"]]);
  vi.stubGlobal("getComputedStyle", () => ({
    getPropertyValue: (name: string) => {
      if (!palette.has(name)) palette.set(name, `#${palette.size.toString(16).padStart(6, "0")}`);
      return palette.get(name);
    },
  }));
  vi.stubGlobal("window", { devicePixelRatio: 2 });
  vi.spyOn(URL, "createObjectURL").mockImplementation((b) => {
    lastBlob = b as Blob;
    return `blob:${downloads.length}`;
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("buildMapSVG", () => {
  it.each([Orientation.PointyTop, Orientation.FlatTop])("draws one closed hexagon per cell, cut to the page (%s)", (orientation) => {
    vi.stubGlobal("document", { documentElement: {} });
    const svg = buildMapSVG({ cells: cells(orientation), orientation });
    const { width, height } = svgSize(svg);

    expect(svg.startsWith(`<svg xmlns="http://www.w3.org/2000/svg"`)).toBe(true);
    expect(svg.trimEnd().endsWith("</svg>")).toBe(true);
    expect(svg).toContain(`viewBox="0 0 ${width} ${height}"`);

    const cut = /<clipPath id="map-clip"><rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/.exec(svg)!;
    expect([Number(cut[1]), Number(cut[2])]).toEqual([0, 0]);
    expect(width - Number(cut[3])).toBeGreaterThanOrEqual(0);
    expect(width - Number(cut[3])).toBeLessThan(1);
    expect(height - Number(cut[4])).toBeGreaterThanOrEqual(0);
    expect(height - Number(cut[4])).toBeLessThan(1);
    expect(svg).toMatch(/<g clip-path="url\(#map-clip\)">\n<polygon/);

    const polygons = [...svg.matchAll(/<polygon points="([^"]+)" fill="([^"]+)" stroke="([^"]+)"[^>]*\/>/g)];
    expect(polygons).toHaveLength(6);
    for (const [, points, fill, stroke] of polygons) {
      const pairs = points.split(" ").map((p) => p.split(",").map(Number));
      expect(pairs).toHaveLength(6);
      const cx = pairs.reduce((sum, [x]) => sum + x, 0) / 6;
      const cy = pairs.reduce((sum, [, y]) => sum + y, 0) / 6;
      expect(cx).toBeGreaterThanOrEqual(-1e-9);
      expect(cx).toBeLessThanOrEqual(width + 1e-9);
      expect(cy).toBeGreaterThanOrEqual(-1e-9);
      expect(cy).toBeLessThanOrEqual(height + 1e-9);
      expect(fill).toMatch(/^#[0-9a-f]{6}$/);
      expect(stroke).toBe("#1f2a24");
    }
    expect(new Set(polygons.map((p) => p[2])).size).toBe(biomes.length);
  });
});

describe("buildMapSVG rivers", () => {
  it("draws the rivers HexGrid draws, in the water color, inside the map cut", () => {
    vi.stubGlobal("document", { documentElement: {} });
    const orientation = Orientation.PointyTop;
    const input = cells(orientation);
    const [a, b, c] = input;
    const edge = (from: CellJSON, to: CellJSON) => ({ fromQ: from.q, fromR: from.r, toQ: to.q, toR: to.r, flow: 1 });
    const svg = buildMapSVG({ cells: input, orientation, rivers: [{ edges: [edge(a, b), edge(b, c)] }] });
    const water = /<polygon[^>]* fill="([^"]+)"/.exec(svg)![1]; // the first cell is water
    const rivers = [...svg.matchAll(/<path d="([^"]+)" fill="([^"]+)" \/>/g)];
    expect(rivers).toHaveLength(1);
    expect(rivers[0][2]).toBe(water);
    expect(rivers[0].index).toBeGreaterThan(svg.lastIndexOf("<polygon"));
    expect(rivers[0].index).toBeLessThan(svg.lastIndexOf("</g>"));
    expect(buildMapSVG({ cells: input, orientation })).not.toMatch(/<path d="[^"]+" fill="[^"]+" \/>/);
  });
});

describe("downloadMapPNG", () => {
  it("rasterizes the map SVG at its size times devicePixelRatio and downloads a PNG", async () => {
    const drawImage = vi.fn();
    const scale = vi.fn();
    let canvas: { width: number; height: number } | undefined;
    vi.stubGlobal("document", {
      documentElement: {},
      body: { appendChild: () => {}, removeChild: () => {} },
      createElement: (tag: string) => {
        if (tag === "canvas") {
          canvas = {
            width: 0,
            height: 0,
            getContext: () => ({ scale, drawImage }),
            toBlob: (cb: (b: Blob) => void, type: string) => cb(new Blob(["png"], { type })),
          } as never;
          return canvas;
        }
        const link = { href: "", download: "", click: () => downloads.push({ blob: lastBlob, name: link.download }) };
        return link;
      },
    });
    vi.stubGlobal(
      "Image",
      class {
        width = 0;
        height = 0;
        onload?: () => void;
        onerror?: () => void;
        set src(_: string) {
          void lastBlob.text().then((svg) => {
            Object.assign(this, svgSize(svg));
            this.onload?.();
          });
        }
      },
    );

    const orientation = Orientation.PointyTop;
    const expected = svgSize(buildMapSVG({ cells: cells(orientation), orientation }));
    await downloadMapPNG({ cells: cells(orientation), orientation }, "m.png");

    expect(canvas).toMatchObject({ width: Math.ceil(expected.width * 2), height: Math.ceil(expected.height * 2) });
    expect(scale).toHaveBeenCalledWith(2, 2);
    expect(drawImage).toHaveBeenCalledOnce();
    expect(downloads).toHaveLength(1);
    expect(downloads[0].name).toBe("m.png");
    expect(downloads[0].blob.type).toBe("image/png");
  });
});

describe("exportPixelRatio", () => {
  it("keeps the ratio of a small map and lowers it for one past the canvas limit", () => {
    expect(exportPixelRatio(1000, 800, 2)).toBe(2);
    // A 240 x 240 illustrated map, about 8640 x 10000 px.
    const ratio = exportPixelRatio(8640, 10000, 2);
    expect(ratio).toBeLessThan(2);
    expect(8640 * ratio * 10000 * ratio).toBeLessThanOrEqual(2 ** 27 + 1);
  });
});
