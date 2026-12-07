// Per-biome style of the illustrated map, as data.
import { Biome } from "../domain/hexmap";
import type { TreeShape } from "./renderers/forest";
import type { PeakColors } from "./renderers/mountain";
import type { MarkKind } from "./renderers/marks";
import type { ScatterKind } from "./renderers/scatterElements";

export interface MarkStyle {
  kind: MarkKind;
  minSpacing: number;
  margin: number;
  color: string;
  accent?: string;
}

export interface ScatterStyle {
  kind: ScatterKind;
  minSpacing: number;
  margin: number;
  color: string;
  outlineColor: string;
}

export type BiomeStyle =
  | {
      relief: "edgeTrees";
      tree: TreeShape;
      backTree: TreeShape;
      massColor: string;
      treeColor: string;
      outlineColor: string;
      minSpacing?: number;
      sizeScale?: number;
      altTree?: TreeShape;
      altChance?: number;
    }
  /** `groundColor` in the peaks' own tone, so the range reads as one: the
   * legend's lighter gray and the snow peak's white stood apart. */
  | { relief: "peaks"; colors: PeakColors; groundColor?: string }
  | { relief?: undefined; marks?: MarkStyle; scatter?: ScatterStyle; shoreColor?: string };

// The trees' outline is what separates them from the mass.
const FOREST_MASS_COLOR = "#215939";
const TREE_OUTLINE_COLOR = "#12331f";
const TAIGA_MASS_COLOR = "#2d5852";
const TAIGA_OUTLINE_COLOR = "#132b28";
const JUNGLE_MASS_COLOR = "#38701f";
const JUNGLE_OUTLINE_COLOR = "#17360b";
const WATER_INK_COLOR = "#1c5a99";
const SWAMP_INK_COLOR = "#347a3f";
const PUDDLE_COLOR = "#4a9eef";
const SWAMP_TREE_COLOR = "#3a7442";
const SWAMP_TREE_OUTLINE_COLOR = "#0a1a0d";
const DESERT_INK_COLOR = "#5f4f11";
const CACTUS_COLOR = "#5f8f3a";
const TUNDRA_INK_COLOR = "#0f6d91";
const SNOW_COLOR = "#ffffff";
const PLAIN_INK_COLOR = "#2d3f06";
const PLAIN_TREE_COLOR = "#4c6f14";
const MOUNTAIN_GROUND_COLOR = "#787886";
const PEAK_COLORS: PeakColors = {
  base: "#6b6b7a",
  shade: "#585867",
  outline: "#48485a",
  snow: SNOW_COLOR,
  snowShade: "#d2dcec",
};

export const BIOME_STYLE: Record<Biome, BiomeStyle> = {
  [Biome.None]: {},
  [Biome.Water]: {
    shoreColor: WATER_INK_COLOR,
    marks: { kind: "waves", minSpacing: 70, margin: 40, color: WATER_INK_COLOR },
  },
  [Biome.Plain]: {
    marks: { kind: "grass", minSpacing: 50, margin: 8, color: PLAIN_INK_COLOR },
    scatter: { kind: "plainTrees", minSpacing: 90, margin: 18, color: PLAIN_TREE_COLOR, outlineColor: PLAIN_INK_COLOR },
  },
  [Biome.Forest]: {
    relief: "edgeTrees",
    tree: "broadleaf",
    backTree: "broadleaf",
    massColor: FOREST_MASS_COLOR,
    treeColor: FOREST_MASS_COLOR,
    outlineColor: TREE_OUTLINE_COLOR,
  },
  [Biome.Swamp]: {
    marks: { kind: "marsh", minSpacing: 18, margin: 8, color: SWAMP_INK_COLOR, accent: PUDDLE_COLOR },
    scatter: {
      kind: "swampTrees",
      minSpacing: 45,
      margin: 14,
      color: SWAMP_TREE_COLOR,
      outlineColor: SWAMP_TREE_OUTLINE_COLOR,
    },
  },
  [Biome.Desert]: {
    marks: { kind: "dunes", minSpacing: 30, margin: 12, color: DESERT_INK_COLOR, accent: DESERT_INK_COLOR },
    scatter: { kind: "desertPlants", minSpacing: 75, margin: 14, color: CACTUS_COLOR, outlineColor: DESERT_INK_COLOR },
  },
  [Biome.Mountain]: { relief: "peaks", colors: PEAK_COLORS, groundColor: MOUNTAIN_GROUND_COLOR },
  [Biome.Tundra]: {
    marks: { kind: "snowPatches", minSpacing: 24, margin: 16, color: TUNDRA_INK_COLOR, accent: SNOW_COLOR },
  },
  [Biome.Taiga]: {
    relief: "edgeTrees",
    tree: "conifer",
    backTree: "conifer",
    massColor: TAIGA_MASS_COLOR,
    treeColor: TAIGA_MASS_COLOR,
    outlineColor: TAIGA_OUTLINE_COLOR,
    minSpacing: 7,
  },
  [Biome.Jungle]: {
    relief: "edgeTrees",
    tree: "jungle",
    backTree: "jungle",
    massColor: JUNGLE_MASS_COLOR,
    treeColor: JUNGLE_MASS_COLOR,
    outlineColor: JUNGLE_OUTLINE_COLOR,
    minSpacing: 12,
    sizeScale: 1.2,
    altTree: "palm",
    altChance: 0.22,
  },
  [Biome.SnowPeak]: { relief: "peaks", colors: PEAK_COLORS, groundColor: MOUNTAIN_GROUND_COLOR },
};
