package procgen

import (
	"math"

	"hexbiomes/internal/hexmap"
	"hexbiomes/internal/procgen/noise"
)

func spanActive(span float64) bool { return span > 0 && span < 1 }

func intoWindow(v, lo, span float64) float64 {
	if !spanActive(span) {
		return v
	}
	return lo + v*span
}

// The first two draws belonged to a removed experiment and are still taken,
// so the window keeps the value the recipes were measured with. The middle
// sits at or above sea level, so a narrowed map stays mostly land.
func elevationWindowLo(p Params) float64 {
	rnd := noise.DeterministicRand(p.Seed + 10)
	u := func() float64 { return float64(rnd(1000)) / 999 }
	_, _, eu := u(), u(), u()
	s := p.ReliefSpan
	if !spanActive(s) {
		return 0
	}
	lo := min(max(p.Rules.WaterLevel-s/2, 0), 1-s)
	return lo + (1-s-lo)*eu
}

func orOne(v float64) float64 {
	if v <= 0 {
		return 1
	}
	return v
}

func octavesOr(o, def int) int {
	if o <= 0 {
		return def
	}
	return o
}

// Elevation sits between the water and mountain levels, so the typical
// ground is land.
type rawBases struct{ elev, temp, hum float64 }

func rawBasesFor(p Params) rawBases {
	rnd := noise.DeterministicRand(p.Seed + 12)
	u := func() float64 { return float64(rnd(1000)) / 999 }
	tu, hu, eu := u(), u(), u()
	b := rawBases{temp: tu, hum: hu}
	if p.LatitudeStrength > 0 {
		cold, warm := latitudeBand(p.Seed)
		b.temp = (cold + warm) / 2
	}
	b.elev = p.Rules.WaterLevel + (p.Rules.MountainLevel-p.Rules.WaterLevel)*eu
	if p.ClimateZone > 0 {
		b.temp = climateZoneLevel(p)
	}
	if s := p.HumiditySpan; s > 0 && s < 1 {
		b.hum = 0.5 + s*(hu-0.5)
	}
	return b
}

func rawField(v, base, gain float64) float64 {
	return clamp01(base + (v-0.5)*orOne(gain))
}

// skewed bends a centred deviation: a > 0 gives uplands cut by valleys,
// a < 0 peaks over lowlands. The slope at 0 is 1.
func skewed(d, a float64) float64 {
	if a == 0 {
		return d
	}
	return (1 - math.Exp(-a*d)) / a
}

// All drawn every time, so one knob never moves another's draw.
type regionalDraws struct {
	coastal               bool
	shore                 float64 // shoreline position along the trend axis, 0–1
	humScale, reliefScale float64 // trend multipliers
	riseScale             float64 // CoastRise multiplier
}

// The sea covers roughly this share of a coastal map.
const minShore, maxShore = 0.05, 0.4

func coastProfile(t, shore, shape float64) float64 {
	x := (t - shore) / (1 - shore)
	if x <= 0 || shape <= 0 {
		return x
	}
	return math.Pow(x, shape)
}

func regionalDrawsFor(p Params) regionalDraws {
	rnd := noise.DeterministicRand(p.Seed + 14)
	u := func() float64 { return float64(rnd(1000)) / 999 }
	cu, su, hu, ru, ku := u(), u(), u(), u(), u()
	// Variables, not the constants: constant folding is exact, and the recipes
	// were measured with the float64 subtraction, which differs in the last bit.
	lo, hi := minShore, maxShore
	j := p.TrendJitter
	return regionalDraws{
		coastal:     cu < p.CoastShare,
		shore:       lo + (hi-lo)*su,
		humScale:    1 + j*(2*hu-1),
		reliefScale: 1 + j*(2*ru-1),
		riseScale:   1 + p.CoastRiseJitter*(2*ku-1),
	}
}

func climateZoneLevel(p Params) float64 {
	rnd := noise.DeterministicRand(p.Seed + 17)
	u := float64(rnd(10000)) / 9999
	return clamp01(0.5 + p.ClimateZone*(u-0.5))
}

type trend struct{ dx, dy, lo, span float64 }

func trendFor(grid *hexmap.Grid, seed int64) trend {
	rnd := noise.DeterministicRand(seed + 13)
	a := float64(rnd(360)) * math.Pi / 180
	tr := trend{dx: math.Cos(a), dy: math.Sin(a), lo: math.Inf(1)}
	hi := math.Inf(-1)
	for _, c := range grid.All() {
		x, y := c.Coord.ToCartesian()
		v := x*tr.dx + y*tr.dy
		tr.lo, hi = min(tr.lo, v), max(hi, v)
	}
	tr.span = hi - tr.lo
	return tr
}

// Beyond the frame the ramp holds its edge value.
func (tr trend) at(cx, cy float64) float64 {
	if tr.span <= 0 {
		return 0
	}
	return clamp01((cx*tr.dx+cy*tr.dy-tr.lo)/tr.span) - 0.5
}

func frameGrid(grid *hexmap.Grid, p Params) *hexmap.Grid {
	if p.FrameWidth > 0 && p.FrameHeight > 0 {
		return hexmap.NewRectangularGrid(grid.Orientation, p.FrameWidth, p.FrameHeight)
	}
	return grid
}

// Twice as coarse as the elevation noise; the offset decorrelates the two
// components.
const (
	reliefWarpScale  = 0.5
	reliefWarpOffset = 37.1
)

func warpNoiseFor(p Params) *noise.Noise {
	if p.ReliefWarp == 0 {
		return nil
	}
	return noise.New(p.Seed + 16)
}

func domainWarpFor(p Params) *noise.Noise {
	if p.DomainWarp == 0 {
		return nil
	}
	return noise.New(p.Seed + 11)
}

func climatePersistence(p Params) float64 {
	if p.ClimatePersistence > 0 {
		return p.ClimatePersistence
	}
	return effectivePersistence(p)
}

func coastRange(p Params) int {
	if p.CoastRangeCells > 0 {
		return p.CoastRangeCells
	}
	return maritimeRange
}

func reliefJitterScale(p Params) float64 {
	if p.ReliefJitter <= 0 {
		return 1
	}
	rnd := noise.DeterministicRand(p.Seed + 18)
	u := float64(rnd(10000)) / 9999
	return math.Pow(4, p.ReliefJitter*(2*u-1))
}
