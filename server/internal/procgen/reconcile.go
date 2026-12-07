package procgen

import (
	"slices"

	"hexbiomes/internal/hexmap"
	"hexbiomes/internal/procgen/classify"
)

// Guards against two cells fixing each other back and forth.
const maxReconcilePasses = 8

// reconcile reclassifies every available cell with a forbidden neighbour to
// the best biome compatible with all of them, until nothing changes.
func reconcile(g *hexmap.Grid, sel hexmap.Selection, rules classify.Rules) {
	for i := 0; i < maxReconcilePasses; i++ {
		if !reconcilePass(g, sel, rules) {
			return
		}
	}
}

func reconcilePass(g *hexmap.Grid, sel hexmap.Selection, rules classify.Rules) bool {
	available := g.Available(sel)
	slices.SortFunc(available, func(a, b *hexmap.Cell) int { return a.Coord.Compare(b.Coord) })

	changed := false
	for _, cell := range available {
		neighbors := g.Neighbors(cell.Coord)
		neighborBiomes := make([]hexmap.Biome, 0, len(neighbors))
		incompatible := false
		for _, n := range neighbors {
			neighborBiomes = append(neighborBiomes, n.Biome)
			if !classify.CompatibleNeighbors(cell.Biome, n.Biome, rules) {
				incompatible = true
			}
		}
		if !incompatible {
			continue
		}

		best := classify.BestCompatibleBiome(classify.Fields{
			Elevation:   cell.Elevation,
			Temperature: cell.Temperature,
			Humidity:    cell.Humidity,
		}, rules, neighborBiomes)
		if best == cell.Biome {
			continue
		}

		cell.Biome = best
		cell.Origin = hexmap.OriginGenerated
		changed = true
	}
	return changed
}
