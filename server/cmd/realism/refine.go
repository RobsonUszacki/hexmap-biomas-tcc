package main

import (
	"encoding/json"
	"fmt"
	"log"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

// -refine improves a combination by coordinate descent: each round tries
// one step either way per parameter on the same population and reference,
// and keeps the best prefix of the improving moves measured together. The
// scope criteria of -search still hold. Runs on the calibration windows;
// re-measure the result with -confirm.

// Below this, on a few hundred maps, the difference is noise.
const refineMinGain = 0.004

const refineMaxRounds = 8

// 6 to travel, 12 or more to polish.
var refineStepDiv = 6.0

const refineMaxPrefix = 8

type move struct {
	name  string
	value float64
}

func violation(r sweepResult) float64 {
	return max(0, r.genWaterHeavy-refineMaxAquatic) + max(0, r.genPinned-maxPinned) + 0.1*max(0, minBiomes-r.genBiomes)
}

// The scope limit is 0.1, but a refinement ends at that boundary on its own
// seeds, so fresh seeds land a little above it; a lower value leaves margin.
var refineMaxAquatic = 0.1

func runRefine(dataDir, outDir, basePath string, n, width, height int, km float64, workers int) {
	w := mustLoadWorld(dataDir)
	// Twice the reference, not -search's 15x: 15x exhausted memory with four
	// refinements at once; below the reference size it ran short and inflated
	// D.
	pool := drawPool(w, 2*referenceSize(n), referenceSize(n), width, height, km, calibrationStream)
	eval := func(vals map[string]float64) sweepResult {
		f, rivers := configFrom(vals)
		return sweepPoint(pool, f, 1, n, width, height, rivers)
	}
	inScope := func(r sweepResult) bool {
		return r.genBiomes >= minBiomes && r.genWaterHeavy <= refineMaxAquatic && r.genPinned <= maxPinned && r.nRea*5 >= n*4
	}

	cur := readConfig(basePath)
	best := eval(cur)
	var log_ strings.Builder
	fmt.Fprintf(&log_, "# Refinamento de `%s` — %g km\n\n", filepath.Base(basePath), km)
	fmt.Fprintf(&log_, "Descida por coordenadas sobre %d parâmetros, %d mapas por avaliação, recortes da sequência de calibração%s. Ganho mínimo por movimento: %.3f.\n\n",
		len(sweepParams), n, map[bool]string{true: fmt.Sprintf(" (os %.0f%% mais diversos)", 100*diverseShare), false: ""}[diverseShare > 0], refineMinGain)
	fmt.Fprintf(&log_, "| rodada | movimento | D médio | biomas | mapas aquáticos |\n|---|---|---|---|---|\n| 0 | partida | %.3f | %g | %.0f%% |\n", best.meanD, best.genBiomes, 100*best.genWaterHeavy)
	log.Printf("refine: partida %.3f (no escopo: %t)", best.meanD, inScope(best))

	for round := 1; round <= refineMaxRounds; round++ {
		moves := neighbourMoves(cur)
		res := make([]sweepResult, len(moves))
		parallel(len(moves), workers, func(i int) {
			vals := maps.Clone(cur)
			vals[moves[i].name] = moves[i].value
			res[i] = eval(vals)
		})
		order := make([]int, 0, len(moves))
		for i := range moves {
			// An out-of-scope start is left by the best move into the scope,
			// whatever its D.
			if inScope(res[i]) && (!inScope(best) || res[i].meanD < best.meanD-refineMinGain) {
				order = append(order, i)
			}
		}
		slices.SortFunc(order, func(a, b int) int { return cmpFloat(res[a].meanD, res[b].meanD) })
		if len(order) == 0 && !inScope(best) {
			k := -1
			for i := range moves {
				if violation(res[i]) < violation(best) && (k < 0 || violation(res[i]) < violation(res[k])) {
					k = i
				}
			}
			if k >= 0 {
				cur, best = maps.Clone(cur), res[k]
				cur[moves[k].name] = moves[k].value
				fmt.Fprintf(&log_, "| %d | %s = %.3g (rumo ao escopo) | %.3f | %g | %.0f%% |\n", round, moves[k].name, moves[k].value, best.meanD, best.genBiomes, 100*best.genWaterHeavy)
				log.Printf("refine: rodada %d, rumo ao escopo -> %.3f", round, best.meanD)
				continue
			}
		}
		// One move per parameter, then the prefixes of that list measured
		// together; prefix 1 is already measured.
		seen := map[string]bool{}
		order = slices.DeleteFunc(order, func(i int) bool {
			dup := seen[moves[i].name]
			seen[moves[i].name] = true
			return dup
		})
		order = order[:min(len(order), refineMaxPrefix)]
		if len(order) == 0 {
			fmt.Fprintf(&log_, "\nRodada %d sem melhora: parou.\n", round)
			break
		}
		prefix := func(k int) map[string]float64 {
			vals := maps.Clone(cur)
			for _, i := range order[:k] {
				vals[moves[i].name] = moves[i].value
			}
			return vals
		}
		pres := make([]sweepResult, len(order)+1)
		pres[1] = res[order[0]]
		parallel(len(order)-1, workers, func(j int) { pres[j+2] = eval(prefix(j + 2)) })
		bestK := 1
		for k := 2; k <= len(order); k++ {
			if inScope(pres[k]) && pres[k].meanD < pres[bestK].meanD {
				bestK = k
			}
		}
		cur, best = prefix(bestK), pres[bestK]
		var names []string
		for _, i := range order[:bestK] {
			names = append(names, fmt.Sprintf("%s = %.3g", moves[i].name, moves[i].value))
		}
		fmt.Fprintf(&log_, "| %d | %s | %.3f | %g | %.0f%% |\n", round, strings.Join(names, "; "), best.meanD, best.genBiomes, 100*best.genWaterHeavy)
		log.Printf("refine: rodada %d, %d movimentos -> %.3f", round, bestK, best.meanD)
		if err := os.WriteFile(filepath.Join(outDir, "refino.md"), []byte(log_.String()), 0o644); err != nil {
			log.Fatal(err)
		}
	}

	b, _ := json.MarshalIndent(cur, "", "  ")
	if err := os.WriteFile(filepath.Join(outDir, "refinado.json"), b, 0o644); err != nil {
		log.Fatal(err)
	}
	fmt.Fprintf(&log_, "\nResultado em `refinado.json` (D médio %.3f na calibração; confirmar com `-confirm`).\n", best.meanD)
	if err := os.WriteFile(filepath.Join(outDir, "refino.md"), []byte(log_.String()), 0o644); err != nil {
		log.Fatal(err)
	}
}

func neighbourMoves(cur map[string]float64) []move {
	var out []move
	for _, sp := range sweepParams {
		lo, hi := slices.Min(sp.values), slices.Max(sp.values)
		if lo == hi {
			continue
		}
		v, set := cur[sp.name]
		var cands []float64
		switch {
		case discreteParams[sp.name]:
			cands = slices.Compact(slices.Sorted(slices.Values(sp.values)))
		case !set:
			cands = []float64{lo, (lo + hi) / 2, hi}
		default:
			step := (hi - lo) / refineStepDiv
			cands = []float64{max(lo, v-step), min(hi, v+step)}
		}
		for _, c := range cands {
			if !set || c != v {
				out = append(out, move{sp.name, c})
			}
		}
	}
	return out
}
