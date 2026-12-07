package procgen

import (
	"hexbiomes/internal/hexmap"
	"hexbiomes/internal/procgen/classify"
)

// NoiseKind selects the elevation generator; temperature and humidity are
// always Perlin.
type NoiseKind int

const (
	NoiseKindPerlin NoiseKind = iota
	NoiseKindWorley
	NoiseKindBlend
)

const (
	noiseScale       = 0.15
	noiseOctaves     = 4
	noisePersistence = 0.5
)

// Params is every input of the generation pipeline. The 0-1 dials are
// neutral at 0.5 and the couplings are off at 0.
type Params struct {
	Seed int64

	// WorleyBlend is the Worley weight of NoiseKindBlend.
	ElevationNoiseKind NoiseKind
	WorleyBlend        float64

	// Shift the whole field (see profileBias).
	TemperatureProfile float64
	HumidityLevel      float64
	// ReliefIntensity raises the noise persistence: rougher elevation.
	ReliefIntensity float64
	// SpatialVariation raises the noise frequency: smaller regions.
	SpatialVariation float64

	Rules classify.Rules
	// AllowedBiomes (empty: all) changes only the cells of the biomes left
	// out: the rest of the map is what every biome would give
	// (replaceRemovedBiomes).
	AllowedBiomes []hexmap.Biome

	// PaintedInfluence: how strongly and how far a painted cell pulls the
	// fields around it toward its biome (influence.go).
	PaintedInfluence float64

	// LatitudeStrength: a north-south temperature gradient.
	LatitudeStrength float64

	// OrographicEffect: lapse rate, rain shadow and maritime moderation.
	OrographicEffect float64

	// Continentality: a coarse elevation mask, so water forms a few large
	// bodies. Off by default: on a 40-cell grid it often lifts the whole map
	// above WaterLevel.
	Continentality float64

	// RegionContinuity: a regeneration's border pulls the new cells toward
	// the fields just outside it, so the terrain continues (boundary.go).
	RegionContinuity float64

	// The regional mode, tuned by cmd/realism: it makes one map of small
	// hexagons a single region instead of the whole climate table.
	// Zero reads as neutral.
	//
	// ReliefSpan: share of the elevation range one map covers (span.go).
	ReliefSpan float64

	// Per-field noise frequency multipliers: below 1, larger features.
	ElevationZoom, TemperatureZoom, HumidityZoom float64
	// Zooming in drops detail below the cell size; more octaves restore it.
	ElevationOctaves         int
	LapseScale, CoastalScale float64
	RainShadowScale          float64

	// RawNoise keeps each field as a deviation around a base level drawn per
	// map, instead of stretching it to [0,1] (spreadField).
	RawNoise                bool
	ClimateGain, ReliefGain float64
	// Total rise across the map, in a direction drawn per map.
	HumidityTrend, ReliefTrend float64
	// A CoastShare of maps are a stretch of coast: sea on the low side, land
	// rising by CoastRise with exponent CoastShape (coastProfile).
	CoastShare, CoastRise, CoastShape float64
	// ReliefSkew > 0: uplands cut by valleys; < 0: peaks over lowlands.
	ReliefSkew  float64
	TrendJitter float64
	// ReliefWarp: domain warping of the elevation, bent ridges.
	ReliefWarp float64
	// MaritimeToBase pulls the coast toward the map's base temperature
	// instead of 0.5.
	MaritimeToBase bool
	// ClimateZone: each map's temperature level, drawn within ClimateZone/2
	// of 0.5. ZoneLapse replaces LapseScale when set.
	ClimateZone, ZoneLapse float64
	// HumidityGain > 0 replaces ClimateGain for humidity.
	HumidityGain float64
	// HumiditySpan narrows the range of each map's humidity level.
	HumiditySpan float64
	// ClimatePersistence and CoastRangeCells replace the climate fields'
	// persistence and maritimeRange when set; DomainWarp bends every field's
	// coordinates, not only the elevation's.
	ClimatePersistence float64
	CoastRangeCells    int
	DomainWarp         float64
	// ReliefJitter: relief amplitude varies per map by up to 4^ReliefJitter.
	ReliefJitter    float64
	CoastRiseJitter float64
	// The grid of the first generation: map-wide mechanisms stay laid out
	// over it, so expanding leaves the old cells unchanged. 0: the grid.
	FrameWidth, FrameHeight int
	// NoiseOrigin is added to a cell's coordinate wherever its absolute
	// position is read (the noise, the latitude); the frame lies in that
	// shifted space (hexmap.GenerationParams).
	NoiseOrigin hexmap.AxialCoord
}

const neutralProfileDial = 0.5

func DefaultParams(seed int64) Params {
	return Params{
		Seed:               seed,
		ElevationNoiseKind: NoiseKindPerlin,
		WorleyBlend:        0,
		TemperatureProfile: neutralProfileDial,
		HumidityLevel:      neutralProfileDial,
		ReliefIntensity:    neutralProfileDial,
		SpatialVariation:   neutralProfileDial,
		Rules:              classify.DefaultRules(),
		// Half strength: the fields are related, but the noise still decides
		// most of each cell.
		OrographicEffect: 0.5,
		LatitudeStrength: 0.5,
		ReliefSpan:       1,
		ElevationZoom:    1, TemperatureZoom: 1, HumidityZoom: 1,
		ElevationOctaves: 4,
		LapseScale:       1, CoastalScale: 1, RainShadowScale: 1,
	}
}
