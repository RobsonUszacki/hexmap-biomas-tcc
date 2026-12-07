package noise

// DeterministicRand is a splitmix64-style generator fully determined by
// seed.
func DeterministicRand(seed int64) func(bound int) int {
	state := uint64(seed)
	return func(bound int) int {
		state += 0x9E3779B97F4A7C15
		z := state
		z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9
		z = (z ^ (z >> 27)) * 0x94D049BB133111EB
		z ^= z >> 31
		return int(z % uint64(bound))
	}
}
