package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"hexbiomes/internal/hexmap"
	"hexbiomes/internal/procgen"
)

func postGenerate(t *testing.T, body []byte) *hexmap.Project {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, "/projects/generate", bytes.NewReader(body))
	rec := httptest.NewRecorder()
	handleGenerateProject(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("unexpected status %d: %s", rec.Code, rec.Body.String())
	}
	project := &hexmap.Project{}
	if err := json.Unmarshal(rec.Body.Bytes(), project); err != nil {
		t.Fatalf("failed to decode response: %v", err)
	}
	return project
}

// The private cellJSON shape, to decode a changedCells response.
type scopedCellJSON struct {
	Q           int               `json:"q"`
	R           int               `json:"r"`
	Biome       hexmap.Biome      `json:"biome"`
	Elevation   float64           `json:"elevation"`
	Temperature float64           `json:"temperature"`
	Humidity    float64           `json:"humidity"`
	RegionID    *int              `json:"regionId,omitempty"`
	Origin      hexmap.CellOrigin `json:"origin"`
	Preserved   bool              `json:"preserved"`
}

// postGenerateScoped merges the delta as the frontend does
// (applyChangedCells), so scoped tests assert on a full grid.
func postGenerateScoped(t *testing.T, original *hexmap.Project, body []byte) *hexmap.Project {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, "/projects/generate", bytes.NewReader(body))
	rec := httptest.NewRecorder()
	handleGenerateProject(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("unexpected status %d: %s", rec.Code, rec.Body.String())
	}
	var resp struct {
		ChangedCells []scopedCellJSON `json:"changedCells"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("failed to decode scoped response: %v", err)
	}

	merged, err := json.Marshal(original)
	if err != nil {
		t.Fatalf("marshal original project: %v", err)
	}
	result := &hexmap.Project{}
	if err := json.Unmarshal(merged, result); err != nil {
		t.Fatalf("re-decode original project: %v", err)
	}
	for _, c := range resp.ChangedCells {
		coord := hexmap.AxialCoord{Q: c.Q, R: c.R}
		cell, ok := result.Grid.Get(coord)
		if !ok {
			t.Fatalf("changedCells referenced coord %v not present in original grid", coord)
		}
		cell.Biome = c.Biome
		cell.Elevation = c.Elevation
		cell.Temperature = c.Temperature
		cell.Humidity = c.Humidity
		cell.RegionID = c.RegionID
		cell.Origin = c.Origin
		cell.Preserved = c.Preserved
	}
	return result
}

func TestHandleGenerateProjectWithoutSelectionRegeneratesWholeGrid(t *testing.T) {
	project := testProject(4, 4, hexmap.OrientationPointyTop, 1, hexmap.GenerationParams{})
	body, err := json.Marshal(project)
	if err != nil {
		t.Fatalf("marshal setup project: %v", err)
	}

	result := postGenerate(t, body)

	for _, cell := range result.Grid.All() {
		if cell.Biome == hexmap.BiomeNone {
			t.Errorf("cell %v was left without a biome after whole-grid generation", cell.Coord)
		}
	}
}

func TestHandleGenerateProjectWithSelectionOnlyTouchesSelectedCells(t *testing.T) {
	project := testProject(4, 4, hexmap.OrientationPointyTop, 1, hexmap.GenerationParams{})

	sentinel := hexmap.AxialCoord{Q: 3, R: 3}
	for _, cell := range project.Grid.All() {
		cell.Biome = hexmap.BiomeMountain
		cell.Elevation = 0.9
		cell.Temperature = 0.9
		cell.Humidity = 0.9
		cell.Origin = hexmap.OriginManual
	}
	if sentinelCell, ok := project.Grid.Get(sentinel); ok {
		sentinelCell.Preserved = true
	}

	body, err := json.Marshal(project)
	if err != nil {
		t.Fatalf("marshal setup project: %v", err)
	}

	var req map[string]any
	if err := json.Unmarshal(body, &req); err != nil {
		t.Fatalf("unmarshal setup project into map: %v", err)
	}
	req["selection"] = []hexmap.AxialCoord{{Q: 0, R: 0}}
	scopedBody, err := json.Marshal(req)
	if err != nil {
		t.Fatalf("marshal scoped request: %v", err)
	}

	result := postGenerateScoped(t, project, scopedBody)

	for _, cell := range result.Grid.All() {
		if cell.Coord == (hexmap.AxialCoord{Q: 0, R: 0}) {
			continue
		}
		if cell.Biome != hexmap.BiomeMountain || cell.Elevation != 0.9 ||
			cell.Temperature != 0.9 || cell.Humidity != 0.9 || cell.Origin != hexmap.OriginManual {
			t.Errorf("cell %v outside the selection changed: %+v", cell.Coord, cell)
		}
	}
}

func TestHandleGenerateProjectPreservedCellInsideSelectionIsUntouched(t *testing.T) {
	project := testProject(3, 3, hexmap.OrientationPointyTop, 1, hexmap.GenerationParams{})

	target := hexmap.AxialCoord{Q: 1, R: 1}
	cell, ok := project.Grid.Get(target)
	if !ok {
		t.Fatalf("setup: missing cell at %v", target)
	}
	cell.Biome = hexmap.BiomeWater
	cell.Elevation = 0.1
	cell.Temperature = 0.1
	cell.Humidity = 0.1
	cell.Origin = hexmap.OriginManual
	cell.Preserved = true

	body, err := json.Marshal(project)
	if err != nil {
		t.Fatalf("marshal setup project: %v", err)
	}
	var req map[string]any
	if err := json.Unmarshal(body, &req); err != nil {
		t.Fatalf("unmarshal setup project into map: %v", err)
	}
	req["selection"] = []hexmap.AxialCoord{target}
	scopedBody, err := json.Marshal(req)
	if err != nil {
		t.Fatalf("marshal scoped request: %v", err)
	}

	result := postGenerateScoped(t, project, scopedBody)

	restored, ok := result.Grid.Get(target)
	if !ok {
		t.Fatalf("result missing cell at %v", target)
	}
	// The fields of a preserved cell are recomputed by design, so only the
	// biome and origin must survive.
	if restored.Biome != hexmap.BiomeWater || restored.Origin != hexmap.OriginManual || !restored.Preserved {
		t.Errorf("preserved cell inside selection was modified: %+v", restored)
	}
}

// The scoped response carries the painted cells of the selection: Generate
// lifts a painted mountain to mountain height, and the 3D view reads it.
func TestHandleGenerateProjectScopedResponseCarriesFittedPaintedCells(t *testing.T) {
	project := testProject(3, 3, hexmap.OrientationPointyTop, 1, hexmap.GenerationParams{})
	target := hexmap.AxialCoord{Q: 1, R: 1}
	cell, _ := project.Grid.Get(target)
	cell.Biome, cell.Origin, cell.Preserved = hexmap.BiomeMountain, hexmap.OriginManual, true
	cell.Elevation = 0.1

	body, err := json.Marshal(project)
	if err != nil {
		t.Fatalf("marshal setup project: %v", err)
	}
	var req map[string]any
	if err := json.Unmarshal(body, &req); err != nil {
		t.Fatalf("unmarshal setup project into map: %v", err)
	}
	req["selection"] = []hexmap.AxialCoord{target}
	scopedBody, err := json.Marshal(req)
	if err != nil {
		t.Fatalf("marshal scoped request: %v", err)
	}

	result := postGenerateScoped(t, project, scopedBody)
	params, err := appParams(project)
	if err != nil {
		t.Fatalf("appParams: %v", err)
	}
	restored, _ := result.Grid.Get(target)
	if restored.Elevation < params.Rules.MountainLevel {
		t.Errorf("painted mountain came back at elevation %v, below the mountain level %v", restored.Elevation, params.Rules.MountainLevel)
	}
}

func TestHandleGenerateProjectScopedResponseOmitsUnchangedCells(t *testing.T) {
	project := testProject(20, 20, hexmap.OrientationPointyTop, 1, hexmap.GenerationParams{})
	body, err := json.Marshal(project)
	if err != nil {
		t.Fatalf("marshal setup project: %v", err)
	}
	var req map[string]any
	if err := json.Unmarshal(body, &req); err != nil {
		t.Fatalf("unmarshal setup project into map: %v", err)
	}
	req["selection"] = []hexmap.AxialCoord{{Q: 0, R: 0}}
	scopedBody, err := json.Marshal(req)
	if err != nil {
		t.Fatalf("marshal scoped request: %v", err)
	}

	httpReq := httptest.NewRequest(http.MethodPost, "/projects/generate", bytes.NewReader(scopedBody))
	rec := httptest.NewRecorder()
	handleGenerateProject(rec, httpReq)
	if rec.Code != http.StatusOK {
		t.Fatalf("unexpected status %d: %s", rec.Code, rec.Body.String())
	}

	var resp map[string]json.RawMessage
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("failed to decode response: %v", err)
	}
	if _, ok := resp["cells"]; ok {
		t.Errorf("scoped response must not include the full-grid \"cells\" field")
	}
	changedRaw, ok := resp["changedCells"]
	if !ok {
		t.Fatalf("scoped response missing \"changedCells\" field")
	}
	var changed []scopedCellJSON
	if err := json.Unmarshal(changedRaw, &changed); err != nil {
		t.Fatalf("failed to decode changedCells: %v", err)
	}
	if len(changed) == 0 || len(changed) >= project.Grid.Len() {
		t.Errorf("expected changedCells to be a small subset of the grid's %d cells, got %d", project.Grid.Len(), len(changed))
	}
}

func postExpand(t *testing.T, body []byte) *hexmap.Project {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, "/projects/expand", bytes.NewReader(body))
	rec := httptest.NewRecorder()
	handleExpandProject(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("unexpected status %d: %s", rec.Code, rec.Body.String())
	}
	project := &hexmap.Project{}
	if err := json.Unmarshal(rec.Body.Bytes(), project); err != nil {
		t.Fatalf("failed to decode response: %v", err)
	}
	return project
}

func TestHandleExpandProjectKeepsExistingCellsAndAddsNewOnes(t *testing.T) {
	project := testProject(3, 3, hexmap.OrientationPointyTop, 1, hexmap.GenerationParams{})
	for _, cell := range project.Grid.All() {
		cell.Biome = hexmap.BiomeForest
		cell.Origin = hexmap.OriginManual
	}

	body, err := json.Marshal(project)
	if err != nil {
		t.Fatalf("marshal setup project: %v", err)
	}
	var req map[string]any
	if err := json.Unmarshal(body, &req); err != nil {
		t.Fatalf("unmarshal setup project into map: %v", err)
	}
	req["right"] = 2
	req["bottom"] = 2
	expandBody, err := json.Marshal(req)
	if err != nil {
		t.Fatalf("marshal expand request: %v", err)
	}

	result := postExpand(t, expandBody)

	if result.Width != 5 || result.Height != 5 {
		t.Errorf("dimensions not updated: got %dx%d", result.Width, result.Height)
	}
	if result.Grid.Len() != 25 {
		t.Fatalf("expected 25 cells after expansion, got %d", result.Grid.Len())
	}

	untouched := 0
	for _, cell := range result.Grid.All() {
		if cell.Biome == hexmap.BiomeForest {
			untouched++
			if cell.Origin != hexmap.OriginManual {
				t.Errorf("existing cell %v lost its origin: %+v", cell.Coord, cell)
			}
		}
	}
	if untouched != 9 {
		t.Errorf("expected 9 pre-existing forest cells to survive expansion, got %d", untouched)
	}
}

// One dimension too large, or two that pass alone but multiply past
// maxGridCells.
func TestHandleExpandProjectRejectsOversizedGrid(t *testing.T) {
	for _, size := range [][2]int{{maxGridDimension + 1, 10}, {maxGridDimension, maxGridCells/maxGridDimension + 1}} {
		expandRejects(t, size[0], size[1])
	}
}

func expandRejects(t *testing.T, width, height int) {
	t.Helper()
	project := testProject(3, 3, hexmap.OrientationPointyTop, 1, hexmap.GenerationParams{})
	body, err := json.Marshal(project)
	if err != nil {
		t.Fatalf("marshal setup project: %v", err)
	}
	var req map[string]any
	if err := json.Unmarshal(body, &req); err != nil {
		t.Fatalf("unmarshal setup project into map: %v", err)
	}
	req["right"] = width - 3
	req["bottom"] = height - 3
	expandBody, err := json.Marshal(req)
	if err != nil {
		t.Fatalf("marshal expand request: %v", err)
	}

	httpReq := httptest.NewRequest(http.MethodPost, "/projects/expand", bytes.NewReader(expandBody))
	rec := httptest.NewRecorder()
	handleExpandProject(rec, httpReq)
	if rec.Code != http.StatusBadRequest {
		t.Errorf("expected 400 for %dx%d, got %d: %s", width, height, rec.Code, rec.Body.String())
	}
}

// Refused, not clamped: there is no recipe outside the dial.
func TestHandleGenerateProjectRejectsTemperatureOutsideTheDial(t *testing.T) {
	for _, temperature := range []float64{-0.1, 1.1} {
		project := testProject(3, 3, hexmap.OrientationPointyTop, 1, hexmap.GenerationParams{Temperature: temperature})
		body, err := json.Marshal(project)
		if err != nil {
			t.Fatalf("marshal setup project: %v", err)
		}
		rec := httptest.NewRecorder()
		handleGenerateProject(rec, httptest.NewRequest(http.MethodPost, "/projects/generate", bytes.NewReader(body)))
		if rec.Code != http.StatusBadRequest {
			t.Errorf("expected 400 for temperature %v, got %d: %s", temperature, rec.Code, rec.Body.String())
		}
	}
}

func TestHandleGenerateProjectRejectsOversizedCellCount(t *testing.T) {
	width := maxGridDimension
	height := maxGridCells/width + 1
	project := testProject(width, height, hexmap.OrientationPointyTop, 1, hexmap.GenerationParams{})
	body, err := json.Marshal(project)
	if err != nil {
		t.Fatalf("marshal setup project: %v", err)
	}
	req := httptest.NewRequest(http.MethodPost, "/projects/generate", bytes.NewReader(body))
	rec := httptest.NewRecorder()
	handleGenerateProject(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Errorf("expected 400 for a project with more than maxGridCells cells, got %d: %s", rec.Code, rec.Body.String())
	}
}

// handleGenerateProject once skipped a dial at 0 as "not set", which made
// the driest end unreachable.
func TestHandleGenerateProjectAppliesExtremeProfileDials(t *testing.T) {
	generateWith := func(t *testing.T, humidity float64) *hexmap.Project {
		t.Helper()
		project := testProject(6, 6, hexmap.OrientationPointyTop, 99, hexmap.GenerationParams{
			HumidityLevel:    humidity,
			SpatialVariation: 0.5,
		})
		body, err := json.Marshal(project)
		if err != nil {
			t.Fatalf("marshal setup project: %v", err)
		}
		return postGenerate(t, body)
	}

	dry := meanField(generateWith(t, 0), func(c *hexmap.Cell) float64 { return c.Humidity })
	wet := meanField(generateWith(t, 1), func(c *hexmap.Cell) float64 { return c.Humidity })
	if dry >= wet {
		t.Errorf("humidityLevel=0 should produce a drier map than =1, got mean humidities %v and %v", dry, wet)
	}
}

func meanField(p *hexmap.Project, field func(*hexmap.Cell) float64) float64 {
	total := 0.0
	cells := p.Grid.All()
	for _, cell := range cells {
		total += field(cell)
	}
	return total / float64(len(cells))
}

func TestHandleGenerateProjectAppliesTheTemperature(t *testing.T) {
	generateWith := func(t *testing.T, temperature float64) *hexmap.Project {
		t.Helper()
		project := testProject(20, 16, hexmap.OrientationPointyTop, 99, hexmap.GenerationParams{
			HumidityLevel:    0.5,
			SpatialVariation: 0.5,
			Temperature:      temperature,
		})
		body, err := json.Marshal(project)
		if err != nil {
			t.Fatalf("marshal setup project: %v", err)
		}
		return postGenerate(t, body)
	}
	temperature := func(c *hexmap.Cell) float64 { return c.Temperature }
	cold := meanField(generateWith(t, 0), temperature)
	hot := meanField(generateWith(t, 1), temperature)
	if cold >= hot {
		t.Errorf("the cold end should be colder than the warm end, got mean temperatures %v and %v", cold, hot)
	}
}

// Some seeds are redrawn at an end but not in the middle: judging the
// redraw at each temperature would swap those maps whole.
func TestAppParamsKeepsTheLayoutAcrossTemperature(t *testing.T) {
	swapped := 0
	for seed := int64(1); seed <= 40; seed++ {
		gen := func(temperature float64) (*hexmap.Grid, procgen.Params) {
			project := testProject(30, 20, hexmap.OrientationPointyTop, seed, hexmap.GenerationParams{
				HumidityLevel:    0.5,
				SpatialVariation: 0.25,
				Temperature:      temperature,
			})
			params, err := appParams(project)
			if err != nil {
				t.Fatalf("temperature %v: %v", temperature, err)
			}
			if err := procgen.Generate(project.Grid, project.Grid.SelectAll(), params); err != nil {
				t.Fatalf("seed %d temperature %v: %v", seed, temperature, err)
			}
			return project.Grid, params
		}
		mid, midParams := gen(procgen.DefaultTemperature)
		for _, temperature := range []float64{0, 1} {
			grid, params := gen(temperature)
			if params.Seed != midParams.Seed {
				t.Fatalf("seed %d temperature %v: redraw picked %d, %d in the middle", seed, temperature, params.Seed, midParams.Seed)
			}
			for _, c := range grid.All() {
				if m, _ := mid.Get(c.Coord); m.Elevation != c.Elevation {
					t.Fatalf("seed %d temperature %v: cell %v elevation %v, %v in the middle", seed, temperature, c.Coord, c.Elevation, m.Elevation)
				}
			}
			own := params
			own.Seed = seed
			if procgen.VariedSeed(grid, own) != params.Seed {
				swapped++
			}
		}
	}
	if swapped == 0 {
		t.Error("no seed would be redrawn differently at an end: the test does not exercise the probe")
	}
}

func TestAppParamsDrivesBothBlendsFromOneControl(t *testing.T) {
	project := testProject(3, 3, hexmap.OrientationPointyTop, 1, hexmap.GenerationParams{
		PaintedInfluence: 0.3,
	})
	params, err := appParams(project)
	if err != nil {
		t.Fatal(err)
	}
	if params.PaintedInfluence != 0.3 || params.RegionContinuity != 0.3 {
		t.Errorf("PaintedInfluence %v, RegionContinuity %v, want both 0.3", params.PaintedInfluence, params.RegionContinuity)
	}
}

func riverParamsBody(t *testing.T, amount float64) []byte {
	t.Helper()
	project := testProject(30, 24, hexmap.OrientationPointyTop, 7, hexmap.GenerationParams{
		HumidityLevel:    0.5,
		SpatialVariation: 0.5,
		RiverAmount:      amount,
	})
	body, err := json.Marshal(project)
	if err != nil {
		t.Fatalf("marshal setup project: %v", err)
	}
	return body
}

func TestHandleGenerateProjectReturnsRiverOverlay(t *testing.T) {
	project := postGenerate(t, riverParamsBody(t, 0.7))

	if len(project.Rivers) == 0 {
		t.Fatal("expected a river overlay in the response, got none")
	}

	var rivers []struct {
		Edges []struct {
			FromQ, FromR, ToQ, ToR, Flow int
		} `json:"edges"`
	}
	if err := json.Unmarshal(project.Rivers, &rivers); err != nil {
		t.Fatalf("failed to decode rivers: %v", err)
	}
	if len(rivers) == 0 {
		t.Fatal("rivers field present but empty")
	}
	for _, river := range rivers {
		for _, e := range river.Edges {
			if e.Flow < 1 {
				t.Errorf("river edge has flow %d, want at least 1", e.Flow)
			}
			from := hexmap.AxialCoord{Q: e.FromQ, R: e.FromR}
			to := hexmap.AxialCoord{Q: e.ToQ, R: e.ToR}
			if from.Distance(to) != 1 {
				t.Errorf("river edge %v->%v joins non-adjacent cells", from, to)
			}
		}
	}
}

// Turning rivers off must leave every hexagon as it was.
func TestHandleGenerateProjectRiversAreRemovable(t *testing.T) {
	withRivers := postGenerate(t, riverParamsBody(t, 0.7))
	without := postGenerate(t, riverParamsBody(t, 0))

	if len(without.Rivers) != 0 {
		t.Errorf("riverAmount=0 still returned a river overlay")
	}
	if len(withRivers.Rivers) == 0 {
		t.Fatal("expected the comparison run to actually have rivers")
	}

	for _, want := range without.Grid.All() {
		got, ok := withRivers.Grid.Get(want.Coord)
		if !ok {
			t.Fatalf("cell %v missing from the run with rivers", want.Coord)
		}
		if got.Biome != want.Biome || got.Elevation != want.Elevation ||
			got.Temperature != want.Temperature || got.Humidity != want.Humidity ||
			got.Origin != want.Origin || got.Preserved != want.Preserved {
			t.Fatalf("cell %v differs between a map with rivers and one without: the overlay is not removable", want.Coord)
		}
	}
}

func testProject(width, height int, orientation hexmap.Orientation, seed int64, params hexmap.GenerationParams) *hexmap.Project {
	return &hexmap.Project{
		Width:       width,
		Height:      height,
		Orientation: orientation,
		Seed:        seed,
		Params:      params,
		Grid:        hexmap.NewRectangularGrid(orientation, width, height),
	}
}

// A whole first generation as the app sends it, at the panel's defaults:
// JSON both ways, the one-biome redraw (VariedSeed, up to 8 extra
// generations) and the rivers.
//
// go test ./cmd/server -bench . -run '^$'
func BenchmarkHandleGenerate(b *testing.B) {
	for _, size := range [][2]int{{10, 10}, {20, 20}, {30, 20}, {40, 40}, {80, 80}, {150, 150}} {
		width, height := size[0], size[1]
		b.Run(fmt.Sprintf("%dx%d", width, height), func(b *testing.B) {
			project := testProject(width, height, hexmap.OrientationFlatTop, 1, hexmap.GenerationParams{
				HumidityLevel:    0.5,
				SpatialVariation: 0.25,
				PaintedInfluence: 0.3,
				RiverAmount:      procgen.DefaultRiverAmount,
				Temperature:      procgen.DefaultTemperature,
				FrameWidth:       width,
				FrameHeight:      height,
			})
			body, err := json.Marshal(project)
			if err != nil {
				b.Fatal(err)
			}
			for b.Loop() {
				rec := httptest.NewRecorder()
				handleGenerateProject(rec, httptest.NewRequest(http.MethodPost, "/projects/generate", bytes.NewReader(body)))
				if rec.Code != http.StatusOK {
					b.Fatalf("status %d: %s", rec.Code, rec.Body.String())
				}
			}
		})
	}
}

// Removing biomes must not redraw the seed: the map stays what every biome
// gives outside the removed cells. A set with no compatible pair generates.
func TestAllowedBiomesKeepTheSeedAndAlwaysGenerate(t *testing.T) {
	for seed := int64(1); seed <= 20; seed++ {
		base := testProject(30, 20, hexmap.OrientationFlatTop, seed, hexmap.GenerationParams{
			HumidityLevel: 0.5, SpatialVariation: 0.25, Temperature: procgen.DefaultTemperature,
		})
		want, err := appParams(base)
		if err != nil {
			t.Fatal(err)
		}
		restricted := testProject(30, 20, hexmap.OrientationFlatTop, seed, hexmap.GenerationParams{
			HumidityLevel: 0.5, SpatialVariation: 0.25, Temperature: procgen.DefaultTemperature,
			AllowedBiomes: []hexmap.Biome{hexmap.BiomeTundra, hexmap.BiomeDesert},
		})
		got, err := appParams(restricted)
		if err != nil {
			t.Fatal(err)
		}
		if got.Seed != want.Seed {
			t.Fatalf("seed %d: restricting biomes redrew the seed (%d, %d with every biome)", seed, got.Seed, want.Seed)
		}
		body, _ := json.Marshal(restricted)
		postGenerate(t, body)
	}
}
