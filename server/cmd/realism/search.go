package main

import (
	"encoding/json"
	"fmt"
	"log"
	"math"
	"math/rand/v2"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"hexbiomes/internal/procgen"
)

// -search samples every parameter of sweepParams at once by Latin hypercube
// (McKay, Beckman & Conover, 1979), to find combinations one-at-a-time
// sweeping cannot see. Screening runs every sample on a small population;
// confirmation re-measures the best on fresh seeds and unseen windows,
// because the best of thousands of noisy scores is partly luck.

// The others are sampled continuously between their listed extremes.
var discreteParams = map[string]bool{"oitavas_relevo": true, "ruido_bruto": true, "costa_base": true, "persistencia_clima": true, "alcance_costa": true}

// u is the point's position in [0,1) per parameter (what the interaction
// analysis bins on).
type searchPoint struct {
	u, vals   []float64
	screen    sweepResult
	confirmed *sweepResult
}

func paramValue(sp sweepParam, u float64) float64 {
	if discreteParams[sp.name] {
		return sp.values[min(int(u*float64(len(sp.values))), len(sp.values)-1)]
	}
	lo, hi := slices.Min(sp.values), slices.Max(sp.values)
	return lo + u*(hi-lo)
}

func latinHypercube(rng *rand.Rand, n, dims int) [][]float64 {
	pts := make([][]float64, n)
	for i := range pts {
		pts[i] = make([]float64, dims)
	}
	for d := range dims {
		for i, stratum := range rng.Perm(n) {
			pts[i][d] = (float64(stratum) + rng.Float64()) / float64(n)
		}
	}
	return pts
}

func paramsAt(vals []float64) (func(int64) procgen.Params, float64) {
	rivers := defaultRivers
	probe := procgen.DefaultParams(1)
	for i, sp := range sweepParams {
		sp.set(&probe, &rivers, vals[i])
	}
	return func(seed int64) procgen.Params {
		p := procgen.DefaultParams(seed)
		r := rivers
		for i, sp := range sweepParams {
			sp.set(&p, &r, vals[i])
		}
		return p
	}, rivers
}

// Far from the screening seeds, so a confirmed score is independent.
const confirmSeed = 100001

func runSearch(dataDir, outDir string, samples, screenN, confirmN, top, workers, width, height int, km float64) {
	w := mustLoadWorld(dataDir)
	raw := drawPool(w, 15*screenN, referenceSize(screenN), width, height, km, calibrationStream)
	rawConfirm := drawPool(w, 15*confirmN, referenceSize(confirmN), width, height, km, holdoutStream)

	rng := rand.New(rand.NewPCG(2026, 10))
	points := make([]searchPoint, samples)
	for i, u := range latinHypercube(rng, samples, len(sweepParams)) {
		points[i].u = u
		points[i].vals = make([]float64, len(u))
		for d, sp := range sweepParams {
			points[i].vals[d] = paramValue(sp, u[d])
		}
	}

	start := time.Now()
	parallel(samples, workers, func(i int) {
		f, rivers := paramsAt(points[i].vals)
		points[i].screen = sweepPoint(raw, f, 1, screenN, width, height, rivers)
		if i%100 == 99 {
			log.Printf("triagem: ~%d/%d (%s)", i+1, samples, time.Since(start).Round(time.Second))
		}
	})
	defScreen := sweepPoint(raw, procgen.DefaultParams, 1, screenN, width, height, defaultRivers)

	// Very little water can leave Earth with almost no matching windows (down
	// to 8 of 100); D on a handful is noise, so such points are left out of
	// the ranking (flagged in the CSV).
	var excluded []searchPoint
	points = slices.DeleteFunc(points, func(pt searchPoint) bool {
		if pt.screen.nRea*5 < screenN*4 {
			excluded = append(excluded, pt)
			return true
		}
		return false
	})
	log.Printf("triagem: %d combinações válidas, %d sem referência real suficiente", len(points), len(excluded))

	// A combination can also lower D by simplifying the map: the three best of
	// the first run had Shannon 0.84-1.30 against 1.79 for the defaults. A map
	// of one or two biomes is out of scope, so a combination must be at least
	// as diverse as the least diverse quarter of default maps. A scope
	// criterion, not a realism one; the report says how many it removes.
	_, defMaps := generatePopulation(procgen.DefaultParams, 1, screenN, width, height, defaultRivers)
	minShannon := quantile(column(defMaps, "shannon"), 0.25)
	diversity := func(r sweepResult) float64 { return r.genMed["shannon"] }
	if minBiomes > 0 {
		minShannon = minBiomes
		diversity = func(r sweepResult) float64 { return r.genBiomes }
	}
	var simplified []searchPoint
	points = slices.DeleteFunc(points, func(pt searchPoint) bool {
		if diversity(pt.screen) < minShannon {
			simplified = append(simplified, pt)
			return true
		}
		return false
	})
	log.Printf("triagem: %d combinações com diversidade suficiente (critério >= %.3f), %d simplificadas", len(points), minShannon, len(simplified))

	order := make([]int, len(points))
	for i := range order {
		order[i] = i
	}
	slices.SortFunc(order, func(a, b int) int { return cmpFloat(points[a].screen.meanD, points[b].screen.meanD) })
	top = min(top, len(points))
	parallel(top, workers, func(k int) {
		i := order[k]
		f, rivers := paramsAt(points[i].vals)
		r := sweepPoint(rawConfirm, f, confirmSeed, confirmN, width, height, rivers)
		points[i].confirmed = &r
	})
	defConfirmed := sweepPoint(rawConfirm, procgen.DefaultParams, confirmSeed, confirmN, width, height, defaultRivers)
	log.Printf("confirmação: %d combinações + padrão", top)

	writeSearchCSV(filepath.Join(outDir, "search.csv"), append(append(slices.Clone(points), excluded...), simplified...), screenN, minShannon)
	writeBest(outDir, points, order[:top])
	writeSearchReport(filepath.Join(outDir, "search.md"), searchReport{
		points: points, order: order[:top], defScreen: defScreen, defConfirmed: defConfirmed,
		samples: samples, excluded: len(excluded), simplified: len(simplified), minShannon: minShannon, screenN: screenN, confirmN: confirmN, km: km,
	})
	log.Printf("busca em %s (%s)", filepath.Join(outDir, "search.md"), time.Since(start).Round(time.Second))
}

// melhor.json is what -config reads; melhores.json the confirmed ranking.
func writeBest(outDir string, points []searchPoint, confirmedIdx []int) {
	idx := slices.Clone(confirmedIdx)
	slices.SortFunc(idx, func(a, b int) int { return cmpFloat(points[a].confirmed.meanD, points[b].confirmed.meanD) })
	type ranked struct {
		DMean  float64            `json:"D_medio_confirmado"`
		Params map[string]float64 `json:"parametros"`
	}
	var all []ranked
	for _, i := range idx {
		m := map[string]float64{}
		for d, sp := range sweepParams {
			m[sp.name] = points[i].vals[d]
		}
		all = append(all, ranked{points[i].confirmed.meanD, m})
	}
	if len(all) == 0 {
		log.Print("nenhuma combinação passou da triagem: melhor.json não foi escrito")
		return
	}
	for name, v := range map[string]any{"melhor.json": all[0].Params, "melhores.json": all} {
		b, _ := json.MarshalIndent(v, "", "  ")
		if err := os.WriteFile(filepath.Join(outDir, name), b, 0o644); err != nil {
			log.Fatal(err)
		}
	}
}

// Generate, the metrics and the read-only windows share no mutable state.
func parallel(n, workers int, f func(i int)) {
	jobs := make(chan int)
	var wg sync.WaitGroup
	for range max(workers, 1) {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := range jobs {
				f(i)
			}
		}()
	}
	for i := range n {
		jobs <- i
	}
	close(jobs)
	wg.Wait()
}

func writeSearchCSV(path string, points []searchPoint, screenN int, minShannon float64) {
	var b strings.Builder
	for _, sp := range sweepParams {
		b.WriteString(sp.name + ",")
	}
	b.WriteString("n_real,valida,shannon_gerado,shannon_real,biomas_gerado,biomas_real,mapas_aquaticos,diversa,D_medio,JSD_adjacencias,D_medio_confirmado")
	for _, m := range scoredMetrics {
		b.WriteString(",D_" + m)
	}
	b.WriteString("\n")
	for _, pt := range points {
		for _, v := range pt.vals {
			fmt.Fprintf(&b, "%.4g,", v)
		}
		conf := ""
		if pt.confirmed != nil {
			conf = fmt.Sprintf("%.4f", pt.confirmed.meanD)
		}
		div := pt.screen.genMed["shannon"]
		if minBiomes > 0 {
			div = pt.screen.genBiomes
		}
		fmt.Fprintf(&b, "%d,%t,%.4f,%.4f,%g,%g,%.3f,%t,", pt.screen.nRea, pt.screen.nRea*5 >= screenN*4,
			pt.screen.genMed["shannon"], pt.screen.realMed["shannon"], pt.screen.genBiomes, pt.screen.realBiomes, pt.screen.genWaterHeavy, div >= minShannon)
		fmt.Fprintf(&b, "%.4f,%.4f,%s", pt.screen.meanD, pt.screen.adj, conf)
		for _, m := range scoredMetrics {
			fmt.Fprintf(&b, ",%.4f", pt.screen.d[m])
		}
		b.WriteString("\n")
	}
	if err := os.WriteFile(path, []byte(b.String()), 0o644); err != nil {
		log.Fatal(err)
	}
}

type searchReport struct {
	points                  []searchPoint
	order                   []int // indices of the confirmed points, best screening first
	defScreen, defConfirmed sweepResult
	samples, screenN        int
	excluded                int
	simplified              int
	minShannon              float64
	confirmN                int
	km                      float64
}

func writeSearchReport(path string, in searchReport) {
	var b strings.Builder
	p := func(format string, args ...any) { fmt.Fprintf(&b, format, args...) }

	p("# Busca conjunta de parâmetros × plausibilidade geográfica\n\n")
	p("Gerado por `go run ./cmd/realism -search %d`. Todos os %d parâmetros variam juntos, amostrados por hipercubo latino ", in.samples, len(sweepParams))
	p("(cada faixa de cada parâmetro usada uma vez, em combinação aleatória com os demais). ")
	p("Triagem: %d mapas por combinação (sementes 1–%d). Confirmação: as %d melhores e o padrão reavaliados com %d mapas de sementes novas (a partir de %d), ", in.screenN, in.screenN, len(in.order), in.confirmN, confirmSeed)
	p("porque o melhor entre milhares de escores ruidosos é em parte sorte. ")
	p("Referência real a %g km reconstruída para cada combinação, como na varredura (`sweep.md`); `adj_proibida_frac` fica fora.\n\n", in.km)
	p("**%d de %d combinações foram excluídas** da classificação e da análise: tinham tão pouca água que a Terra não oferece recortes reais suficientes para compará-las (menos de 80%% dos %d). ", in.excluded, in.samples, in.screenN)
	p("Elas ficam no `search.csv`, com `valida = false`. A exclusão é em si um resultado: mapas quase sem água não têm equivalente real nessa escala.\n\n")
	if minBiomes > 0 {
		p("**Outras %d foram excluídas por terem pouca variedade**: menos de %g biomas com 5%% ou mais das células no mapa típico (`-min-biomes`). Critério de escopo: mapas para explorar. ", in.simplified, minBiomes)
	} else {
		p("**Outras %d foram excluídas por simplificarem o mapa**: diversidade de Shannon mediana abaixo de %.3f, o primeiro quartil dos mapas padrão. ", in.simplified, in.minShannon)
	}
	p("Com poucos biomas, gerado e referência ficam ambos simples e o D cai sem que o mapa fique mais plausível (na primeira rodada desta busca, sem o critério, as três melhores tinham Shannon de 0,84 a 1,30 contra 1,79 do padrão). ")
	p("É um critério de escopo — a ferramenta existe para mapas de vários biomas —, não de realismo. No CSV: `diversa = false`.\n\n")

	confirmed := slices.Clone(in.order)
	slices.SortFunc(confirmed, func(a, c int) int {
		return cmpFloat(in.points[a].confirmed.meanD, in.points[c].confirmed.meanD)
	})
	p("## 1. Melhores combinações, confirmadas\n\n")
	p("D médio confirmado do padrão: **%.3f** (triagem: %.3f). A diferença entre triagem e confirmação de cada linha mostra quanto do escore de triagem era sorte.\n\n", in.defConfirmed.meanD, in.defScreen.meanD)
	p("Shannon e maior mancha: medianas do gerado na confirmação (padrão: %.2f e %.2f), para conferir que o ganho não vem de simplificação.\n\n", in.defConfirmed.genMed["shannon"], in.defConfirmed.genMed["maior_mancha_frac"])
	p("Biomas: mediana do número de biomas com 5%% ou mais das células, gerado / real (padrão: %g / %g).\n\n", in.defConfirmed.genBiomes, in.defConfirmed.realBiomes)
	p("| # | D médio confirmado | ganho sobre o padrão | D médio na triagem | JSD adjacências | Shannon | maior mancha | biomas |\n|---|---|---|---|---|---|---|---|\n")
	for rank, i := range confirmed {
		c := in.points[i].confirmed
		p("| %d | **%.3f** | %.3f | %.3f | %.3f | %.2f | %.2f | %g / %g |\n", rank+1, c.meanD, in.defConfirmed.meanD-c.meanD, in.points[i].screen.meanD, c.adj, c.genMed["shannon"], c.genMed["maior_mancha_frac"], c.genBiomes, c.realBiomes)
	}

	show := confirmed[:min(6, len(confirmed))]
	p("\nValores dos parâmetros nas melhores combinações confirmadas:\n\n| parâmetro | padrão |")
	for rank := range show {
		p(" #%d |", rank+1)
	}
	p("\n|---|---|%s\n", strings.Repeat("---|", len(show)))
	for d, sp := range sweepParams {
		def, ok := defaultValue(sp)
		defStr := "—"
		if ok {
			defStr = fmt.Sprintf("%g", def)
		}
		p("| %s | %s |", sp.name, defStr)
		for _, i := range show {
			p(" %s |", fmtParam(sp, in.points[i].vals[d]))
		}
		p("\n")
	}

	if len(confirmed) > 0 {
		p("\nD de cada métrica: padrão × melhor combinação confirmada (#1):\n\n| métrica | padrão | #1 |\n|---|---|---|\n")
		best := in.points[confirmed[0]].confirmed
		for _, m := range scoredMetrics {
			mark := ""
			if best.d[m] < in.defConfirmed.d[m]-0.04 {
				mark = " ↓"
			} else if best.d[m] > in.defConfirmed.d[m]+0.04 {
				mark = " ↑"
			}
			p("| %s | %.3f | %.3f%s |\n", m, in.defConfirmed.d[m], best.d[m], mark)
		}
		p("\n↓/↑: melhora/piora de mais de 0,04 (o piso de ruído por métrica medido na varredura).\n\n")
	}

	writeInteractions(p, in.points)

	p("## 4. Sensibilidade de cada métrica a cada parâmetro\n\n")
	p("Correlação de Spearman, sobre as %d combinações válidas da triagem, entre o valor do parâmetro e o D da métrica. ", len(in.points))
	p("**Negativo = aumentar o parâmetro aproxima a métrica do real**; positivo = diminuir aproxima. Como todos variam juntos, cada ρ já é o efeito médio sobre todas as combinações dos demais. Em negrito |ρ| ≥ 0,3.\n\n")
	for _, chunk := range chunks(sweepParams, 8) {
		p("| métrica |")
		for _, sp := range chunk {
			p(" %s |", sp.name)
		}
		p("\n|---|%s\n", strings.Repeat("---|", len(chunk)))
		for _, m := range append(slices.Clone(scoredMetrics), "D_medio") {
			p("| %s |", m)
			for _, sp := range chunk {
				d := slices.IndexFunc(sweepParams, func(s sweepParam) bool { return s.name == sp.name })
				var xs, ys []float64
				for _, pt := range in.points {
					y := pt.screen.meanD
					if m != "D_medio" {
						y = pt.screen.d[m]
					}
					if !math.IsNaN(y) {
						xs, ys = append(xs, pt.vals[d]), append(ys, y)
					}
				}
				rho := spearman(xs, ys)
				if math.Abs(rho) >= 0.3 {
					p(" **%+.2f** |", rho)
				} else {
					p(" %+.2f |", rho)
				}
			}
			p("\n")
		}
		p("\n")
	}

	if err := os.WriteFile(path, []byte(b.String()), 0o644); err != nil {
		log.Fatal(err)
	}
}

func fmtParam(sp sweepParam, v float64) string {
	if discreteParams[sp.name] {
		return fmt.Sprintf("%g", v)
	}
	return fmt.Sprintf("%.2f", v)
}

// writeInteractions measures how far each pair's joint effect on D departs
// from the sum of their separate effects: terciles of each range, a 3x3
// table, and the RMS of the two-way additive model's residual.
func writeInteractions(p func(string, ...any), points []searchPoint) {
	type pair struct {
		a, b     int
		cells    [3][3]float64
		strength float64
	}
	bin := func(u float64) int { return min(int(u*3), 2) }
	// The scope filters empty whole corners of the space; an empty cell would
	// read as D 0 and masquerade as the strongest interaction.
	const minCell = 10
	var pairs []pair
	skipped := 0
	for a := range sweepParams {
		for c := a + 1; c < len(sweepParams); c++ {
			var sum, cnt [3][3]float64
			for _, pt := range points {
				if y := pt.screen.meanD; !math.IsNaN(y) {
					i, j := bin(pt.u[a]), bin(pt.u[c])
					sum[i][j] += y
					cnt[i][j]++
				}
			}
			sparse := false
			for i := range 3 {
				for j := range 3 {
					sparse = sparse || cnt[i][j] < minCell
				}
			}
			if sparse {
				skipped++
				continue
			}
			var pr pair
			pr.a, pr.b = a, c
			var row, col [3]float64
			grand := 0.0
			for i := range 3 {
				for j := range 3 {
					pr.cells[i][j] = sum[i][j] / max(cnt[i][j], 1)
					row[i] += pr.cells[i][j] / 3
					col[j] += pr.cells[i][j] / 3
					grand += pr.cells[i][j] / 9
				}
			}
			ss := 0.0
			for i := range 3 {
				for j := range 3 {
					r := pr.cells[i][j] - row[i] - col[j] + grand
					ss += r * r
				}
			}
			pr.strength = math.Sqrt(ss / 9)
			pairs = append(pairs, pr)
		}
	}
	slices.SortFunc(pairs, func(x, y pair) int { return cmpFloat(y.strength, x.strength) })

	p("## 2. Interações entre pares de parâmetros\n\n")
	p("Para cada par, as combinações da triagem foram agrupadas em terços (baixo/médio/alto) de cada parâmetro, e calculado o D médio de cada uma das 9 casas. ")
	p("A força da interação é o quanto essa tabela foge do que os dois efeitos isolados somados preveriam (resíduo de um modelo aditivo de dois fatores). ")
	p("Interação forte = o melhor valor de um parâmetro depende do valor do outro. ")
	p("Calculada sobre as %d combinações consideradas; %d dos %d pares ficaram de fora por terem alguma casa com menos de %d combinações (os critérios de escopo esvaziam cantos inteiros do espaço — não há mapa diverso com umidade extrema, por exemplo).\n\n", len(points), skipped, len(sweepParams)*(len(sweepParams)-1)/2, minCell)
	p("| # | par | força da interação | melhor casa | D médio na melhor casa |\n|---|---|---|---|---|\n")
	labels := [3]string{"baixo", "médio", "alto"}
	for k, pr := range pairs[:min(15, len(pairs))] {
		bi, bj := 0, 0
		for i := range 3 {
			for j := range 3 {
				if pr.cells[i][j] < pr.cells[bi][bj] {
					bi, bj = i, j
				}
			}
		}
		p("| %d | %s × %s | %.4f | %s %s, %s %s | %.3f |\n", k+1, sweepParams[pr.a].name, sweepParams[pr.b].name, pr.strength,
			sweepParams[pr.a].name, labels[bi], sweepParams[pr.b].name, labels[bj], pr.cells[bi][bj])
	}

	p("\n## 3. As cinco interações mais fortes, em detalhe\n\n")
	for _, pr := range pairs[:min(5, len(pairs))] {
		sa, sb := sweepParams[pr.a], sweepParams[pr.b]
		p("**%s** (linhas) × **%s** (colunas) — D médio por casa:\n\n| | %s | %s | %s |\n|---|---|---|---|\n",
			sa.name, sb.name, tercile(sb, 0), tercile(sb, 1), tercile(sb, 2))
		for i := range 3 {
			p("| %s |", tercile(sa, i))
			for j := range 3 {
				p(" %.3f |", pr.cells[i][j])
			}
			p("\n")
		}
		p("\n")
	}
}

func tercile(sp sweepParam, i int) string {
	lo, hi := paramValue(sp, float64(i)/3), paramValue(sp, (float64(i)+1)/3-1e-9)
	if discreteParams[sp.name] {
		if lo == hi {
			return fmt.Sprintf("%g", lo)
		}
		return fmt.Sprintf("%g–%g", lo, hi)
	}
	return fmt.Sprintf("%.2f–%.2f", lo, hi)
}
