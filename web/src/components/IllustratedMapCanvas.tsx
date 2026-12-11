// A visual layer only: HexGrid, drawn invisibly on top, keeps all the
// interaction.
import { memo, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Biome, type CellJSON, type Orientation } from "../domain/hexmap";
import { buildIllustratedScene, resolveCanvasColors } from "../rendering/illustratedScene";
import { drawIllustratedMap } from "../rendering/drawIllustratedMap";
import { sceneRivers } from "../rendering/exportIllustrated";
import type { RiverJSON } from "../domain/rivers";
import { canvasScale } from "../rendering/drawingContext";
import { useColorScheme } from "../hooks/useColorScheme";

const REDRAW_DELAY_MS = 250;

interface IllustratedMapCanvasProps {
  cells: CellJSON[];
  /** In the cells' coordinates. */
  rivers: RiverJSON[];
  orientation: Orientation;
  worldSeed: number;
  /** False while hidden: rebuilds and redraws nothing, and shows its last
   * drawing again at no cost if the map did not change. */
  active: boolean;
  /** Nothing generated yet: the map's gray lies under the drawing. */
  emptyBackground: boolean;
  /** The cells the drawing shows, once it does. */
  onDrawn?: (cells: CellJSON[]) => void;
  /** The scale the map is shown at. */
  zoom: number;
}

export const IllustratedMapCanvas = memo(function IllustratedMapCanvas({
  cells,
  rivers,
  orientation,
  worldSeed,
  active,
  emptyBackground,
  onDrawn,
  zoom,
}: IllustratedMapCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const colorScheme = useColorScheme();

  // A paint drag changes `cells` once per hexagon: rebuilding the scene for
  // each would stall the drag. Together with the rivers, so a regenerated map
  // and its rivers appear in the same drawing.
  const latest = useMemo(() => ({ cells, rivers }), [cells, rivers]);
  const deferred = useDeferredValue(latest);

  const shown = useRef({ ...deferred, orientation, worldSeed });
  if (active) shown.current = { ...deferred, orientation, worldSeed };
  const input = shown.current;

  // Apart from drawing, so a theme change only redraws.
  const scene = useMemo(() => {
    const built = buildIllustratedScene(input.cells, input.orientation, input.worldSeed);
    const options = { cells: input.cells, orientation: input.orientation, worldSeed: input.worldSeed, rivers: input.rivers };
    // Its colour is the theme's, set at drawing.
    return { ...built, rivers: sceneRivers(options, built, "") };
  }, [input.cells, input.rivers, input.orientation, input.worldSeed]);

  // Drawn at the size it is shown, in powers of two so a wheel zoom rarely
  // redraws: a large map fit to the pane is zoomed far out, and at full size
  // each draw took seconds and could pass the browser's canvas limit.
  const wanted = canvasScale(2 ** Math.ceil(Math.log2(zoom)), scene.viewport.width, scene.viewport.height);
  // Redraws once the zoom settles, not at each power of two the wheel passes.
  const [settledScale, setSettledScale] = useState(wanted);
  useEffect(() => {
    if (wanted === settledScale) return;
    const timer = setTimeout(() => setSettledScale(wanted), REDRAW_DELAY_MS);
    return () => clearTimeout(timer);
  }, [wanted, settledScale]);

  const drawn = useRef<{ scene: typeof scene; colorScheme: typeof colorScheme; scale: number; emptyBackground: boolean } | null>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    const { viewport, clip } = scene;
    const last = drawn.current;
    // A new scene is drawn anyway: at the scale it is shown at now.
    const scale = last?.scene === scene ? settledScale : wanted;
    if (!active || (last?.scene === scene && last.colorScheme === colorScheme && last.scale === scale && last.emptyBackground === emptyBackground)) return;
    if (!canvas || viewport.width === 0 || viewport.height === 0 || !clip) return;
    drawn.current = { scene, colorScheme, scale, emptyBackground };
    if (scale !== settledScale) setSettledScale(scale);

    canvas.width = Math.ceil(viewport.width * scale);
    canvas.height = Math.ceil(viewport.height * scale);
    canvas.style.width = `${viewport.width}px`;
    canvas.style.height = `${viewport.height}px`;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, viewport.width, viewport.height);

    const colorByBiome = resolveCanvasColors();
    drawIllustratedMap(ctx, {
      ...scene,
      clip,
      colorByBiome,
      rivers: scene.rivers.map((r) => ({ ...r, color: colorByBiome.get(Biome.Water) ?? "#4a9eef" })),
      background: emptyBackground ? colorByBiome.get(Biome.None) : undefined,
    });
  }, [scene, colorScheme, active, settledScale, wanted, emptyBackground]);

  // After the drawing effect: HexGrid draws flat what the drawing lacks.
  useEffect(() => {
    if (active) onDrawn?.(input.cells);
  }, [active, scene, input.cells, onDrawn]);

  return (
    <canvas
      ref={canvasRef}
      className="illustrated-map-canvas"
      style={{ pointerEvents: "none", display: active ? undefined : "none" }}
    />
  );
});
