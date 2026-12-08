package procgen

import (
	"math"
	"testing"

	"hexbiomes/internal/hexmap"
	"hexbiomes/internal/procgen/classify"
	"hexbiomes/internal/procgen/noise"
)

// With the integration at 0 a painted cell changes nothing around it: the
// couplings read its noise, not the height of the biome it was given.
func TestGeneratePaintAtZeroIntegrationLeavesNeighbourFields(t *testing.T) {
	params, _ := AppParams(7, DefaultTemperature)
	params.PaintedInfluence = 0
	newGrid := func() *hexmap.Grid { return hexmap.NewRectangularGrid(hexmap.OrientationFlatTop, 12, 8) }

	plain := newGrid()
	if err := Generate(plain, plain.SelectAll(), params); err != nil {
		t.Fatalf("Generate: %v", err)
	}
	painted := newGrid()
	cells := painted.All()
	cells[20].Biome, cells[50].Biome = hexmap.BiomeMountain, hexmap.BiomeWater
	for _, c := range []*hexmap.Cell{cells[20], cells[50]} {
		c.Origin, c.Preserved = hexmap.OriginManual, true
	}
	if err := Generate(painted, painted.SelectAll(), params); err != nil {
		t.Fatalf("Generate: %v", err)
	}

	for _, c := range painted.All() {
		if c.Preserved {
			continue
		}
		p, _ := plain.Get(c.Coord)
		if c.Elevation != p.Elevation || c.Temperature != p.Temperature || c.Humidity != p.Humidity {
			t.Errorf("cell %v changed by the paint: %v/%v/%v, unpainted %v/%v/%v", c.Coord,
				c.Elevation, c.Temperature, c.Humidity, p.Elevation, p.Temperature, p.Humidity)
		}
	}
}

// A mountain painted where the noise is low stands at mountain height, and a
// lake painted where it is high sinks below the water line: the rivers, the
// 3D view and the hover read the biome that was painted.
func TestGenerateFitsPaintedCellsToTheirBiome(t *testing.T) {
	params, _ := AppParams(7, DefaultTemperature)
	newGrid := func() *hexmap.Grid { return hexmap.NewRectangularGrid(hexmap.OrientationFlatTop, 12, 8) }

	raw := newGrid()
	GenerateFields(raw, raw.SelectAll(), params)
	var low, high *hexmap.Cell
	for _, c := range raw.All() {
		if low == nil || c.Elevation < low.Elevation {
			low = c
		}
		if high == nil || c.Elevation > high.Elevation {
			high = c
		}
	}
	if low.Elevation >= params.Rules.MountainLevel || high.Elevation <= params.Rules.WaterLevel {
		t.Fatal("the noise has no low or high cell to paint against")
	}

	grid := newGrid()
	mountain, _ := grid.Get(low.Coord)
	lake, _ := grid.Get(high.Coord)
	mountain.Biome, mountain.Origin, mountain.Preserved = hexmap.BiomeMountain, hexmap.OriginManual, true
	lake.Biome, lake.Origin, lake.Preserved = hexmap.BiomeWater, hexmap.OriginManual, true
	if err := Generate(grid, grid.SelectAll(), params); err != nil {
		t.Fatalf("Generate: %v", err)
	}

	if mountain.Elevation < params.Rules.MountainLevel {
		t.Errorf("painted mountain at elevation %v, below the mountain level %v", mountain.Elevation, params.Rules.MountainLevel)
	}
	if lake.Elevation >= params.Rules.WaterLevel {
		t.Errorf("painted lake at elevation %v, above the water level %v", lake.Elevation, params.Rules.WaterLevel)
	}
	if mountain.Biome != hexmap.BiomeMountain || lake.Biome != hexmap.BiomeWater {
		t.Errorf("painted biomes changed: %v, %v", mountain.Biome, lake.Biome)
	}
}

// The couplings see a painted cell moved toward its biome by the
// integration: unchanged at 0, fully fitted at 1, halfway at 0.5.
func TestBlendPaintedFieldsFollowsTheIntegration(t *testing.T) {
	params, _ := AppParams(7, DefaultTemperature)
	for _, w := range []float64{0, 0.5, 1} {
		grid := hexmap.NewRectangularGrid(hexmap.OrientationFlatTop, 6, 4)
		GenerateFields(grid, grid.SelectAll(), params)
		cell := grid.All()[9]
		cell.Biome, cell.Origin, cell.Preserved = hexmap.BiomeMountain, hexmap.OriginManual, true
		before := cell.Elevation
		fitted, _, _ := fitToBiome(cell, params.Rules, false)
		params.PaintedInfluence = w
		noiseOf := blendPaintedFields(grid, grid.SelectAll(), params)
		if want := before + (fitted-before)*w; math.Abs(cell.Elevation-want) > 1e-12 {
			t.Errorf("integration %v: elevation %v, want %v", w, cell.Elevation, want)
		}
		fitPaintedFields(noiseOf, params.Rules)
		if cell.Elevation != fitted {
			t.Errorf("integration %v: final elevation %v, want the fit of the noise %v", w, cell.Elevation, fitted)
		}
	}
}

// Outside sel a painted cell keeps its fields, as every cell there does.
func TestGenerateLeavesPaintedCellsOutsideSelectionAlone(t *testing.T) {
	params, _ := AppParams(7, DefaultTemperature)
	grid := hexmap.NewRectangularGrid(hexmap.OrientationFlatTop, 12, 8)
	cells := grid.All()
	painted := cells[5]
	painted.Biome, painted.Origin, painted.Preserved = hexmap.BiomeMountain, hexmap.OriginManual, true
	painted.Elevation, painted.Temperature, painted.Humidity = 0.2, 0.3, 0.4

	if err := Generate(grid, hexmap.NewSelection(cells[60].Coord), params); err != nil {
		t.Fatalf("Generate: %v", err)
	}
	if painted.Elevation != 0.2 || painted.Temperature != 0.3 || painted.Humidity != 0.4 {
		t.Errorf("painted cell outside the selection changed: %v/%v/%v", painted.Elevation, painted.Temperature, painted.Humidity)
	}
}

func TestGenerateOnlyModifiesSelectedNonPreservedCells(t *testing.T) {
	grid := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 6, 6)
	all := grid.All()

	outsideCoord := all[0].Coord
	outsideCell, _ := grid.Get(outsideCoord)
	outsideCell.Biome = hexmap.BiomePlain
	outsideCell.Elevation = 0.42

	preservedCoord := all[1].Coord
	preservedCell, _ := grid.Get(preservedCoord)
	preservedCell.Biome = hexmap.BiomeSwamp
	preservedCell.Elevation = 0.77
	preservedCell.Temperature = 0.33
	preservedCell.Humidity = 0.9
	preservedCell.Preserved = true

	sel := make(hexmap.Selection)
	for _, c := range grid.All() {
		if c.Coord != outsideCoord {
			sel[c.Coord] = true
		}
	}

	params := DefaultParams(42)
	if err := Generate(grid, sel, params); err != nil {
		t.Fatalf("Generate failed: %v", err)
	}

	if outsideCell.Biome != hexmap.BiomePlain || outsideCell.Elevation != 0.42 {
		t.Errorf("cell outside selection was modified: %+v", outsideCell)
	}

	if preservedCell.Biome != hexmap.BiomeSwamp {
		t.Errorf("preserved cell biome changed: got %v, want %v", preservedCell.Biome, hexmap.BiomeSwamp)
	}
	if preservedCell.Elevation == 0.77 && preservedCell.Temperature == 0.33 && preservedCell.Humidity == 0.9 {
		t.Errorf("expected preserved cell's environmental fields to be recomputed from the seed, got the original placeholder values unchanged: %+v", preservedCell)
	}

	for _, cell := range grid.Available(sel) {
		if cell.Biome == hexmap.BiomeNone {
			t.Errorf("available cell %v was not assigned a biome", cell.Coord)
		}
	}
}

// A preserved cell's fields must match an unpreserved one's, so unpainting
// it later falls back to the seed instead of an all-zero field.
func TestGenerateFieldsRecomputesPreservedCellFields(t *testing.T) {
	gridPreserved := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 6, 6)
	gridPlain := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 6, 6)

	coord := gridPreserved.All()[3].Coord
	preservedCell, _ := gridPreserved.Get(coord)
	preservedCell.Biome = hexmap.BiomeMountain
	preservedCell.Preserved = true

	params := DefaultParams(42)
	GenerateFields(gridPreserved, gridPreserved.SelectAll(), params)
	GenerateFields(gridPlain, gridPlain.SelectAll(), params)

	plainCell, _ := gridPlain.Get(coord)
	if preservedCell.Elevation != plainCell.Elevation ||
		preservedCell.Temperature != plainCell.Temperature ||
		preservedCell.Humidity != plainCell.Humidity {
		t.Errorf("preserved cell fields %+v don't match what an unpreserved cell at the same coord would get %+v", preservedCell, plainCell)
	}
	if preservedCell.Biome != hexmap.BiomeMountain {
		t.Errorf("preserved cell biome changed: got %v, want %v", preservedCell.Biome, hexmap.BiomeMountain)
	}
}

// Compared through Generate on both grids: reconcile can move a biome away
// from its fields' own classification.
func TestUnpaintingCellFallsBackToSeedValue(t *testing.T) {
	gridPainted := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 6, 6)
	gridNeverPainted := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 6, 6)

	// Grid.All() has no fixed order.
	coord := hexmap.AxialCoord{Q: 3, R: 3}
	paintedCell, _ := gridPainted.Get(coord)
	paintedCell.Biome = hexmap.BiomeMountain
	paintedCell.Preserved = true
	paintedCell.Origin = hexmap.OriginManual

	params := DefaultParams(42)
	if err := Generate(gridPainted, gridPainted.SelectAll(), params); err != nil {
		t.Fatalf("Generate failed: %v", err)
	}
	if err := Generate(gridNeverPainted, gridNeverPainted.SelectAll(), params); err != nil {
		t.Fatalf("Generate failed: %v", err)
	}

	paintedCell.Biome = hexmap.BiomeNone
	paintedCell.Preserved = false
	paintedCell.Origin = hexmap.OriginNone

	sel := hexmap.NewSelection(coord)
	if err := Generate(gridPainted, sel, params); err != nil {
		t.Fatalf("Generate (post-unpaint) failed: %v", err)
	}

	neverPaintedCell, _ := gridNeverPainted.Get(coord)
	if paintedCell.Biome != neverPaintedCell.Biome {
		t.Errorf("unpainted cell regenerated as %v, want %v (what it would be if never painted)", paintedCell.Biome, neverPaintedCell.Biome)
	}
}

func TestGenerateIsDeterministicForSameSeed(t *testing.T) {
	grid1 := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 5, 5)
	grid2 := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 5, 5)

	params := DefaultParams(123)

	if err := Generate(grid1, grid1.SelectAll(), params); err != nil {
		t.Fatalf("Generate failed: %v", err)
	}
	if err := Generate(grid2, grid2.SelectAll(), params); err != nil {
		t.Fatalf("Generate failed: %v", err)
	}

	for _, c1 := range grid1.All() {
		c2, ok := grid2.Get(c1.Coord)
		if !ok {
			t.Fatalf("missing cell %v in second grid", c1.Coord)
		}
		if c1.Biome != c2.Biome {
			t.Errorf("biome mismatch at %v: %v vs %v", c1.Coord, c1.Biome, c2.Biome)
		}
		if c1.Elevation != c2.Elevation {
			t.Errorf("elevation mismatch at %v: %v vs %v", c1.Coord, c1.Elevation, c2.Elevation)
		}
	}
}

// The zero NoiseKind must reproduce the original always-Perlin elevation.
func TestElevationSamplerDefaultsToPerlin(t *testing.T) {
	params := DefaultParams(7)

	sampler := noiseSampler(params.ElevationNoiseKind, params.Seed, params.WorleyBlend)
	plain := noise.New(params.Seed)

	for _, p := range [][2]float64{{0.5, 0.5}, {3.1, -2.7}, {-10, 42.3}} {
		want := plain.Sample2D(p[0], p[1])
		got := sampler.Sample2D(p[0], p[1])
		if want != got {
			t.Errorf("default ElevationNoiseKind Sample2D(%v) = %f, want %f (plain Perlin)", p, got, want)
		}
	}
}

func TestElevationSamplerWorleyDiffersFromPerlin(t *testing.T) {
	params := DefaultParams(7)
	params.ElevationNoiseKind = NoiseKindWorley

	sampler := noiseSampler(params.ElevationNoiseKind, params.Seed, params.WorleyBlend)
	plain := noise.New(params.Seed)

	same := true
	for x := 0.0; x < 10; x++ {
		for y := 0.0; y < 10; y++ {
			if sampler.Sample2D(x+0.37, y+0.61) != plain.Sample2D(x+0.37, y+0.61) {
				same = false
			}
		}
	}
	if same {
		t.Errorf("expected Worley elevation sampler to differ from Perlin")
	}
}

func TestElevationSamplerBlendMatchesWeightExtremes(t *testing.T) {
	params := DefaultParams(7)
	params.ElevationNoiseKind = NoiseKindBlend

	params.WorleyBlend = 0
	pureA := noiseSampler(params.ElevationNoiseKind, params.Seed, params.WorleyBlend)
	plain := noise.New(params.Seed)
	if pureA.Sample2D(3.1, -2.7) != plain.Sample2D(3.1, -2.7) {
		t.Errorf("Blend with WorleyBlend=0 should match plain Perlin")
	}

	params.WorleyBlend = 1
	pureB := noiseSampler(params.ElevationNoiseKind, params.Seed, params.WorleyBlend)
	worley := noise.NewWorley(params.Seed, worleyCellSize)
	if pureB.Sample2D(3.1, -2.7) != worley.Sample2D(3.1, -2.7) {
		t.Errorf("Blend with WorleyBlend=1 should match plain Worley")
	}
}

func TestGenerateWithWorleyElevationIsDeterministic(t *testing.T) {
	grid1 := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 5, 5)
	grid2 := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 5, 5)

	params := DefaultParams(123)
	params.ElevationNoiseKind = NoiseKindWorley

	if err := Generate(grid1, grid1.SelectAll(), params); err != nil {
		t.Fatalf("Generate failed: %v", err)
	}
	if err := Generate(grid2, grid2.SelectAll(), params); err != nil {
		t.Fatalf("Generate failed: %v", err)
	}

	for _, c1 := range grid1.All() {
		c2, ok := grid2.Get(c1.Coord)
		if !ok {
			t.Fatalf("missing cell %v in second grid", c1.Coord)
		}
		if c1.Elevation != c2.Elevation {
			t.Errorf("elevation mismatch at %v: %v vs %v", c1.Coord, c1.Elevation, c2.Elevation)
		}
	}
}

func TestGenerateFieldsDoesNotClassifyBiomes(t *testing.T) {
	grid := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 5, 5)
	params := DefaultParams(9)

	GenerateFields(grid, grid.SelectAll(), params)

	for _, cell := range grid.All() {
		if cell.Biome != hexmap.BiomeNone {
			t.Errorf("cell %v should have no biome after GenerateFields, got %v", cell.Coord, cell.Biome)
		}
		if cell.Elevation == 0 && cell.Temperature == 0 && cell.Humidity == 0 {
			t.Errorf("cell %v has no environmental fields set after GenerateFields", cell.Coord)
		}
	}
}

func TestGenerateFieldsThenClassifyMatchesGenerate(t *testing.T) {
	gridFields := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 5, 5)
	gridFull := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 5, 5)
	params := DefaultParams(55)
	// Generate also couples the fields; they agree only with the coupling off.
	params.OrographicEffect = 0
	params.LatitudeStrength = 0

	GenerateFields(gridFields, gridFields.SelectAll(), params)
	if err := Generate(gridFull, gridFull.SelectAll(), params); err != nil {
		t.Fatalf("Generate failed: %v", err)
	}

	for _, c1 := range gridFields.All() {
		c2, _ := gridFull.Get(c1.Coord)
		if c1.Elevation != c2.Elevation || c1.Temperature != c2.Temperature || c1.Humidity != c2.Humidity {
			t.Errorf("environmental fields mismatch at %v: %+v vs %+v", c1.Coord, c1, c2)
		}
	}
}

func TestGenerateFillsEmptyGrid(t *testing.T) {
	grid := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 8, 8)
	params := DefaultParams(7)

	if err := Generate(grid, grid.SelectAll(), params); err != nil {
		t.Fatalf("Generate failed: %v", err)
	}

	for _, cell := range grid.All() {
		if cell.Biome == hexmap.BiomeNone {
			t.Errorf("cell %v left without biome after full generation", cell.Coord)
		}
	}
}

func TestGenerateReconcilesIncompatibleAdjacencyBetweenPreservedCells(t *testing.T) {
	for seed := int64(0); seed < 30; seed++ {
		grid := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 5, 5)
		center := hexmap.AxialCoord{Q: 2, R: 2}
		ns := center.Neighbors()

		waterCell, _ := grid.Get(ns[0])
		waterCell.Biome = hexmap.BiomeWater
		waterCell.Preserved = true

		desertCell, _ := grid.Get(ns[3])
		desertCell.Biome = hexmap.BiomeDesert
		desertCell.Preserved = true

		sel := hexmap.NewSelection(center)
		params := DefaultParams(seed)

		if err := Generate(grid, sel, params); err != nil {
			t.Errorf("seed %d: Generate failed with a cell wedged between incompatible preserved neighbors: %v", seed, err)
		}
	}
}

// A contrast curve, which only approaches the extremes, would fail this.
func TestSpreadFieldReachesBothExtremes(t *testing.T) {
	// The band's endpoints are not exact in binary floating point.
	if got := spreadField(rawFieldMin); got > 1e-9 {
		t.Errorf("spreadField(%v) = %v, want 0", rawFieldMin, got)
	}
	if got := spreadField(rawFieldMax); got < 1-1e-9 {
		t.Errorf("spreadField(%v) = %v, want 1", rawFieldMax, got)
	}
	mid := (rawFieldMin + rawFieldMax) / 2
	if got := spreadField(mid); got < 0.5-1e-9 || got > 0.5+1e-9 {
		t.Errorf("spreadField(%v) = %v, want 0.5", mid, got)
	}
}

func TestSpreadFieldClampsOutsideBand(t *testing.T) {
	if got := spreadField(0); got != 0 {
		t.Errorf("spreadField(0) = %v, want 0", got)
	}
	if got := spreadField(1); got != 1 {
		t.Errorf("spreadField(1) = %v, want 1", got)
	}
}

func TestSpreadFieldIsMonotonic(t *testing.T) {
	prev := spreadField(0)
	for i := 1; i <= 500; i++ {
		v := float64(i) / 500
		got := spreadField(v)
		if got < prev {
			t.Fatalf("not monotonic at %.3f: %v followed %v", v, got, prev)
		}
		prev = got
	}
}

// A cell's elevation must not depend on which cells were generated with it.
func TestSpreadFieldIsSelectionIndependent(t *testing.T) {
	const width, height = 30, 20

	full := hexmap.NewRectangularGrid(hexmap.OrientationFlatTop, width, height)
	scoped := hexmap.NewRectangularGrid(hexmap.OrientationFlatTop, width, height)
	params := DefaultParams(99)

	GenerateFields(full, full.SelectAll(), params)

	sel := make(hexmap.Selection)
	for _, cell := range scoped.All() {
		if cell.Coord.Q >= 5 && cell.Coord.Q < 8 && cell.Coord.R >= 5 && cell.Coord.R < 8 {
			sel[cell.Coord] = true
		}
	}
	if len(sel) == 0 {
		t.Fatal("test setup: selection is empty")
	}
	GenerateFields(scoped, sel, params)

	for coord := range sel {
		want, _ := full.Get(coord)
		got, _ := scoped.Get(coord)
		if got.Elevation != want.Elevation {
			t.Errorf("cell %v: scoped run gave elevation %v, whole-grid run gave %v",
				coord, got.Elevation, want.Elevation)
		}
	}
}

func TestDefaultGenerationYieldsWaterAndMountains(t *testing.T) {
	var water, mountain, total int
	var lowest, highest float64 = 1, 0

	// 40 seeds: the field reaches 0 or 1 only in its thinnest tail.
	for seed := int64(1); seed <= 40; seed++ {
		grid := hexmap.NewRectangularGrid(hexmap.OrientationFlatTop, 30, 20)
		params := DefaultParams(seed)
		GenerateFields(grid, grid.SelectAll(), params)

		for _, c := range grid.All() {
			if c.Elevation < lowest {
				lowest = c.Elevation
			}
			if c.Elevation > highest {
				highest = c.Elevation
			}
			total++
			switch {
			case c.Elevation < params.Rules.WaterLevel:
				water++
			case c.Elevation >= params.Rules.MountainLevel:
				mountain++
			}
		}
	}

	waterPct := float64(water) / float64(total) * 100
	mountainPct := float64(mountain) / float64(total) * 100

	// Loose bounds, so the noise can be retuned. Measured ~5.9% water and ~5.1%
	// mountain.
	if waterPct < 1 || waterPct > 45 {
		t.Errorf("water = %.1f%% of cells, want roughly 1-45%%", waterPct)
	}
	if mountainPct < 1 || mountainPct > 25 {
		t.Errorf("mountain = %.1f%% of cells, want roughly 1-25%%", mountainPct)
	}

	// The former 0.3/0.8 pair was lopsided and gave ~4.5x more water.
	ratio := waterPct / mountainPct
	if ratio < 0.5 || ratio > 2 {
		t.Errorf("water/mountain ratio = %.2f (water %.1f%%, mountain %.1f%%), want them within 2x of each other",
			ratio, waterPct, mountainPct)
	}
	// Reaching the exact edge is luck per seed; what matters is that the
	// extremes are attainable (the raw noise stopped around 0.20-0.83).
	if lowest > 0.01 {
		t.Errorf("lowest elevation across seeds = %.4f, want it to reach 0", lowest)
	}
	if highest < 0.95 {
		t.Errorf("highest elevation across seeds = %.4f, want it to reach 1", highest)
	}
}

// Before per-generator bands, Worley was stretched by Perlin's narrower band
// and 27.5% of cells came out mountain against Perlin's 4.9%. Checked on the
// map, not the noise: matching medians still produced unusable maps.
func TestElevationBandKeepsMountainShareUsable(t *testing.T) {
	mountainShare := func(kind NoiseKind, blend float64) float64 {
		total, mountain := 0, 0
		for _, seed := range []int64{2024, 1, 77} {
			for _, dim := range [][2]int{{40, 30}, {24, 18}} {
				grid := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, dim[0], dim[1])
				params := DefaultParams(seed)
				params.ElevationNoiseKind = kind
				params.WorleyBlend = blend
				GenerateFields(grid, grid.SelectAll(), params)
				for _, cell := range grid.All() {
					total++
					if cell.Elevation > params.Rules.MountainLevel {
						mountain++
					}
				}
			}
		}
		return float64(mountain) / float64(total) * 100
	}

	for _, tc := range []struct {
		name  string
		kind  NoiseKind
		blend float64
	}{
		{"perlin", NoiseKindPerlin, 0},
		{"blend 0.25", NoiseKindBlend, 0.25},
		{"blend 0.50", NoiseKindBlend, 0.50},
		{"blend 0.75", NoiseKindBlend, 0.75},
		{"worley", NoiseKindWorley, 1},
	} {
		share := mountainShare(tc.kind, tc.blend)
		if share > 10 {
			t.Errorf("%s: %.1f%% of cells are mountain (max 10%%): the elevation band is "+
				"stretching this generator's distribution past MountainLevel; re-sweep "+
				"elevationFieldBand's constants", tc.name, share)
		}
		if share < 1 {
			t.Errorf("%s: only %.1f%% of cells are mountain (min 1%%): the elevation band is "+
				"too wide and has flattened the relief; re-sweep elevationFieldBand's constants",
				tc.name, share)
		}
	}
}

// A generated preserved cell stores coupled fields, so it can serve as a
// border reference; a painted one stores the raw noise fitted to its biome.
func TestGenerateCouplesPreservedGeneratedCells(t *testing.T) {
	params, _ := AppParams(7, DefaultTemperature)
	params.PaintedInfluence, params.RegionContinuity = 0, 0
	if params.LatitudeStrength <= 0 || params.OrographicEffect <= 0 {
		t.Fatal("the recipe has no latitude or coupling to check")
	}
	coord := hexmap.NewRectangularGrid(hexmap.OrientationFlatTop, 12, 8).All()[40].Coord
	run := func(preserve bool, origin hexmap.CellOrigin) *hexmap.Cell {
		grid := hexmap.NewRectangularGrid(hexmap.OrientationFlatTop, 12, 8)
		cell, _ := grid.Get(coord)
		if preserve {
			cell.Biome, cell.Origin, cell.Preserved = hexmap.BiomeForest, origin, true
		}
		sel := make(hexmap.Selection)
		for _, c := range grid.All() {
			sel[c.Coord] = true
		}
		if err := Generate(grid, sel, params); err != nil {
			t.Fatalf("Generate: %v", err)
		}
		return cell
	}
	available := run(false, hexmap.OriginGenerated)
	generated := run(true, hexmap.OriginGenerated)
	if generated.Biome != hexmap.BiomeForest {
		t.Errorf("preserved biome changed to %v", generated.Biome)
	}
	if generated.Elevation != available.Elevation || generated.Temperature != available.Temperature || generated.Humidity != available.Humidity {
		t.Errorf("preserved generated cell fields %v/%v/%v, want the coupled %v/%v/%v",
			generated.Elevation, generated.Temperature, generated.Humidity,
			available.Elevation, available.Temperature, available.Humidity)
	}

	painted := run(true, hexmap.OriginManual)
	raw := hexmap.NewRectangularGrid(hexmap.OrientationFlatTop, 12, 8)
	rawCell, _ := raw.Get(coord)
	GenerateFields(raw, hexmap.NewSelection(coord), params)
	forest := classify.RangesFor(hexmap.BiomeForest, params.Rules)
	wantT, wantH := forest.Temperature.Lerp(rawCell.Temperature), forest.Humidity.Lerp(rawCell.Humidity)
	if painted.Temperature != wantT || painted.Humidity != wantH {
		t.Errorf("painted cell fields %v/%v, want the raw noise fitted to Forest %v/%v",
			painted.Temperature, painted.Humidity, wantT, wantH)
	}
	if painted.Temperature == available.Temperature && painted.Humidity == available.Humidity {
		t.Error("raw and coupled fields coincide; the check proves nothing")
	}
}
