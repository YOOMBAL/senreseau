import React, { useMemo, useState } from 'react';
import { Calendar, CheckCircle2, ClipboardList, MapPin, Play, Plus, AlertTriangle, User } from 'lucide-react';
import { DELEGATIONS } from '../domain/constants';
import { sessionHasPermission } from '../domain/roles';
import type {
  DelegationCode,
  NetworkEntity,
  UserSession,
  WorkforceAssignment,
  WorkforceStatus,
} from '../domain/types';

interface WorkforcePanelProps {
  assignments: WorkforceAssignment[];
  entities: NetworkEntity[];
  session: UserSession;
  onCreateOrUpdate: (assignment: WorkforceAssignment) => void;
  onFocusPoste: (posteId: string | null | undefined, lat?: number, lon?: number) => void;
}

const STATUS_META: Record<WorkforceStatus, { label: string; cls: string }> = {
  A_ASSIGNER: { label: 'À assigner', cls: 'bg-slate-200 text-slate-800' },
  ASSIGNE: { label: 'Assignée', cls: 'bg-blue-100 text-blue-900' },
  EN_COURS: { label: 'En cours', cls: 'bg-amber-100 text-amber-900' },
  TERMINE: { label: 'Terminée', cls: 'bg-emerald-100 text-emerald-900' },
  BLOQUE: { label: 'Bloquée', cls: 'bg-red-100 text-red-900' },
  ANNULE: { label: 'Annulée', cls: 'bg-slate-100 text-slate-500 line-through' },
};

const PRIORITY_CLS: Record<WorkforceAssignment['priority'], string> = {
  BASSE: 'text-slate-600 bg-slate-100',
  NORMALE: 'text-blue-700 bg-blue-50',
  HAUTE: 'text-amber-800 bg-amber-100',
  URGENTE: 'text-red-800 bg-red-100',
};

export function WorkforcePanel({
  assignments,
  entities,
  session,
  onCreateOrUpdate,
  onFocusPoste,
}: WorkforcePanelProps) {
  const isSupervisor = sessionHasPermission(session, 'workforce:manage');
  const [statusFilter, setStatusFilter] = useState<'ALL' | WorkforceStatus>('ALL');
  const [onlyMine, setOnlyMine] = useState(!isSupervisor);
  const [title, setTitle] = useState('');
  const [posteId, setPosteId] = useState('');
  const [delegation, setDelegation] = useState<DelegationCode>(session.delegation === 'ALL' ? 'Dakar' : session.delegation);
  const [assignedTo, setAssignedTo] = useState('');
  const [equipeCode, setEquipeCode] = useState('');
  const [priority, setPriority] = useState<WorkforceAssignment['priority']>('NORMALE');
  const [dueDate, setDueDate] = useState('');
  const [notes, setNotes] = useState('');

  const postes = useMemo(() => entities.filter((e) => e.type === 'POSTE_HTA_BT'), [entities]);

  const filtered = useMemo(() => {
    return assignments.filter((a) => {
      if (statusFilter !== 'ALL' && a.status !== statusFilter) return false;
      if (onlyMine && a.assignedTo !== session.username && (!session.equipeCode || a.equipeCode !== session.equipeCode)) {
        return false;
      }
      return true;
    });
  }, [assignments, statusFilter, onlyMine, session.username, session.equipeCode]);

  const stats = useMemo(() => ({
    total: assignments.length,
    open: assignments.filter((a) => ['A_ASSIGNER', 'ASSIGNE', 'EN_COURS'].includes(a.status)).length,
    done: assignments.filter((a) => a.status === 'TERMINE').length,
    blocked: assignments.filter((a) => a.status === 'BLOQUE').length,
  }), [assignments]);

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const poste = postes.find((p) => p.id === posteId);
    const now = new Date().toISOString();
    const rec: WorkforceAssignment = {
      id: `WF-${Date.now()}-${Math.floor(Math.random() * 999)}`,
      title: title.trim(),
      posteId: poste?.id || null,
      delegation: poste?.delegation || delegation,
      sd: poste?.sd,
      assignedTo: assignedTo.trim(),
      equipeCode: equipeCode.trim() || undefined,
      priority,
      status: assignedTo.trim() ? 'ASSIGNE' : 'A_ASSIGNER',
      dueDate: dueDate || undefined,
      notes: notes.trim() || undefined,
      lat: poste?.lat,
      lon: poste?.lon,
      createdAt: now,
      createdBy: session.username,
      updatedAt: now,
      updatedBy: session.username,
    };
    onCreateOrUpdate(rec);
    setTitle('');
    setNotes('');
  };

  const setStatus = (a: WorkforceAssignment, next: WorkforceStatus) => {
    onCreateOrUpdate({
      ...a,
      status: next,
      updatedAt: new Date().toISOString(),
      updatedBy: session.username,
    });
  };

  return (
    <div className="space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-extrabold text-sm text-slate-900 flex items-center gap-1.5">
            <ClipboardList className="w-4 h-4 text-blue-600" /> Workforce — Assignation & suivi de tournées
          </h3>
          <p className="text-[11px] text-slate-500">
            {stats.total} tournée(s) · {stats.open} active(s) · {stats.done} terminée(s) · {stats.blocked} bloquée(s)
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-slate-100 border border-slate-200 font-bold cursor-pointer">
            <input type="checkbox" checked={onlyMine} onChange={(e) => setOnlyMine(e.target.checked)} />
            Mes tournées
          </label>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'ALL' | WorkforceStatus)}
            className="px-2 py-1 rounded-lg border border-slate-300 bg-white font-bold"
          >
            <option value="ALL">Tous statuts</option>
            {(Object.keys(STATUS_META) as WorkforceStatus[]).map((s) => (
              <option key={s} value={s}>{STATUS_META[s].label}</option>
            ))}
          </select>
        </div>
      </div>

      {isSupervisor && (
        <form onSubmit={handleCreate} className="rounded-xl border border-slate-200 bg-white p-3 space-y-2 sl-card">
          <div className="font-extrabold text-slate-800 flex items-center gap-1.5">
            <Plus className="w-3.5 h-3.5 text-emerald-600" /> Créer / assigner une tournée terrain
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Intitulé (ex. Reprises N1 poste Médina)"
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 md:col-span-2"
            />
            <select value={priority} onChange={(e) => setPriority(e.target.value as WorkforceAssignment['priority'])} className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white">
              <option value="BASSE">Priorité : Basse</option>
              <option value="NORMALE">Priorité : Normale</option>
              <option value="HAUTE">Priorité : Haute</option>
              <option value="URGENTE">Priorité : Urgente</option>
            </select>
            <select
              value={posteId}
              onChange={(e) => {
                setPosteId(e.target.value);
                const p = postes.find((x) => x.id === e.target.value);
                if (p) setDelegation(p.delegation);
              }}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
            >
              <option value="">— Poste cible (optionnel) —</option>
              {postes.map((p) => (
                <option key={p.id} value={p.id}>{p.code} · {p.label} ({p.delegation})</option>
              ))}
            </select>
            <select value={delegation} onChange={(e) => setDelegation(e.target.value as DelegationCode)} className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white">
              {DELEGATIONS.map((d) => <option key={d.code} value={d.code}>{d.code}</option>)}
            </select>
            <input
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300"
            />
            <input
              type="text"
              value={assignedTo}
              onChange={(e) => setAssignedTo(e.target.value)}
              placeholder="Assigner à (identifiant, ex. agent.dakar)"
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
            />
            <input
              type="text"
              value={equipeCode}
              onChange={(e) => setEquipeCode(e.target.value)}
              placeholder="Code équipe (ex. EQ-DEP-DKR-014)"
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
            />
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Consignes (sans n° de téléphone)"
              className="px-2.5 py-1.5 rounded-lg border border-slate-300"
            />
          </div>
          <div className="flex justify-end">
            <button type="submit" className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold flex items-center gap-1">
              <Plus className="w-3.5 h-3.5" /> Enregistrer & synchroniser
            </button>
          </div>
        </form>
      )}

      <div className="space-y-2">
        {filtered.length === 0 && (
          <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-slate-500">
            Aucune tournée correspondant aux filtres.
          </div>
        )}
        {filtered.map((a) => (
          <div key={a.id} className="rounded-xl border border-slate-200 bg-white p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 sl-card">
            <div className="space-y-0.5 min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold ${STATUS_META[a.status].cls}`}>
                  {STATUS_META[a.status].label}
                </span>
                <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${PRIORITY_CLS[a.priority]}`}>
                  {a.priority}
                </span>
                <span className="font-extrabold text-slate-900 truncate">{a.title}</span>
              </div>
              <div className="text-[11px] text-slate-600 flex flex-wrap items-center gap-3">
                <span>{a.delegation}{a.posteId ? ` · ${a.posteId}` : ''}</span>
                <span className="flex items-center gap-1 font-mono"><User className="w-3 h-3" /> {a.assignedTo || 'Non assignée'}{a.equipeCode ? ` (${a.equipeCode})` : ''}</span>
                {a.dueDate && <span className="flex items-center gap-1"><Calendar className="w-3 h-3" /> {a.dueDate}</span>}
              </div>
              {a.notes && <div className="text-[11px] text-slate-500 italic">{a.notes}</div>}
            </div>
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              {(a.posteId || (a.lat && a.lon)) && (
                <button
                  type="button"
                  onClick={() => onFocusPoste(a.posteId, a.lat, a.lon)}
                  className="px-2 py-1 rounded-lg bg-slate-800 text-white font-bold text-[10px] flex items-center gap-1"
                >
                  <MapPin className="w-3 h-3" /> Carte
                </button>
              )}
              {a.status !== 'EN_COURS' && a.status !== 'TERMINE' && (
                <button type="button" onClick={() => setStatus(a, 'EN_COURS')} className="px-2 py-1 rounded-lg bg-amber-500 text-white font-bold text-[10px] flex items-center gap-1">
                  <Play className="w-3 h-3" /> Démarrer
                </button>
              )}
              {a.status !== 'TERMINE' && (
                <button type="button" onClick={() => setStatus(a, 'TERMINE')} className="px-2 py-1 rounded-lg bg-emerald-600 text-white font-bold text-[10px] flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3" /> Terminer
                </button>
              )}
              {a.status !== 'BLOQUE' && a.status !== 'TERMINE' && (
                <button type="button" onClick={() => setStatus(a, 'BLOQUE')} className="px-2 py-1 rounded-lg bg-red-600 text-white font-bold text-[10px] flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3" /> Bloqué
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
