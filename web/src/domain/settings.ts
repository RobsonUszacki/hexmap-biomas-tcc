// TestAppParamsAgreeWithPanelDefaults reads the defaults in this file.

/** The scale the recipes were measured at. Display only. */
export const KM_PER_HEX = 10;

/** The panel's 0-1 dials, sent to the backend as they are. */
export interface EnvironmentSettings {
  temperature: number;
  humidityLevel: number;
  /** 0 draws no rivers. */
  riverAmount: number;
}

/** With offOnlyAtZero the low label means "off", reserved for exactly 0. */
export function dialCategory(value: number, offOnlyAtZero = false): 0 | 1 | 2 {
  if (value > 0.66) return 2;
  if (offOnlyAtZero) return value === 0 ? 0 : 1;
  return value < 0.34 ? 0 : 1;
}

export const DEFAULT_SPATIAL_VARIATION = 0.25;

export function defaultEnvironmentSettings(): EnvironmentSettings {
  return {
    temperature: 0.5,
    humidityLevel: 0.5,
    riverAmount: 0.5,
  };
}
