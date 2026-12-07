package hexmap

import "testing"

func TestIdentifyRegionsGroupsSameBiomeContiguousCells(t *testing.T) {
	g := NewRectangularGrid(OrientationPointyTop, 3, 3)

	forestA := AxialCoord{Q: 0, R: 0}
	forestB := AxialCoord{Q: 1, R: 0}
	isolatedForest := AxialCoord{Q: 0, R: 2}

	cellA, _ := g.Get(forestA)
	cellA.Biome = BiomeForest
	cellB, _ := g.Get(forestB)
	cellB.Biome = BiomeForest
	cellIsolated, _ := g.Get(isolatedForest)
	cellIsolated.Biome = BiomeForest

	g.IdentifyRegions()

	if cellA.RegionID == nil || cellB.RegionID == nil {
		t.Fatalf("expected region IDs assigned to contiguous forest cells")
	}
	if *cellA.RegionID != *cellB.RegionID {
		t.Errorf("adjacent same-biome cells should share a region: got %d and %d", *cellA.RegionID, *cellB.RegionID)
	}

	if cellIsolated.RegionID == nil {
		t.Fatalf("expected region ID assigned to isolated forest cell")
	}
	if *cellIsolated.RegionID == *cellA.RegionID {
		t.Errorf("non-adjacent forest cell should not share a region with the other cluster")
	}
}

func TestIdentifyRegionsLeavesEmptyCellsWithoutRegion(t *testing.T) {
	g := NewRectangularGrid(OrientationPointyTop, 2, 2)
	g.IdentifyRegions()

	for _, c := range g.All() {
		if c.RegionID != nil {
			t.Errorf("empty cell %v should not have a region ID, got %d", c.Coord, *c.RegionID)
		}
	}
}

func TestIdentifyRegionsAssignsSameIDsAcrossRepeatedCalls(t *testing.T) {
	g := NewRectangularGrid(OrientationPointyTop, 6, 6)
	for _, c := range g.All() {
		switch (c.Coord.Q*3 + c.Coord.R*7 + 11) % 4 {
		case 0:
			c.Biome = BiomeForest
		case 1:
			c.Biome = BiomeDesert
		case 2:
			c.Biome = BiomePlain
		default:
			c.Biome = BiomeNone
		}
	}

	g.IdentifyRegions()
	first := make(map[AxialCoord]*int, g.Len())
	for _, c := range g.All() {
		first[c.Coord] = c.RegionID
	}

	for i := 0; i < 20; i++ {
		g.IdentifyRegions()
		for _, c := range g.All() {
			want := first[c.Coord]
			got := c.RegionID
			if (want == nil) != (got == nil) {
				t.Fatalf("run %d: cell %v regionID presence changed: got %v, want %v", i, c.Coord, got, want)
			}
			if want != nil && *want != *got {
				t.Fatalf("run %d: cell %v regionID changed across repeated IdentifyRegions calls: got %d, want %d", i, c.Coord, *got, *want)
			}
		}
	}
}
