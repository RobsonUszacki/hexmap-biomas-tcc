// Exports save what is on screen: with the illustrated map on, they draw it
// from the same scene and drawing as the canvas, with the rivers on top.
import type { CellJSON, Orientation } from "../domain/hexmap";
import { Biome } from "../domain/hexmap";
import { exportPixelRatio } from "../domain/export";
import { coordKey } from "../domain/hexmap";
import { axialToPixel, hexCorners } from "../domain/layout";
import { riverOutline, riverPaths, type RiverJSON } from "../domain/rivers";
import { drawIllustratedMap, type SceneRiver } from "./drawIllustratedMap";
import { RIVER_BANK_WIDTH } from "./renderers/coast";
import { SvgContext } from "./svgContext";
import { hexEdges, type GridStyle } from "./hexGrid";
import {
  ILLUSTRATED_HEX_SIZE,
  buildIllustratedScene,
  resolveCanvasColors,
  type IllustratedScene,
} from "./illustratedScene";
import type { DrawingContext } from "./drawingContext";

export interface IllustratedExportOptions {
  cells: CellJSON[];
  orientation: Orientation;
  worldSeed: number;
  rivers: RiverJSON[];
  /** Drawn over the map when set. */
  grid?: GridStyle | null;
  /** Nothing generated yet: the empty cells show as the map's gray. */
  emptyBackground?: boolean;
}

type Rect ={ x: number; y: number; width: number; height: number };

export function sceneRivers(
  { cells, orientation, rivers }: IllustratedExportOptions,
  scene: IllustratedScene,
  color: string,
): SceneRiver[] {
  const { offsetX, offsetY } = scene.viewport;
  const centersByKey = new Map(
    cells.map((cell) => {
      const c = axialToPixel(cell, ILLUSTRATED_HEX_SIZE, orientation);
      return [coordKey(cell), { x: c.x + offsetX, y: c.y + offsetY }];
    }),
  );
  const paths = riverPaths(rivers, centersByKey, orientation, ILLUSTRATED_HEX_SIZE);
  // Whole courses: the drawing cuts the banks at the coast, so they meet the
  // coast's ink wherever it lies, and the water opens the way through it.
  return paths.map((river) => ({
    water: riverOutline(river.points, river.widths, 0),
    bank: riverOutline(river.points, river.widths, RIVER_BANK_WIDTH),
    color,
  }));
}

function sceneGrid({ cells, orientation, grid }: IllustratedExportOptions, scene: IllustratedScene) {
  if (!grid) return undefined;
  const { offsetX, offsetY } = scene.viewport;
  const hexagons = cells.map((cell) => {
    const c = axialToPixel(cell, ILLUSTRATED_HEX_SIZE, orientation);
    return hexCorners({ x: c.x + offsetX, y: c.y + offsetY }, ILLUSTRATED_HEX_SIZE, orientation);
  });
  return { edges: hexEdges(hexagons), style: grid };
}

function drawIllustratedExport(
  ctx: DrawingContext,
  options: IllustratedExportOptions,
  scene: IllustratedScene,
  clip: Rect,
  scale: number,
): void {
  const colorByBiome = resolveCanvasColors();
  ctx.scale(scale, scale);
  ctx.translate(-clip.x, -clip.y);
  drawIllustratedMap(ctx, {
    ...scene,
    clip,
    colorByBiome,
    rivers: sceneRivers(options, scene, colorByBiome.get(Biome.Water) ?? "#4a9eef"),
    grid: sceneGrid(options, scene),
    background: options.emptyBackground ? colorByBiome.get(Biome.None) : undefined,
  });
}

function canvasToPNG(width: number, height: number, draw: (ctx: DrawingContext) => void): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return Promise.reject(new Error("Não foi possível criar o contexto de desenho para exportar PNG."));
  draw(ctx);
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Falha ao gerar PNG a partir do mapa."))), "image/png"),
  );
}

export function renderIllustratedPNG(options: IllustratedExportOptions, pixelRatio = window.devicePixelRatio || 1): Promise<Blob> {
  const scene = buildIllustratedScene(options.cells, options.orientation, options.worldSeed);
  if (!scene.clip) return Promise.reject(new Error("O mapa está vazio."));
  const clip = scene.clip;
  const ratio = exportPixelRatio(clip.width, clip.height, pixelRatio);
  return canvasToPNG(Math.ceil(clip.width * ratio), Math.ceil(clip.height * ratio), (ctx) =>
    drawIllustratedExport(ctx, options, scene, clip, ratio),
  );
}

/** Written by SvgContext, so it stays vector. */
export function renderIllustratedSVG(options: IllustratedExportOptions): string {
  const scene = buildIllustratedScene(options.cells, options.orientation, options.worldSeed);
  if (!scene.clip) throw new Error("O mapa está vazio.");
  const ctx = new SvgContext();
  drawIllustratedExport(ctx, options, scene, scene.clip, 1);
  return ctx.toSVG(Math.ceil(scene.clip.width), Math.ceil(scene.clip.height));
}

/** Scaled so its hexagons have the VTT grid's radius (gridSize / sqrt 3). */
export function renderIllustratedVttPNG(
  options: IllustratedExportOptions,
  layout: { gridSize: number; width: number; height: number },
): Promise<Blob> {
  // The VTT draws its own grid over the image, so it carries none.
  options = { ...options, grid: null };
  const scene = buildIllustratedScene(options.cells, options.orientation, options.worldSeed);
  if (!scene.clip) return Promise.reject(new Error("O mapa está vazio."));
  const clip = scene.clip;
  const scale = layout.gridSize / Math.sqrt(3) / ILLUSTRATED_HEX_SIZE;
  return canvasToPNG(layout.width, layout.height, (ctx) =>
    drawIllustratedExport(ctx, options, scene, clip, scale),
  );
}
