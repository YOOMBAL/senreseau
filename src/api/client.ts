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

async function fetchWithRetry(url: string, init: RequestInit, retries = 3): Promise<Response> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const res = await fetch(url, init);
      if (attempt < retries && (res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504)) {
        const retryAfter = Number(res.headers.get('retry-after') || 0);
        const delayMs = retryAfter > 0 ? Math.min(10000, retryAfter * 1000) : Math.min(8000, 300 * (2 ** attempt) + Math.floor(Math.random() * 200));
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, Math.min(5000, 350 * (2 ** attempt))));
        continue;
      }
      throw lastErr;
    }
  }
  throw lastErr;
}

async function apiFetch<T>(
  path: string,
  opts: { method?: string; token?: string | null; body?: unknown; retry?: boolean } = {}
): Promise<T> {
  const headers: Record<string, string> = {};
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const init: RequestInit = {
    method: opts.method || 'GET',
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  };
  const res = opts.retry ? await fetchWithRetry(resolveApiUrl(path), init) : await fetch(resolveApiUrl(path), init);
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

export interface WorkspacePullParams {
  delegation?: string;
  posteId?: string;
  departId?: string;
  parentId?: string;
  type?: string;
  bbox?: string;
  since?: string;
  cursor?: string;
  limit?: number;
  offset?: number;
  includeMeta?: boolean;
  includeCrm?: boolean;
  paginated?: boolean;
}

export interface PosteSummaryItem {
  id: string;
  type: 'POSTE_HTA_BT' | 'DEPART_BT';
  code: string;
  label: string;
  delegation: string;
  parentId: string | null;
  departCode: string | null;
  lat: number;
  lon: number;
  updatedAt: string;
}

export type AdminUserRecord = Omit<UserSession, 'token' | 'mode' | 'deviceId'> & {
  revoked: boolean;
  createdAt?: string | null;
  updatedAt?: string | null;
};

export interface RolesCatalogResponse {
  roles: {
    code: AuthRole;
    label: string;
    shortLabel: string;
    organization: string;
    description: string;
    requiresSingleDelegation: boolean;
    allowedEntityTypes: string[];
    permissions: string[];
    limits: string[];
    custom?: boolean;
  }[];
  permissions: Record<string, string>;
  delegations: string[];
  posteEntityTypes: string[];
  departEntityTypes: string[];
}

export const apiClient = {
  health: () => apiFetch<{
    status: string;
    engine: string;
    photoBackend?: string;
    entities: number;
    serials: number;
    crmRecords?: number;
    activeConnections?: number;
    memoryMb?: number;
    uptimeSec?: number;
  }>('/api/health'),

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

  changePassword: (token: string, currentPassword: string, newPassword: string) =>
    apiFetch<{ ok: boolean; mustChangePassword: boolean }>('/api/auth/change-password', {
      method: 'POST',
      token,
      body: { currentPassword, newPassword },
    }),

  getRolesCatalog: (token: string) =>
    apiFetch<RolesCatalogResponse>('/api/auth/roles', { token }),

  listUsers: (token: string) =>
    apiFetch<{ users: AdminUserRecord[]; total?: number }>('/api/auth/users', { token }),

  createUser: (
    token: string,
    body: {
      username: string;
      fullName: string;
      role: AuthRole;
      delegation: DelegationCode | 'ALL';
      sd?: string;
      equipeCode?: string;
      organization?: string;
      jobTitle?: string;
      wave?: string;
      mustChangePassword?: boolean;
      extraPermissions?: string[];
      deniedPermissions?: string[];
      password: string;
    }
  ) =>
    apiFetch<{ user: AdminUserRecord }>('/api/auth/users', {
      method: 'POST',
      token,
      body,
    }),

  updateUser: (
    token: string,
    username: string,
    body: Partial<{
      fullName: string;
      role: AuthRole;
      delegation: DelegationCode | 'ALL';
      sd: string | null;
      equipeCode: string | null;
      organization: string | null;
      jobTitle: string | null;
      wave: string | null;
      revoked: boolean;
      mustChangePassword: boolean;
      extraPermissions: string[];
      deniedPermissions: string[];
      password: string;
    }>
  ) =>
    apiFetch<{ user: AdminUserRecord }>(`/api/auth/users/${encodeURIComponent(username)}`, {
      method: 'PUT',
      token,
      body,
    }),

  setWaveRevoked: (token: string, wave: string, revoked: boolean) =>
    apiFetch<{ ok: boolean; wave: string; revoked: boolean; updated: number }>('/api/auth/users/wave', {
      method: 'POST',
      token,
      body: { wave, revoked },
    }),

  revokeUser: (token: string, username: string, revoked = true) =>
    apiFetch<{ ok: boolean }>('/api/auth/revoke', { method: 'POST', token, body: { username, revoked } }),

  fetchPostesSummary: (token: string, delegation?: string, includeDeparts = true) => {
    const qs = new URLSearchParams({ includeDeparts: includeDeparts ? '1' : '0' });
    if (delegation && delegation !== 'ALL') qs.set('delegation', delegation);
    return apiFetch<{ items: PosteSummaryItem[]; total: number; delegation: string }>(`/api/postes?${qs.toString()}`, { token, retry: true });
  },

  fetchEntitiesSummary: (token: string, delegation?: string) => {
    const qs = delegation && delegation !== 'ALL' ? `?delegation=${encodeURIComponent(delegation)}` : '';
    return apiFetch<{ delegation: string; total: number; byType: Record<string, number>; serials: number; photos: number; crmTotal: number; engine: string }>(`/api/entities/summary${qs}`, { token });
  },

  pullWorkspace: (token: string, params?: WorkspacePullParams) => {
    const qs = new URLSearchParams();
    if (params) {
      if (params.delegation && params.delegation !== 'ALL') qs.set('delegation', params.delegation);
      if (params.posteId) qs.set('posteId', params.posteId);
      if (params.departId) qs.set('departId', params.departId);
      if (params.parentId) qs.set('parentId', params.parentId);
      if (params.type) qs.set('type', params.type);
      if (params.bbox) qs.set('bbox', params.bbox);
      if (params.since) qs.set('since', params.since);
      if (params.cursor) qs.set('cursor', params.cursor);
      if (typeof params.limit === 'number') qs.set('limit', String(params.limit));
      if (typeof params.offset === 'number') qs.set('offset', String(params.offset));
      if (params.includeMeta === false) qs.set('includeMeta', '0');
      if (params.includeCrm === false) qs.set('includeCrm', '0');
      if (params.paginated) qs.set('paginated', '1');
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch<Record<string, unknown>>(`/api/workspace${suffix}`, { token, retry: true });
  },

  async pushSync(token: string, payload: Record<string, unknown>): Promise<{
    accepted: number;
    deleted: number;
    conflicts: SyncConflict[];
    rejected: { id: string; reason: string }[];
    versions?: Record<string, number>;
    serverTime: string;
  }> {
    const res = await fetchWithRetry(resolveApiUrl('/api/sync/push'), {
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
  ) => apiFetch<{ id: string; remoteUrl: string; sizeBytes: number; backend?: string }>('/api/photos', { method: 'POST', token, body, retry: true }),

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

  async fetchBloomFilterConditional(token: string, etag?: string | null): Promise<{ notModified: true } | { notModified: false; data: SerializedBloomFilter; etag: string | null }> {
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    if (etag) headers['If-None-Match'] = etag;
    const res = await fetch(resolveApiUrl('/api/dedup/bloom'), { headers });
    if (res.status === 304) return { notModified: true };
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as SerializedBloomFilter;
    return { notModified: false, data, etag: res.headers.get('etag') };
  },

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

  async downloadGeoPackage(token: string, crs: CrsCode = 'EPSG:4326', delegation = 'ALL', posteId?: string): Promise<Blob> {
    const qs = new URLSearchParams({ crs, delegation });
    if (posteId) qs.set('posteId', posteId);
    const res = await fetch(resolveApiUrl(`/api/exports/gpkg?${qs.toString()}`), {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
    return res.blob();
  },

  async downloadGeoJsonStream(token: string, crs: CrsCode = 'EPSG:4326', delegation = 'ALL', posteId?: string): Promise<Blob> {
    const qs = new URLSearchParams({ crs, delegation });
    if (posteId) qs.set('posteId', posteId);
    const res = await fetch(resolveApiUrl(`/api/exports/geojson?${qs.toString()}`), {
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

  // CRM H2MC (réconciliation SQL paginée 2,3M+ — sans téléphone ni donnée financière)
  listCrmRecords: (token: string, params?: { limit?: number; offset?: number; search?: string; delegation?: string }) => {
    const qs = new URLSearchParams();
    if (params?.limit) qs.set('limit', String(params.limit));
    if (params?.offset) qs.set('offset', String(params.offset));
    if (params?.search) qs.set('search', params.search);
    if (params?.delegation && params.delegation !== 'ALL') qs.set('delegation', params.delegation);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch<{ records: CrmSubscriberRecord[]; total?: number; hasMore?: boolean }>(`/api/crm/records${suffix}`, { token });
  },
  fetchCrmReconciliation: (token: string, params?: { status?: string; search?: string; delegation?: string; limit?: number; offset?: number }) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.search) qs.set('search', params.search);
    if (params?.delegation && params.delegation !== 'ALL') qs.set('delegation', params.delegation);
    if (params?.limit) qs.set('limit', String(params.limit));
    if (params?.offset) qs.set('offset', String(params.offset));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch<{
      totalCrm: number;
      totalFieldMeters: number;
      matched: number;
      mismatch: number;
      crmOnly: number;
      fieldOnly: number;
      matchRatePct: number;
      totalFiltered: number;
      hasMore: boolean;
      rows: {
        key: string;
        numeroCompteur: string;
        status: 'MATCHED' | 'MISMATCH' | 'CRM_ONLY' | 'FIELD_ONLY';
        delegation: string;
        detail: string;
        crm?: CrmSubscriberRecord;
        entity?: NetworkEntity;
      }[];
    }>(`/api/crm/reconciliation${suffix}`, { token });
  },
  importCrmRecords: (token: string, records: CrmSubscriberRecord[]) =>
    apiFetch<{ imported: number; total: number; rejectedCount: number }>('/api/crm/import', { method: 'POST', token, body: { records }, retry: true }),

  syncEntitiesDelta: async (token: string, entities: NetworkEntity[], deleteIds: string[], deviceId: string) =>
    apiClient.pushSync(token, { entities, deleteIds, deviceId }),
};
