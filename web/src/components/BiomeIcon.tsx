import { Biome, BIOME_ICON_COLORS } from "../domain/hexmap";

interface BiomeIconProps {
  biome: Biome;
  size?: number;
  className?: string;
}

/** Only in the biome's own "-ink" step, never a new hue: the non-color
 * encoding the palette's color-vision check requires. */
export function BiomeIcon({ biome, size = 18, className }: BiomeIconProps) {
  const color = BIOME_ICON_COLORS[biome];
  const common = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    className,
    "aria-hidden": true as const,
  };

  switch (biome) {
    case Biome.Water:
      return (
        <svg {...common}>
          <path
            d="M3 9c2-3 4-3 6 0s4 3 6 0 4-3 6 0M3 15c2-3 4-3 6 0s4 3 6 0 4-3 6 0"
            fill="none"
            stroke={color}
            strokeWidth={2}
            strokeLinecap="round"
          />
        </svg>
      );
    case Biome.Plain:
      return (
        <svg {...common}>
          <path
            d="M4 17V6M8 17v-8M12 17V5M16 17v-8M20 17V6"
            stroke={color}
            strokeWidth={2}
            strokeLinecap="round"
          />
        </svg>
      );
    case Biome.Forest:
      return (
        <svg {...common}>
          <path d="M12 3 6 13h3l-4 6h5v2h4v-2h5l-4-6h3z" fill={color} />
        </svg>
      );
    case Biome.Swamp:
      return (
        <svg {...common}>
          <path
            d="M3 17c2-2 4-2 6 0s4 2 6 0 4-2 6 0"
            fill="none"
            stroke={color}
            strokeWidth={2}
            strokeLinecap="round"
          />
          <path
            d="M6 17V11M12 17V6M18 17v-8"
            stroke={color}
            strokeWidth={2}
            strokeLinecap="round"
          />
        </svg>
      );
    case Biome.Desert:
      return (
        <svg {...common}>
          <circle cx="16" cy="7" r="2.5" fill={color} />
          <path
            d="M3 17c2-2 4-2 6 0s4 2 6 0 4-2 6 0"
            fill="none"
            stroke={color}
            strokeWidth={2}
            strokeLinecap="round"
          />
        </svg>
      );
    case Biome.Mountain:
      return (
        <svg {...common}>
          <path d="M2 19 9 6l3.5 6L15 8l7 11z" fill={color} />
          <path d="m10.3 12.5 1.2 2h3l-2.5-4.3z" fill={color} opacity={0.45} />
        </svg>
      );
    case Biome.Tundra: {
      const arms = [0, 60, 120].map((deg) => {
        const rad = (deg * Math.PI) / 180;
        const dx = 9 * Math.cos(rad);
        const dy = 9 * Math.sin(rad);
        return { x1: 12 - dx, y1: 12 - dy, x2: 12 + dx, y2: 12 + dy };
      });
      return (
        <svg {...common}>
          {arms.map((arm, i) => (
            <line
              key={i}
              x1={arm.x1}
              y1={arm.y1}
              x2={arm.x2}
              y2={arm.y2}
              stroke={color}
              strokeWidth={1.6}
              strokeLinecap="round"
            />
          ))}
        </svg>
      );
    }
    case Biome.Taiga:
      return (
        <svg {...common}>
          <path d="M8 3 5 11h2l-3 5h4v3h2v-3h4l-3-5h2z" fill={color} />
          <path d="M16 6 13.5 12.5h1.7l-2.3 4h3.4v2.5h1.8v-2.5h3.4l-2.3-4h1.7z" fill={color} opacity={0.7} />
        </svg>
      );
    case Biome.Jungle:
      return (
        <svg {...common}>
          <path
            d="M12 3c5 2 8 7 8 12-4 0-7-1-8-3-1 2-4 3-8 3 0-5 3-10 8-12z"
            fill={color}
          />
          <path d="M12 3c5 2 8 7 8 12-4 0-7-1-8-3z" fill={color} opacity={0.5} />
        </svg>
      );
    case Biome.SnowPeak:
      // Mountain's own silhouette with a snowcap: a snow peak is a renamed
      // mountain, and should read as one.
      return (
        <svg {...common}>
          <path d="M2 19 9 6l3.5 6L15 8l7 11z" fill={color} />
          <path d="M9 6l2.2 3.8-1.6.9-1.5-.8-1.3.7z" fill={color} opacity={0.45} />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="6" fill="none" stroke={color} strokeWidth={2} strokeDasharray="3 3" />
        </svg>
      );
  }
}
