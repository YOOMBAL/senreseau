import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Database,
  Download,
  FileJson,
  FileSpreadsheet,
  KeyRound,
  RefreshCw,
  Server,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { apiClient, type AdminUserRecord, type RolesCatalogResponse } from '../api/client';
import { buildArcGisAuthorizeUrl, generatePkcePair, type ArcGisServiceSummary } from '../arcgis/restClient';
import { exportWorkspaceWorkbookXlsx } from '../domain/officeExports';
import { sessionHasPermission } from '../domain/roles';
import { getEntityPhotoIds } from '../domain/utilityNetwork';
import { AUTH_ROLE_LABELS, DELEGATIONS, OBJECT_TYPES } from '../domain/constants';
import {
  buildEsriJsonFeatures,
  buildGeoJSONExport,
  buildNormalizedCsvH2MC,
  buildPhotoManifestCsv,
  buildShapefileZip,
  downloadBlob,
  downloadTextFile,
  parseImportedEntities,
  parseImportedPostes,
} from '../domain/exports';
import { formatDateTimeFR } from '../domain/engineering';
import { isPosteReadyForExport } from '../domain/qualityRules';
import type {
  ArcGisLogEntry,
  AuditLogEntry,
  AuthRole,
  CrsCode,
  DelegationCode,
  NetworkEntity,
  UserSession,
  WorkspaceState,
} from '../domain/types';
import { blobToBase64, dataUrlToBase64, getPhotoBlob } from '../storage/normalizedDb';

interface ArcGisConnectorProps {
  workspace: WorkspaceState;
  session: UserSession | null;
  mdmAllowExport?: boolean | null;
  onImportEntities: (newPostes: NetworkEntity[]) => void;
  onUpdateEntitiesMeta?: (updates: { id: string; objectId?: number }[]) => void;
  onAddLog: (entry: Omit<ArcGisLogEntry, 'id' | 'timestamp'>) => void;
  onMergeLayerSchema: (layerId: number, schemaJson: Record<string, unknown>) => void;
  onToast: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export function ArcGisConnector({
  workspace, session, mdmAllowExport = null, onImportEntities, onUpdateEntitiesMeta, onAddLog, onMergeLayerSchema, onToast,
}: ArcGisConnectorProps) {
  const [tab, setTab] = useState<'rest' | 'exports' | 'security'>('rest');
  const [useLocalMock, setUseLocalMock] = useState(true);
  const [featureServerUrl, setFeatureServerUrl] = useState('https://sig.senelec.sn/server/rest/services/RGCS_Staging/FeatureServer');
  const [portalUrl, setPortalUrl] = useState('https://sig.senelec.sn/portal');
  const [clientId, setClientId] = useState('rgcs-field-collector');
  const [token, setToken] = useState('');
  const [refreshToken, setRefreshToken] = useState('');
  const [selectedLayerId, setSelectedLayerId] = useState<string>('ALL');
  const [includeAttachments, setIncludeAttachments] = useState(true);
  const [gdbVersion, setGdbVersion] = useState('sde.RGCS_STAGING');
  const [serviceInfo, setServiceInfo] = useState<ArcGisServiceSummary | null>(null);
  const [busy, setBusy] = useState(false);

  const [crs, setCrs] = useState<CrsCode>('EPSG:4326');
  const [delFilter, setDelFilter] = useState('ALL');
  const [posteFilter, setPosteFilter] = useState('ALL');
  const [layerFilter, setLayerFilter] = useState('ALL');
  const [onlyValidated, setOnlyValidated] = useState(true);

  const [auditInfo, setAuditInfo] = useState<{ items: AuditLogEntry[]; chainValid: boolean } | null>(null);
  const [users, setUsers] = useState<AdminUserRecord[]>([]);
  const [rolesCatalog, setRolesCatalog] = useState<RolesCatalogResponse | null>(null);
  const [showRolesMatrix, setShowRolesMatrix] = useState(false);
  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState('ALL');
  const [userDelFilter, setUserDelFilter] = useState('ALL');
  const [userWaveFilter, setUserWaveFilter] = useState('ALL');
  const [userStatusFilter, setUserStatusFilter] = useState<'ALL' | 'active' | 'revoked'>('ALL');
  const [userPage, setUserPage] = useState(0);
  const [editingUser, setEditingUser] = useState<string | null>(null);
  const [editFullName, setEditFullName] = useState('');
  const [editRole, setEditRole] = useState<AuthRole>('AGENT_DEPART');
  const [editDel, setEditDel] = useState<DelegationCode | 'ALL'>('Dakar');
  const [editSd, setEditSd] = useState('');
  const [editEquipe, setEditEquipe] = useState('');
  const [editOrganization, setEditOrganization] = useState('');
  const [editJobTitle, setEditJobTitle] = useState('');
  const [editWave, setEditWave] = useState('');
  const [editExtraPerms, setEditExtraPerms] = useState('');
  const [editDeniedPerms, setEditDeniedPerms] = useState('');
  const [newUser, setNewUser] = useState({
    username: '',
    fullName: '',
    role: 'AGENT_DEPART' as AuthRole,
    delegation: 'Dakar' as DelegationCode | 'ALL',
    sd: '',
    equipeCode: '',
    organization: 'PROQUELEC',
    wave: 'M5-M9-BASE',
    password: '',
  });
  const [wipeTarget, setWipeTarget] = useState('');

  const roleAllowsExport = !session || sessionHasPermission(session, 'export:gis');
  const canExport = roleAllowsExport && mdmAllowExport !== false;
  const canArcGisRead = !session || sessionHasPermission(session, 'arcgis:read');
  const canArcGisPush = !session || sessionHasPermission(session, 'arcgis:push');
  const isAdmin = sessionHasPermission(session, 'users:manage');

  const postes = workspace.entities.filter((e) => e.type === 'POSTE_HTA_BT');

  const getExportEntities = () => {
    const idMap = new Map(workspace.entities.map((e) => [e.id, e]));
    const findPosteId = (e: NetworkEntity): string => {
      let cur: NetworkEntity | undefined = e;
      const seen = new Set<string>();
      while (cur && !seen.has(cur.id)) {
        seen.add(cur.id);
        if (cur.type === 'POSTE_HTA_BT') return cur.id;
        cur = cur.parentId ? idMap.get(cur.parentId) : undefined;
      }
      return '';
    };
    return workspace.entities.filter((e) => {
      if (delFilter !== 'ALL' && e.delegation !== delFilter) return false;
      const pid = findPosteId(e);
      if (posteFilter !== 'ALL' && pid !== posteFilter) return false;
      if (onlyValidated && pid && !isPosteReadyForExport(pid, workspace.n1Validations, workspace.receptions)) return false;
      return true;
    });
  };

  useEffect(() => {
    if (tab === 'rest' && !canArcGisRead) setTab('exports');
  }, [tab, canArcGisRead]);

  useEffect(() => {
    if (tab !== 'security' || !session?.token) return;
    apiClient.fetchAudit(session.token, 50).then(setAuditInfo).catch(() => {});
    apiClient.getRolesCatalog(session.token).then(setRolesCatalog).catch(() => {});
    if (isAdmin) apiClient.listUsers(session.token).then((r) => setUsers(r.users)).catch(() => {});
  }, [tab, session?.token, isAdmin]);

  // Échange automatique du code OAuth 2.0 PKCE au retour du portail ArcGIS (?code=...&state=...)
  useEffect(() => {
    if (!session?.token || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    const state = params.get('state');
    const expectedState = sessionStorage.getItem('rgcs_pkce_state');
    const verifier = sessionStorage.getItem('rgcs_pkce_verifier');
    const savedPortal = sessionStorage.getItem('rgcs_pkce_portal') || portalUrl;
    const savedClient = sessionStorage.getItem('rgcs_pkce_client') || clientId;
    if (!code || !verifier || !expectedState || state !== expectedState) return;
    sessionStorage.removeItem('rgcs_pkce_verifier');
    sessionStorage.removeItem('rgcs_pkce_state');
    apiClient
      .arcgisOAuthExchange(session.token, {
        portalUrl: savedPortal,
        clientId: savedClient,
        code,
        redirectUri: `${window.location.origin}/oauth-callback`,
        codeVerifier: verifier,
      })
      .then((res) => {
        setToken(res.access_token);
        if (res.refresh_token) setRefreshToken(res.refresh_token);
        setUseLocalMock(false);
        window.history.replaceState({}, '', '/');
        onToast('Jeton OAuth 2.0 PKCE ArcGIS échangé avec succès.', 'success');
      })
      .catch((e) => onToast(`Erreur échange OAuth2 PKCE : ${(e as Error).message}`, 'error'));
  }, [session?.token]); // eslint-disable-line react-hooks/exhaustive-deps

  const callArcGis = async (op: 'test' | 'schema' | 'pull' | 'push' | 'replica') => {
    if (!session?.token) {
      onToast('Connectez-vous au backend API (JWT) pour appeler le proxy ArcGIS REST.', 'error');
      return;
    }
    setBusy(true);
    try {
      const base = { useLocalMock, featureServerUrl, token: token || undefined };
      const targetLayers = selectedLayerId === 'ALL'
        ? OBJECT_TYPES
        : OBJECT_TYPES.filter((t) => String(t.layerId) === selectedLayerId);

      if (op === 'test') {
        const info = await apiClient.arcgisProxy<ArcGisServiceSummary>(session.token, 'test', base);
        setServiceInfo(info);
        onAddLog({ direction: 'Senelec → App', status: 'Succès', detail: `Connexion FeatureServer v${info.currentVersion} OK (${info.layers?.length || 0} couches).` });
        onToast('FeatureServer joint avec succès.', 'success');
      } else if (op === 'schema') {
        let mergedCount = 0;
        for (const t of targetLayers) {
          try {
            const sch = await apiClient.arcgisProxy<Record<string, unknown>>(session.token, 'schema', { ...base, layerId: t.layerId });
            onMergeLayerSchema(t.layerId, sch);
            mergedCount += 1;
          } catch {
            // Couche absente du FeatureServer cible
          }
        }
        onAddLog({ direction: 'Senelec → App', status: 'Succès', detail: `Domaines & sous-types ArcGIS fusionnés sur ${mergedCount}/${targetLayers.length} couche(s).` });
        onToast(`Smart Forms synchronisés (${mergedCount} couche(s)).`, 'success');
      } else if (op === 'pull') {
        const allParsed: NetworkEntity[] = [];
        let totalPages = 0;
        let pulledLayers = 0;
        const pageSize = useLocalMock ? 200 : 1000;
        for (const t of targetLayers) {
          try {
            const res = await apiClient.arcgisProxy<{
              features: { geometry: { type: string; coordinates: unknown }; properties: Record<string, unknown> }[];
              pages: number;
            }>(session.token, 'pull', { ...base, layerId: t.layerId, pageSize, outSR: crs === 'EPSG:32628' ? '32628' : '4326' });
            totalPages += res.pages || 0;
            pulledLayers += 1;
            const parsed = parseImportedEntities(
              `arcgis_layer_${t.layerId}.geojson`,
              JSON.stringify({ type: 'FeatureCollection', features: res.features || [] }),
              session.username,
              crs,
              t.key
            );
            allParsed.push(...parsed);
          } catch {
            // Couche absente ou vide sur le FeatureServer cible
          }
        }
        onImportEntities(allParsed);
        onAddLog({
          direction: 'Senelec → App',
          status: 'Succès',
          detail: `Pull ${pulledLayers}/${targetLayers.length} couche(s) (${totalPages} page(s), pageSize=${pageSize}) : ${allParsed.length} objet(s) importé(s).`,
        });
        onToast(`${allParsed.length} objet(s) importé(s) sur ${pulledLayers} couche(s) (${totalPages} pages).`, 'success');
      } else if (op === 'push') {
        const exportable = getExportEntities();
        let totalAdds = 0;
        let totalUpdates = 0;
        let totalAtts = 0;
        const oidUpdates: { id: string; objectId?: number }[] = [];

        for (const t of targetLayers) {
          const list = exportable.filter((e) => e.type === t.key);
          if (!list.length) continue;
          const toAdd = list.filter((e) => !e.objectId);
          const toUpdate = list.filter((e) => Boolean(e.objectId));
          const adds = toAdd.length ? buildEsriJsonFeatures(toAdd, crs) : [];
          const updates = toUpdate.length
            ? buildEsriJsonFeatures(toUpdate, crs).map((f, idx) => ({ ...f, attributes: { ...f.attributes, OBJECTID: toUpdate[idx].objectId } }))
            : [];
          const res = await apiClient.arcgisProxy<{
            addResults?: { objectId?: number; success: boolean }[];
            updateResults?: { objectId?: number; success: boolean }[];
          }>(session.token, 'push', { ...base, layerId: t.layerId, adds, updates, gdbVersion });

          const paired: { entity: NetworkEntity; oid?: number }[] = [];
          (res.addResults || []).forEach((r, idx) => {
            if (r.success) {
              totalAdds += 1;
              if (r.objectId) oidUpdates.push({ id: toAdd[idx].id, objectId: r.objectId });
              paired.push({ entity: toAdd[idx], oid: r.objectId });
            }
          });
          (res.updateResults || []).forEach((r, idx) => {
            if (r.success) {
              totalUpdates += 1;
              paired.push({ entity: toUpdate[idx], oid: r.objectId || toUpdate[idx].objectId });
            }
          });

          if (includeAttachments) {
            for (const { entity, oid } of paired) {
              if (!oid) continue;
              for (const pid of getEntityPhotoIds(entity)) {
                const ph = workspace.photos[pid];
                if (!ph) continue;
                let b64 = '';
                if (ph.dataUrl) b64 = dataUrlToBase64(ph.dataUrl);
                else if (ph.blobStored) {
                  const blob = await getPhotoBlob(ph.id).catch(() => null);
                  if (blob) b64 = await blobToBase64(blob);
                }
                if (!b64) continue;
                try {
                  await apiClient.arcgisProxy(session.token, 'attachment', {
                    ...base,
                    layerId: t.layerId,
                    objectId: oid,
                    fileName: ph.fileName,
                    mimeType: ph.mimeType || 'image/jpeg',
                    dataBase64: b64,
                  });
                  totalAtts += 1;
                } catch {
                  // Poursuivre le lot si une pièce jointe échoue
                }
              }
            }
          }
        }
        if (totalAdds === 0 && totalUpdates === 0) {
          onToast('Aucun objet validé N1 à pousser sur la sélection.', 'error');
          return;
        }
        if (oidUpdates.length) onUpdateEntitiesMeta?.(oidUpdates);
        onAddLog({ direction: 'App → Senelec', status: 'Succès', detail: `applyEdits (${gdbVersion}) : ${totalAdds} ajout(s), ${totalUpdates} màj, ${totalAtts} pièce(s) jointe(s).` });
        onToast(`applyEdits réussi : ${totalAdds} ajout(s), ${totalUpdates} màj, ${totalAtts} photo(s).`, 'success');
      } else if (op === 'replica') {
        const res = await apiClient.arcgisProxy<{ status: string }>(session.token, 'replica', { ...base, replicaName: 'RGCS_TABLET_REPLICA' });
        onAddLog({ direction: 'Senelec → App', status: 'Succès', detail: `createReplica asynchrone : ${res.status}.` });
        onToast(`Réplica ArcGIS : ${res.status}.`, 'success');
      }
    } catch (e) {
      onAddLog({ direction: 'Système', status: 'Erreur', detail: (e as Error).message });
      onToast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleOAuthPkce = async () => {
    const pkce = await generatePkcePair();
    const state = crypto.randomUUID();
    sessionStorage.setItem('rgcs_pkce_verifier', pkce.codeVerifier);
    sessionStorage.setItem('rgcs_pkce_state', state);
    sessionStorage.setItem('rgcs_pkce_portal', portalUrl);
    sessionStorage.setItem('rgcs_pkce_client', clientId);
    const url = buildArcGisAuthorizeUrl({
      portalUrl,
      clientId,
      redirectUri: `${window.location.origin}/oauth-callback`,
      codeChallenge: pkce.codeChallenge,
      state,
    });
    await navigator.clipboard?.writeText(url).catch(() => {});
    onToast('URL OAuth 2.0 PKCE S256 (avec state) générée et copiée.', 'success');
  };

  return (
    <div className="space-y-4 text-xs">
      <div className="flex gap-1 bg-slate-100 p-1 rounded-xl">
        {([
          ...(canArcGisRead ? [['rest', 'ArcGIS REST / OAuth2'] as const] : []),
          ['exports', 'Exports SIG (.gpkg / .shp / H2MC)'] as const,
          ['security', isAdmin ? 'Audit / Rôles / Comptes / MDM' : 'Audit SHA-256 / Rôles RBAC'] as const,
        ]).map(([id, lbl]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`flex-1 py-1.5 px-2 rounded-lg font-bold ${tab === id ? 'bg-white shadow text-slate-900' : 'text-slate-600'}`}
          >
            {lbl}
          </button>
        ))}
      </div>

      {/* --- TAB 1 : ARCGIS REST --- */}
      {tab === 'rest' && (
        <div className="space-y-3">
          <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5 sl-card">
            <div className="flex items-center justify-between gap-2">
              <span className="font-extrabold text-sm flex items-center gap-1.5">
                <Server className="w-4 h-4 text-blue-600" /> Connecteur ArcGIS REST Feature Service (réel)
              </span>
              <label className="flex items-center gap-1.5 font-bold text-emerald-800 bg-emerald-50 border border-emerald-300 px-2 py-1 rounded-lg cursor-pointer">
                <input type="checkbox" checked={useLocalMock} onChange={(e) => setUseLocalMock(e.target.checked)} />
                Serveur Esri mock local
              </label>
            </div>

            {!useLocalMock && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                <input type="url" value={featureServerUrl} onChange={(e) => setFeatureServerUrl(e.target.value)} placeholder="URL FeatureServer" className="px-2.5 py-1.5 rounded border border-slate-300 font-mono text-[11px]" />
                <input type="text" value={token} onChange={(e) => setToken(e.target.value)} placeholder="Token OAuth2 (optionnel)" className="px-2.5 py-1.5 rounded border border-slate-300 font-mono text-[11px]" />
                <input type="url" value={portalUrl} onChange={(e) => setPortalUrl(e.target.value)} placeholder="URL Portail ArcGIS" className="px-2.5 py-1.5 rounded border border-slate-300 font-mono text-[11px]" />
                <input type="text" value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder="Client ID OAuth2 PKCE" className="px-2.5 py-1.5 rounded border border-slate-300 font-mono text-[11px]" />
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
              <input type="text" value={gdbVersion} onChange={(e) => setGdbVersion(e.target.value)} placeholder="gdbVersion (branch versioning)" className="px-2.5 py-1.5 rounded border border-slate-300 font-mono text-[11px]" />
              <select value={selectedLayerId} onChange={(e) => setSelectedLayerId(e.target.value)} className="px-2.5 py-1.5 rounded border border-slate-300 font-bold">
                <option value="ALL">Toutes les couches (0–11)</option>
                {OBJECT_TYPES.map((t) => <option key={t.key} value={String(t.layerId)}>{t.layerId} · {t.layer}</option>)}
              </select>
              <select value={crs} onChange={(e) => setCrs(e.target.value as CrsCode)} className="px-2.5 py-1.5 rounded border border-slate-300 font-bold">
                <option value="EPSG:4326">WGS 84 (EPSG:4326)</option>
                <option value="EPSG:32628">UTM Zone 28N (EPSG:32628 — Sénégal)</option>
              </select>
              <button type="button" onClick={handleOAuthPkce} className="px-2.5 py-1.5 rounded bg-slate-800 text-white font-bold flex items-center justify-center gap-1">
                <KeyRound className="w-3.5 h-3.5" /> URL OAuth2 PKCE
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-[11px]">
              <label className="flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
                <input type="checkbox" checked={includeAttachments} onChange={(e) => setIncludeAttachments(e.target.checked)} />
                Joindre les photos (/addAttachment)
              </label>
              {refreshToken && session?.token && (
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const r = await apiClient.arcgisOAuthExchange(session.token!, { portalUrl, clientId, refreshToken });
                      setToken(r.access_token);
                      if (r.refresh_token) setRefreshToken(r.refresh_token);
                      onToast('Jeton ArcGIS renouvelé.', 'success');
                    } catch (e) {
                      onToast((e as Error).message, 'error');
                    }
                  }}
                  className="text-blue-700 font-bold underline"
                >
                  Rafraîchir jeton OAuth2
                </button>
              )}
              {mdmAllowExport === false && (
                <span className="text-red-700 font-bold">Export bloqué par politique MDM (allow_export=false).</span>
              )}
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              <button type="button" disabled={busy || !canArcGisRead} onClick={() => callArcGis('test')} className="px-3 py-1.5 rounded-lg bg-blue-600 text-white font-bold disabled:opacity-40">
                1. Tester FeatureServer
              </button>
              <button type="button" disabled={busy || !canArcGisRead} onClick={() => callArcGis('schema')} className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white font-bold disabled:opacity-40">
                2. Importer domaines / Smart Forms
              </button>
              <button type="button" disabled={busy || !canArcGisRead} onClick={() => callArcGis('pull')} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-bold disabled:opacity-40">
                3. Pull /query paginé
              </button>
              <button type="button" disabled={busy || !canArcGisPush} onClick={() => callArcGis('push')} title={canArcGisPush ? undefined : 'Réservé SUPERVISEUR_N1 / ADMIN_SIG'} className="px-3 py-1.5 rounded-lg bg-amber-600 text-white font-bold disabled:opacity-40">
                4. Push /applyEdits (N1)
              </button>
              <button type="button" disabled={busy || !canArcGisPush} onClick={() => callArcGis('replica')} title={canArcGisPush ? undefined : 'Réservé SUPERVISEUR_N1 / ADMIN_SIG'} className="px-3 py-1.5 rounded-lg bg-slate-700 text-white font-bold disabled:opacity-40">
                5. createReplica (Sync)
              </button>
            </div>
            {!canArcGisPush && (
              <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1">
                Mode lecture seule ArcGIS : votre profil ({session?.role}) peut tester, lire le schéma et tirer (/query), mais le push (/applyEdits) et la création de réplica sont réservés à SUPERVISEUR_N1 / ADMIN_SIG.
              </p>
            )}

            {serviceInfo && (
              <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] font-mono">
                v{serviceInfo.currentVersion} · {serviceInfo.serviceDescription} · Sync: {String(serviceInfo.syncEnabled)} · Versioned: {String(serviceInfo.hasVersionedData)} · MaxRecords: {serviceInfo.maxRecordCount}
              </div>
            )}
          </div>

          {/* Import fichier postes */}
          <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2 sl-card">
            <div className="font-extrabold text-slate-800 flex items-center gap-1.5">
              <Upload className="w-4 h-4 text-emerald-600" /> Import référentiel Postes HTA/BT (GeoJSON / CSV — 4326 ou UTM 28N)
            </div>
            <input
              type="file"
              accept=".geojson,.json,.csv,.txt"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                try {
                  const text = await f.text();
                  const parsed = parseImportedPostes(f.name, text, session?.username || 'import', crs);
                  onImportEntities(parsed);
                  onAddLog({ direction: 'Senelec → App', status: 'Succès', detail: `Import fichier ${f.name} : ${parsed.length} poste(s) (${crs}).` });
                  onToast(`${parsed.length} poste(s) importé(s).`, 'success');
                } catch (err) {
                  onToast((err as Error).message, 'error');
                }
                e.target.value = '';
              }}
              className="text-xs"
            />
          </div>

          {/* Journal */}
          <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-1.5 sl-card">
            <div className="font-extrabold text-slate-800 flex items-center gap-1.5">
              <RefreshCw className="w-3.5 h-3.5" /> Journal des échanges SIG
            </div>
            <div className="space-y-1 max-h-40 overflow-y-auto">
              {workspace.arcgisLogs.map((l) => (
                <div key={l.id} className="text-[11px] flex justify-between gap-2 p-1.5 rounded bg-slate-50 border border-slate-100">
                  <span><strong>[{l.direction}]</strong> {l.detail}</span>
                  <span className="font-mono text-slate-500 shrink-0">{formatDateTimeFR(l.timestamp)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* --- TAB 2 : EXPORTS --- */}
      {tab === 'exports' && (
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3 sl-card">
          {!canExport && (
            <div className="p-2.5 rounded-lg bg-red-50 border border-red-300 text-red-900 font-bold">
              Export désactivé pour le profil terrain (§6.4 CDP Sénégal — aucune copie hors plateforme).
            </div>
          )}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
            <select value={delFilter} onChange={(e) => setDelFilter(e.target.value)} className="px-2 py-1.5 rounded border border-slate-300 font-bold">
              <option value="ALL">Toutes délégations</option>
              {DELEGATIONS.map((d) => <option key={d.code} value={d.code}>{d.code}</option>)}
            </select>
            <select value={posteFilter} onChange={(e) => setPosteFilter(e.target.value)} className="px-2 py-1.5 rounded border border-slate-300 font-bold">
              <option value="ALL">Tous postes</option>
              {postes.map((p) => <option key={p.id} value={p.id}>{p.code}</option>)}
            </select>
            <select value={layerFilter} onChange={(e) => setLayerFilter(e.target.value)} className="px-2 py-1.5 rounded border border-slate-300 font-bold">
              <option value="ALL">Toutes couches (12)</option>
              {OBJECT_TYPES.map((t) => <option key={t.layer} value={t.layer}>{t.layer}</option>)}
            </select>
            <select value={crs} onChange={(e) => setCrs(e.target.value as CrsCode)} className="px-2 py-1.5 rounded border border-slate-300 font-bold">
              <option value="EPSG:4326">EPSG:4326 (WGS84)</option>
              <option value="EPSG:32628">EPSG:32628 (UTM 28N)</option>
            </select>
          </div>
          <label className="flex items-center gap-2 font-bold text-slate-700 cursor-pointer">
            <input type="checkbox" checked={onlyValidated} onChange={(e) => setOnlyValidated(e.target.checked)} />
            Exporter uniquement les postes validés N1 / réceptionnés ({getExportEntities().length} objet(s) éligible(s))
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
            <button
              type="button"
              disabled={!canExport}
              onClick={() => {
                const gj = buildGeoJSONExport({ entities: getExportEntities(), photos: workspace.photos, layerFilter, crs, n1Validations: workspace.n1Validations, receptions: workspace.receptions });
                downloadTextFile(`RGCS_${crs.replace(':', '')}.geojson`, JSON.stringify(gj, null, 2), 'application/geo+json');
                onToast(`GeoJSON exporté (${gj.features.length} entités).`, 'success');
              }}
              className="py-2 px-3 rounded-lg bg-blue-600 text-white font-bold disabled:opacity-40 flex items-center justify-center gap-1.5"
            >
              <FileJson className="w-4 h-4" /> GeoJSON RFC 7946
            </button>
            <button
              type="button"
              disabled={!canExport}
              onClick={async () => {
                const bytes = await buildShapefileZip(getExportEntities(), crs);
                downloadBlob(`RGCS_Shapefile_${crs.replace(':', '')}.zip`, new Blob([bytes as BlobPart], { type: 'application/zip' }));
                onToast('Shapefile ESRI (.shp/.shx/.dbf/.prj/.cpg) exporté.', 'success');
              }}
              className="py-2 px-3 rounded-lg bg-indigo-600 text-white font-bold disabled:opacity-40 flex items-center justify-center gap-1.5"
            >
              <Download className="w-4 h-4" /> Shapefile (.zip)
            </button>
            <button
              type="button"
              disabled={!canExport || !session?.token}
              onClick={async () => {
                try {
                  const blob = await apiClient.downloadGeoPackage(session!.token!, crs, delFilter);
                  downloadBlob(`RGCS_Senelec_${crs.replace(':', '')}.gpkg`, blob);
                  onToast('GeoPackage 1.3 (.gpkg) téléchargé.', 'success');
                } catch (e) {
                  onToast((e as Error).message, 'error');
                }
              }}
              className="py-2 px-3 rounded-lg bg-emerald-600 text-white font-bold disabled:opacity-40 flex items-center justify-center gap-1.5"
            >
              <Database className="w-4 h-4" /> GeoPackage (.gpkg)
            </button>
            <button
              type="button"
              disabled={!canExport}
              onClick={() => {
                const csv = buildNormalizedCsvH2MC(getExportEntities(), workspace.photos);
                downloadTextFile('RGCS_H2MC_Lot1_ANSD.csv', csv, 'text/csv;charset=utf-8');
                onToast('CSV H2MC / Lot 1 ANSD exporté.', 'success');
              }}
              className="py-2 px-3 rounded-lg bg-slate-800 text-white font-bold disabled:opacity-40 flex items-center justify-center gap-1.5"
            >
              <FileSpreadsheet className="w-4 h-4" /> CSV H2MC / Lot 1
            </button>
            <button
              type="button"
              disabled={!canExport}
              onClick={() => {
                const csv = buildPhotoManifestCsv(getExportEntities(), workspace.photos, workspace.anomalies);
                downloadTextFile('RGCS_Manifeste_Photos.csv', csv, 'text/csv;charset=utf-8');
                onToast('Manifeste photos Senelec exporté.', 'success');
              }}
              className="py-2 px-3 rounded-lg bg-slate-700 text-white font-bold disabled:opacity-40 flex items-center justify-center gap-1.5"
            >
              <FileSpreadsheet className="w-4 h-4" /> Manifeste photos
            </button>
            <button
              type="button"
              disabled={!canExport}
              onClick={async () => {
                try {
                  const scoped = { ...workspace, entities: getExportEntities() };
                  const out = await exportWorkspaceWorkbookXlsx(scoped);
                  downloadBlob(out.filename, new Blob([out.bytes.buffer.slice(out.bytes.byteOffset, out.bytes.byteOffset + out.bytes.byteLength) as ArrayBuffer], { type: out.mime }));
                  onToast('Classeur Excel natif (.xlsx) exporté.', 'success');
                } catch (e) {
                  onToast(`Erreur XLSX : ${(e as Error).message}`, 'error');
                }
              }}
              className="py-2 px-3 rounded-lg bg-emerald-700 text-white font-bold disabled:opacity-40 flex items-center justify-center gap-1.5"
            >
              <FileSpreadsheet className="w-4 h-4" /> Classeur Excel (.xlsx)
            </button>
            <button
              type="button"
              disabled={!canExport || !session?.token}
              onClick={async () => {
                try {
                  const blob = await apiClient.downloadFileGdb(session!.token!, crs);
                  downloadBlob('RGCS_Senelec.gdb.zip', blob);
                } catch (e) {
                  onToast((e as Error).message, 'info');
                }
              }}
              className="py-2 px-3 rounded-lg bg-amber-600 text-white font-bold disabled:opacity-40 flex items-center justify-center gap-1.5"
            >
              <Database className="w-4 h-4" /> FileGDB (.gdb via GDAL)
            </button>
          </div>
        </div>
      )}

      {/* --- TAB 3 : AUDIT SHA-256 / MDM / COMPTES --- */}
      {tab === 'security' && (
        <div className="space-y-3">
          {/* Matrice explicite des rôles & permissions (source : GET /api/auth/roles) */}
          {rolesCatalog && (
            <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2 sl-card">
              <div className="flex items-center justify-between gap-2">
                <div className="font-extrabold text-slate-800 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-blue-600" />
                  Matrice RBAC explicite ({rolesCatalog.roles.length} rôles · {Object.keys(rolesCatalog.permissions).length} permissions atomiques)
                </div>
                <button type="button" onClick={() => setShowRolesMatrix((v) => !v)} className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-[11px]">
                  {showRolesMatrix ? 'Masquer la matrice' : 'Afficher rôles & limites'}
                </button>
              </div>
              {showRolesMatrix && (
                <div className="space-y-2 pt-2 border-t border-slate-100">
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                    {rolesCatalog.roles.map((r) => (
                      <div key={r.code} className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 space-y-1">
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-mono font-extrabold text-[11px] text-slate-900">{r.code}</span>
                          <span className="px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 font-bold text-[9px]">{r.organization}</span>
                        </div>
                        <div className="text-[11px] font-semibold text-slate-700">{r.label}</div>
                        <div className="text-[10px] text-slate-600">{r.description}</div>
                        <div className="text-[10px] text-slate-500 pt-1">
                          <strong>Périmètre :</strong> {r.requiresSingleDelegation ? '1 délégation stricte' : '1 délégation ou ALL'} · <strong>{r.permissions.length}</strong> perms
                        </div>
                        <ul className="list-disc pl-3.5 text-[10px] text-amber-900 space-y-0.5">
                          {r.limits.map((lim, i) => <li key={i}>{lim}</li>)}
                        </ul>
                      </div>
                    ))}
                  </div>
                  <p className="text-[10px] text-slate-500">
                    Extensible sans redéveloppement via <code className="font-mono">extraPermissions</code> / <code className="font-mono">deniedPermissions</code> par compte ou via un fichier JSON <code className="font-mono">RGCS_EXTRA_ROLES_FILE</code>.
                  </p>
                </div>
              )}
            </div>
          )}

          {isAdmin && session?.token && (() => {
            const PAGE_SIZE = 30;
            const q = userSearch.trim().toLowerCase();
            const waves = Array.from(new Set(users.map((u) => u.wave).filter(Boolean) as string[])).sort();
            const filteredUsers = users.filter((u) => {
              if (userRoleFilter !== 'ALL' && u.role !== userRoleFilter) return false;
              if (userDelFilter === '__NAT__' && u.delegation !== 'ALL') return false;
              else if (userDelFilter !== 'ALL' && userDelFilter !== '__NAT__' && u.delegation !== userDelFilter) return false;
              if (userWaveFilter !== 'ALL' && (u.wave || '') !== userWaveFilter) return false;
              if (userStatusFilter === 'active' && u.revoked) return false;
              if (userStatusFilter === 'revoked' && !u.revoked) return false;
              if (q && ![u.username, u.fullName, u.equipeCode, u.sd, u.organization, u.jobTitle].some((v) => String(v || '').toLowerCase().includes(q))) return false;
              return true;
            });
            const pageCount = Math.max(1, Math.ceil(filteredUsers.length / PAGE_SIZE));
            const safePage = Math.min(userPage, pageCount - 1);
            const pageUsers = filteredUsers.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);
            const activeCount = users.filter((u) => !u.revoked).length;
            const revokedCount = users.length - activeCount;
            const standbyRenfort = users.filter((u) => u.wave === 'M10-M12-RENFORT' && u.revoked).length;
            const refreshUsers = async () => {
              const r = await apiClient.listUsers(session.token!);
              setUsers(r.users);
            };
            return (
            <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2.5 sl-card">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-extrabold text-slate-800">
                  Comptes nominatifs & révocation (§6.4 CDP) — <span className="text-emerald-700">{activeCount} actifs</span> / <span className="text-slate-500">{revokedCount} désactivés</span> ({users.length} total)
                </div>
                {waves.includes('M10-M12-RENFORT') && (
                  <button
                    type="button"
                    onClick={async () => {
                      const activate = standbyRenfort > 0;
                      const r = await apiClient.setWaveRevoked(session.token!, 'M10-M12-RENFORT', !activate);
                      await refreshUsers();
                      onToast(`Vague M10-M12-RENFORT : ${r.updated} compte(s) ${activate ? 'activé(s)' : 'remis en réserve'}.`, 'success');
                    }}
                    className={`px-2.5 py-1 rounded-lg font-bold text-[10px] ${standbyRenfort > 0 ? 'bg-indigo-600 text-white' : 'bg-slate-200 text-slate-800'}`}
                  >
                    {standbyRenfort > 0 ? `Activer vague renfort M10–M12 (${standbyRenfort})` : 'Mettre en réserve M10–M12'}
                  </button>
                )}
              </div>

              {/* Filtres de recherche */}
              <div className="grid grid-cols-2 sm:grid-cols-6 gap-1.5">
                <input
                  type="text"
                  value={userSearch}
                  onChange={(e) => { setUserSearch(e.target.value); setUserPage(0); }}
                  placeholder="Rechercher nom, login, équipe, SD…"
                  className="col-span-2 px-2 py-1 rounded border border-slate-300 text-[11px]"
                />
                <select value={userRoleFilter} onChange={(e) => { setUserRoleFilter(e.target.value); setUserPage(0); }} className="px-2 py-1 rounded border border-slate-300 text-[11px]">
                  <option value="ALL">Tous rôles</option>
                  {(Object.keys(AUTH_ROLE_LABELS) as AuthRole[]).map((rc) => (
                    <option key={rc} value={rc}>{rc}</option>
                  ))}
                </select>
                <select value={userDelFilter} onChange={(e) => { setUserDelFilter(e.target.value); setUserPage(0); }} className="px-2 py-1 rounded border border-slate-300 text-[11px]">
                  <option value="ALL">Toutes délégations</option>
                  <option value="__NAT__">National (ALL)</option>
                  {DELEGATIONS.map((d) => <option key={d.code} value={d.code}>{d.code}</option>)}
                </select>
                <select value={userWaveFilter} onChange={(e) => { setUserWaveFilter(e.target.value); setUserPage(0); }} className="px-2 py-1 rounded border border-slate-300 text-[11px]">
                  <option value="ALL">Toutes vagues</option>
                  {waves.map((w) => <option key={w} value={w}>{w}</option>)}
                </select>
                <select value={userStatusFilter} onChange={(e) => { setUserStatusFilter(e.target.value as 'ALL' | 'active' | 'revoked'); setUserPage(0); }} className="px-2 py-1 rounded border border-slate-300 text-[11px]">
                  <option value="ALL">Tous statuts</option>
                  <option value="active">Actifs</option>
                  <option value="revoked">Réserve / Révoqués</option>
                </select>
              </div>

              {/* Liste paginée */}
              <div className="space-y-1 max-h-80 overflow-y-auto pr-1">
                {pageUsers.map((u) => (
                  <div key={u.username} className={`p-1.5 rounded border ${u.revoked ? 'bg-slate-100 border-slate-200 opacity-75' : 'bg-slate-50 border-slate-100'}`}>
                    {editingUser === u.username ? (
                      <div className="grid grid-cols-2 sm:grid-cols-6 gap-1 items-center">
                        <input value={editFullName} onChange={(e) => setEditFullName(e.target.value)} placeholder="Nom complet" className="col-span-2 px-1.5 py-0.5 rounded border border-slate-300 text-[10px]" />
                        <select value={editRole} onChange={(e) => setEditRole(e.target.value as AuthRole)} className="px-1.5 py-0.5 rounded border border-slate-300 text-[10px]">
                          {(Object.keys(AUTH_ROLE_LABELS) as AuthRole[]).map((rc) => <option key={rc} value={rc}>{rc}</option>)}
                        </select>
                        <select value={editDel} onChange={(e) => setEditDel(e.target.value as DelegationCode | 'ALL')} className="px-1.5 py-0.5 rounded border border-slate-300 text-[10px]">
                          {DELEGATIONS.map((d) => <option key={d.code} value={d.code}>{d.code}</option>)}
                          {!['AGENT_POSTE', 'AGENT_DEPART'].includes(editRole) && <option value="ALL">ALL</option>}
                        </select>
                        <input value={editEquipe} onChange={(e) => setEditEquipe(e.target.value)} placeholder="Équipe" className="px-1.5 py-0.5 rounded border border-slate-300 text-[10px] font-mono" />
                        <input value={editSd} onChange={(e) => setEditSd(e.target.value)} placeholder="SD" className="px-1.5 py-0.5 rounded border border-slate-300 text-[10px]" />
                        <input value={editOrganization} onChange={(e) => setEditOrganization(e.target.value)} placeholder="Organisation" className="px-1.5 py-0.5 rounded border border-slate-300 text-[10px]" />
                        <input value={editJobTitle} onChange={(e) => setEditJobTitle(e.target.value)} placeholder="Fonction" className="px-1.5 py-0.5 rounded border border-slate-300 text-[10px]" />
                        <input value={editWave} onChange={(e) => setEditWave(e.target.value)} placeholder="Vague" className="px-1.5 py-0.5 rounded border border-slate-300 text-[10px]" />
                        <input value={editExtraPerms} onChange={(e) => setEditExtraPerms(e.target.value)} placeholder="Ajouter permissions (virgules)" className="col-span-3 px-1.5 py-0.5 rounded border border-slate-300 text-[10px] font-mono" />
                        <input value={editDeniedPerms} onChange={(e) => setEditDeniedPerms(e.target.value)} placeholder="Retirer permissions (virgules)" className="col-span-3 px-1.5 py-0.5 rounded border border-slate-300 text-[10px] font-mono" />
                        <div className="col-span-2 flex gap-1 justify-end">
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                const extras = editExtraPerms.split(',').map((s) => s.trim()).filter(Boolean);
                                const denied = editDeniedPerms.split(',').map((s) => s.trim()).filter(Boolean);
                                const r = await apiClient.updateUser(session.token!, u.username, {
                                  fullName: editFullName,
                                  role: editRole,
                                  delegation: editDel,
                                  sd: editSd || null,
                                  equipeCode: editEquipe || null,
                                  organization: editOrganization || null,
                                  jobTitle: editJobTitle || null,
                                  wave: editWave || null,
                                  extraPermissions: extras,
                                  deniedPermissions: denied,
                                });
                                setUsers((prev) => prev.map((x) => (x.username === u.username ? r.user : x)));
                                setEditingUser(null);
                                onToast(`Compte ${u.username} mis à jour.`, 'success');
                              } catch (e) {
                                onToast((e as Error).message, 'error');
                              }
                            }}
                            className="px-2 py-0.5 rounded bg-emerald-600 text-white font-bold text-[10px]"
                          >
                            Enregistrer
                          </button>
                          <button type="button" onClick={() => setEditingUser(null)} className="px-2 py-0.5 rounded bg-slate-300 text-slate-800 font-bold text-[10px]">
                            Annuler
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          <strong className="font-mono text-slate-900">{u.username}</strong>
                          <span className="text-slate-600">{u.fullName}</span>
                          <span className="px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 font-mono text-[9px] font-bold">{u.role}</span>
                          <span className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 text-[9px] font-bold">{u.delegation}{u.sd ? ` · ${u.sd}` : ''}</span>
                          {u.equipeCode && <span className="font-mono text-[9px] text-slate-500">{u.equipeCode}</span>}
                          {u.wave && <span className="px-1 rounded bg-indigo-50 text-indigo-700 text-[9px]">{u.wave}</span>}
                          {u.mustChangePassword && <span className="px-1 rounded bg-amber-100 text-amber-800 text-[9px]">MDP à changer</span>}
                          {(u.extraPermissions?.length || 0) > 0 && <span className="px-1 rounded bg-purple-100 text-purple-800 text-[9px]">+{u.extraPermissions!.length} perm</span>}
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingUser(u.username);
                              setEditFullName(u.fullName);
                              setEditRole(u.role);
                              setEditDel(u.delegation);
                              setEditSd(u.sd || '');
                              setEditEquipe(u.equipeCode || '');
                              setEditOrganization(u.organization || '');
                              setEditJobTitle(u.jobTitle || '');
                              setEditWave(u.wave || '');
                              setEditExtraPerms((u.extraPermissions || []).join(', '));
                              setEditDeniedPerms((u.deniedPermissions || []).join(', '));
                            }}
                            className="px-2 py-0.5 rounded bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold text-[10px]"
                          >
                            Éditer
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              const nextRevoked = !u.revoked;
                              const verb = nextRevoked ? 'révoquer' : 'réactiver';
                              if (!window.confirm(`Confirmer : ${verb} le compte « ${u.username} » ? ${nextRevoked ? 'La prochaine connexion sera refusée.' : 'L’utilisateur pourra de nouveau se connecter.'}`)) return;
                              try {
                                await apiClient.revokeUser(session.token!, u.username, nextRevoked);
                                setUsers((prev) => prev.map((x) => (x.username === u.username ? { ...x, revoked: nextRevoked } : x)));
                                onToast(`Compte ${u.username} ${nextRevoked ? 'révoqué' : 'réactivé'}.`, 'success');
                              } catch (e) {
                                onToast((e as Error).message || 'Échec de la modification du compte.', 'error');
                              }
                            }}
                            className={`px-2 py-0.5 rounded font-bold text-[10px] ${u.revoked ? 'bg-emerald-600 text-white' : 'bg-red-600 text-white'}`}
                          >
                            {u.revoked ? 'Activer' : 'Révoquer'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
                {pageUsers.length === 0 && <div className="text-[11px] text-slate-500 p-2 text-center">Aucun compte ne correspond aux filtres.</div>}
              </div>

              {filteredUsers.length > PAGE_SIZE && (
                <div className="flex items-center justify-between text-[11px] text-slate-600">
                  <span>Affichage {safePage * PAGE_SIZE + 1}–{Math.min((safePage + 1) * PAGE_SIZE, filteredUsers.length)} sur {filteredUsers.length}</span>
                  <div className="flex gap-1">
                    <button type="button" disabled={safePage === 0} onClick={() => setUserPage((p) => Math.max(0, p - 1))} className="px-2 py-0.5 rounded border border-slate-300 disabled:opacity-40">Préc.</button>
                    <span className="px-2 py-0.5 font-mono">{safePage + 1}/{pageCount}</span>
                    <button type="button" disabled={safePage >= pageCount - 1} onClick={() => setUserPage((p) => Math.min(pageCount - 1, p + 1))} className="px-2 py-0.5 rounded border border-slate-300 disabled:opacity-40">Suiv.</button>
                  </div>
                </div>
              )}

              {/* Création d'un compte nominatif */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5 pt-2 border-t border-slate-200">
                <input type="text" value={newUser.username} onChange={(e) => setNewUser((u) => ({ ...u, username: e.target.value }))} placeholder="identifiant" className="px-2 py-1 rounded border border-slate-300 font-mono text-[11px]" />
                <input type="text" value={newUser.fullName} onChange={(e) => setNewUser((u) => ({ ...u, fullName: e.target.value }))} placeholder="Nom complet / libellé" className="px-2 py-1 rounded border border-slate-300 text-[11px]" />
                <select
                  value={newUser.role}
                  onChange={(e) => {
                    const role = e.target.value as AuthRole;
                    setNewUser((u) => ({
                      ...u,
                      role,
                      delegation: ['AGENT_POSTE', 'AGENT_DEPART'].includes(role) && u.delegation === 'ALL' ? 'Dakar' : u.delegation,
                    }));
                  }}
                  className="px-2 py-1 rounded border border-slate-300 text-[11px]"
                >
                  {(Object.keys(AUTH_ROLE_LABELS) as AuthRole[]).map((rc) => (
                    <option key={rc} value={rc}>{rc}</option>
                  ))}
                </select>
                <select value={newUser.delegation} onChange={(e) => setNewUser((u) => ({ ...u, delegation: e.target.value as DelegationCode | 'ALL' }))} className="px-2 py-1 rounded border border-slate-300 text-[11px]">
                  {DELEGATIONS.map((d) => <option key={d.code} value={d.code}>{d.code}</option>)}
                  {!['AGENT_POSTE', 'AGENT_DEPART'].includes(newUser.role) && <option value="ALL">ALL (National)</option>}
                </select>
                <input type="text" value={newUser.equipeCode} onChange={(e) => setNewUser((u) => ({ ...u, equipeCode: e.target.value }))} placeholder="Code équipe (ex: EQ-DEP-DKR-051)" className="px-2 py-1 rounded border border-slate-300 font-mono text-[11px]" />
                <input type="text" value={newUser.sd} onChange={(e) => setNewUser((u) => ({ ...u, sd: e.target.value }))} placeholder="Secteur / SD (optionnel)" className="px-2 py-1 rounded border border-slate-300 text-[11px]" />
                <input type="text" value={newUser.organization} onChange={(e) => setNewUser((u) => ({ ...u, organization: e.target.value }))} placeholder="Organisation" className="px-2 py-1 rounded border border-slate-300 text-[11px]" />
                <input type="text" value={newUser.wave} onChange={(e) => setNewUser((u) => ({ ...u, wave: e.target.value }))} placeholder="Vague (ex: M5-M9-BASE)" className="px-2 py-1 rounded border border-slate-300 text-[11px]" />
                <input type="password" value={newUser.password} onChange={(e) => setNewUser((u) => ({ ...u, password: e.target.value }))} placeholder="Mot de passe (≥8)" className="px-2 py-1 rounded border border-slate-300 text-[11px]" />
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const r = await apiClient.createUser(session.token!, { ...newUser, mustChangePassword: true });
                      setUsers((prev) => [...prev, r.user].sort((a, b) => a.username.localeCompare(b.username)));
                      setNewUser({ username: '', fullName: '', role: 'AGENT_DEPART', delegation: 'Dakar', sd: '', equipeCode: '', organization: 'PROQUELEC', wave: 'M5-M9-BASE', password: '' });
                      onToast(`Compte ${r.user.username} créé.`, 'success');
                    } catch (e) {
                      onToast((e as Error).message, 'error');
                    }
                  }}
                  className="px-2 py-1 rounded bg-emerald-600 text-white font-bold text-[11px]"
                >
                  + Créer compte
                </button>
              </div>
              <div className="flex gap-2 pt-2 border-t border-slate-200">
                <input type="text" value={wipeTarget} onChange={(e) => setWipeTarget(e.target.value)} placeholder="ID terminal à effacer à distance (ex: AND10-XXXX)" className="flex-1 px-2 py-1 rounded border border-slate-300 font-mono text-[11px]" />
                <button
                  type="button"
                  onClick={async () => {
                    if (!wipeTarget.trim()) return;
                    await apiClient.requestMdmWipe(session.token!, wipeTarget.trim(), 'Ordre MDM admin');
                    onToast(`Ordre d'effacement MDM enregistré pour ${wipeTarget}.`, 'success');
                    setWipeTarget('');
                  }}
                  className="px-3 py-1 rounded bg-red-700 text-white font-bold text-[11px]"
                >
                  Wipe MDM
                </button>
              </div>
            </div>
            );
          })()}

          <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2 sl-card">
            <div className="flex items-center justify-between">
              <span className="font-extrabold text-slate-800 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-emerald-600" /> Journal d’audit immuable (chaîné SHA-256)
              </span>
              {auditInfo && (
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold flex items-center gap-1 ${auditInfo.chainValid ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'}`}>
                  <CheckCircle2 className="w-3 h-3" /> {auditInfo.chainValid ? 'Chaîne SHA-256 intègre' : 'Rupture détectée'}
                </span>
              )}
            </div>
            <div className="space-y-1 max-h-56 overflow-y-auto">
              {(auditInfo?.items || workspace.auditLogs).map((a) => (
                <div key={a.id} className="p-1.5 rounded bg-slate-50 border border-slate-100 text-[10px] flex justify-between gap-2">
                  <span><strong className="font-mono">{a.action}</strong> · {a.actor} · {a.summary}</span>
                  <span className="font-mono text-slate-400 shrink-0">{formatDateTimeFR(a.timestamp)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
