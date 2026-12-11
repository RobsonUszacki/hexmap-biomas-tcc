import type { AxialCoord, CellJSON, Orientation } from "./hexmap";
import { Biome, coordKey } from "./hexmap";
import type { Point } from "./layout";
import { arcLengths, axialToPixel } from "./layout";
import { RIVER_BANK_WIDTH } from "../rendering/renderers/coast";
import { seededRandom } from "../rendering/seededRandom";

/** Flat ints: Go's AxialCoord has no JSON tags. */
export interface RiverEdgeJSON {
  fromQ: number;
  fromR: number;
  toQ: number;
  toR: number;
  flow: number;
}

export interface RiverJSON {
  edges: RiverEdgeJSON[];
}

/** Stretches split at confluences, where the flow changes, so a shared trunk
 * is drawn once. */
export interface RiverPath {
  points: Point[];
  widths: number[];
  flow: number;
  d: string;
}

export function translateRivers(rivers: RiverJSON[], d: AxialCoord): RiverJSON[] {
  if (d.q === 0 && d.r === 0) return rivers;
  return rivers.map((river) => ({
    edges: river.edges.map((e) => ({ ...e, fromQ: e.fromQ + d.q, fromR: e.fromR + d.r, toQ: e.toQ + d.q, toR: e.toR + d.r })),
  }));
}

/**
 * Rivers run from cell centre to cell centre: the hexagon side two cells
 * share is perpendicular to the flow and drew rivers as rows of dashes. A
 * river leaving the map is drawn halfway to its off-map neighbour.
 */
export function riverPaths(
  rivers: RiverJSON[],
  centersByKey: Map<string, Point>,
  orientation: Orientation,
  hexSize: number,
  // The meander is seeded by the noise position, so growing left or up,
  // which renumbers the cells, keeps every course's shape.
  noiseOrigin: AxialCoord = { q: 0, r: 0 },
): RiverPath[] {
  const paths: RiverPath[] = [];
  const drawn = new Set<string>();

  for (const river of rivers) {
    let run: Point[] = [];
    let runFlow = 0;
    let runKey = "";
    let fromSource = false;

    const flushRun = (next?: Point) => {
      if (run.length >= 2) {
        if (next) run.splice(run.length - 1, 0, alongFlow(run[run.length - 2], run[run.length - 1], next, -1, hexSize));
        paths.push(riverStretch(run, runFlow, fromSource, runKey, hexSize));
      }
      run = [];
    };

    river.edges.forEach((edge, index) => {
      const from: AxialCoord = { q: edge.fromQ, r: edge.fromR };
      const to: AxialCoord = { q: edge.toQ, r: edge.toR };

      const key = `${edge.fromQ + noiseOrigin.q},${edge.fromR + noiseOrigin.r}>${edge.toQ + noiseOrigin.q},${edge.toR + noiseOrigin.r}`;
      const a = centersByKey.get(coordKey(from));
      let b = centersByKey.get(coordKey(to));
      if (a && !b) {
        const pf = axialToPixel(from, hexSize, orientation);
        const pt = axialToPixel(to, hexSize, orientation);
        b = { x: a.x + (pt.x - pf.x) / 2, y: a.y + (pt.y - pf.y) / 2 };
      }

      if (drawn.has(key) || !a || !b) {
        const last = run[run.length - 1];
        flushRun(a && b && last && last.x === a.x && last.y === a.y ? b : undefined);
        return;
      }
      drawn.add(key);

      if (run.length === 0) {
        run.push(a, b);
        runFlow = edge.flow;
        runKey = key;
        fromSource = index === 0;
        return;
      }
      if (edge.flow !== runFlow) {
        // End the thinner stretch and start the wider one at the shared point,
        // so they meet with no gap.
        const joint = run[run.length - 1];
        const before = run[run.length - 2];
        flushRun(b);
        run.push(joint, alongFlow(before, joint, b, 1, hexSize), b);
        runFlow = edge.flow;
        runKey = key;
        fromSource = false;
        return;
      }
      run.push(b);
    });
    flushRun();
  }
  return paths;
}

const CONFLUENCE_LEAD = 0.35;

/** The stretches meeting at a confluence pass through these points, so a
 * tributary merges sideways instead of at the lattice's hard angle. */
function alongFlow(before: Point, joint: Point, after: Point, side: 1 | -1, hexSize: number): Point {
  const dx = after.x - before.x, dy = after.y - before.y;
  const len = Math.hypot(dx, dy) || 1;
  const lead = CONFLUENCE_LEAD * hexSize * side;
  return { x: joint.x + (dx / len) * lead, y: joint.y + (dy / len) * lead };
}

const RIVER_SAMPLE = 3.6;

/** [wavelength, amplitude] in hex sizes per octave. The sum stays under half
 * a hex sideways, inside the cells the course visits. */
const MEANDER_OCTAVES: readonly [number, number][] = [
  [2.6, 0.3],
  [1.1, 0.13],
  [0.45, 0.04],
];
/** The ends stay on their cell centres, so tributaries and trunk meet. */
const MEANDER_PIN = 0.8;
const SOURCE_WIDTH = 0.3;
const SOURCE_TAPER = 1.6;

/** Chaikin removes the lattice's 60-degree turns; noise along the length
 * wanders over several cells instead of one swing per step. Seeded by the
 * stretch's first step, so a map redraws identically. */
function riverStretch(centres: Point[], flow: number, fromSource: boolean, key: string, hexSize: number): RiverPath {
  const base = resample(chaikin(chaikin(centres)), RIVER_SAMPLE);
  const lengths = arcLengths(base);
  const total = lengths[lengths.length - 1];
  const rand = seededRandom(key, "meander");
  const octaves = MEANDER_OCTAVES.map(([wave, amp]) => ({
    noise: valueNoise(rand, total, wave * hexSize),
    amp: amp * hexSize,
  }));
  const normals = normalsOf(base);

  const points = base.map((p, i) => {
    const s = lengths[i];
    const pin = smoothstep(Math.min(s, total - s) / (MEANDER_PIN * hexSize));
    const offset = pin * octaves.reduce((sum, o) => sum + o.amp * o.noise(s), 0);
    return { x: p.x + normals[i].x * offset, y: p.y + normals[i].y * offset };
  });

  const full = riverStrokeWidth(flow, hexSize * 0.95);
  const widths = lengths.map((s) =>
    fromSource ? full * (SOURCE_WIDTH + (1 - SOURCE_WIDTH) * smoothstep(s / (SOURCE_TAPER * hexSize))) : full,
  );
  return { points, widths, flow, d: polygonPath(riverOutline(points, widths, 0)) };
}

/** With `end`, the outline stops square there: a river running into the sea
 * leaves its mouth open. */
export function riverOutline(points: Point[], widths: number[], extra: number, end = points.length - 1): Point[] {
  if (end < 1) return [];
  const normals = normalsOf(points);
  const half = (i: number) => widths[i] / 2 + extra;
  const left: Point[] = [];
  const right: Point[] = [];
  for (let i = 0; i <= end; i++) {
    left.push({ x: points[i].x + normals[i].x * half(i), y: points[i].y + normals[i].y * half(i) });
    right.push({ x: points[i].x - normals[i].x * half(i), y: points[i].y - normals[i].y * half(i) });
  }
  const cap = (i: number, forward: 1 | -1): Point[] => {
    const n = normals[i];
    const t = { x: n.y, y: -n.x };
    return Array.from({ length: 5 }, (_, k) => {
      const a = ((k + 1) / 6) * Math.PI;
      const side = forward === 1 ? Math.cos(a) : -Math.cos(a);
      return {
        x: points[i].x + (n.x * side + t.x * Math.sin(a) * forward) * half(i),
        y: points[i].y + (n.y * side + t.y * Math.sin(a) * forward) * half(i),
      };
    });
  };
  const endCap = end === points.length - 1 ? cap(end, 1) : [];
  return [...left, ...endCap, ...right.reverse(), ...cap(0, -1)];
}

/** At the coast, about a hex before the water cell's centre, so a river
 * opens into the water instead of ending in a dark cap. */
export function bankEnd(river: RiverPath, endsInWater: boolean, hexSize: number): number {
  const last = river.points.length - 1;
  if (!endsInWater) return last;
  const lengths = arcLengths(river.points);
  let i = last;
  while (i > 1 && lengths[last] - lengths[i] < hexSize * 0.9) i--;
  return i;
}

/** Where each path's mouth is: its last point, or the coast's for a river
 * that ends in a water cell. */
export function riverMouths(
  paths: RiverPath[],
  cells: CellJSON[],
  centersByKey: Map<string, Point>,
  hexSize: number,
): number[] {
  const waterCenters = new Set(
    cells.filter((cell) => cell.biome === Biome.Water).map((cell) => {
      const c = centersByKey.get(coordKey(cell))!;
      return `${c.x},${c.y}`;
    }),
  );
  return paths.map((river) => {
    const end = river.points[river.points.length - 1];
    return bankEnd(river, waterCenters.has(`${end.x},${end.y}`), hexSize);
  });
}

/** Each path's bank outline, open at the mouth of a river that ends in a
 * water cell. */
export function riverBankOutlines(
  paths: RiverPath[],
  cells: CellJSON[],
  centersByKey: Map<string, Point>,
  hexSize: number,
): Point[][] {
  const mouths = riverMouths(paths, cells, centersByKey, hexSize);
  return paths.map((river, i) => riverOutline(river.points, river.widths, RIVER_BANK_WIDTH, mouths[i]));
}

export function polygonPath(points: Point[]): string {
  if (points.length === 0) return "";
  return `M ${points.map(fmt).join(" L ")} Z`;
}

function chaikin(points: Point[]): Point[] {
  if (points.length < 3) return points;
  const out: Point[] = [points[0]];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i], b = points[i + 1];
    if (i > 0) out.push(lerp(a, b, 0.25));
    if (i < points.length - 2) out.push(lerp(a, b, 0.75));
  }
  out.push(points[points.length - 1]);
  return out;
}

function resample(points: Point[], spacing: number): Point[] {
  const lengths = arcLengths(points);
  const total = lengths[lengths.length - 1];
  const count = Math.max(1, Math.round(total / spacing));
  const out: Point[] = [];
  let seg = 0;
  for (let k = 0; k <= count; k++) {
    const s = (total * k) / count;
    while (seg < points.length - 2 && lengths[seg + 1] < s) seg++;
    const span = lengths[seg + 1] - lengths[seg];
    out.push(lerp(points[seg], points[seg + 1], span === 0 ? 0 : (s - lengths[seg]) / span));
  }
  return out;
}

function normalsOf(points: Point[]): Point[] {
  return points.map((_, i) => {
    const a = points[Math.max(0, i - 1)];
    const b = points[Math.min(points.length - 1, i + 1)];
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    return { x: -dy / len, y: dx / len };
  });
}

function valueNoise(rand: () => number, length: number, wavelength: number): (s: number) => number {
  const knots = Array.from({ length: Math.ceil(length / wavelength) + 2 }, () => rand() * 2 - 1);
  return (s) => {
    const t = s / wavelength;
    const i = Math.floor(t);
    const u = (1 - Math.cos((t - i) * Math.PI)) / 2;
    return knots[i] * (1 - u) + knots[i + 1] * u;
  };
}

function smoothstep(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
}

function lerp(a: Point, b: Point, t: number): Point {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

function fmt(p: Point): string {
  return `${Math.round(p.x * 100) / 100},${Math.round(p.y * 100) / 100}`;
}

/** The square root of flow: real channel width grows roughly so with
 * discharge (Leopold and Maddock, 1953), and a trunk stays bounded. */
export function riverStrokeWidth(flow: number, hexSize: number): number {
  const base = hexSize * 0.08;
  return base * Math.sqrt(Math.max(1, flow));
}
