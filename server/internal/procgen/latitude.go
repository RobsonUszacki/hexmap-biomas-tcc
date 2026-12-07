package procgen

import (
	"math"

	"hexbiomes/internal/hexmap"
	"hexbiomes/internal/procgen/noise"
)

// applyLatitudeGradient blends temperature toward a north-south gradient,
// an ordering the noise alone lacks (the most common rule among surveyed
// generators, e.g. Azgaar's). A blend, so the noise keeps the local
// variation. Runs before the orographic coupling: a place has a latitude
// before the lapse rate corrects it for height.
func applyLatitudeGradient(grid *hexmap.Grid, sel hexmap.Selection, params Params) {
	if params.LatitudeStrength <= 0 {
		return
	}

	minY, span := latitudeBounds(frameGrid(grid, params))
	if span <= 0 {
		return
	}

	cold, warm := latitudeBand(params.Seed)

	for _, cell := range coupledCells(grid, sel) {
		t := clamp01((latitudeY(cell.Coord.Add(params.NoiseOrigin), grid.Orientation) - minY) / span)
		warmth := latitudeWarmth(t)
		target := cold + (warm-cold)*warmth
		cell.Temperature = clamp01(
			cell.Temperature + (target-cell.Temperature)*params.LatitudeStrength,
		)
	}
}

// latitudeY is the cell's height on screen. The noise space is pointy-top, and
// a flat-top grid is that plane turned 30 degrees, so its vertical is not the
// noise's y.
func latitudeY(c hexmap.AxialCoord, o hexmap.Orientation) float64 {
	x, y := c.ToCartesian()
	if o == hexmap.OrientationFlatTop {
		return x/2 + math.Sqrt(3)/2*y
	}
	return y
}

func latitudeBounds(grid *hexmap.Grid) (minY, span float64) {
	cells := grid.All()
	if len(cells) == 0 {
		return 0, 0
	}
	minY = latitudeY(cells[0].Coord, grid.Orientation)
	maxY := minY
	for _, cell := range cells[1:] {
		y := latitudeY(cell.Coord, grid.Orientation)
		minY, maxY = min(minY, y), max(maxY, y)
	}
	return minY, maxY - minY
}

// latitudeBand draws the width, then a position the width allows, so a map
// can be cold, temperate or the full tundra-to-jungle sweep. Drawing inside
// the allowed range, rather than clamping, avoids pinning bands to an end.
func latitudeBand(seed int64) (cold, warm float64) {
	rnd := noise.DeterministicRand(seed + 9)

	u := float64(rnd(1000)) / 999
	width := minLatitudeBandWidth + (maxLatitudeBandWidth-minLatitudeBandWidth)*u

	cold = (1 - width) * float64(rnd(1000)) / 999
	return cold, cold + width
}

// Above 0, so every map has some north-south ordering. Uniform widths
// matched real climate data better than favouring narrow bands.
const (
	minLatitudeBandWidth = 0.18
	maxLatitudeBandWidth = 0.95
)

// Linear rather than a cosine, which would spend most of a small map on one
// nearly uniform band.
func latitudeWarmth(t float64) float64 {
	return 1 - t
}
