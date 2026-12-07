package main

import (
	"math"
	"testing"

	"hexbiomes/internal/hexmap"
)

func TestInClimateThirds(t *testing.T) {
	var ws []window
	for i := range 9 {
		g := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 2, 2)
		for k, c := range g.All() {
			c.Temperature = float64(i)
			if k == 0 {
				c.Elevation, c.Temperature = math.NaN(), 1000 // ocean: must not count
			}
		}
		ws = append(ws, window{g: g})
	}
	seen := map[*hexmap.Grid]bool{}
	for k := 1; k <= 3; k++ {
		got := refPool{inland: ws}.inClimate(k).inland
		if len(got) != 3 {
			t.Fatalf("third %d: %d windows, want 3", k, len(got))
		}
		for _, w := range got {
			if m := meanLandTemperature(w.g); m < float64(3*(k-1)) || m > float64(3*k-1) {
				t.Errorf("third %d holds a window at %v", k, m)
			}
			seen[w.g] = true
		}
	}
	if len(seen) != 9 {
		t.Errorf("%d of 9 windows in some third", len(seen))
	}
}
