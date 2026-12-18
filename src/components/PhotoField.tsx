import React, { useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2, Cloud, Trash2, Upload } from 'lucide-react';
import { apiClient } from '../api/client';
import { formatBytes } from '../domain/engineering';
import { createFieldPhotoDataUrl } from '../domain/seed';
import type { FieldPhoto } from '../domain/types';
import { compressImageFileToBlob, getPhotoBlob, savePhotoBlob } from '../storage/normalizedDb';

interface PhotoFieldProps {
  photo: FieldPhoto | null;
  expectedFileName: string;
  delegation: string;
  title: string;
  subtitle?: string;
  lat: number;
  lon: number;
  actor: string;
  authToken?: string | null;
  allowSimulatedPhoto?: boolean;
  onChange: (photo: FieldPhoto | null) => void;
  label?: string;
  compact?: boolean;
}

const DEFAULT_ALLOW_DEMO = Boolean(
  import.meta.env?.DEV ||
  (import.meta as unknown as { env?: Record<string, string | undefined> })?.env?.VITE_ALLOW_DEMO_PHOTO === 'true'
);

export function PhotoField({
  photo,
  expectedFileName,
  delegation,
  title,
  subtitle = '',
  lat,
  lon,
  actor,
  authToken = null,
  allowSimulatedPhoto = DEFAULT_ALLOW_DEMO,
  onChange,
  label = 'Photo terrain obligatoire',
  compact = false,
}: PhotoFieldProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(null);

  // Réhydratation du Blob binaire IndexedDB ou téléchargement authentifié (Bearer JWT)
  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;

    if (!photo) {
      setResolvedSrc(null);
      return undefined;
    }
    if (photo.dataUrl) {
      setResolvedSrc(photo.dataUrl);
      return undefined;
    }

    (async () => {
      if (photo.blobStored) {
        const blob = await getPhotoBlob(photo.id).catch(() => null);
        if (blob && active) {
          objectUrl = URL.createObjectURL(blob);
          setResolvedSrc(objectUrl);
          return;
        }
      }
      if (photo.remoteUrl && authToken) {
        try {
          const blob = await apiClient.fetchPhotoBlob(authToken, photo.remoteUrl);
          if (active) {
            objectUrl = URL.createObjectURL(blob);
            setResolvedSrc(objectUrl);
            return;
          }
        } catch {
          // Photo distante indisponible hors-ligne
        }
      }
      if (active) setResolvedSrc(null);
    })();

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [photo?.id, photo?.dataUrl, photo?.blobStored, photo?.remoteUrl, authToken]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const id = `PH-${Date.now()}-${Math.floor(Math.random() * 999)}`;
    const nowIso = new Date().toISOString();
    const watermark = `${nowIso.slice(0, 19).replace('T', ' ')} UTC | ${lat.toFixed(5)}, ${lon.toFixed(5)} | ${expectedFileName}`;
    const compressed = await compressImageFileToBlob(file, 1600, 0.78, watermark);
    await savePhotoBlob(id, compressed.blob);
    onChange({
      id,
      fileName: expectedFileName,
      capturedAt: nowIso,
      capturedBy: actor,
      mimeType: compressed.mimeType,
      sizeBytes: compressed.sizeBytes,
      dataUrl: compressed.dataUrl,
      blobStored: true,
      lat,
      lon,
    });
    e.target.value = '';
  };

  const handleCapturePreview = () => {
    const id = `PH-${Date.now()}-${Math.floor(Math.random() * 999)}`;
    const dataUrl = createFieldPhotoDataUrl({
      fileName: expectedFileName,
      title,
      subtitle,
      delegation,
      lat,
      lon,
      dateStr: new Date().toISOString().slice(0, 10).replace(/-/g, ''),
    });
    onChange({
      id,
      fileName: expectedFileName,
      capturedAt: new Date().toISOString(),
      capturedBy: actor,
      mimeType: 'image/svg+xml',
      sizeBytes: dataUrl.length,
      dataUrl,
      lat,
      lon,
    });
  };

  return (
    <div className={`rounded-xl border border-slate-300 bg-slate-50 sl-muted ${compact ? 'p-2.5' : 'p-3'}`}>
      <div className="flex items-center justify-between gap-2 mb-2">
        <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
          <Camera className="w-3.5 h-3.5 text-blue-600" />
          {label}
        </span>
        {photo && (
          <span className="text-[11px] font-semibold text-emerald-700 flex items-center gap-1">
            {photo.remoteUrl ? <span title="Synchronisée sur le serveur"><Cloud className="w-3.5 h-3.5 text-blue-600" /></span> : <CheckCircle2 className="w-3.5 h-3.5" />}
            {photo.sizeBytes ? formatBytes(photo.sizeBytes) : 'OK'}
          </span>
        )}
      </div>

      {photo ? (
        <div className="space-y-1.5">
          {resolvedSrc ? (
            <img
              src={resolvedSrc}
              alt={photo.fileName}
              className={`w-full object-cover rounded-lg border border-slate-200 ${compact ? 'h-24' : 'h-32'}`}
            />
          ) : (
            <div className={`w-full rounded-lg border border-dashed border-slate-300 bg-slate-100 flex items-center justify-center text-[10px] text-slate-500 ${compact ? 'h-16' : 'h-20'}`}>
              {photo.remoteUrl && !authToken ? 'Connectez-vous (JWT) pour charger la photo distante' : 'Aperçu local purgé / indisponible'}
            </div>
          )}
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-mono text-slate-600 truncate" title={photo.fileName}>
              {photo.fileName}
            </span>
            <button
              type="button"
              onClick={() => onChange(null)}
              className="text-xs text-red-600 hover:text-red-800 flex items-center gap-1 shrink-0 font-semibold"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Retirer
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="text-[10px] font-mono text-slate-500 truncate" title={expectedFileName}>
            Nom Senelec : {expectedFileName}
          </div>
          <div className={`grid gap-2 ${allowSimulatedPhoto ? 'grid-cols-2' : 'grid-cols-1'}`}>
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold sl-primary-btn"
            >
              <Upload className="w-3.5 h-3.5" />
              Caméra / Fichier
            </button>
            {allowSimulatedPhoto && (
              <button
                type="button"
                onClick={handleCapturePreview}
                className="flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold"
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
            className="hidden"
            onChange={handleFile}
          />
        </div>
      )}
    </div>
  );
}
