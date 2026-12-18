import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import proj4 from 'proj4';

const execFileAsync = promisify(execFile);

proj4.defs('EPSG:32628', '+proj=utm +zone=28 +datum=WGS84 +units=m +no_defs +type=crs');
proj4.defs('EPSG:4326', '+proj=longlat +datum=WGS84 +no_defs +type=crs');

const WKT_4326 =
  'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]]';
const WKT_32628 =
  'PROJCS["WGS 84 / UTM zone 28N",GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["latitude_of_origin",0],PARAMETER["central_meridian",-15],PARAMETER["scale_factor",0.9996],PARAMETER["false_easting",500000],PARAMETER["false_northing",0],UNIT["metre",1]]';

function projectCoord(lon, lat, srid) {
  if (srid === 32628) {
    const [x, y] = proj4('EPSG:4326', 'EPSG:32628', [lon, lat]);
    return [x, y];
  }
  return [lon, lat];
}

// Encode OGC GeoPackage Binary Geometry (Header "GP" v0 + ISO WKB little-endian)
function encodeGpkgPoint(x, y, srid) {
  const buf = Buffer.alloc(8 + 21);
  buf.write('GP', 0, 'ascii');
  buf.writeUInt8(0, 2); // version 0
  buf.writeUInt8(0b00000001, 3); // standard binary, no envelope, non-empty, little-endian
  buf.writeInt32LE(srid, 4);
  buf.writeUInt8(1, 8); // WKB NDR
  buf.writeUInt32LE(1, 9); // Point
  buf.writeDoubleLE(x, 13);
  buf.writeDoubleLE(y, 21);
  return buf;
}

function encodeGpkgLineString(pts, srid) {
  const buf = Buffer.alloc(8 + 9 + pts.length * 16);
  buf.write('GP', 0, 'ascii');
  buf.writeUInt8(0, 2);
  buf.writeUInt8(0b00000001, 3);
  buf.writeInt32LE(srid, 4);
  buf.writeUInt8(1, 8); // WKB NDR
  buf.writeUInt32LE(2, 9); // LineString
  buf.writeUInt32LE(pts.length, 13);
  let off = 17;
  for (const [x, y] of pts) {
    buf.writeDoubleLE(x, off);
    buf.writeDoubleLE(y, off + 8);
    off += 16;
  }
  return buf;
}

function encodeGpkgPolygon(pts, srid) {
  const ring = [...pts];
  if (ring.length >= 3 && (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1])) {
    ring.push([...ring[0]]);
  }
  const buf = Buffer.alloc(8 + 13 + ring.length * 16);
  buf.write('GP', 0, 'ascii');
  buf.writeUInt8(0, 2);
  buf.writeUInt8(0b00000001, 3);
  buf.writeInt32LE(srid, 4);
  buf.writeUInt8(1, 8); // WKB NDR
  buf.writeUInt32LE(3, 9); // Polygon
  buf.writeUInt32LE(1, 13); // numRings
  buf.writeUInt32LE(ring.length, 17); // numPoints
  let off = 21;
  for (const [x, y] of ring) {
    buf.writeDoubleLE(x, off);
    buf.writeDoubleLE(y, off + 8);
    off += 16;
  }
  return buf;
}

const LINE_TYPES = new Set(['DEPART_BT', 'TRONCON_BT', 'BRANCHEMENT']);

// Génère un véritable fichier OGC GeoPackage 1.3 (.gpkg) compatible QGIS & ArcGIS Pro
export function buildGeoPackageBuffer(entities, crs = 'EPSG:4326') {
  const srid = crs === 'EPSG:32628' ? 32628 : 4326;
  const tmpFile = path.join(os.tmpdir(), `rgcs-${Date.now()}-${Math.random().toString(36).slice(2)}.gpkg`);
  const db = new DatabaseSync(tmpFile);
  try {
    db.exec('PRAGMA application_id = 0x47504B47;'); // 'GPKG'
    db.exec('PRAGMA user_version = 10300;'); // 1.3.0
    db.exec(`
      CREATE TABLE gpkg_spatial_ref_sys (
        srs_name TEXT NOT NULL,
        srs_id INTEGER NOT NULL PRIMARY KEY,
        organization TEXT NOT NULL,
        organization_coordsys_id INTEGER NOT NULL,
        definition TEXT NOT NULL,
        description TEXT
      );
      CREATE TABLE gpkg_contents (
        table_name TEXT NOT NULL PRIMARY KEY,
        data_type TEXT NOT NULL,
        identifier TEXT UNIQUE,
        description TEXT DEFAULT '',
        last_change DATETIME NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        min_x DOUBLE, min_y DOUBLE, max_x DOUBLE, max_y DOUBLE,
        srs_id INTEGER,
        CONSTRAINT fk_gc_r_srs_id FOREIGN KEY (srs_id) REFERENCES gpkg_spatial_ref_sys(srs_id)
      );
      CREATE TABLE gpkg_geometry_columns (
        table_name TEXT NOT NULL,
        column_name TEXT NOT NULL,
        geometry_type_name TEXT NOT NULL,
        srs_id INTEGER NOT NULL,
        z TINYINT NOT NULL,
        m TINYINT NOT NULL,
        CONSTRAINT pk_geom_cols PRIMARY KEY (table_name, column_name),
        CONSTRAINT fk_gc_tn FOREIGN KEY (table_name) REFERENCES gpkg_contents(table_name),
        CONSTRAINT fk_gc_srs FOREIGN KEY (srs_id) REFERENCES gpkg_spatial_ref_sys(srs_id)
      );
      CREATE TABLE gpkg_extensions (
        table_name TEXT,
        column_name TEXT,
        extension_name TEXT NOT NULL,
        definition TEXT NOT NULL,
        scope TEXT NOT NULL
      );
    `);

    const insSrs = db.prepare(
      'INSERT INTO gpkg_spatial_ref_sys (srs_name, srs_id, organization, organization_coordsys_id, definition, description) VALUES (?, ?, ?, ?, ?, ?)'
    );
    insSrs.run('Undefined cartesian SRS', -1, 'NONE', -1, 'undefined', 'undefined cartesian');
    insSrs.run('Undefined geographic SRS', 0, 'NONE', 0, 'undefined', 'undefined geographic');
    insSrs.run('WGS 84 geodetic', 4326, 'EPSG', 4326, WKT_4326, 'WGS 84');
    insSrs.run('WGS 84 / UTM zone 28N', 32628, 'EPSG', 32628, WKT_32628, 'Senegal UTM 28N');

    const createLayerTable = (tableName) => {
      db.exec(`
        CREATE TABLE ${tableName} (
          fid INTEGER PRIMARY KEY AUTOINCREMENT,
          geom BLOB,
          global_id TEXT NOT NULL,
          id_objet TEXT NOT NULL,
          type_objet TEXT NOT NULL,
          libelle TEXT,
          delegation TEXT,
          sd TEXT,
          parent_id TEXT,
          statut_rattachement TEXT,
          precision_gnss_m REAL,
          etat_constate TEXT,
          creator TEXT,
          creation_date TEXT,
          editor TEXT,
          edit_date TEXT,
          attrs_json TEXT
        );
      `);
    };

    const hasPolygons = entities.some((e) => e.geometryType === 'Polygon' && Array.isArray(e.coords) && e.coords.length >= 3);
    createLayerTable('rgcs_points');
    createLayerTable('rgcs_lignes');
    if (hasPolygons) createLayerTable('rgcs_polygones');

    const insPt = db.prepare(`
      INSERT INTO rgcs_points (geom, global_id, id_objet, type_objet, libelle, delegation, sd, parent_id, statut_rattachement, precision_gnss_m, etat_constate, creator, creation_date, editor, edit_date, attrs_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insLn = db.prepare(`
      INSERT INTO rgcs_lignes (geom, global_id, id_objet, type_objet, libelle, delegation, sd, parent_id, statut_rattachement, precision_gnss_m, etat_constate, creator, creation_date, editor, edit_date, attrs_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insPg = hasPolygons
      ? db.prepare(`
          INSERT INTO rgcs_polygones (geom, global_id, id_objet, type_objet, libelle, delegation, sd, parent_id, statut_rattachement, precision_gnss_m, etat_constate, creator, creation_date, editor, edit_date, attrs_json)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
      : null;

    const bboxPt = [Infinity, Infinity, -Infinity, -Infinity];
    const bboxLn = [Infinity, Infinity, -Infinity, -Infinity];
    const bboxPg = [Infinity, Infinity, -Infinity, -Infinity];
    const expand = (b, x, y) => {
      if (x < b[0]) b[0] = x;
      if (y < b[1]) b[1] = y;
      if (x > b[2]) b[2] = x;
      if (y > b[3]) b[3] = y;
    };

    for (const e of entities) {
      const attrs = e.attrs || {};
      const isPoly = insPg && e.geometryType === 'Polygon' && Array.isArray(e.coords) && e.coords.length >= 3;
      if (isPoly) {
        const pts = e.coords.map(([lat, lon]) => {
          const p = projectCoord(lon, lat, srid);
          expand(bboxPg, p[0], p[1]);
          return p;
        });
        insPg.run(
          encodeGpkgPolygon(pts, srid),
          e.globalId || e.id, e.code || e.id, e.type, e.label || '', e.delegation || '',
          e.sd || attrs.sd || '', e.parentId || null, e.attachmentStatus || 'CONFIRME',
          Number(e.precisionGps) || 0, attrs.etatConstate || '', e.createdBy || '',
          e.createdAt || '', e.updatedBy || '', e.updatedAt || '', JSON.stringify(attrs)
        );
      } else if (LINE_TYPES.has(e.type) || e.geometryType === 'LineString') {
        const raw = Array.isArray(e.coords) && e.coords.length >= 2
          ? e.coords
          : [[e.lat, e.lon], [e.lat, e.lon + 0.0001]];
        const pts = raw.map(([lat, lon]) => {
          const p = projectCoord(lon, lat, srid);
          expand(bboxLn, p[0], p[1]);
          return p;
        });
        insLn.run(
          encodeGpkgLineString(pts, srid),
          e.globalId || e.id, e.code || e.id, e.type, e.label || '', e.delegation || '',
          e.sd || attrs.sd || '', e.parentId || null, e.attachmentStatus || 'CONFIRME',
          Number(e.precisionGps) || 0, attrs.etatConstate || '', e.createdBy || '',
          e.createdAt || '', e.updatedBy || '', e.updatedAt || '', JSON.stringify(attrs)
        );
      } else {
        const [x, y] = projectCoord(e.lon, e.lat, srid);
        expand(bboxPt, x, y);
        insPt.run(
          encodeGpkgPoint(x, y, srid),
          e.globalId || e.id, e.code || e.id, e.type, e.label || '', e.delegation || '',
          e.sd || attrs.sd || '', e.parentId || null, e.attachmentStatus || 'CONFIRME',
          Number(e.precisionGps) || 0, attrs.etatConstate || '', e.createdBy || '',
          e.createdAt || '', e.updatedBy || '', e.updatedAt || '', JSON.stringify(attrs)
        );
      }
    }

    const fin = (b) => (Number.isFinite(b[0]) ? b : [null, null, null, null]);
    const bp = fin(bboxPt);
    const bl = fin(bboxLn);
    const now = new Date().toISOString();
    const insCont = db.prepare(
      'INSERT INTO gpkg_contents (table_name, data_type, identifier, description, last_change, min_x, min_y, max_x, max_y, srs_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    insCont.run('rgcs_points', 'features', 'RGCS Points', 'Ouvrages ponctuels RGCS Senelec', now, bp[0], bp[1], bp[2], bp[3], srid);
    insCont.run('rgcs_lignes', 'features', 'RGCS Lignes', 'Tronçons et branchements RGCS Senelec', now, bl[0], bl[1], bl[2], bl[3], srid);
    if (hasPolygons) {
      const bg = fin(bboxPg);
      insCont.run('rgcs_polygones', 'features', 'RGCS Polygones', 'Emprises polygonales RGCS Senelec', now, bg[0], bg[1], bg[2], bg[3], srid);
    }

    const insGc = db.prepare(
      'INSERT INTO gpkg_geometry_columns (table_name, column_name, geometry_type_name, srs_id, z, m) VALUES (?, ?, ?, ?, ?, ?)'
    );
    insGc.run('rgcs_points', 'geom', 'POINT', srid, 0, 0);
    insGc.run('rgcs_lignes', 'geom', 'LINESTRING', srid, 0, 0);
    if (hasPolygons) insGc.run('rgcs_polygones', 'geom', 'POLYGON', srid, 0, 0);
  } finally {
    db.close();
  }
  const buffer = fs.readFileSync(tmpFile);
  fs.unlinkSync(tmpFile);
  return buffer;
}

// Génère un conteneur MBTiles 1.3 valide (métadonnées + tuiles optionnelles) pour tablettes hors-ligne
export function buildMbTilesBuffer({ name, bounds, minZoom = 12, maxZoom = 16, tiles = [] }) {
  const tmpFile = path.join(os.tmpdir(), `rgcs-${Date.now()}-${Math.random().toString(36).slice(2)}.mbtiles`);
  const db = new DatabaseSync(tmpFile);
  try {
    db.exec('PRAGMA application_id = 0x4D504258;');
    db.exec(`
      CREATE TABLE metadata (name TEXT PRIMARY KEY, value TEXT);
      CREATE TABLE tiles (zoom_level INTEGER, tile_column INTEGER, tile_row INTEGER, tile_data BLOB);
      CREATE UNIQUE INDEX tile_index ON tiles (zoom_level, tile_column, tile_row);
    `);
    const insM = db.prepare('INSERT INTO metadata (name, value) VALUES (?, ?)');
    insM.run('name', name || 'RGCS Offline Pack');
    insM.run('format', 'png');
    insM.run('bounds', bounds.join(','));
    insM.run('minzoom', String(minZoom));
    insM.run('maxzoom', String(maxZoom));
    insM.run('type', 'baselayer');
    insM.run('version', '1.3');
    const insT = db.prepare('INSERT OR REPLACE INTO tiles (zoom_level, tile_column, tile_row, tile_data) VALUES (?, ?, ?, ?)');
    for (const t of tiles) {
      insT.run(t.z, t.x, t.y, t.data);
    }
  } finally {
    db.close();
  }
  const buf = fs.readFileSync(tmpFile);
  fs.unlinkSync(tmpFile);
  return buf;
}

// Vérifie la présence d'ogr2ogr et exporte en File Geodatabase (.gdb zippé) si GDAL est installé
export async function exportFileGeodatabaseViaGdal(entities, crs = 'EPSG:4326') {
  try {
    await execFileAsync('ogr2ogr', ['--version']);
  } catch {
    return {
      available: false,
      message: 'GDAL/ogr2ogr absent de cet hôte. Utilisez le service docker-compose (infra/gdal/export_gdb.sh) ou téléchargez le GeoPackage (.gpkg) nativement compatible ArcGIS Pro.',
    };
  }
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rgcs-gdb-'));
  const gpkgPath = path.join(workDir, 'rgcs.gpkg');
  const gdbPath = path.join(workDir, 'RGCS_Senelec.gdb');
  const zipPath = path.join(workDir, 'RGCS_Senelec.gdb.zip');
  try {
    fs.writeFileSync(gpkgPath, buildGeoPackageBuffer(entities, crs));
    await execFileAsync('ogr2ogr', ['-f', 'OpenFileGDB', gdbPath, gpkgPath]);
    await execFileAsync('zip', ['-r', '-q', zipPath, 'RGCS_Senelec.gdb'], { cwd: workDir });
    const buffer = fs.readFileSync(zipPath);
    return { available: true, buffer };
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

export function entitiesToGeoJsonServer(entities, crs = 'EPSG:4326') {
  const srid = crs === 'EPSG:32628' ? 32628 : 4326;
  const withZ = (xy, z) => (typeof z === 'number' && Number.isFinite(z) ? [xy[0], xy[1], z] : xy);
  const features = entities.map((e) => {
    const zVal = e.altitudeM ?? e.gnssMeta?.altitudeM ?? null;
    const isPoly = e.geometryType === 'Polygon' && Array.isArray(e.coords) && e.coords.length >= 3;
    const isLine = !isPoly && (LINE_TYPES.has(e.type) || e.geometryType === 'LineString');
    let geometry;
    if (isPoly) {
      const ring = e.coords.map(([lat, lon], i) => withZ(projectCoord(lon, lat, srid), e.coordsZ?.[i] ?? zVal));
      if (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1]) ring.push([...ring[0]]);
      geometry = { type: 'Polygon', coordinates: [ring] };
    } else if (isLine) {
      const raw = Array.isArray(e.coords) && e.coords.length >= 2 ? e.coords : [[e.lat, e.lon], [e.lat, e.lon + 0.0001]];
      geometry = { type: 'LineString', coordinates: raw.map(([lat, lon], i) => withZ(projectCoord(lon, lat, srid), e.coordsZ?.[i] ?? zVal)) };
    } else {
      geometry = { type: 'Point', coordinates: withZ(projectCoord(e.lon, e.lat, srid), zVal) };
    }
    return {
      type: 'Feature',
      id: e.id,
      geometry,
      properties: {
        GlobalID: e.globalId,
        ID_OBJET: e.code || e.id,
        TYPE_OBJET: e.type,
        LIBELLE: e.label,
        DELEGATION: e.delegation,
        SD: e.sd || '',
        PARENT_ID: e.parentId,
        STATUT_RATTACHEMENT: e.attachmentStatus || 'CONFIRME',
        PRECISION_GNSS_M: e.precisionGps,
        Creator: e.createdBy,
        CreationDate: e.createdAt,
        Editor: e.updatedBy,
        EditDate: e.updatedAt,
        ...(e.attrs || {}),
      },
    };
  });
  return crs === 'EPSG:4326'
    ? { type: 'FeatureCollection', features }
    : { type: 'FeatureCollection', features, metadata: { srid: crs } };
}
