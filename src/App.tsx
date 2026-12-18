import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Database,
  Flag,
  GitBranch,
  HardHat,
  Lock,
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
import { apiClient } from './api/client';
import { ArcGisConnector } from './components/ArcGisConnector';
import { AuthModal } from './components/AuthModal';
import { BarcodeScannerModal } from './components/BarcodeScannerModal';
import { CopilDashboard } from './components/CopilDashboard';
import { FieldMap } from './components/FieldMap';
import { N2N3ReceptionPanel } from './components/N2N3ReceptionPanel';
import { OfflineTilesModal } from './components/OfflineTilesModal';
import { PhaseBalanceCard } from './components/PhaseBalanceCard';
import { PhotoField } from './components/PhotoField';
import { SmartFormRenderer } from './components/SmartFormRenderer';
import { SerialBloomFilter } from './domain/bloomFilter';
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
  splitPolylineAtPoint,
} from './domain/engineering';
import { evaluateQualityReport } from './domain/qualityRules';
import { createSeedWorkspace } from './domain/seed';
import { DEFAULT_SMART_FORMS, mergeArcGisLayerDomains, type SmartFormSchema } from './domain/smartForms';
import type {
  AnomalyCircuitId,
  AnomalyRecord,
  AttachmentStatus,
  DailyReviewStatus,
  DelegationCode,
  FieldPhoto,
  NetworkEntity,
  ObjectTypeKey,
  RoleId,
  SyncQueueItem,
  UserSession,
  WorkspaceState,
} from './domain/types';
import {
  buildGnssMetadata,
  getOrCreateDeviceId,
  watchRealGnss,
  type LiveGpsReading,
} from './native/androidBridge';
import {
  loadWorkspaceNormalized,
  saveWorkspaceNormalized,
  wipeAllLocalData,
} from './storage/normalizedDb';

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
  coords?: [number, number][];
  photo: FieldPhoto | null;
  attrs: Record<string, unknown>;
}

export default function App() {
  const deviceId = useMemo(() => getOrCreateDeviceId(), []);
  const [hydrated, setHydrated] = useState(false);
  const [storageEngine, setStorageEngine] = useState('IndexedDB v2');
  const [storageBytes, setStorageBytes] = useState(0);
  const [ws, setWs] = useState<WorkspaceState>(() => createSeedWorkspace());
  const [smartForms, setSmartForms] = useState<Record<ObjectTypeKey, SmartFormSchema>>(DEFAULT_SMART_FORMS);
  const [deletedIdsQueue, setDeletedIdsQueue] = useState<string[]>([]);

  // Session nominative (par défaut session locale démo pour accès immédiat ; connexion JWT + RBAC dans AuthModal)
  const [session, setSession] = useState<UserSession>(() => {
    try {
      const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('rgcs_session_v2') : null;
      if (saved) return JSON.parse(saved) as UserSession;
    } catch { /* ignore */ }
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
  const [backendReachable, setBackendReachable] = useState(false);
  const [bloomFilter, setBloomFilter] = useState<SerialBloomFilter | null>(null);

  // UI state
  const [activeRole, setActiveRole] = useState<RoleId>('depart');
  const [adminTab, setAdminTab] = useState<'copil' | 'arcgis'>('copil');
  const [isOnline, setIsOnline] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [gnssFallbackM, setGnssFallbackM] = useState(2.1);
  const [liveGps, setLiveGps] = useState<LiveGpsReading | null>(null);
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
  const [captureMode, setCaptureMode] = useState<{ type: ObjectTypeKey } | null>(null);
  const [draftCoords, setDraftCoords] = useState<[number, number][]>([]);
  const [captureForm, setCaptureForm] = useState<CaptureDraft | null>(null);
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

  // Hydratation IndexedDB v2 normalisée
  useEffect(() => {
    let active = true;
    loadWorkspaceNormalized().then(({ data, engine }) => {
      if (!active) return;
      setStorageEngine(engine);
      if (data && Array.isArray(data.entities) && data.entities.length > 0) {
        const seed = createSeedWorkspace();
        setWs({ ...seed, ...data });
      }
      setHydrated(true);
    });
    return () => { active = false; };
  }, []);

  // Sauvegarde normalisée debounced
  useEffect(() => {
    if (!hydrated) return undefined;
    const t = window.setTimeout(() => {
      saveWorkspaceNormalized(ws).then(({ engine, bytes }) => {
        setStorageEngine(engine);
        setStorageBytes(bytes);
      });
    }, 350);
    return () => window.clearTimeout(t);
  }, [hydrated, ws]);

  // Ping API backend + écoute GNSS réelle
  useEffect(() => {
    apiClient.health().then(() => setBackendReachable(true)).catch(() => setBackendReachable(false));
    let stop: (() => void) | null = null;
    watchRealGnss(
      (reading) => setLiveGps(reading),
      () => { /* repli silencieux vers saisie manuelle */ }
    ).then((fn) => { stop = fn; });
    return () => { stop?.(); };
  }, []);

  // Vérification MDM remote wipe & téléchargement filtre de Bloom à la connexion JWT
  useEffect(() => {
    if (!session.token) return;
    apiClient.fetchBloomFilter(session.token)
      .then((b) => setBloomFilter(SerialBloomFilter.deserialize(b)))
      .catch(() => {});
    apiClient.getMdmStatus(session.token, deviceId)
      .then(async (st) => {
        if (st.wipeRequired) {
          await wipeAllLocalData();
          await apiClient.ackMdmWipe(session.token!, deviceId).catch(() => {});
          setWs(createSeedWorkspace());
          showToast(`Ordre d'effacement MDM exécuté : ${st.reason || 'sécurité'}.`, 'error');
        }
      })
      .catch(() => {});
  }, [session.token, deviceId, showToast]);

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
        { id: `AUD-${Date.now()}-${Math.floor(Math.random() * 999)}`, timestamp: new Date().toISOString(), actor: session.username, role: session.role, action, targetType, targetId, summary, deviceId },
        ...prev.auditLogs.slice(0, 499),
      ],
    }));
  }, [session.username, session.role, deviceId]);

  const enqueueSync = useCallback((type: SyncQueueItem['type'], target: string, summary: string) => {
    setWs((prev) => ({
      ...prev,
      syncQueue: [{ id: `SQ-${Date.now()}-${Math.floor(Math.random() * 999)}`, type, target, summary, timestamp: new Date().toISOString(), status: 'PENDING' }, ...prev.syncQueue],
    }));
  }, []);

  const flyTo = useCallback((lat: number, lon: number, zoom = 17) => {
    setFlyTarget({ lat, lon, zoom, ts: Date.now() });
  }, []);

  // Synchronisation réelle vers backend API (ou simulation locale hors-ligne)
  const handleSyncNow = async () => {
    if (!isOnline) {
      showToast('Mode hors-ligne actif : les modifications restent dans la file sécurisée.', 'info');
      return;
    }
    if (!session.token) {
      showToast('Connectez-vous au backend JWT (bouton compte) pour synchroniser vers le serveur.', 'info');
      return;
    }
    setIsSyncing(true);
    try {
      const res = await apiClient.pushSync(session.token, {
        entities: ws.entities,
        deleteIds: deletedIdsQueue,
        anomalies: ws.anomalies,
        reserves: ws.reserves,
        risks: ws.risks,
        receptions: ws.receptions,
        n1Validations: ws.n1Validations,
        deviceId,
      });
      setDeletedIdsQueue([]);
      setWs((prev) => ({ ...prev, syncQueue: [], lastSyncAt: res.serverTime }));
      const bf = await apiClient.fetchBloomFilter(session.token).catch(() => null);
      if (bf) setBloomFilter(SerialBloomFilter.deserialize(bf));
      showToast(`Synchro OK : ${res.accepted} objet(s), ${res.conflicts.length} conflit(s) série.`, 'success');
    } catch (e) {
      showToast(`Erreur synchro : ${(e as Error).message}`, 'error');
    } finally {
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

  const openCaptureModal = (type: ObjectTypeKey, lat: number, lon: number, coords?: [number, number][], snappedToId?: string) => {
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
      id: generateEntityId(type, delegation, existingIds),
      type,
      label: '',
      delegation,
      parentId: defaultParent,
      attachmentStatus: 'CONFIRME',
      lat,
      lon,
      coords,
      photo: null,
      attrs: defaults,
    });
    setCaptureMode(null);
    setDraftCoords([]);
  };

  const handleMapClick = (lat: number, lon: number, snappedToId?: string) => {
    if (!captureMode) return;
    const def = OBJECT_TYPE_MAP[captureMode.type];
    if (def.geom === 'LineString') {
      setDraftCoords((prev) => [...prev, [lat, lon]]);
    } else {
      openCaptureModal(captureMode.type, lat, lon, undefined, snappedToId);
    }
  };

  const handleFinishDraft = () => {
    if (!captureMode || draftCoords.length < 2) return;
    const mid = draftCoords[Math.floor(draftCoords.length / 2)];
    openCaptureModal(captureMode.type, mid[0], mid[1], draftCoords);
  };

  const handleSaveCapture = () => {
    if (!captureForm) return;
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
        const brcId = generateEntityId('BRANCHEMENT', captureForm.delegation, existingIds);
        const pdlId = generateEntityId('PDL', captureForm.delegation, existingIds);
        newEntities.push({
          id: brcId, globalId: generateGlobalId(), code: brcId, type: 'BRANCHEMENT',
          label: `Branchement ${brcId}`, delegation: captureForm.delegation, sd: p.sd, parentId: p.id,
          attachmentStatus: captureForm.attachmentStatus, lat: (p.lat + captureForm.lat) / 2, lon: (p.lon + captureForm.lon) / 2,
          coords: [[p.lat, p.lon], [captureForm.lat, captureForm.lon]], precisionGps: gnssMeta.precisionM, gnssMeta,
          photoId: null, createdAt: now, createdBy: session.username, updatedAt: now, updatedBy: session.username,
          deviceId, reviewStatus: 'NON_REVU', version: 1,
          attrs: { section: captureForm.attrs.phase === 'Triphasé' ? '4x16' : '2x16', modePose: 'aérien', etatConstate: 'Bon' },
        });
        newEntities.push({
          id: pdlId, globalId: generateGlobalId(), code: pdlId, type: 'PDL',
          label: `PDL ${pdlId}`, delegation: captureForm.delegation, sd: p.sd, parentId: brcId,
          attachmentStatus: captureForm.attachmentStatus, lat: captureForm.lat, lon: captureForm.lon,
          precisionGps: gnssMeta.precisionM, gnssMeta, photoId: null, createdAt: now, createdBy: session.username,
          updatedAt: now, updatedBy: session.username, deviceId, reviewStatus: 'NON_REVU', version: 1,
          attrs: { usage: 'Domestique', etatConstate: 'Bon' },
        });
        actualParentId = pdlId;
      }
    }

    let photoId: string | null = null;
    if (captureForm.photo) {
      photoId = captureForm.photo.id;
      newPhotos[photoId] = captureForm.photo;
    }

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
      lat: captureForm.lat,
      lon: captureForm.lon,
      coords: captureForm.coords,
      precisionGps: gnssMeta.precisionM,
      gnssMeta,
      photoId,
      createdAt: now,
      createdBy: session.username,
      updatedAt: now,
      updatedBy: session.username,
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
    }));
    enqueueSync('CREATE', created.id, `Création ${created.type} ${created.code}`);
    appendAuditLocal('CREATE', created.type, created.id, `Création ${created.label} (${created.attachmentStatus}).`);

    if (captureForm.type === 'COMPTEUR' && burstMode) {
      const next = burstCount + 1;
      setBurstCount(next);
      const nextIds = new Set([...existingIds, ...newEntities.map((x) => x.id)]);
      const phases = ['L1', 'L2', 'L3'];
      const nextPhase = phases[(phases.indexOf(String(captureForm.attrs.phase)) + 1) % 3];
      setCaptureForm((prev) =>
        prev
          ? { ...prev, id: generateEntityId('COMPTEUR', prev.delegation, nextIds), lat: prev.lat + (Math.random() - 0.5) * 0.00004, lon: prev.lon + (Math.random() - 0.5) * 0.00004, photo: null, attrs: { ...prev.attrs, numeroSerie: '', phase: nextPhase, observation: '' } }
          : null
      );
      showToast(`Rafale #${next} enregistré ! Suivant sur phase ${nextPhase}.`, 'success');
    } else {
      setCaptureForm(null);
      setSelectedEntityId(created.id);
      showToast(`${OBJECT_TYPE_MAP[created.type].label} ${created.code} enregistré.`, 'success');
    }
  };

  const handleSplitTroncon = (tronconId: string) => {
    const t = indexes.entityMap.get(tronconId);
    if (!t || !t.coords || t.coords.length < 2) return;
    const midLat = (t.coords[0][0] + t.coords[t.coords.length - 1][0]) / 2;
    const midLon = (t.coords[0][1] + t.coords[t.coords.length - 1][1]) / 2;
    const res = splitPolylineAtPoint(t.coords, midLat, midLon, 500);
    if (!res) return;
    const now = new Date().toISOString();
    const newId = generateEntityId('TRONCON_BT', t.delegation, existingIds);
    const second: NetworkEntity = {
      ...t,
      id: newId,
      globalId: generateGlobalId(),
      code: newId,
      label: `${t.label} (B)`,
      parentId: t.id,
      lat: (res.second[0][0] + res.second[res.second.length - 1][0]) / 2,
      lon: (res.second[0][1] + res.second[res.second.length - 1][1]) / 2,
      coords: res.second,
      createdAt: now,
      createdBy: session.username,
      updatedAt: now,
      updatedBy: session.username,
      version: 1,
    };
    setWs((prev) => ({
      ...prev,
      entities: [
        ...prev.entities.map((e) => (e.id === t.id ? { ...e, label: `${t.label} (A)`, coords: res.first, updatedAt: now, updatedBy: session.username, version: e.version + 1 } : e)),
        second,
      ],
    }));
    appendAuditLocal('SPLIT_TRONCON', 'TRONCON_BT', t.id, `Scission topologique en ${t.code} (A) et ${second.code}.`);
    showToast(`Tronçon scindé en ${t.code} (A) et ${second.code}.`, 'success');
  };

  const handleConfirmDelete = () => {
    if (!confirmDeleteId) return;
    const { remaining, deletedIds } = deleteEntityCascade(confirmDeleteId, ws.entities);
    setWs((prev) => ({ ...prev, entities: remaining }));
    setDeletedIdsQueue((prev) => [...prev, ...deletedIds]);
    enqueueSync('DELETE', confirmDeleteId, `Suppression en cascade (${deletedIds.length} objets)`);
    appendAuditLocal('DELETE_CASCADE', 'ENTITY', confirmDeleteId, `Suppression en cascade : ${deletedIds.length} objet(s) retiré(s).`);
    setConfirmDeleteId(null);
    setSelectedEntityId(null);
    showToast(`${deletedIds.length} objet(s) supprimé(s) sans orphelin.`, 'info');
  };

  const postes = useMemo(() => ws.entities.filter((e) => e.type === 'POSTE_HTA_BT'), [ws.entities]);
  const filteredPostes = useMemo(
    () =>
      postes.filter((p) => {
        if (posteDelFilter !== 'Toutes' && p.delegation !== posteDelFilter) return false;
        if (posteSearch.trim() && !`${p.code} ${p.label} ${p.sd || ''}`.toLowerCase().includes(posteSearch.toLowerCase())) return false;
        return true;
      }),
    [postes, posteDelFilter, posteSearch]
  );
  const selectedPoste = postes.find((p) => p.id === selectedPosteId) || postes[0] || null;
  const departsInDel = useMemo(() => ws.entities.filter((e) => e.type === 'DEPART_BT' && e.delegation === departDelFilter), [ws.entities, departDelFilter]);
  const selectedDepart = departsInDel.find((d) => d.id === selectedDepartId) || departsInDel[0] || null;
  const selectedDepartEng = useMemo(
    () => computeDepartEngineering(selectedDepart, selectedDepart ? indexes.byDepart.get(selectedDepart.code) || [] : [], indexes.entityMap, { maxLengthM: ws.qualityConfig.maxDepartLengthM, maxImbalancePct: ws.qualityConfig.maxPhaseImbalancePct, fkMap: indexes.fkMap }),
    [selectedDepart, indexes, ws.qualityConfig]
  );
  const selectedEntity = selectedEntityId ? indexes.entityMap.get(selectedEntityId) || null : null;

  const bloomWarning = useMemo(() => {
    if (!captureForm || captureForm.type !== 'COMPTEUR') return null;
    const s = String(captureForm.attrs.numeroSerie || '').trim().toUpperCase();
    if (s.length < 4) return null;
    if (existingSerials.has(s)) return `Doublon détecté localement : ${s} existe déjà.`;
    if (bloomFilter?.mightContain(s)) return `Alerte inter-équipes (filtre de Bloom) : ${s} probablement déjà saisi par une autre tablette.`;
    return null;
  }, [captureForm, existingSerials, bloomFilter]);

  const hseAllChecked = HSE_EPI_ITEMS.every((i) => ws.hse.checked[i.id]);
  const syncedPhotoIds = useMemo(() => Object.values(ws.photos).filter((p) => p.remoteUrl && p.blobStored).map((p) => p.id), [ws.photos]);
  const allowedRoles = ROLES.filter((r) => r.allowedAuthRoles.includes(session.role));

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
          <button type="button" onClick={() => setSunlightMode((s) => !s)} className={`p-1.5 rounded-lg border text-xs font-bold ${sunlightMode ? 'bg-yellow-300 text-black border-black' : 'bg-slate-800 border-slate-700 text-slate-200'}`} title="Mode Plein Soleil">
            <Sun className="w-4 h-4" />
          </button>
          <button type="button" onClick={() => setIsOnline((o) => !o)} className={`px-2 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 ${isOnline ? 'bg-emerald-700 text-white' : 'bg-amber-600 text-white'}`} title="Simuler en ligne / hors-ligne">
            {isOnline ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
          </button>
          <button type="button" onClick={handleSyncNow} disabled={isSyncing} className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold flex items-center gap-1">
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
            <span className="hidden md:inline">Sync</span>
            {ws.syncQueue.length > 0 && <span className="px-1.5 py-0.5 rounded-full bg-amber-500 text-black text-[10px] font-extrabold">{ws.syncQueue.length}</span>}
          </button>
          <button type="button" onClick={() => setShowAuthModal(true)} className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-bold flex items-center gap-1.5" title={AUTH_ROLE_LABELS[session.role]}>
            <UserCheck className={`w-3.5 h-3.5 ${session.mode === 'BACKEND' ? 'text-emerald-400' : 'text-amber-300'}`} />
            <span className="max-w-[96px] truncate hidden lg:inline">{session.username}</span>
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
          <button type="button" onClick={() => setShowHseModal(true)} className={`px-2 py-0.5 rounded font-bold flex items-center gap-1 ${ws.hse.validated ? 'bg-emerald-600 text-white' : 'bg-amber-500 text-slate-950'}`}>
            <HardHat className="w-3 h-3" /> HSE : {ws.hse.validated ? 'Validé' : 'À valider'}
          </button>
          <span className="flex items-center gap-1 text-slate-300">
            {ws.enforceOnePosteAtATime && ws.activeLockedPosteId ? <Lock className="w-3 h-3 text-amber-300" /> : <Unlock className="w-3 h-3 text-slate-400" />}
            Poste actif : <strong className="font-mono">{ws.activeLockedPosteId || 'Libre'}</strong>
          </span>
        </div>
        <div className="flex items-center gap-3 text-[10px]">
          <span className="flex items-center gap-1"><Database className="w-3 h-3" /> {storageEngine} · {formatBytes(storageBytes)}</span>
          <span className={backendReachable ? 'text-emerald-400 font-bold' : 'text-amber-300'}>
            API : {backendReachable ? (session.mode === 'BACKEND' ? 'JWT connecté' : 'En ligne') : 'Hors-ligne'}
          </span>
          <button type="button" onClick={() => { setWs(createSeedWorkspace()); showToast('Jeu de données démo réinitialisé.', 'info'); }} className="hover:text-white flex items-center gap-1" title="Réinitialiser la démo">
            <RotateCcw className="w-3 h-3" /> Reset
          </button>
        </div>
      </div>

      {/* --- CORPS PRINCIPAL --- */}
      {activeRole === 'arcgis_copil' ? (
        <main className="flex-1 overflow-y-auto p-4 max-w-6xl w-full mx-auto space-y-4">
          <div className="flex gap-2">
            <button type="button" onClick={() => setAdminTab('copil')} className={`px-4 py-2 rounded-xl text-xs font-extrabold flex items-center gap-1.5 ${adminTab === 'copil' ? 'bg-slate-900 text-white' : 'bg-white border border-slate-300 text-slate-700'}`}>
              <BarChart3 className="w-4 h-4" /> COPIL & Reporting (M1–M13)
            </button>
            <button type="button" onClick={() => setAdminTab('arcgis')} className={`px-4 py-2 rounded-xl text-xs font-extrabold flex items-center gap-1.5 ${adminTab === 'arcgis' ? 'bg-slate-900 text-white' : 'bg-white border border-slate-300 text-slate-700'}`}>
              <Server className="w-4 h-4" /> ArcGIS REST / Exports / Sécurité
            </button>
          </div>
          {adminTab === 'copil' ? (
            <CopilDashboard
              workspace={ws}
              actor={session.username}
              onResolveReserve={(id) => setWs((p) => ({ ...p, reserves: p.reserves.map((r) => (r.id === id ? { ...r, statut: 'Levée', resolvedAt: new Date().toISOString() } : r)) }))}
              onAddRisk={(risk) => setWs((p) => ({ ...p, risks: [risk, ...p.risks] }))}
              onToggleRiskStatus={(id) => setWs((p) => ({ ...p, risks: p.risks.map((r) => (r.id === id ? { ...r, statut: r.statut === 'Ouvert' ? 'Surveillé' : r.statut === 'Surveillé' ? 'Maîtrisé' : 'Ouvert' } : r)) }))}
              onToast={showToast}
            />
          ) : (
            <ArcGisConnector
              workspace={ws}
              session={session}
              onImportEntities={(newPostes) => {
                setWs((p) => {
                  const ids = new Set(p.entities.map((e) => e.id));
                  const fresh = newPostes.filter((x) => !ids.has(x.id));
                  return { ...p, entities: [...p.entities, ...fresh] };
                });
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
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-extrabold text-sm truncate">Postes HTA/BT ({filteredPostes.length})</h2>
                    <button type="button" onClick={() => setCaptureMode({ type: 'POSTE_HTA_BT' })} className="px-2.5 py-1.5 rounded-lg bg-blue-600 text-white font-bold flex items-center gap-1 shrink-0">
                      <Plus className="w-3.5 h-3.5" /> Poste
                    </button>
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
                    {filteredPostes.map((p) => {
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
                              const id = generateEntityId('DEPART_BT', selectedPoste.delegation, existingIds);
                              const now = new Date().toISOString();
                              const dep: NetworkEntity = {
                                id, globalId: generateGlobalId(), code: id, type: 'DEPART_BT',
                                label: newDepartDraft.label || `Départ ${id}`, delegation: selectedPoste.delegation, sd: selectedPoste.sd,
                                parentId: tbt?.id || selectedPoste.id, attachmentStatus: 'CONFIRME',
                                lat: selectedPoste.lat, lon: selectedPoste.lon, precisionGps: gnssFallbackM,
                                photoId: null, createdAt: now, createdBy: session.username, updatedAt: now, updatedBy: session.username,
                                reviewStatus: 'NON_REVU', version: 1,
                                attrs: { quartier: newDepartDraft.quartier, methodeIdentification: newDepartDraft.methode, numeroEtiquette: newDepartDraft.etiquette, statut: 'Prêt pour relevé terrain', modePose: newDepartDraft.modePose, color: DEPART_COLORS[ws.entities.length % DEPART_COLORS.length], etatConstate: 'Bon' },
                              };
                              setWs((p) => ({ ...p, entities: [...p.entities, dep] }));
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
                  session={session}
                  onValidateN1={async (posteId, delegation, validated, supervisor, comment, blockingCount) => {
                    const v = { posteId, delegation, validated, validatedAt: validated ? new Date().toISOString() : null, supervisor, comment, blockingCount };
                    setWs((p) => ({ ...p, n1Validations: { ...p.n1Validations, [posteId]: v } }));
                    appendAuditLocal(validated ? 'N1_VALIDATE' : 'N1_REVOKE', 'POSTE_HTA_BT', posteId, `N1 ${validated ? 'validé' : 'rouvert'} sur ${posteId}.`);
                    if (session.token) apiClient.validateN1(session.token, v).catch(() => {});
                    showToast(`Poste ${posteId} ${validated ? 'validé N1' : 'rouvert'}.`, 'success');
                  }}
                  onUpdateReception={async (posteId, actionName, next, reserveMotif) => {
                    setWs((p) => ({
                      ...p,
                      receptions: { ...p.receptions, [posteId]: next },
                      reserves: reserveMotif
                        ? [{ id: `RES-${Date.now()}`, delegation: next.delegation, posteId, lot: posteId, niveau: 'N3 (DSI SIG)', motif: reserveMotif, joursOuvresEcoules: 0, slaJoursOuvres: 10, statut: 'Ouverte', responsable: session.fullName }, ...p.reserves]
                        : p.reserves,
                    }));
                    appendAuditLocal(`RECEPTION_${actionName}`, 'POSTE_HTA_BT', posteId, `${posteId} → ${next.status}${next.controle100Pct ? ' (CONTRÔLE 100 %)' : ''}.`);
                    if (session.token) apiClient.transitionReception(session.token, posteId, actionName, next).catch(() => {});
                    showToast(`${posteId} → ${next.status}${next.controle100Pct ? ' · Contrôle 100 % déclenché !' : ''}`, next.controle100Pct ? 'error' : 'success');
                  }}
                  onReviewEntity={(entityId, status: DailyReviewStatus, comment?: string, rejectPhoto?: boolean) => {
                    const now = new Date().toISOString();
                    setWs((p) => ({
                      ...p,
                      entities: p.entities.map((e) =>
                        e.id === entityId
                          ? { ...e, reviewStatus: status, reviewedAt: now, reviewedBy: session.username, reviewComment: comment, photoRejected: Boolean(rejectPhoto), photoRejectReason: rejectPhoto ? comment : undefined }
                          : e
                      ),
                    }));
                  }}
                  onFocusEntity={(ent) => { setSelectedEntityId(ent.id); flyTo(ent.lat, ent.lon, 18); }}
                  onUpdateQualityConfig={(cfg) => {
                    setWs((p) => ({ ...p, qualityConfig: cfg }));
                    if (session.token) apiClient.updateQualityConfig(session.token, cfg).catch(() => {});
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
              onOpenOfflineTiles={() => setShowOfflineModal(true)}
              isOnline={isOnline}
              sunlightMode={sunlightMode}
              mapViewRef={mapViewRef}
              flyTarget={flyTarget}
              layoutTick={layoutTick}
              errorEntityIds={errorEntityIds}
              liveGps={liveGps}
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
                  <div>GPS : {selectedEntity.lat.toFixed(6)}, {selectedEntity.lon.toFixed(6)} (±{selectedEntity.precisionGps} m)</div>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">Statut de rattachement (p. 29)</label>
                  <select
                    value={selectedEntity.attachmentStatus}
                    onChange={(e) => {
                      const st = e.target.value as AttachmentStatus;
                      setWs((p) => ({ ...p, entities: p.entities.map((x) => (x.id === selectedEntity.id ? { ...x, attachmentStatus: st, updatedAt: new Date().toISOString(), updatedBy: session.username, version: x.version + 1 } : x)) }));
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
                    setWs((p) => ({ ...p, entities: p.entities.map((x) => (x.id === selectedEntity.id ? { ...x, attrs: nextAttrs, updatedAt: new Date().toISOString(), updatedBy: session.username, version: x.version + 1 } : x)) }));
                    enqueueSync('UPDATE', selectedEntity.id, `Màj ${selectedEntity.code}`);
                  }}
                />

                <PhotoField
                  photo={selectedEntity.photoId ? ws.photos[selectedEntity.photoId] || null : null}
                  expectedFileName={buildSenelecPhotoName({ delegation: selectedEntity.delegation, idPoste: indexes.fkMap.get(selectedEntity.id)?.ID_POSTE, idDepart: indexes.fkMap.get(selectedEntity.id)?.ID_DEPART, objetTag: OBJECT_TYPE_MAP[selectedEntity.type].tag, idObjet: selectedEntity.code })}
                  delegation={selectedEntity.delegation}
                  title={selectedEntity.label}
                  lat={selectedEntity.lat}
                  lon={selectedEntity.lon}
                  actor={session.username}
                  onChange={(ph) => {
                    if (ph) {
                      setWs((p) => ({
                        ...p,
                        photos: { ...p.photos, [ph.id]: ph },
                        entities: p.entities.map((x) => (x.id === selectedEntity.id ? { ...x, photoId: ph.id, photoRejected: false, photoRejectReason: undefined } : x)),
                      }));
                    } else {
                      setWs((p) => ({ ...p, entities: p.entities.map((x) => (x.id === selectedEntity.id ? { ...x, photoId: null } : x)) }));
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

              <SmartFormRenderer
                schema={smartForms[captureForm.type]}
                attrs={captureForm.attrs}
                onChange={(attrs) => setCaptureForm((f) => f && { ...f, attrs })}
                onOpenScanner={(field) => setScannerField(field)}
                bloomWarning={bloomWarning}
              />

              <PhotoField
                photo={captureForm.photo}
                expectedFileName={buildSenelecPhotoName({ delegation: captureForm.delegation, objetTag: OBJECT_TYPE_MAP[captureForm.type].tag, idObjet: captureForm.id })}
                delegation={captureForm.delegation}
                title={captureForm.label || captureForm.id}
                lat={captureForm.lat}
                lon={captureForm.lon}
                actor={session.username}
                onChange={(photo) => setCaptureForm((f) => f && { ...f, photo })}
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
                  setWs((p) => ({ ...p, hse: { ...p.hse, validated: true, validatedAt: new Date().toISOString() } }));
                  appendAuditLocal('HSE_VALIDATED', 'EQUIPE', ws.hse.equipeCode, 'Checklist HSE journalière validée.');
                  setShowHseModal(false);
                  showToast('Checklist HSE validée.', 'success');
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
                    createdBy: session.username, statut: 'Signalée',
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

      {/* Modales dédiées */}
      <AuthModal
        open={showAuthModal}
        session={session}
        deviceId={deviceId}
        backendReachable={backendReachable}
        onAuthenticated={(next) => {
          setSession(next);
          try { localStorage.setItem('rgcs_session_v2', JSON.stringify(next)); } catch { /* ignore */ }
          setShowAuthModal(false);
          const firstAllowed = ROLES.find((r) => r.allowedAuthRoles.includes(next.role));
          if (firstAllowed && !firstAllowed.allowedAuthRoles.includes(session.role)) setActiveRole(firstAllowed.id);
          showToast(`Connecté : ${next.username} (${next.mode === 'BACKEND' ? 'JWT' : 'local'}).`, 'success');
        }}
        onClose={() => setShowAuthModal(false)}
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
        session={session}
        liveGps={liveGps}
        onInjectTestGps={(reading) => { setLiveGps(reading); setGnssFallbackM(reading.precisionM); showToast(`Fix NMEA actif : ±${reading.precisionM} m (${reading.satellites || 0} sats).`, 'success'); }}
        offlinePacks={ws.offlinePacks}
        onAddPack={(pack) => setWs((p) => ({ ...p, offlinePacks: [pack, ...p.offlinePacks] }))}
        syncedPhotoIds={syncedPhotoIds}
        onPurged={(n) => showToast(`${n} blob(s) photo synchronisé(s) purgé(s) du stockage local.`, 'success')}
        onRemoteWipe={async () => {
          await wipeAllLocalData();
          setWs(createSeedWorkspace());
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
