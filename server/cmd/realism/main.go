// Command realism compares the generator's maps with windows of real
// climate data (WorldClim 2.1) classified by the same rules, metric by
// metric (two-sample Kolmogorov-Smirnov), and repeats the generated
// population with one mechanism off at a time (ablation).
//
// Run prep.py once to turn the GeoTIFFs in data/ into raw rasters, then:
//
//	go run ./cmd/realism -out cmd/realism/out
package main

import (
	"encoding/binary"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"math"
	"math/rand/v2"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"sort"
	"strconv"
	"strings"

	"hexbiomes/internal/hexmap"
	"hexbiomes/internal/procgen"
	"hexbiomes/internal/procgen/classify"
)

type config struct {
	name, desc string
	params     func(seed int64) procgen.Params
}

func configsFor(base func(int64) procgen.Params, baseDesc string) []config {
	with := func(f func(*procgen.Params)) func(int64) procgen.Params {
		return func(seed int64) procgen.Params {
			p := base(seed)
			f(&p)
			return p
		}
	}
	return []config{
		{"completo", baseDesc, base},
		{"sem_orografia", "sem acoplamento relevo/água (OrographicEffect = 0)",
			with(func(p *procgen.Params) { p.OrographicEffect = 0 })},
		{"sem_latitude", "sem gradiente de latitude (LatitudeStrength = 0)",
			with(func(p *procgen.Params) { p.LatitudeStrength = 0 })},
		{"so_ruido", "só ruído: nenhum acoplamento ou latitude",
			with(func(p *procgen.Params) {
				p.OrographicEffect, p.LatitudeStrength = 0, 0
			})},
	}
}

// everyParam is the table before -regional or -fixar narrow sweepParams: a
// recipe may name any of them.
var everyParam = slices.Clone(sweepParams)

func allParams() []sweepParam {
	var out []sweepParam
	for _, sp := range slices.Concat(everyParam, regionalKnobs) {
		if !slices.ContainsFunc(out, func(o sweepParam) bool { return o.name == sp.name }) {
			out = append(out, sp)
		}
	}
	return out
}

func configFrom(vals map[string]float64) (func(int64) procgen.Params, float64) {
	all := allParams()
	apply := func(p *procgen.Params, rivers *float64) {
		for name, v := range vals {
			i := slices.IndexFunc(all, func(sp sweepParam) bool { return sp.name == name })
			if i < 0 {
				log.Fatalf("parâmetro desconhecido %q", name)
			}
			all[i].set(p, rivers, v)
		}
	}
	rivers := defaultRivers
	probe := procgen.DefaultParams(1)
	apply(&probe, &rivers)
	return func(seed int64) procgen.Params {
		p, r := procgen.DefaultParams(seed), defaultRivers
		apply(&p, &r)
		return p
	}, rivers
}

func readConfig(path string) map[string]float64 {
	b, err := os.ReadFile(path)
	if err != nil {
		log.Fatal(err)
	}
	var vals map[string]float64
	if err := json.Unmarshal(b, &vals); err != nil {
		log.Fatalf("%s: %v", path, err)
	}
	return vals
}

func loadConfig(path string) (func(int64) procgen.Params, float64, string) {
	f, rivers := configFrom(readConfig(path))
	return f, rivers, fmt.Sprintf("combinação de `%s`", filepath.Base(path))
}

func main() {
	dataDir := flag.String("data", "cmd/realism/data", "directory with elev.f32, bio_1.f32, bio_12.f32 (see prep.py)")
	outDir := flag.String("out", "cmd/realism/out", "output directory")
	n := flag.Int("n", 300, "maps per population")
	width := flag.Int("w", 40, "grid width (columns)")
	height := flag.Int("h", 30, "grid height (rows)")
	// 160 km is the ceiling: at 240 km Earth has almost no window that large
	// with as little ocean as the generated maps (7 in 500,000 draws).
	scalesFlag := flag.String("scales", "10,20,40,80,160", "real cell spacings to test, in km")
	riverDensity := flag.Float64("rivers", defaultRivers, "drained area at which a river starts, in cells, for both populations")
	sweep := flag.Bool("sweep", false, "vary each parameter one at a time instead (see sweep.go)")
	sweepScale := flag.Float64("sweep-scale", 160, "real cell spacing used by -sweep, in km")
	sweepOnly := flag.String("sweep-only", "", "comma-separated parameter names to sweep (default: all)")
	firstSeed := flag.Int("first-seed", 1, "first generator seed (maps use first-seed .. first-seed+n-1)")
	refStream := flag.Uint64("ref-stream", calibrationStream, "real-window sequence: 7 = the one the generator was calibrated on, 8 = held out")
	search := flag.Int("search", 0, "sample this many joint parameter combinations instead (see search.go)")
	searchN := flag.Int("search-n", 100, "maps per combination in -search screening")
	top := flag.Int("top", 20, "best -search combinations re-measured on fresh seeds")
	workers := flag.Int("workers", runtime.NumCPU(), "parallel -search evaluations")
	configFile := flag.String("config", "", "use this parameter combination (melhor.json from -search) instead of the defaults")
	regional := flag.Bool("regional", false, "-sweep/-search/-refine over regionalParams: the space of the regional mode the 5–40 km recipes were refined in (see sweep.go)")
	fixed := flag.String("fixar", "", "-sweep/-search/-refine: comma-separated parameter names left out of the space (kept at the base combination's value)")
	flag.IntVar(&climateThird, "clima", 0, "compare with one third of the real windows by mean annual temperature: 1 coldest, 2 middle, 3 warmest (see refPool.inClimate)")
	flag.BoolVar(&varied, "varied", false, "redraw maps dominated by one biome as the app does (procgen.VariedSeed)")
	variedProbeFile := flag.String("varied-sonda", "", "with -varied, judge the redraw on this combination instead of the one generated, as the app judges it on the temperate recipe at every temperature (out/clima10km/receita_10km_temperada.json)")
	flag.BoolVar(&remapDiverse, "remap-diverse", false, "with -diverse, quantile-map the kept (most varied) real windows again onto the generated marginals (see referenceFrom)")
	flag.Float64Var(&refineStepDiv, "refine-step", 6, "-refine: a continuous parameter moves by its range divided by this")
	flag.Float64Var(&diverseShare, "diverse", 0, "compare against only this share of the real windows, the most varied by Shannon diversity (e.g. 0.25), instead of all of them")
	confirmList := flag.String("confirm", "", "re-measure the combinations in this list (melhores.json format) on fresh seeds and held-out windows (see confirm.go)")
	flag.Float64Var(&refineMaxAquatic, "refine-aquatico", 0.1, "-refine: largest share of maps over 35% water accepted (scope is 0.1; lower leaves a margin for fresh seeds)")
	flag.Float64Var(&minBiomes, "min-biomes", 0, "-search/-confirm: require at least this many biomes covering 5% of the typical map (median), instead of the Shannon criterion")
	refine := flag.String("refine", "", "improve this combination by coordinate descent over sweepParams (see refine.go)")
	reduce := flag.String("reduce", "", "measure which parameters of this combination (melhor.json) matter, and write the smallest combination that keeps its D (see reduce.go)")
	gallery := flag.Bool("gallery", true, "write a gallery of contrasting and typical maps per scale (see gallery.go)")
	flag.StringVar(&fineDataDir, "fine-data", "", "directory with the 30\" rasters elev30.i16, bio_1_30.i16, bio_12_30.i16 (see prep30.py), needed below 40 km")
	flag.Parse()

	if *variedProbeFile != "" {
		variedProbe, _ = configFrom(readConfig(*variedProbeFile))
	}
	if *regional {
		sweepParams = regionalParams()
	}
	if *fixed != "" {
		names := strings.Split(*fixed, ",")
		sweepParams = slices.DeleteFunc(sweepParams, func(sp sweepParam) bool { return slices.Contains(names, sp.name) })
	}
	if err := os.MkdirAll(*outDir, 0o755); err != nil {
		log.Fatal(err)
	}
	if *confirmList != "" {
		runConfirm(*dataDir, *outDir, *confirmList, *n, *width, *height, *sweepScale, *workers)
		return
	}
	if *refine != "" {
		runRefine(*dataDir, *outDir, *refine, *n, *width, *height, *sweepScale, *workers)
		return
	}
	if *reduce != "" {
		runReduce(*dataDir, *outDir, *reduce, *n, *width, *height, *sweepScale, *workers)
		return
	}
	baseDesc := "pipeline completo (procgen.DefaultParams)"
	paramsBase := procgen.DefaultParams
	if *configFile != "" {
		paramsBase, *riverDensity, baseDesc = loadConfig(*configFile)
	}
	configs := configsFor(paramsBase, baseDesc)

	if *search > 0 {
		runSearch(*dataDir, *outDir, *search, *searchN, *n, *top, *workers, *width, *height, *sweepScale)
		return
	}
	if *sweep {
		runSweep(*dataDir, *outDir, *n, *width, *height, *sweepScale, *sweepOnly)
		return
	}
	rules := paramsBase(1).Rules

	gen := map[string][]sample{}
	genMetrics := map[string][]map[string]float64{}
	for _, cfg := range configs {
		gen[cfg.name], genMetrics[cfg.name] = generatePopulation(cfg.params, *firstSeed, *n, *width, *height, *riverDensity)
		writeCSV(filepath.Join(*outDir, "gerado_"+cfg.name+".csv"), genMetrics[cfg.name])
		log.Printf("gerado %s: %d mapas", cfg.name, len(gen[cfg.name]))
	}

	// The real fields are mapped onto the generator's distribution
	// (quantileMap), so collect it from the full pipeline.
	mg := marginalsOf(gen["completo"], rules)

	w := mustLoadWorld(*dataDir)
	var scales []float64
	for _, f := range strings.Split(*scalesFlag, ",") {
		s, err := strconv.ParseFloat(strings.TrimSpace(f), 64)
		if err != nil {
			log.Fatal(err)
		}
		scales = append(scales, s)
	}
	real := map[float64][]sample{}
	realMetrics := map[float64][]map[string]float64{}
	realStats := map[float64]windowStats{}
	for _, km := range scales {
		var grids []*hexmap.Grid
		var st windowStats
		if km < fineBelowKm {
			pool := drawPool(w, 4*referenceSize(*n), referenceSize(*n), *width, *height, km, *refStream)
			ws := pool.pick(referenceSize(*n), mg)
			grids, st.attempts = gridsOf(ws), pool.attempts
			for _, x := range ws {
				st.lats, st.lons = append(st.lats, x.lat), append(st.lons, x.lon)
			}
		} else {
			grids, st = realWindows(w, referenceSize(*n), *width, *height, km, mg.waterMin, mg.waterMax, *refStream)
		}
		realStats[km] = st
		rawCopy := make([]*hexmap.Grid, len(grids))
		if remapDiverse {
			for i, g := range grids {
				rawCopy[i] = g.Clone()
			}
		}
		var keep []int
		real[km], realMetrics[km], keep = referenceFrom(grids, func() []*hexmap.Grid { return rawCopy }, mg, paramsBase(1), *riverDensity, *n)
		if keep != nil {
			st.lats, st.lons = reorder(st.lats, keep), reorder(st.lons, keep)
		}
		writeCSV(filepath.Join(*outDir, fmt.Sprintf("real_%gkm.csv", km)), realMetrics[km])
		log.Printf("real %g km: %d janelas (%d tentativas)", km, len(grids), st.attempts)
		if *gallery {
			writeGallery(filepath.Join(*outDir, fmt.Sprintf("galeria_%gkm", km)), km, baseDesc, *width, *height,
				gen["completo"], genMetrics["completo"], paramsBase, *riverDensity, real[km], realMetrics[km], st)
		}
	}

	writeReport(filepath.Join(*outDir, "relatorio.md"), reportInput{
		n: *n, firstSeed: *firstSeed, stream: *refStream, width: *width, height: *height, rivers: *riverDensity,
		waterMin: mg.waterMin, waterMax: mg.waterMax,
		scales: scales, gen: gen, genMetrics: genMetrics,
		real: real, realMetrics: realMetrics, realStats: realStats, configs: configs,
	})
	log.Printf("relatório em %s", filepath.Join(*outDir, "relatorio.md"))
}

// variedProbe is the configuration the redraw is judged on, as the app
// judges every temperature on the temperate recipe.
var (
	varied      bool
	variedProbe func(int64) procgen.Params
)

// A seed that fails validation is logged and skipped.
func generatePopulation(params func(int64) procgen.Params, first, n, width, height int, riverDensity float64) ([]sample, []map[string]float64) {
	var pop []sample
	var ms []map[string]float64
	for i := range n {
		seed := int64(first + i)
		grid := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, width, height)
		p := params(seed)
		if varied {
			probe := p
			if variedProbe != nil {
				probe = variedProbe(seed)
			}
			p.Seed = procgen.VariedSeed(grid, probe)
		}
		if err := procgen.Generate(grid, grid.SelectAll(), p); err != nil {
			log.Printf("seed %d ignorada: %v", seed, err)
			continue
		}
		s := sample{grid, traceRivers(grid, riverDensity), seed}
		pop = append(pop, s)
		ms = append(ms, metrics(s, p.Rules))
	}
	return pop, ms
}

type marginals struct {
	elev, temp, hum    []float64
	waterMin, waterMax float64
	waterZero          float64 // share of maps with no water at all
}

func marginalsOf(pop []sample, rules classify.Rules) marginals {
	var m marginals
	var water []float64
	for _, s := range pop {
		w := 0
		for _, c := range s.grid.All() {
			if c.Elevation < rules.WaterLevel {
				w++
				continue
			}
			m.elev = append(m.elev, c.Elevation)
			m.temp = append(m.temp, c.Temperature)
			m.hum = append(m.hum, c.Humidity)
		}
		water = append(water, float64(w)/float64(s.grid.Len()))
	}
	slices.Sort(m.elev)
	slices.Sort(m.temp)
	slices.Sort(m.hum)
	m.waterMin, m.waterMax = quantile(water, 0.05), quantile(water, 0.95)
	for _, s := range water {
		if s == 0 {
			m.waterZero++
		}
	}
	m.waterZero /= float64(max(len(water), 1))
	return m
}

func classifyReal(grids []*hexmap.Grid, mg marginals, p procgen.Params, riverDensity float64) ([]sample, []map[string]float64) {
	rules := p.Rules
	quantileMapAll(grids, rules, mg.elev, mg.temp, mg.hum)
	var pop []sample
	var ms []map[string]float64
	for i, g := range grids {
		procgen.ClassifyFields(g, g.SelectAll(), rules)
		s := sample{g, traceRivers(g, riverDensity), int64(i + 1)}
		pop = append(pop, s)
		ms = append(ms, metrics(s, rules))
	}
	return pop, ms
}

func traceRivers(g *hexmap.Grid, minArea float64) []procgen.River {
	return procgen.GenerateRivers(g, minArea)
}

// WorldClim 2.1 at 5': 4320x2160, row 0 at 90°N, column 0 at 180°W.
const (
	rasterW  = 4320
	rasterH  = 2160
	pxPerDeg = 12
	kmPerDeg = 111.32
	// Beyond these, only Antarctica or polar ice and ocean.
	minLat, maxLat = -56.0, 75.0
)

// Below this spacing the 5' grid (~9 km per pixel) is too coarse to average
// over, so windows come from the 30" grid. At 40 km and above the 5' grid is
// kept, so the original results stay exactly reproducible.
const fineBelowKm = 40

var fineDataDir string

// The generator was calibrated against calibrationStream; holdoutStream is
// a disjoint draw to check it did not merely fit those windows.
const (
	calibrationStream uint64 = 7
	holdoutStream     uint64 = 8
)

type raster []float32

type world struct {
	elev, temp, prec raster
	w, h             int
	pxPerDeg         float64
	top, left        float64 // latitude of row 0's top edge, longitude of column 0's left edge
	wrap             bool    // columns wrap around the globe
}

type earth struct {
	coarse world
	fine   *fineRasters // nil when -fine-data was not given
}

func mustLoadWorld(dir string) earth {
	w, err := loadWorld(dir)
	if err != nil {
		log.Fatalf("%v — run prep.py first", err)
	}
	return w
}

func loadWorld(dir string) (earth, error) {
	e := earth{coarse: world{w: rasterW, h: rasterH, pxPerDeg: pxPerDeg, top: 90, left: -180, wrap: true}}
	for name, dst := range map[string]*raster{"elev": &e.coarse.elev, "bio_1": &e.coarse.temp, "bio_12": &e.coarse.prec} {
		b, err := os.ReadFile(filepath.Join(dir, name+".f32"))
		if err != nil {
			return e, err
		}
		if len(b) != rasterW*rasterH*4 {
			return e, fmt.Errorf("%s.f32: %d bytes, want %d", name, len(b), rasterW*rasterH*4)
		}
		r := make(raster, rasterW*rasterH)
		for i := range r {
			r[i] = math.Float32frombits(binary.LittleEndian.Uint32(b[i*4:]))
		}
		*dst = r
	}
	if fineDataDir != "" {
		f, err := openFine(fineDataDir)
		if err != nil {
			return e, err
		}
		e.fine = f
	}
	return e, nil
}

// The 30" files (prep30.py) are 1.3 GB each: read a block at a time.
type fineRasters struct{ elev, temp, prec *os.File }

const (
	finePxPerDeg = 120
	fineW        = 360 * finePxPerDeg
	fineH        = 131 * finePxPerDeg
	fineTop      = 75.0
	fineNoData   = -32768
)

func openFine(dir string) (*fineRasters, error) {
	var f fineRasters
	for name, dst := range map[string]**os.File{"elev30": &f.elev, "bio_1_30": &f.temp, "bio_12_30": &f.prec} {
		h, err := os.Open(filepath.Join(dir, name+".i16"))
		if err != nil {
			return nil, err
		}
		if st, _ := h.Stat(); st.Size() != fineW*fineH*2 {
			return nil, fmt.Errorf("%s.i16: %d bytes, want %d", name, st.Size(), fineW*fineH*2)
		}
		*dst = h
	}
	return &f, nil
}

// Longitudes may run past ±180; columns wrap. Safe for concurrent use.
func (f *fineRasters) block(latLo, latHi, lonLo, lonHi float64) world {
	r0 := max(int(math.Floor((fineTop-latHi)*finePxPerDeg)), 0)
	r1 := min(int(math.Ceil((fineTop-latLo)*finePxPerDeg)), fineH-1)
	c0 := int(math.Floor((lonLo + 180) * finePxPerDeg))
	c1 := int(math.Ceil((lonHi + 180) * finePxPerDeg))
	w, h := c1-c0+1, r1-r0+1
	out := world{w: w, h: h, pxPerDeg: finePxPerDeg, top: fineTop - float64(r0)/finePxPerDeg, left: float64(c0)/finePxPerDeg - 180}
	buf := make([]byte, 2*fineW)
	for _, fl := range []struct {
		file  *os.File
		dst   *raster
		scale float32
	}{{f.elev, &out.elev, 1}, {f.temp, &out.temp, 0.1}, {f.prec, &out.prec, 1}} {
		r := make(raster, w*h)
		for row := range h {
			for c := 0; c < w; {
				gc := ((c0+c)%fineW + fineW) % fineW
				n := min(w-c, fineW-gc)
				off := (int64(r0+row)*fineW + int64(gc)) * 2
				if _, err := fl.file.ReadAt(buf[:2*n], off); err != nil {
					log.Fatal(err)
				}
				for k := range n {
					v := int16(binary.LittleEndian.Uint16(buf[2*k:]))
					if v == fineNoData {
						r[row*w+c+k] = float32(math.NaN())
					} else {
						r[row*w+c+k] = float32(v) * fl.scale
					}
				}
				c += n
			}
		}
		*fl.dst = r
	}
	return out
}

func (w world) at(lat, lon float64) (int, bool) {
	r := int((w.top - lat) * w.pxPerDeg)
	c := int(math.Floor((lon - w.left) * w.pxPerDeg))
	if w.wrap {
		c = ((c % w.w) + w.w) % w.w
	}
	if r < 0 || r >= w.h || c < 0 || c >= w.w {
		return 0, false
	}
	return r*w.w + c, true
}

// footprint averages the square one hex stands for; mostly empty is ocean
// (WorldClim leaves the sea empty).
func (w world) footprint(lat, lon, km float64) (elev, temp, prec float64, land bool) {
	half := km / 2 / kmPerDeg * w.pxPerDeg
	rc, cc := (w.top-lat)*w.pxPerDeg, (lon-w.left)*w.pxPerDeg
	hc := half / math.Cos(lat*math.Pi/180)
	r0, r1 := int(rc-half), max(int(rc+half), int(rc-half))
	c0, c1 := int(cc-hc), max(int(cc+hc), int(cc-hc))
	// A ~10x10 subsample estimates the mean of a coarse footprint as well.
	rs, cs := max(1, (r1-r0)/10), max(1, (c1-c0)/10)
	var total, valid int
	for r := max(r0, 0); r <= min(r1, w.h-1); r += rs {
		for c := c0; c <= c1; c += cs {
			col := c
			if w.wrap {
				col = ((c % w.w) + w.w) % w.w
			} else if c < 0 || c >= w.w {
				continue
			}
			i := r*w.w + col
			total++
			if math.IsNaN(float64(w.temp[i])) || math.IsNaN(float64(w.elev[i])) {
				continue
			}
			valid++
			elev += float64(w.elev[i])
			temp += float64(w.temp[i])
			prec += float64(w.prec[i])
		}
	}
	if valid*2 <= total {
		return 0, 0, 0, false
	}
	v := float64(valid)
	return elev / v, temp / v, prec / v, true
}

type windowStats struct {
	attempts   int
	lats, lons []float64
}

// realWindows keeps windows whose ocean share is within the generated maps'
// 5th-95th percentile, so both populations depict the same kind of place.
// Ocean cells have NaN elevation.
func realWindows(e earth, n, width, height int, km, waterMin, waterMax float64, stream uint64) ([]*hexmap.Grid, windowStats) {
	if km < fineBelowKm && e.fine == nil {
		log.Fatalf("a escala de %g km precisa dos dados de 30\" (-fine-data; ver prep30.py)", km)
	}
	rng := rand.New(rand.NewPCG(uint64(km*1000), stream))
	template := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, width, height)
	var mx, my float64
	for _, c := range template.All() {
		x, y := c.Coord.ToCartesian()
		mx, my = mx+x, my+y
	}
	mx /= float64(template.Len())
	my /= float64(template.Len())

	sinMin, sinMax := math.Sin(minLat*math.Pi/180), math.Sin(maxLat*math.Pi/180)
	var out []*hexmap.Grid
	var st windowStats
	type point struct{ lat, lon float64 }
	pts := make([]point, template.Len())
	for len(out) < n && st.attempts < n*5000 {
		st.attempts++
		// Uniform over the sphere's area: uniform latitude over-represents the
		// poles.
		lat0 := math.Asin(sinMin+rng.Float64()*(sinMax-sinMin)) * 180 / math.Pi
		lon0 := rng.Float64()*360 - 180
		cosLat0 := math.Cos(lat0 * math.Pi / 180)

		g := template.Clone()
		cells := g.All()
		ok := true
		for i, c := range cells {
			x, y := c.Coord.ToCartesian()
			dx, dy := (x-mx)/math.Sqrt(3)*km, (y-my)/math.Sqrt(3)*km
			pts[i] = point{lat0 - dy/kmPerDeg, lon0 + dx/(kmPerDeg*cosLat0)}
			if pts[i].lat < minLat || pts[i].lat > maxLat {
				ok = false
				break
			}
		}
		if !ok {
			continue
		}

		src := e.coarse
		if km < fineBelowKm {
			// The in-memory 5' grid rejects open ocean before a 30" block is read;
			// the margin absorbs coastlines the coarse pixels blur.
			water := 0
			for _, p := range pts {
				if i, in := src.at(p.lat, p.lon); !in || math.IsNaN(float64(src.elev[i])) {
					water++
				}
			}
			if share := float64(water) / float64(len(pts)); share > waterMax+0.15 || share < waterMin-0.15 {
				continue
			}
			latLo, latHi, lonLo, lonHi := math.Inf(1), math.Inf(-1), math.Inf(1), math.Inf(-1)
			for _, p := range pts {
				latLo, latHi = min(latLo, p.lat), max(latHi, p.lat)
				lonLo, lonHi = min(lonLo, p.lon), max(lonHi, p.lon)
			}
			mLat := km / kmPerDeg
			mLon := mLat / math.Cos(max(math.Abs(latLo), math.Abs(latHi))*math.Pi/180)
			src = e.fine.block(latLo-mLat, latHi+mLat, lonLo-mLon, lonHi+mLon)
		}

		water := 0
		for i, c := range cells {
			el, t, p, land := src.footprint(pts[i].lat, pts[i].lon, km)
			if !land {
				water++
				c.Elevation = math.NaN()
				if float64(water) > waterMax*float64(g.Len()) {
					ok = false
					break
				}
				continue
			}
			c.Elevation, c.Temperature, c.Humidity = el, t, p
		}
		share := float64(water) / float64(g.Len())
		if !ok || share < waterMin || share > waterMax {
			continue
		}
		out = append(out, g)
		st.lats = append(st.lats, lat0)
		st.lons = append(st.lons, lon0)
	}
	return out, st
}

// quantileMapAll moves real land values onto the generator's scale by
// quantile matching. Any fixed formula from metres, °C and mm to [0,1] would
// be an arbitrary choice the results depend on; a monotone mapping keeps
// every ordering of the real data, so what still differs is how the values
// are arranged. Ocean cells become water.
func quantileMapAll(grids []*hexmap.Grid, rules classify.Rules, genElev, genTemp, genHum []float64) {
	var e, t, h []float64
	for _, g := range grids {
		for _, c := range g.All() {
			if !math.IsNaN(c.Elevation) {
				e, t, h = append(e, c.Elevation), append(t, c.Temperature), append(h, c.Humidity)
			}
		}
	}
	me, mt, mh := quantileMap(e, genElev), quantileMap(t, genTemp), quantileMap(h, genHum)
	for _, g := range grids {
		for _, c := range g.All() {
			if math.IsNaN(c.Elevation) {
				c.Elevation, c.Temperature, c.Humidity = rules.WaterLevel/2, 0.5, 0.5
				continue
			}
			c.Elevation, c.Temperature, c.Humidity = me(c.Elevation), mt(c.Temperature), mh(c.Humidity)
		}
	}
}

func quantileMap(from, target []float64) func(float64) float64 {
	from = slices.Sorted(slices.Values(from))
	return func(v float64) float64 {
		p := float64(sort.SearchFloat64s(from, v)) / float64(len(from)-1)
		return target[int(math.Round(min(p, 1)*float64(len(target)-1)))]
	}
}

func writeCSV(path string, rows []map[string]float64) {
	var b strings.Builder
	b.WriteString(strings.Join(metricNames, ",") + "\n")
	for _, m := range rows {
		vals := make([]string, len(metricNames))
		for i, name := range metricNames {
			vals[i] = strconv.FormatFloat(m[name], 'g', 6, 64)
		}
		b.WriteString(strings.Join(vals, ",") + "\n")
	}
	if err := os.WriteFile(path, []byte(b.String()), 0o644); err != nil {
		log.Fatal(err)
	}
}
