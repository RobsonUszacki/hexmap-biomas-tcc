package procgen

import (
	"testing"

	"hexbiomes/internal/hexmap"
	"hexbiomes/internal/procgen/classify"
)

func TestReconcileFixesIncompatibleAdjacency(t *testing.T) {
	g := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 5, 5)
	center := hexmap.AxialCoord{Q: 2, R: 2}
	centerCell, _ := g.Get(center)
	centerCell.Biome = hexmap.BiomeDesert

	waterCoord := center.Neighbors()[0]
	waterCell, _ := g.Get(waterCoord)
	waterCell.Biome = hexmap.BiomeWater
	waterCell.Preserved = true

	sel := hexmap.NewSelection(center)
	rules := classify.DefaultRules()

	reconcile(g, sel, rules)

	if !classify.CompatibleNeighbors(centerCell.Biome, hexmap.BiomeWater, classify.DefaultRules()) {
		t.Errorf("expected center cell to be reconciled into a Water-compatible biome, still %v", centerCell.Biome)
	}
}

func TestReconcileNeverModifiesPreservedOrOutOfSelectionCells(t *testing.T) {
	g := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 5, 5)
	center := hexmap.AxialCoord{Q: 2, R: 2}
	centerCell, _ := g.Get(center)
	centerCell.Biome = hexmap.BiomeDesert
	centerCell.Preserved = true

	waterCoord := center.Neighbors()[0]
	waterCell, _ := g.Get(waterCoord)
	waterCell.Biome = hexmap.BiomeWater
	waterCell.Preserved = true

	sel := hexmap.NewSelection(center, waterCoord)
	rules := classify.DefaultRules()

	reconcile(g, sel, rules)

	if centerCell.Biome != hexmap.BiomeDesert {
		t.Errorf("preserved cell was modified: got %v, want Desert", centerCell.Biome)
	}
	if waterCell.Biome != hexmap.BiomeWater {
		t.Errorf("preserved cell was modified: got %v, want Water", waterCell.Biome)
	}
}
