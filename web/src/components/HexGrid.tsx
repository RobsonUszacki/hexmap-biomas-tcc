import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { renderToStaticMarkup } from "react-dom/server";
import type { AxialCoord, CellJSON, Orientation } from "../domain/hexmap";
import { Biome, coordKey, cssColorResolver, neighbors, BIOME_COLORS, BIOME_LABELS, FIXED_BIOMES } from "../domain/hexmap";
import type { GridGeometry, Point } from "../domain/layout";
import {
  cornersToPoints,
  gridGeometry,
  hexCorners,
  pixelToAxial,
  sideNeighborDirectionIndex,
  GRID_LINE_WIDTH,
  HEX_SIZE,
} from "../domain/layout";
import type { RiverJSON } from "../domain/rivers";
import { polygonPath, riverBankOutlines, riverPaths as buildRiverPaths } from "../domain/rivers";
import { canvasScale } from "../rendering/drawingContext";
import { INK_COLOR } from "../rendering/renderers/coast";
import { drawHexGrid, hexEdges, type GridStyle, type Segment } from "../rendering/hexGrid";
import { useColorScheme } from "../hooks/useColorScheme";
import { BiomeIcon } from "./BiomeIcon";


// The water biome's own variable, so a river and the sea it flows into read
// as one substance (a darker constant visibly did not match).
const RIVER_COLOR = BIOME_COLORS[Biome.Water];

interface HexGridProps {
  cells: CellJSON[];
  orientation: Orientation;
  onCellClick: (cell: CellJSON) => void;
  onCellRightClick: (cell: CellJSON) => void;
  /** "select" turns the same drag into an area selection: left adds, right
   * removes. */
  mode: "paint" | "select";
  rivers: RiverJSON[];
  /** Seeds the river meander (riverPaths); a stable object. */
  noiseOrigin: AxialCoord;
  selection: Set<string>;
  onSelectionChange: (next: Set<string>) => void;
  /** Undefined when no request is in flight; "all" for a whole-map
   * generation, shown on the whole canvas, not cell by cell. */
  processingArea: Set<string> | "all" | undefined;
  /** "illustrated" draws only the cells painted since IllustratedMapCanvas
   * drew (drawnCells); clicks are found by position in both styles. */
  visualStyle: "flat" | "illustrated";
  /** The cells IllustratedMapCanvas shows: in the illustrated style, a cell
   * that is not the same object (painted since) is drawn flat over it. */
  drawnCells: CellJSON[];
  /** Illustrated style only: a grid over the whole map, null for none. */
  grid: GridStyle | null;
  /** True from a press on a cell until the button is released. */
  onStrokeChange: (active: boolean) => void;
  /** The scale the map is shown at. */
  zoom: number;
}

const ICON_SIZE = 22;
const REDRAW_DELAY_MS = 250;
const iconId = (biome: Biome) => `hex-grid-icon-${biome}`;

function computeBorderSegments(
  cells: CellJSON[],
  centersByKey: Map<string, { x: number; y: number }>,
  orientation: Orientation,
  predicate: (cell: CellJSON) => boolean,
): { x1: number; y1: number; x2: number; y2: number }[] {
  const matchingByKey = new Map(
    cells.filter(predicate).map((cell) => [coordKey(cell), cell]),
  );
  const segments: { x1: number; y1: number; x2: number; y2: number }[] = [];
  for (const [, cell] of matchingByKey) {
    const center = centersByKey.get(coordKey(cell))!;
    const corners = hexCorners(center, HEX_SIZE, orientation);
    const cellNeighbors = neighbors({ q: cell.q, r: cell.r });
    for (let side = 0; side < 6; side++) {
      const dir = cellNeighbors[sideNeighborDirectionIndex(side)];
      if (matchingByKey.has(coordKey(dir))) continue;
      const a = corners[side];
      const b = corners[(side + 1) % 6];
      segments.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y });
    }
  }
  return segments;
}

function cellOpacity(key: string, selection: Set<string>, processingArea: HexGridProps["processingArea"]): number {
  if (processingArea instanceof Set && processingArea.has(key)) return 0.45;
  return selection.has(key) ? 0.6 : 1;
}

/** In the illustrated style, only the cells painted since it was drawn. */
function drawnFlat(cell: CellJSON, drawnByKey: Map<string, CellJSON> | null): boolean {
  return drawnByKey === null || drawnByKey.get(coordKey(cell)) !== cell;
}

/** One image per biome and theme, so the canvas copies pixels instead of
 * drawing every cell's icon. */
function useBiomeIcons(colorScheme: string): Map<Biome, HTMLImageElement> | null {
  const [icons, setIcons] = useState<Map<Biome, HTMLImageElement> | null>(null);
  useEffect(() => {
    let cancelled = false;
    const resolveColor = cssColorResolver();
    const images = new Map(
      FIXED_BIOMES.map((biome) => {
        const markup = renderToStaticMarkup(<BiomeIcon biome={biome} size={ICON_SIZE} />)
          .replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"')
          .replace(/var\(--[\w-]+\)/g, resolveColor);
        const image = new Image();
        image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
        return [biome, image];
      }),
    );
    Promise.all([...images.values()].map((image) => image.decode())).then(
      () => !cancelled && setIcons(images),
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [colorScheme]);
  return icons;
}

interface FlatCellsOptions {
  cells: CellJSON[];
  geometryByKey: GridGeometry["geometryByKey"];
  drawnByKey: Map<string, CellJSON> | null;
  selection: Set<string>;
  processingArea: HexGridProps["processingArea"];
  /** Rasterized at the canvas's scale; null until loaded. */
  icons: Map<Biome, HTMLCanvasElement> | null;
  resolveColor: (color: string) => string;
  grid: { edges: Segment[]; style: GridStyle } | null;
}

/** Grouped by opacity and biome, so the canvas state changes rarely. */
function drawFlatCells(ctx: CanvasRenderingContext2D, options: FlatCellsOptions): void {
  const { cells, geometryByKey, drawnByKey, selection, processingArea, icons, resolveColor, grid } = options;
  const isIllustrated = drawnByKey !== null;
  const groups = new Map<number, Map<Biome, Point[][]>>();
  const iconsToDraw: { biome: Biome; center: Point; opacity: number }[] = [];
  for (const cell of cells) {
    if (!drawnFlat(cell, drawnByKey)) continue;
    const key = coordKey(cell);
    const { center, corners } = geometryByKey.get(key)!;
    const opacity = cellOpacity(key, selection, processingArea);
    let byBiome = groups.get(opacity);
    if (!byBiome) groups.set(opacity, (byBiome = new Map()));
    let hexagons = byBiome.get(cell.biome);
    if (!hexagons) byBiome.set(cell.biome, (hexagons = []));
    hexagons.push(corners);
    if (cell.biome !== Biome.None) iconsToDraw.push({ biome: cell.biome, center, opacity });
  }

  ctx.lineWidth = GRID_LINE_WIDTH;
  ctx.strokeStyle = resolveColor("var(--map-grid-line)");
  for (const [opacity, byBiome] of groups) {
    ctx.globalAlpha = opacity;
    for (const [biome, hexagons] of byBiome) {
      ctx.fillStyle = resolveColor(BIOME_COLORS[biome]);
      // A path per hexagon, as the SVG's polygons: a path of many strokes a
      // shared edge once, so it looked thinner than the edges between paths,
      // and its cost grew faster than its length (25 600 hexagons: 1.9 s as
      // one path, 42 ms one by one).
      for (const corners of hexagons) {
        ctx.beginPath();
        ctx.moveTo(corners[0].x, corners[0].y);
        for (let i = 1; i < 6; i++) ctx.lineTo(corners[i].x, corners[i].y);
        ctx.closePath();
        ctx.fill();
        if (!isIllustrated) ctx.stroke();
      }
    }
  }
  ctx.globalAlpha = 1;
  if (grid) drawHexGrid(ctx, grid.edges, { ...grid.style, color: resolveColor(grid.style.color) });
  if (icons) {
    for (const { biome, center, opacity } of iconsToDraw) {
      ctx.globalAlpha = opacity;
      ctx.drawImage(icons.get(biome)!, center.x - ICON_SIZE / 2, center.y - ICON_SIZE / 2, ICON_SIZE, ICON_SIZE);
    }
  }
  ctx.globalAlpha = 1;
}

const decimal = (v: number) => v.toFixed(2).replace(".", ",");

// An element of its own, not an SVG <title>: the native tooltip folds the
// lines into one long line.
// Flipped near the right and bottom edges, so it stays on screen.
function tipPlacement(at: Point) {
  const flipX = at.x > window.innerWidth - 220;
  const flipY = at.y > window.innerHeight - 120;
  return {
    left: `${at.x + (flipX ? -14 : 14)}px`,
    top: `${at.y + (flipY ? -14 : 14)}px`,
    transform: `translate(${flipX ? "-100%" : "0"}, ${flipY ? "-100%" : "0"})`,
  };
}

function CellTip({ cell, at }: { cell: CellJSON; at: Point }) {
  const coord = `(${cell.q}, ${cell.r})`;
  return createPortal(
    <div className="cell-tip" role="tooltip" style={tipPlacement(at)}>
      {cell.biome === Biome.None ? (
        <strong>Célula vazia {coord}</strong>
      ) : (
        <>
          <strong>
            {BIOME_LABELS[cell.biome]} {coord}
          </strong>
          <span>altitude {decimal(cell.elevation)}</span>
          <span>temperatura {decimal(cell.temperature)}</span>
          <span>umidade {decimal(cell.humidity)}</span>
        </>
      )}
    </div>,
    document.body,
  );
}

interface HoveredCellProps {
  cell: CellJSON;
  corners: Point[];
  center: Point;
  opacity: number;
  isIllustrated: boolean;
}

/** The cell under the cursor, as an element: it carries the hover highlight
 * the canvas cannot. */
function HoveredCell({ cell, corners, center, opacity, isIllustrated }: HoveredCellProps) {
  return (
    <g opacity={opacity}>
      <polygon
        points={cornersToPoints(corners)}
        fill={BIOME_COLORS[cell.biome]}
        stroke={isIllustrated ? "none" : "var(--map-grid-line)"}
        strokeWidth={GRID_LINE_WIDTH}
        className="hex-cell-hover"
      />
      {cell.biome !== Biome.None && (
        <use
          href={`#${iconId(cell.biome)}`}
          x={center.x - ICON_SIZE / 2}
          y={center.y - ICON_SIZE / 2}
          width={ICON_SIZE}
          height={ICON_SIZE}
          style={{ pointerEvents: "none" }}
        />
      )}
    </g>
  );
}

// Memoized: App re-renders on every keystroke, and redrawing every cell made
// the panel lag (90 ms for 60 x 40). App passes stable callbacks for this.
export const HexGrid = memo(function HexGrid({
  cells,
  orientation,
  onCellClick,
  onCellRightClick,
  mode,
  rivers,
  noiseOrigin,
  selection,
  onSelectionChange,
  processingArea,
  visualStyle,
  drawnCells,
  grid,
  onStrokeChange,
  zoom,
}: HexGridProps) {
  const [dragButton, setDragButton] = useState<0 | 2 | null>(null);
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const pointerRef = useRef<Point>({ x: 0, y: 0 });
  const visitedRef = useRef<Set<string>>(new Set());
  // The handlers read the latest props through this ref, so they stay the
  // same functions across renders.
  const latestRef = useRef({ mode, selection, onSelectionChange, onCellClick, onCellRightClick, onStrokeChange, dragButton });
  latestRef.current = { mode, selection, onSelectionChange, onCellClick, onCellRightClick, onStrokeChange, dragButton };

  const handlers = useMemo(() => {
    const paintCell = (cell: CellJSON, button: 0 | 2) => {
      const key = coordKey(cell);
      if (visitedRef.current.has(key)) return;
      visitedRef.current.add(key);
      const p = latestRef.current;

      if (p.mode === "select") {
        const next = new Set(p.selection);
        if (button === 0) next.add(key);
        else next.delete(key);
        // A fast drag enters several cells before React re-renders.
        latestRef.current = { ...p, selection: next };
        p.onSelectionChange(next);
        return;
      }

      if (button === 0) p.onCellClick(cell);
      else p.onCellRightClick(cell);
    };
    return {
      down: (cell: CellJSON, e: React.MouseEvent) => {
        if (e.button !== 0 && e.button !== 2) return;
        e.preventDefault();
        const button = e.button as 0 | 2;
        visitedRef.current = new Set();
        latestRef.current = { ...latestRef.current, dragButton: button };
        setDragButton(button);
        latestRef.current.onStrokeChange(true);
        paintCell(cell, button);
      },
      enter: (cell: CellJSON) => {
        const button = latestRef.current.dragButton;
        if (button === null) return;
        paintCell(cell, button);
      },
    };
  }, []);

  const stopDragging = () => {
    if (latestRef.current.dragButton !== null) latestRef.current.onStrokeChange(false);
    latestRef.current = { ...latestRef.current, dragButton: null };
    setDragButton(null);
    visitedRef.current = new Set();
  };

  // The button may be released after the cursor has left the SVG.
  useEffect(() => {
    if (dragButton === null) return;
    window.addEventListener("mouseup", stopDragging);
    return () => window.removeEventListener("mouseup", stopDragging);
  }, [dragButton]);

  // By the grid's shape, not its cells: painting changes cells but not their
  // coordinates, and rebuilding every hexagon's points per stroke stalled a
  // drag (220 ms per cell at 160 x 160).
  const shapeKey = useMemo(() => cells.map(coordKey).join(";"), [cells]);
  const { geometryByKey, centersByKey, mapClip, width, height, origin } = useMemo(
    () => gridGeometry(cells, orientation),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shapeKey, orientation],
  );

  // Clicks are found by position, not by an element per cell: neither style
  // has one.
  const cellsByKey = useMemo(() => new Map(cells.map((cell) => [coordKey(cell), cell])), [cells]);
  const cellAt = (e: React.MouseEvent<SVGSVGElement>): CellJSON | undefined => {
    const rect = e.currentTarget.getBoundingClientRect();
    const scale = width / rect.width;
    const x = (e.clientX - rect.left) * scale;
    const y = (e.clientY - rect.top) * scale;
    if (mapClip && (x < mapClip.x || y < mapClip.y || x > mapClip.x + mapClip.width || y > mapClip.y + mapClip.height)) {
      return undefined;
    }
    return cellsByKey.get(coordKey(pixelToAxial({ x: x + origin.x, y: y + origin.y }, HEX_SIZE, orientation)));
  };

  const borderSegments = useMemo(
    () => computeBorderSegments(cells, centersByKey, orientation, (cell) => cell.preserved),
    [cells, centersByKey, orientation],
  );
  const riverPaths = useMemo(
    () => buildRiverPaths(rivers, centersByKey, orientation, HEX_SIZE, noiseOrigin),
    [rivers, centersByKey, orientation, noiseOrigin],
  );
  const isIllustrated = visualStyle === "illustrated";
  const drawnByKey = useMemo(
    () => (isIllustrated ? new Map(drawnCells.map((cell) => [coordKey(cell), cell])) : null),
    [isIllustrated, drawnCells],
  );
  const hasGrid = grid !== null;
  const gridEdges = useMemo(
    () => (hasGrid ? hexEdges([...geometryByKey.values()].map((g) => g.corners)) : null),
    [hasGrid, geometryByKey],
  );
  const riverBanks = useMemo(
    () => (isIllustrated ? riverBankOutlines(riverPaths, cells, centersByKey, HEX_SIZE).map(polygonPath) : []),
    [isIllustrated, cells, centersByKey, riverPaths],
  );

  const selectionSegments = useMemo(
    () => computeBorderSegments(cells, centersByKey, orientation, (cell) => selection.has(coordKey(cell))),
    [cells, centersByKey, orientation, selection],
  );
  const processingSegments = useMemo(
    () =>
      processingArea === "all"
        ? computeBorderSegments(cells, centersByKey, orientation, () => true)
        : processingArea
          ? computeBorderSegments(cells, centersByKey, orientation, (cell) => processingArea.has(coordKey(cell)))
          : [],
    [cells, centersByKey, orientation, processingArea],
  );

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const colorScheme = useColorScheme();
  const icons = useBiomeIcons(colorScheme);
  // At the exact scale shown: scaled by the browser, the 0.5 px grid lines
  // faded row by row. Once the zoom settles, so a wheel zoom does not redraw
  // a large map at every step.
  const wanted = canvasScale(zoom, width, height);
  const [scale, setScale] = useState(wanted);
  useEffect(() => {
    if (wanted === scale) return;
    const timer = setTimeout(() => setScale(wanted), REDRAW_DELAY_MS);
    return () => clearTimeout(timer);
  }, [wanted, scale]);
  const scaledIcons = useMemo(() => {
    if (!icons) return null;
    const size = Math.ceil(ICON_SIZE * scale);
    return new Map(
      [...icons].map(([biome, image]) => {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = size;
        canvas.getContext("2d")?.drawImage(image, 0, 0, size, size);
        return [biome, canvas];
      }),
    );
  }, [icons, scale]);
  // Before paint, so the cells and the SVG overlays over them change together.
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const pixelWidth = Math.ceil(width * scale);
    const pixelHeight = Math.ceil(height * scale);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
      canvas.style.width = `${pixelWidth / scale}px`;
      canvas.style.height = `${pixelHeight / scale}px`;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, pixelWidth, pixelHeight);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.save();
    if (mapClip) {
      ctx.beginPath();
      ctx.rect(mapClip.x, mapClip.y, mapClip.width, mapClip.height);
      ctx.clip();
      // Nothing illustrated yet: one fill under the cells, so no seams show between them.
      if (drawnByKey?.size === 0) {
        ctx.fillStyle = cssColorResolver()(BIOME_COLORS[Biome.None]);
        ctx.fillRect(mapClip.x, mapClip.y, mapClip.width, mapClip.height);
      }
    }
    drawFlatCells(ctx, {
      cells,
      geometryByKey,
      drawnByKey,
      selection,
      processingArea,
      icons: scaledIcons,
      resolveColor: cssColorResolver(),
      grid: grid && gridEdges ? { edges: gridEdges, style: grid } : null,
    });
    ctx.restore();
  }, [cells, geometryByKey, mapClip, width, height, scale, drawnByKey, selection, processingArea, scaledIcons, colorScheme, grid, gridEdges]);

  const hoveredCell = hoveredKey === null ? undefined : cellsByKey.get(hoveredKey);
  const hovered = hoveredCell && drawnFlat(hoveredCell, drawnByKey) ? hoveredCell : undefined;
  const hoveredProcessing = hoveredKey !== null && processingArea instanceof Set && processingArea.has(hoveredKey);

  return (
    <>
    {hoveredCell && <CellTip cell={hoveredCell} at={pointerRef.current} />}
    {mapClip && (
      <div
        className="map-shadow"
        style={{ left: mapClip.x, top: mapClip.y, width: mapClip.width, height: mapClip.height }}
      />
    )}
    <canvas
      ref={canvasRef}
      className={processingArea === "all" ? "flat-map-canvas hex-cells hex-cells-processing" : "flat-map-canvas hex-cells"}
    />
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="hex-map-surface"
      style={hoveredProcessing ? { cursor: "progress" } : undefined}
      onMouseDown={(e) => {
        const cell = cellAt(e);
        if (cell) handlers.down(cell, e);
      }}
      onMouseMove={(e) => {
        const cell = cellAt(e);
        pointerRef.current = { x: e.clientX, y: e.clientY };
        setHoveredKey(cell ? coordKey(cell) : null);
        // Moved directly, so following the pointer inside one cell does not
        // re-render the grid.
        const tip = document.querySelector<HTMLElement>(".cell-tip");
        if (tip) Object.assign(tip.style, tipPlacement(pointerRef.current));
        if (latestRef.current.dragButton === null) return;
        if (cell) handlers.enter(cell);
      }}
      onMouseUp={stopDragging}
      onMouseLeave={() => {
        stopDragging();
        setHoveredKey(null);
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <defs>
        {mapClip && (
          <clipPath id="map-clip">
            <rect {...mapClip} />
          </clipPath>
        )}
        {FIXED_BIOMES.map((biome) => (
          <symbol key={biome} id={iconId(biome)} viewBox={`0 0 ${ICON_SIZE} ${ICON_SIZE}`}>
            <BiomeIcon biome={biome} size={ICON_SIZE} />
          </symbol>
        ))}
      </defs>
      <g clipPath={mapClip ? "url(#map-clip)" : undefined}>
      {hovered && (
        <HoveredCell
          cell={hovered}
          {...geometryByKey.get(hoveredKey!)!}
          opacity={cellOpacity(hoveredKey!, selection, processingArea)}
          isIllustrated={isIllustrated}
        />
      )}
      {borderSegments.map((seg, i) => (
        <line
          key={`preserved-${i}`}
          x1={seg.x1}
          y1={seg.y1}
          x2={seg.x2}
          y2={seg.y2}
          stroke="var(--accent)"
          strokeWidth={1.5}
          strokeLinecap="round"
          style={{ pointerEvents: "none" }}
        />
      ))}
      {selectionSegments.map((seg, i) => (
        <line
          key={`selection-${i}`}
          x1={seg.x1}
          y1={seg.y1}
          x2={seg.x2}
          y2={seg.y2}
          stroke="var(--map-selection)"
          strokeWidth={3}
          strokeDasharray="6 4"
          strokeLinecap="round"
          style={{ pointerEvents: "none" }}
        />
      ))}
      {processingSegments.map((seg, i) => (
        <line
          key={`processing-${i}`}
          x1={seg.x1}
          y1={seg.y1}
          x2={seg.x2}
          y2={seg.y2}
          className="hex-processing-outline"
          strokeWidth={3}
          strokeLinecap="round"
          style={{ pointerEvents: "none" }}
        />
      ))}
      {/* Rivers last: an overlay over a finished map. pointerEvents none, so
      painting works as without them. */}
      {riverBanks.map((d, i) => (
        <path key={`river-bank-${i}`} d={d} fill={INK_COLOR} style={{ pointerEvents: "none" }} />
      ))}
      {riverPaths.map((river, i) => (
        <path key={`river-${i}`} d={river.d} fill={RIVER_COLOR} style={{ pointerEvents: "none" }} />
      ))}
      </g>
    </svg>
    </>
  );
});
