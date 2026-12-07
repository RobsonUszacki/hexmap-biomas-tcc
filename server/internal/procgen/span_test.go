package procgen

import (
	"testing"

	"hexbiomes/internal/hexmap"
)

func minOf(v []float64) float64 {
	m := v[0]
	for _, x := range v {
		m = min(m, x)
	}
	return m
}

func maxOf(v []float64) float64 {
	m := v[0]
	for _, x := range v {
		m = max(m, x)
	}
	return m
}

func TestRawNoiseAndTrend(t *testing.T) {
	fields := func(p Params) *hexmap.Grid {
		g := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 40, 30)
		sel := g.SelectAll()
		GenerateFields(g, sel, p)
		return g
	}
	var means []float64
	for seed := int64(1); seed <= 20; seed++ {
		p := DefaultParams(seed)
		p.RawNoise, p.ClimateGain, p.LatitudeStrength = true, 0.5, 0
		g := fields(p)
		lo, hi, sum := 1.0, 0.0, 0.0
		for _, c := range g.All() {
			lo, hi, sum = min(lo, c.Temperature), max(hi, c.Temperature), sum+c.Temperature
		}
		if hi-lo > 0.4 {
			t.Fatalf("seed %d: raw temperature spans %.2f–%.2f", seed, lo, hi)
		}
		means = append(means, sum/float64(g.Len()))
	}
	if minOf(means) > 0.3 || maxOf(means) < 0.7 {
		t.Fatalf("raw bases of 20 seeds only cover %.2f–%.2f", minOf(means), maxOf(means))
	}

	p := DefaultParams(5)
	p.RawNoise, p.ClimateGain, p.HumidityTrend = true, 0.01, 0.5
	g := fields(p)
	tr := trendFor(g, p.Seed)
	var low, high []float64
	for _, c := range g.All() {
		x, y := c.Coord.ToCartesian()
		if v := tr.at(x, y); v < -0.3 {
			low = append(low, c.Humidity)
		} else if v > 0.3 {
			high = append(high, c.Humidity)
		}
	}
	if d := maxOf(high) - minOf(low); minOf(high)-maxOf(low) < 0.25 {
		t.Fatalf("humidity trend: edges overlap (spread %.2f)", d)
	}
}

func TestCoastAndReliefSkew(t *testing.T) {
	fields := func(p Params) *hexmap.Grid {
		g := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 40, 30)
		sel := g.SelectAll()
		GenerateFields(g, sel, p)
		return g
	}
	for seed := int64(1); seed <= 10; seed++ {
		p := DefaultParams(seed)
		p.RawNoise, p.CoastShare, p.CoastRise = true, 1, 0.5
		g := fields(p)
		tr := trendFor(g, seed)
		var seaSide, landSide int
		for _, c := range g.All() {
			x, y := c.Coord.ToCartesian()
			water := c.Elevation < p.Rules.WaterLevel
			if v := tr.at(x, y); v < -0.25 && water {
				seaSide++
			} else if v > 0.25 && water {
				landSide++
			}
		}
		if seaSide == 0 || landSide > seaSide {
			t.Fatalf("seed %d: water on the sea edge %d, inland %d", seed, seaSide, landSide)
		}
	}

	hyps := func(skew float64) float64 {
		sum := 0.0
		for seed := int64(1); seed <= 10; seed++ {
			p := DefaultParams(seed)
			p.RawNoise, p.ReliefSkew = true, skew
			lo, hi, mean := 1.0, 0.0, 0.0
			g := fields(p)
			for _, c := range g.All() {
				lo, hi, mean = min(lo, c.Elevation), max(hi, c.Elevation), mean+c.Elevation/float64(g.Len())
			}
			sum += (mean - lo) / (hi - lo)
		}
		return sum / 10
	}
	if flat, skewedUp := hyps(0), hyps(6); skewedUp <= flat+0.03 {
		t.Fatalf("relief skew 6: hypsometric integral %.3f, unskewed %.3f", skewedUp, flat)
	}
}

func TestClimateZone(t *testing.T) {
	var means []float64
	for seed := int64(1); seed <= 20; seed++ {
		p := DefaultParams(seed)
		p.RawNoise, p.ClimateGain, p.LatitudeStrength = true, 0.1, 0
		p.ClimateZone, p.ZoneLapse, p.OrographicEffect = 1, 0.5, 1
		g := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 40, 30)
		sel := g.SelectAll()
		if err := Generate(g, sel, p); err != nil {
			t.Fatal(err)
		}
		var lowT, highT, lowN, highN, sum float64
		for _, c := range g.All() {
			sum += c.Temperature
			switch {
			case c.Elevation < p.Rules.WaterLevel+0.1:
				lowT, lowN = lowT+c.Temperature, lowN+1
			case c.Elevation > p.Rules.MountainLevel-0.1:
				highT, highN = highT+c.Temperature, highN+1
			}
		}
		if lowN > 0 && highN > 0 && highT/highN >= lowT/lowN {
			t.Fatalf("seed %d: high ground %.3f not colder than low %.3f", seed, highT/highN, lowT/lowN)
		}
		means = append(means, sum/float64(g.Len()))
	}
	if minOf(means) > 0.3 || maxOf(means) < 0.6 {
		t.Fatalf("zone levels of 20 seeds only cover %.2f–%.2f", minOf(means), maxOf(means))
	}
}

func TestRegionalMechanismsAreSelectionIndependent(t *testing.T) {
	for seed := int64(1); seed <= 6; seed++ {
		p := DefaultParams(seed)
		p.RawNoise, p.ReliefGain, p.ReliefTrend, p.HumidityTrend = true, 3, 0.3, 0.4
		p.CoastShare, p.CoastRise, p.CoastShape, p.CoastRiseJitter = 0.5, 0.7, 0.5, 0.5
		p.ReliefSkew, p.TrendJitter = 5, 0.8
		p.ClimateZone, p.HumidityGain, p.ReliefWarp, p.HumiditySpan = 0.7, 2, 0.4, 0.5
		p.ReliefJitter, p.DomainWarp, p.ClimatePersistence = 0.5, 0.3, 0.6
		full := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 40, 30)
		scoped := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 40, 30)
		GenerateFields(full, full.SelectAll(), p)
		sel := hexmap.Selection{}
		for _, c := range scoped.All() {
			if x, y := c.Coord.ToCartesian(); x >= 10 && x < 20 && y >= 8 && y < 16 {
				sel[c.Coord] = true
			}
		}
		if len(sel) < 8 {
			t.Fatalf("test setup: selection has %d cells", len(sel))
		}
		GenerateFields(scoped, sel, p)
		for coord := range sel {
			want, _ := full.Get(coord)
			got, _ := scoped.Get(coord)
			if got.Elevation != want.Elevation || got.Temperature != want.Temperature || got.Humidity != want.Humidity {
				t.Fatalf("seed %d, cell %v: patch %v/%v/%v, whole map %v/%v/%v", seed, coord,
					got.Elevation, got.Temperature, got.Humidity, want.Elevation, want.Temperature, want.Humidity)
			}
		}
	}
}
