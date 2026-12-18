import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import JSZip from 'jszip';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildArcGisAuthorizeUrl, generatePkcePair } from '../src/arcgis/restClient';
import { SerialBloomFilter } from '../src/domain/bloomFilter';
import { buildEsriJsonFeatures, buildShapefileZip } from '../src/domain/exports';
import { createSeedWorkspace } from '../src/domain/seed';
import { decryptPayloadAesGcm, encryptPayloadAesGcm } from '../src/storage/normalizedDb';

// @ts-expect-error ESM server modules tested directly
import { exchangeArcGisOAuthToken } from '../server/arcgisSync.mjs';
// @ts-expect-error ESM server modules tested directly
import { createApiServer } from '../server/index.mjs';
// @ts-expect-error ESM server modules tested directly
import { createMockArcGisServer } from '../server/mockArcgisServer.mjs';

let api: { server: import('node:http').Server; closeAll: () => Promise<void> };
let apiBase = '';
let mockArcgis: { server: import('node:http').Server; attachments: unknown[] };
let arcgisBase = '';
let tmpDir = '';

beforeAll(async () => {
  process.env.RGCS_ALLOW_DEMO_USERS = 'true';
  process.env.RGCS_DEMO_PASSWORD = 'TestPassword2026!';
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rgcs-test-'));
  api = createApiServer({ dataDir: tmpDir, dbPath: path.join(tmpDir, 'test.sqlite'), photosDir: path.join(tmpDir, 'photos'), allowPrivateArcGisProxy: true });
  await new Promise<void>((r) => api.server.listen(0, '127.0.0.1', () => r()));
  const aAddr = api.server.address() as { port: number };
  apiBase = `http://127.0.0.1:${aAddr.port}`;

  mockArcgis = createMockArcGisServer({ maxRecordCount: 2, requireToken: true });
  await new Promise<void>((r) => mockArcgis.server.listen(0, '127.0.0.1', () => r()));
  const mAddr = mockArcgis.server.address() as { port: number };
  arcgisBase = `http://127.0.0.1:${mAddr.port}`;
});

afterAll(async () => {
  await api.closeAll();
  await new Promise<void>((r) => mockArcgis.server.close(() => r()));
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

async function login(username: string, acceptCharter = true): Promise<string> {
  const res = await fetch(`${apiBase}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: 'TestPassword2026!', deviceId: 'TAB-TEST-01' }),
  });
  expect(res.status).toBe(200);
  const data = (await res.json()) as { token: string };
  if (acceptCharter) {
    const ch = await fetch(`${apiBase}/api/auth/charter`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${data.token}` },
    });
    expect(ch.status).toBe(200);
  }
  return data.token;
}

describe('LOT B — Crypto AES-GCM, PKCE & Shapefile binaire', () => {
  it('chiffre et déchiffre correctement avec AES-GCM 256 et rejette une mauvaise clé', async () => {
    const secret = JSON.stringify({ id: 'PST-DKR-001', note: 'confidentiel' });
    const box = await encryptPayloadAesGcm(secret, 'ma-cle-forte');
    expect(box.cipherB64).not.toContain('PST-DKR-001');
    expect(await decryptPayloadAesGcm(box, 'ma-cle-forte')).toBe(secret);
    await expect(decryptPayloadAesGcm(box, 'mauvaise-cle')).rejects.toThrow();
  });

  it('génère une paire PKCE S256 et une URL d’autorisation ArcGIS OAuth2', async () => {
    const pkce = await generatePkcePair();
    expect(pkce.codeVerifier.length).toBeGreaterThan(30);
    expect(pkce.codeChallenge.length).toBeGreaterThan(30);
    const url = buildArcGisAuthorizeUrl({
      portalUrl: 'https://sig.senelec.sn/portal',
      clientId: 'rgcs-app',
      redirectUri: 'https://rgcs.local/cb',
      codeChallenge: pkce.codeChallenge,
    });
    expect(url).toContain('code_challenge_method=S256');
    expect(url).toContain('client_id=rgcs-app');
  });

  it('génère un Shapefile .zip ESRI valide (magic 9994, .shp/.shx/.dbf/.prj/.cpg) en EPSG:32628', async () => {
    const ws = createSeedWorkspace();
    const bytes = await buildShapefileZip(ws.entities, 'EPSG:32628');
    const zip = await JSZip.loadAsync(bytes);
    expect(zip.file('rgcs_points.shp')).not.toBeNull();
    expect(zip.file('rgcs_points.shx')).not.toBeNull();
    expect(zip.file('rgcs_points.dbf')).not.toBeNull();
    expect(zip.file('rgcs_lignes.shp')).not.toBeNull();
    const prj = await zip.file('rgcs_points.prj')!.async('text');
    expect(prj).toContain('UTM_Zone_28N');
    const shpBuf = await zip.file('rgcs_points.shp')!.async('arraybuffer');
    expect(new DataView(shpBuf).getInt32(0, false)).toBe(9994);
  });
});

describe('LOT B — Backend HTTP réel, RBAC, CDP, Audit SHA-256, GPKG & Bloom', () => {
  it('applique le RBAC (agent bloqué sur exports/N3/admin) et signe la charte CDP', async () => {
    const health = await (await fetch(`${apiBase}/api/health`)).json();
    expect(health.status).toBe('ok');

    expect((await fetch(`${apiBase}/api/workspace`)).status).toBe(401);

    const agentTok = await login('agent.dakar', false);
    // Avant signature charte CDP : accès métier bloqué (403), mais MDM status autorisé
    expect((await fetch(`${apiBase}/api/workspace`, { headers: { Authorization: `Bearer ${agentTok}` } })).status).toBe(403);
    expect((await fetch(`${apiBase}/api/mdm/status?deviceId=TAB-TEST-01`, { headers: { Authorization: `Bearer ${agentTok}` } })).status).toBe(200);

    const charterRes = await fetch(`${apiBase}/api/auth/charter`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${agentTok}` },
    });
    expect(charterRes.status).toBe(200);
    expect((await charterRes.json()).charterAccepted).toBe(true);

    const gpkgRes = await fetch(`${apiBase}/api/exports/gpkg`, { headers: { Authorization: `Bearer ${agentTok}` } });
    expect(gpkgRes.status).toBe(403);

    const ogcRes = await fetch(`${apiBase}/api/ogc/collections/POSTE_HTA_BT/items`, { headers: { Authorization: `Bearer ${agentTok}` } });
    expect(ogcRes.status).toBe(403);

    const n3Res = await fetch(`${apiBase}/api/receptions/PST-DKR-001/transition`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${agentTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'N3_DECISION', record: { status: 'ACCEPTE' } }),
    });
    expect(n3Res.status).toBe(403);
  });

  it('rejette les numéros de téléphone côté serveur, synchronise les entités et détecte les doublons inter-équipes', async () => {
    const agentTok = await login('agent.dakar');
    const ws = createSeedWorkspace();
    const bad = { ...ws.entities[0], id: 'PST-BAD', attrs: { observation: 'Tel 77 555 44 33' } };
    const rejRes = await fetch(`${apiBase}/api/sync/push`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${agentTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ entities: [bad], deviceId: 'TAB-TEST-01' }),
    });
    expect(rejRes.status).toBe(400);
    const rejData = await rejRes.json();
    expect(rejData.rejected).toHaveLength(1);

    // Push seed complet
    const adminTok = await login('admin.sig');
    const okRes = await fetch(`${apiBase}/api/sync/push`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ entities: ws.entities, deviceId: 'TAB-TEST-01' }),
    });
    expect(okRes.status).toBe(200);
    const okData = await okRes.json();
    expect(okData.conflicts.length).toBeGreaterThanOrEqual(1); // 04128952001 doublon bloqué
    expect(okData.accepted).toBe(ws.entities.length - okData.conflicts.length);

    // Bloom filter inter-équipes
    const bloomJson = await (await fetch(`${apiBase}/api/dedup/bloom`, { headers: { Authorization: `Bearer ${agentTok}` } })).json();
    const bf = SerialBloomFilter.deserialize(bloomJson);
    expect(bf.mightContain('04128951001')).toBe(true);
    expect(bf.mightContain('07199201001')).toBe(true);

    // Upload/download photo binaire
    const sampleBytes = Buffer.from('FAKEJPEGDATA123456');
    const up = await fetch(`${apiBase}/api/photos`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${agentTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'PH-BIN-1', fileName: 'test.jpg', mimeType: 'image/jpeg', dataBase64: sampleBytes.toString('base64') }),
    });
    expect(up.status).toBe(200);
    const dl = await fetch(`${apiBase}/api/photos/PH-BIN-1`, { headers: { Authorization: `Bearer ${agentTok}` } });
    expect(Buffer.from(await dl.arrayBuffer()).toString()).toBe('FAKEJPEGDATA123456');
  });

  it('exporte un vrai GeoPackage 1.3 (.gpkg) et un MBTiles vérifiés par SQLite + OGC API Features', async () => {
    const adminTok = await login('admin.sig');
    const res = await fetch(`${apiBase}/api/exports/gpkg?crs=EPSG:32628`, {
      headers: { Authorization: `Bearer ${adminTok}` },
    });
    expect(res.status).toBe(200);
    const gpkgPath = path.join(tmpDir, 'out.gpkg');
    fs.writeFileSync(gpkgPath, Buffer.from(await res.arrayBuffer()));
    const gdb = new DatabaseSync(gpkgPath);
    const appId = (gdb.prepare('PRAGMA application_id').get() as { application_id: number }).application_id;
    expect(appId).toBe(0x47504b47);
    const contents = gdb.prepare('SELECT table_name, srs_id FROM gpkg_contents ORDER BY table_name').all() as { table_name: string; srs_id: number }[];
    expect(contents).toHaveLength(2);
    expect(contents[0].srs_id).toBe(32628);
    const pt = gdb.prepare('SELECT geom FROM rgcs_points LIMIT 1').get() as { geom: Uint8Array };
    expect(Buffer.from(pt.geom).subarray(0, 2).toString('ascii')).toBe('GP');
    gdb.close();

    // MBTiles
    const mbRes = await fetch(`${apiBase}/api/tiles/mbtiles`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Dakar_Medina', bounds: [-17.46, 14.67, -17.44, 14.69], minZoom: 13, maxZoom: 16 }),
    });
    expect(mbRes.status).toBe(200);
    const mbPath = path.join(tmpDir, 'pack.mbtiles');
    fs.writeFileSync(mbPath, Buffer.from(await mbRes.arrayBuffer()));
    const mdb = new DatabaseSync(mbPath);
    const meta = mdb.prepare("SELECT value FROM metadata WHERE name='name'").get() as { value: string };
    expect(meta.value).toBe('Dakar_Medina');
    mdb.close();

    // OGC API Features
    const ogc = await (await fetch(`${apiBase}/api/ogc/collections/POSTE_HTA_BT/items`, { headers: { Authorization: `Bearer ${adminTok}` } })).json();
    expect(ogc.type).toBe('FeatureCollection');
    expect(ogc.numberReturned).toBeGreaterThanOrEqual(7);
  });

  it('vérifie la chaîne SHA-256 du journal d’audit, le MDM remote wipe et la révocation de compte', async () => {
    const adminTok = await login('admin.sig');
    const audit = await (await fetch(`${apiBase}/api/audit`, { headers: { Authorization: `Bearer ${adminTok}` } })).json();
    expect(audit.chainValid).toBe(true);
    expect(audit.total).toBeGreaterThanOrEqual(3);

    // MDM wipe
    await fetch(`${apiBase}/api/mdm/wipe-device`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: 'TAB-LOST-99', reason: 'Tablette égarée' }),
    });
    const st = await (await fetch(`${apiBase}/api/mdm/status?deviceId=TAB-LOST-99`, { headers: { Authorization: `Bearer ${adminTok}` } })).json();
    expect(st.wipeRequired).toBe(true);

    // Révocation compte nominatif
    await fetch(`${apiBase}/api/auth/revoke`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'agent.poste.dkr', revoked: true }),
    });
    const badLogin = await fetch(`${apiBase}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'agent.poste.dkr', password: 'TestPassword2026!' }),
    });
    expect(badLogin.status).toBe(401);
  });
});

describe('LOT B — Connecteur ArcGIS REST réel contre serveur Esri mocké (OAuth2 + pagination + applyEdits + attachments)', () => {
  it('exécute le cycle complet OAuth2 -> info -> schema -> query paginé -> applyEdits -> addAttachment -> createReplica', async () => {
    const tokData = await exchangeArcGisOAuthToken({
      portalUrl: arcgisBase,
      clientId: 'rgcs-test',
      clientSecret: 'test-secret',
    });
    expect(tokData.access_token).toBeTruthy();

    const adminTok = await login('admin.sig');
    const fsUrl = `${arcgisBase}/FeatureServer`;
    const callProxy = async (op: string, body: Record<string, unknown>) => {
      const r = await fetch(`${apiBase}/api/arcgis/proxy/${op}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminTok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ featureServerUrl: fsUrl, token: tokData.access_token, ...body }),
      });
      expect(r.status).toBe(200);
      return r.json();
    };

    const info = await callProxy('test', {});
    expect(info.syncEnabled).toBe(true);
    expect(info.currentVersion).toBe(11.3);

    const schema = await callProxy('schema', { layerId: 0 });
    expect(schema.fields.some((f: { name: string }) => f.name === 'typePoste')).toBe(true);

    // 3 postes avec maxRecordCount = 2 => 2 pages automatiques !
    const pull = await callProxy('pull', { layerId: 0, pageSize: 2 });
    expect(pull.pages).toBe(2);
    expect(pull.features).toHaveLength(3);

    const ws = createSeedWorkspace();
    const adds = buildEsriJsonFeatures([ws.entities[0]], 'EPSG:4326');
    const push = await callProxy('push', { layerId: 0, adds, gdbVersion: 'sde.RGCS_STAGING' });
    expect(push.addResults[0].success).toBe(true);
    const createdOid = push.addResults[0].objectId;

    const att = await callProxy('attachment', {
      layerId: 0,
      objectId: createdOid,
      fileName: 'DAKAR_PSTDKR001_POSTE.jpg',
      dataBase64: Buffer.from('JPEG-BYTES').toString('base64'),
    });
    expect(att.addAttachmentResult.success).toBe(true);
    expect(mockArcgis.attachments.length).toBeGreaterThanOrEqual(1);

    const rep = await callProxy('replica', { replicaName: 'RGCS_UNIT', layers: '0,9' });
    expect(rep.status).toBe('Completed');
  });
});
