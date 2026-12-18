import JSZip from 'jszip';
import { OBJECT_TYPE_MAP } from './constants';
import {
  buildEntityIndexes,
  generateGlobalId,
  projectLonLat,
  utm28nToWgs84,
} from './engineering';
import { computePolygonAreaM2, getEntityPhotoIds } from './utilityNetwork';
import type {
  AnomalyRecord,
  CrsCode,
  DelegationCode,
  FieldPhoto,
  NetworkEntity,
  N1PosteValidation,
  ObjectTypeKey,
  PosteReceptionRecord,
} from './types';

export function buildDepartLineCoords(
  depart: NetworkEntity,
  indexes: ReturnType<typeof buildEntityIndexes>,
  crs: CrsCode = 'EPSG:4326'
): { type: 'LineString' | 'MultiLineString'; coordinates: unknown } {
  const departCode = depart.code || depart.id;
  const scoped = indexes.byDepart.get(departCode) || [];
  const troncons = scoped.filter(
    (e) => e.type === 'TRONCON_BT' && Array.isArray(e.coords) && e.coords.length >= 2
  );
  if (troncons.length === 1) {
    return {
      type: 'LineString',
      coordinates: troncons[0].coords!.map(([lat, lon]) => projectLonLat(lon, lat, crs)),
    };
  }
  if (troncons.length > 1) {
    return {
      type: 'MultiLineString',
      coordinates: troncons.map((t) => t.coords!.map(([lat, lon]) => projectLonLat(lon, lat, crs))),
    };
  }
  if (Array.isArray(depart.coords) && depart.coords.length >= 2) {
    return {
      type: 'LineString',
      coordinates: depart.coords.map(([lat, lon]) => projectLonLat(lon, lat, crs)),
    };
  }
  return {
    type: 'LineString',
    coordinates: [
      projectLonLat(depart.lon, depart.lat, crs),
      projectLonLat(depart.lon + 0.0001, depart.lat, crs),
    ],
  };
}

export function buildGeoJSONExport(params: {
  entities: NetworkEntity[];
  photos: Record<string, FieldPhoto>;
  delegationFilter?: string;
  posteFilter?: string;
  layerFilter?: string;
  geomFilter?: 'all' | 'points' | 'lines' | 'polygons';
  crs?: CrsCode;
  n1Validations?: Record<string, N1PosteValidation>;
  receptions?: Record<string, PosteReceptionRecord>;
}): { type: 'FeatureCollection'; features: Record<string, unknown>[]; metadata?: Record<string, unknown> } {
  const crs = params.crs || 'EPSG:4326';
  const indexes = buildEntityIndexes(params.entities);
  const features: Record<string, unknown>[] = [];
  const withZ = (xy: [number, number], z?: number | null) =>
    typeof z === 'number' && Number.isFinite(z) ? [xy[0], xy[1], z] : xy;

  for (const e of params.entities) {
    if (params.delegationFilter && params.delegationFilter !== 'ALL' && e.delegation !== params.delegationFilter) continue;
    const fk = indexes.fkMap.get(e.id)!;
    const posteKey = fk.ID_POSTE || (e.type === 'POSTE_HTA_BT' ? e.code || e.id : null);
    if (params.posteFilter && params.posteFilter !== 'ALL' && posteKey !== params.posteFilter) continue;
    const def = OBJECT_TYPE_MAP[e.type];
    if (!def) continue;
    const isPoly = e.geometryType === 'Polygon' && Array.isArray(e.coords) && e.coords.length >= 3;
    const isLine = !isPoly && (def.geom === 'LineString' || e.geometryType === 'LineString') && Array.isArray(e.coords) && e.coords.length >= 2;
    if (params.geomFilter === 'points' && (isPoly || isLine || def.geom !== 'Point')) continue;
    if (params.geomFilter === 'lines' && !isLine && e.type !== 'DEPART_BT') continue;
    if (params.geomFilter === 'polygons' && !isPoly) continue;
    if (params.layerFilter && params.layerFilter !== 'ALL' && def.layer !== params.layerFilter) continue;

    const zVal = e.altitudeM ?? e.gnssMeta?.altitudeM ?? null;
    let geometry: Record<string, unknown>;
    if (isPoly && e.coords) {
      const ring = e.coords.map(([lat, lon], idx) => withZ(projectLonLat(lon, lat, crs), e.coordsZ?.[idx] ?? zVal));
      const first = ring[0];
      const last = ring[ring.length - 1];
      if (first[0] !== last[0] || first[1] !== last[1]) ring.push([...first]);
      geometry = { type: 'Polygon', coordinates: [ring] };
    } else if (e.type === 'DEPART_BT') {
      geometry = buildDepartLineCoords(e, indexes, crs);
    } else if (isLine && e.coords) {
      geometry = {
        type: 'LineString',
        coordinates: e.coords.map(([lat, lon], idx) => withZ(projectLonLat(lon, lat, crs), e.coordsZ?.[idx] ?? zVal)),
      };
    } else {
      geometry = {
        type: 'Point',
        coordinates: withZ(projectLonLat(e.lon, e.lat, crs), zVal),
      };
    }

    const allPhotoIds = getEntityPhotoIds(e);
    const photoNames = allPhotoIds.map((id) => params.photos[id]?.fileName).filter(Boolean) as string[];
    const photo = e.photoId ? params.photos[e.photoId] : undefined;
    const n1 = posteKey ? params.n1Validations?.[posteKey] : undefined;
    const rec = posteKey ? params.receptions?.[posteKey] : undefined;

    features.push({
      type: 'Feature',
      id: e.id,
      geometry,
      properties: {
        OBJECTID: e.objectId || null,
        GlobalID: e.globalId,
        ID_OBJET: e.code || e.id,
        TYPE_OBJET: e.type,
        TYPE_GEOM: isPoly ? 'Polygon' : isLine ? 'LineString' : 'Point',
        SURFACE_M2: isPoly ? Math.round(computePolygonAreaM2(e.coords) * 10) / 10 : null,
        ALTITUDE_Z_M: zVal,
        COUCHE_SIG: def.layer,
        LIBELLE: e.label,
        DELEGATION: e.delegation,
        SD: e.sd || e.attrs?.sd || null,
        ...fk,
        STATUT_RATTACHEMENT: e.attachmentStatus,
        PARENT_ID: e.parentId,
        PRECISION_GNSS_M: e.precisionGps,
        SOURCE_GNSS: e.gnssMeta?.source || 'SIMULE',
        ECART_GPS_M: e.gnssMeta?.offsetFromGpsM ?? null,
        ETAT_CONSTATE: e.attrs?.etatConstate || e.attrs?.etat || null,
        PHOTO_NOM: photo?.fileName || photoNames[0] || null,
        PHOTO_NOMS: photoNames.join(';'),
        NB_PHOTOS: allPhotoIds.length,
        STATUT_REVUE_N1: e.reviewStatus,
        VALIDE_N1: Boolean(n1?.validated),
        STATUT_RECEPTION: rec?.status || 'EN_COLLECTE',
        OUVERT_LOT1_ANSD: Boolean(rec?.ouvertLot1),
        Creator: e.createdBy,
        CreationDate: e.createdAt,
        Editor: e.updatedBy,
        EditDate: e.updatedAt,
        ...e.attrs,
      },
    });
  }

  // RFC 7946 : pas de membre "crs" pour WGS84
  return crs === 'EPSG:4326'
    ? { type: 'FeatureCollection', features }
    : { type: 'FeatureCollection', features, metadata: { srid: crs } };
}

export function buildEsriJsonFeatures(entities: NetworkEntity[], crs: CrsCode = 'EPSG:4326') {
  const wkid = crs === 'EPSG:32628' ? 32628 : 4326;
  const indexes = buildEntityIndexes(entities);
  return entities.map((e) => {
    const def = OBJECT_TYPE_MAP[e.type];
    const fk = indexes.fkMap.get(e.id)!;
    const zVal = e.altitudeM ?? e.gnssMeta?.altitudeM ?? null;
    const hasZ = (typeof zVal === 'number' && Number.isFinite(zVal)) || Boolean(e.coordsZ?.some((z) => typeof z === 'number'));
    const isPoly = e.geometryType === 'Polygon' && Array.isArray(e.coords) && e.coords.length >= 3;
    let geometry: Record<string, unknown>;
    if (isPoly && e.coords) {
      const ring = e.coords.map(([lat, lon], idx) => {
        const xy = projectLonLat(lon, lat, crs);
        const z = e.coordsZ?.[idx] ?? zVal;
        return hasZ ? [xy[0], xy[1], typeof z === 'number' ? z : 0] : xy;
      });
      if (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1]) ring.push([...ring[0]]);
      geometry = { rings: [ring], ...(hasZ ? { hasZ: true } : {}), spatialReference: { wkid } };
    } else if ((def?.geom === 'LineString' || e.geometryType === 'LineString') && Array.isArray(e.coords) && e.coords.length >= 2) {
      geometry = {
        paths: [
          e.coords.map(([lat, lon], idx) => {
            const xy = projectLonLat(lon, lat, crs);
            const z = e.coordsZ?.[idx] ?? zVal;
            return hasZ ? [xy[0], xy[1], typeof z === 'number' ? z : 0] : xy;
          }),
        ],
        ...(hasZ ? { hasZ: true } : {}),
        spatialReference: { wkid },
      };
    } else {
      const [x, y] = projectLonLat(e.lon, e.lat, crs);
      geometry = { x, y, ...(hasZ && typeof zVal === 'number' ? { z: zVal } : {}), spatialReference: { wkid } };
    }
    return {
      geometry,
      attributes: {
        OBJECTID: e.objectId || undefined,
        GlobalID: e.globalId,
        ID_OBJET: e.code || e.id,
        TYPE_OBJET: e.type,
        LIBELLE: e.label,
        DELEGATION: e.delegation,
        SD: e.sd || e.attrs?.sd || '',
        ...fk,
        STATUT_RATTACHEMENT: e.attachmentStatus,
        PRECISION_GNSS_M: e.precisionGps,
        Creator: e.createdBy,
        CreationDate: Date.parse(e.createdAt) || Date.now(),
        Editor: e.updatedBy,
        EditDate: Date.parse(e.updatedAt) || Date.now(),
        ETAT_CONSTATE: e.attrs?.etatConstate || e.attrs?.etat || '',
        OBSERVATION: e.attrs?.observation || '',
      },
    };
  });
}

export function escapeCsvCell(val: unknown, sep = ';'): string {
  const s = val === null || val === undefined ? '' : String(val);
  if (s.includes(sep) || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

// O(n) grâce aux index précalculés (résout le bug O(n²) de l'ancien prototype)
export function buildNormalizedCsvH2MC(
  entities: NetworkEntity[],
  photos: Record<string, FieldPhoto>,
  sep = ';'
): string {
  const indexes = buildEntityIndexes(entities);
  const headers = [
    'GlobalID',
    'DELEGATION',
    'SD',
    'ID_POSTE',
    'ID_TRANSFO',
    'ID_TABLEAU_BT',
    'ID_DEPART',
    'ID_TRONCON',
    'ID_SUPPORT',
    'ID_BRANCHEMENT',
    'ID_PDL',
    'NUM_COMPTEUR',
    'NIVEAU_TENSION',
    'TYPE_COMPTEUR',
    'PHASE',
    'STATUT_RATTACHEMENT',
    'ETAT_CONSTATE',
    'LAT_WGS84',
    'LON_WGS84',
    'PRECISION_GNSS_M',
    'PHOTO_NOM',
    'AUTEUR',
    'DATE_SAISIE',
  ];
  const rows = [headers.join(sep)];
  for (const e of entities) {
    if (e.type !== 'COMPTEUR') continue;
    const fk = indexes.fkMap.get(e.id)!;
    const poste = fk.ID_POSTE ? indexes.entityMap.get(fk.ID_POSTE) : undefined;
    const photo = e.photoId ? photos[e.photoId] : undefined;
    rows.push(
      [
        e.globalId,
        e.delegation,
        e.sd || poste?.sd || poste?.attrs?.sd || '',
        fk.ID_POSTE,
        fk.ID_TRANSFO,
        fk.ID_TABLEAU_BT,
        fk.ID_DEPART,
        fk.ID_TRONCON,
        fk.ID_SUPPORT,
        fk.ID_BRANCHEMENT,
        fk.ID_PDL,
        e.attrs?.numeroSerie || '',
        e.attrs?.niveauTension || 'BT',
        e.attrs?.typeCompteur || '',
        e.attrs?.phase || '',
        e.attachmentStatus,
        e.attrs?.etatConstate || '',
        e.lat.toFixed(6),
        e.lon.toFixed(6),
        e.precisionGps,
        photo?.fileName || '',
        e.createdBy,
        e.createdAt,
      ]
        .map((c) => escapeCsvCell(c, sep))
        .join(sep)
    );
  }
  return rows.join('\n');
}

export function buildPhotoManifestCsv(
  entities: NetworkEntity[],
  photos: Record<string, FieldPhoto>,
  anomalies: AnomalyRecord[],
  sep = ';'
): string {
  const indexes = buildEntityIndexes(entities);
  const headers = [
    'NOM_FICHIER',
    'TYPE_SOURCE',
    'DELEGATION',
    'ID_POSTE',
    'ID_DEPART',
    'ID_OBJET',
    'GLOBAL_ID',
    'LAT',
    'LON',
    'MIME',
    'TAILLE_OCTETS',
    'DATE_CAPTURE',
    'AUTEUR',
    'REJETEE_N1',
  ];
  const rows = [headers.join(sep)];
  for (const e of entities) {
    const pids = getEntityPhotoIds(e);
    if (pids.length === 0) continue;
    const fk = indexes.fkMap.get(e.id)!;
    for (const pid of pids) {
      const p = photos[pid];
      if (!p) continue;
      rows.push(
        [
          p.fileName,
          e.type,
          e.delegation,
          fk.ID_POSTE || '',
          fk.ID_DEPART || '',
          e.code || e.id,
          e.globalId,
          e.lat.toFixed(6),
          e.lon.toFixed(6),
          p.mimeType,
          p.sizeBytes || 0,
          p.capturedAt,
          p.capturedBy || e.createdBy,
          e.photoRejected ? 'OUI' : 'NON',
        ]
          .map((c) => escapeCsvCell(c, sep))
          .join(sep)
      );
    }
  }
  for (const a of anomalies) {
    if (!a.photoId || !photos[a.photoId]) continue;
    const p = photos[a.photoId];
    rows.push(
      [
        p.fileName,
        `ANOMALIE_${a.circuit}`,
        a.delegation,
        '',
        '',
        a.entityCode,
        '',
        p.lat ?? '',
        p.lon ?? '',
        p.mimeType,
        p.sizeBytes || 0,
        p.capturedAt,
        a.createdBy,
        'NON',
      ]
        .map((c) => escapeCsvCell(c, sep))
        .join(sep)
    );
  }
  return rows.join('\n');
}

// PRJ WKT ESRI authentique
const PRJ_WKT: Record<CrsCode, string> = {
  'EPSG:4326':
    'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]',
  'EPSG:32628':
    'PROJCS["WGS_1984_UTM_Zone_28N",GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",500000.0],PARAMETER["False_Northing",0.0],PARAMETER["Central_Meridian",-15.0],PARAMETER["Scale_Factor",0.9996],PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]',
};

function encodeDbf(records: Record<string, string>[], fields: { name: string; len: number }[]): Uint8Array {
  const recLen = 1 + fields.reduce((s, f) => s + f.len, 0);
  const headerLen = 32 + fields.length * 32 + 1;
  const buf = new ArrayBuffer(headerLen + records.length * recLen + 1);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  const enc = new TextEncoder();

  view.setUint8(0, 3); // dBASE III
  const now = new Date();
  view.setUint8(1, now.getFullYear() - 1900);
  view.setUint8(2, now.getMonth() + 1);
  view.setUint8(3, now.getDate());
  view.setUint32(4, records.length, true);
  view.setUint16(8, headerLen, true);
  view.setUint16(10, recLen, true);

  let off = 32;
  for (const f of fields) {
    const nm = enc.encode(f.name.slice(0, 10));
    bytes.set(nm, off);
    view.setUint8(off + 11, 0x43); // 'C'
    view.setUint8(off + 16, f.len);
    off += 32;
  }
  view.setUint8(off, 0x0d);
  off += 1;

  for (const r of records) {
    view.setUint8(off, 0x20);
    off += 1;
    for (const f of fields) {
      const val = enc.encode(String(r[f.name] ?? '')).slice(0, f.len);
      bytes.fill(0x20, off, off + f.len);
      bytes.set(val, off);
      off += f.len;
    }
  }
  view.setUint8(off, 0x1a);
  return bytes;
}

// Génère un véritable Shapefile ESRI binaire (.shp + .shx + .dbf + .prj + .cpg) zippé pour Points et Polylines
export async function buildShapefileZip(
  entities: NetworkEntity[],
  crs: CrsCode = 'EPSG:4326'
): Promise<Uint8Array> {
  const zip = new JSZip();
  const polygons = entities.filter((e) => e.geometryType === 'Polygon' && Array.isArray(e.coords) && e.coords.length >= 3);
  const polyIds = new Set(polygons.map((e) => e.id));
  const points = entities.filter((e) => !polyIds.has(e.id) && OBJECT_TYPE_MAP[e.type]?.geom === 'Point');
  const lines = entities.filter((e) => !polyIds.has(e.id) && OBJECT_TYPE_MAP[e.type]?.geom === 'LineString');
  const fields = [
    { name: 'ID_OBJET', len: 24 },
    { name: 'GLOBALID', len: 38 },
    { name: 'TYPE', len: 18 },
    { name: 'DELEG', len: 10 },
    { name: 'LIBELLE', len: 48 },
    { name: 'ETAT', len: 16 },
    { name: 'AUTEUR', len: 24 },
  ];

  const writeHeader = (view: DataView, byteLen: number, shapeType: number, bbox: [number, number, number, number]) => {
    view.setInt32(0, 9994, false);
    view.setInt32(24, byteLen / 2, false);
    view.setInt32(28, 1000, true);
    view.setInt32(32, shapeType, true);
    view.setFloat64(36, bbox[0], true);
    view.setFloat64(44, bbox[1], true);
    view.setFloat64(52, bbox[2], true);
    view.setFloat64(60, bbox[3], true);
  };

  if (points.length > 0) {
    const shpLen = 100 + points.length * 28;
    const shxLen = 100 + points.length * 8;
    const shp = new DataView(new ArrayBuffer(shpLen));
    const shx = new DataView(new ArrayBuffer(shxLen));
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const recs: Record<string, string>[] = [];
    points.forEach((e, i) => {
      const [x, y] = projectLonLat(e.lon, e.lat, crs);
      minX = Math.min(minX, x); minY = Math.min(minY, y);
      maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
      const off = 100 + i * 28;
      shp.setInt32(off, i + 1, false);
      shp.setInt32(off + 4, 10, false); // 20 bytes = 10 16-bit words
      shp.setInt32(off + 8, 1, true); // Point
      shp.setFloat64(off + 12, x, true);
      shp.setFloat64(off + 20, y, true);
      shx.setInt32(100 + i * 8, off / 2, false);
      shx.setInt32(100 + i * 8 + 4, 10, false);
      recs.push({
        ID_OBJET: e.code, GLOBALID: e.globalId, TYPE: e.type, DELEG: e.delegation,
        LIBELLE: e.label, ETAT: String(e.attrs?.etatConstate || ''), AUTEUR: e.createdBy,
      });
    });
    writeHeader(shp, shpLen, 1, [minX, minY, maxX, maxY]);
    writeHeader(shx, shxLen, 1, [minX, minY, maxX, maxY]);
    zip.file('rgcs_points.shp', new Uint8Array(shp.buffer));
    zip.file('rgcs_points.shx', new Uint8Array(shx.buffer));
    zip.file('rgcs_points.dbf', encodeDbf(recs, fields));
    zip.file('rgcs_points.prj', PRJ_WKT[crs]);
    zip.file('rgcs_points.cpg', 'UTF-8');
  }

  if (lines.length > 0) {
    const geomList = lines.map((e) => {
      const raw = Array.isArray(e.coords) && e.coords.length >= 2
        ? e.coords
        : [[e.lat, e.lon], [e.lat, e.lon + 0.0001]] as [number, number][];
      return raw.map(([lat, lon]) => projectLonLat(lon, lat, crs));
    });
    const contentSizes = geomList.map((pts) => 4 + 32 + 4 + 4 + 4 + pts.length * 16);
    const shpLen = 100 + contentSizes.reduce((s, c) => s + 8 + c, 0);
    const shxLen = 100 + lines.length * 8;
    const shp = new DataView(new ArrayBuffer(shpLen));
    const shx = new DataView(new ArrayBuffer(shxLen));
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    let off = 100;
    const recs: Record<string, string>[] = [];
    lines.forEach((e, i) => {
      const pts = geomList[i];
      let b0 = Infinity, b1 = Infinity, b2 = -Infinity, b3 = -Infinity;
      pts.forEach(([x, y]) => {
        b0 = Math.min(b0, x); b1 = Math.min(b1, y); b2 = Math.max(b2, x); b3 = Math.max(b3, y);
        minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
      });
      const cLen = contentSizes[i];
      shp.setInt32(off, i + 1, false);
      shp.setInt32(off + 4, cLen / 2, false);
      shx.setInt32(100 + i * 8, off / 2, false);
      shx.setInt32(100 + i * 8 + 4, cLen / 2, false);
      shp.setInt32(off + 8, 3, true); // PolyLine
      shp.setFloat64(off + 12, b0, true);
      shp.setFloat64(off + 20, b1, true);
      shp.setFloat64(off + 28, b2, true);
      shp.setFloat64(off + 36, b3, true);
      shp.setInt32(off + 44, 1, true); // numParts
      shp.setInt32(off + 48, pts.length, true); // numPoints
      shp.setInt32(off + 52, 0, true); // part 0
      pts.forEach(([x, y], pi) => {
        shp.setFloat64(off + 56 + pi * 16, x, true);
        shp.setFloat64(off + 64 + pi * 16, y, true);
      });
      off += 8 + cLen;
      recs.push({
        ID_OBJET: e.code, GLOBALID: e.globalId, TYPE: e.type, DELEG: e.delegation,
        LIBELLE: e.label, ETAT: String(e.attrs?.etatConstate || ''), AUTEUR: e.createdBy,
      });
    });
    writeHeader(shp, shpLen, 3, [minX, minY, maxX, maxY]);
    writeHeader(shx, shxLen, 3, [minX, minY, maxX, maxY]);
    zip.file('rgcs_lignes.shp', new Uint8Array(shp.buffer));
    zip.file('rgcs_lignes.shx', new Uint8Array(shx.buffer));
    zip.file('rgcs_lignes.dbf', encodeDbf(recs, fields));
    zip.file('rgcs_lignes.prj', PRJ_WKT[crs]);
    zip.file('rgcs_lignes.cpg', 'UTF-8');
  }

  if (polygons.length > 0) {
    const geomList = polygons.map((e) => {
      const pts = (e.coords || []).map(([lat, lon]) => projectLonLat(lon, lat, crs));
      if (pts.length >= 3 && (pts[0][0] !== pts[pts.length - 1][0] || pts[0][1] !== pts[pts.length - 1][1])) {
        pts.push([...pts[0]] as [number, number]);
      }
      return pts;
    });
    const contentSizes = geomList.map((pts) => 4 + 32 + 4 + 4 + 4 + pts.length * 16);
    const shpLen = 100 + contentSizes.reduce((s, c) => s + 8 + c, 0);
    const shxLen = 100 + polygons.length * 8;
    const shp = new DataView(new ArrayBuffer(shpLen));
    const shx = new DataView(new ArrayBuffer(shxLen));
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    let off = 100;
    const recs: Record<string, string>[] = [];
    polygons.forEach((e, i) => {
      const pts = geomList[i];
      let b0 = Infinity, b1 = Infinity, b2 = -Infinity, b3 = -Infinity;
      pts.forEach(([x, y]) => {
        b0 = Math.min(b0, x); b1 = Math.min(b1, y); b2 = Math.max(b2, x); b3 = Math.max(b3, y);
        minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
      });
      const cLen = contentSizes[i];
      shp.setInt32(off, i + 1, false);
      shp.setInt32(off + 4, cLen / 2, false);
      shx.setInt32(100 + i * 8, off / 2, false);
      shx.setInt32(100 + i * 8 + 4, cLen / 2, false);
      shp.setInt32(off + 8, 5, true); // Polygon
      shp.setFloat64(off + 12, b0, true);
      shp.setFloat64(off + 20, b1, true);
      shp.setFloat64(off + 28, b2, true);
      shp.setFloat64(off + 36, b3, true);
      shp.setInt32(off + 44, 1, true);
      shp.setInt32(off + 48, pts.length, true);
      shp.setInt32(off + 52, 0, true);
      pts.forEach(([x, y], pi) => {
        shp.setFloat64(off + 56 + pi * 16, x, true);
        shp.setFloat64(off + 64 + pi * 16, y, true);
      });
      off += 8 + cLen;
      recs.push({
        ID_OBJET: e.code, GLOBALID: e.globalId, TYPE: e.type, DELEG: e.delegation,
        LIBELLE: e.label, ETAT: String(e.attrs?.etatConstate || ''), AUTEUR: e.createdBy,
      });
    });
    writeHeader(shp, shpLen, 5, [minX, minY, maxX, maxY]);
    writeHeader(shx, shxLen, 5, [minX, minY, maxX, maxY]);
    zip.file('rgcs_polygones.shp', new Uint8Array(shp.buffer));
    zip.file('rgcs_polygones.shx', new Uint8Array(shx.buffer));
    zip.file('rgcs_polygones.dbf', encodeDbf(recs, fields));
    zip.file('rgcs_polygones.prj', PRJ_WKT[crs]);
    zip.file('rgcs_polygones.cpg', 'UTF-8');
  }

  return zip.generateAsync({ type: 'uint8array' });
}

export function normalizeDelegationInput(raw: unknown): DelegationCode {
  const s = String(raw || '').toLowerCase();
  if (s.includes('drco') || s.includes('thi') || s.includes('mbour') || s.includes('ouest')) return 'DRCO';
  if (s.includes('drce') || s.includes('kaolack') || s.includes('fatick') || s.includes('est')) return 'DRCE';
  if (s.includes('drn') || s.includes('nord') || s.includes('saint') || s.includes('louga')) return 'DRN';
  if (s.includes('drs') || s.includes('sud') || s.includes('ziguinchor') || s.includes('kolda')) return 'DRS';
  return 'Dakar';
}

export function parseCsvLines(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '').trim();
  if (!clean) return [];
  const firstLine = clean.split(/\r?\n/)[0];
  const sep = (firstLine.match(/;/g) || []).length >= (firstLine.match(/,/g) || []).length ? ';' : ',';
  return clean.split(/\r?\n/).map((line) => {
    const out: string[] = [];
    let cur = '';
    let inQ = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i += 1; }
      else if (ch === '"') inQ = !inQ;
      else if (ch === sep && !inQ) { out.push(cur.trim()); cur = ''; }
      else cur += ch;
    }
    out.push(cur.trim());
    return out;
  });
}

export function parseImportedEntities(
  fileName: string,
  text: string,
  actor = 'import.sig',
  inputCrs: CrsCode = 'EPSG:4326',
  defaultType: ObjectTypeKey = 'POSTE_HTA_BT'
): NetworkEntity[] {
  const now = new Date().toISOString();
  const out: NetworkEntity[] = [];
  const toLatLon = (a: number, b: number): [number, number] => {
    if (inputCrs === 'EPSG:32628' || Math.abs(a) > 1000) {
      const [lon, lat] = utm28nToWgs84(a, b);
      return [lat, lon];
    }
    return [b, a];
  };

  if (fileName.toLowerCase().endsWith('.geojson') || fileName.toLowerCase().endsWith('.json') || text.trim().startsWith('{')) {
    const json = JSON.parse(text) as {
      features?: {
        geometry?: { type: string; coordinates: unknown };
        properties?: Record<string, unknown>;
      }[];
    };
    const validTypes = new Set(Object.keys(OBJECT_TYPE_MAP));
    for (const [idx, f] of (json.features || []).entries()) {
      const g = f.geometry;
      if (!g || !g.type) continue;
      let lat = 0;
      let lon = 0;
      let coords: [number, number][] | undefined;
      let coordsZ: (number | null)[] | undefined;
      let altitudeM: number | null = null;
      let geometryType: 'Point' | 'LineString' | 'Polygon' | undefined;

      if (g.type === 'Point' && Array.isArray(g.coordinates) && g.coordinates.length >= 2) {
        const [x, y, z] = g.coordinates as number[];
        [lat, lon] = toLatLon(Number(x), Number(y));
        if (typeof z === 'number' && Number.isFinite(z)) altitudeM = z;
      } else if (g.type === 'LineString' && Array.isArray(g.coordinates) && g.coordinates.length >= 2) {
        const arr = g.coordinates as number[][];
        coords = arr.map((pt) => toLatLon(Number(pt[0]), Number(pt[1])));
        if (arr.some((pt) => typeof pt[2] === 'number' && Number.isFinite(pt[2]))) {
          coordsZ = arr.map((pt) => (typeof pt[2] === 'number' && Number.isFinite(pt[2]) ? pt[2] : null));
          altitudeM = coordsZ.find((z) => z !== null) ?? null;
        }
        const mid = coords[Math.floor(coords.length / 2)];
        lat = mid[0];
        lon = mid[1];
        geometryType = 'LineString';
      } else if (g.type === 'MultiLineString' && Array.isArray(g.coordinates) && g.coordinates.length > 0) {
        const first = (g.coordinates as number[][][])[0];
        if (!Array.isArray(first) || first.length < 2) continue;
        coords = first.map((pt) => toLatLon(Number(pt[0]), Number(pt[1])));
        const mid = coords[Math.floor(coords.length / 2)];
        lat = mid[0];
        lon = mid[1];
        geometryType = 'LineString';
      } else if (g.type === 'Polygon' && Array.isArray(g.coordinates) && g.coordinates.length > 0) {
        const ring = (g.coordinates as number[][][])[0];
        if (!Array.isArray(ring) || ring.length < 3) continue;
        coords = ring.map((pt) => toLatLon(Number(pt[0]), Number(pt[1])));
        if (coords.length > 3 && coords[0][0] === coords[coords.length - 1][0] && coords[0][1] === coords[coords.length - 1][1]) {
          coords.pop();
        }
        if (ring.some((pt) => typeof pt[2] === 'number' && Number.isFinite(pt[2]))) {
          coordsZ = ring.slice(0, coords.length).map((pt) => (typeof pt[2] === 'number' && Number.isFinite(pt[2]) ? pt[2] : null));
          altitudeM = coordsZ.find((z) => z !== null) ?? null;
        }
        lat = coords.reduce((s, c) => s + c[0], 0) / coords.length;
        lon = coords.reduce((s, c) => s + c[1], 0) / coords.length;
        geometryType = 'Polygon';
      } else {
        continue;
      }

      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      const p = f.properties || {};
      const rawType = String(p.TYPE_OBJET || p.type || defaultType).trim();
      const entityType: ObjectTypeKey = (validTypes.has(rawType) ? rawType : defaultType) as ObjectTypeKey;
      const prefix = OBJECT_TYPE_MAP[entityType]?.prefix || 'OBJ';
      const id = String(p.CODE || p.code || p.ID_OBJET || (entityType === 'POSTE_HTA_BT' ? p.ID_POSTE : '') || p.id || p.OBJECTID || `${prefix}-IMP-${idx + 1}`);
      const delegation = normalizeDelegationInput(p.DELEGATION || p.delegation);
      const rawOid = p.OBJECTID ?? p.objectId;
      const objectId = rawOid !== undefined && rawOid !== null && Number.isFinite(Number(rawOid)) ? Number(rawOid) : undefined;
      const rawParent = p.PARENT_ID ?? p.parentId ?? (entityType === 'DEPART_BT' ? p.ID_POSTE : null);
      const parentId = entityType === 'POSTE_HTA_BT' || entityType === 'SOURCE_ISOLEE'
        ? null
        : (rawParent ? String(rawParent) : null);

      const attrs: Record<string, unknown> = entityType === 'POSTE_HTA_BT'
        ? {
            agence: String(p.AGENCE || p.agence || ''),
            sd: String(p.SD || p.sd || ''),
            typePoste: String(p.TYPE_POSTE || p.typePoste || 'Cabine maçonnée'),
            puissanceKva: Number(p.PUISSANCE_KVA || p.puissanceKva || 250),
            etatConstate: String(p.ETAT || p.etatConstate || 'Bon'),
            statut: String(p.STATUT || p.statut || 'Importé Senelec'),
          }
        : {
            etatConstate: String(p.ETAT || p.etatConstate || 'Bon'),
            ...(p.NUMERO_SERIE || p.numeroSerie ? { numeroSerie: String(p.NUMERO_SERIE || p.numeroSerie) } : {}),
            ...(p.PHASE || p.phase ? { phase: String(p.PHASE || p.phase) } : {}),
            ...(p.SECTION || p.section ? { section: String(p.SECTION || p.section) } : {}),
            ...(p.MODE_POSE || p.modePose ? { modePose: String(p.MODE_POSE || p.modePose) } : {}),
            ...(p.TYPE_COMPTEUR || p.typeCompteur ? { typeCompteur: String(p.TYPE_COMPTEUR || p.typeCompteur) } : {}),
            ...(p.NIVEAU_TENSION || p.niveauTension ? { niveauTension: String(p.NIVEAU_TENSION || p.niveauTension) } : {}),
            ...(p.ETIQUETTE || p.etiquette ? { etiquette: String(p.ETIQUETTE || p.etiquette) } : {}),
            ...(p.QUARTIER || p.quartier ? { quartier: String(p.QUARTIER || p.quartier) } : {}),
            ...(p.ID_POSTE ? { idPoste: String(p.ID_POSTE) } : {}),
            ...(p.ID_DEPART ? { idDepart: String(p.ID_DEPART) } : {}),
          };

      const rawAtt = String(p.STATUT_RATTACHEMENT || p.attachmentStatus || 'CONFIRME');
      const attachmentStatus = rawAtt === 'A_CONFIRMER' ? 'A_CONFIRMER' : 'CONFIRME';
      out.push({
        id,
        globalId: String(p.GlobalID || p.globalId || generateGlobalId()),
        objectId,
        code: String(p.CODE || p.code || id),
        type: entityType,
        label: String(p.LIBELLE || p.libelle || p.nom || p.name || `${OBJECT_TYPE_MAP[entityType]?.label || entityType} ${id}`),
        delegation,
        sd: String(p.SD || p.sd || ''),
        parentId,
        attachmentStatus,
        ...(geometryType ? { geometryType } : {}),
        lat,
        lon,
        ...(altitudeM !== null ? { altitudeM } : {}),
        ...(coords ? { coords } : {}),
        ...(coordsZ ? { coordsZ } : {}),
        precisionGps: Number(p.PRECISION_GPS ?? p.precisionGps ?? 2.0),
        gnssMeta: { precisionM: Number(p.PRECISION_GPS ?? p.precisionGps ?? 2.0), source: 'GEOLOCATION' },
        photoId: null,
        createdAt: String(p.CREATED_AT || now),
        createdBy: String(p.CREATED_BY || actor),
        updatedAt: String(p.UPDATED_AT || now),
        updatedBy: actor,
        reviewStatus: 'NON_REVU',
        version: Number(p.VERSION ?? p.version ?? 1) || 1,
        attrs,
      });
    }
    return out;
  }

  const rows = parseCsvLines(text);
  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.toLowerCase().trim());
  const findCol = (names: string[]) => headers.findIndex((h) => names.some((n) => h.includes(n)));
  const iId = findCol(['id_poste', 'id', 'code']);
  const iNom = findCol(['libelle', 'nom', 'name', 'label']);
  const iDel = findCol(['deleg']);
  const iSd = findCol(['sd', 'secteur']);
  const iLat = findCol(['lat', 'y']);
  const iLon = findCol(['lon', 'lng', 'x']);
  for (let r = 1; r < rows.length; r += 1) {
    const row = rows[r];
    const vLat = Number((row[iLat] || '').replace(',', '.'));
    const vLon = Number((row[iLon] || '').replace(',', '.'));
    if (!Number.isFinite(vLat) || !Number.isFinite(vLon)) continue;
    const [lat, lon] = inputCrs === 'EPSG:32628' ? toLatLon(vLon, vLat) : [vLat, vLon];
    const id = (iId >= 0 && row[iId]) || `PST-CSV-${r}`;
    out.push({
      id,
      globalId: generateGlobalId(),
      code: id,
      type: 'POSTE_HTA_BT',
      label: (iNom >= 0 && row[iNom]) || `Poste ${id}`,
      delegation: normalizeDelegationInput(iDel >= 0 ? row[iDel] : ''),
      sd: iSd >= 0 ? row[iSd] : '',
      parentId: null,
      attachmentStatus: 'CONFIRME',
      lat,
      lon,
      precisionGps: 2.0,
      photoId: null,
      createdAt: now,
      createdBy: actor,
      updatedAt: now,
      updatedBy: actor,
      reviewStatus: 'NON_REVU',
      version: 1,
      attrs: { sd: iSd >= 0 ? row[iSd] : '', typePoste: 'Cabine maçonnée', puissanceKva: 250, etatConstate: 'Bon' },
    });
  }
  return out;
}

export function parseImportedPostes(
  fileName: string,
  text: string,
  actor = 'import.sig',
  inputCrs: CrsCode = 'EPSG:4326'
): NetworkEntity[] {
  return parseImportedEntities(fileName, text, actor, inputCrs, 'POSTE_HTA_BT');
}

export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadTextFile(filename: string, content: string, mime = 'text/plain;charset=utf-8'): void {
  downloadBlob(filename, new Blob([content], { type: mime }));
}
