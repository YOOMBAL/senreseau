import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Lock,
  Send,
  Settings,
  ShieldAlert,
  Unlock,
  XCircle,
} from 'lucide-react';
import { DELEGATIONS, OFFICIAL_TOTALS, PROQUELEC_SUPERVISEURS } from '../domain/constants';
import { formatDateTimeFR, type buildEntityIndexes } from '../domain/engineering';
import {
  applyReceptionTransition,
  createDefaultReception,
  evaluateQualityReport,
  parseQualityConfigJson,
  selectN3Sample,
} from '../domain/qualityRules';
import type {
  DailyReviewStatus,
  DelegationCode,
  FieldPhoto,
  NetworkEntity,
  N1PosteValidation,
  PosteReceptionRecord,
  ProjectPhase,
  QualityConfig,
  UserSession,
} from '../domain/types';

interface N2N3ReceptionPanelProps {
  entities: NetworkEntity[];
  photos: Record<string, FieldPhoto>;
  indexes: ReturnType<typeof buildEntityIndexes>;
  n1Validations: Record<string, N1PosteValidation>;
  receptions: Record<string, PosteReceptionRecord>;
  qualityConfig: QualityConfig;
  projectPhase: ProjectPhase;
  session: UserSession | null;
  onValidateN1: (posteId: string, delegation: DelegationCode, validated: boolean, supervisor: string, comment: string, blockingCount: number) => void;
  onUpdateReception: (posteId: string, actionName: string, next: PosteReceptionRecord, reserveMotif?: string) => void;
  onReviewEntity: (entityId: string, status: DailyReviewStatus, comment?: string, rejectPhoto?: boolean) => void;
  onFocusEntity: (entity: NetworkEntity) => void;
  onUpdateQualityConfig: (cfg: QualityConfig) => void;
  onChangePhase: (phase: ProjectPhase) => void;
  onToast: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

const STATUS_BADGE: Record<PosteReceptionRecord['status'], string> = {
  EN_COLLECTE: 'bg-slate-200 text-slate-800',
  VALIDE_N1: 'bg-blue-100 text-blue-900',
  LIVRE_N2: 'bg-indigo-100 text-indigo-900',
  ACCEPTE: 'bg-emerald-100 text-emerald-900',
  ACCEPTE_AVEC_RESERVES: 'bg-amber-100 text-amber-900',
  REJETE: 'bg-red-100 text-red-900',
};

export function N2N3ReceptionPanel(props: N2N3ReceptionPanelProps) {
  const {
    entities, photos, indexes, n1Validations, receptions, qualityConfig, projectPhase,
    session, onValidateN1, onUpdateReception, onReviewEntity, onFocusEntity, onUpdateQualityConfig, onChangePhase, onToast,
  } = props;

  const [subTab, setSubTab] = useState<'n1' | 'review' | 'n2n3' | 'config'>('n1');
  const [delegation, setDelegation] = useState<DelegationCode>('Dakar');
  const [supervisor, setSupervisor] = useState(PROQUELEC_SUPERVISEURS[0]);
  const [n1Comment, setN1Comment] = useState('');
  const [n3Comment, setN3Comment] = useState('');
  const [cfgText, setCfgText] = useState(() => JSON.stringify(qualityConfig, null, 2));

  const postes = useMemo(() => entities.filter((e) => e.type === 'POSTE_HTA_BT'), [entities]);
  const delPostes = useMemo(() => postes.filter((p) => p.delegation === delegation), [postes, delegation]);
  const [selectedPosteId, setSelectedPosteId] = useState<string>('PST-DKR-001');

  const activePoste = delPostes.find((p) => p.id === selectedPosteId) || delPostes[0] || null;
  const activePosteId = activePoste?.id || 'ALL';

  const report = useMemo(
    () =>
      evaluateQualityReport({
        delegation,
        posteId: activePosteId,
        entities,
        photos,
        config: qualityConfig,
        indexes,
      }),
    [delegation, activePosteId, entities, photos, qualityConfig, indexes]
  );

  const canN1 = !session || session.role === 'SUPERVISEUR_N1' || session.role === 'ADMIN_SIG';
  const canN3 = !session || session.role === 'CONTROLEUR_SENELEC' || session.role === 'ADMIN_SIG';

  const currentN1 = activePoste ? n1Validations[activePoste.id] : undefined;
  const currentRec = activePoste
    ? receptions[activePoste.id] || createDefaultReception(activePoste.id, activePoste.delegation, activePoste.sd, projectPhase)
    : null;

  const unreviewedInPoste = useMemo(() => {
    const list = activePoste ? indexes.byPoste.get(activePoste.id) || [] : [];
    return list.filter((e) => e.reviewStatus !== 'VALIDE');
  }, [activePoste, indexes]);

  const handleDrawN3Sample = () => {
    const delivered = postes
      .filter((p) => (receptions[p.id]?.status || 'EN_COLLECTE') === 'LIVRE_N2')
      .map((p) => p.id);
    const sample = selectN3Sample(delivered, projectPhase);
    let count = 0;
    for (const pid of delivered) {
      const rec = receptions[pid];
      if (!rec) continue;
      const shouldSelect = rec.controle100Pct || sample.has(pid);
      if (shouldSelect !== rec.selectedForN3) {
        onUpdateReception(pid, 'SAMPLE_N3', { ...rec, selectedForN3: shouldSelect });
        count += 1;
      }
    }
    const pct = projectPhase === 'PILOTE' ? OFFICIAL_TOTALS.n3PilotePct : OFFICIAL_TOTALS.n3CroisierePct;
    onToast(`Échantillon N3 (${pct} % — ${projectPhase}) : ${sample.size} poste(s) tiré(s) sur ${delivered.length} livré(s) (${count} màj).`, 'success');
  };

  return (
    <div className="space-y-3 text-xs">
      {/* Sous-onglets */}
      <div className="grid grid-cols-4 gap-1 bg-slate-100 p-1 rounded-xl">
        {([
          ['n1', 'N1 Poste'],
          ['review', `Revue (${unreviewedInPoste.length})`],
          ['n2n3', 'N2/N3 & Lot 1'],
          ['config', 'Q01–Q08'],
        ] as const).map(([id, lbl]) => (
          <button
            key={id}
            type="button"
            onClick={() => setSubTab(id)}
            className={`py-1.5 px-1 rounded-lg font-bold text-[11px] truncate ${subTab === id ? 'bg-white shadow text-slate-900' : 'text-slate-600'}`}
          >
            {lbl}
          </button>
        ))}
      </div>

      {/* Sélecteur Délégation & Poste (unité de validation PDF p. 4, 6, 8) */}
      {(subTab === 'n1' || subTab === 'review') && (
        <div className="grid grid-cols-2 gap-2">
          <select
            value={delegation}
            onChange={(e) => {
              const d = e.target.value as DelegationCode;
              setDelegation(d);
              const first = postes.find((p) => p.delegation === d);
              if (first) setSelectedPosteId(first.id);
            }}
            className="px-2 py-1.5 rounded-lg border border-slate-300 font-bold bg-white"
          >
            {DELEGATIONS.map((d) => <option key={d.code} value={d.code}>{d.code}</option>)}
          </select>
          <select
            value={activePosteId}
            onChange={(e) => setSelectedPosteId(e.target.value)}
            className="px-2 py-1.5 rounded-lg border border-slate-300 font-bold bg-white truncate"
          >
            {delPostes.map((p) => <option key={p.id} value={p.id}>{p.code} — {p.label}</option>)}
          </select>
        </div>
      )}

      {/* --- N1 PAR POSTE --- */}
      {subTab === 'n1' && activePoste && (
        <div className="space-y-3">
          <div className={`rounded-xl border p-3 sl-card ${report.canValidate ? 'bg-emerald-50 border-emerald-300' : 'bg-red-50 border-red-300'}`}>
            <div className="flex items-center justify-between gap-2">
              <span className="font-extrabold text-sm">{activePoste.code}</span>
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${currentN1?.validated && report.canValidate ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-white'}`}>
                {currentN1?.validated && report.canValidate ? 'VALIDÉ N1' : `${report.blockingErrors.length} bloquant(s)`}
              </span>
            </div>
            <div className="text-[11px] text-slate-700 mt-1">
              {report.totalEntities} objets · {report.reviewedCount} revus · {report.toConfirmCount} « à confirmer » · {report.warningErrors.length} alerte(s) Q08
            </div>
          </div>

          <div className="space-y-1.5">
            {report.indicators.map((ind) => (
              <div key={ind.code} className="flex items-center justify-between gap-2 p-2 rounded-lg border border-slate-200 bg-white">
                <div className="min-w-0">
                  <div className="font-bold text-slate-800 truncate">
                    <span className="font-mono mr-1">{ind.code}</span>
                    {ind.title}
                  </div>
                  <div className="text-[10px] text-slate-500">
                    {ind.ok}/{ind.total} · {ind.blocking ? 'Bloquant' : 'Avertissement'}
                    {ind.workshopPending ? ' · Seuil modifiable (atelier)' : ''}
                  </div>
                </div>
                <span className={`px-2 py-0.5 rounded-full font-extrabold text-[10px] shrink-0 ${
                  ind.status === 'green' ? 'bg-emerald-100 text-emerald-800' :
                  ind.status === 'red' ? 'bg-red-100 text-red-800' :
                  ind.status === 'orange' ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-500'
                }`}>
                  {ind.rate} %
                </span>
              </div>
            ))}
          </div>

          {/* Liste des erreurs cliquables */}
          {report.errors.length > 0 && (
            <div className="space-y-1.5 max-h-48 overflow-y-auto">
              <div className="font-extrabold text-slate-700">Anomalies à corriger ({report.errors.length})</div>
              {report.errors.map((err) => (
                <button
                  key={err.id}
                  type="button"
                  onClick={() => {
                    const ent = indexes.entityMap.get(err.entityId);
                    if (ent) onFocusEntity(ent);
                  }}
                  className={`w-full text-left p-2 rounded-lg border text-[11px] hover:opacity-90 ${err.severity === 'blocking' ? 'bg-red-50 border-red-200 text-red-900' : 'bg-amber-50 border-amber-200 text-amber-900'}`}
                >
                  <div className="font-bold">{err.code} · {err.entityCode}</div>
                  <div>{err.message}</div>
                </button>
              ))}
            </div>
          )}

          {/* Bouton validation N1 du poste */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
            <select value={supervisor} onChange={(e) => setSupervisor(e.target.value)} className="w-full px-2 py-1.5 rounded border border-slate-300 bg-white">
              {PROQUELEC_SUPERVISEURS.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <input
              type="text"
              value={n1Comment}
              onChange={(e) => setN1Comment(e.target.value)}
              placeholder="Commentaire de validation N1 du poste…"
              className="w-full px-2 py-1.5 rounded border border-slate-300 bg-white"
            />
            <div className="flex gap-2">
              <button
                type="button"
                disabled={!canN1 || !report.canValidate}
                onClick={() => {
                  onValidateN1(activePoste.id, activePoste.delegation, true, supervisor, n1Comment || 'Conforme Q01–Q08.', report.blockingErrors.length);
                  if (currentRec && currentRec.status === 'EN_COLLECTE') {
                    onUpdateReception(activePoste.id, 'VALIDATE_N1', applyReceptionTransition(currentRec, { type: 'VALIDATE_N1' }));
                  }
                }}
                className="flex-1 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white font-extrabold flex items-center justify-center gap-1"
              >
                <CheckCircle2 className="w-4 h-4" /> Valider N1 ({activePoste.code})
              </button>
              {currentN1?.validated && canN1 && (
                <button
                  type="button"
                  onClick={() => onValidateN1(activePoste.id, activePoste.delegation, false, supervisor, 'Rouvert pour correction.', 0)}
                  className="px-3 py-2 rounded-lg bg-slate-700 text-white font-bold"
                >
                  Rouvrir
                </button>
              )}
            </div>
            {currentN1?.validated && currentRec?.status === 'VALIDE_N1' && canN1 && (
              <button
                type="button"
                onClick={() => onUpdateReception(activePoste.id, 'DELIVER_N2', applyReceptionTransition(currentRec, { type: 'DELIVER_N2' }))}
                className="w-full py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold flex items-center justify-center gap-1.5"
              >
                <Send className="w-3.5 h-3.5" /> Livrer ce poste à Senelec (N2)
              </button>
            )}
          </div>
        </div>
      )}

      {/* --- REVUE QUOTIDIENNE N1 (100 % / jour — p. 11) --- */}
      {subTab === 'review' && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-extrabold text-slate-800">File de revue quotidienne (100 % / j)</span>
            {canN1 && unreviewedInPoste.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  unreviewedInPoste.forEach((e) => onReviewEntity(e.id, 'VALIDE'));
                  onToast(`${unreviewedInPoste.length} objet(s) validé(s) en revue quotidienne.`, 'success');
                }}
                className="px-2 py-1 rounded bg-emerald-600 text-white font-bold text-[10px]"
              >
                Tout valider
              </button>
            )}
          </div>
          {unreviewedInPoste.length === 0 ? (
            <div className="p-4 text-center rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold">
              100 % des objets de {activePosteId} ont été revus aujourd’hui !
            </div>
          ) : (
            <div className="space-y-1.5 max-h-96 overflow-y-auto">
              {unreviewedInPoste.map((e) => (
                <div key={e.id} className="p-2 rounded-lg border border-slate-200 bg-white flex items-center justify-between gap-2">
                  <button type="button" onClick={() => onFocusEntity(e)} className="text-left min-w-0">
                    <div className="font-bold truncate">{e.code} · {e.label}</div>
                    <div className="text-[10px] text-slate-500">Par {e.createdBy} · {e.reviewStatus} {e.attachmentStatus === 'A_CONFIRMER' ? '· À CONFIRMER' : ''}</div>
                  </button>
                  {canN1 && (
                    <div className="flex gap-1 shrink-0">
                      <button type="button" onClick={() => onReviewEntity(e.id, 'VALIDE')} className="px-2 py-1 rounded bg-emerald-100 text-emerald-800 font-bold text-[10px]">OK</button>
                      <button type="button" onClick={() => onReviewEntity(e.id, 'A_REPRENDRE', 'Photo illisible / à reprendre', true)} className="px-2 py-1 rounded bg-red-100 text-red-800 font-bold text-[10px]">Rej. photo</button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* --- RÉCEPTION N2/N3 & LOT 1 ANSD --- */}
      {subTab === 'n2n3' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-100 border border-slate-200">
            <div className="flex items-center gap-2">
              <span className="font-bold">Phase :</span>
              <select
                value={projectPhase}
                onChange={(e) => onChangePhase(e.target.value as ProjectPhase)}
                className="px-2 py-1 rounded border border-slate-300 bg-white font-bold"
              >
                <option value="PILOTE">Pilote M5 (N3 = 10 %)</option>
                <option value="CROISIERE">Croisière M6–M12 (N3 = 5 %)</option>
              </select>
            </div>
            {canN3 && (
              <button type="button" onClick={handleDrawN3Sample} className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white font-bold text-[11px]">
                Tirer échantillon N3
              </button>
            )}
          </div>

          <input
            type="text"
            value={n3Comment}
            onChange={(e) => setN3Comment(e.target.value)}
            placeholder="Commentaire / motif de décision N3 Senelec…"
            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
          />

          <div className="space-y-2 max-h-[55vh] overflow-y-auto">
            {postes.map((p) => {
              const rec = receptions[p.id] || createDefaultReception(p.id, p.delegation, p.sd, projectPhase);
              return (
                <div key={p.id} className="p-2.5 rounded-xl border border-slate-200 bg-white space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-extrabold text-slate-900 truncate">{p.code} · {p.label}</div>
                      <div className="text-[10px] text-slate-500">
                        {p.delegation} · {p.sd || 'SD ?'} · Rejets N3 : <strong>{rec.nbRejetsN3}</strong>
                        {rec.controle100Pct && <span className="ml-1 px-1.5 py-0.5 rounded bg-red-600 text-white font-bold">CONTRÔLE 100 %</span>}
                        {rec.selectedForN3 && !rec.controle100Pct && <span className="ml-1 px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 font-bold">Tiré N3</span>}
                      </div>
                    </div>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold shrink-0 ${STATUS_BADGE[rec.status]}`}>
                      {rec.status}
                    </span>
                  </div>

                  {rec.status === 'LIVRE_N2' && canN3 && (
                    <div className="grid grid-cols-3 gap-1">
                      <button
                        type="button"
                        onClick={() => onUpdateReception(p.id, 'N3_DECISION', applyReceptionTransition(rec, { type: 'N3_DECISION', decision: 'ACCEPTE', controller: session?.username || 'senelec', comment: n3Comment || 'Accepté' }))}
                        className="py-1.5 rounded bg-emerald-600 text-white font-bold text-[10px] flex items-center justify-center gap-1"
                      >
                        <CheckCircle2 className="w-3 h-3" /> Accepter
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateReception(p.id, 'N3_DECISION', applyReceptionTransition(rec, { type: 'N3_DECISION', decision: 'ACCEPTE_AVEC_RESERVES', controller: session?.username || 'senelec', comment: n3Comment || 'Avec réserves 10 j' }), n3Comment || 'Réserve N3 (10 jours ouvrés)')}
                        className="py-1.5 rounded bg-amber-500 text-white font-bold text-[10px] flex items-center justify-center gap-1"
                      >
                        <AlertTriangle className="w-3 h-3" /> Réserves 10j
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateReception(p.id, 'N3_DECISION', applyReceptionTransition(rec, { type: 'N3_DECISION', decision: 'REJETE', controller: session?.username || 'senelec', comment: n3Comment || 'Rejeté N3' }))}
                        className="py-1.5 rounded bg-red-600 text-white font-bold text-[10px] flex items-center justify-center gap-1"
                      >
                        <XCircle className="w-3 h-3" /> Rejeter
                      </button>
                    </div>
                  )}

                  {(rec.status === 'REJETE' || rec.status === 'ACCEPTE_AVEC_RESERVES') && canN1 && (
                    <button
                      type="button"
                      onClick={() => onUpdateReception(p.id, 'DELIVER_N2', applyReceptionTransition(rec, { type: 'DELIVER_N2', forceN3Sample: rec.controle100Pct }))}
                      className="w-full py-1.5 rounded bg-indigo-600 text-white font-bold text-[10px]"
                    >
                      Relivrer en N2 après reprises {rec.controle100Pct ? '(contrôle 100 % imposé)' : ''}
                    </button>
                  )}

                  {/* Ouverture glissante Lot 1 (ANSD) */}
                  <div className="flex items-center justify-between pt-1 border-t border-slate-100 text-[10px]">
                    <span className="font-semibold text-slate-600">
                      Lot 1 (ANSD) : {rec.ouvertLot1 ? <strong className="text-emerald-700">Ouvert ({formatDateTimeFR(rec.ouvertLot1At)})</strong> : 'Fermé'}
                      {rec.lot1Divergences > 0 && ` · ${rec.lot1Divergences} divergence(s)`}
                    </span>
                    {!rec.ouvertLot1 && (rec.status === 'ACCEPTE' || rec.status === 'ACCEPTE_AVEC_RESERVES') && canN3 && (
                      <button
                        type="button"
                        onClick={() => onUpdateReception(p.id, 'OPEN_LOT1', applyReceptionTransition(rec, { type: 'OPEN_LOT1', note: 'Ouvert au déploiement glissant ANSD.' }))}
                        className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold flex items-center gap-1"
                      >
                        <Unlock className="w-3 h-3" /> Ouvrir Lot 1
                      </button>
                    )}
                    {rec.ouvertLot1 && <ShieldAlert className="w-3.5 h-3.5 text-emerald-600" />}
                    {!rec.ouvertLot1 && rec.status !== 'ACCEPTE' && rec.status !== 'ACCEPTE_AVEC_RESERVES' && <Lock className="w-3 h-3 text-slate-400" />}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* --- CONFIG Q01–Q08 JSON --- */}
      {subTab === 'config' && (
        <div className="space-y-2">
          <div className="font-extrabold text-slate-800 flex items-center gap-1.5">
            <Settings className="w-4 h-4 text-blue-600" /> Règles qualité Q01–Q08 (JSON paramétrable — Annexe D.4)
          </div>
          <p className="text-[11px] text-slate-600">
            Ajustez les seuils dès publication du livrable de l’atelier de Toubab Dialaw (précision GNSS, distance max saisie sur site, statuts « à confirmer », revue quotidienne obligatoire).
          </p>
          <textarea
            rows={14}
            value={cfgText}
            onChange={(e) => setCfgText(e.target.value)}
            className="w-full p-2.5 rounded-lg border border-slate-300 font-mono text-[10px] bg-slate-50"
          />
          <button
            type="button"
            disabled={!canN1}
            onClick={() => {
              try {
                const parsed = parseQualityConfigJson(cfgText);
                onUpdateQualityConfig(parsed);
                onToast('Configuration qualité Q01–Q08 appliquée.', 'success');
              } catch (e) {
                onToast((e as Error).message, 'error');
              }
            }}
            className="w-full py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white font-extrabold flex items-center justify-center gap-1.5"
          >
            <ClipboardCheck className="w-4 h-4" /> Appliquer la configuration JSON
          </button>
        </div>
      )}
    </div>
  );
}
