package hexmap

type Orientation int

const (
	OrientationPointyTop Orientation = iota
	OrientationFlatTop
)

// Selection scopes one generation; it is not saved with the grid.
type Selection map[AxialCoord]bool

func NewSelection(coords ...AxialCoord) Selection {
	sel := make(Selection, len(coords))
	for _, c := range coords {
		sel[c] = true
	}
	return sel
}

func (s Selection) Contains(c AxialCoord) bool {
	return s[c]
}

type Grid struct {
	Orientation Orientation
	cells       map[AxialCoord]*Cell
}

func NewGrid(orientation Orientation) *Grid {
	return &Grid{
		Orientation: orientation,
		cells:       make(map[AxialCoord]*Cell),
	}
}

// NewRectangularGrid converts (col, row) with the odd-r/odd-q offset: raw
// axial ranges would shear into a parallelogram.
func NewRectangularGrid(orientation Orientation, width, height int) *Grid {
	g := NewGrid(orientation)
	for col := 0; col < width; col++ {
		for row := 0; row < height; row++ {
			c := offsetToAxial(orientation, col, row)
			g.cells[c] = &Cell{Coord: c}
		}
	}
	return g
}

func offsetToAxial(orientation Orientation, col, row int) AxialCoord {
	if orientation == OrientationPointyTop {
		q := col - (row-(row&1))/2
		return AxialCoord{Q: q, R: row}
	}
	r := row - (col-(col&1))/2
	return AxialCoord{Q: col, R: r}
}

func axialToOffset(orientation Orientation, c AxialCoord) (col, row int) {
	if orientation == OrientationPointyTop {
		return c.Q + (c.R-(c.R&1))/2, c.R
	}
	return c.Q, c.R + (c.Q-(c.Q&1))/2
}

func (g *Grid) Get(c AxialCoord) (*Cell, bool) {
	cell, ok := g.cells[c]
	return cell, ok
}

func (g *Grid) Set(cell *Cell) {
	g.cells[cell.Coord] = cell
}

func (g *Grid) Len() int {
	return len(g.cells)
}

// All returns the cells in unspecified (map) order.
func (g *Grid) All() []*Cell {
	result := make([]*Cell, 0, len(g.cells))
	for _, cell := range g.cells {
		result = append(result, cell)
	}
	return result
}

func (g *Grid) SelectAll() Selection {
	sel := make(Selection, len(g.cells))
	for c := range g.cells {
		sel[c] = true
	}
	return sel
}

// Available is the cells of sel a generation may change: not preserved.
func (g *Grid) Available(sel Selection) []*Cell {
	result := make([]*Cell, 0, len(sel))
	for coord := range sel {
		cell, ok := g.cells[coord]
		if !ok || cell.Preserved {
			continue
		}
		result = append(result, cell)
	}
	return result
}

// Selected includes preserved cells: their noise is still sampled, so
// unpainting one falls back to what the seed gives there.
func (g *Grid) Selected(sel Selection) []*Cell {
	result := make([]*Cell, 0, len(sel))
	for coord := range sel {
		if cell, ok := g.cells[coord]; ok {
			result = append(result, cell)
		}
	}
	return result
}

func (g *Grid) Neighbors(c AxialCoord) []*Cell {
	result := make([]*Cell, 0, 6)
	for _, n := range c.Neighbors() {
		if cell, ok := g.cells[n]; ok {
			result = append(result, cell)
		}
	}
	return result
}

func (g *Grid) Clone() *Grid {
	clone := NewGrid(g.Orientation)
	for coord, cell := range g.cells {
		copied := *cell
		if cell.RegionID != nil {
			id := *cell.RegionID
			copied.RegionID = &id
		}
		clone.cells[coord] = &copied
	}
	return clone
}

// Translate moves every cell by d. An axial shift keeps every neighbour;
// renumbering by (col, row) would not when the shift is odd.
func (g *Grid) Translate(d AxialCoord) {
	moved := make(map[AxialCoord]*Cell, len(g.cells))
	for _, cell := range g.cells {
		cell.Coord = cell.Coord.Add(d)
		moved[cell.Coord] = cell
	}
	g.cells = moved
}

// Expand creates the missing cells only; existing ones are never touched.
func (g *Grid) Expand(newCoords []AxialCoord) {
	for _, c := range newCoords {
		if _, exists := g.cells[c]; exists {
			continue
		}
		g.cells[c] = &Cell{Coord: c}
	}
}
