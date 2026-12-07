package classify

import (
	"testing"

	"hexbiomes/internal/hexmap"
)

func TestLowElevationClassifiesAsWater(t *testing.T) {
	r := DefaultRules()
	b := Classify(Fields{Elevation: 0.1, Temperature: 0.5, Humidity: 0.5}, r)
	if b != hexmap.BiomeWater {
		t.Errorf("expected BiomeWater for low elevation, got %v", b)
	}
}

func TestHighElevationClassifiesAsMountain(t *testing.T) {
	r := DefaultRules()
	b := Classify(Fields{Elevation: 0.95, Temperature: 0.5, Humidity: 0.5}, r)
	if b != hexmap.BiomeMountain {
		t.Errorf("expected BiomeMountain for high elevation, got %v", b)
	}
}

func TestColdTemperatureClassifiesAsTundra(t *testing.T) {
	r := DefaultRules()
	b := Classify(Fields{Elevation: 0.5, Temperature: 0.1, Humidity: 0.5}, r)
	if b != hexmap.BiomeTundra {
		t.Errorf("expected BiomeTundra for cold temperature, got %v", b)
	}
}

// Desert needs heat as well as dryness.
func TestLowHumidityClassifiesAsDesert(t *testing.T) {
	r := DefaultRules()
	b := Classify(Fields{Elevation: 0.5, Temperature: 0.95, Humidity: 0.1}, r)
	if b != hexmap.BiomeDesert {
		t.Errorf("expected BiomeDesert for hot, low-humidity fields, got %v", b)
	}
}

func TestLowHumidityAtLukewarmTemperatureClassifiesAsPlain(t *testing.T) {
	r := DefaultRules()
	b := Classify(Fields{Elevation: 0.5, Temperature: 0.5, Humidity: 0.1}, r)
	if b != hexmap.BiomePlain {
		t.Errorf("expected BiomePlain for lukewarm, low-humidity fields, got %v", b)
	}
}

func TestHighHumidityClassifiesAsForestOrSwamp(t *testing.T) {
	r := DefaultRules()
	b := Classify(Fields{Elevation: 0.5, Temperature: 0.7, Humidity: 0.9}, r)
	if b != hexmap.BiomeForest && b != hexmap.BiomeSwamp {
		t.Errorf("expected BiomeForest or BiomeSwamp for high humidity, got %v", b)
	}
}

func TestMidRangeFieldsClassifyAsPlain(t *testing.T) {
	r := DefaultRules()
	b := Classify(Fields{Elevation: 0.5, Temperature: 0.5, Humidity: 0.45}, r)
	if b != hexmap.BiomePlain {
		t.Errorf("expected BiomePlain for mid-range fields, got %v", b)
	}
}

func TestColdAndWetClassifiesAsTaiga(t *testing.T) {
	r := DefaultRules()
	b := Classify(Fields{Elevation: 0.5, Temperature: 0.1, Humidity: 0.9}, r)
	if b != hexmap.BiomeTaiga {
		t.Errorf("expected BiomeTaiga for cold and wet fields, got %v", b)
	}
}

func TestHotAndWetClassifiesAsSwamp(t *testing.T) {
	r := DefaultRules()
	b := Classify(Fields{Elevation: 0.5, Temperature: 0.95, Humidity: 0.9}, r)
	if b != hexmap.BiomeSwamp {
		t.Errorf("expected BiomeSwamp for hot and wet fields, got %v", b)
	}
}

func TestHotAndMediumHumidityClassifiesAsJungle(t *testing.T) {
	r := DefaultRules()
	b := Classify(Fields{Elevation: 0.5, Temperature: 0.95, Humidity: 0.45}, r)
	if b != hexmap.BiomeJungle {
		t.Errorf("expected BiomeJungle for hot, medium-humidity fields, got %v", b)
	}
}

func TestRangesForMatchClassifyOverGrid(t *testing.T) {
	r := DefaultRules()
	const steps = 25
	for ei := 0; ei <= steps; ei++ {
		for ti := 0; ti <= steps; ti++ {
			for hi := 0; hi <= steps; hi++ {
				f := Fields{
					Elevation:   float64(ei) / steps,
					Temperature: float64(ti) / steps,
					Humidity:    float64(hi) / steps,
				}
				b := Classify(f, r)
				ranges := RangesFor(b, r)

				if ranges.HasElevation && !inRange(ranges.Elevation, f.Elevation) {
					t.Fatalf("biome %v classified at elevation %.3f outside its range %+v (fields %+v)", b, f.Elevation, ranges.Elevation, f)
				}
				if ranges.HasTemperature && !inRange(ranges.Temperature, f.Temperature) {
					t.Fatalf("biome %v classified at temperature %.3f outside its range %+v (fields %+v)", b, f.Temperature, ranges.Temperature, f)
				}
				if ranges.HasHumidity && !inRange(ranges.Humidity, f.Humidity) {
					t.Fatalf("biome %v classified at humidity %.3f outside its range %+v (fields %+v)", b, f.Humidity, ranges.Humidity, f)
				}
			}
		}
	}
}

// A biome in two cells makes RangesFor report the union, and Range.Lerp
// could remap a painted cell's reference outside the biome.
func TestDefaultRulesNeverRepeatsABiome(t *testing.T) {
	r := DefaultRules()
	seen := make(map[hexmap.Biome]bool)
	for _, row := range r.TemperatureBands {
		for _, band := range row.Bands {
			if seen[band.Biome] {
				t.Errorf("biome %v appears in more than one table cell", band.Biome)
			}
			seen[band.Biome] = true
		}
	}
}

// Lerp into a biome's range must reclassify to that biome, or a painted
// cell's continuity reference drifts. raw=1 is excluded: Range is
// [Min,Max).
func TestRangesForLerpReclassifiesToSameBiome(t *testing.T) {
	r := DefaultRules()
	const steps = 10
	for _, row := range r.TemperatureBands {
		for _, band := range row.Bands {
			b := band.Biome
			ranges := RangesFor(b, r)
			for i := 0; i < steps; i++ {
				for j := 0; j < steps; j++ {
					rawT := float64(i) / steps
					rawH := float64(j) / steps
					f := Fields{
						Elevation:   (r.WaterLevel + r.MountainLevel) / 2,
						Temperature: ranges.Temperature.Lerp(rawT),
						Humidity:    ranges.Humidity.Lerp(rawH),
					}
					if got := Classify(f, r); got != b {
						t.Fatalf("biome %v: Lerp(rawT=%.2f, rawH=%.2f) into range %+v reclassified as %v instead", b, rawT, rawH, ranges, got)
					}
				}
			}
		}
	}
}

// A missed elevation gate must score below any land biome: before the fix,
// reconcile turned a Swamp at elevation 0.261 into Water (1 cell in 400
// seeds).
func TestAffinityRespectsTheElevationGate(t *testing.T) {
	rules := DefaultRules()
	land := Fields{Elevation: rules.WaterLevel + 0.01, Temperature: 0.5, Humidity: 0.5}
	if Affinity(land, rules, hexmap.BiomeWater) >= Affinity(land, rules, hexmap.BiomePlain) {
		t.Errorf("a cell just above the water line scores Water above Plain")
	}
	land.Elevation = rules.MountainLevel - 0.01
	if Affinity(land, rules, hexmap.BiomeMountain) >= Affinity(land, rules, hexmap.BiomePlain) {
		t.Errorf("a cell just below the mountain line scores Mountain above Plain")
	}
	// The penalty orders gated candidates by distance rather than
	// disqualifying them.
	far := Fields{Elevation: rules.WaterLevel + 0.3, Temperature: 0.5, Humidity: 0.5}
	if Affinity(far, rules, hexmap.BiomeWater) >= Affinity(Fields{Elevation: rules.WaterLevel + 0.01}, rules, hexmap.BiomeWater) {
		t.Errorf("a cell further from the water line scores Water no lower")
	}
}

// Max is inclusive at 1, the top of the field.
func inRange(rg Range, v float64) bool {
	if rg.Max >= 1 {
		return v >= rg.Min && v <= rg.Max
	}
	return v >= rg.Min && v < rg.Max
}
