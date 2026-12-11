import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { expandProject, type GrowMargins } from "./api/client";
import { useDebouncedGeneration } from "./hooks/useDebouncedGeneration";
import { toggleColorScheme, useColorScheme } from "./hooks/useColorScheme";
import { useHistory } from "./hooks/useHistory";
import { useMapView } from "./hooks/useMapView";
import type { AxialCoord, CellJSON, ProjectJSON } from "./domain/hexmap";
import type { RiverJSON } from "./domain/rivers";
import { translateRivers } from "./domain/rivers";
import { GrowGridDialog } from "./components/GrowGridDialog";
import {
  Biome,
  CellOrigin,
  Orientation,
  blankRectangularCells,
  coordKey,
  NO_ORIGIN,
  cutRectangle,
  shiftByOffset,
  splitByRectangle,
  translateCells,
  BIOME_LABELS,
  keepUnchangedCells,
  selectionToCoords,
} from "./domain/hexmap";
import { ErrorToast } from "./components/ErrorToast";
import type { FailedAction, FriendlyError } from "./domain/apiErrorMessage";
import { friendlyError } from "./domain/apiErrorMessage";
import {
  downloadBlob,
  downloadMapPNG,
  downloadMapSVG,
  downloadProjectJSON,
  readProjectFile,
} from "./domain/export";
import { downloadMapGLB, viewReliefMeters } from "./domain/export3d";
import { downloadVttPackage } from "./domain/exportVtt";
import { renderIllustratedPNG, renderIllustratedSVG, renderIllustratedVttPNG } from "./rendering/exportIllustrated";
import type { EnvironmentSettings } from "./domain/settings";
import {
  DEFAULT_SPATIAL_VARIATION,
  defaultEnvironmentSettings,
  KM_PER_HEX,
} from "./domain/settings";
import {
  GridSetupPanel,
  AllowedBiomesPicker,
  BiomePicker,
  BiomeLegend,
  ToolPicker,
  RegionSizeDial,
  ClimatePanel,
  RiversPanel,
  ResetButton,
  Tabs,
  ProfileDial,
} from "./components/ControlsPanel";
import { HexGrid } from "./components/HexGrid";
import { HexGrid3D } from "./components/HexGrid3D";
import { IllustratedMapCanvas } from "./components/IllustratedMapCanvas";
import { GridSettings } from "./components/GridSettings";
import { DEFAULT_GRID_STYLE, type GridStyle } from "./rendering/hexGrid";
import { InfoHint } from "./components/InfoHint";
import { VttImportDialog } from "./components/VttImportDialog";

/** The map's shape and contents, undone together: the cells are numbered
 * from the noise origin, and growing renumbers the hidden ones too. */
interface GridState {
  cells: CellJSON[];
  /** Left outside by a shrink, kept so growing back reveals them intact. */
  hidden: CellJSON[];
  /** hexmap.GenerationParams.NoiseOrigin. */
  noiseOrigin: AxialCoord;
  width: number;
  height: number;
  /** Undone with the cells: regenerating to restore them would roll a new map. */
  rivers: RiverJSON[];
  /** The seed the cells were generated with; seeds the illustrated scene. */
  mapSeed: number;
}
type CellsUpdate = CellJSON[] | ((prev: CellJSON[]) => CellJSON[]);

function blankGrid(width: number, height: number, orientation: Orientation): GridState {
  return { cells: blankRectangularCells(width, height, orientation), hidden: [], noiseOrigin: NO_ORIGIN, width, height, rivers: [], mapSeed: 0 };
}

function withCells(prev: GridState, update: CellsUpdate): GridState {
  const cells = typeof update === "function" ? update(prev.cells) : update;
  return cells === prev.cells ? prev : { ...prev, cells };
}

function randomSeedValue(): number {
  return Math.floor(Math.random() * 2 ** 31);
}

function MenuIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
      <path
        d="M3 6h18M3 12h18M3 18h18"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
      />
    </svg>
  );
}

function SunIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="4" stroke="currentColor" strokeWidth={2} />
      <path
        d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
      />
    </svg>
  );
}

function MoonIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SaveIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
      <path
        d="M5 3h11l5 5v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinejoin="round"
        fill="none"
      />
      <path d="M8 3v6h8V3" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" fill="none" />
      <path d="M7 21v-7h10v7" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" fill="none" />
    </svg>
  );
}

function OpenFolderIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
      <path
        d="M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v2H3V6Z"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinejoin="round"
        fill="none"
      />
      <path
        d="M3 10h18l-2 10a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1L3 10Z"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinejoin="round"
        fill="none"
      />
    </svg>
  );
}

function ExportIcon({ label }: { label: string }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
      <path
        d="M6 2h8l5 5v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1Z"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinejoin="round"
        fill="none"
      />
      <path d="M14 2v5h5" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" fill="none" />
      <text x="12" y="18" textAnchor="middle" fontSize="7" fontWeight="700" fill="currentColor" stroke="none">
        {label}
      </text>
    </svg>
  );
}

function ExportToolsIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
      <path
        d="M12 2 21 7v10l-9 5-9-5V7l9-5Zm0 0v10m0 0 9-5m-9 5-9-5m9 5v10"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinejoin="round"
        fill="none"
      />
    </svg>
  );
}

function UndoIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
      <path
        d="M7 7 3 11l4 4M3 11h11a6 6 0 0 1 0 12h-2"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
    </svg>
  );
}

function FitIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
      <path
        d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
    </svg>
  );
}

// Before the first generation nothing is illustrated yet, so every cell is
// drawn flat. A constant, so HexGrid's memo holds.
const NO_CELLS: CellJSON[] = [];

// The faint grid of a map with nothing on it yet. On the screen only, never exported.
const EMPTY_MAP_GRID: GridStyle = { width: 0.5, kind: "solid", color: "var(--map-grid-line)", opacity: 1 };

export default function App() {
  const colorScheme = useColorScheme();
  const [orientation, setOrientation] = useState<Orientation>(Orientation.FlatTop);
  // null until the first generation rolls one.
  const [seed, setSeed] = useState<number | null>(null);
  const [randomSeed, setRandomSeed] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [activeTab, setActiveTab] = useState<"grid" | "environment">("grid");
  const [view, setView] = useState<"flat" | "illustrated" | "3d">("illustrated");
  const mapView = view === "3d" ? "3d" : "2d";
  const illustratedStyle = view === "illustrated";
  const [gridOn, setGridOn] = useState(false);
  const [gridStyle, setGridStyle] = useState(DEFAULT_GRID_STYLE);
  const grid = illustratedStyle && gridOn ? gridStyle : null;
  const [elevationExaggeration, setElevationExaggeration] = useState(0.5);

  // Exactly what the backend last returned: the frontend never classifies.
  const {
    value: gridState,
    set: setGridState,
    replace: replaceGridState,
    undo: undoCells,
    canUndo,
  } = useHistory<GridState>(() => blankGrid(30, 20, Orientation.FlatTop));
  // `mapSeed` is apart from `seed`, which follows every keystroke: drawing with
  // it would rebuild the illustrated scene per keystroke for the same map.
  const { cells, hidden: hiddenCells, noiseOrigin, width, height, rivers, mapSeed } = gridState;
  const setCells = useCallback((u: CellsUpdate) => setGridState((prev) => withCells(prev, u)), [setGridState]);
  // The illustrated scene and the river meander are seeded by position: in
  // the noise's coordinates, growing left or up leaves them as they were.
  const noiseCells = useMemo(() => translateCells(cells, noiseOrigin), [cells, noiseOrigin]);
  const [hasGenerated, setHasGenerated] = useState(false);
  const hasPainted = useMemo(() => cells.some((c) => c.biome !== Biome.None), [cells]);
  // Before the first generation: the cells the illustrated map has drawn so far.
  const [illustratedCells, setIllustratedCells] = useState<CellJSON[]>(NO_CELLS);
  const noiseRivers = useMemo(() => translateRivers(rivers, noiseOrigin), [rivers, noiseOrigin]);
  const [frame, setFrame] = useState<{ width: number; height: number } | null>(null);

  const [tool, setTool] = useState<"paint" | "select">("paint");
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const hasSelection = selection.size > 0;
  const hasFixedBorder = hasSelection || cells.some((c) => c.preserved);

  const [allowedBiomes, setAllowedBiomes] = useState<Biome[]>([]);
  const [paintBiome, setPaintBiome] = useState<Biome>(Biome.Forest);
  // 0.3: a regenerated area's border stops showing while most of the area
  // still comes out new.
  const [paintedInfluence, setPaintedInfluence] = useState(0.3);
  const [environment, setEnvironment] = useState<EnvironmentSettings>(
    defaultEnvironmentSettings,
  );
  const [spatialVariation, setSpatialVariation] = useState(DEFAULT_SPATIAL_VARIATION);
  const [error, setError] = useState<FriendlyError | null>(null);
  const retryRef = useRef<(() => void) | null>(null);
  const runNowRef = useRef<(() => void) | null>(null);
  const growSelectionRef = useRef<Set<string> | null>(null);

  const reportError = (e: unknown, action: FailedAction, retry?: () => void) => {
    retryRef.current = retry ?? null;
    setError(friendlyError(e, action));
  };

  // Bumped by every change of shape, so an expansion that comes back late is
  // dropped instead of restoring cells of an older shape.
  const gridChangeRef = useRef(0);

  // The neighbour geometry changes: a full rebuild, not an expansion.
  const handleOrientationChange = (newOrientation: Orientation) => {
    gridChangeRef.current++;
    setOrientation(newOrientation);
    setGridState(blankGrid(width, height, newOrientation));
    setSelection(new Set());
    setHasGenerated(false);
    setFrame(null);
  };

  // Mirrors growGrid: cutting the left or the top moves the corner, so the
  // cells are renumbered from it and the noise origin follows, keeping every
  // cell where it was in the noise.
  const shrinkGrid = (margins: GrowMargins) => {
    gridChangeRef.current++;
    const newWidth = width - margins.left - margins.right;
    const newHeight = height - margins.top - margins.bottom;
    const all = [...cells, ...hiddenCells];
    if (frame === null) {
      const { kept, hidden } = splitByRectangle(
        shiftByOffset(all, -margins.left, -margins.top, orientation),
        blankRectangularCells(newWidth, newHeight, orientation),
      );
      setGridState((prev) => ({ ...prev, cells: kept, hidden, noiseOrigin: NO_ORIGIN, width: newWidth, height: newHeight }));
      setSelection(new Set());
      return;
    }
    const { kept, hidden, origin, shift } = cutRectangle(all, noiseOrigin, width, height, margins, orientation);
    if (shift.q !== 0 || shift.r !== 0) setSelection(new Set());
    // Cutting generates nothing: the cut must not start the automatic regeneration.
    if (hasGenerated) skipNextRun();
    setGridState((prev) => ({
      ...prev,
      cells: kept,
      hidden,
      noiseOrigin: origin,
      width: newWidth,
      height: newHeight,
      rivers: translateRivers(prev.rivers, shift),
    }));
  };

  // Sends hidden cells too: the backend never touches an existing cell.
  // Growing left or up renumbers every cell from the new corner.
  const growGrid = async (margins: GrowMargins) => {
    const newWidth = width + margins.left + margins.right;
    const newHeight = height + margins.top + margins.bottom;
    setError(null);
    const change = ++gridChangeRef.current;
    const all = [...cells, ...hiddenCells];
    // Nothing generated yet: no noise to keep in place, and the first
    // generation lays its frame from the noise's (0, 0).
    if (frame === null) {
      const { kept, hidden } = splitByRectangle(
        shiftByOffset(all, margins.left, margins.top, orientation),
        blankRectangularCells(newWidth, newHeight, orientation),
      );
      setGridState((prev) => ({ ...prev, cells: kept, hidden, noiseOrigin: NO_ORIGIN, width: newWidth, height: newHeight }));
      setSelection(new Set());
      return;
    }
    try {
      const project = await expandProject(
        { ...buildGenerateRequest().project, cells: all },
        margins,
      );
      if (change !== gridChangeRef.current) return;
      const origin = { q: project.params.noiseOriginQ ?? 0, r: project.params.noiseOriginR ?? 0 };
      const shift = { q: noiseOrigin.q - origin.q, r: noiseOrigin.r - origin.r };
      const { kept, hidden } = splitByRectangle(
        project.cells,
        blankRectangularCells(newWidth, newHeight, orientation, origin),
      );
      // Only the cells this expansion created get generated.
      const known = new Set(translateCells(all, shift).map(coordKey));
      const added = kept.map(coordKey).filter((k) => !known.has(k));
      // A selection made before is in the old numbering. This one only
      // scopes the fill of the new cells, so the response clears it.
      const fill = new Set(hasGenerated ? added : []);
      growSelectionRef.current = fill;
      setSelection(fill);
      if (hasGenerated && added.length === 0) skipNextRun();
      setGridState((prev) => ({
        ...prev,
        cells: kept,
        hidden,
        noiseOrigin: origin,
        width: newWidth,
        height: newHeight,
        rivers: translateRivers(prev.rivers, shift),
      }));
    } catch (e) {
      if (change !== gridChangeRef.current) return;
      reportError(e, "expand", () => void growGrid(margins));
    }
  };

  // Growing asks where the new hexagons go, and shrinking where they leave;
  // a shrink keeps what it hides.
  const [growRequest, setGrowRequest] = useState<{ mode: "grow" | "shrink"; axis: "width" | "height"; amount: number } | null>(null);
  const handleWidthChange = (v: number) => {
    if (v !== width) setGrowRequest({ mode: v > width ? "grow" : "shrink", axis: "width", amount: Math.abs(v - width) });
  };
  const handleHeightChange = (v: number) => {
    if (v !== height) setGrowRequest({ mode: v > height ? "grow" : "shrink", axis: "height", amount: Math.abs(v - height) });
  };

  // The seed is a parameter because "Gerar" may roll one in the same call.
  const buildGenerateRequest = (
    effectiveSeed: number = seed ?? 0,
  ): { project: ProjectJSON; selection?: AxialCoord[] } => ({
    project: {
      width,
      height,
      orientation,
      seed: effectiveSeed,
      params: {
        allowedBiomes,
        ...environment,
        spatialVariation,
        paintedInfluence,
        frameWidth: frame?.width ?? width,
        frameHeight: frame?.height ?? height,
        noiseOriginQ: noiseOrigin.q,
        noiseOriginR: noiseOrigin.r,
      },
      cells,
    },
    selection: hasSelection ? selectionToCoords(selection) : undefined,
  });

  const handleSaveProject = () => {
    downloadProjectJSON({ ...buildGenerateRequest().project, rivers });
  };

  const fileInputRef = useRef<HTMLInputElement>(null);
  const handleOpenProjectClick = () => fileInputRef.current?.click();

  // Opening goes into the undo history, so Ctrl+Z returns to the previous map.
  const handleProjectFileChosen = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow re-selecting the same file later
    if (!file) return;

    setError(null);
    try {
      const project = await readProjectFile(file);
      gridChangeRef.current++;
      setOrientation(project.orientation);
      setSeed(project.seed);
      setRandomSeed(false);
      setAllowedBiomes(project.params.allowedBiomes);
      setEnvironment({
        temperature: project.params.temperature,
        humidityLevel: project.params.humidityLevel,
        riverAmount: project.params.riverAmount,
      });
      setPaintedInfluence(project.params.paintedInfluence);
      setSpatialVariation(project.params.spatialVariation);
      const { frameWidth, frameHeight, noiseOriginQ = 0, noiseOriginR = 0 } = project.params;
      setGridState({
        cells: project.cells,
        hidden: [],
        noiseOrigin: { q: noiseOriginQ, r: noiseOriginR },
        width: project.width,
        height: project.height,
        rivers: project.rivers ?? [],
        mapSeed: project.seed,
      });
      setSelection(new Set());
      // The map opens as saved: these state changes must not regenerate it.
      const generated = project.cells.some((c) => c.biome !== Biome.None);
      if (generated) skipNextRun();
      setHasGenerated(generated);
      // A file from before the frame was generated on its own grid; without
      // a frame, growing would stretch the map-wide trends over the new size.
      const savedFrame = frameWidth && frameHeight ? { width: frameWidth, height: frameHeight } : null;
      setFrame(savedFrame ?? (generated ? { width: project.width, height: project.height } : null));
    } catch (err) {
      reportError(err, "open");
    }
  };

  const illustratedExport = { cells: noiseCells, orientation, worldSeed: mapSeed, rivers: noiseRivers, grid, emptyBackground: !hasGenerated };
  const exportIllustrated = illustratedStyle;
  const handleExportSVG = () => {
    if (exportIllustrated) {
      downloadBlob(renderIllustratedSVG(illustratedExport), "mapa-hexagonal.svg", "image/svg+xml");
    } else {
      downloadMapSVG({ cells: noiseCells, orientation, rivers: noiseRivers });
    }
  };
  const handleExportPNG = () => {
    const png = exportIllustrated
      ? renderIllustratedPNG(illustratedExport).then((blob) => downloadBlob(blob, "mapa-hexagonal.png", "image/png"))
      : downloadMapPNG({ cells: noiseCells, orientation, rivers: noiseRivers });
    png.catch((err) => {
      reportError(err, "export", handleExportPNG);
    });
  };

  // A <details> does not close by itself on an outside click.
  const exportMenuRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const closeOutside = (e: PointerEvent) => {
      const menu = exportMenuRef.current;
      if (menu?.open && !menu.contains(e.target as Node)) menu.open = false;
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, []);
  const runToolExport = (run: () => void | Promise<void>) => {
    if (exportMenuRef.current) exportMenuRef.current.open = false;
    // Their errors are written for the user; retrying would fail again.
    Promise.resolve()
      .then(run)
      .catch((err) => reportError(err, "export"));
  };
  const handleExportGLB = () =>
    runToolExport(() =>
      downloadMapGLB({
        cells,
        orientation,
        hexSpacingMeters: KM_PER_HEX * 1000,
        reliefMeters: viewReliefMeters(elevationExaggeration, KM_PER_HEX * 1000),
      }),
    );
  const [vttImportBase, setVttImportBase] = useState<string | null>(null);
  const handleExportVtt = () => {
    const base = `mapa-${hasGenerated ? mapSeed : "hexagonal"}`;
    runToolExport(async () => {
      await downloadVttPackage(
        noiseCells,
        orientation,
        KM_PER_HEX,
        base,
        noiseRivers,
        exportIllustrated ? (layout) => renderIllustratedVttPNG(illustratedExport, layout) : undefined,
      );
      setVttImportBase(base);
    });
  };

  const [stroking, setStroking] = useState(false);
  const generateClickedRef = useRef(false);

  // onSuccess sets cells, one of the hook's deps; the hook skips that run.
  const { pending, runNow, skipNextRun } = useDebouncedGeneration({
    buildRequest: () => buildGenerateRequest(),
    deps: [
      cells,
      allowedBiomes,
      environment,
      paintedInfluence,
      spatialVariation,
    ],
    enabled: hasGenerated,
    hold: stroking,
    onSuccess: (project) => {
      // An automatic regeneration completes the edit that caused it, so one
      // Ctrl+Z undoes both; only "Gerar" is an edit of its own.
      const push = generateClickedRef.current;
      generateClickedRef.current = false;
      (push ? setGridState : replaceGridState)((prev) => ({
        ...withCells(prev, (c) => keepUnchangedCells(c, project.cells)),
        mapSeed: project.seed,
        // Replaced whole: a river can enter the selection from outside it.
        rivers: project.rivers ?? [],
      }));
      setStrokePending(false);
      setHasGenerated(true);
      // The user's selection stays, so the same area can be regenerated
      // again until it comes out right.
      setSelection((prev) => (prev === growSelectionRef.current ? new Set() : prev));
      setError(null);
    },
    // runNow comes from this very call, so the retry goes through a ref.
    onError: (e) => {
      setStrokePending(false);
      reportError(e, "generate", () => runNowRef.current?.());
    },
  });
  runNowRef.current = runNow;

  // Every entry is a map as it was shown, rivers included: regenerating it
  // would roll it again with the current seed.
  const handleUndo = () => {
    if (!canUndo) return;
    skipNextRun();
    setStrokePending(false);
    undoCells();
  };

  const regionCount = useMemo(
    () => new Set(cells.map((c) => c.regionId).filter((id) => id != null)).size,
    [cells],
  );

  const [slowGeneration, setSlowGeneration] = useState(false);
  useEffect(() => {
    if (!pending) {
      setSlowGeneration(false);
      return;
    }
    const timer = window.setTimeout(() => setSlowGeneration(true), 5000);
    return () => window.clearTimeout(timer);
  }, [pending]);

  const processingArea = !pending ? undefined : hasSelection ? selection : "all";

  const handleGenerateClick = () => {
    const effectiveSeed = randomSeed || seed === null ? randomSeedValue() : seed;
    if (randomSeed || seed === null) setSeed(effectiveSeed);
    if (frame === null) setFrame({ width, height });
    generateClickedRef.current = true;
    // setSeed has not landed yet.
    runNow(() => buildGenerateRequest(effectiveSeed));
  };

  // While a stroke waits for its regeneration, the illustrated map keeps its
  // last drawing and HexGrid shows the painted cells flat: rebuilding the
  // scene for the stroke and again for the response doubled the wait.
  const [strokePending, setStrokePending] = useState(false);
  const drawnCellsRef = useRef(cells);
  if (!strokePending) drawnCellsRef.current = cells;
  const drawnCells = drawnCellsRef.current;
  const noiseDrawnCells = useMemo(() => translateCells(drawnCells, noiseOrigin), [drawnCells, noiseOrigin]);

  // Stable callbacks: HexGrid is memoized.
  const paintCell = useCallback(
    (cell: CellJSON, patch: Pick<CellJSON, "biome" | "preserved" | "origin">) => {
      const key = coordKey(cell);
      if (hasGenerated) setStrokePending(true);
      setCells((prev) => prev.map((c) => (coordKey(c) === key ? { ...c, ...patch } : c)));
    },
    [setCells, hasGenerated],
  );
  const handleCellClick = useCallback(
    (cell: CellJSON) => paintCell(cell, { biome: paintBiome, preserved: true, origin: CellOrigin.Manual }),
    [paintCell, paintBiome],
  );
  const handleCellRightClick = useCallback(
    (cell: CellJSON) => paintCell(cell, { biome: Biome.None, preserved: false, origin: CellOrigin.Erased }),
    [paintCell],
  );

  const setPreservedForSelection = (preserved: boolean) => {
    setCells((prev) =>
      prev.map((c) =>
        selection.has(coordKey(c)) && c.biome !== Biome.None ? { ...c, preserved } : c,
      ),
    );
  };

  // HexGrid finds clicks from its on-screen box, so zoom and pan do not
  // affect painting.
  const paneRef = useRef<HTMLDivElement>(null);
  const { view: mapViewport, fit: fitMap, panCursor, onMouseDownCapture: onPanStart } = useMapView(
    paneRef,
    () => {
      const svg = paneRef.current?.querySelector<SVGSVGElement>(".map-stack .hex-map-surface");
      return svg ? { width: svg.width.baseVal.value, height: svg.height.baseVal.value } : null;
    },
    mapView === "2d",
    cells,
  );
  // The 3D view scrolls the pane; the 2D map is placed from its corner.
  useEffect(() => {
    if (mapView === "2d") paneRef.current?.scrollTo(0, 0);
  }, [mapView]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "z" || !(e.ctrlKey || e.metaKey) || e.shiftKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      e.preventDefault();
      handleUndo();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  });

  return (
    <div className="app-shell">
      <aside className="sidebar" data-collapsed={!sidebarOpen}>
        <div className="sidebar-inner">
          <div>
            <div className="app-title-row">
              <h1 className="app-title">Hexmap</h1>
              <button
                type="button"
                className="icon-btn"
                onClick={toggleColorScheme}
                title={colorScheme === "dark" ? "Modo claro" : "Modo escuro"}
                aria-label={colorScheme === "dark" ? "Mudar para o modo claro" : "Mudar para o modo escuro"}
              >
                {colorScheme === "dark" ? <MoonIcon /> : <SunIcon />}
              </button>
            </div>
            <p className="app-subtitle">Desenhe a base, gere o restante</p>
          </div>

          <div className="project-io-row">
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              style={{ display: "none" }}
              onChange={(e) => void handleProjectFileChosen(e)}
            />
            <button
              type="button"
              className="icon-btn"
              onClick={handleSaveProject}
              title="Salvar projeto"
              aria-label="Salvar projeto"
            >
              <SaveIcon />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={handleOpenProjectClick}
              title="Abrir projeto"
              aria-label="Abrir projeto"
            >
              <OpenFolderIcon />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={handleExportSVG}
              title="Exportar como SVG"
              aria-label="Exportar como SVG"
              disabled={cells.length === 0}
            >
              <ExportIcon label="SVG" />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={handleExportPNG}
              title="Exportar como PNG"
              aria-label="Exportar como PNG"
              disabled={cells.length === 0}
            >
              <ExportIcon label="PNG" />
            </button>
            <details
              className="export-menu"
              ref={exportMenuRef}
              onKeyDown={(e) => {
                if (e.key !== "Escape" || !e.currentTarget.open) return;
                e.currentTarget.open = false;
                e.currentTarget.querySelector("summary")?.focus();
              }}
            >
              <summary
                className="icon-btn"
                title="Exportar para outros programas"
                aria-label="Exportar para outros programas"
                aria-disabled={cells.length === 0}
                onClick={(e) => cells.length === 0 && e.preventDefault()}
              >
                <ExportToolsIcon />
              </summary>
              {/* Plain buttons, not role="menu": that role promises arrow-key
              navigation this disclosure does not have. */}
              <div className="export-menu-list">
                <button type="button" onClick={handleExportGLB}>
                  Modelo 3D (.glb)
                  <small>Visualizadores glTF, como three.js e Babylon.js</small>
                </button>
                <button type="button" onClick={handleExportVtt}>
                  Pacote para mesas virtuais (.zip)
                  <small>Foundry VTT; imagem para Owlbear e Roll20; Fantasy Grounds (experimental)</small>
                </button>
              </div>
            </details>
          </div>

          <button
            className="btn btn-primary"
            onClick={handleGenerateClick}
          >
            {!hasGenerated
              ? "Gerar"
              : hasSelection
                ? "Regenerar seleção agora"
                : "Regenerar tudo agora"}
            {pending && <span className="pending-badge">Atualizando…</span>}
          </button>
          {pending && slowGeneration && (
            <p className="generation-wait" role="status">
              A geração está demorando. No primeiro acesso, o servidor pode levar cerca de um minuto para iniciar.
            </p>
          )}

          <Tabs
            tabs={[
              { value: "grid", label: "Grade" },
              { value: "environment", label: "Ambiente" },
            ]}
            active={activeTab}
            onChange={setActiveTab}
          >
            {activeTab === "grid" && (
              <>
                <GridSetupPanel
                  width={width}
                  height={height}
                  orientation={orientation}
                  seed={seed}
                  randomSeed={randomSeed}
                  onWidthChange={handleWidthChange}
                  onHeightChange={handleHeightChange}
                  onOrientationChange={handleOrientationChange}
                  onSeedChange={setSeed}
                  onRandomSeedChange={setRandomSeed}
                />

                <div className="panel">
                  <h2 className="panel-title">
                    <span className="label-with-hint">
                      Ferramenta
                      <InfoHint text="Pintar: clique esquerdo pinta a célula com o bioma escolhido e a preserva (contorno âmbar), clique direito apaga. Selecionar: clique/arraste esquerdo marca células para a próxima geração (contorno tracejado azul), clique direito desmarca — a seleção é temporária e some depois de gerar." />
                    </span>
                  </h2>
                  <ToolPicker selected={tool} onChange={setTool} />

                  {tool === "select" && hasSelection && (
                    <div
                      style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 10 }}
                    >
                      <button type="button" className="btn" onClick={() => setSelection(new Set())}>
                        Limpar seleção ({selection.size})
                      </button>
                      <button
                        type="button"
                        className="btn"
                        onClick={() => setPreservedForSelection(true)}
                      >
                        Preservar seleção
                      </button>
                      <button
                        type="button"
                        className="btn"
                        onClick={() => setPreservedForSelection(false)}
                      >
                        Remover preservação da seleção
                      </button>
                    </div>
                  )}

                  {tool === "paint" && (
                    <div className="field" style={{ marginTop: 14 }}>
                      <div className="field-label">
                        <span>Bioma</span>
                        <span className="value">{BIOME_LABELS[paintBiome]}</span>
                      </div>
                      <BiomePicker selected={paintBiome} onChange={setPaintBiome} />
                    </div>
                  )}

                  {hasFixedBorder && (
                    <div style={{ marginTop: 12 }}>
                      <ProfileDial
                        label="Integração"
                        hint="Como as células pintadas e a borda de uma área regenerada se emendam ao resto. Em 0, corte seco: o bioma pintado fica isolado e a borda da área aparece. Aumentando, a transição fica mais larga e o terreno novo continua o que já existe em volta."
                        value={paintedInfluence}
                        categories={["Corte", "Suave", "Gradual"]}
                        offOnlyAtZero
                        onChange={setPaintedInfluence}
                      />
                    </div>
                  )}
                </div>
              </>
            )}

            {activeTab === "environment" && (
              <>
                <div className="panel">
                  <h2 className="panel-title">
                    <span>Relevo</span>
                    <ResetButton
                      title="Restaurar os valores iniciais do relevo"
                      onClick={() => setSpatialVariation(DEFAULT_SPATIAL_VARIATION)}
                    />
                  </h2>
                  <RegionSizeDial
                    spatialVariation={spatialVariation}
                    onChange={setSpatialVariation}
                    regionCount={hasGenerated ? regionCount : null}
                  />
                </div>
                <div className="panel">
                  <h2 className="panel-title">
                    <span>Clima</span>
                    <ResetButton
                      title="Restaurar os valores iniciais de temperatura, umidade e biomas permitidos"
                      onClick={() => {
                        const d = defaultEnvironmentSettings();
                        setEnvironment((e) => ({ ...e, temperature: d.temperature, humidityLevel: d.humidityLevel }));
                        setAllowedBiomes([]);
                      }}
                    />
                  </h2>
                  <ClimatePanel settings={environment} onChange={setEnvironment} />
                  <AllowedBiomesPicker
                    allowed={allowedBiomes}
                    onChange={setAllowedBiomes}
                  />
                </div>
                <div className="panel">
                  <h2 className="panel-title">
                    <span>Rios</span>
                    <ResetButton
                      title="Restaurar os valores iniciais dos rios"
                      onClick={() =>
                        setEnvironment((e) => ({
                          ...defaultEnvironmentSettings(),
                          temperature: e.temperature,
                          humidityLevel: e.humidityLevel,
                        }))
                      }
                    />
                  </h2>
                  <RiversPanel
                    settings={environment}
                    onChange={setEnvironment}
                    riverCount={hasGenerated ? rivers.length : null}
                  />
                </div>
              </>
            )}

          </Tabs>

        </div>
      </aside>

      <div
        className="map-pane"
        ref={paneRef}
        data-view={mapView}
        data-pan={panCursor ?? undefined}
        onMouseDownCapture={onPanStart}
      >
        {error && (
          <ErrorToast
            error={error}
            onDismiss={() => setError(null)}
            onRetry={
              retryRef.current
                ? () => {
                    // Clear first, so a repeated failure reads as new.
                    setError(null);
                    retryRef.current?.();
                  }
                : undefined
            }
          />
        )}

        <button
          type="button"
          className="menu-toggle"
          onClick={() => setSidebarOpen((v) => !v)}
          aria-label={sidebarOpen ? "Ocultar painel" : "Mostrar painel"}
          aria-pressed={sidebarOpen}
        >
          <MenuIcon />
        </button>

        <button
          type="button"
          className="menu-toggle undo-toggle"
          onClick={handleUndo}
          disabled={!canUndo}
          aria-label="Desfazer (Ctrl+Z)"
          title="Desfazer (Ctrl+Z)"
        >
          <UndoIcon />
        </button>

        {mapView === "2d" && (
          <button
            type="button"
            className="menu-toggle fit-toggle"
            onClick={fitMap}
            aria-label="Enquadrar o mapa"
            title="Enquadrar o mapa (roda do mouse: zoom; botão do meio, Espaço + arrastar ou arrastar o fundo: mover)"
          >
            <FitIcon />
          </button>
        )}

        <div className="map-view-switch" role="tablist" aria-label="Visualização do mapa">
          {(
            [
              ["flat", "Normal"],
              ["illustrated", "Ilustrado"],
              ["3d", "3D"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={view === id}
              className="tab-button"
              onClick={() => setView(id)}
            >
              {label}
            </button>
          ))}
        </div>

        {illustratedStyle && (
          <GridSettings enabled={gridOn} onEnabledChange={setGridOn} style={gridStyle} onStyleChange={setGridStyle} />
        )}

        {/* Kept mounted under the other views, so coming back to 2D does not
        redraw it. Zoom, not a scale transform: zoom lays out and paints the
        map at the size shown; under a scale transform a 160 x 160 flat map
        was painted at full size and crashed the tab. */}
        <div
          className="map-pan"
          style={{
            transform: `translate(${mapViewport.x}px, ${mapViewport.y}px)`,
            display: mapView === "2d" ? undefined : "none",
          }}
        >
          <div className="map-stack" style={{ zoom: mapViewport.zoom }}>
            <IllustratedMapCanvas
              cells={hasGenerated ? noiseDrawnCells : cells}
              rivers={noiseRivers}
              orientation={orientation}
              worldSeed={mapSeed}
              active={mapView === "2d" && illustratedStyle}
              emptyBackground={!hasGenerated}
              onDrawn={hasGenerated ? undefined : setIllustratedCells}
              zoom={mapViewport.zoom}
            />
            <HexGrid
              cells={cells}
              drawnCells={hasGenerated ? drawnCells : illustratedCells}
              onStrokeChange={setStroking}
              orientation={orientation}
              onCellClick={handleCellClick}
              onCellRightClick={handleCellRightClick}
              mode={tool}
              selection={selection}
              onSelectionChange={setSelection}
              processingArea={processingArea}
              rivers={rivers}
              noiseOrigin={noiseOrigin}
              visualStyle={illustratedStyle ? "illustrated" : "flat"}
              grid={grid ?? (illustratedStyle && !hasGenerated && !hasPainted ? EMPTY_MAP_GRID : null)}
              zoom={mapViewport.zoom}
            />
          </div>
        </div>
        {mapView === "3d" && (
          <HexGrid3D
            cells={cells}
            orientation={orientation}
            exaggeration={elevationExaggeration}
            pending={pending}
          />
        )}

        {mapView === "3d" && (
          <div className="map-3d-controls">
            <div className="field" style={{ marginBottom: 0 }}>
              <div className="field-label">
                <span className="label-with-hint">
                  Exagero de altura
                  <InfoHint text="Apenas visual: multiplica a altitude de cada célula para desenhar a coluna na vista 3D. Em 0, todas as células ficam na mesma altura (um mapa plano em perspectiva isométrica). Não altera o terreno gerado nem o projeto salvo." />
                </span>
                <span className="value">{elevationExaggeration.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={elevationExaggeration}
                onChange={(e) => setElevationExaggeration(Number(e.target.value))}
              />
            </div>
          </div>
        )}

        {growRequest && (
          <GrowGridDialog
            {...growRequest}
            width={width}
            height={height}
            orientation={orientation}
            onCancel={() => setGrowRequest(null)}
            onConfirm={(margins) => {
              const { mode } = growRequest;
              setGrowRequest(null);
              if (mode === "shrink") shrinkGrid(margins);
              else void growGrid(margins);
            }}
          />
        )}
        {vttImportBase && <VttImportDialog base={vttImportBase} onClose={() => setVttImportBase(null)} />}

        <details className="map-legend" open>
          <summary>Legenda</summary>
          <BiomeLegend />
        </details>
      </div>
    </div>
  );
}
