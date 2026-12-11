// Everything the illustrated map draws, computed from the cells. Pure and
// seeded by the world seed, so the canvas and every export draw the same map.
import type { CellJSON, Orientation } from "../domain/hexmap";
import { Biome, BIOME_COLORS, isWaterBiome } from "../domain/hexmap";
import { arcLengths, axialToPixel, computeMapViewport, HEX_DRAW_SIZE, HEX_SIZE, mapClipBounds, signedArea, type MapViewport, type Point, type Polygon } from "../domain/layout";
import { extractRegions, type RenderRegion } from "./regions/extractRegions";
import { buildEdgeGraph, type EdgeChain } from "./geometry/edgeGraph";
import { assembleRegionLoops } from "./geometry/regionAssembly";
import { chainWidths, minWidth, widthAlong } from "./geometry/chainWidth";
import { pointInPolygon } from "./geometry/pointInPolygon";
import {
  organicDisplace,
  sawtoothSmooth,
  smoothChain,
  waveDisplace,
  type OrganicBoundaryParams,
} from "./geometry/organicBoundary";
import { hashSeed, seededRandom } from "./seededRandom";
import { placeForestTrees } from "./renderers/forest";
import { placeMountainPeaks } from "./renderers/mountain";
import { COASTLINE_DEFAULTS } from "./renderers/coast";
import { placeScatter } from "./renderers/scatter";
import { clearFieldTiles } from "./sampling/stableSample";
import { BIOME_STYLE } from "./biomeStyle";
import type { IllustratedMapScene, RegionGeometry } from "./drawIllustratedMap";

/** Every tree, peak and line is sized in these units, so another size is a
 * scale transform. */
export const ILLUSTRATED_HEX_SIZE = HEX_SIZE;

export interface IllustratedScene extends Omit<IllustratedMapScene, "colorByBiome" | "clip"> {
  /** The same as HexGrid's, so the two line up on screen. */
  viewport: MapViewport;
  clip: IllustratedMapScene["clip"] | null;
}

/** Canvas does not understand the CSS variables the biome colors are. */
export function resolveCanvasColors(biomes: Biome[] = Object.values(Biome)): Map<Biome, string> {
  const probe = document.createElement("div");
  probe.style.display = "none";
  document.body.appendChild(probe);
  const resolved = new Map<Biome, string>();
  try {
    for (const biome of biomes) {
      probe.style.color = BIOME_COLORS[biome];
      resolved.set(biome, getComputedStyle(probe).color);
    }
  } finally {
    document.body.removeChild(probe);
  }
  return resolved;
}

function resolveTuning(chain: EdgeChain, regionsById: Map<number, RenderRegion>): Partial<OrganicBoundaryParams> {
  const biomeA = regionsById.get(chain.regionA)?.biome;
  const biomeB = chain.regionB === null ? undefined : regionsById.get(chain.regionB)?.biome;
  if (isWaterBiome(biomeA) || isWaterBiome(biomeB)) return COASTLINE_DEFAULTS;
  return {};
}

/** Chance that neighbouring forests of different kinds join into one mass,
 * shading from one color to the other. 0: every border stays separate, since
 * a border that joins only in places flickers between joined and not. */
const FOREST_JOIN_CHANCE = 0;
/** A small patch joined to the forest around it vanished into it. */
const FOREST_JOIN_MIN_CELLS = 8;
const JOINED_FACES: readonly [number, number] = [2, 5];
const SEPARATE_FACES: readonly [number, number] = [2, 4];

/** Only some stretches of a joined border join, so the two forests still
 * read as two. */
function joinedStretches(raw: Point[], displaced: Point[], rand: () => number): Point[] {
  const rawLengths = arcLengths(raw);
  const rawTotal = rawLengths[rawLengths.length - 1] || 1;
  const spans: [number, number][] = [];
  let joined = rand() < 0.5;
  for (let face = 0; face < raw.length - 1; ) {
    const [min, max] = joined ? JOINED_FACES : SEPARATE_FACES;
    const run = min + Math.floor(rand() * (max - min + 1));
    const end = Math.min(raw.length - 1, face + run);
    if (joined) spans.push([rawLengths[face] / rawTotal, rawLengths[end] / rawTotal]);
    face = end;
    joined = !joined;
  }
  const at = arcLengths(displaced);
  const total = at[at.length - 1] || 1;
  return displaced.filter((_, i) => spans.some(([from, to]) => at[i] / total >= from && at[i] / total <= to));
}

const WAVE_AMPLITUDE_DEFAULT = 14;
const WAVE_AMPLITUDE_FLOOR = 2;
/** A strip one hex wide waves ~4 px instead of the full 14 that pinched it
 * to a line. */
const WAVE_AMPLITUDE_PER_WIDTH = 0.1;

/** Past the staircase a diagonal border makes on the hex grid. */
const LAND_SMOOTHING = 40;
/** Shorter than the land's: the coast's detail waves add irregularity back. */
const COAST_SMOOTHING = 28;
/** [wavelength px, amplitude px, cap as a share of the thinner region]. */
const COAST_DETAIL: readonly [number, number, number][] = [
  [70, 14, 0.2],
  [28, 5, 0.08],
  [12, 1.5, 0.03],
];

/**
 * A border's seed key: its own hex corners, read in a fixed direction, so a
 * border that did not move keeps its shape whichever regions it separates
 * and whichever way the edge graph walked it. `reversed` says whether the
 * chain is stored the other way round.
 */
function chainKey(points: Point[]): { key: string; reversed: boolean } {
  const parts = points.map((p) => `${Math.round(p.x * 100)},${Math.round(p.y * 100)}`);
  const forward = parts.join(" ");
  const backward = parts.reverse().join(" ");
  return backward < forward ? { key: backward, reversed: true } : { key: forward, reversed: false };
}

function centerKey(p: Point): string {
  return `${Math.round(p.x * 10)},${Math.round(p.y * 10)}`;
}

/** Which way waveDisplace's normal points along this chain, as a sign that
 * makes a border bulge toward the same one of its two biomes whichever way
 * it is walked. */
function waveSide(chain: EdgeChain, regionsById: Map<number, RenderRegion>, regionAtCenter: Map<string, number>): number {
  const [p, q] = chain.points;
  const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
  const apothem = (HEX_SIZE * Math.sqrt(3)) / 2;
  const across = regionAtCenter.get(centerKey({
    x: (p.x + q.x) / 2 + ((q.y - p.y) / len) * apothem,
    y: (p.y + q.y) / 2 - ((q.x - p.x) / len) * apothem,
  }));
  const a = regionsById.get(chain.regionA)!;
  const b = regionsById.get(chain.regionB!)!;
  const toward = a.biome !== b.biome ? (a.biome > b.biome ? a : b) : a.id > b.id ? a : b;
  return across === toward.id ? 1 : -1;
}

function waveAmplitudeFor(width: number): number {
  return Math.min(WAVE_AMPLITUDE_DEFAULT, Math.max(WAVE_AMPLITUDE_FLOOR, width * WAVE_AMPLITUDE_PER_WIDTH));
}

// Cleared whole when full: a new map replaces nearly every entry anyway.
const placementCache = new Map<string, RegionGeometry>();
const PLACEMENT_CACHE_LIMIT = 2000;

export function clearPlacementCache(): void {
  placementCache.clear();
  clearFieldTiles();
}

// Everything a region's placement reads.
function placementKey(worldSeed: number, region: RenderRegion, loops: Polygon[], joined: Set<string> | undefined): string {
  const cells = region.cells.map((c) => `${c.q},${c.r},${c.temperature}`).join(";");
  const outline = loops.map((loop) => loop.map((p) => `${p.x},${p.y}`).join(" ")).join("|");
  return `${worldSeed}#${region.biome}#${cells}#${outline}#${joined ? [...joined].sort().join(" ") : ""}`;
}

export function buildIllustratedScene(cells: CellJSON[], orientation: Orientation, worldSeed: number): IllustratedScene {
  const viewport = computeMapViewport(cells, orientation, HEX_SIZE, HEX_DRAW_SIZE);
  if (cells.length === 0) return { regionGeometry: [], reliefOrder: [], viewport, clip: null };

  const clipBounds = mapClipBounds(cells, orientation, HEX_SIZE);
  const clip = clipBounds && {
    x: clipBounds.minX + viewport.offsetX,
    y: clipBounds.minY + viewport.offsetY,
    width: clipBounds.maxX - clipBounds.minX,
    height: clipBounds.maxY - clipBounds.minY,
  };

  // Every border is one chain both sides fill against, so three-biome
  // junctions leave no gaps.
  const regions = extractRegions(cells);
  const edgeGraph = buildEdgeGraph(regions, orientation, HEX_SIZE);
  const regionsById = new Map(regions.map((region) => [region.id, region]));
  const widths = chainWidths(edgeGraph);

  const regionAtCenter = new Map<string, number>();
  for (const region of regions) {
    for (const cell of region.cells) regionAtCenter.set(centerKey(axialToPixel(cell, HEX_SIZE, orientation)), region.id);
  }

  // Pinned ends, so neighbouring chains still meet at the junctions.
  const displacedChains = new Map<string, Point[]>();
  const keyOf = new Map<string, { key: string; reversed: boolean }>();
  for (const chain of edgeGraph.chains.values()) {
    keyOf.set(chain.id, chainKey(chain.points));
    // On map coordinates, which the draws are fixed to; moved onto the canvas
    // after.
    const store = (points: Point[]) => displacedChains.set(chain.id, shiftLoop(points, viewport));
    // Only de-zigzagged: rounding or waving could pull it inward of the clip
    // and expose bare canvas.
    if (chain.regionB === null) {
      store(sawtoothSmooth(chain.points, 4, 0.5, false));
      continue;
    }
    const profile = widths.get(chain.id);
    // Per point, so one thin spot calms only its own stretch.
    const widthAt = profile ? widthAlong(profile, HEX_SIZE) : () => Infinity;
    const tuning = resolveTuning(chain, regionsById);
    const side = waveSide(chain, regionsById, regionAtCenter);
    const rounded = organicDisplace(chain.points, { seed: hashSeed(worldSeed, "boundary"), ...tuning }, false);
    const coast = tuning === COASTLINE_DEFAULTS;
    // The grid's one-hex lumps are smoothed away; a coast is then roughened by
    // finer waves into bays and points rather than a row of equal scallops.
    const course = smoothChain(rounded, Math.min(coast ? COAST_SMOOTHING : LAND_SMOOTHING, minWidth(profile) * 0.5));
    let waved = waveDisplace(
      course,
      { seed: hashSeed(worldSeed, "wave"), amplitude: (t) => waveAmplitudeFor(widthAt(t)), side },
      false,
    );
    if (coast) {
      COAST_DETAIL.forEach(([wavelength, amplitude, share], i) => {
        waved = waveDisplace(
          waved,
          {
            seed: hashSeed(worldSeed, "coast-detail", i),
            wavelength,
            amplitude: (t) => Math.min(amplitude, widthAt(t) * share),
            side,
          },
          false,
        );
      });
    }
    store(waved);
  }

  const shoreByRegion = new Map<number, Point[][]>();
  for (const chain of edgeGraph.chains.values()) {
    if (chain.regionB === null) continue;
    const a = regionsById.get(chain.regionA);
    const b = regionsById.get(chain.regionB);
    const points = displacedChains.get(chain.id);
    if (!a || !b || !points || isWaterBiome(a.biome) === isWaterBiome(b.biome)) continue;
    for (const id of [a.id, b.id]) {
      const shore = shoreByRegion.get(id);
      if (shore) shore.push(points);
      else shoreByRegion.set(id, [points]);
    }
  }

  const isForest = (r: RenderRegion | undefined) => r !== undefined && BIOME_STYLE[r.biome].relief === "edgeTrees";
  const joinedKeys = new Map<number, Set<string>>();
  const joinedWith = new Map<number, Set<number>>();
  for (const chain of edgeGraph.chains.values()) {
    if (chain.regionB === null) continue;
    const a = regionsById.get(chain.regionA);
    const b = regionsById.get(chain.regionB);
    const points = displacedChains.get(chain.id);
    if (!a || !b || !points || !isForest(a) || !isForest(b)) continue;
    if (Math.min(a.cells.length, b.cells.length) < FOREST_JOIN_MIN_CELLS) continue;
    const { key, reversed } = keyOf.get(chain.id)!;
    if (seededRandom(worldSeed, key, "forest-join")() >= FOREST_JOIN_CHANCE) continue;
    const inOrder = (pts: Point[]) => (reversed ? [...pts].reverse() : pts);
    const joinedPoints = joinedStretches(inOrder(chain.points), inOrder(points), seededRandom(worldSeed, key, "forest-join-stretches"));
    if (joinedPoints.length === 0) continue;
    for (const [self, other] of [[a.id, b.id], [b.id, a.id]]) {
      const keys = joinedKeys.get(self) ?? new Set<string>();
      for (const p of joinedPoints) keys.add(`${p.x},${p.y}`);
      joinedKeys.set(self, keys);
      joinedWith.set(self, (joinedWith.get(self) ?? new Set<number>()).add(other));
    }
  }
  // The forest may go on past the map: on the frame it is joined to nothing,
  // so no margin of open ground shows there.
  // Only on a finished map: with empty cells (painted before generating) the
  // forest ends where the empty cells begin, and keeps its trees there.
  const finished = cells.every((c) => c.biome !== Biome.None);
  for (const chain of edgeGraph.chains.values()) {
    if (!finished || chain.regionB !== null || !isForest(regionsById.get(chain.regionA))) continue;
    const keys = joinedKeys.get(chain.regionA) ?? new Set<string>();
    for (const p of displacedChains.get(chain.id) ?? []) keys.add(`${p.x},${p.y}`);
    joinedKeys.set(chain.regionA, keys);
  }

  const origin = { x: viewport.offsetX, y: viewport.offsetY };
  const regionGeometry: RegionGeometry[] = regions.map((region) => {
    const organicLoops = assembleRegionLoops(region.id, edgeGraph, displacedChains);
    // Placement is most of the scene's cost; painting one cell changes one or
    // two regions, so the rest are reused.
    const key = placementKey(worldSeed, region, organicLoops, joinedKeys.get(region.id));
    const cached = placementCache.get(key);
    if (cached) {
      return { ...cached, region, joinedWith: [...(joinedWith.get(region.id) ?? [])], shore: shoreByRegion.get(region.id) ?? [] };
    }

    const style = BIOME_STYLE[region.biome];
    const temperatureAt = () => nearestCellOf(region, orientation, viewport, (c) => c.temperature);
    const forestPlacement = style.relief === "edgeTrees"
      ? placeForestTrees(organicLoops, {
          worldSeed,
          origin,
          minSpacing: style.minSpacing,
          sizeScale: style.sizeScale,
          altChance: style.altChance,
          joined: joinedKeys.get(region.id),
        })
      : null;
    const elements = forestPlacement
      ? forestPlacement.trees
      : style.relief === "peaks"
        ? placeMountainPeaks(organicLoops, {
            worldSeed,
            origin,
            temperatureAt: temperatureAt(),
          })
        : null;
    const fillLoops = forestPlacement ? forestPlacement.massFill : organicLoops;

    const geometry: RegionGeometry = {
      region,
      organicLoops: fillLoops,
      fullLoops: forestPlacement ? organicLoops : null,
      elements,
      backTrees: forestPlacement?.backTrees ?? [],
      massOutline: forestPlacement?.massOutline ?? [],
      joinedWith: [...(joinedWith.get(region.id) ?? [])],
      shore: shoreByRegion.get(region.id) ?? [],
      marks: !style.relief && style.marks
        ? placeScatter(organicLoops, {
            worldSeed,
            origin,
            tag: `marks-${style.marks.kind}`,
            minSpacing: style.marks.minSpacing,
            margin: style.marks.margin,
            temperatureAt: temperatureAt(),
          })
        : [],
      scatter: !style.relief && style.scatter
        ? placeScatter(organicLoops, {
            worldSeed,
            origin,
            tag: `scatter-${style.scatter.kind}`,
            minSpacing: style.scatter.minSpacing,
            margin: style.scatter.margin,
            temperatureAt: temperatureAt(),
          })
        : [],
    };
    if (placementCache.size >= PLACEMENT_CACHE_LIMIT) placementCache.clear();
    placementCache.set(key, geometry);
    return geometry;
  });

  const reliefOrder = depthOrder(
    regionGeometry.filter((g) => BIOME_STYLE[g.region.biome].relief),
    (cell) => {
      const c = axialToPixel(cell, HEX_SIZE, orientation);
      return { x: c.x + viewport.offsetX, y: c.y + viewport.offsetY };
    },
  );

  return { regionGeometry, reliefOrder, viewport, clip };
}

/** A region inside another's outline (a mountain in a taiga) comes right
 * after it: by lowest point alone, the surrounding one would bury it. */
function depthOrder(relief: RegionGeometry[], centerOf: (cell: CellJSON) => Point): RegionGeometry[] {
  const outlineOf = (g: RegionGeometry) => largestLoop(g.fullLoops ?? g.organicLoops);
  // A loop: Math.max(...points) overflows the stack on a large region.
  const lowestOf = (g: RegionGeometry) => {
    let y = -Infinity;
    for (const loop of g.organicLoops) for (const p of loop) y = Math.max(y, p.y);
    return y;
  };
  const lowest = new Map(relief.map((g) => [g, lowestOf(g)]));

  const containerOf = new Map<RegionGeometry, RegionGeometry>();
  for (const g of relief) {
    const probe = centerOf(g.region.cells[0]);
    let best: RegionGeometry | undefined;
    for (const other of relief) {
      if (other === g || !pointInPolygon(probe, outlineOf(other))) continue;
      if (!best || loopArea(outlineOf(other)) < loopArea(outlineOf(best))) best = other;
    }
    if (best) containerOf.set(g, best);
  }

  const keyOf = (g: RegionGeometry): number[] => {
    const container = containerOf.get(g);
    return [...(container ? keyOf(container) : []), lowest.get(g)!];
  };
  const keys = new Map(relief.map((g) => [g, keyOf(g)]));
  return [...relief].sort((a, b) => {
    const ka = keys.get(a)!, kb = keys.get(b)!;
    for (let i = 0; i < Math.min(ka.length, kb.length); i++) if (ka[i] !== kb[i]) return ka[i] - kb[i];
    return ka.length - kb.length;
  });
}

function loopArea(loop: Polygon): number {
  return Math.abs(signedArea(loop));
}

function largestLoop(loops: Polygon[]): Polygon {
  return loops.reduce((best, loop) => (loopArea(loop) > loopArea(best) ? loop : best), loops[0] ?? []);
}

/** Only the region's own cells, so the answer never comes from a
 * neighbouring biome. */
function nearestCellOf(
  region: RenderRegion,
  orientation: Orientation,
  viewport: { offsetX: number; offsetY: number },
  field: (cell: CellJSON) => number,
): (p: Point) => number {
  const centers = region.cells.map((cell) => {
    const c = axialToPixel({ q: cell.q, r: cell.r }, HEX_SIZE, orientation);
    return { x: c.x + viewport.offsetX, y: c.y + viewport.offsetY, value: field(cell) };
  });
  return (p) => {
    let best = centers[0];
    let bestDist = Infinity;
    for (const c of centers) {
      const d = (c.x - p.x) ** 2 + (c.y - p.y) ** 2;
      if (d < bestDist) {
        bestDist = d;
        best = c;
      }
    }
    return best.value;
  };
}

function shiftLoop(loop: Polygon, viewport: { offsetX: number; offsetY: number }): Point[] {
  return loop.map((p) => ({ x: p.x + viewport.offsetX, y: p.y + viewport.offsetY }));
}
