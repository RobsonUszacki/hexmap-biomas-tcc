package procgen

import (
	"fmt"
	"math"
	"testing"

	"hexbiomes/internal/hexmap"
)

func rowTemperatures(t *testing.T, params Params) (top, bottom float64) {
	t.Helper()
	grid := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 30, 24)
	sel := grid.SelectAll()
	if err := Generate(grid, sel, params); err != nil {
		t.Fatalf("Generate: %v", err)
	}

	minY, span := latitudeBounds(grid)
	maxY := minY + span
	var topSum, botSum float64
	var topN, botN int
	for _, cell := range grid.All() {
		_, y := cell.Coord.ToCartesian()
		switch {
		case y-minY < (maxY-minY)*0.15:
			topSum += cell.Temperature
			topN++
		case maxY-y < (maxY-minY)*0.15:
			botSum += cell.Temperature
			botN++
		}
	}
	if topN == 0 || botN == 0 {
		t.Fatal("grid produced no top/bottom rows to compare")
	}
	return topSum / float64(topN), botSum / float64(botN)
}

func TestLatitudeStrengthZeroLeavesTemperatureUntouched(t *testing.T) {
	grid := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 20, 16)
	params := DefaultParams(7)
	params.LatitudeStrength = 0
	sel := grid.SelectAll()

	GenerateFields(grid, sel, params)
	before := make(map[hexmap.AxialCoord]float64, grid.Len())
	for _, cell := range grid.All() {
		before[cell.Coord] = cell.Temperature
	}

	applyLatitudeGradient(grid, sel, params)

	for _, cell := range grid.All() {
		if cell.Temperature != before[cell.Coord] {
			t.Fatalf("LatitudeStrength=0 changed temperature at %v: got %v, want %v",
				cell.Coord, cell.Temperature, before[cell.Coord])
		}
	}
}

func TestLatitudeSinglePoleGradesWarmToCold(t *testing.T) {
	params := DefaultParams(11)
	params.LatitudeStrength = 1

	top, bottom := rowTemperatures(t, params)
	if top <= bottom {
		t.Errorf("single-pole gradient: top row (%.3f) should be warmer than bottom (%.3f)", top, bottom)
	}
}

func TestLatitudeGradientNeverModifiesPaintedCells(t *testing.T) {
	grid := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 12, 10)
	params := DefaultParams(3)
	params.LatitudeStrength = 1
	sel := grid.SelectAll()
	GenerateFields(grid, sel, params)

	preserved := make(map[hexmap.AxialCoord]float64)
	for i, cell := range grid.All() {
		if i%5 != 0 {
			continue
		}
		cell.Preserved, cell.Origin = true, hexmap.OriginManual
		preserved[cell.Coord] = cell.Temperature
	}

	applyLatitudeGradient(grid, sel, params)

	for coord, want := range preserved {
		cell, _ := grid.Get(coord)
		if cell.Temperature != want {
			t.Errorf("preserved cell %v had temperature changed: got %v, want %v", coord, cell.Temperature, want)
		}
	}
}

// The gradient reads the grid's bounds, not the selection's, so a patch
// shows no seam.
func TestLatitudeGradientIsSelectionIndependent(t *testing.T) {
	params := DefaultParams(23)
	params.LatitudeStrength = 1

	full := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 20, 16)
	fullSel := full.SelectAll()
	GenerateFields(full, fullSel, params)
	applyLatitudeGradient(full, fullSel, params)

	partial := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 20, 16)
	patch := hexmap.Selection{}
	for _, cell := range partial.All() {
		if cell.Coord.Q >= 4 && cell.Coord.Q <= 8 {
			patch[cell.Coord] = true
		}
	}
	GenerateFields(partial, patch, params)
	applyLatitudeGradient(partial, patch, params)

	for coord := range patch {
		a, _ := full.Get(coord)
		b, _ := partial.Get(coord)
		if a.Temperature != b.Temperature {
			t.Fatalf("cell %v differs between full and partial generation: %v vs %v",
				coord, a.Temperature, b.Temperature)
		}
	}
}

// Before the band, every map swept the whole climate table.
func TestLatitudeBandVariesWithSeed(t *testing.T) {
	seen := make(map[string]bool)
	for seed := int64(1); seed <= 60; seed++ {
		cold, warm := latitudeBand(seed)
		seen[fmt.Sprintf("%.2f-%.2f", cold, warm)] = true
	}
	if len(seen) < 40 {
		t.Errorf("60 seeds produced only %d distinct bands, want a varied draw", len(seen))
	}
}

func TestLatitudeBandStaysInsideTheField(t *testing.T) {
	for seed := int64(1); seed <= 500; seed++ {
		cold, warm := latitudeBand(seed)
		if cold < 0 || warm > 1 {
			t.Fatalf("seed %d: band %.4f-%.4f leaves [0,1]", seed, cold, warm)
		}
		if warm <= cold {
			t.Fatalf("seed %d: band %.4f-%.4f is not ordered", seed, cold, warm)
		}
		if width := warm - cold; width < minLatitudeBandWidth-1e-9 || width > maxLatitudeBandWidth+1e-9 {
			t.Fatalf("seed %d: band width %.4f outside [%.2f, %.2f]",
				seed, width, minLatitudeBandWidth, maxLatitudeBandWidth)
		}
	}
}

// The ends used to mirror each other, so a cold edge implied an equally hot
// one.
func TestLatitudeBandEndsAreNotOpposites(t *testing.T) {
	asymmetric := 0
	for seed := int64(1); seed <= 300; seed++ {
		cold, warm := latitudeBand(seed)
		if math.Abs(warm-(1-cold)) > 0.05 {
			asymmetric++
		}
	}
	if asymmetric < 240 {
		t.Errorf("only %d of 300 bands were asymmetric, want the ends to be independent", asymmetric)
	}
}

// An earlier version clamped overflowing windows and pinned an end on 59%
// of seeds.
func TestLatitudeBandsRarelyPinToAnExtreme(t *testing.T) {
	pinned := 0
	const n = 1000
	for seed := int64(1); seed <= n; seed++ {
		cold, warm := latitudeBand(seed)
		if cold <= 0.001 || warm >= 0.999 {
			pinned++
		}
	}
	if pinned > n/20 {
		t.Errorf("%d of %d seeds pinned an end to an extreme, want well under 5%%", pinned, n)
	}
}

func TestLatitudeProducesBothSweepingAndRegionalMaps(t *testing.T) {
	sweeping, regional := 0, 0
	const n = 120
	for seed := int64(1); seed <= n; seed++ {
		grid := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 30, 24)
		params := DefaultParams(seed)
		if err := Generate(grid, grid.SelectAll(), params); err != nil {
			t.Fatalf("seed %d: %v", seed, err)
		}
		counts := make(map[hexmap.Biome]int)
		for _, cell := range grid.All() {
			counts[cell.Biome]++
		}
		threshold := grid.Len() / 20
		freezing := counts[hexmap.BiomeTundra]+counts[hexmap.BiomeTaiga]+counts[hexmap.BiomeSnowPeak] > threshold
		tropical := counts[hexmap.BiomeJungle]+counts[hexmap.BiomeSwamp]+counts[hexmap.BiomeDesert] > threshold
		switch {
		case freezing && tropical:
			sweeping++
		case freezing || tropical:
			regional++
		}
	}
	if sweeping == 0 {
		t.Error("no seed produced a map spanning both freezing and tropical climates; the full sweep must stay reachable")
	}
	if regional == 0 {
		t.Error("every seed spanned both extremes; a map should also be able to be just a cold or just a warm region")
	}
	if sweeping < n/5 || regional < n/5 {
		t.Errorf("unbalanced: %d sweeping and %d regional maps out of %d", sweeping, regional, n)
	}
}

// The gradient follows the screen's vertical in both orientations: in a
// flat-top grid it used to run 30 degrees off, warming one top corner.
func TestLatitudeGradientIsVerticalInBothOrientations(t *testing.T) {
	for _, o := range []hexmap.Orientation{hexmap.OrientationPointyTop, hexmap.OrientationFlatTop} {
		grid := hexmap.NewRectangularGrid(o, 30, 24)
		minY, span := latitudeBounds(grid)
		var warmX, coldX float64
		var nWarm, nCold int
		for _, c := range grid.All() {
			x, _ := c.Coord.ToCartesian()
			if o == hexmap.OrientationFlatTop {
				x = 1.5 * float64(c.Coord.Q)
			}
			switch w := latitudeWarmth(clamp01((latitudeY(c.Coord, o) - minY) / span)); {
			case w > 0.85:
				warmX += x
				nWarm++
			case w < 0.15:
				coldX += x
				nCold++
			}
		}
		if nWarm == 0 || nCold == 0 {
			t.Fatalf("%v: no warm or cold rows", o)
		}
		// Warm and cold rows span the same columns instead of sitting in
		// opposite corners.
		if d := math.Abs(warmX/float64(nWarm) - coldX/float64(nCold)); d > 3 {
			t.Errorf("%v: warm and cold rows centred %.1f apart horizontally", o, d)
		}
	}
}
