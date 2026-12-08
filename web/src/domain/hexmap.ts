// Mirrors the Go types in internal/hexmap: same enums and JSON shape.

// Type-only: rivers.ts imports values from here.
import type { RiverJSON } from "./rivers";

export const Biome = {
  None: 0,
  Water: 1,
  Plain: 2,
  Forest: 3,
  Swamp: 4,
  Desert: 5,
  Mountain: 6,
  Tundra: 7,
  Taiga: 8,
  Jungle: 9,
  /** Not in the table: the backend renames cold mountains after
   * classification. */
  SnowPeak: 10,
} as const;
export type Biome = (typeof Biome)[keyof typeof Biome];

/** Every biome but None, as Go's FixedBiomes. */
export const FIXED_BIOMES: Biome[] = Object.values(Biome).filter((b) => b !== Biome.None);

export const BIOME_LABELS: Record<Biome, string> = {
  [Biome.None]: "Vazio",
  [Biome.Water]: "Água",
  [Biome.Plain]: "Planície",
  [Biome.Forest]: "Floresta",
  [Biome.Swamp]: "Pântano",
  [Biome.Desert]: "Deserto",
  [Biome.Mountain]: "Montanha",
  [Biome.Tundra]: "Tundra",
  [Biome.Taiga]: "Taiga",
  [Biome.Jungle]: "Selva",
  [Biome.SnowPeak]: "Pico Nevado",
};

// CSS custom properties (index.css, checked for color-vision deficiency),
// so the map and icons follow the theme.
export const BIOME_COLORS: Record<Biome, string> = {
  [Biome.None]: "var(--biome-none)",
  [Biome.Water]: "var(--biome-water)",
  [Biome.Plain]: "var(--biome-plain)",
  [Biome.Forest]: "var(--biome-forest)",
  [Biome.Swamp]: "var(--biome-swamp)",
  [Biome.Desert]: "var(--biome-desert)",
  [Biome.Mountain]: "var(--biome-mountain)",
  [Biome.Tundra]: "var(--biome-tundra)",
  [Biome.Taiga]: "var(--biome-taiga)",
  [Biome.Jungle]: "var(--biome-jungle)",
  [Biome.SnowPeak]: "var(--biome-snowpeak)",
};

export const BIOME_ICON_COLORS: Record<Biome, string> = {
  [Biome.None]: "var(--biome-none)",
  [Biome.Water]: "var(--biome-water-ink)",
  [Biome.Plain]: "var(--biome-plain-ink)",
  [Biome.Forest]: "var(--biome-forest-ink)",
  [Biome.Swamp]: "var(--biome-swamp-ink)",
  [Biome.Desert]: "var(--biome-desert-ink)",
  [Biome.Mountain]: "var(--biome-mountain-ink)",
  [Biome.Tundra]: "var(--biome-tundra-ink)",
  [Biome.Taiga]: "var(--biome-taiga-ink)",
  [Biome.Jungle]: "var(--biome-jungle-ink)",
  [Biome.SnowPeak]: "var(--biome-snowpeak-ink)",
};

export const CellOrigin = {
  None: 0,
  Manual: 1,
  Generated: 2,
  Erased: 3,
} as const;
export type CellOrigin = (typeof CellOrigin)[keyof typeof CellOrigin];

export const Orientation = {
  PointyTop: 0,
  FlatTop: 1,
} as const;
export type Orientation = (typeof Orientation)[keyof typeof Orientation];

export interface AxialCoord {
  q: number;
  r: number;
}

export interface CellJSON {
  q: number;
  r: number;
  biome: Biome;
  elevation: number;
  temperature: number;
  humidity: number;
  regionId?: number;
  origin: CellOrigin;
  preserved: boolean;
}

// Only what the panel sets; the rest is fixed by the recipe on the backend.
export interface GenerationParams {
  humidityLevel: number;
  /** Higher gives smaller regions; the panel shows it inverted. */
  spatialVariation: number;
  allowedBiomes: Biome[];
  paintedInfluence: number;
  /** 0 draws no rivers. */
  riverAmount: number;
  temperature: number;
  /** The grid of the first generation: expanding leaves the old cells'
   * fields unchanged. */
  frameWidth?: number;
  frameHeight?: number;
  /** Where the cell (0, 0) lies in the noise: growing left or up renumbers
   * the cells from the new corner and moves this back by as much. */
  noiseOriginQ?: number;
  noiseOriginR?: number;
}

/** One predicate for every renderer, so a water variant cannot be missed in
 * one view. */
export function isWaterBiome(biome: Biome | undefined): boolean {
  return biome === Biome.Water;
}

const WATER_LAND_CLEARANCE = 0.01;

/** Relief views draw all water as one sheet just under the lowest land:
 * water and land elevations overlap, and the highest water cell would
 * drown the lowest land. A loop: Math.max(...cells) overflows the stack. */
export function waterSheetElevation(cells: CellJSON[]): number {
  let highestWater = -Infinity;
  let lowestLand = Infinity;
  for (const c of cells) {
    if (isWaterBiome(c.biome)) highestWater = Math.max(highestWater, c.elevation);
    else if (c.biome !== Biome.None) lowestLand = Math.min(lowestLand, c.elevation);
  }
  if (highestWater === -Infinity) return 0;
  return Number.isFinite(lowestLand)
    ? Math.min(highestWater, lowestLand - WATER_LAND_CLEARANCE)
    : highestWater;
}

export function drawnElevation(cell: CellJSON, waterElevation: number): number {
  return isWaterBiome(cell.biome) ? waterElevation : cell.elevation;
}

/** Canvas and the exported files do not understand CSS variables. */
export function resolveCssColor(color: string, fallback = color): string {
  const match = /var\((--[a-zA-Z0-9-]+)\)/.exec(color);
  if (!match) return color;
  return getComputedStyle(document.documentElement).getPropertyValue(match[1]).trim() || fallback;
}

export function cssColorResolver(fallback?: string): (color: string) => string {
  const cache = new Map<string, string>();
  return (color) => {
    let resolved = cache.get(color);
    if (resolved === undefined) {
      resolved = resolveCssColor(color, fallback);
      cache.set(color, resolved);
    }
    return resolved;
  };
}

export interface ProjectJSON {
  width: number;
  height: number;
  orientation: Orientation;
  seed: number;
  params: GenerationParams;
  cells: CellJSON[];
  rivers?: RiverJSON[];
}

export function offsetToAxial(
  orientation: Orientation,
  col: number,
  row: number,
): AxialCoord {
  if (orientation === Orientation.PointyTop) {
    const q = col - (row - (row & 1)) / 2;
    return { q, r: row };
  }
  const r = row - (col - (col & 1)) / 2;
  return { q: col, r };
}

// The backend shifts (col, row) into axial so the cells form a rectangle:
// placing those q/r with the plain formula would shear it again.
export function axialToOffset(c: AxialCoord, orientation: Orientation): { col: number; row: number } {
  return orientation === Orientation.PointyTop
    ? { col: c.q + (c.r - (c.r & 1)) / 2, row: c.r }
    : { col: c.q, row: c.r + (c.q - (c.q & 1)) / 2 };
}

export const NO_ORIGIN: AxialCoord = { q: 0, r: 0 };

/** Mirrors hexmap.Project.Expand: the rectangle is laid out in the noise's
 * (col, row), from the corner at `origin`, and numbered from that corner. */
export function blankRectangularCells(
  width: number,
  height: number,
  orientation: Orientation,
  origin: AxialCoord = NO_ORIGIN,
): CellJSON[] {
  const cells: CellJSON[] = [];
  const corner = axialToOffset(origin, orientation);
  for (let col = corner.col; col < corner.col + width; col++) {
    for (let row = corner.row; row < corner.row + height; row++) {
      const { q, r } = offsetToAxial(orientation, col, row);
      cells.push({
        q: q - origin.q,
        r: r - origin.r,
        biome: Biome.None,
        elevation: 0,
        temperature: 0,
        humidity: 0,
        origin: CellOrigin.None,
        preserved: false,
      });
    }
  }
  return cells;
}

const AXIAL_DIRECTIONS: AxialCoord[] = [
  { q: 1, r: 0 },
  { q: 1, r: -1 },
  { q: 0, r: -1 },
  { q: -1, r: 0 },
  { q: -1, r: 1 },
  { q: 0, r: 1 },
];

export function neighbors(c: AxialCoord): AxialCoord[] {
  return AXIAL_DIRECTIONS.map((d) => ({ q: c.q + d.q, r: c.r + d.r }));
}

/** Moves every cell by (cols, rows) in (col, row). An odd count changes
 * which cells neighbour, so this is only for a map with nothing generated
 * (painted cells keep their place; there is no noise to keep). */
export function shiftByOffset(cells: CellJSON[], cols: number, rows: number, orientation: Orientation): CellJSON[] {
  if (cols === 0 && rows === 0) return cells;
  return cells.map((c) => {
    const { col, row } = axialToOffset(c, orientation);
    return { ...c, ...offsetToAxial(orientation, col + cols, row + rows) };
  });
}

/** The cells inside `rectangle`, in their own order, then blanks for the
 * places none fills; the cells outside it are `hidden`. */
export function splitByRectangle(cells: CellJSON[], rectangle: CellJSON[]): { kept: CellJSON[]; hidden: CellJSON[] } {
  const inside = new Set(rectangle.map(coordKey));
  const kept: CellJSON[] = [];
  const hidden: CellJSON[] = [];
  for (const cell of cells) (inside.has(coordKey(cell)) ? kept : hidden).push(cell);
  const filled = new Set(kept.map(coordKey));
  return { kept: [...kept, ...rectangle.filter((c) => !filled.has(coordKey(c)))], hidden };
}

/** Cuts `margins` hexagons off each side of the rectangle at `origin`. The
 * cells are renumbered from the new corner and the origin moves with it, so
 * every cell keeps its place in the noise; the cut cells are `hidden`. */
export function cutRectangle(
  cells: CellJSON[],
  origin: AxialCoord,
  width: number,
  height: number,
  margins: { left: number; top: number; right: number; bottom: number },
  orientation: Orientation,
): { kept: CellJSON[]; hidden: CellJSON[]; origin: AxialCoord; shift: AxialCoord } {
  const corner = axialToOffset(origin, orientation);
  const newOrigin = offsetToAxial(orientation, corner.col + margins.left, corner.row + margins.top);
  const shift = { q: origin.q - newOrigin.q, r: origin.r - newOrigin.r };
  const { kept, hidden } = splitByRectangle(
    translateCells(cells, shift),
    blankRectangularCells(width - margins.left - margins.right, height - margins.top - margins.bottom, orientation, newOrigin),
  );
  return { kept, hidden, origin: newOrigin, shift };
}

/** Same array when d is zero, so memoized views keep their identity. */
export function translateCells<T extends AxialCoord>(cells: T[], d: AxialCoord): T[] {
  if (d.q === 0 && d.r === 0) return cells;
  return cells.map((c) => ({ ...c, q: c.q + d.q, r: c.r + d.r }));
}

export function coordKey(c: AxialCoord): string {
  return `${c.q},${c.r}`;
}

export function applyChangedCells(cells: CellJSON[], changed: CellJSON[]): CellJSON[] {
  if (changed.length === 0) return cells;
  const byKey = new Map(changed.map((c) => [coordKey(c), c]));
  return cells.map((c) => byKey.get(coordKey(c)) ?? c);
}

/** `next`, with every cell equal to its counterpart in `prev` replaced by
 * that object: a response returns every cell anew, and the memoized cells
 * and the undo history only stay cheap when unchanged cells keep their
 * identity. Always a new array, so a response still counts as a change. */
export function keepUnchangedCells(prev: CellJSON[], next: CellJSON[]): CellJSON[] {
  const byKey = new Map(prev.map((c) => [coordKey(c), c]));
  return next.map((c) => {
    const old = byKey.get(coordKey(c));
    return old &&
      old.biome === c.biome &&
      old.elevation === c.elevation &&
      old.temperature === c.temperature &&
      old.humidity === c.humidity &&
      old.regionId === c.regionId &&
      old.origin === c.origin &&
      old.preserved === c.preserved
      ? old
      : c;
  });
}

export function selectionToCoords(selection: Set<string>): AxialCoord[] {
  return Array.from(selection, (key) => {
    const [q, r] = key.split(",").map(Number);
    return { q, r };
  });
}
