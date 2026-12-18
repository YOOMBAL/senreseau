import crypto from 'node:crypto';

const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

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
  const body = { ...payload, iat: now, exp: now + expiresInSec };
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

// Comptes de démonstration provisionnés uniquement en mode dev/sandbox (RGCS_ALLOW_DEMO_USERS !== 'false')
export function getDemoUsersSeed() {
  const devPass = process.env.RGCS_DEMO_PASSWORD || 'Rgcs2026!';
  return [
    { username: 'agent.dakar', fullName: 'Agent Départ Dakar', role: 'AGENT_DEPART', delegation: 'Dakar', equipeCode: 'EQ-DEP-DKR-014', password: devPass },
    { username: 'agent.poste.dkr', fullName: 'Agent Poste Dakar', role: 'AGENT_POSTE', delegation: 'Dakar', equipeCode: 'EQ-PST-DKR-002', password: devPass },
    { username: 'sup.n1', fullName: 'SUP-01 · Mamadou Diop (PROQUELEC)', role: 'SUPERVISEUR_N1', delegation: 'ALL', equipeCode: 'SUP-NAT', password: devPass },
    { username: 'controleur.senelec', fullName: 'Contrôleur N2/N3 (Senelec)', role: 'CONTROLEUR_SENELEC', delegation: 'ALL', equipeCode: 'SENELEC-SIG', password: devPass },
    { username: 'admin.sig', fullName: 'Administrateur SIG / DSI', role: 'ADMIN_SIG', delegation: 'ALL', equipeCode: 'DSI-SIG', password: devPass },
  ];
}
