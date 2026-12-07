package procgen

import "hexbiomes/internal/hexmap"

// SnowPeakMaxTemperature: the field is normalized, so it marks the coldest
// share of a typical map, not a freezing point.
const SnowPeakMaxTemperature = 0.20

// applyClimateVariants turns cold mountains into snow peaks: a substitution
// after classification gives the elevation-gated biome a climate without a
// third table axis (as Dwarf Fortress does). Like Mountain, SnowPeak may
// border anything, so the substitution never breaks an adjacency rule.
func applyClimateVariants(grid *hexmap.Grid, sel hexmap.Selection) {
	for _, cell := range grid.Available(sel) {
		cell.Biome = climateVariant(cell.Biome, cell.Temperature)
	}
}

// A single cold variant: snow reads at a glance, an arid mountain would be
// one more grey range.
func climateVariant(biome hexmap.Biome, temperature float64) hexmap.Biome {
	if biome == hexmap.BiomeMountain && temperature <= SnowPeakMaxTemperature {
		return hexmap.BiomeSnowPeak
	}
	return biome
}
