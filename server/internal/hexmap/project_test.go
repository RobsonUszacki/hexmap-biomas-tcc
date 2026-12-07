package hexmap

import (
	"encoding/json"
	"testing"
)

func TestProjectJSONRoundTrip(t *testing.T) {
	original := &Project{Width: 3, Height: 3, Seed: 42, Params: GenerationParams{
		RiverAmount:   0.7,
		AllowedBiomes: []Biome{BiomeWater, BiomePlain, BiomeForest},
	}, Grid: NewRectangularGrid(OrientationPointyTop, 3, 3)}

	target := AxialCoord{Q: 1, R: 1}
	cell, ok := original.Grid.Get(target)
	if !ok {
		t.Fatalf("setup: missing cell at %v", target)
	}
	cell.Biome = BiomeForest
	cell.Elevation = 0.75
	cell.Temperature = 0.5
	cell.Humidity = 0.6
	cell.Origin = OriginManual
	cell.Preserved = true
	regionID := 7
	cell.RegionID = &regionID

	data, err := json.Marshal(original)
	if err != nil {
		t.Fatalf("Marshal failed: %v", err)
	}

	restored := &Project{}
	if err := json.Unmarshal(data, restored); err != nil {
		t.Fatalf("Unmarshal failed: %v", err)
	}

	if restored.Width != original.Width || restored.Height != original.Height {
		t.Errorf("dimensions mismatch: got %dx%d, want %dx%d", restored.Width, restored.Height, original.Width, original.Height)
	}
	if restored.Seed != original.Seed {
		t.Errorf("seed mismatch: got %d, want %d", restored.Seed, original.Seed)
	}
	if restored.Params.RiverAmount != original.Params.RiverAmount {
		t.Errorf("params mismatch: got %+v, want %+v", restored.Params, original.Params)
	}
	if restored.Grid.Len() != original.Grid.Len() {
		t.Fatalf("cell count mismatch: got %d, want %d", restored.Grid.Len(), original.Grid.Len())
	}

	restoredCell, ok := restored.Grid.Get(target)
	if !ok {
		t.Fatalf("restored grid missing cell at %v", target)
	}
	if restoredCell.Biome != BiomeForest {
		t.Errorf("biome mismatch: got %v, want %v", restoredCell.Biome, BiomeForest)
	}
	if restoredCell.Elevation != 0.75 || restoredCell.Temperature != 0.5 || restoredCell.Humidity != 0.6 {
		t.Errorf("environmental fields mismatch: got %+v", restoredCell)
	}
	if !restoredCell.Preserved {
		t.Errorf("preserved flag lost in round trip")
	}
	if restoredCell.Origin != OriginManual {
		t.Errorf("origin mismatch: got %v, want %v", restoredCell.Origin, OriginManual)
	}
	if restoredCell.RegionID == nil || *restoredCell.RegionID != 7 {
		t.Errorf("regionID mismatch: got %v, want 7", restoredCell.RegionID)
	}
}

func TestExpandGrowsGridWithoutTouchingExistingCells(t *testing.T) {
	project := &Project{Width: 3, Height: 3, Seed: 1, Grid: NewRectangularGrid(OrientationPointyTop, 3, 3)}
	target := AxialCoord{Q: 1, R: 1}
	cell, ok := project.Grid.Get(target)
	if !ok {
		t.Fatalf("setup: missing cell at %v", target)
	}
	cell.Biome = BiomeForest
	cell.Elevation = 0.42
	cell.Origin = OriginManual

	project.Expand(0, 0, 2, 2)

	if project.Width != 5 || project.Height != 5 {
		t.Errorf("dimensions not updated: got %dx%d", project.Width, project.Height)
	}
	if project.Grid.Len() != 25 {
		t.Fatalf("expected 25 cells after expansion, got %d", project.Grid.Len())
	}

	restored, ok := project.Grid.Get(target)
	if !ok {
		t.Fatalf("expansion lost existing cell at %v", target)
	}
	if restored.Biome != BiomeForest || restored.Elevation != 0.42 || restored.Origin != OriginManual {
		t.Errorf("existing cell was modified by Expand: %+v", restored)
	}
}

// A shrink happens on the client, which keeps the cells it hides and sends
// them back: growing must not overwrite them.
func TestExpandKeepsHiddenCells(t *testing.T) {
	project := &Project{Width: 2, Height: 2, Seed: 1, Grid: NewRectangularGrid(OrientationPointyTop, 5, 5)}
	target := offsetToAxial(OrientationPointyTop, 4, 4)
	cell, _ := project.Grid.Get(target)
	cell.Biome = BiomeMountain
	cell.Origin = OriginManual

	project.Expand(0, 0, 3, 3)
	restored, ok := project.Grid.Get(target)
	if !ok || project.Grid.Len() != 25 {
		t.Fatalf("cell at %v missing after growing back (%d cells)", target, project.Grid.Len())
	}
	if restored.Biome != BiomeMountain || restored.Origin != OriginManual {
		t.Errorf("cell content lost after shrink+grow: %+v", restored)
	}
}

// Odd counts on the left and on top change which line of hexagons is
// shifted. Each old cell must keep its place in the noise (cell + origin),
// which also keeps its neighbours, and the grid must stay a full rectangle.
func TestExpandLeftAndUpKeepsNoisePosition(t *testing.T) {
	for _, o := range []Orientation{OrientationPointyTop, OrientationFlatTop} {
		project := &Project{Width: 6, Height: 4, Orientation: o, Grid: NewRectangularGrid(o, 6, 4)}
		tag := func(c AxialCoord) float64 { return float64(c.Q*100+c.R) + 0.5 }
		var old []AxialCoord
		for _, c := range project.Grid.All() {
			c.Elevation = tag(c.Coord)
			old = append(old, c.Coord)
		}

		project.Expand(3, 1, 0, 0)
		project.Expand(1, 2, 2, 1)

		if project.Width != 12 || project.Height != 8 || project.Grid.Len() != 96 {
			t.Fatalf("orientation %d: got %dx%d with %d cells", o, project.Width, project.Height, project.Grid.Len())
		}
		origin := project.Params.NoiseOrigin()
		col0, row0 := axialToOffset(o, origin)
		for _, c := range project.Grid.All() {
			col, row := axialToOffset(o, c.Coord.Add(origin))
			if col < col0 || col >= col0+12 || row < row0 || row >= row0+8 {
				t.Fatalf("orientation %d: cell %v outside the rectangle", o, c.Coord)
			}
		}
		for _, noisePos := range old {
			cell, ok := project.Grid.Get(AxialCoord{Q: noisePos.Q - origin.Q, R: noisePos.R - origin.R})
			if !ok || cell.Elevation != tag(noisePos) {
				t.Fatalf("orientation %d: old cell at noise position %v moved or lost", o, noisePos)
			}
		}
		if _, ok := project.Grid.Get(AxialCoord{}); !ok {
			t.Errorf("orientation %d: the corner is not the cell (0, 0)", o)
		}
	}
}

func TestProjectJSONRoundTripEmptyCellHasNoBiome(t *testing.T) {
	original := &Project{Width: 2, Height: 2, Seed: 1, Grid: NewRectangularGrid(OrientationPointyTop, 2, 2)}

	data, err := json.Marshal(original)
	if err != nil {
		t.Fatalf("Marshal failed: %v", err)
	}

	restored := &Project{}
	if err := json.Unmarshal(data, restored); err != nil {
		t.Fatalf("Unmarshal failed: %v", err)
	}

	for _, c := range restored.Grid.All() {
		if c.Biome != BiomeNone {
			t.Errorf("expected empty biome for untouched cell %v, got %v", c.Coord, c.Biome)
		}
	}
}

// 0 is a real setting and must survive a round trip.
func TestUnmarshalProfileDialsPreserveExplicitZero(t *testing.T) {
	explicit := []byte(`{
		"width": 2,
		"height": 2,
		"orientation": 0,
		"seed": 7,
		"params": {
			"humidityLevel": 0,
			"spatialVariation": 0
		},
		"cells": []
	}`)

	restored := &Project{}
	if err := json.Unmarshal(explicit, restored); err != nil {
		t.Fatalf("Unmarshal failed: %v", err)
	}

	dials := map[string]float64{
		"humidityLevel":    restored.Params.HumidityLevel,
		"spatialVariation": restored.Params.SpatialVariation,
	}
	for name, got := range dials {
		if got != 0 {
			t.Errorf("%s: expected explicit 0 to survive round trip, got %v", name, got)
		}
	}
}
