package procgen

import (
	"testing"

	"hexbiomes/internal/hexmap"
)

func TestNeutralDialsMatchUnshiftedDefaults(t *testing.T) {
	params := DefaultParams(1)
	if got, want := effectiveNoiseScale(params), centeredNoiseScale(params); got != want {
		t.Errorf("neutral SpatialVariation should scale NoiseScale by the centered factor: got %v, want %v", got, want)
	}
	if got := effectivePersistence(params); got != noisePersistence {
		t.Errorf("neutral ReliefIntensity changed Persistence: got %v, want unchanged %v", got, noisePersistence)
	}
	if got := profileBias(params.TemperatureProfile); got != 0 {
		t.Errorf("neutral TemperatureProfile produced a nonzero bias: got %v, want 0", got)
	}
	if got := profileBias(params.HumidityLevel); got != 0 {
		t.Errorf("neutral HumidityLevel produced a nonzero bias: got %v, want 0", got)
	}
}

func TestReliefIntensityRaisesPersistenceTowardOne(t *testing.T) {
	params := DefaultParams(1)
	params.ReliefIntensity = 1.0
	if got := effectivePersistence(params); got <= noisePersistence {
		t.Errorf("high ReliefIntensity should raise Persistence above the base %v, got %v", noisePersistence, got)
	}
}

func TestReliefIntensityLowersPersistenceTowardZero(t *testing.T) {
	params := DefaultParams(1)
	params.ReliefIntensity = 0.0
	if got := effectivePersistence(params); got >= noisePersistence {
		t.Errorf("low ReliefIntensity should lower Persistence below the base %v, got %v", noisePersistence, got)
	}
}

// The dial is centred well below the raw noiseScale.
func centeredNoiseScale(params Params) float64 {
	return noiseScale * centeredNoiseScaleFactor
}

func TestSpatialVariationRaisesNoiseScale(t *testing.T) {
	params := DefaultParams(1)
	params.SpatialVariation = 1.0
	if got, center := effectiveNoiseScale(params), centeredNoiseScale(params); got <= center {
		t.Errorf("high SpatialVariation should raise NoiseScale above the centered %v, got %v", center, got)
	}
}

func TestSpatialVariationLowersNoiseScale(t *testing.T) {
	params := DefaultParams(1)
	params.SpatialVariation = 0.0
	if got, center := effectiveNoiseScale(params), centeredNoiseScale(params); got >= center {
		t.Errorf("low SpatialVariation should lower NoiseScale below the centered %v, got %v", center, got)
	}
}

func TestSpatialVariationKeepsItsSpan(t *testing.T) {
	params := DefaultParams(1)
	params.SpatialVariation = 0.0
	low := effectiveNoiseScale(params)
	params.SpatialVariation = 1.0
	high := effectiveNoiseScale(params)
	if got := high / low; got != 3 {
		t.Errorf("dial span changed: got %v, want 3", got)
	}
}

func TestTemperatureProfileShiftsGeneratedFieldsWarmer(t *testing.T) {
	coldGrid := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 6, 6)
	warmGrid := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 6, 6)

	coldParams := DefaultParams(9)
	coldParams.TemperatureProfile = 0.1

	warmParams := DefaultParams(9)
	warmParams.TemperatureProfile = 0.9

	GenerateFields(coldGrid, coldGrid.SelectAll(), coldParams)
	GenerateFields(warmGrid, warmGrid.SelectAll(), warmParams)

	var coldSum, warmSum float64
	cells := coldGrid.All()
	for _, c := range cells {
		coldSum += c.Temperature
		warm, _ := warmGrid.Get(c.Coord)
		warmSum += warm.Temperature
	}
	avgCold := coldSum / float64(len(cells))
	avgWarm := warmSum / float64(len(cells))

	if avgWarm <= avgCold {
		t.Errorf("expected TemperatureProfile=0.9 to average warmer than 0.1: got avgWarm=%v avgCold=%v", avgWarm, avgCold)
	}
}

func TestHumidityLevelShiftsGeneratedFieldsWetter(t *testing.T) {
	dryGrid := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 6, 6)
	wetGrid := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 6, 6)

	dryParams := DefaultParams(9)
	dryParams.HumidityLevel = 0.1

	wetParams := DefaultParams(9)
	wetParams.HumidityLevel = 0.9

	GenerateFields(dryGrid, dryGrid.SelectAll(), dryParams)
	GenerateFields(wetGrid, wetGrid.SelectAll(), wetParams)

	var drySum, wetSum float64
	cells := dryGrid.All()
	for _, c := range cells {
		drySum += c.Humidity
		wet, _ := wetGrid.Get(c.Coord)
		wetSum += wet.Humidity
	}
	avgDry := drySum / float64(len(cells))
	avgWet := wetSum / float64(len(cells))

	if avgWet <= avgDry {
		t.Errorf("expected HumidityLevel=0.9 to average wetter than 0.1: got avgWet=%v avgDry=%v", avgWet, avgDry)
	}
}

func TestGeneratedFieldsStayWithinZeroOneAfterProfileBias(t *testing.T) {
	grid := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 8, 8)
	params := DefaultParams(3)
	params.TemperatureProfile = 1.0
	params.HumidityLevel = 1.0

	GenerateFields(grid, grid.SelectAll(), params)

	for _, c := range grid.All() {
		if c.Temperature < 0 || c.Temperature > 1 {
			t.Errorf("cell %v temperature out of [0,1]: %v", c.Coord, c.Temperature)
		}
		if c.Humidity < 0 || c.Humidity > 1 {
			t.Errorf("cell %v humidity out of [0,1]: %v", c.Coord, c.Humidity)
		}
	}
}
