package procgen

import (
	"testing"

	"hexbiomes/internal/hexmap"
	"hexbiomes/internal/procgen/classify"
)

func TestClimateVariantSubstitutionTable(t *testing.T) {
	for _, tc := range []struct {
		name        string
		biome       hexmap.Biome
		temperature float64
		want        hexmap.Biome
	}{
		{"cold mountain becomes a snow peak", hexmap.BiomeMountain, 0.05, hexmap.BiomeSnowPeak},
		{"mountain exactly at the threshold becomes a snow peak", hexmap.BiomeMountain, SnowPeakMaxTemperature, hexmap.BiomeSnowPeak},
		{"warm mountain stays a mountain", hexmap.BiomeMountain, 0.5, hexmap.BiomeMountain},
		// Sea ice was implemented and removed.
		{"freezing water stays water", hexmap.BiomeWater, 0, hexmap.BiomeWater},
		{"freezing tundra is left alone", hexmap.BiomeTundra, 0, hexmap.BiomeTundra},
		{"freezing plain is left alone", hexmap.BiomePlain, 0, hexmap.BiomePlain},
		{"freezing jungle is left alone", hexmap.BiomeJungle, 0, hexmap.BiomeJungle},
		// Stable, so a second pass cannot cascade.
		{"a snow peak stays a snow peak", hexmap.BiomeSnowPeak, 0, hexmap.BiomeSnowPeak},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got := climateVariant(tc.biome, tc.temperature); got != tc.want {
				t.Errorf("climateVariant(%v, %.2f) = %v, want %v", tc.biome, tc.temperature, got, tc.want)
			}
		})
	}
}

func TestClimateVariantsApplyWhenAdjacencyAllows(t *testing.T) {
	grid := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 5, 5)
	center := hexmap.AxialCoord{Q: 2, R: 2}

	cell, _ := grid.Get(center)
	cell.Biome = hexmap.BiomeMountain
	cell.Temperature = 0

	neighbor, _ := grid.Get(center.Neighbors()[0])
	neighbor.Biome = hexmap.BiomeTundra
	neighbor.Preserved = true

	applyClimateVariants(grid, hexmap.NewSelection(center))

	if cell.Biome != hexmap.BiomeSnowPeak {
		t.Errorf("cold mountain next to tundra = %v, want SnowPeak", cell.Biome)
	}
}

func TestClimateVariantsLeavePreservedCellsAlone(t *testing.T) {
	grid := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 3, 3)
	coord := hexmap.AxialCoord{Q: 1, R: 1}

	cell, _ := grid.Get(coord)
	cell.Biome = hexmap.BiomeMountain
	cell.Temperature = 0
	cell.Preserved = true

	applyClimateVariants(grid, hexmap.NewSelection(coord))

	if cell.Biome != hexmap.BiomeMountain {
		t.Errorf("preserved painted mountain became %v", cell.Biome)
	}
}

// End to end on generated maps.
func TestNoForbiddenAdjacencySurvivesGeneration(t *testing.T) {
	for seed := int64(1); seed <= 30; seed++ {
		grid := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 30, 24)
		params := DefaultParams(seed)
		params.Continentality = 0.6
		params.OrographicEffect = 0.8

		if err := Generate(grid, grid.SelectAll(), params); err != nil {
			t.Fatalf("seed %d: %v", seed, err)
		}
		for _, cell := range grid.All() {
			for _, neighbor := range grid.Neighbors(cell.Coord) {
				if !classify.CompatibleNeighbors(cell.Biome, neighbor.Biome, params.Rules) {
					t.Errorf("seed %d: %v at %v sits next to %v at %v",
						seed, cell.Biome, cell.Coord, neighbor.Biome, neighbor.Coord)
				}
			}
		}
	}
}

// A variant that is always skipped is worse than none.
func TestSnowPeaksScaleWithCold(t *testing.T) {
	count := func(temperatureProfile float64) (snow, mountain int) {
		grid := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 34, 26)
		params := DefaultParams(7)
		params.Continentality = 0.6
		params.TemperatureProfile = temperatureProfile
		params.OrographicEffect = 0.8
		if err := Generate(grid, grid.SelectAll(), params); err != nil {
			t.Fatalf("profile %.2f: %v", temperatureProfile, err)
		}
		for _, cell := range grid.All() {
			switch cell.Biome {
			case hexmap.BiomeSnowPeak:
				snow++
			case hexmap.BiomeMountain:
				mountain++
			}
		}
		return snow, mountain
	}

	neutralSnow, neutralMountain := count(0.5)
	coldSnow, coldMountain := count(0.1)

	if neutralSnow+neutralMountain == 0 || coldSnow+coldMountain == 0 {
		t.Fatal("no high ground on the sampled map; the test would prove nothing")
	}
	if coldSnow <= neutralSnow {
		t.Errorf("a cold map has %d snow peaks against a neutral map's %d: the variant is not "+
			"following temperature", coldSnow, neutralSnow)
	}
	if coldMountain > coldSnow {
		t.Errorf("a map at temperature profile 0.1 left %d plain mountains against %d snow peaks: "+
			"nearly every peak should be snowbound that cold", coldMountain, coldSnow)
	}
}
