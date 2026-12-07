package noise

import "testing"

func TestSameSeedAndParamsProduceSameResult(t *testing.T) {
	n1 := New(1234)
	n2 := New(1234)

	for _, p := range [][2]float64{{0.5, 0.5}, {3.1, -2.7}, {-10, 42.3}} {
		v1 := n1.Sample2D(p[0], p[1])
		v2 := n2.Sample2D(p[0], p[1])
		if v1 != v2 {
			t.Errorf("Sample2D(%v) differs across generators with same seed: %f vs %f", p, v1, v2)
		}
	}
}

func TestDifferentSeedsProduceDifferentResults(t *testing.T) {
	n1 := New(1)
	n2 := New(2)

	same := true
	for x := 0.0; x < 10; x++ {
		for y := 0.0; y < 10; y++ {
			if n1.Sample2D(x+0.37, y+0.61) != n2.Sample2D(x+0.37, y+0.61) {
				same = false
			}
		}
	}
	if same {
		t.Errorf("expected different seeds to produce different noise fields")
	}
}

func TestSample2DIsDeterministicAcrossCalls(t *testing.T) {
	n := New(99)
	v1 := n.Sample2D(7.25, -3.5)
	v2 := n.Sample2D(7.25, -3.5)
	if v1 != v2 {
		t.Errorf("repeated Sample2D calls with same point differ: %f vs %f", v1, v2)
	}
}

func TestOctavesSameSeedSameParamsDeterministic(t *testing.T) {
	n1 := New(555)
	n2 := New(555)

	v1 := n1.Octaves(2.5, 1.5, 4, 0.5)
	v2 := n2.Octaves(2.5, 1.5, 4, 0.5)
	if v1 != v2 {
		t.Errorf("Octaves differs across generators with same seed: %f vs %f", v1, v2)
	}
}

func TestSample2DStaysWithinExpectedRange(t *testing.T) {
	n := New(7)
	for x := 0.0; x < 20; x += 0.33 {
		for y := 0.0; y < 20; y += 0.33 {
			v := n.Sample2D(x, y)
			if v < -1.5 || v > 1.5 {
				t.Errorf("Sample2D(%f,%f) = %f out of expected range", x, y, v)
			}
		}
	}
}
