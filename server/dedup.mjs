// Filtre de Bloom côté serveur (algorithme FNV-1a + fmix32 identique à src/domain/bloomFilter.ts)
// Plafond mémoire mobile optionnel (16 Mo = 128M bits par défaut) pour garantir la stabilité
// au-delà de 13M+ compteurs sans faux négatif (la vérification exacte reste sur /api/dedup/check).
const MAX_BLOOM_BITS = 128 * 1024 * 1024; // 16 Mo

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

function allocateBloom(expectedCount, falsePositiveRate = 0.01) {
  const n = Math.max(100, expectedCount);
  const p = Math.min(0.5, Math.max(1e-6, falsePositiveRate));
  const idealBits = Math.ceil((-n * Math.log(p)) / (Math.LN2 * Math.LN2));
  const capped = idealBits > MAX_BLOOM_BITS;
  const bitCount = capped ? MAX_BLOOM_BITS : idealBits;
  const hashCount = Math.max(1, Math.min(20, Math.round((bitCount / n) * Math.LN2)));
  return { bitCount, hashCount, capped, bytes: new Uint8Array(Math.ceil(bitCount / 8)) };
}

function insertSerial(bytes, bitCount, hashCount, raw) {
  if (!raw) return false;
  const norm = String(raw).trim().toUpperCase();
  const h1 = hash32(norm, 0x811c9dc5) >>> 0;
  const h2 = (hash32(norm, 0x9e3779b9) | 1) >>> 0;
  for (let i = 0; i < hashCount; i += 1) {
    const bit = ((h1 + Math.imul(i, h2)) >>> 0) % bitCount;
    bytes[bit >>> 3] |= 1 << (bit & 7);
  }
  return true;
}

export function buildSerializedBloomFilter(serials, falsePositiveRate = 0.01, expectedCount = null) {
  const hint = typeof expectedCount === 'number' && expectedCount >= 0
    ? expectedCount
    : (Array.isArray(serials) ? serials.length : 100);
  const { bitCount, hashCount, capped, bytes } = allocateBloom(hint, falsePositiveRate);
  let itemCount = 0;
  for (const raw of serials) {
    if (insertSerial(bytes, bitCount, hashCount, raw)) itemCount += 1;
  }
  return {
    bitCount,
    hashCount,
    itemCount,
    capped,
    bytesBase64: Buffer.from(bytes).toString('base64'),
  };
}

// Variante streaming asynchrone (O(1) RAM pour PgRgcsDatabase.iterateSerials() sur des dizaines de millions de compteurs)
export async function buildSerializedBloomFilterAsync(serialsIterable, falsePositiveRate = 0.01, expectedCount = 100) {
  const { bitCount, hashCount, capped, bytes } = allocateBloom(expectedCount, falsePositiveRate);
  let itemCount = 0;
  for await (const raw of serialsIterable) {
    if (insertSerial(bytes, bitCount, hashCount, raw)) itemCount += 1;
  }
  return {
    bitCount,
    hashCount,
    itemCount,
    capped,
    bytesBase64: Buffer.from(bytes).toString('base64'),
  };
}
