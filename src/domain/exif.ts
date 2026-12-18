/* ============================================================================
 * Ré-injection & lecture EXIF APP1 (TIFF Big-Endian "MM") pour JPEG
 * - 100 % pur TypeScript, zéro dépendance native
 * - Préserve GPS (lat/lon DMS + altitude + DOP), DateTimeOriginal, Software
 *   et ImageDescription après compression/filigrane <canvas>
 * ========================================================================== */

export interface ExifMetadataInput {
  lat: number;
  lon: number;
  altitudeM?: number | null;
  hdop?: number | null;
  capturedAtIso?: string;
  description?: string;
  software?: string;
}

export interface ParsedExifSummary {
  hasExif: boolean;
  software?: string;
  description?: string;
  dateTimeOriginal?: string;
  lat?: number;
  lon?: number;
  altitudeM?: number;
}

function toAsciiBytes(str: string): Uint8Array {
  const clean = String(str || '').replace(/[^\x20-\x7E]/g, ' ');
  const out = new Uint8Array(clean.length + 1);
  for (let i = 0; i < clean.length; i += 1) out[i] = clean.charCodeAt(i);
  out[clean.length] = 0;
  return out;
}

function formatExifDate(iso?: string): string {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return '2026:01:01 00:00:00';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}:${pad(d.getUTCMonth() + 1)}:${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

function decimalToDmsRationals(value: number): [number, number][] {
  const abs = Math.abs(value);
  const deg = Math.floor(abs);
  const minFloat = (abs - deg) * 60;
  const min = Math.floor(minFloat);
  const secFloat = (minFloat - min) * 60;
  const secNum = Math.round(secFloat * 10000);
  return [
    [deg, 1],
    [min, 1],
    [secNum, 10000],
  ];
}

interface IfdEntry {
  tag: number;
  type: number; // 1=BYTE, 2=ASCII, 4=LONG, 5=RATIONAL
  count: number;
  data: Uint8Array;
}

function encodeLongBE(v: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, v >>> 0, false);
  return b;
}

function encodeRationalsBE(pairs: [number, number][]): Uint8Array {
  const b = new Uint8Array(pairs.length * 8);
  const dv = new DataView(b.buffer);
  pairs.forEach(([num, den], i) => {
    dv.setUint32(i * 8, Math.max(0, Math.round(num)) >>> 0, false);
    dv.setUint32(i * 8 + 4, Math.max(1, Math.round(den)) >>> 0, false);
  });
  return b;
}

function buildIfdSize(entries: IfdEntry[]): { headerSize: number; extraSize: number; total: number } {
  const headerSize = 2 + entries.length * 12 + 4;
  let extraSize = 0;
  for (const e of entries) {
    if (e.data.length > 4) extraSize += e.data.length + (e.data.length % 2);
  }
  return { headerSize, extraSize, total: headerSize + extraSize };
}

function writeIfd(buf: Uint8Array, dv: DataView, baseOffset: number, entries: IfdEntry[]): void {
  const sorted = [...entries].sort((a, b) => a.tag - b.tag);
  dv.setUint16(baseOffset, sorted.length, false);
  let pos = baseOffset + 2;
  let extraPos = baseOffset + 2 + sorted.length * 12 + 4;
  for (const e of sorted) {
    dv.setUint16(pos, e.tag, false);
    dv.setUint16(pos + 2, e.type, false);
    dv.setUint32(pos + 4, e.count, false);
    if (e.data.length <= 4) {
      buf.set(e.data, pos + 8);
    } else {
      dv.setUint32(pos + 8, extraPos, false);
      buf.set(e.data, extraPos);
      extraPos += e.data.length + (e.data.length % 2);
    }
    pos += 12;
  }
  dv.setUint32(pos, 0, false); // next IFD offset = 0
}

export function buildExifApp1Segment(meta: ExifMetadataInput): Uint8Array {
  const dtStr = toAsciiBytes(formatExifDate(meta.capturedAtIso));
  const softStr = toAsciiBytes(meta.software || 'RGCS Field Collector v2.1');
  const descStr = toAsciiBytes(meta.description || 'Senelec RGCS Lot 2');

  const exifEntries: IfdEntry[] = [
    { tag: 0x9003, type: 2, count: dtStr.length, data: dtStr }, // DateTimeOriginal
    { tag: 0x9004, type: 2, count: dtStr.length, data: dtStr }, // CreateDate
  ];

  const latRef = toAsciiBytes(meta.lat >= 0 ? 'N' : 'S');
  const lonRef = toAsciiBytes(meta.lon >= 0 ? 'E' : 'W');
  const latData = encodeRationalsBE(decimalToDmsRationals(meta.lat));
  const lonData = encodeRationalsBE(decimalToDmsRationals(meta.lon));
  const gpsEntries: IfdEntry[] = [
    { tag: 0x0000, type: 1, count: 4, data: new Uint8Array([2, 3, 0, 0]) }, // GPSVersionID 2.3.0.0
    { tag: 0x0001, type: 2, count: latRef.length, data: latRef },
    { tag: 0x0002, type: 5, count: 3, data: latData },
    { tag: 0x0003, type: 2, count: lonRef.length, data: lonRef },
    { tag: 0x0004, type: 5, count: 3, data: lonData },
  ];
  if (typeof meta.altitudeM === 'number' && Number.isFinite(meta.altitudeM)) {
    gpsEntries.push({ tag: 0x0005, type: 1, count: 1, data: new Uint8Array([meta.altitudeM < 0 ? 1 : 0]) });
    gpsEntries.push({ tag: 0x0006, type: 5, count: 1, data: encodeRationalsBE([[Math.round(Math.abs(meta.altitudeM) * 100), 100]]) });
  }
  if (typeof meta.hdop === 'number' && Number.isFinite(meta.hdop) && meta.hdop > 0) {
    gpsEntries.push({ tag: 0x000b, type: 5, count: 1, data: encodeRationalsBE([[Math.round(meta.hdop * 100), 100]]) });
  }

  // Placeholders for ExifIFD (0x8769) and GPSIFD (0x8825) offsets
  const ifd0Entries: IfdEntry[] = [
    { tag: 0x010e, type: 2, count: descStr.length, data: descStr }, // ImageDescription
    { tag: 0x0131, type: 2, count: softStr.length, data: softStr }, // Software
    { tag: 0x0132, type: 2, count: dtStr.length, data: dtStr }, // DateTime
    { tag: 0x8769, type: 4, count: 1, data: encodeLongBE(0) },
    { tag: 0x8825, type: 4, count: 1, data: encodeLongBE(0) },
  ];

  const tiffHeaderSize = 8;
  const ifd0Size = buildIfdSize(ifd0Entries).total;
  const exifOffset = tiffHeaderSize + ifd0Size;
  const exifSize = buildIfdSize(exifEntries).total;
  const gpsOffset = exifOffset + exifSize;
  const gpsSize = buildIfdSize(gpsEntries).total;
  const tiffTotal = gpsOffset + gpsSize;

  ifd0Entries.find((e) => e.tag === 0x8769)!.data = encodeLongBE(exifOffset);
  ifd0Entries.find((e) => e.tag === 0x8825)!.data = encodeLongBE(gpsOffset);

  const tiff = new Uint8Array(tiffTotal);
  const tdv = new DataView(tiff.buffer);
  tiff[0] = 0x4d; // 'M'
  tiff[1] = 0x4d; // 'M' (Big-Endian)
  tdv.setUint16(2, 0x002a, false);
  tdv.setUint32(4, tiffHeaderSize, false);
  writeIfd(tiff, tdv, tiffHeaderSize, ifd0Entries);
  writeIfd(tiff, tdv, exifOffset, exifEntries);
  writeIfd(tiff, tdv, gpsOffset, gpsEntries);

  // APP1 marker: FF E1 + 2-byte length (includes length field + "Exif\0\0" + tiff)
  const exifHeader = new Uint8Array([0x45, 0x78, 0x69, 0x66, 0x00, 0x00]);
  const segLen = 2 + exifHeader.length + tiff.length;
  const seg = new Uint8Array(2 + segLen);
  seg[0] = 0xff;
  seg[1] = 0xe1;
  seg[2] = (segLen >> 8) & 0xff;
  seg[3] = segLen & 0xff;
  seg.set(exifHeader, 4);
  seg.set(tiff, 10);
  return seg;
}

/** Injecte un segment EXIF APP1 dans un JPEG valide (remplace tout EXIF existant). */
export function injectExifIntoJpegBytes(jpeg: Uint8Array, meta: ExifMetadataInput): Uint8Array {
  if (jpeg.length < 4 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) {
    return jpeg; // Non-JPEG (ex. SVG/PNG) : inchangé
  }
  const app1 = buildExifApp1Segment(meta);
  const chunks: Uint8Array[] = [jpeg.subarray(0, 2), app1];
  let offset = 2;
  while (offset + 4 <= jpeg.length && jpeg[offset] === 0xff) {
    const marker = jpeg[offset + 1];
    if (marker === 0xda || marker === 0xd9) {
      chunks.push(jpeg.subarray(offset));
      offset = jpeg.length;
      break;
    }
    const len = (jpeg[offset + 2] << 8) | jpeg[offset + 3];
    if (len < 2 || offset + 2 + len > jpeg.length) {
      chunks.push(jpeg.subarray(offset));
      offset = jpeg.length;
      break;
    }
    const isExistingExif =
      marker === 0xe1 &&
      len >= 8 &&
      jpeg[offset + 4] === 0x45 &&
      jpeg[offset + 5] === 0x78 &&
      jpeg[offset + 6] === 0x69 &&
      jpeg[offset + 7] === 0x66;
    if (!isExistingExif) {
      chunks.push(jpeg.subarray(offset, offset + 2 + len));
    }
    offset += 2 + len;
  }
  if (offset < jpeg.length) chunks.push(jpeg.subarray(offset));

  const total = chunks.reduce((acc, c) => acc + c.length, 0);
  const out = new Uint8Array(total);
  let p = 0;
  for (const c of chunks) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}

/** Lecteur léger d'EXIF APP1 (utile pour vérification/tests et affichage). */
export function readJpegExifSummary(jpeg: Uint8Array): ParsedExifSummary {
  if (jpeg.length < 16 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return { hasExif: false };
  let offset = 2;
  while (offset + 4 <= jpeg.length && jpeg[offset] === 0xff) {
    const marker = jpeg[offset + 1];
    if (marker === 0xda || marker === 0xd9) break;
    const len = (jpeg[offset + 2] << 8) | jpeg[offset + 3];
    if (len < 2 || offset + 2 + len > jpeg.length) break;
    if (
      marker === 0xe1 &&
      len >= 16 &&
      jpeg[offset + 4] === 0x45 &&
      jpeg[offset + 5] === 0x78 &&
      jpeg[offset + 6] === 0x69 &&
      jpeg[offset + 7] === 0x66
    ) {
      const tiffStart = offset + 10;
      const tiff = jpeg.subarray(tiffStart, offset + 2 + len);
      const dv = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
      const le = tiff[0] === 0x49 && tiff[1] === 0x49;
      const readAscii = (valOff: number, count: number) => {
        const slice = tiff.subarray(valOff, valOff + Math.max(0, count - 1));
        return String.fromCharCode(...slice);
      };
      const readRat = (valOff: number) => {
        const n = dv.getUint32(valOff, le);
        const d = dv.getUint32(valOff + 4, le) || 1;
        return n / d;
      };
      const parseIfd = (ifdOff: number) => {
        const map = new Map<number, { type: number; count: number; valField: number }>();
        if (ifdOff + 2 > tiff.length) return map;
        const count = dv.getUint16(ifdOff, le);
        for (let i = 0; i < count; i += 1) {
          const eOff = ifdOff + 2 + i * 12;
          if (eOff + 12 > tiff.length) break;
          map.set(dv.getUint16(eOff, le), {
            type: dv.getUint16(eOff + 2, le),
            count: dv.getUint32(eOff + 4, le),
            valField: eOff + 8,
          });
        }
        return map;
      };

      const ifd0 = parseIfd(dv.getUint32(4, le));
      const summary: ParsedExifSummary = { hasExif: true };
      const getStr = (m: Map<number, { count: number; valField: number }>, tag: number) => {
        const e = m.get(tag);
        if (!e) return undefined;
        const pos = e.count <= 4 ? e.valField : dv.getUint32(e.valField, le);
        return readAscii(pos, e.count);
      };
      summary.description = getStr(ifd0, 0x010e);
      summary.software = getStr(ifd0, 0x0131);
      const exifPtr = ifd0.get(0x8769);
      if (exifPtr) {
        const exifIfd = parseIfd(dv.getUint32(exifPtr.valField, le));
        summary.dateTimeOriginal = getStr(exifIfd, 0x9003);
      }
      const gpsPtr = ifd0.get(0x8825);
      if (gpsPtr) {
        const gpsIfd = parseIfd(dv.getUint32(gpsPtr.valField, le));
        const latRef = getStr(gpsIfd, 0x0001) || 'N';
        const lonRef = getStr(gpsIfd, 0x0003) || 'E';
        const latE = gpsIfd.get(0x0002);
        const lonE = gpsIfd.get(0x0004);
        if (latE) {
          const o = dv.getUint32(latE.valField, le);
          const v = readRat(o) + readRat(o + 8) / 60 + readRat(o + 16) / 3600;
          summary.lat = latRef === 'S' ? -v : v;
        }
        if (lonE) {
          const o = dv.getUint32(lonE.valField, le);
          const v = readRat(o) + readRat(o + 8) / 60 + readRat(o + 16) / 3600;
          summary.lon = lonRef === 'W' ? -v : v;
        }
        const altRefE = gpsIfd.get(0x0005);
        const altE = gpsIfd.get(0x0006);
        if (altE) {
          const o = dv.getUint32(altE.valField, le);
          const v = readRat(o);
          const neg = altRefE ? tiff[altRefE.valField] === 1 : false;
          summary.altitudeM = neg ? -v : v;
        }
      }
      return summary;
    }
    offset += 2 + len;
  }
  return { hasExif: false };
}
