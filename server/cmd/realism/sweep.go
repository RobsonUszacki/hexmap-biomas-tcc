package main

import (
	"fmt"
	"log"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"hexbiomes/internal/hexmap"
	"hexbiomes/internal/procgen"
)

// sweepParam is one parameter varied by -sweep, the others at DefaultParams.
// The default value is not written here but found by comparison with
// DefaultParams (defaultValue), so it cannot go stale.
type sweepParam struct {
	name   string
	values []float64
	set    func(p *procgen.Params, rivers *float64, v float64)
}

var dial = []float64{0, 0.25, 0.5, 0.75, 1}

// adj_proibida_frac is 0 on every generated map by construction (Validate),
// so its D would only track the reference.
var scoredMetrics = slices.DeleteFunc(slices.Clone(metricNames), func(m string) bool { return m == "adj_proibida_frac" || m == "rho_temp_umid" })

// PaintedInfluence and RegionContinuity act only on painted or preserved
// cells, so they are left out.
var sweepParams = []sweepParam{
	{"perfil_temperatura", dial, func(p *procgen.Params, _ *float64, v float64) { p.TemperatureProfile = v }},
	{"nivel_umidade", dial, func(p *procgen.Params, _ *float64, v float64) { p.HumidityLevel = v }},
	{"intensidade_relevo", dial, func(p *procgen.Params, _ *float64, v float64) { p.ReliefIntensity = v }},
	{"variacao_espacial", dial, func(p *procgen.Params, _ *float64, v float64) { p.SpatialVariation = v }},
	{"mistura_worley", dial, func(p *procgen.Params, _ *float64, v float64) {
		if v > 0 {
			p.ElevationNoiseKind, p.WorleyBlend = procgen.NoiseKindBlend, v
		}
	}},
	{"gradiente_latitude", dial, func(p *procgen.Params, _ *float64, v float64) { p.LatitudeStrength = v }},
	{"efeito_orografico", dial, func(p *procgen.Params, _ *float64, v float64) { p.OrographicEffect = v }},
	{"continentalidade", dial, func(p *procgen.Params, _ *float64, v float64) { p.Continentality = v }},
	{"nivel_agua", []float64{0.15, 0.2, 0.25, 0.3, 0.35}, func(p *procgen.Params, _ *float64, v float64) { p.Rules.WaterLevel = v }},
	{"nivel_montanha", []float64{0.65, 0.7, 0.75, 0.8, 0.85}, func(p *procgen.Params, _ *float64, v float64) { p.Rules.MountainLevel = v }},
	{"area_rios", []float64{4, 6, 8, 12, 16, 24, 36}, func(_ *procgen.Params, r *float64, v float64) { *r = v }},
}

// regionalKnobs are the regional mode's fields. Zooms are powers of two (-3
// is features 8x larger). Not swept alone: regionalParams picks their
// ranges, and configFrom reads recipes through them.
var regionalKnobs = []sweepParam{
	{"amplitude_relevo", []float64{0.1, 0.25, 0.5, 0.75, 1}, func(p *procgen.Params, _ *float64, v float64) { p.ReliefSpan = v }},
	{"zoom_relevo_log2", []float64{-4, -3, -2, -1, 0, 1}, func(p *procgen.Params, _ *float64, v float64) { p.ElevationZoom = math.Pow(2, v) }},
	{"zoom_temp_log2", []float64{-6, -5, -4, -3, -2, -1, 0, 1}, func(p *procgen.Params, _ *float64, v float64) { p.TemperatureZoom = math.Pow(2, v) }},
	{"zoom_umid_log2", []float64{-6, -5, -4, -3, -2, -1, 0, 1}, func(p *procgen.Params, _ *float64, v float64) { p.HumidityZoom = math.Pow(2, v) }},
	{"oitavas_relevo", []float64{2, 3, 4, 5, 6, 7, 8, 9}, func(p *procgen.Params, _ *float64, v float64) { p.ElevationOctaves = int(v) }},
	{"escala_lapse", []float64{0.5, 1, 2, 3, 4}, func(p *procgen.Params, _ *float64, v float64) { p.LapseScale = v }},
	{"escala_costa", []float64{0.05, 0.25, 0.5, 1, 1.5}, func(p *procgen.Params, _ *float64, v float64) { p.CoastalScale = v }},
	{"escala_chuva", []float64{0, 0.5, 1, 1.5}, func(p *procgen.Params, _ *float64, v float64) { p.RainShadowScale = max(v, 0.001) }},
	{"ruido_bruto", []float64{0, 1}, func(p *procgen.Params, _ *float64, v float64) { p.RawNoise = v >= 0.5 }},
	{"ganho_clima", []float64{0.25, 0.5, 1, 1.5, 2}, func(p *procgen.Params, _ *float64, v float64) { p.ClimateGain = v }},
	{"ganho_relevo", []float64{0.5, 1, 1.5, 2, 3}, func(p *procgen.Params, _ *float64, v float64) { p.ReliefGain = v }},
	{"tendencia_umid", []float64{0, 0.25, 0.5}, func(p *procgen.Params, _ *float64, v float64) { p.HumidityTrend = v }},
	{"tendencia_relevo", []float64{0, 0.25, 0.5}, func(p *procgen.Params, _ *float64, v float64) { p.ReliefTrend = v }},
	{"costa_frac", []float64{0, 0.25, 0.5, 0.75, 1}, func(p *procgen.Params, _ *float64, v float64) { p.CoastShare = v }},
	{"costa_subida", []float64{0.2, 0.4, 0.6, 0.8}, func(p *procgen.Params, _ *float64, v float64) { p.CoastRise = v }},
	{"costa_forma", []float64{0.3, 0.5, 0.7, 1}, func(p *procgen.Params, _ *float64, v float64) { p.CoastShape = v }},
	{"assimetria_relevo", []float64{-4, -2, 0, 2, 4}, func(p *procgen.Params, _ *float64, v float64) { p.ReliefSkew = v }},
	{"jitter_tendencia", []float64{0, 0.5, 1}, func(p *procgen.Params, _ *float64, v float64) { p.TrendJitter = v }},
	{"persistencia_clima", []float64{0, 0.4, 0.5, 0.6, 0.7}, func(p *procgen.Params, _ *float64, v float64) { p.ClimatePersistence = v }},
	{"alcance_costa", []float64{0, 2, 4, 6, 10}, func(p *procgen.Params, _ *float64, v float64) { p.CoastRangeCells = int(v) }},
	{"distorcao_dominio", []float64{0, 0.25, 0.5, 1}, func(p *procgen.Params, _ *float64, v float64) { p.DomainWarp = v }},
	{"jitter_relevo", []float64{0, 0.25, 0.5, 0.75, 1}, func(p *procgen.Params, _ *float64, v float64) { p.ReliefJitter = v }},
	{"ganho_umid", []float64{0, 0.5, 1, 2, 3}, func(p *procgen.Params, _ *float64, v float64) { p.HumidityGain = v }},
	{"faixa_umid", []float64{0.25, 0.5, 0.75, 1}, func(p *procgen.Params, _ *float64, v float64) { p.HumiditySpan = v }},
	{"zona_climatica", []float64{0, 0.5, 0.8, 1}, func(p *procgen.Params, _ *float64, v float64) { p.ClimateZone = v }},
	{"queda_altitude", []float64{0, 0.2, 0.4, 0.6}, func(p *procgen.Params, _ *float64, v float64) { p.ZoneLapse = v }},
	{"costa_jitter", []float64{0, 0.5, 0.9}, func(p *procgen.Params, _ *float64, v float64) { p.CoastRiseJitter = v }},
	{"costa_base", []float64{0, 1}, func(p *procgen.Params, _ *float64, v float64) { p.MaritimeToBase = v >= 0.5 }},
	{"distorcao_relevo", []float64{0, 0.5, 1, 2}, func(p *procgen.Params, _ *float64, v float64) { p.ReliefWarp = v }},
}

// regionalParams (-regional) is the space the 5-40 km recipes were refined
// in. 0 is in every optional mechanism's range, so a search can switch it
// off.
func regionalParams() []sweepParam {
	byName := map[string]sweepParam{}
	for _, sp := range slices.Concat(sweepParams, regionalKnobs) {
		byName[sp.name] = sp
	}
	with := func(name string, values ...float64) sweepParam {
		sp, ok := byName[name]
		if !ok {
			panic("regionalParams: unknown parameter " + name)
		}
		sp.values = values
		return sp
	}
	return []sweepParam{
		with("ruido_bruto", 0, 1, 1, 1),
		with("efeito_orografico", 0.5, 1),
		with("gradiente_latitude", 0, 0.5),
		with("zona_climatica", 0, 1),
		with("queda_altitude", 0, 0.75),
		with("escala_lapse", 1, 3.5),
		with("zoom_temp_log2", -6, 0),
		with("zoom_umid_log2", -6, 0),
		with("zoom_relevo_log2", -1, 1),
		with("oitavas_relevo", 4, 6, 8),
		with("ganho_clima", 0.25, 1.5),
		with("ganho_umid", 0.5, 3),
		with("faixa_umid", 0.3, 1),
		with("tendencia_umid", 0, 0.6),
		with("escala_chuva", 0.001, 1),
		with("escala_costa", 0.5, 1.5),
		with("ganho_relevo", 1, 4),
		with("amplitude_relevo", 0.5, 1),
		with("assimetria_relevo", 0, 8),
		with("distorcao_relevo", 0, 0.7),
		with("tendencia_relevo", 0, 0.5),
		with("jitter_tendencia", 0, 1),
		with("continentalidade", 0, 0.4),
		with("nivel_agua", 0.15, 0.28),
		with("nivel_montanha", 0.65, 0.78),
		with("costa_frac", 0, 0.7),
		with("costa_subida", 0.3, 0.9),
		with("costa_forma", 0.3, 1),
		with("persistencia_clima", 0, 0.4, 0.5, 0.6, 0.7),
		with("alcance_costa", 0, 2, 4, 10),
		with("distorcao_dominio", 0, 1),
		with("costa_jitter", 0, 0.9),
		with("costa_base", 0, 1),
		with("mistura_worley", 0, 1),
		with("perfil_temperatura", 0.25, 0.75),
		with("nivel_umidade", 0.25, 0.75),
		with("intensidade_relevo", 0.25, 0.75),
		with("variacao_espacial", 0.25, 0.75),
		with("jitter_relevo", 0, 1),
	}
}

// remapDiverse quantile-maps again after -diverse picks the most varied
// windows. Without it those windows, wetter and higher than the rest, stay
// wetter and higher than the generated maps by construction: shifting the
// generator shifts the mapping with it.
var remapDiverse bool

// fresh returns the same raw windows again: classifyReal works in place.
func referenceFrom(grids []*hexmap.Grid, fresh func() []*hexmap.Grid, mg marginals, p procgen.Params, rivers float64, n int) ([]sample, []map[string]float64, []int) {
	real, realM := classifyReal(grids, mg, p, rivers)
	if diverseShare <= 0 {
		return real, realM, nil
	}
	real, realM, keep := keepDiverse(real, realM, n)
	if remapDiverse {
		real, realM = classifyReal(reorder(fresh(), keep), mg, p, rivers)
	}
	return real, realM, keep
}

// diverseShare narrows the reference to the most varied real regions: most
// of Earth's 120 km windows are one biome, and a hexcrawl map is not.
var diverseShare float64

func referenceSize(n int) int {
	if diverseShare > 0 {
		return int(math.Ceil(float64(n) / diverseShare))
	}
	return n
}

func keepDiverse(pop []sample, ms []map[string]float64, n int) ([]sample, []map[string]float64, []int) {
	idx := make([]int, len(pop))
	for i := range idx {
		idx[i] = i
	}
	slices.SortStableFunc(idx, func(a, b int) int { return cmpFloat(ms[b]["shannon"], ms[a]["shannon"]) })
	idx = idx[:min(n, len(idx))]
	slices.Sort(idx)
	return reorder(pop, idx), reorder(ms, idx), idx
}

func reorder[T any](v []T, idx []int) []T {
	out := make([]T, len(idx))
	for i, k := range idx {
		out[i] = v[k]
	}
	return out
}

// biomesAbove ignores stray cells: only biomes covering at least share.
func biomesAbove(g *hexmap.Grid, share float64) int {
	count := map[hexmap.Biome]int{}
	for _, c := range g.All() {
		count[c.Biome]++
	}
	k := 0
	for _, c := range count {
		if float64(c) >= share*float64(g.Len()) {
			k++
		}
	}
	return k
}

func medianBiomes(pop []sample) float64 {
	var v []float64
	for _, s := range pop {
		v = append(v, float64(biomesAbove(s.grid, 0.05)))
	}
	return quantile(v, 0.5)
}

type sweepResult struct {
	value                                float64
	isDefault                            bool
	d                                    map[string]float64
	genMed                               map[string]float64
	realMed                              map[string]float64
	meanD, adj                           float64
	nGen, nRea                           int
	realShannonQ25                       float64
	genBiomes, realBiomes, genWaterHeavy float64
	// genPinned: the larger share of land at a field limit (0 or 1).
	genPinned float64
}

// A field clamped at its limit over much of the land is clamped in the real
// windows too by the quantile mapping, so D falls without the map being any
// more plausible (the 10 km recipe found before this bound had 42% of its
// land at temperature 0).
const maxPinned = 0.10

func pinnedShare(pop []sample, waterLevel float64) float64 {
	var t, h, land int
	for _, s := range pop {
		for _, c := range s.grid.All() {
			if c.Elevation < waterLevel {
				continue
			}
			land++
			if c.Temperature <= 0.001 || c.Temperature >= 0.999 {
				t++
			}
			if c.Humidity <= 0.001 || c.Humidity >= 0.999 {
				h++
			}
		}
	}
	return float64(max(t, h)) / float64(max(land, 1))
}

// Must cover every swept configuration's water share (water level 0.35
// reaches ~20%).
const maxRawOcean = 0.35

// runSweep rebuilds the real reference for each configuration, matched to
// its own water share and field distributions: a reference matched to the
// defaults would make the default win by construction. It judges how the
// values are arranged, not the distributions themselves, which depend on
// the region the user wants anyway.
func runSweep(dataDir, outDir string, n, width, height int, km float64, only string) {
	w := mustLoadWorld(dataDir)
	// Few windows fall in the lowest water band, and a short reference inflates
	// D by itself.
	raw := drawPool(w, 15*n, referenceSize(n), width, height, km, calibrationStream)

	// Noise floor: the defaults on other seeds. A smaller "improvement" is noise.
	a := sweepPoint(raw, procgen.DefaultParams, 1, n, width, height, defaultRivers)
	b := sweepPoint(raw, procgen.DefaultParams, n+1, n, width, height, defaultRivers)
	var diffs []float64
	for _, name := range scoredMetrics {
		if d := math.Abs(a.d[name] - b.d[name]); !math.IsNaN(d) {
			diffs = append(diffs, d)
		}
	}
	nf := noiseFloor{meanD: math.Abs(a.meanD - b.meanD), median: quantile(diffs, 0.5), max: slices.Max(diffs)}
	nf.threshold = max(0.03, 2*nf.median)
	// The mean over ~20 metrics moves far less than any one: a tighter bar.
	nf.meanThreshold = max(0.015, 3*nf.meanD)
	log.Printf("piso de ruído: D médio %.3f, mediana por métrica %.3f, máximo %.3f -> limiar %.3f", nf.meanD, nf.median, nf.max, nf.threshold)

	params := sweepParams
	if only != "" {
		names := strings.Split(only, ",")
		params = slices.DeleteFunc(slices.Clone(params), func(sp sweepParam) bool { return !slices.Contains(names, sp.name) })
	}

	defaultKey := configKey(procgen.DefaultParams(1), defaultRivers)
	cache := map[string]sweepResult{}
	results := map[string][]sweepResult{}
	for _, sp := range params {
		for _, v := range sp.values {
			rivers := defaultRivers
			paramsFor := func(seed int64) procgen.Params {
				p := procgen.DefaultParams(seed)
				sp.set(&p, &rivers, v)
				return p
			}
			p1 := paramsFor(1) // also resolves rivers before keying
			key := configKey(p1, rivers)
			r, ok := cache[key]
			if !ok {
				r = sweepPoint(raw, paramsFor, 1, n, width, height, rivers)
				cache[key] = r
			}
			r.value, r.isDefault = v, key == defaultKey
			results[sp.name] = append(results[sp.name], r)
			log.Printf("%s = %g: D médio %.3f (gerados %d, reais %d)", sp.name, v, r.meanD, r.nGen, r.nRea)
		}
	}
	writeSweepCSV(filepath.Join(outDir, "sweep.csv"), params, results)
	writeSweepReport(filepath.Join(outDir, "sweep.md"), params, results, n, km, nf)
	log.Printf("sweep em %s", filepath.Join(outDir, "sweep.md"))
}

func sweepPoint(raw refPool, paramsFor func(int64) procgen.Params, first, n, width, height int, rivers float64) sweepResult {
	p1 := paramsFor(1)
	gen, genM := generatePopulation(paramsFor, first, n, width, height, rivers)
	mg := marginalsOf(gen, p1.Rules)

	grids := gridsOf(raw.pick(referenceSize(n), mg))
	if len(grids) < referenceSize(n) {
		log.Printf("aviso: só %d janelas reais na faixa de água %.3f–%.3f; o D desse ponto fica inflado", len(grids), mg.waterMin, mg.waterMax)
	}
	real, realM, _ := referenceFrom(grids, func() []*hexmap.Grid { return gridsOf(raw.pick(referenceSize(n), mg)) }, mg, p1, rivers, n)

	r := sweepResult{d: map[string]float64{}, genMed: map[string]float64{}, realMed: map[string]float64{}, nGen: len(gen), nRea: len(real)}
	for _, name := range metricNames {
		g, re := column(genM, name), column(realM, name)
		r.d[name], _ = ks(g, re)
		r.genMed[name], r.realMed[name] = quantile(g, 0.5), quantile(re, 0.5)
	}
	r.meanD = meanDOver(genM, realM, scoredMetrics)
	r.realShannonQ25 = quantile(column(realM, "shannon"), 0.25)
	r.genBiomes, r.realBiomes = medianBiomes(gen), medianBiomes(real)
	r.genPinned = pinnedShare(gen, p1.Rules.WaterLevel)
	for _, m := range genM {
		if m["agua_frac"] > maxRawOcean {
			r.genWaterHeavy++
		}
	}
	r.genWaterHeavy /= float64(max(len(genM), 1))
	r.adj = jsd(adjacency(gen), adjacency(real))
	return r
}

type window struct {
	g        *hexmap.Grid
	lat, lon float64
}

func windowsOf(grids []*hexmap.Grid, st windowStats) []window {
	out := make([]window, len(grids))
	for i, g := range grids {
		out[i] = window{g, st.lats[i], st.lons[i]}
	}
	return out
}

func gridsOf(ws []window) []*hexmap.Grid {
	out := make([]*hexmap.Grid, len(ws))
	for i, w := range ws {
		out[i] = w.g
	}
	return out
}

// Below 40 km almost every land window is far from the sea (at 6 km, 4% of a
// mixed draw matched the default water share), so the pool is drawn in two
// parts, with and without sea, and pick combines them in the generated
// maps' proportion.
type refPool struct {
	mixed, coast, inland []window
	attempts             int
}

func drawPool(e earth, coastN, inlandN, width, height int, km float64, stream uint64) refPool {
	if climateThird > 0 {
		coastN, inlandN = 3*coastN, 3*inlandN
	}
	if km >= fineBelowKm {
		g, st := realWindows(e, coastN, width, height, km, 0, maxRawOcean, stream)
		log.Printf("referência: %d janelas reais brutas a %g km (%d tentativas)", len(g), km, st.attempts)
		return refPool{mixed: windowsOf(g, st), attempts: st.attempts}.inClimate(climateThird)
	}
	cg, cst := realWindows(e, coastN, width, height, km, 1e-9, maxRawOcean, stream)
	ig, ist := realWindows(e, inlandN, width, height, km, 0, 0, stream+100)
	log.Printf("referência: %d janelas reais com mar e %d sem a %g km (%d tentativas)", len(cg), len(ig), km, cst.attempts+ist.attempts)
	rc, ri := float64(len(cg))/float64(max(cst.attempts, 1)), float64(len(ig))/float64(max(ist.attempts, 1))
	log.Printf("referência: fração natural de janelas sem mar %.3f", ri/max(ri+rc, 1e-12))
	return refPool{coast: windowsOf(cg, cst), inland: windowsOf(ig, ist), attempts: cst.attempts + ist.attempts}.inClimate(climateThird)
}

// climateThird (-clima) compares a generator configured for one kind of
// region with real regions of that climate third: a whole-world reference
// squeezed into one climate loses the windows' own spread.
var climateThird int

// The thirds are taken within each part, so the coast/inland split holds.
func (rp refPool) inClimate(k int) refPool {
	if k <= 0 {
		return rp
	}
	third := func(ws []window) []window {
		if len(ws) == 0 {
			return ws
		}
		ts := make([]float64, len(ws))
		for i, w := range ws {
			ts[i] = meanLandTemperature(w.g)
		}
		sorted := slices.Clone(ts)
		slices.Sort(sorted)
		lo, hi := quantile(sorted, float64(k-1)/3), quantile(sorted, float64(k)/3)
		var out []window
		for i, w := range ws {
			if ts[i] >= lo && (ts[i] < hi || k == 3) {
				out = append(out, w)
			}
		}
		return out
	}
	out := refPool{mixed: third(rp.mixed), coast: third(rp.coast), inland: third(rp.inland), attempts: rp.attempts}
	log.Printf("referência: terço %d do clima, %d janelas com mar, %d sem, %d mistas", k, len(out.coast), len(out.inland), len(out.mixed))
	return out
}

func meanLandTemperature(g *hexmap.Grid) float64 {
	sum, n := 0.0, 0
	for _, c := range g.All() {
		if !math.IsNaN(c.Elevation) && !math.IsNaN(c.Temperature) {
			sum += c.Temperature
			n++
		}
	}
	return sum / float64(max(n, 1))
}

func (rp refPool) pick(n int, mg marginals) []window {
	take := func(from []window, k int, lo, hi float64) []window {
		var out []window
		for _, w := range from {
			if len(out) == k {
				break
			}
			if share := oceanShare(w.g); share >= lo && share <= hi {
				out = append(out, window{w.g.Clone(), w.lat, w.lon})
			}
		}
		return out
	}
	if rp.mixed != nil {
		return take(rp.mixed, n, mg.waterMin, mg.waterMax)
	}
	out := take(rp.inland, int(math.Round(mg.waterZero*float64(n))), 0, 0)
	return append(out, take(rp.coast, n-len(out), 1e-9, max(mg.waterMax, 1e-9))...)
}

func oceanShare(g *hexmap.Grid) float64 {
	ocean := 0
	for _, c := range g.All() {
		if math.IsNaN(c.Elevation) {
			ocean++
		}
	}
	return float64(ocean) / float64(g.Len())
}

func writeSweepCSV(path string, params []sweepParam, results map[string][]sweepResult) {
	var b strings.Builder
	b.WriteString("parametro,valor,metrica,D,mediana_gerado,mediana_real,n_gerado,n_real\n")
	for _, sp := range params {
		for _, r := range results[sp.name] {
			for _, name := range metricNames {
				fmt.Fprintf(&b, "%s,%g,%s,%.4f,%.4f,%.4f,%d,%d\n", sp.name, r.value, name, r.d[name], r.genMed[name], r.realMed[name], r.nGen, r.nRea)
			}
			fmt.Fprintf(&b, "%s,%g,D_medio,%.4f,,,%d,%d\n", sp.name, r.value, r.meanD, r.nGen, r.nRea)
			fmt.Fprintf(&b, "%s,%g,JSD_adjacencias,%.4f,,,%d,%d\n", sp.name, r.value, r.adj, r.nGen, r.nRea)
		}
	}
	if err := os.WriteFile(path, []byte(b.String()), 0o644); err != nil {
		log.Fatal(err)
	}
}

func best(rs []sweepResult, score func(sweepResult) float64) sweepResult {
	b := rs[0]
	for _, r := range rs[1:] {
		if s := score(r); !math.IsNaN(s) && (math.IsNaN(score(b)) || s < score(b)) {
			b = r
		}
	}
	return b
}

type noiseFloor struct{ meanD, median, max, threshold, meanThreshold float64 }

func writeSweepReport(path string, params []sweepParam, results map[string][]sweepResult, n int, km float64, nf noiseFloor) {
	var b strings.Builder
	p := func(format string, args ...any) { fmt.Fprintf(&b, format, args...) }

	p("# Varredura de parâmetros × plausibilidade geográfica\n\n")
	p("Gerado por `go run ./cmd/realism -sweep`. Cada parâmetro foi variado sozinho, com os demais em `procgen.DefaultParams`; ")
	p("%d mapas por ponto, referência real a %g km reconstruída para cada ponto (mesma faixa de água, mesmas distribuições de campo). ", n, km)
	p("D = estatística de Kolmogorov-Smirnov contra a referência (menor = mais próximo do real). ")
	p("Como as distribuições de cada campo são igualadas por construção, a varredura julga o ARRANJO espacial, não quanto frio/água/umidade o mapa tem.\n\n")
	p("**Piso de ruído** — o padrão repetido com as sementes %d–%d: o D médio muda %.3f; o D de uma métrica muda %.3f na mediana e até %.3f. ", n+1, 2*n, nf.meanD, nf.median, nf.max)
	p("Por métrica, melhorias de até **%.3f** (o dobro da mediana, mínimo 0,03) são tratadas como empate com o padrão; no D médio, que oscila menos, até **%.3f** (o triplo da sua variação, mínimo 0,015).\n\n", nf.threshold, nf.meanThreshold)
	p("`adj_proibida_frac` fica fora da varredura: o gerado é 0 por construção, então ela mede a referência, não o gerador.\n\n")

	p("## 1. Melhor valor de cada parâmetro (D médio)\n\n")
	p("| parâmetro | padrão | D médio no padrão | melhor valor | D médio no melhor | ganho | JSD adjacências no melhor |\n|---|---|---|---|---|---|---|\n")
	for _, sp := range params {
		rs := results[sp.name]
		bm := best(rs, func(r sweepResult) float64 { return r.meanD })
		def := defaultOf(sp.name, rs)
		verdict := fmt.Sprintf("**%g**", bm.value)
		if !bm.isDefault && def.meanD-bm.meanD <= nf.meanThreshold {
			verdict = fmt.Sprintf("%g (empate)", bm.value)
		}
		p("| %s | %g | %.3f | %s | %.3f | %.3f | %.3f |\n", sp.name, def.value, def.meanD, verdict, bm.meanD, def.meanD-bm.meanD, bm.adj)
	}

	p("\n## 2. Melhor valor por métrica\n\n")
	p("Cada célula: valor do parâmetro que minimiza o D daquela métrica, e o D obtido. `=` quando o melhor é o padrão; ")
	p("`·` quando nenhum valor melhora o padrão além do piso de ruído (%.3f).\n\n", nf.threshold)
	for _, chunk := range chunks(params, 6) {
		p("| métrica |")
		for _, sp := range chunk {
			p(" %s |", sp.name)
		}
		p("\n|---|%s\n", strings.Repeat("---|", len(chunk)))
		for _, name := range append(slices.Clone(scoredMetrics), "JSD_adjacencias") {
			p("| %s |", name)
			for _, sp := range chunk {
				score := func(r sweepResult) float64 { return r.d[name] }
				if name == "JSD_adjacencias" {
					score = func(r sweepResult) float64 { return r.adj }
				}
				rs := results[sp.name]
				bm, def := best(rs, score), defaultOf(sp.name, rs)
				switch {
				case math.IsNaN(score(bm)):
					p(" — |")
				case bm.isDefault:
					p(" = (%.2f) |", score(bm))
				case score(def)-score(bm) <= nf.threshold:
					p(" · |")
				default:
					p(" **%g** (%.2f←%.2f) |", bm.value, score(bm), score(def))
				}
			}
			p("\n")
		}
		p("\n")
	}

	p("## 3. Detalhe por parâmetro\n\n")
	p("D de cada métrica em cada valor; o menor da linha em negrito. A última coluna é a mediana real (para comparar com a do gerado, no CSV).\n\n")
	for _, sp := range params {
		rs := results[sp.name]
		p("### %s (padrão %g)\n\n| métrica |", sp.name, defaultOf(sp.name, rs).value)
		for _, r := range rs {
			p(" %g |", r.value)
		}
		p("\n|---|%s\n", strings.Repeat("---|", len(rs)))
		row := func(label string, score func(sweepResult) float64) {
			bm := best(rs, score)
			p("| %s |", label)
			for _, r := range rs {
				if s := score(r); r.value == bm.value && !math.IsNaN(s) {
					p(" **%.3f** |", s)
				} else {
					p(" %.3f |", s)
				}
			}
			p("\n")
		}
		for _, name := range scoredMetrics {
			row(name, func(r sweepResult) float64 { return r.d[name] })
		}
		row("**D médio**", func(r sweepResult) float64 { return r.meanD })
		row("**JSD adjacências**", func(r sweepResult) float64 { return r.adj })
		p("| mapas gerados / reais |")
		for _, r := range rs {
			p(" %d / %d |", r.nGen, r.nRea)
		}
		p("\n\n")
	}

	if err := os.WriteFile(path, []byte(b.String()), 0o644); err != nil {
		log.Fatal(err)
	}
}

// Fails loudly if a default change moves the default outside the list.
func defaultOf(name string, rs []sweepResult) sweepResult {
	for _, r := range rs {
		if r.isDefault {
			return r
		}
	}
	log.Fatalf("%s: o valor padrão de procgen.DefaultParams não está entre os valores varridos", name)
	return sweepResult{}
}

func chunks[T any](s []T, size int) [][]T {
	var out [][]T
	for len(s) > size {
		out = append(out, s[:size])
		s = s[size:]
	}
	return append(out, s)
}

// The interface's default (settings.ts), so the evaluated configuration is
// exactly the one a new map gets.
var defaultRivers = procgen.RiverMinArea(procgen.DefaultRiverAmount)

// Independent of the seed, so sweep points with the same parameters share
// one evaluation.
func configKey(p procgen.Params, rivers float64) string {
	key := fmt.Sprintf("%+v|%g", p, rivers)
	return key[strings.Index(key, " "):] // drop the seed
}

func defaultValue(sp sweepParam) (float64, bool) {
	want := configKey(procgen.DefaultParams(1), defaultRivers)
	for _, v := range sp.values {
		p, rivers := procgen.DefaultParams(1), defaultRivers
		sp.set(&p, &rivers, v)
		if configKey(p, rivers) == want {
			return v, true
		}
	}
	return 0, false
}
