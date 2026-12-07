package procgen

import (
	"testing"

	"hexbiomes/internal/hexmap"
	"hexbiomes/internal/procgen/classify"
)

func paintedGridWithNeighbor(elevation float64) (*hexmap.Grid, hexmap.AxialCoord, hexmap.AxialCoord) {
	grid := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 9, 9)
	all := grid.All()

	var center *hexmap.Cell
	for _, c := range all {
		if len(grid.Neighbors(c.Coord)) == 6 {
			center = c
			break
		}
	}
	if center == nil {
		panic("no interior cell found in 9x9 grid")
	}

	center.Biome = hexmap.BiomeMountain
	center.Preserved = true
	center.Origin = hexmap.OriginManual

	neighborCoord := grid.Neighbors(center.Coord)[0].Coord
	neighbor, _ := grid.Get(neighborCoord)
	neighbor.Elevation = elevation
	neighbor.Temperature = 0.5
	neighbor.Humidity = 0.5

	return grid, center.Coord, neighborCoord
}

func TestPaintedInfluenceZeroDialLeavesFieldsUntouched(t *testing.T) {
	grid, _, neighborCoord := paintedGridWithNeighbor(0.4)
	params := DefaultParams(1)
	params.PaintedInfluence = 0

	sel := grid.SelectAll()
	applyPaintedInfluence(grid, sel, params)

	neighbor, _ := grid.Get(neighborCoord)
	if neighbor.Elevation != 0.4 {
		t.Errorf("PaintedInfluence=0 changed elevation: got %v, want unchanged 0.4", neighbor.Elevation)
	}
}

func TestPaintedInfluencePullsNeighborPastThresholdTowardRangeCenter(t *testing.T) {
	grid, _, neighborCoord := paintedGridWithNeighbor(0.4)
	params := DefaultParams(1)
	params.PaintedInfluence = 1.0

	sel := grid.SelectAll()
	applyPaintedInfluence(grid, sel, params)

	neighbor, _ := grid.Get(neighborCoord)
	mountainRange := classify.RangesFor(hexmap.BiomeMountain, params.Rules)

	// Inside the range, near its centre: pulling only to the edge would leave
	// the neighbour on the threshold.
	if neighbor.Elevation <= mountainRange.Elevation.Min {
		t.Errorf("expected elevation to be pulled past the mountain threshold %v, got %v", mountainRange.Elevation.Min, neighbor.Elevation)
	}
	center := mountainRange.Elevation.Center()
	if diff := neighbor.Elevation - center; diff > 0.05 || diff < -0.05 {
		t.Errorf("expected elevation at max influence to land near the range center %v, got %v", center, neighbor.Elevation)
	}
}

func TestPaintedInfluenceWeakerDialPullsLessTowardCenter(t *testing.T) {
	grid, _, neighborCoord := paintedGridWithNeighbor(0.4)
	params := DefaultParams(1)
	params.PaintedInfluence = 0.3

	sel := grid.SelectAll()
	applyPaintedInfluence(grid, sel, params)

	neighbor, _ := grid.Get(neighborCoord)
	mountainRange := classify.RangesFor(hexmap.BiomeMountain, params.Rules)
	center := mountainRange.Elevation.Center()

	if neighbor.Elevation <= 0.4 {
		t.Errorf("expected some pull toward the mountain range even at low influence, got %v (was 0.4)", neighbor.Elevation)
	}
	if neighbor.Elevation >= center {
		t.Errorf("expected a weak dial to pull only partway toward the center %v, got %v (which is >= center)", center, neighbor.Elevation)
	}
}

func TestPaintedInfluenceDecaysWithDistance(t *testing.T) {
	grid := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 13, 13)
	all := grid.All()

	var center *hexmap.Cell
	for _, c := range all {
		if len(grid.Neighbors(c.Coord)) == 6 {
			center = c
			break
		}
	}
	center.Biome = hexmap.BiomeMountain
	center.Preserved = true

	near := grid.Neighbors(center.Coord)[0].Coord
	far := near
	for i := 0; i < 2; i++ {
		far = grid.Neighbors(far)[0].Coord
	}

	nearCell, ok1 := grid.Get(near)
	farCell, ok2 := grid.Get(far)
	if !ok1 || !ok2 {
		t.Fatal("expected near/far coordinates to exist in a 13x13 grid")
	}
	nearCell.Elevation = 0.4
	nearCell.Temperature = 0.5
	nearCell.Humidity = 0.5
	farCell.Elevation = 0.4
	farCell.Temperature = 0.5
	farCell.Humidity = 0.5

	params := DefaultParams(1)
	params.PaintedInfluence = 1.0

	sel := grid.SelectAll()
	applyPaintedInfluence(grid, sel, params)

	nearPull := nearCell.Elevation - 0.4
	farPull := farCell.Elevation - 0.4

	if nearPull <= farPull {
		t.Errorf("expected a closer cell to be pulled more than a farther one: nearPull=%v farPull=%v", nearPull, farPull)
	}
}

func TestGenerateFieldsThenClassifyStillMatchesGenerateWithDefaultParams(t *testing.T) {
	gridFields := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 5, 5)
	gridFull := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 5, 5)
	params := DefaultParams(55)
	// The couplings run in Generate but not in GenerateFields.
	params.OrographicEffect = 0
	params.LatitudeStrength = 0

	GenerateFields(gridFields, gridFields.SelectAll(), params)
	if err := Generate(gridFull, gridFull.SelectAll(), params); err != nil {
		t.Fatalf("Generate failed: %v", err)
	}

	for _, c1 := range gridFields.All() {
		c2, _ := gridFull.Get(c1.Coord)
		if c1.Elevation != c2.Elevation || c1.Temperature != c2.Temperature || c1.Humidity != c2.Humidity {
			t.Errorf("environmental fields mismatch at %v: %+v vs %+v", c1.Coord, c1, c2)
		}
	}
}

// int() truncation once made every dial below 0.167 behave like 0.
func TestSmallDialsStillReach(t *testing.T) {
	for _, dial := range []float64{0.05, 0.10, 0.15} {
		if got := influenceRadius(dial); got < 1 {
			t.Errorf("influenceRadius(%v) = %d, want >= 1 (dead zone regressed)", dial, got)
		}
	}
	if got := influenceRadius(0); got != 0 {
		t.Errorf("influenceRadius(0) = %d, want 0 (only 0 disables)", got)
	}
}
