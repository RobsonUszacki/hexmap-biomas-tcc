// Every visual random choice derives its own seed from the world seed plus
// a tag, never Math.random() or one shared generator: reopening a project
// must not reshuffle its forests and mountains.

/** xmur3: different tags give different layers different sequences. */
export function hashSeed(...parts: (string | number)[]): number {
  const str = parts.join("|");
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^= h >>> 16) >>> 0;
}

/** A fast integer hash, for draws made per grid cell or per point. */
export function mix(h: number): number {
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Draws fixed by a position, to the hundredth. */
export function randomAt(seed: number, x: number, y: number): () => number {
  return mulberry32(mix(seed ^ Math.imul(Math.round(x * 100), 0x27d4eb2d) ^ Math.imul(Math.round(y * 100), 0x165667b1)));
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function seededRandom(...parts: (string | number)[]): () => number {
  return mulberry32(hashSeed(...parts));
}
