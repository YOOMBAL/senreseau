/* ============================================================================
 * Filtre de Bloom compact pour déduplication hors-ligne inter-équipes
 * Dimensionné pour les ~2 300 000 numéros de compteur RGCS (~2,7 Mo à p = 1%)
 * ========================================================================== */

function fmix32(h: number): number {
  let x = h >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x85ebca6b) >>> 0;
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35) >>> 0;
  x ^= x >>> 16;
  return x >>> 0;
}

function hash32(str: string, seed: number): number {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return fmix32(h);
}

export interface SerializedBloomFilter {
  bitCount: number;
  hashCount: number;
  itemCount: number;
  bytesBase64: string;
}

export class SerialBloomFilter {
  readonly bitCount: number;
  readonly hashCount: number;
  readonly bytes: Uint8Array;
  itemCount: number;

  constructor(bitCount: number, hashCount: number, bytes?: Uint8Array, itemCount = 0) {
    this.bitCount = Math.max(64, bitCount);
    this.hashCount = Math.max(1, hashCount);
    this.bytes = bytes || new Uint8Array(Math.ceil(this.bitCount / 8));
    this.itemCount = itemCount;
  }

  static createOptimal(expectedItems: number, falsePositiveRate = 0.01): SerialBloomFilter {
    const n = Math.max(1, expectedItems);
    const p = Math.min(0.5, Math.max(1e-6, falsePositiveRate));
    const m = Math.ceil((-n * Math.log(p)) / (Math.LN2 * Math.LN2));
    const k = Math.max(1, Math.round((m / n) * Math.LN2));
    return new SerialBloomFilter(m, k);
  }

  private positions(value: string): [number, number] {
    const norm = value.trim().toUpperCase();
    const h1 = hash32(norm, 0x811c9dc5) >>> 0;
    const h2 = (hash32(norm, 0x9e3779b9) | 1) >>> 0;
    return [h1, h2];
  }

  add(value: string): void {
    const [h1, h2] = this.positions(value);
    for (let i = 0; i < this.hashCount; i += 1) {
      const bit = ((h1 + Math.imul(i, h2)) >>> 0) % this.bitCount;
      this.bytes[bit >>> 3] |= 1 << (bit & 7);
    }
    this.itemCount += 1;
  }

  mightContain(value: string): boolean {
    const [h1, h2] = this.positions(value);
    for (let i = 0; i < this.hashCount; i += 1) {
      const bit = ((h1 + Math.imul(i, h2)) >>> 0) % this.bitCount;
      if ((this.bytes[bit >>> 3] & (1 << (bit & 7))) === 0) return false;
    }
    return true;
  }

  serialize(): SerializedBloomFilter {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < this.bytes.length; i += chunk) {
      bin += String.fromCharCode(...this.bytes.subarray(i, i + chunk));
    }
    const bytesBase64 = typeof btoa === 'function' ? btoa(bin) : Buffer.from(this.bytes).toString('base64');
    return {
      bitCount: this.bitCount,
      hashCount: this.hashCount,
      itemCount: this.itemCount,
      bytesBase64,
    };
  }

  static deserialize(data: SerializedBloomFilter): SerialBloomFilter {
    let bytes: Uint8Array;
    if (typeof atob === 'function') {
      const bin = atob(data.bytesBase64);
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    } else {
      bytes = new Uint8Array(Buffer.from(data.bytesBase64, 'base64'));
    }
    return new SerialBloomFilter(data.bitCount, data.hashCount, bytes, data.itemCount);
  }
}
