import { describe, expect, it } from 'vitest';
import {
  ACTIVITY_KPIS_META,
  COPIL_MONTHLY_PLAN,
  DEFAULT_QUALITY_CONFIG,
  DELEGATIONS,
  HSE_EPI_ITEMS,
  HSE_ESCALATION_CHAIN,
  OBJECT_TYPES,
  OFFICIAL_TOTALS,
  POSTE_TYPES,
  SOURCE_ISOLEE_TYPES,
  SUPPORT_TYPES,
} from '../src/domain/constants';
import {
  computeDepartEngineering,
  containsSenegalPhone,
  deleteEntityCascade,
  findPhoneViolationInEntity,
  getDescendantIds,
  wgs84ToUtm28n,
  utm28nToWgs84,
} from '../src/domain/engineering';
import { buildGeoJSONExport, buildNormalizedCsvH2MC } from '../src/domain/exports';
import {
  applyReceptionTransition,
  createDefaultReception,
  evaluateQualityReport,
  parseQualityConfigJson,
  selectN3Sample,
} from '../src/domain/qualityRules';
import { generateAnnexeCReport, REPORT_CATALOG } from '../src/domain/reports';
import { createSeedWorkspace } from '../src/domain/seed';

describe('LOT A — Référentiels officiels PDF & Planning M1–M13', () => {
  it('respecte les totaux officiels §7.2 (9 789 postes, 34 000 départs, 18/120->138 éq., 276 agents, 10 sup.)', () => {
    const sumPostes = DELEGATIONS.reduce((s, d) => s + d.ciblePostes, 0);
    const sumDeparts = DELEGATIONS.reduce((s, d) => s + d.cibleDeparts, 0);
    const sumEqP = DELEGATIONS.reduce((s, d) => s + d.eqPoste, 0);
    const sumEqDM5 = DELEGATIONS.reduce((s, d) => s + d.eqDepartM5M9, 0);
    const sumEqDM10 = DELEGATIONS.reduce((s, d) => s + d.eqDepartM10M12, 0);
    const sumAgents = DELEGATIONS.reduce((s, d) => s + d.agentsTerrain, 0);
    const sumSup = DELEGATIONS.reduce((s, d) => s + d.superviseurs, 0);

    expect(sumPostes).toBe(9789);
    expect(sumDeparts).toBe(34000);
    expect(sumEqP).toBe(18);
    expect(sumEqDM5).toBe(120);
    expect(sumEqDM10).toBe(138);
    expect(sumAgents).toBe(276);
    expect(sumSup).toBe(10);

    const dakar = DELEGATIONS.find((d) => d.code === 'Dakar')!;
    expect(dakar.ciblePostes).toBe(2210);
    expect(dakar.cibleDeparts).toBe(12500);
    expect(dakar.eqPoste).toBe(4);
    expect(dakar.eqDepartM5M9).toBe(46);

    const drco = DELEGATIONS.find((d) => d.code === 'DRCO')!;
    expect(drco.ciblePostes).toBe(2830);
    expect(drco.cibleDeparts).toBe(8343);
  });

  it('couvre les 13 mois M1–M13 avec la trajectoire exacte postes et départs (p. 14)', () => {
    expect(COPIL_MONTHLY_PLAN).toHaveLength(13);
    expect(COPIL_MONTHLY_PLAN[0].mois).toBe('M1');
    expect(COPIL_MONTHLY_PLAN[12].mois).toBe('M13');
    expect(COPIL_MONTHLY_PLAN.reduce((s, r) => s + r.ciblePostes, 0)).toBe(9789);
    expect(COPIL_MONTHLY_PLAN.reduce((s, r) => s + r.cibleDeparts, 0)).toBe(34000);
    expect(COPIL_MONTHLY_PLAN[4].ciblePostes).toBe(489); // M5 pilote 5%
    expect(COPIL_MONTHLY_PLAN[4].cibleDeparts).toBe(1700);
    expect(COPIL_MONTHLY_PLAN[5].cibleDeparts).toBe(6240);
    expect(COPIL_MONTHLY_PLAN[9].cibleDeparts).toBe(7176); // M10 renfort
    expect(COPIL_MONTHLY_PLAN[10].cibleDeparts).toBe(164); // M11 solde
    expect(OFFICIAL_TOTALS.a01CibleMensuellePct).toBe(13);
  });

  it('inclut les 12 types d’objets, En loge, Regard/Boîte de jonction, Groupe générateur et HSE complet', () => {
    expect(OBJECT_TYPES).toHaveLength(12);
    expect(POSTE_TYPES).toContain('En loge');
    expect(SUPPORT_TYPES).toContain('Regard BT');
    expect(SUPPORT_TYPES).toContain('Boîte de jonction');
    expect(SOURCE_ISOLEE_TYPES).toContain('Groupe générateur');
    expect(HSE_EPI_ITEMS.some((i) => i.id === 'lunettes')).toBe(true);
    expect(HSE_EPI_ITEMS.some((i) => i.id === 'badge')).toBe(true);
    expect(HSE_EPI_ITEMS.some((i) => i.id === 'non_manipulation')).toBe(true);
    expect(HSE_ESCALATION_CHAIN).toHaveLength(5);
    expect(ACTIVITY_KPIS_META).toHaveLength(7);
    expect(ACTIVITY_KPIS_META.find((k) => k.code === 'A03')!.label).toContain('objets / agent / jour');
  });
});

describe('LOT A — Contrôle qualité N1 par Poste, Q01–Q08 JSON, Téléphone & Cascade', () => {
  it('évalue N1 au niveau Poste HTA/BT (PST-DKR-001 bloqué, PST-DRCE-001 valide, PST-DRCO-001 valide)', () => {
    const ws = createSeedWorkspace();
    const rDkr1 = evaluateQualityReport({ delegation: 'Dakar', posteId: 'PST-DKR-001', entities: ws.entities, photos: ws.photos });
    expect(rDkr1.canValidate).toBe(false);
    expect(rDkr1.blockingErrors.some((e) => e.code === 'Q02')).toBe(true); // doublon
    expect(rDkr1.blockingErrors.some((e) => e.code === 'Q04')).toBe(true); // GNSS 7.4 m
    expect(rDkr1.blockingErrors.some((e) => e.code === 'Q05')).toBe(true); // photo manquante
    expect(rDkr1.blockingErrors.some((e) => e.code === 'Q01')).toBe(true); // statut à confirmer
    expect(rDkr1.warningErrors.some((e) => e.code === 'Q08')).toBe(true); // >700m / déséquilibre

    const rDrce = evaluateQualityReport({ delegation: 'DRCE', posteId: 'PST-DRCE-001', entities: ws.entities, photos: ws.photos });
    expect(rDrce.canValidate).toBe(true);
    expect(rDrce.blockingErrors).toHaveLength(0);

    const rGdw = evaluateQualityReport({ delegation: 'Dakar', posteId: 'PST-GDW-001', entities: ws.entities, photos: ws.photos });
    expect(rGdw.canValidate).toBe(true); // prouve l'isolation par poste dans Dakar
  });

  it('bloque la saisie à distance (> maxRemoteDistanceM) et accepte la config Q01–Q08 JSON', () => {
    const ws = createSeedWorkspace();
    const target = ws.entities.find((e) => e.id === 'CPT-DRCE-101')!;
    target.gnssMeta = { precisionM: 1.5, source: 'GEOLOCATION', offsetFromGpsM: 420 };
    const rep = evaluateQualityReport({ delegation: 'DRCE', posteId: 'PST-DRCE-001', entities: ws.entities, photos: ws.photos });
    expect(rep.canValidate).toBe(false);
    expect(rep.blockingErrors.some((e) => e.code === 'Q04' && e.message.includes('420 m'))).toBe(true);

    const customCfg = parseQualityConfigJson(JSON.stringify({ ...DEFAULT_QUALITY_CONFIG, maxRemoteDistanceM: 500, allowAttachmentToConfirm: true }));
    expect(customCfg.maxRemoteDistanceM).toBe(500);
    const rep2 = evaluateQualityReport({ delegation: 'DRCE', posteId: 'PST-DRCE-001', entities: ws.entities, photos: ws.photos, config: customCfg });
    expect(rep2.canValidate).toBe(true);
    expect(() => parseQualityConfigJson('{"rules":[]}')).toThrow();
  });

  it('détecte les numéros de téléphone sénégalais dans tous les champs sans faux positif Woyofal', () => {
    expect(containsSenegalPhone('Appeler 77 123 45 67')).toBe(true);
    expect(containsSenegalPhone('+221 78-999-00-11')).toBe(true);
    expect(containsSenegalPhone('00221/33/821/10/10')).toBe(true);
    expect(containsSenegalPhone('07744558899')).toBe(false); // série 11 chiffres
    expect(containsSenegalPhone('04128951001')).toBe(false);

    expect(findPhoneViolationInEntity({ label: 'ok', attrs: { quartier: 'Rue 771234567', numeroSerie: '07744558899' } })).toBe('attrs.quartier');
    expect(findPhoneViolationInEntity({ label: 'ok', attrs: { numeroSerie: '07744558899' } })).toBeNull();
  });

  it('supprime proprement en cascade sans laisser d’orphelins', () => {
    const ws = createSeedWorkspace();
    const desc = getDescendantIds('PST-GDW-001', ws.entities);
    expect(desc.length).toBeGreaterThan(5);
    const { remaining, deletedIds } = deleteEntityCascade('PST-GDW-001', ws.entities);
    expect(deletedIds).toContain('PST-GDW-001');
    expect(deletedIds).toContain('CPT-GDW-101');
    expect(remaining.length).toBe(ws.entities.length - deletedIds.length);
    const remIds = new Set(remaining.map((e) => e.id));
    for (const e of remaining) {
      if (e.parentId) expect(remIds.has(e.parentId)).toBe(true);
    }
  });

  it('calcule correctement l’ingénierie BT 230/400 V sur DEP-DKR-001-D2', () => {
    const ws = createSeedWorkspace();
    const map = new Map(ws.entities.map((e) => [e.id, e]));
    const dep = map.get('DEP-DKR-001-D2')!;
    const eng = computeDepartEngineering(dep, ws.entities, map)!;
    expect(eng.longueurTotaleM).toBeGreaterThan(700);
    expect(eng.alerteLongueur).toBe(true);
    expect(eng.desequilibrePct).toBe(100);
    expect(eng.alerteDesequilibre).toBe(true);
  });
});

describe('LOT A — Machine à états N1/N2/N3, Double rejet 100 %, Lot 1 ANSD & Rapports', () => {
  it('déclenche contrôle 100 % au 2e rejet N3 et protège l’ouverture Lot 1 ANSD', () => {
    let rec = createDefaultReception('PST-TEST-1', 'Dakar', 'SD Dakar Centre', 'PILOTE');
    expect(() => applyReceptionTransition(rec, { type: 'OPEN_LOT1' })).toThrow();
    expect(() => applyReceptionTransition(rec, { type: 'DELIVER_N2' })).toThrow();

    rec = applyReceptionTransition(rec, { type: 'VALIDATE_N1' });
    rec = applyReceptionTransition(rec, { type: 'DELIVER_N2', forceN3Sample: true });
    rec = applyReceptionTransition(rec, { type: 'N3_DECISION', decision: 'REJETE', controller: 'ctl', comment: 'Rejet 1' });
    expect(rec.nbRejetsN3).toBe(1);
    expect(rec.controle100Pct).toBe(false);

    // Relivraison & 2e rejet
    rec = applyReceptionTransition(rec, { type: 'VALIDATE_N1' });
    rec = applyReceptionTransition(rec, { type: 'DELIVER_N2', forceN3Sample: false });
    rec = applyReceptionTransition(rec, { type: 'N3_DECISION', decision: 'REJETE', controller: 'ctl', comment: 'Rejet 2' });
    expect(rec.nbRejetsN3).toBe(2);
    expect(rec.controle100Pct).toBe(true);
    expect(rec.selectedForN3).toBe(true);

    // Acceptation finale puis ouverture Lot 1
    rec = applyReceptionTransition(rec, { type: 'DELIVER_N2' });
    expect(rec.selectedForN3).toBe(true); // forcé à 100%
    rec = applyReceptionTransition(rec, { type: 'N3_DECISION', decision: 'ACCEPTE', controller: 'ctl', comment: 'OK' });
    rec = applyReceptionTransition(rec, { type: 'OPEN_LOT1', note: 'Ouvert ANSD' });
    expect(rec.ouvertLot1).toBe(true);
  });

  it('échantillonne 10 % en pilote et 5 % en croisière pour le N3', () => {
    const ids = Array.from({ length: 100 }, (_, i) => `PST-${String(i).padStart(3, '0')}`);
    expect(selectN3Sample(ids, 'PILOTE').size).toBe(10);
    expect(selectN3Sample(ids, 'CROISIERE').size).toBe(5);
  });

  it('génère les 5 rapports Annexe C.2, GeoJSON RFC 7946 sans crs, CSV H2MC et reprojette UTM 28N', () => {
    const ws = createSeedWorkspace();
    expect(REPORT_CATALOG).toHaveLength(5);
    for (const r of REPORT_CATALOG) {
      const out = generateAnnexeCReport(r.id, ws, 'sup.n1');
      expect(out.markdown).toContain('9789');
      expect(out.markdown.toLowerCase()).not.toContain('fcfa');
    }

    const gj = buildGeoJSONExport({ entities: ws.entities, photos: ws.photos, n1Validations: ws.n1Validations, receptions: ws.receptions });
    expect(gj).not.toHaveProperty('crs');
    expect(gj.features.length).toBe(ws.entities.length);

    const csv = buildNormalizedCsvH2MC(ws.entities, ws.photos);
    expect(csv.split('\n')[0]).toContain('NIVEAU_TENSION');
    expect(csv).toContain('07199201001'); // compteur HTA

    const [x, y] = wgs84ToUtm28n(-17.4512, 14.6835);
    expect(x).toBeGreaterThan(200000);
    expect(y).toBeGreaterThan(1600000);
    const [lon, lat] = utm28nToWgs84(x, y);
    expect(Math.abs(lon - -17.4512)).toBeLessThan(0.0001);
    expect(Math.abs(lat - 14.6835)).toBeLessThan(0.0001);
  });
});
