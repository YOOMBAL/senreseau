import React, { useEffect, useState } from 'react';
import { DownloadCloud, HardDrive, Lock, Radio, ShieldAlert, Trash2, X } from 'lucide-react';
import { apiClient } from '../api/client';
import { DELEGATIONS } from '../domain/constants';
import { downloadBlob } from '../domain/exports';
import { formatGnggaSentence, parseNmeaSentence, type NmeaFix } from '../domain/nmea';
import type { DelegationCode, OfflineTilePack, UserSession } from '../domain/types';
import { getMicroSdTileDirectory, type LiveGpsReading } from '../native/androidBridge';
import { countCachedTiles, encryptPayloadAesGcm, purgeSyncedPhotoBlobs } from '../storage/normalizedDb';

interface OfflineTilesModalProps {
  open: boolean;
  onClose: () => void;
  session: UserSession | null;
  liveGps: LiveGpsReading | null;
  onInjectTestGps: (reading: LiveGpsReading) => void;
  offlinePacks: OfflineTilePack[];
  onAddPack: (pack: OfflineTilePack) => void;
  syncedPhotoIds: string[];
  onPurged: (count: number) => void;
  onRemoteWipe: () => void;
}

export function OfflineTilesModal({
  open, onClose, session, liveGps, onInjectTestGps, offlinePacks, onAddPack, syncedPhotoIds, onPurged, onRemoteWipe,
}: OfflineTilesModalProps) {
  const [cachedCount, setCachedCount] = useState(0);
  const [sdPath, setSdPath] = useState('');
  const [packDel, setPackDel] = useState<DelegationCode>('Dakar');
  const [nmeaInput, setNmeaInput] = useState(() => formatGnggaSentence(14.6842, -17.4508, 0.85, 16, 24.5));
  const [nmeaFix, setNmeaFix] = useState<NmeaFix | null>(null);
  const [busy, setBusy] = useState('');
  const [cryptoOk, setCryptoOk] = useState('');

  useEffect(() => {
    if (!open) return;
    countCachedTiles().then(setCachedCount);
    getMicroSdTileDirectory().then(setSdPath);
    setNmeaFix(parseNmeaSentence(nmeaInput));
  }, [open, nmeaInput]);

  if (!open) return null;

  const handleDownloadMbTiles = async () => {
    const d = DELEGATIONS.find((x) => x.code === packDel)!;
    const bbox: [number, number, number, number] = [d.center[1] - 0.05, d.center[0] - 0.05, d.center[1] + 0.05, d.center[0] + 0.05];
    const name = `RGCS_${packDel}_Z12_16`;
    setBusy('Génération du pack MBTiles…');
    try {
      let sizeBytes = 4096;
      if (session?.token) {
        const blob = await apiClient.downloadMbTiles(session.token, name, bbox, 12, 16);
        sizeBytes = blob.size;
        downloadBlob(`${name}.mbtiles`, blob);
      }
      onAddPack({
        id: `PK-${Date.now()}`,
        name,
        delegation: packDel,
        bbox,
        minZoom: 12,
        maxZoom: 16,
        tileCount: 256,
        sizeBytes,
        format: 'MBTILES',
        createdAt: new Date().toISOString(),
      });
      setBusy('Pack MBTiles prêt.');
    } catch (e) {
      setBusy(`Erreur : ${(e as Error).message}`);
    }
  };

  const handleTestAes = async () => {
    const box = await encryptPayloadAesGcm('rgcs-cdp-check', 'session-key-demo');
    setCryptoOk(`AES-GCM 256 OK (IV ${box.ivB64.slice(0, 10)}…, chiffré ${box.cipherB64.length} car.)`);
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl overflow-hidden sl-card">
        <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between sl-header">
          <span className="font-extrabold text-sm flex items-center gap-2">
            <DownloadCloud className="w-4 h-4 text-emerald-400" />
            Tuiles hors-ligne (MBTiles/PMTiles), GNSS NMEA & Sécurité MDM
          </span>
          <button type="button" onClick={onClose} className="p-1 rounded hover:bg-slate-800"><X className="w-4 h-4" /></button>
        </div>

        <div className="p-5 space-y-4 max-h-[80vh] overflow-y-auto text-xs">
          {/* Packs tuiles */}
          <div className="rounded-xl border border-slate-200 p-3.5 space-y-2.5">
            <div className="font-extrabold text-slate-800 flex items-center justify-between">
              <span className="flex items-center gap-1.5"><HardDrive className="w-4 h-4 text-blue-600" /> Packs cartographiques hors-ligne</span>
              <span className="text-[11px] font-mono text-slate-500">{cachedCount} tuile(s) en cache</span>
            </div>
            <div className="flex flex-wrap gap-2">
              <select value={packDel} onChange={(e) => setPackDel(e.target.value as DelegationCode)} className="px-2.5 py-1.5 rounded-lg border border-slate-300 font-semibold">
                {DELEGATIONS.map((d) => <option key={d.code} value={d.code}>{d.code} — {d.villes}</option>)}
              </select>
              <button type="button" onClick={handleDownloadMbTiles} className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold">
                Télécharger pack .mbtiles (Z12–16)
              </button>
            </div>
            <div className="text-[10px] font-mono text-slate-500 break-all">Répertoire microSD Android : {sdPath}</div>
            {busy && <div className="text-[11px] font-semibold text-blue-700">{busy}</div>}
            {offlinePacks.length > 0 && (
              <ul className="space-y-1 pt-1">
                {offlinePacks.map((p) => (
                  <li key={p.id} className="flex justify-between bg-slate-50 px-2.5 py-1.5 rounded border border-slate-200">
                    <span className="font-bold">{p.name}</span>
                    <span className="font-mono text-slate-600">{p.format} · {Math.round(p.sizeBytes / 1024)} Ko</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Diagnostic GNSS NMEA-0183 */}
          <div className="rounded-xl border border-slate-200 p-3.5 space-y-2.5">
            <div className="font-extrabold text-slate-800 flex items-center gap-1.5">
              <Radio className="w-4 h-4 text-emerald-600" /> Récepteur GNSS bi-bande L1/L5 — Trames NMEA-0183 (§5 p. 10)
            </div>
            <div className="text-[11px] text-slate-600">
              Source active : <strong>{liveGps ? `${liveGps.source} (± ${liveGps.precisionM} m)` : 'Aucune (mode manuel)'}</strong>
              {liveGps?.satellites ? ` · ${liveGps.satellites} sats · HDOP ${liveGps.hdop}` : ''}
            </div>
            <input
              type="text"
              value={nmeaInput}
              onChange={(e) => setNmeaInput(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono text-[11px]"
            />
            {nmeaFix && (
              <div className={`px-2.5 py-1.5 rounded border font-mono text-[11px] ${nmeaFix.validChecksum ? 'bg-emerald-50 border-emerald-300 text-emerald-900' : 'bg-red-50 border-red-300 text-red-900'}`}>
                {nmeaFix.sentenceType} ({nmeaFix.talker}) · Checksum: {nmeaFix.validChecksum ? 'VALIDE' : 'INVALIDE'}
                {nmeaFix.lat !== undefined && ` · ${nmeaFix.lat.toFixed(6)}, ${nmeaFix.lon?.toFixed(6)} · ±${nmeaFix.estimatedPrecisionM} m · ${nmeaFix.satellites} sats`}
              </div>
            )}
            <button
              type="button"
              onClick={() => {
                if (nmeaFix?.validChecksum && nmeaFix.lat !== undefined && nmeaFix.lon !== undefined) {
                  onInjectTestGps({
                    lat: nmeaFix.lat,
                    lon: nmeaFix.lon,
                    precisionM: nmeaFix.estimatedPrecisionM ?? 1.9,
                    altitudeM: nmeaFix.altitudeM,
                    hdop: nmeaFix.hdop,
                    satellites: nmeaFix.satellites,
                    source: 'NMEA_BLUETOOTH',
                    dualBandL1L5: nmeaFix.dualBandLikely,
                    timestampIso: new Date().toISOString(),
                    rawNmea: nmeaInput,
                  });
                }
              }}
              className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-bold"
            >
              Injecter cette trame NMEA comme fix GPS actif
            </button>
          </div>

          {/* Sécurité CDP / Chiffrement / Purge / MDM */}
          <div className="rounded-xl border border-slate-200 p-3.5 space-y-2.5">
            <div className="font-extrabold text-slate-800 flex items-center gap-1.5">
              <Lock className="w-4 h-4 text-slate-700" /> Stockage chiffré AES-GCM, purge post-synchro & MDM (§6.4 CDP)
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={handleTestAes} className="px-3 py-1.5 rounded-lg border border-slate-300 bg-slate-50 font-bold">
                Tester chiffrement Web Crypto AES-GCM
              </button>
              <button
                type="button"
                onClick={async () => {
                  const n = await purgeSyncedPhotoBlobs(syncedPhotoIds);
                  onPurged(n);
                }}
                className="px-3 py-1.5 rounded-lg bg-amber-600 text-white font-bold flex items-center gap-1"
              >
                <Trash2 className="w-3.5 h-3.5" /> Purger photos synchronisées ({syncedPhotoIds.length})
              </button>
              <button
                type="button"
                onClick={onRemoteWipe}
                className="px-3 py-1.5 rounded-lg bg-red-600 text-white font-bold flex items-center gap-1"
              >
                <ShieldAlert className="w-3.5 h-3.5" /> Effacement local complet (MDM)
              </button>
            </div>
            {cryptoOk && <div className="text-[11px] font-mono text-emerald-700">{cryptoOk}</div>}
          </div>
        </div>
      </div>
    </div>
  );
}
