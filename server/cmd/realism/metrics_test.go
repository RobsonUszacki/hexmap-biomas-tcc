package main

import (
	"math"
	"math/rand/v2"
	"slices"
	"testing"

	"hexbiomes/internal/hexmap"
	"hexbiomes/internal/procgen"
	"hexbiomes/internal/procgen/classify"
)

func edge(fq, fr, tq, tr int) procgen.RiverEdge {
	return procgen.RiverEdge{FromQ: fq, FromR: fr, ToQ: tq, ToR: tr}
}

// 3 order-1 streams and 1 order-2 -> Rb = 3. Courses repeat their shared
// trunk, as GenerateRivers returns them.
func TestStrahler(t *testing.T) {
	trunk := []procgen.RiverEdge{edge(2, 0, 3, 0), edge(3, 0, 4, 0)}
	rivers := []procgen.River{
		{Edges: append([]procgen.RiverEdge{edge(0, 0, 1, 0), edge(1, 0, 2, 0)}, trunk...)},
		{Edges: append([]procgen.RiverEdge{edge(1, 1, 2, 0)}, trunk...)},
		{Edges: []procgen.RiverEdge{edge(3, 1, 3, 0), edge(3, 0, 4, 0)}},
	}
	order, rb := strahler(rivers)
	if order != 2 || math.Abs(rb-3) > 1e-9 {
		t.Fatalf("order %d rb %v, want 2 and 3", order, rb)
	}
	if _, rb := strahler(rivers[2:]); !math.IsNaN(rb) {
		t.Fatalf("single stream rb %v, want NaN", rb)
	}
}

func TestKS(t *testing.T) {
	a := []float64{1, 2, 3, 4}
	if d, p := ks(a, a); d != 0 || p != 1 {
		t.Fatalf("identical: d %v p %v", d, p)
	}
	if d, _ := ks(a, []float64{10, 11}); d != 1 {
		t.Fatalf("disjoint: d %v", d)
	}
}

func TestShapeIndex(t *testing.T) {
	if minHexPerimeter(1) != 6 || minHexPerimeter(7) != 18 {
		t.Fatal(minHexPerimeter(1), minHexPerimeter(7))
	}
}

func TestLatinHypercube(t *testing.T) {
	const n = 50
	pts := latinHypercube(rand.New(rand.NewPCG(1, 2)), n, 3)
	for d := range 3 {
		seen := map[int]bool{}
		for _, p := range pts {
			seen[int(p[d]*n)] = true
		}
		if len(seen) != n {
			t.Fatalf("dimension %d covers %d of %d strata", d, len(seen), n)
		}
	}
}

func TestRhoTempHum(t *testing.T) {
	for _, sign := range []float64{1, -1} {
		g := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 6, 5)
		i := 0.0
		for _, c := range g.All() {
			region := 0
			c.Biome, c.Temperature, c.Humidity, c.RegionID = hexmap.BiomePlain, i, 0.5+sign*i/100, &region
			i++
		}
		if got := metrics(sample{grid: g}, classify.DefaultRules())["rho_temp_umid"]; math.Abs(got-sign) > 1e-9 {
			t.Fatalf("sign %g: rho_temp_umid = %g", sign, got)
		}
	}
	if slices.Contains(scoredMetrics, "rho_temp_umid") {
		t.Fatal("rho_temp_umid must stay out of the D average")
	}
}

func TestNeighbourMoves(t *testing.T) {
	saved := sweepParams
	defer func() { sweepParams = saved }()
	sweepParams = []sweepParam{
		{name: "ganho_relevo", values: []float64{1, 4}},
		{name: "zona_climatica", values: []float64{0, 1}},
		{name: "oitavas_relevo", values: []float64{0, 1, 2}},
		{name: "fixo", values: []float64{1}},
	}
	got := neighbourMoves(map[string]float64{"ganho_relevo": 4, "oitavas_relevo": 1})
	want := []move{{"ganho_relevo", 3.5}, {"zona_climatica", 0}, {"zona_climatica", 0.5}, {"zona_climatica", 1}, {"oitavas_relevo", 0}, {"oitavas_relevo", 2}}
	if !slices.Equal(got, want) {
		t.Fatalf("moves %v, want %v", got, want)
	}
}
