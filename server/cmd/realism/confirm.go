package main

import (
	"encoding/json"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

// minBiomes replaces -search's simplification criterion with a direct
// variety floor: a single-biome region is no use to a hexcrawl however close
// to Earth it is.
var minBiomes float64

type candidate struct {
	DMean  float64            `json:"D_medio_confirmado,omitempty"`
	Params map[string]float64 `json:"parametros"`
	Label  string             `json:"rotulo,omitempty"`
}

func runConfirm(dataDir, outDir, listPath string, n, width, height int, km float64, workers int) {
	w := mustLoadWorld(dataDir)
	b, err := os.ReadFile(listPath)
	if err != nil {
		log.Fatal(err)
	}
	var cands []candidate
	if err := json.Unmarshal(b, &cands); err != nil {
		log.Fatalf("%s: %v", listPath, err)
	}
	cands = append(cands, candidate{Params: map[string]float64{}, Label: "padrão"})
	pool := drawPool(w, 15*n, referenceSize(n), width, height, km, holdoutStream)
	res := make([]sweepResult, len(cands))
	parallel(len(cands), workers, func(i int) {
		f, rivers := configFrom(cands[i].Params)
		res[i] = sweepPoint(pool, f, confirmSeed, n, width, height, rivers)
	})

	order := make([]int, len(cands))
	for i := range order {
		order[i] = i
	}
	slices.SortFunc(order, func(a, b int) int { return cmpFloat(res[a].meanD, res[b].meanD) })

	var s strings.Builder
	p := func(format string, args ...any) { fmt.Fprintf(&s, format, args...) }
	p("# Confirmação de combinações — %g km\n\n", km)
	p("%d mapas de sementes novas (a partir de %d) por combinação, contra recortes reais não usados na triagem%s. ", n, confirmSeed, map[bool]string{true: fmt.Sprintf(" (os %.0f%% mais diversos)", 100*diverseShare), false: ""}[diverseShare > 0])
	p("Biomas: mediana do número de biomas com 5%% ou mais das células, gerado / real.\n\n")
	p("ρ altitude × temperatura: mediana gerado / real; ao lado, o D dessa métrica e o de `desvio_temp`.\n\n")
	p("| # | combinação | D médio | Shannon gerado / real | biomas | maior mancha gerado / real | ρ alt×temp | D ρ / D desvio_temp | σ temp | σ umid | σ relevo | mapas com >35%% de água | terra presa num limite |\n|---|---|---|---|---|---|---|---|---|---|---|---|---|\n")
	best := -1
	for rank, i := range order {
		r := res[i]
		label := cands[i].Label
		if label == "" {
			label = fmt.Sprintf("candidata %d", i+1)
		}
		p("| %d | %s | **%.3f** | %.2f / %.2f | %g / %g | %.2f / %.2f | %.2f / %.2f | %.2f / %.2f | %.3f / %.3f | %.3f / %.3f | %.3f / %.3f | %.0f%% | %.0f%% |\n", rank+1, label, r.meanD, r.genMed["shannon"], r.realMed["shannon"], r.genBiomes, r.realBiomes,
			r.genMed["maior_mancha_frac"], r.realMed["maior_mancha_frac"], r.genMed["rho_elev_temp"], r.realMed["rho_elev_temp"], r.d["rho_elev_temp"], r.d["desvio_temp"],
			r.genMed["desvio_temp"], r.realMed["desvio_temp"], r.genMed["desvio_umid"], r.realMed["desvio_umid"], r.genMed["desvio_elev"], r.realMed["desvio_elev"], 100*r.genWaterHeavy, 100*r.genPinned)
		if best < 0 && cands[i].Label != "padrão" && r.genBiomes >= minBiomes && r.genWaterHeavy <= 0.1 && r.genPinned <= maxPinned {
			best = i
		}
	}
	if best >= 0 {
		p("\nMelhor que cumpre o mínimo de %g biomas, tem até 10%% de mapas aquáticos e até %.0f%% da terra presa num limite de temperatura ou umidade: **%s**, gravada em `melhor.json`.\n", minBiomes, 100*maxPinned, map[bool]string{true: cands[best].Label, false: fmt.Sprintf("candidata %d", best+1)}[cands[best].Label != ""])
		b, _ := json.MarshalIndent(cands[best].Params, "", "  ")
		if err := os.WriteFile(filepath.Join(outDir, "melhor.json"), b, 0o644); err != nil {
			log.Fatal(err)
		}
	}
	p("\nD de cada métrica nas cinco primeiras:\n\n| métrica |")
	top := order[:min(5, len(order))]
	for _, i := range top {
		p(" %s |", map[bool]string{true: cands[i].Label, false: fmt.Sprintf("cand. %d", i+1)}[cands[i].Label != ""])
	}
	p("\n|---|%s\n", strings.Repeat("---|", len(top)))
	for _, m := range scoredMetrics {
		p("| %s |", m)
		for _, i := range top {
			p(" %.3f |", res[i].d[m])
		}
		p("\n")
	}
	if err := os.WriteFile(filepath.Join(outDir, "confirmacao.md"), []byte(s.String()), 0o644); err != nil {
		log.Fatal(err)
	}
	log.Printf("confirmação em %s", filepath.Join(outDir, "confirmacao.md"))
}
