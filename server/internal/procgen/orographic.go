package procgen

import (
	"hexbiomes/internal/hexmap"
	"hexbiomes/internal/procgen/noise"
)

// applyOrographicEffect couples the independently sampled fields: lapse
// rate, maritime moderation, rain shadow and maritime humidity. The lapse
// and the shadow only subtract, so their mean is added back (the
// *Recentre constants): the coupling redistributes the fields instead of
// sliding the map colder and drier. Water is elevation below WaterLevel:
// this runs before classification.
func applyOrographicEffect(grid *hexmap.Grid, sel hexmap.Selection, params Params) {
	if params.OrographicEffect <= 0 {
		return
	}

	reach := coastRange(params)
	dist := waterDistance(grid, params.Rules.WaterLevel, reach)
	wind := windDirection(params.Seed)
	coastal := orOne(params.CoastalScale)
	moderateTo := neutralProfileDial
	if params.RawNoise && params.MaritimeToBase {
		moderateTo = rawBasesFor(params).temp
	}

	for _, cell := range coupledCells(grid, sel) {
		d, nearCoast := dist[cell.Coord]
		falloff := 0.0
		if nearCoast {
			falloff = coastalFalloff(d, reach)
		}

		// Renormalized above the water line, so raising WaterLevel does not
		// make every land cell read as high.
		var above float64
		if cell.Elevation > params.Rules.WaterLevel && params.Rules.WaterLevel < 1 {
			above = (cell.Elevation - params.Rules.WaterLevel) / (1 - params.Rules.WaterLevel)
		}

		temperature := cell.Temperature - (above*lapseRateWeight-lapseRecentre)*params.OrographicEffect*orOne(params.LapseScale)
		if params.ZoneLapse > 0 {
			temperature = cell.Temperature - params.ZoneLapse*above*params.OrographicEffect
		}
		if nearCoast {
			// On what the lapse left, toward the middle: softens a cold coast and
			// a hot one alike.
			pull := maritimeModerationWeight * falloff * params.OrographicEffect * coastal
			temperature += (moderateTo - temperature) * pull
		}
		cell.Temperature = clamp01(temperature)

		dryness := rainShadowDryness(grid, cell.Coord, wind, params)
		humidityShift := -(dryness*rainShadowWeight - rainShadowRecentre)
		// Rescaled around its own mean, so the recentring holds.
		humidityShift -= (orOne(params.RainShadowScale) - 1) * rainShadowWeight * (dryness - meanShadowDryness)
		if nearCoast {
			humidityShift += maritimeWeight * falloff
		}
		humidityShift += (coastal - 1) * maritimeWeight * (falloff - meanCoastalFalloff)
		cell.Humidity = clamp01(cell.Humidity + humidityShift*params.OrographicEffect)
	}
}

// Each term's largest shift at OrographicEffect 1: well below 1, so the
// noise still decides most of each cell. lapseRateWeight was calibrated
// against real climate data (cmd/realism).
const (
	lapseRateWeight  = 0.20
	rainShadowWeight = 0.25
	maritimeWeight   = 0.30
	// A fraction of the remaining distance, not a shift: hence larger.
	maritimeModerationWeight = 0.45
)

// Mean shifts at dial 1 over land, measured once rather than taken from the
// current grid, so a partial regeneration gives each cell what a whole-map
// run would. Each is a weight times a measured mean, so retuning a weight
// keeps the recentring right.
const (
	meanHeightAboveWater = 0.339
	meanShadowDryness    = 0.579
	meanCoastalFalloff   = 0.152

	lapseRecentre      = lapseRateWeight * meanHeightAboveWater
	rainShadowRecentre = rainShadowWeight*meanShadowDryness - maritimeWeight*meanCoastalFalloff
)

// Calibrated against real climate data; changing it needs
// meanCoastalFalloff re-measured.
const maritimeRange = 6

func coastalFalloff(steps, r int) float64 {
	return 1 - float64(steps)/float64(r)
}

// Far enough to find the range a cell sits behind, not the next one.
const rainShadowSteps = 5

// Near the measured p90 of a walk's climb.
const fullShadowClimb = 0.18

// The wind comes from the seed: which flank is dry is a property of the
// map, not a control. Along a hex axis the upwind walk is a straight line.
func windDirection(seed int64) hexmap.AxialCoord {
	rnd := noise.DeterministicRand(seed + 7)
	return hexmap.AxialCoord{}.Neighbors()[rnd(6)]
}

// rainShadowDryness keeps the largest climb above the upwind walk's running
// low, so only the lee of a range dries (the Atacama behind the Andes).
func rainShadowDryness(grid *hexmap.Grid, coord hexmap.AxialCoord, wind hexmap.AxialCoord, params Params) float64 {
	start, ok := grid.Get(coord)
	if !ok {
		return 0
	}

	step := hexmap.AxialCoord{Q: -wind.Q, R: -wind.R}

	lowest := start.Elevation
	climb := 0.0
	at := coord
	for i := 0; i < rainShadowSteps; i++ {
		at = at.Add(step)
		cell, ok := grid.Get(at)
		if !ok {
			break
		}
		if cell.Elevation < lowest {
			lowest = cell.Elevation
			continue
		}
		if rise := cell.Elevation - lowest; rise > climb {
			climb = rise
		}
	}

	// Normalized by a climb a walk realistically finds, not the whole band,
	// which left the shadow too weak to show.
	band := params.Rules.MountainLevel - params.Rules.WaterLevel
	if band <= 0 {
		return 0
	}
	return clamp01(climb / (band * fullShadowClimb))
}

func waterDistance(grid *hexmap.Grid, waterLevel float64, r int) map[hexmap.AxialCoord]int {
	return WaterDistance(grid, func(c *hexmap.Cell) bool { return c.Elevation < waterLevel }, r)
}

// WaterDistance returns the distance of every land cell within r steps of
// water.
func WaterDistance(grid *hexmap.Grid, isWater func(*hexmap.Cell) bool, r int) map[hexmap.AxialCoord]int {
	dist := make(map[hexmap.AxialCoord]int)
	var frontier []hexmap.AxialCoord

	for _, cell := range grid.All() {
		if isWater(cell) {
			frontier = append(frontier, cell.Coord)
		}
	}

	for step := 1; step <= r && len(frontier) > 0; step++ {
		var next []hexmap.AxialCoord
		for _, coord := range frontier {
			for _, neighbor := range grid.Neighbors(coord) {
				if isWater(neighbor) {
					continue
				}
				if _, seen := dist[neighbor.Coord]; seen {
					continue
				}
				dist[neighbor.Coord] = step
				next = append(next, neighbor.Coord)
			}
		}
		frontier = next
	}
	return dist
}
