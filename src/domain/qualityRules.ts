import { DEFAULT_QUALITY_CONFIG, OBJECT_TYPE_MAP, OFFICIAL_TOTALS } from './constants';
import {
  buildEntityIndexes,
  computeDepartEngineering,
  findPhoneViolationInEntity,
  isInSenegalBounds,
} from './engineering';
import type {
  DelegationCode,
  FieldPhoto,
  NetworkEntity,
  PosteReceptionRecord,
  ProjectPhase,
  QualityConfig,
  QualityError,
  QualityIndicator,
  QualityReport,
  ReceptionStatus,
} from './types';

export function evaluateQualityReport(params: {
  delegation: DelegationCode;
  posteId?: string; // 'ALL' or specific POSTE code/id
  entities: NetworkEntity[];
  photos: Record<string, FieldPhoto>;
  config?: QualityConfig;
  indexes?: ReturnType<typeof buildEntityIndexes>;
  serialCounts?: Map<string, number>;
}): QualityReport {
  const cfg = params.config || DEFAULT_QUALITY_CONFIG;
  const posteFilter = params.posteId || 'ALL';
  const idx = params.indexes || buildEntityIndexes(params.entities);

  let serialCounts = params.serialCounts;
  if (!serialCounts) {
    serialCounts = new Map<string, number>();
    for (const e of params.entities) {
      if (e.type === 'COMPTEUR' && e.attrs?.numeroSerie) {
        const s = String(e.attrs.numeroSerie).trim();
        if (s) serialCounts.set(s, (serialCounts.get(s) || 0) + 1);
      }
    }
  }

  let scoped: NetworkEntity[];
  if (posteFilter !== 'ALL') {
    scoped = (idx.byPoste.get(posteFilter) || []).filter((e) => e.delegation === params.delegation);
  } else {
    scoped = params.entities.filter((e) => e.delegation === params.delegation);
  }

  const ruleMap = new Map(cfg.rules.map((r) => [r.code, r]));
  const isEnabled = (code: QualityError['code']) => ruleMap.get(code)?.enabled !== false;
  const isBlocking = (code: QualityError['code']) => Boolean(ruleMap.get(code)?.blocking);

  const errors: QualityError[] = [];
  const addErr = (code: QualityError['code'], entity: NetworkEntity, message: string) => {
    if (!isEnabled(code)) return;
    errors.push({
      id: `${code}-${entity.id}-${errors.length}`,
      code,
      entityId: entity.id,
      entityCode: entity.code || entity.id,
      entityType: entity.type,
      label: entity.label,
      message,
      severity: isBlocking(code) ? 'blocking' : 'warning',
      lat: entity.lat,
      lon: entity.lon,
    });
  };

  const compteurs = scoped.filter((e) => e.type === 'COMPTEUR');
  const departs = scoped.filter((e) => e.type === 'DEPART_BT');
  const activeDeparts = departs.filter((d) => d.attrs?.statut && d.attrs.statut !== 'À qualifier');
  const nonPostes = scoped.filter((e) => e.type !== 'POSTE_HTA_BT');
  const withPhotoReq = scoped.filter((e) => OBJECT_TYPE_MAP[e.type]?.photoRequired);
  const reviewedCount = scoped.filter((e) => e.reviewStatus === 'VALIDE').length;
  const toConfirmCount = scoped.filter((e) => e.attachmentStatus === 'A_CONFIRMER').length;

  // Q01 : Rattachement 100 % compteur → poste source (hors statut "à confirmer" si autorisé)
  let q01Ok = 0;
  for (const c of compteurs) {
    const fk = idx.fkMap.get(c.id)!;
    if (c.attachmentStatus === 'A_CONFIRMER' && !cfg.allowAttachmentToConfirm) {
      addErr('Q01', c, `Rattachement au statut « à confirmer » : confirmation terrain requise avant validation N1.`);
    } else if (fk.ID_POSTE && fk.ID_DEPART) {
      q01Ok += 1;
    } else {
      addErr('Q01', c, `Compteur sans rattachement complet jusqu'au poste source (Poste: ${fk.ID_POSTE || 'manquant'}, Départ: ${fk.ID_DEPART || 'manquant'}).`);
    }
  }

  // Q02 : Unicité numéro de compteur (0 doublon global)
  let q02Ok = 0;
  for (const c of compteurs) {
    const s = String(c.attrs?.numeroSerie || '').trim();
    if (!s || (serialCounts.get(s) || 0) <= 1) q02Ok += 1;
    else addErr('Q02', c, `Doublon de numéro de compteur détecté : ${s} (${serialCounts.get(s)} occurrences).`);
  }

  // Q03 : Complétude numéros de série (Compteur & Transfo)
  const serialTargets = scoped.filter((e) => e.type === 'COMPTEUR' || e.type === 'TRANSFORMATEUR');
  let q03Ok = 0;
  for (const e of serialTargets) {
    const s = String(e.attrs?.numeroSerie || '').trim();
    if (s.length >= 4) q03Ok += 1;
    else addErr('Q03', e, `Numéro de série manquant ou incomplet sur ${OBJECT_TYPE_MAP[e.type]?.label || e.type}.`);
  }

  // Q04 : Géométrie WGS84, précision GNSS <= maxGnssM & contrôle anti-saisie à distance
  let q04Ok = 0;
  for (const e of scoped) {
    const p = Number(e.precisionGps);
    const inBounds = isInSenegalBounds(e.lat, e.lon);
    const offsetM = e.gnssMeta?.offsetFromGpsM;
    const remoteViolation =
      cfg.enforceRemoteDistance &&
      typeof offsetM === 'number' &&
      Number.isFinite(offsetM) &&
      offsetM > cfg.maxRemoteDistanceM;
    const undergroundMissingSrc =
      (e.type === 'TRONCON_BT' || e.type === 'DEPART_BT') &&
      e.attrs?.modePose === 'souterrain' &&
      !e.attrs?.sourceGeometrie;

    if (!inBounds) {
      addErr('Q04', e, 'Coordonnées WGS84 absentes ou hors emprise Sénégal.');
    } else if (!Number.isFinite(p) || p > cfg.maxGnssM) {
      addErr('Q04', e, `Précision GNSS hors tolérance : ± ${p.toFixed(1)} m (seuil ≤ ${cfg.maxGnssM} m).`);
    } else if (remoteViolation) {
      addErr('Q04', e, `Écart position GPS agent ↔ point saisi = ${Math.round(offsetM!)} m (> ${cfg.maxRemoteDistanceM} m — saisie sur site obligatoire).`);
    } else if (undergroundMissingSrc) {
      addErr('Q04', e, `Tracé souterrain sans source de la géométrie renseignée (Annexe D.2).`);
    } else {
      q04Ok += 1;
    }
  }

  // Q05 : Présence & conformité photo terrain (rejet photo superviseur bloquant)
  let q05Ok = 0;
  for (const e of withPhotoReq) {
    const allIds = Array.from(new Set([...(e.photoId ? [e.photoId] : []), ...(e.photoIds || [])]));
    const hasPhoto = allIds.some((pid) => Boolean(params.photos[pid]));
    if (!hasPhoto) {
      addErr('Q05', e, `Photo terrain obligatoire manquante (convention Senelec requise).`);
    } else if (e.photoRejected) {
      addErr('Q05', e, `Photo rejetée en revue N1 (${e.photoRejectReason || 'illisible / à reprendre'}).`);
    } else {
      q05Ok += 1;
    }
  }

  // Q06 : Identification départs actifs & étiquettes posées
  let q06Ok = 0;
  for (const d of activeDeparts) {
    const hasTag = Boolean(String(d.attrs?.numeroEtiquette || '').trim());
    const hasMethod = Boolean(d.attrs?.methodeIdentification);
    if (hasTag && hasMethod) q06Ok += 1;
    else addErr('Q06', d, `Départ actif sans étiquette posée ou méthode d'identification renseignée.`);
  }

  // Q07 : Chaîne topologique 100 %, auteur nominatif, phase compteur, zéro téléphone, revue quotidienne si exigée
  let q07Ok = 0;
  for (const e of scoped) {
    const fk = idx.fkMap.get(e.id)!;
    const isRoot = e.type === 'POSTE_HTA_BT';
    const parentExists = isRoot || Boolean(e.parentId && idx.entityMap.has(e.parentId));
    const phaseOk = e.type !== 'COMPTEUR' || Boolean(e.attrs?.phase);
    const phoneField = findPhoneViolationInEntity(e);
    const authorOk = Boolean(String(e.createdBy || '').trim());
    const reviewOk = !cfg.requireDailyReviewForN1 || e.reviewStatus === 'VALIDE';

    if (!parentExists || (!isRoot && !fk.ID_POSTE)) {
      addErr('Q07', e, `Objet orphelin : parent manquant ou rupture de chaîne vers le Poste HTA/BT.`);
    } else if (phoneField) {
      addErr('Q07', e, `Numéro de téléphone client détecté (${phoneField}) — collecte strictement interdite (§6.4 CDP).`);
    } else if (!phaseOk) {
      addErr('Q07', e, `Phase d'alimentation (L1/L2/L3 ou Triphasé) non renseignée.`);
    } else if (!authorOk) {
      addErr('Q07', e, `Auteur nominatif (compte de saisie) manquant (§2.2 p. 7).`);
    } else if (e.reviewStatus === 'A_REPRENDRE') {
      addErr('Q07', e, `Objet marqué « À reprendre » en revue quotidienne (${e.reviewComment || 'correction requise'}).`);
    } else if (!reviewOk) {
      addErr('Q07', e, `Revue quotidienne N1 non encore effectuée sur cet objet.`);
    } else {
      q07Ok += 1;
    }
  }

  // Q08 : Alertes ingénierie BT (> maxDepartLengthM ou déséquilibre > maxPhaseImbalancePct)
  let q08WarnCount = 0;
  for (const d of departs) {
    const dScope = idx.byDepart.get(d.code || d.id) || [];
    const eng = computeDepartEngineering(d, dScope, idx.entityMap, {
      maxLengthM: cfg.maxDepartLengthM,
      maxImbalancePct: cfg.maxPhaseImbalancePct,
      fkMap: idx.fkMap,
    });
    if (eng?.alerteLongueur) {
      q08WarnCount += 1;
      addErr('Q08', d, `Alerte chute de tension : départ de ${eng.longueurTotaleM} m (> ${cfg.maxDepartLengthM} m).`);
    }
    if (eng?.alerteDesequilibre) {
      q08WarnCount += 1;
      addErr('Q08', d, `Déséquilibre de phase critique : ${eng.desequilibrePct} % (L1:${eng.phases.L1} / L2:${eng.phases.L2} / L3:${eng.phases.L3}).`);
    }
  }

  const makeInd = (code: QualityError['code'], ok: number, total: number): QualityIndicator => {
    const rule = ruleMap.get(code)!;
    const errCount = errors.filter((e) => e.code === code).length;
    const rate = total === 0 ? 100 : Math.round((ok / total) * 100);
    let status: QualityIndicator['status'] = 'green';
    if (!rule.enabled) status = 'gray';
    else if (rule.blocking && errCount > 0) status = 'red';
    else if (!rule.blocking && errCount > 0) status = 'orange';
    return {
      code,
      title: rule.title,
      blocking: rule.blocking,
      enabled: rule.enabled,
      workshopPending: rule.workshopPending,
      ok,
      total,
      rate,
      errCount,
      status,
    };
  };

  const indicators: QualityIndicator[] = [
    makeInd('Q01', q01Ok, compteurs.length),
    makeInd('Q02', q02Ok, compteurs.length),
    makeInd('Q03', q03Ok, serialTargets.length),
    makeInd('Q04', q04Ok, scoped.length),
    makeInd('Q05', q05Ok, withPhotoReq.length),
    makeInd('Q06', q06Ok, activeDeparts.length),
    makeInd('Q07', q07Ok, scoped.length),
    makeInd('Q08', Math.max(0, departs.length - q08WarnCount), departs.length),
  ];

  const blockingErrors = errors.filter((e) => e.severity === 'blocking');
  const warningErrors = errors.filter((e) => e.severity === 'warning');

  return {
    scopeLabel: posteFilter === 'ALL' ? `Délégation ${params.delegation}` : `Poste ${posteFilter}`,
    delegation: params.delegation,
    posteId: posteFilter,
    totalEntities: scoped.length,
    reviewedCount,
    unreviewedCount: scoped.length - reviewedCount,
    toConfirmCount,
    indicators,
    errors,
    blockingErrors,
    warningErrors,
    canValidate: scoped.length > 0 && blockingErrors.length === 0,
  };
}

// Échantillonnage déterministe N3 Senelec (10 % pilote M5, 5 % croisière M6–M12)
export function selectN3Sample(
  posteIds: string[],
  phase: ProjectPhase,
  seed = 2026
): Set<string> {
  const rate = phase === 'PILOTE' ? OFFICIAL_TOTALS.n3PilotePct / 100 : OFFICIAL_TOTALS.n3CroisierePct / 100;
  const sorted = [...posteIds].sort();
  if (sorted.length === 0) return new Set();
  const targetCount = Math.max(1, Math.ceil(sorted.length * rate));
  const scored = sorted.map((id) => {
    let h = seed >>> 0;
    for (let i = 0; i < id.length; i += 1) {
      h = Math.imul(h ^ id.charCodeAt(i), 2654435761) >>> 0;
    }
    return { id, h };
  });
  scored.sort((a, b) => a.h - b.h);
  return new Set(scored.slice(0, targetCount).map((s) => s.id));
}

export function createDefaultReception(
  posteId: string,
  delegation: DelegationCode,
  sd: string | undefined,
  phase: ProjectPhase
): PosteReceptionRecord {
  return {
    posteId,
    delegation,
    sd,
    status: 'EN_COLLECTE',
    phase,
    selectedForN3: false,
    nbRejetsN3: 0,
    controle100Pct: false,
    ouvertLot1: false,
    lot1Divergences: 0,
  };
}

// Machine à états N1 → N2 → N3 (PDF p. 9, 11, 27, 38)
export function applyReceptionTransition(
  current: PosteReceptionRecord,
  action:
    | { type: 'VALIDATE_N1' }
    | { type: 'DELIVER_N2'; forceN3Sample?: boolean }
    | { type: 'N2_RESULT'; passed: boolean; summary: string }
    | { type: 'N3_DECISION'; decision: 'ACCEPTE' | 'ACCEPTE_AVEC_RESERVES' | 'REJETE'; controller: string; comment: string }
    | { type: 'OPEN_LOT1'; note?: string }
    | { type: 'RESET_COLLECTE' }
): PosteReceptionRecord {
  const now = new Date().toISOString();
  switch (action.type) {
    case 'VALIDATE_N1':
      return { ...current, status: 'VALIDE_N1' };
    case 'DELIVER_N2':
      if (current.status !== 'VALIDE_N1' && current.status !== 'REJETE' && current.status !== 'ACCEPTE_AVEC_RESERVES') {
        throw new Error('Le poste doit être validé N1 avant livraison Senelec (N2).');
      }
      return {
        ...current,
        status: 'LIVRE_N2',
        deliveredAt: now,
        selectedForN3: current.controle100Pct || Boolean(action.forceN3Sample),
      };
    case 'N2_RESULT':
      if (current.status !== 'LIVRE_N2') {
        throw new Error('Le contrôle automatique N2 nécessite un poste livré (LIVRE_N2).');
      }
      return {
        ...current,
        n2CheckedAt: now,
        n2Passed: action.passed,
        n2Summary: action.summary,
        status: action.passed ? 'LIVRE_N2' : 'REJETE',
        decidedAt: action.passed ? current.decidedAt : now,
      };
    case 'N3_DECISION': {
      if (current.status !== 'LIVRE_N2') {
        throw new Error('La décision N3 Senelec requiert un poste livré N2.');
      }
      const nextRejets = action.decision === 'REJETE' ? current.nbRejetsN3 + 1 : current.nbRejetsN3;
      const controle100Pct = current.controle100Pct || nextRejets >= 2;
      return {
        ...current,
        status: action.decision,
        n3CheckedAt: now,
        n3Controller: action.controller,
        n3Comment: action.comment,
        nbRejetsN3: nextRejets,
        controle100Pct,
        selectedForN3: controle100Pct ? true : current.selectedForN3,
        decidedAt: now,
        ouvertLot1: action.decision === 'REJETE' ? false : current.ouvertLot1,
      };
    }
    case 'OPEN_LOT1': {
      const allowed: ReceptionStatus[] = ['ACCEPTE', 'ACCEPTE_AVEC_RESERVES'];
      if (!allowed.includes(current.status)) {
        throw new Error('Ouverture Lot 1 (ANSD) interdite tant que le poste n’est pas accepté N2/N3 par Senelec.');
      }
      return {
        ...current,
        ouvertLot1: true,
        ouvertLot1At: now,
        lot1Note: action.note || current.lot1Note,
      };
    }
    case 'RESET_COLLECTE':
      return { ...current, status: 'EN_COLLECTE', ouvertLot1: false };
  }
}

export function isPosteReadyForExport(
  posteId: string,
  n1Validations: Record<string, { validated: boolean }>,
  receptions?: Record<string, PosteReceptionRecord>
): boolean {
  if (n1Validations[posteId]?.validated) return true;
  const st = receptions?.[posteId]?.status;
  return st === 'VALIDE_N1' || st === 'LIVRE_N2' || st === 'ACCEPTE' || st === 'ACCEPTE_AVEC_RESERVES';
}

export function parseQualityConfigJson(raw: string): QualityConfig {
  const parsed = JSON.parse(raw) as Partial<QualityConfig>;
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.rules)) {
    throw new Error('Configuration qualité JSON invalide : tableau rules manquant.');
  }
  const codes = new Set(parsed.rules.map((r) => r.code));
  for (const c of ['Q01', 'Q02', 'Q03', 'Q04', 'Q05', 'Q06', 'Q07', 'Q08'] as const) {
    if (!codes.has(c)) throw new Error(`Règle obligatoire manquante dans la configuration : ${c}`);
  }
  return {
    ...DEFAULT_QUALITY_CONFIG,
    ...parsed,
    maxGnssM: Number(parsed.maxGnssM ?? DEFAULT_QUALITY_CONFIG.maxGnssM),
    maxRemoteDistanceM: Number(parsed.maxRemoteDistanceM ?? DEFAULT_QUALITY_CONFIG.maxRemoteDistanceM),
    maxDepartLengthM: Number(parsed.maxDepartLengthM ?? DEFAULT_QUALITY_CONFIG.maxDepartLengthM),
    maxPhaseImbalancePct: Number(parsed.maxPhaseImbalancePct ?? DEFAULT_QUALITY_CONFIG.maxPhaseImbalancePct),
    rules: parsed.rules,
  };
}
