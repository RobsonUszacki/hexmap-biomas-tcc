package main

import "testing"

// A name missing from the tables came back with a nil setter and crashed
// -search and -refine.
func TestRegionalParamsAreSettable(t *testing.T) {
	defer func() {
		if r := recover(); r != nil {
			t.Fatalf("regionalParams panicked: %v", r)
		}
	}()
	for _, sp := range regionalParams() {
		if sp.name == "" || sp.set == nil {
			t.Errorf("parameter %q has no setter", sp.name)
		}
	}
}
