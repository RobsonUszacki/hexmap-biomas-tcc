package main

import (
	"math"
	"testing"

	"hexbiomes/internal/hexmap"
)

func TestPercentileInMidRank(t *testing.T) {
	s := []float64{1, 2, 2, 3}
	for x, want := range map[float64]float64{0: 0, 2: 0.5, 5: 1, 2.5: 0.75} {
		if got := percentileIn(s, x); got != want {
			t.Errorf("percentileIn(%v) = %v, want %v", x, got, want)
		}
	}
}

// A split pool gives the reference the generated maps' share of sea-less
// windows, and only windows inside the water band otherwise.
func TestPickMatchesWaterShare(t *testing.T) {
	win := func(ocean int) window {
		g := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 10, 10)
		for i, c := range g.All() {
			if i < ocean {
				c.Elevation = math.NaN()
			}
		}
		return window{g: g}
	}
	var rp refPool
	for range 20 {
		rp.inland = append(rp.inland, win(0))
		rp.coast = append(rp.coast, win(5), win(50))
	}
	got := rp.pick(10, marginals{waterMax: 0.1, waterZero: 0.3})
	inland := 0
	for _, w := range got {
		switch s := oceanShare(w.g); {
		case s == 0:
			inland++
		case s > 0.1:
			t.Fatalf("picked a window with %.2f ocean, above the band", s)
		}
	}
	if len(got) != 10 || inland != 3 {
		t.Fatalf("picked %d windows, %d inland; want 10 and 3", len(got), inland)
	}
}
