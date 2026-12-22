export interface NmeaFix {
  sentenceType: 'GGA' | 'RMC' | 'GSA';
  talker: string; // GP, GN, GL, GA, BD
  validChecksum: boolean;
  lat?: number;
  lon?: number;
  altitudeM?: number;
  hdop?: number;
  pdop?: number;
  vdop?: number;
  satellites?: number;
  fixQuality?: number; // 0=invalid, 1=GPS, 2=DGPS, 4=RTK fixed, 5=RTK float
  estimatedPrecisionM?: number;
  dualBandLikely?: boolean;
  utcTime?: string;
}

export function computeNmeaChecksum(body: string): string {
  let xor = 0;
  for (let i = 0; i < body.length; i += 1) {
    xor ^= body.charCodeAt(i);
  }
  return xor.toString(16).toUpperCase().padStart(2, '0');
}

export function verifyNmeaChecksum(sentence: string): { valid: boolean; body: string } {
  const trimmed = sentence.trim();
  if (!trimmed.startsWith('$')) return { valid: false, body: '' };
  const starIdx = trimmed.indexOf('*');
  if (starIdx === -1) return { valid: false, body: trimmed.slice(1) };
  const body = trimmed.slice(1, starIdx);
  const expected = trimmed.slice(starIdx + 1, starIdx + 3).toUpperCase();
  return { valid: computeNmeaChecksum(body) === expected, body };
}

function parseNmeaCoord(raw: string, hemi: string): number | undefined {
  if (!raw || !hemi) return undefined;
  const val = Number(raw);
  if (!Number.isFinite(val)) return undefined;
  const deg = Math.floor(val / 100);
  const min = val - deg * 100;
  let dec = deg + min / 60;
  if (hemi === 'S' || hemi === 'W') dec = -dec;
  return Number(dec.toFixed(7));
}

export function parseNmeaSentence(sentence: string): NmeaFix | null {
  const { valid, body } = verifyNmeaChecksum(sentence);
  if (!body || body.length < 5) return null;
  const parts = body.split(',');
  const header = parts[0].toUpperCase();
  const talker = header.slice(0, 2);
  const type = header.slice(2);

  if (type === 'GGA') {
    const lat = parseNmeaCoord(parts[2], parts[3]);
    const lon = parseNmeaCoord(parts[4], parts[5]);
    const fixQuality = parts[6] ? Number(parts[6]) : 0;
    const satellites = parts[7] ? Number(parts[7]) : 0;
    const hdop = parts[8] ? Number(parts[8]) : undefined;
    const altitudeM = parts[9] ? Number(parts[9]) : undefined;
    // Estimation conservatrice : UERE ~2.5 m (multi-constellation GN) ou 4.5 m (GP seul), 0.05 m RTK
    const uere = fixQuality === 4 ? 0.05 : fixQuality === 5 ? 0.4 : fixQuality === 2 ? 1.2 : talker === 'GN' ? 2.2 : 4.2;
    const estimatedPrecisionM = hdop !== undefined ? Number(Math.max(0.05, hdop * uere).toFixed(2)) : undefined;
    return {
      sentenceType: 'GGA',
      talker,
      validChecksum: valid,
      utcTime: parts[1] || undefined,
      lat,
      lon,
      fixQuality,
      satellites,
      hdop,
      altitudeM,
      estimatedPrecisionM,
      dualBandLikely: talker === 'GN' && satellites >= 10 && (hdop ?? 99) <= 1.2,
    };
  }

  if (type === 'RMC') {
    const status = parts[2];
    if (status !== 'A') {
      return { sentenceType: 'RMC', talker, validChecksum: valid, fixQuality: 0 };
    }
    return {
      sentenceType: 'RMC',
      talker,
      validChecksum: valid,
      utcTime: parts[1] || undefined,
      lat: parseNmeaCoord(parts[3], parts[4]),
      lon: parseNmeaCoord(parts[5], parts[6]),
      fixQuality: 1,
    };
  }

  if (type === 'GSA') {
    const pdop = parts[15] ? Number(parts[15]) : undefined;
    const hdop = parts[16] ? Number(parts[16]) : undefined;
    const vdop = parts[17] ? Number(parts[17]) : undefined;
    return {
      sentenceType: 'GSA',
      talker,
      validChecksum: valid,
      pdop,
      hdop,
      vdop,
    };
  }

  return null;
}

// Formate une trame $GNGGA valide (avec checksum) pour les tests & diagnostics
export function formatGnggaSentence(lat: number, lon: number, hdop = 0.85, sats = 16, altM = 24.5): string {
  const toDm = (v: number, padDeg: number) => {
    const abs = Math.abs(v);
    const d = Math.floor(abs);
    const m = (abs - d) * 60;
    return `${String(d).padStart(padDeg, '0')}${m.toFixed(4).padStart(7, '0')}`;
  };
  const body = `GNGGA,120000.00,${toDm(lat, 2)},${lat >= 0 ? 'N' : 'S'},${toDm(lon, 3)},${lon >= 0 ? 'E' : 'W'},1,${String(sats).padStart(2, '0')},${hdop.toFixed(2)},${altM.toFixed(1)},M,0.0,M,,`;
  return `$${body}*${computeNmeaChecksum(body)}`;
}
