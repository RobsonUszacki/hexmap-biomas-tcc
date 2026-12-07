package procgen

import (
	"hexbiomes/internal/hexmap"
	"hexbiomes/internal/procgen/classify"
)

// applyPaintedInfluence pulls the cells around each painted cell toward the
// centre of its biome's ranges: toward an edge, a neighbour could stop on
// the threshold and miss the biome. Before the couplings, so they bend the
// fields the paint asked for.
func applyPaintedInfluence(grid *hexmap.Grid, sel hexmap.Selection, params Params) {
	var painted []*hexmap.Cell
	for _, cell := range grid.All() {
		if cell.Preserved && cell.Biome != hexmap.BiomeNone {
			painted = append(painted, cell)
		}
	}
	applyPulls(grid, sel, painted, params.PaintedInfluence, func(source *hexmap.Cell) pullTarget {
		ranges := classify.RangesFor(source.Biome, params.Rules)
		return pullTarget{
			elevation:      ranges.Elevation.Center(),
			temperature:    ranges.Temperature.Center(),
			humidity:       ranges.Humidity.Center(),
			hasElevation:   ranges.HasElevation,
			hasTemperature: ranges.HasTemperature,
			hasHumidity:    ranges.HasHumidity,
		}
	})
}
