package procgen

import (
	"sort"
	"testing"

	"hexbiomes/internal/hexmap"
)

// High ground must cool relative to low ground: the lapse rate is
// recentred, so an absolute check would test the recentring constant.
func TestOrographicEffectCoolsAndDriesHighGround(t *testing.T) {
	grid := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 20, 20)
	sel := grid.SelectAll()

	base := DefaultParams(42)
	GenerateFields(grid, sel, base)

	before := make(map[hexmap.AxialCoord]hexmap.Cell, grid.Len())
	for _, cell := range grid.All() {
		before[cell.Coord] = *cell
	}

	params := base
	params.OrographicEffect = 1
	dist := waterDistance(grid, params.Rules.WaterLevel, maritimeRange)
	applyOrographicEffect(grid, sel, params)

	// The change, not the final value, removes the starting noise. Inland only:
	// maritime moderation is tested apart.
	var highDelta, lowDelta float64
	var highN, lowN int
	for _, cell := range grid.All() {
		prev := before[cell.Coord]
		if prev.Elevation <= params.Rules.WaterLevel {
			continue
		}
		if _, coastal := dist[cell.Coord]; coastal {
			continue
		}
		delta := cell.Temperature - prev.Temperature
		switch {
		case prev.Elevation > 0.6:
			highDelta += delta
			highN++
		case prev.Elevation < 0.4:
			lowDelta += delta
			lowN++
		}
	}
	if highN == 0 || lowN == 0 {
		t.Fatalf("sample lacks high (%d) or low (%d) inland cells; test proves nothing", highN, lowN)
	}

	highMean, lowMean := highDelta/float64(highN), lowDelta/float64(lowN)
	if highMean >= lowMean {
		t.Errorf("high ground did not cool relative to low ground: high %+.4f, low %+.4f", highMean, lowMean)
	}

	// Big enough to cross a classification band.
	if gap := lowMean - highMean; gap < 0.05 {
		t.Errorf("lapse rate spread only %.4f between high and low ground; too small to classify differently", gap)
	}
}

// Hand-built elevation, so the test is about the coupling, not about a seed
// producing a coastline.
func TestOrographicEffectWetsCoasts(t *testing.T) {
	grid := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 12, 1)
	sel := grid.SelectAll()

	params := DefaultParams(1)
	params.OrographicEffect = 1

	row := grid.All()
	// At the water line: counts as land with zero height, so the rain shadow
	// contributes nothing.
	land := params.Rules.WaterLevel
	for _, cell := range row {
		cell.Elevation = land
		if cell.Coord == (hexmap.AxialCoord{}) { // the leftmost cell
			cell.Elevation = params.Rules.WaterLevel - 0.01
		}
		cell.Humidity = 0.5
	}

	dist := waterDistance(grid, params.Rules.WaterLevel, maritimeRange)
	if len(dist) == 0 {
		t.Fatal("no cell registered as coastal next to an explicit water cell")
	}

	applyOrographicEffect(grid, sel, params)

	byDist := make(map[int]float64)
	for _, cell := range grid.All() {
		if d, ok := dist[cell.Coord]; ok {
			byDist[d] = cell.Humidity
		}
	}
	// The baseline is a cell with no maritime bonus: the recentring shifts coast
	// and inland alike, so only the difference is under test.
	var baseline float64
	var haveBaseline bool
	for _, cell := range grid.All() {
		if _, coastal := dist[cell.Coord]; coastal || cell.Elevation < params.Rules.WaterLevel {
			continue
		}
		if haveBaseline && cell.Humidity != baseline {
			t.Errorf("inland cells beyond the maritime range disagree: %.3f vs %.3f", cell.Humidity, baseline)
		}
		baseline, haveBaseline = cell.Humidity, true
	}
	if !haveBaseline {
		t.Fatal("test setup: no inland cell beyond the maritime range to use as baseline")
	}

	for d := 1; d <= maritimeRange; d++ {
		h, ok := byDist[d]
		if !ok {
			continue
		}
		// The falloff reaches 0 at maritimeRange.
		if d < maritimeRange && h <= baseline {
			t.Errorf("cell %d step(s) from water did not get wetter than inland (%.3f): %.3f", d, baseline, h)
		}
		if h < baseline {
			t.Errorf("maritime bonus must never dry a cell below the inland baseline (%.3f): %.3f at distance %d", baseline, h, d)
		}
		if prev, ok := byDist[d-1]; ok && h > prev {
			t.Errorf("humidity at distance %d (%.3f) is not below distance %d (%.3f); the bonus must fade inland", d, h, d-1, prev)
		}
	}
}

// The off position must be byte-identical to never calling the step.
func TestOrographicEffectDisabledByZero(t *testing.T) {
	grid := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 12, 12)
	sel := grid.SelectAll()

	params := DefaultParams(99)
	// DefaultParams ships it at 0.5.
	params.OrographicEffect = 0
	GenerateFields(grid, sel, params)

	before := make(map[hexmap.AxialCoord]hexmap.Cell, grid.Len())
	for _, cell := range grid.All() {
		before[cell.Coord] = *cell
	}

	applyOrographicEffect(grid, sel, params)
	for _, cell := range grid.All() {
		prev := before[cell.Coord]
		if cell.Temperature != prev.Temperature || cell.Humidity != prev.Humidity {
			t.Fatalf("cell %v changed with the effect disabled: temp %.6f->%.6f, hum %.6f->%.6f",
				cell.Coord, prev.Temperature, cell.Temperature, prev.Humidity, cell.Humidity)
		}
	}
}

// The same ridge must leave the windward flank wet and the leeward dry: an
// isotropic shadow, which this replaced, dried both.
func TestRainShadowDriesOnlyTheLeewardSide(t *testing.T) {
	const width = 16
	grid := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, width, 1)
	params := DefaultParams(1)
	params.OrographicEffect = 1

	row := grid.All()
	sortCellsByQ(row)
	const ridgeAt = 8
	for i, cell := range row {
		cell.Elevation = params.Rules.WaterLevel + 0.05
		if i == ridgeAt {
			cell.Elevation = 0.95
		}
		cell.Humidity = 0.5
		cell.Temperature = 0.5
	}

	east := hexmap.AxialCoord{Q: 1, R: 0}
	dryness := make([]float64, len(row))
	for i, cell := range row {
		dryness[i] = rainShadowDryness(grid, cell.Coord, east, params)
	}

	// Wind blows east, so the cells east of the ridge are in its shadow.
	for i := ridgeAt - 3; i < ridgeAt; i++ {
		if dryness[i] > 0 {
			t.Errorf("cell %d, upwind of the ridge, has dryness %.3f; the windward side must stay wet",
				i, dryness[i])
		}
	}
	for i := ridgeAt + 1; i <= ridgeAt+3 && i < len(row); i++ {
		if dryness[i] <= 0 {
			t.Errorf("cell %d, downwind of the ridge, has dryness %.3f; the leeward side must be dry",
				i, dryness[i])
		}
	}

	if far := ridgeAt + rainShadowSteps + 1; far < len(row) && dryness[far] > 0 {
		t.Errorf("cell %d, %d steps downwind, still has dryness %.3f; the shadow must not reach past rainShadowSteps",
			far, rainShadowSteps+1, dryness[far])
	}
}

func TestWindDirectionIsSeededAndVaried(t *testing.T) {
	if a, b := windDirection(42), windDirection(42); a != b {
		t.Errorf("same seed gave two different winds: %v vs %v", a, b)
	}

	seen := map[hexmap.AxialCoord]int{}
	for seed := int64(0); seed < 200; seed++ {
		seen[windDirection(seed)]++
	}
	if len(seen) < 4 {
		t.Errorf("200 seeds produced only %d distinct wind directions; the wind is barely varying", len(seen))
	}
	for dir := range seen {
		if dir == (hexmap.AxialCoord{}) {
			t.Error("wind direction must be one of the six hex steps, never the zero vector")
		}
	}
}

// The coast must move toward the midpoint further than the inland behind
// it; the recentring shift is the same for all these cells and cancels.
func TestMaritimeModerationPullsCoastsTowardTheMiddle(t *testing.T) {
	for _, tc := range []struct {
		name  string
		start float64
	}{
		{"a cold coast is warmed", 0.1},
		{"a hot coast is cooled", 0.9},
	} {
		t.Run(tc.name, func(t *testing.T) {
			const width = 10
			grid := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, width, 1)
			params := DefaultParams(1)
			params.OrographicEffect = 1

			row := grid.All()
			sortCellsByQ(row)
			for i, cell := range row {
				cell.Elevation = params.Rules.WaterLevel
				if i == 0 {
					cell.Elevation = params.Rules.WaterLevel - 0.01
				}
				cell.Temperature = tc.start
				cell.Humidity = 0.5
			}

			dist := waterDistance(grid, params.Rules.WaterLevel, maritimeRange)
			applyOrographicEffect(grid, hexmap.NewSelection(coordsOf(row)...), params)

			// Beyond the maritime range: the shift every cell took anyway.
			var baseline float64
			var haveBaseline bool
			for i, cell := range row {
				if _, coastal := dist[cell.Coord]; coastal {
					continue
				}
				if haveBaseline && cell.Temperature != baseline {
					t.Errorf("inland cells disagree at %d: %.3f vs %.3f", i, cell.Temperature, baseline)
				}
				baseline, haveBaseline = cell.Temperature, true
			}
			if !haveBaseline {
				t.Fatal("test setup: no inland cell to use as baseline")
			}

			for i, cell := range row {
				d, coastal := dist[cell.Coord]
				if !coastal || d != 1 {
					continue
				}
				moved := cell.Temperature - baseline
				toward := neutralProfileDial - baseline
				if moved == 0 || (moved > 0) != (toward > 0) {
					t.Errorf("coastal cell %d sits at %.3f, not moved from the inland baseline %.3f toward %.2f",
						i, cell.Temperature, baseline, neutralProfileDial)
				}
				if abs(cell.Temperature-neutralProfileDial) > abs(toward) {
					t.Errorf("coastal cell %d overshot the midpoint: %.3f", i, cell.Temperature)
				}
			}
		})
	}
}

func abs(v float64) float64 {
	if v < 0 {
		return -v
	}
	return v
}

func coordsOf(cells []*hexmap.Cell) []hexmap.AxialCoord {
	out := make([]hexmap.AxialCoord, len(cells))
	for i, c := range cells {
		out[i] = c.Coord
	}
	return out
}

func sortCellsByQ(cells []*hexmap.Cell) {
	sort.Slice(cells, func(i, j int) bool { return cells[i].Coord.Q < cells[j].Coord.Q })
}

// The shadow must survive irregular generated ridges. Guards the original
// normalization by the full band, which left every shadow at ~10% strength
// (see fullShadowClimb).
func TestRainShadowAsymmetryHoldsOnGeneratedTerrain(t *testing.T) {
	var windwardSum, leewardSum float64
	var pairs int

	for seed := int64(1); seed <= 40; seed++ {
		grid := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 40, 30)
		params := DefaultParams(seed)
		params.Continentality = 0.6
		params.OrographicEffect = 1

		sel := grid.SelectAll()
		GenerateFields(grid, sel, params)
		applyOrographicEffect(grid, sel, params)

		wind := windDirection(params.Seed)
		upwind := hexmap.AxialCoord{Q: -wind.Q, R: -wind.R}

		for _, cell := range grid.All() {
			if cell.Elevation < params.Rules.MountainLevel {
				continue
			}
			windward, okW := grid.Get(cell.Coord.Add(upwind).Add(upwind))
			leeward, okL := grid.Get(cell.Coord.Add(wind).Add(wind))
			if !okW || !okL {
				continue
			}
			if windward.Elevation < params.Rules.WaterLevel || leeward.Elevation < params.Rules.WaterLevel {
				continue
			}
			windwardSum += windward.Humidity
			leewardSum += leeward.Humidity
			pairs++
		}
	}

	if pairs < 100 {
		t.Fatalf("only %d ridge flank pairs sampled; the test would prove nothing", pairs)
	}

	windward := windwardSum / float64(pairs)
	leeward := leewardSum / float64(pairs)
	// Measured 0.047; the broken normalizer gave ~0.005.
	const minGap = 0.02
	if windward-leeward < minGap {
		t.Errorf("windward humidity %.4f vs leeward %.4f over %d flank pairs: gap %.4f is below %.2f — "+
			"the rain shadow is not actually drying the lee side; check fullShadowClimb",
			windward, leeward, pairs, windward-leeward, minGap)
	}
}

// The dial couples the fields; sliding the map colder or drier is the
// profile dials' job. Before the recentring, dial 1 dropped mean
// temperature from 0.510 to 0.391 and cost the map a biome.
func TestOrographicEffectDoesNotShiftTheMapsClimate(t *testing.T) {
	// The constants are fixed, not measured per map, so a small drift is
	// expected; the defect moved the mean by ~0.12.
	const tolerance = 0.01

	meanAt := func(dial float64) (temperature, humidity float64) {
		var sumT, sumH float64
		var n int
		for seed := int64(1); seed <= 20; seed++ {
			grid := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 40, 30)
			sel := grid.SelectAll()
			params := DefaultParams(seed)
			params.OrographicEffect = dial

			GenerateFields(grid, sel, params)
			applyOrographicEffect(grid, sel, params)

			for _, cell := range grid.All() {
				if cell.Elevation <= params.Rules.WaterLevel || cell.Elevation >= params.Rules.MountainLevel {
					continue
				}
				sumT += cell.Temperature
				sumH += cell.Humidity
				n++
			}
		}
		if n == 0 {
			t.Fatal("no terrestrial cells sampled")
		}
		return sumT / float64(n), sumH / float64(n)
	}

	baseT, baseH := meanAt(0)
	for _, dial := range []float64{0.25, 0.5, 0.75, 1} {
		gotT, gotH := meanAt(dial)
		if abs(gotT-baseT) > tolerance {
			t.Errorf("dial %.2f moved mean temperature from %.4f to %.4f; the coupling must redistribute, not relocate",
				dial, baseT, gotT)
		}
		if abs(gotH-baseH) > tolerance {
			t.Errorf("dial %.2f moved mean humidity from %.4f to %.4f; the coupling must redistribute, not relocate",
				dial, baseH, gotH)
		}
	}
}

// A partial regeneration must match a whole-map run, or the selection's
// border shows as a seam: why the recentring uses constants.
func TestOrographicEffectIsSelectionIndependent(t *testing.T) {
	const width, height = 30, 30

	full := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, width, height)
	scoped := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, width, height)

	params := DefaultParams(7)
	params.OrographicEffect = 1

	GenerateFields(full, full.SelectAll(), params)
	applyOrographicEffect(full, full.SelectAll(), params)

	// The rain shadow reads cells upwind, outside the selection, as a real
	// partial regeneration does.
	GenerateFields(scoped, scoped.SelectAll(), params)

	sel := make(hexmap.Selection)
	for _, cell := range scoped.All() {
		if cell.Coord.Q >= 12 && cell.Coord.Q < 17 && cell.Coord.R >= 12 && cell.Coord.R < 17 {
			sel[cell.Coord] = true
		}
	}
	if len(sel) == 0 {
		t.Fatal("test setup: selection is empty")
	}
	applyOrographicEffect(scoped, sel, params)

	for coord := range sel {
		want, _ := full.Get(coord)
		got, _ := scoped.Get(coord)
		if got.Temperature != want.Temperature || got.Humidity != want.Humidity {
			t.Errorf("cell %v: scoped regeneration gave temp %.6f hum %.6f, whole-grid gave temp %.6f hum %.6f",
				coord, got.Temperature, got.Humidity, want.Temperature, want.Humidity)
		}
	}
}
