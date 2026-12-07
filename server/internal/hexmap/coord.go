// Package hexmap is the persistent hexagonal grid. It knows nothing about
// how the map is generated.
package hexmap

import "cmp"

type AxialCoord struct {
	Q int
	R int
}

// Clockwise from east.
var axialDirections = [6]AxialCoord{
	{Q: 1, R: 0},
	{Q: 1, R: -1},
	{Q: 0, R: -1},
	{Q: -1, R: 0},
	{Q: -1, R: 1},
	{Q: 0, R: 1},
}

func (c AxialCoord) Neighbors() [6]AxialCoord {
	var result [6]AxialCoord
	for i, d := range axialDirections {
		result[i] = AxialCoord{Q: c.Q + d.Q, R: c.R + d.R}
	}
	return result
}

func (c AxialCoord) Add(other AxialCoord) AxialCoord {
	return AxialCoord{Q: c.Q + other.Q, R: c.R + other.R}
}

// Less orders by Q, then R: the fixed order for anything that must not
// depend on a map's iteration order.
func (c AxialCoord) Less(other AxialCoord) bool {
	if c.Q != other.Q {
		return c.Q < other.Q
	}
	return c.R < other.R
}

// Compare is Less for slices.SortFunc.
func (c AxialCoord) Compare(other AxialCoord) int {
	return cmp.Or(cmp.Compare(c.Q, other.Q), cmp.Compare(c.R, other.R))
}

const sqrt3 = 1.7320508075688772

// ToCartesian is the noise's sampling space (redblobgames.com pointy-top,
// unit size): Q and R are 60 degrees apart, so sampling in (Q, R) would
// shear the noise.
func (c AxialCoord) ToCartesian() (x, y float64) {
	q, r := float64(c.Q), float64(c.R)
	return sqrt3*q + sqrt3/2*r, 1.5 * r
}

func (c AxialCoord) Distance(other AxialCoord) int {
	dq := other.Q - c.Q
	dr := other.R - c.R
	ds := -dq - dr
	return max(absInt(dq), absInt(dr), absInt(ds))
}

func absInt(v int) int {
	if v < 0 {
		return -v
	}
	return v
}
