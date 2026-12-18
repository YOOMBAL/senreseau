import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  addArcGisAttachment,
  applyArcGisEdits,
  createArcGisReplica,
  exchangeArcGisOAuthToken,
  fetchArcGisLayerSchema,
  fetchArcGisServiceInfo,
  queryArcGisLayerAll,
} from './arcgisSync.mjs';
import {
  assertProductionAuthConfig,
  findPhoneInObject,
  hasAnyRole,
  isSafeExternalUrl,
  signJwt,
  VALID_AUTH_ROLES,
  verifyJwt,
  verifyPassword,
} from './auth.mjs';
import { RgcsDatabase } from './db.mjs';
import { buildSerializedBloomFilter } from './dedup.mjs';
import {
  buildGeoPackageBuffer,
  buildMbTilesBuffer,
  entitiesToGeoJsonServer,
  exportFileGeodatabaseViaGdal,
} from './gis.mjs';
import { createMockArcGisServer } from './mockArcgisServer.mjs';
import { PhotoObjectStore } from './storage.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXPORT_ROLES = ['SUPERVISEUR_N1', 'CONTROLEUR_SENELEC', 'ADMIN_SIG'];
const N1_ROLES = ['SUPERVISEUR_N1', 'ADMIN_SIG'];
const N3_ROLES = ['CONTROLEUR_SENELEC', 'ADMIN_SIG'];

function readBody(req, maxBytes = 25 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > maxBytes) {
        reject(new Error('Payload trop volumineux'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function buildCorsHeaders(req) {
  const allowedCsv = process.env.ALLOWED_ORIGINS || '';
  const origin = req?.headers?.origin || '';
  const headers = {
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
  };
  if (!allowedCsv.trim()) {
    headers['Access-Control-Allow-Origin'] = process.env.NODE_ENV === 'production' ? (origin && origin === process.env.PUBLIC_ORIGIN ? origin : 'null') : '*';
  } else {
    const allowed = allowedCsv.split(',').map((s) => s.trim()).filter(Boolean);
    if (origin && allowed.includes(origin)) {
      headers['Access-Control-Allow-Origin'] = origin;
      headers.Vary = 'Origin';
    }
  }
  return headers;
}

function sendJsonWithReq(res, data, status = 200, req = null) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    ...buildCorsHeaders(req),
  });
  res.end(payload);
}

const CHARTER_EXEMPT_PATHS = new Set([
  '/api/auth/me',
  '/api/auth/charter',
  '/api/auth/logout',
  '/api/mdm/status',
  '/api/mdm/ack-wipe',
]);

function isWithinDelegation(user, delegation) {
  if (!user || user.delegation === 'ALL') return true;
  if (!delegation) return true;
  return String(delegation) === String(user.delegation);
}

function resolveExportDelegation(user, requested) {
  const reqDel = requested || 'ALL';
  if (user.delegation === 'ALL') return { ok: true, delegation: reqDel };
  if (reqDel !== 'ALL' && reqDel !== user.delegation) {
    return { ok: false, error: `Export hors périmètre de délégation (${user.delegation} uniquement).` };
  }
  return { ok: true, delegation: user.delegation };
}

function canWriteReception(user, record, action = '') {
  const status = String(record?.status || '');
  const act = String(action || '');
  const isN3Action =
    ['ACCEPTE', 'ACCEPTE_AVEC_RESERVES', 'REJETE', 'REJETE_N3'].includes(status) ||
    Boolean(record?.ouvertLot1) ||
    ['N3_DECISION', 'OPEN_LOT1', 'SAMPLE_N3'].includes(act);
  if (isN3Action) return hasAnyRole(user, N3_ROLES);
  return hasAnyRole(user, [...N1_ROLES, ...N3_ROLES]);
}

function mergeRecordsById(existing, incoming) {
  const map = new Map();
  for (const item of Array.isArray(existing) ? existing : []) {
    if (item && item.id) map.set(String(item.id), item);
  }
  const rejected = [];
  for (const item of Array.isArray(incoming) ? incoming : []) {
    if (!item || !item.id) continue;
    const phoneField = findPhoneInObject(item);
    if (phoneField) {
      rejected.push({ id: String(item.id), reason: `Numéro de téléphone interdit détecté (${phoneField}).` });
      continue;
    }
    const key = String(item.id);
    const cur = map.get(key);
    const curTs = String(cur?.updatedAt || cur?.createdAt || cur?.timestamp || cur?.validatedAt || '');
    const inTs = String(item.updatedAt || item.createdAt || item.timestamp || item.validatedAt || '');
    if (!cur || !curTs || inTs >= curTs) {
      map.set(key, item);
    }
  }
  return { merged: Array.from(map.values()), rejected };
}

export function createApiServer(opts = {}) {
  assertProductionAuthConfig();
  const dataDir = opts.dataDir || path.join(__dirname, 'data');
  const dbPath = opts.dbPath || path.join(dataDir, 'rgcs.sqlite');
  const db = new RgcsDatabase(dbPath);
  const store = new PhotoObjectStore(opts.photosDir || path.join(dataDir, 'photos'));

  // Révocation JWT en mémoire (par jti jusqu'à expiration)
  const revokedJtis = new Map();
  // Limitation de débit sur /api/auth/login (fenêtre glissante 15 min)
  const loginAttempts = new Map();
  const LOGIN_WINDOW_MS = 15 * 60 * 1000;
  const checkLoginRateLimit = (key) => {
    const maxAttempts = Math.max(1, Number(process.env.RGCS_LOGIN_MAX_ATTEMPTS || opts.loginMaxAttempts || 30));
    const now = Date.now();
    const list = (loginAttempts.get(key) || []).filter((ts) => now - ts < LOGIN_WINDOW_MS);
    if (list.length >= maxAttempts) {
      const retryAfterSec = Math.max(1, Math.ceil((LOGIN_WINDOW_MS - (now - list[0])) / 1000));
      return { allowed: false, retryAfterSec };
    }
    list.push(now);
    loginAttempts.set(key, list);
    return { allowed: true };
  };

  const allowPrivateProxy = Boolean(opts.allowPrivateArcGisProxy && process.env.NODE_ENV !== 'production');
  let mockArcgis = null;
  let mockArcgisUrl = null;
  const isMockArcGisAllowed = () => process.env.NODE_ENV !== 'production' || process.env.RGCS_ALLOW_ARCGIS_MOCK === 'true';
  const ensureMockArcgis = async () => {
    if (!isMockArcGisAllowed()) {
      throw new Error('Serveur ArcGIS mock désactivé en production.');
    }
    if (mockArcgisUrl) return mockArcgisUrl;
    mockArcgis = createMockArcGisServer({ maxRecordCount: 2 });
    await new Promise((r) => mockArcgis.server.listen(0, '127.0.0.1', r));
    const addr = mockArcgis.server.address();
    mockArcgisUrl = `http://127.0.0.1:${addr.port}/FeatureServer`;
    return mockArcgisUrl;
  };

  const authenticate = (req) => {
    const auth = req.headers.authorization || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : null;
    if (!token) return null;
    const payload = verifyJwt(token);
    if (!payload?.sub) return null;
    if (payload.jti) {
      const exp = revokedJtis.get(payload.jti);
      if (exp && exp * 1000 > Date.now()) return null;
      if (exp) revokedJtis.delete(payload.jti);
    }
    const user = db.getUser(payload.sub);
    if (!user || user.revoked) return null;
    return { ...user, _jwtPayload: payload };
  };

  const server = http.createServer(async (req, res) => {
    const sendJson = (r, data, status = 200) => sendJsonWithReq(r, data, status, req);
    if (req.method === 'OPTIONS') {
      res.writeHead(204, buildCorsHeaders(req));
      return res.end();
    }

    const url = new URL(req.url, 'http://127.0.0.1');
    const pathname = url.pathname.replace(/\/+$/, '') || '/';

    try {
      // --- PUBLIC ---
      if (pathname === '/api/health' && req.method === 'GET') {
        return sendJson(res, {
          status: 'ok',
          service: 'rgcs-field-collector-api',
          engine: db.engine,
          entities: db.listEntities().length,
          serials: db.listAllSerials().length,
          timestamp: new Date().toISOString(),
        });
      }

      if (pathname === '/api/auth/login' && req.method === 'POST') {
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        const uname = String(body.username || '').trim();
        const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'local').split(',')[0].trim();
        const rl = checkLoginRateLimit(`${ip}:${uname.toLowerCase()}`);
        if (!rl.allowed) {
          res.writeHead(429, { 'Content-Type': 'application/json; charset=utf-8', 'Retry-After': String(rl.retryAfterSec), ...buildCorsHeaders(req) });
          return res.end(JSON.stringify({ error: `Trop de tentatives de connexion. Réessayez dans ${rl.retryAfterSec} s.` }));
        }
        const user = db.getUser(uname);
        if (!user || user.revoked || !verifyPassword(body.password || '', user.passwordHash)) {
          return sendJson(res, { error: 'Identifiants invalides ou compte révoqué.' }, 401, req);
        }
        const token = signJwt({ sub: user.username, role: user.role, delegation: user.delegation });
        db.appendAudit({
          actor: user.username,
          role: user.role,
          action: 'LOGIN',
          targetType: 'SESSION',
          targetId: user.username,
          summary: `Connexion nominative (${user.role}).`,
          deviceId: body.deviceId || null,
        });
        return sendJson(res, {
          token,
          user: {
            username: user.username,
            fullName: user.fullName,
            role: user.role,
            delegation: user.delegation,
            equipeCode: user.equipeCode,
            charterAccepted: user.charterAccepted,
            charterAcceptedAt: user.charterAcceptedAt,
          },
        });
      }

      // --- AUTHENTICATED ---
      const user = authenticate(req);
      if (!user) return sendJson(res, { error: 'Authentification nominative requise.' }, 401);
      if (!user.charterAccepted && !CHARTER_EXEMPT_PATHS.has(pathname)) {
        return sendJson(res, { error: 'Signature préalable de la charte de confidentialité CDP requise (§6.4).' }, 403);
      }

      if (pathname === '/api/auth/me' && req.method === 'GET') {
        return sendJson(res, {
          username: user.username,
          fullName: user.fullName,
          role: user.role,
          delegation: user.delegation,
          equipeCode: user.equipeCode,
          charterAccepted: user.charterAccepted,
          charterAcceptedAt: user.charterAcceptedAt,
        });
      }

      if (pathname === '/api/auth/charter' && req.method === 'POST') {
        const at = db.acceptCharter(user.username);
        db.appendAudit({
          actor: user.username,
          role: user.role,
          action: 'CHARTER_SIGNED',
          targetType: 'USER',
          targetId: user.username,
          summary: 'Signature électronique de la charte de confidentialité CDP Sénégal (§6.4).',
        });
        return sendJson(res, { charterAccepted: true, charterAcceptedAt: at });
      }

      if (pathname === '/api/auth/logout' && req.method === 'POST') {
        if (user._jwtPayload?.jti && user._jwtPayload?.exp) {
          revokedJtis.set(user._jwtPayload.jti, user._jwtPayload.exp);
        }
        db.appendAudit({
          actor: user.username,
          role: user.role,
          action: 'LOGOUT',
          targetType: 'SESSION',
          targetId: user.username,
          summary: 'Déconnexion et révocation du jeton JWT courant.',
        });
        return sendJson(res, { ok: true }, 200, req);
      }

      if (pathname === '/api/auth/users' && req.method === 'GET') {
        if (!hasAnyRole(user, ['ADMIN_SIG'])) return sendJson(res, { error: 'Accès réservé ADMIN_SIG.' }, 403, req);
        return sendJson(res, { users: db.listUsers() }, 200, req);
      }

      if (pathname === '/api/auth/users' && req.method === 'POST') {
        if (!hasAnyRole(user, ['ADMIN_SIG'])) return sendJson(res, { error: 'Accès réservé ADMIN_SIG.' }, 403, req);
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        if (!VALID_AUTH_ROLES.includes(body.role)) {
          return sendJson(res, { error: `Rôle invalide. Valeurs autorisées : ${VALID_AUTH_ROLES.join(', ')}.` }, 400, req);
        }
        try {
          const created = db.createUser(body);
          db.appendAudit({
            actor: user.username,
            role: user.role,
            action: 'USER_CREATED',
            targetType: 'USER',
            targetId: created.username,
            summary: `Création du compte nominatif ${created.username} (${created.role}, ${created.delegation}).`,
          });
          return sendJson(res, { user: created }, 201, req);
        } catch (err) {
          return sendJson(res, { error: err.message }, 409, req);
        }
      }

      if (pathname === '/api/auth/revoke' && req.method === 'POST') {
        if (!hasAnyRole(user, ['ADMIN_SIG'])) return sendJson(res, { error: 'Accès réservé ADMIN_SIG.' }, 403);
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        db.revokeUser(body.username, body.revoked !== false);
        db.appendAudit({
          actor: user.username,
          role: user.role,
          action: body.revoked === false ? 'USER_RESTORED' : 'USER_REVOKED',
          targetType: 'USER',
          targetId: body.username,
          summary: `Statut compte nominatif ${body.username} mis à jour.`,
        });
        return sendJson(res, { ok: true });
      }

      // Workspace snapshot pull
      if (pathname === '/api/workspace' && req.method === 'GET') {
        const entities = db.listEntities({ delegation: user.delegation });
        const posteIds = new Set(entities.filter((e) => e.type === 'POSTE_HTA_BT').map((e) => e.id));
        const allN1 = db.getN1Validations();
        const allRec = db.getReceptions();
        const scopedN1 = user.delegation === 'ALL'
          ? allN1
          : Object.fromEntries(Object.entries(allN1).filter(([k, v]) => posteIds.has(k) || isWithinDelegation(user, v?.delegation)));
        const scopedRec = user.delegation === 'ALL'
          ? allRec
          : Object.fromEntries(Object.entries(allRec).filter(([k, v]) => posteIds.has(k) || isWithinDelegation(user, v?.delegation)));
        const allHse = db.getKv('hseLogs', []);
        const scopedHse = user.delegation === 'ALL'
          ? allHse
          : allHse.filter((h) => isWithinDelegation(user, h?.delegation));
        const allPhotos = db.listPhotosMeta();
        const usedPhotoIds = new Set();
        for (const e of entities) {
          if (e.photoId) usedPhotoIds.add(e.photoId);
          if (Array.isArray(e.photoIds)) for (const pid of e.photoIds) if (pid) usedPhotoIds.add(pid);
        }
        const scopedPhotos = user.delegation === 'ALL'
          ? allPhotos
          : Object.fromEntries(Object.entries(allPhotos).filter(([id, m]) => usedPhotoIds.has(id) || m?.capturedBy === user.username));
        const entityIds = new Set(entities.map((e) => e.id));
        const allAnomalies = db.getKv('anomalies', []);
        const allReserves = db.getKv('reserves', []);
        const allRisks = db.getKv('risks', []);
        const allAssignments = db.getKv('assignments', []);
        const allCrm = hasAnyRole(user, EXPORT_ROLES) ? db.getKv('crmRecords', []) : [];
        const scopedAnomalies = user.delegation === 'ALL'
          ? allAnomalies
          : allAnomalies.filter((a) => (a?.delegation ? isWithinDelegation(user, a.delegation) : !a?.entityId || entityIds.has(a.entityId)));
        const scopedReserves = user.delegation === 'ALL'
          ? allReserves
          : allReserves.filter((r) => (r?.delegation ? isWithinDelegation(user, r.delegation) : !r?.posteId || posteIds.has(r.posteId)));
        const scopedRisks = user.delegation === 'ALL'
          ? allRisks
          : allRisks.filter((r) => !r?.delegation || r.delegation === 'National' || isWithinDelegation(user, r.delegation));
        const scopedAssignments = user.delegation === 'ALL'
          ? allAssignments
          : allAssignments.filter((a) => isWithinDelegation(user, a?.delegation) || a?.assignedTo === user.username);
        const scopedCrm = user.delegation === 'ALL'
          ? allCrm
          : allCrm.filter((c) => isWithinDelegation(user, c?.delegation));
        return sendJson(res, {
          entities,
          photos: scopedPhotos,
          anomalies: scopedAnomalies,
          reserves: scopedReserves,
          risks: scopedRisks,
          assignments: scopedAssignments,
          crmRecords: scopedCrm,
          hseLogs: scopedHse,
          n1Validations: scopedN1,
          receptions: scopedRec,
          qualityConfig: db.getKv('qualityConfig', null),
          serverTime: new Date().toISOString(),
        });
      }

      // Sync batch push (delta entities + CDP phone ban + délégation + unicité série + version optimiste + merge KV)
      if (pathname === '/api/sync/push' && req.method === 'POST') {
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        const upserts = Array.isArray(body.entities) ? body.entities : [];
        const deletes = Array.isArray(body.deleteIds) ? body.deleteIds : [];
        const conflicts = [];
        const rejected = [];
        const versions = {};
        let accepted = 0;
        let deleted = 0;

        for (const e of upserts) {
          if (!e || !e.id) continue;
          const phoneField = findPhoneInObject(e);
          if (phoneField) {
            rejected.push({ id: e.id, reason: `Numéro de téléphone interdit détecté (${phoneField}).` });
            continue;
          }
          const existing = db.getEntity(e.id);
          const targetDelegation = e.delegation || existing?.delegation || user.delegation;
          if (!isWithinDelegation(user, targetDelegation) || (existing && !isWithinDelegation(user, existing.delegation))) {
            rejected.push({ id: e.id, reason: `Hors périmètre de délégation (${user.delegation} uniquement).` });
            continue;
          }
          if (existing && typeof e.version === 'number' && e.version < existing.version) {
            conflicts.push({
              id: e.id,
              kind: 'VERSION',
              clientVersion: e.version,
              serverVersion: existing.version,
              delegation: existing.delegation,
              reason: `Version locale obsolète (v${e.version} < serveur v${existing.version}).`,
            });
            continue;
          }
          if (e.type === 'COMPTEUR' && e.attrs?.numeroSerie) {
            const c = db.checkSerialConflict(e.attrs.numeroSerie, e.id);
            if (c) {
              conflicts.push({
                id: e.id,
                kind: 'SERIAL',
                serial: e.attrs.numeroSerie,
                existingEntityId: c.entity_id,
                delegation: c.delegation,
                reason: `Numéro de compteur ${e.attrs.numeroSerie} déjà attribué à ${c.entity_id} (${c.delegation}).`,
              });
              continue;
            }
          }
          const nextVersion = db.upsertEntity(
            user.delegation === 'ALL' ? e : { ...e, delegation: user.delegation },
            user.username
          );
          versions[e.id] = nextVersion;
          accepted += 1;
        }
        for (const id of deletes) {
          const existing = db.getEntity(id);
          if (existing && !isWithinDelegation(user, existing.delegation)) {
            rejected.push({ id, reason: `Suppression refusée hors délégation (${user.delegation} uniquement).` });
            continue;
          }
          if (existing && existing.type === 'POSTE_HTA_BT' && !hasAnyRole(user, ['ADMIN_SIG'])) {
            const rec = db.getReception(existing.id);
            if (rec && (rec.status === 'ACCEPTE' || rec.ouvertLot1)) {
              rejected.push({ id, reason: 'Suppression interdite sur un poste déjà accepté N3 ou ouvert Lot 1.' });
              continue;
            }
          }
          if (existing) {
            db.deleteEntity(id);
            deleted += 1;
          }
        }
        if (Array.isArray(body.anomalies)) {
          const m = mergeRecordsById(db.getKv('anomalies', []), body.anomalies);
          db.setKv('anomalies', m.merged);
          rejected.push(...m.rejected);
        }
        if (Array.isArray(body.reserves)) {
          const m = mergeRecordsById(db.getKv('reserves', []), body.reserves);
          db.setKv('reserves', m.merged);
          rejected.push(...m.rejected);
        }
        if (Array.isArray(body.risks)) {
          const m = mergeRecordsById(db.getKv('risks', []), body.risks);
          db.setKv('risks', m.merged);
          rejected.push(...m.rejected);
        }
        if (Array.isArray(body.assignments)) {
          const curList = db.getKv('assignments', []);
          const curMap = new Map(curList.map((a) => [a.id, a]));
          const allowedIncoming = [];
          for (const a of body.assignments) {
            if (!a || !a.id) continue;
            const existing = curMap.get(a.id);
            if (!isWithinDelegation(user, a.delegation || existing?.delegation)) continue;
            if (hasAnyRole(user, [...N1_ROLES, ...N3_ROLES])) {
              allowedIncoming.push(a);
            } else if (existing && (existing.assignedTo === user.username || (user.equipeCode && existing.equipeCode === user.equipeCode))) {
              // Un agent ne peut mettre à jour que le statut et les notes de sa propre tournée
              const validStatus = ['EN_COURS', 'TERMINE', 'BLOQUE', 'ASSIGNE'].includes(a.status) ? a.status : existing.status;
              allowedIncoming.push({ ...existing, status: validStatus, notes: a.notes ?? existing.notes, updatedAt: a.updatedAt || new Date().toISOString(), updatedBy: user.username });
            }
          }
          if (allowedIncoming.length) {
            const m = mergeRecordsById(curList, allowedIncoming);
            db.setKv('assignments', m.merged);
            rejected.push(...m.rejected);
          }
        }
        if (body.hse && typeof body.hse === 'object' && body.hse.validated) {
          const phoneField = findPhoneInObject(body.hse);
          if (phoneField) {
            rejected.push({ id: 'HSE', reason: `Numéro de téléphone interdit dans la fiche HSE (${phoneField}).` });
          } else {
            const day = String(body.hse.validatedAt || new Date().toISOString()).slice(0, 10);
            const eq = String(body.hse.equipeCode || user.equipeCode || user.username).trim();
            const entry = {
              id: `HSE-${day}-${eq}-${user.username}`,
              date: day,
              username: user.username,
              fullName: user.fullName,
              delegation: user.delegation,
              equipeCode: eq,
              badgeRgcs: String(body.hse.badgeRgcs || ''),
              monteurNom: String(body.hse.monteurNom || ''),
              controleurSenelec: String(body.hse.controleurSenelec || ''),
              validated: true,
              validatedAt: body.hse.validatedAt || new Date().toISOString(),
              checkedCount: Object.values(body.hse.checked || {}).filter(Boolean).length,
              deviceId: body.deviceId || null,
            };
            const m = mergeRecordsById(db.getKv('hseLogs', []), [entry]);
            db.setKv('hseLogs', m.merged);
            db.appendAudit({
              actor: user.username,
              role: user.role,
              action: 'HSE_SYNCED',
              targetType: 'HSE',
              targetId: entry.id,
              summary: `Checklist HSE synchronisée (${eq}, ${day}).`,
              deviceId: body.deviceId || null,
            });
          }
        }
        if (body.receptions && typeof body.receptions === 'object') {
          for (const [k, v] of Object.entries(body.receptions)) {
            if (!v || typeof v !== 'object') continue;
            const posteDel = db.getEntity(k)?.delegation || v.delegation;
            if (!canWriteReception(user, v, 'SYNC') || !isWithinDelegation(user, posteDel)) {
              // Ignoré si le profil n'est pas habilité (ex. agent poussant un snapshot local)
              continue;
            }
            db.setReception(k, v);
          }
        }
        if (body.n1Validations && typeof body.n1Validations === 'object' && hasAnyRole(user, N1_ROLES)) {
          for (const v of Object.values(body.n1Validations)) {
            if (!v || typeof v !== 'object') continue;
            const posteDel = db.getEntity(v.posteId)?.delegation || v.delegation;
            if (!isWithinDelegation(user, posteDel)) continue;
            db.setN1Validation(v);
          }
        }
        if (body.qualityConfig && typeof body.qualityConfig === 'object' && hasAnyRole(user, N1_ROLES)) {
          db.setKv('qualityConfig', body.qualityConfig);
        }

        if (accepted > 0 || deleted > 0) {
          db.appendAudit({
            actor: user.username,
            role: user.role,
            action: 'SYNC_PUSH',
            targetType: 'BATCH',
            targetId: `${accepted}u/${deleted}d`,
            summary: `Synchronisation : ${accepted} entité(s) enregistrée(s), ${deleted} suppression(s), ${conflicts.length} conflit(s), ${rejected.length} rejet(s).`,
            deviceId: body.deviceId || null,
          });
        }
        return sendJson(res, { accepted, deleted, conflicts, rejected, versions, serverTime: new Date().toISOString() }, rejected.length && !accepted && !deleted ? 400 : 200);
      }

      // Binary photo upload/download
      if (pathname === '/api/photos' && req.method === 'POST') {
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        if (!body.id || !body.dataBase64) return sendJson(res, { error: 'id et dataBase64 requis.' }, 400);
        const buf = Buffer.from(body.dataBase64, 'base64');
        const mimeType = body.mimeType || 'image/jpeg';
        const saved = await store.put(body.id, buf, mimeType);
        db.savePhotoMeta({
          id: body.id,
          fileName: body.fileName || `${body.id}.jpg`,
          capturedAt: body.capturedAt || new Date().toISOString(),
          capturedBy: user.username,
          mimeType,
          sizeBytes: saved.sizeBytes,
          lat: body.lat,
          lon: body.lon,
        });
        return sendJson(res, { id: body.id, remoteUrl: `/api/photos/${encodeURIComponent(body.id)}`, sizeBytes: saved.sizeBytes });
      }

      const photoMatch = pathname.match(/^\/api\/photos\/([^/]+)$/);
      if (photoMatch && req.method === 'GET') {
        const photoId = decodeURIComponent(photoMatch[1]);
        if (user.delegation !== 'ALL') {
          const info = db.getPhotoAccessInfo(photoId);
          const ownerDel = info.capturedBy ? db.getUser(info.capturedBy)?.delegation : null;
          const allowed =
            info.capturedBy === user.username ||
            info.delegations.includes(user.delegation) ||
            (info.delegations.length === 0 && ownerDel && ownerDel === user.delegation);
          if (info.exists && !allowed) {
            return sendJson(res, { error: `Accès photo refusé hors délégation (${user.delegation} uniquement).` }, 403);
          }
        }
        const item = await store.get(photoId);
        if (!item) return sendJson(res, { error: 'Photo introuvable.' }, 404);
        res.writeHead(200, { 'Content-Type': item.mimeType, ...buildCorsHeaders(req) });
        return res.end(item.buffer);
      }

      // N1 Validation per Poste
      if (pathname === '/api/n1/validate' && req.method === 'POST') {
        if (!hasAnyRole(user, N1_ROLES)) return sendJson(res, { error: 'Validation N1 réservée au Superviseur PROQUELEC.' }, 403);
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        const posteDel = db.getEntity(body.posteId)?.delegation || body.delegation;
        if (!isWithinDelegation(user, posteDel)) {
          return sendJson(res, { error: `Validation N1 refusée hors délégation (${user.delegation} uniquement).` }, 403);
        }
        const v = {
          posteId: body.posteId,
          delegation: body.delegation,
          validated: Boolean(body.validated),
          validatedAt: body.validated ? new Date().toISOString() : null,
          supervisor: body.supervisor || user.fullName,
          comment: body.comment || '',
          blockingCount: Number(body.blockingCount || 0),
        };
        db.setN1Validation(v);
        db.appendAudit({
          actor: user.username,
          role: user.role,
          action: v.validated ? 'N1_VALIDATE' : 'N1_REVOKE',
          targetType: 'POSTE_HTA_BT',
          targetId: v.posteId,
          summary: `N1 ${v.validated ? 'validé' : 'rouvert'} sur ${v.posteId}.`,
        });
        return sendJson(res, v);
      }

      // N2/N3 Reception transition
      const recMatch = pathname.match(/^\/api\/receptions\/([^/]+)\/transition$/);
      if (recMatch && req.method === 'POST') {
        const posteId = decodeURIComponent(recMatch[1]);
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        const record = body.record;
        if (!record || typeof record !== 'object') {
          return sendJson(res, { error: 'Enregistrement de réception requis.' }, 400);
        }
        if (!canWriteReception(user, record, body.action)) {
          return sendJson(res, { error: 'Action de réception non autorisée pour ce profil.' }, 403);
        }
        const posteDel = db.getEntity(posteId)?.delegation || record.delegation;
        if (!isWithinDelegation(user, posteDel)) {
          return sendJson(res, { error: `Transition réception refusée hors délégation (${user.delegation} uniquement).` }, 403);
        }
        db.setReception(posteId, record);
        db.appendAudit({
          actor: user.username,
          role: user.role,
          action: `RECEPTION_${body.action}`,
          targetType: 'POSTE_HTA_BT',
          targetId: posteId,
          summary: `Poste ${posteId} → ${record.status}${record.controle100Pct ? ' (Contrôle 100 %)' : ''}${record.ouvertLot1 ? ' [Lot 1 ANSD]' : ''}.`,
        });
        return sendJson(res, record);
      }

      // Dedup Bloom filter & instant check
      if (pathname === '/api/dedup/bloom' && req.method === 'GET') {
        const serials = db.listAllSerials();
        return sendJson(res, buildSerializedBloomFilter(serials, 0.01));
      }
      if (pathname === '/api/dedup/check' && req.method === 'GET') {
        const serial = url.searchParams.get('serial') || '';
        const exclude = url.searchParams.get('exclude') || '';
        const conflict = db.checkSerialConflict(serial, exclude);
        return sendJson(res, { serial, exists: Boolean(conflict), conflict });
      }

      // Quality config JSON
      if (pathname === '/api/config/quality' && req.method === 'PUT') {
        if (!hasAnyRole(user, N1_ROLES)) return sendJson(res, { error: 'Réservé Superviseur / Admin.' }, 403);
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        db.setKv('qualityConfig', body);
        db.appendAudit({
          actor: user.username,
          role: user.role,
          action: 'UPDATE_QUALITY_CONFIG',
          targetType: 'CONFIG',
          targetId: 'Q01-Q08',
          summary: 'Mise à jour des seuils qualité Q01–Q08.',
        });
        return sendJson(res, body);
      }

      // Audit trail (hash-chained verification)
      if (pathname === '/api/audit' && req.method === 'GET') {
        if (!hasAnyRole(user, EXPORT_ROLES)) return sendJson(res, { error: 'Accès audit réservé.' }, 403, req);
        const limit = Math.min(5000, Math.max(1, Number(url.searchParams.get('limit') || 200)));
        return sendJson(res, db.getAuditLogs(limit), 200, req);
      }

      // MDM remote wipe
      if (pathname === '/api/mdm/status' && req.method === 'GET') {
        const deviceId = url.searchParams.get('deviceId') || 'unknown';
        return sendJson(res, db.getMdmStatus(deviceId));
      }
      if (pathname === '/api/mdm/wipe-device' && req.method === 'POST') {
        if (!hasAnyRole(user, ['ADMIN_SIG'])) return sendJson(res, { error: 'Réservé ADMIN_SIG.' }, 403);
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        db.requestMdmWipe(body.deviceId, user.username, body.reason);
        db.appendAudit({
          actor: user.username,
          role: user.role,
          action: 'MDM_WIPE_REQUEST',
          targetType: 'DEVICE',
          targetId: body.deviceId,
          summary: `Demande d'effacement à distance MDM (${body.reason || 'sécurité'}).`,
        });
        return sendJson(res, { ok: true });
      }
      if (pathname === '/api/mdm/ack-wipe' && req.method === 'POST') {
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        db.ackMdmWipe(body.deviceId);
        return sendJson(res, { ok: true });
      }

      // Exports (STRICT RBAC — agents terrain bloqués §6.4 CDP + isolation délégation)
      if (pathname === '/api/exports/gpkg' && req.method === 'GET') {
        if (!hasAnyRole(user, EXPORT_ROLES)) return sendJson(res, { error: 'Export interdit au profil terrain (§6.4 CDP).' }, 403);
        const delScope = resolveExportDelegation(user, url.searchParams.get('delegation'));
        if (!delScope.ok) return sendJson(res, { error: delScope.error }, 403);
        const crs = url.searchParams.get('crs') === 'EPSG:32628' ? 'EPSG:32628' : 'EPSG:4326';
        const entities = db.listEntities({ delegation: delScope.delegation });
        const buf = buildGeoPackageBuffer(entities, crs);
        db.appendAudit({ actor: user.username, role: user.role, action: 'EXPORT_GPKG', targetType: 'EXPORT', targetId: crs, summary: `Export GeoPackage (${entities.length} objets, ${crs}).` });
        res.writeHead(200, {
          'Content-Type': 'application/geopackage+sqlite3',
          'Content-Disposition': `attachment; filename="RGCS_Senelec_${crs.replace(':', '')}.gpkg"`,
          ...buildCorsHeaders(req),
        });
        return res.end(buf);
      }

      if (pathname === '/api/exports/gdb' && req.method === 'GET') {
        if (!hasAnyRole(user, EXPORT_ROLES)) return sendJson(res, { error: 'Export interdit au profil terrain (§6.4 CDP).' }, 403);
        const delScope = resolveExportDelegation(user, url.searchParams.get('delegation'));
        if (!delScope.ok) return sendJson(res, { error: delScope.error }, 403);
        const crs = url.searchParams.get('crs') === 'EPSG:32628' ? 'EPSG:32628' : 'EPSG:4326';
        const entities = db.listEntities({ delegation: delScope.delegation });
        const result = await exportFileGeodatabaseViaGdal(entities, crs);
        if (!result.available) return sendJson(res, result, 501);
        res.writeHead(200, {
          'Content-Type': 'application/zip',
          'Content-Disposition': 'attachment; filename="RGCS_Senelec.gdb.zip"',
          ...buildCorsHeaders(req),
        });
        return res.end(result.buffer);
      }

      if (pathname === '/api/exports/geojson' && req.method === 'GET') {
        if (!hasAnyRole(user, EXPORT_ROLES)) return sendJson(res, { error: 'Export interdit au profil terrain (§6.4 CDP).' }, 403);
        const delScope = resolveExportDelegation(user, url.searchParams.get('delegation'));
        if (!delScope.ok) return sendJson(res, { error: delScope.error }, 403);
        const crs = url.searchParams.get('crs') === 'EPSG:32628' ? 'EPSG:32628' : 'EPSG:4326';
        const entities = db.listEntities({ delegation: delScope.delegation });
        return sendJson(res, entitiesToGeoJsonServer(entities, crs));
      }

      // OGC API - Features (conforme standard ouvert SIG — protégé RBAC + délégation)
      if (pathname === '/api/ogc/collections' && req.method === 'GET') {
        if (!hasAnyRole(user, EXPORT_ROLES)) return sendJson(res, { error: 'Accès OGC API interdit au profil terrain (§6.4 CDP).' }, 403);
        return sendJson(res, {
          collections: ['POSTE_HTA_BT', 'TRANSFORMATEUR', 'TABLEAU_BT', 'DEPART_BT', 'TRONCON_BT', 'SUPPORT_NICHE', 'COFFRET', 'BRANCHEMENT', 'PDL', 'COMPTEUR', 'ECLAIRAGE_PUBLIC', 'SOURCE_ISOLEE'].map((id) => ({
            id,
            title: id,
            crs: ['http://www.opengis.net/def/crs/OGC/1.3/CRS84', 'http://www.opengis.net/def/crs/EPSG/0/32628'],
            links: [{ rel: 'items', type: 'application/geo+json', href: `/api/ogc/collections/${id}/items` }],
          })),
        });
      }
      const ogcMatch = pathname.match(/^\/api\/ogc\/collections\/([^/]+)\/items$/);
      if (ogcMatch && req.method === 'GET') {
        if (!hasAnyRole(user, EXPORT_ROLES)) return sendJson(res, { error: 'Accès OGC API interdit au profil terrain (§6.4 CDP).' }, 403);
        const delScope = resolveExportDelegation(user, url.searchParams.get('delegation'));
        if (!delScope.ok) return sendJson(res, { error: delScope.error }, 403);
        const type = decodeURIComponent(ogcMatch[1]);
        const limit = Math.min(5000, Math.max(1, Number(url.searchParams.get('limit') || 500)));
        const entities = db.listEntities({ type, delegation: delScope.delegation, limit });
        return sendJson(res, { ...entitiesToGeoJsonServer(entities, 'EPSG:4326'), numberReturned: entities.length }, 200, req);
      }

      // Offline MBTiles pack generator (conteneur SQLite MBTiles 1.3)
      if (pathname === '/api/tiles/mbtiles' && req.method === 'POST') {
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        const bounds = Array.isArray(body.bounds) && body.bounds.length === 4 ? body.bounds : [-17.52, 14.64, -17.38, 14.79];
        const buf = buildMbTilesBuffer({ name: body.name || 'RGCS_Pack', bounds, minZoom: body.minZoom || 12, maxZoom: body.maxZoom || 16 });
        res.writeHead(200, {
          'Content-Type': 'application/vnd.sqlite3',
          'Content-Disposition': `attachment; filename="${String(body.name || 'rgcs_pack').replace(/[^A-Za-z0-9_-]/g, '_')}.mbtiles"`,
          ...buildCorsHeaders(req),
        });
        return res.end(buf);
      }

      // Workforce (assignation & suivi de tournées terrain)
      if (pathname === '/api/workforce/assignments' && req.method === 'GET') {
        const list = db.getKv('assignments', []);
        const scoped = user.delegation === 'ALL' ? list : list.filter((a) => isWithinDelegation(user, a?.delegation) || a?.assignedTo === user.username);
        return sendJson(res, { assignments: scoped }, 200, req);
      }
      if (pathname === '/api/workforce/assignments' && req.method === 'POST') {
        if (!hasAnyRole(user, [...N1_ROLES, ...N3_ROLES])) return sendJson(res, { error: 'Création/assignation de tournée réservée aux superviseurs.' }, 403, req);
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        if (!body.id || !body.title) return sendJson(res, { error: 'id et title requis.' }, 400, req);
        const phoneField = findPhoneInObject(body);
        if (phoneField) return sendJson(res, { error: `Numéro de téléphone interdit (${phoneField}).` }, 400, req);
        if (!isWithinDelegation(user, body.delegation)) return sendJson(res, { error: `Hors délégation (${user.delegation}).` }, 403, req);
        const nowIso = new Date().toISOString();
        const rec = { ...body, updatedAt: nowIso, updatedBy: user.username, createdAt: body.createdAt || nowIso, createdBy: body.createdBy || user.username };
        const m = mergeRecordsById(db.getKv('assignments', []), [rec]);
        db.setKv('assignments', m.merged);
        db.appendAudit({ actor: user.username, role: user.role, action: 'WORKFORCE_SAVE', targetType: 'ASSIGNMENT', targetId: rec.id, summary: `Tournée ${rec.title} (${rec.status}) → ${rec.assignedTo || 'non assignée'}.` });
        return sendJson(res, { assignment: rec }, 200, req);
      }
      const wfMatch = pathname.match(/^\/api\/workforce\/assignments\/([^/]+)$/);
      if (wfMatch && req.method === 'PUT') {
        const id = decodeURIComponent(wfMatch[1]);
        const list = db.getKv('assignments', []);
        const existing = list.find((a) => a.id === id);
        if (!existing) return sendJson(res, { error: 'Tournée introuvable.' }, 404, req);
        if (!isWithinDelegation(user, existing.delegation) && existing.assignedTo !== user.username) {
          return sendJson(res, { error: 'Accès hors périmètre.' }, 403, req);
        }
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        const phoneField = findPhoneInObject(body);
        if (phoneField) return sendJson(res, { error: `Numéro de téléphone interdit (${phoneField}).` }, 400, req);
        const isSup = hasAnyRole(user, [...N1_ROLES, ...N3_ROLES]);
        if (!isSup && existing.assignedTo !== user.username && !(user.equipeCode && existing.equipeCode === user.equipeCode)) {
          return sendJson(res, { error: 'Seul le responsable assigné ou un superviseur peut modifier cette tournée.' }, 403, req);
        }
        const nowIso = new Date().toISOString();
        const updated = isSup
          ? { ...existing, ...body, id, updatedAt: nowIso, updatedBy: user.username }
          : { ...existing, status: ['EN_COURS', 'TERMINE', 'BLOQUE', 'ASSIGNE'].includes(body.status) ? body.status : existing.status, notes: body.notes ?? existing.notes, updatedAt: nowIso, updatedBy: user.username };
        db.setKv('assignments', list.map((a) => (a.id === id ? updated : a)));
        db.appendAudit({ actor: user.username, role: user.role, action: 'WORKFORCE_UPDATE', targetType: 'ASSIGNMENT', targetId: id, summary: `Tournée ${id} → ${updated.status}.` });
        return sendJson(res, { assignment: updated }, 200, req);
      }

      // CRM H2MC (réconciliation abonnés — réservé EXPORT_ROLES, zéro téléphone ni donnée commerciale)
      if (pathname === '/api/crm/records' && req.method === 'GET') {
        if (!hasAnyRole(user, EXPORT_ROLES)) return sendJson(res, { error: 'Accès CRM H2MC réservé.' }, 403, req);
        const all = db.getKv('crmRecords', []);
        const scoped = user.delegation === 'ALL' ? all : all.filter((c) => isWithinDelegation(user, c?.delegation));
        return sendJson(res, { records: scoped }, 200, req);
      }
      if (pathname === '/api/crm/import' && req.method === 'POST') {
        if (!hasAnyRole(user, EXPORT_ROLES)) return sendJson(res, { error: 'Import CRM H2MC réservé.' }, 403, req);
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        const incoming = Array.isArray(body.records) ? body.records : [];
        const clean = [];
        let rejectedCount = 0;
        const nowIso = new Date().toISOString();
        for (const r of incoming) {
          const serial = String(r?.numeroCompteur || '').trim().toUpperCase();
          if (!serial) { rejectedCount += 1; continue; }
          if (r.delegation && !isWithinDelegation(user, r.delegation)) { rejectedCount += 1; continue; }
          // Whitelist stricte des champs techniques (zéro téléphone, zéro champ commercial)
          const item = {
            id: `CRM-${serial}`,
            numeroCompteur: serial,
            policeAbonnement: r.policeAbonnement ? String(r.policeAbonnement).trim() : undefined,
            codePdlCrm: r.codePdlCrm ? String(r.codePdlCrm).trim() : undefined,
            delegation: user.delegation === 'ALL' ? r.delegation : user.delegation,
            agence: r.agence ? String(r.agence).trim() : undefined,
            quartier: r.quartier ? String(r.quartier).trim() : undefined,
            typeCompteurCrm: r.typeCompteurCrm ? String(r.typeCompteurCrm).trim() : undefined,
            puissanceSouscrite: r.puissanceSouscrite ? String(r.puissanceSouscrite).trim() : undefined,
            statutCrm: r.statutCrm ? String(r.statutCrm).trim() : 'Actif',
            importedAt: nowIso,
            importedBy: user.username,
          };
          const phoneCheck = findPhoneInObject({ agence: item.agence, quartier: item.quartier, type: item.typeCompteurCrm });
          if (phoneCheck) { rejectedCount += 1; continue; }
          clean.push(item);
        }
        const crmMap = new Map(db.getKv('crmRecords', []).map((x) => [x.id, x]));
        for (const item of clean) crmMap.set(item.id, item);
        const mergedCrm = Array.from(crmMap.values());
        db.setKv('crmRecords', mergedCrm);
        db.appendAudit({ actor: user.username, role: user.role, action: 'CRM_IMPORT', targetType: 'CRM_H2MC', targetId: `${clean.length}`, summary: `Import CRM H2MC : ${clean.length} fiche(s) acceptée(s), ${rejectedCount} écartée(s).` });
        return sendJson(res, { imported: clean.length, total: mergedCrm.length, rejectedCount }, 200, req);
      }

      // ArcGIS OAuth2 PKCE token exchange / refresh (avec protection SSRF)
      if (pathname === '/api/arcgis/oauth/exchange' && req.method === 'POST') {
        if (!hasAnyRole(user, EXPORT_ROLES)) return sendJson(res, { error: 'Connecteur ArcGIS réservé.' }, 403, req);
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        const portalUrl = body.useLocalMock && isMockArcGisAllowed()
          ? (await ensureMockArcgis()).replace(/\/FeatureServer$/, '')
          : body.portalUrl;
        if (!portalUrl) return sendJson(res, { error: 'portalUrl requis.' }, 400, req);
        if (!body.useLocalMock && !allowPrivateProxy) {
          const check = isSafeExternalUrl(portalUrl);
          if (!check.ok) return sendJson(res, { error: check.reason }, 403, req);
        }
        const tok = await exchangeArcGisOAuthToken({
          portalUrl,
          clientId: body.clientId,
          code: body.code,
          redirectUri: body.redirectUri,
          codeVerifier: body.codeVerifier,
          refreshToken: body.refreshToken,
        });
        return sendJson(res, tok, 200, req);
      }

      // ArcGIS REST Server-Side Proxy (real HTTP calls to Esri or embedded mock, SSRF-protected)
      if (pathname === '/api/arcgis/mock-url' && req.method === 'GET') {
        if (!hasAnyRole(user, EXPORT_ROLES)) return sendJson(res, { error: 'Connecteur ArcGIS réservé.' }, 403, req);
        if (!isMockArcGisAllowed()) return sendJson(res, { error: 'Serveur mock désactivé en production.' }, 403, req);
        const u = await ensureMockArcgis();
        return sendJson(res, { url: u }, 200, req);
      }
      if (pathname.startsWith('/api/arcgis/proxy/') && req.method === 'POST') {
        if (!hasAnyRole(user, EXPORT_ROLES)) return sendJson(res, { error: 'Connecteur ArcGIS réservé.' }, 403, req);
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        if (body.useLocalMock && !isMockArcGisAllowed()) {
          return sendJson(res, { error: 'Serveur mock désactivé en production.' }, 403, req);
        }
        const targetUrl = body.useLocalMock ? await ensureMockArcgis() : body.featureServerUrl;
        if (!targetUrl) return sendJson(res, { error: 'featureServerUrl requis.' }, 400, req);
        if (!body.useLocalMock && !allowPrivateProxy) {
          const check = isSafeExternalUrl(targetUrl);
          if (!check.ok) return sendJson(res, { error: check.reason }, 403, req);
        }

        const op = pathname.replace('/api/arcgis/proxy/', '');
        if (op === 'test') return sendJson(res, await fetchArcGisServiceInfo(targetUrl, body.token));
        if (op === 'schema') return sendJson(res, await fetchArcGisLayerSchema(targetUrl, body.layerId ?? 0, body.token));
        if (op === 'pull') return sendJson(res, await queryArcGisLayerAll({ ...body, featureServerUrl: targetUrl }));
        if (op === 'push') {
          const r = await applyArcGisEdits({ ...body, featureServerUrl: targetUrl });
          db.appendAudit({ actor: user.username, role: user.role, action: 'ARCGIS_APPLY_EDITS', targetType: 'LAYER', targetId: String(body.layerId ?? 0), summary: `applyEdits vers ${targetUrl} (${(body.adds || []).length} ajouts, ${(body.updates || []).length} màj).` });
          return sendJson(res, r);
        }
        if (op === 'attachment') {
          const buf = Buffer.from(body.dataBase64 || '', 'base64');
          return sendJson(res, await addArcGisAttachment({ featureServerUrl: targetUrl, layerId: body.layerId ?? 0, objectId: body.objectId, fileName: body.fileName || 'photo.jpg', mimeType: body.mimeType || 'image/jpeg', buffer: buf, token: body.token }));
        }
        if (op === 'replica') return sendJson(res, await createArcGisReplica({ featureServerUrl: targetUrl, replicaName: body.replicaName, layers: body.layers, token: body.token }));
      }

      sendJson(res, { error: `Route non trouvée : ${req.method} ${pathname}` }, 404);
    } catch (err) {
      sendJson(res, { error: err?.message || 'Erreur interne serveur.' }, 500);
    }
  });

  const closeAll = async () => {
    await new Promise((r) => server.close(() => r()));
    if (mockArcgis) await new Promise((r) => mockArcgis.server.close(() => r()));
    db.close();
  };

  return { server, db, store, closeAll };
}

// Lancement direct en mode CLI
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 8787);
  const host = process.env.HOST || '0.0.0.0';
  const { server } = createApiServer();
  server.listen(port, host, () => {
    console.log(`[RGCS API] Listening on http://${host}:${port}`);
  });
}
