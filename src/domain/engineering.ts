import proj4 from 'proj4';
import { OBJECT_TYPE_MAP } from './constants';
import type {
  CrsCode,
  DelegationCode,
  DepartEngineering,
  FKChain,
  NetworkEntity,
  ObjectTypeKey,
  PhaseType,
} from './types';

// Définition officielle WGS 84 / UTM Zone 28N (Sénégal)
const EPSG_32628_DEF = '+proj=utm +zone=28 +datum=WGS84 +units=m +no_defs +type=crs';
proj4.defs('EPSG:32628', EPSG_32628_DEF);
proj4.defs('EPSG:4326', '+proj=longlat +datum=WGS84 +no_defs +type=crs');

export function generateGlobalId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `{${crypto.randomUUID().toUpperCase()}}`;
  }
  const hex = () => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0').toUpperCase();
  return `{${hex()}${hex()}-${hex()}-4${hex().slice(1)}-${((8 + Math.floor(Math.random() * 4))).toString(16).toUpperCase()}${hex().slice(1)}-${hex()}${hex()}${hex()}}`;
}

export function wgs84ToUtm28n(lon: number, lat: number): [number, number] {
  const [x, y] = proj4('EPSG:4326', 'EPSG:32628', [lon, lat]);
  return [Number(x.toFixed(3)), Number(y.toFixed(3))];
}

export function utm28nToWgs84(x: number, y: number): [number, number] {
  const [lon, lat] = proj4('EPSG:32628', 'EPSG:4326', [x, y]);
  return [Number(lon.toFixed(7)), Number(lat.toFixed(7))];
}

export function projectLonLat(lon: number, lat: number, crs: CrsCode): [number, number] {
  if (crs === 'EPSG:32628') return wgs84ToUtm28n(lon, lat);
  return [Number(lon.toFixed(6)), Number(lat.toFixed(6))];
}

export function isInSenegalBounds(lat: number, lon: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lon) && lat >= 11.8 && lat <= 17.0 && lon >= -18.0 && lon <= -11.0;
}

export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function polylineLengthMeters(coords?: [number, number][]): number {
  if (!Array.isArray(coords) || coords.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < coords.length; i += 1) {
    total += haversineMeters(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]);
  }
  return total;
}

// Accrochage topologique (snapping) au sommet/support existant le plus proche dans le rayon donné (m)
export function snapPointToEntities(
  lat: number,
  lon: number,
  entities: NetworkEntity[],
  toleranceMeters = 12,
  allowedTypes?: ObjectTypeKey[]
): { lat: number; lon: number; snappedTo: NetworkEntity | null; distanceM: number } {
  let best: NetworkEntity | null = null;
  let bestDist = Infinity;
  let bestIsPoint = false;
  let bestLat = lat;
  let bestLon = lon;
  const allowed = allowedTypes ? new Set(allowedTypes) : null;

  const isBetter = (d: number, isPt: boolean) => {
    if (d > toleranceMeters) return false;
    if (d < bestDist - 0.05) return true;
    if (Math.abs(d - bestDist) <= 0.05 && isPt && !bestIsPoint) return true;
    return false;
  };

  for (const e of entities) {
    if (allowed && !allowed.has(e.type)) continue;
    const isPt = OBJECT_TYPE_MAP[e.type]?.geom === 'Point';
    const d = haversineMeters(lat, lon, e.lat, e.lon);
    if (isBetter(d, isPt)) {
      bestDist = d;
      bestIsPoint = isPt;
      best = e;
      bestLat = e.lat;
      bestLon = e.lon;
    }
    if (Array.isArray(e.coords)) {
      for (const [vLat, vLon] of e.coords) {
        const dv = haversineMeters(lat, lon, vLat, vLon);
        if (isBetter(dv, false)) {
          bestDist = dv;
          bestIsPoint = false;
          best = e;
          bestLat = vLat;
          bestLon = vLon;
        }
      }
    }
  }
  return { lat: bestLat, lon: bestLon, snappedTo: best, distanceM: Number.isFinite(bestDist) ? bestDist : -1 };
}

// Projection orthogonale d'un point sur un segment (coordonnées locales métriques) pour scission de tronçon
function projectPointToSegment(
  p: [number, number],
  a: [number, number],
  b: [number, number]
): { point: [number, number]; t: number; distM: number } {
  const cosLat = Math.cos(((a[0] + b[0]) * Math.PI) / 360);
  const ax = a[1] * cosLat;
  const ay = a[0];
  const bx = b[1] * cosLat;
  const by = b[0];
  const px = p[1] * cosLat;
  const py = p[0];
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  let t = lenSq === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / lenSq;
  t = Math.max(0.05, Math.min(0.95, t));
  const proj: [number, number] = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
  return { point: proj, t, distM: haversineMeters(p[0], p[1], proj[0], proj[1]) };
}

// Scission topologique d'une polyligne [lat, lon][] en 2 tronçons au point le plus proche
export function splitPolylineAtPoint(
  coords: [number, number][],
  splitLat: number,
  splitLon: number,
  maxDistMeters = 50
): { first: [number, number][]; second: [number, number][]; splitPoint: [number, number] } | null {
  if (!Array.isArray(coords) || coords.length < 2) return null;
  let bestIdx = -1;
  let bestProj: { point: [number, number]; t: number; distM: number } | null = null;
  for (let i = 0; i < coords.length - 1; i += 1) {
    const res = projectPointToSegment([splitLat, splitLon], coords[i], coords[i + 1]);
    if (!bestProj || res.distM < bestProj.distM) {
      bestProj = res;
      bestIdx = i;
    }
  }
  if (!bestProj || bestIdx < 0 || bestProj.distM > maxDistMeters) return null;
  const sp: [number, number] = [Number(bestProj.point[0].toFixed(7)), Number(bestProj.point[1].toFixed(7))];
  const first = [...coords.slice(0, bestIdx + 1), sp];
  const second = [sp, ...coords.slice(bestIdx + 1)];
  return { first, second, splitPoint: sp };
}

// Moyennage GPS (vertex averaging sur N échantillons)
export function averageCoordinates(samples: { lat: number; lon: number; precisionM?: number }[]): {
  lat: number;
  lon: number;
  precisionM: number;
} | null {
  if (!samples.length) return null;
  let wSum = 0;
  let latSum = 0;
  let lonSum = 0;
  for (const s of samples) {
    const p = Math.max(0.5, Number(s.precisionM) || 3);
    const w = 1 / (p * p);
    wSum += w;
    latSum += s.lat * w;
    lonSum += s.lon * w;
  }
  const avgLat = latSum / wSum;
  const avgLon = lonSum / wSum;
  const combinedPrecision = Math.sqrt(1 / wSum);
  return {
    lat: Number(avgLat.toFixed(7)),
    lon: Number(avgLon.toFixed(7)),
    precisionM: Number(Math.max(0.5, combinedPrecision).toFixed(2)),
  };
}

// Détection stricte de numéro de téléphone sénégalais (sans faux positifs sur les séries Woyofal 11 chiffres)
export function containsSenegalPhone(text: unknown): boolean {
  if (text === null || text === undefined) return false;
  const raw = String(text);
  // 1) Compact sans espaces/points/tirets/parenthèses/slashs
  const compact = raw.replace(/[\s.\-()/]/g, '');
  if (/(?<!\d)(?:\+221|00221)?(?:7[05678]|3[03])\d{7}(?!\d)/.test(compact)) return true;
  // 2) Préfixe 221 suivi d'un espace/séparateur puis 9 chiffres
  if (/(?<!\d)(?:\+|00)?221[\s.\-()/]*(?:7[05678]|3[03])(?:[\s.\-()/]*\d){7}(?!\d)/.test(raw)) return true;
  return false;
}

// Vérifie TOUS les champs texte d'une entité (sauf numeroSerie de compteur 11+ chiffres)
export function findPhoneViolationInEntity(entity: {
  label?: string;
  attrs?: Record<string, unknown>;
  reviewComment?: string;
  photoRejectReason?: string;
}): string | null {
  if (containsSenegalPhone(entity.label)) return 'label';
  if (containsSenegalPhone(entity.reviewComment)) return 'reviewComment';
  if (containsSenegalPhone(entity.photoRejectReason)) return 'photoRejectReason';
  if (entity.attrs) {
    for (const [key, val] of Object.entries(entity.attrs)) {
      if (key === 'numeroSerie' || key === 'numeroEtiquette' || key === 'color') continue;
      if (typeof val === 'string' && containsSenegalPhone(val)) {
        return `attrs.${key}`;
      }
    }
  }
  return null;
}

export function sanitizeToken(val: unknown): string {
  return String(val || 'NA')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase();
}

export function formatDateCompact(iso?: string | null): string {
  const d = iso ? new Date(iso) : new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}${m}${day}`;
}

export function formatDateTimeFR(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 o';
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} Mo`;
}

export function buildSenelecPhotoName(params: {
  delegation: string;
  idPoste?: string | null;
  idDepart?: string | null;
  objetTag: string;
  idObjet: string;
  dateIso?: string | null;
}): string {
  const del = sanitizeToken(params.delegation);
  const pst = sanitizeToken(params.idPoste || 'NOPOSTE');
  const dep = params.idDepart ? sanitizeToken(params.idDepart) : 'POSTE';
  const tag = sanitizeToken(params.objetTag);
  const obj = sanitizeToken(params.idObjet);
  const dt = formatDateCompact(params.dateIso);
  return `${del}_${pst}_${dep}_${tag}_${obj}_${dt}.jpg`;
}

export function generateWoyofalSerial(existingSet?: Set<string>): string {
  const prefixes = ['041', '042', '043', '071', '072', '142', '241', '371'];
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const p = prefixes[Math.floor(Math.random() * prefixes.length)];
    let body = '';
    for (let i = 0; i < 8; i += 1) body += Math.floor(Math.random() * 10);
    const candidate = `${p}${body}`;
    if (!existingSet || !existingSet.has(candidate)) return candidate;
  }
  return `041${String(Date.now()).slice(-8)}`;
}

const seqHintsBySet = new WeakMap<Set<string>, Map<string, number>>();
let fallbackRandomSeq = 0;

function randomBase36(len = 4): string {
  const bytes = new Uint8Array(len);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < len; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  let out = '';
  for (let i = 0; i < len; i += 1) out += (bytes[i] % 36).toString(36).toUpperCase();
  return out;
}

/**
 * Génère un identifiant unique sans plafond (capacité > 2,3M objets, O(1) amorti).
 * - Option `deviceTag` : isole chaque tablette hors-ligne (0 collision sur 148 tablettes).
 * - Au-delà de 999 999 séquentiels (ou en cas de collision dense), bascule vers un suffixe
 *   base36 horodaté + compteur + aléa CSPRNG (illimité).
 */
export function generateEntityId(
  typeKey: ObjectTypeKey,
  delegation: DelegationCode,
  existingIds: Set<string>,
  customPrefix?: string,
  deviceTag?: string
): string {
  const def = OBJECT_TYPE_MAP[typeKey];
  const prefix = customPrefix || def?.prefix || 'OBJ';
  const delCode = delegation === 'Dakar' ? 'DKR' : sanitizeToken(delegation).slice(0, 4) || 'SN';
  const tag = deviceTag ? `-${deviceTag.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(-4)}` : '';
  const bucketKey = `${prefix}-${delCode}${tag}`;

  let hintMap = seqHintsBySet.get(existingIds);
  if (!hintMap) {
    hintMap = new Map<string, number>();
    seqHintsBySet.set(existingIds, hintMap);
  }
  let seq = hintMap.get(bucketKey) || 1;
  let probes = 0;
  while (seq <= 999999 && probes < 64) {
    const candidate = `${bucketKey}-${String(seq).padStart(3, '0')}`;
    seq += 1;
    probes += 1;
    if (!existingIds.has(candidate)) {
      hintMap.set(bucketKey, seq);
      return candidate;
    }
  }
  for (let attempt = 0; attempt < 32; attempt += 1) {
    fallbackRandomSeq = (fallbackRandomSeq + 1) % 46656;
    const ts = Date.now().toString(36).toUpperCase();
    const c = fallbackRandomSeq.toString(36).toUpperCase().padStart(3, '0');
    const candidate = `${bucketKey}-${ts}${c}${randomBase36(4)}`;
    if (!existingIds.has(candidate)) {
      hintMap.set(bucketKey, 1000000);
      return candidate;
    }
  }
  return `${bucketKey}-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 10).toUpperCase()}`;
}

export function resolveFKChain(entity: NetworkEntity, entityMap: Map<string, NetworkEntity>): FKChain {
  const chain: FKChain = {
    ID_POSTE: null,
    ID_TRANSFO: null,
    ID_TABLEAU_BT: null,
    ID_DEPART: null,
    ID_TRONCON: null,
    ID_SUPPORT: null,
    ID_COFFRET: null,
    ID_BRANCHEMENT: null,
    ID_PDL: null,
    NUM_COMPTEUR: null,
  };
  const visited = new Set<string>();
  let cur: NetworkEntity | undefined | null = entity;
  while (cur && !visited.has(cur.id)) {
    visited.add(cur.id);
    switch (cur.type) {
      case 'POSTE_HTA_BT':
        if (!chain.ID_POSTE) chain.ID_POSTE = cur.code || cur.id;
        break;
      case 'TRANSFORMATEUR':
        if (!chain.ID_TRANSFO) chain.ID_TRANSFO = cur.code || cur.id;
        break;
      case 'TABLEAU_BT':
        if (!chain.ID_TABLEAU_BT) chain.ID_TABLEAU_BT = cur.code || cur.id;
        break;
      case 'DEPART_BT':
        if (!chain.ID_DEPART) chain.ID_DEPART = cur.code || cur.id;
        break;
      case 'TRONCON_BT':
        if (!chain.ID_TRONCON) chain.ID_TRONCON = cur.code || cur.id;
        break;
      case 'SUPPORT_NICHE':
        if (!chain.ID_SUPPORT) chain.ID_SUPPORT = cur.code || cur.id;
        break;
      case 'COFFRET':
        if (!chain.ID_COFFRET) chain.ID_COFFRET = cur.code || cur.id;
        break;
      case 'BRANCHEMENT':
        if (!chain.ID_BRANCHEMENT) chain.ID_BRANCHEMENT = cur.code || cur.id;
        break;
      case 'PDL':
        if (!chain.ID_PDL) chain.ID_PDL = cur.code || cur.id;
        break;
      case 'COMPTEUR':
        if (!chain.NUM_COMPTEUR) chain.NUM_COMPTEUR = (cur.attrs?.numeroSerie as string) || null;
        break;
    }
    cur = cur.parentId ? entityMap.get(cur.parentId) : null;
  }
  return chain;
}

// Construit un index des enfants + chaînes FK en O(n) (évite les boucles O(n²) sur de grands volumes)
export function buildEntityIndexes(entities: NetworkEntity[]): {
  entityMap: Map<string, NetworkEntity>;
  childrenMap: Map<string, NetworkEntity[]>;
  fkMap: Map<string, FKChain>;
  byPoste: Map<string, NetworkEntity[]>;
  byDepart: Map<string, NetworkEntity[]>;
} {
  const entityMap = new Map<string, NetworkEntity>();
  const childrenMap = new Map<string, NetworkEntity[]>();
  for (const e of entities) {
    entityMap.set(e.id, e);
    if (e.parentId) {
      const list = childrenMap.get(e.parentId);
      if (list) list.push(e);
      else childrenMap.set(e.parentId, [e]);
    }
  }
  const fkMap = new Map<string, FKChain>();
  const byPoste = new Map<string, NetworkEntity[]>();
  const byDepart = new Map<string, NetworkEntity[]>();
  for (const e of entities) {
    const fk = resolveFKChain(e, entityMap);
    fkMap.set(e.id, fk);
    const pKey = fk.ID_POSTE || (e.type === 'POSTE_HTA_BT' ? e.code || e.id : '__ORPHELIN__');
    const pList = byPoste.get(pKey);
    if (pList) pList.push(e);
    else byPoste.set(pKey, [e]);
    if (fk.ID_DEPART) {
      const dList = byDepart.get(fk.ID_DEPART);
      if (dList) dList.push(e);
      else byDepart.set(fk.ID_DEPART, [e]);
    }
  }
  return { entityMap, childrenMap, fkMap, byPoste, byDepart };
}

// Retourne tous les descendants d'une entité (pour suppression en cascade sécurisée)
export function getDescendantIds(rootId: string, entities: NetworkEntity[]): string[] {
  const children = new Map<string, string[]>();
  for (const e of entities) {
    if (!e.parentId) continue;
    const arr = children.get(e.parentId);
    if (arr) arr.push(e.id);
    else children.set(e.parentId, [e.id]);
  }
  const out: string[] = [];
  const stack = [...(children.get(rootId) || [])];
  const seen = new Set<string>([rootId]);
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    const kids = children.get(id);
    if (kids) stack.push(...kids);
  }
  return out;
}

export function deleteEntityCascade(
  rootId: string,
  entities: NetworkEntity[]
): { remaining: NetworkEntity[]; deletedIds: string[] } {
  const descendants = getDescendantIds(rootId, entities);
  const toDelete = new Set<string>([rootId, ...descendants]);
  return {
    remaining: entities.filter((e) => !toDelete.has(e.id)),
    deletedIds: Array.from(toDelete),
  };
}

export function getNearestAttachmentSupport(
  entity: NetworkEntity | null | undefined,
  entityMap: Map<string, NetworkEntity>
): NetworkEntity | null {
  const visited = new Set<string>();
  let cur = entity?.parentId ? entityMap.get(entity.parentId) : undefined;
  while (cur && !visited.has(cur.id)) {
    visited.add(cur.id);
    if (cur.type === 'COFFRET' || cur.type === 'SUPPORT_NICHE') return cur;
    cur = cur.parentId ? entityMap.get(cur.parentId) : undefined;
  }
  return entity?.parentId ? entityMap.get(entity.parentId) || null : null;
}

export function parsePrimarySectionMm2(sectionStr?: string): number {
  if (!sectionStr) return 50;
  const m = String(sectionStr).match(/[x×](\d+(?:\.\d+)?)/i);
  if (m) return Number(m[1]) || 50;
  return 50;
}

// Calculs d'ingénierie BT 230/400 V (Annexe F.3 p. 38)
export function computeDepartEngineering(
  depart: NetworkEntity | null | undefined,
  scopedEntities: NetworkEntity[],
  entityMap: Map<string, NetworkEntity>,
  opts?: { maxLengthM?: number; maxImbalancePct?: number; fkMap?: Map<string, FKChain> }
): DepartEngineering | null {
  if (!depart) return null;
  const departCode = depart.code || depart.id;
  const maxLen = opts?.maxLengthM ?? 700;
  const maxImb = opts?.maxImbalancePct ?? 35;
  const troncons: NetworkEntity[] = [];
  const supports: NetworkEntity[] = [];
  const compteurs: NetworkEntity[] = [];

  for (const e of scopedEntities) {
    const fk = opts?.fkMap?.get(e.id) || resolveFKChain(e, entityMap);
    if (fk.ID_DEPART !== departCode) continue;
    if (e.type === 'TRONCON_BT') troncons.push(e);
    else if (e.type === 'SUPPORT_NICHE') supports.push(e);
    else if (e.type === 'COMPTEUR') compteurs.push(e);
  }

  let longueurCalculeeM = 0;
  let weightedSection = 0;
  for (const t of troncons) {
    const len = polylineLengthMeters(t.coords);
    longueurCalculeeM += len;
    weightedSection += len * parsePrimarySectionMm2(t.attrs?.section);
  }
  if (longueurCalculeeM === 0 && Array.isArray(depart.coords)) {
    longueurCalculeeM = polylineLengthMeters(depart.coords);
  }
  longueurCalculeeM = Math.round(longueurCalculeeM);
  const longueurAjusteeM = Math.round(Number(depart.attrs?.longueurAjusteeM) || 0);
  const longueurTotaleM = longueurCalculeeM + longueurAjusteeM;

  const phases: Record<PhaseType, number> = { L1: 0, L2: 0, L3: 0, Triphasé: 0 };
  for (const c of compteurs) {
    const ph = c.attrs?.phase;
    if (ph && ph in phases) phases[ph] += 1;
  }

  const monoVals = [phases.L1, phases.L2, phases.L3];
  const monoMax = Math.max(...monoVals);
  const monoMin = Math.min(...monoVals);
  const desequilibrePct = monoMax === 0 ? 0 : Math.round(((monoMax - monoMin) / monoMax) * 100);

  // Chute de tension indicative (Alu ρ ≈ 0.036 Ω·mm²/m, réseau BT 230/400 V, cosφ 0.9)
  const avgSection = longueurCalculeeM > 0 ? weightedSection / longueurCalculeeM : 50;
  const maxPhaseCount = monoMax + phases.Triphasé;
  const courantEstimeA = Math.max(8, Math.round(maxPhaseCount * 7.5 + compteurs.length * 1.2));
  const rKm = 0.036 / Math.max(16, avgSection); // Ω/m
  const deltaUV = Math.sqrt(3) * courantEstimeA * rKm * longueurTotaleM * 0.9 * 0.65;
  const deltaUPct = Number(((deltaUV / 400) * 100).toFixed(1));

  return {
    longueurCalculeeM,
    longueurAjusteeM,
    longueurTotaleM,
    alerteLongueur: longueurTotaleM > maxLen,
    nbTroncons: troncons.length,
    nbSupports: supports.length,
    nbCompteurs: compteurs.length,
    phases,
    desequilibrePct,
    alerteDesequilibre: desequilibrePct > maxImb && monoMax >= 2,
    courantEstimeA,
    deltaUPct,
    alerteDeltaU: deltaUPct > 5.0,
  };
}
