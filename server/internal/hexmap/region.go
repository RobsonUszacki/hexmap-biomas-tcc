package hexmap

import "slices"

// IdentifyRegions numbers contiguous same-biome regions, scanning in
// coordinate order so the same grid always gets the same IDs.
func (g *Grid) IdentifyRegions() {
	visited := make(map[AxialCoord]bool, g.Len())
	nextID := 0

	cells := g.All()
	slices.SortFunc(cells, func(a, b *Cell) int { return a.Coord.Compare(b.Coord) })

	for _, cell := range cells {
		if visited[cell.Coord] || cell.Biome == BiomeNone {
			continue
		}

		id := nextID
		nextID++

		queue := []AxialCoord{cell.Coord}
		visited[cell.Coord] = true

		for len(queue) > 0 {
			current := queue[0]
			queue = queue[1:]

			currentCell, _ := g.Get(current)
			regionID := id
			currentCell.RegionID = &regionID

			for _, n := range g.Neighbors(current) {
				if visited[n.Coord] || n.Biome != currentCell.Biome {
					continue
				}
				visited[n.Coord] = true
				queue = append(queue, n.Coord)
			}
		}
	}
}
