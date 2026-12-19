import crypto from 'node:crypto';
export { VALID_AUTH_ROLES } from './roles.mjs';

const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

export function assertProductionAuthConfig() {
  if (process.env.NODE_ENV === 'production') {
    const secret = process.env.RGCS_JWT_SECRET || '';
    if (secret.length < 32) {
      throw new Error('RGCS_JWT_SECRET (>= 32 caractères) est obligatoire lorsque NODE_ENV=production.');
    }
  }
}

export function getJwtSecret() {
  return process.env.RGCS_JWT_SECRET || EPHEMERAL_SECRET;
}

export function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const derived = crypto.pbkdf2Sync(String(password), salt, 100000, 32, 'sha256').toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, expectedHex] = stored.split(':');
  const actual = crypto.pbkdf2Sync(String(password), salt, 100000, 32, 'sha256');
  const expected = Buffer.from(expectedHex, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

function b64url(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function fromB64url(str) {
  const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
  return Buffer.from(str.replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64').toString('utf8');
}

export function signJwt(payload, expiresInSec = 12 * 3600) {
  const header = { alg: 'HS256', typ: 'JWT' };
  const now = Math.floor(Date.now() / 1000);
  const body = { ...payload, jti: crypto.randomUUID(), iat: now, exp: now + expiresInSec };
  const headB64 = b64url(JSON.stringify(header));
  const bodyB64 = b64url(JSON.stringify(body));
  const sig = crypto
    .createHmac('sha256', getJwtSecret())
    .update(`${headB64}.${bodyB64}`)
    .digest();
  return `${headB64}.${bodyB64}.${b64url(sig)}`;
}

export function verifyJwt(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headB64, bodyB64, sigB64] = parts;
  const expectedSig = b64url(
    crypto.createHmac('sha256', getJwtSecret()).update(`${headB64}.${bodyB64}`).digest()
  );
  const a = Buffer.from(sigB64);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(fromB64url(bodyB64));
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

export function computeAuditHash(prevHash, entry) {
  const canon = JSON.stringify({
    prev: prevHash || 'GENESIS',
    timestamp: entry.timestamp,
    actor: entry.actor,
    role: entry.role,
    action: entry.action,
    targetType: entry.targetType,
    targetId: entry.targetId,
    summary: entry.summary,
  });
  return crypto.createHash('sha256').update(canon).digest('hex');
}

export function containsSenegalPhoneServer(text) {
  if (text === null || text === undefined) return false;
  const raw = String(text);
  const compact = raw.replace(/[\s.\-()/]/g, '');
  if (/(?<!\d)(?:\+221|00221)?(?:7[05678]|3[03])\d{7}(?!\d)/.test(compact)) return true;
  if (/(?<!\d)(?:\+|00)?221[\s.\-()/]*(?:7[05678]|3[03])(?:[\s.\-()/]*\d){7}(?!\d)/.test(raw)) return true;
  return false;
}

export function findPhoneInObject(obj) {
  if (!obj || typeof obj !== 'object') return null;
  for (const [k, v] of Object.entries(obj)) {
    if (k === 'numeroSerie' || k === 'numeroEtiquette' || k === 'globalId' || k === 'id' || k === 'code' || k === 'password') continue;
    if (typeof v === 'string' && containsSenegalPhoneServer(v)) return k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const nested = findPhoneInObject(v);
      if (nested) return `${k}.${nested}`;
    }
  }
  return null;
}

export function hasAnyRole(user, allowed) {
  if (!user || user.revoked) return false;
  return allowed.includes(user.role);
}

export function isSafeExternalUrl(rawUrl, allowedHostsCsv = process.env.ARCGIS_ALLOWED_HOSTS || '') {
  try {
    const u = new URL(String(rawUrl));
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false, reason: 'Protocole HTTP(S) requis.' };
    if (process.env.NODE_ENV === 'production' && u.protocol !== 'https:') {
      return { ok: false, reason: 'HTTPS obligatoire en production.' };
    }
    const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (
      host === 'localhost' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      /^(fc|fd)[0-9a-f]{2}:/i.test(host) ||
      /^fe80:/i.test(host)
    ) {
      return { ok: false, reason: 'Hôte réseau privé/interne interdit (protection SSRF).' };
    }
    const allowlist = String(allowedHostsCsv)
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (allowlist.length > 0 && !allowlist.some((a) => host === a || host.endsWith(`.${a}`))) {
      return { ok: false, reason: `Hôte ${host} absent de ARCGIS_ALLOWED_HOSTS.` };
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: 'URL cible invalide.' };
  }
}

// Comptes de démonstration provisionnés uniquement hors production (RGCS_ALLOW_DEMO_USERS !== 'false')
export function getDemoUsersSeed() {
  if (process.env.NODE_ENV === 'production' || process.env.RGCS_ALLOW_DEMO_USERS === 'false') return [];
  const devPass = process.env.RGCS_DEMO_PASSWORD || crypto.randomBytes(12).toString('base64url');
  if (!process.env.RGCS_DEMO_PASSWORD) {
    console.warn('[RGCS AUTH] RGCS_DEMO_PASSWORD absent : un mot de passe éphémère a été généré pour les comptes de démonstration.');
  }
  return [
    { username: 'agent.dakar', fullName: 'Agent Départ Dakar', role: 'AGENT_DEPART', delegation: 'Dakar', equipeCode: 'EQ-DEP-DKR-014', organization: 'PROQUELEC', wave: 'DEMO', password: devPass },
    { username: 'agent.poste.dkr', fullName: 'Agent Poste Dakar', role: 'AGENT_POSTE', delegation: 'Dakar', equipeCode: 'EQ-PST-DKR-002', organization: 'PROQUELEC', wave: 'DEMO', password: devPass },
    { username: 'sup.n1', fullName: 'SUP-01 · Mamadou Diop (PROQUELEC)', role: 'SUPERVISEUR_N1', delegation: 'ALL', equipeCode: 'SUP-NAT', organization: 'PROQUELEC', wave: 'DEMO', password: devPass },
    { username: 'controleur.senelec', fullName: 'Contrôleur N2/N3 (Senelec)', role: 'CONTROLEUR_SENELEC', delegation: 'ALL', equipeCode: 'SENELEC-SIG', organization: 'SENELEC', wave: 'DEMO', password: devPass },
    { username: 'lecteur.copil', fullName: 'Lecteur COPIL / Direction', role: 'LECTEUR_COPIL', delegation: 'ALL', equipeCode: 'COPIL', organization: 'DIRECTION', wave: 'DEMO', password: devPass },
    { username: 'admin.sig', fullName: 'Administrateur SIG / DSI', role: 'ADMIN_SIG', delegation: 'ALL', equipeCode: 'DSI-SIG', organization: 'DSI', wave: 'DEMO', password: devPass },
  ];
}
