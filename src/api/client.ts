import type { SerializedBloomFilter } from '../domain/bloomFilter';
import type {
  AuditLogEntry,
  AuthRole,
  CrmSubscriberRecord,
  CrsCode,
  DelegationCode,
  NetworkEntity,
  N1PosteValidation,
  PosteReceptionRecord,
  QualityConfig,
  SyncConflict,
  UserSession,
  WorkforceAssignment,
} from '../domain/types';

/* ============================================================================
 * Client HTTP API backend
 * - Web : URLs relatives /api/... (proxifiées par Vite ou reverse proxy)
 * - Android natif (Capacitor) : surcharge dynamique via setApiBaseUrl() (MDM
 *   MdmPolicy.getManagedConfig) ou VITE_API_BASE_URL
 * ========================================================================== */

let runtimeApiBaseUrl = '';

export function setApiBaseUrl(url: string): void {
  runtimeApiBaseUrl = String(url || '').trim().replace(/\/+$/, '');
}

export function getApiBaseUrl(): string {
  if (runtimeApiBaseUrl) return runtimeApiBaseUrl;
  const envUrl = (import.meta as unknown as { env?: Record<string, string | undefined> })?.env?.VITE_API_BASE_URL;
  return envUrl ? String(envUrl).trim().replace(/\/+$/, '') : '';
}

export function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const base = getApiBaseUrl();
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return base ? `${base}${normalized}` : normalized;
}

async function apiFetch<T>(
  path: string,
  opts: { method?: string; token?: string | null; body?: unknown } = {}
): Promise<T> {
  const headers: Record<string, string> = {};
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(resolveApiUrl(path), {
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

  logout: (token: string) =>
    apiFetch<{ ok: boolean }>('/api/auth/logout', { method: 'POST', token }),

  acceptCharter: (token: string) =>
    apiFetch<{ charterAccepted: boolean; charterAcceptedAt: string }>('/api/auth/charter', {
      method: 'POST',
      token,
    }),

  listUsers: (token: string) =>
    apiFetch<{ users: (Omit<UserSession, 'token' | 'mode' | 'deviceId'> & { revoked: boolean })[] }>('/api/auth/users', { token }),

  createUser: (
    token: string,
    body: { username: string; fullName: string; role: AuthRole; delegation: DelegationCode | 'ALL'; equipeCode?: string; password: string }
  ) =>
    apiFetch<{ user: Omit<UserSession, 'token' | 'mode' | 'deviceId'> & { revoked: boolean } }>('/api/auth/users', {
      method: 'POST',
      token,
      body,
    }),

  revokeUser: (token: string, username: string, revoked = true) =>
    apiFetch<{ ok: boolean }>('/api/auth/revoke', { method: 'POST', token, body: { username, revoked } }),

  pullWorkspace: (token: string) => apiFetch<Record<string, unknown>>('/api/workspace', { token }),

  async pushSync(token: string, payload: Record<string, unknown>): Promise<{
    accepted: number;
    deleted: number;
    conflicts: SyncConflict[];
    rejected: { id: string; reason: string }[];
    versions?: Record<string, number>;
    serverTime: string;
  }> {
    const res = await fetch(resolveApiUrl('/api/sync/push'), {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : {};
    if (!res.ok && !(res.status === 400 && Array.isArray(data.rejected))) {
      throw new Error(data?.error || `HTTP ${res.status}`);
    }
    return {
      accepted: Number(data.accepted || 0),
      deleted: Number(data.deleted || 0),
      conflicts: Array.isArray(data.conflicts) ? data.conflicts : [],
      rejected: Array.isArray(data.rejected) ? data.rejected : [],
      versions: data.versions && typeof data.versions === 'object' ? data.versions : {},
      serverTime: String(data.serverTime || new Date().toISOString()),
    };
  },

  uploadPhoto: (
    token: string,
    body: { id: string; fileName: string; mimeType: string; dataBase64: string; capturedAt: string; lat?: number; lon?: number }
  ) => apiFetch<{ id: string; remoteUrl: string; sizeBytes: number }>('/api/photos', { method: 'POST', token, body }),

  async fetchPhotoBlob(token: string, remoteUrl: string): Promise<Blob> {
    const res = await fetch(resolveApiUrl(remoteUrl), {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.blob();
  },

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
    const res = await fetch(resolveApiUrl(`/api/exports/gpkg?crs=${encodeURIComponent(crs)}&delegation=${encodeURIComponent(delegation)}`), {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
    return res.blob();
  },

  async downloadFileGdb(token: string, crs: CrsCode = 'EPSG:4326'): Promise<Blob> {
    const res = await fetch(resolveApiUrl(`/api/exports/gdb?crs=${encodeURIComponent(crs)}`), {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
    return res.blob();
  },

  async downloadMbTiles(token: string, name: string, bounds: [number, number, number, number], minZoom: number, maxZoom: number): Promise<Blob> {
    const res = await fetch(resolveApiUrl('/api/tiles/mbtiles'), {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, bounds, minZoom, maxZoom }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.blob();
  },

  arcgisMockUrl: (token: string) => apiFetch<{ url: string }>('/api/arcgis/mock-url', { token }),
  arcgisOAuthExchange: (
    token: string,
    body: { portalUrl?: string; clientId: string; code?: string; redirectUri?: string; codeVerifier?: string; refreshToken?: string; useLocalMock?: boolean }
  ) =>
    apiFetch<{ access_token: string; refresh_token?: string; expires_in?: number }>('/api/arcgis/oauth/exchange', {
      method: 'POST',
      token,
      body,
    }),
  arcgisProxy: <T>(token: string, op: 'test' | 'schema' | 'pull' | 'push' | 'attachment' | 'replica', body: Record<string, unknown>) =>
    apiFetch<T>(`/api/arcgis/proxy/${op}`, { method: 'POST', token, body }),

  // OGC API Features helper
  ogcCollections: (token: string) => apiFetch<{ collections: { id: string; title: string; links: { href: string }[] }[] }>('/api/ogc/collections', { token }),

  // Workforce (tournées terrain)
  listAssignments: (token: string) => apiFetch<{ assignments: WorkforceAssignment[] }>('/api/workforce/assignments', { token }),
  saveAssignment: (token: string, assignment: WorkforceAssignment) =>
    apiFetch<{ assignment: WorkforceAssignment }>('/api/workforce/assignments', { method: 'POST', token, body: assignment }),
  updateAssignmentStatus: (token: string, id: string, patch: Partial<WorkforceAssignment>) =>
    apiFetch<{ assignment: WorkforceAssignment }>(`/api/workforce/assignments/${encodeURIComponent(id)}`, { method: 'PUT', token, body: patch }),

  // CRM H2MC (réconciliation Lot 1 / Lot 2 — sans téléphone ni donnée financière)
  listCrmRecords: (token: string) => apiFetch<{ records: CrmSubscriberRecord[] }>('/api/crm/records', { token }),
  importCrmRecords: (token: string, records: CrmSubscriberRecord[]) =>
    apiFetch<{ imported: number; total: number; rejectedCount: number }>('/api/crm/import', { method: 'POST', token, body: { records } }),

  syncEntitiesDelta: async (token: string, entities: NetworkEntity[], deleteIds: string[], deviceId: string) =>
    apiClient.pushSync(token, { entities, deleteIds, deviceId }),
};
