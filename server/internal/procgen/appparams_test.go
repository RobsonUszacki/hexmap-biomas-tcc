package procgen

import (
	"fmt"
	"math"
	"os"
	"reflect"
	"regexp"
	"strconv"
	"strings"
	"testing"

	"hexbiomes/internal/hexmap"
)

// The other invariant tests run on DefaultParams; this runs the app's recipe,
// which switches on paths DefaultParams leaves off.
func TestAppParamsInvariantsAcrossSeeds(t *testing.T) {
	const seeds = 150
	shapes := []struct {
		o    hexmap.Orientation
		w, h int
	}{
		{hexmap.OrientationPointyTop, 32, 20},
		{hexmap.OrientationFlatTop, 20, 32},
		{hexmap.OrientationPointyTop, 1, 1},
		{hexmap.OrientationFlatTop, 60, 3},
	}
	run := func(seed int64, temperature float64, o hexmap.Orientation, w, h int) *hexmap.Grid {
		params, ok := AppParams(seed, temperature)
		if !ok {
			t.Fatalf("AppParams(%v) not ok", temperature)
		}
		grid := hexmap.NewRectangularGrid(o, w, h)
		if err := Generate(grid, grid.SelectAll(), params); err != nil {
			t.Fatalf("seed %d temperature %v %dx%d o=%d: %v", seed, temperature, w, h, o, err)
		}
		return grid
	}
	for _, temperature := range []float64{0, 0.25, DefaultTemperature, 0.75, 1} {
		for _, s := range shapes {
			t.Run(fmt.Sprintf("t%v/%dx%d/o%d", temperature, s.w, s.h, s.o), func(t *testing.T) {
				for seed := int64(1); seed <= int64(seeds); seed++ {
					grid := run(seed, temperature, s.o, s.w, s.h)
					for _, c := range grid.All() {
						for _, v := range []float64{c.Elevation, c.Temperature, c.Humidity} {
							if !(v >= 0 && v <= 1) {
								t.Fatalf("seed %d: cell %v field %v outside [0,1]", seed, c.Coord, v)
							}
						}
					}
					if seed == 1 {
						again := run(seed, temperature, s.o, s.w, s.h)
						for _, c := range grid.All() {
							if c2, _ := again.Get(c.Coord); !reflect.DeepEqual(c, c2) {
								t.Fatalf("seed %d: cell %v differs between runs: %+v vs %+v", seed, c.Coord, *c, *c2)
							}
						}
					}
				}
			})
		}
	}
}

// A fresh map is only the measured recipe if the panel's defaults agree;
// read from the .ts source so drift on either side fails here.
func TestAppParamsAgreeWithPanelDefaults(t *testing.T) {
	read := func(path string) string {
		b, err := os.ReadFile("../../../web/src/" + path)
		if err != nil {
			t.Skipf("frontend source not available: %v", err)
		}
		return strings.ReplaceAll(string(b), "\r\n", "\n")
	}
	panel := read("domain/settings.ts")
	body := func(src, decl string) string {
		i := strings.Index(src, decl)
		if i < 0 {
			t.Fatalf("%q not found in frontend source", decl)
		}
		rest := src[i:]
		return rest[:strings.Index(rest, "\n}")]
	}
	num := func(src, key string) float64 {
		m := regexp.MustCompile(`\b` + key + `\s*[:=]\s*(-?[0-9.]+)`).FindStringSubmatch(src)
		if m == nil {
			t.Fatalf("no numeric default for %s", key)
		}
		v, _ := strconv.ParseFloat(m[1], 64)
		return v
	}

	env := body(panel, "function defaultEnvironmentSettings")

	p, _ := AppParams(1, DefaultTemperature)
	checks := []struct {
		name      string
		got, want float64
	}{
		{"spatialVariation", num(panel, "DEFAULT_SPATIAL_VARIATION"), p.SpatialVariation},
		{"temperature", num(env, "temperature"), DefaultTemperature},
		{"humidityLevel", num(env, "humidityLevel"), p.HumidityLevel},
		{"riverAmount", num(env, "riverAmount"), DefaultRiverAmount},
	}
	for _, c := range checks {
		if c.got != c.want {
			t.Errorf("%s: frontend default %v, AppParams %v", c.name, c.got, c.want)
		}
	}

}

func TestAppParamsTemperatureDial(t *testing.T) {
	mid, _ := AppParams(4, DefaultTemperature)
	prev, _ := AppParams(4, 0)
	for _, temperature := range []float64{0.1, 0.25, 0.4, DefaultTemperature, 0.6, 0.75, 0.9, 1} {
		p, ok := AppParams(4, temperature)
		if !ok {
			t.Fatalf("AppParams(%v) not ok", temperature)
		}
		if p.TemperatureProfile <= prev.TemperatureProfile || p.ZoneLapse < prev.ZoneLapse {
			t.Errorf("t %v: profile %v / lapse %v do not rise from %v / %v", temperature, p.TemperatureProfile, p.ZoneLapse, prev.TemperatureProfile, prev.ZoneLapse)
		}
		rest := p
		rest.TemperatureProfile, rest.ZoneLapse, rest.ClimateZone, rest.ClimateGain = mid.TemperatureProfile, mid.ZoneLapse, mid.ClimateZone, mid.ClimateGain
		rest.LatitudeStrength = mid.LatitudeStrength
		rest.HumiditySpan, rest.HumidityTrend = mid.HumiditySpan, mid.HumidityTrend
		if !reflect.DeepEqual(rest, mid) {
			t.Errorf("t %v: a field outside the climate moved", temperature)
		}
		prev = p
	}
	for _, bad := range []float64{-0.5, 1.5, math.NaN()} {
		if _, ok := AppParams(4, bad); ok {
			t.Errorf("temperature %v was accepted", bad)
		}
	}
}

func TestAppParamsKeepRelief(t *testing.T) {
	gen := func(seed int64, temperature float64) *hexmap.Grid {
		p, _ := AppParams(seed, temperature)
		g := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 30, 20)
		if err := Generate(g, g.SelectAll(), p); err != nil {
			t.Fatal(err)
		}
		return g
	}
	for seed := int64(1); seed <= 20; seed++ {
		mid := gen(seed, DefaultTemperature)
		for _, temperature := range []float64{0, 0.3, 0.8, 1} {
			for _, c := range gen(seed, temperature).All() {
				if m, _ := mid.Get(c.Coord); m.Elevation != c.Elevation {
					t.Fatalf("seed %d t %v: cell %v elevation %v, %v in the middle", seed, temperature, c.Coord, c.Elevation, m.Elevation)
				}
			}
		}
	}
}

func TestVariedSeedCutsDominatedMaps(t *testing.T) {
	share := func(p Params) float64 {
		g := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 40, 30)
		if err := Generate(g, g.SelectAll(), p); err != nil {
			t.Fatal(err)
		}
		counts, top := map[hexmap.Biome]int{}, 0
		for _, c := range g.All() {
			counts[c.Biome]++
			top = max(top, counts[c.Biome])
		}
		return float64(top) / float64(g.Len())
	}
	redrawn := 0
	for seed := int64(1); seed <= 300; seed++ {
		p, _ := AppParams(seed, 0)
		before := share(p)
		p.Seed = VariedSeed(hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 40, 30), p)
		if before <= maxDominantShare && p.Seed != seed {
			t.Fatalf("seed %d: varied map (%.2f) was redrawn", seed, before)
		}
		if p.Seed != seed {
			redrawn++
		}
		if s := share(p); s > maxDominantShare {
			t.Errorf("seed %d: dominant biome still covers %.2f", seed, s)
		}
	}
	if redrawn == 0 {
		t.Fatal("no seed was redrawn")
	}
}
