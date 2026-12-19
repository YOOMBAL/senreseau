import React, { useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2, Cloud, Plus, ShieldCheck, Star, Trash2, Upload } from 'lucide-react';
import { apiClient } from '../api/client';
import { formatBytes } from '../domain/engineering';
import { createFieldPhotoDataUrl } from '../domain/seed';
import type { FieldPhoto } from '../domain/types';
import { compressImageFileToBlob, getPhotoBlob, savePhotoBlob } from '../storage/normalizedDb';

interface PhotoFieldProps {
  photo: FieldPhoto | null;
  photos?: FieldPhoto[]; // Mode galerie multi-photos optionnel (photo[0] = principale)
  expectedFileName: string;
  delegation: string;
  title: string;
  subtitle?: string;
  lat: number;
  lon: number;
  altitudeM?: number | null;
  hdop?: number | null;
  actor: string;
  authToken?: string | null;
  allowSimulatedPhoto?: boolean;
  onChange: (photo: FieldPhoto | null) => void;
  onChangeMany?: (photos: FieldPhoto[]) => void;
  label?: string;
  compact?: boolean;
}

const DEFAULT_ALLOW_DEMO = Boolean(
  import.meta.env?.DEV ||
  (import.meta as unknown as { env?: Record<string, string | undefined> })?.env?.VITE_ALLOW_DEMO_PHOTO === 'true'
);

function PhotoThumb({
  photo,
  authToken,
  heightClass,
}: {
  photo: FieldPhoto;
  authToken: string | null;
  heightClass: string;
}) {
  const [src, setSrc] = useState<string | null>(photo.dataUrl || null);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    if (photo.dataUrl) {
      setSrc(photo.dataUrl);
      return undefined;
    }
    (async () => {
      if (photo.blobStored) {
        const blob = await getPhotoBlob(photo.id).catch(() => null);
        if (blob && active) {
          objectUrl = URL.createObjectURL(blob);
          setSrc(objectUrl);
          return;
        }
      }
      if (photo.remoteUrl && authToken) {
        try {
          const blob = await apiClient.fetchPhotoBlob(authToken, photo.remoteUrl);
          if (active) {
            objectUrl = URL.createObjectURL(blob);
            setSrc(objectUrl);
            return;
          }
        } catch {
          // Photo distante indisponible hors-ligne
        }
      }
      if (active) setSrc(null);
    })();
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [photo.id, photo.dataUrl, photo.blobStored, photo.remoteUrl, authToken]);

  if (src) {
    return <img src={src} alt={photo.fileName} className={`w-full object-cover rounded-lg border border-slate-200 ${heightClass}`} />;
  }
  return (
    <div className={`w-full rounded-lg border border-dashed border-slate-300 bg-slate-100 flex items-center justify-center text-[10px] text-slate-500 text-center px-2 ${heightClass}`}>
      {photo.remoteUrl && !authToken ? 'Connexion JWT requise' : 'Aperçu local purgé'}
    </div>
  );
}

export function PhotoField({
  photo,
  photos,
  expectedFileName,
  delegation,
  title,
  subtitle = '',
  lat,
  lon,
  altitudeM = null,
  hdop = null,
  actor,
  authToken = null,
  allowSimulatedPhoto = DEFAULT_ALLOW_DEMO,
  onChange,
  onChangeMany,
  label = 'Photos terrain (EXIF GPS)',
  compact = false,
}: PhotoFieldProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const multiMode = Boolean(onChangeMany);
  const list: FieldPhoto[] = multiMode
    ? (photos && photos.length ? photos : photo ? [photo] : [])
    : (photo ? [photo] : []);

  const numberedName = (idx: number) => {
    if (idx === 0) return expectedFileName;
    const dot = expectedFileName.lastIndexOf('.');
    return dot > 0
      ? `${expectedFileName.slice(0, dot)}_${idx + 1}${expectedFileName.slice(dot)}`
      : `${expectedFileName}_${idx + 1}`;
  };

  const commitList = (next: FieldPhoto[]) => {
    if (onChangeMany) onChangeMany(next);
    else onChange(next[0] || null);
  };

  const handleFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    const added: FieldPhoto[] = [];
    for (let i = 0; i < (multiMode ? files.length : 1); i += 1) {
      const file = files[i];
      const id = `PH-${Date.now()}-${Math.floor(Math.random() * 10000)}-${i}`;
      const nowIso = new Date().toISOString();
      const fname = numberedName(multiMode ? list.length + i : 0);
      const altTxt = typeof altitudeM === 'number' && Number.isFinite(altitudeM) ? ` | Z=${altitudeM.toFixed(1)}m` : '';
      const watermark = `${nowIso.slice(0, 19).replace('T', ' ')} UTC | ${lat.toFixed(5)}, ${lon.toFixed(5)}${altTxt} | ${fname}`;
      const compressed = await compressImageFileToBlob(file, 1600, 0.78, watermark, {
        lat,
        lon,
        altitudeM,
        hdop,
        capturedAtIso: nowIso,
        description: `${delegation} - ${title} (${fname})`,
        software: 'RGCS Field Collector v2.1',
      });
      await savePhotoBlob(id, compressed.blob);
      added.push({
        id,
        fileName: fname,
        capturedAt: nowIso,
        capturedBy: actor,
        mimeType: compressed.mimeType,
        sizeBytes: compressed.sizeBytes,
        dataUrl: compressed.dataUrl,
        blobStored: true,
        lat,
        lon,
        altitudeM,
        exifInjected: compressed.exifInjected,
      });
    }
    commitList(multiMode ? [...list, ...added] : added);
    e.target.value = '';
  };

  const handleCapturePreview = () => {
    const idx = multiMode ? list.length : 0;
    const fname = numberedName(idx);
    const id = `PH-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const dataUrl = createFieldPhotoDataUrl({
      fileName: fname,
      title,
      subtitle,
      delegation,
      lat,
      lon,
      dateStr: new Date().toISOString().slice(0, 10).replace(/-/g, ''),
    });
    const item: FieldPhoto = {
      id,
      fileName: fname,
      capturedAt: new Date().toISOString(),
      capturedBy: actor,
      mimeType: 'image/svg+xml',
      sizeBytes: dataUrl.length,
      dataUrl,
      lat,
      lon,
      altitudeM,
      exifInjected: false,
    };
    commitList(multiMode ? [...list, item] : [item]);
  };

  return (
    <div className={`rounded-xl border border-slate-300 bg-slate-50 sl-muted ${compact ? 'p-2.5' : 'p-3'} space-y-2`}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
          <Camera className="w-3.5 h-3.5 text-blue-600" />
          {label} {multiMode && <span className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-800 text-[10px] font-mono">{list.length}</span>}
        </span>
        {list[0] && (
          <span className="text-[10px] font-semibold text-emerald-700 flex items-center gap-1">
            {list[0].exifInjected && (
              <span title="EXIF GPS + DateTimeOriginal + Altitude injectés dans le JPEG" className="px-1 rounded bg-emerald-100 text-emerald-800 inline-flex items-center gap-0.5 font-mono">
                <ShieldCheck className="w-3 h-3" /> EXIF
              </span>
            )}
            {list[0].remoteUrl ? <Cloud className="w-3.5 h-3.5 text-blue-600" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
            {list[0].sizeBytes ? formatBytes(list[0].sizeBytes) : 'OK'}
          </span>
        )}
      </div>

      {list.length > 0 && (
        <div className="space-y-1.5">
          <PhotoThumb photo={list[0]} authToken={authToken} heightClass={compact ? 'h-24' : 'h-32'} />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-mono text-slate-600 truncate" title={list[0].fileName}>
              {list[0].fileName}
            </span>
            <button
              type="button"
              onClick={() => commitList(list.slice(1))}
              className="text-xs text-red-600 hover:text-red-800 flex items-center gap-1 shrink-0 font-semibold"
            >
              <Trash2 className="w-3.5 h-3.5" /> Retirer
            </button>
          </div>

          {multiMode && list.length > 1 && (
            <div className="grid grid-cols-3 gap-1.5 pt-1 border-t border-slate-200">
              {list.slice(1).map((p, i) => {
                const realIdx = i + 1;
                return (
                  <div key={p.id} className="relative group">
                    <PhotoThumb photo={p} authToken={authToken} heightClass="h-14" />
                    <div className="absolute top-0.5 right-0.5 flex gap-0.5">
                      <button
                        type="button"
                        title="Définir comme photo principale"
                        onClick={() => {
                          const reordered = [p, ...list.filter((x) => x.id !== p.id)];
                          commitList(reordered);
                        }}
                        className="p-0.5 rounded bg-slate-900/80 text-amber-300"
                      >
                        <Star className="w-2.5 h-2.5" />
                      </button>
                      <button
                        type="button"
                        title="Supprimer cette photo"
                        onClick={() => commitList(list.filter((_, k) => k !== realIdx))}
                        className="p-0.5 rounded bg-red-600/90 text-white"
                      >
                        <Trash2 className="w-2.5 h-2.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {(list.length === 0 || multiMode) && (
        <div className="space-y-1.5">
          {list.length === 0 && (
            <div className="text-[10px] font-mono text-slate-500 truncate" title={expectedFileName}>
              Nom Senelec : {expectedFileName}
            </div>
          )}
          <div className={`grid gap-2 ${allowSimulatedPhoto ? 'grid-cols-2' : 'grid-cols-1'}`}>
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold sl-primary-btn"
            >
              {list.length > 0 ? <Plus className="w-3.5 h-3.5" /> : <Upload className="w-3.5 h-3.5" />}
              {list.length > 0 ? 'Ajouter photo' : 'Caméra / Fichier'}
            </button>
            {allowSimulatedPhoto && (
              <button
                type="button"
                onClick={handleCapturePreview}
                className="flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold"
              >
                <Camera className="w-3.5 h-3.5" />
                Capture test
              </button>
            )}
          </div>
          <input
            ref={inputRef}
            type="file"
            accept="image/*"
            capture="environment"
            multiple={multiMode}
            className="hidden"
            onChange={handleFiles}
          />
        </div>
      )}
    </div>
  );
}
