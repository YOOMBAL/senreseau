import type { SerializedBloomFilter } from '../domain/bloomFilter';
import type {
  AuditLogEntry,
  CrsCode,
  NetworkEntity,
  N1PosteValidation,
  PosteReceptionRecord,
  QualityConfig,
  UserSession,
} from '../domain/types';

/* ============================================================================
 * Client HTTP API backend (URLs relatives /api/... proxifiées par Vite)
 * ========================================================================== */

async function apiFetch<T>(
  path: string,
  opts: { method?: string; token?: string | null; body?: unknown } = {}
): Promise<T> {
  const headers: Record<string, string> = {};
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(path, {
    method: opts.method || 'GET',
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text };
  }
  if (!res.ok) {
    const msg = (data as { error?: string })?.error || `HTTP ${res.status}`;
    throw new Error(msg);
  }
  return data as T;
}

export const apiClient = {
  health: () => apiFetch<{ status: string; engine: string; entities: number; serials: number }>('/api/health'),

  login: (username: string, password: string, deviceId: string) =>
    apiFetch<{ token: string; user: Omit<UserSession, 'token' | 'mode' | 'deviceId'> }>('/api/auth/login', {
      method: 'POST',
      body: { username, password, deviceId },
    }),

  acceptCharter: (token: string) =>
    apiFetch<{ charterAccepted: boolean; charterAcceptedAt: string }>('/api/auth/charter', {
      method: 'POST',
      token,
    }),

  listUsers: (token: string) =>
    apiFetch<{ users: (Omit<UserSession, 'token' | 'mode' | 'deviceId'> & { revoked: boolean })[] }>('/api/auth/users', { token }),

  revokeUser: (token: string, username: string, revoked = true) =>
    apiFetch<{ ok: boolean }>('/api/auth/revoke', { method: 'POST', token, body: { username, revoked } }),

  pullWorkspace: (token: string) => apiFetch<Record<string, unknown>>('/api/workspace', { token }),

  pushSync: (token: string, payload: Record<string, unknown>) =>
    apiFetch<{
      accepted: number;
      deleted: number;
      conflicts: { id: string; serial: string; existingEntityId: string; delegation: string }[];
      rejected: { id: string; reason: string }[];
      serverTime: string;
    }>('/api/sync/push', { method: 'POST', token, body: payload }),

  uploadPhoto: (
    token: string,
    body: { id: string; fileName: string; mimeType: string; dataBase64: string; capturedAt: string; lat?: number; lon?: number }
  ) => apiFetch<{ id: string; remoteUrl: string; sizeBytes: number }>('/api/photos', { method: 'POST', token, body }),

  validateN1: (token: string, validation: N1PosteValidation) =>
    apiFetch<N1PosteValidation>('/api/n1/validate', { method: 'POST', token, body: validation }),

  transitionReception: (token: string, posteId: string, action: string, record: PosteReceptionRecord) =>
    apiFetch<PosteReceptionRecord>(`/api/receptions/${encodeURIComponent(posteId)}/transition`, {
      method: 'POST',
      token,
      body: { action, record },
    }),

  fetchBloomFilter: (token: string) => apiFetch<SerializedBloomFilter>('/api/dedup/bloom', { token }),

  checkSerial: (token: string, serial: string, exclude?: string) =>
    apiFetch<{ serial: string; exists: boolean; conflict: { entity_id: string; delegation: string } | null }>(
      `/api/dedup/check?serial=${encodeURIComponent(serial)}&exclude=${encodeURIComponent(exclude || '')}`,
      { token }
    ),

  updateQualityConfig: (token: string, cfg: QualityConfig) =>
    apiFetch<QualityConfig>('/api/config/quality', { method: 'PUT', token, body: cfg }),

  fetchAudit: (token: string, limit = 200) =>
    apiFetch<{ items: AuditLogEntry[]; total: number; chainValid: boolean }>(`/api/audit?limit=${limit}`, { token }),

  getMdmStatus: (token: string, deviceId: string) =>
    apiFetch<{ wipeRequired: boolean; reason?: string }>(`/api/mdm/status?deviceId=${encodeURIComponent(deviceId)}`, { token }),

  requestMdmWipe: (token: string, deviceId: string, reason: string) =>
    apiFetch<{ ok: boolean }>('/api/mdm/wipe-device', { method: 'POST', token, body: { deviceId, reason } }),

  ackMdmWipe: (token: string, deviceId: string) =>
    apiFetch<{ ok: boolean }>('/api/mdm/ack-wipe', { method: 'POST', token, body: { deviceId } }),

  async downloadGeoPackage(token: string, crs: CrsCode = 'EPSG:4326', delegation = 'ALL'): Promise<Blob> {
    const res = await fetch(`/api/exports/gpkg?crs=${encodeURIComponent(crs)}&delegation=${encodeURIComponent(delegation)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
    return res.blob();
  },

  async downloadFileGdb(token: string, crs: CrsCode = 'EPSG:4326'): Promise<Blob> {
    const res = await fetch(`/api/exports/gdb?crs=${encodeURIComponent(crs)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
    return res.blob();
  },

  async downloadMbTiles(token: string, name: string, bounds: [number, number, number, number], minZoom: number, maxZoom: number): Promise<Blob> {
    const res = await fetch('/api/tiles/mbtiles', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, bounds, minZoom, maxZoom }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.blob();
  },

  arcgisMockUrl: (token: string) => apiFetch<{ url: string }>('/api/arcgis/mock-url', { token }),
  arcgisProxy: <T>(token: string, op: 'test' | 'schema' | 'pull' | 'push' | 'attachment' | 'replica', body: Record<string, unknown>) =>
    apiFetch<T>(`/api/arcgis/proxy/${op}`, { method: 'POST', token, body }),

  // OGC API Features helper
  ogcCollections: (token: string) => apiFetch<{ collections: { id: string; title: string; links: { href: string }[] }[] }>('/api/ogc/collections', { token }),

  syncEntitiesDelta: async (token: string, entities: NetworkEntity[], deleteIds: string[], deviceId: string) =>
    apiClient.pushSync(token, { entities, deleteIds, deviceId }),
};
