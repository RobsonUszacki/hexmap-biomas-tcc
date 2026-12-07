package procgen

import (
	"testing"

	"hexbiomes/internal/hexmap"
)

func TestValidateRejectsIncompatibleNeighborBiomes(t *testing.T) {
	grid := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 4, 4)
	all := grid.All()

	var a, b *hexmap.Cell
	for _, cell := range all {
		neighbors := grid.Neighbors(cell.Coord)
		if len(neighbors) > 0 {
			a = cell
			b = neighbors[0]
			break
		}
	}
	if a == nil || b == nil {
		t.Fatal("expected to find two adjacent cells in a 4x4 grid")
	}

	// Non-preserved, so Validate's loop over Available inspects it.
	a.Biome = hexmap.BiomeWater
	b.Biome = hexmap.BiomeDesert
	b.Preserved = true

	sel := grid.SelectAll()
	params := DefaultParams(1)

	if err := Validate(grid, sel, params); err == nil {
		t.Error("expected Validate to reject adjacent Water/Desert cells, got nil error")
	}
}

func TestValidatePassesForCompatibleNeighborBiomes(t *testing.T) {
	grid := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 4, 4)
	all := grid.All()

	var a, b *hexmap.Cell
	for _, cell := range all {
		neighbors := grid.Neighbors(cell.Coord)
		if len(neighbors) > 0 {
			a = cell
			b = neighbors[0]
			break
		}
	}
	if a == nil || b == nil {
		t.Fatal("expected to find two adjacent cells in a 4x4 grid")
	}

	for _, cell := range all {
		cell.Biome = hexmap.BiomePlain
		cell.Preserved = true
	}
	a.Biome = hexmap.BiomeForest
	a.Preserved = false
	b.Biome = hexmap.BiomePlain

	sel := grid.SelectAll()
	params := DefaultParams(1)

	if err := Validate(grid, sel, params); err != nil {
		t.Errorf("expected Validate to pass for compatible neighbor biomes, got error: %v", err)
	}
}
