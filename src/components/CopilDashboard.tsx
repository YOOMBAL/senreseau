import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  CloudRain,
  FileText,
  Plus,
  Ship,
  ShieldAlert,
  Users,
} from 'lucide-react';
import {
  ACTIVITY_KPIS_META,
  ALL_SDS,
  COPIL_MONTHLY_PLAN,
  DELEGATIONS,
  OFFICIAL_TOTALS,
} from '../domain/constants';
import { downloadBlob, downloadTextFile } from '../domain/exports';
import { exportAnnexeCReportNative, exportWorkspaceWorkbookXlsx } from '../domain/officeExports';
import { generateAnnexeCReport, REPORT_CATALOG } from '../domain/reports';
import type { DelegationCode, RiskItem, WorkspaceState } from '../domain/types';

interface CopilDashboardProps {
  workspace: WorkspaceState;
  actor: string;
  onResolveReserve: (id: string) => void;
  onAddRisk: (risk: RiskItem) => void;
  onToggleRiskStatus: (id: string) => void;
  onToast: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export function CopilDashboard({
  workspace, actor, onResolveReserve, onAddRisk, onToggleRiskStatus, onToast,
}: CopilDashboardProps) {
  const [sdFilter, setSdFilter] = useState<string>('ALL');
  const [newRiskTitle, setNewRiskTitle] = useState('');
  const [newRiskDel, setNewRiskDel] = useState<DelegationCode | 'National'>('National');

  const scopedEntities = useMemo(() => {
    if (sdFilter === 'ALL') return workspace.entities;
    return workspace.entities.filter((e) => (e.sd || e.attrs?.sd) === sdFilter);
  }, [workspace.entities, sdFilter]);

  const scopedHseLogs = useMemo(() => {
    const logs = workspace.hseLogs || [];
    if (sdFilter === 'ALL') return logs;
    const sdMeta = ALL_SDS.find((s) => s.sd === sdFilter);
    return sdMeta ? logs.filter((l) => l.delegation === sdMeta.delegation || l.delegation === 'ALL') : logs;
  }, [workspace.hseLogs, sdFilter]);

  const kpis = useMemo(() => {
    const postes = scopedEntities.filter((e) => e.type === 'POSTE_HTA_BT');
    const scopedPosteIds = new Set(postes.map((p) => p.id));
    const scopedEntityIds = new Set(scopedEntities.map((e) => e.id));
    const recs = sdFilter === 'ALL'
      ? Object.values(workspace.receptions)
      : Object.values(workspace.receptions).filter((r) => scopedPosteIds.has(r.posteId));
    const scopedReserves = sdFilter === 'ALL'
      ? workspace.reserves
      : workspace.reserves.filter((r) => Boolean(r.posteId && scopedPosteIds.has(r.posteId)));
    const scopedAnomalies = sdFilter === 'ALL'
      ? workspace.anomalies
      : workspace.anomalies.filter((a) => scopedEntityIds.has(a.entityId));

    const acceptes = recs.filter((r) => r.status === 'ACCEPTE' || r.status === 'ACCEPTE_AVEC_RESERVES').length;
    const directAccept = recs.filter((r) => r.status === 'ACCEPTE' && r.nbRejetsN3 === 0).length;
    const ouvertsLot1 = recs.filter((r) => r.ouvertLot1).length;
    const reviewed = scopedEntities.filter((e) => e.reviewStatus === 'VALIDE').length;
    const totalRes = scopedReserves.length;
    const slaResOk = scopedReserves.filter((r) => r.statut === 'Levée' || r.joursOuvresEcoules <= r.slaJoursOuvres).length;
    const secAno = scopedAnomalies.filter((a) => a.circuit === 'SECURITE');
    const secOk = secAno.filter((a) => a.statut !== 'Signalée' || a.pointFocalNotifie).length;

    // A01 : avancement mensuel rapporté à la cible officielle §7.2 (9 789 postes national ou délégation du SD)
    const sdMeta = sdFilter === 'ALL' ? null : ALL_SDS.find((s) => s.sd === sdFilter);
    const delMeta = sdMeta ? DELEGATIONS.find((d) => d.code === sdMeta.delegation) : null;
    const targetPostes = delMeta ? delMeta.ciblePostes : OFFICIAL_TOTALS.postes;
    const activeMonths = new Set(
      recs
        .map((r) => (r.decidedAt || r.n3CheckedAt || r.deliveredAt || '').slice(0, 7))
        .filter((m) => m.length === 7)
    );
    const monthCount = Math.max(1, activeMonths.size);
    const a01MonthlyPct = targetPostes > 0 ? (acceptes / targetPostes / monthCount) * 100 : 0;
    const a01CumulPct = targetPostes > 0 ? (acceptes / targetPostes) * 100 : 0;
    const a01 = `${a01MonthlyPct.toFixed(2)} %/mois (${a01CumulPct.toFixed(2)} % · ${acceptes}/${targetPostes.toLocaleString('fr-FR')})`;

    // A03 : productivité réelle = objets collectés / nombre réel de couples (agent, jour)
    const agentDays = new Set(
      scopedEntities
        .filter((e) => e.createdBy && e.createdAt)
        .map((e) => `${e.createdBy}|${String(e.createdAt).slice(0, 10)}`)
    );
    const a03 = scopedEntities.length
      ? `${(scopedEntities.length / Math.max(1, agentDays.size)).toFixed(1)} obj/agent/j (${agentDays.size} a·j)`
      : '0 obj/agent/j';

    const a02 = postes.length ? `${Math.round((ouvertsLot1 / postes.length) * 100)} %` : '0 %';
    const a04 = scopedEntities.length ? `${Math.round((reviewed / scopedEntities.length) * 100)} %` : '100 %';
    const a05 = acceptes ? `${Math.round((directAccept / acceptes) * 100)} %` : '0 %';
    const a06 = totalRes ? `${Math.round((slaResOk / totalRes) * 100)} %` : '100 %';
    const a07 = secAno.length ? `${Math.round((secOk / secAno.length) * 100)} %` : '100 %';
    return { A01: a01, A02: a02, A03: a03, A04: a04, A05: a05, A06: a06, A07: a07 } as Record<string, string>;
  }, [scopedEntities, sdFilter, workspace.receptions, workspace.reserves, workspace.anomalies]);

  const handleExportReport = async (kind: (typeof REPORT_CATALOG)[number]['id'], format: 'md' | 'html' | 'pdf' | 'docx' | 'xlsx') => {
    const rep = generateAnnexeCReport(kind, workspace, actor);
    if (format === 'md') {
      downloadTextFile(rep.filename, rep.markdown, 'text/markdown;charset=utf-8');
    } else if (format === 'html') {
      downloadTextFile(rep.filename.replace('.md', '.html'), rep.html, 'text/html;charset=utf-8');
    } else {
      try {
        const out = await exportAnnexeCReportNative(kind, workspace, actor, format);
        downloadBlob(out.filename, new Blob([out.bytes.buffer.slice(out.bytes.byteOffset, out.bytes.byteOffset + out.bytes.byteLength) as ArrayBuffer], { type: out.mime }));
      } catch (err) {
        onToast(`Erreur export ${format.toUpperCase()} : ${(err as Error).message}`, 'error');
        return;
      }
    }
    onToast(`Livrable ${rep.filename.replace('.md', `.${format}`)} téléchargé (zéro donnée financière).`, 'success');
  };

  const handleExportWorkbook = async () => {
    try {
      const out = await exportWorkspaceWorkbookXlsx(workspace);
      downloadBlob(out.filename, new Blob([out.bytes.buffer.slice(out.bytes.byteOffset, out.bytes.byteOffset + out.bytes.byteLength) as ArrayBuffer], { type: out.mime }));
      onToast(`Classeur Excel complet ${out.filename} téléchargé.`, 'success');
    } catch (err) {
      onToast(`Erreur classeur XLSX : ${(err as Error).message}`, 'error');
    }
  };

  return (
    <div className="space-y-4 text-xs">
      {/* En-tête & filtre SD */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-extrabold text-sm text-slate-900 flex items-center gap-1.5">
            <BarChart3 className="w-4 h-4 text-blue-600" /> Tableau de bord COPIL — Lot 2 (M1–M13)
          </h3>
          <p className="text-[11px] text-slate-500">
            Cibles officielles §7.2 : 9 789 postes · 34 000 départs · ~2 300 000 clients · A01 = 13 %/mois
          </p>
        </div>
        <select
          value={sdFilter}
          onChange={(e) => setSdFilter(e.target.value)}
          className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-bold"
          aria-label="Filtrer par Secteur de Distribution"
        >
          <option value="ALL">Tous les SD (National)</option>
          {ALL_SDS.map((s) => (
            <option key={s.sd} value={s.sd}>{s.delegation} — {s.sd}</option>
          ))}
        </select>
      </div>

      {/* KPI A01–A07 (Annexe D.4) */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        {ACTIVITY_KPIS_META.map((m) => (
          <div key={m.code} className="rounded-xl border border-slate-200 bg-white p-2.5 sl-card">
            <div className="flex items-center justify-between">
              <span className="font-mono font-extrabold text-blue-700">{m.code}</span>
              <span className={`text-[9px] px-1.5 py-0.5 rounded font-bold ${m.confirmed ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'}`}>
                {m.cible}
              </span>
            </div>
            <div className="text-sm font-extrabold text-slate-900 mt-1">{kpis[m.code]}</div>
            <div className="text-[10px] text-slate-500 leading-tight mt-0.5">{m.label}</div>
          </div>
        ))}
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-2.5 sl-card">
          <div className="flex items-center justify-between">
            <span className="font-mono font-extrabold text-emerald-800">HSE</span>
            <span className="text-[9px] px-1.5 py-0.5 rounded font-bold bg-emerald-100 text-emerald-800">§7.4</span>
          </div>
          <div className="text-sm font-extrabold text-slate-900 mt-1">
            {scopedHseLogs.length} départ(s) validé(s)
          </div>
          <div className="text-[10px] text-slate-600 leading-tight mt-0.5">
            {scopedHseLogs.filter((l) => l.date === new Date().toISOString().slice(0, 10)).length} aujourd’hui (synchronisés)
          </div>
        </div>
      </div>

      {/* Tableau officiel §7.2 par délégation */}
      <div className="rounded-xl border border-slate-200 bg-white p-3 overflow-x-auto sl-card">
        <div className="font-extrabold text-slate-800 mb-2">Répartition officielle par délégation (§7.2, pp. 14–15)</div>
        <table className="w-full text-[11px] border-collapse">
          <thead>
            <tr className="border-b border-slate-200 text-slate-500 text-left">
              <th className="py-1.5 pr-2">Délégation</th>
              <th className="py-1.5 px-2 text-right">Postes cible</th>
              <th className="py-1.5 px-2 text-right">Départs cible</th>
              <th className="py-1.5 px-2 text-center">Éq. P / D</th>
              <th className="py-1.5 px-2 text-center">Sup.</th>
              <th className="py-1.5 px-2 text-center">Base collectée</th>
              <th className="py-1.5 pl-2">Contraintes</th>
            </tr>
          </thead>
          <tbody>
            {DELEGATIONS.map((d) => {
              const pDemo = scopedEntities.filter((e) => e.delegation === d.code && e.type === 'POSTE_HTA_BT').length;
              return (
                <tr key={d.code} className="border-b border-slate-100">
                  <td className="py-1.5 pr-2 font-bold text-slate-900">{d.code}</td>
                  <td className="py-1.5 px-2 text-right font-mono">{d.ciblePostes.toLocaleString('fr-FR')}</td>
                  <td className="py-1.5 px-2 text-right font-mono">{d.cibleDeparts.toLocaleString('fr-FR')}</td>
                  <td className="py-1.5 px-2 text-center font-mono">{d.eqPoste} / {d.eqDepartM5M9}→{d.eqDepartM10M12}</td>
                  <td className="py-1.5 px-2 text-center font-mono">{d.superviseurs}</td>
                  <td className="py-1.5 px-2 text-center font-mono font-bold text-blue-700">{pDemo}</td>
                  <td className="py-1.5 pl-2 flex items-center gap-1">
                    {d.hivernagePriorite && <span className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 text-[9px] font-bold flex items-center gap-0.5"><CloudRain className="w-2.5 h-2.5" />Hivernage</span>}
                    {d.zonesInsulaires && <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[9px] font-bold flex items-center gap-0.5"><Ship className="w-2.5 h-2.5" />Îles</span>}
                  </td>
                </tr>
              );
            })}
            <tr className="font-extrabold bg-slate-50">
              <td className="py-1.5 pr-2">TOTAL</td>
              <td className="py-1.5 px-2 text-right font-mono">{OFFICIAL_TOTALS.postes.toLocaleString('fr-FR')}</td>
              <td className="py-1.5 px-2 text-right font-mono">{OFFICIAL_TOTALS.departs.toLocaleString('fr-FR')}</td>
              <td className="py-1.5 px-2 text-center font-mono">18 / 120→138</td>
              <td className="py-1.5 px-2 text-center font-mono">10</td>
              <td colSpan={2} className="py-1.5 pl-2 text-slate-500">276 agents terrain · 291 mobilisés</td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Trajectoire M1–M13 */}
      <div className="rounded-xl border border-slate-200 bg-white p-3 overflow-x-auto sl-card">
        <div className="font-extrabold text-slate-800 mb-2">Trajectoire nationale M1–M13 (cible A01 = 13 % / mois)</div>
        <div className="grid grid-cols-13 gap-1 items-end h-28 pt-3 min-w-[640px]" style={{ gridTemplateColumns: 'repeat(13, minmax(0, 1fr))' }}>
          {COPIL_MONTHLY_PLAN.map((m) => (
            <div key={m.mois} className="flex flex-col items-center gap-1 h-full justify-end" title={`${m.mois} (${m.phase}) : ${m.ciblePostes} postes · ${m.cibleDeparts} départs · A01 cumul ${m.cibleA01CumulPct}% · ${m.contrainte || ''}`}>
              <div className="text-[9px] font-mono text-slate-500">{m.cibleA01CumulPct}%</div>
              <div className="w-full bg-slate-100 rounded-t h-16 flex items-end overflow-hidden border border-slate-200">
                <div
                  className={`w-full ${m.cibleDeparts > 0 ? 'bg-blue-600' : m.index === 13 ? 'bg-emerald-600' : 'bg-slate-400'}`}
                  style={{ height: `${Math.max(4, m.cibleA01CumulPct)}%` }}
                />
              </div>
              <div className="text-[10px] font-extrabold text-slate-800">{m.mois}</div>
            </div>
          ))}
        </div>
        <div className="text-[10px] text-slate-500 mt-1.5">
          Postes : 489 (M5) + 3×2 808 (M6–M8) + 876 (M9) = 9 789 · Départs : 1 700 (M5) + 4×6 240 (M6–M9) + 7 176 (M10) + 164 (M11) = 34 000 · M12 reprises · M13 clôture.
        </div>
      </div>

      {/* Ressources & Réserves */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2 sl-card">
          <div className="font-extrabold text-slate-800 flex items-center gap-1.5">
            <Users className="w-4 h-4 text-emerald-600" /> Moyens & Habilitations (§5 & §7)
          </div>
          <div className="grid grid-cols-2 gap-2 text-[11px]">
            <div className="p-2 rounded bg-slate-50 border border-slate-200">
              <div className="text-slate-500">Tablettes 10" Android 13+</div>
              <div className="font-extrabold text-sm">{workspace.resourceStats.tablettesDeployees} / {workspace.resourceStats.tablettesCible}</div>
              <div className="text-[10px] text-slate-500">{workspace.resourceStats.tablettesSav} en remplacement 72h</div>
            </div>
            <div className="p-2 rounded bg-slate-50 border border-slate-200">
              <div className="text-slate-500">Effectifs & formations</div>
              <div className="font-extrabold text-sm">{workspace.resourceStats.effectifForme} / {workspace.resourceStats.effectifMobilise}</div>
              <div className="text-[10px] text-slate-500">{workspace.resourceStats.habilitationsValidees} habilitations validées</div>
            </div>
            <div className="p-2 rounded bg-slate-50 border border-slate-200 col-span-2">
              <div className="text-slate-500">Parc véhicules (90 max §7.2)</div>
              <div className="font-bold">
                {workspace.resourceStats.vehiculesPoste} postes · {workspace.resourceStats.vehiculesDepart} départs · {workspace.resourceStats.vehiculesSupervision} supervision · Vedette 5 j (îles)
              </div>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2 sl-card">
          <div className="font-extrabold text-slate-800 flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 text-amber-600" /> Réserves N2/N3 (SLA 10 jours ouvrés)
          </div>
          <div className="space-y-1.5 max-h-40 overflow-y-auto">
            {(sdFilter === 'ALL'
              ? workspace.reserves
              : workspace.reserves.filter((r) => scopedEntities.some((e) => e.id === r.posteId))
            ).map((r) => {
              const late = r.statut === 'Ouverte' && r.joursOuvresEcoules > r.slaJoursOuvres;
              return (
                <div key={r.id} className={`p-2 rounded-lg border flex items-center justify-between gap-2 text-[11px] ${late ? 'bg-red-50 border-red-300' : 'bg-slate-50 border-slate-200'}`}>
                  <div className="min-w-0">
                    <div className="font-bold truncate">{r.id} · {r.delegation} ({r.joursOuvresEcoules}/{r.slaJoursOuvres} j)</div>
                    <div className="text-[10px] text-slate-600 truncate">{r.motif}</div>
                  </div>
                  {r.statut === 'Ouverte' ? (
                    <button type="button" onClick={() => onResolveReserve(r.id)} className="px-2 py-1 rounded bg-emerald-600 text-white font-bold text-[10px] shrink-0">
                      Lever
                    </button>
                  ) : (
                    <span className="text-emerald-700 font-bold flex items-center gap-0.5 text-[10px] shrink-0"><CheckCircle2 className="w-3 h-3" /> Levée</span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Registre des risques (extrait 39 risques §9) */}
      <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2 sl-card">
        <div className="font-extrabold text-slate-800 flex items-center gap-1.5">
          <ShieldAlert className="w-4 h-4 text-red-600" /> Registre opérationnel des risques (§9 — matrice 39 risques)
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            type="text"
            value={newRiskTitle}
            onChange={(e) => setNewRiskTitle(e.target.value)}
            placeholder="Remonter un risque terrain / Ramadan / hivernage…"
            className="flex-1 min-w-[200px] px-2.5 py-1.5 rounded-lg border border-slate-300"
          />
          <select value={newRiskDel} onChange={(e) => setNewRiskDel(e.target.value as DelegationCode | 'National')} className="px-2 py-1.5 rounded-lg border border-slate-300">
            <option value="National">National</option>
            {DELEGATIONS.map((d) => <option key={d.code} value={d.code}>{d.code}</option>)}
          </select>
          <button
            type="button"
            onClick={() => {
              if (!newRiskTitle.trim()) return;
              onAddRisk({
                id: `RSK-${Date.now()}`,
                code: `R-${workspace.risks.length + 1}`,
                categorie: 'Terrain',
                titre: newRiskTitle.trim(),
                delegation: newRiskDel,
                criticite: 'Moyenne',
                mesure: 'Suivi superviseur PROQUELEC / Senelec.',
                statut: 'Ouvert',
                updatedAt: new Date().toISOString(),
              });
              setNewRiskTitle('');
            }}
            className="px-3 py-1.5 rounded-lg bg-slate-900 text-white font-bold flex items-center gap-1"
          >
            <Plus className="w-3.5 h-3.5" /> Ajouter
          </button>
        </div>
        <div className="space-y-1">
          {workspace.risks.map((r) => (
            <div key={r.id} className="flex items-center justify-between gap-2 p-2 rounded border border-slate-100 bg-slate-50 text-[11px]">
              <div className="min-w-0">
                <span className="font-mono font-bold mr-1">[{r.code}]</span>
                <span className="font-bold">{r.titre}</span>
                <span className="text-slate-500 ml-1">({r.delegation})</span>
              </div>
              <button
                type="button"
                onClick={() => onToggleRiskStatus(r.id)}
                className={`px-2 py-0.5 rounded font-bold text-[10px] shrink-0 ${r.statut === 'Maîtrisé' ? 'bg-emerald-100 text-emerald-800' : r.statut === 'Surveillé' ? 'bg-amber-100 text-amber-800' : 'bg-red-100 text-red-800'}`}
              >
                {r.statut}
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Exports de reporting formel (Annexe C.2) */}
      <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2 sl-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-extrabold text-slate-800 flex items-center gap-1.5">
            <FileText className="w-4 h-4 text-blue-600" /> Livrables de reporting formel (Annexe C.2, p. 33)
          </div>
          <button
            type="button"
            onClick={() => void handleExportWorkbook()}
            className="px-2.5 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-[10px]"
          >
            Classeur complet .xlsx
          </button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          {REPORT_CATALOG.map((r) => (
            <div key={r.id} className="p-2.5 rounded-lg border border-slate-200 bg-slate-50 flex flex-col justify-between gap-2">
              <div>
                <div className="font-bold text-slate-900">{r.label}</div>
                <div className="text-[10px] text-slate-500">{r.annexe} · {r.cadence}</div>
              </div>
              <div className="grid grid-cols-5 gap-1">
                <button type="button" onClick={() => void handleExportReport(r.id, 'pdf')} className="py-1 rounded bg-red-600 hover:bg-red-700 text-white font-bold text-[10px]">.pdf</button>
                <button type="button" onClick={() => void handleExportReport(r.id, 'docx')} className="py-1 rounded bg-blue-700 hover:bg-blue-800 text-white font-bold text-[10px]">.docx</button>
                <button type="button" onClick={() => void handleExportReport(r.id, 'xlsx')} className="py-1 rounded bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-[10px]">.xlsx</button>
                <button type="button" onClick={() => void handleExportReport(r.id, 'md')} className="py-1 rounded bg-slate-600 hover:bg-slate-700 text-white font-bold text-[10px]">.md</button>
                <button type="button" onClick={() => void handleExportReport(r.id, 'html')} className="py-1 rounded bg-slate-800 hover:bg-slate-900 text-white font-bold text-[10px]">.html</button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
