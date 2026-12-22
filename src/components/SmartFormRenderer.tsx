import React from 'react';
import { AlertOctagon, Calculator, ScanBarcode } from 'lucide-react';
import { evaluateArcadeExpression } from '../domain/arcade';
import { containsSenegalPhone } from '../domain/engineering';
import { evaluateArcadeCondition, type SmartFormSchema } from '../domain/smartForms';

interface SmartFormRendererProps {
  schema: SmartFormSchema;
  attrs: Record<string, unknown>;
  onChange: (nextAttrs: Record<string, unknown>) => void;
  onOpenScanner?: (fieldName: string) => void;
  bloomWarning?: string | null;
}

export function SmartFormRenderer({
  schema,
  attrs,
  onChange,
  onOpenScanner,
  bloomWarning,
}: SmartFormRendererProps) {
  const setField = (name: string, val: unknown) => {
    onChange({ ...attrs, [name]: val });
  };

  return (
    <div className="space-y-3">
      {schema.fields.map((field) => {
        if (!evaluateArcadeCondition(field.visibleWhen, attrs)) return null;
        const required = Boolean(field.required || (field.requiredWhen && evaluateArcadeCondition(field.requiredWhen, attrs)));
        let computedVal: unknown = undefined;
        if (field.calculateExpr) {
          try { computedVal = evaluateArcadeExpression(field.calculateExpr, { feature: attrs }); } catch { /* ignore */ }
        }
        const validationOk = field.validateExpr ? evaluateArcadeCondition(field.validateExpr, attrs) : true;
        const val = attrs[field.name] ?? computedVal ?? field.defaultValue ?? '';
        const phoneBlocked =
          field.name !== 'numeroSerie' &&
          field.name !== 'numeroEtiquette' &&
          typeof val === 'string' &&
          containsSenegalPhone(val);

        if (field.type === 'checkbox') {
          return (
            <label key={field.name} className="flex items-start gap-2.5 p-2.5 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(val)}
                onChange={(e) => setField(field.name, e.target.checked)}
                className="mt-0.5 w-4 h-4 rounded text-blue-600"
              />
              <span className="text-xs font-semibold text-slate-800">{field.label}</span>
            </label>
          );
        }

        return (
          <div key={field.name} className="space-y-1">
            <label className="block text-xs font-bold text-slate-700">
              {field.label} {required && <span className="text-red-600">*</span>}
            </label>

            {field.type === 'select' && (
              <select
                value={String(val)}
                onChange={(e) => {
                  const opt = field.options?.find((o) => String(o.value) === e.target.value);
                  setField(field.name, opt ? opt.value : e.target.value);
                }}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm"
              >
                <option value="">— Sélectionner —</option>
                {(field.options || []).map((o) => (
                  <option key={String(o.value)} value={String(o.value)}>
                    {o.label}
                  </option>
                ))}
              </select>
            )}

            {field.type === 'textarea' && (
              <textarea
                rows={2}
                value={String(val)}
                onChange={(e) => setField(field.name, e.target.value)}
                placeholder={field.placeholder}
                className={`w-full px-3 py-2 rounded-lg border text-sm ${phoneBlocked ? 'border-red-500 bg-red-50' : 'border-slate-300'}`}
              />
            )}

            {field.type === 'number' && (
              <input
                type="number"
                step="any"
                value={val === '' ? '' : Number(val)}
                onChange={(e) => setField(field.name, e.target.value === '' ? '' : Number(e.target.value))}
                placeholder={field.placeholder}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono"
              />
            )}

            {field.type === 'text' && (
              <input
                type="text"
                value={String(val)}
                onChange={(e) => setField(field.name, e.target.value)}
                placeholder={field.placeholder}
                className={`w-full px-3 py-2 rounded-lg border text-sm ${phoneBlocked ? 'border-red-500 bg-red-50' : 'border-slate-300'}`}
              />
            )}

            {field.type === 'barcode' && (
              <div className="space-y-1">
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={String(val)}
                    onChange={(e) => setField(field.name, e.target.value.replace(/\s+/g, ''))}
                    placeholder={field.placeholder}
                    className="flex-1 px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono font-bold tracking-wider"
                  />
                  {onOpenScanner && (
                    <button
                      type="button"
                      onClick={() => onOpenScanner(field.name)}
                      className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 shrink-0"
                    >
                      <ScanBarcode className="w-4 h-4" />
                      Scanner
                    </button>
                  )}
                </div>
                {bloomWarning && (
                  <p className="text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-300 rounded px-2 py-1">
                    {bloomWarning}
                  </p>
                )}
              </div>
            )}

            {phoneBlocked && (
              <p className="text-[11px] font-bold text-red-700 flex items-center gap-1">
                <AlertOctagon className="w-3.5 h-3.5" />
                Numéro de téléphone détecté : collecte strictement interdite (§6.4 CDP Sénégal).
              </p>
            )}
            {!validationOk && (
              <p className="text-[11px] font-bold text-amber-800 flex items-center gap-1">
                <AlertOctagon className="w-3.5 h-3.5" />
                {field.validateMessage || `Contrainte Arcade non satisfaite : ${field.validateExpr}`}
              </p>
            )}
            {field.calculateExpr && computedVal !== undefined && (
              <div className="flex items-center justify-between text-[10px] text-indigo-700 bg-indigo-50 border border-indigo-200 rounded px-2 py-0.5">
                <span className="flex items-center gap-1 font-mono truncate"><Calculator className="w-3 h-3 shrink-0" /> Arcade : {String(computedVal)}</span>
                {String(attrs[field.name] ?? '') !== String(computedVal) && (
                  <button type="button" onClick={() => setField(field.name, computedVal)} className="font-bold underline shrink-0 ml-2">Appliquer</button>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
