import { Biome, Orientation, BIOME_COLORS } from "../domain/hexmap";
import { cornersToPoints, hexCorners } from "../domain/layout";
import { BiomeIcon } from "./BiomeIcon";

interface HexSwatchProps {
  biome: Biome;
  size?: number;
  selected?: boolean;
}

/** Drawn like a map cell, so the picker reads as real cells. */
export function HexSwatch({ biome, size = 17, selected = false }: HexSwatchProps) {
  const pad = 4;
  const half = size + pad;
  const center = { x: half, y: half };
  const corners = hexCorners(center, size * 0.95, Orientation.PointyTop);
  const points = cornersToPoints(corners);
  const iconSize = size * 1.1;

  const ringCorners = hexCorners(center, size * 0.95 + pad, Orientation.PointyTop);
  const ringPoints = cornersToPoints(ringCorners);

  return (
    <svg width={half * 2} height={half * 2} viewBox={`0 0 ${half * 2} ${half * 2}`} aria-hidden>
      {selected && (
        <polygon points={ringPoints} fill="none" stroke="var(--accent)" strokeWidth={2} />
      )}
      <polygon
        points={points}
        fill={BIOME_COLORS[biome]}
        stroke="var(--map-grid-line)"
        strokeWidth={1}
      />
      {biome !== Biome.None && (
        <g transform={`translate(${center.x - iconSize / 2}, ${center.y - iconSize / 2})`}>
          <BiomeIcon biome={biome} size={iconSize} />
        </g>
      )}
    </svg>
  );
}
