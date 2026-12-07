package main

import (
	"fmt"
	"log"
	"math"
	"os"
	"slices"
	"strings"

	"hexbiomes/internal/hexmap"
	"hexbiomes/internal/procgen/classify"
)

type reportInput struct {
	firstSeed          int
	stream             uint64
	n, width, height   int
	rivers             float64
	waterMin, waterMax float64
	scales             []float64
	gen                map[string][]sample
	genMetrics         map[string][]map[string]float64
	real               map[float64][]sample
	realMetrics        map[float64][]map[string]float64
	realStats          map[float64]windowStats
	configs            []config
}

var biomeNames = map[hexmap.Biome]string{
	hexmap.BiomeWater: "Água", hexmap.BiomePlain: "Planície", hexmap.BiomeForest: "Floresta",
	hexmap.BiomeSwamp: "Pântano", hexmap.BiomeDesert: "Deserto", hexmap.BiomeMountain: "Montanha",
	hexmap.BiomeTundra: "Tundra", hexmap.BiomeTaiga: "Taiga", hexmap.BiomeJungle: "Selva",
	hexmap.BiomeSnowPeak: "Pico nevado",
}

func meanD(a, b []map[string]float64) float64 { return meanDOver(a, b, scoredMetrics) }

func meanDOver(a, b []map[string]float64, names []string) float64 {
	sum, k := 0.0, 0
	for _, name := range names {
		if d, _ := ks(column(a, name), column(b, name)); !math.IsNaN(d) {
			sum += d
			k++
		}
	}
	return sum / float64(k)
}

func writeReport(path string, in reportInput) {
	var b strings.Builder
	p := func(format string, args ...any) { fmt.Fprintf(&b, format, args...) }

	p("# Avaliação da plausibilidade geográfica\n\n")
	p("Gerado por `go run ./cmd/realism`. %d mapas por população (sementes %d–%d), grade %d×%d, rios a partir de %g células drenadas, ", in.n, in.firstSeed, in.firstSeed+in.n-1, in.width, in.height, in.rivers)
	stream := "o conjunto usado na calibração do gerador"
	if in.stream != calibrationStream {
		stream = "um conjunto independente, não usado na calibração"
	}
	p("janelas reais da sequência %d (%s).\n", in.stream, stream)
	p("D médio = média do D sobre as %d métricas, sem `adj_proibida_frac` (que é 0 no gerado por construção e é tratada à parte na seção 5).\n", len(scoredMetrics))
	p("Janelas reais aceitas com fração de oceano entre %.3f e %.3f (p5–p95 dos mapas gerados).\n\n", in.waterMin, in.waterMax)

	p("## 1. Escala equivalente\n\n")
	p("O gerador não tem escala física; a referência foi amostrada em várias distâncias entre centros de células. ")
	p("D médio = média, sobre as métricas, da estatística de Kolmogorov-Smirnov entre o pipeline completo e a referência naquela escala.\n\n")
	p("| escala (km) | janelas | tentativas | |lat| mediana | D médio |\n|---|---|---|---|---|\n")
	best, bestD := in.scales[0], math.Inf(1)
	for _, km := range in.scales {
		d := meanD(in.genMetrics["completo"], in.realMetrics[km])
		if d < bestD {
			best, bestD = km, d
		}
		var absLat []float64
		for _, l := range in.realStats[km].lats {
			absLat = append(absLat, math.Abs(l))
		}
		p("| %g | %d | %d | %.1f° | %.3f |\n", km, len(in.real[km]), in.realStats[km].attempts, quantile(absLat, 0.5), d)
	}
	p("\nEscala adotada nas seções seguintes: **%g km** (menor D médio).\n\n", best)
	ref := in.realMetrics[best]

	p("## 2. Gerado (pipeline completo) × real (%g km)\n\n", best)
	p("Mediana [p25–p75]. D: estatística KS (0 = distribuições idênticas, 1 = sem sobreposição). ")
	p("Com %d amostras por lado, p < 0,05 aparece já para D ≈ 0,11; o D é o tamanho do efeito.\n\n", in.n)
	p("| métrica | gerado | real | D | p |\n|---|---|---|---|---|\n")
	for _, name := range metricNames {
		g, r := column(in.genMetrics["completo"], name), column(ref, name)
		d, pv := ks(g, r)
		p("| %s | %s | %s | %.3f | %s |\n", name, summary(g), summary(r), d, pval(pv))
	}

	p("\n## 3. Ablação: D de cada variante contra a referência real (%g km)\n\n", best)
	for _, cfg := range in.configs {
		p("- `%s`: %s\n", cfg.name, cfg.desc)
	}
	p("\n| métrica |")
	for _, cfg := range in.configs {
		p(" %s |", cfg.name)
	}
	p("\n|---|%s\n", strings.Repeat("---|", len(in.configs)))
	for _, name := range metricNames {
		p("| %s |", name)
		for _, cfg := range in.configs {
			d, _ := ks(column(in.genMetrics[cfg.name], name), column(ref, name))
			p(" %.3f |", d)
		}
		p("\n")
	}
	p("| **D médio** |")
	for _, cfg := range in.configs {
		p(" **%.3f** |", meanD(in.genMetrics[cfg.name], ref))
	}
	p("\n| **JSD adjacências** |")
	realAdj := adjacency(in.real[best])
	for _, cfg := range in.configs {
		p(" **%.3f** |", jsd(adjacency(in.gen[cfg.name]), realAdj))
	}
	p("\n\n")

	p("## 4. Proporção de biomas (todas as células da população)\n\n")
	p("Cada campo isolado tem a mesma distribuição nas duas populações (casamento de quantis), ")
	p("então a diferença aqui vem da distribuição CONJUNTA — de como temperatura, umidade e elevação variam juntas.\n\n")
	genShare, realShare := biomeShares(in.gen["completo"]), biomeShares(in.real[best])
	p("| bioma | gerado | real |\n|---|---|---|\n")
	for _, bio := range hexmap.FixedBiomes {
		p("| %s | %.1f%% | %.1f%% |\n", biomeNames[bio], 100*genShare[bio], 100*realShare[bio])
	}
	p("\nJSD entre as proporções: %.3f\n\n", jsd(genShare, realShare))

	p("## 5. Adjacências entre biomas diferentes\n\n")
	genAdj := adjacency(in.gen["completo"])
	p("JSD entre as distribuições de pares (completo × real %g km): **%.3f**.\n\n", best, jsd(genAdj, realAdj))
	p("Os dez pares com maior diferença de participação entre as fronteiras:\n\n")
	gn, rn := normalized(genAdj), normalized(realAdj)
	var keys []biomePair
	for k := range gn {
		keys = append(keys, k)
	}
	for k := range rn {
		if _, ok := gn[k]; !ok {
			keys = append(keys, k)
		}
	}
	slices.SortFunc(keys, func(a, c biomePair) int {
		return cmpFloat(math.Abs(rn[c]-gn[c]), math.Abs(rn[a]-gn[a]))
	})
	p("| par | gerado | real |\n|---|---|---|\n")
	for _, k := range keys[:min(10, len(keys))] {
		p("| %s–%s | %.1f%% | %.1f%% |\n", biomeNames[k[0]], biomeNames[k[1]], 100*gn[k], 100*rn[k])
	}
	p("\nFração das fronteiras reais que a tabela de transição proíbe (o gerado é 0 por construção):\n\n")
	p("| escala (km) | mediana por mapa | agregada |\n|---|---|---|\n")
	for _, km := range in.scales {
		forbidden, total := 0.0, 0.0
		for pair, c := range adjacency(in.real[km]) {
			total += c
			if !classify.CompatibleNeighbors(pair[0], pair[1], classify.DefaultRules()) {
				forbidden += c
			}
		}
		p("| %g | %.2f%% | %.2f%% |\n", km, 100*quantile(column(in.realMetrics[km], "adj_proibida_frac"), 0.5), 100*forbidden/total)
	}

	p("\n## 6. Umidade mediana por decil de temperatura (terra, população inteira)\n\n")
	p("A forma da relação entre temperatura e umidade, e não só o ρ (`rho_temp_umid`, fora do D médio). ")
	p("Decis de cada população; nas duas, cada campo tem a mesma distribuição (casamento de quantis).\n\n")
	gc, rc := humidityByTempDecile(in.gen["completo"]), humidityByTempDecile(in.real[best])
	p("| decil de temperatura | gerado | real (%g km) |\n|---|---|---|\n", best)
	for i := range gc {
		p("| %d | %.3f | %.3f |\n", i+1, gc[i], rc[i])
	}

	if err := os.WriteFile(path, []byte(b.String()), 0o644); err != nil {
		log.Fatal(err)
	}
}

func summary(v []float64) string {
	if len(v) == 0 {
		return "—"
	}
	return fmt.Sprintf("%.3f [%.3f–%.3f]", quantile(v, 0.5), quantile(v, 0.25), quantile(v, 0.75))
}

func pval(p float64) string {
	if p < 0.001 {
		return "<0,001"
	}
	return fmt.Sprintf("%.3f", p)
}

func biomeShares(pop []sample) map[hexmap.Biome]float64 {
	counts := map[hexmap.Biome]float64{}
	for _, s := range pop {
		for _, c := range s.grid.All() {
			counts[c.Biome]++
		}
	}
	return normalized(counts)
}

func normalized[K comparable](m map[K]float64) map[K]float64 {
	total := 0.0
	for _, v := range m {
		total += v
	}
	out := map[K]float64{}
	for k, v := range m {
		out[k] = v / total
	}
	return out
}

func humidityByTempDecile(pop []sample) [10]float64 {
	type th struct{ t, h float64 }
	var cells []th
	for _, s := range pop {
		for _, c := range s.grid.All() {
			if isLand(c) {
				cells = append(cells, th{c.Temperature, c.Humidity})
			}
		}
	}
	slices.SortFunc(cells, func(a, b th) int { return cmpFloat(a.t, b.t) })
	var out [10]float64
	for i := range out {
		var hum []float64
		for _, c := range cells[i*len(cells)/10 : (i+1)*len(cells)/10] {
			hum = append(hum, c.h)
		}
		out[i] = quantile(hum, 0.5)
	}
	return out
}
