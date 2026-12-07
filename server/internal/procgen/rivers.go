package procgen

import (
	"cmp"
	"container/heap"
	"math"
	"slices"

	"hexbiomes/internal/hexmap"
)

// River is one river of the overlay, traced over the finished elevation.
// Nothing writes to a cell and Generate never calls it, so rivers can be
// turned off without changing a hexagon. Rivers flow to the lowest
// neighbour, merge and never split, and end in water or off the map.
type River struct {
	// The last step of a river that leaves the map points off it.
	Edges []RiverEdge `json:"edges"`
}

// Plain ints rather than AxialCoords, which have no JSON tags.
type RiverEdge struct {
	FromQ int `json:"fromQ"`
	FromR int `json:"fromR"`
	ToQ   int `json:"toQ"`
	ToR   int `json:"toR"`
	// Flow is how many sources drain through this step; renderers scale the
	// stroke by it.
	Flow int `json:"flow"`
}

func (e RiverEdge) From() hexmap.AxialCoord {
	return hexmap.AxialCoord{Q: e.FromQ, R: e.FromR}
}

func (e RiverEdge) To() hexmap.AxialCoord {
	return hexmap.AxialCoord{Q: e.ToQ, R: e.ToR}
}

type riverStep struct{ from, to hexmap.AxialCoord }

// DefaultRiverAmount is the panel's dial at the start; the frontend's
// default must agree (TestAppParamsAgreeWithPanelDefaults).
const DefaultRiverAmount = 0.5

// The dial's ends, in cells: the default, at the middle, is 16.
const (
	riverMinAreaFew  = 64
	riverMinAreaMany = 4
)

// RiverMinArea turns the panel's dial into the drained area at which a river
// starts, in cells. Geometric, so each half of the dial divides it by four.
// 0 draws no rivers.
func RiverMinArea(amount float64) float64 {
	if amount <= 0 {
		return 0
	}
	return riverMinAreaFew * math.Pow(riverMinAreaMany/float64(riverMinAreaFew), min(amount, 1))
}

// A one-step course reads as a stub on the coast.
const minRiverLength = 2

// flowDirections cannot cycle: this is only a backstop.
const maxRiverSteps = 4096

// GenerateRivers traces rivers over the grid's elevation without writing to
// it. A river starts where minArea cells drain through one (O'Callaghan and
// Mark, 1984); 0 draws none.
func GenerateRivers(grid *hexmap.Grid, minArea float64) []River {
	if minArea <= 0 {
		return nil
	}

	// Filled into a copy: raising the grid's elevations would reclassify it.
	elevation, reachedFrom := fillDepressions(grid)
	// One shared direction per cell, so courses that meet stay merged.
	dirs := flowDirections(grid, elevation, reachedFrom)

	flow := make(map[riverStep]int)
	var courses [][]riverStep
	for _, src := range riverSources(grid, dirs, minArea) {
		course, ok := traceDownhill(grid, dirs, elevation, src)
		if !ok || len(course) < minRiverLength {
			continue
		}
		courses = append(courses, course)
		for _, s := range course {
			flow[s]++
		}
	}

	rivers := make([]River, 0, len(courses))
	for _, course := range courses {
		edges := make([]RiverEdge, len(course))
		for i, s := range course {
			edges[i] = RiverEdge{FromQ: s.from.Q, FromR: s.from.R, ToQ: s.to.Q, ToR: s.to.R, Flow: flow[s]}
		}
		rivers = append(rivers, River{Edges: edges})
	}
	return rivers
}

// riverSources returns the cells that minArea land cells drain through, each
// counting itself, when no cell upstream already had as many: below a
// source the water is already a river. Highest first.
func riverSources(grid *hexmap.Grid, dirs map[hexmap.AxialCoord]hexmap.AxialCoord, minArea float64) []hexmap.AxialCoord {
	land := func(c hexmap.AxialCoord) bool {
		cell, ok := grid.Get(c)
		return ok && !isWater(cell)
	}
	area := make(map[hexmap.AxialCoord]int, grid.Len())
	donors := make(map[hexmap.AxialCoord]int, grid.Len())
	for _, cell := range grid.All() {
		if isWater(cell) {
			continue
		}
		area[cell.Coord] = 1
		if next, ok := dirs[cell.Coord]; ok && land(next) {
			donors[next]++
		}
	}
	// A cell is visited after every cell that drains into it.
	var ready []hexmap.AxialCoord
	for c := range area {
		if donors[c] == 0 {
			ready = append(ready, c)
		}
	}
	onRiver := make(map[hexmap.AxialCoord]bool)
	var sources []*hexmap.Cell
	for len(ready) > 0 {
		c := ready[len(ready)-1]
		ready = ready[:len(ready)-1]
		if !onRiver[c] && float64(area[c]) >= minArea {
			onRiver[c] = true
			cell, _ := grid.Get(c)
			sources = append(sources, cell)
		}
		next, ok := dirs[c]
		if !ok || !land(next) {
			continue
		}
		area[next] += area[c]
		onRiver[next] = onRiver[next] || onRiver[c]
		if donors[next]--; donors[next] == 0 {
			ready = append(ready, next)
		}
	}
	// The coordinate breaks ties: the visiting order comes from a map.
	sortHighestFirst(sources)
	out := make([]hexmap.AxialCoord, len(sources))
	for i, cell := range sources {
		out[i] = cell.Coord
	}
	return out
}

func sortHighestFirst(cells []*hexmap.Cell) {
	slices.SortFunc(cells, func(a, b *hexmap.Cell) int {
		return cmp.Or(cmp.Compare(b.Elevation, a.Elevation), a.Coord.Compare(b.Coord))
	})
}

// flowDirections gives every land cell the neighbour it drains into on the
// filled field: the lowest lower one; on a flat, the cell the flood reached
// it from (leads to an outlet without cycling); on the border, off the map.
func flowDirections(grid *hexmap.Grid, elevation map[hexmap.AxialCoord]float64, reachedFrom map[hexmap.AxialCoord]hexmap.AxialCoord) map[hexmap.AxialCoord]hexmap.AxialCoord {
	dirs := make(map[hexmap.AxialCoord]hexmap.AxialCoord, len(elevation))
	for _, cell := range grid.All() {
		here := elevation[cell.Coord]
		var best *hexmap.Cell
		for _, neighbor := range grid.Neighbors(cell.Coord) {
			e := elevation[neighbor.Coord]
			if e >= here {
				continue
			}
			// Coordinate tie-break: independent of neighbour order.
			if best == nil || e < elevation[best.Coord] ||
				(e == elevation[best.Coord] && neighbor.Coord.Less(best.Coord)) {
				best = neighbor
			}
		}
		if best != nil {
			dirs[cell.Coord] = best.Coord
			continue
		}
		if from, ok := reachedFrom[cell.Coord]; ok {
			dirs[cell.Coord] = from
			continue
		}
		for _, n := range cell.Coord.Neighbors() {
			if _, inGrid := grid.Get(n); !inGrid {
				dirs[cell.Coord] = n
				break
			}
		}
	}
	return dirs
}

// traceDownhill reports whether the course is drawn: one leaving the map
// must have descended and taken a step on it.
func traceDownhill(grid *hexmap.Grid, dirs map[hexmap.AxialCoord]hexmap.AxialCoord, filled map[hexmap.AxialCoord]float64, src hexmap.AxialCoord) (course []riverStep, ok bool) {
	at := src
	for i := 0; i < maxRiverSteps; i++ {
		cell, inGrid := grid.Get(at)
		if !inGrid {
			last := course[len(course)-1].from
			return course, len(course) > 1 && filled[last] < filled[src]
		}
		if isWater(cell) {
			return course, len(course) > 0
		}

		next, hasNext := dirs[at]
		if !hasNext {
			return nil, false
		}
		course = append(course, riverStep{from: at, to: next})
		at = next
	}
	return nil, false
}

// fillDepressions raises every closed basin to its lowest outlet (water or
// the border), Priority-Flood (Barnes, Lehman and Mulla, 2014): noise is
// full of pits that would strand rivers mid-map. reachedFrom lets
// flowDirections cross level floors.
func fillDepressions(grid *hexmap.Grid) (filled map[hexmap.AxialCoord]float64, reachedFrom map[hexmap.AxialCoord]hexmap.AxialCoord) {
	filled = make(map[hexmap.AxialCoord]float64, grid.Len())
	reachedFrom = make(map[hexmap.AxialCoord]hexmap.AxialCoord, grid.Len())
	pq := &cellQueue{}
	seen := make(map[hexmap.AxialCoord]bool, grid.Len())

	// Border cells are outlets too: without them a map with no sea would fill
	// to one level.
	for _, cell := range grid.All() {
		border := len(grid.Neighbors(cell.Coord)) < 6
		if isWater(cell) || border {
			seen[cell.Coord] = true
			filled[cell.Coord] = cell.Elevation
			heap.Push(pq, queuedCell{coord: cell.Coord, elevation: cell.Elevation})
		}
	}

	for pq.Len() > 0 {
		current := heap.Pop(pq).(queuedCell)
		for _, neighbor := range grid.Neighbors(current.coord) {
			if seen[neighbor.Coord] {
				continue
			}
			seen[neighbor.Coord] = true
			level := max(neighbor.Elevation, current.elevation)
			filled[neighbor.Coord] = level
			reachedFrom[neighbor.Coord] = current.coord
			heap.Push(pq, queuedCell{coord: neighbor.Coord, elevation: level})
		}
	}
	return filled, reachedFrom
}

type queuedCell struct {
	coord     hexmap.AxialCoord
	elevation float64
}

// Ties pop by coordinate, for determinism.
type cellQueue []queuedCell

func (q cellQueue) Len() int { return len(q) }
func (q cellQueue) Less(i, j int) bool {
	if q[i].elevation != q[j].elevation {
		return q[i].elevation < q[j].elevation
	}
	return q[i].coord.Less(q[j].coord)
}
func (q cellQueue) Swap(i, j int) { q[i], q[j] = q[j], q[i] }
func (q *cellQueue) Push(x any)   { *q = append(*q, x.(queuedCell)) }
func (q *cellQueue) Pop() any {
	old := *q
	n := len(old)
	item := old[n-1]
	*q = old[:n-1]
	return item
}

// By biome, not elevation: a lake the user removed is land, and a river
// must not end in it.
func isWater(c *hexmap.Cell) bool {
	return c.Biome == hexmap.BiomeWater
}
