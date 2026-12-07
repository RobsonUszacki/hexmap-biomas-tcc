// The JSON is the reimportable project; SVG and PNG are derived views that
// never substitute for it.
import type { CellJSON, Orientation, ProjectJSON } from "./hexmap";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BiomeIcon } from "../components/BiomeIcon";
import { Biome, BIOME_COLORS, coordKey, cssColorResolver } from "./hexmap";
import { axialToPixel, cornersToPoints, GRID_LINE_WIDTH, HEX_SIZE, hexCorners, mapClipBounds } from "./layout";
import { riverPaths, type RiverJSON } from "./rivers";

// As HexGrid draws it: 22 px at HEX_SIZE 24.
const ICON_SCALE = 22 / 24;

export function downloadBlob(content: BlobPart, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  // Some browsers resolve the download asynchronously: revoking at once can
  // abort it.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadProjectJSON(project: ProjectJSON, filename = "mapa-hexagonal.json"): void {
  const json = JSON.stringify(project, null, 2);
  downloadBlob(json, filename, "application/json");
}

/** Only checks the shape enough to fail loudly; the server validates the
 * rest on the next request. */
export async function readProjectFile(file: File): Promise<ProjectJSON> {
  let text: string;
  try {
    text = await file.text();
  } catch {
    throw new Error(`Não foi possível ler o arquivo "${file.name}".`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`"${file.name}" não contém um JSON válido.`);
  }

  if (
    typeof parsed !== "object" ||
    parsed === null ||
    !Array.isArray((parsed as Record<string, unknown>).cells) ||
    typeof (parsed as Record<string, unknown>).width !== "number" ||
    typeof (parsed as Record<string, unknown>).height !== "number"
  ) {
    throw new Error(
      `"${file.name}" não parece ser um projeto de mapa hexagonal (faltam campos esperados).`,
    );
  }

  return parsed as ProjectJSON;
}

interface BuildMapSVGOptions {
  cells: CellJSON[];
  orientation: Orientation;
  hexSize?: number;
  rivers?: RiverJSON[];
  /** Defaults to devicePixelRatio. */
  pixelRatio?: number;
}

/** Self-contained (no app CSS or scripts), laid out with the screen's math. */
export function buildMapSVG({
  cells,
  orientation,
  hexSize = HEX_SIZE,
  rivers = [],
}: BuildMapSVGOptions): string {
  if (cells.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"></svg>`;
  }

  const clip = mapClipBounds(cells, orientation, hexSize)!;
  const { minX, minY, maxX, maxY } = clip;
  const placed = cells.map((cell) => {
    const { x, y } = axialToPixel({ q: cell.q, r: cell.r }, hexSize, orientation);
    return { cell, center: { x: x - minX, y: y - minY } };
  });

  // Whole pixels: a VTT stretches its background to the scene size.
  const width = Math.ceil(maxX - minX);
  const height = Math.ceil(maxY - minY);
  // Bake in the colors on screen now rather than keep a second palette.
  const resolveCSSColor = cssColorResolver("#999999");
  const gridLineColor = resolveCSSColor("var(--map-grid-line)");
  const lineWidth = (GRID_LINE_WIDTH * hexSize) / HEX_SIZE;
  const iconSize = hexSize * ICON_SCALE;
  const icons = new Map<Biome, string>();
  const icon = (biome: Biome) => {
    let markup = icons.get(biome);
    if (markup === undefined) {
      markup = renderToStaticMarkup(createElement(BiomeIcon, { biome, size: iconSize })).replace(
        /var\(--[\w-]+\)/g,
        resolveCSSColor,
      );
      icons.set(biome, markup);
    }
    return markup;
  };

  const polygons = placed
    .map(({ cell, center }) => {
      const { x, y } = center;
      const corners = hexCorners({ x, y }, hexSize, orientation);
      const points = cornersToPoints(corners);
      const fill = resolveCSSColor(BIOME_COLORS[cell.biome]);
      const polygon = `<polygon points="${points}" fill="${fill}" stroke="${gridLineColor}" stroke-width="${lineWidth}" />`;
      if (cell.biome === Biome.None) return polygon;
      return `${polygon}<g transform="translate(${x - iconSize / 2}, ${y - iconSize / 2})">${icon(cell.biome)}</g>`;
    })
    .join("\n");

  const centersByKey = new Map(placed.map(({ cell, center }) => [coordKey(cell), center]));
  const water = resolveCSSColor(BIOME_COLORS[Biome.Water]);
  const riverMarkup = riverPaths(rivers, centersByKey, orientation, hexSize)
    .map((river) => `<path d="${river.d}" fill="${water}" />`)
    .join("\n");

  const clipRect = `x="${clip.minX - minX}" y="${clip.minY - minY}" width="${clip.maxX - clip.minX}" height="${clip.maxY - clip.minY}"`;

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<defs><clipPath id="map-clip"><rect ${clipRect} /></clipPath></defs>`,
    `<g clip-path="url(#map-clip)">`,
    polygons,
    riverMarkup,
    `</g>`,
    `</svg>`,
  ].join("\n");
}

export function downloadMapSVG(options: BuildMapSVGOptions, filename = "mapa-hexagonal.svg"): void {
  const svg = buildMapSVG(options);
  downloadBlob(svg, filename, "image/svg+xml");
}

/** Half the 268 Mpx canvas limit of Chrome and Safari: past it the canvas
 * stays blank and the export never finishes. */
const MAX_EXPORT_PIXELS = 2 ** 27;

/** `ratio`, lowered as far as a large map needs to fit MAX_EXPORT_PIXELS. */
export function exportPixelRatio(width: number, height: number, ratio: number): number {
  return Math.min(ratio, Math.sqrt(MAX_EXPORT_PIXELS / Math.max(1, width * height)));
}

/** Through an offscreen <img>/<canvas>: browsers have no SVG-to-PNG API.
 * Scaled by devicePixelRatio, so the PNG stays crisp on HiDPI displays. */
export async function downloadMapPNG(
  options: BuildMapSVGOptions,
  filename = "mapa-hexagonal.png",
): Promise<void> {
  downloadBlob(await renderMapPNG(options), filename, "image/png");
}

export function renderMapPNG(options: BuildMapSVGOptions): Promise<Blob> {
  const svg = buildMapSVG(options);
  const svgBlob = new Blob([svg], { type: "image/svg+xml" });
  const svgUrl = URL.createObjectURL(svgBlob);

  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      try {
        const scale = exportPixelRatio(img.width, img.height, options.pixelRatio ?? (window.devicePixelRatio || 1));
        const canvas = document.createElement("canvas");
        canvas.width = Math.ceil(img.width * scale);
        canvas.height = Math.ceil(img.height * scale);
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Não foi possível criar o contexto de desenho para exportar PNG.");
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0);
        canvas.toBlob((blob) => {
          URL.revokeObjectURL(svgUrl);
          if (!blob) {
            reject(new Error("Falha ao gerar PNG a partir do mapa."));
            return;
          }
          resolve(blob);
        }, "image/png");
      } catch (e) {
        URL.revokeObjectURL(svgUrl);
        reject(e instanceof Error ? e : new Error(String(e)));
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(svgUrl);
      reject(new Error("Falha ao carregar o SVG do mapa para rasterizar em PNG."));
    };
    img.src = svgUrl;
  });
}
