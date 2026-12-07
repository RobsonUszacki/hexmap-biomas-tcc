package procgen

import (
	"math"

	"hexbiomes/internal/hexmap"
)

const (
	maxDominantShare = 0.7
	variedSeedTries  = 8
)

// VariedSeed redraws a map whose most common biome covers more than
// maxDominantShare of a blank frame: the recipes were measured against
// varied real regions, where one-biome maps are rarer. The probe ignores
// painted cells, so painting does not change the pick.
func VariedSeed(grid *hexmap.Grid, p Params) int64 {
	frame := frameGrid(grid, p)
	seed := p.Seed
	best, bestShare := seed, 2.0
	sel := frame.SelectAll()
	for k := range variedSeedTries {
		p.Seed = seed + int64(k)<<32
		probe := hexmap.NewGrid(frame.Orientation)
		for _, c := range frame.All() {
			probe.Set(&hexmap.Cell{Coord: c.Coord})
		}
		if Generate(probe, sel, p) != nil {
			continue
		}
		counts := make(map[hexmap.Biome]int)
		top := 0
		for _, c := range probe.All() {
			counts[c.Biome]++
			top = max(top, counts[c.Biome])
		}
		share := float64(top) / float64(probe.Len())
		if share < bestShare {
			best, bestShare = p.Seed, share
		}
		if share <= maxDominantShare {
			break
		}
	}
	return best
}

const DefaultTemperature = 0.5

// AppParams returns the recipe for temperature dial t: the 10 km regional
// recipe (cmd/realism -refine -regional, out/clima10km/), with the climate
// fields interpolated toward the cold and warm recipes. Those were refined
// with the relief, coast and rivers held at the temperate recipe, so a seed
// keeps its layout across the dial. ok is false outside [0,1].
//
// The panel's fields are overwritten by the request; their values here
// must match the panel's defaults (TestAppParamsAgreeWithPanelDefaults).
func AppParams(seed int64, t float64) (Params, bool) {
	p := DefaultParams(seed)
	if math.IsNaN(t) || t < 0 || t > 1 {
		return p, false
	}
	p.TemperatureProfile = 0.6
	p.SpatialVariation = 0.25
	p.Rules.WaterLevel = 0.25512773534274885
	p.Rules.MountainLevel = 0.7416666666666667
	p.LatitudeStrength = 0.16445969122372522
	p.OrographicEffect = 1
	p.Continentality = 0.27811277859955075
	p.ReliefSpan = 0.7438782569538407
	p.ElevationZoom = 1.1198720990258748
	p.TemperatureZoom = 0.1407336405103202
	p.HumidityZoom = 0.16277969228752134
	p.ElevationOctaves = 8
	p.CoastalScale = 0.9218444336297988
	p.RainShadowScale = 0.24852886257185236
	p.RawNoise = true
	p.ClimateGain = 0.9472447704543967
	p.ReliefGain = 3.1828957551917236
	p.HumidityTrend = 0.2819962565410683
	p.ReliefTrend = 0.2150040054036514
	p.CoastShare = 0.7
	p.CoastRise = 0.6833141309351691
	p.CoastShape = 0.47231458855934166
	p.ReliefSkew = 2.0317943735509925
	p.TrendJitter = 0.49579339392982535
	p.ReliefWarp = 0.35
	p.ClimateZone = 0.3
	p.ZoneLapse = 0.53
	p.HumidityGain = 2.3414116843022548
	p.HumiditySpan = 0.65
	p.ClimatePersistence = 0.4
	p.CoastRangeCells = 10
	p.DomainWarp = 1
	p.ReliefJitter = 0.5
	// lerp is exact at both ends, so 0, 0.5 and 1 give the recipes' values.
	lerp := func(a, b, k float64) float64 { return a*(1-k) + b*k }
	if t <= DefaultTemperature {
		k := t / DefaultTemperature
		p.TemperatureProfile = lerp(0.3, p.TemperatureProfile, k)
		p.ZoneLapse = lerp(0.3, p.ZoneLapse, k)
		p.HumiditySpan = lerp(0.4166666666666667, p.HumiditySpan, k)
		p.ClimateGain = lerp(1.15557810378773, p.ClimateGain, k)
		p.HumidityTrend = lerp(0.18199625654106832, p.HumidityTrend, k)
	} else {
		k := (t - DefaultTemperature) / (1 - DefaultTemperature)
		p.TemperatureProfile = lerp(p.TemperatureProfile, 0.8, k)
		p.HumiditySpan = lerp(p.HumiditySpan, 0.5333333333333333, k)
		p.LatitudeStrength = lerp(p.LatitudeStrength, 0.24779302455705854, k)
		p.HumidityTrend = lerp(p.HumidityTrend, 0.3819962565410683, k)
		p.ClimateZone = lerp(p.ClimateZone, 0.13333333333333333, k)
	}
	return p, true
}
