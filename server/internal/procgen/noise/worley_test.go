package noise

import "testing"

func TestWorleySameSeedProducesSameResult(t *testing.T) {
	w1 := NewWorley(1234, 2.0)
	w2 := NewWorley(1234, 2.0)

	for _, p := range [][2]float64{{0.5, 0.5}, {3.1, -2.7}, {-10, 42.3}} {
		v1 := w1.Sample2D(p[0], p[1])
		v2 := w2.Sample2D(p[0], p[1])
		if v1 != v2 {
			t.Errorf("Sample2D(%v) differs across generators with same seed: %f vs %f", p, v1, v2)
		}
	}
}

func TestWorleyDifferentSeedsProduceDifferentResults(t *testing.T) {
	w1 := NewWorley(1, 2.0)
	w2 := NewWorley(2, 2.0)

	same := true
	for x := 0.0; x < 10; x++ {
		for y := 0.0; y < 10; y++ {
			if w1.Sample2D(x+0.37, y+0.61) != w2.Sample2D(x+0.37, y+0.61) {
				same = false
			}
		}
	}
	if same {
		t.Errorf("expected different seeds to produce different noise fields")
	}
}

func TestWorleySample2DStaysWithinExpectedRange(t *testing.T) {
	w := NewWorley(7, 1.5)
	for x := 0.0; x < 20; x += 0.33 {
		for y := 0.0; y < 20; y += 0.33 {
			v := w.Sample2D(x, y)
			if v < -1.0001 || v > 1.0001 {
				t.Errorf("Sample2D(%f,%f) = %f out of expected range", x, y, v)
			}
		}
	}
}

func TestWorleyOctavesDeterministic(t *testing.T) {
	w1 := NewWorley(555, 2.0)
	w2 := NewWorley(555, 2.0)

	v1 := w1.Octaves(2.5, 1.5, 4, 0.5)
	v2 := w2.Octaves(2.5, 1.5, 4, 0.5)
	if v1 != v2 {
		t.Errorf("Octaves differs across generators with same seed: %f vs %f", v1, v2)
	}
}

func TestWorleyClustersNearFeaturePoints(t *testing.T) {
	w := NewWorley(42, 4.0)

	nearSum, farSum := 0.0, 0.0
	const samples = 50
	for i := 0; i < samples; i++ {
		fx, fy := w.featurePoint(i, i-3)
		nearSum += w.Sample2D(fx+0.01, fy+0.01)
		farSum += w.Sample2D(fx+2.0, fy+2.0)
	}

	nearAvg := nearSum / samples
	farAvg := farSum / samples
	if nearAvg <= farAvg {
		t.Errorf("expected samples near feature points (avg %f) to score higher than far samples (avg %f)", nearAvg, farAvg)
	}
}

func TestNewWorleyRejectsNonPositiveCellSize(t *testing.T) {
	w := NewWorley(1, 0)
	if w.cellSize != 1 {
		t.Errorf("expected non-positive cellSize to default to 1, got %f", w.cellSize)
	}
}
