package main

import (
	"math"
	"slices"

	"hexbiomes/internal/hexmap"
	"hexbiomes/internal/procgen"
	"hexbiomes/internal/procgen/classify"
)

type sample struct {
	grid   *hexmap.Grid
	rivers []procgen.River
	seed   int64 // generator seed, or the real window's position (from 1) in its draw
}

// Mean patch size is left out: on a fixed grid it is the reciprocal of
// manchas_por_100 and would count one property twice (Riitters et al.,
// 1995). Pattern metrics follow FRAGSTATS (McGarigal & Marks, 1995) on hex
// cells; Moran's I (1950); Strahler's hypsometric integral (1952);
// Horton-Strahler order and bifurcation ratio.
var metricNames = []string{
	"agua_frac",
	"manchas_por_100",
	"maior_mancha_frac",
	"densidade_borda",
	"indice_forma_am",
	"shannon",
	"desvio_elev",
	"desvio_temp",
	"desvio_umid",
	"moran_elev",
	"moran_temp",
	"moran_umid",
	"hipsometrica",
	"rho_elev_temp",
	"rho_distagua_umid",
	"rho_lat_temp_abs",
	"rios_por_100_terra",
	"comprimento_medio_rio",
	"ordem_strahler_max",
	"razao_bifurcacao",
	"adj_proibida_frac",
	// Kept out of every D average, so D stays comparable with older reports.
	"rho_temp_umid",
}

func isLand(c *hexmap.Cell) bool { return c.Biome != hexmap.BiomeWater }

// NaN marks a metric undefined for this map (no water, no order-2 river);
// the statistics skip it rather than read it as zero.
func metrics(s sample, rules classify.Rules) map[string]float64 {
	g := s.grid
	cells := g.All()
	n := float64(len(cells))
	m := map[string]float64{}

	area := map[int]int{}
	perimeter := map[int]int{}
	biomeCount := map[hexmap.Biome]int{}
	var pairs, unlike, forbidden, water, landN int
	for _, c := range cells {
		id := *c.RegionID
		area[id]++
		biomeCount[c.Biome]++
		if !isLand(c) {
			water++
		} else {
			landN++
		}
		for _, nc := range c.Coord.Neighbors() {
			nb, ok := g.Get(nc)
			if !ok || *nb.RegionID != id {
				perimeter[id]++
			}
			if !ok || !c.Coord.Less(nc) {
				continue
			}
			pairs++
			if nb.Biome != c.Biome {
				unlike++
				if !classify.CompatibleNeighbors(c.Biome, nb.Biome, rules) {
					forbidden++
				}
			}
		}
	}
	m["agua_frac"] = float64(water) / n
	m["manchas_por_100"] = 100 * float64(len(area)) / n
	largest, shapeAM := 0, 0.0
	for id, a := range area {
		largest = max(largest, a)
		shapeAM += float64(a) * float64(perimeter[id]) / minHexPerimeter(a)
	}
	m["maior_mancha_frac"] = float64(largest) / n
	m["indice_forma_am"] = shapeAM / n
	m["densidade_borda"] = float64(unlike) / float64(pairs)
	m["adj_proibida_frac"] = nanIfZero(float64(forbidden), float64(unlike))
	shannon := 0.0
	for _, k := range biomeCount {
		p := float64(k) / n
		shannon -= p * math.Log(p)
	}
	m["shannon"] = shannon

	// No reach limit: no path is longer than the grid has cells.
	dist := procgen.WaterDistance(g, func(c *hexmap.Cell) bool { return !isLand(c) }, g.Len())
	var elev, temp, hum, lat, dWater, hWater []float64
	for _, c := range cells {
		if !isLand(c) {
			continue
		}
		_, y := c.Coord.ToCartesian()
		elev = append(elev, c.Elevation)
		temp = append(temp, c.Temperature)
		hum = append(hum, c.Humidity)
		lat = append(lat, y)
		if d, ok := dist[c.Coord]; ok {
			dWater = append(dWater, float64(d))
			hWater = append(hWater, c.Humidity)
		}
	}
	m["desvio_elev"], m["desvio_temp"], m["desvio_umid"] = stddev(elev), stddev(temp), stddev(hum)
	m["moran_elev"] = moran(g, func(c *hexmap.Cell) float64 { return c.Elevation })
	m["moran_temp"] = moran(g, func(c *hexmap.Cell) float64 { return c.Temperature })
	m["moran_umid"] = moran(g, func(c *hexmap.Cell) float64 { return c.Humidity })
	m["hipsometrica"] = hypsometric(elev)
	m["rho_elev_temp"] = spearman(elev, temp)
	m["rho_distagua_umid"] = spearman(dWater, hWater)
	m["rho_lat_temp_abs"] = math.Abs(spearman(lat, temp))
	m["rho_temp_umid"] = spearman(temp, hum)

	edges := 0
	for _, r := range s.rivers {
		edges += len(r.Edges)
	}
	m["rios_por_100_terra"] = 100 * float64(len(s.rivers)) / float64(max(landN, 1))
	m["comprimento_medio_rio"] = nanIfZero(float64(edges), float64(len(s.rivers)))
	maxOrder, rb := strahler(s.rivers)
	m["ordem_strahler_max"] = float64(maxOrder)
	m["razao_bifurcacao"] = rb
	return m
}

// The smallest perimeter of a connected patch of a hexagons (Harary &
// Harborth, 1976): perimeter over it is FRAGSTATS' shape index on hexes.
func minHexPerimeter(a int) float64 {
	return 2 * math.Ceil(math.Sqrt(float64(12*a-3)))
}

// Binary weights on the six neighbours, over land.
func moran(g *hexmap.Grid, field func(*hexmap.Cell) float64) float64 {
	var sum float64
	var land []*hexmap.Cell
	for _, c := range g.All() {
		if isLand(c) {
			land = append(land, c)
			sum += field(c)
		}
	}
	if len(land) < 3 {
		return math.NaN()
	}
	mean := sum / float64(len(land))
	var num, den, w float64
	for _, c := range land {
		dc := field(c) - mean
		den += dc * dc
		for _, nb := range g.Neighbors(c.Coord) {
			if isLand(nb) {
				num += dc * (field(nb) - mean)
				w++
			}
		}
	}
	if den == 0 || w == 0 {
		return math.NaN()
	}
	return float64(len(land)) / w * num / den
}

func stddev(v []float64) float64 {
	if len(v) == 0 {
		return math.NaN()
	}
	mean := 0.0
	for _, x := range v {
		mean += x
	}
	mean /= float64(len(v))
	ss := 0.0
	for _, x := range v {
		ss += (x - mean) * (x - mean)
	}
	return math.Sqrt(ss / float64(len(v)))
}

func hypsometric(v []float64) float64 {
	if len(v) == 0 {
		return math.NaN()
	}
	lo, hi, sum := math.Inf(1), math.Inf(-1), 0.0
	for _, x := range v {
		lo, hi, sum = min(lo, x), max(hi, x), sum+x
	}
	if hi == lo {
		return math.NaN()
	}
	return (sum/float64(len(v)) - lo) / (hi - lo)
}

// Rank-based on purpose: the real fields are quantile-mapped, and a monotone
// transform leaves ranks unchanged.
func spearman(a, b []float64) float64 {
	if len(a) < 3 {
		return math.NaN()
	}
	return pearson(ranks(a), ranks(b))
}

func ranks(v []float64) []float64 {
	idx := make([]int, len(v))
	for i := range idx {
		idx[i] = i
	}
	slices.SortFunc(idx, func(i, j int) int { return cmpFloat(v[i], v[j]) })
	r := make([]float64, len(v))
	for i := 0; i < len(idx); {
		j := i
		for j < len(idx) && v[idx[j]] == v[idx[i]] {
			j++
		}
		avg := float64(i+j-1) / 2 // ties share their average rank
		for k := i; k < j; k++ {
			r[idx[k]] = avg
		}
		i = j
	}
	return r
}

func pearson(a, b []float64) float64 {
	var ma, mb float64
	for i := range a {
		ma += a[i]
		mb += b[i]
	}
	ma /= float64(len(a))
	mb /= float64(len(b))
	var sab, saa, sbb float64
	for i := range a {
		sab += (a[i] - ma) * (b[i] - mb)
		saa += (a[i] - ma) * (a[i] - ma)
		sbb += (b[i] - mb) * (b[i] - mb)
	}
	if saa == 0 || sbb == 0 {
		return math.NaN()
	}
	return sab / math.Sqrt(saa*sbb)
}

// GenerateRivers returns every course from source to sea, so courses repeat
// their shared trunk: merge them into one drainage graph first. rb is NaN
// without an order-2 stream.
func strahler(rivers []procgen.River) (maxOrder int, rb float64) {
	down := map[hexmap.AxialCoord]hexmap.AxialCoord{}
	up := map[hexmap.AxialCoord][]hexmap.AxialCoord{}
	for _, r := range rivers {
		for _, e := range r.Edges {
			if _, seen := down[e.From()]; seen {
				continue
			}
			down[e.From()] = e.To()
			up[e.To()] = append(up[e.To()], e.From())
		}
	}
	order := map[hexmap.AxialCoord]int{}
	var orderOf func(c hexmap.AxialCoord) int
	orderOf = func(c hexmap.AxialCoord) int {
		if o, ok := order[c]; ok {
			return o
		}
		o, top := 1, 0
		for _, u := range up[c] {
			uo := orderOf(u)
			switch {
			case uo > o:
				o, top = uo, 1
			case uo == o:
				top++
			}
		}
		if top >= 2 {
			o++
		}
		order[c] = o
		return o
	}
	// A stream ends where the next cell downstream has another order, so
	// counting ends counts streams.
	streams := map[int]int{}
	for c := range down {
		o := orderOf(c)
		maxOrder = max(maxOrder, o)
		if _, isRiver := down[down[c]]; !isRiver || orderOf(down[c]) != o {
			streams[o]++
		}
	}
	if maxOrder < 2 {
		return maxOrder, math.NaN()
	}
	logSum := 0.0
	for k := 1; k < maxOrder; k++ {
		logSum += math.Log(float64(streams[k]) / float64(streams[k+1]))
	}
	return maxOrder, math.Exp(logSum / float64(maxOrder-1))
}

func nanIfZero(num, den float64) float64 {
	if den == 0 {
		return math.NaN()
	}
	return num / den
}

func cmpFloat(a, b float64) int {
	switch {
	case a < b:
		return -1
	case a > b:
		return 1
	}
	return 0
}

func column(pop []map[string]float64, name string) []float64 {
	var v []float64
	for _, m := range pop {
		if x := m[name]; !math.IsNaN(x) {
			v = append(v, x)
		}
	}
	return v
}

func quantile(v []float64, p float64) float64 {
	if len(v) == 0 {
		return math.NaN()
	}
	s := slices.Sorted(slices.Values(v))
	pos := p * float64(len(s)-1)
	i := int(pos)
	if i+1 >= len(s) {
		return s[len(s)-1]
	}
	return s[i] + (pos-float64(i))*(s[i+1]-s[i])
}

// ks is the two-sample Kolmogorov-Smirnov test (Numerical Recipes, §14.3).
func ks(a, b []float64) (d, p float64) {
	if len(a) == 0 || len(b) == 0 {
		return math.NaN(), math.NaN()
	}
	a = slices.Sorted(slices.Values(a))
	b = slices.Sorted(slices.Values(b))
	na, nb := float64(len(a)), float64(len(b))
	for i, j := 0, 0; i < len(a) && j < len(b); {
		v := min(a[i], b[j])
		for i < len(a) && a[i] <= v {
			i++
		}
		for j < len(b) && b[j] <= v {
			j++
		}
		d = max(d, math.Abs(float64(i)/na-float64(j)/nb))
	}
	ne := math.Sqrt(na * nb / (na + nb))
	lambda := (ne + 0.12 + 0.11/ne) * d
	return d, kolmogorovQ(lambda)
}

func kolmogorovQ(lambda float64) float64 {
	if lambda < 1e-3 {
		return 1
	}
	sum, sign := 0.0, 1.0
	for k := 1; k <= 100; k++ {
		term := sign * 2 * math.Exp(-2*float64(k*k)*lambda*lambda)
		sum += term
		if math.Abs(term) < 1e-10 {
			break
		}
		sign = -sign
	}
	return min(max(sum, 0), 1)
}

type biomePair [2]hexmap.Biome

func adjacency(pop []sample) map[biomePair]float64 {
	counts := map[biomePair]float64{}
	for _, s := range pop {
		for _, c := range s.grid.All() {
			for _, nb := range s.grid.Neighbors(c.Coord) {
				if nb.Biome == c.Biome || !c.Coord.Less(nb.Coord) {
					continue
				}
				a, b := c.Biome, nb.Biome
				if a > b {
					a, b = b, a
				}
				counts[biomePair{a, b}]++
			}
		}
	}
	return counts
}

// jsd is the Jensen-Shannon divergence, base 2 (0 identical, 1 disjoint).
func jsd[K comparable](p, q map[K]float64) float64 {
	p, q = normalized(p), normalized(q)
	keys := map[K]bool{}
	for k := range p {
		keys[k] = true
	}
	for k := range q {
		keys[k] = true
	}
	d := 0.0
	for k := range keys {
		mid := (p[k] + q[k]) / 2
		if p[k] > 0 {
			d += p[k] / 2 * math.Log2(p[k]/mid)
		}
		if q[k] > 0 {
			d += q[k] / 2 * math.Log2(q[k]/mid)
		}
	}
	return d
}
