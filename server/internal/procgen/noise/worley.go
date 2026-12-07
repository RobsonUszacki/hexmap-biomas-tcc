package noise

import "math"

// WorleyNoise derives feature points on demand from the cell and the seed,
// so memory stays bounded and results reproducible.
type WorleyNoise struct {
	seed     int64
	cellSize float64
}

func NewWorley(seed int64, cellSize float64) *WorleyNoise {
	if cellSize <= 0 {
		cellSize = 1
	}
	return &WorleyNoise{seed: seed, cellSize: cellSize}
}

func (w *WorleyNoise) featurePoint(cx, cy int) (float64, float64) {
	mixedUnsigned := uint64(w.seed) ^ (uint64(cx)*0x9E3779B97F4A7C15 + uint64(cy)*0xC2B2AE3D27D4EB4F)
	mixed := int64(mixedUnsigned)
	rnd := DeterministicRand(mixed)
	fx := float64(rnd(10000)) / 10000
	fy := float64(rnd(10000)) / 10000
	return (float64(cx) + fx) * w.cellSize, (float64(cy) + fy) * w.cellSize
}

// Sample2D maps F1, the distance to the nearest feature point, to about
// [-1, 1] like Perlin: 1 on a point, -1 a cell's width away.
func (w *WorleyNoise) Sample2D(x, y float64) float64 {
	cx := floorInt(x / w.cellSize)
	cy := floorInt(y / w.cellSize)

	minDist := math.MaxFloat64
	for dx := -1; dx <= 1; dx++ {
		for dy := -1; dy <= 1; dy++ {
			px, py := w.featurePoint(cx+dx, cy+dy)
			d := math.Hypot(x-px, y-py)
			if d < minDist {
				minDist = d
			}
		}
	}

	normalized := 1 - 2*clamp01(minDist/w.cellSize)
	return normalized
}

func (w *WorleyNoise) Octaves(x, y float64, octaves int, persistence float64) float64 {
	return fbm(w.Sample2D, x, y, octaves, persistence)
}

func clamp01(v float64) float64 {
	if v < 0 {
		return 0
	}
	if v > 1 {
		return 1
	}
	return v
}
