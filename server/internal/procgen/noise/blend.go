package noise

// Blend mixes two Samplers, so elevation can blend Perlin and Worley.
type Blend struct {
	a, b   Sampler
	weight float64
}

// NewBlend clamps weight to [0, 1]: 0 is a, 1 is b.
func NewBlend(a, b Sampler, weight float64) *Blend {
	return &Blend{a: a, b: b, weight: clamp01(weight)}
}

func (bl *Blend) Sample2D(x, y float64) float64 {
	if bl.weight == 0 {
		return bl.a.Sample2D(x, y)
	}
	if bl.weight == 1 {
		return bl.b.Sample2D(x, y)
	}
	va := bl.a.Sample2D(x, y)
	vb := bl.b.Sample2D(x, y)
	return va + (vb-va)*bl.weight
}

func (bl *Blend) Octaves(x, y float64, octaves int, persistence float64) float64 {
	if bl.weight == 0 {
		return bl.a.Octaves(x, y, octaves, persistence)
	}
	if bl.weight == 1 {
		return bl.b.Octaves(x, y, octaves, persistence)
	}
	va := bl.a.Octaves(x, y, octaves, persistence)
	vb := bl.b.Octaves(x, y, octaves, persistence)
	return va + (vb-va)*bl.weight
}
