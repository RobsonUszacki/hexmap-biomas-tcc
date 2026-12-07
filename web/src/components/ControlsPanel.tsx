import type { ReactNode } from "react";
import { Biome, BIOME_LABELS, FIXED_BIOMES, Orientation } from "../domain/hexmap";
import { HexSwatch } from "./HexSwatch";
import { InfoHint } from "./InfoHint";
import {
  KM_PER_HEX,
  dialCategory,
  type EnvironmentSettings,
} from "../domain/settings";

interface TabsProps<T extends string> {
  tabs: { value: T; label: string }[];
  active: T;
  onChange: (value: T) => void;
  children: ReactNode;
}

export function Tabs<T extends string>({ tabs, active, onChange, children }: TabsProps<T>) {
  return (
    <div className="tabs">
      <div className="tab-list" role="tablist">
        {tabs.map((tab) => (
          <button
            key={tab.value}
            type="button"
            role="tab"
            aria-selected={active === tab.value}
            className="tab-button"
            onClick={() => onChange(tab.value)}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <div className="tab-panel" role="tabpanel">
        {children}
      </div>
    </div>
  );
}

export function ResetButton({ onClick, title }: { onClick: () => void; title: string }) {
  return (
    <button type="button" className="reset-btn" onClick={onClick} title={title}>
      Restaurar valores iniciais
    </button>
  );
}

export const MIN_GRID_SIZE = 2;
export const MAX_GRID_SIZE = 150;

/** Applied on Enter or on leaving the field: applying each keystroke would
 * resize the grid to 1 and 12 on the way to 120, hiding cells. */
function DimensionInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className="field">
      <div className="field-label">
        <span>{label}</span>
        <span className="value">{value * KM_PER_HEX} km</span>
      </div>
      <input
        // Remounted when the value changes elsewhere (opening a project).
        key={value}
        type="number"
        min={MIN_GRID_SIZE}
        max={MAX_GRID_SIZE}
        defaultValue={value}
        aria-label={`${label} em hexágonos`}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        onBlur={(e) => {
          const typed = Math.round(Number(e.target.value));
          const next = e.target.value === "" || Number.isNaN(typed)
            ? value
            : Math.min(MAX_GRID_SIZE, Math.max(MIN_GRID_SIZE, typed));
          // The current value until the parent takes the new one (a remount):
          // growing waits for the dialog, which can be cancelled.
          e.target.value = String(value);
          if (next !== value) onChange(next);
        }}
      />
    </div>
  );
}

interface GridSetupProps {
  width: number;
  height: number;
  orientation: Orientation;
  seed: number | null;
  randomSeed: boolean;
  onWidthChange: (v: number) => void;
  onHeightChange: (v: number) => void;
  onOrientationChange: (v: Orientation) => void;
  onSeedChange: (v: number | null) => void;
  onRandomSeedChange: (v: boolean) => void;
}

export function GridSetupPanel({
  width,
  height,
  orientation,
  seed,
  randomSeed,
  onWidthChange,
  onHeightChange,
  onOrientationChange,
  onSeedChange,
  onRandomSeedChange,
}: GridSetupProps) {
  return (
    <div className="panel">
      <h2 className="panel-title">Grade</h2>

      <DimensionInput label="Largura" value={width} onChange={onWidthChange} />
      <DimensionInput label="Altura" value={height} onChange={onHeightChange} />

      <div className="field">
        <div className="field-label">
          <span className="label-with-hint">
            Orientação
            <InfoHint text="Trocar a orientação recria a grade vazia, porque muda a vizinhança de todas as células. O mapa só volta a ser gerado pelo botão principal." />
          </span>
        </div>
        <select
          value={orientation}
          onChange={(e) => onOrientationChange(Number(e.target.value) as Orientation)}
        >
          <option value={Orientation.PointyTop}>Ponta para cima</option>
          <option value={Orientation.FlatTop}>Topo plano</option>
        </select>
      </div>

      <div className="field">
        <div className="field-label">
          <span className="label-with-hint">
            Semente
            <InfoHint text="A mesma semente com os mesmos controles gera o mesmo mapa. Trocar a semente não regenera sozinho: ela vale na próxima geração, pelo botão principal ou por outra alteração. Com Aleatória, cada geração pelo botão sorteia uma nova." />
          </span>
        </div>
        <div className="seed-row">
          <input
            type="number"
            value={seed ?? ""}
            placeholder="Aleatória"
            disabled={randomSeed}
            onChange={(e) => onSeedChange(e.target.value === "" ? null : Number(e.target.value))}
          />
          <label className="seed-random-toggle">
            <input
              type="checkbox"
              checked={randomSeed}
              onChange={(e) => onRandomSeedChange(e.target.checked)}
            />
            Aleatória
          </label>
        </div>
      </div>
    </div>
  );
}

interface BiomePickerProps {
  selected: Biome;
  onChange: (biome: Biome) => void;
}

export function BiomePicker({ selected, onChange }: BiomePickerProps) {
  return (
    <div className="biome-picker" role="radiogroup" aria-label="Bioma para pintar">
      {FIXED_BIOMES.map((b) => (
        <button
          key={b}
          type="button"
          role="radio"
          aria-checked={selected === b}
          title={BIOME_LABELS[b]}
          className="biome-swatch"
          onClick={() => onChange(b)}
        >
          <HexSwatch biome={b} selected={selected === b} />
        </button>
      ))}
    </div>
  );
}

export function BiomeLegend() {
  return (
    <ul className="biome-legend">
      {FIXED_BIOMES.map((b) => (
        <li key={b} className="biome-legend-row">
          <HexSwatch biome={b} size={16} />
          <span>{BIOME_LABELS[b]}</span>
        </li>
      ))}
    </ul>
  );
}

interface ToolPickerProps {
  selected: "paint" | "select";
  onChange: (tool: "paint" | "select") => void;
}

function BrushIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden>
      <path
        d="M14 4l6 6-8 8H6v-6l8-8Z"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinejoin="round"
        fill="none"
      />
      <path d="M12 6l6 6" stroke="currentColor" strokeWidth={2} fill="none" />
      <path d="M4 20h6" stroke="currentColor" strokeWidth={2} strokeLinecap="round" fill="none" />
    </svg>
  );
}

function MarqueeIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden>
      <rect
        x="3.5"
        y="3.5"
        width="17"
        height="17"
        rx="2"
        stroke="currentColor"
        strokeWidth={2}
        strokeDasharray="4 3"
        fill="none"
      />
    </svg>
  );
}

const TOOL_OPTIONS: {
  value: "paint" | "select";
  label: string;
  Icon: () => ReactNode;
}[] = [
  { value: "paint", label: "Pintar", Icon: BrushIcon },
  { value: "select", label: "Selecionar", Icon: MarqueeIcon },
];

export function ToolPicker({ selected, onChange }: ToolPickerProps) {
  return (
    <div className="tool-picker" role="radiogroup" aria-label="Ferramenta do mapa">
      {TOOL_OPTIONS.map(({ value, label, Icon }) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={selected === value}
          className={`btn tool-btn${selected === value ? " tool-btn-active" : ""}`}
          onClick={() => onChange(value)}
        >
          <Icon />
          {label}
        </button>
      ))}
    </div>
  );
}

/** `readout` replaces the category with what the dial produced on the map. */
export function ProfileDial({
  label,
  hint,
  value,
  categories,
  offOnlyAtZero,
  readout,
  onChange,
}: {
  label: string;
  hint: string;
  value: number;
  categories: [string, string, string];
  offOnlyAtZero?: boolean;
  readout?: string;
  onChange: (value: number) => void;
}) {
  const active = dialCategory(value, offOnlyAtZero);

  return (
    <div className="field">
      <div className="field-label">
        <span className="label-with-hint">
          {label}
          <InfoHint text={hint} />
        </span>
        <span className="value">{readout ?? categories[active]}</span>
      </div>
      <input
        type="range"
        min={0}
        max={1}
        step={0.05}
        value={value}
        aria-label={label}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <div className="dial-scale" aria-hidden>
        {categories.map((name, i) => (
          <span key={name} className={i === active ? "dial-scale-active" : undefined}>
            {name}
          </span>
        ))}
      </div>
    </div>
  );
}

interface EnvironmentPanelProps {
  settings: EnvironmentSettings;
  onChange: (settings: EnvironmentSettings) => void;
}

export function ClimatePanel({ settings, onChange }: EnvironmentPanelProps) {
  const set = <K extends keyof EnvironmentSettings>(key: K, value: EnvironmentSettings[K]) =>
    onChange({ ...settings, [key]: value });

  return (
    <>
      <ProfileDial
        label="Nível de temperatura"
        hint="Esfria ou esquenta o mapa inteiro; o relevo continua o mesmo. Frio: tundra, taiga e picos nevados. Temperado: floresta e planície nas terras baixas, com tundra e picos nevados nas terras altas. Quente: floresta, planície e montanhas sem neve, com um pouco de pântano, selva e deserto."
        value={settings.temperature}
        categories={["Frio", "Temperado", "Quente"]}
        onChange={(v) => set("temperature", v)}
      />
      <ProfileDial
        label="Nível de umidade"
        hint="Deixa o mapa inteiro mais seco ou mais úmido. Seco: mais planície, ou tundra onde é frio. Úmido: mais floresta, ou taiga onde é frio. Deserto, selva e pântano só aparecem com a temperatura alta, e mesmo assim em pouca quantidade."
        value={settings.humidityLevel}
        categories={["Seco", "Médio", "Úmido"]}
        onChange={(v) => set("humidityLevel", v)}
      />
    </>
  );
}

export function RiversPanel({
  settings,
  onChange,
  riverCount,
}: EnvironmentPanelProps & {
  riverCount: number | null;
}) {
  return (
    <ProfileDial
      label="Quantidade de rios"
      hint="Um rio nasce onde o escoamento de muitas células se reúne, desce sempre para o vizinho mais baixo, se junta a outros quando se encontram e termina na água ou na borda do mapa. Em 0, nenhum rio. Aumentando, basta uma área menor para um rio nascer, e surgem mais rios; quantos aparecem depende do relevo de cada mapa. Não muda nenhum bioma."
      value={settings.riverAmount}
      categories={["Nenhum", "Alguns", "Muitos"]}
      offOnlyAtZero
      readout={riverCount === null ? undefined : `${riverCount} ${riverCount === 1 ? "rio" : "rios"}`}
      onChange={(v) => onChange({ ...settings, riverAmount: v })}
    />
  );
}

export function RegionSizeDial({
  spatialVariation,
  onChange,
  regionCount,
}: {
  spatialVariation: number;
  onChange: (spatialVariation: number) => void;
  regionCount: number | null;
}) {
  return (
    <ProfileDial
      label="Tamanho das regiões"
      hint="O tamanho das regiões de bioma. À esquerda, muitas regiões pequenas e recortadas; à direita, poucas regiões grandes e contínuas."
      value={1 - spatialVariation}
      categories={["Pequenas", "Médias", "Grandes"]}
      readout={regionCount === null ? undefined : `${regionCount} regiões`}
      onChange={(v) => onChange(Math.round((1 - v) * 100) / 100)}
    />
  );
}

/** All on is sent as an empty list. Removing a biome changes only its cells
 * (procgen.replaceRemovedBiomes). */
export function AllowedBiomesPicker({
  allowed,
  onChange,
}: {
  allowed: Biome[];
  onChange: (allowed: Biome[]) => void;
}) {
  return (
    <div className="field">
      <div className="field-label">
        <span className="label-with-hint">
          Biomas permitidos
          <InfoHint text="Clique para tirar ou devolver um bioma. Os biomas do resto do mapa não mudam: onde haveria um bioma desligado, os biomas ligados em volta ocupam o lugar, mesmo que fiquem lado a lado biomas que a geração normalmente separaria. Não restringe a pintura." />
        </span>
      </div>
      <div className="biome-picker">
        {FIXED_BIOMES.map((b) => {
          const active = allowed.length === 0 || allowed.includes(b);
          return (
            <button
              key={b}
              type="button"
              title={BIOME_LABELS[b]}
              aria-pressed={active}
              className="biome-swatch"
              style={{ opacity: active ? 1 : 0.4 }}
              onClick={() => {
                const current = allowed.length === 0 ? FIXED_BIOMES : allowed;
                const next = current.includes(b) ? current.filter((x) => x !== b) : [...current, b];
                onChange(next.length === FIXED_BIOMES.length ? [] : next);
              }}
            >
              <HexSwatch biome={b} selected={active} />
            </button>
          );
        })}
      </div>
    </div>
  );
}
