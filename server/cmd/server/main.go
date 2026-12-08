// Command server is the stateless HTTP API over hexmap and procgen: each
// request carries the whole project and gets it back.
package main

import (
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"runtime"
	"sync"
	"time"

	"hexbiomes/internal/hexmap"
	"hexbiomes/internal/procgen"
)

// Above the UI's limit (MAX_GRID_SIZE, 150), but finite: a request that
// bypasses the UI cannot exhaust memory. The cell cap catches one huge
// dimension.
const (
	maxGridDimension = 500
	maxGridCells     = 100_000
)

// A cell is about 200 bytes of JSON: maxGridCells fit with room to spare.
const maxBodyBytes = 64 << 20

// appParams lays the panel's controls over the recipe for the project's
// temperature (procgen.AppParams).
func appParams(project *hexmap.Project) (procgen.Params, error) {
	t := project.Params.Temperature
	params, ok := procgen.AppParams(project.Seed, t)
	if !ok {
		return params, fmt.Errorf("temperature must be within [0, 1], got %v", t)
	}
	params = withPanel(params, project.Params)
	probe, _ := procgen.AppParams(project.Seed, procgen.DefaultTemperature)
	probe = withPanel(probe, project.Params)
	// Judged at the temperate recipe with every biome: the dial keeps the
	// relief, and removing a biome changes only its own cells, so neither may
	// swap the whole map by redrawing the seed.
	probe.AllowedBiomes = nil
	params.Seed = variedSeed(project.Grid, probe)
	// Not on the probe: it is laid out on the frame, already in noise space.
	params.NoiseOrigin = project.Params.NoiseOrigin()
	return params, nil
}

// The pick generates a whole probe map on every request, even for a paint
// stroke or a 5 x 5 selection, and depends only on the frame and the probe's
// parameters: about a quarter of a request at 160 x 160.
var variedSeeds = struct {
	sync.Mutex
	m map[string]int64
}{m: map[string]int64{}}

const variedSeedCacheLimit = 256

func variedSeed(grid *hexmap.Grid, probe procgen.Params) int64 {
	// Without a frame the probe is the grid itself, cells and all.
	if probe.FrameWidth <= 0 || probe.FrameHeight <= 0 {
		return procgen.VariedSeed(grid, probe)
	}
	key := fmt.Sprintf("%d %#v", grid.Orientation, probe)
	variedSeeds.Lock()
	seed, ok := variedSeeds.m[key]
	variedSeeds.Unlock()
	if ok {
		return seed
	}
	seed = procgen.VariedSeed(grid, probe)
	variedSeeds.Lock()
	if len(variedSeeds.m) >= variedSeedCacheLimit {
		clear(variedSeeds.m)
	}
	variedSeeds.m[key] = seed
	variedSeeds.Unlock()
	return seed
}

func withPanel(params procgen.Params, panel hexmap.GenerationParams) procgen.Params {
	params.AllowedBiomes = panel.AllowedBiomes
	// 0 is a real setting for both (fully dry; largest regions).
	params.HumidityLevel = panel.HumidityLevel
	params.SpatialVariation = panel.SpatialVariation
	// One control drives both blends: painted cells and the regeneration border.
	params.PaintedInfluence = panel.PaintedInfluence
	params.RegionContinuity = panel.PaintedInfluence
	params.FrameWidth, params.FrameHeight = panel.FrameWidth, panel.FrameHeight
	return params
}

func validateGridDimensions(width, height int) string {
	if width <= 0 || height <= 0 {
		return "width and height must be positive"
	}
	if width > maxGridDimension || height > maxGridDimension {
		return fmt.Sprintf("width and height must each be at most %d", maxGridDimension)
	}
	if width*height > maxGridCells {
		return fmt.Sprintf("width*height must be at most %d", maxGridCells)
	}
	return ""
}

// decodeProject reads the body into the Project and into extra, the
// endpoint's own fields in the same body. On failure it writes the 400.
func decodeProject(w http.ResponseWriter, r *http.Request, extra any) (*hexmap.Project, bool) {
	body, err := io.ReadAll(r.Body)
	if err != nil {
		http.Error(w, "failed to read request body: "+err.Error(), http.StatusBadRequest)
		return nil, false
	}
	project := &hexmap.Project{}
	if err := json.Unmarshal(body, project); err != nil {
		http.Error(w, "invalid request body: "+err.Error(), http.StatusBadRequest)
		return nil, false
	}
	if err := json.Unmarshal(body, extra); err != nil {
		http.Error(w, "invalid request body: "+err.Error(), http.StatusBadRequest)
		return nil, false
	}
	return project, true
}

// The selection travels beside the project and is never stored in it.
type generateRequest struct {
	Selection []hexmap.AxialCoord `json:"selection,omitempty"`
}

func handleGenerateProject(w http.ResponseWriter, r *http.Request) {
	var req generateRequest
	project, ok := decodeProject(w, r, &req)
	if !ok {
		return
	}

	if project.Grid.Len() > maxGridCells {
		http.Error(w, fmt.Sprintf("project has too many cells (max %d)", maxGridCells), http.StatusBadRequest)
		return
	}
	params, err := appParams(project)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}

	scoped := len(req.Selection) > 0
	var sel hexmap.Selection
	if scoped {
		sel = hexmap.NewSelection(req.Selection...)
	} else {
		sel = project.Grid.SelectAll()
	}

	// The final IdentifyRegions can renumber regions outside sel: those cells
	// count as changed too.
	var regionIDBefore map[hexmap.AxialCoord]*int
	if scoped {
		regionIDBefore = make(map[hexmap.AxialCoord]*int, project.Grid.Len())
		for _, cell := range project.Grid.All() {
			regionIDBefore[cell.Coord] = cell.RegionID
		}
	}

	if err := procgen.Generate(project.Grid, sel, params); err != nil {
		http.Error(w, "generation failed: "+err.Error(), http.StatusUnprocessableEntity)
		return
	}

	// Retraced over the whole grid even when scoped: a river from outside the
	// selection can run through it.
	project.Rivers = riversJSON(project)

	w.Header().Set("Content-Type", "application/json")
	if !scoped {
		if err := json.NewEncoder(w).Encode(project); err != nil {
			http.Error(w, "failed to encode project: "+err.Error(), http.StatusInternalServerError)
		}
		return
	}

	changed := make([]*hexmap.Cell, 0, len(sel))
	seen := make(map[hexmap.AxialCoord]bool, len(sel))
	// Every cell of sel, preserved ones too: Generate rewrites their fields
	// (a painted mountain's height, which the 3D view and the exports read).
	for _, cell := range project.Grid.Selected(sel) {
		changed = append(changed, cell)
		seen[cell.Coord] = true
	}
	for _, cell := range project.Grid.All() {
		if seen[cell.Coord] {
			continue
		}
		before := regionIDBefore[cell.Coord]
		after := cell.RegionID
		if regionIDEqual(before, after) {
			continue
		}
		changed = append(changed, cell)
		seen[cell.Coord] = true
	}

	resp := struct {
		ChangedCells json.RawMessage `json:"changedCells"`
		Rivers       json.RawMessage `json:"rivers,omitempty"`
	}{ChangedCells: hexmap.CellsJSON(changed), Rivers: project.Rivers}
	if err := json.NewEncoder(w).Encode(resp); err != nil {
		http.Error(w, "failed to encode response: "+err.Error(), http.StatusInternalServerError)
	}
}

// riversJSON returns nil when rivers are off, so the field is omitted.
func riversJSON(project *hexmap.Project) json.RawMessage {
	rivers := procgen.GenerateRivers(project.Grid, procgen.RiverMinArea(project.Params.RiverAmount))
	if len(rivers) == 0 {
		return nil
	}
	encoded, err := json.Marshal(rivers)
	if err != nil {
		// Plain structs of ints: cannot fail.
		panic(err)
	}
	return encoded
}

// IdentifyRegions allocates a fresh *int every time: compare values.
func regionIDEqual(a, b *int) bool {
	if a == nil || b == nil {
		return a == b
	}
	return *a == *b
}

// How many columns and rows to add on each side.
type expandRequest struct {
	Left   int `json:"left"`
	Top    int `json:"top"`
	Right  int `json:"right"`
	Bottom int `json:"bottom"`
}

// handleExpandProject only creates the missing cells and renumbers the grid
// from its new corner; the client generates them afterwards with a scoped
// request.
func handleExpandProject(w http.ResponseWriter, r *http.Request) {
	var req expandRequest
	project, ok := decodeProject(w, r, &req)
	if !ok {
		return
	}
	if req.Left < 0 || req.Top < 0 || req.Right < 0 || req.Bottom < 0 {
		http.Error(w, "left, top, right and bottom must not be negative", http.StatusBadRequest)
		return
	}
	width, height := project.Width+req.Left+req.Right, project.Height+req.Top+req.Bottom
	if msg := validateGridDimensions(width, height); msg != "" {
		http.Error(w, msg, http.StatusBadRequest)
		return
	}

	project.Expand(req.Left, req.Top, req.Right, req.Bottom)

	w.Header().Set("Content-Type", "application/json")
	if err := json.NewEncoder(w).Encode(project); err != nil {
		http.Error(w, "failed to encode project: "+err.Error(), http.StatusInternalServerError)
	}
}

// The frontend dev server runs on another origin. There is no auth or
// session to protect.
func withCORS(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "POST, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

// webPage is set only in builds with the embedweb tag (web.go).
var webPage http.Handler

func main() {
	port := os.Getenv("PORT")
	address := "127.0.0.1:8080"
	if port != "" {
		address = net.JoinHostPort("0.0.0.0", port)
	}

	mux := http.NewServeMux()
	generate := http.HandlerFunc(handleGenerateProject)
	expand := http.HandlerFunc(handleExpandProject)
	if port != "" {
		// Bound expensive work on the hosted instance while keeping health checks responsive.
		slots := make(chan struct{}, 2)
		generate = limitMapRequests(slots, generate)
		expand = limitMapRequests(slots, expand)
	}
	mux.HandleFunc("POST /projects/generate", generate)
	mux.HandleFunc("POST /projects/expand", expand)
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	})

	listener, err := net.Listen("tcp", address)
	if err != nil {
		log.Fatal(err)
	}
	log.Printf("listening on %s", listener.Addr())
	if webPage != nil {
		mux.Handle("GET /", webPage)
		const url = "http://localhost:8080"
		log.Printf("abra %s no navegador (feche esta janela para encerrar)", url)
		if port == "" && runtime.GOOS == "windows" {
			_ = exec.Command("rundll32", "url.dll,FileProtocolHandler", url).Start()
		}
	}
	handler := http.MaxBytesHandler(mux, maxBodyBytes)
	if port == "" && webPage == nil {
		handler = withCORS(handler)
	}
	server := &http.Server{
		Handler:           handler,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       30 * time.Second,
		WriteTimeout:      90 * time.Second,
		IdleTimeout:       60 * time.Second,
	}
	log.Fatal(server.Serve(listener))
}

func limitMapRequests(slots chan struct{}, next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		select {
		case slots <- struct{}{}:
			defer func() { <-slots }()
			next(w, r)
		default:
			w.Header().Set("Retry-After", "3")
			http.Error(w, "Servidor ocupado. Tente novamente em alguns segundos.", http.StatusServiceUnavailable)
		}
	}
}
