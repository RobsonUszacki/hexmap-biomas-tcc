import { memo, useMemo } from "react";
import type { CellJSON, Orientation } from "../domain/hexmap";
import { Biome, coordKey, drawnElevation, BIOME_COLORS, FIXED_BIOMES, waterSheetElevation } from "../domain/hexmap";
import { axialToPixel, cornersToPoints, ELEVATION_UNIT, HEX_DRAW_SIZE, HEX_SIZE, hexCorners } from "../domain/layout";
import { BiomeIcon } from "./BiomeIcon";

/**
 * The flat layout is yawed (a view from a corner) and then squashed (the
 * tilt). Both act on the whole ground plane, so the hexagons keep tiling.
 */
const ISO_YAW_DEG = 45;

/** 0.62 rather than the classic 0.5, so top faces and icons stay readable. */
const ISO_SQUASH = 0.62;

/** So even a flat map shows walls. */
const BASE_SKIRT = HEX_SIZE * 0.9;

const SKIRT_ELEVATION_SHARE = 0.05;

const SIDE_SHADE_LEFT = 0.62;
const SIDE_SHADE_RIGHT = 0.42;

const ICON_SIZE = 18;
const iconId = (biome: Biome) => `hex-3d-icon-${biome}`;

interface HexGrid3DProps {
  cells: CellJSON[];
  orientation: Orientation;
  exaggeration: number;
  pending: boolean;
}

/** color-mix keeps the side faces theme-aware without resolving the
 * variable. */
function shade(color: string, factor: number): string {
  return `color-mix(in srgb, ${color} ${Math.round(factor * 100)}%, #000)`;
}

const YAW_COS = Math.cos((ISO_YAW_DEG * Math.PI) / 180);
const YAW_SIN = Math.sin((ISO_YAW_DEG * Math.PI) / 180);

function projectGround(x: number, y: number): { x: number; y: number } {
  return {
    x: x * YAW_COS - y * YAW_SIN,
    y: (x * YAW_SIN + y * YAW_COS) * ISO_SQUASH,
  };
}

interface Prism {
  cell: CellJSON;
  groundY: number;
  groundX: number;
  top: string;
  sides: { points: string; fill: string }[];
  iconCenter: { x: number; y: number };
}

/**
 * Read-only: taller columns overlap the cells behind them, so a click has no
 * single target. A fixed camera allows the painter's algorithm, with no
 * z-buffer or WebGL.
 */
export const HexGrid3D = memo(function HexGrid3D({
  cells,
  orientation,
  exaggeration,
  pending,
}: HexGrid3DProps) {
  const { prisms, width, height } = useMemo(() => {
    if (cells.length === 0) {
      return { prisms: [] as Prism[], width: 0, height: 0 };
    }

    const heightScale = ELEVATION_UNIT * exaggeration;

    const waterElevation = waterSheetElevation(cells);

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    const placed = cells.map((cell) => {
      const flat = axialToPixel({ q: cell.q, r: cell.r }, HEX_SIZE, orientation);
      const ground = projectGround(flat.x, flat.y);
      const lift = drawnElevation(cell, waterElevation) * heightScale;
      const topY = ground.y - lift;

      const topCorners = hexCorners(flat, HEX_DRAW_SIZE, orientation).map((c) => {
        const p = projectGround(c.x, c.y);
        return { x: p.x, y: p.y - lift };
      });

      for (const c of topCorners) {
        minX = Math.min(minX, c.x);
        minY = Math.min(minY, c.y);
        maxX = Math.max(maxX, c.x);
        maxY = Math.max(maxY, c.y);
      }

      return { cell, topCorners, groundX: ground.x, groundY: ground.y, topY, lift };
    });

    // From the column's own ground position: a shared baseline gave the near
    // columns huge walls.
    const skirtDepth = BASE_SKIRT + heightScale * SKIRT_ELEVATION_SHARE;
    for (const p of placed) {
      maxY = Math.max(maxY, p.groundY - p.lift + skirtDepth);
    }

    const padding = HEX_SIZE * 2;
    const offsetX = -minX + padding;
    const offsetY = -minY + padding;

    const prisms: Prism[] = placed.map(
      ({ cell, topCorners, groundX, groundY, topY }) => {
        const corners = topCorners.map((c) => ({
          x: c.x + offsetX,
          y: c.y + offsetY,
        }));
        const fill = BIOME_COLORS[cell.biome];
        const bottomY = groundY + offsetY + skirtDepth;

        // Corners wind clockwise on screen: a front edge runs right to left.
        const sides: { points: string; fill: string }[] = [];
        for (let i = 0; i < 6; i++) {
          const a = corners[i];
          const b = corners[(i + 1) % 6];
          if (b.x >= a.x) continue;
          sides.push({
            points: `${a.x},${a.y} ${b.x},${b.y} ${b.x},${bottomY} ${a.x},${bottomY}`,
            fill: shade(fill, b.y >= a.y ? SIDE_SHADE_RIGHT : SIDE_SHADE_LEFT),
          });
        }

        return {
          cell,
          // Lift excluded, so a tall column behind never paints over one in front.
          groundY,
          groundX,
          top: cornersToPoints(corners),
          sides,
          iconCenter: { x: groundX + offsetX, y: topY + offsetY },
        };
      },
    );

    // Two keys, not one packed number that mis-sorts on wide grids.
    prisms.sort((a, b) => a.groundY - b.groundY || a.groundX - b.groundX);

    return {
      prisms,
      width: maxX - minX + padding * 2,
      height: maxY - minY + padding * 2,
    };
  }, [cells, orientation, exaggeration]);

  if (cells.length === 0) return null;

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="hex-map-surface"
      style={{ opacity: pending ? 0.6 : 1 }}
    >
      {/* One <use> per column: an inline icon was 4 to 8 nodes. */}
      <defs>
        {FIXED_BIOMES.map((biome) => (
          <symbol key={biome} id={iconId(biome)} viewBox={`0 0 ${ICON_SIZE} ${ICON_SIZE}`}>
            <BiomeIcon biome={biome} size={ICON_SIZE} />
          </symbol>
        ))}
      </defs>
      {prisms.map(({ cell, top, sides, iconCenter }) => (
        <g key={coordKey(cell)} className="hex-prism">
          {sides.map((side, i) => (
            <polygon
              key={i}
              points={side.points}
              fill={side.fill}
              stroke={side.fill}
              // Closes anti-aliasing seams between faces.
              strokeWidth={0.5}
            />
          ))}
          <polygon
            points={top}
            fill={BIOME_COLORS[cell.biome]}
            stroke="var(--map-grid-line)"
            strokeWidth={0.75}
          >
            <title>
              {`(${cell.q},${cell.r}) — elev ${cell.elevation.toFixed(2)}, temp ${cell.temperature.toFixed(2)}, humid ${cell.humidity.toFixed(2)}`}
            </title>
          </polygon>
          {cell.biome !== Biome.None && (
            <use
              href={`#${iconId(cell.biome)}`}
              width={ICON_SIZE}
              height={ICON_SIZE}
              // The tilt only: the yaw would rotate the glyph 45°.
              transform={`translate(${iconCenter.x}, ${iconCenter.y}) scale(1, ${ISO_SQUASH}) translate(${-ICON_SIZE / 2}, ${-ICON_SIZE / 2})`}
              style={{ pointerEvents: "none" }}
            />
          )}
        </g>
      ))}
    </svg>
  );
});
