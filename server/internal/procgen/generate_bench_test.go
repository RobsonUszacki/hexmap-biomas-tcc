package procgen

import (
	"fmt"
	"slices"
	"testing"

	"hexbiomes/internal/hexmap"
)

func benchmarkGrid(size int) *hexmap.Grid {
	return hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, size, size)
}

// The app's recipe (AppParams), with none of the O(available x sources)
// passes: the cost of one Generate. A request costs more: see
// BenchmarkHandleGenerate in cmd/server.
//
// go test ./internal/procgen/ -bench . -run '^$'
func BenchmarkGenerate(b *testing.B) {
	sizes := []int{10, 20, 40, 80, 160}
	for _, size := range sizes {
		b.Run(gridLabel(size), func(b *testing.B) {
			params := appBenchParams(b)
			for i := 0; i < b.N; i++ {
				grid := benchmarkGrid(size)
				if err := Generate(grid, grid.SelectAll(), params); err != nil {
					b.Fatalf("Generate failed: %v", err)
				}
			}
		})
	}
}

func BenchmarkGenerateWithPaintedInfluence(b *testing.B) {
	sizes := []int{10, 20, 40, 80}
	for _, size := range sizes {
		b.Run(gridLabel(size), func(b *testing.B) {
			params := appBenchParams(b)
			params.PaintedInfluence = 1.0
			for i := 0; i < b.N; i++ {
				grid := benchmarkGrid(size)
				paintScatteredCells(grid, hexmap.BiomeMountain, 10)
				if err := Generate(grid, grid.SelectAll(), params); err != nil {
					b.Fatalf("Generate failed: %v", err)
				}
			}
		})
	}
}

// Validate's error is not fatal here: continuity 1 with scattered mountain
// references is a deliberately extreme case that can break a transition.
func BenchmarkGenerateWithRegionContinuity(b *testing.B) {
	sizes := []int{10, 20, 40, 80}
	for _, size := range sizes {
		b.Run(gridLabel(size), func(b *testing.B) {
			params := appBenchParams(b)
			params.RegionContinuity = 1.0
			for i := 0; i < b.N; i++ {
				grid := benchmarkGrid(size)
				sel := grid.SelectAll()
				paintScatteredCells(grid, hexmap.BiomeMountain, 10)
				for _, c := range grid.All() {
					if c.Preserved {
						delete(sel, c.Coord)
					}
				}
				_ = Generate(grid, sel, params)
			}
		})
	}
}

func appBenchParams(b *testing.B) Params {
	p, ok := AppParams(1, DefaultTemperature)
	if !ok {
		b.Fatal("AppParams rejected the middle of the dial")
	}
	return p
}

// In coordinate order: grid.All() iterates a map, and each run would paint
// different cells.
func paintScatteredCells(grid *hexmap.Grid, biome hexmap.Biome, stride int) {
	cells := grid.All()
	slices.SortFunc(cells, func(a, b *hexmap.Cell) int {
		if a.Coord.Less(b.Coord) {
			return -1
		}
		if b.Coord.Less(a.Coord) {
			return 1
		}
		return 0
	})
	for i, c := range cells {
		if i%stride == 0 {
			c.Biome = biome
			c.Preserved = true
			c.Origin = hexmap.OriginManual
		}
	}
}

func gridLabel(size int) string {
	return fmt.Sprintf("%dx%d", size, size)
}
