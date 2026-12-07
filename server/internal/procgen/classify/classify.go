// Package classify turns the continuous fields into biomes.
package classify

import (
	"hexbiomes/internal/hexmap"
)

type Fields struct {
	Elevation   float64
	Temperature float64
	Humidity    float64
}

// MoistureBand is one column of a row: humidity below MaxHumidity maps to
// Biome. The last column covers the rest of [0,1].
type MoistureBand struct {
	MaxHumidity float64      `json:"maxHumidity"`
	Biome       hexmap.Biome `json:"biome"`
}

// TemperatureBand is one row of the table, selected by temperature. Each row
// has its own columns (the cold row two, the hot row three).
type TemperatureBand struct {
	MaxTemperature float64        `json:"maxTemperature"`
	Bands          []MoistureBand `json:"bands"`
}

type Rules struct {
	WaterLevel    float64
	MountainLevel float64
	// Every other rule here (RangesFor, affinity, the transition rule) is
	// derived from the table, so a new layout only needs the table.
	TemperatureBands []TemperatureBand
}

// DefaultRules is a Whittaker-style table: cold Tundra/Taiga, temperate
// Plain/Forest, hot Desert/Jungle/Swamp. No biome is in two rows: RangesFor
// would report the union, and Range.Lerp could land outside the biome.
func DefaultRules() Rules {
	return Rules{
		// Equidistant from the field's centre: comparable water and mountain.
		WaterLevel:    0.25,
		MountainLevel: 0.75,
		// Boundaries on measured quantiles of the fields, not round fractions:
		// the summed octaves are narrow, and round boundaries left the outer
		// rows almost unreachable.
		TemperatureBands: []TemperatureBand{
			{
				MaxTemperature: 0.40,
				Bands: []MoistureBand{
					{MaxHumidity: 0.61, Biome: hexmap.BiomeTundra},
					{MaxHumidity: 1, Biome: hexmap.BiomeTaiga},
				},
			},
			{
				MaxTemperature: 0.61,
				Bands: []MoistureBand{
					{MaxHumidity: 0.50, Biome: hexmap.BiomePlain},
					{MaxHumidity: 1, Biome: hexmap.BiomeForest},
				},
			},
			{
				MaxTemperature: 1,
				Bands: []MoistureBand{
					{MaxHumidity: 0.40, Biome: hexmap.BiomeDesert},
					{MaxHumidity: 0.61, Biome: hexmap.BiomeJungle},
					{MaxHumidity: 1, Biome: hexmap.BiomeSwamp},
				},
			},
		},
	}
}

// Classify gates elevation first (water, mountain), then picks the land
// biome from the table (after redblobgames.com/maps/terrain-from-noise, with
// temperature as the second axis).
func Classify(f Fields, r Rules) hexmap.Biome {
	if f.Elevation < r.WaterLevel {
		return hexmap.BiomeWater
	}
	if f.Elevation >= r.MountainLevel {
		return hexmap.BiomeMountain
	}

	row := r.TemperatureBands[rowFor(f.Temperature, r.TemperatureBands)]
	return row.Bands[columnFor(f.Humidity, row.Bands)].Biome
}

// An empty table is a caller bug: panic here, where the message is clear.
func rowFor(temperature float64, bands []TemperatureBand) int {
	if len(bands) == 0 {
		panic("classify: rowFor called with empty TemperatureBands")
	}
	for i, band := range bands {
		if i == len(bands)-1 || temperature < band.MaxTemperature {
			return i
		}
	}
	return len(bands) - 1
}

func columnFor(humidity float64, bands []MoistureBand) int {
	if len(bands) == 0 {
		panic("classify: columnFor called with empty MoistureBand row")
	}
	for i, band := range bands {
		if i == len(bands)-1 || humidity < band.MaxHumidity {
			return i
		}
	}
	return len(bands) - 1
}

// Affinity is 0 inside every range b constrains, more negative further out.
// Missing an elevation gate scores below any land biome: a cell just above
// the water line must not become Water while a land biome fits.
func Affinity(f Fields, r Rules, b hexmap.Biome) float64 {
	switch b {
	// SnowPeak shares Mountain's gate.
	case hexmap.BiomeWater:
		if f.Elevation < r.WaterLevel {
			return 0
		}
		return gateMiss(f.Elevation - r.WaterLevel)
	case hexmap.BiomeMountain, hexmap.BiomeSnowPeak:
		if f.Elevation >= r.MountainLevel {
			return 0
		}
		return gateMiss(r.MountainLevel - f.Elevation)
	}

	ranges := RangesFor(b, r)
	if !ranges.HasTemperature && !ranges.HasHumidity {
		return -1
	}
	score := 0.0
	if ranges.HasTemperature {
		score -= distanceOutside(f.Temperature, ranges.Temperature)
	}
	if ranges.HasHumidity {
		score -= distanceOutside(f.Humidity, ranges.Humidity)
	}
	return score
}

// Below -2, the worst a land biome can score (at most 1 per axis).
const gateMissPenalty = -10

func gateMiss(distance float64) float64 {
	return gateMissPenalty - distance
}

func distanceOutside(v float64, rg Range) float64 {
	if v < rg.Min {
		return rg.Min - v
	}
	if v > rg.Max {
		return v - rg.Max
	}
	return 0
}

// Range is a [Min, Max) interval of a field.
type Range struct {
	Min, Max float64
}

// Lerp remaps a painted cell's noise into its biome's range, so painted
// mountains keep varied heights.
func (rg Range) Lerp(t float64) float64 {
	return rg.Min + t*(rg.Max-rg.Min)
}

// Holds includes Max: Lerp(1) lands on it.
func (rg Range) Holds(v float64) bool {
	return v >= rg.Min && v <= rg.Max
}

// Center is the painted-cell pull's target: an edge would leave the cell on
// the threshold.
func (rg Range) Center() float64 {
	return (rg.Min + rg.Max) / 2
}

// BiomeRanges are the ranges Classify maps to a biome. A Has flag is false
// when the field does not constrain it.
type BiomeRanges struct {
	Elevation      Range
	Temperature    Range
	Humidity       Range
	HasElevation   bool
	HasTemperature bool
	HasHumidity    bool
}

// RangesFor derives b's ranges from the table; a biome in several cells
// gets the range enclosing them (TestRangesForMatchClassifyOverGrid).
func RangesFor(b hexmap.Biome, r Rules) BiomeRanges {
	switch b {
	case hexmap.BiomeWater:
		return BiomeRanges{
			Elevation:    Range{0, r.WaterLevel},
			HasElevation: true,
		}
	case hexmap.BiomeMountain, hexmap.BiomeSnowPeak:
		return BiomeRanges{
			Elevation:    Range{r.MountainLevel, 1},
			HasElevation: true,
		}
	}

	found := false
	var temperature, humidity Range
	prevTemp := 0.0
	for _, row := range r.TemperatureBands {
		prevHumidity := 0.0
		for _, col := range row.Bands {
			if col.Biome == b {
				occurrenceTemp := Range{prevTemp, row.MaxTemperature}
				occurrenceHumidity := Range{prevHumidity, col.MaxHumidity}
				if !found {
					temperature, humidity = occurrenceTemp, occurrenceHumidity
					found = true
				} else {
					temperature = unionRange(temperature, occurrenceTemp)
					humidity = unionRange(humidity, occurrenceHumidity)
				}
			}
			prevHumidity = col.MaxHumidity
		}
		prevTemp = row.MaxTemperature
	}
	if !found {
		return BiomeRanges{}
	}
	return BiomeRanges{
		Elevation:      Range{r.WaterLevel, r.MountainLevel},
		Temperature:    temperature,
		Humidity:       humidity,
		HasElevation:   true,
		HasTemperature: true,
		HasHumidity:    true,
	}
}

func unionRange(a, b Range) Range {
	return Range{min(a.Min, b.Min), max(a.Max, b.Max)}
}

// BestCompatibleBiome is the best-fitting biome compatible with every
// neighbour. There always is one: Water and Mountain carry no climate.
func BestCompatibleBiome(f Fields, r Rules, neighbors []hexmap.Biome) hexmap.Biome {
	best := hexmap.BiomeNone
	bestScore := -1.0
	for _, b := range hexmap.FixedBiomes {
		if !compatibleWithAll(b, neighbors, r) {
			continue
		}
		score := Affinity(f, r, b)
		if best == hexmap.BiomeNone || score > bestScore {
			best, bestScore = b, score
		}
	}
	return best
}

func compatibleWithAll(b hexmap.Biome, neighbors []hexmap.Biome, r Rules) bool {
	for _, n := range neighbors {
		if !CompatibleNeighbors(b, n, r) {
			return false
		}
	}
	return true
}
