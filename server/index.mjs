import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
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
  isSafeExternalUrl,
  signJwt,
  verifyJwt,
  verifyPassword,
} from './auth.mjs';
import { RgcsDatabase } from './db.mjs';
import { buildSerializedBloomFilter, buildSerializedBloomFilterAsync } from './dedup.mjs';
import {
  canUserCallSyncPush,
  canUserWriteEntityType,
  getPublicRolesCatalog,
  hasPermission,
  resolveUserPermissions,
  validateUserAssignment,
} from './roles.mjs';
import {
  buildGeoPackageBuffer,
  buildMbTilesBuffer,
  entitiesToGeoJsonServer,
  exportFileGeodatabaseViaGdal,
} from './gis.mjs';
import { createMockArcGisServer } from './mockArcgisServer.mjs';
import { createDatabase } from './pgDb.mjs';
import { PhotoObjectStore } from './storage.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
function toPublicUser(user) {
  if (!user) return null;
  return {
    username: user.username,
    fullName: user.fullName,
    role: user.role,
    delegation: user.delegation,
    sd: user.sd || null,
    equipeCode: user.equipeCode || null,
    organization: user.organization || null,
    jobTitle: user.jobTitle || null,
    wave: user.wave || null,
    mustChangePassword: Boolean(user.mustChangePassword),
    extraPermissions: Array.isArray(user.extraPermissions) ? user.extraPermissions : [],
    deniedPermissions: Array.isArray(user.deniedPermissions) ? user.deniedPermissions : [],
    permissions: Array.from(resolveUserPermissions(user)),
    charterAccepted: Boolean(user.charterAccepted),
    charterAcceptedAt: user.charterAcceptedAt || null,
    revoked: Boolean(user.revoked),
    createdAt: user.createdAt || null,
    updatedAt: user.updatedAt || null,
  };
}
const DEFAULT_MAX_BODY_BYTES = Math.max(5, Number(process.env.RGCS_MAX_BODY_MB || 25)) * 1024 * 1024;
const GZIP_THRESHOLD_BYTES = 2048;

function readBody(req, maxBytes = DEFAULT_MAX_BODY_BYTES) {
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
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, If-None-Match',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Expose-Headers': 'ETag, Content-Disposition',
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

function acceptsGzip(req) {
  return /\bgzip\b/i.test(String(req?.headers?.['accept-encoding'] || ''));
}

function sendJsonWithReq(res, data, status = 200, req = null, extraHeaders = null) {
  const payload = typeof data === 'string' ? data : JSON.stringify(data);
  const raw = Buffer.from(payload, 'utf8');
  const cors = buildCorsHeaders(req);
  const vary = cors.Vary ? `${cors.Vary}, Accept-Encoding` : 'Accept-Encoding';
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    ...cors,
    ...(extraHeaders || {}),
    Vary: vary,
  };
  if (raw.length >= GZIP_THRESHOLD_BYTES && acceptsGzip(req)) {
    const gz = zlib.gzipSync(raw, { level: 6 });
    headers['Content-Encoding'] = 'gzip';
    headers['Content-Length'] = String(gz.length);
    res.writeHead(status, headers);
    res.end(gz);
    return;
  }
  headers['Content-Length'] = String(raw.length);
  res.writeHead(status, headers);
  res.end(raw);
}

function filterPhoneFreeRecords(incoming) {
  const clean = [];
  const rejected = [];
  for (const item of Array.isArray(incoming) ? incoming : []) {
    if (!item || !item.id) continue;
    const phoneField = findPhoneInObject(item);
    if (phoneField) {
      rejected.push({ id: String(item.id), reason: `Numéro de téléphone interdit détecté (${phoneField}).` });
      continue;
    }
    clean.push(item);
  }
  return { clean, rejected };
}

const CHARTER_EXEMPT_PATHS = new Set([
  '/api/auth/me',
  '/api/auth/roles',
  '/api/auth/charter',
  '/api/auth/change-password',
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
  if (isN3Action) return hasPermission(user, 'n3:decide');
  return hasPermission(user, 'n1:validate') || hasPermission(user, 'n3:decide');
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
  const db = opts.db || new RgcsDatabase(dbPath);
  const store = opts.store || new PhotoObjectStore(opts.photosDir || path.join(dataDir, 'photos'));

  // Cache mémoire du filtre de Bloom par périmètre (max 16 entrées, invalidé par version de serial_index + ETag 304)
  const bloomCache = new Map();
  let activeConnections = 0;

  // Révocation JWT (persistée en base pour cohérence multi-workers + cache mémoire rapide)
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

  const authenticate = async (req) => {
    const auth = req.headers.authorization || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : null;
    if (!token) return null;
    const payload = verifyJwt(token);
    if (!payload?.sub) return null;
    if (payload.jti) {
      const exp = revokedJtis.get(payload.jti);
      if (exp && exp * 1000 > Date.now()) return null;
      if (exp) revokedJtis.delete(payload.jti);
      if (db.isJtiRevoked && await db.isJtiRevoked(payload.jti)) return null;
    }
    const user = await db.getUser(payload.sub);
    if (!user || user.revoked) return null;
    return { ...user, _jwtPayload: payload };
  };

  const server = http.createServer(async (req, res) => {
    const sendJson = (r, data, status = 200, _req = null, extraHeaders = null) => sendJsonWithReq(r, data, status, req, extraHeaders);
    if (req.method === 'OPTIONS') {
      res.writeHead(204, buildCorsHeaders(req));
      return res.end();
    }

    const url = new URL(req.url, 'http://127.0.0.1');
    const pathname = url.pathname.replace(/\/+$/, '') || '/';

    try {
      // --- PUBLIC ---
      if (pathname === '/api/health' && req.method === 'GET') {
        const [entitiesCount, serialsCount, crmCount] = await Promise.all([
          db.countEntities(),
          db.countSerials(),
          db.countCrm(),
        ]);
        return sendJson(res, {
          status: 'ok',
          service: 'rgcs-field-collector-api',
          engine: db.engine,
          photoBackend: store.backend,
          entities: entitiesCount,
          serials: serialsCount,
          crmRecords: crmCount,
          activeConnections,
          memoryMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
          uptimeSec: Math.round(process.uptime()),
          pid: process.pid,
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
        const user = await db.getUser(uname);
        if (!user || user.revoked || !verifyPassword(body.password || '', user.passwordHash)) {
          return sendJson(res, { error: 'Identifiants invalides ou compte révoqué.' }, 401, req);
        }
        const token = signJwt({ sub: user.username, role: user.role, delegation: user.delegation });
        await db.appendAudit({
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
          user: toPublicUser(user),
        });
      }

      // --- AUTHENTICATED ---
      const user = await authenticate(req);
      if (!user) return sendJson(res, { error: 'Authentification nominative requise.' }, 401);
      if (!user.charterAccepted && !CHARTER_EXEMPT_PATHS.has(pathname)) {
        return sendJson(res, { error: 'Signature préalable de la charte de confidentialité CDP requise (§6.4).' }, 403);
      }

      if (pathname === '/api/auth/me' && req.method === 'GET') {
        return sendJson(res, toPublicUser(user));
      }

      if (pathname === '/api/auth/roles' && req.method === 'GET') {
        return sendJson(res, getPublicRolesCatalog(), 200, req);
      }

      if (pathname === '/api/auth/change-password' && req.method === 'POST') {
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        const curPw = String(body.currentPassword || '');
        const newPw = String(body.newPassword || '');
        if (!verifyPassword(curPw, user.passwordHash)) {
          return sendJson(res, { error: 'Mot de passe actuel incorrect.' }, 401, req);
        }
        if (newPw.length < 8) {
          return sendJson(res, { error: 'Le nouveau mot de passe doit contenir au moins 8 caractères.' }, 400, req);
        }
        if (newPw === curPw) {
          return sendJson(res, { error: 'Le nouveau mot de passe doit différer de l’ancien.' }, 400, req);
        }
        await db.setUserPassword(user.username, newPw, false);
        await db.appendAudit({
          actor: user.username,
          role: user.role,
          action: 'PASSWORD_CHANGED',
          targetType: 'USER',
          targetId: user.username,
          summary: 'Rotation volontaire ou initiale du mot de passe.',
        });
        return sendJson(res, { ok: true, mustChangePassword: false }, 200, req);
      }

      if (pathname === '/api/auth/charter' && req.method === 'POST') {
        const at = await db.acceptCharter(user.username);
        await db.appendAudit({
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
          if (db.revokeJti) await db.revokeJti(user._jwtPayload.jti, user._jwtPayload.exp);
        }
        await db.appendAudit({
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
        if (!hasPermission(user, 'users:manage')) return sendJson(res, { error: 'Accès réservé ADMIN_SIG.' }, 403, req);
        const hasFilter = ['role', 'delegation', 'wave', 'status', 'search', 'limit', 'offset'].some((k) => url.searchParams.has(k));
        if (hasFilter) {
          const r = await db.listUsers({
            role: url.searchParams.get('role') || 'ALL',
            delegation: url.searchParams.get('delegation') || 'ALL',
            wave: url.searchParams.get('wave') || 'ALL',
            status: url.searchParams.get('status') || 'ALL',
            search: url.searchParams.get('search') || '',
            limit: url.searchParams.get('limit') ? Number(url.searchParams.get('limit')) : undefined,
            offset: url.searchParams.get('offset') ? Number(url.searchParams.get('offset')) : 0,
          });
          return sendJson(res, { ...r, users: r.users.map(toPublicUser) }, 200, req);
        }
        const all = await db.listUsers();
        return sendJson(res, { users: all.map(toPublicUser), total: all.length }, 200, req);
      }

      if (pathname === '/api/auth/users' && req.method === 'POST') {
        if (!hasPermission(user, 'users:manage')) return sendJson(res, { error: 'Accès réservé ADMIN_SIG.' }, 403, req);
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        const check = validateUserAssignment({
          role: body.role,
          delegation: body.delegation || 'Dakar',
          extraPermissions: body.extraPermissions,
          deniedPermissions: body.deniedPermissions,
        });
        if (!check.ok) return sendJson(res, { error: check.error }, 400, req);
        const phoneField = findPhoneInObject({ fullName: body.fullName, jobTitle: body.jobTitle, equipeCode: body.equipeCode });
        if (phoneField) return sendJson(res, { error: `Numéro de téléphone interdit (${phoneField}).` }, 400, req);
        try {
          const created = await db.createUser(body);
          await db.appendAudit({
            actor: user.username,
            role: user.role,
            action: 'USER_CREATED',
            targetType: 'USER',
            targetId: created.username,
            summary: `Création du compte nominatif ${created.username} (${created.role}, ${created.delegation}${created.wave ? `, ${created.wave}` : ''}).`,
          });
          return sendJson(res, { user: toPublicUser(created) }, 201, req);
        } catch (err) {
          return sendJson(res, { error: err.message }, 409, req);
        }
      }

      if (pathname === '/api/auth/users/wave' && req.method === 'POST') {
        if (!hasPermission(user, 'users:manage')) return sendJson(res, { error: 'Accès réservé ADMIN_SIG.' }, 403, req);
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        const wave = String(body.wave || '').trim();
        if (!wave) return sendJson(res, { error: 'Code vague requis.' }, 400, req);
        const revoked = body.revoked === true;
        const updated = await db.setWaveRevoked(wave, revoked);
        await db.appendAudit({
          actor: user.username,
          role: user.role,
          action: revoked ? 'WAVE_REVOKED' : 'WAVE_ACTIVATED',
          targetType: 'WAVE',
          targetId: wave,
          summary: `Vague ${wave} : ${updated} compte(s) ${revoked ? 'désactivé(s)' : 'activé(s)'}.`,
        });
        return sendJson(res, { ok: true, wave, revoked, updated }, 200, req);
      }

      const userMatch = pathname.match(/^\/api\/auth\/users\/([^/]+)$/);
      if (userMatch && req.method === 'PUT') {
        if (!hasPermission(user, 'users:manage')) return sendJson(res, { error: 'Accès réservé ADMIN_SIG.' }, 403, req);
        const targetUsername = decodeURIComponent(userMatch[1]);
        const existing = await db.getUser(targetUsername);
        if (!existing) return sendJson(res, { error: `Compte ${targetUsername} introuvable.` }, 404, req);
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        const check = validateUserAssignment({
          role: body.role ?? existing.role,
          delegation: body.delegation ?? existing.delegation,
          extraPermissions: body.extraPermissions ?? existing.extraPermissions,
          deniedPermissions: body.deniedPermissions ?? existing.deniedPermissions,
        });
        if (!check.ok) return sendJson(res, { error: check.error }, 400, req);
        const phoneField = findPhoneInObject({ fullName: body.fullName, jobTitle: body.jobTitle, equipeCode: body.equipeCode });
        if (phoneField) return sendJson(res, { error: `Numéro de téléphone interdit (${phoneField}).` }, 400, req);
        try {
          const updated = await db.updateUser(targetUsername, body);
          await db.appendAudit({
            actor: user.username,
            role: user.role,
            action: 'USER_UPDATED',
            targetType: 'USER',
            targetId: targetUsername,
            summary: `Mise à jour du compte ${targetUsername} (${updated.role}, ${updated.delegation}, revoked=${updated.revoked}).`,
          });
          return sendJson(res, { user: toPublicUser(updated) }, 200, req);
        } catch (err) {
          return sendJson(res, { error: err.message }, 400, req);
        }
      }

      if (pathname === '/api/auth/revoke' && req.method === 'POST') {
        if (!hasPermission(user, 'users:manage')) return sendJson(res, { error: 'Accès réservé ADMIN_SIG.' }, 403);
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        await db.revokeUser(body.username, body.revoked !== false);
        await db.appendAudit({
          actor: user.username,
          role: user.role,
          action: body.revoked === false ? 'USER_RESTORED' : 'USER_REVOKED',
          targetType: 'USER',
          targetId: body.username,
          summary: `Statut compte nominatif ${body.username} mis à jour.`,
        });
        return sendJson(res, { ok: true });
      }

      // Catalogue léger postes HTA/BT & départs (permet à une tablette de choisir son poste sans télécharger 2,3M clients)
      if (pathname === '/api/postes' && req.method === 'GET') {
        const includeDeparts = url.searchParams.get('includeDeparts') !== '0';
        const reqDel = url.searchParams.get('delegation');
        const delegation = user.delegation === 'ALL' ? (reqDel || 'ALL') : user.delegation;
        const items = await db.listPostesSummary(delegation, includeDeparts);
        return sendJson(res, { items, total: items.length, delegation });
      }

      // Compteurs globaux rapides (GROUP BY type, sans charger les objets)
      if (pathname === '/api/entities/summary' && req.method === 'GET') {
        const reqDel = url.searchParams.get('delegation');
        const delegation = user.delegation === 'ALL' ? (reqDel || 'ALL') : user.delegation;
        const [byType, total, serials, photos, crmTotal] = await Promise.all([
          db.getEntityCountsByType(delegation),
          db.countEntities({ delegation }),
          db.countSerials(),
          db.countPhotos(),
          hasPermission(user, 'crm:read') ? db.countCrm({ delegation }) : Promise.resolve(0),
        ]);
        return sendJson(res, { delegation, total, byType, serials, photos, crmTotal, engine: db.engine });
      }

      // Workspace pull (supporte pagination par curseur, delta ?since=, filtre ?posteId=/?departId=/?bbox= et mode rétrocompatible)
      if (pathname === '/api/workspace' && req.method === 'GET') {
        const posteId = url.searchParams.get('posteId') || undefined;
        const departId = url.searchParams.get('departId') || undefined;
        const parentId = url.searchParams.get('parentId') || undefined;
        const type = url.searchParams.get('type') || undefined;
        const bbox = url.searchParams.get('bbox') || undefined;
        const since = url.searchParams.get('since') || undefined;
        const cursor = url.searchParams.get('cursor') || undefined;
        const reqDel = url.searchParams.get('delegation');
        const delegation = user.delegation === 'ALL' ? (reqDel || 'ALL') : user.delegation;
        const isPaged = url.searchParams.get('paginated') === '1' || Boolean(url.searchParams.get('limit') || cursor || since || posteId || departId || bbox);
        const includeMeta = url.searchParams.get('includeMeta') !== '0' && !cursor;
        const includeCrm = url.searchParams.get('includeCrm') !== '0' && !cursor && hasPermission(user, 'crm:read');
        const rawLimit = Number(url.searchParams.get('limit') || (isPaged ? 2000 : 50000));
        const limit = Math.max(1, Math.min(50000, Number.isFinite(rawLimit) ? rawLimit : 2000));
        const offset = Math.max(0, Number(url.searchParams.get('offset') || 0));

        const page = await db.listEntitiesPaged({
          delegation,
          type,
          posteId,
          departId,
          parentId,
          bbox,
          since,
          cursor,
          limit,
          offset,
          skipCount: Boolean(cursor),
        });
        const entities = page.items;
        const usedPhotoIds = [];
        const seenPhotos = new Set();
        for (const e of entities) {
          if (e.photoId && !seenPhotos.has(e.photoId)) { seenPhotos.add(e.photoId); usedPhotoIds.push(e.photoId); }
          if (Array.isArray(e.photoIds)) {
            for (const pid of e.photoIds) if (pid && !seenPhotos.has(pid)) { seenPhotos.add(pid); usedPhotoIds.push(pid); }
          }
        }
        const scopedPhotos = await db.listPhotosMetaForIds(usedPhotoIds, includeMeta && !posteId && !departId ? user.username : null);

        if (!includeMeta) {
          return sendJson(res, {
            entities,
            photos: scopedPhotos,
            meta: {
              totalEntities: page.total,
              returnedEntities: entities.length,
              hasMore: page.hasMore,
              nextCursor: page.nextCursor,
              delta: Boolean(since),
              engine: db.engine,
            },
            serverTime: new Date().toISOString(),
          });
        }

        const posteIds = new Set(entities.filter((e) => e.type === 'POSTE_HTA_BT').map((e) => e.id));
        if (posteId) posteIds.add(posteId);
        const [allN1, allRec, scopedHse, scopedAnomalies, scopedReserves, scopedRisks, scopedAssignments, crmTotal, crmPage, qualityConfig] = await Promise.all([
          db.getN1Validations(),
          db.getReceptions(),
          db.listHseLogs({ delegation }),
          db.listAnomalies({ delegation }),
          db.listReserves({ delegation }),
          db.listRisks({ delegation }),
          db.listAssignments({ delegation, assignedTo: user.username }),
          hasPermission(user, 'crm:read') ? db.countCrm({ delegation }) : Promise.resolve(0),
          includeCrm ? db.listCrmPaged({ delegation, limit: 2000, offset: 0 }) : Promise.resolve({ records: [] }),
          db.getKv('qualityConfig', null),
        ]);
        const scopedN1 = user.delegation === 'ALL' && delegation === 'ALL'
          ? allN1
          : Object.fromEntries(Object.entries(allN1).filter(([k, v]) => posteIds.has(k) || isWithinDelegation({ delegation }, v?.delegation)));
        const scopedRec = user.delegation === 'ALL' && delegation === 'ALL'
          ? allRec
          : Object.fromEntries(Object.entries(allRec).filter(([k, v]) => posteIds.has(k) || isWithinDelegation({ delegation }, v?.delegation)));
        const entityIds = new Set(entities.map((e) => e.id));
        const filtAnomalies = user.delegation === 'ALL'
          ? scopedAnomalies
          : scopedAnomalies.filter((a) => (a?.delegation ? isWithinDelegation(user, a.delegation) : !a?.entityId || entityIds.has(a.entityId)));
        const filtReserves = user.delegation === 'ALL'
          ? scopedReserves
          : scopedReserves.filter((r) => (r?.delegation ? isWithinDelegation(user, r.delegation) : !r?.posteId || posteIds.has(r.posteId)));

        return sendJson(res, {
          entities,
          photos: scopedPhotos,
          anomalies: filtAnomalies,
          reserves: filtReserves,
          risks: scopedRisks,
          assignments: scopedAssignments,
          crmRecords: crmPage.records,
          crmTotal,
          hseLogs: scopedHse,
          n1Validations: scopedN1,
          receptions: scopedRec,
          qualityConfig,
          meta: {
            totalEntities: page.total,
            returnedEntities: entities.length,
            hasMore: page.hasMore,
            nextCursor: page.nextCursor,
            delta: Boolean(since),
            crmTotal,
            crmTruncated: crmTotal > crmPage.records.length,
            engine: db.engine,
          },
          serverTime: new Date().toISOString(),
        });
      }

      // Sync batch push (transaction SQLite/PG + delta entities + CDP phone ban + délégation + RBAC type objet + unicité série + version optimiste + tables indexées)
      if (pathname === '/api/sync/push' && req.method === 'POST') {
        if (!canUserCallSyncPush(user)) {
          return sendJson(res, { error: 'Profil en lecture seule : synchronisation sortante interdite.' }, 403, req);
        }
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        const upserts = Array.isArray(body.entities) ? body.entities : [];
        const deletes = Array.isArray(body.deleteIds) ? body.deleteIds : [];
        const conflicts = [];
        const rejected = [];
        const versions = {};
        let accepted = 0;
        let deleted = 0;

        const applyEntitySyncSync = () => {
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
            const targetType = e.type || existing?.type;
            if (!canUserWriteEntityType(user, targetType) || (existing && !canUserWriteEntityType(user, existing.type))) {
              rejected.push({ id: e.id, reason: `Type d'objet ${targetType} interdit pour le rôle ${user.role}.` });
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
            if (existing && !canUserWriteEntityType(user, existing.type)) {
              rejected.push({ id, reason: `Suppression de ${existing.type} interdite pour le rôle ${user.role}.` });
              continue;
            }
            if (existing && existing.type === 'POSTE_HTA_BT' && !hasPermission(user, 'entity:delete:locked_poste')) {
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
        };

        const applyEntitySyncAsync = async () => {
          for (const e of upserts) {
            if (!e || !e.id) continue;
            const phoneField = findPhoneInObject(e);
            if (phoneField) {
              rejected.push({ id: e.id, reason: `Numéro de téléphone interdit détecté (${phoneField}).` });
              continue;
            }
            const existing = await db.getEntity(e.id);
            const targetDelegation = e.delegation || existing?.delegation || user.delegation;
            if (!isWithinDelegation(user, targetDelegation) || (existing && !isWithinDelegation(user, existing.delegation))) {
              rejected.push({ id: e.id, reason: `Hors périmètre de délégation (${user.delegation} uniquement).` });
              continue;
            }
            const targetType = e.type || existing?.type;
            if (!canUserWriteEntityType(user, targetType) || (existing && !canUserWriteEntityType(user, existing.type))) {
              rejected.push({ id: e.id, reason: `Type d'objet ${targetType} interdit pour le rôle ${user.role}.` });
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
              const c = await db.checkSerialConflict(e.attrs.numeroSerie, e.id);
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
            const nextVersion = await db.upsertEntity(
              user.delegation === 'ALL' ? e : { ...e, delegation: user.delegation },
              user.username
            );
            versions[e.id] = nextVersion;
            accepted += 1;
          }
          for (const id of deletes) {
            const existing = await db.getEntity(id);
            if (existing && !isWithinDelegation(user, existing.delegation)) {
              rejected.push({ id, reason: `Suppression refusée hors délégation (${user.delegation} uniquement).` });
              continue;
            }
            if (existing && !canUserWriteEntityType(user, existing.type)) {
              rejected.push({ id, reason: `Suppression de ${existing.type} interdite pour le rôle ${user.role}.` });
              continue;
            }
            if (existing && existing.type === 'POSTE_HTA_BT' && !hasPermission(user, 'entity:delete:locked_poste')) {
              const rec = await db.getReception(existing.id);
              if (rec && (rec.status === 'ACCEPTE' || rec.ouvertLot1)) {
                rejected.push({ id, reason: 'Suppression interdite sur un poste déjà accepté N3 ou ouvert Lot 1.' });
                continue;
              }
            }
            if (existing) {
              await db.deleteEntity(id);
              deleted += 1;
            }
          }
        };

        if (upserts.length || deletes.length) {
          if (db.isAsync) await applyEntitySyncAsync();
          else db.runInTransaction(applyEntitySyncSync);
        }

        if (Array.isArray(body.anomalies) && body.anomalies.length) {
          const { clean, rejected: rej } = filterPhoneFreeRecords(body.anomalies);
          if (clean.length) await db.upsertAnomaliesBatch(clean);
          rejected.push(...rej);
        }
        if (Array.isArray(body.reserves) && body.reserves.length) {
          const { clean, rejected: rej } = filterPhoneFreeRecords(body.reserves);
          if (clean.length) await db.upsertReservesBatch(clean);
          rejected.push(...rej);
        }
        if (Array.isArray(body.risks) && body.risks.length) {
          const { clean, rejected: rej } = filterPhoneFreeRecords(body.risks);
          if (clean.length) await db.upsertRisksBatch(clean);
          rejected.push(...rej);
        }
        if (Array.isArray(body.assignments) && body.assignments.length) {
          const allowedIncoming = [];
          const isSup = hasPermission(user, 'workforce:manage');
          for (const a of body.assignments) {
            if (!a || !a.id) continue;
            const existing = await db.getAssignment(a.id);
            if (!isWithinDelegation(user, a.delegation || existing?.delegation)) continue;
            if (isSup) {
              allowedIncoming.push(a);
            } else if (existing && (existing.assignedTo === user.username || (user.equipeCode && existing.equipeCode === user.equipeCode))) {
              const validStatus = ['EN_COURS', 'TERMINE', 'BLOQUE', 'ASSIGNE'].includes(a.status) ? a.status : existing.status;
              allowedIncoming.push({ ...existing, status: validStatus, notes: a.notes ?? existing.notes, updatedAt: a.updatedAt || new Date().toISOString(), updatedBy: user.username });
            }
          }
          if (allowedIncoming.length) {
            const { clean, rejected: rej } = filterPhoneFreeRecords(allowedIncoming);
            if (clean.length) await db.upsertAssignmentsBatch(clean);
            rejected.push(...rej);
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
            await db.upsertHseLogsBatch([entry]);
            await db.appendAudit({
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
            const posteDel = (await db.getEntity(k))?.delegation || v.delegation;
            if (!canWriteReception(user, v, 'SYNC') || !isWithinDelegation(user, posteDel)) {
              continue;
            }
            await db.setReception(k, v);
          }
        }
        if (body.n1Validations && typeof body.n1Validations === 'object' && hasPermission(user, 'n1:validate')) {
          for (const v of Object.values(body.n1Validations)) {
            if (!v || typeof v !== 'object') continue;
            const posteDel = (await db.getEntity(v.posteId))?.delegation || v.delegation;
            if (!isWithinDelegation(user, posteDel)) continue;
            await db.setN1Validation(v);
          }
        }
        if (body.qualityConfig && typeof body.qualityConfig === 'object' && hasPermission(user, 'quality:config')) {
          await db.setKv('qualityConfig', body.qualityConfig);
        }

        if (accepted > 0 || deleted > 0) {
          await db.appendAudit({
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
        if (!hasPermission(user, 'photo:upload')) {
          return sendJson(res, { error: 'Téléversement de photo interdit pour ce rôle.' }, 403, req);
        }
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        if (!body.id || !body.dataBase64) return sendJson(res, { error: 'id et dataBase64 requis.' }, 400);
        const buf = Buffer.from(body.dataBase64, 'base64');
        const mimeType = body.mimeType || 'image/jpeg';
        const saved = await store.put(body.id, buf, mimeType);
        await db.savePhotoMeta({
          id: body.id,
          fileName: body.fileName || `${body.id}.jpg`,
          capturedAt: body.capturedAt || new Date().toISOString(),
          capturedBy: user.username,
          mimeType,
          sizeBytes: saved.sizeBytes,
          lat: body.lat,
          lon: body.lon,
        });
        return sendJson(res, { id: body.id, remoteUrl: `/api/photos/${encodeURIComponent(body.id)}`, sizeBytes: saved.sizeBytes, backend: saved.backend });
      }

      const photoMatch = pathname.match(/^\/api\/photos\/([^/]+)$/);
      if (photoMatch && req.method === 'GET') {
        const photoId = decodeURIComponent(photoMatch[1]);
        if (user.delegation !== 'ALL') {
          const info = await db.getPhotoAccessInfo(photoId);
          const ownerDel = info.capturedBy ? (await db.getUser(info.capturedBy))?.delegation : null;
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
        res.writeHead(200, { 'Content-Type': item.mimeType, 'Cache-Control': 'private, max-age=86400', ...buildCorsHeaders(req) });
        return res.end(item.buffer);
      }

      // N1 Validation per Poste
      if (pathname === '/api/n1/validate' && req.method === 'POST') {
        if (!hasPermission(user, 'n1:validate')) return sendJson(res, { error: 'Validation N1 réservée au Superviseur PROQUELEC.' }, 403);
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        const posteDel = (await db.getEntity(body.posteId))?.delegation || body.delegation;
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
        await db.setN1Validation(v);
        await db.appendAudit({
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
        const posteDel = (await db.getEntity(posteId))?.delegation || record.delegation;
        if (!isWithinDelegation(user, posteDel)) {
          return sendJson(res, { error: `Transition réception refusée hors délégation (${user.delegation} uniquement).` }, 403);
        }
        await db.setReception(posteId, record);
        await db.appendAudit({
          actor: user.username,
          role: user.role,
          action: `RECEPTION_${body.action}`,
          targetType: 'POSTE_HTA_BT',
          targetId: posteId,
          summary: `Poste ${posteId} → ${record.status}${record.controle100Pct ? ' (Contrôle 100 %)' : ''}${record.ouvertLot1 ? ' [Lot 1 ANSD]' : ''}.`,
        });
        return sendJson(res, record);
      }

      // Dedup Bloom filter (streaming O(1) RAM SQLite & PostGIS + cache par délégation + ETag 304 + gzip)
      if (pathname === '/api/dedup/bloom' && req.method === 'GET') {
        const reqDel = url.searchParams.get('delegation');
        const scopeDel = reqDel && reqDel !== 'ALL' ? reqDel : 'ALL';
        const rawFp = Number(url.searchParams.get('fp') || 0.01);
        const fp = Number.isFinite(rawFp) ? Math.min(0.2, Math.max(0.001, rawFp)) : 0.01;
        const ver = String(await db.getSerialVersion());
        const cacheKey = `${scopeDel}|${fp}`;
        const etag = `W/"bloom-${scopeDel}-${fp}-${ver}"`;
        if (req.headers['if-none-match'] === etag) {
          res.writeHead(304, { ETag: etag, 'Cache-Control': 'private, max-age=300', ...buildCorsHeaders(req) });
          return res.end();
        }
        let entry = bloomCache.get(cacheKey);
        if (!entry || entry.version !== ver || !entry.json) {
          const total = await db.countSerials(scopeDel);
          const built = typeof db.iterateSerials === 'function'
            ? (db.isAsync
                ? await buildSerializedBloomFilterAsync(db.iterateSerials(scopeDel), fp, total)
                : buildSerializedBloomFilter(db.iterateSerials(scopeDel), fp, total))
            : buildSerializedBloomFilter(await db.listAllSerials(), fp, total);
          const json = JSON.stringify(built);
          if (bloomCache.size >= 16 && !bloomCache.has(cacheKey)) {
            const oldestKey = bloomCache.keys().next().value;
            if (oldestKey !== undefined) bloomCache.delete(oldestKey);
          }
          entry = { version: ver, etag, json, gzip: null };
          bloomCache.set(cacheKey, entry);
        }
        if (acceptsGzip(req) && entry.json.length >= GZIP_THRESHOLD_BYTES) {
          if (!entry.gzip) entry.gzip = zlib.gzipSync(Buffer.from(entry.json, 'utf8'), { level: 6 });
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Encoding': 'gzip',
            'Content-Length': String(entry.gzip.length),
            ETag: entry.etag,
            'Cache-Control': 'private, max-age=300',
            Vary: 'Accept-Encoding',
            ...buildCorsHeaders(req),
          });
          return res.end(entry.gzip);
        }
        return sendJson(res, entry.json, 200, req, { ETag: entry.etag, 'Cache-Control': 'private, max-age=300' });
      }
      if (pathname === '/api/dedup/check' && req.method === 'GET') {
        const serial = url.searchParams.get('serial') || '';
        const exclude = url.searchParams.get('exclude') || '';
        const conflict = await db.checkSerialConflict(serial, exclude);
        return sendJson(res, { serial, exists: Boolean(conflict), conflict });
      }

      // Quality config JSON
      if (pathname === '/api/config/quality' && req.method === 'PUT') {
        if (!hasPermission(user, 'quality:config')) return sendJson(res, { error: 'Réservé Superviseur / Admin.' }, 403);
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        await db.setKv('qualityConfig', body);
        await db.appendAudit({
          actor: user.username,
          role: user.role,
          action: 'UPDATE_QUALITY_CONFIG',
          targetType: 'CONFIG',
          targetId: 'Q01-Q08',
          summary: 'Mise à jour des seuils qualité Q01–Q08.',
        });
        return sendJson(res, body);
      }

      // Audit trail (hash-chained verification — streaming SQLite pour millions de lignes)
      if (pathname === '/api/audit' && req.method === 'GET') {
        if (!hasPermission(user, 'audit:read')) return sendJson(res, { error: 'Accès audit réservé.' }, 403, req);
        const limit = Math.min(5000, Math.max(1, Number(url.searchParams.get('limit') || 200)));
        const verifyParam = url.searchParams.get('verify');
        const verify = verifyParam === '1' ? true : verifyParam === '0' ? false : undefined;
        return sendJson(res, await db.getAuditLogs(limit, { verify }), 200, req);
      }

      // MDM remote wipe
      if (pathname === '/api/mdm/status' && req.method === 'GET') {
        const deviceId = url.searchParams.get('deviceId') || 'unknown';
        return sendJson(res, await db.getMdmStatus(deviceId));
      }
      if (pathname === '/api/mdm/wipe-device' && req.method === 'POST') {
        if (!hasPermission(user, 'mdm:wipe')) return sendJson(res, { error: 'Réservé ADMIN_SIG.' }, 403);
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        await db.requestMdmWipe(body.deviceId, user.username, body.reason);
        await db.appendAudit({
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
        await db.ackMdmWipe(body.deviceId);
        return sendJson(res, { ok: true });
      }

      // Exports (STRICT RBAC — agents terrain bloqués §6.4 CDP + isolation délégation + filtres poste/depart/bbox)
      if (pathname === '/api/exports/gpkg' && req.method === 'GET') {
        if (!hasPermission(user, 'export:gis')) return sendJson(res, { error: 'Export interdit au profil terrain (§6.4 CDP).' }, 403);
        const delScope = resolveExportDelegation(user, url.searchParams.get('delegation'));
        if (!delScope.ok) return sendJson(res, { error: delScope.error }, 403);
        const crs = url.searchParams.get('crs') === 'EPSG:32628' ? 'EPSG:32628' : 'EPSG:4326';
        const entities = await db.listEntities({
          delegation: delScope.delegation,
          posteId: url.searchParams.get('posteId') || undefined,
          departId: url.searchParams.get('departId') || undefined,
          bbox: url.searchParams.get('bbox') || undefined,
        });
        const buf = buildGeoPackageBuffer(entities, crs);
        await db.appendAudit({ actor: user.username, role: user.role, action: 'EXPORT_GPKG', targetType: 'EXPORT', targetId: crs, summary: `Export GeoPackage (${entities.length} objets, ${crs}).` });
        res.writeHead(200, {
          'Content-Type': 'application/geopackage+sqlite3',
          'Content-Disposition': `attachment; filename="RGCS_Senelec_${crs.replace(':', '')}.gpkg"`,
          ...buildCorsHeaders(req),
        });
        return res.end(buf);
      }

      if (pathname === '/api/exports/gdb' && req.method === 'GET') {
        if (!hasPermission(user, 'export:gis')) return sendJson(res, { error: 'Export interdit au profil terrain (§6.4 CDP).' }, 403);
        const delScope = resolveExportDelegation(user, url.searchParams.get('delegation'));
        if (!delScope.ok) return sendJson(res, { error: delScope.error }, 403);
        const crs = url.searchParams.get('crs') === 'EPSG:32628' ? 'EPSG:32628' : 'EPSG:4326';
        const entities = await db.listEntities({
          delegation: delScope.delegation,
          posteId: url.searchParams.get('posteId') || undefined,
          departId: url.searchParams.get('departId') || undefined,
          bbox: url.searchParams.get('bbox') || undefined,
        });
        const result = await exportFileGeodatabaseViaGdal(entities, crs);
        if (!result.available) return sendJson(res, result, 501);
        res.writeHead(200, {
          'Content-Type': 'application/zip',
          'Content-Disposition': 'attachment; filename="RGCS_Senelec.gdb.zip"',
          ...buildCorsHeaders(req),
        });
        return res.end(result.buffer);
      }

      // Export GeoJSON en streaming (O(1) RAM même sur plusieurs millions d'objets + gzip)
      if (pathname === '/api/exports/geojson' && req.method === 'GET') {
        if (!hasPermission(user, 'export:gis')) return sendJson(res, { error: 'Export interdit au profil terrain (§6.4 CDP).' }, 403);
        const delScope = resolveExportDelegation(user, url.searchParams.get('delegation'));
        if (!delScope.ok) return sendJson(res, { error: delScope.error }, 403);
        const crs = url.searchParams.get('crs') === 'EPSG:32628' ? 'EPSG:32628' : 'EPSG:4326';
        const filters = {
          delegation: delScope.delegation,
          posteId: url.searchParams.get('posteId') || undefined,
          departId: url.searchParams.get('departId') || undefined,
          type: url.searchParams.get('type') || undefined,
          bbox: url.searchParams.get('bbox') || undefined,
        };
        const useGz = acceptsGzip(req);
        const headers = {
          'Content-Type': 'application/geo+json; charset=utf-8',
          'Content-Disposition': `attachment; filename="RGCS_Senelec_${crs.replace(':', '')}.geojson"`,
          Vary: 'Accept-Encoding',
          ...buildCorsHeaders(req),
        };
        if (useGz) headers['Content-Encoding'] = 'gzip';
        res.writeHead(200, headers);
        const out = useGz ? zlib.createGzip({ level: 6 }) : res;
        if (useGz) out.pipe(res);
        out.write(`{"type":"FeatureCollection","crs":${JSON.stringify({ type: 'name', properties: { name: crs } })},"features":[`);
        let first = true;
        const writeChunk = async (str) => {
          if (!out.write(str)) await new Promise((r) => out.once('drain', r));
        };
        for await (const entity of db.iterateEntities(filters)) {
          const feat = entitiesToGeoJsonServer([entity], crs).features[0];
          if (!feat) continue;
          await writeChunk((first ? '' : ',') + JSON.stringify(feat));
          first = false;
        }
        out.end(']}');
        return;
      }

      // OGC API - Features (conforme standard ouvert SIG — paginé, bbox, numberMatched, links next/prev)
      if (pathname === '/api/ogc/collections' && req.method === 'GET') {
        if (!hasPermission(user, 'ogc:read')) return sendJson(res, { error: 'Accès OGC API interdit au profil terrain (§6.4 CDP).' }, 403);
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
        if (!hasPermission(user, 'ogc:read')) return sendJson(res, { error: 'Accès OGC API interdit au profil terrain (§6.4 CDP).' }, 403);
        const delScope = resolveExportDelegation(user, url.searchParams.get('delegation'));
        if (!delScope.ok) return sendJson(res, { error: delScope.error }, 403);
        const type = decodeURIComponent(ogcMatch[1]);
        const limit = Math.min(5000, Math.max(1, Number(url.searchParams.get('limit') || 500)));
        const offset = Math.max(0, Number(url.searchParams.get('offset') || 0));
        const bbox = url.searchParams.get('bbox') || undefined;
        const page = await db.listEntitiesPaged({ type, delegation: delScope.delegation, bbox, limit, offset, order: 'asc' });
        const baseQs = (off) => {
          const p = new URLSearchParams({ limit: String(limit), offset: String(off) });
          if (delScope.delegation !== 'ALL') p.set('delegation', delScope.delegation);
          if (bbox) p.set('bbox', bbox);
          return `/api/ogc/collections/${encodeURIComponent(type)}/items?${p.toString()}`;
        };
        const links = [{ rel: 'self', type: 'application/geo+json', href: baseQs(offset) }];
        if (page.hasMore) links.push({ rel: 'next', type: 'application/geo+json', href: baseQs(offset + limit) });
        if (offset > 0) links.push({ rel: 'prev', type: 'application/geo+json', href: baseQs(Math.max(0, offset - limit)) });
        return sendJson(res, {
          ...entitiesToGeoJsonServer(page.items, 'EPSG:4326'),
          numberMatched: page.total,
          numberReturned: page.items.length,
          links,
        }, 200, req);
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

      // Workforce (assignation & suivi de tournées terrain — table SQL indexée)
      if (pathname === '/api/workforce/assignments' && req.method === 'GET') {
        const status = url.searchParams.get('status') || null;
        const limit = Math.min(5000, Math.max(1, Number(url.searchParams.get('limit') || 1000)));
        const offset = Math.max(0, Number(url.searchParams.get('offset') || 0));
        const scoped = await db.listAssignments({ delegation: user.delegation, assignedTo: user.username, status, limit, offset });
        return sendJson(res, { assignments: scoped }, 200, req);
      }
      if (pathname === '/api/workforce/assignments' && req.method === 'POST') {
        if (!hasPermission(user, 'workforce:manage')) return sendJson(res, { error: 'Création/assignation de tournée réservée aux superviseurs.' }, 403, req);
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        if (!body.id || !body.title) return sendJson(res, { error: 'id et title requis.' }, 400, req);
        const phoneField = findPhoneInObject(body);
        if (phoneField) return sendJson(res, { error: `Numéro de téléphone interdit (${phoneField}).` }, 400, req);
        if (!isWithinDelegation(user, body.delegation)) return sendJson(res, { error: `Hors délégation (${user.delegation}).` }, 403, req);
        const nowIso = new Date().toISOString();
        const rec = { ...body, updatedAt: nowIso, updatedBy: user.username, createdAt: body.createdAt || nowIso, createdBy: body.createdBy || user.username };
        await db.upsertAssignment(rec);
        await db.appendAudit({ actor: user.username, role: user.role, action: 'WORKFORCE_SAVE', targetType: 'ASSIGNMENT', targetId: rec.id, summary: `Tournée ${rec.title} (${rec.status}) → ${rec.assignedTo || 'non assignée'}.` });
        return sendJson(res, { assignment: rec }, 200, req);
      }
      const wfMatch = pathname.match(/^\/api\/workforce\/assignments\/([^/]+)$/);
      if (wfMatch && req.method === 'PUT') {
        const id = decodeURIComponent(wfMatch[1]);
        const existing = await db.getAssignment(id);
        if (!existing) return sendJson(res, { error: 'Tournée introuvable.' }, 404, req);
        if (!isWithinDelegation(user, existing.delegation) && existing.assignedTo !== user.username) {
          return sendJson(res, { error: 'Accès hors périmètre.' }, 403, req);
        }
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        const phoneField = findPhoneInObject(body);
        if (phoneField) return sendJson(res, { error: `Numéro de téléphone interdit (${phoneField}).` }, 400, req);
        if (!hasPermission(user, 'workforce:manage') && !hasPermission(user, 'workforce:update_own')) {
          return sendJson(res, { error: 'Profil en lecture seule : modification de tournée interdite.' }, 403, req);
        }
        const isSup = hasPermission(user, 'workforce:manage');
        if (!isSup && existing.assignedTo !== user.username && !(user.equipeCode && existing.equipeCode === user.equipeCode)) {
          return sendJson(res, { error: 'Seul le responsable assigné ou un superviseur peut modifier cette tournée.' }, 403, req);
        }
        const nowIso = new Date().toISOString();
        const updated = isSup
          ? { ...existing, ...body, id, updatedAt: nowIso, updatedBy: user.username }
          : { ...existing, status: ['EN_COURS', 'TERMINE', 'BLOQUE', 'ASSIGNE'].includes(body.status) ? body.status : existing.status, notes: body.notes ?? existing.notes, updatedAt: nowIso, updatedBy: user.username };
        await db.upsertAssignment(updated);
        await db.appendAudit({ actor: user.username, role: user.role, action: 'WORKFORCE_UPDATE', targetType: 'ASSIGNMENT', targetId: id, summary: `Tournée ${id} → ${updated.status}.` });
        return sendJson(res, { assignment: updated }, 200, req);
      }

      // CRM H2MC (réconciliation abonnés — table SQL indexée 2,3M+, paginée, zéro téléphone ni donnée commerciale)
      if (pathname === '/api/crm/records' && req.method === 'GET') {
        if (!hasPermission(user, 'crm:read')) return sendJson(res, { error: 'Accès CRM H2MC réservé.' }, 403, req);
        const reqDel = url.searchParams.get('delegation');
        const delegation = user.delegation === 'ALL' ? (reqDel || 'ALL') : user.delegation;
        const search = url.searchParams.get('search') || '';
        const limit = Math.min(5000, Math.max(1, Number(url.searchParams.get('limit') || 500)));
        const offset = Math.max(0, Number(url.searchParams.get('offset') || 0));
        const page = await db.listCrmPaged({ delegation, search, limit, offset });
        return sendJson(res, page, 200, req);
      }
      if (pathname === '/api/crm/reconciliation' && req.method === 'GET') {
        if (!hasPermission(user, 'crm:read')) return sendJson(res, { error: 'Accès CRM H2MC réservé.' }, 403, req);
        const reqDel = url.searchParams.get('delegation');
        const delegation = user.delegation === 'ALL' ? (reqDel || 'ALL') : user.delegation;
        const status = url.searchParams.get('status') || 'ALL';
        const search = url.searchParams.get('search') || '';
        const limit = Math.min(1000, Math.max(1, Number(url.searchParams.get('limit') || 100)));
        const offset = Math.max(0, Number(url.searchParams.get('offset') || 0));
        const result = await db.reconcileCrm({ delegation, status, search, limit, offset });
        return sendJson(res, result, 200, req);
      }
      if (pathname === '/api/crm/import' && req.method === 'POST') {
        if (!hasPermission(user, 'crm:import')) return sendJson(res, { error: 'Import CRM H2MC réservé à SUPERVISEUR_N1 / ADMIN_SIG.' }, 403, req);
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        const incoming = Array.isArray(body.records) ? body.records : [];
        const clean = [];
        let rejectedCount = 0;
        const nowIso = new Date().toISOString();
        for (const r of incoming) {
          const serial = String(r?.numeroCompteur || '').trim().toUpperCase();
          if (!serial) { rejectedCount += 1; continue; }
          if (r.delegation && !isWithinDelegation(user, r.delegation)) { rejectedCount += 1; continue; }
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
        const imported = await db.upsertCrmBatch(clean);
        const total = await db.countCrm();
        await db.appendAudit({ actor: user.username, role: user.role, action: 'CRM_IMPORT', targetType: 'CRM_H2MC', targetId: `${imported}`, summary: `Import CRM H2MC : ${imported} fiche(s) acceptée(s), ${rejectedCount} écartée(s).` });
        return sendJson(res, { imported, total, rejectedCount }, 200, req);
      }

      // ArcGIS OAuth2 PKCE token exchange / refresh (avec protection SSRF)
      if (pathname === '/api/arcgis/oauth/exchange' && req.method === 'POST') {
        if (!hasPermission(user, 'arcgis:read') && !hasPermission(user, 'arcgis:push')) {
          return sendJson(res, { error: 'Connecteur ArcGIS réservé.' }, 403, req);
        }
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
        if (!hasPermission(user, 'arcgis:read')) return sendJson(res, { error: 'Connecteur ArcGIS réservé.' }, 403, req);
        if (!isMockArcGisAllowed()) return sendJson(res, { error: 'Serveur mock désactivé en production.' }, 403, req);
        const u = await ensureMockArcgis();
        return sendJson(res, { url: u }, 200, req);
      }
      if (pathname.startsWith('/api/arcgis/proxy/') && req.method === 'POST') {
        const op = pathname.replace('/api/arcgis/proxy/', '');
        const isWriteOp = ['push', 'attachment', 'replica'].includes(op);
        if (isWriteOp && !hasPermission(user, 'arcgis:push')) {
          return sendJson(res, { error: 'Écriture ArcGIS (push / pièce jointe / réplica) réservée à SUPERVISEUR_N1 / ADMIN_SIG.' }, 403, req);
        }
        if (!isWriteOp && !hasPermission(user, 'arcgis:read')) {
          return sendJson(res, { error: 'Connecteur ArcGIS réservé.' }, 403, req);
        }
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
        if (op === 'test') return sendJson(res, await fetchArcGisServiceInfo(targetUrl, body.token));
        if (op === 'schema') return sendJson(res, await fetchArcGisLayerSchema(targetUrl, body.layerId ?? 0, body.token));
        if (op === 'pull') return sendJson(res, await queryArcGisLayerAll({ ...body, featureServerUrl: targetUrl }));
        if (op === 'push') {
          const r = await applyArcGisEdits({ ...body, featureServerUrl: targetUrl });
          await db.appendAudit({ actor: user.username, role: user.role, action: 'ARCGIS_APPLY_EDITS', targetType: 'LAYER', targetId: String(body.layerId ?? 0), summary: `applyEdits vers ${targetUrl} (${(body.adds || []).length} ajouts, ${(body.updates || []).length} màj).` });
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
      if (!res.headersSent) sendJson(res, { error: err?.message || 'Erreur interne serveur.' }, 500);
      else res.end();
    }
  });

  // Réglages TCP/HTTP haute concurrence (148+ tablettes keep-alive derrière reverse proxy)
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;
  server.requestTimeout = 120000;
  server.maxRequestsPerSocket = 1000;
  server.on('connection', (sock) => {
    activeConnections += 1;
    sock.on('close', () => { activeConnections = Math.max(0, activeConnections - 1); });
  });

  const closeAll = async () => {
    await new Promise((r) => server.close(() => r()));
    if (mockArcgis) await new Promise((r) => mockArcgis.server.close(() => r()));
    await db.close();
  };

  return { server, db, store, closeAll };
}

export async function createApiServerAsync(opts = {}) {
  assertProductionAuthConfig();
  const db = opts.db || await createDatabase(opts);
  return createApiServer({ ...opts, db });
}

// Lancement direct en mode CLI (bascule automatiquement sur PostgreSQL/PostGIS si DATABASE_URL est défini)
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 8787);
  const host = process.env.HOST || '0.0.0.0';
  const { server, db, store } = await createApiServerAsync();
  server.listen(port, host, () => {
    console.log(`[RGCS API] Listening on http://${host}:${port} (db=${db.engine}, photos=${store.backend})`);
  });
}
