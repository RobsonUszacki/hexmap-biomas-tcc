package procgen

import (
	"testing"

	"hexbiomes/internal/hexmap"
	"hexbiomes/internal/procgen/classify"
)

// borderedSelection leaves the centre cell out of the selection: a fixed
// neighbour just outside a regenerated area.
func borderedSelection(borderElevation float64) (*hexmap.Grid, hexmap.AxialCoord, hexmap.Selection) {
	grid := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 9, 9)

	// By coordinate: a cell from grid.All() made the tests depend on map order.
	border, _ := grid.Get(hexmap.AxialCoord{Q: 2, R: 4})
	border.Biome = hexmap.BiomePlain
	border.Origin = hexmap.OriginGenerated
	border.Elevation = borderElevation
	border.Temperature = 0.5
	border.Humidity = 0.5

	sel := make(hexmap.Selection)
	for _, c := range grid.All() {
		if c.Coord != border.Coord {
			sel[c.Coord] = true
		}
	}
	return grid, border.Coord, sel
}

func TestBoundaryContinuityZeroDialLeavesFieldsUntouched(t *testing.T) {
	grid, borderCoord, sel := borderedSelection(0.9)
	params := DefaultParams(1)
	params.RegionContinuity = 0

	target := grid.Neighbors(borderCoord)[0]
	target.Elevation = 0.2

	applyBoundaryContinuity(grid, sel, params)

	if target.Elevation != 0.2 {
		t.Errorf("RegionContinuity=0 changed elevation: got %v, want unchanged 0.2", target.Elevation)
	}
}

func TestBoundaryContinuityPullsTowardActualBorderValue(t *testing.T) {
	grid, borderCoord, sel := borderedSelection(0.9)
	params := DefaultParams(1)
	params.RegionContinuity = 1.0

	target := grid.Neighbors(borderCoord)[0]
	target.Elevation = 0.2

	applyBoundaryContinuity(grid, sel, params)

	// The border's actual elevation, not a biome-range centre: terrain continues
	// instead of jumping to a target shared by every mountain.
	if target.Elevation <= 0.2 {
		t.Errorf("expected boundary continuity to raise the neighbor's elevation toward 0.9, got %v", target.Elevation)
	}
}

func TestBoundaryContinuityDecaysWithDistance(t *testing.T) {
	grid, borderCoord, sel := borderedSelection(0.9)
	params := DefaultParams(1)
	params.RegionContinuity = 1.0

	near := grid.Neighbors(borderCoord)[0]
	far := near
	for i := 0; i < 2; i++ {
		far = grid.Neighbors(far.Coord)[0]
	}
	near.Elevation = 0.2
	far.Elevation = 0.2

	applyBoundaryContinuity(grid, sel, params)

	nearPull := near.Elevation - 0.2
	farPull := far.Elevation - 0.2
	if nearPull <= farPull {
		t.Errorf("expected a closer cell to be pulled more than a farther one: nearPull=%v farPull=%v", nearPull, farPull)
	}
}

func TestBoundaryContinuityNeverModifiesPreservedOrOutsideCells(t *testing.T) {
	grid, borderCoord, sel := borderedSelection(0.9)
	params := DefaultParams(1)
	params.RegionContinuity = 1.0

	borderBefore, _ := grid.Get(borderCoord)
	beforeElevation := borderBefore.Elevation

	applyBoundaryContinuity(grid, sel, params)

	borderAfter, _ := grid.Get(borderCoord)
	if borderAfter.Elevation != beforeElevation {
		t.Errorf("boundary cell elevation changed: got %v, want unchanged %v", borderAfter.Elevation, beforeElevation)
	}
}

func TestBoundaryContinuityUsesPreservedInteriorCellsToo(t *testing.T) {
	grid := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 9, 9)

	var center *hexmap.Cell
	for _, c := range grid.All() {
		if len(grid.Neighbors(c.Coord)) == 6 {
			center = c
			break
		}
	}
	center.Biome = hexmap.BiomeMountain
	center.Preserved = true
	center.Elevation = 0.95
	center.Temperature = 0.5
	center.Humidity = 0.5

	// The preserved centre is still excluded from Available, so it acts as a
	// fixed reference.
	sel := grid.SelectAll()
	params := DefaultParams(1)
	params.RegionContinuity = 1.0

	target := grid.Neighbors(center.Coord)[0]
	target.Elevation = 0.2

	applyBoundaryContinuity(grid, sel, params)

	if target.Elevation <= 0.2 {
		t.Errorf("expected a preserved interior cell to also act as a boundary source, got elevation %v (was 0.2)", target.Elevation)
	}
}

// A painted cell outside the selection can hold fields from before it was
// painted, outside its biome's range; as a reference it must be remapped, or
// a low painted Mountain would pull its neighbours down.
func TestBoundaryContinuityRemapsPaintedCellIntoItsBiomeRange(t *testing.T) {
	grid := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 9, 9)

	var center *hexmap.Cell
	for _, c := range grid.All() {
		if len(grid.Neighbors(c.Coord)) == 6 {
			center = c
			break
		}
	}
	center.Biome = hexmap.BiomeMountain
	center.Preserved = true
	center.Origin = hexmap.OriginManual
	// Deliberately outside Mountain's range.
	center.Elevation = 0.1
	center.Temperature = 0.5
	center.Humidity = 0.5

	sel := grid.SelectAll()
	params := DefaultParams(1)
	params.RegionContinuity = 1.0

	target := grid.Neighbors(center.Coord)[0]
	target.Elevation = 0.2

	applyBoundaryContinuity(grid, sel, params)

	mountainRange := classify.RangesFor(hexmap.BiomeMountain, params.Rules)
	if target.Elevation < mountainRange.Elevation.Min {
		t.Errorf("expected the painted cell's exported elevation to be remapped into Mountain's range [%v,1], but neighbor only reached %v (raw noise 0.1 would have pulled it down, not up)", mountainRange.Elevation.Min, target.Elevation)
	}

	if center.Elevation != 0.1 {
		t.Errorf("boundaryFieldsFor must not mutate the source cell's stored Elevation: got %v, want unchanged 0.1", center.Elevation)
	}
}

// A painted cell Generate already fitted to its biome is not fitted again:
// the remap would push a mountain's height toward the top of the range.
func TestBoundaryContinuityKeepsFittedPaintedFields(t *testing.T) {
	rules := DefaultParams(1).Rules
	mountain := classify.RangesFor(hexmap.BiomeMountain, rules)
	cell := &hexmap.Cell{Biome: hexmap.BiomeMountain, Origin: hexmap.OriginManual, Preserved: true,
		Elevation: mountain.Elevation.Lerp(0.3), Temperature: 0.5, Humidity: 0.5}

	elevation, _, _ := boundaryFieldsFor(cell, rules)
	if elevation != cell.Elevation {
		t.Errorf("fitted painted elevation %v exported as %v", cell.Elevation, elevation)
	}
}

// A generated cell's fields already sit in its biome's range: remapping
// would shift them.
func TestBoundaryContinuityDoesNotRemapGeneratedCells(t *testing.T) {
	grid, borderCoord, _ := borderedSelection(0.42)
	border, _ := grid.Get(borderCoord)
	border.Biome = hexmap.BiomeMountain // origin stays OriginGenerated

	elevation, temperature, humidity := boundaryFieldsFor(border, DefaultParams(1).Rules)
	if elevation != 0.42 || temperature != border.Temperature || humidity != border.Humidity {
		t.Errorf("expected a generated cell's fields to be exported unchanged, got elevation=%v temperature=%v humidity=%v", elevation, temperature, humidity)
	}
}
