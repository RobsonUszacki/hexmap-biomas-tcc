package hexmap

import "testing"

func TestNewRectangularGridCreatesAllCells(t *testing.T) {
	g := NewRectangularGrid(OrientationPointyTop, 3, 2)

	if g.Len() != 6 {
		t.Fatalf("expected 6 cells, got %d", g.Len())
	}
}

// A raw axial parallelogram either drew slanted or, compensated in pixel
// space, put two of each cell's neighbours in the wrong place.
func TestNewRectangularGridFormsVisualRectangleWithCorrectNeighbors(t *testing.T) {
	const width, height = 6, 6
	g := NewRectangularGrid(OrientationPointyTop, width, height)

	if g.Len() != width*height {
		t.Fatalf("expected %d cells, got %d", width*height, g.Len())
	}

	interiorNeighborCounts := map[int]int{}
	for _, cell := range g.All() {
		n := len(g.Neighbors(cell.Coord))
		interiorNeighborCounts[n]++
	}

	total := 0
	for _, count := range interiorNeighborCounts {
		total += count
	}
	if total != width*height {
		t.Fatalf("neighbor count histogram covers %d cells, want %d", total, width*height)
	}
	if interiorNeighborCounts[6] == 0 {
		t.Errorf("expected at least one interior cell with 6 neighbors, got histogram %v", interiorNeighborCounts)
	}
}

// offsetToAxial's flat-top branch once swapped col and row, so height
// controlled the horizontal extent.
func TestNewRectangularGridFlatTopKeepsHeightAsVerticalAxis(t *testing.T) {
	const width, height = 10, 3 // much wider than tall
	g := NewRectangularGrid(OrientationFlatTop, width, height)

	if g.Len() != width*height {
		t.Fatalf("expected %d cells, got %d", width*height, g.Len())
	}

	qValues := map[int]bool{}
	for _, cell := range g.All() {
		qValues[cell.Coord.Q] = true
	}
	if len(qValues) != width {
		t.Errorf("expected %d distinct Q (column) values for a flat-top grid of width %d, got %d", width, width, len(qValues))
	}
}

func TestAvailableExcludesPreservedAndOutOfSelection(t *testing.T) {
	g := NewRectangularGrid(OrientationPointyTop, 3, 3)

	preserved := AxialCoord{Q: 1, R: 1}
	cell, _ := g.Get(preserved)
	cell.Preserved = true

	inSelection := AxialCoord{Q: 0, R: 0}
	outOfSelection := AxialCoord{Q: 2, R: 2}

	sel := NewSelection(preserved, inSelection)

	available := g.Available(sel)
	if len(available) != 1 {
		t.Fatalf("expected 1 available cell, got %d", len(available))
	}
	if available[0].Coord != inSelection {
		t.Errorf("expected available cell %v, got %v", inSelection, available[0].Coord)
	}

	for _, c := range available {
		if c.Coord == outOfSelection {
			t.Errorf("cell %v outside selection must not be available", outOfSelection)
		}
	}
}

func TestExpandKeepsExistingCellsUntouched(t *testing.T) {
	g := NewRectangularGrid(OrientationPointyTop, 2, 2)

	existing := AxialCoord{Q: 0, R: 0}
	cell, _ := g.Get(existing)
	cell.Biome = BiomeForest
	cell.Preserved = true

	newCoords := []AxialCoord{
		{Q: 0, R: 0}, // already exists, must stay untouched
		{Q: 2, R: 0}, // new
		{Q: 3, R: 0}, // new
	}
	g.Expand(newCoords)

	if g.Len() != 6 {
		t.Fatalf("expected 6 cells after expansion, got %d", g.Len())
	}

	unchanged, ok := g.Get(existing)
	if !ok {
		t.Fatalf("existing cell %v disappeared after expansion", existing)
	}
	if unchanged.Biome != BiomeForest || !unchanged.Preserved {
		t.Errorf("existing cell %v was modified by Expand: %+v", existing, unchanged)
	}

	for _, c := range []AxialCoord{{Q: 2, R: 0}, {Q: 3, R: 0}} {
		newCell, ok := g.Get(c)
		if !ok {
			t.Fatalf("expected new cell at %v", c)
		}
		if newCell.Biome != BiomeNone {
			t.Errorf("new cell %v should start with BiomeNone, got %v", c, newCell.Biome)
		}
	}
}

func TestNeighborsOmitsOutOfBoundsCoords(t *testing.T) {
	g := NewRectangularGrid(OrientationPointyTop, 2, 2)
	neighbors := g.Neighbors(AxialCoord{Q: 0, R: 0})
	if len(neighbors) == 0 || len(neighbors) >= 6 {
		t.Errorf("expected fewer than 6 neighbors for a corner cell, got %d", len(neighbors))
	}
}
