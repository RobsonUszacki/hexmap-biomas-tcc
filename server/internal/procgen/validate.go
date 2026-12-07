package procgen

import (
	"fmt"

	"hexbiomes/internal/hexmap"
	"hexbiomes/internal/procgen/classify"
)

// Validate checks the map every biome would give: every available cell has
// a biome and neighbours respect the transition rules.
func Validate(grid *hexmap.Grid, sel hexmap.Selection, params Params) error {
	available := grid.Available(sel)

	for _, cell := range available {
		if cell.Biome == hexmap.BiomeNone {
			return fmt.Errorf("cell %v is available for processing but has no biome assigned", cell.Coord)
		}
		for _, neighbor := range grid.Neighbors(cell.Coord) {
			if !classify.CompatibleNeighbors(cell.Biome, neighbor.Biome, params.Rules) {
				return fmt.Errorf("cell %v (biome %v) is adjacent to incompatible neighbor %v (biome %v)", cell.Coord, cell.Biome, neighbor.Coord, neighbor.Biome)
			}
		}
	}

	return nil
}
