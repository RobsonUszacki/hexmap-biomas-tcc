package procgen

import (
	"slices"
	"testing"

	"hexbiomes/internal/hexmap"
)

// Removing biomes changes only their cells: every other cell is the one the
// map with every biome has, even when what is left cannot stand side by
// side (the user's choice).
func TestRemovingBiomesChangesOnlyTheirCells(t *testing.T) {
	sets := [][]hexmap.Biome{
		{hexmap.BiomeWater, hexmap.BiomePlain, hexmap.BiomeSwamp, hexmap.BiomeDesert, hexmap.BiomeMountain,
			hexmap.BiomeTundra, hexmap.BiomeTaiga, hexmap.BiomeJungle, hexmap.BiomeSnowPeak}, // no forest
		{hexmap.BiomePlain, hexmap.BiomeForest, hexmap.BiomeMountain}, // no snow peak, no water
		{hexmap.BiomeTundra, hexmap.BiomeDesert},                      // no compatible pair
		{hexmap.BiomeDesert},                                          // often absent from the map
	}
	for seed := int64(1); seed <= 10; seed++ {
		for _, temp := range []float64{0, DefaultTemperature, 1} {
			p, _ := AppParams(seed, temp)
			full := hexmap.NewRectangularGrid(hexmap.OrientationFlatTop, 30, 20)
			if err := Generate(full, full.SelectAll(), p); err != nil {
				t.Fatalf("seed %d temperature %v: %v", seed, temp, err)
			}
			for _, allowed := range sets {
				q := p
				q.AllowedBiomes = allowed
				grid := hexmap.NewRectangularGrid(hexmap.OrientationFlatTop, 30, 20)
				if err := Generate(grid, grid.SelectAll(), q); err != nil {
					t.Fatalf("seed %d temperature %v allowed %v: %v", seed, temp, allowed, err)
				}
				for _, c := range grid.All() {
					f, _ := full.Get(c.Coord)
					if !slices.Contains(allowed, c.Biome) {
						t.Fatalf("seed %d allowed %v: cell %v kept removed biome %v", seed, allowed, c.Coord, c.Biome)
					}
					if slices.Contains(allowed, f.Biome) && c.Biome != f.Biome {
						t.Fatalf("seed %d allowed %v: cell %v changed from allowed %v to %v", seed, allowed, c.Coord, f.Biome, c.Biome)
					}
					if c.Elevation != f.Elevation || c.Temperature != f.Temperature || c.Humidity != f.Humidity {
						t.Fatalf("seed %d allowed %v: cell %v fields changed", seed, allowed, c.Coord)
					}
				}
			}
		}
	}
}

// A removed region goes to the allowed biomes around it, not to one picked
// from the whole set.
func TestRemovedRegionTakesItsNeighbours(t *testing.T) {
	grid := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 7, 1)
	biomes := []hexmap.Biome{hexmap.BiomePlain, hexmap.BiomePlain, hexmap.BiomeForest, hexmap.BiomeForest,
		hexmap.BiomeForest, hexmap.BiomeTundra, hexmap.BiomeTundra}
	cells := grid.All()
	slices.SortFunc(cells, func(a, b *hexmap.Cell) int { return a.Coord.Compare(b.Coord) })
	for i, c := range cells {
		c.Biome, c.Elevation, c.Temperature, c.Humidity = biomes[i], 0.5, 0.5, 0.3
	}
	replaceRemovedBiomes(grid, grid.SelectAll(), DefaultParams(1).Rules,
		[]hexmap.Biome{hexmap.BiomePlain, hexmap.BiomeTundra, hexmap.BiomeDesert})
	for i, c := range cells {
		if c.Biome != hexmap.BiomePlain && c.Biome != hexmap.BiomeTundra {
			t.Errorf("cell %d became %v: only the neighbours Plain and Tundra may take the forest", i, c.Biome)
		}
	}
	// The temperate fields fit Plain, the neighbour on the left, better than
	// Tundra.
	if cells[3].Biome != hexmap.BiomePlain {
		t.Errorf("the middle forest cell became %v, want Plain", cells[3].Biome)
	}
}
