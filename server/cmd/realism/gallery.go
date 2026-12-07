package main

import (
	"encoding/json"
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

// The gallery keeps individual maps: generated seeds whose metrics disagree
// most among themselves, plus the most typical generated and real maps. One
// good metric says nothing about the rest; these show it. A metric is good
// in the middle fifth of the real maps' percentiles, bad outside 96%.
const (
	galleryGoodBand = 0.1
	galleryBadTail  = 0.02
	galleryContrast = 10 // contrasting seeds kept per gallery
	galleryTypical  = 3  // typical generated maps, and typical real windows
)

type metricVerdict struct {
	Metric     string  `json:"metrica"`
	Value      float64 `json:"valor"`
	Percentile float64 `json:"percentil_no_real"`
	RealMedian float64 `json:"mediana_real"`
}

type galleryEntry struct {
	Kind    string          `json:"tipo"` // contraste | tipico_gerado | tipico_real
	Seed    int64           `json:"semente,omitempty"`
	Lat     float64         `json:"lat,omitempty"`
	Lon     float64         `json:"lon,omitempty"`
	Project string          `json:"projeto"`
	Good    []metricVerdict `json:"boas"`
	Bad     []metricVerdict `json:"ruins"`
	Typical float64         `json:"distancia_media_da_mediana"` // mean |q-0.5|: 0 = median on every metric
}

func percentileIn(sorted []float64, x float64) float64 {
	lo, _ := slices.BinarySearch(sorted, x)
	hi := lo
	for hi < len(sorted) && sorted[hi] == x {
		hi++
	}
	return (float64(lo) + float64(hi-lo)/2) / float64(len(sorted))
}

func judge(m map[string]float64, realSorted map[string][]float64, realMed map[string]float64, trivial map[string]bool) (good, bad []metricVerdict, typical float64) {
	n := 0
	for _, name := range scoredMetrics {
		x, r := m[name], realSorted[name]
		if math.IsNaN(x) || len(r) == 0 {
			continue
		}
		q := percentileIn(r, x)
		v := metricVerdict{name, x, q, realMed[name]}
		typical += math.Abs(q - 0.5)
		n++
		switch {
		// Half the real maps share one value on some metrics: counting those as
		// good would only pad the list.
		case math.Abs(q-0.5) <= galleryGoodBand && !trivial[name]:
			good = append(good, v)
		case q < galleryBadTail || q > 1-galleryBadTail:
			bad = append(bad, v)
		}
	}
	return good, bad, typical / float64(max(n, 1))
}

func writeGallery(dir string, km float64, label string, width, height int,
	gen []sample, genM []map[string]float64, paramsFor func(int64) procgen.Params, rivers float64,
	real []sample, realM []map[string]float64, st windowStats) {

	if err := os.MkdirAll(filepath.Join(dir, "projetos"), 0o755); err != nil {
		log.Fatal(err)
	}
	realSorted, realMed, trivial := map[string][]float64{}, map[string]float64{}, map[string]bool{}
	for _, name := range scoredMetrics {
		col := column(realM, name)
		slices.Sort(col)
		realSorted[name], realMed[name] = col, quantile(col, 0.5)
		trivial[name] = quantile(col, 0.25) == quantile(col, 0.75)
	}

	type scored struct {
		i         int
		good, bad []metricVerdict
		typical   float64
	}
	judgeAll := func(ms []map[string]float64) []scored {
		out := make([]scored, len(ms))
		for i, m := range ms {
			g, b, t := judge(m, realSorted, realMed, trivial)
			out[i] = scored{i, g, b, t}
		}
		return out
	}
	gs, rs := judgeAll(genM), judgeAll(realM)

	// Rewards many metrics at the median AND several outside almost every real
	// map.
	extremity := func(bad []metricVerdict) float64 {
		e := 0.0
		for _, v := range bad {
			e += math.Abs(v.Percentile - 0.5)
		}
		return e
	}
	contrast := slices.Clone(gs)
	contrast = slices.DeleteFunc(contrast, func(s scored) bool { return len(s.good) < 4 || len(s.bad) < 2 })
	slices.SortFunc(contrast, func(a, b scored) int {
		if pa, pb := len(a.good)*len(a.bad), len(b.good)*len(b.bad); pa != pb {
			return pb - pa
		}
		return cmpFloat(extremity(b.bad), extremity(a.bad))
	})
	byTypical := func(s []scored) []scored {
		c := slices.Clone(s)
		slices.SortFunc(c, func(a, b scored) int { return cmpFloat(a.typical, b.typical) })
		return c
	}

	var entries []galleryEntry
	addGen := func(kind string, s scored) {
		smp := gen[s.i]
		name := fmt.Sprintf("%s_semente_%d.json", kind, smp.seed)
		writeProject(filepath.Join(dir, "projetos", name), smp, width, height, paramsFor(smp.seed), rivers, true)
		entries = append(entries, galleryEntry{Kind: kind, Seed: smp.seed, Project: "projetos/" + name, Good: s.good, Bad: s.bad, Typical: s.typical})
	}
	for _, s := range contrast[:min(galleryContrast, len(contrast))] {
		addGen("contraste", s)
	}
	for _, s := range byTypical(gs)[:min(galleryTypical, len(gs))] {
		addGen("tipico_gerado", s)
	}
	for _, s := range byTypical(rs)[:min(galleryTypical, len(rs))] {
		lat, lon := st.lats[s.i], st.lons[s.i]
		lonN := math.Mod(lon+540, 360) - 180
		name := fmt.Sprintf("tipico_real_%.2f_%.2f.json", lat, lonN)
		// Preserved, so opening it does not regenerate the real region away.
		writeProject(filepath.Join(dir, "projetos", name), real[s.i], width, height, paramsFor(1), rivers, true)
		entries = append(entries, galleryEntry{Kind: "tipico_real", Lat: lat, Lon: lonN, Project: "projetos/" + name, Good: s.good, Bad: s.bad, Typical: s.typical})
	}

	b, _ := json.MarshalIndent(entries, "", "  ")
	if err := os.WriteFile(filepath.Join(dir, "galeria.json"), b, 0o644); err != nil {
		log.Fatal(err)
	}
	variety := fmt.Sprintf("Variedade, na mediana por mapa: gerado %g biomas com 5%% ou mais das células (Shannon %.2f, maior mancha %.0f%%); real %g (Shannon %.2f, maior mancha %.0f%%).",
		medianBiomes(gen), quantile(column(genM, "shannon"), 0.5), 100*quantile(column(genM, "maior_mancha_frac"), 0.5),
		medianBiomes(real), quantile(column(realM, "shannon"), 0.5), 100*quantile(column(realM, "maior_mancha_frac"), 0.5))
	writeGalleryMD(filepath.Join(dir, "galeria.md"), km, label, variety, len(contrast), entries)
	log.Printf("galeria em %s (%d contrastes candidatos)", dir, len(contrast))
}

func writeGalleryMD(path string, km float64, label, variety string, candidates int, entries []galleryEntry) {
	var b strings.Builder
	p := func(format string, args ...any) { fmt.Fprintf(&b, format, args...) }
	p("# Galeria de mapas — %g km por célula\n\n", km)
	p("Gerador: %s.%s\n\n%s\n\nCada métrica de um mapa é situada entre os mapas reais da mesma escala pelo seu percentil ali. ", label, map[bool]string{true: fmt.Sprintf(" Referência: os %.0f%% recortes reais mais diversos.", 100*diverseShare), false: ""}[diverseShare > 0], variety)
	p("**Boa**: entre os percentis 40 e 60 do real. **Ruim**: abaixo do 2 ou acima do 98, fora de 96%% dos mapas reais. ")
	p("Métricas em que a maioria dos mapas reais tem o mesmo valor não contam como boas.\n\n")
	p("Os arquivos em `projetos/` abrem na interface (Abrir projeto). Todos vêm com as células preservadas, para o mapa salvo não ser regenerado ao abrir: os reais não vêm do gerador, e os gerados podem usar parâmetros experimentais que a interface ainda não tem.\n\n")
	p("**Contraste**: sementes com muitas métricas boas e algumas ruins ao mesmo tempo (%d candidatas com pelo menos 4 boas e 2 ruins; as primeiras %d, pelo produto boas × ruins). ", candidates, galleryContrast)
	p("Servem para ver, mapa a mapa, que acertar a mediana real em várias métricas não torna o mapa plausível.\n\n")
	p("**Típico**: os mapas mais próximos da mediana real em média (menor distância média do percentil 50), gerados e reais, como referência.\n\n")

	list := func(vs []metricVerdict, withMedian bool) string {
		var parts []string
		for _, v := range vs {
			s := fmt.Sprintf("`%s` %.3g (p%.0f", v.Metric, v.Value, 100*v.Percentile)
			if withMedian {
				s += fmt.Sprintf("; real %.3g", v.RealMedian)
			}
			parts = append(parts, s+")")
		}
		if len(parts) == 0 {
			return "—"
		}
		return strings.Join(parts, ", ")
	}
	for _, kind := range []string{"contraste", "tipico_gerado", "tipico_real"} {
		title := map[string]string{"contraste": "Contrastes", "tipico_gerado": "Gerados típicos", "tipico_real": "Recortes reais típicos"}[kind]
		p("## %s\n\n| mapa | distância média | boas | ruins | projeto |\n|---|---|---|---|---|\n", title)
		for _, e := range entries {
			if e.Kind != kind {
				continue
			}
			id := fmt.Sprintf("semente %d", e.Seed)
			if kind == "tipico_real" {
				id = fmt.Sprintf("%.2f°, %.2f°", e.Lat, e.Lon)
			}
			p("| %s | %.3f | %d: %s | %d: %s | [%s](%s) |\n", id, e.Typical, len(e.Good), list(e.Good, false), len(e.Bad), list(e.Bad, true), filepath.Base(e.Project), e.Project)
		}
		p("\n")
	}
	if err := os.WriteFile(path, []byte(b.String()), 0o644); err != nil {
		log.Fatal(err)
	}
}

func writeProject(path string, s sample, width, height int, p procgen.Params, rivers float64, preserve bool) {
	g := s.grid.Clone()
	if preserve {
		for _, c := range g.All() {
			c.Preserved = true
		}
	}
	for _, c := range g.All() {
		c.Origin = hexmap.OriginGenerated
	}
	proj := &hexmap.Project{
		Width: width, Height: height, Orientation: hexmap.OrientationPointyTop,
		Seed: s.seed, Params: generationParams(p), Grid: g,
	}
	if len(s.rivers) > 0 {
		proj.Rivers, _ = json.Marshal(s.rivers)
	}
	b, err := json.Marshal(proj)
	if err != nil {
		log.Fatal(err)
	}
	if err := os.WriteFile(path, b, 0o644); err != nil {
		log.Fatal(err)
	}
}

// The regional fields are not part of a project, so a seed generated with
// another recipe reopens as saved but regenerates with the temperate one.
func generationParams(p procgen.Params) hexmap.GenerationParams {
	allowed := p.AllowedBiomes
	if len(allowed) == 0 {
		allowed = hexmap.FixedBiomes
	}
	return hexmap.GenerationParams{
		HumidityLevel: p.HumidityLevel, SpatialVariation: p.SpatialVariation,
		AllowedBiomes: allowed, PaintedInfluence: p.PaintedInfluence,
		RiverAmount: procgen.DefaultRiverAmount, Temperature: procgen.DefaultTemperature,
	}
}
