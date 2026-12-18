// Filtre de Bloom côté serveur (algorithme FNV-1a + fmix32 identique à src/domain/bloomFilter.ts)
function fmix32(h) {
  let x = h >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x85ebca6b) >>> 0;
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35) >>> 0;
  x ^= x >>> 16;
  return x >>> 0;
}

function hash32(str, seed) {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return fmix32(h);
}

export function buildSerializedBloomFilter(serials, falsePositiveRate = 0.01, expectedCount = null) {
  const hint = typeof expectedCount === 'number' && expectedCount >= 0 ? expectedCount : (Array.isArray(serials) ? serials.length : 100);
  const n = Math.max(100, hint);
  const p = Math.min(0.5, Math.max(1e-6, falsePositiveRate));
  const bitCount = Math.ceil((-n * Math.log(p)) / (Math.LN2 * Math.LN2));
  const hashCount = Math.max(1, Math.round((bitCount / n) * Math.LN2));
  const bytes = new Uint8Array(Math.ceil(bitCount / 8));
  let itemCount = 0;

  for (const raw of serials) {
    if (!raw) continue;
    itemCount += 1;
    const norm = String(raw).trim().toUpperCase();
    const h1 = hash32(norm, 0x811c9dc5) >>> 0;
    const h2 = (hash32(norm, 0x9e3779b9) | 1) >>> 0;
    for (let i = 0; i < hashCount; i += 1) {
      const bit = ((h1 + Math.imul(i, h2)) >>> 0) % bitCount;
      bytes[bit >>> 3] |= 1 << (bit & 7);
    }
  }
  return {
    bitCount,
    hashCount,
    itemCount,
    bytesBase64: Buffer.from(bytes).toString('base64'),
  };
}
