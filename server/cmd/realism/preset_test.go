package main

import (
	"math"
	"reflect"
	"testing"

	"hexbiomes/internal/procgen"
)

// AppParams must be exactly the recipes the climate study measured.
func TestAppParamsMatchRecipe(t *testing.T) {
	for temperature, file := range map[float64]string{0: "t0", procgen.DefaultTemperature: "temperada", 1: "t1"} {
		f, rivers := configFrom(readConfig("out/clima10km/receita_10km_" + file + ".json"))
		if got, ok := procgen.AppParams(7, temperature); !ok || !reflect.DeepEqual(got, f(7)) {
			t.Errorf("AppParams(%v) differs from receita_10km_%s.json", temperature, file)
		}
		if want := procgen.RiverMinArea(procgen.DefaultRiverAmount); rivers != want {
			t.Errorf("receita_10km_%s.json river area %v, app default %v", file, rivers, want)
		}
	}
	for _, bad := range []float64{-0.01, 1.01, math.NaN()} {
		if _, ok := procgen.AppParams(7, bad); ok {
			t.Errorf("temperature %v was accepted", bad)
		}
	}
}
