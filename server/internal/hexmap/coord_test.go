package hexmap

import "testing"

func TestNeighborsReturnsSixDistinctAdjacentCoords(t *testing.T) {
	c := AxialCoord{Q: 2, R: -3}
	neighbors := c.Neighbors()

	if len(neighbors) != 6 {
		t.Fatalf("expected 6 neighbors, got %d", len(neighbors))
	}

	seen := make(map[AxialCoord]bool, 6)
	for _, n := range neighbors {
		if n == c {
			t.Fatalf("neighbor %v equals the center cell", n)
		}
		if seen[n] {
			t.Fatalf("duplicate neighbor %v", n)
		}
		seen[n] = true
		if c.Distance(n) != 1 {
			t.Errorf("neighbor %v has distance %d from center, want 1", n, c.Distance(n))
		}
	}
}

func TestNeighborsAreSymmetric(t *testing.T) {
	c := AxialCoord{Q: 0, R: 0}
	for _, n := range c.Neighbors() {
		found := false
		for _, back := range n.Neighbors() {
			if back == c {
				found = true
				break
			}
		}
		if !found {
			t.Errorf("neighbor %v does not list %v back as its own neighbor", n, c)
		}
	}
}

func TestDistanceToSelfIsZero(t *testing.T) {
	c := AxialCoord{Q: 5, R: -2}
	if d := c.Distance(c); d != 0 {
		t.Errorf("distance to self = %d, want 0", d)
	}
}
