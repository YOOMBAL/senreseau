import { injectExifIntoJpegBytes, type ExifMetadataInput } from '../domain/exif';
import type {
  AuditLogEntry,
  FieldPhoto,
  NetworkEntity,
  SyncQueueItem,
  WorkspaceState,
} from '../domain/types';
import { clearNativeAppStorage } from '../native/androidBridge';

/* ============================================================================
 * Stockage local normalisé IndexedDB v2 (fin du JSON.stringify monolithique)
 * - Stores séparés : entities, photos_meta, photo_blobs (Blob binaire),
 *   sync_queue, audit_logs, tiles, kv
 * - Chiffrement effectif AES-GCM 256 via Web Crypto API (PBKDF2, par fiche)
 * - Encodage base64 par blocs (sans débordement de pile)
 * - Écritures différentielles (suppression des seules clés obsolètes)
 * - Compression photo JPEG (canvas) avec filigrane GPS/horodatage optionnel
 * - Purge post-synchronisation & effacement complet MDM (v1 + v2 + caches SW)
 * ========================================================================== */

const DB_NAME = 'RGCS_FIELD_COLLECTOR_V2';
const LEGACY_DB_NAME = 'RGCS_FIELD_COLLECTOR_DB';
const DB_VERSION = 2;
const LS_FALLBACK = 'rgcs_fc_v2_fallback';
const B64_CHUNK = 8192;

export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof btoa !== 'function') return Buffer.from(bytes).toString('base64');
  let bin = '';
  for (let i = 0; i < bytes.length; i += B64_CHUNK) {
    const slice = bytes.subarray(i, i + B64_CHUNK);
    bin += String.fromCharCode.apply(null, Array.from(slice));
  }
  return btoa(bin);
}

export function base64ToBytes(b64: string): Uint8Array {
  if (typeof atob !== 'function') return new Uint8Array(Buffer.from(b64, 'base64'));
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const buf = new Uint8Array(await blob.arrayBuffer());
  return bytesToBase64(buf);
}

export function dataUrlToBase64(dataUrl: string): string {
  const idx = dataUrl.indexOf(',');
  return idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
}

function isIndexedDbAvailable(): boolean {
  return typeof indexedDB !== 'undefined';
}

let sharedDbPromise: Promise<IDBDatabase> | null = null;
let cachedAesKey: { passphrase: string; saltB64: string; key: CryptoKey } | null = null;
let lastSavedEncKey = '';
let lastSavedEntities = new Map<string, NetworkEntity>();
let lastSavedPhotos = new Map<string, FieldPhoto>();
let lastSavedQueue = new Map<string, SyncQueueItem>();
let lastSavedAudits = new Map<string, AuditLogEntry>();
let lastSavedMetaJson = '';

function resetIncrementalCache(): void {
  lastSavedEncKey = '';
  lastSavedEntities = new Map();
  lastSavedPhotos = new Map();
  lastSavedQueue = new Map();
  lastSavedAudits = new Map();
  lastSavedMetaJson = '';
}

function openDb(): Promise<IDBDatabase> {
  if (sharedDbPromise) return sharedDbPromise;
  sharedDbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('entities')) {
        const s = db.createObjectStore('entities', { keyPath: 'id' });
        s.createIndex('by_delegation', 'delegation', { unique: false });
        s.createIndex('by_type', 'type', { unique: false });
      }
      if (!db.objectStoreNames.contains('photos_meta')) db.createObjectStore('photos_meta', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('photo_blobs')) db.createObjectStore('photo_blobs');
      if (!db.objectStoreNames.contains('sync_queue')) db.createObjectStore('sync_queue', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('audit_logs')) db.createObjectStore('audit_logs', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('tiles')) db.createObjectStore('tiles');
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { db.close(); sharedDbPromise = null; };
      db.onclose = () => { sharedDbPromise = null; };
      resolve(db);
    };
    req.onerror = () => { sharedDbPromise = null; reject(req.error); };
  });
  return sharedDbPromise;
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

function reqPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// --- Chiffrement AES-GCM 256 (Web Crypto API — navigateur & Node 22) ---
export async function deriveAesKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations: 100000, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export interface AesGcmEnvelope {
  saltB64: string;
  ivB64: string;
  cipherB64: string;
}

interface EncryptedRecord<TId extends string = string> {
  id?: TId;
  __enc: true;
  ivB64: string;
  cipherB64: string;
}

function isEncryptedRecord(v: unknown): v is EncryptedRecord {
  return Boolean(v && typeof v === 'object' && (v as EncryptedRecord).__enc === true && typeof (v as EncryptedRecord).cipherB64 === 'string');
}

async function encryptWithKey(value: unknown, key: CryptoKey, id?: string): Promise<EncryptedRecord> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(JSON.stringify(value));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, plain));
  return id !== undefined
    ? { id, __enc: true, ivB64: bytesToBase64(iv), cipherB64: bytesToBase64(cipher) }
    : { __enc: true, ivB64: bytesToBase64(iv), cipherB64: bytesToBase64(cipher) };
}

async function decryptWithKey<T>(rec: EncryptedRecord, key: CryptoKey): Promise<T> {
  const iv = base64ToBytes(rec.ivB64);
  const cipher = base64ToBytes(rec.cipherB64);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, cipher as BufferSource);
  return JSON.parse(new TextDecoder().decode(plain)) as T;
}

export async function encryptPayloadAesGcm(plaintext: string, passphrase: string): Promise<AesGcmEnvelope> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, salt);
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, new TextEncoder().encode(plaintext))
  );
  return { saltB64: bytesToBase64(salt), ivB64: bytesToBase64(iv), cipherB64: bytesToBase64(cipher) };
}

export async function decryptPayloadAesGcm(box: AesGcmEnvelope, passphrase: string): Promise<string> {
  const salt = base64ToBytes(box.saltB64);
  const iv = base64ToBytes(box.ivB64);
  const cipher = base64ToBytes(box.cipherB64);
  const key = await deriveAesKey(passphrase, salt);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, cipher as BufferSource);
  return new TextDecoder().decode(plain);
}

// Compression photo JPEG côté navigateur (évite les fichiers 13 Mpx de 5 Mo) + filigrane optionnel
export async function compressImageFileToBlob(
  file: Blob,
  maxDimension = 1600,
  quality = 0.78,
  watermarkText?: string,
  exifMeta?: ExifMetadataInput
): Promise<{ blob: Blob; dataUrl: string; sizeBytes: number; mimeType: string; exifInjected: boolean }> {
  const dataUrlOrig = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

  if (typeof document === 'undefined') {
    return { blob: file, dataUrl: dataUrlOrig, sizeBytes: file.size, mimeType: file.type || 'image/jpeg', exifInjected: false };
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      let { width, height } = img;
      if (width > maxDimension || height > maxDimension) {
        const ratio = Math.min(maxDimension / width, maxDimension / height);
        width = Math.round(width * ratio);
        height = Math.round(height * ratio);
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve({ blob: file, dataUrl: dataUrlOrig, sizeBytes: file.size, mimeType: file.type || 'image/jpeg', exifInjected: false });
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      if (watermarkText && width >= 200 && height >= 120) {
        const fontSize = Math.max(11, Math.min(20, Math.round(width * 0.018)));
        const pad = Math.round(fontSize * 0.6);
        const barH = fontSize + pad * 2;
        ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
        ctx.fillRect(0, height - barH, width, barH);
        ctx.fillStyle = '#f8fafc';
        ctx.font = `600 ${fontSize}px monospace`;
        ctx.textBaseline = 'middle';
        ctx.fillText(watermarkText.slice(0, 120), pad, height - barH / 2);
      }
      canvas.toBlob(
        async (blob) => {
          if (!blob) {
            resolve({ blob: file, dataUrl: dataUrlOrig, sizeBytes: file.size, mimeType: 'image/jpeg', exifInjected: false });
            return;
          }
          let finalBlob = blob;
          let exifInjected = false;
          if (exifMeta) {
            try {
              const raw = new Uint8Array(await blob.arrayBuffer());
              const injected = injectExifIntoJpegBytes(raw, exifMeta);
              if (injected !== raw) {
                finalBlob = new Blob([injected.buffer.slice(injected.byteOffset, injected.byteOffset + injected.byteLength) as ArrayBuffer], { type: 'image/jpeg' });
                exifInjected = true;
              }
            } catch {
              // Conserve le JPEG sans EXIF en cas d'erreur inattendue
            }
          }
          const b64 = bytesToBase64(new Uint8Array(await finalBlob.arrayBuffer()));
          resolve({ blob: finalBlob, dataUrl: `data:image/jpeg;base64,${b64}`, sizeBytes: finalBlob.size, mimeType: 'image/jpeg', exifInjected });
        },
        'image/jpeg',
        quality
      );
    };
    img.onerror = () =>
      resolve({ blob: file, dataUrl: dataUrlOrig, sizeBytes: file.size, mimeType: file.type || 'image/jpeg', exifInjected: false });
    img.src = dataUrlOrig;
  });
}

// Sauvegarde unitaire d'un Blob photo binaire (jamais sérialisé en JSON global)
export async function savePhotoBlob(photoId: string, blob: Blob): Promise<void> {
  if (!isIndexedDbAvailable()) return;
  const db = await openDb();
  const tx = db.transaction('photo_blobs', 'readwrite');
  tx.objectStore('photo_blobs').put(blob, photoId);
  await txDone(tx);
}

export async function getPhotoBlob(photoId: string): Promise<Blob | null> {
  if (!isIndexedDbAvailable()) return null;
  const db = await openDb();
  const tx = db.transaction('photo_blobs', 'readonly');
  const res = await reqPromise<Blob | undefined>(tx.objectStore('photo_blobs').get(photoId));
  return res || null;
}

// Purge les Blobs binaires déjà synchronisés sur le serveur (libère l'espace tablette + conformité §6.4)
export async function purgeSyncedPhotoBlobs(syncedPhotoIds: string[]): Promise<number> {
  if (!isIndexedDbAvailable() || syncedPhotoIds.length === 0) return 0;
  const db = await openDb();
  const tx = db.transaction('photo_blobs', 'readwrite');
  const st = tx.objectStore('photo_blobs');
  for (const id of syncedPhotoIds) st.delete(id);
  await txDone(tx);
  return syncedPhotoIds.length;
}

// Sauvegarde unitaire d'une entité (O(1))
export async function putSingleEntity(entity: NetworkEntity): Promise<void> {
  if (!isIndexedDbAvailable()) return;
  const db = await openDb();
  const tx = db.transaction('entities', 'readwrite');
  tx.objectStore('entities').put(entity);
  await txDone(tx);
  if (lastSavedEncKey === 'plain') lastSavedEntities.set(entity.id, entity);
}

async function syncKeyedStore(store: IDBObjectStore, records: { id?: string }[]): Promise<void> {
  const existingKeys = (await reqPromise<IDBValidKey[]>(store.getAllKeys())).map(String);
  const keep = new Set<string>();
  for (const rec of records) {
    if (rec.id !== undefined) keep.add(String(rec.id));
    store.put(rec);
  }
  for (const k of existingKeys) {
    if (!keep.has(k)) store.delete(k);
  }
}

// Synchronisation différentielle du workspace dans les stores normalisés (chiffrement AES-GCM réel optionnel)
export async function saveWorkspaceNormalized(
  ws: WorkspaceState,
  encryptionPassphrase?: string
): Promise<{ engine: string; bytes: number }> {
  const pass = encryptionPassphrase?.trim() || '';
  const metaBlob = {
    anomalies: ws.anomalies,
    reserves: ws.reserves,
    deletedIds: ws.deletedIds || [],
    dirtyIds: ws.dirtyIds || [],
    lastSyncAt: ws.lastSyncAt,
    hse: ws.hse,
    hseLogs: ws.hseLogs || [],
    assignments: ws.assignments || [],
    crmRecords: ws.crmRecords || [],
    n1Validations: ws.n1Validations,
    receptions: ws.receptions,
    risks: ws.risks,
    arcgisLogs: ws.arcgisLogs,
    qualityConfig: ws.qualityConfig,
    projectPhase: ws.projectPhase,
    activeLockedPosteId: ws.activeLockedPosteId,
    enforceOnePosteAtATime: ws.enforceOnePosteAtATime,
    offlinePacks: ws.offlinePacks,
    activePmtilesUrl: ws.activePmtilesUrl || null,
    resourceStats: ws.resourceStats,
  };

  if (!isIndexedDbAvailable()) {
    try {
      const compact = JSON.stringify({ ...ws, photos: stripLargeDataUrls(ws.photos) });
      if (pass) {
        const box = await encryptPayloadAesGcm(compact, pass);
        const wrapped = JSON.stringify({ __enc: true, box });
        localStorage.setItem(LS_FALLBACK, wrapped);
        return { engine: 'localStorage (AES-GCM)', bytes: wrapped.length };
      }
      localStorage.setItem(LS_FALLBACK, compact);
      return { engine: 'localStorage', bytes: compact.length };
    } catch {
      return { engine: 'mémoire', bytes: 0 };
    }
  }

  // Préparer les enregistrements (chiffrés ou en clair) en mode INCRÉMENTAL (seules les fiches modifiées/supprimées sont écrites)
  const slimPhotos: FieldPhoto[] = Object.values(ws.photos).map((p) =>
    p.blobStored && p.dataUrl && p.dataUrl.length > 8000 ? { ...p, dataUrl: undefined } : p
  );
  const audits = ws.auditLogs.slice(0, 500);
  // Plafonner la copie locale CRM dans metaBlob à 2 000 fiches (le référentiel 2,3M reste côté SQL serveur)
  if (Array.isArray((metaBlob as Record<string, unknown>).crmRecords) && ((metaBlob as Record<string, unknown>).crmRecords as unknown[]).length > 2000) {
    (metaBlob as Record<string, unknown>).crmRecords = ((metaBlob as Record<string, unknown>).crmRecords as unknown[]).slice(0, 2000);
  }

  let saltB64: string | null = null;
  let aesKey: CryptoKey | null = null;
  if (pass) {
    if (cachedAesKey && cachedAesKey.passphrase === pass) {
      saltB64 = cachedAesKey.saltB64;
      aesKey = cachedAesKey.key;
    } else {
      const salt = crypto.getRandomValues(new Uint8Array(16));
      saltB64 = bytesToBase64(salt);
      aesKey = await deriveAesKey(pass, salt);
      cachedAesKey = { passphrase: pass, saltB64, key: aesKey };
    }
  } else {
    cachedAesKey = null;
  }

  const encSignature = pass ? `enc:${saltB64}` : 'plain';
  const forceFull = encSignature !== lastSavedEncKey;

  const diffItems = <T extends { id: string }>(
    nextList: T[],
    prevMap: Map<string, T>
  ): { upserts: T[]; deleteIds: string[]; nextMap: Map<string, T> } => {
    const nextMap = new Map<string, T>();
    const upserts: T[] = [];
    for (const item of nextList) {
      nextMap.set(item.id, item);
      if (forceFull || prevMap.get(item.id) !== item) upserts.push(item);
    }
    const deleteIds: string[] = [];
    if (!forceFull) {
      for (const oldId of prevMap.keys()) {
        if (!nextMap.has(oldId)) deleteIds.push(oldId);
      }
    }
    return { upserts, deleteIds, nextMap };
  };

  const entDiff = diffItems(ws.entities, lastSavedEntities);
  const phDiff = diffItems(slimPhotos, lastSavedPhotos);
  const qDiff = diffItems(ws.syncQueue, lastSavedQueue);
  const auDiff = diffItems(audits, lastSavedAudits);
  const metaJson = JSON.stringify(metaBlob);
  const metaChanged = forceFull || metaJson !== lastSavedMetaJson;

  if (!forceFull && !metaChanged && !entDiff.upserts.length && !entDiff.deleteIds.length && !phDiff.upserts.length && !phDiff.deleteIds.length && !qDiff.upserts.length && !qDiff.deleteIds.length && !auDiff.upserts.length && !auDiff.deleteIds.length) {
    return { engine: pass ? 'IndexedDB v2 (AES-GCM 256)' : 'IndexedDB v2 (Normalisé)', bytes: ws.entities.length * 620 + slimPhotos.length * 900 };
  }

  const encodeList = async <T extends { id: string }>(items: T[]): Promise<{ id?: string }[]> =>
    aesKey ? Promise.all(items.map((x) => encryptWithKey(x, aesKey!, x.id))) : items;

  const [entRows, phRows, qRows, auRows, metaRow] = await Promise.all([
    encodeList(entDiff.upserts),
    encodeList(phDiff.upserts),
    encodeList(qDiff.upserts),
    encodeList(auDiff.upserts),
    metaChanged ? (aesKey ? encryptWithKey(metaBlob, aesKey) : Promise.resolve(metaBlob)) : Promise.resolve(undefined),
  ]);

  const db = await openDb();
  const tx = db.transaction(['entities', 'photos_meta', 'sync_queue', 'audit_logs', 'kv'], 'readwrite');
  const applyDiff = async (store: IDBObjectStore, rows: { id?: string }[], delIds: string[]) => {
    if (forceFull) {
      await syncKeyedStore(store, rows);
      return;
    }
    for (const id of delIds) store.delete(id);
    for (const r of rows) store.put(r);
  };
  await Promise.all([
    applyDiff(tx.objectStore('entities'), entRows, entDiff.deleteIds),
    applyDiff(tx.objectStore('photos_meta'), phRows, phDiff.deleteIds),
    applyDiff(tx.objectStore('sync_queue'), qRows, qDiff.deleteIds),
    applyDiff(tx.objectStore('audit_logs'), auRows, auDiff.deleteIds),
  ]);

  const kv = tx.objectStore('kv');
  if (metaChanged) kv.put(metaRow, 'meta');
  if (forceFull) {
    kv.put(Boolean(pass), 'encrypted');
    if (saltB64) kv.put(saltB64, 'enc_salt');
    else kv.delete('enc_salt');
  }
  await txDone(tx);

  lastSavedEncKey = encSignature;
  lastSavedEntities = entDiff.nextMap;
  lastSavedPhotos = phDiff.nextMap;
  lastSavedQueue = qDiff.nextMap;
  lastSavedAudits = auDiff.nextMap;
  lastSavedMetaJson = metaJson;

  let bytes = 0;
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      bytes = est.usage || 0;
    }
  } catch {
    bytes = ws.entities.length * 620;
  }
  if (!bytes) bytes = ws.entities.length * 620 + Object.keys(ws.photos).length * 900;
  return { engine: pass ? 'IndexedDB v2 (AES-GCM 256)' : 'IndexedDB v2 (Normalisé)', bytes };
}

function stripLargeDataUrls(photos: Record<string, FieldPhoto>): Record<string, FieldPhoto> {
  const out: Record<string, FieldPhoto> = {};
  for (const [k, v] of Object.entries(photos)) {
    out[k] = v.dataUrl && v.dataUrl.length > 4000 ? { ...v, dataUrl: undefined } : v;
  }
  return out;
}

export async function loadWorkspaceNormalized(
  encryptionPassphrase?: string
): Promise<{ data: Partial<WorkspaceState> | null; engine: string; encrypted?: boolean; locked?: boolean }> {
  const pass = encryptionPassphrase?.trim() || '';
  if (!isIndexedDbAvailable()) {
    try {
      const raw = localStorage.getItem(LS_FALLBACK);
      if (!raw) return { data: null, engine: 'localStorage' };
      const parsed = JSON.parse(raw) as { __enc?: boolean; box?: AesGcmEnvelope } & Partial<WorkspaceState>;
      if (parsed.__enc && parsed.box) {
        if (!pass) return { data: null, engine: 'localStorage (AES-GCM)', encrypted: true, locked: true };
        try {
          const plain = await decryptPayloadAesGcm(parsed.box, pass);
          return { data: JSON.parse(plain) as Partial<WorkspaceState>, engine: 'localStorage (AES-GCM)', encrypted: true, locked: false };
        } catch {
          return { data: null, engine: 'localStorage (AES-GCM)', encrypted: true, locked: true };
        }
      }
      return { data: parsed, engine: 'localStorage' };
    } catch {
      return { data: null, engine: 'mémoire' };
    }
  }
  try {
    const db = await openDb();
    const tx = db.transaction(['entities', 'photos_meta', 'sync_queue', 'audit_logs', 'kv'], 'readonly');
    const kv = tx.objectStore('kv');
    const [rawEntities, rawPhotos, rawQueue, rawAudits, rawMeta, isEnc, saltB64] = await Promise.all([
      reqPromise<unknown[]>(tx.objectStore('entities').getAll()),
      reqPromise<unknown[]>(tx.objectStore('photos_meta').getAll()),
      reqPromise<unknown[]>(tx.objectStore('sync_queue').getAll()),
      reqPromise<unknown[]>(tx.objectStore('audit_logs').getAll()),
      reqPromise<unknown>(kv.get('meta')),
      reqPromise<boolean | undefined>(kv.get('encrypted')),
      reqPromise<string | undefined>(kv.get('enc_salt')),
    ]);

    if (!rawEntities.length && !rawMeta) return { data: null, engine: 'IndexedDB v2 (Normalisé)' };

    let entities = rawEntities as NetworkEntity[];
    let photosArr = rawPhotos as FieldPhoto[];
    let syncQueue = rawQueue as SyncQueueItem[];
    let auditLogs = rawAudits as AuditLogEntry[];
    let meta = (rawMeta || {}) as Record<string, unknown>;

    const hasEnc = Boolean(isEnc && saltB64 && (isEncryptedRecord(rawMeta) || rawEntities.some(isEncryptedRecord)));
    if (hasEnc) {
      if (!pass) {
        return { data: null, engine: 'IndexedDB v2 (AES-GCM 256)', encrypted: true, locked: true };
      }
      try {
        const key = await deriveAesKey(pass, base64ToBytes(saltB64!));
        cachedAesKey = { passphrase: pass, saltB64: saltB64!, key };
        const unwrap = async <T,>(arr: unknown[]): Promise<T[]> =>
          Promise.all(arr.map((item) => (isEncryptedRecord(item) ? decryptWithKey<T>(item, key) : Promise.resolve(item as T))));
        [entities, photosArr, syncQueue, auditLogs] = await Promise.all([
          unwrap<NetworkEntity>(rawEntities),
          unwrap<FieldPhoto>(rawPhotos),
          unwrap<SyncQueueItem>(rawQueue),
          unwrap<AuditLogEntry>(rawAudits),
        ]);
        meta = isEncryptedRecord(rawMeta) ? await decryptWithKey<Record<string, unknown>>(rawMeta, key) : meta;
      } catch {
        return { data: null, engine: 'IndexedDB v2 (AES-GCM 256)', encrypted: true, locked: true };
      }
    }

    lastSavedEncKey = hasEnc && saltB64 ? `enc:${saltB64}` : 'plain';
    lastSavedEntities = new Map(entities.map((e) => [e.id, e]));
    lastSavedPhotos = new Map(photosArr.map((p) => [p.id, p]));
    lastSavedQueue = new Map(syncQueue.map((q) => [q.id, q]));
    lastSavedAudits = new Map(auditLogs.map((a) => [a.id, a]));
    lastSavedMetaJson = JSON.stringify(meta);

    const photos: Record<string, FieldPhoto> = {};
    for (const p of photosArr) photos[p.id] = p;
    return {
      data: {
        ...meta,
        entities,
        photos,
        syncQueue,
        auditLogs,
      } as Partial<WorkspaceState>,
      engine: hasEnc ? 'IndexedDB v2 (AES-GCM 256)' : 'IndexedDB v2 (Normalisé)',
      encrypted: hasEnc,
      locked: false,
    };
  } catch {
    return { data: null, engine: 'mémoire' };
  }
}

// Cache de tuiles hors-ligne (clé: "{style}/{z}/{x}/{y}")
export async function cacheOfflineTile(key: string, blob: Blob): Promise<void> {
  if (!isIndexedDbAvailable()) return;
  const db = await openDb();
  const tx = db.transaction('tiles', 'readwrite');
  tx.objectStore('tiles').put(blob, key);
  await txDone(tx);
}

export async function getOfflineTile(key: string): Promise<Blob | null> {
  if (!isIndexedDbAvailable()) return null;
  const db = await openDb();
  const tx = db.transaction('tiles', 'readonly');
  const res = await reqPromise<Blob | undefined>(tx.objectStore('tiles').get(key));
  return res || null;
}

export async function countCachedTiles(): Promise<number> {
  if (!isIndexedDbAvailable()) return 0;
  const db = await openDb();
  const tx = db.transaction('tiles', 'readonly');
  const n = await reqPromise<number>(tx.objectStore('tiles').count());
  return n;
}

export function resetNormalizedDbCache(): void {
  resetIncrementalCache();
  cachedAesKey = null;
}

function deleteIdbDatabase(name: string): Promise<void> {
  return new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(name);
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
}

// Effacement complet à distance (MDM / clôture M13 §6.4 — v1 + v2 + caches SW + stockage natif)
export async function wipeAllLocalData(): Promise<void> {
  resetNormalizedDbCache();
  if (sharedDbPromise) {
    try { (await sharedDbPromise).close(); } catch { /* ignore */ }
    sharedDbPromise = null;
  }
  if (typeof localStorage !== 'undefined') {
    localStorage.removeItem(LS_FALLBACK);
    localStorage.removeItem('rgcs_field_collector_state_v1');
    localStorage.removeItem('rgcs_session_v2');
  }
  if (isIndexedDbAvailable()) {
    await Promise.all([deleteIdbDatabase(DB_NAME), deleteIdbDatabase(LEGACY_DB_NAME)]);
  }
  if (typeof caches !== 'undefined') {
    try {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    } catch { /* ignore */ }
  }
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      reg?.active?.postMessage({ type: 'WIPE_CACHES' });
    } catch { /* ignore */ }
  }
  await clearNativeAppStorage().catch(() => false);
}
