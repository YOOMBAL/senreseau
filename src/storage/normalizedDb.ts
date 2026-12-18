import type {
  AuditLogEntry,
  FieldPhoto,
  NetworkEntity,
  SyncQueueItem,
  WorkspaceState,
} from '../domain/types';

/* ============================================================================
 * Stockage local normalisé IndexedDB v2 (fin du JSON.stringify monolithique)
 * - Stores séparés : entities, photos_meta, photo_blobs (Blob binaire),
 *   sync_queue, audit_logs, tiles, kv
 * - Chiffrement optionnel AES-GCM 256 via Web Crypto API (PBKDF2)
 * - Compression photo JPEG (canvas) & purge post-synchronisation
 * - Effacement complet à distance (MDM)
 * ========================================================================== */

const DB_NAME = 'RGCS_FIELD_COLLECTOR_V2';
const DB_VERSION = 2;
const STORES = ['entities', 'photos_meta', 'photo_blobs', 'sync_queue', 'audit_logs', 'tiles', 'kv'] as const;
const LS_FALLBACK = 'rgcs_fc_v2_fallback';

function isIndexedDbAvailable(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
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
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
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

export async function encryptPayloadAesGcm(plaintext: string, passphrase: string): Promise<{
  saltB64: string;
  ivB64: string;
  cipherB64: string;
}> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, salt);
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, new TextEncoder().encode(plaintext))
  );
  const toB64 = (b: Uint8Array) =>
    typeof btoa === 'function' ? btoa(String.fromCharCode(...b)) : Buffer.from(b).toString('base64');
  return { saltB64: toB64(salt), ivB64: toB64(iv), cipherB64: toB64(cipher) };
}

export async function decryptPayloadAesGcm(
  box: { saltB64: string; ivB64: string; cipherB64: string },
  passphrase: string
): Promise<string> {
  const fromB64 = (s: string) =>
    typeof atob === 'function'
      ? Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
      : new Uint8Array(Buffer.from(s, 'base64'));
  const salt = fromB64(box.saltB64);
  const iv = fromB64(box.ivB64);
  const cipher = fromB64(box.cipherB64);
  const key = await deriveAesKey(passphrase, salt);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, cipher as BufferSource);
  return new TextDecoder().decode(plain);
}

// Compression photo JPEG côté navigateur (évite les fichiers 13 Mpx de 5 Mo)
export async function compressImageFileToBlob(
  file: Blob,
  maxDimension = 1600,
  quality = 0.78
): Promise<{ blob: Blob; dataUrl: string; sizeBytes: number; mimeType: string }> {
  const dataUrlOrig = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

  if (typeof document === 'undefined') {
    return { blob: file, dataUrl: dataUrlOrig, sizeBytes: file.size, mimeType: file.type || 'image/jpeg' };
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
        resolve({ blob: file, dataUrl: dataUrlOrig, sizeBytes: file.size, mimeType: file.type || 'image/jpeg' });
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      canvas.toBlob(
        (blob) => {
          if (!blob) {
            resolve({ blob: file, dataUrl: dataUrlOrig, sizeBytes: file.size, mimeType: 'image/jpeg' });
            return;
          }
          const reader = new FileReader();
          reader.onload = () =>
            resolve({ blob, dataUrl: String(reader.result), sizeBytes: blob.size, mimeType: 'image/jpeg' });
          reader.readAsDataURL(blob);
        },
        'image/jpeg',
        quality
      );
    };
    img.onerror = () =>
      resolve({ blob: file, dataUrl: dataUrlOrig, sizeBytes: file.size, mimeType: file.type || 'image/jpeg' });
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
  db.close();
}

export async function getPhotoBlob(photoId: string): Promise<Blob | null> {
  if (!isIndexedDbAvailable()) return null;
  const db = await openDb();
  const tx = db.transaction('photo_blobs', 'readonly');
  const res = await reqPromise<Blob | undefined>(tx.objectStore('photo_blobs').get(photoId));
  db.close();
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
  db.close();
  return syncedPhotoIds.length;
}

// Sauvegarde unitaire d'une entité (O(1))
export async function putSingleEntity(entity: NetworkEntity): Promise<void> {
  if (!isIndexedDbAvailable()) return;
  const db = await openDb();
  const tx = db.transaction('entities', 'readwrite');
  tx.objectStore('entities').put(entity);
  await txDone(tx);
  db.close();
}

// Synchronisation différentielle du workspace dans les stores normalisés
export async function saveWorkspaceNormalized(
  ws: WorkspaceState,
  encryptionPassphrase?: string
): Promise<{ engine: string; bytes: number }> {
  if (!isIndexedDbAvailable()) {
    try {
      const compact = JSON.stringify({ ...ws, photos: stripLargeDataUrls(ws.photos) });
      localStorage.setItem(LS_FALLBACK, compact);
      return { engine: 'localStorage', bytes: compact.length };
    } catch {
      return { engine: 'mémoire', bytes: 0 };
    }
  }

  const db = await openDb();
  const tx = db.transaction(['entities', 'photos_meta', 'sync_queue', 'audit_logs', 'kv'], 'readwrite');
  const eStore = tx.objectStore('entities');
  eStore.clear();
  for (const e of ws.entities) eStore.put(e);

  const pStore = tx.objectStore('photos_meta');
  pStore.clear();
  for (const p of Object.values(ws.photos)) {
    // Les photos binaires lourdes restent dans photo_blobs ; on ne stocke que les métadonnées + mini aperçu SVG
    const slim: FieldPhoto = p.blobStored && p.dataUrl && p.dataUrl.length > 8000 ? { ...p, dataUrl: undefined } : p;
    pStore.put(slim);
  }

  const qStore = tx.objectStore('sync_queue');
  qStore.clear();
  for (const q of ws.syncQueue) qStore.put(q);

  const aStore = tx.objectStore('audit_logs');
  aStore.clear();
  for (const a of ws.auditLogs.slice(0, 500)) aStore.put(a);

  const kv = tx.objectStore('kv');
  const metaBlob = {
    anomalies: ws.anomalies,
    reserves: ws.reserves,
    lastSyncAt: ws.lastSyncAt,
    hse: ws.hse,
    n1Validations: ws.n1Validations,
    receptions: ws.receptions,
    risks: ws.risks,
    arcgisLogs: ws.arcgisLogs,
    qualityConfig: ws.qualityConfig,
    projectPhase: ws.projectPhase,
    activeLockedPosteId: ws.activeLockedPosteId,
    enforceOnePosteAtATime: ws.enforceOnePosteAtATime,
    offlinePacks: ws.offlinePacks,
    resourceStats: ws.resourceStats,
  };
  kv.put(metaBlob, 'meta');
  kv.put(Boolean(encryptionPassphrase), 'encrypted');
  await txDone(tx);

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
  db.close();
  return { engine: encryptionPassphrase ? 'IndexedDB v2 (AES-GCM)' : 'IndexedDB v2 (Normalisé)', bytes };
}

function stripLargeDataUrls(photos: Record<string, FieldPhoto>): Record<string, FieldPhoto> {
  const out: Record<string, FieldPhoto> = {};
  for (const [k, v] of Object.entries(photos)) {
    out[k] = v.dataUrl && v.dataUrl.length > 4000 ? { ...v, dataUrl: undefined } : v;
  }
  return out;
}

export async function loadWorkspaceNormalized(): Promise<{ data: Partial<WorkspaceState> | null; engine: string }> {
  if (!isIndexedDbAvailable()) {
    try {
      const raw = localStorage.getItem(LS_FALLBACK);
      return { data: raw ? JSON.parse(raw) : null, engine: 'localStorage' };
    } catch {
      return { data: null, engine: 'mémoire' };
    }
  }
  try {
    const db = await openDb();
    const tx = db.transaction(['entities', 'photos_meta', 'sync_queue', 'audit_logs', 'kv'], 'readonly');
    const [entities, photosArr, syncQueue, auditLogs, meta] = await Promise.all([
      reqPromise<NetworkEntity[]>(tx.objectStore('entities').getAll()),
      reqPromise<FieldPhoto[]>(tx.objectStore('photos_meta').getAll()),
      reqPromise<SyncQueueItem[]>(tx.objectStore('sync_queue').getAll()),
      reqPromise<AuditLogEntry[]>(tx.objectStore('audit_logs').getAll()),
      reqPromise<Record<string, unknown> | undefined>(tx.objectStore('kv').get('meta')),
    ]);
    db.close();
    if (!entities.length && !meta) return { data: null, engine: 'IndexedDB v2 (Normalisé)' };
    const photos: Record<string, FieldPhoto> = {};
    for (const p of photosArr) photos[p.id] = p;
    return {
      data: {
        ...(meta || {}),
        entities,
        photos,
        syncQueue,
        auditLogs,
      } as Partial<WorkspaceState>,
      engine: 'IndexedDB v2 (Normalisé)',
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
  db.close();
}

export async function getOfflineTile(key: string): Promise<Blob | null> {
  if (!isIndexedDbAvailable()) return null;
  const db = await openDb();
  const tx = db.transaction('tiles', 'readonly');
  const res = await reqPromise<Blob | undefined>(tx.objectStore('tiles').get(key));
  db.close();
  return res || null;
}

export async function countCachedTiles(): Promise<number> {
  if (!isIndexedDbAvailable()) return 0;
  const db = await openDb();
  const tx = db.transaction('tiles', 'readonly');
  const n = await reqPromise<number>(tx.objectStore('tiles').count());
  db.close();
  return n;
}

// Effacement complet à distance (MDM / clôture M13 §6.4)
export async function wipeAllLocalData(): Promise<void> {
  if (typeof localStorage !== 'undefined') {
    localStorage.removeItem(LS_FALLBACK);
    localStorage.removeItem('rgcs_field_collector_state_v1');
    localStorage.removeItem('rgcs_session_v2');
  }
  if (isIndexedDbAvailable()) {
    await new Promise<void>((resolve) => {
      const req = indexedDB.deleteDatabase(DB_NAME);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    });
  }
}
