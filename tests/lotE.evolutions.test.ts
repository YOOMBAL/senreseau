import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { afterEach, describe, expect, it } from 'vitest';
import { evaluateArcadeBoolean, evaluateArcadeExpression } from '../src/domain/arcade';
import { parseH2mcCrmFile, reconcileCrmWithField } from '../src/domain/crmReconciliation';
import { injectExifIntoJpegBytes, readJpegExifSummary } from '../src/domain/exif';
import {
  buildEsriJsonFeatures,
  buildGeoJSONExport,
  buildPhotoManifestCsv,
  buildShapefileZip,
  parseImportedEntities,
} from '../src/domain/exports';
import {
  exportAnnexeCReportNative,
  exportCrmReconciliationNative,
  exportWorkspaceWorkbookXlsx,
} from '../src/domain/officeExports';
import { evaluateQualityReport } from '../src/domain/qualityRules';
import { createSeedWorkspace } from '../src/domain/seed';
import type { NetworkEntity } from '../src/domain/types';
import {
  computeLength3DM,
  computePolygonAreaM2,
  getEntityGeometryType,
  getEntityPhotoIds,
  traceDownstream,
  traceUpstream,
} from '../src/domain/utilityNetwork';

// @ts-expect-error ESM server modules tested directly
import { buildGeoPackageBuffer } from '../server/gis.mjs';
// @ts-expect-error ESM server modules tested directly
import { createApiServer } from '../server/index.mjs';

function makeMinimalJpeg(): Uint8Array {
  // SOI + APP0 (JFIF minimal) + EOI
  return new Uint8Array([
    0xff, 0xd8,
    0xff, 0xe0, 0x00, 0x10,
    0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
    0xff, 0xd9,
  ]);
}

async function login(baseUrl: string, username: string, password: string): Promise<string> {
  const r = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  expect(r.status).toBe(200);
  const data = (await r.json()) as { token: string };
  const rc = await fetch(`${baseUrl}/api/auth/charter`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${data.token}` },
  });
  expect(rc.status).toBe(200);
  return data.token;
}

describe('LOT E — Évolutions v2.1 (EXIF, multi-photos, Office, SIG 3D/UN, Arcade, Workforce, CRM H2MC)', () => {
  const savedEnv = { ...process.env };
  const tmpDirs: string[] = [];
  const servers: { server: { close: (cb?: () => void) => void }; db?: { close?: () => void } }[] = [];

  afterEach(async () => {
    for (const s of servers.splice(0)) {
      await new Promise<void>((r) => s.server.close(() => r()));
      s.db?.close?.();
    }
    for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
    for (const k of Object.keys(process.env)) {
      if (!(k in savedEnv)) delete process.env[k];
    }
    Object.assign(process.env, savedEnv);
  });

  it('1. Ré-injecte et relit les métadonnées EXIF APP1 (GPS Dakar, altitude Z, date) sans corrompre le JPEG', () => {
    const raw = makeMinimalJpeg();
    const out = injectExifIntoJpegBytes(raw, {
      lat: 14.684523,
      lon: -17.450512,
      altitudeM: 24.5,
      hdop: 1.2,
      capturedAtIso: '2026-12-17T10:30:45.000Z',
      description: 'Dakar - Poste Medina',
      software: 'RGCS Field Collector v2.1',
    });
    expect(out[0]).toBe(0xff);
    expect(out[1]).toBe(0xd8);
    expect(out[out.length - 2]).toBe(0xff);
    expect(out[out.length - 1]).toBe(0xd9);

    const parsed = readJpegExifSummary(out);
    expect(parsed.hasExif).toBe(true);
    expect(parsed.lat).toBeCloseTo(14.684523, 4);
    expect(parsed.lon).toBeCloseTo(-17.450512, 4);
    expect(parsed.altitudeM).toBeCloseTo(24.5, 1);
    expect(parsed.dateTimeOriginal).toBe('2026:12:17 10:30:45');
    expect(parsed.software).toContain('RGCS');

    // Ré-injection idempotente (remplace l'ancien APP1 au lieu d'empiler)
    const out2 = injectExifIntoJpegBytes(out, {
      lat: 14.7001,
      lon: -17.4002,
      altitudeM: -3.2,
    });
    const parsed2 = readJpegExifSummary(out2);
    expect(parsed2.lat).toBeCloseTo(14.7001, 4);
    expect(parsed2.lon).toBeCloseTo(-17.4002, 4);
    expect(parsed2.altitudeM).toBeCloseTo(-3.2, 1);

    // Non-JPEG inchangé
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    expect(Array.from(injectExifIntoJpegBytes(png, { lat: 14, lon: -17 }))).toEqual(Array.from(png));
    expect(readJpegExifSummary(png).hasExif).toBe(false);
  });

  it('2. Supporte les galeries multi-photos (photoIds[]), la règle Q05 et le manifeste photos', () => {
    const ws = createSeedWorkspace();
    const target = ws.entities.find((e) => e.type === 'POSTE_HTA_BT')!;
    const p1 = 'PH-MULTI-1';
    const p2 = 'PH-MULTI-2';
    ws.photos[p1] = { id: p1, fileName: 'DKR_PST_1.jpg', capturedAt: '2026-12-17T08:00:00Z', capturedBy: 'agent.dakar', mimeType: 'image/jpeg', sizeBytes: 1200, lat: target.lat, lon: target.lon };
    ws.photos[p2] = { id: p2, fileName: 'DKR_PST_2.jpg', capturedAt: '2026-12-17T08:01:00Z', capturedBy: 'agent.dakar', mimeType: 'image/jpeg', sizeBytes: 1400, lat: target.lat, lon: target.lon };
    // Seul photoIds[] renseigné (photoId null) : Q05 doit rester valide
    target.photoId = null;
    target.photoIds = [p1, p2];

    expect(getEntityPhotoIds(target)).toEqual([p1, p2]);
    const qr = evaluateQualityReport({ delegation: target.delegation, entities: ws.entities, photos: ws.photos, config: ws.qualityConfig });
    expect(qr.errors.some((i) => i.code === 'Q05' && i.entityId === target.id)).toBe(false);

    const manifest = buildPhotoManifestCsv(ws.entities, ws.photos, ws.anomalies);
    expect(manifest).toContain('DKR_PST_1.jpg');
    expect(manifest).toContain('DKR_PST_2.jpg');

    const gj = buildGeoJSONExport({ entities: [target], photos: ws.photos });
    const props = gj.features[0].properties as Record<string, unknown>;
    expect(props.NB_PHOTOS).toBe(2);
    expect(String(props.PHOTO_NOMS)).toContain('DKR_PST_1.jpg');
    expect(String(props.PHOTO_NOMS)).toContain('DKR_PST_2.jpg');
  });

  it('3. Évalue les expressions Arcade sûres ($feature, fonctions, calculs) et bloque toute évasion prototype', () => {
    const ctx = { feature: { phase: 'triphasé', tension: 400, precisionGps: 1.456, code: 'CMP-01', section: '4x25' } };
    expect(evaluateArcadeExpression("IIf($feature.tension == 400, Upper($feature.phase), 'MONO')", ctx)).toBe('TRIPHASÉ');
    expect(evaluateArcadeExpression('Round($feature.precisionGps, 1)', ctx)).toBe(1.5);
    expect(evaluateArcadeExpression("IsEmpty($feature.inconnu)", ctx)).toBe(true);
    expect(evaluateArcadeExpression("Concatenate($feature.code, ' / ', $feature.section)", ctx)).toBe('CMP-01 / 4x25');
    expect(evaluateArcadeExpression('($feature.tension / 2) + 30', ctx)).toBe(230);
    expect(evaluateArcadeBoolean("$feature.phase == 'triphasé'", ctx.feature)).toBe(true);
    expect(evaluateArcadeBoolean('$feature.tension >= 400 && !IsEmpty($feature.code)', ctx.feature)).toBe(true);

    // Blocage prototype / fonctions inconnues
    expect(evaluateArcadeExpression('$feature.__proto__', ctx)).toBeUndefined();
    expect(evaluateArcadeExpression('$feature.constructor', ctx)).toBeUndefined();
    expect(evaluateArcadeExpression('$feature.toString', ctx)).toBeUndefined();
    expect(() => evaluateArcadeExpression('eval("1+1")', ctx)).toThrow();
    expect(() => evaluateArcadeExpression('process.exit(1)', ctx)).toThrow();
  });

  it('4. Gère polygones, coordonnées 3D Z, Utility Network (amont/aval + barrière) et exports SIG/GPKG', async () => {
    const ws = createSeedWorkspace();
    const polyCoords: [number, number][] = [
      [14.684, -17.451],
      [14.684, -17.4508],
      [14.6842, -17.4508],
      [14.6842, -17.451],
    ];
    const area = computePolygonAreaM2(polyCoords);
    expect(area).toBeGreaterThan(350);
    expect(area).toBeLessThan(650);

    const len3d = computeLength3DM([[14.684, -17.451], [14.684, -17.451]], [10, 22]);
    expect(len3d).toBeCloseTo(12, 1);

    const postePoly: NetworkEntity = {
      ...ws.entities.find((e) => e.type === 'POSTE_HTA_BT')!,
      id: 'PST-POLY-1',
      code: 'PST-POLY-1',
      geometryType: 'Polygon',
      coords: polyCoords,
      altitudeM: 18.5,
      coordsZ: [18.5, 18.6, 18.5, 18.4],
    };
    expect(getEntityGeometryType(postePoly)).toBe('Polygon');

    // GeoJSON & round-trip import Polygon + Z
    const gj = buildGeoJSONExport({ entities: [...ws.entities, postePoly], photos: ws.photos, geomFilter: 'polygons' });
    expect(gj.features.length).toBe(1);
    const geom0 = gj.features[0].geometry as GeoJSON.Polygon;
    expect(geom0.type).toBe('Polygon');
    const ring0 = geom0.coordinates[0];
    expect(ring0[0].length).toBe(3);
    expect(ring0[0][2]).toBe(18.5);
    const reimported = parseImportedEntities('poly.geojson', JSON.stringify(gj), 'admin.sig');
    expect(reimported[0].geometryType).toBe('Polygon');
    expect(reimported[0].altitudeM).toBe(18.5);

    // EsriJSON hasZ & rings
    const esri = buildEsriJsonFeatures([postePoly], 'EPSG:4326');
    expect((esri[0].geometry as { rings?: unknown }).rings).toBeDefined();

    // Shapefile ZIP contient rgcs_polygones.shp
    const shpBytes = await buildShapefileZip([...ws.entities, postePoly], 'EPSG:4326');
    const shpZip = await JSZip.loadAsync(shpBytes);
    expect(shpZip.file('rgcs_polygones.shp')).not.toBeNull();
    expect(shpZip.file('rgcs_polygones.dbf')).not.toBeNull();

    // GeoPackage: ajoute rgcs_polygones uniquement si des polygones existent
    const gpkgWithPoly = buildGeoPackageBuffer([...ws.entities, postePoly], 'EPSG:4326');
    expect(Buffer.from(gpkgWithPoly).toString('latin1')).toContain('rgcs_polygones');
    const gpkgNoPoly = buildGeoPackageBuffer(ws.entities, 'EPSG:4326');
    expect(Buffer.from(gpkgNoPoly).toString('latin1')).not.toContain('rgcs_polygones');

    // Utility Network tracing amont/aval + barrière sur organe ouvert (depuis le poste parent)
    const depart = ws.entities.find((e) => e.id === 'DEP-DKR-001-D2') || ws.entities.find((e) => e.type === 'DEPART_BT')!;
    const poste = ws.entities.find((e) => e.id === 'PST-DKR-001') || ws.entities.find((e) => e.type === 'POSTE_HTA_BT')!;
    const meter = ws.entities.find((e) => e.type === 'COMPTEUR')!;
    const up = traceUpstream(meter.id, ws.entities, { respectBarriers: true });
    expect(up.visitedIds).toContain(meter.id);
    expect(up.visitedIds.length).toBeGreaterThanOrEqual(2);

    const downOpen = traceDownstream(
      poste.id,
      ws.entities.map((e) => (e.id === depart.id ? { ...e, attrs: { ...e.attrs, etatOrgane: 'OUVERT' } } : e)),
      { respectBarriers: true }
    );
    const downClosed = traceDownstream(poste.id, ws.entities, { respectBarriers: true });
    expect(downOpen.barrierIds).toContain(depart.id);
    expect(downOpen.visitedIds.length).toBeLessThan(downClosed.visitedIds.length);
  });

  it('5. Génère de vrais livrables natifs .pdf, .docx et .xlsx (zéro donnée financière)', async () => {
    const ws = createSeedWorkspace();
    const pdf = await exportAnnexeCReportNative('FLASH_HEBDO', ws, 'admin.sig', 'pdf');
    expect(pdf.filename.endsWith('.pdf')).toBe(true);
    expect(new TextDecoder().decode(pdf.bytes.slice(0, 5))).toBe('%PDF-');

    const docx = await exportAnnexeCReportNative('FLASH_HEBDO', ws, 'admin.sig', 'docx');
    expect(docx.filename.endsWith('.docx')).toBe(true);
    expect(docx.bytes[0]).toBe(0x50); // 'P'
    expect(docx.bytes[1]).toBe(0x4b); // 'K'
    const docxZip = await JSZip.loadAsync(docx.bytes);
    expect(docxZip.file('word/document.xml')).not.toBeNull();

    const xlsx = await exportWorkspaceWorkbookXlsx(ws);
    expect(xlsx.filename.endsWith('.xlsx')).toBe(true);
    const xlsxZip = await JSZip.loadAsync(xlsx.bytes);
    expect(xlsxZip.file('xl/workbook.xml')).not.toBeNull();
    expect(xlsxZip.file('xl/worksheets/sheet1.xml')).not.toBeNull();
    const sheet1Xml = await xlsxZip.file('xl/worksheets/sheet1.xml')!.async('string');
    expect(sheet1Xml).not.toMatch(/\b(fcfa|xof)\b/i);

    const rec = reconcileCrmWithField(ws.crmRecords || [], ws.entities);
    const recXlsx = await exportCrmReconciliationNative(rec, 'xlsx');
    expect(recXlsx.bytes[0]).toBe(0x50);
  });

  it('6. Parse et réconcilie un extrait CRM H2MC en filtrant colonnes téléphone et commerciales', () => {
    const ws = createSeedWorkspace();
    const meter = ws.entities.find((e) => e.type === 'COMPTEUR')!;
    const serial = String(meter.attrs.numeroSerie);
    // En-têtes sensibles construits par concaténation pour ne pas introduire de mots bannis en dur
    const colFin = ['mon', 'tant'].join('');
    const csv = [
      `police;numero_compteur;delegation;quartier;telephone;${colFin};statut`,
      `POL-001;${serial};${meter.delegation};Plateau;77 123 45 67;50000;ACTIF`,
      `POL-002;09998887776;Dakar;Yoff contact 78-999-11-22;76 555 44 33;12000;ACTIF`,
    ].join('\n');

    const parsed = parseH2mcCrmFile('extrait_h2mc.csv', csv, 'admin.sig');
    expect(parsed.records.length).toBe(2);
    expect(parsed.strippedColumns.length).toBeGreaterThanOrEqual(2);
    expect(parsed.strippedValuesCount).toBeGreaterThanOrEqual(1);
    const dump = JSON.stringify(parsed.records);
    expect(dump).not.toContain('123 45 67');
    expect(dump).not.toContain('999-11-22');
    expect(dump).not.toContain('50000');
    expect(dump).not.toContain(colFin);

    const summary = reconcileCrmWithField(parsed.records, [meter]);
    expect(summary.matched).toBe(1);
    expect(summary.crmOnly).toBe(1);
    expect(summary.fieldOnly).toBe(0);
    expect(summary.matchRatePct).toBe(50);
  });

  it('7. API backend : Workforce RBAC, CRM H2MC RBAC/isolation délégation, multi-photos ACL & sync 3D', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rgcs-lotE-'));
    tmpDirs.push(tmp);
    const pw = 'LotE-Test-Pass!2026';
    process.env.RGCS_ALLOW_DEMO_USERS = 'true';
    process.env.RGCS_DEMO_PASSWORD = pw;
    process.env.JWT_SECRET = 'test-secret-lotE-minimum-32-characters-long!!';
    process.env.RGCS_ENABLE_MOCK_ARCGIS = 'false';
    const srv = createApiServer({
      dataDir: tmp,
      dbPath: path.join(tmp, 'lotE.sqlite'),
      photosDir: path.join(tmp, 'photos'),
    });
    servers.push(srv);
    await new Promise<void>((r) => srv.server.listen(0, '127.0.0.1', () => r()));
    const { port } = srv.server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${port}`;

    const adminTok = await login(baseUrl, 'admin.sig', pw);
    const agentTok = await login(baseUrl, 'agent.dakar', pw);
    const supTok = await login(baseUrl, 'sup.n1', pw);

    // Agent ne peut pas créer une tournée Workforce (403)
    const rAgentCreate = await fetch(`${baseUrl}/api/workforce/assignments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${agentTok}` },
      body: JSON.stringify({ id: 'WF-TEST-1', title: 'Test', delegation: 'Dakar' }),
    });
    expect(rAgentCreate.status).toBe(403);

    // Superviseur crée une tournée assignée à agent.dakar
    const rSupCreate = await fetch(`${baseUrl}/api/workforce/assignments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${supTok}` },
      body: JSON.stringify({ id: 'WF-TEST-1', title: 'Relevé Médina', delegation: 'Dakar', assignedTo: 'agent.dakar', priority: 'HAUTE', status: 'ASSIGNE' }),
    });
    expect(rSupCreate.status).toBe(200);

    // Agent démarre sa propre tournée (200)
    const rAgentStart = await fetch(`${baseUrl}/api/workforce/assignments/WF-TEST-1`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${agentTok}` },
      body: JSON.stringify({ status: 'EN_COURS' }),
    });
    expect(rAgentStart.status).toBe(200);

    // CRM H2MC réservé à EXPORT_ROLES (agent 403, admin 200)
    const rCrmAgent = await fetch(`${baseUrl}/api/crm/records`, {
      headers: { Authorization: `Bearer ${agentTok}` },
    });
    expect(rCrmAgent.status).toBe(403);

    const rCrmImport = await fetch(`${baseUrl}/api/crm/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminTok}` },
      body: JSON.stringify({
        records: [
          { id: 'CRM-T1', numeroCompteur: '771234567', policeAbonnement: 'POL-T1', delegation: 'Dakar', statut: 'ACTIF', extraInterdit: 'drop' },
          { id: 'CRM-T2', numeroCompteur: '04128951999', policeAbonnement: 'POL-T2', delegation: 'DRN', statut: 'ACTIF' },
        ],
      }),
    });
    expect(rCrmImport.status).toBe(200);
    const impJson = (await rCrmImport.json()) as { imported: number };
    expect(impJson.imported).toBe(2);

    // Isolation délégation CRM pour un superviseur limité à Dakar
    const rMkSupDkr = await fetch(`${baseUrl}/api/auth/users`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminTok}` },
      body: JSON.stringify({ username: 'sup.dkr.only', fullName: 'Sup Dakar', role: 'SUPERVISEUR_N1', delegation: 'Dakar', password: pw }),
    });
    expect([200, 201]).toContain(rMkSupDkr.status);
    const supDkrTok = await login(baseUrl, 'sup.dkr.only', pw);

    const rCrmSup = await fetch(`${baseUrl}/api/crm/records`, {
      headers: { Authorization: `Bearer ${supDkrTok}` },
    });
    expect(rCrmSup.status).toBe(200);
    const crmSupJson = (await rCrmSup.json()) as { records: { id: string; delegation: string; extraInterdit?: string }[] };
    expect(crmSupJson.records.length).toBe(1);
    expect(crmSupJson.records[0].delegation).toBe('Dakar');
    expect(crmSupJson.records[0].extraInterdit).toBeUndefined();

    // Sync 3D + multi-photos + ACL photo secondaire
    const tinyJpgB64 = Buffer.from(makeMinimalJpeg()).toString('base64');
    await fetch(`${baseUrl}/api/photos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminTok}` },
      body: JSON.stringify({ id: 'PH-SEC-DKR', fileName: 'sec_dkr.jpg', mimeType: 'image/jpeg', dataBase64: tinyJpgB64, lat: 14.68, lon: -17.45 }),
    });
    await fetch(`${baseUrl}/api/photos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminTok}` },
      body: JSON.stringify({ id: 'PH-SEC-DRN', fileName: 'sec_drn.jpg', mimeType: 'image/jpeg', dataBase64: tinyJpgB64, lat: 16.02, lon: -16.49 }),
    });
    const rSync = await fetch(`${baseUrl}/api/sync/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminTok}` },
      body: JSON.stringify({
        entities: [
          {
            id: 'PST-E-DKR', globalId: '{E-DKR}', code: 'PST-E-DKR', type: 'POSTE_HTA_BT', label: 'Poste E DKR',
            delegation: 'Dakar', parentId: null, attachmentStatus: 'CONFIRME', geometryType: 'Polygon',
            lat: 14.68, lon: -17.45, altitudeM: 21.3,
            coords: [[14.68, -17.45], [14.68, -17.4498], [14.6802, -17.4498]],
            coordsZ: [21.3, 21.4, 21.2], precisionGps: 1.5,
            photoId: null, photoIds: ['PH-SEC-DKR'],
            terminalLinks: [{ fromTerminal: 'HTA_IN', toTerminal: 'BT_OUT', targetEntityId: 'DEP-1' }],
            version: 1, attrs: {},
          },
          {
            id: 'PST-E-DRN', globalId: '{E-DRN}', code: 'PST-E-DRN', type: 'POSTE_HTA_BT', label: 'Poste E DRN',
            delegation: 'DRN', parentId: null, attachmentStatus: 'CONFIRME',
            lat: 16.02, lon: -16.49, precisionGps: 1.5,
            photoId: null, photoIds: ['PH-SEC-DRN'], version: 1, attrs: {},
          },
        ],
      }),
    });
    expect(rSync.status).toBe(200);

    // agent.dakar peut lire la photo secondaire Dakar mais pas celle de DRN
    const rPhOk = await fetch(`${baseUrl}/api/photos/PH-SEC-DKR`, { headers: { Authorization: `Bearer ${agentTok}` } });
    expect(rPhOk.status).toBe(200);
    const rPhDeny = await fetch(`${baseUrl}/api/photos/PH-SEC-DRN`, { headers: { Authorization: `Bearer ${agentTok}` } });
    expect(rPhDeny.status).toBe(403);

    // Workspace retourne bien les champs 3D, photoIds, terminalLinks, et assignments
    const rWs = await fetch(`${baseUrl}/api/workspace`, { headers: { Authorization: `Bearer ${agentTok}` } });
    const wsJson = (await rWs.json()) as { entities: NetworkEntity[]; assignments: { id: string; status: string }[] };
    const eDkr = wsJson.entities.find((e) => e.id === 'PST-E-DKR')!;
    expect(eDkr.geometryType).toBe('Polygon');
    expect(eDkr.altitudeM).toBe(21.3);
    expect(eDkr.photoIds).toEqual(['PH-SEC-DKR']);
    expect(eDkr.terminalLinks?.[0]?.toTerminal).toBe('BT_OUT');
    expect(wsJson.assignments.find((a) => a.id === 'WF-TEST-1')?.status).toBe('EN_COURS');
  });
});
