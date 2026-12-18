import {
  DEFAULT_QUALITY_CONFIG,
  DEFAULT_RESOURCE_STATS,
  IDENTIFICATION_METHODS,
  OBJECT_TYPE_MAP,
  PROQUELEC_SUPERVISEURS,
} from './constants';
import { buildSenelecPhotoName, generateGlobalId } from './engineering';
import type {
  AnomalyRecord,
  AuditLogEntry,
  DelegationCode,
  FieldPhoto,
  NetworkEntity,
  N1PosteValidation,
  ObjectTypeKey,
  PhaseType,
  PosteReceptionRecord,
  ReserveRecord,
  RiskItem,
  WorkspaceState,
} from './types';

export function createFieldPhotoDataUrl(params: {
  fileName: string;
  title: string;
  subtitle: string;
  delegation: string;
  lat: number;
  lon: number;
  accent?: string;
  dateStr?: string;
}): string {
  const accent = params.accent || '#1d4ed8';
  const esc = (s: string) =>
    String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420" viewBox="0 0 640 420">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0f172a"/><stop offset="100%" stop-color="${accent}"/></linearGradient></defs>
    <rect width="640" height="420" fill="url(#g)"/>
    <rect x="20" y="20" width="600" height="380" rx="14" fill="none" stroke="rgba(255,255,255,0.28)" stroke-width="2"/>
    <rect x="36" y="36" width="160" height="30" rx="6" fill="rgba(255,255,255,0.16)"/>
    <text x="48" y="56" fill="#fff" font-family="sans-serif" font-size="13" font-weight="700">RGCS · ${esc(params.delegation)}</text>
    <text x="36" y="185" fill="#fff" font-family="sans-serif" font-size="26" font-weight="800">${esc(params.title)}</text>
    <text x="36" y="220" fill="#e2e8f0" font-family="sans-serif" font-size="16">${esc(params.subtitle)}</text>
    <rect x="20" y="330" width="600" height="70" fill="rgba(15,23,42,0.82)"/>
    <text x="36" y="358" fill="#fde047" font-family="monospace" font-size="13">WGS84 ${params.lat.toFixed(6)}, ${params.lon.toFixed(6)} · ${esc(params.dateStr || '20261217')}</text>
    <text x="36" y="382" fill="#cbd5e1" font-family="monospace" font-size="11">${esc(params.fileName)}</text>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

// Seed stable déterministe couvrant les 5 délégations, 7 postes et les 12 types d'objets
export function createSeedWorkspace(): WorkspaceState {
  const entities: NetworkEntity[] = [];
  const photos: Record<string, FieldPhoto> = {};
  const baseDate = '2026-12-16T09:15:00.000Z';
  let oid = 1;

  const makePhoto = (
    delegation: DelegationCode,
    idPoste: string,
    idDepart: string | null,
    typeKey: ObjectTypeKey,
    idObjet: string,
    title: string,
    subtitle: string,
    lat: number,
    lon: number,
    accent?: string,
    author = 'agent.terrain'
  ): string => {
    const def = OBJECT_TYPE_MAP[typeKey];
    const fileName = buildSenelecPhotoName({ delegation, idPoste, idDepart, objetTag: def.tag, idObjet, dateIso: baseDate });
    const pid = `PH-${idObjet}`;
    const dataUrl = createFieldPhotoDataUrl({ fileName, title, subtitle, delegation, lat, lon, accent: accent || def.color, dateStr: '20261216' });
    photos[pid] = {
      id: pid,
      fileName,
      capturedAt: baseDate,
      capturedBy: author,
      mimeType: 'image/svg+xml',
      sizeBytes: dataUrl.length,
      dataUrl,
      lat,
      lon,
    };
    return pid;
  };

  interface SeedMeter {
    id: string;
    serial: string;
    phase: PhaseType;
    type?: string;
    tension?: 'BT' | 'HTA';
    gps?: number;
    skipPhoto?: boolean;
    toConfirm?: boolean;
    reviewed?: boolean;
    obs?: string;
    dLat?: number;
    dLon?: number;
  }
  interface SeedSupport {
    id: string;
    lat: number;
    lon: number;
    typologie?: string;
    terre?: string;
    gps?: number;
    skipPhoto?: boolean;
    reviewed?: boolean;
    withCoffret?: boolean;
    withEp?: boolean;
    epCat?: string;
    meters?: SeedMeter[];
  }
  interface SeedDepart {
    id: string;
    label: string;
    quartier: string;
    methode: string;
    etiquette: string;
    statut: string;
    modePose: 'aérien' | 'souterrain';
    section: string;
    sourceGeometrie?: 'relevé' | 'plan as-built' | 'détection' | 'estimé';
    color: string;
    longueurAjusteeM?: number;
    skipPhoto?: boolean;
    reviewed?: boolean;
    supports: SeedSupport[];
  }

  const addPosteChain = (cfg: {
    delegation: DelegationCode;
    posteId: string;
    posteLabel: string;
    agence: string;
    sd: string;
    lat: number;
    lon: number;
    typePoste: string;
    puissanceKva: number;
    typeTableau: string;
    author: string;
    reviewed?: boolean;
    sourceIsolee?: { id: string; label: string; techno: string; kw: number };
    departs: SeedDepart[];
  }) => {
    const rev = cfg.reviewed ? 'VALIDE' : 'NON_REVU';
    const pPhoto = makePhoto(cfg.delegation, cfg.posteId, null, 'POSTE_HTA_BT', cfg.posteId, cfg.posteLabel, `${cfg.typePoste} · ${cfg.puissanceKva} kVA`, cfg.lat, cfg.lon, '#0f172a', cfg.author);
    entities.push({
      id: cfg.posteId, globalId: generateGlobalId(), objectId: oid++, code: cfg.posteId, type: 'POSTE_HTA_BT',
      label: cfg.posteLabel, delegation: cfg.delegation, sd: cfg.sd, parentId: null, attachmentStatus: 'CONFIRME',
      lat: cfg.lat, lon: cfg.lon, precisionGps: 1.8,
      gnssMeta: { precisionM: 1.8, hdop: 0.8, satellites: 16, source: 'NMEA_INTERNE', offsetFromGpsM: 2.1, dualBandL1L5: true },
      photoId: pPhoto, createdAt: baseDate, createdBy: cfg.author, updatedAt: baseDate, updatedBy: cfg.author,
      reviewStatus: rev, version: 1,
      attrs: { agence: cfg.agence, sd: cfg.sd, typePoste: cfg.typePoste, puissanceKva: cfg.puissanceKva, etatConstate: 'Bon', statut: 'Qualifié Poste' },
    });

    const trfId = cfg.posteId.replace('PST', 'TRF');
    const tPhoto = makePhoto(cfg.delegation, cfg.posteId, null, 'TRANSFORMATEUR', trfId, `Transfo ${cfg.puissanceKva} kVA`, `${cfg.posteId} · 30/0,4 kV`, cfg.lat + 0.00006, cfg.lon + 0.00006, '#4338ca', cfg.author);
    entities.push({
      id: trfId, globalId: generateGlobalId(), objectId: oid++, code: trfId, type: 'TRANSFORMATEUR',
      label: `Transfo ${cfg.puissanceKva} kVA (${cfg.posteId})`, delegation: cfg.delegation, sd: cfg.sd, parentId: cfg.posteId, attachmentStatus: 'CONFIRME',
      lat: cfg.lat + 0.00006, lon: cfg.lon + 0.00006, precisionGps: 1.9,
      photoId: tPhoto, createdAt: baseDate, createdBy: cfg.author, updatedAt: baseDate, updatedBy: cfg.author,
      reviewStatus: rev, version: 1,
      attrs: { puissanceKva: cfg.puissanceKva, tensionPrimaire: '30 kV', numeroSerie: `SN-TRF-${cfg.posteId.slice(-3)}41`, etatConstate: 'Bon' },
    });

    const tbtId = cfg.posteId.replace('PST', 'TBT');
    const bPhoto = makePhoto(cfg.delegation, cfg.posteId, null, 'TABLEAU_BT', tbtId, `Tableau ${cfg.typeTableau}`, `${cfg.posteId} · ${cfg.departs.length} départ(s)`, cfg.lat - 0.00005, cfg.lon + 0.00006, '#0369a1', cfg.author);
    entities.push({
      id: tbtId, globalId: generateGlobalId(), objectId: oid++, code: tbtId, type: 'TABLEAU_BT',
      label: `Tableau BT ${cfg.typeTableau}`, delegation: cfg.delegation, sd: cfg.sd, parentId: trfId, attachmentStatus: 'CONFIRME',
      lat: cfg.lat - 0.00005, lon: cfg.lon + 0.00006, precisionGps: 2.0,
      photoId: bPhoto, createdAt: baseDate, createdBy: cfg.author, updatedAt: baseDate, updatedBy: cfg.author,
      reviewStatus: rev, version: 1,
      attrs: { typeTableau: cfg.typeTableau, nbDeparts: cfg.departs.length, etatConstate: 'Bon' },
    });

    if (cfg.sourceIsolee) {
      const si = cfg.sourceIsolee;
      const sPhoto = makePhoto(cfg.delegation, cfg.posteId, null, 'SOURCE_ISOLEE', si.id, si.label, `${si.techno} · ${si.kw} kW`, cfg.lat - 0.00018, cfg.lon - 0.00015, '#be185d', cfg.author);
      entities.push({
        id: si.id, globalId: generateGlobalId(), objectId: oid++, code: si.id, type: 'SOURCE_ISOLEE',
        label: si.label, delegation: cfg.delegation, sd: cfg.sd, parentId: cfg.posteId, attachmentStatus: 'CONFIRME',
        lat: cfg.lat - 0.00018, lon: cfg.lon - 0.00015, precisionGps: 2.3,
        photoId: sPhoto, createdAt: baseDate, createdBy: cfg.author, updatedAt: baseDate, updatedBy: cfg.author,
        reviewStatus: rev, version: 1,
        attrs: { technologie: si.techno, puissanceKw: si.kw, etatConstate: 'Bon' },
      });
    }

    for (const dep of cfg.departs) {
      const dRev = dep.reviewed ?? cfg.reviewed ? 'VALIDE' : 'NON_REVU';
      const dPhoto = dep.skipPhoto ? null : makePhoto(cfg.delegation, cfg.posteId, dep.id, 'DEPART_BT', dep.id, dep.label, dep.etiquette || 'Sans étiquette', cfg.lat, cfg.lon, dep.color, cfg.author);
      entities.push({
        id: dep.id, globalId: generateGlobalId(), objectId: oid++, code: dep.id, type: 'DEPART_BT',
        label: dep.label, delegation: cfg.delegation, sd: cfg.sd, parentId: tbtId, attachmentStatus: 'CONFIRME',
        lat: cfg.lat, lon: cfg.lon, precisionGps: 2.0,
        photoId: dPhoto, createdAt: baseDate, createdBy: cfg.author, updatedAt: baseDate, updatedBy: cfg.author,
        reviewStatus: dRev, version: 1,
        attrs: {
          quartier: dep.quartier, methodeIdentification: dep.methode, numeroEtiquette: dep.etiquette,
          statut: dep.statut, modePose: dep.modePose, sourceGeometrie: dep.sourceGeometrie || 'relevé',
          color: dep.color, longueurAjusteeM: dep.longueurAjusteeM || 0, etatConstate: 'Bon',
        },
      });

      const pts: [number, number][] = [[cfg.lat, cfg.lon], ...dep.supports.map((s) => [s.lat, s.lon] as [number, number])];
      let prevTrc: string | null = null;
      dep.supports.forEach((s, idx) => {
        const seg: [number, number][] = [pts[idx], pts[idx + 1]];
        const trcId = `TRC-${dep.id.replace('DEP-', '')}-${String(idx + 1).padStart(2, '0')}`;
        entities.push({
          id: trcId, globalId: generateGlobalId(), objectId: oid++, code: trcId, type: 'TRONCON_BT',
          label: `Tronçon ${idx + 1} (${dep.label})`, delegation: cfg.delegation, sd: cfg.sd,
          parentId: prevTrc || dep.id, attachmentStatus: 'CONFIRME',
          lat: (seg[0][0] + seg[1][0]) / 2, lon: (seg[0][1] + seg[1][1]) / 2, coords: seg,
          precisionGps: 2.2, photoId: null, createdAt: baseDate, createdBy: cfg.author, updatedAt: baseDate, updatedBy: cfg.author,
          reviewStatus: dRev, version: 1,
          attrs: { modePose: dep.modePose, section: dep.section, sourceGeometrie: dep.sourceGeometrie || 'relevé', etatConstate: 'Bon' },
        });
        prevTrc = trcId;

        const supRev = s.reviewed ?? dep.reviewed ?? cfg.reviewed ? 'VALIDE' : 'NON_REVU';
        const sPhoto = s.skipPhoto ? null : makePhoto(cfg.delegation, cfg.posteId, dep.id, 'SUPPORT_NICHE', s.id, s.typologie || 'Poteau BA', `${s.id} · Terre: ${s.terre || 'Oui'}`, s.lat, s.lon, dep.color, cfg.author);
        entities.push({
          id: s.id, globalId: generateGlobalId(), objectId: oid++, code: s.id, type: 'SUPPORT_NICHE',
          label: `${s.typologie || 'Support'} ${s.id}`, delegation: cfg.delegation, sd: cfg.sd,
          parentId: trcId, attachmentStatus: 'CONFIRME',
          lat: s.lat, lon: s.lon, precisionGps: s.gps ?? 2.1,
          photoId: sPhoto, createdAt: baseDate, createdBy: cfg.author, updatedAt: baseDate, updatedBy: cfg.author,
          reviewStatus: supRev, version: 1,
          attrs: { typologie: s.typologie || 'Poteau Béton Armé BA', miseALaTerre: s.terre || 'Oui', etatConstate: 'Bon' },
        });

        let attachParentId = s.id;
        if (s.withCoffret) {
          const cofId = s.id.replace('SUP', 'COF');
          const cPhoto = makePhoto(cfg.delegation, cfg.posteId, dep.id, 'COFFRET', cofId, `Coffret ${cofId}`, 'Distribution', s.lat + 0.00004, s.lon - 0.00004, '#b45309', cfg.author);
          entities.push({
            id: cofId, globalId: generateGlobalId(), objectId: oid++, code: cofId, type: 'COFFRET',
            label: `Coffret ${cofId}`, delegation: cfg.delegation, sd: cfg.sd, parentId: s.id, attachmentStatus: 'CONFIRME',
            lat: s.lat + 0.00004, lon: s.lon - 0.00004, precisionGps: 2.0, photoId: cPhoto,
            createdAt: baseDate, createdBy: cfg.author, updatedAt: baseDate, updatedBy: cfg.author,
            reviewStatus: supRev, version: 1,
            attrs: { typeCoffret: 'Distribution', modePose: dep.modePose, etatConstate: 'Bon' },
          });
          attachParentId = cofId;
        }

        if (s.withEp) {
          const epId = s.id.replace('SUP', 'EPB');
          const ePhoto = makePhoto(cfg.delegation, cfg.posteId, dep.id, 'ECLAIRAGE_PUBLIC', epId, s.epCat || 'Point lumineux', 'LED 120 W', s.lat - 0.00006, s.lon + 0.00006, '#ca8a04', cfg.author);
          entities.push({
            id: epId, globalId: generateGlobalId(), objectId: oid++, code: epId, type: 'ECLAIRAGE_PUBLIC',
            label: `${s.epCat || 'Foyer EP'} ${epId}`, delegation: cfg.delegation, sd: cfg.sd, parentId: s.id, attachmentStatus: 'CONFIRME',
            lat: s.lat - 0.00006, lon: s.lon + 0.00006, precisionGps: 2.2, photoId: ePhoto,
            createdAt: baseDate, createdBy: cfg.author, updatedAt: baseDate, updatedBy: cfg.author,
            reviewStatus: supRev, version: 1,
            attrs: { categorieEp: s.epCat || 'Point lumineux', technologie: 'LED', puissanceKw: 0.12, etatConstate: 'Bon' },
          });
        }

        (s.meters || []).forEach((m, mi) => {
          const mLat = s.lat + (m.dLat ?? (mi % 2 === 0 ? 0.00014 : -0.00014));
          const mLon = s.lon + (m.dLon ?? (0.00012 * (Math.floor(mi / 2) + 1)));
          const brcId = m.id.replace('CPT', 'BRC');
          const pdlId = m.id.replace('CPT', 'PDL');
          const mRev = m.reviewed ?? supRev === 'VALIDE' ? 'VALIDE' : 'NON_REVU';
          entities.push({
            id: brcId, globalId: generateGlobalId(), objectId: oid++, code: brcId, type: 'BRANCHEMENT',
            label: `Branchement ${brcId}`, delegation: cfg.delegation, sd: cfg.sd, parentId: attachParentId, attachmentStatus: m.toConfirm ? 'A_CONFIRMER' : 'CONFIRME',
            lat: (s.lat + mLat) / 2, lon: (s.lon + mLon) / 2, coords: [[s.lat, s.lon], [mLat, mLon]],
            precisionGps: 2.1, photoId: null, createdAt: baseDate, createdBy: cfg.author, updatedAt: baseDate, updatedBy: cfg.author,
            reviewStatus: mRev, version: 1,
            attrs: { section: m.phase === 'Triphasé' ? '4x16' : '2x16', modePose: 'aérien', etatConstate: 'Bon' },
          });
          entities.push({
            id: pdlId, globalId: generateGlobalId(), objectId: oid++, code: pdlId, type: 'PDL',
            label: `PDL ${pdlId}`, delegation: cfg.delegation, sd: cfg.sd, parentId: brcId, attachmentStatus: m.toConfirm ? 'A_CONFIRMER' : 'CONFIRME',
            lat: mLat, lon: mLon, precisionGps: 2.1, photoId: null, createdAt: baseDate, createdBy: cfg.author, updatedAt: baseDate, updatedBy: cfg.author,
            reviewStatus: mRev, version: 1,
            attrs: { usage: m.phase === 'Triphasé' ? 'Commercial' : 'Domestique', quartier: dep.quartier, etatConstate: 'Bon' },
          });
          const mPhoto = m.skipPhoto ? null : makePhoto(cfg.delegation, cfg.posteId, dep.id, 'COMPTEUR', m.id, `Compteur ${m.serial}`, `${m.phase} · ${m.tension || 'BT'}`, mLat, mLon, '#059669', cfg.author);
          entities.push({
            id: m.id, globalId: generateGlobalId(), objectId: oid++, code: m.id, type: 'COMPTEUR',
            label: `Compteur ${m.serial || 'SANS N°'}`, delegation: cfg.delegation, sd: cfg.sd, parentId: pdlId,
            attachmentStatus: m.toConfirm ? 'A_CONFIRMER' : 'CONFIRME',
            lat: mLat, lon: mLon, precisionGps: m.gps ?? 2.0,
            gnssMeta: { precisionM: m.gps ?? 2.0, hdop: 0.9, satellites: 14, source: 'NMEA_INTERNE', offsetFromGpsM: 3.4, dualBandL1L5: true },
            photoId: mPhoto, createdAt: baseDate, createdBy: cfg.author, updatedAt: baseDate, updatedBy: cfg.author,
            reviewStatus: mRev, version: 1,
            attrs: {
              numeroSerie: m.serial, niveauTension: m.tension || 'BT',
              typeCompteur: m.type || 'Woyofal (Prépaiement)', phase: m.phase,
              etatConstate: 'Bon', observation: m.obs || '',
            },
          });
        });
      });
    }
  };

  // 1. Dakar — Médina (contient des cas de test N1 + Q08 > 700 m + déséquilibre 100%)
  addPosteChain({
    delegation: 'Dakar', posteId: 'PST-DKR-001', posteLabel: 'Poste Médina Rue 11', agence: 'Agence Dakar Centre', sd: 'SD Dakar Centre',
    lat: 14.6835, lon: -17.4512, typePoste: 'Cabine maçonnée', puissanceKva: 400, typeTableau: 'TUR', author: 'agent.dakar',
    departs: [
      {
        id: 'DEP-DKR-001-D1', label: 'Départ D1 — Rue 11 Nord', quartier: 'Médina', methode: IDENTIFICATION_METHODS[0],
        etiquette: 'ETQ-DKR-001-D1', statut: 'Relevé terminé', modePose: 'aérien', section: '3x70+54.6+16', color: '#2563eb', reviewed: true,
        supports: [
          {
            id: 'SUP-DKR-101', lat: 14.6844, lon: -17.4512, withEp: true, epCat: 'Armoire EP',
            meters: [
              { id: 'CPT-DKR-101', serial: '04128951001', phase: 'L1' },
              { id: 'CPT-DKR-102', serial: '04128951002', phase: 'L2' },
              { id: 'CPT-DKR-103', serial: '04128951003', phase: 'L3' },
            ],
          },
          {
            id: 'SUP-DKR-102', lat: 14.6852, lon: -17.4508, withCoffret: true,
            meters: [
              { id: 'CPT-DKR-104', serial: '04128951004', phase: 'Triphasé', type: 'Classique (Postpaiement)' },
              { id: 'CPT-DKR-105', serial: '04128951005', phase: 'L1', toConfirm: true, obs: 'Rattachement mur mitoyen à confirmer.' },
            ],
          },
        ],
      },
      {
        id: 'DEP-DKR-001-D2', label: 'Départ D2 — Gueule Tapée', quartier: 'Gueule Tapée', methode: IDENTIFICATION_METHODS[0],
        etiquette: 'ETQ-DKR-001-D2', statut: 'En cours relevé', modePose: 'souterrain', section: '4x150', sourceGeometrie: 'plan as-built',
        color: '#d97706', longueurAjusteeM: 680,
        supports: [
          {
            id: 'SUP-DKR-201', lat: 14.6842, lon: -17.4498, typologie: 'Regard BT',
            meters: [
              { id: 'CPT-DKR-201', serial: '04128952001', phase: 'L1' },
              { id: 'CPT-DKR-202', serial: '04128952002', phase: 'L1', skipPhoto: true },
            ],
          },
          {
            id: 'SUP-DKR-202', lat: 14.6850, lon: -17.4486, typologie: 'Boîte de jonction',
            meters: [
              { id: 'CPT-DKR-203', serial: '04128952001', phase: 'L1' }, // Doublon volontaire Q02
              { id: 'CPT-DKR-204', serial: '04128952004', phase: 'L1', gps: 7.4 }, // GNSS > 5 m Q04
            ],
          },
        ],
      },
    ],
  });

  // 2. Dakar — Yoff (En loge, à qualifier)
  addPosteChain({
    delegation: 'Dakar', posteId: 'PST-DKR-002', posteLabel: 'Poste Yoff Tonghor', agence: 'Agence Dakar Nord', sd: 'SD Dakar Nord',
    lat: 14.7495, lon: -17.4860, typePoste: 'En loge', puissanceKva: 250, typeTableau: 'TIPI', author: 'agent.poste.dkr',
    departs: [
      {
        id: 'DEP-DKR-002-D1', label: 'Départ D1 — Yoff Village', quartier: 'Yoff', methode: '', etiquette: '',
        statut: 'À qualifier', modePose: 'aérien', section: '3x50+54.6+16', color: '#059669', supports: [],
      },
    ],
  });

  // 3. Guédiawaye (Dakar) — Compteur HTA + BT
  addPosteChain({
    delegation: 'Dakar', posteId: 'PST-GDW-001', posteLabel: 'Poste Wakhinane Nimzatt', agence: 'Agence Guédiawaye', sd: 'SD Guédiawaye',
    lat: 14.7735, lon: -17.3910, typePoste: 'Sur socle', puissanceKva: 630, typeTableau: 'T4800', author: 'agent.dakar', reviewed: true,
    departs: [
      {
        id: 'DEP-GDW-001-D1', label: 'Départ D1 — Marché Wakhinane', quartier: 'Wakhinane', methode: IDENTIFICATION_METHODS[1],
        etiquette: 'ETQ-GDW-001-D1', statut: 'Relevé terminé', modePose: 'aérien', section: '3x70+54.6+16', color: '#7c3aed',
        supports: [
          {
            id: 'SUP-GDW-101', lat: 14.7745, lon: -17.3905,
            meters: [
              { id: 'CPT-GDW-101', serial: '07199201001', phase: 'Triphasé', tension: 'HTA', type: 'Communicant / Smart' },
              { id: 'CPT-GDW-102', serial: '07199201002', phase: 'L2' },
            ],
          },
        ],
      },
    ],
  });

  // 4. DRCO — Thiès Randoulène (prêt N1)
  addPosteChain({
    delegation: 'DRCO', posteId: 'PST-DRCO-001', posteLabel: 'Poste Randoulène Sud', agence: 'Agence Thiès', sd: 'SD Thiès',
    lat: 14.7910, lon: -16.9335, typePoste: 'Cabine maçonnée', puissanceKva: 250, typeTableau: 'TUR', author: 'agent.drco', reviewed: true,
    departs: [
      {
        id: 'DEP-DRCO-001-D1', label: 'Départ D1 — Randoulène', quartier: 'Randoulène', methode: IDENTIFICATION_METHODS[0],
        etiquette: 'ETQ-DRCO-001-D1', statut: 'Relevé terminé', modePose: 'aérien', section: '3x50+54.6+16', color: '#0891b2',
        supports: [
          {
            id: 'SUP-DRCO-101', lat: 14.7920, lon: -16.9330, withEp: true,
            meters: [
              { id: 'CPT-DRCO-101', serial: '14233100101', phase: 'L1' },
              { id: 'CPT-DRCO-102', serial: '14233100102', phase: 'L2' },
              { id: 'CPT-DRCO-103', serial: '14233100103', phase: 'L3' },
            ],
          },
        ],
      },
    ],
  });

  // 5. DRCE — Kaolack Kasnack (Accepté N3 + Ouvert Lot 1 ANSD)
  addPosteChain({
    delegation: 'DRCE', posteId: 'PST-DRCE-001', posteLabel: 'Poste Kasnack Central', agence: 'Agence Kaolack', sd: 'SD Kaolack',
    lat: 14.1525, lon: -16.0695, typePoste: 'Aérien H61', puissanceKva: 160, typeTableau: 'TIPI', author: 'agent.drce', reviewed: true,
    departs: [
      {
        id: 'DEP-DRCE-001-D1', label: 'Départ D1 — Kasnack Est', quartier: 'Kasnack', methode: IDENTIFICATION_METHODS[0],
        etiquette: 'ETQ-DRCE-001-D1', statut: 'Validé N1', modePose: 'aérien', section: '3x50+54.6+16', color: '#059669',
        supports: [
          {
            id: 'SUP-DRCE-101', lat: 14.1534, lon: -16.0690,
            meters: [
              { id: 'CPT-DRCE-101', serial: '24155100101', phase: 'L1' },
              { id: 'CPT-DRCE-102', serial: '24155100102', phase: 'L3' },
            ],
          },
        ],
      },
    ],
  });

  // 6. DRN — Saint-Louis Sor (Livré N2, sélectionné N3)
  addPosteChain({
    delegation: 'DRN', posteId: 'PST-DRN-001', posteLabel: 'Poste Sor Daro', agence: 'Agence Saint-Louis', sd: 'SD Saint-Louis',
    lat: 16.0175, lon: -16.4865, typePoste: 'Sur socle', puissanceKva: 250, typeTableau: 'TUR', author: 'agent.drn', reviewed: true,
    departs: [
      {
        id: 'DEP-DRN-001-D1', label: 'Départ D1 — Sor Nord', quartier: 'Sor', methode: IDENTIFICATION_METHODS[3],
        etiquette: 'ETQ-DRN-001-D1', statut: 'Validé N1', modePose: 'souterrain', section: '4x95', sourceGeometrie: 'plan as-built', color: '#2563eb',
        supports: [
          {
            id: 'SUP-DRN-101', lat: 16.0184, lon: -16.4860, typologie: 'Niche maçonnée',
            meters: [{ id: 'CPT-DRN-101', serial: '37144100101', phase: 'L2' }],
          },
        ],
      },
    ],
  });

  // 7. DRS — Ziguinchor Boucotte (Source isolée PV + 1 rejet N3 pour tester la règle du 2e rejet)
  addPosteChain({
    delegation: 'DRS', posteId: 'PST-DRS-001', posteLabel: 'Poste Boucotte Sud', agence: 'Agence Ziguinchor', sd: 'SD Ziguinchor',
    lat: 12.5650, lon: -16.2710, typePoste: 'Aérien H61', puissanceKva: 100, typeTableau: 'TIPI', author: 'agent.drs', reviewed: true,
    sourceIsolee: { id: 'SRC-DRS-001', label: 'Centrale hybride îles Karone', techno: 'Hybride PV + groupe', kw: 120 },
    departs: [
      {
        id: 'DEP-DRS-001-D1', label: 'Départ D1 — Boucotte', quartier: 'Boucotte', methode: IDENTIFICATION_METHODS[0],
        etiquette: 'ETQ-DRS-001-D1', statut: 'Relevé terminé', modePose: 'aérien', section: '3x35+54.6', color: '#db2777',
        supports: [
          {
            id: 'SUP-DRS-101', lat: 12.5660, lon: -16.2705,
            meters: [{ id: 'CPT-DRS-101', serial: '04388100101', phase: 'L1', gps: 2.6 }],
          },
        ],
      },
    ],
  });

  const anomalies: AnomalyRecord[] = [
    {
      id: 'ANO-001', entityId: 'SUP-DKR-201', entityCode: 'SUP-DKR-201', delegation: 'Dakar',
      circuit: 'SECURITE', motif: 'Coffret ouvert / dangereux',
      observation: 'Regard fissuré et capot non verrouillé — constat visuel strict sans manipulation.',
      photoId: null, createdAt: '2026-12-16T11:20:00.000Z', createdBy: 'agent.dakar',
      statut: 'Transmise', escalationLevel: 4, pointFocalNotifie: true,
    },
    {
      id: 'ANO-002', entityId: 'CPT-DKR-202', entityCode: 'CPT-DKR-202', delegation: 'Dakar',
      circuit: 'COMMERCIAL', motif: 'Compteur sans scellé',
      observation: 'Scellé capot absent, signalé au contrôleur commercial Senelec.',
      photoId: null, createdAt: '2026-12-16T12:10:00.000Z', createdBy: 'agent.dakar',
      statut: 'Signalée', escalationLevel: 2,
    },
    {
      id: 'ANO-003', entityId: 'DEP-DKR-001-D2', entityCode: 'DEP-DKR-001-D2', delegation: 'Dakar',
      circuit: 'RESEAU', motif: 'Chute de tension (> 700 m)',
      observation: 'Départ souterrain long avec déséquilibre de phase observé.',
      photoId: null, createdAt: '2026-12-16T14:05:00.000Z', createdBy: 'agent.dakar',
      statut: 'Signalée', escalationLevel: 3,
    },
  ];

  const reserves: ReserveRecord[] = [
    {
      id: 'RES-2026-01', delegation: 'Dakar', posteId: 'PST-DKR-001', lot: 'PST-DKR-001',
      niveau: 'N2 (Senelec)', motif: 'Doublon n° compteur 04128952001 à lever avant réception.',
      joursOuvresEcoules: 6, slaJoursOuvres: 10, statut: 'Ouverte', responsable: PROQUELEC_SUPERVISEURS[0],
    },
    {
      id: 'RES-2026-02', delegation: 'DRS', posteId: 'PST-DRS-001', lot: 'PST-DRS-001',
      niveau: 'N3 (DSI SIG)', motif: 'Reprise photo plaque signalétique suite au 1er rejet N3.',
      joursOuvresEcoules: 11, slaJoursOuvres: 10, statut: 'Ouverte', responsable: PROQUELEC_SUPERVISEURS[9],
    },
    {
      id: 'RES-2026-03', delegation: 'DRCE', posteId: 'PST-DRCE-001', lot: 'PST-DRCE-001',
      niveau: 'N3 (DSI SIG)', motif: 'Vérification nommage photos H2MC.',
      joursOuvresEcoules: 3, slaJoursOuvres: 10, statut: 'Levée', responsable: PROQUELEC_SUPERVISEURS[6],
    },
  ];

  const n1Validations: Record<string, N1PosteValidation> = {
    'PST-DRCE-001': {
      posteId: 'PST-DRCE-001', delegation: 'DRCE', validated: true,
      validatedAt: '2026-12-15T16:00:00.000Z', supervisor: PROQUELEC_SUPERVISEURS[6],
      comment: 'Poste conforme Q01–Q08. Transmis en N2/N3.', blockingCount: 0,
    },
    'PST-DRN-001': {
      posteId: 'PST-DRN-001', delegation: 'DRN', validated: true,
      validatedAt: '2026-12-16T10:30:00.000Z', supervisor: PROQUELEC_SUPERVISEURS[8],
      comment: 'Poste Sor validé N1.', blockingCount: 0,
    },
  };

  const receptions: Record<string, PosteReceptionRecord> = {
    'PST-DKR-001': { posteId: 'PST-DKR-001', delegation: 'Dakar', sd: 'SD Dakar Centre', status: 'EN_COLLECTE', phase: 'PILOTE', selectedForN3: false, nbRejetsN3: 0, controle100Pct: false, ouvertLot1: false, lot1Divergences: 0 },
    'PST-DKR-002': { posteId: 'PST-DKR-002', delegation: 'Dakar', sd: 'SD Dakar Nord', status: 'EN_COLLECTE', phase: 'PILOTE', selectedForN3: false, nbRejetsN3: 0, controle100Pct: false, ouvertLot1: false, lot1Divergences: 0 },
    'PST-GDW-001': { posteId: 'PST-GDW-001', delegation: 'Dakar', sd: 'SD Guédiawaye', status: 'EN_COLLECTE', phase: 'PILOTE', selectedForN3: false, nbRejetsN3: 0, controle100Pct: false, ouvertLot1: false, lot1Divergences: 0 },
    'PST-DRCO-001': { posteId: 'PST-DRCO-001', delegation: 'DRCO', sd: 'SD Thiès', status: 'EN_COLLECTE', phase: 'PILOTE', selectedForN3: false, nbRejetsN3: 0, controle100Pct: false, ouvertLot1: false, lot1Divergences: 0 },
    'PST-DRCE-001': {
      posteId: 'PST-DRCE-001', delegation: 'DRCE', sd: 'SD Kaolack', status: 'ACCEPTE', phase: 'PILOTE',
      selectedForN3: true, n2Passed: true, n2CheckedAt: '2026-12-15T17:00:00.000Z', n2Summary: '100 % conforme',
      n3CheckedAt: '2026-12-16T09:00:00.000Z', n3Controller: 'controleur.senelec', n3Comment: 'Réception prononcée sans réserve.',
      nbRejetsN3: 0, controle100Pct: false, deliveredAt: '2026-12-15T16:15:00.000Z', decidedAt: '2026-12-16T09:00:00.000Z',
      ouvertLot1: true, ouvertLot1At: '2026-12-16T09:30:00.000Z', lot1Divergences: 0, lot1Note: 'Ouvert à l’ANSD (Lot 1).',
    },
    'PST-DRN-001': {
      posteId: 'PST-DRN-001', delegation: 'DRN', sd: 'SD Saint-Louis', status: 'LIVRE_N2', phase: 'PILOTE',
      selectedForN3: true, n2Passed: true, n2CheckedAt: '2026-12-16T11:00:00.000Z', n2Summary: 'Contrôle auto OK — tiré au sort N3 (10 %)',
      nbRejetsN3: 0, controle100Pct: false, deliveredAt: '2026-12-16T10:45:00.000Z', ouvertLot1: false, lot1Divergences: 1,
      lot1Note: '1 écart mineur de libellé d’îlot en attente tripartite.',
    },
    'PST-DRS-001': {
      posteId: 'PST-DRS-001', delegation: 'DRS', sd: 'SD Ziguinchor', status: 'LIVRE_N2', phase: 'PILOTE',
      selectedForN3: true, n2Passed: true, n2CheckedAt: '2026-12-16T12:00:00.000Z', n2Summary: 'Relivraison après 1er rejet N3',
      nbRejetsN3: 1, controle100Pct: false, deliveredAt: '2026-12-16T11:50:00.000Z', ouvertLot1: false, lot1Divergences: 0,
    },
  };

  const risks: RiskItem[] = [
    { id: 'RSK-01', code: 'R-04', categorie: 'Logistique', titre: 'Accès pistes zone Sud pendant l’hivernage', delegation: 'DRS', criticite: 'Élevée', mesure: 'Démarrage prioritaire DRS avant M7 et affectation 4x4.', statut: 'Surveillé', updatedAt: baseDate },
    { id: 'RSK-02', code: 'R-12', categorie: 'Terrain', titre: 'Desserte des zones insulaires (Saloum / Casamance / Gorée)', delegation: 'National', criticite: 'Moyenne', mesure: 'Planification dédiée avec vedette (5 jours) et packs tuiles hors-ligne.', statut: 'Ouvert', updatedAt: baseDate },
    { id: 'RSK-03', code: 'R-19', categorie: 'Sécurité', titre: 'Tentative de manipulation directe d’un ouvrage sous tension', delegation: 'National', criticite: 'Critique', mesure: 'Interdiction formelle ; appel systématique du point focal réseau Senelec.', statut: 'Maîtrisé', updatedAt: baseDate },
    { id: 'RSK-04', code: 'R-27', categorie: 'SIG / SI', titre: 'Saturation de stockage local / coupure 4G prolongée', delegation: 'National', criticite: 'Élevée', mesure: 'Stockage IndexedDB normalisé (Blob compressé), purge post-synchro et MBTiles.', statut: 'Maîtrisé', updatedAt: baseDate },
    { id: 'RSK-05', code: 'R-34', categorie: 'Interface Lot 1', titre: 'Décalage d’ouverture de zones validées vers l’ANSD', delegation: 'DRN', criticite: 'Moyenne', mesure: 'Suivi glissant par poste et réunion tripartite mensuelle.', statut: 'Ouvert', updatedAt: baseDate },
  ];

  const auditLogs: AuditLogEntry[] = [
    { id: 'AUD-1', timestamp: '2026-12-16T08:00:00.000Z', actor: 'admin.sig', role: 'ADMIN_SIG', action: 'INIT_SEED', targetType: 'SYSTEM', targetId: 'WORKSPACE', summary: 'Initialisation référentiel démonstration (7 postes, 5 délégations).' },
    { id: 'AUD-2', timestamp: '2026-12-16T09:00:00.000Z', actor: 'controleur.senelec', role: 'CONTROLEUR_SENELEC', action: 'N3_ACCEPTE', targetType: 'POSTE_HTA_BT', targetId: 'PST-DRCE-001', summary: 'Réception N3 acceptée sans réserve (Kasnack).' },
    { id: 'AUD-3', timestamp: '2026-12-16T09:30:00.000Z', actor: 'controleur.senelec', role: 'CONTROLEUR_SENELEC', action: 'OPEN_LOT1', targetType: 'POSTE_HTA_BT', targetId: 'PST-DRCE-001', summary: 'Ouverture du poste au Lot 1 (ANSD).' },
  ];

  return {
    entities,
    photos,
    anomalies,
    reserves,
    syncQueue: [],
    lastSyncAt: '2026-12-16T14:30:00.000Z',
    hse: {
      validated: false,
      validatedAt: null,
      equipeCode: 'EQ-DEP-DKR-014',
      monteurNom: 'Modou Dieng',
      habilitation: 'B1V / BR',
      agentNom: 'Aïssatou Kane',
      controleurSenelec: '',
      badgeRgcs: 'RGCS-DKR-014',
      lettreIntroduction: true,
      attestationAssurance: true,
      checked: {},
    },
    n1Validations,
    receptions,
    risks,
    auditLogs,
    arcgisLogs: [
      { id: 'LOG-1', timestamp: '2026-12-16T08:00:00.000Z', direction: 'Senelec → App', status: 'Succès', detail: 'Chargement référentiel initial (7 postes HTA/BT démo).' },
      { id: 'LOG-2', timestamp: '2026-12-16T09:30:00.000Z', direction: 'App → Senelec', status: 'Succès', detail: 'PST-DRCE-001 accepté N3 et ouvert au Lot 1 (ANSD).' },
    ],
    qualityConfig: DEFAULT_QUALITY_CONFIG,
    projectPhase: 'PILOTE',
    activeLockedPosteId: 'PST-DKR-001',
    enforceOnePosteAtATime: true,
    offlinePacks: [],
    resourceStats: DEFAULT_RESOURCE_STATS,
    hseLogs: [],
    assignments: [
      {
        id: 'WF-DKR-001',
        title: 'Finaliser reprises N1 — Poste Médina Rue 11',
        posteId: 'PST-DKR-001',
        delegation: 'Dakar',
        sd: 'SD Dakar Centre',
        assignedTo: 'agent.dakar',
        equipeCode: 'EQ-DEP-DKR-014',
        priority: 'HAUTE',
        status: 'ASSIGNE',
        dueDate: '2026-12-20',
        notes: 'Confirmer les rattachements A_CONFIRMER et compléter la photo compteur.',
        lat: 14.6835,
        lon: -17.4512,
        createdAt: baseDate,
        createdBy: 'sup.n1',
        updatedAt: baseDate,
        updatedBy: 'sup.n1',
      },
      {
        id: 'WF-DKR-002',
        title: 'Relevé complémentaire — Poste En loge',
        posteId: 'PST-DKR-002',
        delegation: 'Dakar',
        sd: 'SD Dakar Centre',
        assignedTo: 'agent.poste.dkr',
        equipeCode: 'EQ-PST-DKR-002',
        priority: 'NORMALE',
        status: 'A_ASSIGNER',
        dueDate: '2026-12-22',
        notes: 'Vérifier étiquettes départs BT et emprise polygone du poste.',
        lat: 14.689,
        lon: -17.446,
        createdAt: baseDate,
        createdBy: 'sup.n1',
        updatedAt: baseDate,
        updatedBy: 'sup.n1',
      },
    ],
    crmRecords: [
      { id: 'CRM-04128951001', numeroCompteur: '04128951001', policeAbonnement: 'H2MC-DKR-1001', codePdlCrm: 'PDL-1001', delegation: 'Dakar', agence: 'Dakar Centre', quartier: 'Médina', typeCompteurCrm: 'Woyofal', statutCrm: 'Actif', importedAt: baseDate, importedBy: 'admin.sig' },
      { id: 'CRM-07199201001', numeroCompteur: '07199201001', policeAbonnement: 'H2MC-GDW-2001', codePdlCrm: 'PDL-2001', delegation: 'DRCO', agence: 'Guédiawaye', quartier: 'Golf Sud', typeCompteurCrm: 'Postpaiement', statutCrm: 'Actif', importedAt: baseDate, importedBy: 'admin.sig' },
      { id: 'CRM-04128952001', numeroCompteur: '04128952001', policeAbonnement: 'H2MC-DKR-2002', codePdlCrm: 'PDL-2002', delegation: 'Dakar', agence: 'Dakar Centre', quartier: 'Médina', typeCompteurCrm: 'Woyofal', statutCrm: 'Actif', importedAt: baseDate, importedBy: 'admin.sig' },
      { id: 'CRM-04199998888', numeroCompteur: '04199998888', policeAbonnement: 'H2MC-DKR-9888', codePdlCrm: 'PDL-9888', delegation: 'Dakar', agence: 'Dakar Centre', quartier: 'Médina', typeCompteurCrm: 'Woyofal', statutCrm: 'Actif', importedAt: baseDate, importedBy: 'admin.sig' },
    ],
  };
}

/** Espace de travail vierge pour la production (zéro donnée fictive) et après effacement MDM. */
export function createEmptyWorkspace(): WorkspaceState {
  return {
    entities: [],
    photos: {},
    anomalies: [],
    reserves: [],
    syncQueue: [],
    deletedIds: [],
    dirtyIds: [],
    lastSyncAt: null,
    hse: {
      validated: false,
      validatedAt: null,
      equipeCode: '',
      monteurNom: '',
      habilitation: '',
      agentNom: '',
      controleurSenelec: '',
      badgeRgcs: '',
      lettreIntroduction: false,
      attestationAssurance: false,
      checked: {},
    },
    hseLogs: [],
    assignments: [],
    crmRecords: [],
    n1Validations: {},
    receptions: {},
    risks: [],
    auditLogs: [],
    arcgisLogs: [],
    qualityConfig: DEFAULT_QUALITY_CONFIG,
    projectPhase: 'PILOTE',
    activeLockedPosteId: null,
    enforceOnePosteAtATime: true,
    offlinePacks: [],
    activePmtilesUrl: null,
    resourceStats: DEFAULT_RESOURCE_STATS,
  };
}
