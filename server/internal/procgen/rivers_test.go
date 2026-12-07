package procgen

import (
	"fmt"
	"math"
	"testing"

	"hexbiomes/internal/hexmap"
)

// Low enough for every test grid to draw several rivers.
const testMinArea = 8

func generatedGrid(t *testing.T, seed int64) (*hexmap.Grid, Params) {
	t.Helper()
	grid := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 40, 30)
	params := DefaultParams(seed)
	if err := Generate(grid, grid.SelectAll(), params); err != nil {
		t.Fatalf("Generate: %v", err)
	}
	return grid, params
}

func TestNoRiversAtZero(t *testing.T) {
	grid, _ := generatedGrid(t, 5)
	if rivers := GenerateRivers(grid, RiverMinArea(0)); len(rivers) != 0 {
		t.Errorf("the dial at 0 produced %d rivers, want none", len(rivers))
	}
}

// The property the overlay is built around: every cell stays as it was.
func TestRiversNeverModifyTheGrid(t *testing.T) {
	grid, _ := generatedGrid(t, 9)

	type snapshot struct {
		biome                            hexmap.Biome
		elevation, temperature, humidity float64
		origin                           hexmap.CellOrigin
		preserved                        bool
		regionID                         *int
	}
	before := make(map[hexmap.AxialCoord]snapshot, grid.Len())
	for _, c := range grid.All() {
		before[c.Coord] = snapshot{c.Biome, c.Elevation, c.Temperature, c.Humidity, c.Origin, c.Preserved, c.RegionID}
	}

	rivers := GenerateRivers(grid, testMinArea)
	if len(rivers) == 0 {
		t.Fatal("expected this seed to produce rivers, so the test actually exercises something")
	}

	for _, c := range grid.All() {
		b := before[c.Coord]
		if c.Biome != b.biome || c.Elevation != b.elevation || c.Temperature != b.temperature ||
			c.Humidity != b.humidity || c.Origin != b.origin || c.Preserved != b.preserved || c.RegionID != b.regionID {
			t.Fatalf("river generation modified cell %v", c.Coord)
		}
	}
}

// Checked on the drainage surface, not the raw terrain: across a filled
// basin the water is level while the ground beneath rises slightly (seed 1:
// 0.3169 to 0.3184), which is what a lake is.
func TestRiversAlwaysFlowDownhill(t *testing.T) {
	for seed := int64(1); seed <= 12; seed++ {
		grid, _ := generatedGrid(t, seed)
		filled, _ := fillDepressions(grid)
		for _, river := range GenerateRivers(grid, testMinArea) {
			for _, e := range river.Edges {
				if filled[e.To()] > filled[e.From()] {
					t.Fatalf("seed %d: river step %v->%v climbs the drainage surface (%.4f -> %.4f)",
						seed, e.From(), e.To(), filled[e.From()], filled[e.To()])
				}
			}
		}
	}
}

func TestRiversNeverClimbRealTerrainOutsideBasins(t *testing.T) {
	for seed := int64(1); seed <= 12; seed++ {
		grid, _ := generatedGrid(t, seed)
		filled, _ := fillDepressions(grid)
		for _, river := range GenerateRivers(grid, testMinArea) {
			for _, e := range river.Edges {
				from, _ := grid.Get(e.From())
				to, onMap := grid.Get(e.To())
				if !onMap {
					continue
				}
				inBasin := filled[e.From()] > from.Elevation || filled[e.To()] > to.Elevation
				if inBasin {
					continue
				}
				if to.Elevation >= from.Elevation {
					t.Fatalf("seed %d: river step %v->%v climbs real terrain outside any basin (%.4f -> %.4f)",
						seed, e.From(), e.To(), from.Elevation, to.Elevation)
				}
			}
		}
	}
}

// riverEnding returns what is wrong with the ending, or "".
func riverEnding(grid *hexmap.Grid, river River) (problem string, exited bool) {
	if len(river.Edges) == 0 {
		return "river with no edges was kept", false
	}
	last := river.Edges[len(river.Edges)-1]
	mouth, ok := grid.Get(last.To())
	if !ok {
		if len(grid.Neighbors(last.From())) == 6 {
			return fmt.Sprintf("river leaves the map from interior cell %v", last.From()), true
		}
		return "", true
	}
	if !isWater(mouth) {
		return fmt.Sprintf("river ends on land at %v (biome %v)", last.To(), mouth.Biome), false
	}
	return "", false
}

func TestRiversEndInWaterOrLeaveTheMap(t *testing.T) {
	for seed := int64(1); seed <= 12; seed++ {
		grid, _ := generatedGrid(t, seed)
		for _, river := range GenerateRivers(grid, testMinArea) {
			if problem, _ := riverEnding(grid, river); problem != "" {
				t.Fatalf("seed %d: %s", seed, problem)
			}
		}
	}
}

// Flat floors once broke ties by coordinate and pointed two cells at each
// other: a third of the candidate rivers died in such a cycle.
func TestEveryLandCellDrainsToAnOutlet(t *testing.T) {
	for seed := int64(1); seed <= riverSeeds; seed++ {
		grid, _ := generatedGrid(t, seed)
		filled, reachedFrom := fillDepressions(grid)
		dirs := flowDirections(grid, filled, reachedFrom)
		for _, cell := range grid.All() {
			at := cell.Coord
			for steps := 0; ; steps++ {
				c, onMap := grid.Get(at)
				if !onMap || isWater(c) {
					break
				}
				next, ok := dirs[at]
				if !ok {
					t.Fatalf("seed %d: drainage from %v dead-ends at %v", seed, cell.Coord, at)
				}
				if steps > grid.Len() {
					t.Fatalf("seed %d: drainage from %v cycles", seed, cell.Coord)
				}
				at = next
			}
		}
	}
}

func TestRiversAreContiguous(t *testing.T) {
	grid, _ := generatedGrid(t, 4)
	for _, river := range GenerateRivers(grid, testMinArea) {
		for i := 1; i < len(river.Edges); i++ {
			if river.Edges[i].From() != river.Edges[i-1].To() {
				t.Fatalf("river is not contiguous: step %d ends at %v but step %d starts at %v",
					i-1, river.Edges[i-1].To(), i, river.Edges[i].From())
			}
		}
	}
}

func TestRiverEdgesJoinNeighbouringCells(t *testing.T) {
	grid, _ := generatedGrid(t, 6)
	for _, river := range GenerateRivers(grid, testMinArea) {
		for _, e := range river.Edges {
			if e.From().Distance(e.To()) != 1 {
				t.Fatalf("river edge %v->%v joins non-adjacent cells", e.From(), e.To())
			}
		}
	}
}

func TestRiverFlowGrowsDownstream(t *testing.T) {
	grid, _ := generatedGrid(t, 2)
	for _, river := range GenerateRivers(grid, testMinArea) {
		for i := 1; i < len(river.Edges); i++ {
			if river.Edges[i].Flow < river.Edges[i-1].Flow {
				t.Fatalf("flow decreased downstream: %d then %d",
					river.Edges[i-1].Flow, river.Edges[i].Flow)
			}
		}
	}
}

func TestRiversAreDeterministic(t *testing.T) {
	grid, _ := generatedGrid(t, 15)

	first := GenerateRivers(grid, testMinArea)
	for i := 0; i < 5; i++ {
		again := GenerateRivers(grid, testMinArea)
		if len(again) != len(first) {
			t.Fatalf("run %d produced %d rivers, first run produced %d", i, len(again), len(first))
		}
		for r := range first {
			if len(again[r].Edges) != len(first[r].Edges) {
				t.Fatalf("run %d: river %d has %d edges, want %d", i, r, len(again[r].Edges), len(first[r].Edges))
			}
			for e := range first[r].Edges {
				if again[r].Edges[e] != first[r].Edges[e] {
					t.Fatalf("run %d: river %d edge %d differs", i, r, e)
				}
			}
		}
	}
}

// Counted here by walking every cell's drainage, not by the accumulation
// GenerateRivers uses.
func TestRiversStartWhereEnoughCellsDrain(t *testing.T) {
	few, many := 0, 0
	for seed := int64(1); seed <= 20; seed++ {
		grid, _ := generatedGrid(t, seed)
		filled, reachedFrom := fillDepressions(grid)
		dirs := flowDirections(grid, filled, reachedFrom)
		area := make(map[hexmap.AxialCoord]int)
		for _, cell := range grid.All() {
			for at := cell.Coord; ; at = dirs[at] {
				c, onMap := grid.Get(at)
				if !onMap || isWater(c) {
					break
				}
				area[at]++
			}
		}

		rivers := GenerateRivers(grid, testMinArea)
		onRiver := make(map[hexmap.AxialCoord]bool)
		for _, river := range rivers {
			source := river.Edges[0].From()
			if area[source] < testMinArea {
				t.Fatalf("seed %d: river starts at %v, which drains %d cells, under %d", seed, source, area[source], testMinArea)
			}
			for _, e := range river.Edges {
				onRiver[e.From()] = true
			}
		}
		for c, a := range area {
			if a < testMinArea || onRiver[c] {
				continue
			}
			// A course too short to draw, or one that leaves the map at once.
			if course, ok := traceDownhill(grid, dirs, filled, c); !ok || len(course) < minRiverLength {
				continue
			}
			t.Fatalf("seed %d: cell %v drains %d cells and is on no river", seed, c, a)
		}
		many += len(rivers)
		few += len(GenerateRivers(grid, 3*testMinArea))
	}
	if few >= many {
		t.Errorf("an area of %d drew %d rivers over the sweep, %d drew %d — expected fewer", 3*testMinArea, few, testMinArea, many)
	}
}

func TestRiverMinAreaFallsAlongTheDial(t *testing.T) {
	if got := RiverMinArea(DefaultRiverAmount); math.Abs(got-16) > 1e-9 {
		t.Errorf("the dial's middle gives %v cells, want 16", got)
	}
	if RiverMinArea(0.01) >= riverMinAreaFew || math.Abs(RiverMinArea(1)-riverMinAreaMany) > 1e-9 {
		t.Errorf("the dial's ends give %v and %v cells", RiverMinArea(0.01), RiverMinArea(1))
	}
}

const riverSeeds = 60

func TestRiversStepBetweenAdjacentHexagonsOverManySeeds(t *testing.T) {
	steps := 0
	for seed := int64(1); seed <= riverSeeds; seed++ {
		grid, _ := generatedGrid(t, seed)
		for _, river := range GenerateRivers(grid, testMinArea) {
			for _, e := range river.Edges {
				from, to := e.From(), e.To()
				if from == to {
					t.Fatalf("seed %d: river step stays in place at %v", seed, from)
				}
				// A river that leaves the map steps to a neighbour beyond it.
				if from.Distance(to) != 1 {
					t.Fatalf("seed %d: river step %v->%v joins non-adjacent hexagons", seed, from, to)
				}
				steps++
			}
		}
	}
	if steps == 0 {
		t.Fatal("no river steps were produced across the whole sweep; the test checked nothing")
	}
	t.Logf("checked %d river steps across %d seeds", steps, riverSeeds)
}

func TestRiversDescendTheDrainageSurfaceOverManySeeds(t *testing.T) {
	for seed := int64(1); seed <= riverSeeds; seed++ {
		grid, _ := generatedGrid(t, seed)
		filled, _ := fillDepressions(grid)
		for _, river := range GenerateRivers(grid, testMinArea) {
			for _, e := range river.Edges {
				if filled[e.To()] > filled[e.From()] {
					t.Fatalf("seed %d: river step %v->%v climbs (%.5f -> %.5f)",
						seed, e.From(), e.To(), filled[e.From()], filled[e.To()])
				}
			}
			// A lake floor may be level, but not the whole course. For a river that
			// leaves the map, the end is its last cell on it.
			start, end := river.Edges[0].From(), river.Edges[len(river.Edges)-1].To()
			if _, onMap := grid.Get(end); !onMap {
				end = river.Edges[len(river.Edges)-1].From()
			}
			if filled[end] >= filled[start] {
				t.Fatalf("seed %d: river does not descend overall (%.5f -> %.5f)",
					seed, filled[start], filled[end])
			}
		}
	}
}

// Both endings must occur, or this would pass on a generator that only
// produced one.
func TestRiversReachAnOutletOverManySeeds(t *testing.T) {
	toWater, offMap := 0, 0
	for seed := int64(1); seed <= riverSeeds; seed++ {
		grid, _ := generatedGrid(t, seed)
		for _, river := range GenerateRivers(grid, testMinArea) {
			problem, exited := riverEnding(grid, river)
			if problem != "" {
				t.Fatalf("seed %d: %s", seed, problem)
			}
			// Only the last cell may be water: a river through the sea and back out
			// would cross open water.
			for _, e := range river.Edges {
				if c, _ := grid.Get(e.From()); isWater(c) {
					t.Fatalf("seed %d: river passes through water at %v before its end", seed, e.From())
				}
			}
			if exited {
				offMap++
			} else {
				toWater++
			}
		}
	}
	if toWater == 0 || offMap == 0 {
		t.Fatalf("expected rivers ending both ways, got %d into water and %d off the map", toWater, offMap)
	}
	t.Logf("checked %d rivers into water and %d off the map across %d seeds", toWater, offMap, riverSeeds)
}

func TestRiversAreContiguousOverManySeeds(t *testing.T) {
	for seed := int64(1); seed <= riverSeeds; seed++ {
		grid, _ := generatedGrid(t, seed)
		for _, river := range GenerateRivers(grid, testMinArea) {
			for i := 1; i < len(river.Edges); i++ {
				if river.Edges[i].From() != river.Edges[i-1].To() {
					t.Fatalf("seed %d: river is not contiguous — step %d ends at %v, step %d starts at %v",
						seed, i-1, river.Edges[i-1].To(), i, river.Edges[i].From())
				}
			}
		}
	}
}

// On a basin's flat floor a naive walk can loop.
func TestRiversNeverRevisitACell(t *testing.T) {
	for seed := int64(1); seed <= riverSeeds; seed++ {
		grid, _ := generatedGrid(t, seed)
		for _, river := range GenerateRivers(grid, testMinArea) {
			seen := map[hexmap.AxialCoord]bool{river.Edges[0].From(): true}
			for _, e := range river.Edges {
				if seen[e.To()] {
					t.Fatalf("seed %d: river revisits cell %v", seed, e.To())
				}
				seen[e.To()] = true
			}
		}
	}
}

func TestRiverFlowGrowsDownstreamOverManySeeds(t *testing.T) {
	for seed := int64(1); seed <= riverSeeds; seed++ {
		grid, _ := generatedGrid(t, seed)
		for _, river := range GenerateRivers(grid, testMinArea) {
			for i := 1; i < len(river.Edges); i++ {
				if river.Edges[i].Flow < river.Edges[i-1].Flow {
					t.Fatalf("seed %d: flow fell downstream (%d then %d) — courses that merged must stay merged",
						seed, river.Edges[i-1].Flow, river.Edges[i].Flow)
				}
			}
			if river.Edges[0].Flow < 1 {
				t.Fatalf("seed %d: headwater carries flow %d, want at least 1", seed, river.Edges[0].Flow)
			}
		}
	}
}

// A cell with two different outgoing steps would be a fork.
func TestRiversMergeRatherThanSplit(t *testing.T) {
	for seed := int64(1); seed <= riverSeeds; seed++ {
		grid, _ := generatedGrid(t, seed)
		outgoing := make(map[hexmap.AxialCoord]hexmap.AxialCoord)
		for _, river := range GenerateRivers(grid, testMinArea) {
			for _, e := range river.Edges {
				if prev, seen := outgoing[e.From()]; seen && prev != e.To() {
					t.Fatalf("seed %d: cell %v drains to both %v and %v — a river split",
						seed, e.From(), prev, e.To())
				}
				outgoing[e.From()] = e.To()
			}
		}
	}
}

// A river must not end where the user removed the water: the removed lake
// is land now.
func TestRiversEndOnlyInWaterCells(t *testing.T) {
	ended := 0
	for seed := int64(1); seed <= riverSeeds; seed++ {
		p := DefaultParams(seed)
		p.AllowedBiomes = []hexmap.Biome{hexmap.BiomePlain, hexmap.BiomeForest, hexmap.BiomeMountain,
			hexmap.BiomeTundra, hexmap.BiomeTaiga, hexmap.BiomeSnowPeak}
		grid := hexmap.NewRectangularGrid(hexmap.OrientationPointyTop, 30, 20)
		if err := Generate(grid, grid.SelectAll(), p); err != nil {
			t.Fatalf("seed %d: %v", seed, err)
		}
		for _, river := range GenerateRivers(grid, testMinArea) {
			ended++
			if problem, _ := riverEnding(grid, river); problem != "" {
				t.Fatalf("seed %d: %s", seed, problem)
			}
		}
	}
	if ended == 0 {
		t.Fatal("no rivers drawn: the test does not exercise the endings")
	}
}
