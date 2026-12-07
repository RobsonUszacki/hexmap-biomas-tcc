package hexmap

// Biome is a cell's environmental category; BiomeNone is an empty cell.
type Biome int

const (
	BiomeNone Biome = iota
	BiomeWater
	BiomePlain
	BiomeForest
	BiomeSwamp
	BiomeDesert
	BiomeMountain
	BiomeTundra
	BiomeTaiga
	BiomeJungle
	// Not in the classification table: the cold variant of BiomeMountain.
	BiomeSnowPeak
)

// FixedBiomes is every non-empty biome.
var FixedBiomes = []Biome{
	BiomeWater,
	BiomePlain,
	BiomeForest,
	BiomeSwamp,
	BiomeDesert,
	BiomeMountain,
	BiomeTundra,
	BiomeTaiga,
	BiomeJungle,
	BiomeSnowPeak,
}

type CellOrigin int

const (
	OriginNone CellOrigin = iota
	OriginManual
	OriginGenerated
	OriginErased
)

// A cell, once created, always exists: erasing its biome does not remove it.
type Cell struct {
	Coord AxialCoord

	Biome       Biome
	Elevation   float64
	Temperature float64
	Humidity    float64

	RegionID *int

	Origin    CellOrigin
	Preserved bool
}
