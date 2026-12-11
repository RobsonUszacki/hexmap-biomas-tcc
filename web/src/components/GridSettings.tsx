// The illustrated map's hexagonal grid: a check and a gear whose popover sets
// how the lines look.
import { GRID_KINDS, type GridStyle } from "../rendering/hexGrid";

interface GridSettingsProps {
  enabled: boolean;
  onEnabledChange: (enabled: boolean) => void;
  style: GridStyle;
  onStyleChange: (style: GridStyle) => void;
}

export function GridSettings({ enabled, onEnabledChange, style, onStyleChange }: GridSettingsProps) {
  const set = (patch: Partial<GridStyle>) => onStyleChange({ ...style, ...patch });
  return (
    <div className="map-style-toggle">
      <label>
        <input type="checkbox" checked={enabled} onChange={(e) => onEnabledChange(e.target.checked)} />
        Grade hexagonal
      </label>
      <button
        type="button"
        className="grid-gear"
        popoverTarget="grid-settings"
        aria-label="Configurar a grade"
        title="Configurar a grade"
      >
        ⚙
      </button>
      <div id="grid-settings" popover="auto" className="grid-settings-popover">
        <label>
          Espessura <output>{style.width.toFixed(1)}</output>
          <input
            type="range"
            min={0.5}
            max={4}
            step={0.5}
            value={style.width}
            onChange={(e) => set({ width: Number(e.target.value) })}
          />
        </label>
        <label>
          Traço
          <select value={style.kind} onChange={(e) => set({ kind: e.target.value as GridStyle["kind"] })}>
            {GRID_KINDS.map(([kind, label]) => (
              <option key={kind} value={kind}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Cor
          <input type="color" value={style.color} onChange={(e) => set({ color: e.target.value })} />
        </label>
        <label>
          Opacidade <output>{Math.round(style.opacity * 100)}%</output>
          <input
            type="range"
            min={0.1}
            max={1}
            step={0.05}
            value={style.opacity}
            onChange={(e) => set({ opacity: Number(e.target.value) })}
          />
        </label>
      </div>
    </div>
  );
}
