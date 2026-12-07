package hexmap

import (
	"cmp"
	"encoding/json"
	"slices"
)

// GenerationParams is what the panel sets. Everything else, the
// classification table included, is fixed by the recipe (procgen.AppParams)
// and so is not saved with a project.
type GenerationParams struct {
	// 0-1 dials, neutral at 0.5.
	HumidityLevel    float64 `json:"humidityLevel"`
	SpatialVariation float64 `json:"spatialVariation"`
	AllowedBiomes    []Biome `json:"allowedBiomes"`
	// PaintedInfluence drives both procgen.PaintedInfluence and
	// RegionContinuity. 0 leaves a hard edge.
	PaintedInfluence float64 `json:"paintedInfluence"`

	// RiverAmount 0 draws no rivers.
	RiverAmount float64 `json:"riverAmount"`
	Temperature float64 `json:"temperature"`
	// The grid of the first generation: map-wide trends stay laid out over
	// it, so expanding leaves the old cells unchanged.
	FrameWidth  int `json:"frameWidth,omitempty"`
	FrameHeight int `json:"frameHeight,omitempty"`
	// NoiseOrigin: where the cell (0, 0) lies in the noise and the frame.
	// Growing left or up renumbers the cells from the new corner and moves
	// the origin back by as much, so every old cell samples the same place.
	NoiseOriginQ int `json:"noiseOriginQ,omitempty"`
	NoiseOriginR int `json:"noiseOriginR,omitempty"`
}

func (p GenerationParams) NoiseOrigin() AxialCoord {
	return AxialCoord{Q: p.NoiseOriginQ, R: p.NoiseOriginR}
}

// Project is a map in a given state, as saved and reopened.
type Project struct {
	Width       int
	Height      int
	Orientation Orientation
	Seed        int64
	Params      GenerationParams
	Grid        *Grid
	// Opaque JSON, so hexmap need not import procgen.
	Rivers json.RawMessage `json:"rivers,omitempty"`
}

// Expand adds columns and rows on each side, creating only missing cells:
// hidden cells left by a shrink come back intact. The rectangle is laid out
// in the noise's (col, row), where the corner sits at the origin: growing
// left or up by an odd count changes which line of hexagons is shifted, and
// only that layout keeps it.
func (p *Project) Expand(left, top, right, bottom int) {
	origin := p.Params.NoiseOrigin()
	col0, row0 := axialToOffset(p.Orientation, origin)
	col0, row0 = col0-left, row0-top
	newOrigin := offsetToAxial(p.Orientation, col0, row0)
	p.Grid.Translate(AxialCoord{Q: origin.Q - newOrigin.Q, R: origin.R - newOrigin.R})
	p.Params.NoiseOriginQ, p.Params.NoiseOriginR = newOrigin.Q, newOrigin.R

	p.Width += left + right
	p.Height += top + bottom
	coords := make([]AxialCoord, 0, p.Width*p.Height)
	for col := col0; col < col0+p.Width; col++ {
		for row := row0; row < row0+p.Height; row++ {
			c := offsetToAxial(p.Orientation, col, row)
			coords = append(coords, AxialCoord{Q: c.Q - newOrigin.Q, R: c.R - newOrigin.R})
		}
	}
	p.Grid.Expand(coords)
}

type cellJSON struct {
	Q           int        `json:"q"`
	R           int        `json:"r"`
	Biome       Biome      `json:"biome"`
	Elevation   float64    `json:"elevation"`
	Temperature float64    `json:"temperature"`
	Humidity    float64    `json:"humidity"`
	RegionID    *int       `json:"regionId,omitempty"`
	Origin      CellOrigin `json:"origin"`
	Preserved   bool       `json:"preserved"`
}

func toCellJSON(c *Cell) cellJSON {
	return cellJSON{
		Q:           c.Coord.Q,
		R:           c.Coord.R,
		Biome:       c.Biome,
		Elevation:   c.Elevation,
		Temperature: c.Temperature,
		Humidity:    c.Humidity,
		RegionID:    c.RegionID,
		Origin:      c.Origin,
		Preserved:   c.Preserved,
	}
}

func (c cellJSON) cell() *Cell {
	return &Cell{
		Coord:       AxialCoord{Q: c.Q, R: c.R},
		Biome:       c.Biome,
		Elevation:   c.Elevation,
		Temperature: c.Temperature,
		Humidity:    c.Humidity,
		RegionID:    c.RegionID,
		Origin:      c.Origin,
		Preserved:   c.Preserved,
	}
}

// Sorted by coordinate: the grid iterates a map, and the client keeps the
// order it receives (saved files, exports).
func cellsJSON(cells []*Cell) []cellJSON {
	out := make([]cellJSON, len(cells))
	for i, c := range cells {
		out[i] = toCellJSON(c)
	}
	slices.SortFunc(out, func(a, b cellJSON) int { return cmp.Or(cmp.Compare(a.Q, b.Q), cmp.Compare(a.R, b.R)) })
	return out
}

// CellsJSON encodes cells as MarshalJSON does, for a scoped response.
func CellsJSON(cells []*Cell) json.RawMessage {
	b, err := json.Marshal(cellsJSON(cells))
	if err != nil {
		// Plain fields: cannot fail.
		panic(err)
	}
	return b
}

type projectJSON struct {
	Width       int              `json:"width"`
	Height      int              `json:"height"`
	Orientation Orientation      `json:"orientation"`
	Seed        int64            `json:"seed"`
	Params      GenerationParams `json:"params"`
	Cells       []cellJSON       `json:"cells"`
	Rivers      json.RawMessage  `json:"rivers,omitempty"`
}

func (p *Project) MarshalJSON() ([]byte, error) {
	return json.Marshal(projectJSON{
		Width:       p.Width,
		Height:      p.Height,
		Orientation: p.Orientation,
		Seed:        p.Seed,
		Params:      p.Params,
		Cells:       cellsJSON(p.Grid.All()),
		Rivers:      p.Rivers,
	})
}

func (p *Project) UnmarshalJSON(data []byte) error {
	var in projectJSON
	if err := json.Unmarshal(data, &in); err != nil {
		return err
	}

	p.Width = in.Width
	p.Height = in.Height
	p.Orientation = in.Orientation
	p.Seed = in.Seed
	p.Params = in.Params
	p.Rivers = in.Rivers
	p.Grid = NewGrid(in.Orientation)

	for _, c := range in.Cells {
		p.Grid.Set(c.cell())
	}
	return nil
}
