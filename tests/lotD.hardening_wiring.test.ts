import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { getApiBaseUrl, resolveApiUrl, setApiBaseUrl } from '../src/api/client';
import { parseImportedEntities } from '../src/domain/exports';
import { createEmptyWorkspace, createSeedWorkspace } from '../src/domain/seed';
import {
  base64ToBytes,
  bytesToBase64,
  decryptPayloadAesGcm,
  encryptPayloadAesGcm,
  loadWorkspaceNormalized,
  saveWorkspaceNormalized,
} from '../src/storage/normalizedDb';

// @ts-expect-error ESM server modules tested directly
import { assertProductionAuthConfig, getDemoUsersSeed, isSafeExternalUrl } from '../server/auth.mjs';
// @ts-expect-error ESM server modules tested directly
import { createApiServer } from '../server/index.mjs';

function makeMemoryLocalStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    clear: () => map.clear(),
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    removeItem: (k: string) => { map.delete(k); },
    setItem: (k: string, v: string) => { map.set(k, String(v)); },
  };
}

describe('LOT D — Durcissement sécurité, stockage chiffré, PWA & câblage', () => {
  const savedEnv = { ...process.env };

  afterEach(() => {
    setApiBaseUrl('');
    for (const k of Object.keys(process.env)) {
      if (!(k in savedEnv)) delete process.env[k];
    }
    Object.assign(process.env, savedEnv);
  });

  it('encode/décode base64 par blocs sur un buffer > 128 Ko sans débordement de pile et chiffre le workspace', async () => {
    const big = new Uint8Array(200_000);
    for (let i = 0; i < big.length; i += 1) big[i] = (i * 31) & 255;
    const b64 = bytesToBase64(big);
    const back = base64ToBytes(b64);
    expect(back.byteLength).toBe(200_000);
    expect(back[123456]).toBe(big[123456]);

    const env = await encryptPayloadAesGcm('A'.repeat(150_000), 'PhraseSecrete2026!');
    expect(await decryptPayloadAesGcm(env, 'PhraseSecrete2026!')).toHaveLength(150_000);

    // Chiffrement & verrouillage du fallback localStorage + persistance deletedIds/dirtyIds/activePmtilesUrl
    const prevLs = (globalThis as { localStorage?: Storage }).localStorage;
    (globalThis as { localStorage?: Storage }).localStorage = makeMemoryLocalStorage();
    try {
      const ws = {
        ...createSeedWorkspace(),
        deletedIds: ['CPT-DEL-1'],
        dirtyIds: ['PST-DKR-001'],
        activePmtilesUrl: 'https://tiles.senelec.sn/dakar.pmtiles',
      };
      const saved = await saveWorkspaceNormalized(ws, 'CoffreFort2026!');
      expect(saved.engine).toContain('AES-GCM');

      const raw = globalThis.localStorage.getItem('rgcs_fc_v2_fallback')!;
      expect(raw).not.toContain('PST-DKR-001'); // Aucune donnée métier en clair

      const locked = await loadWorkspaceNormalized();
      expect(locked.locked).toBe(true);
      expect(locked.data).toBeNull();

      const wrong = await loadWorkspaceNormalized('MauvaisMotDePasse!');
      expect(wrong.locked).toBe(true);

      const ok = await loadWorkspaceNormalized('CoffreFort2026!');
      expect(ok.locked).toBe(false);
      expect(ok.data?.deletedIds).toEqual(['CPT-DEL-1']);
      expect(ok.data?.dirtyIds).toEqual(['PST-DKR-001']);
      expect(ok.data?.activePmtilesUrl).toBe('https://tiles.senelec.sn/dakar.pmtiles');
    } finally {
      (globalThis as { localStorage?: Storage }).localStorage = prevLs;
    }
  });

  it('résout les URLs API (relatif sur web, absolu via setApiBaseUrl sur Android Capacitor)', () => {
    expect(getApiBaseUrl()).toBe('');
    expect(resolveApiUrl('/api/health')).toBe('/api/health');
    setApiBaseUrl('https://rgcs.senelec.sn/');
    expect(resolveApiUrl('/api/health')).toBe('https://rgcs.senelec.sn/api/health');
    expect(resolveApiUrl('https://other.example/x')).toBe('https://other.example/x');
  });

  it('impose RGCS_JWT_SECRET en production, supprime les comptes démo et bloque les URLs SSRF', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.RGCS_JWT_SECRET;
    expect(() => assertProductionAuthConfig()).toThrow(/RGCS_JWT_SECRET/);
    expect(getDemoUsersSeed()).toEqual([]);

    process.env.RGCS_JWT_SECRET = 'a'.repeat(48);
    expect(() => assertProductionAuthConfig()).not.toThrow();

    expect(isSafeExternalUrl('http://127.0.0.1:8080/x').ok).toBe(false);
    expect(isSafeExternalUrl('https://169.254.169.254/latest/meta-data').ok).toBe(false);
    expect(isSafeExternalUrl('https://10.0.0.5/arcgis').ok).toBe(false);
    expect(isSafeExternalUrl('https://localhost/arcgis').ok).toBe(false);
    expect(isSafeExternalUrl('http://sig.senelec.sn/arcgis').ok).toBe(false); // HTTP interdit en prod
    expect(isSafeExternalUrl('https://sig.senelec.sn/arcgis', 'sig.senelec.sn').ok).toBe(true);
    expect(isSafeExternalUrl('https://evil.example/arcgis', 'sig.senelec.sn').ok).toBe(false);
  });

  it('applique CORS, rate-limit login (429), logout JWT, création de comptes, anti-SSRF, OAuth2 exchange & photos protégées', async () => {
    process.env.RGCS_ALLOW_DEMO_USERS = 'true';
    process.env.RGCS_DEMO_PASSWORD = 'HardenedPass2026!';
    process.env.ALLOWED_ORIGINS = 'https://rgcs.senelec.sn';
    process.env.RGCS_LOGIN_MAX_ATTEMPTS = '3';
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rgcs-hard-'));
    const api = createApiServer({ dataDir: tmpDir, dbPath: path.join(tmpDir, 'h.sqlite'), photosDir: path.join(tmpDir, 'photos') });
    await new Promise<void>((r) => api.server.listen(0, '127.0.0.1', () => r()));
    const { port } = api.server.address() as { port: number };
    const base = `http://127.0.0.1:${port}`;

    try {
      // CORS & en-têtes sécurité
      const okCors = await fetch(`${base}/api/health`, { headers: { Origin: 'https://rgcs.senelec.sn' } });
      expect(okCors.headers.get('access-control-allow-origin')).toBe('https://rgcs.senelec.sn');
      expect(okCors.headers.get('x-content-type-options')).toBe('nosniff');

      const badCors = await fetch(`${base}/api/health`, { headers: { Origin: 'https://evil.example' } });
      expect(badCors.headers.get('access-control-allow-origin')).toBeNull();

      // Rate-limit login sur 4e tentative
      for (let i = 0; i < 3; i += 1) {
        const r = await fetch(`${base}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'agent.dakar', password: 'wrong' }),
        });
        expect(r.status).toBe(401);
      }
      const blocked = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'agent.dakar', password: 'HardenedPass2026!' }),
      });
      expect(blocked.status).toBe(429);
      expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);

      // Login admin (clé IP:username distincte)
      const adminRes = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'admin.sig', password: 'HardenedPass2026!' }),
      });
      expect(adminRes.status).toBe(200);
      const { token: adminToken } = (await adminRes.json()) as { token: string };
      expect((await fetch(`${base}/api/auth/charter`, { method: 'POST', headers: { Authorization: `Bearer ${adminToken}` } })).status).toBe(200);

      // Création d'un vrai compte via POST /api/auth/users
      const createRes = await fetch(`${base}/api/auth/users`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'agent.thies', fullName: 'Agent Thiès', role: 'AGENT_DEPART', delegation: 'DRCO', password: 'AgentPass2026!' }),
      });
      expect(createRes.status).toBe(201);

      const agentLogin = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'agent.thies', password: 'AgentPass2026!' }),
      });
      expect(agentLogin.status).toBe(200);
      const { token: agentToken } = (await agentLogin.json()) as { token: string };
      expect((await fetch(`${base}/api/auth/charter`, { method: 'POST', headers: { Authorization: `Bearer ${agentToken}` } })).status).toBe(200);

      // Un agent ne peut pas créer de compte
      const forbid = await fetch(`${base}/api/auth/users`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${agentToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'x', role: 'ADMIN_SIG', password: 'Password123!' }),
      });
      expect(forbid.status).toBe(403);

      // Anti-SSRF sur proxy ArcGIS
      const ssrf = await fetch(`${base}/api/arcgis/proxy/test`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ useLocalMock: false, featureServerUrl: 'http://169.254.169.254/latest/meta-data' }),
      });
      expect(ssrf.status).toBe(403);

      // OAuth2 PKCE exchange contre serveur Esri mock
      const oauth = await fetch(`${base}/api/arcgis/oauth/exchange`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ useLocalMock: true, clientId: 'rgcs-test', code: 'abc', redirectUri: 'https://rgcs.senelec.sn/oauth-callback', codeVerifier: 'xyz' }),
      });
      expect(oauth.status).toBe(200);
      const oauthJson = (await oauth.json()) as { access_token: string };
      expect(oauthJson.access_token).toBe('mock-esri-token-rgcs');

      // Content-Type MBTiles corrigé
      const mb = await fetch(`${base}/api/tiles/mbtiles`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'test_pack' }),
      });
      expect(mb.status).toBe(200);
      expect(mb.headers.get('content-type')).toBe('application/vnd.sqlite3');

      // Photo protégée par JWT
      const payload = Buffer.from('fake-jpeg-bytes');
      const up = await fetch(`${base}/api/photos`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${agentToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'PH-1', fileName: 'test.jpg', mimeType: 'image/jpeg', dataBase64: payload.toString('base64') }),
      });
      expect(up.status).toBe(200);
      expect((await fetch(`${base}/api/photos/PH-1`)).status).toBe(401);
      const dl = await fetch(`${base}/api/photos/PH-1`, { headers: { Authorization: `Bearer ${agentToken}` } });
      expect(dl.status).toBe(200);
      expect(Buffer.from(await dl.arrayBuffer()).equals(payload)).toBe(true);

      // Logout révoque le JWT courant
      const lo = await fetch(`${base}/api/auth/logout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${agentToken}` },
      });
      expect(lo.status).toBe(200);
      expect((await fetch(`${base}/api/auth/me`, { headers: { Authorization: `Bearer ${agentToken}` } })).status).toBe(401);

      // Script CLI scripts/provision-user.mjs
      const cliDb = path.join(tmpDir, 'cli.sqlite');
      const out = execFileSync('node', [
        'scripts/provision-user.mjs',
        '--username', 'sup.prod',
        '--name', 'Superviseur Prod',
        '--role', 'SUPERVISEUR_N1',
        '--delegation', 'ALL',
        '--db', cliDb,
      ], { env: { ...process.env, RGCS_USER_PASSWORD: 'ProdPassword2026!' }, encoding: 'utf8' });
      expect(out).toContain('sup.prod');
    } finally {
      await api.closeAll();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('vérifie la présence des icônes PWA dans manifest.webmanifest et l’absence de mot de passe démo codé en dur', () => {
    const manifest = JSON.parse(fs.readFileSync('public/manifest.webmanifest', 'utf8')) as {
      icons?: { src: string; sizes: string; type: string }[];
    };
    expect(Array.isArray(manifest.icons)).toBe(true);
    expect(manifest.icons!.map((i) => i.sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']));
    for (const icon of manifest.icons!) {
      const fp = path.join('public', icon.src.replace(/^\/+/, ''));
      expect(fs.existsSync(fp)).toBe(true);
      const head = fs.readFileSync(fp).subarray(0, 4);
      expect(head.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBe(true);
    }

    const literal = ['Rgcs', '2026!'].join('');
    const scan = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) scan(full);
        else if (/\.(ts|tsx|mjs|js)$/.test(e.name)) {
          expect(fs.readFileSync(full, 'utf8')).not.toContain(literal);
        }
      }
    };
    scan('src');
    scan('server');
    scan('scripts');
  });

  it('applique RBAC réceptions, isolation délégation, OGC API, blocage doublons/versions, merge KV, HSE, workspace vide et import multi-couches', async () => {
    const empty = createEmptyWorkspace();
    expect(empty.entities).toHaveLength(0);
    expect(empty.anomalies).toHaveLength(0);
    expect(empty.lastSyncAt).toBeNull();
    expect(empty.hseLogs).toEqual([]);

    // Import multi-couches Point + LineString (EPSG:4326)
    const geojson = JSON.stringify({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: { type: 'LineString', coordinates: [[-17.45, 14.68], [-17.44, 14.69]] },
          properties: { OBJECTID: 42, CODE: 'TRC-DKR-001', PARENT_ID: 'DEP-1', DELEGATION: 'Dakar', SECTION: '3x70+54.6' },
        },
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [-17.44, 14.69] },
          properties: { OBJECTID: 99, CODE: 'CPT-DKR-001', TYPE_OBJET: 'COMPTEUR', PARENT_ID: 'PDL-1', NUMERO_SERIE: '07299990001', PHASE: 'L2' },
        },
      ],
    });
    const parsed = parseImportedEntities('layer.geojson', geojson, 'sig.test', 'EPSG:4326', 'TRONCON_BT');
    expect(parsed).toHaveLength(2);
    expect(parsed[0].type).toBe('TRONCON_BT');
    expect(parsed[0].objectId).toBe(42);
    expect(parsed[0].coords).toHaveLength(2);
    expect(parsed[1].type).toBe('COMPTEUR');
    expect(parsed[1].attrs.numeroSerie).toBe('07299990001');
    expect(parsed[1].attrs.phase).toBe('L2');

    // Backend HTTP : RBAC réceptions, délégation, doublons, version optimiste, merge anomalies & HSE
    process.env.RGCS_ALLOW_DEMO_USERS = 'true';
    process.env.RGCS_DEMO_PASSWORD = 'ConformPass2026!';
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rgcs-lotd-conf-'));
    const api = createApiServer({ dataDir: tmpDir, dbPath: path.join(tmpDir, 'c.sqlite'), photosDir: path.join(tmpDir, 'p') });
    await new Promise<void>((r) => api.server.listen(0, '127.0.0.1', () => r()));
    const { port } = api.server.address() as { port: number };
    const base = `http://127.0.0.1:${port}`;
    const auth = async (username: string, password = 'ConformPass2026!') => {
      const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) });
      const { token } = (await r.json()) as { token: string };
      await fetch(`${base}/api/auth/charter`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
      return token;
    };

    try {
      const adminTok = await auth('admin.sig');
      const dakarTok = await auth('agent.dakar');
      const posteDkrTok = await auth('agent.poste.dkr');
      const supTok = await auth('sup.n1');

      await fetch(`${base}/api/auth/users`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminTok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'agent.drco', fullName: 'Agent DRCO', role: 'AGENT_DEPART', delegation: 'DRCO', password: 'ConformPass2026!' }),
      });
      const drcoTok = await auth('agent.drco');

      await fetch(`${base}/api/auth/users`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminTok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'sup.dakar', fullName: 'Sup Dakar', role: 'SUPERVISEUR_N1', delegation: 'Dakar', password: 'ConformPass2026!' }),
      });
      const supDakarTok = await auth('sup.dakar');

      // 1. Agent Poste crée le poste ; Agent Départ crée le compteur + anomalie A1 + HSE validée + tentative d'injection réception ACCEPTE
      const now = new Date().toISOString();
      const pushPoste = await fetch(`${base}/api/sync/push`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${posteDkrTok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId: 'TAB-PST-1',
          entities: [
            { id: 'PST-DKR-900', code: 'PST-DKR-900', type: 'POSTE_HTA_BT', label: 'Poste 900', delegation: 'Dakar', lat: 14.68, lon: -17.45, version: 1, attrs: {} },
          ],
        }),
      });
      expect(pushPoste.status).toBe(200);
      const pp = await pushPoste.json();
      expect(pp.accepted).toBe(1);
      expect(pp.versions['PST-DKR-900']).toBe(1);

      const push1 = await fetch(`${base}/api/sync/push`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${dakarTok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId: 'TAB-DKR-1',
          entities: [
            { id: 'CPT-DKR-900', code: 'CPT-DKR-900', type: 'COMPTEUR', label: 'Cpt 900', delegation: 'Dakar', lat: 14.681, lon: -17.45, version: 1, attrs: { numeroSerie: '07388887777', phase: 'L1' } },
          ],
          anomalies: [{ id: 'ANO-1', circuit: 'SECURITE', entityId: 'PST-DKR-900', updatedAt: now, observation: 'Porte ouverte' }],
          hse: { validated: true, validatedAt: now, equipeCode: 'EQ-DKR-01', badgeRgcs: 'B-01', checked: { epi1: true } },
          receptions: { 'PST-DKR-900': { posteId: 'PST-DKR-900', delegation: 'Dakar', status: 'ACCEPTE', ouvertLot1: true } },
        }),
      });
      expect(push1.status).toBe(200);
      const p1 = await push1.json();
      expect(p1.accepted).toBe(1);

      // La réception injectée par l'agent est ignorée
      const wsAdmin1 = await (await fetch(`${base}/api/workspace`, { headers: { Authorization: `Bearer ${adminTok}` } })).json();
      expect(wsAdmin1.receptions['PST-DKR-900']).toBeUndefined();
      expect(wsAdmin1.hseLogs).toHaveLength(1);
      expect(wsAdmin1.hseLogs[0].equipeCode).toBe('EQ-DKR-01');

      // 2. Superviseur N1 ne peut pas non plus contourner via action inconnue sur /transition
      const bypass = await fetch(`${base}/api/receptions/PST-DKR-900/transition`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${supTok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'UNKNOWN_BYPASS', record: { posteId: 'PST-DKR-900', status: 'ACCEPTE', ouvertLot1: true } }),
      });
      expect(bypass.status).toBe(403);

      // 3. Agent DRCO bloqué sur écriture/suppression Dakar, mais son anomalie A2 fusionne avec A1 ; doublon série bloqué
      const push2 = await fetch(`${base}/api/sync/push`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${drcoTok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entities: [
            { id: 'PST-DKR-900', code: 'PST-DKR-900', type: 'POSTE_HTA_BT', label: 'Hijack', delegation: 'DRCO', lat: 14.79, lon: -16.92, version: 5, attrs: {} },
            { id: 'CPT-DRCO-901', code: 'CPT-DRCO-901', type: 'COMPTEUR', label: 'Doublon', delegation: 'DRCO', lat: 14.79, lon: -16.92, version: 1, attrs: { numeroSerie: '07388887777', phase: 'L1' } },
          ],
          deleteIds: ['PST-DKR-900'],
          anomalies: [
            { id: 'ANO-2', circuit: 'TERRAIN', entityId: 'CPT-DRCO-901', updatedAt: now, observation: 'Accès difficile' },
            { id: 'ANO-TEL', circuit: 'TERRAIN', entityId: 'CPT-DRCO-901', updatedAt: now, observation: 'Appeler 77 123 45 67' },
          ],
        }),
      });
      const p2 = await push2.json();
      expect(p2.accepted).toBe(0);
      expect(p2.deleted).toBe(0);
      expect(p2.rejected.some((r: { id: string }) => r.id === 'PST-DKR-900')).toBe(true);
      expect(p2.rejected.some((r: { id: string }) => r.id === 'ANO-TEL')).toBe(true);
      expect(p2.conflicts.some((c: { id: string; kind: string }) => c.id === 'CPT-DRCO-901' && c.kind === 'SERIAL')).toBe(true);

      // Doublon NON inséré + ANO-1 et ANO-2 toutes deux préservées (ANO-TEL rejetée)
      const wsAdmin2 = await (await fetch(`${base}/api/workspace`, { headers: { Authorization: `Bearer ${adminTok}` } })).json();
      expect(wsAdmin2.entities.find((e: { id: string }) => e.id === 'CPT-DRCO-901')).toBeUndefined();
      expect(wsAdmin2.anomalies.map((a: { id: string }) => a.id).sort()).toEqual(['ANO-1', 'ANO-2']);

      // 4. Verrouillage optimiste version : admin met à jour (v1 -> v2), puis agent pousse v1 -> conflit VERSION
      const upAdmin = await (await fetch(`${base}/api/sync/push`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminTok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ entities: [{ id: 'PST-DKR-900', code: 'PST-DKR-900', type: 'POSTE_HTA_BT', label: 'Poste 900 v2', delegation: 'Dakar', lat: 14.68, lon: -17.45, version: 1, attrs: {} }] }),
      })).json();
      expect(upAdmin.versions['PST-DKR-900']).toBe(2);

      const stale = await (await fetch(`${base}/api/sync/push`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${posteDkrTok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ entities: [{ id: 'PST-DKR-900', code: 'PST-DKR-900', type: 'POSTE_HTA_BT', label: 'Stale v1', delegation: 'Dakar', lat: 14.68, lon: -17.45, version: 1, attrs: {} }] }),
      })).json();
      expect(stale.accepted).toBe(0);
      expect(stale.conflicts[0]).toMatchObject({ id: 'PST-DKR-900', kind: 'VERSION', clientVersion: 1, serverVersion: 2 });

      // 5. Isolation délégation sur export, OGC API Features, photos & statut REJETE
      expect((await fetch(`${base}/api/receptions/PST-DKR-900/transition`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${supTok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'DELIVER_N2', record: { posteId: 'PST-DKR-900', status: 'REJETE' } }),
      })).status).toBe(403);
      await fetch(`${base}/api/photos`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${dakarTok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'PH-DKR-SECRET', dataBase64: Buffer.from('dkr').toString('base64') }),
      });
      expect((await fetch(`${base}/api/photos/PH-DKR-SECRET`, { headers: { Authorization: `Bearer ${drcoTok}` } })).status).toBe(403);
      expect((await fetch(`${base}/api/photos/PH-DKR-SECRET`, { headers: { Authorization: `Bearer ${supDakarTok}` } })).status).toBe(200);
      expect((await fetch(`${base}/api/exports/geojson?delegation=DRCO`, { headers: { Authorization: `Bearer ${supDakarTok}` } })).status).toBe(403);
      expect((await fetch(`${base}/api/ogc/collections`, { headers: { Authorization: `Bearer ${dakarTok}` } })).status).toBe(403);
      expect((await fetch(`${base}/api/ogc/collections/POSTE_HTA_BT/items?delegation=DRCO`, { headers: { Authorization: `Bearer ${supDakarTok}` } })).status).toBe(403);
      expect((await fetch(`${base}/api/ogc/collections/POSTE_HTA_BT/items`, { headers: { Authorization: `Bearer ${supDakarTok}` } })).status).toBe(200);
    } finally {
      await api.closeAll();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
