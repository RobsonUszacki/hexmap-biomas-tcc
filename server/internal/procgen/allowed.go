package procgen

import (
	"slices"

	"hexbiomes/internal/hexmap"
	"hexbiomes/internal/procgen/classify"
)

// replaceRemovedBiomes gives the cells of the biomes left out of allowed to
// the allowed biomes around them, so the rest of the map stays as every
// biome would give it. The neighbours grow inward one ring at a time, each
// cell taking the neighbouring biome that best fits its fields; a ring is
// decided before it is written, so the result does not depend on the order
// the cells are visited. Adjacency rules are not enforced here: which biomes
// may touch is the user's choice once they remove one.
func replaceRemovedBiomes(grid *hexmap.Grid, sel hexmap.Selection, rules classify.Rules, allowed []hexmap.Biome) {
	isAllowed := func(b hexmap.Biome) bool { return slices.Contains(allowed, b) }
	var holes []*hexmap.Cell
	for _, c := range grid.Available(sel) {
		if !isAllowed(c.Biome) {
			holes = append(holes, c)
		}
	}
	slices.SortFunc(holes, func(a, b *hexmap.Cell) int { return a.Coord.Compare(b.Coord) })
	fields := func(c *hexmap.Cell) classify.Fields {
		return classify.Fields{Elevation: c.Elevation, Temperature: c.Temperature, Humidity: c.Humidity}
	}

	for len(holes) > 0 {
		ring := map[*hexmap.Cell]hexmap.Biome{}
		for _, c := range holes {
			// Score each allowed biome around; more neighbours of it break ties.
			best, bestScore, bestCount := hexmap.BiomeNone, 0.0, 0
			counts := map[hexmap.Biome]int{}
			for _, nb := range grid.Neighbors(c.Coord) {
				if isAllowed(nb.Biome) {
					counts[nb.Biome]++
				}
			}
			for _, b := range allowed {
				n := counts[b]
				if n == 0 {
					continue
				}
				score := classify.Affinity(fields(c), rules, b)
				if best == hexmap.BiomeNone || score > bestScore || (score == bestScore && n > bestCount) {
					best, bestScore, bestCount = b, score, n
				}
			}
			if best != hexmap.BiomeNone {
				ring[c] = best
			}
		}
		if len(ring) == 0 {
			// No allowed biome around what is left (the map had none): each
			// cell takes the allowed biome closest to its own fields.
			for _, c := range holes {
				best, bestScore := allowed[0], classify.Affinity(fields(c), rules, allowed[0])
				for _, b := range allowed[1:] {
					if s := classify.Affinity(fields(c), rules, b); s > bestScore {
						best, bestScore = b, s
					}
				}
				ring[c] = best
			}
		}
		var rest []*hexmap.Cell
		for _, c := range holes {
			if b, ok := ring[c]; ok {
				c.Biome = b
			} else {
				rest = append(rest, c)
			}
		}
		holes = rest
	}
}
