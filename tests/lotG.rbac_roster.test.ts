import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error ESM server module
import { createApiServer } from '../server/index.mjs';
// @ts-expect-error ESM script module
import { buildCatalogCsv, expandRoster, parseCsvAccounts, provisionAccounts } from '../scripts/provision-roster.mjs';
// @ts-expect-error ESM server module
import { RgcsDatabase } from '../server/db.mjs';

const DEMO_PW = 'LotG_Rbac_2026!';

describe('Lot G — RBAC strict, extensible & provisionnement déclaratif des comptes', () => {
  let tmpDir: string;
  let baseUrl: string;
  let srv: { closeAll: () => Promise<void> };
  const prevEnv = {
    demo: process.env.RGCS_ALLOW_DEMO_USERS,
    pw: process.env.RGCS_DEMO_PASSWORD,
    mock: process.env.RGCS_ALLOW_ARCGIS_MOCK,
  };

  async function loginAndSign(username: string, password = DEMO_PW) {
    const r = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const data = await r.json();
    if (!r.ok) return { status: r.status, data, token: '' };
    await fetch(`${baseUrl}/api/auth/charter`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${data.token}` },
    });
    return { status: r.status, data, token: data.token as string };
  }

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rgcs-lotg-'));
    process.env.RGCS_ALLOW_DEMO_USERS = 'true';
    process.env.RGCS_DEMO_PASSWORD = DEMO_PW;
    process.env.RGCS_ALLOW_ARCGIS_MOCK = 'true';
    const created = createApiServer({ dataDir: tmpDir, allowPrivateArcGisProxy: true });
    srv = created;
    await new Promise<void>((resolve) => created.server.listen(0, '127.0.0.1', () => resolve()));
    const addr = created.server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await srv.closeAll();
    process.env.RGCS_ALLOW_DEMO_USERS = prevEnv.demo;
    process.env.RGCS_DEMO_PASSWORD = prevEnv.pw;
    process.env.RGCS_ALLOW_ARCGIS_MOCK = prevEnv.mock;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('expose la matrice RBAC complète (6 rôles + permissions atomiques) via GET /api/auth/roles', async () => {
    const { token, data } = await loginAndSign('admin.sig');
    expect(Array.isArray(data.user.permissions)).toBe(true);
    expect(data.user.permissions).toContain('users:manage');

    const r = await fetch(`${baseUrl}/api/auth/roles`, { headers: { Authorization: `Bearer ${token}` } });
    expect(r.status).toBe(200);
    const cat = await r.json();
    const codes = cat.roles.map((x: { code: string }) => x.code);
    expect(codes).toEqual(expect.arrayContaining([
      'AGENT_POSTE', 'AGENT_DEPART', 'SUPERVISEUR_N1', 'CONTROLEUR_SENELEC', 'LECTEUR_COPIL', 'ADMIN_SIG',
    ]));
    expect(cat.permissions['crm:import']).toBeTruthy();
    expect(cat.permissions['arcgis:push']).toBeTruthy();
    expect(cat.permissions['entity:write:poste']).toBeTruthy();
    expect(cat.permissions['entity:write:depart']).toBeTruthy();
  });

  it('cloisonne strictement les types d’objets (Poste vs Départ) et interdit toute écriture d’entité au contrôleur Senelec', async () => {
    const { token: depTok } = await loginAndSign('agent.dakar');
    const { token: pstTok } = await loginAndSign('agent.poste.dkr');
    const { token: ctrlTok } = await loginAndSign('controleur.senelec');
    const { token: supTok } = await loginAndSign('sup.n1');

    // AGENT_DEPART ne peut pas créer de POSTE_HTA_BT
    const rDepPoste = await fetch(`${baseUrl}/api/sync/push`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${depTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        entities: [{ id: 'PST-FORBID-1', code: 'PST-F1', type: 'POSTE_HTA_BT', label: 'Interdit', delegation: 'Dakar', lat: 14.7, lon: -17.4, attrs: {} }],
      }),
    });
    expect(rDepPoste.status).toBe(400);
    const bDepPoste = await rDepPoste.json();
    expect(bDepPoste.accepted).toBe(0);
    expect(bDepPoste.rejected[0].reason).toMatch(/interdit pour le rôle AGENT_DEPART/i);

    // Priorité au rejet téléphone (CDP) même sur un type interdit
    const rDepPhone = await fetch(`${baseUrl}/api/sync/push`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${depTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        entities: [{ id: 'PST-PHONE-1', code: 'PST-P1', type: 'POSTE_HTA_BT', label: '77 123 45 67', delegation: 'Dakar', lat: 14.7, lon: -17.4, attrs: {} }],
      }),
    });
    expect(rDepPhone.status).toBe(400);
    const bDepPhone = await rDepPhone.json();
    expect(bDepPhone.rejected[0].reason).toMatch(/téléphone interdit/i);

    // AGENT_POSTE peut créer un POSTE_HTA_BT mais pas un COMPTEUR
    const rPstMix = await fetch(`${baseUrl}/api/sync/push`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${pstTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        entities: [
          { id: 'PST-OK-1', code: 'PST-OK-1', type: 'POSTE_HTA_BT', label: 'Poste OK', delegation: 'Dakar', lat: 14.7, lon: -17.4, attrs: {} },
          { id: 'CPT-FORBID-1', code: 'CPT-F1', type: 'COMPTEUR', label: 'Cpt interdit', delegation: 'Dakar', lat: 14.7, lon: -17.4, attrs: { numeroSerie: 'SER-FORBID-1' } },
        ],
      }),
    });
    expect(rPstMix.status).toBe(200);
    const bPstMix = await rPstMix.json();
    expect(bPstMix.accepted).toBe(1);
    expect(bPstMix.rejected).toHaveLength(1);
    expect(bPstMix.rejected[0].id).toBe('CPT-FORBID-1');

    // AGENT_DEPART ne peut ni modifier ni supprimer PST-OK-1
    const rDepDel = await fetch(`${baseUrl}/api/sync/push`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${depTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ deleteIds: ['PST-OK-1'] }),
    });
    expect(rDepDel.status).toBe(400);
    expect((await rDepDel.json()).deleted).toBe(0);

    // CONTROLEUR_SENELEC ne peut créer ni supprimer aucune entité terrain (ni téléverser de photo)
    const rCtrlPush = await fetch(`${baseUrl}/api/sync/push`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ctrlTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        entities: [{ id: 'CPT-CTRL-1', code: 'C1', type: 'COMPTEUR', label: 'Interdit', delegation: 'Dakar', lat: 14.7, lon: -17.4, attrs: {} }],
        deleteIds: ['PST-OK-1'],
      }),
    });
    expect(rCtrlPush.status).toBe(400);
    const bCtrl = await rCtrlPush.json();
    expect(bCtrl.accepted).toBe(0);
    expect(bCtrl.deleted).toBe(0);
    expect(bCtrl.rejected).toHaveLength(2);

    const rCtrlPhoto = await fetch(`${baseUrl}/api/photos`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ctrlTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'PH-CTRL', dataBase64: Buffer.from('x').toString('base64') }),
    });
    expect(rCtrlPhoto.status).toBe(403);

    // En revanche CONTROLEUR_SENELEC peut toujours statuer N3
    const rCtrlN3 = await fetch(`${baseUrl}/api/receptions/PST-OK-1/transition`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ctrlTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'N3_DECISION', record: { posteId: 'PST-OK-1', delegation: 'Dakar', status: 'ACCEPTE', ouvertLot1: true } }),
    });
    expect(rCtrlN3.status).toBe(200);

    // SUPERVISEUR_N1 peut écrire les 2 types
    const rSup = await fetch(`${baseUrl}/api/sync/push`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${supTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        entities: [{ id: 'CPT-SUP-1', code: 'CPT-S1', type: 'COMPTEUR', label: 'Cpt Sup', delegation: 'Dakar', lat: 14.7, lon: -17.4, attrs: { numeroSerie: 'SER-SUP-991' } }],
      }),
    });
    expect(rSup.status).toBe(200);
    expect((await rSup.json()).accepted).toBe(1);
  });

  it('sépare CRM read vs import et ArcGIS read vs push pour CONTROLEUR_SENELEC', async () => {
    const { token: ctrlTok } = await loginAndSign('controleur.senelec');
    const { token: supTok } = await loginAndSign('sup.n1');

    // CRM : read OK, import 403
    expect((await fetch(`${baseUrl}/api/crm/reconciliation`, { headers: { Authorization: `Bearer ${ctrlTok}` } })).status).toBe(200);
    expect((await fetch(`${baseUrl}/api/crm/records`, { headers: { Authorization: `Bearer ${ctrlTok}` } })).status).toBe(200);
    const rCtrlImport = await fetch(`${baseUrl}/api/crm/import`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ctrlTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ records: [{ numeroCompteur: 'CRM-999001', delegation: 'Dakar' }] }),
    });
    expect(rCtrlImport.status).toBe(403);

    // SUP import OK
    const rSupImport = await fetch(`${baseUrl}/api/crm/import`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${supTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ records: [{ numeroCompteur: 'CRM-999001', delegation: 'Dakar' }] }),
    });
    expect(rSupImport.status).toBe(200);

    // ArcGIS : test/pull OK, push/attachment/replica 403 pour contrôleur
    const rTest = await fetch(`${baseUrl}/api/arcgis/proxy/test`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ctrlTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ useLocalMock: true }),
    });
    expect(rTest.status).toBe(200);

    for (const op of ['push', 'attachment', 'replica']) {
      const rOp = await fetch(`${baseUrl}/api/arcgis/proxy/${op}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${ctrlTok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ useLocalMock: true, layerId: 0, adds: [] }),
      });
      expect(rOp.status).toBe(403);
    }

    // SUP push OK
    const rSupPush = await fetch(`${baseUrl}/api/arcgis/proxy/push`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${supTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ useLocalMock: true, layerId: 0, adds: [] }),
    });
    expect(rSupPush.status).toBe(200);
  });

  it('applique la lecture seule stricte au rôle LECTEUR_COPIL', async () => {
    const { token: copilTok } = await loginAndSign('lecteur.copil');
    const { token: supTok } = await loginAndSign('sup.n1');

    // Créer une tournée pour tester le blocage PUT
    const rWf = await fetch(`${baseUrl}/api/workforce/assignments`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${supTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'WF-COPIL-1', title: 'Tournée test', delegation: 'Dakar', assignedTo: 'agent.dakar' }),
    });
    expect([200, 201]).toContain(rWf.status);

    // Lectures autorisées
    for (const ep of ['/api/workspace', '/api/crm/reconciliation', '/api/exports/geojson', '/api/ogc/collections', '/api/audit', '/api/auth/roles']) {
      const r = await fetch(`${baseUrl}${ep}`, { headers: { Authorization: `Bearer ${copilTok}` } });
      expect(r.status).toBe(200);
    }

    // Toutes les écritures & ArcGIS bloqués (403)
    const blocked: [string, string, unknown][] = [
      ['POST', '/api/sync/push', { entities: [] }],
      ['POST', '/api/photos', { id: 'PH-1', dataBase64: 'AA==' }],
      ['POST', '/api/crm/import', { records: [] }],
      ['POST', '/api/arcgis/proxy/test', { useLocalMock: true }],
      ['POST', '/api/arcgis/proxy/push', { useLocalMock: true }],
      ['POST', '/api/n1/validate', { posteId: 'PST-OK-1' }],
      ['POST', '/api/receptions/PST-OK-1/transition', { action: 'N3_DECISION', record: { status: 'ACCEPTE' } }],
      ['POST', '/api/workforce/assignments', { title: 'X', delegation: 'Dakar' }],
      ['PUT', '/api/workforce/assignments/WF-COPIL-1', { status: 'TERMINE' }],
      ['GET', '/api/auth/users', null],
      ['POST', '/api/mdm/wipe-device', { deviceId: 'DEV-1' }],
    ];
    for (const [method, ep, body] of blocked) {
      const r = await fetch(`${baseUrl}${ep}`, {
        method,
        headers: { Authorization: `Bearer ${copilTok}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      expect(r.status, `${method} ${ep} devrait être 403`).toBe(403);
    }
  });

  it('refuse delegation=ALL pour les agents terrain, gère extraPermissions/deniedPermissions, rotation MDP et activation de vague', async () => {
    const { token: adminTok } = await loginAndSign('admin.sig');

    // AGENT_DEPART + ALL interdit
    const badAll = await fetch(`${baseUrl}/api/auth/users`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'bad.agent', fullName: 'Bad', role: 'AGENT_DEPART', delegation: 'ALL', password: 'ValidPassword1!' }),
    });
    expect(badAll.status).toBe(400);

    // Permission inconnue interdite
    const badPerm = await fetch(`${baseUrl}/api/auth/users`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'bad.perm', fullName: 'Bad', role: 'LECTEUR_COPIL', delegation: 'ALL', extraPermissions: ['magic:root'], password: 'ValidPassword1!' }),
    });
    expect(badPerm.status).toBe(400);

    // Créer un contrôleur avec extraPermissions=['crm:import'] et mustChangePassword=true
    const mk = await fetch(`${baseUrl}/api/auth/users`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'ctrl.ext.01',
        fullName: 'Contrôleur Étendu',
        role: 'CONTROLEUR_SENELEC',
        delegation: 'Dakar',
        wave: 'TEST-WAVE',
        mustChangePassword: true,
        extraPermissions: ['crm:import'],
        password: 'InitPassword2026!',
      }),
    });
    expect(mk.status).toBe(201);
    const { token: extTok, data: extLogin } = await loginAndSign('ctrl.ext.01', 'InitPassword2026!');
    expect(extLogin.user.mustChangePassword).toBe(true);
    expect(extLogin.user.permissions).toContain('crm:import');

    // Import CRM désormais autorisé grâce à extraPermissions
    const imp = await fetch(`${baseUrl}/api/crm/import`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${extTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ records: [{ numeroCompteur: 'CRM-EXT-1', delegation: 'Dakar' }] }),
    });
    expect(imp.status).toBe(200);

    // Retirer crm:import via PUT /api/auth/users/:username
    const upd = await fetch(`${baseUrl}/api/auth/users/ctrl.ext.01`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${adminTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ extraPermissions: [], jobTitle: 'Contrôleur Standard' }),
    });
    expect(upd.status).toBe(200);
    const impAfter = await fetch(`${baseUrl}/api/crm/import`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${extTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ records: [{ numeroCompteur: 'CRM-EXT-2', delegation: 'Dakar' }] }),
    });
    expect(impAfter.status).toBe(403);

    // Rotation mot de passe
    const wrongPw = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${extTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword: 'Wrong', newPassword: 'NewPassword2026!' }),
    });
    expect(wrongPw.status).toBe(401);

    const okPw = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${extTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword: 'InitPassword2026!', newPassword: 'NewPassword2026!' }),
    });
    expect(okPw.status).toBe(200);
    expect((await loginAndSign('ctrl.ext.01', 'InitPassword2026!')).status).toBe(401);
    const reLogin = await loginAndSign('ctrl.ext.01', 'NewPassword2026!');
    expect(reLogin.status).toBe(200);
    expect(reLogin.data.user.mustChangePassword).toBe(false);

    // Désactivation / activation de vague
    const offWave = await fetch(`${baseUrl}/api/auth/users/wave`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ wave: 'TEST-WAVE', revoked: true }),
    });
    expect((await offWave.json()).updated).toBe(1);
    expect((await loginAndSign('ctrl.ext.01', 'NewPassword2026!')).status).toBe(401);

    const onWave = await fetch(`${baseUrl}/api/auth/users/wave`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ wave: 'TEST-WAVE', revoked: false }),
    });
    expect((await onWave.json()).updated).toBe(1);
    expect((await loginAndSign('ctrl.ext.01', 'NewPassword2026!')).status).toBe(200);
  });

  it('valide le référentiel config/accounts-roster.json (338 comptes exacts, 0 secret) et l’idempotence + extensibilité du CLI', async () => {
    const repoRoot = path.resolve(process.cwd());
    const rosterRaw = fs.readFileSync(path.join(repoRoot, 'config', 'accounts-roster.json'), 'utf8');
    expect(rosterRaw).not.toMatch(/password_hash|initialPassword|initial_password/i);
    const roster = JSON.parse(rosterRaw);
    const expanded = expandRoster(roster);
    expect(expanded).toHaveLength(338);

    // Aucun doublon, aucun agent terrain avec ALL
    const seen = new Set<string>();
    const counts: Record<string, number> = {};
    let active = 0;
    let standby = 0;
    for (const a of expanded) {
      expect(seen.has(a.username), `Doublon ${a.username}`).toBe(false);
      seen.add(a.username);
      counts[a.role] = (counts[a.role] || 0) + 1;
      if (['AGENT_POSTE', 'AGENT_DEPART'].includes(a.role)) expect(a.delegation).not.toBe('ALL');
      if (a.revoked) standby += 1;
      else active += 1;
    }
    expect(active).toBe(302);
    expect(standby).toBe(36);
    expect(counts).toEqual({
      ADMIN_SIG: 3,
      SUPERVISEUR_N1: 12,
      CONTROLEUR_SENELEC: 7,
      LECTEUR_COPIL: 4,
      AGENT_POSTE: 36,
      AGENT_DEPART: 276,
    });

    // Catalogue CSV sans mot de passe & round-trip
    const csv = buildCatalogCsv(expanded);
    expect(csv.split('\n')[0]).not.toMatch(/password/i);
    const parsed = parseCsvAccounts(csv);
    expect(parsed).toHaveLength(338);

    // Test CLI dans un DB temporaire (sous-ensemble léger + add-team + activate-wave + sécurité chemin)
    const cliDbPath = path.join(tmpDir, 'cli.sqlite');
    const cliCreds = path.join(tmpDir, 'creds.csv');
    const cliRoster = path.join(tmpDir, 'mini-roster.json');
    fs.writeFileSync(cliRoster, JSON.stringify({
      delegationAliases: roster.delegationAliases,
      sdsByDelegation: roster.sdsByDelegation,
      namedAccounts: roster.namedAccounts.slice(0, 2),
      teamGenerators: [
        { kind: 'DEPART', role: 'AGENT_DEPART', organization: 'PROQUELEC', wave: 'M5-M9-BASE', revoked: false, teamsByDelegation: { Dakar: { start: 1, count: 1 } } },
        { kind: 'DEPART', role: 'AGENT_DEPART', organization: 'PROQUELEC', wave: 'M10-M12-RENFORT', revoked: true, teamsByDelegation: { Dakar: { start: 2, count: 1 } } },
      ],
    }));

    const script = path.join(repoRoot, 'scripts', 'provision-roster.mjs');
    const out1 = JSON.parse(execFileSync('node', [script, '--roster', cliRoster, '--db', cliDbPath, '--credentials-out', cliCreds], { encoding: 'utf8' }).split('\n').slice(1).join('\n'));
    expect(out1.created).toBe(6);
    expect(out1.errors).toEqual([]);
    const mode = fs.statSync(cliCreds).mode & 0o777;
    expect(mode).toBe(0o600);

    // Idempotence
    const out2 = JSON.parse(execFileSync('node', [script, '--roster', cliRoster, '--db', cliDbPath, '--credentials-out', cliCreds], { encoding: 'utf8' }));
    expect(out2.created).toBe(0);
    expect(out2.skipped).toBe(6);

    // --update-meta via CSV sans réinitialiser le hash de mot de passe
    const db = new RgcsDatabase(cliDbPath);
    const beforeHash = db.getUser('dep.dkr.001.a').passwordHash;
    db.db.close();
    const rhCsv = path.join(tmpDir, 'rh.csv');
    fs.writeFileSync(rhCsv, 'username,fullName,role,delegation,sd,equipeCode,wave,revoked\ndep.dkr.001.a,Ousmane Ndiaye,AGENT_DEPART,Dakar,Pikine,EQ-DEP-DKR-001,M5-M9-BASE,false\n');
    const out3 = JSON.parse(execFileSync('node', [script, '--csv', rhCsv, '--update-meta', '--db', cliDbPath, '--credentials-out', cliCreds], { encoding: 'utf8' }));
    expect(out3.updated).toBe(1);
    const db2 = new RgcsDatabase(cliDbPath);
    expect(db2.getUser('dep.dkr.001.a').fullName).toBe('Ousmane Ndiaye');
    expect(db2.getUser('dep.dkr.001.a').passwordHash).toBe(beforeHash);
    db2.db.close();

    // --add-team crée dep.dkr.003.a & dep.dkr.003.b en numérotation continue
    const rawAdd = execFileSync('node', [script, '--roster', cliRoster, '--add-team', '--type', 'DEPART', '--delegation', 'Dakar', '--count', '1', '--wave', 'M11-EXT', '--active', '--db', cliDbPath, '--credentials-out', cliCreds], { encoding: 'utf8' });
    const outAdd = JSON.parse(rawAdd.slice(rawAdd.indexOf('{')));
    expect(outAdd.created).toBe(2);
    const db3 = new RgcsDatabase(cliDbPath);
    expect(db3.getUser('dep.dkr.003.a')?.revoked).toBe(false);
    expect(db3.getUser('dep.dkr.003.b')?.wave).toBe('M11-EXT');
    expect(db3.getUser('dep.dkr.002.a')?.revoked).toBe(true);
    db3.db.close();

    // --activate-wave déverrouille la vague renfort
    execFileSync('node', [script, '--roster', cliRoster, '--activate-wave', 'M10-M12-RENFORT', '--db', cliDbPath], { encoding: 'utf8' });
    const db4 = new RgcsDatabase(cliDbPath);
    expect(db4.getUser('dep.dkr.002.a')?.revoked).toBe(false);
    db4.db.close();

    // Refus d'écrire les mots de passe dans le répertoire suivi par Git
    let refused = false;
    try {
      execFileSync('node', [script, '--roster', cliRoster, '--db', cliDbPath, '--credentials-out', path.join(repoRoot, 'config', 'leak-credentials.csv')], { stdio: 'pipe' });
    } catch {
      refused = true;
    }
    expect(refused).toBe(true);

    // provisionAccounts en dryRun ne crée rien
    const prevDemo = process.env.RGCS_ALLOW_DEMO_USERS;
    process.env.RGCS_ALLOW_DEMO_USERS = 'false';
    const db5 = new RgcsDatabase(path.join(tmpDir, 'dry.sqlite'));
    process.env.RGCS_ALLOW_DEMO_USERS = prevDemo;
    const dryRes = await provisionAccounts(db5, expanded, { dryRun: true });
    expect(dryRes.created).toHaveLength(338);
    expect(db5.listUsers()).toHaveLength(0);
    db5.db.close();
  }, 30000);
});
