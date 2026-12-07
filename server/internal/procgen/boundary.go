package procgen

import (
	"hexbiomes/internal/hexmap"
	"hexbiomes/internal/procgen/classify"
)

// applyBoundaryContinuity pulls the cells near a regeneration's edge toward
// the fields of the fixed cells just outside, so the new terrain continues
// the old one (a mountain at the border keeps descending inward). After
// the couplings: coupling the pulled cells again would leave a cold, dry
// seam.
func applyBoundaryContinuity(grid *hexmap.Grid, sel hexmap.Selection, params Params) {
	var boundary []*hexmap.Cell
	seen := make(map[hexmap.AxialCoord]bool)
	for _, target := range grid.Available(sel) {
		for _, neighbor := range grid.Neighbors(target.Coord) {
			if sel.Contains(neighbor.Coord) && !neighbor.Preserved {
				continue
			}
			if neighbor.Biome == hexmap.BiomeNone || seen[neighbor.Coord] {
				continue
			}
			seen[neighbor.Coord] = true
			boundary = append(boundary, neighbor)
		}
	}
	applyPulls(grid, sel, boundary, params.RegionContinuity, func(source *hexmap.Cell) pullTarget {
		elevation, temperature, humidity := boundaryFieldsFor(source, params.Rules)
		return pullTarget{
			elevation: elevation, temperature: temperature, humidity: humidity,
			hasElevation: true, hasTemperature: true, hasHumidity: true,
		}
	})
}

// A painted cell outside sel can still hold the fields it had before it was
// painted (fitPaintedFields only writes sel), so those outside its biome's
// ranges are remapped before it serves as a reference.
func boundaryFieldsFor(cell *hexmap.Cell, rules classify.Rules) (elevation, temperature, humidity float64) {
	if cell.Origin != hexmap.OriginManual {
		return cell.Elevation, cell.Temperature, cell.Humidity
	}
	return fitToBiome(cell, rules, true)
}
