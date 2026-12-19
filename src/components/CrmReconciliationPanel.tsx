import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, ChevronLeft, ChevronRight, Database, Download, GitCompare, MapPin, Search, ShieldCheck, Upload } from 'lucide-react';
import { apiClient } from '../api/client';
import {
  parseH2mcCrmFile,
  reconcileCrmWithField,
  type CrmParseResult,
  type ReconciliationSummary,
  type ReconciliationStatus,
} from '../domain/crmReconciliation';
import { downloadBlob } from '../domain/exports';
import { exportCrmReconciliationNative } from '../domain/officeExports';
import type { CrmSubscriberRecord, NetworkEntity } from '../domain/types';

interface CrmReconciliationPanelProps {
  crmRecords: CrmSubscriberRecord[];
  entities: NetworkEntity[];
  actor: string;
  canImport: boolean;
  authToken?: string | null;
  serverCrmTotal?: number;
  onImportCrm: (records: CrmSubscriberRecord[], stats: CrmParseResult, alreadyUploaded?: boolean) => void | Promise<void>;
  onFocusEntity: (entity: NetworkEntity) => void;
  onToast: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

const STATUS_BADGE: Record<ReconciliationStatus, { label: string; cls: string }> = {
  MATCHED: { label: 'Rapproché', cls: 'bg-emerald-100 text-emerald-900' },
  MISMATCH: { label: 'Divergence', cls: 'bg-amber-100 text-amber-900' },
  CRM_ONLY: { label: 'CRM seul', cls: 'bg-blue-100 text-blue-900' },
  FIELD_ONLY: { label: 'Terrain seul', cls: 'bg-red-100 text-red-900' },
};

const PAGE_SIZE = 100;

export function CrmReconciliationPanel({
  crmRecords,
  entities,
  actor,
  canImport,
  authToken,
  onImportCrm,
  onFocusEntity,
  onToast,
}: CrmReconciliationPanelProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [filter, setFilter] = useState<'ALL' | ReconciliationStatus>('ALL');
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [page, setPage] = useState(0);
  const [lastImportInfo, setLastImportInfo] = useState<string | null>(null);
  const [importProgress, setImportProgress] = useState<string | null>(null);
  const [serverData, setServerData] = useState<(ReconciliationSummary & { totalFiltered: number; hasMore: boolean }) | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [loadingServer, setLoadingServer] = useState(false);

  useEffect(() => { setPage(0); }, [filter, deferredQuery]);

  // Réconciliation SQL côté serveur (supporte 2,3M+ abonnés sans surcharge navigateur)
  useEffect(() => {
    if (!authToken) { setServerData(null); return; }
    let cancelled = false;
    setLoadingServer(true);
    apiClient.fetchCrmReconciliation(authToken, {
      status: filter,
      search: deferredQuery.trim() || undefined,
      limit: PAGE_SIZE,
      offset: page * PAGE_SIZE,
    })
      .then((res) => { if (!cancelled) setServerData(res); })
      .catch(() => { if (!cancelled) setServerData(null); })
      .finally(() => { if (!cancelled) setLoadingServer(false); });
    return () => { cancelled = true; };
  }, [authToken, filter, deferredQuery, page, refreshTick]);

  const localSummary = useMemo(
    () => (serverData ? null : reconcileCrmWithField(crmRecords, entities)),
    [serverData, crmRecords, entities]
  );

  const summary: ReconciliationSummary = serverData || localSummary!;

  const localFilteredRows = useMemo(() => {
    if (serverData || !localSummary) return [];
    const q = deferredQuery.trim().toLowerCase();
    return localSummary.rows.filter((r) => {
      if (filter !== 'ALL' && r.status !== filter) return false;
      if (!q) return true;
      return (
        r.numeroCompteur.toLowerCase().includes(q) ||
        r.delegation.toLowerCase().includes(q) ||
        (r.crm?.policeAbonnement || '').toLowerCase().includes(q) ||
        (r.entity?.code || '').toLowerCase().includes(q) ||
        r.detail.toLowerCase().includes(q)
      );
    });
  }, [serverData, localSummary, filter, deferredQuery]);

  const rows = serverData ? serverData.rows : localFilteredRows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const totalFiltered = serverData ? serverData.totalFiltered : localFilteredRows.length;
  const hasMore = serverData ? serverData.hasMore : (page + 1) * PAGE_SIZE < localFilteredRows.length;

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      setImportProgress(`Lecture de ${f.name}…`);
      const text = await f.text();
      const parsed = parseH2mcCrmFile(f.name, text, actor);
      const CHUNK = 5000;
      if (authToken && parsed.records.length > CHUNK) {
        let totalImported = 0;
        let totalRejected = 0;
        const totalBatches = Math.ceil(parsed.records.length / CHUNK);
        for (let i = 0; i < parsed.records.length; i += CHUNK) {
          const batchIdx = Math.floor(i / CHUNK) + 1;
          setImportProgress(`Envoi lot ${batchIdx}/${totalBatches} (${Math.min(i + CHUNK, parsed.records.length).toLocaleString('fr-FR')} / ${parsed.records.length.toLocaleString('fr-FR')})…`);
          const res = await apiClient.importCrmRecords(authToken, parsed.records.slice(i, i + CHUNK));
          totalImported += res.imported;
          totalRejected += res.rejectedCount;
        }
        await onImportCrm(parsed.records.slice(0, 2000), { ...parsed, records: parsed.records.slice(0, 2000) }, true);
        setLastImportInfo(`${totalImported.toLocaleString('fr-FR')} fiche(s) H2MC importées en base SQL (${totalBatches} lots, ${totalRejected} écartée(s)).`);
        setRefreshTick((t) => t + 1);
      } else {
        await onImportCrm(parsed.records, parsed);
        const stripMsg =
          parsed.strippedColumns.length || parsed.strippedValuesCount
            ? ` · Filtrage CDP/zéro-finance : ${parsed.strippedColumns.length} colonne(s) et ${parsed.strippedValuesCount} valeur(s) écartée(s).`
            : '';
        setLastImportInfo(`${parsed.records.length} fiche(s) H2MC importée(s) depuis ${f.name}${stripMsg}`);
        if (authToken) setRefreshTick((t) => t + 1);
      }
    } catch (err) {
      onToast(`Erreur lecture CRM H2MC : ${(err as Error).message}`, 'error');
    } finally {
      setImportProgress(null);
      e.target.value = '';
    }
  };

  const handleExport = async (fmt: 'csv' | 'xlsx' | 'pdf' | 'docx') => {
    try {
      const out = await exportCrmReconciliationNative(summary, fmt);
      downloadBlob(out.filename, new Blob([out.bytes.buffer.slice(out.bytes.byteOffset, out.bytes.byteOffset + out.bytes.byteLength) as ArrayBuffer], { type: out.mime }));
      onToast(`Export réconciliation ${fmt.toUpperCase()} téléchargé.`, 'success');
    } catch (err) {
      onToast(`Erreur export ${fmt.toUpperCase()} : ${(err as Error).message}`, 'error');
    }
  };

  return (
    <div className="space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-extrabold text-sm text-slate-900 flex items-center gap-1.5">
            <GitCompare className="w-4 h-4 text-indigo-600" /> Réconciliation CRM abonnés H2MC (Lot 1 / Lot 2)
          </h3>
          <p className="text-[11px] text-slate-500 flex items-center gap-1">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
            Filtrage automatique §6.4 CDP : toute colonne téléphone ou commerciale est ignorée avant stockage.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {canImport && (
            <>
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold flex items-center gap-1.5"
              >
                <Upload className="w-3.5 h-3.5" /> Importer CSV/JSON H2MC
              </button>
              <input ref={fileRef} type="file" accept=".csv,.json,.txt" className="hidden" onChange={handleFile} />
            </>
          )}
          {(['csv', 'xlsx', 'pdf', 'docx'] as const).map((fmt) => (
            <button
              key={fmt}
              type="button"
              onClick={() => void handleExport(fmt)}
              className="px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-900 text-white font-bold text-[10px] uppercase flex items-center gap-1"
            >
              <Download className="w-3 h-3" /> .{fmt}
            </button>
          ))}
        </div>
      </div>

      {importProgress && (
        <div className="rounded-lg bg-indigo-50 border border-indigo-200 px-3 py-2 text-indigo-900 font-bold flex items-center gap-1.5">
          <Database className="w-4 h-4 text-indigo-600 animate-pulse shrink-0" />
          {importProgress}
        </div>
      )}
      {lastImportInfo && (
        <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-emerald-900 font-semibold flex items-center gap-1.5">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          {lastImportInfo}
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
        <div className="rounded-xl border border-slate-200 bg-white p-2.5 sl-card">
          <div className="text-[10px] text-slate-500 font-bold">Taux rapprochement</div>
          <div className="text-lg font-extrabold text-indigo-700">{summary.matchRatePct} %</div>
          <div className="text-[10px] text-slate-500">{summary.totalCrm} CRM · {summary.totalFieldMeters} terrain</div>
        </div>
        <button type="button" onClick={() => setFilter(filter === 'MATCHED' ? 'ALL' : 'MATCHED')} className={`text-left rounded-xl border p-2.5 ${filter === 'MATCHED' ? 'border-emerald-500 bg-emerald-50' : 'border-slate-200 bg-white'}`}>
          <div className="text-[10px] text-emerald-700 font-bold">Rapprochés (MATCHED)</div>
          <div className="text-lg font-extrabold text-emerald-900">{summary.matched}</div>
        </button>
        <button type="button" onClick={() => setFilter(filter === 'MISMATCH' ? 'ALL' : 'MISMATCH')} className={`text-left rounded-xl border p-2.5 ${filter === 'MISMATCH' ? 'border-amber-500 bg-amber-50' : 'border-slate-200 bg-white'}`}>
          <div className="text-[10px] text-amber-700 font-bold">Divergences (MISMATCH)</div>
          <div className="text-lg font-extrabold text-amber-900">{summary.mismatch}</div>
        </button>
        <button type="button" onClick={() => setFilter(filter === 'CRM_ONLY' ? 'ALL' : 'CRM_ONLY')} className={`text-left rounded-xl border p-2.5 ${filter === 'CRM_ONLY' ? 'border-blue-500 bg-blue-50' : 'border-slate-200 bg-white'}`}>
          <div className="text-[10px] text-blue-700 font-bold">CRM seuls (non trouvés)</div>
          <div className="text-lg font-extrabold text-blue-900">{summary.crmOnly}</div>
        </button>
        <button type="button" onClick={() => setFilter(filter === 'FIELD_ONLY' ? 'ALL' : 'FIELD_ONLY')} className={`text-left rounded-xl border p-2.5 ${filter === 'FIELD_ONLY' ? 'border-red-500 bg-red-50' : 'border-slate-200 bg-white'}`}>
          <div className="text-[10px] text-red-700 font-bold">Terrain seuls (à vérifier)</div>
          <div className="text-lg font-extrabold text-red-900">{summary.fieldOnly}</div>
        </button>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2 sl-card">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Rechercher n° compteur, police H2MC, code terrain, délégation…"
              className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-300"
            />
          </div>
          {serverData && (
            <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold text-[10px] inline-flex items-center gap-1">
              <Database className="w-3 h-3" /> SQL serveur {loadingServer ? '…' : ''}
            </span>
          )}
          {filter !== 'ALL' && (
            <button type="button" onClick={() => setFilter('ALL')} className="px-2.5 py-1.5 rounded-lg bg-slate-200 font-bold text-[11px]">
              Afficher tout ({summary.totalCrm + summary.fieldOnly})
            </button>
          )}
        </div>

        <div className="overflow-x-auto max-h-96 overflow-y-auto">
          <table className="w-full text-[11px] border-collapse">
            <thead className="sticky top-0 bg-slate-100 text-slate-600 text-left">
              <tr>
                <th className="py-1.5 px-2">Statut</th>
                <th className="py-1.5 px-2">N° Compteur</th>
                <th className="py-1.5 px-2">Police H2MC</th>
                <th className="py-1.5 px-2">Délégation</th>
                <th className="py-1.5 px-2">Détail</th>
                <th className="py-1.5 px-2 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className="border-b border-slate-100 hover:bg-slate-50">
                  <td className="py-1.5 px-2">
                    <span className={`px-1.5 py-0.5 rounded font-bold text-[10px] ${STATUS_BADGE[r.status].cls}`}>
                      {STATUS_BADGE[r.status].label}
                    </span>
                  </td>
                  <td className="py-1.5 px-2 font-mono font-bold">{r.numeroCompteur}</td>
                  <td className="py-1.5 px-2 font-mono text-slate-600">{r.crm?.policeAbonnement || '—'}</td>
                  <td className="py-1.5 px-2">{r.delegation}</td>
                  <td className="py-1.5 px-2 text-slate-600">{r.detail}</td>
                  <td className="py-1.5 px-2 text-right">
                    {r.entity ? (
                      <button
                        type="button"
                        onClick={() => onFocusEntity(r.entity!)}
                        className="px-2 py-0.5 rounded bg-blue-600 text-white font-bold text-[10px] inline-flex items-center gap-1"
                      >
                        <MapPin className="w-3 h-3" /> Voir
                      </button>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-slate-400">
                    Aucune ligne à afficher. Importez un extrait CSV/JSON H2MC pour lancer la réconciliation.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {totalFiltered > PAGE_SIZE && (
          <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-[11px]">
            <span className="text-slate-500">
              Affichage {(page * PAGE_SIZE + 1).toLocaleString('fr-FR')}–{Math.min(totalFiltered, page * PAGE_SIZE + rows.length).toLocaleString('fr-FR')} sur {totalFiltered.toLocaleString('fr-FR')}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page === 0 || loadingServer}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                className="px-2 py-1 rounded border border-slate-300 disabled:opacity-40 inline-flex items-center gap-0.5 font-bold"
              >
                <ChevronLeft className="w-3.5 h-3.5" /> Préc.
              </button>
              <button
                type="button"
                disabled={!hasMore || loadingServer}
                onClick={() => setPage((p) => p + 1)}
                className="px-2 py-1 rounded border border-slate-300 disabled:opacity-40 inline-flex items-center gap-0.5 font-bold"
              >
                Suiv. <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
