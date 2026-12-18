import React from 'react';
import { AlertTriangle, Gauge } from 'lucide-react';
import { PHASE_COLORS, PHASES } from '../domain/constants';
import type { DepartEngineering, NetworkEntity } from '../domain/types';

interface PhaseBalanceCardProps {
  depart: NetworkEntity;
  eng: DepartEngineering;
  onAdjustLength?: (deltaM: number) => void;
  compact?: boolean;
}

export function PhaseBalanceCard({ depart, eng, onAdjustLength, compact = false }: PhaseBalanceCardProps) {
  const totalPhases = Math.max(1, eng.nbCompteurs);
  return (
    <div className={`rounded-xl border border-slate-200 bg-white sl-card ${compact ? 'p-2.5' : 'p-3.5'} space-y-2.5`}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-extrabold text-slate-800 flex items-center gap-1.5 truncate">
          <Gauge className="w-4 h-4 text-blue-600 shrink-0" />
          <span className="truncate">Ingénierie BT (230/400 V) — {depart.code}</span>
        </span>
        {(eng.alerteLongueur || eng.alerteDesequilibre) && (
          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 flex items-center gap-1 shrink-0">
            <AlertTriangle className="w-3 h-3" /> Q08
          </span>
        )}
      </div>

      <div className="grid grid-cols-3 gap-2 text-center">
        <div className={`rounded-lg p-2 border ${eng.alerteLongueur ? 'bg-amber-50 border-amber-300' : 'bg-slate-50 border-slate-200'}`}>
          <div className="text-[10px] text-slate-500 font-semibold">Longueur</div>
          <div className={`text-sm font-extrabold ${eng.alerteLongueur ? 'text-amber-800' : 'text-slate-900'}`}>
            {eng.longueurTotaleM} m
          </div>
          {eng.alerteLongueur && <div className="text-[9px] text-amber-700 font-bold">&gt; 700 m</div>}
        </div>
        <div className={`rounded-lg p-2 border ${eng.alerteDesequilibre ? 'bg-red-50 border-red-300' : 'bg-slate-50 border-slate-200'}`}>
          <div className="text-[10px] text-slate-500 font-semibold">Déséquilibre</div>
          <div className={`text-sm font-extrabold ${eng.alerteDesequilibre ? 'text-red-700' : 'text-slate-900'}`}>
            {eng.desequilibrePct} %
          </div>
          <div className="text-[9px] text-slate-500">{eng.nbCompteurs} cpt.</div>
        </div>
        <div
          className={`rounded-lg p-2 border ${eng.alerteDeltaU ? 'bg-red-50 border-red-300' : 'bg-slate-50 border-slate-200'}`}
          title={`Estimation indicative sur I = ${eng.courantEstimeA} A, réseau BT 230/400 V triphasé, cosφ = 0,9`}
        >
          <div className="text-[10px] text-slate-500 font-semibold">ΔU indicatif</div>
          <div className={`text-sm font-extrabold ${eng.alerteDeltaU ? 'text-red-700' : 'text-slate-900'}`}>
            {eng.deltaUPct} %
          </div>
          <div className="text-[9px] text-slate-500">I≈{eng.courantEstimeA} A</div>
        </div>
      </div>

      {/* Barres L1/L2/L3/Triphasé */}
      <div className="space-y-1">
        {PHASES.map((ph) => {
          const count = eng.phases[ph];
          const pct = Math.round((count / totalPhases) * 100);
          return (
            <div key={ph} className="flex items-center gap-2 text-[11px]">
              <span className="w-16 font-bold text-slate-700">{ph}</span>
              <div className="flex-1 h-2 rounded-full bg-slate-100 overflow-hidden">
                <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: PHASE_COLORS[ph] }} />
              </div>
              <span className="w-10 text-right font-mono font-bold text-slate-700">{count}</span>
            </div>
          );
        })}
      </div>

      {onAdjustLength && !compact && (
        <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100 text-[11px]">
          <span className="text-slate-600">
            GPS : {eng.longueurCalculeeM} m · Ajust. :
          </span>
          <input
            type="number"
            value={eng.longueurAjusteeM}
            onChange={(e) => onAdjustLength(Number(e.target.value) || 0)}
            className="w-20 px-2 py-1 rounded border border-slate-300 text-right font-mono text-xs"
            aria-label="Ajustement longueur en mètres"
          />
          <span className="text-slate-500">m</span>
        </div>
      )}
    </div>
  );
}
