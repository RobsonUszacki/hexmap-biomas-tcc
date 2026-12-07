package procgen

import (
	"testing"

	"hexbiomes/internal/hexmap"
)

func TestContinentalityZeroLeavesElevationUnchanged(t *testing.T) {
	gridOff := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 10, 10)
	gridZero := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 10, 10)

	paramsOff := DefaultParams(7)
	paramsZero := DefaultParams(7)
	paramsZero.Continentality = 0

	GenerateFields(gridOff, gridOff.SelectAll(), paramsOff)
	GenerateFields(gridZero, gridZero.SelectAll(), paramsZero)

	for _, c1 := range gridOff.All() {
		c2, _ := gridZero.Get(c1.Coord)
		if c1.Elevation != c2.Elevation {
			t.Fatalf("Continentality=0 changed elevation at %v: %v vs %v", c1.Coord, c1.Elevation, c2.Elevation)
		}
	}
}

func TestContinentalityIsDeterministic(t *testing.T) {
	gridA := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 12, 12)
	gridB := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 12, 12)

	params := DefaultParams(99)
	params.Continentality = 0.8

	GenerateFields(gridA, gridA.SelectAll(), params)
	GenerateFields(gridB, gridB.SelectAll(), params)

	for _, c1 := range gridA.All() {
		c2, _ := gridB.Get(c1.Coord)
		if c1.Elevation != c2.Elevation {
			t.Fatalf("same seed/params produced different elevation at %v: %v vs %v", c1.Coord, c1.Elevation, c2.Elevation)
		}
	}
}

func TestContinentalityKeepsElevationInRange(t *testing.T) {
	grid := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 12, 12)
	params := DefaultParams(3)
	params.Continentality = 1.0

	GenerateFields(grid, grid.SelectAll(), params)

	for _, c := range grid.All() {
		if c.Elevation < 0 || c.Elevation > 1 {
			t.Fatalf("elevation out of [0,1] at %v: %v", c.Coord, c.Elevation)
		}
	}
}

// countWaterTransitions: how fragmented water and land are along a line.
func countWaterTransitions(grid *hexmap.Grid, waterLevel float64, length int) int {
	transitions := 0
	prevIsWater := false
	first := true
	coord := hexmap.AxialCoord{Q: 0, R: 0}
	for i := 0; i < length; i++ {
		cell, ok := grid.Get(coord)
		if !ok {
			break
		}
		isWater := cell.Elevation < waterLevel
		if !first && isWater != prevIsWater {
			transitions++
		}
		prevIsWater = isWater
		first = false
		coord = hexmap.AxialCoord{Q: coord.Q, R: coord.R + 1}
	}
	return transitions
}

func TestContinentalityReducesWaterFragmentation(t *testing.T) {
	const size = 48
	const lineLength = 48
	// At the octaves' midpoint, so the line crosses it often enough to compare.
	waterLevel := 0.5
	seeds := []int64{1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12}

	totalWithout, totalWith := 0, 0
	for _, seed := range seeds {
		gridWithout := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, size, size)
		gridWith := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, size, size)

		paramsWithout := DefaultParams(seed)
		paramsWithout.Rules.WaterLevel = waterLevel
		paramsWith := DefaultParams(seed)
		paramsWith.Rules.WaterLevel = waterLevel
		paramsWith.Continentality = 1.0

		GenerateFields(gridWithout, gridWithout.SelectAll(), paramsWithout)
		GenerateFields(gridWith, gridWith.SelectAll(), paramsWith)

		totalWithout += countWaterTransitions(gridWithout, waterLevel, lineLength)
		totalWith += countWaterTransitions(gridWith, waterLevel, lineLength)
	}

	if totalWith >= totalWithout {
		t.Errorf("expected Continentality=1.0 to reduce water/land transitions on average: without=%d with=%d", totalWithout, totalWith)
	}
}
