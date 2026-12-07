package procgen

import (
	"math"
	"slices"

	"hexbiomes/internal/hexmap"
)

const maxInfluenceRadius = 6

// Rounded up, so any dial above 0 reaches the immediate neighbours.
func influenceRadius(dial float64) int {
	if dial <= 0 {
		return 0
	}
	return int(math.Ceil(maxInfluenceRadius * dial))
}

type pullTarget struct {
	elevation, temperature, humidity          float64
	hasElevation, hasTemperature, hasHumidity bool
}

// applyPulls reads every target before any cell changes and sums sources in
// coordinate order, so the result depends neither on map order nor on
// update order.
func applyPulls(grid *hexmap.Grid, sel hexmap.Selection, sources []*hexmap.Cell, dial float64, targetOf func(*hexmap.Cell) pullTarget) {
	radius := influenceRadius(dial)
	if radius == 0 || len(sources) == 0 {
		return
	}
	slices.SortFunc(sources, func(a, b *hexmap.Cell) int { return a.Coord.Compare(b.Coord) })
	targets := make([]pullTarget, len(sources))
	for i, source := range sources {
		targets[i] = targetOf(source)
	}

	for _, cell := range grid.Available(sel) {
		var p fieldPulls
		for i, source := range sources {
			dist := source.Coord.Distance(cell.Coord)
			if dist == 0 || dist > radius {
				continue
			}
			strength := dial * (1 - float64(dist-1)/float64(radius))
			t := targets[i]
			if t.hasElevation {
				p.elevation.add(strength, t.elevation)
			}
			if t.hasTemperature {
				p.temperature.add(strength, t.temperature)
			}
			if t.hasHumidity {
				p.humidity.add(strength, t.humidity)
			}
		}
		p.applyTo(cell)
	}
}

type fieldPull struct {
	weightedSum float64
	weight      float64
}

func (p *fieldPull) add(strength, pulledValue float64) {
	p.weightedSum += strength * pulledValue
	p.weight += strength
}

// Capped at 1: more sources change where the cell is pulled, not how hard.
func (p *fieldPull) apply(original float64) float64 {
	if p.weight <= 0 {
		return original
	}
	target := p.weightedSum / p.weight
	return original + (target-original)*min(p.weight, 1)
}

type fieldPulls struct {
	elevation, temperature, humidity fieldPull
}

func (p *fieldPulls) applyTo(cell *hexmap.Cell) {
	cell.Elevation = p.elevation.apply(cell.Elevation)
	cell.Temperature = p.temperature.apply(cell.Temperature)
	cell.Humidity = p.humidity.apply(cell.Humidity)
}
