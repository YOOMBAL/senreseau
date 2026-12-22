/* ============================================================================
 * Import & réconciliation CRM abonnés Senelec (H2MC — Lot 1 / Lot 2)
 * - Conformité stricte §6.4 CDP Sénégal : supprime automatiquement toute
 *   colonne ou valeur de numéro de téléphone avant stockage.
 * - Zéro donnée financière : supprime automatiquement toute colonne de
 *   solde, impayé ou donnée commerciale/comptable.
 * ========================================================================== */

import { containsSenegalPhone } from './engineering';
import type { CrmSubscriberRecord, DelegationCode, NetworkEntity } from './types';

export type ReconciliationStatus = 'MATCHED' | 'MISMATCH' | 'CRM_ONLY' | 'FIELD_ONLY';

export interface ReconciliationRow {
  key: string;
  numeroCompteur: string;
  status: ReconciliationStatus;
  crm?: CrmSubscriberRecord;
  entity?: NetworkEntity;
  delegation: string;
  detail: string;
}

export interface ReconciliationSummary {
  totalCrm: number;
  totalFieldMeters: number;
  matched: number;
  mismatch: number;
  crmOnly: number;
  fieldOnly: number;
  matchRatePct: number;
  rows: ReconciliationRow[];
}

export interface CrmParseResult {
  records: CrmSubscriberRecord[];
  strippedColumns: string[];
  strippedValuesCount: number;
  totalRows: number;
}

const PHONE_COL_RE = /(tel|tél|phone|mobile|gsm|msisdn|whatsapp|contact|appel|num_client)/i;
const COMMERCIAL_COL_PATTERNS = [
  /^(solde|impaye|impayé|balance|amount|invoice|billing|debt|arrears|credit|debit|payment|paiement|redevance)/i,
  /^(fac|tar|mon|bud|pri|sal|mar|caution|penal|pénal|devise|currency)/i,
];

function isBlockedColumn(header: string): 'PHONE' | 'COMMERCIAL' | null {
  const h = header.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (PHONE_COL_RE.test(h)) return 'PHONE';
  if (COMMERCIAL_COL_PATTERNS.some((re) => re.test(h))) return 'COMMERCIAL';
  return null;
}

function normalizeSerial(val: unknown): string {
  return String(val ?? '').trim().replace(/\s+/g, '').toUpperCase();
}

function normalizeDelegation(raw: unknown): DelegationCode | undefined {
  const s = String(raw ?? '').trim().toUpperCase();
  if (!s) return undefined;
  if (s.includes('DAKAR') || s === 'DKR') return 'Dakar';
  if (s.includes('DRCO') || s.includes('CENTRE OUEST') || s.includes('THIES') || s.includes('THIÈS')) return 'DRCO';
  if (s.includes('DRCE') || s.includes('CENTRE EST') || s.includes('KAOLACK')) return 'DRCE';
  if (s.includes('DRN') || s.includes('NORD') || s.includes('SAINT')) return 'DRN';
  if (s.includes('DRS') || s.includes('SUD') || s.includes('ZIGUINCHOR')) return 'DRS';
  return undefined;
}

function parseCsvRows(text: string): string[][] {
  const firstLine = text.split(/\r?\n/, 1)[0] || '';
  const sep = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ',';
  const rows: string[][] = [];
  for (const rawLine of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    if (!rawLine.trim()) continue;
    const cells: string[] = [];
    let cur = '';
    let inQ = false;
    for (let i = 0; i < rawLine.length; i += 1) {
      const ch = rawLine[i];
      if (ch === '"') {
        if (inQ && rawLine[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQ = !inQ;
        }
      } else if (ch === sep && !inQ) {
        cells.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    cells.push(cur.trim());
    rows.push(cells);
  }
  return rows;
}

export function parseH2mcCrmFile(fileName: string, text: string, actor = 'admin.sig'): CrmParseResult {
  const now = new Date().toISOString();
  const strippedSet = new Set<string>();
  let strippedValuesCount = 0;
  let rawObjs: Record<string, unknown>[] = [];

  if (fileName.toLowerCase().endsWith('.json') || text.trim().startsWith('[') || text.trim().startsWith('{')) {
    const parsed = JSON.parse(text);
    const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.records) ? parsed.records : Array.isArray(parsed?.items) ? parsed.items : [];
    rawObjs = arr.filter((x: unknown): x is Record<string, unknown> => Boolean(x && typeof x === 'object'));
  } else {
    const rows = parseCsvRows(text);
    if (rows.length >= 2) {
      const headers = rows[0];
      for (let r = 1; r < rows.length; r += 1) {
        const obj: Record<string, unknown> = {};
        headers.forEach((h, i) => {
          obj[h] = rows[r][i] ?? '';
        });
        rawObjs.push(obj);
      }
    }
  }

  const records: CrmSubscriberRecord[] = [];
  const seen = new Set<string>();

  for (const raw of rawObjs) {
    const safe: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw)) {
      const blocked = isBlockedColumn(k);
      if (blocked) {
        strippedSet.add(k);
        continue;
      }
      const normKey = k.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      const strVal = String(v ?? '').trim();
      const isSerialCol = /(compteur|serie|meter|serial|police|pdl|code)/i.test(normKey);
      if (!isSerialCol && strVal && containsSenegalPhone(strVal)) {
        strippedValuesCount += 1;
        continue;
      }
      safe[normKey] = strVal;
    }

    const pick = (patterns: string[]) => {
      for (const [k, v] of Object.entries(safe)) {
        if (v && patterns.some((p) => k.includes(p))) return v;
      }
      return '';
    };

    const numeroCompteur = normalizeSerial(pick(['numero_compteur', 'num_compteur', 'numero_serie', 'compteur', 'serial', 'meter']));
    if (!numeroCompteur || seen.has(numeroCompteur)) continue;
    seen.add(numeroCompteur);

    records.push({
      id: `CRM-${numeroCompteur}`,
      numeroCompteur,
      policeAbonnement: pick(['police', 'abonnement', 'contrat', 'ref_h2mc', 'h2mc']) || undefined,
      codePdlCrm: pick(['pdl', 'point_livraison']) || undefined,
      delegation: normalizeDelegation(pick(['delegation', 'deleg', 'dr'])),
      agence: pick(['agence', 'sd', 'secteur']) || undefined,
      quartier: pick(['quartier', 'commune', 'zone']) || undefined,
      typeCompteurCrm: pick(['type_compteur', 'type', 'woyofal', 'mode']) || undefined,
      puissanceSouscrite: pick(['puissance', 'kva', 'kw', 'amperage']) || undefined,
      statutCrm: pick(['statut', 'etat', 'status']) || 'Actif',
      importedAt: now,
      importedBy: actor,
    });
  }

  return {
    records,
    strippedColumns: Array.from(strippedSet),
    strippedValuesCount,
    totalRows: rawObjs.length,
  };
}

export function reconcileCrmWithField(
  crmRecords: CrmSubscriberRecord[],
  entities: NetworkEntity[]
): ReconciliationSummary {
  const crmMap = new Map<string, CrmSubscriberRecord>();
  for (const r of crmRecords) {
    const k = normalizeSerial(r.numeroCompteur);
    if (k) crmMap.set(k, r);
  }

  const fieldMeters = entities.filter((e) => e.type === 'COMPTEUR');
  const fieldBySerial = new Map<string, NetworkEntity[]>();
  for (const m of fieldMeters) {
    const k = normalizeSerial(m.attrs?.numeroSerie);
    if (!k) continue;
    const arr = fieldBySerial.get(k) || [];
    arr.push(m);
    fieldBySerial.set(k, arr);
  }

  const rows: ReconciliationRow[] = [];
  let matched = 0;
  let mismatch = 0;
  let crmOnly = 0;
  let fieldOnly = 0;

  for (const [serial, crm] of crmMap.entries()) {
    const hits = fieldBySerial.get(serial) || [];
    if (hits.length === 0) {
      crmOnly += 1;
      rows.push({
        key: `CRM_ONLY-${serial}`,
        numeroCompteur: serial,
        status: 'CRM_ONLY',
        crm,
        delegation: crm.delegation || 'Inconnue',
        detail: `Absent de la collecte terrain (${crm.quartier || crm.agence || 'zone non précisée'}).`,
      });
    } else if (hits.length > 1) {
      mismatch += 1;
      rows.push({
        key: `MISMATCH-DUP-${serial}`,
        numeroCompteur: serial,
        status: 'MISMATCH',
        crm,
        entity: hits[0],
        delegation: hits[0].delegation,
        detail: `Doublon terrain détecté (${hits.length} fiches : ${hits.map((h) => h.code).join(', ')}).`,
      });
    } else {
      const ent = hits[0];
      const diffs: string[] = [];
      if (crm.delegation && ent.delegation && crm.delegation !== ent.delegation) {
        diffs.push(`Délégation CRM=${crm.delegation} vs Terrain=${ent.delegation}`);
      }
      const crmType = (crm.typeCompteurCrm || '').toLowerCase();
      const fieldType = String(ent.attrs?.typeCompteur || '').toLowerCase();
      if (crmType && fieldType) {
        const crmPrep = crmType.includes('woyofal') || crmType.includes('prepa') || crmType.includes('prépa');
        const fieldPrep = fieldType.includes('woyofal') || fieldType.includes('prepa') || fieldType.includes('prépa');
        if (crmPrep !== fieldPrep) {
          diffs.push(`Type CRM=${crm.typeCompteurCrm} vs Terrain=${ent.attrs?.typeCompteur}`);
        }
      }
      if (diffs.length > 0) {
        mismatch += 1;
        rows.push({
          key: `MISMATCH-${serial}`,
          numeroCompteur: serial,
          status: 'MISMATCH',
          crm,
          entity: ent,
          delegation: ent.delegation,
          detail: diffs.join(' · '),
        });
      } else {
        matched += 1;
        rows.push({
          key: `MATCHED-${serial}`,
          numeroCompteur: serial,
          status: 'MATCHED',
          crm,
          entity: ent,
          delegation: ent.delegation,
          detail: `Rapproché (${ent.code}${crm.policeAbonnement ? ` · Police ${crm.policeAbonnement}` : ''}).`,
        });
      }
    }
  }

  for (const [serial, hits] of fieldBySerial.entries()) {
    if (crmMap.has(serial)) continue;
    for (const ent of hits) {
      fieldOnly += 1;
      rows.push({
        key: `FIELD_ONLY-${ent.id}`,
        numeroCompteur: serial,
        status: 'FIELD_ONLY',
        entity: ent,
        delegation: ent.delegation,
        detail: `Collecté terrain (${ent.code}) mais absent de l'extrait CRM H2MC — à vérifier.`,
      });
    }
  }

  const order: Record<ReconciliationStatus, number> = { MISMATCH: 0, FIELD_ONLY: 1, CRM_ONLY: 2, MATCHED: 3 };
  rows.sort((a, b) => order[a.status] - order[b.status] || a.numeroCompteur.localeCompare(b.numeroCompteur));

  const denom = crmMap.size || 1;
  return {
    totalCrm: crmMap.size,
    totalFieldMeters: fieldMeters.length,
    matched,
    mismatch,
    crmOnly,
    fieldOnly,
    matchRatePct: crmMap.size ? Math.round(((matched + mismatch) / denom) * 1000) / 10 : 0,
    rows,
  };
}
