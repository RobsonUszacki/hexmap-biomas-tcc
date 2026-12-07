package procgen

import (
	"testing"

	"hexbiomes/internal/hexmap"
)

func framedAppParams(t *testing.T, seed int64) Params {
	t.Helper()
	p, ok := AppParams(seed, DefaultTemperature)
	if !ok {
		t.Fatal("AppParams: temperate recipe missing")
	}
	return p
}

func TestFrameEqualToGridLeavesGenerationUnchanged(t *testing.T) {
	for seed := int64(1); seed <= 5; seed++ {
		plain := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 14, 10)
		framed := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 14, 10)
		p := framedAppParams(t, seed)
		if err := Generate(plain, plain.SelectAll(), p); err != nil {
			t.Fatalf("seed %d: %v", seed, err)
		}
		p.FrameWidth, p.FrameHeight = 14, 10
		if err := Generate(framed, framed.SelectAll(), p); err != nil {
			t.Fatalf("seed %d: %v", seed, err)
		}
		for _, a := range plain.All() {
			b, _ := framed.Get(a.Coord)
			if a.Biome != b.Biome || a.Elevation != b.Elevation || a.Temperature != b.Temperature || a.Humidity != b.Humidity {
				t.Fatalf("seed %d, cell %v: frame equal to the grid changed it: %+v vs %+v", seed, a.Coord, *a, *b)
			}
		}
	}
}

// Without the frame the map-wide ramps stretch over the new extent and the
// old cells move.
func TestFrameKeepsOldCellsWhenGridGrows(t *testing.T) {
	small := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 14, 10)
	big := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 22, 16)

	sampleAll := func(p Params) (moved bool) {
		s1, s2 := newFieldSamplers(small, p), newFieldSamplers(big, p)
		for _, c := range small.All() {
			x, y := c.Coord.ToCartesian()
			e1, t1, h1 := s1.sample(x, y)
			e2, t2, h2 := s2.sample(x, y)
			if e1 != e2 || t1 != t2 || h1 != h2 {
				return true
			}
		}
		return false
	}
	latitudeMoved := func(p Params) bool {
		for _, g := range []*hexmap.Grid{small, big} {
			for _, c := range g.All() {
				c.Temperature = 0.5
			}
			applyLatitudeGradient(g, g.SelectAll(), p)
		}
		for _, a := range small.All() {
			b, _ := big.Get(a.Coord)
			if a.Temperature != b.Temperature {
				return true
			}
		}
		return false
	}

	anyMovedWithoutFrame := false
	for seed := int64(1); seed <= 10; seed++ {
		p := framedAppParams(t, seed)
		p.LatitudeStrength = 0.5
		if sampleAll(p) || latitudeMoved(p) {
			anyMovedWithoutFrame = true
		}
		p.FrameWidth, p.FrameHeight = 14, 10
		if sampleAll(p) {
			t.Fatalf("seed %d: with the frame, growing the grid changed an old cell's base fields", seed)
		}
		if latitudeMoved(p) {
			t.Fatalf("seed %d: with the frame, growing the grid changed an old cell's latitude gradient", seed)
		}
	}
	if !anyMovedWithoutFrame {
		t.Fatal("without a frame no old cell moved: the test is not exercising the extent-dependent mechanisms")
	}
}

// Growing left and up by odd counts renumbers the cells from the new corner
// (hexmap.Project.Expand): the map must be the one the same growth gives
// when the old cells keep their coordinates and the new ones go negative.
func TestNoiseOriginGrowsLeftAndUpLikeAbsoluteCoordinates(t *testing.T) {
	for _, o := range []hexmap.Orientation{hexmap.OrientationPointyTop, hexmap.OrientationFlatTop} {
		for seed := int64(1); seed <= 3; seed++ {
			p := framedAppParams(t, seed)
			p.FrameWidth, p.FrameHeight = 14, 10
			p.RegionContinuity = 0.3

			project := &hexmap.Project{Width: 14, Height: 10, Orientation: o, Grid: hexmap.NewRectangularGrid(o, 14, 10)}
			if err := Generate(project.Grid, project.Grid.SelectAll(), p); err != nil {
				t.Fatal(err)
			}
			absolute := project.Grid.Clone()
			old := map[hexmap.AxialCoord]hexmap.Cell{}
			for _, c := range project.Grid.All() {
				old[c.Coord] = *c
			}

			project.Expand(3, 1, 2, 0)
			origin := project.Params.NoiseOrigin()
			var added []hexmap.AxialCoord
			for _, c := range project.Grid.All() {
				if _, ok := old[c.Coord.Add(origin)]; !ok {
					added = append(added, c.Coord)
				}
			}
			p.NoiseOrigin = origin
			if err := Generate(project.Grid, hexmap.NewSelection(added...), p); err != nil {
				t.Fatal(err)
			}

			var addedAbs []hexmap.AxialCoord
			for _, c := range added {
				addedAbs = append(addedAbs, c.Add(origin))
			}
			absolute.Expand(addedAbs)
			p.NoiseOrigin = hexmap.AxialCoord{}
			if err := Generate(absolute, hexmap.NewSelection(addedAbs...), p); err != nil {
				t.Fatal(err)
			}

			for _, c := range project.Grid.All() {
				want, ok := absolute.Get(c.Coord.Add(origin))
				if !ok {
					t.Fatalf("orientation %d seed %d: no absolute cell for %v", o, seed, c.Coord)
				}
				if c.Biome != want.Biome || c.Elevation != want.Elevation || c.Temperature != want.Temperature || c.Humidity != want.Humidity {
					t.Fatalf("orientation %d seed %d, cell %v: %+v, want %+v", o, seed, c.Coord, *c, *want)
				}
				if prev, wasOld := old[c.Coord.Add(origin)]; wasOld && (prev.Biome != c.Biome || prev.Elevation != c.Elevation) {
					t.Fatalf("orientation %d seed %d: old cell %v changed", o, seed, c.Coord)
				}
			}
		}
	}
}
