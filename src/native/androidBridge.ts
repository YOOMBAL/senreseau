import { Capacitor, registerPlugin } from '@capacitor/core';
import { haversineMeters } from '../domain/engineering';
import { parseNmeaSentence, type NmeaFix } from '../domain/nmea';
import type { GnssMetadata } from '../domain/types';

interface NmeaGnssNative {
  startListening(): Promise<{ started: boolean; provider: string }>;
  stopListening(): Promise<{ stopped: boolean }>;
  getMicroSdTilePath(): Promise<{ path: string }>;
  addListener(event: 'nmea', cb: (data: { sentence: string; timestamp: number }) => void): Promise<{ remove: () => void }>;
  addListener(event: 'location', cb: (data: { lat: number; lon: number; accuracyM: number; altitudeM?: number }) => void): Promise<{ remove: () => void }>;
}

interface MdmPolicyNative {
  getManagedConfig(): Promise<{
    apiBaseUrl: string;
    arcgisPortalUrl: string;
    allowExport: boolean;
    remoteWipe: boolean;
    maxRemoteDistanceM: number;
  }>;
  lockDevice(): Promise<{ locked: boolean }>;
  clearAppStorage(): Promise<{ cleared: boolean }>;
}

const NmeaGnss = registerPlugin<NmeaGnssNative>('NmeaGnss');
const MdmPolicy = registerPlugin<MdmPolicyNative>('MdmPolicy');

export interface LiveGpsReading {
  lat: number;
  lon: number;
  precisionM: number;
  altitudeM?: number | null;
  hdop?: number | null;
  satellites?: number | null;
  source: GnssMetadata['source'];
  dualBandL1L5?: boolean;
  timestampIso: string;
  rawNmea?: string;
}

export function isNativeAndroid(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export function getOrCreateDeviceId(): string {
  if (typeof localStorage === 'undefined') return 'TAB-SSR-01';
  let id = localStorage.getItem('rgcs_device_id');
  if (!id) {
    id = `${isNativeAndroid() ? 'AND10' : 'WEB'}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    localStorage.setItem('rgcs_device_id', id);
  }
  return id;
}

// Démarre l'écoute GNSS réelle (plugin Capacitor NMEA L1/L5 sur Android, sinon navigator.geolocation)
export async function watchRealGnss(
  onReading: (r: LiveGpsReading) => void,
  onError?: (msg: string) => void
): Promise<() => void> {
  if (isNativeAndroid()) {
    try {
      let lastNmeaAt = 0;
      const rem1 = await NmeaGnss.addListener('nmea', ({ sentence }) => {
        const fix: NmeaFix | null = parseNmeaSentence(sentence);
        if (fix && fix.validChecksum && fix.lat !== undefined && fix.lon !== undefined && (fix.fixQuality ?? 0) > 0) {
          lastNmeaAt = Date.now();
          onReading({
            lat: fix.lat,
            lon: fix.lon,
            precisionM: fix.estimatedPrecisionM ?? 2.5,
            altitudeM: fix.altitudeM ?? null,
            hdop: fix.hdop ?? null,
            satellites: fix.satellites ?? null,
            source: 'NMEA_INTERNE',
            dualBandL1L5: fix.dualBandLikely,
            timestampIso: new Date().toISOString(),
            rawNmea: sentence,
          });
        }
      });
      // Repli LocationListener si aucune trame NMEA valide n'est reçue depuis > 5 s
      const rem2 = await NmeaGnss.addListener('location', (loc) => {
        if (Date.now() - lastNmeaAt <= 5000) return;
        if (typeof loc.lat === 'number' && typeof loc.lon === 'number') {
          onReading({
            lat: Number(loc.lat.toFixed(7)),
            lon: Number(loc.lon.toFixed(7)),
            precisionM: Number((loc.accuracyM || 5).toFixed(1)),
            altitudeM: loc.altitudeM ?? null,
            source: 'GEOLOCATION',
            timestampIso: new Date().toISOString(),
          });
        }
      });
      await NmeaGnss.startListening();
      return () => {
        rem1.remove();
        rem2.remove();
        NmeaGnss.stopListening().catch(() => {});
      };
    } catch (e) {
      onError?.((e as Error).message);
    }
  }

  if (typeof navigator !== 'undefined' && navigator.geolocation) {
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        onReading({
          lat: Number(pos.coords.latitude.toFixed(7)),
          lon: Number(pos.coords.longitude.toFixed(7)),
          precisionM: Number((pos.coords.accuracy || 5).toFixed(1)),
          altitudeM: pos.coords.altitude ?? null,
          source: 'GEOLOCATION',
          timestampIso: new Date(pos.timestamp).toISOString(),
        });
      },
      (err) => {
        onError?.(`GNSS navigateur indisponible (${err.message}).`);
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }

  onError?.('Aucun capteur GNSS détecté.');
  return () => {};
}

// Calcule les métadonnées GNSS + contrôle anti-saisie à distance (§7.4 p. 18)
export function buildGnssMetadata(params: {
  clickedLat: number;
  clickedLon: number;
  fallbackPrecisionM: number;
  liveGps: LiveGpsReading | null;
}): GnssMetadata {
  if (!params.liveGps) {
    return {
      precisionM: params.fallbackPrecisionM,
      source: 'SIMULE',
      offsetFromGpsM: null,
      timestampIso: new Date().toISOString(),
    };
  }
  const offset = haversineMeters(params.liveGps.lat, params.liveGps.lon, params.clickedLat, params.clickedLon);
  return {
    precisionM: params.liveGps.precisionM,
    hdop: params.liveGps.hdop,
    satellites: params.liveGps.satellites,
    altitudeM: params.liveGps.altitudeM,
    source: params.liveGps.source,
    capturedLat: params.liveGps.lat,
    capturedLon: params.liveGps.lon,
    offsetFromGpsM: Number(offset.toFixed(1)),
    dualBandL1L5: params.liveGps.dualBandL1L5,
    timestampIso: params.liveGps.timestampIso,
  };
}

export async function getMdmManagedConfig() {
  if (!isNativeAndroid()) return null;
  try {
    return await MdmPolicy.getManagedConfig();
  } catch {
    return null;
  }
}

export async function getMicroSdTileDirectory(): Promise<string> {
  if (!isNativeAndroid()) return '/storage/sdcard/Android/data/sn.senelec.rgcs.fieldcollector/files/tiles (Android uniquement)';
  try {
    const r = await NmeaGnss.getMicroSdTilePath();
    return r.path;
  } catch {
    return '';
  }
}

export async function lockNativeDevice(): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    await MdmPolicy.lockDevice();
    return true;
  } catch {
    return false;
  }
}

export async function clearNativeAppStorage(): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    await MdmPolicy.clearAppStorage();
    return true;
  } catch {
    return false;
  }
}
