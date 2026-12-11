// The illustrated map's hexagonal grid: a switch and a gear whose popover sets
// how the lines look.
import type { CSSProperties } from "react";
import { GRID_KINDS, type GridStyle } from "../rendering/hexGrid";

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

/** The line as the map draws it, same dash rules as drawHexGrid. */
function Preview({ style }: { style: GridStyle }) {
  const dash = style.kind === "dashed" ? [4, 3] : style.kind === "dotted" ? [0, 2.5] : [];
  return (
    <svg className="grid-preview" viewBox="0 0 200 22" aria-hidden>
      <line
        x1={10}
        y1={11}
        x2={190}
        y2={11}
        stroke={style.color}
        strokeOpacity={style.opacity}
        strokeWidth={style.width * 1.5}
        strokeDasharray={dash.map((d) => d * style.width * 1.5).join(" ") || undefined}
        strokeLinecap={style.kind === "dotted" ? "round" : "butt"}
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
