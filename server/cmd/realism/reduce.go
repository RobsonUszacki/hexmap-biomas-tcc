package main

import (
	"encoding/json"
	"fmt"
	"log"
	"maps"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

// -reduce asks which moves of a winning combination the result needs: each
// parameter is reset alone on fresh seeds and held-out windows, and the
// cheap ones are dropped, leaving the adjustments worth keeping rather than
// eighteen values that are partly luck.
const (
	reduceThreshold = 0.015 // the mean-D noise floor -sweep uses
	reduceTolerance = 0.02
)

func runReduce(dataDir, outDir, cfgPath string, n, width, height int, km float64, workers int) {
	w := mustLoadWorld(dataDir)
	vals := readConfig(cfgPath)
	pool := drawPool(w, 15*n, referenceSize(n), width, height, km, holdoutStream)
	eval := func(v map[string]float64) sweepResult {
		f, rivers := configFrom(v)
		return sweepPoint(pool, f, confirmSeed, n, width, height, rivers)
	}

	all := allParams()
	var moved []string
	for _, name := range slices.Sorted(maps.Keys(vals)) {
		i := slices.IndexFunc(all, func(sp sweepParam) bool { return sp.name == name })
		if def, ok := defaultValue(all[i]); !ok || math.Abs(def-vals[name]) > 1e-9 {
			moved = append(moved, name)
		}
	}
	without := func(drop ...string) map[string]float64 {
		v := maps.Clone(vals)
		for _, d := range drop {
			delete(v, d)
		}
		return v
	}

	results := make([]sweepResult, len(moved)+2)
	parallel(len(results), workers, func(i int) {
		switch i {
		case 0:
			results[i] = eval(vals)
		case 1:
			results[i] = eval(map[string]float64{})
		default:
			results[i] = eval(without(moved[i-2]))
		}
	})
	full, def := results[0], results[1]
	cost := func(name string) float64 { return results[slices.Index(moved, name)+2].meanD - full.meanD }

	// One at a time, cheapest first: cheap parameters can matter together (the
	// first version dropped them all at once and lost a sixth of the gain).
	order := slices.Clone(moved)
	slices.SortFunc(order, func(a, b string) int { return cmpFloat(cost(a), cost(b)) })
	var drop []string
	reduced := full
	for _, name := range order {
		if cost(name) >= reduceThreshold {
			break // costly alone: keep, and so every costlier one after it
		}
		r := eval(without(append(slices.Clone(drop), name)...))
		if r.meanD <= full.meanD+reduceTolerance {
			drop, reduced = append(drop, name), r
			log.Printf("reduce: sem %s -> %.3f", name, r.meanD)
		}
	}
	var keep []string
	for _, name := range moved {
		if !slices.Contains(drop, name) {
			keep = append(keep, name)
		}
	}
	minimal := without(drop...)
	log.Printf("reduce: completo %.3f, mínimo (%d parâmetros) %.3f, padrão %.3f", full.meanD, len(keep), reduced.meanD, def.meanD)

	b, _ := json.MarshalIndent(minimal, "", "  ")
	if err := os.WriteFile(filepath.Join(outDir, "minimo.json"), b, 0o644); err != nil {
		log.Fatal(err)
	}

	var s strings.Builder
	p := func(format string, args ...any) { fmt.Fprintf(&s, format, args...) }
	p("# Redução da combinação `%s` — %g km\n\n", filepath.Base(cfgPath), km)
	p("Cada parâmetro que a combinação tira do padrão foi devolvido ao padrão sozinho, com %d mapas de sementes novas (a partir de %d) e recortes reais não usados na busca%s. ", n, confirmSeed, map[bool]string{true: fmt.Sprintf(", só os %.0f%% mais diversos", 100*diverseShare), false: ""}[diverseShare > 0])
	p("Depois, do mais barato ao mais caro, cada um que custa menos de %.3f sozinho (o piso de ruído) é retirado junto com os já retirados, e só fica de fora se a combinação continuar a até %.3f da completa. O que sobra é a combinação mínima (`minimo.json`).\n\n", reduceThreshold, reduceTolerance)
	p("| configuração | D médio | Shannon gerado / real | biomas ≥5%% gerado / real | maior mancha gerado / real |\n|---|---|---|---|---|\n")
	row := func(label string, r sweepResult) {
		p("| %s | **%.3f** | %.2f / %.2f | %g / %g | %.2f / %.2f |\n", label, r.meanD, r.genMed["shannon"], r.realMed["shannon"], r.genBiomes, r.realBiomes, r.genMed["maior_mancha_frac"], r.realMed["maior_mancha_frac"])
	}
	row("padrão", def)
	row(fmt.Sprintf("combinação completa (%d parâmetros alterados)", len(moved)), full)
	row(fmt.Sprintf("combinação mínima (%d)", len(keep)), reduced)
	p("\n| parâmetro | valor | padrão | D médio ao voltar ao padrão | custo | fica? |\n|---|---|---|---|---|---|\n")
	order = slices.Clone(moved)
	slices.SortFunc(order, func(a, b string) int { return cmpFloat(cost(b), cost(a)) })
	for _, name := range order {
		sp := all[slices.IndexFunc(all, func(sp sweepParam) bool { return sp.name == name })]
		defStr := "—"
		if d, ok := defaultValue(sp); ok {
			defStr = fmt.Sprintf("%g", d)
		}
		p("| %s | %s | %s | %.3f | %+.3f | %s |\n", name, fmtParam(sp, vals[name]), defStr, full.meanD+cost(name), cost(name), map[bool]string{true: "sim", false: "não"}[slices.Contains(keep, name)])
	}
	p("\nD de cada métrica: padrão, completa e mínima:\n\n| métrica | padrão | completa | mínima |\n|---|---|---|---|\n")
	for _, m := range scoredMetrics {
		p("| %s | %.3f | %.3f | %.3f |\n", m, def.d[m], full.d[m], reduced.d[m])
	}
	if err := os.WriteFile(filepath.Join(outDir, "reducao.md"), []byte(s.String()), 0o644); err != nil {
		log.Fatal(err)
	}
}
