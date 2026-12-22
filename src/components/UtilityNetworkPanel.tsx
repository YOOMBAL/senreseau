import React, { useState } from 'react';
import { ArrowDownRight, ArrowUpLeft, Calculator, Power, X, Zap } from 'lucide-react';
import { evaluateArcadeExpression } from '../domain/arcade';
import type { NetworkEntity } from '../domain/types';
import {
  isDeviceOpen,
  isSwitchingDevice,
  traceDownstream,
  traceUpstream,
  type TraceResult,
} from '../domain/utilityNetwork';

interface UtilityNetworkPanelProps {
  entity: NetworkEntity;
  entities: NetworkEntity[];
  activeTrace: TraceResult | null;
  onSetTrace: (trace: TraceResult | null) => void;
  onToggleSwitchState: (entity: NetworkEntity) => void;
}

export function UtilityNetworkPanel({
  entity,
  entities,
  activeTrace,
  onSetTrace,
  onToggleSwitchState,
}: UtilityNetworkPanelProps) {
  const [arcadeExpr, setArcadeExpr] = useState("IIf(IsEmpty($feature.phase), 'Sans phase', Upper($feature.phase))");
  const [arcadeOut, setArcadeOut] = useState<string | null>(null);
  const [arcadeErr, setArcadeErr] = useState<string | null>(null);

  const switchCapable = isSwitchingDevice(entity);
  const open = isDeviceOpen(entity);

  const runArcade = () => {
    setArcadeErr(null);
    try {
      const feature = {
        id: entity.id,
        code: entity.code,
        type: entity.type,
        label: entity.label,
        delegation: entity.delegation,
        altitudeM: entity.altitudeM ?? null,
        precisionGps: entity.precisionGps,
        ...(entity.attrs || {}),
      };
      const res = evaluateArcadeExpression(arcadeExpr, { feature });
      setArcadeOut(typeof res === 'object' ? JSON.stringify(res) : String(res));
    } catch (err) {
      setArcadeOut(null);
      setArcadeErr((err as Error).message);
    }
  };

  return (
    <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-2.5 space-y-2 text-xs">
      <div className="flex items-center justify-between">
        <span className="font-extrabold text-indigo-900 flex items-center gap-1">
          <Zap className="w-3.5 h-3.5 text-indigo-600" /> Utility Network & Arcade
        </span>
        {activeTrace && (
          <button type="button" onClick={() => onSetTrace(null)} className="text-[10px] font-bold text-slate-600 hover:text-slate-900 flex items-center gap-0.5">
            <X className="w-3 h-3" /> Effacer tracé
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={() => onSetTrace(traceUpstream(entity.id, entities, { respectBarriers: true }))}
          className="py-1.5 px-2 rounded-lg bg-cyan-700 hover:bg-cyan-800 text-white font-bold text-[10px] flex items-center justify-center gap-1"
        >
          <ArrowUpLeft className="w-3 h-3" /> Trace amont
        </button>
        <button
          type="button"
          onClick={() => onSetTrace(traceDownstream(entity.id, entities, { respectBarriers: true }))}
          className="py-1.5 px-2 rounded-lg bg-indigo-700 hover:bg-indigo-800 text-white font-bold text-[10px] flex items-center justify-center gap-1"
        >
          <ArrowDownRight className="w-3 h-3" /> Trace aval
        </button>
      </div>

      {switchCapable && (
        <button
          type="button"
          onClick={() => onToggleSwitchState(entity)}
          className={`w-full py-1.5 px-2 rounded-lg font-bold text-[10px] flex items-center justify-center gap-1 border ${
            open
              ? 'bg-red-100 text-red-900 border-red-300 hover:bg-red-200'
              : 'bg-emerald-100 text-emerald-900 border-emerald-300 hover:bg-emerald-200'
          }`}
        >
          <Power className="w-3 h-3" />
          Organe de coupure (constat) : {open ? 'OUVERT (barrière active)' : 'FERMÉ (passant)'} — Basculer
        </button>
      )}

      {activeTrace && activeTrace.startId === entity.id && (
        <div className="rounded-lg bg-white border border-indigo-200 p-2 text-[10px] space-y-0.5">
          <div className="font-extrabold text-slate-800">
            {activeTrace.mode === 'UPSTREAM' ? 'Tracé amont' : 'Tracé aval'} ·{' '}
            <span className={activeTrace.energized ? 'text-emerald-700' : 'text-red-700'}>
              {activeTrace.energized ? 'Raccordé à une source' : 'Isolé / hors tension'}
            </span>
          </div>
          <div className="text-slate-600">
            <strong>{activeTrace.visitedIds.length}</strong> objet(s) · <strong>{activeTrace.impactedMeterIds.length}</strong> compteur(s) · <strong>{activeTrace.impactedPdlIds.length}</strong> PDL · <strong>{activeTrace.impactedEpIds.length}</strong> EP
          </div>
          {activeTrace.sourceIds.length > 0 && (
            <div className="text-slate-500 font-mono">Source(s) : {activeTrace.sourceIds.join(', ')}</div>
          )}
          {activeTrace.barrierIds.length > 0 && (
            <div className="text-red-700 font-mono font-bold">Arrêt organe ouvert : {activeTrace.barrierIds.join(', ')}</div>
          )}
        </div>
      )}

      <details className="text-[10px]">
        <summary className="cursor-pointer font-bold text-indigo-800 flex items-center gap-1 select-none">
          <Calculator className="w-3 h-3" /> Évaluateur d’expression Arcade ($feature.*)
        </summary>
        <div className="mt-1.5 space-y-1">
          <input
            type="text"
            value={arcadeExpr}
            onChange={(e) => setArcadeExpr(e.target.value)}
            className="w-full px-2 py-1 rounded border border-indigo-200 bg-white font-mono text-[10px]"
            placeholder="Ex: Round($feature.precisionGps, 1)"
          />
          <div className="flex items-center justify-between gap-2">
            <button type="button" onClick={runArcade} className="px-2 py-0.5 rounded bg-indigo-600 text-white font-bold">
              Évaluer
            </button>
            {arcadeOut !== null && <span className="font-mono text-emerald-800 font-bold truncate">= {arcadeOut}</span>}
            {arcadeErr && <span className="text-red-700 font-bold truncate">{arcadeErr}</span>}
          </div>
        </div>
      </details>
    </div>
  );
}
