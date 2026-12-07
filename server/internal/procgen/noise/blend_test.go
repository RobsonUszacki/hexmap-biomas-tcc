package noise

import "testing"

func TestBlendWeightZeroMatchesA(t *testing.T) {
	a := New(1)
	b := NewWorley(2, 2.0)
	bl := NewBlend(a, b, 0)

	for _, p := range [][2]float64{{0.5, 0.5}, {3.1, -2.7}, {-10, 42.3}} {
		want := a.Sample2D(p[0], p[1])
		got := bl.Sample2D(p[0], p[1])
		if want != got {
			t.Errorf("Blend weight 0 Sample2D(%v) = %f, want %f (a unchanged)", p, got, want)
		}
	}
}

func TestBlendWeightOneMatchesB(t *testing.T) {
	a := New(1)
	b := NewWorley(2, 2.0)
	bl := NewBlend(a, b, 1)

	for _, p := range [][2]float64{{0.5, 0.5}, {3.1, -2.7}, {-10, 42.3}} {
		want := b.Sample2D(p[0], p[1])
		got := bl.Sample2D(p[0], p[1])
		if want != got {
			t.Errorf("Blend weight 1 Sample2D(%v) = %f, want %f (b unchanged)", p, got, want)
		}
	}
}

func TestBlendWeightIsClamped(t *testing.T) {
	a := New(1)
	b := NewWorley(2, 2.0)

	blLow := NewBlend(a, b, -5)
	blHigh := NewBlend(a, b, 5)

	if blLow.weight != 0 {
		t.Errorf("expected negative weight to clamp to 0, got %f", blLow.weight)
	}
	if blHigh.weight != 1 {
		t.Errorf("expected weight > 1 to clamp to 1, got %f", blHigh.weight)
	}
}

func TestBlendOctavesDeterministic(t *testing.T) {
	a1 := New(1)
	b1 := NewWorley(2, 2.0)
	bl1 := NewBlend(a1, b1, 0.5)

	a2 := New(1)
	b2 := NewWorley(2, 2.0)
	bl2 := NewBlend(a2, b2, 0.5)

	v1 := bl1.Octaves(2.5, 1.5, 4, 0.5)
	v2 := bl2.Octaves(2.5, 1.5, 4, 0.5)
	if v1 != v2 {
		t.Errorf("Blend Octaves differs across identical setups: %f vs %f", v1, v2)
	}
}
