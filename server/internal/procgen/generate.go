// Package procgen generates the environmental fields and turns them into
// biomes, regions and rivers.
package procgen

import (
	"hexbiomes/internal/hexmap"
	"hexbiomes/internal/procgen/classify"
	"hexbiomes/internal/procgen/noise"
)

// GenerateFields samples elevation, temperature and humidity for every cell
// in sel without classifying. Preserved cells get them too, so unpainting
// one falls back to what the seed gives there instead of all-zero fields.
func GenerateFields(grid *hexmap.Grid, sel hexmap.Selection, params Params) {
	selected := grid.Selected(sel)
	samplers := newFieldSamplers(grid, params)
	for _, cell := range selected {
		cx, cy := cell.Coord.Add(params.NoiseOrigin).ToCartesian()
		cell.Elevation, cell.Temperature, cell.Humidity = samplers.sample(cx, cy)
	}
}

// paintedNoise is the noise a painted cell had before it was moved toward
// its biome, so the final fit starts from it and not from the blend.
type paintedNoise map[*hexmap.Cell][3]float64

// blendPaintedFields moves each painted cell in sel toward its biome's
// ranges by the integration before the couplings, so a painted mountain
// cools and dries its neighbours only as much as the integration asks; at 0
// they keep the fields they would have unpainted.
func blendPaintedFields(grid *hexmap.Grid, sel hexmap.Selection, params Params) paintedNoise {
	noiseOf := paintedNoise{}
	w := clamp01(params.PaintedInfluence)
	for _, cell := range grid.Selected(sel) {
		if !isPainted(cell) {
			continue
		}
		noiseOf[cell] = [3]float64{cell.Elevation, cell.Temperature, cell.Humidity}
		e, t, h := fitToBiome(cell, params.Rules, false)
		cell.Elevation += (e - cell.Elevation) * w
		cell.Temperature += (t - cell.Temperature) * w
		cell.Humidity += (h - cell.Humidity) * w
	}
	return noiseOf
}

// fitPaintedFields moves the noise of each painted cell in sel into its
// biome's ranges, so the rivers, the 3D view and the hover read a painted
// mountain as high; the noise still varies it within the range. Painted
// cells outside sel keep their fields, as every cell outside sel does.
func fitPaintedFields(noiseOf paintedNoise, rules classify.Rules) {
	for cell, v := range noiseOf {
		cell.Elevation, cell.Temperature, cell.Humidity = v[0], v[1], v[2]
		cell.Elevation, cell.Temperature, cell.Humidity = fitToBiome(cell, rules, false)
	}
}

// fitToBiome maps each field the biome constrains from [0, 1] into its
// range. With keepInRange, a field already inside is left as it is: the map
// is not idempotent, and a fitted field must not be fitted again.
func fitToBiome(cell *hexmap.Cell, rules classify.Rules, keepInRange bool) (elevation, temperature, humidity float64) {
	elevation, temperature, humidity = cell.Elevation, cell.Temperature, cell.Humidity
	ranges := classify.RangesFor(cell.Biome, rules)
	fit := func(has bool, rg classify.Range, v float64) float64 {
		if !has || (keepInRange && rg.Holds(v)) {
			return v
		}
		return rg.Lerp(v)
	}
	return fit(ranges.HasElevation, ranges.Elevation, elevation),
		fit(ranges.HasTemperature, ranges.Temperature, temperature),
		fit(ranges.HasHumidity, ranges.Humidity, humidity)
}

func isPainted(cell *hexmap.Cell) bool {
	return cell.Preserved && cell.Origin == hexmap.OriginManual
}

// coupledCells is every cell of sel but the painted ones, whose fields come
// from their biome. A generated preserved cell is coupled too, so every
// generated cell stores coupled fields and the border can export them as
// they are.
func coupledCells(grid *hexmap.Grid, sel hexmap.Selection) []*hexmap.Cell {
	var cells []*hexmap.Cell
	for _, cell := range grid.Selected(sel) {
		if isPainted(cell) {
			continue
		}
		cells = append(cells, cell)
	}
	return cells
}

type fieldSamplers struct {
	elevationNoise              noise.Sampler
	temperatureNoise            noise.Sampler
	humidityNoise               noise.Sampler
	continentalNoise            *noise.Noise
	warpNoise                   *noise.Noise
	domainWarp                  *noise.Noise
	reliefGain                  float64
	climPersistence             float64
	elevationBandMin            float64
	elevationBandMax            float64
	noiseScale                  float64
	persistence                 float64
	temperatureBias             float64
	humidityBias                float64
	elevationLo                 float64
	elevZoom, tempZoom, humZoom float64
	elevOctaves                 int
	bases                       rawBases
	trend                       trend
	draws                       regionalDraws
	params                      Params
}

func newFieldSamplers(grid *hexmap.Grid, params Params) fieldSamplers {
	// Map-wide mechanisms read the first generation's frame, so expanding
	// keeps the old cells where they were.
	frame := frameGrid(grid, params)
	var continentalNoise *noise.Noise
	if params.Continentality > 0 {
		continentalNoise = noise.New(params.Seed + 5)
	}
	bandMin, bandMax := elevationFieldBand(params.ElevationNoiseKind, params.WorleyBlend)
	return fieldSamplers{
		elevationBandMin: bandMin,
		elevationBandMax: bandMax,
		elevationNoise:   noiseSampler(params.ElevationNoiseKind, params.Seed, params.WorleyBlend),
		temperatureNoise: noise.New(params.Seed + 1),
		humidityNoise:    noise.New(params.Seed + 2),
		continentalNoise: continentalNoise,
		warpNoise:        warpNoiseFor(params),
		domainWarp:       domainWarpFor(params),
		reliefGain:       orOne(params.ReliefGain) * reliefJitterScale(params),
		climPersistence:  climatePersistence(params),
		noiseScale:       effectiveNoiseScale(params),
		persistence:      effectivePersistence(params),
		temperatureBias:  profileBias(params.TemperatureProfile),
		humidityBias:     profileBias(params.HumidityLevel),
		elevationLo:      elevationWindowLo(params),
		elevZoom:         orOne(params.ElevationZoom),
		tempZoom:         orOne(params.TemperatureZoom),
		humZoom:          orOne(params.HumidityZoom),
		elevOctaves:      octavesOr(params.ElevationOctaves, noiseOctaves),
		bases:            rawBasesFor(params),
		trend:            trendFor(frame, params.Seed),
		draws:            regionalDrawsFor(params),
		params:           params,
	}
}

// sample computes the three fields at a cartesian point, before noiseScale.
func (s fieldSamplers) sample(cx, cy float64) (elevation, temperature, humidity float64) {
	x := cx * s.noiseScale
	y := cy * s.noiseScale
	if s.domainWarp != nil {
		// The trends and the latitude still read the true point.
		k := s.params.DomainWarp
		dx := s.domainWarp.Octaves(x*reliefWarpScale, y*reliefWarpScale, 2, 0.5)
		dy := s.domainWarp.Octaves(x*reliefWarpScale+reliefWarpOffset, y*reliefWarpScale+reliefWarpOffset, 2, 0.5)
		x, y = x+k*dx, y+k*dy
	}

	xe, ye := x*s.elevZoom, y*s.elevZoom
	xw, yw := xe, ye
	if s.warpNoise != nil {
		// The octaves only, so the continental mask stays put.
		xw += s.params.ReliefWarp * s.warpNoise.Octaves(xe*reliefWarpScale, ye*reliefWarpScale, 2, 0.5)
		yw += s.params.ReliefWarp * s.warpNoise.Octaves(xe*reliefWarpScale+reliefWarpOffset, ye*reliefWarpScale+reliefWarpOffset, 2, 0.5)
	}
	elevation = normalize(s.elevationNoise.Octaves(xw, yw, s.elevOctaves, s.persistence))
	if s.continentalNoise != nil {
		x2, y2 := xe*continentalNoiseScale, ye*continentalNoiseScale
		mask := normalize(s.continentalNoise.Sample2D(x2, y2))
		// Blend toward the mask rather than add: the octaves keep the local
		// roughness, the mask decides ocean or continent.
		elevation = clamp01(elevation + (mask-elevation)*s.params.Continentality)
	}
	// Spread after the continentality blend, which pulls values back
	// toward the middle.
	t := s.trend.at(cx, cy)
	switch {
	case s.params.RawNoise && s.draws.coastal:
		// ReliefSpan only scales the deviation: the window would move the
		// shore.
		dev := skewed(elevation-0.5, s.params.ReliefSkew) * s.reliefGain
		if spanActive(s.params.ReliefSpan) {
			dev *= s.params.ReliefSpan
		}
		elevation = clamp01(s.params.Rules.WaterLevel + s.params.CoastRise*s.draws.riseScale*coastProfile(t+0.5, s.draws.shore, s.params.CoastShape) + dev)
	default:
		if s.params.RawNoise {
			if s.params.ReliefSkew != 0 {
				elevation = 0.5 + skewed(elevation-0.5, s.params.ReliefSkew)
			}
			elevation = rawField(elevation, s.bases.elev, s.reliefGain)
		} else {
			elevation = spreadFieldBand(elevation, s.elevationBandMin, s.elevationBandMax)
		}
		elevation = clamp01(elevation + s.params.ReliefTrend*s.draws.reliefScale*t)
		elevation = intoWindow(elevation, s.elevationLo, s.params.ReliefSpan)
	}

	// Spread before the bias, so the bias shifts a full-range field.
	temperature = normalize(s.temperatureNoise.Octaves(x*s.tempZoom, y*s.tempZoom, noiseOctaves, s.climPersistence))
	if s.params.RawNoise {
		temperature = rawField(temperature, s.bases.temp, s.params.ClimateGain)
	} else {
		temperature = spreadField(temperature)
	}
	temperature = clamp01(temperature + s.temperatureBias)
	humidity = normalize(s.humidityNoise.Octaves(x*s.humZoom, y*s.humZoom, noiseOctaves, s.climPersistence))
	if s.params.RawNoise {
		humidityGain := s.params.ClimateGain
		if s.params.HumidityGain > 0 {
			humidityGain = s.params.HumidityGain
		}
		humidity = rawField(humidity, s.bases.hum, humidityGain)
	} else {
		humidity = spreadField(humidity)
	}
	humTrend := s.params.HumidityTrend * s.draws.humScale
	humidity = clamp01(humidity + s.humidityBias + humTrend*t)
	return elevation, temperature, humidity
}

func noiseSampler(kind NoiseKind, seed int64, worleyBlend float64) noise.Sampler {
	switch kind {
	case NoiseKindWorley:
		return noise.NewWorley(seed, worleyCellSize)
	case NoiseKindBlend:
		return noise.NewBlend(
			noise.New(seed),
			noise.NewWorley(seed, worleyCellSize),
			worleyBlend,
		)
	default:
		return noise.New(seed)
	}
}

// Six times an elevation feature, at every SpatialVariation (it multiplies
// the scaled coordinates).
const continentalNoiseScale = 1.0 / 6.0

// In scaled coordinates, so SpatialVariation sizes both generators alike.
const worleyCellSize = 1

// Below 1, so the default map has broad regions.
const centeredNoiseScaleFactor = 0.25

// effectiveNoiseScale: from half the centred frequency at 0 to 1.5x at 1.
func effectiveNoiseScale(params Params) float64 {
	factor := centeredNoiseScaleFactor * (0.5 + params.SpatialVariation)
	return noiseScale * factor
}

func effectivePersistence(params Params) float64 {
	shift := params.ReliefIntensity - neutralProfileDial
	return clamp01(noisePersistence + shift)
}

// profileBias maps a 0-1 dial to a shift in [-0.5, 0.5], 0 at 0.5.
func profileBias(dial float64) float64 {
	return dial - neutralProfileDial
}

func clamp01(v float64) float64 {
	if v < 0 {
		return 0
	}
	if v > 1 {
		return 1
	}
	return v
}

// Generate runs the whole pipeline over sel. Only available cells (in sel,
// not preserved) are written; the others act as fixed neighbours.
func Generate(grid *hexmap.Grid, sel hexmap.Selection, params Params) error {
	GenerateFields(grid, sel, params)
	noiseOf := blendPaintedFields(grid, sel, params)
	applyPaintedInfluence(grid, sel, params)
	// Before the orographic coupling: lapse rate and coast correct the
	// temperature a place already has.
	applyLatitudeGradient(grid, sel, params)
	// After the painted influence, so the coupling bends what the paint asked.
	applyOrographicEffect(grid, sel, params)
	// Before the continuity, so the border pulls toward the fields a painted
	// cell keeps, not toward its blend.
	fitPaintedFields(noiseOf, params.Rules)
	// After the coupling: the border's stored fields are already coupled.
	applyBoundaryContinuity(grid, sel, params)
	classifyAvailable(grid, sel, params)
	if err := runRefinementAndValidate(grid, sel, params); err != nil {
		return err
	}
	if len(params.AllowedBiomes) > 0 {
		replaceRemovedBiomes(grid, sel, params.Rules, params.AllowedBiomes)
		grid.IdentifyRegions()
	}
	return nil
}

func classifyAvailable(grid *hexmap.Grid, sel hexmap.Selection, params Params) {
	for _, cell := range grid.Available(sel) {
		cell.Biome = classify.Classify(classify.Fields{
			Elevation:   cell.Elevation,
			Temperature: cell.Temperature,
			Humidity:    cell.Humidity,
		}, params.Rules)
		cell.Origin = hexmap.OriginGenerated
	}
}

// ClassifyFields is the classification half of Generate over fields the
// caller wrote: cmd/realism classifies real climate data with it.
func ClassifyFields(grid *hexmap.Grid, sel hexmap.Selection, rules classify.Rules) {
	params := Params{Rules: rules}
	classifyAvailable(grid, sel, params)
	applyClimateVariants(grid, sel)
	grid.IdentifyRegions()
}

func runRefinementAndValidate(grid *hexmap.Grid, sel hexmap.Selection, params Params) error {
	reconcile(grid, sel, params.Rules)

	// Before IdentifyRegions, so a snowcap is a region of its own.
	applyClimateVariants(grid, sel)

	grid.IdentifyRegions()

	return Validate(grid, sel, params)
}

func normalize(v float64) float64 {
	return clamp01((v + 1) / 2)
}

// The band summed Perlin octaves actually occupy: averaging octaves
// clusters the field around 0.5, leaving the table's extreme rows nearly
// unreachable. Rounded inward from the measured extremes; the tail clamps.
const (
	rawFieldMin = 0.20
	rawFieldMax = 0.80
)

// Fixed anchors rather than the selection's own min/max, so a partial
// regeneration gives each cell the value a whole-map run would.
func spreadField(v float64) float64 {
	return spreadFieldBand(v, rawFieldMin, rawFieldMax)
}

// Worley's distribution is about three times as wide as Perlin's:
// stretching it by Perlin's band buried the map in peaks and basins.
func spreadFieldBand(v, min, max float64) float64 {
	return clamp01((v - min) / (max - min))
}

// Elevation bands measured on the pipeline's output. The width dips at
// mid-blend.
const (
	perlinBandCenter = (rawFieldMin + rawFieldMax) / 2
	worleyBandCenter = 0.568

	perlinBandHalfWidth = (rawFieldMax - rawFieldMin) / 2
	// Swept against the mountain share: a bit more mountainous than Perlin
	// without burying the map.
	worleyBandHalfWidth = 0.36
	// A linear interpolation of the width left no mountains at mid-blend.
	midBandHalfWidth = 0.215
)

func elevationFieldBand(kind NoiseKind, worleyBlend float64) (min, max float64) {
	var w float64
	switch kind {
	case NoiseKindWorley:
		w = 1
	case NoiseKindBlend:
		w = clamp01(worleyBlend)
	default:
		w = 0
	}

	center := perlinBandCenter + (worleyBandCenter-perlinBandCenter)*w
	var half float64
	if w <= 0.5 {
		half = perlinBandHalfWidth + (midBandHalfWidth-perlinBandHalfWidth)*(w/0.5)
	} else {
		half = midBandHalfWidth + (worleyBandHalfWidth-midBandHalfWidth)*((w-0.5)/0.5)
	}
	return center - half, center + half
}
