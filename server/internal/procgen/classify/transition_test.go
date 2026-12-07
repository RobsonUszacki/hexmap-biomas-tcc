package classify

import (
	"testing"

	"hexbiomes/internal/hexmap"
)

func TestCompatibleNeighborsSameBiomeAlwaysCompatible(t *testing.T) {
	r := DefaultRules()
	for _, b := range hexmap.FixedBiomes {
		if !CompatibleNeighbors(b, b, r) {
			t.Errorf("biome %v should always be compatible with itself", b)
		}
	}
}

func TestCompatibleNeighborsBiomeNoneAlwaysCompatible(t *testing.T) {
	r := DefaultRules()
	if !CompatibleNeighbors(hexmap.BiomeNone, hexmap.BiomeDesert, r) {
		t.Error("BiomeNone should be compatible with any biome")
	}
	if !CompatibleNeighbors(hexmap.BiomeWater, hexmap.BiomeNone, r) {
		t.Error("any biome should be compatible with BiomeNone")
	}
}

// Under the default table: the cold row against the hot one.
func TestCompatibleNeighborsRejectsWideTemperatureGaps(t *testing.T) {
	r := DefaultRules()
	incompatible := [][2]hexmap.Biome{
		{hexmap.BiomeTundra, hexmap.BiomeDesert},
		{hexmap.BiomeTundra, hexmap.BiomeJungle},
		{hexmap.BiomeTundra, hexmap.BiomeSwamp},
		{hexmap.BiomeTaiga, hexmap.BiomeDesert},
		{hexmap.BiomeTaiga, hexmap.BiomeJungle},
		{hexmap.BiomeTaiga, hexmap.BiomeSwamp},
	}
	for _, pair := range incompatible {
		if CompatibleNeighbors(pair[0], pair[1], r) {
			t.Errorf("expected %v and %v to be incompatible: their temperature ranges are far apart", pair[0], pair[1])
		}
		if CompatibleNeighbors(pair[1], pair[0], r) {
			t.Errorf("expected %v and %v to be incompatible (reversed order)", pair[1], pair[0])
		}
	}
}

// Swamp and Desert skip the Jungle column between them.
func TestCompatibleNeighborsRejectsWideHumidityGaps(t *testing.T) {
	r := DefaultRules()
	if CompatibleNeighbors(hexmap.BiomeSwamp, hexmap.BiomeDesert, r) {
		t.Error("Swamp and Desert sit at opposite ends of the hot row with Jungle between them; " +
			"skipping that column asserts a moisture discontinuity the map cannot justify")
	}
	if CompatibleNeighbors(hexmap.BiomeDesert, hexmap.BiomeSwamp, r) {
		t.Error("the rule must be symmetric")
	}
}

// Deliberately allowed, unlike the earlier fixed list: coastal deserts are
// common (Namib, Atacama). Water makes no humidity claim, so no
// special case is needed.
func TestCompatibleNeighborsAllowsCoastalDesert(t *testing.T) {
	r := DefaultRules()
	if !CompatibleNeighbors(hexmap.BiomeWater, hexmap.BiomeDesert, r) {
		t.Error("a desert meeting the sea is ordinary geography and must be allowed")
	}
}

// Neighbouring rows are common on any map: they must stay compatible.
func TestCompatibleNeighborsAllowsAdjacentTableCells(t *testing.T) {
	r := DefaultRules()
	compatible := [][2]hexmap.Biome{
		{hexmap.BiomeForest, hexmap.BiomePlain},
		{hexmap.BiomeWater, hexmap.BiomeSwamp},
		{hexmap.BiomePlain, hexmap.BiomeDesert},
		{hexmap.BiomeJungle, hexmap.BiomeDesert},
		{hexmap.BiomeJungle, hexmap.BiomeSwamp},
		{hexmap.BiomeTundra, hexmap.BiomeTaiga},
	}
	for _, pair := range compatible {
		if !CompatibleNeighbors(pair[0], pair[1], r) {
			t.Errorf("expected %v and %v to be compatible neighbors", pair[0], pair[1])
		}
	}
}

// Deriving the rule from the table was meant to make it correct, not to
// loosen it.
func TestDerivedRuleReproducesTheOriginalListMinusCoastalDesert(t *testing.T) {
	r := DefaultRules()
	for _, pair := range [][2]hexmap.Biome{
		{hexmap.BiomeTundra, hexmap.BiomeDesert},
		{hexmap.BiomeTaiga, hexmap.BiomeDesert},
		{hexmap.BiomeSwamp, hexmap.BiomeDesert},
	} {
		if CompatibleNeighbors(pair[0], pair[1], r) {
			t.Errorf("%v/%v was in the original forbidden list and must stay forbidden under the default table",
				pair[0], pair[1])
		}
	}
	if !CompatibleNeighbors(hexmap.BiomeWater, hexmap.BiomeDesert, r) {
		t.Error("Water/Desert is the one pair the rewrite deliberately drops")
	}
}

func TestCompatibleNeighborsTreatsClimatelessBiomesAsCompatible(t *testing.T) {
	r := DefaultRules()
	for _, b := range hexmap.FixedBiomes {
		if !CompatibleNeighbors(hexmap.BiomeMountain, b, r) {
			t.Errorf("plain Mountain claims neither temperature nor humidity and must be compatible with %v", b)
		}
		if !CompatibleNeighbors(hexmap.BiomeWater, b, r) {
			t.Errorf("Water claims neither temperature nor humidity and must be compatible with %v", b)
		}
		if !CompatibleNeighbors(hexmap.BiomeSnowPeak, b, r) {
			t.Errorf("SnowPeak is a cold Mountain and must be compatible with %v", b)
		}
	}
}

// A table with Desert in the cold row makes Tundra/Desert realistic (the
// Gobi borders tundra): the rule follows the table.
func TestCompatibleNeighborsFollowsAReconfiguredTable(t *testing.T) {
	r := DefaultRules()
	if CompatibleNeighbors(hexmap.BiomeTundra, hexmap.BiomeDesert, r) {
		t.Fatal("with the default table Desert is hot, so Tundra/Desert must be incompatible")
	}

	cold := DefaultRules()
	cold.TemperatureBands = []TemperatureBand{
		{
			MaxTemperature: 0.5,
			Bands: []MoistureBand{
				{MaxHumidity: 0.5, Biome: hexmap.BiomeDesert},
				{MaxHumidity: 1, Biome: hexmap.BiomeTundra},
			},
		},
		{
			MaxTemperature: 1,
			Bands: []MoistureBand{
				{MaxHumidity: 0.5, Biome: hexmap.BiomePlain},
				{MaxHumidity: 1, Biome: hexmap.BiomeJungle},
			},
		},
	}
	if !CompatibleNeighbors(hexmap.BiomeTundra, hexmap.BiomeDesert, cold) {
		t.Error("with Desert moved into the cold row, Tundra/Desert is a cold desert bordering tundra " +
			"and must be allowed — the rule has to follow the configured table")
	}
}

func TestBestCompatibleBiomePicksNeighborCompatibleAlternative(t *testing.T) {
	r := DefaultRules()
	f := Fields{Elevation: 0.5, Temperature: 0.9, Humidity: 0.1}
	got := BestCompatibleBiome(f, r, []hexmap.Biome{hexmap.BiomeTundra})
	if !CompatibleNeighbors(got, hexmap.BiomeTundra, r) {
		t.Errorf("BestCompatibleBiome returned %v, which is still incompatible with Tundra", got)
	}
}
