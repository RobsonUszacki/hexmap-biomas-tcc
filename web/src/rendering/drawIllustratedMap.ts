// The screen canvas and the exports call the same function, so they draw
// the same map.
import type { Biome } from "../domain/hexmap";
import { isWaterBiome } from "../domain/hexmap";
import type { Point, Polygon } from "../domain/layout";
import type { RenderRegion } from "./regions/extractRegions";
import { BIOME_STYLE } from "./biomeStyle";
import { drawForest, drawForestMass, type Tree } from "./renderers/forest";
import { drawMountains, type Peak } from "./renderers/mountain";
import { INK_COLOR, SMALL_LAKE_CELLS, drawCoastInk, drawShoreLines } from "./renderers/coast";
import type { ScatterMark } from "./renderers/scatter";
import { drawMarks } from "./renderers/marks";
import { drawScatterElements } from "./renderers/scatterElements";
import { fillLoops, traceLoops } from "./renderers/fillLoops";
import { blurredLayer, type DrawingContext } from "./drawingContext";
import { drawHexGrid, type GridStyle, type Segment } from "./hexGrid";

export interface RegionGeometry {
  region: RenderRegion;
  /** Displaced once per shared chain, so adjacent regions meet exactly. */
  organicLoops: Polygon[];
  /** Forest only: the full outline, drawn first in the plain color so a thin
   * margin shows around the inset mass. */
  fullLoops: Polygon[] | null;
  /** Sampled once (the expensive, seeded part), not on every draw. */
  elements: Tree[] | Peak[] | null;
  backTrees: Tree[];
  massOutline: Point[][];
  joinedWith: number[];
  /** A water region's chains shared with land (its shore lines); a land
   * region's shared with water (its ink). */
  shore: Point[][];
  marks: ScatterMark[];
  scatter: ScatterMark[];
}

export interface IllustratedMapScene {
  regionGeometry: RegionGeometry[];
  reliefOrder: RegionGeometry[];
  colorByBiome: Map<Biome, string>;
  clip: { x: number; y: number; width: number; height: number };
  /** For the exports; on screen HexGrid draws them as SVG. */
  rivers?: SceneRiver[];
  /** Laid under everything, for a map with nothing generated yet. */
  background?: string;
  /** For the exports; on screen HexGrid draws it. */
  grid?: { edges: Segment[]; style: GridStyle };
}

export interface SceneRiver {
  water: Point[];
  bank: Point[];
  color: string;
}

function groundLoops(g: RegionGeometry): Polygon[] {
  return g.fullLoops ?? g.organicLoops;
}

function groundColor(g: RegionGeometry, colorByBiome: Map<Biome, string>): string {
  const style = BIOME_STYLE[g.region.biome];
  if (style.relief === "peaks" && style.groundColor) return style.groundColor;
  return colorByBiome.get(g.region.biome) ?? "#888";
}

const GROUND_BLUR = 6;

/** The land grounds, blurred and laid back over the land only (so the coast
 * stays sharp), meet in a smooth gradient. Stroking the borders in fading
 * passes showed as a band. */
function softenLandBorders(ctx: DrawingContext, regionGeometry: RegionGeometry[], colorByBiome: Map<Biome, string>): void {
  const land = regionGeometry.filter((g) => !isWaterBiome(g.region.biome));
  ctx.save();
  // Even-odd: a lake in a forest is a hole of the forest's, and an island in it
  // is inside again.
  traceLoops(ctx, land.flatMap(groundLoops));
  ctx.clip("evenodd");
  blurredLayer(ctx, GROUND_BLUR, (layer) => {
    for (const g of land) fillLoops(layer, groundLoops(g), groundColor(g, colorByBiome));
  });
  ctx.restore();
}

export function drawIllustratedMap(
  ctx: DrawingContext,
  { regionGeometry, reliefOrder, colorByBiome, clip, rivers = [], grid, background }: IllustratedMapScene,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(clip.x, clip.y, clip.width, clip.height);
  ctx.clip();

  if (background) {
    ctx.beginPath();
    ctx.rect(clip.x, clip.y, clip.width, clip.height);
    ctx.fillStyle = background;
    ctx.fill();
  }

  // Grounds first: they tile the map, so no later drawing is covered by a
  // neighbour's ground.
  for (const g of regionGeometry) fillLoops(ctx, groundLoops(g), groundColor(g, colorByBiome));

  softenLandBorders(ctx, regionGeometry, colorByBiome);

  for (const { region, organicLoops, shore, marks, scatter } of regionGeometry) {
    const style = BIOME_STYLE[region.biome];
    if (style.relief) continue;
    if (style.shoreColor) {
      const color = colorByBiome.get(region.biome) ?? "#888";
      drawShoreLines(ctx, organicLoops, shore, color, style.shoreColor, region.cells.length < SMALL_LAKE_CELLS);
    }
    if (style.marks) drawMarks(ctx, style.marks.kind, marks, style.marks.color, style.marks.accent);
    if (style.scatter) drawScatterElements(ctx, style.scatter.kind, scatter, style.scatter.color, style.scatter.outlineColor);
  }

  for (const { region, shore } of regionGeometry) {
    if (!isWaterBiome(region.biome)) drawCoastInk(ctx, shore);
  }

  const byId = new Map(regionGeometry.map((g) => [g.region.id, g]));
  for (const { region, organicLoops, elements, backTrees, massOutline, joinedWith } of reliefOrder) {
    const style = BIOME_STYLE[region.biome];
    if (style.relief === "edgeTrees") {
      const blend = joinedWith.flatMap((id) => {
        const other = byId.get(id);
        const otherStyle = other && BIOME_STYLE[other.region.biome];
        return other && otherStyle?.relief === "edgeTrees" ? [{ loops: other.organicLoops, color: otherStyle.massColor }] : [];
      });
      drawForestMass(
        ctx,
        organicLoops,
        massOutline,
        backTrees,
        style.backTree,
        style.massColor,
        style.outlineColor,
        style.altTree,
        blend,
      );
      drawForest(ctx, (elements as Tree[]) ?? [], style.tree, style.treeColor, style.outlineColor, style.altTree);
    } else if (style.relief === "peaks") {
      drawMountains(ctx, (elements as Peak[]) ?? [], style.colors);
    }
  }

  if (grid) drawHexGrid(ctx, grid.edges, grid.style);

  // Every bank first, then every course's water, so confluences merge. The
  // banks are cut at the coast: past it they crossed the coast's own ink and
  // ran on into the sea as a pipe.
  if (rivers.length > 0) {
    ctx.save();
    traceLoops(ctx, regionGeometry.filter((g) => !isWaterBiome(g.region.biome)).flatMap(groundLoops));
    ctx.clip("evenodd");
    for (const river of rivers) fillLoops(ctx, [river.bank], INK_COLOR);
    ctx.restore();
    for (const river of rivers) fillLoops(ctx, [river.water], river.color);
  }

  ctx.restore();
}
