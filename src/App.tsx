import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  ClipboardList,
  Crosshair,
  Database,
  DownloadCloud,
  Flag,
  GitBranch,
  GitCompare,
  HardHat,
  Lock,
  Pentagon,
  Plus,
  Radio,
  RefreshCw,
  Repeat,
  RotateCcw,
  Server,
  ShieldAlert,
  Sun,
  Trash2,
  Unlock,
  UserCheck,
  Wifi,
  WifiOff,
  X,
  Zap,
} from 'lucide-react';
import { apiClient, setApiBaseUrl } from './api/client';
import { ArcGisConnector } from './components/ArcGisConnector';
import { AuthModal } from './components/AuthModal';
import { BarcodeScannerModal } from './components/BarcodeScannerModal';
import { CopilDashboard } from './components/CopilDashboard';
import { CrmReconciliationPanel } from './components/CrmReconciliationPanel';
import { FieldMap } from './components/FieldMap';
import { N2N3ReceptionPanel } from './components/N2N3ReceptionPanel';
import { OfflineTilesModal } from './components/OfflineTilesModal';
import { PhaseBalanceCard } from './components/PhaseBalanceCard';
import { PhotoField } from './components/PhotoField';
import { SmartFormRenderer } from './components/SmartFormRenderer';
import { UtilityNetworkPanel } from './components/UtilityNetworkPanel';
import { WorkforcePanel } from './components/WorkforcePanel';
import { SerialBloomFilter } from './domain/bloomFilter';
import { sessionHasPermission } from './domain/roles';
import {
  ANOMALY_CIRCUITS,
  AUTH_ROLE_LABELS,
  DELEGATIONS,
  DEPART_COLORS,
  HSE_EPI_ITEMS,
  HSE_ESCALATION_CHAIN,
  IDENTIFICATION_METHODS,
  OBJECT_TYPE_MAP,
  OBJECT_TYPES,
  ROLES,
} from './domain/constants';
import {
  averageCoordinates,
  buildEntityIndexes,
  buildSenelecPhotoName,
  computeDepartEngineering,
  containsSenegalPhone,
  deleteEntityCascade,
  findPhoneViolationInEntity,
  formatBytes,
  formatDateTimeFR,
  generateEntityId,
  generateGlobalId,
  getDescendantIds,
  haversineMeters,
  splitPolylineAtPoint,
} from './domain/engineering';
import { evaluateQualityReport } from './domain/qualityRules';
import { createEmptyWorkspace, createSeedWorkspace } from './domain/seed';
import { DEFAULT_SMART_FORMS, mergeArcGisLayerDomains, type SmartFormSchema } from './domain/smartForms';
import {
  computeCentroid,
  computePolygonAreaM2,
  getEntityGeometryType,
  getEntityPhotoIds,
  type TraceResult,
} from './domain/utilityNetwork';
import type {
  AnomalyCircuitId,
  AnomalyRecord,
  AttachmentStatus,
  CrmSubscriberRecord,
  DailyReviewStatus,
  DelegationCode,
  FieldPhoto,
  HseLogEntry,
  NetworkEntity,
  ObjectTypeKey,
  RoleId,
  SyncConflict,
  SyncQueueItem,
  UserSession,
  WorkforceAssignment,
  WorkspaceState,
} from './domain/types';
import {
  buildGnssMetadata,
  getMdmManagedConfig,
  getOrCreateDeviceId,
  watchRealGnss,
  type LiveGpsReading,
} from './native/androidBridge';
import {
  blobToBase64,
  dataUrlToBase64,
  getPhotoBlob,
  loadWorkspaceNormalized,
  purgeSyncedPhotoBlobs,
  saveWorkspaceNormalized,
  wipeAllLocalData,
} from './storage/normalizedDb';

const ALLOW_OFFLINE_DEMO = Boolean(
  import.meta.env?.DEV ||
  (import.meta as unknown as { env?: Record<string, string | undefined> })?.env?.VITE_ENABLE_DEMO_SESSION === 'true'
);

const createDefaultWorkspace = (): WorkspaceState =>
  ALLOW_OFFLINE_DEMO ? createSeedWorkspace() : createEmptyWorkspace();

function isHseValidToday(hse: WorkspaceState['hse']): boolean {
  if (!hse?.validated || !hse.validatedAt) return false;
  return String(hse.validatedAt).slice(0, 10) === new Date().toISOString().slice(0, 10);
}

function mergeByIdClient<T extends { id: string; updatedAt?: string; createdAt?: string; timestamp?: string; validatedAt?: string }>(
  local: T[],
  remote: T[]
): T[] {
  const map = new Map<string, T>();
  for (const item of local) map.set(item.id, item);
  for (const item of remote) {
    const cur = map.get(item.id);
    const curTs = cur?.updatedAt || cur?.createdAt || cur?.timestamp || cur?.validatedAt || '';
    const inTs = item.updatedAt || item.createdAt || item.timestamp || item.validatedAt || '';
    if (!cur || !curTs || inTs >= curTs) map.set(item.id, item);
  }
  return Array.from(map.values());
}

const ROLE_ICONS: Record<RoleId, React.ComponentType<{ className?: string }>> = {
  poste: Zap,
  depart: GitBranch,
  qualite: ClipboardCheck,
  arcgis_copil: Server,
};

interface CaptureDraft {
  id: string;
  type: ObjectTypeKey;
  label: string;
  delegation: DelegationCode;
  parentId: string;
  attachmentStatus: AttachmentStatus;
  lat: number;
  lon: number;
  altitudeM: number | null;
  geometryType?: 'Point' | 'LineString' | 'Polygon';
  coords?: [number, number][];
  photo: FieldPhoto | null;
  photos: FieldPhoto[];
  attrs: Record<string, unknown>;
}

export default function App() {
  const deviceId = useMemo(() => getOrCreateDeviceId(), []);
  const [hydrated, setHydrated] = useState(false);
  const [storageEngine, setStorageEngine] = useState('IndexedDB v2');
  const [storageBytes, setStorageBytes] = useState(0);
  const [ws, setWs] = useState<WorkspaceState>(() => createDefaultWorkspace());
  const [smartForms, setSmartForms] = useState<Record<ObjectTypeKey, SmartFormSchema>>(DEFAULT_SMART_FORMS);
  const [encryptionPassphrase, setEncryptionPassphrase] = useState('');
  const [vaultLocked, setVaultLocked] = useState(false);
  const [unlockInput, setUnlockInput] = useState('');
  const [unlockError, setUnlockError] = useState('');
  const [mdmAllowExport, setMdmAllowExport] = useState<boolean | null>(null);
  const [syncIssues, setSyncIssues] = useState<{
    conflicts: SyncConflict[];
    rejected: { id: string; reason: string }[];
  } | null>(null);

  // Session nominative (en prod : connexion JWT obligatoire ; en dev/preview : démo locale admin.sig autorisée)
  const [session, setSession] = useState<UserSession | null>(() => {
    try {
      const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('rgcs_session_v2') : null;
      if (saved) {
        const parsed = JSON.parse(saved) as UserSession;
        if (!ALLOW_OFFLINE_DEMO && (parsed.mode !== 'BACKEND' || !parsed.token || !parsed.charterAccepted)) {
          return null;
        }
        return parsed;
      }
    } catch { /* ignore */ }
    if (!ALLOW_OFFLINE_DEMO) return null;
    return {
      username: 'admin.sig',
      fullName: 'Administrateur SIG / DSI (Démo)',
      role: 'ADMIN_SIG',
      delegation: 'ALL',
      token: null,
      charterAccepted: true,
      charterAcceptedAt: new Date().toISOString(),
      mode: 'OFFLINE_LOCAL',
      deviceId,
    };
  });
  const activeSession: UserSession = session || {
    username: 'invite',
    fullName: 'Authentification requise',
    role: 'AGENT_DEPART',
    delegation: 'Dakar',
    token: null,
    charterAccepted: false,
    mode: 'OFFLINE_LOCAL',
    deviceId,
  };
  const [backendReachable, setBackendReachable] = useState(false);
  const [bloomFilter, setBloomFilter] = useState<SerialBloomFilter | null>(null);
  const [serverSerialCheck, setServerSerialCheck] = useState<string | null>(null);
  const [gpsAvgCount, setGpsAvgCount] = useState<number | null>(null);
  const liveGpsRef = useRef<LiveGpsReading | null>(null);

  // UI state
  const [activeRole, setActiveRole] = useState<RoleId>('depart');
  const [adminTab, setAdminTab] = useState<'copil' | 'arcgis' | 'workforce' | 'crm'>('copil');
  const [isOnline, setIsOnline] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncProgress, setSyncProgress] = useState<string | null>(null);
  const [posteVisibleCount, setPosteVisibleCount] = useState(100);
  const bloomEtagRef = useRef<string | null>(null);
  const [gnssFallbackM, setGnssFallbackM] = useState(2.1);
  const [liveGps, setLiveGps] = useState<LiveGpsReading | null>(null);
  liveGpsRef.current = liveGps;
  const [sunlightMode, setSunlightMode] = useState(false);
  const [panelOpen, setPanelOpen] = useState(true);
  const [layoutTick, setLayoutTick] = useState(0);

  // Sélections terrain
  const [selectedEntityId, setSelectedEntityId] = useState<string | null>(null);
  const [posteSearch, setPosteSearch] = useState('');
  const [posteDelFilter, setPosteDelFilter] = useState<string>('Toutes');
  const [selectedPosteId, setSelectedPosteId] = useState<string>('PST-DKR-001');
  const [departDelFilter, setDepartDelFilter] = useState<DelegationCode>('Dakar');
  const [selectedDepartId, setSelectedDepartId] = useState<string>('DEP-DKR-001-D2');

  // Capture & rafale
  const [captureMode, setCaptureMode] = useState<{ type: ObjectTypeKey; geomOverride?: 'Polygon' } | null>(null);
  const [draftCoords, setDraftCoords] = useState<[number, number][]>([]);
  const [captureForm, setCaptureForm] = useState<CaptureDraft | null>(null);
  const [activeTrace, setActiveTrace] = useState<TraceResult | null>(null);
  const [showWorkforceModal, setShowWorkforceModal] = useState(false);
  const [burstMode, setBurstMode] = useState(false);
  const [burstCount, setBurstCount] = useState(0);
  const [scannerField, setScannerField] = useState<string | null>(null);

  // Nouveau départ dans Équipe Poste
  const [newDepartOpen, setNewDepartOpen] = useState(false);
  const [newDepartDraft, setNewDepartDraft] = useState({ label: '', quartier: '', methode: IDENTIFICATION_METHODS[0], etiquette: '', modePose: 'aérien' as 'aérien' | 'souterrain' });

  // Modales
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [showHseModal, setShowHseModal] = useState(false);
  const [showOfflineModal, setShowOfflineModal] = useState(false);
  const [anomalyTarget, setAnomalyTarget] = useState<NetworkEntity | null>(null);
  const [anomalyDraft, setAnomalyDraft] = useState({ circuit: 'SECURITE' as AnomalyCircuitId, motif: ANOMALY_CIRCUITS.SECURITE.motifs[0], observation: '' });
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; tone: 'info' | 'success' | 'error' } | null>(null);
  const toastTimer = useRef<number | null>(null);

  const mapViewRef = useRef<{ center: [number, number]; zoom: number; basemap?: string; presetId?: string }>({ center: [14.6845, -17.4505], zoom: 16, presetId: 'dakar_medina' });
  const [flyTarget, setFlyTarget] = useState<{ lat: number; lon: number; zoom: number; ts: number } | null>(null);

  const showToast = useCallback((message: string, tone: 'info' | 'success' | 'error' = 'info') => {
    setToast({ message, tone });
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 4000);
  }, []);

  // Hydratation IndexedDB v2 normalisée (détecte aussi un coffre chiffré AES-GCM 256)
  useEffect(() => {
    let active = true;
    loadWorkspaceNormalized().then(({ data, engine, locked }) => {
      if (!active) return;
      setStorageEngine(engine);
      if (locked) {
        setVaultLocked(true);
        return;
      }
      if (data && Array.isArray(data.entities)) {
        if (data.entities.length > 0 || !ALLOW_OFFLINE_DEMO) {
          setWs({ ...createEmptyWorkspace(), ...data });
        }
      }
      setHydrated(true);
    });
    return () => { active = false; };
  }, []);

  // Sauvegarde normalisée différentielle debounced (avec chiffrement AES-GCM si phrase active)
  useEffect(() => {
    if (!hydrated || vaultLocked) return undefined;
    const t = window.setTimeout(() => {
      saveWorkspaceNormalized(ws, encryptionPassphrase || undefined).then(({ engine, bytes }) => {
        setStorageEngine(engine);
        setStorageBytes(bytes);
      });
    }, 700);
    return () => window.clearTimeout(t);
  }, [hydrated, vaultLocked, ws, encryptionPassphrase]);

  // Configuration MDM Android Enterprise, ping API backend, callback OAuth2 PKCE & écoute GNSS réelle
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const st = sessionStorage.getItem('rgcs_pkce_state');
      if (params.get('code') && st && params.get('state') === st) {
        setActiveRole('arcgis_copil');
        setAdminTab('arcgis');
      }
    }
    getMdmManagedConfig().then(async (cfg) => {
      if (cfg) {
        if (cfg.apiBaseUrl) setApiBaseUrl(cfg.apiBaseUrl);
        setMdmAllowExport(cfg.allowExport);
        if (cfg.maxRemoteDistanceM > 0) {
          setWs((p) => ({ ...p, qualityConfig: { ...p.qualityConfig, maxRemoteDistanceM: cfg.maxRemoteDistanceM } }));
        }
        if (cfg.remoteWipe) {
          await wipeAllLocalData();
          setWs(createEmptyWorkspace());
          setSession(null);
          showToast('Effacement local exécuté sur ordre MDM (app_restrictions).', 'error');
        }
      }
      apiClient.health().then(() => setBackendReachable(true)).catch(() => setBackendReachable(false));
    });
    let stop: (() => void) | null = null;
    watchRealGnss(
      (reading) => setLiveGps(reading),
      () => { /* repli silencieux vers saisie manuelle */ }
    ).then((fn) => { stop = fn; });
    return () => { stop?.(); };
  }, [showToast]);

  const refreshBloomFilter = useCallback(async (tok: string) => {
    const res = await apiClient.fetchBloomFilterConditional(tok, bloomEtagRef.current);
    if (!res.notModified) {
      bloomEtagRef.current = res.etag;
      setBloomFilter(SerialBloomFilter.deserialize(res.data));
    }
  }, []);

  // Vérification MDM remote wipe & téléchargement filtre de Bloom (ETag 304) à la connexion JWT
  useEffect(() => {
    if (!activeSession.token) return;
    refreshBloomFilter(activeSession.token).catch(() => {});
    apiClient.getMdmStatus(activeSession.token, deviceId)
      .then(async (st) => {
        if (st.wipeRequired) {
          await wipeAllLocalData();
          await apiClient.ackMdmWipe(activeSession.token!, deviceId).catch(() => {});
          setWs(createEmptyWorkspace());
          setSession(null);
          showToast(`Ordre d'effacement MDM exécuté : ${st.reason || 'sécurité'}.`, 'error');
        }
      })
      .catch(() => {});
  }, [activeSession.token, deviceId, showToast, refreshBloomFilter]);

  useEffect(() => { setLayoutTick((t) => t + 1); }, [activeRole, panelOpen, selectedEntityId, captureForm, showHseModal, showOfflineModal]);

  // Index O(n) précalculés
  const indexes = useMemo(() => buildEntityIndexes(ws.entities), [ws.entities]);
  const existingIds = useMemo(() => new Set(ws.entities.map((e) => e.id)), [ws.entities]);
  const existingSerials = useMemo(() => {
    const s = new Set<string>();
    for (const e of ws.entities) {
      if (e.type === 'COMPTEUR' && e.attrs?.numeroSerie) s.add(String(e.attrs.numeroSerie).trim().toUpperCase());
    }
    return s;
  }, [ws.entities]);

  const errorEntityIds = useMemo(() => {
    const ids = new Set<string>();
    for (const d of DELEGATIONS) {
      const r = evaluateQualityReport({ delegation: d.code, posteId: 'ALL', entities: ws.entities, photos: ws.photos, config: ws.qualityConfig, indexes });
      for (const err of r.blockingErrors) ids.add(err.entityId);
    }
    return ids;
  }, [ws.entities, ws.photos, ws.qualityConfig, indexes]);

  const appendAuditLocal = useCallback((action: string, targetType: string, targetId: string, summary: string) => {
    setWs((prev) => ({
      ...prev,
      auditLogs: [
        { id: `AUD-${Date.now()}-${Math.floor(Math.random() * 999)}`, timestamp: new Date().toISOString(), actor: activeSession.username, role: activeSession.role, action, targetType, targetId, summary, deviceId },
        ...prev.auditLogs.slice(0, 499),
      ],
    }));
  }, [activeSession.username, activeSession.role, deviceId]);

  const enqueueSync = useCallback((type: SyncQueueItem['type'], target: string, summary: string) => {
    setWs((prev) => ({
      ...prev,
      syncQueue: [{ id: `SQ-${Date.now()}-${Math.floor(Math.random() * 999)}`, type, target, summary, timestamp: new Date().toISOString(), status: 'PENDING' }, ...prev.syncQueue],
    }));
  }, []);

  const flyTo = useCallback((lat: number, lon: number, zoom = 17) => {
    setFlyTarget({ lat, lon, zoom, ts: Date.now() });
  }, []);

  // Récupération (Pull) paginée/delta/scopée par poste avec fusion non destructive (2 000 objets/page)
  const handlePullServer = useCallback(async (overrideToken?: string, silentIfEmpty = false, forceIds?: Set<string>, options?: { posteId?: string; full?: boolean }) => {
    const tok = overrideToken || activeSession.token;
    if (!tok) {
      if (!silentIfEmpty) showToast('Connectez-vous au backend JWT pour récupérer les données serveur.', 'info');
      return;
    }
    setIsSyncing(true);
    setSyncProgress('Pull…');
    try {
      type PullPayload = {
        entities?: NetworkEntity[];
        photos?: FieldPhoto[] | Record<string, FieldPhoto>;
        anomalies?: AnomalyRecord[];
        reserves?: WorkspaceState['reserves'];
        risks?: WorkspaceState['risks'];
        hseLogs?: HseLogEntry[];
        assignments?: WorkforceAssignment[];
        crmRecords?: CrmSubscriberRecord[];
        n1Validations?: WorkspaceState['n1Validations'];
        receptions?: WorkspaceState['receptions'];
        qualityConfig?: WorkspaceState['qualityConfig'] | null;
        meta?: { totalEntities?: number; hasMore?: boolean; nextCursor?: string | null };
        serverTime?: string;
      };
      const targetPosteId = options?.posteId || (ws.enforceOnePosteAtATime && ws.activeLockedPosteId && !options?.full ? ws.activeLockedPosteId : undefined);
      const isDelta = !options?.full && !forceIds?.size && !targetPosteId && Boolean(ws.lastSyncAt && ws.entities.length > 0);
      const allRemoteEntities: NetworkEntity[] = [];
      const allRemotePhotos: FieldPhoto[] = [];
      let firstPage: PullPayload = {};
      let cursor: string | undefined;
      let pageNum = 0;
      const PAGE_LIMIT = 2000;
      const MAX_PAGES = 250; // garde-fou mémoire navigateur (500 000 objets par pull ; la base serveur est sans plafond)
      let truncatedByCap = false;

      while (pageNum < MAX_PAGES) {
        pageNum += 1;
        const page = await apiClient.pullWorkspace(tok, {
          paginated: true,
          limit: PAGE_LIMIT,
          cursor,
          since: isDelta ? ws.lastSyncAt || undefined : undefined,
          posteId: targetPosteId,
          includeMeta: pageNum === 1,
          includeCrm: pageNum === 1,
        }) as PullPayload;
        if (pageNum === 1) firstPage = page;
        const ents = Array.isArray(page.entities) ? page.entities : [];
        allRemoteEntities.push(...ents);
        const phs = Array.isArray(page.photos)
          ? page.photos
          : page.photos && typeof page.photos === 'object'
            ? Object.values(page.photos)
            : [];
        allRemotePhotos.push(...phs);
        const total = firstPage.meta?.totalEntities;
        if (total && total > PAGE_LIMIT) {
          setSyncProgress(`Pull ${allRemoteEntities.length.toLocaleString('fr-FR')} / ${total.toLocaleString('fr-FR')}…`);
        }
        if (!page.meta?.hasMore || !page.meta?.nextCursor) break;
        if (pageNum >= MAX_PAGES) {
          truncatedByCap = true;
          break;
        }
        cursor = page.meta.nextCursor;
        await new Promise((r) => window.setTimeout(r, 0));
      }

      const remoteHseLogs = Array.isArray(firstPage.hseLogs) ? firstPage.hseLogs : [];
      if (silentIfEmpty && allRemoteEntities.length === 0 && remoteHseLogs.length === 0) return;

      setWs((prev) => {
        const dirtySet = new Set(prev.dirtyIds || []);
        const deletedSet = new Set(prev.deletedIds || []);
        const map = new Map(prev.entities.map((e) => [e.id, e]));
        for (const re of allRemoteEntities) {
          if (deletedSet.has(re.id)) continue;
          const local = map.get(re.id);
          const isForced = Boolean(forceIds?.has(re.id));
          if (!local || isForced || (!dirtySet.has(re.id) && (re.version || 0) >= (local.version || 0))) {
            map.set(re.id, re);
          }
        }
        const nextPhotos = { ...prev.photos };
        for (const rp of allRemotePhotos) {
          if (!rp?.id) continue;
          const cur = nextPhotos[rp.id];
          nextPhotos[rp.id] = cur
            ? { ...rp, ...cur, remoteUrl: rp.remoteUrl || `/api/photos/${encodeURIComponent(rp.id)}` }
            : { ...rp, remoteUrl: rp.remoteUrl || `/api/photos/${encodeURIComponent(rp.id)}` };
        }
        return {
          ...prev,
          entities: Array.from(map.values()),
          dirtyIds: forceIds ? (prev.dirtyIds || []).filter((id) => !forceIds.has(id)) : prev.dirtyIds,
          photos: nextPhotos,
          anomalies: mergeByIdClient(prev.anomalies, Array.isArray(firstPage.anomalies) ? firstPage.anomalies : []),
          reserves: mergeByIdClient(prev.reserves, Array.isArray(firstPage.reserves) ? firstPage.reserves : []),
          risks: mergeByIdClient(prev.risks, Array.isArray(firstPage.risks) ? firstPage.risks : []),
          hseLogs: mergeByIdClient(prev.hseLogs || [], remoteHseLogs),
          assignments: mergeByIdClient(prev.assignments || [], Array.isArray(firstPage.assignments) ? firstPage.assignments : []),
          crmRecords: Array.isArray(firstPage.crmRecords) && firstPage.crmRecords.length
            ? mergeByIdClient(prev.crmRecords || [], firstPage.crmRecords)
            : prev.crmRecords,
          n1Validations: { ...prev.n1Validations, ...(firstPage.n1Validations || {}) },
          receptions: { ...prev.receptions, ...(firstPage.receptions || {}) },
          qualityConfig: firstPage.qualityConfig || prev.qualityConfig,
          lastSyncAt: firstPage.serverTime || prev.lastSyncAt,
        };
      });
      const modeLabel = targetPosteId ? `poste ${targetPosteId}` : isDelta ? 'delta' : 'complet';
      const capNote = truncatedByCap ? ' · Plafond mémoire navigateur atteint (filtrez par poste actif pour charger le reste).' : '';
      showToast(`Pull ${modeLabel} OK : ${allRemoteEntities.length.toLocaleString('fr-FR')} objet(s), ${allRemotePhotos.length} photo(s) (${pageNum} page${pageNum > 1 ? 's' : ''})${capNote}`, truncatedByCap ? 'info' : 'success');
    } catch (e) {
      if (!silentIfEmpty) showToast(`Erreur pull serveur : ${(e as Error).message}`, 'error');
    } finally {
      setSyncProgress(null);
      setIsSyncing(false);
    }
  }, [activeSession.token, showToast, ws.enforceOnePosteAtATime, ws.activeLockedPosteId, ws.lastSyncAt, ws.entities.length]);

  // Synchronisation bidirectionnelle haute capacité (upload photos en parallèle ×5 + push par lots de 500 + purge blobs + Bloom ETag)
  const handleSyncNow = async () => {
    if (!isOnline) {
      showToast('Mode hors-ligne actif : les modifications restent dans la file sécurisée.', 'info');
      return;
    }
    if (!activeSession.token) {
      showToast('Connectez-vous au backend JWT (bouton compte) pour synchroniser vers le serveur.', 'info');
      return;
    }
    if (!sessionHasPermission(activeSession, 'sync:push') && !sessionHasPermission(activeSession, 'n3:decide') && !sessionHasPermission(activeSession, 'workforce:manage')) {
      setIsSyncing(true);
      setSyncProgress('Actualisation lecture seule…');
      try {
        await handlePullServer(activeSession.token, true);
        showToast('Profil en lecture seule : données serveur actualisées (aucun envoi sortant).', 'info');
      } finally {
        setIsSyncing(false);
        setSyncProgress('');
      }
      return;
    }
    const tok = activeSession.token;
    setIsSyncing(true);
    setSyncProgress('Préparation…');
    try {
      // 1. Upload des photos binaires en parallèle borné (5 simultanées)
      const pendingPhotos = Object.values(ws.photos).filter((ph) => !ph.remoteUrl);
      let uploadedPhotos = 0;
      const uploadedMap: Record<string, string> = {};
      const failedPhotoIds = new Set<string>();
      const PHOTO_CONCURRENCY = 5;
      let photoCursor = 0;
      const uploadWorker = async () => {
        while (photoCursor < pendingPhotos.length) {
          const ph = pendingPhotos[photoCursor];
          photoCursor += 1;
          let b64 = '';
          if (ph.blobStored) {
            const blob = await getPhotoBlob(ph.id).catch(() => null);
            if (blob) b64 = await blobToBase64(blob);
          }
          if (!b64 && ph.dataUrl) b64 = dataUrlToBase64(ph.dataUrl);
          if (!b64) continue;
          try {
            const up = await apiClient.uploadPhoto(tok, {
              id: ph.id,
              fileName: ph.fileName,
              mimeType: ph.mimeType || 'image/jpeg',
              dataBase64: b64,
              capturedAt: ph.capturedAt,
              lat: ph.lat,
              lon: ph.lon,
            });
            uploadedMap[ph.id] = up.remoteUrl;
            uploadedPhotos += 1;
            setSyncProgress(`Photos ${uploadedPhotos}/${pendingPhotos.length}…`);
          } catch {
            failedPhotoIds.add(ph.id);
          }
        }
      };
      if (pendingPhotos.length > 0) {
        setSyncProgress(`Photos 0/${pendingPhotos.length}…`);
        await Promise.all(Array.from({ length: Math.min(PHOTO_CONCURRENCY, pendingPhotos.length) }, () => uploadWorker()));
      }

      // 2. Push delta par lots de 500 entités (évite les timeouts 4G & payloads géants)
      const dirtySet = new Set(ws.dirtyIds || []);
      const pendingDeletes = ws.deletedIds || [];
      const entitiesToPush = !ws.lastSyncAt
        ? ws.entities
        : ws.entities.filter((e) => dirtySet.has(e.id));

      const BATCH_SIZE = 500;
      const totalBatches = Math.max(1, Math.ceil(entitiesToPush.length / BATCH_SIZE));
      let totalAccepted = 0;
      let totalDeleted = 0;
      const allConflicts: SyncConflict[] = [];
      const allRejected: { id: string; reason: string }[] = [];
      const serverVersions: Record<string, number> = {};
      let lastServerTime = new Date().toISOString();

      for (let b = 0; b < totalBatches; b += 1) {
        const chunk = entitiesToPush.slice(b * BATCH_SIZE, (b + 1) * BATCH_SIZE);
        const isLast = b === totalBatches - 1;
        if (totalBatches > 1) setSyncProgress(`Envoi lot ${b + 1}/${totalBatches}…`);
        const res = await apiClient.pushSync(tok, {
          entities: chunk,
          deleteIds: b === 0 ? pendingDeletes : [],
          ...(isLast
            ? {
                anomalies: ws.anomalies,
                reserves: ws.reserves,
                risks: ws.risks,
                hse: ws.hse.validated ? ws.hse : undefined,
                assignments: ws.assignments || [],
                receptions: ws.receptions,
                n1Validations: ws.n1Validations,
                qualityConfig: ws.qualityConfig,
              }
            : {}),
          deviceId,
        });
        totalAccepted += res.accepted;
        totalDeleted += res.deleted;
        allConflicts.push(...res.conflicts);
        allRejected.push(...res.rejected);
        Object.assign(serverVersions, res.versions || {});
        if (res.serverTime) lastServerTime = res.serverTime;
      }

      const rejectedIds = new Set(allRejected.map((r) => r.id));
      const conflictIds = new Set(allConflicts.map((c) => c.id));
      const pendingEntityIds = new Set([...rejectedIds, ...conflictIds]);
      const failedQueueTargets = new Set([...pendingEntityIds, ...failedPhotoIds]);

      // Purge automatique des plus anciens blobs photo déjà synchronisés au-delà de 200 (libère le stockage tablette)
      const allSyncedBlobIds = Object.values(ws.photos)
        .filter((p) => p.blobStored && (p.remoteUrl || uploadedMap[p.id]))
        .sort((a, b) => String(a.capturedAt || '').localeCompare(String(b.capturedAt || '')))
        .map((p) => p.id);
      const toPurgeIds = allSyncedBlobIds.length > 200 ? allSyncedBlobIds.slice(0, allSyncedBlobIds.length - 200) : [];
      if (toPurgeIds.length > 0) await purgeSyncedPhotoBlobs(toPurgeIds).catch(() => 0);
      const purgedSet = new Set(toPurgeIds);

      setWs((prev) => {
        const nextPhotos = { ...prev.photos };
        for (const [pid, url] of Object.entries(uploadedMap)) {
          if (nextPhotos[pid]) nextPhotos[pid] = { ...nextPhotos[pid], remoteUrl: url };
        }
        for (const pid of purgedSet) {
          if (nextPhotos[pid]) nextPhotos[pid] = { ...nextPhotos[pid], blobStored: false, dataUrl: undefined };
        }
        const nextEntities = Object.keys(serverVersions).length
          ? prev.entities.map((e) => (serverVersions[e.id] !== undefined ? { ...e, version: serverVersions[e.id] } : e))
          : prev.entities;
        return {
          ...prev,
          entities: nextEntities,
          photos: nextPhotos,
          deletedIds: pendingDeletes.filter((id) => rejectedIds.has(id)),
          dirtyIds: Array.from(pendingEntityIds),
          syncQueue: prev.syncQueue
            .filter((item) => failedQueueTargets.has(item.target))
            .map((item) => ({ ...item, status: 'FAILED' as const })),
          lastSyncAt: lastServerTime,
        };
      });

      if (allConflicts.length > 0 || allRejected.length > 0) {
        setSyncIssues({ conflicts: allConflicts, rejected: allRejected });
      } else {
        setSyncIssues(null);
      }

      // 3. Rafraîchissement conditionnel du filtre de Bloom inter-équipes (ETag 304)
      await refreshBloomFilter(tok).catch(() => {});

      const hasIssues = allConflicts.length > 0 || allRejected.length > 0 || failedPhotoIds.size > 0;
      const purgeNote = toPurgeIds.length > 0 ? ` · ${toPurgeIds.length} blob(s) local(aux) purgé(s)` : '';
      showToast(
        `Synchro : ${totalAccepted} objet(s), ${uploadedPhotos} photo(s), ${totalDeleted} suppr.${purgeNote}${hasIssues ? ` · ${allConflicts.length} conflit(s), ${allRejected.length} rejet(s)${failedPhotoIds.size ? `, ${failedPhotoIds.size} photo(s) en échec` : ''}` : ''}.`,
        hasIssues ? 'error' : 'success'
      );
    } catch (e) {
      showToast(`Erreur synchro : ${(e as Error).message}`, 'error');
    } finally {
      setSyncProgress(null);
      setIsSyncing(false);
    }
  };

  // Vérification verrou "un poste à la fois" (PDF p. 4, 6, 8)
  const canEditUnderPoste = (parentId: string | null): boolean => {
    if (!ws.enforceOnePosteAtATime || !ws.activeLockedPosteId || !parentId) return true;
    const parent = indexes.entityMap.get(parentId);
    if (!parent) return true;
    const fk = indexes.fkMap.get(parent.id);
    const pid = fk?.ID_POSTE || (parent.type === 'POSTE_HTA_BT' ? parent.id : null);
    if (pid && pid !== ws.activeLockedPosteId) {
      showToast(`Verrou « un poste à la fois » actif sur ${ws.activeLockedPosteId}. Déverrouillez ou changez de poste actif dans Équipe Poste.`, 'error');
      return false;
    }
    return true;
  };

  const openCaptureModal = (
    type: ObjectTypeKey,
    lat: number,
    lon: number,
    coords?: [number, number][],
    snappedToId?: string,
    geometryType?: 'Point' | 'LineString' | 'Polygon'
  ) => {
    const def = OBJECT_TYPE_MAP[type];
    const delegation: DelegationCode = activeRole === 'depart' ? departDelFilter : (posteDelFilter !== 'Toutes' ? posteDelFilter as DelegationCode : 'Dakar');
    let defaultParent = '';
    if (snappedToId) {
      const sn = indexes.entityMap.get(snappedToId);
      if (sn && def.parentTypes.includes(sn.type)) defaultParent = sn.id;
    }
    if (!defaultParent && def.parentTypes.length > 0) {
      if (type === 'COMPTEUR') {
        const sup = ws.entities.find((e) => e.delegation === delegation && (e.type === 'SUPPORT_NICHE' || e.type === 'COFFRET'));
        defaultParent = sup?.id || '';
      } else if (selectedDepartId && def.parentTypes.includes('DEPART_BT')) {
        defaultParent = selectedDepartId;
      } else {
        const cand = ws.entities.find((e) => e.delegation === delegation && def.parentTypes.includes(e.type));
        defaultParent = cand?.id || '';
      }
    }
    const schema = smartForms[type];
    const defaults: Record<string, unknown> = {};
    for (const f of schema.fields) if (f.defaultValue !== undefined) defaults[f.name] = f.defaultValue;

    setCaptureForm({
      id: generateEntityId(type, delegation, existingIds, undefined, deviceId),
      type,
      label: '',
      delegation,
      parentId: defaultParent,
      attachmentStatus: 'CONFIRME',
      lat,
      lon,
      altitudeM: typeof liveGpsRef.current?.altitudeM === 'number' ? liveGpsRef.current.altitudeM : null,
      geometryType: geometryType || def.geom,
      coords,
      photo: null,
      photos: [],
      attrs: defaults,
    });
    setCaptureMode(null);
    setDraftCoords([]);
  };

  const handleMapClick = (lat: number, lon: number, snappedToId?: string) => {
    if (!captureMode) return;
    const def = OBJECT_TYPE_MAP[captureMode.type];
    if (def.geom === 'LineString' || captureMode.geomOverride === 'Polygon') {
      setDraftCoords((prev) => [...prev, [lat, lon]]);
    } else {
      openCaptureModal(captureMode.type, lat, lon, undefined, snappedToId, def.geom);
    }
  };

  const handleFinishDraft = () => {
    if (!captureMode) return;
    const isPoly = captureMode.geomOverride === 'Polygon';
    if (draftCoords.length < (isPoly ? 3 : 2)) return;
    const [cLat, cLon] = isPoly ? computeCentroid(draftCoords) : draftCoords[Math.floor(draftCoords.length / 2)];
    openCaptureModal(captureMode.type, cLat, cLon, draftCoords, undefined, isPoly ? 'Polygon' : 'LineString');
  };

  const handleSaveCapture = () => {
    if (!captureForm) return;
    if (
      (activeRole === 'poste' || activeRole === 'depart') &&
      ws.qualityConfig.enforceHseBeforeCapture !== false &&
      !isHseValidToday(ws.hse)
    ) {
      setShowHseModal(true);
      showToast('Saisie bloquée : validez la checklist HSE journalière avant la collecte terrain (§7.4).', 'error');
      return;
    }
    if (!canEditUnderPoste(captureForm.parentId || null)) return;
    const phoneField = findPhoneViolationInEntity({ label: captureForm.label, attrs: captureForm.attrs });
    if (phoneField) {
      showToast(`Enregistrement bloqué : numéro de téléphone détecté (${phoneField}) — interdit §6.4 CDP.`, 'error');
      return;
    }
    const gnssMeta = buildGnssMetadata({
      clickedLat: captureForm.lat,
      clickedLon: captureForm.lon,
      fallbackPrecisionM: gnssFallbackM,
      liveGps,
    });
    if (
      ws.qualityConfig.enforceRemoteDistance &&
      typeof gnssMeta.offsetFromGpsM === 'number' &&
      gnssMeta.offsetFromGpsM > ws.qualityConfig.maxRemoteDistanceM
    ) {
      showToast(`Saisie bloquée : point à ${gnssMeta.offsetFromGpsM} m de votre position GPS (max ${ws.qualityConfig.maxRemoteDistanceM} m).`, 'error');
      return;
    }
    if (captureForm.type === 'COMPTEUR' && !String(captureForm.attrs.numeroSerie || '').trim()) {
      showToast('Le numéro de compteur (clé commune Lot 1 ANSD) est obligatoire.', 'error');
      return;
    }

    const now = new Date().toISOString();
    const newEntities: NetworkEntity[] = [];
    const newPhotos: Record<string, FieldPhoto> = {};
    let actualParentId: string | null = captureForm.parentId || null;

    // Création automatique Branchement + PDL si compteur posé sur Support/Coffret
    if (captureForm.type === 'COMPTEUR' && actualParentId) {
      const p = indexes.entityMap.get(actualParentId);
      if (p && (p.type === 'SUPPORT_NICHE' || p.type === 'COFFRET')) {
        const brcId = generateEntityId('BRANCHEMENT', captureForm.delegation, existingIds, undefined, deviceId);
        const pdlId = generateEntityId('PDL', captureForm.delegation, existingIds, undefined, deviceId);
        newEntities.push({
          id: brcId, globalId: generateGlobalId(), code: brcId, type: 'BRANCHEMENT',
          label: `Branchement ${brcId}`, delegation: captureForm.delegation, sd: p.sd, parentId: p.id,
          attachmentStatus: captureForm.attachmentStatus, lat: (p.lat + captureForm.lat) / 2, lon: (p.lon + captureForm.lon) / 2,
          coords: [[p.lat, p.lon], [captureForm.lat, captureForm.lon]], precisionGps: gnssMeta.precisionM, gnssMeta,
          photoId: null, createdAt: now, createdBy: activeSession.username, updatedAt: now, updatedBy: activeSession.username,
          deviceId, reviewStatus: 'NON_REVU', version: 1,
          attrs: { section: captureForm.attrs.phase === 'Triphasé' ? '4x16' : '2x16', modePose: 'aérien', etatConstate: 'Bon' },
        });
        newEntities.push({
          id: pdlId, globalId: generateGlobalId(), code: pdlId, type: 'PDL',
          label: `PDL ${pdlId}`, delegation: captureForm.delegation, sd: p.sd, parentId: brcId,
          attachmentStatus: captureForm.attachmentStatus, lat: captureForm.lat, lon: captureForm.lon,
          precisionGps: gnssMeta.precisionM, gnssMeta, photoId: null, createdAt: now, createdBy: activeSession.username,
          updatedAt: now, updatedBy: activeSession.username, deviceId, reviewStatus: 'NON_REVU', version: 1,
          attrs: { usage: 'Domestique', etatConstate: 'Bon' },
        });
        actualParentId = pdlId;
      }
    }

    const draftPhotos = captureForm.photos?.length ? captureForm.photos : captureForm.photo ? [captureForm.photo] : [];
    const photoIds: string[] = [];
    for (const ph of draftPhotos) {
      newPhotos[ph.id] = ph;
      photoIds.push(ph.id);
    }
    const photoId: string | null = photoIds[0] || null;

    const parentEnt = actualParentId ? indexes.entityMap.get(actualParentId) : undefined;
    const finalLabel =
      captureForm.type === 'COMPTEUR'
        ? `Compteur ${String(captureForm.attrs.numeroSerie).trim()}`
        : captureForm.label.trim() || `${OBJECT_TYPE_MAP[captureForm.type].label} ${captureForm.id}`;

    const created: NetworkEntity = {
      id: captureForm.id,
      globalId: generateGlobalId(),
      code: captureForm.id,
      type: captureForm.type,
      label: finalLabel,
      delegation: captureForm.delegation,
      sd: (captureForm.attrs.sd as string) || parentEnt?.sd,
      parentId: actualParentId,
      attachmentStatus: captureForm.attachmentStatus,
      geometryType: captureForm.geometryType,
      lat: captureForm.lat,
      lon: captureForm.lon,
      altitudeM: captureForm.altitudeM,
      coords: captureForm.coords,
      precisionGps: gnssMeta.precisionM,
      gnssMeta,
      photoId,
      photoIds: photoIds.length ? photoIds : undefined,
      createdAt: now,
      createdBy: activeSession.username,
      updatedAt: now,
      updatedBy: activeSession.username,
      deviceId,
      reviewStatus: 'NON_REVU',
      version: 1,
      attrs: { ...captureForm.attrs },
    };
    if (created.type === 'DEPART_BT' && !created.attrs.color) {
      created.attrs.color = DEPART_COLORS[ws.entities.filter((e) => e.type === 'DEPART_BT').length % DEPART_COLORS.length];
    }

    newEntities.push(created);
    setWs((prev) => ({
      ...prev,
      entities: [...prev.entities, ...newEntities],
      photos: { ...prev.photos, ...newPhotos },
      dirtyIds: Array.from(new Set([...(prev.dirtyIds || []), ...newEntities.map((x) => x.id)])),
    }));
    enqueueSync('CREATE', created.id, `Création ${created.type} ${created.code}`);
    for (const pid of photoIds) enqueueSync('PHOTO', pid, `Photo ${created.code}`);
    appendAuditLocal('CREATE', created.type, created.id, `Création ${created.label} (${created.attachmentStatus}).`);

    if (captureForm.type === 'COMPTEUR' && burstMode) {
      const next = burstCount + 1;
      setBurstCount(next);
      const nextIds = new Set([...existingIds, ...newEntities.map((x) => x.id)]);
      const phases = ['L1', 'L2', 'L3'];
      const nextPhase = phases[(phases.indexOf(String(captureForm.attrs.phase)) + 1) % 3];
      setCaptureForm((prev) =>
        prev
          ? { ...prev, id: generateEntityId('COMPTEUR', prev.delegation, nextIds, undefined, deviceId), lat: prev.lat + (Math.random() - 0.5) * 0.00004, lon: prev.lon + (Math.random() - 0.5) * 0.00004, photo: null, photos: [], attrs: { ...prev.attrs, numeroSerie: '', phase: nextPhase, observation: '' } }
          : null
      );
      showToast(`Rafale #${next} enregistré ! Suivant sur phase ${nextPhase}.`, 'success');
    } else {
      setCaptureForm(null);
      setSelectedEntityId(created.id);
      showToast(`${OBJECT_TYPE_MAP[created.type].label} ${created.code} enregistré.`, 'success');
    }
  };

  const handleUpdateEntityGeometry = (entityId: string, coords: [number, number][], lat: number, lon: number) => {
    setWs((p) => ({
      ...p,
      entities: p.entities.map((e) =>
        e.id === entityId
          ? { ...e, coords, lat, lon, updatedAt: new Date().toISOString(), updatedBy: activeSession.username, version: e.version + 1 }
          : e
      ),
      dirtyIds: Array.from(new Set([...(p.dirtyIds || []), entityId])),
    }));
    enqueueSync('UPDATE', entityId, `Édition géométrie (${coords.length} sommets)`);
    showToast(`Géométrie mise à jour (${coords.length} sommets).`, 'info');
  };

  const handleToggleSwitchState = (entity: NetworkEntity) => {
    const nextState = String(entity.attrs?.etatOrgane || 'FERME').toUpperCase() === 'OUVERT' ? 'FERME' : 'OUVERT';
    setWs((p) => ({
      ...p,
      entities: p.entities.map((e) =>
        e.id === entity.id
          ? { ...e, attrs: { ...e.attrs, etatOrgane: nextState }, updatedAt: new Date().toISOString(), updatedBy: activeSession.username, version: e.version + 1 }
          : e
      ),
      dirtyIds: Array.from(new Set([...(p.dirtyIds || []), entity.id])),
    }));
    enqueueSync('UPDATE', entity.id, `État organe constaté : ${nextState}`);
    showToast(`État organe de coupure constaté : ${nextState} (observation uniquement, aucune manœuvre).`, 'info');
    setActiveTrace(null);
  };

  const handleSaveAssignment = async (assignment: WorkforceAssignment) => {
    setWs((p) => {
      const list = p.assignments || [];
      const exists = list.some((x) => x.id === assignment.id);
      return {
        ...p,
        assignments: exists ? list.map((x) => (x.id === assignment.id ? assignment : x)) : [assignment, ...list],
      };
    });
    enqueueSync('WORKFORCE', assignment.id, `Tournée ${assignment.status} : ${assignment.title}`);
    if (activeSession.token && isOnline) {
      try {
        await apiClient.saveAssignment(activeSession.token, assignment);
      } catch {
        // Maintenu dans la file locale pour synchronisation ultérieure
      }
    }
    showToast(`Tournée « ${assignment.title} » enregistrée (${assignment.status}).`, 'success');
  };

  const handleImportCrm = async (records: CrmSubscriberRecord[], skipServerUpload = false) => {
    setWs((p) => {
      const map = new Map((p.crmRecords || []).map((r) => [r.id, r]));
      for (const r of records) map.set(r.id, r);
      const merged = Array.from(map.values());
      return { ...p, crmRecords: merged.length > 2000 ? merged.slice(0, 2000) : merged };
    });
    if (!skipServerUpload && activeSession.token && isOnline) {
      try {
        const res = await apiClient.importCrmRecords(activeSession.token, records);
        showToast(`Import CRM H2MC synchronisé : ${res.imported} fiche(s) acceptée(s) (total base : ${res.total.toLocaleString('fr-FR')}).`, 'success');
        return;
      } catch (e) {
        showToast(`Import CRM local OK (serveur : ${(e as Error).message}).`, 'info');
        return;
      }
    }
    showToast(`Import CRM H2MC OK : ${records.length} fiche(s).`, 'success');
  };

  const handleSplitTroncon = (tronconId: string, splitLat?: number, splitLon?: number) => {
    const t = indexes.entityMap.get(tronconId);
    if (!t || !t.coords || t.coords.length < 2) return;
    const targetLat = splitLat ?? (t.coords[0][0] + t.coords[t.coords.length - 1][0]) / 2;
    const targetLon = splitLon ?? (t.coords[0][1] + t.coords[t.coords.length - 1][1]) / 2;
    const res = splitPolylineAtPoint(t.coords, targetLat, targetLon, splitLat !== undefined ? 150 : 500);
    if (!res) {
      showToast('Cliquez plus près du tronçon (≤ 150 m) pour effectuer la scission.', 'error');
      return;
    }
    const now = new Date().toISOString();
    const newId = generateEntityId('TRONCON_BT', t.delegation, existingIds, undefined, deviceId);
    const midA: [number, number] = [(res.first[0][0] + res.first[res.first.length - 1][0]) / 2, (res.first[0][1] + res.first[res.first.length - 1][1]) / 2];
    const midB: [number, number] = [(res.second[0][0] + res.second[res.second.length - 1][0]) / 2, (res.second[0][1] + res.second[res.second.length - 1][1]) / 2];
    const second: NetworkEntity = {
      ...t,
      id: newId,
      globalId: generateGlobalId(),
      code: newId,
      label: `${t.label} (B)`,
      parentId: t.id,
      lat: midB[0],
      lon: midB[1],
      coords: res.second,
      createdAt: now,
      createdBy: activeSession.username,
      updatedAt: now,
      updatedBy: activeSession.username,
      version: 1,
    };
    const reparentedIds: string[] = [];
    setWs((prev) => ({
      ...prev,
      entities: [
        ...prev.entities.map((e) => {
          if (e.id === t.id) {
            return { ...e, label: `${t.label} (A)`, lat: midA[0], lon: midA[1], coords: res.first, updatedAt: now, updatedBy: activeSession.username, version: e.version + 1 };
          }
          if (e.parentId === t.id) {
            const dA = Math.min(...res.first.map(([la, lo]) => haversineMeters(e.lat, e.lon, la, lo)));
            const dB = Math.min(...res.second.map(([la, lo]) => haversineMeters(e.lat, e.lon, la, lo)));
            if (dB < dA) {
              reparentedIds.push(e.id);
              return { ...e, parentId: newId, updatedAt: now, updatedBy: activeSession.username, version: e.version + 1 };
            }
          }
          return e;
        }),
        second,
      ],
      dirtyIds: Array.from(new Set([...(prev.dirtyIds || []), t.id, newId, ...reparentedIds])),
    }));
    enqueueSync('UPDATE', t.id, `Scission tronçon ${t.code} (A)`);
    enqueueSync('CREATE', newId, `Nouveau segment ${newId} (B)`);
    appendAuditLocal('SPLIT_TRONCON', 'TRONCON_BT', t.id, `Scission topologique en ${t.code} (A) et ${second.code} (${reparentedIds.length} enfant(s) réaffecté(s)).`);
    showToast(`Tronçon scindé en ${t.code} (A) et ${second.code}.`, 'success');
  };

  const handleConfirmDelete = () => {
    if (!confirmDeleteId) return;
    const { remaining, deletedIds } = deleteEntityCascade(confirmDeleteId, ws.entities);
    setWs((prev) => {
      const delSet = new Set(deletedIds);
      return {
        ...prev,
        entities: remaining,
        deletedIds: Array.from(new Set([...(prev.deletedIds || []), ...deletedIds])),
        dirtyIds: (prev.dirtyIds || []).filter((id) => !delSet.has(id)),
      };
    });
    enqueueSync('DELETE', confirmDeleteId, `Suppression en cascade (${deletedIds.length} objets)`);
    appendAuditLocal('DELETE_CASCADE', 'ENTITY', confirmDeleteId, `Suppression en cascade : ${deletedIds.length} objet(s) retiré(s).`);
    setConfirmDeleteId(null);
    setSelectedEntityId(null);
    showToast(`${deletedIds.length} objet(s) supprimé(s) sans orphelin (file persistée).`, 'info');
  };

  const deferredPosteSearch = useDeferredValue(posteSearch);
  const postes = useMemo(() => ws.entities.filter((e) => e.type === 'POSTE_HTA_BT'), [ws.entities]);
  const filteredPostes = useMemo(
    () =>
      postes.filter((p) => {
        if (posteDelFilter !== 'Toutes' && p.delegation !== posteDelFilter) return false;
        if (deferredPosteSearch.trim() && !`${p.code} ${p.label} ${p.sd || ''}`.toLowerCase().includes(deferredPosteSearch.toLowerCase())) return false;
        return true;
      }),
    [postes, posteDelFilter, deferredPosteSearch]
  );
  const highlightedEntityIds = useMemo(
    () => (activeTrace ? new Set(activeTrace.visitedIds) : undefined),
    [activeTrace]
  );
  const barrierEntityIds = useMemo(
    () => (activeTrace ? new Set(activeTrace.barrierIds) : undefined),
    [activeTrace]
  );
  const selectedPoste = postes.find((p) => p.id === selectedPosteId) || postes[0] || null;
  const departsInDel = useMemo(() => ws.entities.filter((e) => e.type === 'DEPART_BT' && e.delegation === departDelFilter), [ws.entities, departDelFilter]);
  const selectedDepart = departsInDel.find((d) => d.id === selectedDepartId) || departsInDel[0] || null;
  const selectedDepartEng = useMemo(
    () => computeDepartEngineering(selectedDepart, selectedDepart ? indexes.byDepart.get(selectedDepart.code) || [] : [], indexes.entityMap, { maxLengthM: ws.qualityConfig.maxDepartLengthM, maxImbalancePct: ws.qualityConfig.maxPhaseImbalancePct, fkMap: indexes.fkMap }),
    [selectedDepart, indexes, ws.qualityConfig]
  );
  const selectedEntity = selectedEntityId ? indexes.entityMap.get(selectedEntityId) || null : null;

  const captureSerial = captureForm?.type === 'COMPTEUR' ? String(captureForm.attrs.numeroSerie || '').trim().toUpperCase() : '';
  const bloomHit = Boolean(captureSerial.length >= 4 && !existingSerials.has(captureSerial) && bloomFilter?.mightContain(captureSerial));

  // Vérification exacte côté serveur lorsque le filtre de Bloom signale un doublon probable en ligne
  useEffect(() => {
    setServerSerialCheck(null);
    if (!bloomHit || !isOnline || !activeSession.token || !captureForm) return undefined;
    let cancelled = false;
    const t = window.setTimeout(() => {
      apiClient.checkSerial(activeSession.token!, captureSerial, captureForm.id)
        .then((r) => {
          if (cancelled) return;
          if (r.exists && r.conflict) {
            setServerSerialCheck(`Doublon CONFIRMÉ serveur : ${captureSerial} existe déjà (${r.conflict.entity_id}, ${r.conflict.delegation}).`);
          } else {
            setServerSerialCheck(`Vérification serveur OK : faux positif Bloom écarté, ${captureSerial} est disponible.`);
          }
        })
        .catch(() => {});
    }, 300);
    return () => { cancelled = true; window.clearTimeout(t); };
  }, [bloomHit, captureSerial, isOnline, activeSession.token, captureForm?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const bloomWarning = useMemo(() => {
    if (captureSerial.length < 4) return null;
    if (existingSerials.has(captureSerial)) return `Doublon détecté localement : ${captureSerial} existe déjà.`;
    if (serverSerialCheck) return serverSerialCheck;
    if (bloomHit) return `Alerte inter-équipes (filtre de Bloom) : ${captureSerial} probablement déjà saisi par une autre tablette.`;
    return null;
  }, [captureSerial, existingSerials, bloomHit, serverSerialCheck]);

  // Moyennage GPS pondéré sur 5 mesures (averageCoordinates)
  const handleAverageGps = async () => {
    if (!liveGpsRef.current) {
      showToast('Aucun capteur GPS actif. Activez la géolocalisation ou injectez une trame NMEA.', 'info');
      return;
    }
    const samples: { lat: number; lon: number; precisionM?: number }[] = [];
    setGpsAvgCount(0);
    for (let i = 0; i < 5; i += 1) {
      const cur = liveGpsRef.current;
      if (cur) samples.push({ lat: cur.lat, lon: cur.lon, precisionM: cur.precisionM });
      setGpsAvgCount(i + 1);
      if (i < 4) await new Promise((r) => window.setTimeout(r, 500));
    }
    setGpsAvgCount(null);
    const avg = averageCoordinates(samples);
    if (!avg) return;
    setCaptureForm((f) => (f ? { ...f, lat: Number(avg.lat.toFixed(7)), lon: Number(avg.lon.toFixed(7)) } : null));
    setGnssFallbackM(Number(avg.precisionM.toFixed(2)));
    showToast(`Moyennage GPS (5 pts) : ±${avg.precisionM.toFixed(2)} m.`, 'success');
  };

  const hseAllChecked = HSE_EPI_ITEMS.every((i) => ws.hse.checked[i.id]);
  const syncedPhotoIds = useMemo(() => Object.values(ws.photos).filter((p) => p.remoteUrl && p.blobStored).map((p) => p.id), [ws.photos]);
  const allowedRoles = ROLES.filter((r) => r.allowedAuthRoles.includes(activeSession.role));

  return (
    <div className={`h-screen w-screen flex flex-col overflow-hidden bg-slate-100 text-slate-900 ${sunlightMode ? 'sunlight-mode' : ''}`}>
      {/* --- HEADER --- */}
      <header className="bg-slate-900 text-white px-3 py-2 flex items-center justify-between gap-2 shrink-0 sl-header border-b border-slate-800">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-blue-600 flex items-center justify-center shrink-0">
            <Zap className="w-5 h-5 text-white" />
          </div>
          <div className="min-w-0 hidden sm:block">
            <div className="font-extrabold text-sm leading-tight truncate">RGCS Field Collector</div>
            <div className="text-[10px] text-slate-300 truncate">Senelec · Lot 2 · Compatible ArcGIS & OGC</div>
          </div>
        </div>

        {/* Onglets rôles filtrés RBAC */}
        <nav className="flex items-center gap-1 overflow-x-auto">
          {allowedRoles.map((r) => {
            const Icon = ROLE_ICONS[r.id];
            const active = activeRole === r.id;
            return (
              <button
                key={r.id}
                type="button"
                onClick={() => setActiveRole(r.id)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 shrink-0 transition ${active ? 'bg-blue-600 text-white sl-active-tab' : 'text-slate-300 hover:bg-slate-800'}`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{r.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setShowWorkforceModal(true)}
            className="px-2 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-200 hover:bg-slate-700 text-xs font-bold flex items-center gap-1"
            title="Workforce — Mes tournées assignées"
          >
            <ClipboardList className="w-3.5 h-3.5 text-cyan-400" />
            <span className="hidden md:inline">Tournées</span>
            <span className="px-1 rounded bg-cyan-600 text-white text-[10px]">
              {(ws.assignments || []).filter((a) => ['ASSIGNE', 'EN_COURS'].includes(a.status)).length}
            </span>
          </button>
          <button type="button" onClick={() => setSunlightMode((s) => !s)} className={`p-1.5 rounded-lg border text-xs font-bold ${sunlightMode ? 'bg-yellow-300 text-black border-black' : 'bg-slate-800 border-slate-700 text-slate-200'}`} title="Mode Plein Soleil">
            <Sun className="w-4 h-4" />
          </button>
          <button type="button" onClick={() => setIsOnline((o) => !o)} className={`px-2 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 ${isOnline ? 'bg-emerald-700 text-white' : 'bg-amber-600 text-white'}`} title="Simuler en ligne / hors-ligne">
            {isOnline ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
          </button>
          {activeSession.token && (
            <button type="button" onClick={(ev) => handlePullServer(undefined, false, undefined, { full: ev.shiftKey })} disabled={isSyncing} className="px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold flex items-center gap-1" title="Pull delta / poste actif (Maintenir Maj + clic pour pull complet)">
              <DownloadCloud className="w-3.5 h-3.5 text-emerald-400" />
              <span className="hidden lg:inline">Pull</span>
            </button>
          )}
          <button type="button" onClick={handleSyncNow} disabled={isSyncing} className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold flex items-center gap-1">
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
            <span className="hidden md:inline">{syncProgress || 'Sync'}</span>
            {!syncProgress && ws.syncQueue.length > 0 && <span className="px-1.5 py-0.5 rounded-full bg-amber-500 text-black text-[10px] font-extrabold">{ws.syncQueue.length}</span>}
          </button>
          <button type="button" onClick={() => setShowAuthModal(true)} className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-bold flex items-center gap-1.5" title={AUTH_ROLE_LABELS[activeSession.role]}>
            <UserCheck className={`w-3.5 h-3.5 ${activeSession.mode === 'BACKEND' ? 'text-emerald-400' : 'text-amber-300'}`} />
            <span className="max-w-[96px] truncate hidden lg:inline">{activeSession.username}</span>
          </button>
        </div>
      </header>

      {/* --- BARRE DE STATUT TERRAIN --- */}
      <div className="bg-slate-800 text-slate-200 px-3 py-1 flex flex-wrap items-center justify-between gap-2 text-[11px] shrink-0 sl-status border-b border-slate-700">
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => setShowOfflineModal(true)} className="flex items-center gap-1 font-mono hover:text-white">
            <Radio className={`w-3.5 h-3.5 ${(liveGps?.precisionM ?? gnssFallbackM) <= 5 ? 'text-emerald-400' : 'text-red-400'}`} />
            GNSS : ±{(liveGps?.precisionM ?? gnssFallbackM).toFixed(1)} m ({liveGps ? liveGps.source : 'simulé'})
          </button>
          <button type="button" onClick={() => setShowHseModal(true)} className={`px-2 py-0.5 rounded font-bold flex items-center gap-1 ${isHseValidToday(ws.hse) ? 'bg-emerald-600 text-white' : 'bg-amber-500 text-slate-950'}`}>
            <HardHat className="w-3 h-3" /> HSE : {isHseValidToday(ws.hse) ? 'Validé' : 'À valider'}
          </button>
          <span className="flex items-center gap-1 text-slate-300">
            {ws.enforceOnePosteAtATime && ws.activeLockedPosteId ? <Lock className="w-3 h-3 text-amber-300" /> : <Unlock className="w-3 h-3 text-slate-400" />}
            Poste actif : <strong className="font-mono">{ws.activeLockedPosteId || 'Libre'}</strong>
          </span>
        </div>
        <div className="flex items-center gap-3 text-[10px]">
          <span className="flex items-center gap-1"><Database className="w-3 h-3" /> {storageEngine} · {formatBytes(storageBytes)}</span>
          <span className={backendReachable ? 'text-emerald-400 font-bold' : 'text-amber-300'}>
            API : {backendReachable ? (activeSession.mode === 'BACKEND' ? 'JWT connecté' : 'En ligne') : 'Hors-ligne'}
          </span>
          {ALLOW_OFFLINE_DEMO && (
            <button type="button" onClick={() => { setWs(createSeedWorkspace()); showToast('Jeu de données démo réinitialisé.', 'info'); }} className="hover:text-white flex items-center gap-1" title="Réinitialiser la démo">
              <RotateCcw className="w-3 h-3" /> Reset
            </button>
          )}
        </div>
      </div>

      {/* --- BANDEAU CONFLITS / REJETS DE SYNCHRONISATION --- */}
      {syncIssues && (syncIssues.conflicts.length > 0 || syncIssues.rejected.length > 0) && (
        <div className="bg-red-50 border-b border-red-300 px-3 py-2 text-[11px] text-red-900 flex items-start justify-between gap-3 shrink-0">
          <div className="space-y-1 max-h-24 overflow-y-auto">
            <div className="font-extrabold flex items-center gap-1.5">
              <AlertOctagon className="w-3.5 h-3.5 text-red-600" />
              Synchronisation incomplète : {syncIssues.conflicts.length} conflit(s), {syncIssues.rejected.length} rejet(s) serveur
            </div>
            {syncIssues.conflicts.map((c, idx) => (
              <div key={`${c.id}-${c.kind || 'SERIAL'}-${c.serial || idx}`} className="flex items-center gap-2">
                <button type="button" onClick={() => { setSelectedEntityId(c.id); const e = indexes.entityMap.get(c.id); if (e) flyTo(e.lat, e.lon, 18); }} className="font-mono underline font-bold">{c.id}</button>
                {c.kind === 'VERSION' ? (
                  <span>
                    {c.reason || `Version locale v${c.clientVersion} obsolète (serveur v${c.serverVersion}).`}{' '}
                    <button
                      type="button"
                      onClick={async () => {
                        const vIds = new Set(syncIssues.conflicts.filter((x) => x.kind === 'VERSION').map((x) => x.id));
                        await handlePullServer(undefined, false, vIds);
                        setSyncIssues((cur) => {
                          if (!cur) return null;
                          const rem = cur.conflicts.filter((x) => x.kind !== 'VERSION');
                          return rem.length || cur.rejected.length ? { ...cur, conflicts: rem } : null;
                        });
                      }}
                      className="underline font-bold"
                    >
                      Pull serveur
                    </button>
                  </span>
                ) : (
                  <span>Série <strong className="font-mono">{c.serial}</strong> déjà présente sur {c.existingEntityId} ({c.delegation})</span>
                )}
              </div>
            ))}
            {syncIssues.rejected.map((r) => (
              <div key={r.id} className="flex items-center gap-2">
                <button type="button" onClick={() => { setSelectedEntityId(r.id); const e = indexes.entityMap.get(r.id); if (e) flyTo(e.lat, e.lon, 18); }} className="font-mono underline font-bold">{r.id}</button>
                <span>{r.reason}</span>
              </div>
            ))}
          </div>
          <button type="button" onClick={() => setSyncIssues(null)} className="px-2 py-0.5 rounded bg-red-200 hover:bg-red-300 font-bold shrink-0">Fermer</button>
        </div>
      )}

      {/* --- CORPS PRINCIPAL --- */}
      {activeRole === 'arcgis_copil' ? (
        <main className="flex-1 overflow-y-auto p-4 max-w-6xl w-full mx-auto space-y-4">
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setAdminTab('copil')} className={`px-4 py-2 rounded-xl text-xs font-extrabold flex items-center gap-1.5 ${adminTab === 'copil' ? 'bg-slate-900 text-white' : 'bg-white border border-slate-300 text-slate-700'}`}>
              <BarChart3 className="w-4 h-4" /> COPIL & Reporting (M1–M13)
            </button>
            <button type="button" onClick={() => setAdminTab('arcgis')} className={`px-4 py-2 rounded-xl text-xs font-extrabold flex items-center gap-1.5 ${adminTab === 'arcgis' ? 'bg-slate-900 text-white' : 'bg-white border border-slate-300 text-slate-700'}`}>
              <Server className="w-4 h-4" /> {sessionHasPermission(activeSession, 'arcgis:read') ? 'ArcGIS REST / Exports / Sécurité' : 'Exports / Audit / Rôles'}
            </button>
            {(sessionHasPermission(activeSession, 'workforce:manage') || sessionHasPermission(activeSession, 'workforce:update_own')) && (
              <button type="button" onClick={() => setAdminTab('workforce')} className={`px-4 py-2 rounded-xl text-xs font-extrabold flex items-center gap-1.5 ${adminTab === 'workforce' ? 'bg-slate-900 text-white' : 'bg-white border border-slate-300 text-slate-700'}`}>
                <ClipboardList className="w-4 h-4" /> Workforce ({(ws.assignments || []).length})
              </button>
            )}
            {sessionHasPermission(activeSession, 'crm:read') && (
              <button type="button" onClick={() => setAdminTab('crm')} className={`px-4 py-2 rounded-xl text-xs font-extrabold flex items-center gap-1.5 ${adminTab === 'crm' ? 'bg-slate-900 text-white' : 'bg-white border border-slate-300 text-slate-700'}`}>
                <GitCompare className="w-4 h-4" /> CRM H2MC ({(ws.crmRecords || []).length})
              </button>
            )}
          </div>
          {adminTab === 'workforce' && (sessionHasPermission(activeSession, 'workforce:manage') || sessionHasPermission(activeSession, 'workforce:update_own')) ? (
            <WorkforcePanel
              assignments={ws.assignments || []}
              entities={ws.entities}
              session={activeSession}
              onCreateOrUpdate={(a) => void handleSaveAssignment(a)}
              onFocusPoste={(posteId, lat, lon) => {
                const target = posteId ? ws.entities.find((e) => e.id === posteId) : undefined;
                if (target) {
                  setSelectedEntityId(target.id);
                  flyTo(target.lat, target.lon, 17);
                } else if (lat && lon) {
                  flyTo(lat, lon, 16);
                }
                if (sessionHasPermission(activeSession, 'ui:poste')) setActiveRole('poste');
              }}
            />
          ) : adminTab === 'crm' && sessionHasPermission(activeSession, 'crm:read') ? (
            <CrmReconciliationPanel
              crmRecords={ws.crmRecords || []}
              entities={ws.entities}
              actor={activeSession.username}
              authToken={activeSession.token}
              canImport={sessionHasPermission(activeSession, 'crm:import')}
              onImportCrm={(recs, _stats, alreadyUploaded) => void handleImportCrm(recs, alreadyUploaded)}
              onFocusEntity={(ent) => {
                setSelectedEntityId(ent.id);
                flyTo(ent.lat, ent.lon, 18);
                if (sessionHasPermission(activeSession, 'ui:depart')) setActiveRole('depart');
              }}
              onToast={showToast}
            />
          ) : adminTab === 'copil' ? (
            <CopilDashboard
              workspace={ws}
              actor={activeSession.username}
              onResolveReserve={(id) => setWs((p) => ({ ...p, reserves: p.reserves.map((r) => (r.id === id ? { ...r, statut: 'Levée', resolvedAt: new Date().toISOString() } : r)) }))}
              onAddRisk={(risk) => setWs((p) => ({ ...p, risks: [risk, ...p.risks] }))}
              onToggleRiskStatus={(id) => setWs((p) => ({ ...p, risks: p.risks.map((r) => (r.id === id ? { ...r, statut: r.statut === 'Ouvert' ? 'Surveillé' : r.statut === 'Surveillé' ? 'Maîtrisé' : 'Ouvert' } : r)) }))}
              onToast={showToast}
            />
          ) : (
            <ArcGisConnector
              workspace={ws}
              session={activeSession}
              mdmAllowExport={mdmAllowExport}
              onImportEntities={(newPostes) => {
                setWs((p) => {
                  const ids = new Set(p.entities.map((e) => e.id));
                  const fresh = newPostes.filter((x) => !ids.has(x.id));
                  return {
                    ...p,
                    entities: [...p.entities, ...fresh],
                    dirtyIds: Array.from(new Set([...(p.dirtyIds || []), ...fresh.map((x) => x.id)])),
                  };
                });
              }}
              onUpdateEntitiesMeta={(updates) => {
                const map = new Map(updates.map((u) => [u.id, u]));
                setWs((p) => ({
                  ...p,
                  entities: p.entities.map((e) => (map.has(e.id) ? { ...e, objectId: map.get(e.id)!.objectId ?? e.objectId } : e)),
                }));
              }}
              onAddLog={(entry) => setWs((p) => ({ ...p, arcgisLogs: [{ id: `LOG-${Date.now()}`, timestamp: new Date().toISOString(), ...entry }, ...p.arcgisLogs] }))}
              onMergeLayerSchema={(layerId, schemaJson) => {
                const target = OBJECT_TYPES.find((t) => t.layerId === layerId);
                if (!target) return;
                setSmartForms((prev) => ({ ...prev, [target.key]: mergeArcGisLayerDomains(prev[target.key], schemaJson as Parameters<typeof mergeArcGisLayerDomains>[1]) }));
              }}
              onToast={showToast}
            />
          )}
        </main>
      ) : (
        <div className="flex-1 flex overflow-hidden relative">
          {/* Panneau latéral gauche */}
          <aside className={`${panelOpen ? 'w-80 sm:w-96' : 'w-0'} transition-all duration-200 bg-white border-r border-slate-200 flex flex-col overflow-hidden shrink-0 sl-surface z-10`}>
            <div className="flex-1 overflow-y-auto p-3 space-y-3">
              {/* --- VUE ÉQUIPE POSTE --- */}
              {activeRole === 'poste' && (
                <div className="space-y-3 text-xs">
                  <div className="flex items-center justify-between gap-1.5">
                    <h2 className="font-extrabold text-sm truncate">Postes HTA/BT ({filteredPostes.length})</h2>
                    <div className="flex items-center gap-1 shrink-0">
                      <button type="button" onClick={() => { setCaptureMode({ type: 'POSTE_HTA_BT', geomOverride: 'Polygon' }); setDraftCoords([]); }} className="px-2 py-1.5 rounded-lg bg-indigo-600 text-white font-bold flex items-center gap-1" title="Tracer l'emprise au sol d'un poste (polygone)">
                        <Pentagon className="w-3.5 h-3.5" /> Emprise
                      </button>
                      <button type="button" onClick={() => setCaptureMode({ type: 'POSTE_HTA_BT' })} className="px-2.5 py-1.5 rounded-lg bg-blue-600 text-white font-bold flex items-center gap-1">
                        <Plus className="w-3.5 h-3.5" /> Poste
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <input type="text" value={posteSearch} onChange={(e) => setPosteSearch(e.target.value)} placeholder="Rechercher poste / SD…" className="px-2 py-1.5 rounded border border-slate-300" />
                    <select value={posteDelFilter} onChange={(e) => setPosteDelFilter(e.target.value)} className="px-2 py-1.5 rounded border border-slate-300 font-bold">
                      <option value="Toutes">Toutes dél.</option>
                      {DELEGATIONS.map((d) => <option key={d.code} value={d.code}>{d.code}</option>)}
                    </select>
                  </div>
                  <label className="flex items-center gap-2 text-[11px] font-bold text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 cursor-pointer">
                    <input type="checkbox" checked={ws.enforceOnePosteAtATime} onChange={(e) => setWs((p) => ({ ...p, enforceOnePosteAtATime: e.target.checked }))} />
                    Mode strict « un poste à la fois » (§2 p. 6)
                  </label>
                  <div className="space-y-1.5">
                    {filteredPostes.slice(0, posteVisibleCount).map((p) => {
                      const rec = ws.receptions[p.id];
                      const isLocked = ws.activeLockedPosteId === p.id;
                      return (
                        <div key={p.id} className={`p-2.5 rounded-xl border cursor-pointer ${selectedPoste?.id === p.id ? 'border-blue-600 bg-blue-50' : 'border-slate-200 bg-white'}`} onClick={() => { setSelectedPosteId(p.id); flyTo(p.lat, p.lon, 16); }}>
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-extrabold truncate">{p.code}</span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-200 font-bold">{rec?.status || 'EN_COLLECTE'}</span>
                          </div>
                          <div className="text-[11px] text-slate-700 truncate">{p.label}</div>
                          <div className="flex items-center justify-between mt-1.5 text-[10px] text-slate-500">
                            <span className="truncate">{p.delegation} · {p.sd || 'SD ?'}</span>
                            <button
                              type="button"
                              onClick={(ev) => { ev.stopPropagation(); setWs((prev) => ({ ...prev, activeLockedPosteId: isLocked ? null : p.id })); }}
                              className={`px-2 py-0.5 rounded font-bold ${isLocked ? 'bg-amber-500 text-white' : 'bg-slate-100 text-slate-700'}`}
                            >
                              {isLocked ? 'Actif' : 'Activer'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                    {filteredPostes.length > posteVisibleCount && (
                      <button
                        type="button"
                        onClick={() => setPosteVisibleCount((n) => n + 100)}
                        className="w-full py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-bold text-slate-700"
                      >
                        Afficher 100 postes de plus ({posteVisibleCount} / {filteredPostes.length.toLocaleString('fr-FR')})
                      </button>
                    )}
                  </div>
                  {selectedPoste && (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-extrabold truncate">Qualifier {selectedPoste.code}</span>
                        <button type="button" onClick={() => setNewDepartOpen((v) => !v)} className="text-blue-700 font-bold">+ Départ BT</button>
                      </div>
                      {newDepartOpen && (
                        <div className="space-y-1.5 pt-1 border-t border-slate-200">
                          <input type="text" value={newDepartDraft.label} onChange={(e) => setNewDepartDraft((d) => ({ ...d, label: e.target.value }))} placeholder="Libellé départ" className="w-full px-2 py-1 rounded border border-slate-300 bg-white" />
                          <input type="text" value={newDepartDraft.quartier} onChange={(e) => setNewDepartDraft((d) => ({ ...d, quartier: e.target.value }))} placeholder="Quartier desservi" className="w-full px-2 py-1 rounded border border-slate-300 bg-white" />
                          <input type="text" value={newDepartDraft.etiquette} onChange={(e) => setNewDepartDraft((d) => ({ ...d, etiquette: e.target.value }))} placeholder="N° étiquette câble" className="w-full px-2 py-1 rounded border border-slate-300 bg-white" />
                          <select value={newDepartDraft.methode} onChange={(e) => setNewDepartDraft((d) => ({ ...d, methode: e.target.value }))} className="w-full px-2 py-1 rounded border border-slate-300 bg-white">
                            {IDENTIFICATION_METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
                          </select>
                          <button
                            type="button"
                            onClick={() => {
                              const tbt = ws.entities.find((e) => e.type === 'TABLEAU_BT' && indexes.fkMap.get(e.id)?.ID_POSTE === selectedPoste.id);
                              const id = generateEntityId('DEPART_BT', selectedPoste.delegation, existingIds, undefined, deviceId);
                              const now = new Date().toISOString();
                              const dep: NetworkEntity = {
                                id, globalId: generateGlobalId(), code: id, type: 'DEPART_BT',
                                label: newDepartDraft.label || `Départ ${id}`, delegation: selectedPoste.delegation, sd: selectedPoste.sd,
                                parentId: tbt?.id || selectedPoste.id, attachmentStatus: 'CONFIRME',
                                lat: selectedPoste.lat, lon: selectedPoste.lon, precisionGps: gnssFallbackM,
                                photoId: null, createdAt: now, createdBy: activeSession.username, updatedAt: now, updatedBy: activeSession.username,
                                reviewStatus: 'NON_REVU', version: 1,
                                attrs: { quartier: newDepartDraft.quartier, methodeIdentification: newDepartDraft.methode, numeroEtiquette: newDepartDraft.etiquette, statut: 'Prêt pour relevé terrain', modePose: newDepartDraft.modePose, color: DEPART_COLORS[ws.entities.length % DEPART_COLORS.length], etatConstate: 'Bon' },
                              };
                              setWs((p) => ({
                                ...p,
                                entities: [...p.entities, dep],
                                dirtyIds: Array.from(new Set([...(p.dirtyIds || []), dep.id])),
                              }));
                              enqueueSync('CREATE', dep.id, `Création départ ${id}`);
                              setNewDepartOpen(false);
                              showToast(`Départ ${id} créé.`, 'success');
                            }}
                            className="w-full py-1.5 rounded bg-blue-600 text-white font-bold"
                          >
                            Créer le départ
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* --- VUE ÉQUIPE DÉPART --- */}
              {activeRole === 'depart' && (
                <div className="space-y-3 text-xs">
                  <div className="grid grid-cols-2 gap-1.5">
                    <select value={departDelFilter} onChange={(e) => setDepartDelFilter(e.target.value as DelegationCode)} className="px-2 py-1.5 rounded border border-slate-300 font-bold">
                      {DELEGATIONS.map((d) => <option key={d.code} value={d.code}>{d.code}</option>)}
                    </select>
                    <select value={selectedDepart?.id || ''} onChange={(e) => { setSelectedDepartId(e.target.value); const d = indexes.entityMap.get(e.target.value); if (d) flyTo(d.lat, d.lon, 16); }} className="px-2 py-1.5 rounded border border-slate-300 font-bold truncate">
                      {departsInDel.map((d) => <option key={d.id} value={d.id}>{d.code} — {d.label}</option>)}
                    </select>
                  </div>

                  {selectedDepart && selectedDepartEng && (
                    <PhaseBalanceCard
                      depart={selectedDepart}
                      eng={selectedDepartEng}
                      onAdjustLength={(val) => setWs((p) => ({ ...p, entities: p.entities.map((e) => (e.id === selectedDepart.id ? { ...e, attrs: { ...e.attrs, longueurAjusteeM: val } } : e)) }))}
                    />
                  )}

                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-extrabold text-slate-800">Relever un ouvrage (12 objets)</span>
                      <button type="button" onClick={() => setBurstMode((b) => !b)} className={`px-2 py-0.5 rounded font-bold text-[10px] flex items-center gap-1 ${burstMode ? 'bg-emerald-600 text-white' : 'bg-white border border-slate-300 text-slate-700'}`}>
                        <Repeat className="w-3 h-3" /> Rafale {burstMode ? 'ON' : 'OFF'}
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {OBJECT_TYPES.map((t) => (
                        <button
                          key={t.key}
                          type="button"
                          onClick={() => { setCaptureMode({ type: t.key }); setDraftCoords([]); }}
                          className={`px-2 py-2 rounded-lg border text-left font-bold text-[11px] flex items-center gap-1.5 hover:border-blue-500 ${captureMode?.type === t.key ? 'bg-blue-600 text-white border-blue-600' : 'bg-white border-slate-200 text-slate-800'}`}
                        >
                          <span className="w-5 h-5 rounded-full text-white text-[10px] font-extrabold flex items-center justify-center shrink-0" style={{ backgroundColor: t.color }}>{t.glyph}</span>
                          <span className="truncate">{t.short}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* --- VUE QUALITÉ N1 / N2-N3 --- */}
              {activeRole === 'qualite' && (
                <N2N3ReceptionPanel
                  entities={ws.entities}
                  photos={ws.photos}
                  indexes={indexes}
                  n1Validations={ws.n1Validations}
                  receptions={ws.receptions}
                  qualityConfig={ws.qualityConfig}
                  projectPhase={ws.projectPhase}
                  session={activeSession}
                  onValidateN1={async (posteId, delegation, validated, supervisor, comment, blockingCount) => {
                    const v = { posteId, delegation, validated, validatedAt: validated ? new Date().toISOString() : null, supervisor, comment, blockingCount };
                    setWs((p) => ({ ...p, n1Validations: { ...p.n1Validations, [posteId]: v } }));
                    appendAuditLocal(validated ? 'N1_VALIDATE' : 'N1_REVOKE', 'POSTE_HTA_BT', posteId, `N1 ${validated ? 'validé' : 'rouvert'} sur ${posteId}.`);
                    if (activeSession.token) {
                      try {
                        await apiClient.validateN1(activeSession.token, v);
                      } catch {
                        enqueueSync('N1', posteId, `Validation N1 ${posteId} (en attente)`);
                        showToast(`Poste ${posteId} mis à jour localement (synchro serveur en attente).`, 'info');
                        return;
                      }
                    }
                    showToast(`Poste ${posteId} ${validated ? 'validé N1' : 'rouvert'}.`, 'success');
                  }}
                  onUpdateReception={async (posteId, actionName, next, reserveMotif) => {
                    setWs((p) => ({
                      ...p,
                      receptions: { ...p.receptions, [posteId]: next },
                      reserves: reserveMotif
                        ? [{ id: `RES-${Date.now()}`, delegation: next.delegation, posteId, lot: posteId, niveau: 'N3 (DSI SIG)', motif: reserveMotif, joursOuvresEcoules: 0, slaJoursOuvres: 10, statut: 'Ouverte', responsable: activeSession.fullName }, ...p.reserves]
                        : p.reserves,
                    }));
                    appendAuditLocal(`RECEPTION_${actionName}`, 'POSTE_HTA_BT', posteId, `${posteId} → ${next.status}${next.controle100Pct ? ' (CONTRÔLE 100 %)' : ''}.`);
                    if (activeSession.token) {
                      try {
                        await apiClient.transitionReception(activeSession.token, posteId, actionName, next);
                      } catch {
                        enqueueSync('RECEPTION', posteId, `Réception ${actionName} ${posteId} (en attente)`);
                        showToast(`${posteId} → ${next.status} enregistré localement (synchro serveur en attente).`, 'info');
                        return;
                      }
                    }
                    showToast(`${posteId} → ${next.status}${next.controle100Pct ? ' · Contrôle 100 % déclenché !' : ''}`, next.controle100Pct ? 'error' : 'success');
                  }}
                  onReviewEntity={(entityId, status: DailyReviewStatus, comment?: string, rejectPhoto?: boolean) => {
                    const now = new Date().toISOString();
                    setWs((p) => ({
                      ...p,
                      entities: p.entities.map((e) =>
                        e.id === entityId
                          ? { ...e, reviewStatus: status, reviewedAt: now, reviewedBy: activeSession.username, reviewComment: comment, photoRejected: Boolean(rejectPhoto), photoRejectReason: rejectPhoto ? comment : undefined }
                          : e
                      ),
                      dirtyIds: Array.from(new Set([...(p.dirtyIds || []), entityId])),
                    }));
                    enqueueSync('UPDATE', entityId, `Revue quotidienne N1 (${status})`);
                  }}
                  onFocusEntity={(ent) => { setSelectedEntityId(ent.id); flyTo(ent.lat, ent.lon, 18); }}
                  onUpdateQualityConfig={(cfg) => {
                    setWs((p) => ({ ...p, qualityConfig: cfg }));
                    if (activeSession.token) {
                      apiClient.updateQualityConfig(activeSession.token, cfg).catch(() => {
                        enqueueSync('UPDATE', 'Q01-Q08', 'Config qualité Q01–Q08 (en attente)');
                        showToast('Configuration qualité enregistrée localement (synchro serveur en attente).', 'info');
                      });
                    }
                  }}
                  onChangePhase={(phase) => setWs((p) => ({ ...p, projectPhase: phase }))}
                  onToast={showToast}
                />
              )}
            </div>
          </aside>

          {/* Bouton replier/déplier */}
          <button type="button" onClick={() => setPanelOpen((o) => !o)} className={`absolute top-1/2 -translate-y-1/2 z-20 bg-white border border-slate-300 shadow rounded-r-lg p-1 text-slate-600 transition-all duration-200 ${panelOpen ? 'left-80 sm:left-96' : 'left-0'}`} title="Afficher/masquer le panneau">
            {panelOpen ? <ChevronLeft className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
          </button>

          {/* Carte MapLibre GL JS / Fallback Leaflet */}
          <div className="flex-1 relative">
            <FieldMap
              entities={ws.entities}
              anomalies={ws.anomalies}
              selectedEntityId={selectedEntityId}
              selectedDepartId={selectedDepart?.id || null}
              onSelectEntity={(id) => setSelectedEntityId(id)}
              captureMode={captureMode}
              draftCoords={draftCoords}
              onMapClick={handleMapClick}
              onFinishDraft={handleFinishDraft}
              onCancelCapture={() => { setCaptureMode(null); setDraftCoords([]); }}
              onSplitTroncon={handleSplitTroncon}
              onUpdateEntityGeometry={handleUpdateEntityGeometry}
              highlightedEntityIds={highlightedEntityIds}
              barrierEntityIds={barrierEntityIds}
              onOpenOfflineTiles={() => setShowOfflineModal(true)}
              isOnline={isOnline}
              sunlightMode={sunlightMode}
              mapViewRef={mapViewRef}
              flyTarget={flyTarget}
              layoutTick={layoutTick}
              errorEntityIds={errorEntityIds}
              liveGps={liveGps}
              pmtilesUrl={ws.activePmtilesUrl || null}
            />
          </div>

          {/* Tiroir détail entité (droite) */}
          {selectedEntity && (
            <aside className="w-80 sm:w-96 bg-white border-l border-slate-200 flex flex-col overflow-hidden shrink-0 z-20 shadow-xl sl-surface">
              <div className="px-4 py-3 bg-slate-900 text-white flex items-center justify-between sl-header">
                <div className="min-w-0">
                  <div className="font-extrabold text-sm truncate">{selectedEntity.code}</div>
                  <div className="text-[10px] text-slate-300 truncate">{OBJECT_TYPE_MAP[selectedEntity.type].label} · v{selectedEntity.version}</div>
                </div>
                <button type="button" onClick={() => setSelectedEntityId(null)} className="p-1 rounded hover:bg-slate-800"><X className="w-4 h-4" /></button>
              </div>
              <div className="flex-1 overflow-y-auto p-3.5 space-y-3 text-xs">
                <div className="p-2 rounded-lg bg-slate-50 border border-slate-200 font-mono text-[10px] space-y-0.5 text-slate-600">
                  <div>GlobalID : {selectedEntity.globalId}</div>
                  <div>Créé par : <strong>{selectedEntity.createdBy}</strong> · {formatDateTimeFR(selectedEntity.createdAt)}</div>
                  <div>Modifié par : <strong>{selectedEntity.updatedBy}</strong></div>
                  <div>GPS : {selectedEntity.lat.toFixed(6)}, {selectedEntity.lon.toFixed(6)} (±{selectedEntity.precisionGps} m){typeof selectedEntity.altitudeM === 'number' ? ` · Z=${selectedEntity.altitudeM.toFixed(1)} m` : ''}</div>
                  {getEntityGeometryType(selectedEntity) === 'Polygon' && selectedEntity.coords && selectedEntity.coords.length >= 3 && (
                    <div>Emprise polygone : <strong>{Math.round(computePolygonAreaM2(selectedEntity.coords))} m²</strong> ({selectedEntity.coords.length} sommets)</div>
                  )}
                </div>

                <UtilityNetworkPanel
                  entity={selectedEntity}
                  entities={ws.entities}
                  activeTrace={activeTrace}
                  onSetTrace={setActiveTrace}
                  onToggleSwitchState={handleToggleSwitchState}
                />

                <div>
                  <label className="block font-bold text-slate-700 mb-1">Statut de rattachement (p. 29)</label>
                  <select
                    value={selectedEntity.attachmentStatus}
                    onChange={(e) => {
                      const st = e.target.value as AttachmentStatus;
                      setWs((p) => ({
                        ...p,
                        entities: p.entities.map((x) => (x.id === selectedEntity.id ? { ...x, attachmentStatus: st, updatedAt: new Date().toISOString(), updatedBy: activeSession.username, version: x.version + 1 } : x)),
                        dirtyIds: Array.from(new Set([...(p.dirtyIds || []), selectedEntity.id])),
                      }));
                      enqueueSync('UPDATE', selectedEntity.id, `Statut rattachement ${st}`);
                    }}
                    className={`w-full px-2.5 py-1.5 rounded-lg border font-bold ${selectedEntity.attachmentStatus === 'A_CONFIRMER' ? 'bg-amber-50 border-amber-400 text-amber-900' : 'bg-white border-slate-300'}`}
                  >
                    <option value="CONFIRME">Confirmé sur site</option>
                    <option value="A_CONFIRMER">À confirmer (rattachement incertain)</option>
                  </select>
                </div>

                <SmartFormRenderer
                  schema={smartForms[selectedEntity.type]}
                  attrs={selectedEntity.attrs}
                  onChange={(nextAttrs) => {
                    if (findPhoneViolationInEntity({ attrs: nextAttrs })) {
                      showToast('Numéro de téléphone détecté et refusé (§6.4 CDP).', 'error');
                      return;
                    }
                    setWs((p) => ({
                      ...p,
                      entities: p.entities.map((x) => (x.id === selectedEntity.id ? { ...x, attrs: nextAttrs, updatedAt: new Date().toISOString(), updatedBy: activeSession.username, version: x.version + 1 } : x)),
                      dirtyIds: Array.from(new Set([...(p.dirtyIds || []), selectedEntity.id])),
                    }));
                    enqueueSync('UPDATE', selectedEntity.id, `Màj ${selectedEntity.code}`);
                  }}
                />

                <PhotoField
                  photo={selectedEntity.photoId ? ws.photos[selectedEntity.photoId] || null : null}
                  photos={getEntityPhotoIds(selectedEntity).map((id) => ws.photos[id]).filter(Boolean) as FieldPhoto[]}
                  expectedFileName={buildSenelecPhotoName({ delegation: selectedEntity.delegation, idPoste: indexes.fkMap.get(selectedEntity.id)?.ID_POSTE, idDepart: indexes.fkMap.get(selectedEntity.id)?.ID_DEPART, objetTag: OBJECT_TYPE_MAP[selectedEntity.type].tag, idObjet: selectedEntity.code })}
                  delegation={selectedEntity.delegation}
                  title={selectedEntity.label}
                  lat={selectedEntity.lat}
                  lon={selectedEntity.lon}
                  altitudeM={selectedEntity.altitudeM ?? liveGps?.altitudeM ?? null}
                  hdop={liveGps?.hdop ?? null}
                  actor={activeSession.username}
                  authToken={activeSession.token}
                  onChange={() => {}}
                  onChangeMany={(nextList) => {
                    setWs((p) => {
                      const nextPhotos = { ...p.photos };
                      for (const ph of nextList) nextPhotos[ph.id] = ph;
                      const ids = nextList.map((ph) => ph.id);
                      return {
                        ...p,
                        photos: nextPhotos,
                        entities: p.entities.map((x) =>
                          x.id === selectedEntity.id
                            ? {
                                ...x,
                                photoId: ids[0] || null,
                                photoIds: ids.length ? ids : undefined,
                                photoRejected: ids.length ? false : x.photoRejected,
                                photoRejectReason: ids.length ? undefined : x.photoRejectReason,
                              }
                            : x
                        ),
                        dirtyIds: Array.from(new Set([...(p.dirtyIds || []), selectedEntity.id])),
                      };
                    });
                    for (const ph of nextList) {
                      if (!ws.photos[ph.id]) enqueueSync('PHOTO', ph.id, `Photo ${selectedEntity.code}`);
                    }
                  }}
                />

                <div className="flex gap-2 pt-2 border-t border-slate-200">
                  <button type="button" onClick={() => setAnomalyTarget(selectedEntity)} className="flex-1 py-2 rounded-lg bg-amber-600 text-white font-bold flex items-center justify-center gap-1">
                    <Flag className="w-3.5 h-3.5" /> Anomalie
                  </button>
                  <button type="button" onClick={() => setConfirmDeleteId(selectedEntity.id)} className="px-3 py-2 rounded-lg bg-red-600 text-white font-bold flex items-center justify-center gap-1">
                    <Trash2 className="w-3.5 h-3.5" /> Suppr.
                  </button>
                </div>
              </div>
            </aside>
          )}
        </div>
      )}

      {/* --- MODALE CAPTURE --- */}
      {captureForm && (
        <div className="fixed inset-0 z-40 bg-slate-950/70 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden sl-card">
            <div className="px-4 py-3 bg-slate-900 text-white flex items-center justify-between sl-header">
              <span className="font-extrabold text-sm">
                Nouveau {OBJECT_TYPE_MAP[captureForm.type].label} · {captureForm.id}
              </span>
              <button type="button" onClick={() => setCaptureForm(null)} className="p-1 rounded hover:bg-slate-800"><X className="w-4 h-4" /></button>
            </div>
            <div className="p-4 space-y-3 max-h-[75vh] overflow-y-auto text-xs">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-bold mb-1">Libellé</label>
                  <input type="text" value={captureForm.label} onChange={(e) => setCaptureForm((f) => f && { ...f, label: e.target.value })} placeholder="Auto si vide" className="w-full px-2.5 py-1.5 rounded border border-slate-300" />
                </div>
                <div>
                  <label className="block font-bold mb-1">Rattachement</label>
                  <select value={captureForm.attachmentStatus} onChange={(e) => setCaptureForm((f) => f && { ...f, attachmentStatus: e.target.value as AttachmentStatus })} className="w-full px-2.5 py-1.5 rounded border border-slate-300 font-bold">
                    <option value="CONFIRME">Confirmé</option>
                    <option value="A_CONFIRMER">À confirmer</option>
                  </select>
                </div>
              </div>

              {OBJECT_TYPE_MAP[captureForm.type].parentTypes.length > 0 && (
                <div>
                  <label className="block font-bold mb-1">Ouvrage parent</label>
                  <select value={captureForm.parentId} onChange={(e) => setCaptureForm((f) => f && { ...f, parentId: e.target.value })} className="w-full px-2.5 py-1.5 rounded border border-slate-300">
                    <option value="">— Aucun (orphelin Q07) —</option>
                    {ws.entities
                      .filter((e) => e.delegation === captureForm.delegation && OBJECT_TYPE_MAP[captureForm.type].parentTypes.includes(e.type))
                      .map((e) => <option key={e.id} value={e.id}>{e.code} — {e.label}</option>)}
                  </select>
                </div>
              )}

              <div className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 font-mono text-[11px]">
                <span>{captureForm.lat.toFixed(6)}, {captureForm.lon.toFixed(6)}</span>
                <button
                  type="button"
                  disabled={gpsAvgCount !== null}
                  onClick={handleAverageGps}
                  className="px-2 py-1 rounded bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-sans font-bold text-[10px] flex items-center gap-1"
                >
                  <Crosshair className="w-3 h-3" />
                  {gpsAvgCount !== null ? `Moyennage ${gpsAvgCount}/5…` : 'Moyennage GPS (5 pts)'}
                </button>
              </div>

              <SmartFormRenderer
                schema={smartForms[captureForm.type]}
                attrs={captureForm.attrs}
                onChange={(attrs) => setCaptureForm((f) => f && { ...f, attrs })}
                onOpenScanner={(field) => setScannerField(field)}
                bloomWarning={bloomWarning}
              />

              <div className="grid grid-cols-2 gap-2 text-xs">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Altitude Z (m, 3D optionnel)</label>
                  <input
                    type="number"
                    step="0.1"
                    value={captureForm.altitudeM ?? ''}
                    onChange={(e) => setCaptureForm((f) => f && { ...f, altitudeM: e.target.value === '' ? null : Number(e.target.value) })}
                    placeholder={liveGps?.altitudeM != null ? `${liveGps.altitudeM.toFixed(1)}` : 'Ex. 18.5'}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Géométrie</label>
                  <div className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 font-mono text-slate-700">
                    {captureForm.geometryType || OBJECT_TYPE_MAP[captureForm.type].geom}
                    {captureForm.geometryType === 'Polygon' && captureForm.coords ? ` (${Math.round(computePolygonAreaM2(captureForm.coords))} m²)` : ''}
                  </div>
                </div>
              </div>

              <PhotoField
                photo={captureForm.photos[0] || captureForm.photo}
                photos={captureForm.photos}
                expectedFileName={buildSenelecPhotoName({ delegation: captureForm.delegation, objetTag: OBJECT_TYPE_MAP[captureForm.type].tag, idObjet: captureForm.id })}
                delegation={captureForm.delegation}
                title={captureForm.label || captureForm.id}
                lat={captureForm.lat}
                lon={captureForm.lon}
                altitudeM={captureForm.altitudeM ?? liveGps?.altitudeM ?? null}
                hdop={liveGps?.hdop ?? null}
                actor={activeSession.username}
                authToken={activeSession.token}
                onChange={(photo) => setCaptureForm((f) => f && { ...f, photo, photos: photo ? [photo] : [] })}
                onChangeMany={(photos) => setCaptureForm((f) => f && { ...f, photos, photo: photos[0] || null })}
                compact
              />
            </div>
            <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button type="button" onClick={() => setCaptureForm(null)} className="px-3 py-2 rounded-lg border border-slate-300 text-xs font-bold">Annuler</button>
              <button type="button" onClick={handleSaveCapture} className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold sl-primary-btn">
                {captureForm.type === 'COMPTEUR' && burstMode ? 'Enregistrer & suivant (Rafale)' : 'Enregistrer hors-ligne'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* --- MODALE HSE (Annexe E.4 + §7.4) --- */}
      {showHseModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden sl-card">
            <div className="px-4 py-3 bg-amber-500 text-slate-950 flex items-center justify-between font-extrabold text-sm">
              <span className="flex items-center gap-2"><HardHat className="w-4 h-4" /> Validation HSE journalière (§7.4 & Annexe E.4)</span>
              <button type="button" onClick={() => setShowHseModal(false)}><X className="w-4 h-4" /></button>
            </div>
            <div className="p-4 space-y-3 text-xs max-h-[75vh] overflow-y-auto">
              <div className="grid grid-cols-2 gap-2">
                <input type="text" value={ws.hse.equipeCode} onChange={(e) => setWs((p) => ({ ...p, hse: { ...p.hse, equipeCode: e.target.value } }))} placeholder="Code équipe" className="px-2 py-1.5 rounded border border-slate-300 font-mono" />
                <input type="text" value={ws.hse.badgeRgcs} onChange={(e) => setWs((p) => ({ ...p, hse: { ...p.hse, badgeRgcs: e.target.value } }))} placeholder="N° badge RGCS" className="px-2 py-1.5 rounded border border-slate-300 font-mono" />
                <input type="text" value={ws.hse.monteurNom} onChange={(e) => setWs((p) => ({ ...p, hse: { ...p.hse, monteurNom: e.target.value } }))} placeholder="Monteur / Chef d'équipe" className="px-2 py-1.5 rounded border border-slate-300" />
                <input type="text" value={ws.hse.controleurSenelec} onChange={(e) => setWs((p) => ({ ...p, hse: { ...p.hse, controleurSenelec: e.target.value } }))} placeholder="Contrôleur commercial Senelec" className="px-2 py-1.5 rounded border border-slate-300" />
              </div>
              <div className="space-y-1.5">
                {HSE_EPI_ITEMS.map((item) => (
                  <label key={item.id} className="flex items-start gap-2 p-2 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer">
                    <input type="checkbox" checked={Boolean(ws.hse.checked[item.id])} onChange={(e) => setWs((p) => ({ ...p, hse: { ...p.hse, checked: { ...p.hse.checked, [item.id]: e.target.checked } } }))} className="mt-0.5" />
                    <span className="font-semibold">{item.label}</span>
                  </label>
                ))}
              </div>
              <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-[11px]">
                <div className="font-extrabold text-red-900 mb-1">Chaîne d’escalade d’incident (5 niveaux)</div>
                {HSE_ESCALATION_CHAIN.map((s) => (
                  <div key={s.level} className="text-red-800">{s.level}. <strong>{s.label}</strong> — {s.role}</div>
                ))}
              </div>
            </div>
            <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                disabled={!hseAllChecked}
                onClick={() => {
                  const nowIso = new Date().toISOString();
                  setWs((p) => ({ ...p, hse: { ...p.hse, validated: true, validatedAt: nowIso } }));
                  appendAuditLocal('HSE_VALIDATED', 'EQUIPE', ws.hse.equipeCode || activeSession.username, 'Checklist HSE journalière validée.');
                  enqueueSync('HSE', 'HSE', `HSE validée (${ws.hse.equipeCode || activeSession.username})`);
                  setShowHseModal(false);
                  showToast('Checklist HSE validée et mise en file de synchronisation.', 'success');
                }}
                className="px-4 py-2 rounded-lg bg-emerald-600 disabled:opacity-40 text-white text-xs font-extrabold flex items-center gap-1"
              >
                <CheckCircle2 className="w-4 h-4" /> Valider le départ terrain
              </button>
            </div>
          </div>
        </div>
      )}

      {/* --- MODALE ANOMALIE --- */}
      {anomalyTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md overflow-hidden sl-card">
            <div className="px-4 py-3 bg-red-700 text-white flex items-center justify-between font-extrabold text-sm">
              <span className="flex items-center gap-2"><ShieldAlert className="w-4 h-4" /> Signaler anomalie (constat strict)</span>
              <button type="button" onClick={() => setAnomalyTarget(null)}><X className="w-4 h-4" /></button>
            </div>
            <div className="p-4 space-y-3 text-xs">
              <div className="p-2 rounded bg-amber-50 border border-amber-300 text-amber-900 font-bold">
                Aucune intervention technique autorisée sur l’ouvrage ({anomalyTarget.code}).
              </div>
              <select value={anomalyDraft.circuit} onChange={(e) => { const c = e.target.value as AnomalyCircuitId; setAnomalyDraft({ circuit: c, motif: ANOMALY_CIRCUITS[c].motifs[0], observation: anomalyDraft.observation }); }} className="w-full px-2.5 py-2 rounded border border-slate-300 font-bold">
                {Object.values(ANOMALY_CIRCUITS).map((c) => <option key={c.id} value={c.id}>{c.label} — {c.delai}</option>)}
              </select>
              <select value={anomalyDraft.motif} onChange={(e) => setAnomalyDraft((d) => ({ ...d, motif: e.target.value }))} className="w-full px-2.5 py-2 rounded border border-slate-300">
                {ANOMALY_CIRCUITS[anomalyDraft.circuit].motifs.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
              <textarea rows={3} value={anomalyDraft.observation} onChange={(e) => setAnomalyDraft((d) => ({ ...d, observation: e.target.value }))} placeholder="Observation visuelle (zéro n° de téléphone)…" className="w-full px-2.5 py-2 rounded border border-slate-300" />
              {containsSenegalPhone(anomalyDraft.observation) && (
                <p className="text-red-700 font-bold flex items-center gap-1"><AlertOctagon className="w-3.5 h-3.5" /> Numéro de téléphone interdit.</p>
              )}
              <button
                type="button"
                disabled={containsSenegalPhone(anomalyDraft.observation)}
                onClick={() => {
                  const rec: AnomalyRecord = {
                    id: `ANO-${Date.now()}`, entityId: anomalyTarget.id, entityCode: anomalyTarget.code,
                    delegation: anomalyTarget.delegation, circuit: anomalyDraft.circuit, motif: anomalyDraft.motif,
                    observation: anomalyDraft.observation, photoId: null, createdAt: new Date().toISOString(),
                    createdBy: activeSession.username, statut: 'Signalée',
                    escalationLevel: anomalyDraft.circuit === 'SECURITE' ? 4 : 2,
                    pointFocalNotifie: anomalyDraft.circuit === 'SECURITE',
                  };
                  setWs((p) => ({ ...p, anomalies: [rec, ...p.anomalies] }));
                  enqueueSync('ANOMALIE', rec.id, `Anomalie ${rec.circuit} sur ${rec.entityCode}`);
                  setAnomalyTarget(null);
                  setAnomalyDraft({ circuit: 'SECURITE', motif: ANOMALY_CIRCUITS.SECURITE.motifs[0], observation: '' });
                  showToast(`Anomalie ${rec.circuit} enregistrée (${ANOMALY_CIRCUITS[rec.circuit].delai}).`, 'success');
                }}
                className="w-full py-2 rounded-lg bg-red-600 text-white font-extrabold disabled:opacity-40"
              >
                Enregistrer le constat
              </button>
            </div>
          </div>
        </div>
      )}

      {/* --- CONFIRMATION SUPPRESSION EN CASCADE --- */}
      {confirmDeleteId && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-sm p-4 space-y-3 text-xs sl-card">
            <div className="font-extrabold text-sm text-red-700 flex items-center gap-2">
              <AlertTriangle className="w-5 h-5" /> Suppression en cascade
            </div>
            <p className="text-slate-700">
              Supprimer <strong>{confirmDeleteId}</strong> entraînera également la suppression de{' '}
              <strong>{getDescendantIds(confirmDeleteId, ws.entities).length} objet(s) descendant(s)</strong> afin d’éviter tout orphelin.
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setConfirmDeleteId(null)} className="px-3 py-1.5 rounded border border-slate-300 font-bold">Annuler</button>
              <button type="button" onClick={handleConfirmDelete} className="px-3 py-1.5 rounded bg-red-600 text-white font-extrabold">Confirmer</button>
            </div>
          </div>
        </div>
      )}

      {/* Écran de déverrouillage coffre chiffré AES-GCM 256 */}
      {vaultLocked && (
        <div className="fixed inset-0 z-50 bg-slate-950/90 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setUnlockError('');
              const res = await loadWorkspaceNormalized(unlockInput);
              if (res.locked || !res.data) {
                setUnlockError('Phrase secrète incorrecte : impossible de déchiffrer la base locale.');
                return;
              }
              setEncryptionPassphrase(unlockInput);
              setWs({ ...createEmptyWorkspace(), ...res.data });
              setStorageEngine(res.engine);
              setVaultLocked(false);
              setUnlockInput('');
              setHydrated(true);
            }}
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-sm p-5 space-y-3"
          >
            <h2 className="font-extrabold text-sm flex items-center gap-2"><Lock className="w-4 h-4 text-emerald-600" /> Base locale chiffrée (AES-GCM 256)</h2>
            <p className="text-xs text-slate-600">Saisissez votre phrase secrète pour déchiffrer les données terrain IndexedDB v2.</p>
            <input type="password" required value={unlockInput} onChange={(e) => setUnlockInput(e.target.value)} placeholder="Phrase secrète" className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm" />
            {unlockError && <div className="text-xs font-bold text-red-600">{unlockError}</div>}
            <button type="submit" className="w-full py-2 rounded-lg bg-slate-900 text-white text-xs font-extrabold">Déverrouiller</button>
          </form>
        </div>
      )}

      {/* Modale Workforce accessible à tous les profils (agents & superviseurs) */}
      {showWorkforceModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-slate-50 rounded-2xl shadow-2xl border border-slate-200 w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden">
            <div className="px-4 py-3 bg-slate-900 text-white flex items-center justify-between">
              <span className="font-extrabold text-sm flex items-center gap-2">
                <ClipboardList className="w-4 h-4 text-cyan-400" /> Workforce — Tournées assignées
              </span>
              <button type="button" onClick={() => setShowWorkforceModal(false)} className="p-1 rounded hover:bg-slate-800">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4">
              <WorkforcePanel
                assignments={ws.assignments || []}
                entities={ws.entities}
                session={activeSession}
                onCreateOrUpdate={(a) => void handleSaveAssignment(a)}
                onFocusPoste={(posteId, lat, lon) => {
                  setShowWorkforceModal(false);
                  const target = posteId ? ws.entities.find((e) => e.id === posteId) : undefined;
                  if (target) {
                    setSelectedEntityId(target.id);
                    flyTo(target.lat, target.lon, 17);
                  } else if (lat && lon) {
                    flyTo(lat, lon, 16);
                  }
                  if (activeRole === 'arcgis_copil') setActiveRole('poste');
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Modales dédiées */}
      <AuthModal
        open={showAuthModal || (!session && !vaultLocked)}
        session={session}
        deviceId={deviceId}
        backendReachable={backendReachable}
        allowOfflineDemo={ALLOW_OFFLINE_DEMO}
        onAuthenticated={(next) => {
          setSession(next);
          try { localStorage.setItem('rgcs_session_v2', JSON.stringify(next)); } catch { /* ignore */ }
          if (!next.mustChangePassword) setShowAuthModal(false);
          else setShowAuthModal(true);
          const firstAllowed = ROLES.find((r) => r.allowedAuthRoles.includes(next.role));
          if (!ROLES.find((r) => r.id === activeRole)?.allowedAuthRoles.includes(next.role) && firstAllowed) {
            setActiveRole(firstAllowed.id);
          }
          showToast(
            next.mustChangePassword
              ? `Connecté (${next.username}) — veuillez modifier votre mot de passe initial.`
              : `Connecté : ${next.username} (${next.mode === 'BACKEND' ? 'JWT' : 'local'}).`,
            next.mustChangePassword ? 'info' : 'success'
          );
          if (next.token) {
            void handlePullServer(next.token, true);
          }
        }}
        onLogout={async () => {
          if (session?.token) await apiClient.logout(session.token).catch(() => {});
          try { localStorage.removeItem('rgcs_session_v2'); } catch { /* ignore */ }
          setEncryptionPassphrase('');
          setSession(null);
          setShowAuthModal(true);
          showToast('Déconnecté et jeton JWT révoqué.', 'info');
        }}
        onClose={session ? () => setShowAuthModal(false) : undefined}
      />

      <BarcodeScannerModal
        open={Boolean(scannerField)}
        existingSerials={existingSerials}
        onDetected={(code) => {
          if (scannerField && captureForm) {
            setCaptureForm((f) => f && { ...f, attrs: { ...f.attrs, [scannerField]: code } });
          }
          setScannerField(null);
        }}
        onClose={() => setScannerField(null)}
      />

      <OfflineTilesModal
        open={showOfflineModal}
        onClose={() => setShowOfflineModal(false)}
        session={activeSession}
        liveGps={liveGps}
        onInjectTestGps={(reading) => { setLiveGps(reading); setGnssFallbackM(reading.precisionM); showToast(`Fix NMEA actif : ±${reading.precisionM} m (${reading.satellites || 0} sats).`, 'success'); }}
        offlinePacks={ws.offlinePacks}
        onAddPack={(pack) => setWs((p) => ({ ...p, offlinePacks: [pack, ...p.offlinePacks] }))}
        activePmtilesUrl={ws.activePmtilesUrl || null}
        onSelectPmtilesUrl={(url) => setWs((p) => ({ ...p, activePmtilesUrl: url }))}
        encryptionEnabled={Boolean(encryptionPassphrase)}
        onSetEncryptionPassphrase={async (pass) => {
          setEncryptionPassphrase(pass);
          const { engine, bytes } = await saveWorkspaceNormalized(ws, pass || undefined);
          setStorageEngine(engine);
          setStorageBytes(bytes);
        }}
        syncedPhotoIds={syncedPhotoIds}
        onPurged={(n) => {
          setWs((p) => {
            const nextPhotos = { ...p.photos };
            for (const pid of syncedPhotoIds) {
              if (nextPhotos[pid]) nextPhotos[pid] = { ...nextPhotos[pid], blobStored: false, dataUrl: undefined };
            }
            return { ...p, photos: nextPhotos };
          });
          showToast(`${n} blob(s) photo synchronisé(s) purgé(s) du stockage local.`, 'success');
        }}
        onRemoteWipe={async () => {
          await wipeAllLocalData();
          setEncryptionPassphrase('');
          setWs(createEmptyWorkspace());
          if (!ALLOW_OFFLINE_DEMO) setSession(null);
          setShowOfflineModal(false);
          showToast('Effacement local complet exécuté (MDM).', 'info');
        }}
      />

      {/* Toast */}
      {toast && (
        <div className={`fixed bottom-4 right-4 z-50 px-4 py-2.5 rounded-xl shadow-xl text-xs font-extrabold text-white ${toast.tone === 'error' ? 'bg-red-600' : toast.tone === 'success' ? 'bg-emerald-600' : 'bg-slate-900'}`}>
          {toast.message}
        </div>
      )}
    </div>
  );
}
