package classify

import "hexbiomes/internal/hexmap"

// Transition rules: two biomes whose climate ranges are far apart may not be
// neighbours, since smooth fields cannot jump over the climate between them.
// Derived from the table rather than listed as pairs; under the default
// table they forbid Tundra/Desert, Taiga/Desert and Swamp/Desert. Humidity
// is checked too because Swamp beside Desert skips the Jungle column. Water,
// Mountain and SnowPeak carry no climate and never conflict: a coastal
// desert is legal, and snow peaks rise over forests and deserts alike (in
// real 10 km windows, Plain and Forest border snow peaks).

// High enough that neighbouring rows, which reconciliation routinely leaves
// side by side, stay legal.
func maxTemperatureGap(r Rules) float64 {
	rows := r.TemperatureBands
	if len(rows) < 2 {
		return 1
	}
	coldTop := rows[0].MaxTemperature
	hotBottom := rows[len(rows)-2].MaxTemperature
	return extremeGapShare * (hotBottom - coldTop)
}

const extremeGapShare = 0.8

// Over the widest row: only a row of three or more columns can skip one.
func maxHumidityGap(r Rules) float64 {
	widest := 0.0
	for _, row := range r.TemperatureBands {
		cols := row.Bands
		if len(cols) < 3 {
			continue
		}
		if span := cols[len(cols)-2].MaxHumidity - cols[0].MaxHumidity; span > widest {
			widest = span
		}
	}
	if widest == 0 {
		return 1
	}
	return extremeGapShare * widest
}

func climateRanges(b hexmap.Biome, r Rules) (temperature, humidity Range, hasTemperature, hasHumidity bool) {
	ranges := RangesFor(b, r)
	return ranges.Temperature, ranges.Humidity, ranges.HasTemperature, ranges.HasHumidity
}

func rangeGap(a, b Range) float64 {
	if a.Min > b.Max {
		return a.Min - b.Max
	}
	if b.Min > a.Max {
		return b.Min - a.Max
	}
	return 0
}

// CompatibleNeighbors reports whether a and b may be neighbours. An empty
// cell, and a biome next to itself, always may.
func CompatibleNeighbors(a, b hexmap.Biome, r Rules) bool {
	if a == hexmap.BiomeNone || b == hexmap.BiomeNone || a == b {
		return true
	}
	tempA, humA, hasTempA, hasHumA := climateRanges(a, r)
	tempB, humB, hasTempB, hasHumB := climateRanges(b, r)

	// An axis is compared only when both biomes claim it.
	if hasTempA && hasTempB && rangeGap(tempA, tempB) > maxTemperatureGap(r) {
		return false
	}
	if hasHumA && hasHumB && rangeGap(humA, humB) > maxHumidityGap(r) {
		return false
	}
	return true
}
