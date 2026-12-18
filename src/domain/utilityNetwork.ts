/* ============================================================================
 * Moteur Utility Network (terminaux, organes de coupure, traçage amont/aval)
 * & utilitaires géométriques avancés (surface polygone m², centroïde, 3D Z)
 * ========================================================================== */

import { OBJECT_TYPE_MAP } from './constants';
import { haversineMeters, projectLonLat } from './engineering';
import type { NetworkEntity } from './types';

export interface TraceResult {
  mode: 'UPSTREAM' | 'DOWNSTREAM';
  startId: string;
  visitedIds: string[];
  sourceIds: string[];
  barrierIds: string[];
  impactedMeterIds: string[];
  impactedPdlIds: string[];
  impactedEpIds: string[];
  energized: boolean;
}

const SOURCE_TYPES = new Set(['POSTE_HTA_BT', 'SOURCE_ISOLEE']);
const SWITCH_CAPABLE_TYPES = new Set(['DEPART_BT', 'TABLEAU_BT', 'COFFRET', 'SUPPORT_NICHE', 'TRANSFORMATEUR']);

export function isSwitchingDevice(e: NetworkEntity): boolean {
  return Boolean(e.attrs?.organeCoupure) || SWITCH_CAPABLE_TYPES.has(e.type);
}

export function isDeviceOpen(e: NetworkEntity): boolean {
  if (String(e.attrs?.etatOrgane || '').toUpperCase() === 'OUVERT') return true;
  const st = String(e.attrs?.statut || '').toLowerCase();
  return st.includes('hors tension') || st.includes('hors service') || st === 'déposé' || st === 'ouvert';
}

export function isSourceEntity(e: NetworkEntity): boolean {
  return SOURCE_TYPES.has(e.type);
}

export function buildConnectivityMaps(entities: NetworkEntity[]) {
  const byId = new Map<string, NetworkEntity>();
  const children = new Map<string, Set<string>>();
  const parents = new Map<string, Set<string>>();
  const ensure = (m: Map<string, Set<string>>, k: string) => {
    let s = m.get(k);
    if (!s) {
      s = new Set();
      m.set(k, s);
    }
    return s;
  };

  for (const e of entities) byId.set(e.id, e);
  for (const e of entities) {
    if (e.parentId && byId.has(e.parentId)) {
      ensure(children, e.parentId).add(e.id);
      ensure(parents, e.id).add(e.parentId);
    }
    if (Array.isArray(e.terminalLinks)) {
      for (const link of e.terminalLinks) {
        if (!link?.toId || !byId.has(link.toId)) continue;
        ensure(children, e.id).add(link.toId);
        ensure(parents, link.toId).add(e.id);
      }
    }
  }
  return { byId, children, parents };
}

function summarizeTrace(
  mode: 'UPSTREAM' | 'DOWNSTREAM',
  startId: string,
  visited: Set<string>,
  barriers: Set<string>,
  sources: Set<string>,
  byId: Map<string, NetworkEntity>,
  energized: boolean
): TraceResult {
  const impactedMeterIds: string[] = [];
  const impactedPdlIds: string[] = [];
  const impactedEpIds: string[] = [];
  for (const id of visited) {
    const e = byId.get(id);
    if (!e) continue;
    if (e.type === 'COMPTEUR') impactedMeterIds.push(id);
    else if (e.type === 'PDL') impactedPdlIds.push(id);
    else if (e.type === 'ECLAIRAGE_PUBLIC') impactedEpIds.push(id);
  }
  return {
    mode,
    startId,
    visitedIds: Array.from(visited),
    sourceIds: Array.from(sources),
    barrierIds: Array.from(barriers),
    impactedMeterIds,
    impactedPdlIds,
    impactedEpIds,
    energized,
  };
}

/** Traçage amont jusqu'aux postes sources (s'arrête sur les organes ouverts). */
export function traceUpstream(
  startId: string,
  entities: NetworkEntity[],
  opts: { respectBarriers?: boolean } = {}
): TraceResult {
  const respectBarriers = opts.respectBarriers !== false;
  const { byId, parents } = buildConnectivityMaps(entities);
  const visited = new Set<string>();
  const barriers = new Set<string>();
  const sources = new Set<string>();
  if (!byId.has(startId)) return summarizeTrace('UPSTREAM', startId, visited, barriers, sources, byId, false);

  const queue = [startId];
  while (queue.length > 0) {
    const curId = queue.shift()!;
    if (visited.has(curId)) continue;
    const ent = byId.get(curId);
    if (!ent) continue;
    visited.add(curId);

    if (respectBarriers && isSwitchingDevice(ent) && isDeviceOpen(ent)) {
      barriers.add(curId);
      if (curId !== startId) continue;
    }
    if (isSourceEntity(ent)) {
      sources.add(curId);
      continue;
    }
    for (const pid of parents.get(curId) || []) {
      if (!visited.has(pid)) queue.push(pid);
    }
  }
  const startEnt = byId.get(startId)!;
  const energized = sources.size > 0 && !(respectBarriers && isSwitchingDevice(startEnt) && isDeviceOpen(startEnt));
  return summarizeTrace('UPSTREAM', startId, visited, barriers, sources, byId, energized);
}

/** Traçage aval depuis un ouvrage (évalue la zone alimentée ou coupée par isolement). */
export function traceDownstream(
  startId: string,
  entities: NetworkEntity[],
  opts: { respectBarriers?: boolean; includeClosedOnly?: boolean } = {}
): TraceResult {
  const respectBarriers = opts.respectBarriers !== false;
  const { byId, children } = buildConnectivityMaps(entities);
  const visited = new Set<string>();
  const barriers = new Set<string>();
  const sources = new Set<string>();
  if (!byId.has(startId)) return summarizeTrace('DOWNSTREAM', startId, visited, barriers, sources, byId, false);

  const queue = [startId];
  while (queue.length > 0) {
    const curId = queue.shift()!;
    if (visited.has(curId)) continue;
    const ent = byId.get(curId);
    if (!ent) continue;
    visited.add(curId);
    if (isSourceEntity(ent)) sources.add(curId);

    if (respectBarriers && curId !== startId && isSwitchingDevice(ent) && isDeviceOpen(ent)) {
      barriers.add(curId);
      continue;
    }
    for (const cid of children.get(curId) || []) {
      if (!visited.has(cid)) queue.push(cid);
    }
  }

  const up = traceUpstream(startId, entities, { respectBarriers });
  for (const s of up.sourceIds) sources.add(s);
  return summarizeTrace('DOWNSTREAM', startId, visited, barriers, sources, byId, up.energized);
}

/** Surface d'un polygone WGS84 en m² (projection UTM 28N / formule du lacet). */
export function computePolygonAreaM2(coords: [number, number][] | undefined): number {
  if (!Array.isArray(coords) || coords.length < 3) return 0;
  const pts = coords.map(([lat, lon]) => projectLonLat(lon, lat, 'EPSG:32628'));
  let sum = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    sum += x1 * y2 - x2 * y1;
  }
  return Math.abs(sum) / 2;
}

export function computeCoordsCentroid(coords: [number, number][] | undefined): [number, number] | null {
  if (!Array.isArray(coords) || coords.length === 0) return null;
  let lat = 0;
  let lon = 0;
  for (const [la, lo] of coords) {
    lat += la;
    lon += lo;
  }
  return [lat / coords.length, lon / coords.length];
}

export function computeLength3DM(coords: [number, number][] | undefined, coordsZ?: (number | null)[]): number {
  if (!Array.isArray(coords) || coords.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < coords.length; i += 1) {
    const horiz = haversineMeters(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]);
    const z1 = coordsZ?.[i - 1];
    const z2 = coordsZ?.[i];
    if (typeof z1 === 'number' && typeof z2 === 'number' && Number.isFinite(z1) && Number.isFinite(z2)) {
      const dz = z2 - z1;
      total += Math.sqrt(horiz * horiz + dz * dz);
    } else {
      total += horiz;
    }
  }
  return Math.round(total * 10) / 10;
}

export function computeCentroid(coords: [number, number][]): [number, number] {
  return computeCoordsCentroid(coords) || coords[0] || [0, 0];
}

export function getEntityGeometryType(e: NetworkEntity): 'Point' | 'LineString' | 'Polygon' {
  if (e.geometryType === 'Polygon' || e.geometryType === 'LineString' || e.geometryType === 'Point') {
    return e.geometryType;
  }
  const def = OBJECT_TYPE_MAP[e.type];
  return def ? def.geom : 'Point';
}

export function getEntityPhotoIds(e: NetworkEntity): string[] {
  const set = new Set<string>();
  if (e.photoId) set.add(e.photoId);
  if (Array.isArray(e.photoIds)) {
    for (const id of e.photoIds) if (id) set.add(id);
  }
  return Array.from(set);
}
