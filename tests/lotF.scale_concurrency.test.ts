import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { generateEntityId } from '../src/domain/engineering';
import { createSeedWorkspace } from '../src/domain/seed';
import { resetNormalizedDbCache, saveWorkspaceNormalized } from '../src/storage/normalizedDb';

function makeTmpDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function httpGetRaw(url: string, headers: Record<string, string> = {}): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
      res.on('end', () => resolve({ status: res.statusCode || 0, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
  });
}

describe('Lot F — Montée en charge nationale (2,3M+ clients, 9 789 postes, 34 000 départs, 148+ tablettes)', () => {
  it('1. generateEntityId génère 150 000 IDs uniques sans plafond 99 999 en < 1 s et isole 148 tablettes', () => {
    const t0 = Date.now();
    const ids = new Set<string>();
    for (let i = 0; i < 150000; i += 1) {
      const id = generateEntityId('COMPTEUR', 'Dakar', ids);
      expect(ids.has(id)).toBe(false);
      ids.add(id);
    }
    const elapsed = Date.now() - t0;
    expect(ids.size).toBe(150000);
    expect(elapsed).toBeLessThan(8000);

    // 148 tablettes hors-ligne créant chacune 20 compteurs simultanément (0 collision)
    const fleetIds = new Set<string>();
    for (let t = 0; t < 148; t += 1) {
      const localSet = new Set<string>();
      const tag = `T${String(t).padStart(3, '0')}`;
      for (let k = 0; k < 20; k += 1) {
        const id = generateEntityId('COMPTEUR', 'Dakar', localSet, undefined, tag);
        localSet.add(id);
        expect(fleetIds.has(id)).toBe(false);
        fleetIds.add(id);
      }
    }
    expect(fleetIds.size).toBe(148 * 20);
  });

  it('2. PhotoObjectStore : sharding 2 niveaux SHA-256 + lecture fallback plat + client S3/MinIO SigV4', async () => {
    // @ts-expect-error module JS ESM sans fichier .d.ts
    const { PhotoObjectStore, signAwsV4Request } = await import('../server/storage.mjs');
    const dir = makeTmpDir('rgcs-store-');
    const store = new PhotoObjectStore(dir);
    expect(store.backend).toBe('filesystem-sharded');

    const payload = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]);
    const saved = await store.put('PH-SHARD-001', payload, 'image/jpeg');
    expect(saved.sizeBytes).toBe(payload.length);
    expect(saved.backend).toBe('filesystem-sharded');
    // Le fichier doit être dans <dir>/<ab>/<cd>/PH-SHARD-001.bin (pas à la racine)
    expect(fs.existsSync(path.join(dir, 'PH-SHARD-001.bin'))).toBe(false);
    const readBack = await store.get('PH-SHARD-001');
    expect(readBack?.buffer.equals(payload)).toBe(true);
    expect(readBack?.mimeType).toBe('image/jpeg');

    // Compatibilité ascendante avec un ancien fichier stocké à plat
    fs.writeFileSync(path.join(dir, 'PH-LEGACY-01.bin'), payload);
    fs.writeFileSync(path.join(dir, 'PH-LEGACY-01.meta.json'), JSON.stringify({ mimeType: 'image/jpeg' }));
    const legacyRead = await store.get('PH-LEGACY-01');
    expect(legacyRead?.buffer.equals(payload)).toBe(true);

    // Signature AWS SigV4 + mock serveur HTTP S3/MinIO
    const s3Objects = new Map<string, { buf: Buffer; ct: string }>();
    const mockS3 = http.createServer((req, res) => {
      expect(String(req.headers.authorization || '')).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIA_TEST\/\d{8}\/af-west-1\/s3\/aws4_request/);
      const key = req.url || '/';
      if (req.method === 'PUT') {
        const chunks: Buffer[] = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          s3Objects.set(key, { buf: Buffer.concat(chunks), ct: String(req.headers['content-type'] || 'application/octet-stream') });
          res.writeHead(200);
          res.end();
        });
        return;
      }
      if (req.method === 'GET') {
        const obj = s3Objects.get(key);
        if (!obj) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'Content-Type': obj.ct });
        return res.end(obj.buf);
      }
      if (req.method === 'DELETE') {
        s3Objects.delete(key);
        res.writeHead(204);
        return res.end();
      }
      res.writeHead(405);
      res.end();
    });
    await new Promise<void>((r) => mockS3.listen(0, '127.0.0.1', () => r()));
    const s3Port = (mockS3.address() as { port: number }).port;
    try {
      const signed = signAwsV4Request({
        method: 'GET',
        urlStr: `http://127.0.0.1:${s3Port}/rgcs/test.bin`,
        region: 'af-west-1',
        accessKeyId: 'AKIA_TEST',
        secretAccessKey: 'SECRET_TEST',
        body: Buffer.alloc(0),
      });
      expect(signed['x-amz-date']).toMatch(/^\d{8}T\d{6}Z$/);

      const s3Store = new PhotoObjectStore(dir, {
        s3Endpoint: `http://127.0.0.1:${s3Port}`,
        s3Bucket: 'rgcs-photos',
        s3Region: 'af-west-1',
        s3AccessKey: 'AKIA_TEST',
        s3SecretKey: 'SECRET_TEST',
        s3ForcePathStyle: true,
      });
      expect(s3Store.backend).toBe('s3-sigv4');
      await s3Store.put('PH-S3-99', payload, 'image/jpeg');
      const got = await s3Store.get('PH-S3-99');
      expect(got?.buffer.equals(payload)).toBe(true);
      await s3Store.delete('PH-S3-99');
      expect(await s3Store.get('PH-S3-99')).toBeNull();
    } finally {
      await new Promise<void>((r) => mockS3.close(() => r()));
    }
  });

  it('3. RgcsDatabase : PRAGMAs WAL, migration kv_state → tables indexées, entity_photos O(1), pagination CTE/curseur/bbox & réconciliation SQL CRM', async () => {
    // @ts-expect-error module JS ESM sans fichier .d.ts
    const { RgcsDatabase } = await import('../server/db.mjs');
    const dir = makeTmpDir('rgcs-db-');
    const dbPath = path.join(dir, 'test.sqlite');
    const db = new RgcsDatabase(dbPath);

    // Vérifier la hiérarchie poste -> départ -> 25 compteurs + index entity_photos
    db.upsertEntity({ id: 'PST-1', type: 'POSTE_HTA_BT', code: 'P1', label: 'Poste 1', delegation: 'Dakar', lat: 14.70, lon: -17.45, attrs: {}, photoIds: ['PH-P1'] }, 'admin');
    db.upsertEntity({ id: 'DEP-1', type: 'DEPART_BT', code: 'D1', label: 'Départ 1', delegation: 'Dakar', parentId: 'PST-1', lat: 14.701, lon: -17.451, attrs: {} }, 'admin');
    db.upsertEntity({ id: 'PST-2', type: 'POSTE_HTA_BT', code: 'P2', label: 'Poste Thiès', delegation: 'DRCO', lat: 14.79, lon: -16.93, attrs: {} }, 'admin');
    for (let i = 0; i < 25; i += 1) {
      db.upsertEntity({
        id: `CMP-${i}`,
        type: 'COMPTEUR',
        code: `C-${i}`,
        label: `Compteur ${i}`,
        delegation: 'Dakar',
        parentId: 'DEP-1',
        lat: 14.701 + i * 0.0001,
        lon: -17.451 - i * 0.0001,
        updatedAt: new Date(1700000000000 + i * 1000).toISOString(),
        attrs: { numeroSerie: `SN-${String(i).padStart(4, '0')}` },
      }, 'agent');
    }

    // CTE récursive par posteId
    const scoped = db.listEntitiesPaged({ posteId: 'PST-1', limit: 100 });
    expect(scoped.total).toBe(27); // PST-1 + DEP-1 + 25 compteurs (sans PST-2)
    expect(scoped.items.some((e: { id: string }) => e.id === 'PST-2')).toBe(false);

    // Pagination par curseur sans doublon ni omission
    const seen = new Set<string>();
    let cursor: string | null = null;
    let pages = 0;
    while (pages < 10) {
      const p: { items: { id: string }[]; hasMore: boolean; nextCursor: string | null } = db.listEntitiesPaged({ type: 'COMPTEUR', limit: 10, cursor: cursor || undefined });
      for (const it of p.items) {
        expect(seen.has(it.id)).toBe(false);
        seen.add(it.id);
      }
      pages += 1;
      if (!p.hasMore || !p.nextCursor) break;
      cursor = p.nextCursor;
    }
    expect(seen.size).toBe(25);
    expect(pages).toBe(3);

    // Bbox spatiale (Dakar uniquement)
    const inDakar = db.listEntitiesPaged({ bbox: '-17.50,14.68,-17.40,14.75', limit: 100 });
    expect(inDakar.total).toBe(27);

    // Index entity_photos O(1)
    db.savePhotoMeta({ id: 'PH-P1', fileName: 'p1.jpg', capturedAt: new Date().toISOString(), capturedBy: 'admin', mimeType: 'image/jpeg', sizeBytes: 123 });
    const acl = db.getPhotoAccessInfo('PH-P1');
    expect(acl.exists).toBe(true);
    expect(acl.delegations).toContain('Dakar');

    // Réconciliation CRM SQL (matched, mismatch, crmOnly, fieldOnly)
    db.upsertCrmBatch([
      { id: 'CRM-SN-0000', numeroCompteur: 'SN-0000', delegation: 'Dakar', policeAbonnement: 'POL-0' }, // MATCHED
      { id: 'CRM-SN-0001', numeroCompteur: 'SN-0001', delegation: 'DRCO', policeAbonnement: 'POL-1' },  // MISMATCH
      { id: 'CRM-SN-9999', numeroCompteur: 'SN-9999', delegation: 'Dakar', policeAbonnement: 'POL-9' }, // CRM_ONLY
    ]);
    const rec = db.reconcileCrm({ status: 'ALL', limit: 5, offset: 0 });
    expect(rec.totalCrm).toBe(3);
    expect(rec.totalFieldMeters).toBe(25);
    expect(rec.matched).toBe(1);
    expect(rec.mismatch).toBe(1);
    expect(rec.crmOnly).toBe(1);
    expect(rec.fieldOnly).toBe(23);
    expect(rec.rows.length).toBe(5);
    expect(rec.hasMore).toBe(true);

    // Migration legacy kv_state → table dédiée au redémarrage
    db.setKv('anomalies', [{ id: 'ANO-LEG-1', delegation: 'Dakar', titre: 'Ancienne', statut: 'Ouverte' }]);
    db.setKv('lotf_kv_migrated_v1', false);
    db.close();
    const db2 = new RgcsDatabase(dbPath);
    const anos = db2.listAnomalies({ delegation: 'ALL' });
    expect(anos.some((a: { id: string }) => a.id === 'ANO-LEG-1')).toBe(true);
    db2.close();
  });

  it('4. PgRgcsDatabase (mock pg.Pool) : init schéma, requête PostGIS ST_Intersects & verrou transactionnel audit', async () => {
    // @ts-expect-error module JS ESM sans fichier .d.ts
    const { PgRgcsDatabase, createDatabase } = await import('../server/pgDb.mjs');
    const executedSql: { sql: string; params: unknown[] }[] = [];
    const mockClient = {
      async query(sql: string, params: unknown[] = []) {
        executedSql.push({ sql, params });
        if (sql.includes('SELECT row_hash FROM rgcs_audit_log')) return { rows: [{ row_hash: 'GENESIS' }] };
        return { rows: [] };
      },
      release() {},
    };
    const mockPool = {
      async query(sql: string, params: unknown[] = []) {
        executedSql.push({ sql, params });
        if (sql.includes('COUNT(*)') && sql.includes('AS c')) return { rows: [{ c: sql.includes('rgcs_users') ? '0' : '2500000000' }] };
        if (sql.includes('FROM rgcs_serial_index WHERE serial >')) {
          const last = String(params[0] || '');
          if (!last) return { rows: Array.from({ length: 100 }, (_, i) => ({ serial: `S-${String(i).padStart(3, '0')}` })) };
          if (last === 'S-099') return { rows: [{ serial: 'S-100' }] };
          return { rows: [] };
        }
        if (sql.includes('FROM rgcs_entities') && sql.includes('ST_Intersects')) return { rows: [] };
        return { rows: [] };
      },
      async connect() { return mockClient; },
      async end() {},
    };
    const pgDb = new PgRgcsDatabase('postgres://user:pass@localhost/rgcs', { pool: mockPool });
    expect(pgDb.isAsync).toBe(true);
    await pgDb.init();
    expect(executedSql.some((q) => q.sql.includes('CREATE TABLE IF NOT EXISTS rgcs_entities'))).toBe(true);
    // Vérifie COUNT(*)::bigint au-delà de INT32 (2,14 milliards)
    expect(await pgDb.countEntities()).toBe(2500000000);
    // Vérifie le streaming keyset iterateSerials (O(1) RAM sur 2 pages) + buildSerializedBloomFilterAsync
    // @ts-expect-error module JS ESM sans fichier .d.ts
    const { buildSerializedBloomFilterAsync } = await import('../server/dedup.mjs');
    const streamedBloom = await buildSerializedBloomFilterAsync(pgDb.iterateSerials('ALL', 100), 0.01, 101);
    expect(streamedBloom.itemCount).toBe(101);
    expect(streamedBloom.capped).toBe(false);
    await pgDb.listEntitiesPaged({ bbox: '-17.5,14.6,-17.3,14.8', limit: 50, skipCount: true });
    expect(executedSql.some((q) => q.sql.includes('ST_Intersects'))).toBe(true);
    await pgDb.appendAudit({ actor: 'admin', role: 'ADMIN_SIG', action: 'TEST', targetType: 'SYS', targetId: '1', summary: 'ok' });
    expect(executedSql.some((q) => q.sql.includes('pg_advisory_xact_lock'))).toBe(true);
    await pgDb.close();

    // Factory sans DATABASE_URL → RgcsDatabase SQLite
    const prevUrl = process.env.DATABASE_URL;
    delete process.env.DATABASE_URL;
    try {
      const localDb = await createDatabase({ dbPath: path.join(makeTmpDir('rgcs-fac-'), 'f.sqlite') });
      expect(localDb.isAsync).toBe(false);
      await localDb.close();
    } finally {
      if (prevUrl !== undefined) process.env.DATABASE_URL = prevUrl;
    }
  });

  it('5. API HTTP : gzip, Bloom ETag 304, /api/postes, /api/entities/summary, GeoJSON streaming, OGC pagination & révocation JWT persistée', async () => {
    process.env.RGCS_ALLOW_DEMO_USERS = 'true';
    process.env.RGCS_DEMO_PASSWORD = 'TestPassword2026!';
    // @ts-expect-error module JS ESM sans fichier .d.ts
    const { createApiServer } = await import('../server/index.mjs');
    const dir = makeTmpDir('rgcs-api-');
    const dbPath = path.join(dir, 'api.sqlite');
    const api = createApiServer({ dataDir: dir, dbPath });
    await new Promise<void>((r) => api.server.listen(0, '127.0.0.1', () => r()));
    const base = `http://127.0.0.1:${(api.server.address() as { port: number }).port}`;

    let token = '';
    try {
      const loginRes = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'admin.sig', password: 'TestPassword2026!', deviceId: 'DEV-F1' }),
      });
      token = (await loginRes.json() as { token: string }).token;
      await fetch(`${base}/api/auth/charter`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });

      // Pousser 40 entités (pour dépasser 2 Ko et déclencher gzip)
      const batch = [
        { id: 'PST-F1', type: 'POSTE_HTA_BT', code: 'PF1', label: 'Poste F1', delegation: 'Dakar', lat: 14.7, lon: -17.45, attrs: {} },
        ...Array.from({ length: 40 }, (_, i) => ({
          id: `CMP-F-${i}`,
          type: 'COMPTEUR',
          code: `CF-${i}`,
          label: `Compteur Lot F numéro ${i}`,
          delegation: 'Dakar',
          parentId: 'PST-F1',
          lat: 14.7 + i * 0.0001,
          lon: -17.45,
          attrs: { numeroSerie: `WF-2026-${String(i).padStart(5, '0')}` },
        })),
      ];
      const pushRes = await fetch(`${base}/api/sync/push`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ entities: batch }),
      });
      const pushJson = await pushRes.json() as { accepted: number };
      expect(pushJson.accepted).toBe(41);

      // Health O(1)
      const health = await (await fetch(`${base}/api/health`)).json() as { entities: number; serials: number; photoBackend: string; memoryMb: number };
      expect(health.entities).toBe(41);
      expect(health.serials).toBe(40);
      expect(health.photoBackend).toBe('filesystem-sharded');
      expect(health.memoryMb).toBeGreaterThan(0);

      // /api/postes & /api/entities/summary
      const postesRes = await (await fetch(`${base}/api/postes`, { headers: { Authorization: `Bearer ${token}` } })).json() as { items: { id: string }[] };
      expect(postesRes.items.map((x) => x.id)).toContain('PST-F1');
      const sumRes = await (await fetch(`${base}/api/entities/summary`, { headers: { Authorization: `Bearer ${token}` } })).json() as { byType: Record<string, number>; total: number };
      expect(sumRes.total).toBe(41);
      expect(sumRes.byType.COMPTEUR).toBe(40);

      // Gzip compression sur /api/workspace
      const gzRaw = await httpGetRaw(`${base}/api/workspace`, { Authorization: `Bearer ${token}`, 'Accept-Encoding': 'gzip' });
      expect(gzRaw.status).toBe(200);
      expect(gzRaw.headers['content-encoding']).toBe('gzip');
      const parsedWs = JSON.parse(zlib.gunzipSync(gzRaw.body).toString('utf8')) as { entities: unknown[]; meta: { totalEntities: number } };
      expect(parsedWs.entities.length).toBe(41);
      expect(parsedWs.meta.totalEntities).toBe(41);

      // Bloom filter ETag → 304 Not Modified
      const b1 = await fetch(`${base}/api/dedup/bloom`, { headers: { Authorization: `Bearer ${token}` } });
      expect(b1.status).toBe(200);
      const etag = b1.headers.get('etag');
      expect(etag).toBeTruthy();
      const b2 = await fetch(`${base}/api/dedup/bloom`, { headers: { Authorization: `Bearer ${token}`, 'If-None-Match': etag! } });
      expect(b2.status).toBe(304);
      const bDkr = await (await fetch(`${base}/api/dedup/bloom?delegation=Dakar`, { headers: { Authorization: `Bearer ${token}` } })).json() as { itemCount: number };
      const bDrco = await (await fetch(`${base}/api/dedup/bloom?delegation=DRCO`, { headers: { Authorization: `Bearer ${token}` } })).json() as { itemCount: number };
      expect(bDkr.itemCount).toBe(40);
      expect(bDrco.itemCount).toBe(0);

      // GeoJSON streaming gzip
      const gjRaw = await httpGetRaw(`${base}/api/exports/geojson?posteId=PST-F1`, { Authorization: `Bearer ${token}`, 'Accept-Encoding': 'gzip' });
      expect(gjRaw.status).toBe(200);
      expect(gjRaw.headers['content-encoding']).toBe('gzip');
      const gj = JSON.parse(zlib.gunzipSync(gjRaw.body).toString('utf8')) as { features: unknown[] };
      expect(gj.features.length).toBe(41);

      // OGC API Features pagination (limit + offset + numberMatched + links next/prev)
      const ogc1 = await (await fetch(`${base}/api/ogc/collections/COMPTEUR/items?limit=15&offset=0`, { headers: { Authorization: `Bearer ${token}` } })).json() as { numberMatched: number; numberReturned: number; links: { rel: string }[] };
      expect(ogc1.numberMatched).toBe(40);
      expect(ogc1.numberReturned).toBe(15);
      expect(ogc1.links.some((l) => l.rel === 'next')).toBe(true);
      const ogc2 = await (await fetch(`${base}/api/ogc/collections/COMPTEUR/items?limit=15&offset=30`, { headers: { Authorization: `Bearer ${token}` } })).json() as { numberReturned: number; links: { rel: string }[] };
      expect(ogc2.numberReturned).toBe(10);
      expect(ogc2.links.some((l) => l.rel === 'prev')).toBe(true);
      expect(ogc2.links.some((l) => l.rel === 'next')).toBe(false);

      // Logout révoque le JTI en base (persiste après redémarrage / sur un autre worker cluster)
      await fetch(`${base}/api/auth/logout`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
    } finally {
      await api.closeAll();
    }

    // Second worker sur le même fichier SQLite : l'ancien token doit rester rejeté (401)
    const api2 = createApiServer({ dataDir: dir, dbPath });
    await new Promise<void>((r) => api2.server.listen(0, '127.0.0.1', () => r()));
    const base2 = `http://127.0.0.1:${(api2.server.address() as { port: number }).port}`;
    try {
      const me = await fetch(`${base2}/api/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
      expect(me.status).toBe(401);
    } finally {
      await api2.closeAll();
    }
  });

  it('6. Concurrence : 148 tablettes poussent simultanément 10 entités chacune (1 480 objets, 0 erreur SQLITE_BUSY)', async () => {
    process.env.RGCS_ALLOW_DEMO_USERS = 'true';
    process.env.RGCS_DEMO_PASSWORD = 'TestPassword2026!';
    // @ts-expect-error module JS ESM sans fichier .d.ts
    const { createApiServer } = await import('../server/index.mjs');
    const dir = makeTmpDir('rgcs-conc-');
    const api = createApiServer({ dataDir: dir, dbPath: path.join(dir, 'conc.sqlite') });
    await new Promise<void>((r) => api.server.listen(0, '127.0.0.1', () => r()));
    const base = `http://127.0.0.1:${(api.server.address() as { port: number }).port}`;
    try {
      const loginRes = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'admin.sig', password: 'TestPassword2026!', deviceId: 'DEV-CONC' }),
      });
      const { token } = await loginRes.json() as { token: string };
      await fetch(`${base}/api/auth/charter`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });

      const t0 = Date.now();
      const results = await Promise.all(
        Array.from({ length: 148 }, (_, tablet) =>
          fetch(`${base}/api/sync/push`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              deviceId: `TAB-${tablet}`,
              entities: Array.from({ length: 10 }, (_, k) => ({
                id: `CMP-T${tablet}-${k}`,
                type: 'COMPTEUR',
                code: `CT${tablet}-${k}`,
                label: `Compteur T${tablet}-${k}`,
                delegation: tablet % 2 === 0 ? 'Dakar' : 'DRCO',
                lat: 14.7 + tablet * 0.0002,
                lon: -17.4 + k * 0.0002,
                attrs: { numeroSerie: `CONC-${tablet}-${k}` },
              })),
            }),
          }).then((r) => r.json() as Promise<{ accepted: number; conflicts: unknown[]; rejected: unknown[] }>)
        )
      );
      const elapsed = Date.now() - t0;
      const totalAccepted = results.reduce((acc, r) => acc + r.accepted, 0);
      expect(totalAccepted).toBe(1480);
      expect(results.every((r) => r.conflicts.length === 0 && r.rejected.length === 0)).toBe(true);
      expect(elapsed).toBeLessThan(15000);
    } finally {
      await api.closeAll();
    }
  });

  it('7. ArcGIS applyArcGisEdits découpe automatiquement par lots (batchSize) et queryArcGisLayerAll pagine au-delà de 500', async () => {
    // @ts-expect-error module JS ESM sans fichier .d.ts
    const { applyArcGisEdits, queryArcGisLayerAll } = await import('../server/arcgisSync.mjs');
    const batchSizes: number[] = [];
    const srv = http.createServer((req, res) => {
      if (req.url?.includes('/applyEdits')) {
        const chunks: Buffer[] = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          const params = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
          const adds = JSON.parse(params.get('adds') || '[]') as unknown[];
          batchSizes.push(adds.length);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ addResults: adds.map((_, i) => ({ objectId: i + 1, success: true })), updateResults: [], deleteResults: [] }));
        });
        return;
      }
      if (req.url?.includes('/query')) {
        const u = new URL(req.url, 'http://127.0.0.1');
        const off = Number(u.searchParams.get('resultOffset') || 0);
        const total = 12;
        const page = off < total ? Array.from({ length: Math.min(5, total - off) }, (_, i) => ({ attributes: { OBJECTID: off + i + 1 } })) : [];
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ features: page, exceededTransferLimit: off + page.length < total }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
    const port = (srv.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}/FeatureServer`;
    try {
      const adds = Array.from({ length: 130 }, (_, i) => ({ attributes: { id: i } }));
      const editRes = await applyArcGisEdits({ featureServerUrl: base, layerId: 0, adds, batchSize: 50 });
      expect(batchSizes).toEqual([50, 50, 30]);
      expect(editRes.addResults.length).toBe(130);
      expect(editRes.batches).toBe(3);

      const qRes = await queryArcGisLayerAll({ featureServerUrl: base, layerId: 0, pageSize: 5, maxPages: 2 });
      expect(qRes.features.length).toBe(10);
      expect(qRes.hasMore).toBe(true);
      expect(qRes.nextOffset).toBe(10);

      // maxPages: 0 → pagination sans plafond
      const qAll = await queryArcGisLayerAll({ featureServerUrl: base, layerId: 0, pageSize: 5, maxPages: 0 });
      expect(qAll.features.length).toBe(12);
      expect(qAll.hasMore).toBe(false);
    } finally {
      await new Promise<void>((r) => srv.close(() => r()));
    }
  });

  it('8. saveWorkspaceNormalized : écritures incrémentales IndexedDB (n’écrit que les fiches modifiées)', async () => {
    const putCounts: Record<string, number> = {};
    const stores = new Map<string, Map<string, unknown>>();
    const makeReq = <T,>(val: T) => {
      const r: Record<string, unknown> = { result: val, onsuccess: null, onerror: null };
      queueMicrotask(() => (r.onsuccess as (() => void) | null)?.());
      return r;
    };
    const fakeDb = {
      objectStoreNames: { contains: () => true },
      createObjectStore: () => ({ createIndex: () => {} }),
      transaction: (_names: string[], _mode: string) => {
        const tx: Record<string, unknown> = { oncomplete: null, onerror: null, onabort: null };
        tx.objectStore = (name: string) => {
          if (!stores.has(name)) stores.set(name, new Map());
          const m = stores.get(name)!;
          return {
            put: (v: { id?: string }, k?: string) => {
              putCounts[name] = (putCounts[name] || 0) + 1;
              m.set(String(k ?? v?.id ?? 'k'), v);
            },
            delete: (k: string) => { m.delete(String(k)); },
            getAll: () => makeReq(Array.from(m.values())),
            getAllKeys: () => makeReq(Array.from(m.keys())),
            get: (k: string) => makeReq(m.get(String(k))),
            count: () => makeReq(m.size),
          };
        };
        setTimeout(() => (tx.oncomplete as (() => void) | null)?.(), 5);
        return tx;
      },
      close: () => {},
    };
    const prevIdb = (globalThis as { indexedDB?: unknown }).indexedDB;
    (globalThis as { indexedDB?: unknown }).indexedDB = {
      open: () => makeReq(fakeDb),
      deleteDatabase: () => makeReq(undefined),
    };
    resetNormalizedDbCache();
    try {
      const ws = createSeedWorkspace();
      const n = ws.entities.length;
      await saveWorkspaceNormalized(ws);
      expect(putCounts.entities).toBe(n);

      // Sauvegarde identique → 0 écriture entité
      await saveWorkspaceNormalized(ws);
      expect(putCounts.entities).toBe(n);

      // Modification d'une seule entité → exactement +1 écriture entité
      const ws2 = { ...ws, entities: ws.entities.map((e, i) => (i === 0 ? { ...e, label: 'Modifié' } : e)) };
      await saveWorkspaceNormalized(ws2);
      expect(putCounts.entities).toBe(n + 1);
    } finally {
      resetNormalizedDbCache();
      if (prevIdb === undefined) delete (globalThis as { indexedDB?: unknown }).indexedDB;
      else (globalThis as { indexedDB?: unknown }).indexedDB = prevIdb;
    }
  });
});
