// The illustrated map's hexagonal grid: a switch and a gear whose popover sets
// how the lines look.
import type { CSSProperties } from "react";
import { BIOME_COLORS, Biome, Orientation } from "../domain/hexmap";
import { HEX_SIZE, cornersToPoints, hexCorners } from "../domain/layout";
import { GRID_KINDS, hexEdges, type GridStyle } from "../rendering/hexGrid";

interface GridSettingsProps {
  enabled: boolean;
  onEnabledChange: (enabled: boolean) => void;
  style: GridStyle;
  onStyleChange: (style: GridStyle) => void;
}

interface SliderProps {
  label: string;
  value: number;
  shown: string;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
}

function Slider({ label, value, shown, min, max, step, onChange }: SliderProps) {
  return (
    <label className="grid-field">
      <span className="grid-field-head">
        {label}
        <output>{shown}</output>
      </span>
      <input
        type="range"
        className="grid-slider"
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ "--fill": `${((value - min) / (max - min)) * 100}%` } as CSSProperties}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  );
}

// A patch of hexagons at the map's own size (radius 24), so the preview shows
// the grid as it will look, not a sample of its line.
const PREVIEW_BIOMES = [
  Biome.Plain, Biome.Plain, Biome.Forest, Biome.Forest, Biome.Water,
  Biome.Plain, Biome.Forest, Biome.Forest, Biome.Water, Biome.Water,
  Biome.Desert, Biome.Plain, Biome.Mountain, Biome.Water, Biome.Water,
];
const PREVIEW_CELLS = PREVIEW_BIOMES.map((biome, i) => {
  const col = Math.floor(i / 3);
  const row = i % 3;
  const center = { x: HEX_SIZE * 1.5 * col, y: Math.sqrt(3) * HEX_SIZE * (row + (col % 2) / 2) };
  return { biome, corners: hexCorners(center, HEX_SIZE, Orientation.FlatTop) };
});
const PREVIEW_PATH = hexEdges(PREVIEW_CELLS.map((c) => c.corners))
  .map(([x1, y1, x2, y2]) => `M${x1.toFixed(1)} ${y1.toFixed(1)}L${x2.toFixed(1)} ${y2.toFixed(1)}`)
  .join("");

function Preview({ style }: { style: GridStyle }) {
  // The same dash rules as drawHexGrid.
  const dash = style.kind === "dashed" ? [4, 3] : style.kind === "dotted" ? [0, 2.5] : [];
  return (
    <svg className="grid-preview" viewBox="-28 -25 200 154" aria-hidden>
      {PREVIEW_CELLS.map(({ biome, corners }, i) => (
        <polygon key={i} points={cornersToPoints(corners)} fill={BIOME_COLORS[biome]} />
      ))}
      <path
        d={PREVIEW_PATH}
        fill="none"
        stroke={style.color}
        strokeOpacity={style.opacity}
        strokeWidth={style.width}
        strokeDasharray={dash.map((d) => d * style.width).join(" ") || undefined}
        strokeLinecap={style.kind === "dotted" ? "round" : "butt"}
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function GridSettings({ enabled, onEnabledChange, style, onStyleChange }: GridSettingsProps) {
  const set = (patch: Partial<GridStyle>) => onStyleChange({ ...style, ...patch });
  return (
    <div className="map-style-toggle">
      <label className="grid-switch">
        <input type="checkbox" role="switch" checked={enabled} onChange={(e) => onEnabledChange(e.target.checked)} />
        <span className="grid-switch-track" aria-hidden />
        Grade hexagonal
      </label>
      <button
        type="button"
        className="grid-gear"
        popoverTarget="grid-settings"
        aria-label="Configurar a grade"
        title="Configurar a grade"
      >
        <span aria-hidden>⚙</span>
      </button>
      <div id="grid-settings" popover="auto" className="grid-settings-popover">
        <h3>Aparência da grade</h3>
        <Preview style={style} />
        <Slider
          label="Espessura"
          value={style.width}
          shown={style.width.toFixed(1)}
          min={0.5}
          max={4}
          step={0.5}
          onChange={(width) => set({ width })}
        />
        <div className="grid-field">
          <span className="grid-field-head">Traço</span>
          <div className="grid-segments" role="radiogroup" aria-label="Traço">
            {GRID_KINDS.map(([kind, label]) => (
              <button
                key={kind}
                type="button"
                role="radio"
                aria-checked={style.kind === kind}
                onClick={() => set({ kind })}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <label className="grid-field grid-color">
          <span className="grid-field-head">
            Cor
            <output>{style.color.toUpperCase()}</output>
          </span>
          <input type="color" value={style.color} onChange={(e) => set({ color: e.target.value })} />
        </label>
        <Slider
          label="Opacidade"
          value={style.opacity}
          shown={`${Math.round(style.opacity * 100)}%`}
          min={0.1}
          max={1}
          step={0.05}
          onChange={(opacity) => set({ opacity })}
        />
      </div>
    </div>
  );
}
