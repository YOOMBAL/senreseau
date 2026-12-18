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
import { apiClient } from '../api/client';
import { buildArcGisAuthorizeUrl, generatePkcePair, type ArcGisServiceSummary } from '../arcgis/restClient';
import { DELEGATIONS, OBJECT_TYPES } from '../domain/constants';
import {
  buildEsriJsonFeatures,
  buildGeoJSONExport,
  buildNormalizedCsvH2MC,
  buildPhotoManifestCsv,
  buildShapefileZip,
  downloadBlob,
  downloadTextFile,
  parseImportedPostes,
} from '../domain/exports';
import { formatDateTimeFR } from '../domain/engineering';
import { isPosteReadyForExport } from '../domain/qualityRules';
import type {
  ArcGisLogEntry,
  AuditLogEntry,
  CrsCode,
  NetworkEntity,
  UserSession,
  WorkspaceState,
} from '../domain/types';

interface ArcGisConnectorProps {
  workspace: WorkspaceState;
  session: UserSession | null;
  onImportEntities: (newPostes: NetworkEntity[]) => void;
  onAddLog: (entry: Omit<ArcGisLogEntry, 'id' | 'timestamp'>) => void;
  onMergeLayerSchema: (layerId: number, schemaJson: Record<string, unknown>) => void;
  onToast: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export function ArcGisConnector({
  workspace, session, onImportEntities, onAddLog, onMergeLayerSchema, onToast,
}: ArcGisConnectorProps) {
  const [tab, setTab] = useState<'rest' | 'exports' | 'security'>('rest');
  const [useLocalMock, setUseLocalMock] = useState(true);
  const [featureServerUrl, setFeatureServerUrl] = useState('https://sig.senelec.sn/server/rest/services/RGCS_Staging/FeatureServer');
  const [portalUrl, setPortalUrl] = useState('https://sig.senelec.sn/portal');
  const [clientId, setClientId] = useState('rgcs-field-collector');
  const [token, setToken] = useState('');
  const [gdbVersion, setGdbVersion] = useState('sde.RGCS_STAGING');
  const [serviceInfo, setServiceInfo] = useState<ArcGisServiceSummary | null>(null);
  const [busy, setBusy] = useState(false);

  const [crs, setCrs] = useState<CrsCode>('EPSG:4326');
  const [delFilter, setDelFilter] = useState('ALL');
  const [posteFilter, setPosteFilter] = useState('ALL');
  const [layerFilter, setLayerFilter] = useState('ALL');
  const [onlyValidated, setOnlyValidated] = useState(true);

  const [auditInfo, setAuditInfo] = useState<{ items: AuditLogEntry[]; chainValid: boolean } | null>(null);
  const [users, setUsers] = useState<{ username: string; fullName: string; role: string; revoked: boolean }[]>([]);
  const [wipeTarget, setWipeTarget] = useState('');

  const canExport = !session || ['SUPERVISEUR_N1', 'CONTROLEUR_SENELEC', 'ADMIN_SIG'].includes(session.role);
  const isAdmin = session?.role === 'ADMIN_SIG';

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
    if (tab !== 'security' || !session?.token) return;
    apiClient.fetchAudit(session.token, 50).then(setAuditInfo).catch(() => {});
    if (isAdmin) apiClient.listUsers(session.token).then((r) => setUsers(r.users)).catch(() => {});
  }, [tab, session?.token, isAdmin]);

  const callArcGis = async (op: 'test' | 'schema' | 'pull' | 'push' | 'replica') => {
    if (!session?.token) {
      onToast('Connectez-vous au backend API (JWT) pour appeler le proxy ArcGIS REST.', 'error');
      return;
    }
    setBusy(true);
    try {
      const base = { useLocalMock, featureServerUrl, token: token || undefined };
      if (op === 'test') {
        const info = await apiClient.arcgisProxy<ArcGisServiceSummary>(session.token, 'test', base);
        setServiceInfo(info);
        onAddLog({ direction: 'Senelec → App', status: 'Succès', detail: `Connexion FeatureServer v${info.currentVersion} OK (${info.layers?.length || 0} couches).` });
        onToast('FeatureServer joint avec succès.', 'success');
      } else if (op === 'schema') {
        const sch = await apiClient.arcgisProxy<Record<string, unknown>>(session.token, 'schema', { ...base, layerId: 0 });
        onMergeLayerSchema(0, sch);
        onAddLog({ direction: 'Senelec → App', status: 'Succès', detail: 'Domaines & sous-types ArcGIS (couche 0) fusionnés dans les Smart Forms.' });
        onToast('Smart Forms synchronisés avec les domaines ArcGIS.', 'success');
      } else if (op === 'pull') {
        const res = await apiClient.arcgisProxy<{ features: { geometry: { type: string; coordinates: number[] }; properties: Record<string, unknown> }[]; pages: number }>(session.token, 'pull', { ...base, layerId: 0, pageSize: 2, outSR: crs === 'EPSG:32628' ? '32628' : '4326' });
        const parsed = parseImportedPostes('arcgis.geojson', JSON.stringify({ type: 'FeatureCollection', features: res.features }), session.username, crs);
        onImportEntities(parsed);
        onAddLog({ direction: 'Senelec → App', status: 'Succès', detail: `Pull paginé (${res.pages} page(s)) : ${parsed.length} poste(s) importé(s).` });
        onToast(`${parsed.length} poste(s) importé(s) depuis ArcGIS (${res.pages} pages).`, 'success');
      } else if (op === 'push') {
        const list = getExportEntities().filter((e) => e.type === 'POSTE_HTA_BT');
        if (!list.length) {
          onToast('Aucun poste validé N1 à pousser.', 'error');
          return;
        }
        const adds = buildEsriJsonFeatures(list, crs);
        const res = await apiClient.arcgisProxy<{ addResults?: { success: boolean }[] }>(session.token, 'push', { ...base, layerId: 0, adds, gdbVersion });
        const ok = (res.addResults || []).filter((x) => x.success).length;
        onAddLog({ direction: 'App → Senelec', status: 'Succès', detail: `applyEdits (${gdbVersion}) : ${ok}/${list.length} poste(s) poussé(s) en staging.` });
        onToast(`applyEdits réussi : ${ok} objet(s) transmis.`, 'success');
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
    sessionStorage.setItem('rgcs_pkce_verifier', pkce.codeVerifier);
    const url = buildArcGisAuthorizeUrl({
      portalUrl,
      clientId,
      redirectUri: `${window.location.origin}/oauth-callback`,
      codeChallenge: pkce.codeChallenge,
    });
    await navigator.clipboard?.writeText(url).catch(() => {});
    onToast('URL OAuth 2.0 PKCE S256 générée et copiée dans le presse-papiers.', 'success');
  };

  return (
    <div className="space-y-4 text-xs">
      <div className="flex gap-1 bg-slate-100 p-1 rounded-xl">
        {([
          ['rest', 'ArcGIS REST / OAuth2'],
          ['exports', 'Exports SIG (.gpkg / .shp / H2MC)'],
          ['security', 'Audit SHA-256 / MDM / Comptes'],
        ] as const).map(([id, lbl]) => (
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

            <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
              <input type="text" value={gdbVersion} onChange={(e) => setGdbVersion(e.target.value)} placeholder="gdbVersion (branch versioning)" className="px-2.5 py-1.5 rounded border border-slate-300 font-mono text-[11px]" />
              <select value={crs} onChange={(e) => setCrs(e.target.value as CrsCode)} className="px-2.5 py-1.5 rounded border border-slate-300 font-bold">
                <option value="EPSG:4326">WGS 84 (EPSG:4326)</option>
                <option value="EPSG:32628">UTM Zone 28N (EPSG:32628 — Sénégal)</option>
              </select>
              <button type="button" onClick={handleOAuthPkce} className="px-2.5 py-1.5 rounded bg-slate-800 text-white font-bold flex items-center justify-center gap-1">
                <KeyRound className="w-3.5 h-3.5" /> Générer URL OAuth2 PKCE
              </button>
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              <button type="button" disabled={busy || !canExport} onClick={() => callArcGis('test')} className="px-3 py-1.5 rounded-lg bg-blue-600 text-white font-bold disabled:opacity-40">
                1. Tester FeatureServer
              </button>
              <button type="button" disabled={busy || !canExport} onClick={() => callArcGis('schema')} className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white font-bold disabled:opacity-40">
                2. Importer domaines / Smart Forms
              </button>
              <button type="button" disabled={busy || !canExport} onClick={() => callArcGis('pull')} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-bold disabled:opacity-40">
                3. Pull /query paginé
              </button>
              <button type="button" disabled={busy || !canExport} onClick={() => callArcGis('push')} className="px-3 py-1.5 rounded-lg bg-amber-600 text-white font-bold disabled:opacity-40">
                4. Push /applyEdits (N1)
              </button>
              <button type="button" disabled={busy || !canExport} onClick={() => callArcGis('replica')} className="px-3 py-1.5 rounded-lg bg-slate-700 text-white font-bold disabled:opacity-40">
                5. createReplica (Sync)
              </button>
            </div>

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
          {isAdmin && session?.token && (
            <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2 sl-card">
              <div className="font-extrabold text-slate-800">Comptes nominatifs & révocation (§6.4 CDP)</div>
              <div className="space-y-1">
                {users.map((u) => (
                  <div key={u.username} className="flex items-center justify-between p-1.5 rounded bg-slate-50 border border-slate-100">
                    <span><strong className="font-mono">{u.username}</strong> · {u.role}</span>
                    <button
                      type="button"
                      onClick={async () => {
                        await apiClient.revokeUser(session.token!, u.username, !u.revoked);
                        setUsers((prev) => prev.map((x) => (x.username === u.username ? { ...x, revoked: !x.revoked } : x)));
                      }}
                      className={`px-2 py-0.5 rounded font-bold text-[10px] ${u.revoked ? 'bg-emerald-600 text-white' : 'bg-red-600 text-white'}`}
                    >
                      {u.revoked ? 'Réactiver' : 'Révoquer'}
                    </button>
                  </div>
                ))}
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
          )}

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
