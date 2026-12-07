// Package noise holds the seeded 2D generators: improved Perlin noise
// (Perlin, 2002) and Worley noise (Worley, 1996).
package noise

type Sampler interface {
	Sample2D(x, y float64) float64
	Octaves(x, y float64, octaves int, persistence float64) float64
}

type Noise struct {
	perm [512]byte
}

// Diagonals, the 2D analogue of Perlin's cube-edge directions: no
// axis-aligned clumping.
var gradients = [4][2]float64{
	{1, 1},
	{-1, 1},
	{1, -1},
	{-1, -1},
}

func New(seed int64) *Noise {
	n := &Noise{}

	var p [256]byte
	for i := range p {
		p[i] = byte(i)
	}

	nextRand := DeterministicRand(seed)
	for i := 255; i > 0; i-- {
		j := nextRand(i + 1)
		p[i], p[j] = p[j], p[i]
	}

	for i := 0; i < 256; i++ {
		n.perm[i] = p[i]
		n.perm[i+256] = p[i]
	}
	return n
}

func fade(t float64) float64 {
	// Quintic: zero first and second derivatives at the ends (Perlin, 2002).
	return t * t * t * (t*(t*6-15) + 10)
}

func lerp(t, a, b float64) float64 {
	return a + t*(b-a)
}

func (n *Noise) gradientAt(ix, iy int) [2]float64 {
	idx := n.perm[(int(n.perm[ix&255])+iy)&255] & 3
	return gradients[idx]
}

// Sample2D lies approximately in [-1, 1].
func (n *Noise) Sample2D(x, y float64) float64 {
	x0 := floorInt(x)
	y0 := floorInt(y)
	x1 := x0 + 1
	y1 := y0 + 1

	sx := fade(x - float64(x0))
	sy := fade(y - float64(y0))

	dotGrid := func(ix, iy int, px, py float64) float64 {
		g := n.gradientAt(ix, iy)
		dx := px - float64(ix)
		dy := py - float64(iy)
		return g[0]*dx + g[1]*dy
	}

	n00 := dotGrid(x0, y0, x, y)
	n10 := dotGrid(x1, y0, x, y)
	n01 := dotGrid(x0, y1, x, y)
	n11 := dotGrid(x1, y1, x, y)

	ix0 := lerp(sx, n00, n10)
	ix1 := lerp(sx, n01, n11)
	return lerp(sy, ix0, ix1)
}

func (n *Noise) Octaves(x, y float64, octaves int, persistence float64) float64 {
	return fbm(n.Sample2D, x, y, octaves, persistence)
}

// Non-integer, so the octaves' lattices do not line up: Perlin noise is 0 on
// its lattice, and aligned lattices left calm patches on a regular grid.
const octaveShift = 0.6180339887

func fbm(sample func(x, y float64) float64, x, y float64, octaves int, persistence float64) float64 {
	total := 0.0
	frequency := 1.0
	amplitude := 1.0
	maxValue := 0.0

	for i := 0; i < octaves; i++ {
		shift := float64(i) * octaveShift
		total += sample(x*frequency+shift, y*frequency+shift) * amplitude
		maxValue += amplitude
		amplitude *= persistence
		frequency *= 2
	}

	if maxValue == 0 {
		return 0
	}
	return total / maxValue
}

func floorInt(v float64) int {
	i := int(v)
	if v < 0 && float64(i) != v {
		i--
	}
	return i
}
