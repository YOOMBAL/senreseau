import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { computeAuditHash, getDemoUsersSeed, hashPassword } from './auth.mjs';
import { RgcsDatabase } from './db.mjs';

const { Pool } = pg;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA_SQL_PATH = path.resolve(__dirname, '..', 'infra', 'postgis', 'schema.sql');
const CHUNK = 500;

function extractPhotoIds(e) {
  const set = new Set();
  if (e?.photoId) set.add(String(e.photoId));
  if (Array.isArray(e?.photoIds)) {
    for (const id of e.photoIds) if (id) set.add(String(id));
  }
  return Array.from(set);
}

function parseBbox(bbox) {
  if (!bbox) return null;
  const parts = Array.isArray(bbox) ? bbox.map(Number) : String(bbox).split(',').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return null;
  const [minLon, minLat, maxLon, maxLat] = parts;
  return { minLon, minLat, maxLon, maxLat };
}

function parseCursor(cursor) {
  if (!cursor) return null;
  const s = String(cursor);
  const idx = s.indexOf('|');
  if (idx <= 0) return null;
  return { updatedAt: s.slice(0, idx), id: s.slice(idx + 1) };
}

function pickTimestamp(item) {
  return String(item?.updatedAt || item?.createdAt || item?.timestamp || item?.validatedAt || new Date().toISOString());
}

function entityToGeoJsonGeom(e) {
  const gType = e.geometryType;
  if (gType === 'Polygon' && Array.isArray(e.coords) && e.coords.length >= 3) {
    const ring = e.coords.map(([la, lo]) => [Number(lo), Number(la)]);
    if (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1]) ring.push(ring[0]);
    return { type: 'Polygon', coordinates: [ring] };
  }
  if ((gType === 'LineString' || e.type === 'TRONCON_BT' || e.type === 'BRANCHEMENT' || e.type === 'DEPART_BT') && Array.isArray(e.coords) && e.coords.length >= 2) {
    return { type: 'LineString', coordinates: e.coords.map(([la, lo]) => [Number(lo), Number(la)]) };
  }
  return { type: 'Point', coordinates: [Number(e.lon), Number(e.lat)] };
}

/* ============================================================================
 * Adaptateur PostgreSQL 16 / PostGIS 3.4 avec pool de connexions (pg.Pool)
 * Conçu pour la montée en charge nationale : 9 789 postes, 34 000 départs,
 * 2,3M+ clients, 148+ tablettes et lancement multi-workers (server/cluster.mjs).
 * ========================================================================== */

export class PgRgcsDatabase {
  constructor(connectionString, opts = {}) {
    this.connectionString = connectionString;
    this.engine = 'postgresql-postgis';
    this.isAsync = true;
    this.serialVersion = 1;
    this.pool = opts.pool || new Pool({
      connectionString,
      max: Number(process.env.PG_POOL_MAX || opts.maxPool || 40),
      idleTimeoutMillis: Number(process.env.PG_IDLE_TIMEOUT_MS || 30000),
      connectionTimeoutMillis: Number(process.env.PG_CONN_TIMEOUT_MS || 10000),
      statement_timeout: Number(process.env.PG_STATEMENT_TIMEOUT_MS || 30000),
    });
  }

  async init() {
    if (fs.existsSync(SCHEMA_SQL_PATH)) {
      const ddl = fs.readFileSync(SCHEMA_SQL_PATH, 'utf8');
      await this.pool.query(ddl);
    }
    // Migration idempotente Lot G pour les bases PostgreSQL existantes
    await this.pool.query(`
      ALTER TABLE rgcs_users DROP CONSTRAINT IF EXISTS rgcs_users_role_check;
      ALTER TABLE rgcs_users ADD COLUMN IF NOT EXISTS sd TEXT;
      ALTER TABLE rgcs_users ADD COLUMN IF NOT EXISTS organization TEXT;
      ALTER TABLE rgcs_users ADD COLUMN IF NOT EXISTS job_title TEXT;
      ALTER TABLE rgcs_users ADD COLUMN IF NOT EXISTS wave TEXT;
      ALTER TABLE rgcs_users ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE;
      ALTER TABLE rgcs_users ADD COLUMN IF NOT EXISTS extra_permissions_json JSONB;
      ALTER TABLE rgcs_users ADD COLUMN IF NOT EXISTS denied_permissions_json JSONB;
      ALTER TABLE rgcs_users ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
    `);
    await this._seedDemoUsers();
  }

  async _seedDemoUsers() {
    if (process.env.NODE_ENV === 'production' || process.env.RGCS_ALLOW_DEMO_USERS === 'false') return;
    const { rows } = await this.pool.query('SELECT COUNT(*)::bigint AS c FROM rgcs_users');
    if (Number(rows[0].c) > 0) return;
    const seed = getDemoUsersSeed();
    if (!seed.length) return;
    for (const u of seed) {
      await this.pool.query(
        'INSERT INTO rgcs_users (username, full_name, role, delegation, equipe_code, password_hash, charter_accepted) VALUES ($1,$2,$3,$4,$5,$6,FALSE) ON CONFLICT DO NOTHING',
        [u.username, u.fullName, u.role, u.delegation, u.equipeCode, hashPassword(u.password)]
      );
    }
  }

  async runInTransaction(fn) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const out = await fn(client);
      await client.query('COMMIT');
      return out;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  _rowToUser(r, includeSecret = false) {
    if (!r) return null;
    const out = {
      username: r.username,
      fullName: r.full_name,
      role: r.role,
      delegation: r.delegation,
      sd: r.sd || null,
      equipeCode: r.equipe_code || null,
      organization: r.organization || null,
      jobTitle: r.job_title || null,
      wave: r.wave || null,
      mustChangePassword: Boolean(r.must_change_password),
      extraPermissions: Array.isArray(r.extra_permissions_json) ? r.extra_permissions_json : [],
      deniedPermissions: Array.isArray(r.denied_permissions_json) ? r.denied_permissions_json : [],
      charterAccepted: Boolean(r.charter_accepted),
      charterAcceptedAt: r.charter_accepted_at ? new Date(r.charter_accepted_at).toISOString() : null,
      revoked: Boolean(r.revoked),
      createdAt: r.created_at ? new Date(r.created_at).toISOString() : null,
      updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : null,
    };
    if (includeSecret) out.passwordHash = r.password_hash;
    return out;
  }

  async createUser({
    username,
    fullName,
    role,
    delegation = 'Dakar',
    sd = null,
    equipeCode = null,
    organization = null,
    jobTitle = null,
    wave = null,
    mustChangePassword = false,
    extraPermissions = [],
    deniedPermissions = [],
    revoked = false,
    password,
  }) {
    const clean = String(username || '').trim();
    if (!clean || !password || String(password).length < 8) {
      throw new Error('Identifiant requis et mot de passe de 8 caractères minimum.');
    }
    if (await this.getUser(clean)) throw new Error(`Le compte ${clean} existe déjà.`);
    const now = new Date().toISOString();
    const { rows } = await this.pool.query(
      `INSERT INTO rgcs_users (
        username, full_name, role, delegation, sd, equipe_code, organization, job_title, wave,
        must_change_password, extra_permissions_json, denied_permissions_json,
        password_hash, charter_accepted, revoked, created_at, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,FALSE,$14,$15,$15) RETURNING *`,
      [
        clean, String(fullName || clean).trim(), role, delegation,
        sd || null, equipeCode || null, organization || null, jobTitle || null, wave || null,
        Boolean(mustChangePassword),
        Array.isArray(extraPermissions) && extraPermissions.length ? JSON.stringify(extraPermissions) : null,
        Array.isArray(deniedPermissions) && deniedPermissions.length ? JSON.stringify(deniedPermissions) : null,
        hashPassword(password), Boolean(revoked), now,
      ]
    );
    return this._rowToUser(rows[0], false);
  }

  async updateUser(username, patch = {}) {
    const clean = String(username || '').trim();
    const cur = await this.getUser(clean);
    if (!cur) throw new Error(`Compte ${clean} introuvable.`);
    const now = new Date().toISOString();
    const next = {
      fullName: patch.fullName !== undefined ? String(patch.fullName).trim() : cur.fullName,
      role: patch.role !== undefined ? patch.role : cur.role,
      delegation: patch.delegation !== undefined ? patch.delegation : cur.delegation,
      sd: patch.sd !== undefined ? (patch.sd || null) : cur.sd,
      equipeCode: patch.equipeCode !== undefined ? (patch.equipeCode || null) : cur.equipeCode,
      organization: patch.organization !== undefined ? (patch.organization || null) : cur.organization,
      jobTitle: patch.jobTitle !== undefined ? (patch.jobTitle || null) : cur.jobTitle,
      wave: patch.wave !== undefined ? (patch.wave || null) : cur.wave,
      mustChangePassword: patch.mustChangePassword !== undefined ? Boolean(patch.mustChangePassword) : cur.mustChangePassword,
      extraPermissions: patch.extraPermissions !== undefined ? (Array.isArray(patch.extraPermissions) ? patch.extraPermissions : []) : cur.extraPermissions,
      deniedPermissions: patch.deniedPermissions !== undefined ? (Array.isArray(patch.deniedPermissions) ? patch.deniedPermissions : []) : cur.deniedPermissions,
      revoked: patch.revoked !== undefined ? Boolean(patch.revoked) : cur.revoked,
    };
    const { rows } = await this.pool.query(
      `UPDATE rgcs_users SET
        full_name=$1, role=$2, delegation=$3, sd=$4, equipe_code=$5,
        organization=$6, job_title=$7, wave=$8, must_change_password=$9,
        extra_permissions_json=$10, denied_permissions_json=$11, revoked=$12, updated_at=$13
      WHERE username=$14 RETURNING *`,
      [
        next.fullName, next.role, next.delegation, next.sd, next.equipeCode,
        next.organization, next.jobTitle, next.wave, next.mustChangePassword,
        next.extraPermissions.length ? JSON.stringify(next.extraPermissions) : null,
        next.deniedPermissions.length ? JSON.stringify(next.deniedPermissions) : null,
        next.revoked, now, clean,
      ]
    );
    if (patch.password) {
      await this.setUserPassword(clean, patch.password, patch.mustChangePassword !== false);
    }
    return this._rowToUser(rows[0], false);
  }

  async setUserPassword(username, newPassword, mustChangePassword = false) {
    if (!newPassword || String(newPassword).length < 8) {
      throw new Error('Mot de passe de 8 caractères minimum.');
    }
    await this.pool.query(
      'UPDATE rgcs_users SET password_hash=$1, must_change_password=$2, updated_at=NOW() WHERE username=$3',
      [hashPassword(newPassword), Boolean(mustChangePassword), username]
    );
  }

  async setWaveRevoked(wave, revoked) {
    const r = await this.pool.query(
      'UPDATE rgcs_users SET revoked=$1, updated_at=NOW() WHERE wave=$2',
      [Boolean(revoked), String(wave || '')]
    );
    return Number(r.rowCount || 0);
  }

  async getUser(username) {
    const { rows } = await this.pool.query('SELECT * FROM rgcs_users WHERE username = $1', [username]);
    return rows[0] ? this._rowToUser(rows[0], true) : null;
  }

  async listUsers(filters = null) {
    if (!filters) {
      const { rows } = await this.pool.query('SELECT * FROM rgcs_users ORDER BY username');
      return rows.map((r) => this._rowToUser(r, false));
    }
    const where = [];
    const params = [];
    const push = (v) => { params.push(v); return `$${params.length}`; };
    if (filters.role && filters.role !== 'ALL') where.push(`role = ${push(filters.role)}`);
    if (filters.delegation && filters.delegation !== 'ALL') where.push(`delegation = ${push(filters.delegation)}`);
    if (filters.wave && filters.wave !== 'ALL') where.push(`wave = ${push(filters.wave)}`);
    if (filters.status === 'active') where.push('revoked = FALSE');
    else if (filters.status === 'revoked') where.push('revoked = TRUE');
    if (filters.search) {
      const p = push(`%${String(filters.search).trim().toLowerCase()}%`);
      where.push(`(LOWER(username) LIKE ${p} OR LOWER(full_name) LIKE ${p} OR LOWER(COALESCE(equipe_code,'')) LIKE ${p} OR LOWER(COALESCE(sd,'')) LIKE ${p})`);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const cnt = await this.pool.query(`SELECT COUNT(*)::bigint AS c FROM rgcs_users ${whereSql}`, params);
    const total = Number(cnt.rows[0]?.c || 0);
    const limit = filters.limit ? Math.min(2000, Math.max(1, Number(filters.limit))) : 5000;
    const offset = filters.offset ? Math.max(0, Number(filters.offset)) : 0;
    const { rows } = await this.pool.query(
      `SELECT * FROM rgcs_users ${whereSql} ORDER BY username LIMIT ${push(limit)} OFFSET ${push(offset)}`,
      params
    );
    return { users: rows.map((r) => this._rowToUser(r, false)), total, limit, offset, hasMore: offset + rows.length < total };
  }

  async acceptCharter(username) {
    const now = new Date().toISOString();
    await this.pool.query('UPDATE rgcs_users SET charter_accepted = TRUE, charter_accepted_at = $1 WHERE username = $2', [now, username]);
    return now;
  }

  async revokeUser(username, revoked = true) {
    await this.pool.query('UPDATE rgcs_users SET revoked = $1 WHERE username = $2', [Boolean(revoked), username]);
  }

  async revokeJti(jti, expiresAtSec) {
    if (!jti) return;
    await this.pool.query(
      'INSERT INTO rgcs_revoked_jtis (jti, expires_at) VALUES ($1,$2) ON CONFLICT (jti) DO UPDATE SET expires_at = EXCLUDED.expires_at',
      [String(jti), Number(expiresAtSec) || Math.floor(Date.now() / 1000) + 86400]
    );
  }

  async isJtiRevoked(jti) {
    if (!jti) return false;
    const { rows } = await this.pool.query('SELECT expires_at FROM rgcs_revoked_jtis WHERE jti = $1', [String(jti)]);
    if (!rows[0]) return false;
    return Number(rows[0].expires_at) * 1000 > Date.now();
  }

  async appendAudit({ actor, role, action, targetType, targetId, summary, deviceId = null }) {
    return this.runInTransaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(9202601)');
      const { rows } = await client.query('SELECT hash FROM rgcs_audit_logs ORDER BY seq DESC LIMIT 1');
      const prevHash = rows[0] ? rows[0].hash : 'GENESIS';
      const timestamp = new Date().toISOString();
      const id = `AUD-${Date.now()}-${Math.floor(Math.random() * 9999)}`;
      const entry = { id, timestamp, actor, role, action, targetType, targetId, summary, deviceId };
      const hash = computeAuditHash(prevHash, entry);
      await client.query(
        'INSERT INTO rgcs_audit_logs (id, timestamp, actor, role, action, target_type, target_id, summary, device_id, prev_hash, hash) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
        [id, timestamp, actor, role, action, targetType, targetId, summary, deviceId, prevHash, hash]
      );
      return { ...entry, prevHash, hash };
    });
  }

  async getAuditLogs(limit = 200, opts = {}) {
    const total = Number((await this.pool.query('SELECT COUNT(*)::bigint AS c FROM rgcs_audit_logs')).rows[0].c);
    let chainValid = true;
    if (opts.verify === true || (opts.verify !== false && total <= 5000)) {
      const { rows } = await this.pool.query('SELECT timestamp, actor, role, action, target_type, target_id, summary, prev_hash, hash FROM rgcs_audit_logs ORDER BY seq ASC');
      let prev = 'GENESIS';
      for (const row of rows) {
        const expected = computeAuditHash(prev, {
          timestamp: new Date(row.timestamp).toISOString(),
          actor: row.actor,
          role: row.role,
          action: row.action,
          targetType: row.target_type,
          targetId: row.target_id,
          summary: row.summary,
        });
        if (row.prev_hash !== prev || row.hash !== expected) { chainValid = false; break; }
        prev = row.hash;
      }
    }
    const cap = Math.max(1, Math.min(5000, Number(limit) || 200));
    const { rows } = await this.pool.query('SELECT * FROM rgcs_audit_logs ORDER BY seq DESC LIMIT $1', [cap]);
    return {
      items: rows.map((r) => ({
        id: r.id,
        timestamp: new Date(r.timestamp).toISOString(),
        actor: r.actor,
        role: r.role,
        action: r.action,
        targetType: r.target_type,
        targetId: r.target_id,
        summary: r.summary,
        deviceId: r.device_id,
        hash: r.hash,
      })),
      total,
      chainValid,
    };
  }

  _rowToEntity(r) {
    return {
      id: r.id,
      globalId: String(r.global_id),
      objectId: r.object_id !== null && r.object_id !== undefined ? Number(r.object_id) : undefined,
      code: r.code,
      type: r.type,
      label: r.label,
      delegation: r.delegation,
      sd: r.sd ?? undefined,
      parentId: r.parent_id,
      attachmentStatus: r.attachment_status,
      geometryType: r.geometry_type ?? undefined,
      lat: Number(r.lat ?? 0),
      lon: Number(r.lon ?? 0),
      altitudeM: r.altitude_m ?? undefined,
      coords: r.coords_json ?? undefined,
      coordsZ: r.coords_z_json ?? undefined,
      precisionGps: Number(r.precision_gps ?? 2.0),
      gnssMeta: r.gnss_meta ?? undefined,
      photoId: r.photo_id,
      photoIds: r.photo_ids_json ?? undefined,
      terminalLinks: r.terminal_links_json ?? undefined,
      createdAt: new Date(r.created_at).toISOString(),
      createdBy: r.created_by,
      updatedAt: new Date(r.updated_at).toISOString(),
      updatedBy: r.updated_by,
      deviceId: r.device_id ?? undefined,
      reviewStatus: r.review_status,
      reviewedAt: r.reviewed_at ? new Date(r.reviewed_at).toISOString() : null,
      reviewedBy: r.reviewed_by,
      reviewComment: r.review_comment ?? undefined,
      photoRejected: Boolean(r.photo_rejected),
      photoRejectReason: r.photo_reject_reason ?? undefined,
      version: Number(r.version ?? 1),
      attrs: r.attrs || {},
    };
  }

  _buildEntityFilterSql(filters = {}) {
    const clauses = [];
    const args = [];
    const add = (v) => { args.push(v); return `$${args.length}`; };
    let cte = '';
    const rootId = filters.departId || filters.posteId;
    if (rootId) {
      const p = add(String(rootId));
      cte = `WITH RECURSIVE sub(id) AS (
        SELECT id FROM rgcs_entities WHERE id = ${p}
        UNION ALL
        SELECT e.id FROM rgcs_entities e INNER JOIN sub s ON e.parent_id = s.id
      )`;
      clauses.push('e.id IN (SELECT id FROM sub)');
    }
    if (filters.delegation && filters.delegation !== 'ALL') clauses.push(`e.delegation = ${add(filters.delegation)}`);
    if (filters.type && filters.type !== 'ALL') clauses.push(`e.type = ${add(filters.type)}`);
    if (filters.parentId) clauses.push(`e.parent_id = ${add(String(filters.parentId))}`);
    const bb = parseBbox(filters.bbox);
    if (bb) {
      clauses.push(`ST_Intersects(e.geom, ST_MakeEnvelope(${add(bb.minLon)},${add(bb.minLat)},${add(bb.maxLon)},${add(bb.maxLat)},4326))`);
    }
    if (filters.since) clauses.push(`e.updated_at > ${add(String(filters.since))}`);
    return { cte, clauses, args, add };
  }

  async countEntities(filters = {}) {
    const { cte, clauses, args } = this._buildEntityFilterSql(filters);
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const { rows } = await this.pool.query(`${cte} SELECT COUNT(*)::bigint AS c FROM rgcs_entities e ${where}`, args);
    return Number(rows[0].c);
  }

  async countSerials(delegation = 'ALL') {
    if (delegation && delegation !== 'ALL') {
      return Number((await this.pool.query('SELECT COUNT(*)::bigint AS c FROM rgcs_serial_index WHERE delegation = $1', [delegation])).rows[0].c);
    }
    return Number((await this.pool.query('SELECT COUNT(*)::bigint AS c FROM rgcs_serial_index')).rows[0].c);
  }

  async countPhotos() {
    return Number((await this.pool.query('SELECT COUNT(*)::bigint AS c FROM rgcs_photos_meta')).rows[0].c);
  }

  async countCrm(filters = {}) {
    if (filters.delegation && filters.delegation !== 'ALL') {
      return Number((await this.pool.query('SELECT COUNT(*)::bigint AS c FROM rgcs_crm_h2mc WHERE delegation = $1', [filters.delegation])).rows[0].c);
    }
    return Number((await this.pool.query('SELECT COUNT(*)::bigint AS c FROM rgcs_crm_h2mc')).rows[0].c);
  }

  async getEntityCountsByType(delegation = 'ALL') {
    const { rows } = delegation && delegation !== 'ALL'
      ? await this.pool.query('SELECT type, COUNT(*)::bigint AS c FROM rgcs_entities WHERE delegation = $1 GROUP BY type', [delegation])
      : await this.pool.query('SELECT type, COUNT(*)::bigint AS c FROM rgcs_entities GROUP BY type');
    const out = {};
    for (const r of rows) out[r.type] = Number(r.c);
    return out;
  }

  async listPostesSummary(delegation = 'ALL', includeDeparts = true) {
    const types = includeDeparts ? ['POSTE_HTA_BT', 'DEPART_BT'] : ['POSTE_HTA_BT'];
    const { rows } = delegation && delegation !== 'ALL'
      ? await this.pool.query('SELECT id, code, type, label, delegation, sd, parent_id, lat, lon, attachment_status, review_status, version, updated_at FROM rgcs_entities WHERE type = ANY($1) AND delegation = $2 ORDER BY code ASC', [types, delegation])
      : await this.pool.query('SELECT id, code, type, label, delegation, sd, parent_id, lat, lon, attachment_status, review_status, version, updated_at FROM rgcs_entities WHERE type = ANY($1) ORDER BY code ASC', [types]);
    return rows.map((r) => ({
      id: r.id, code: r.code, type: r.type, label: r.label, delegation: r.delegation,
      sd: r.sd ?? undefined, parentId: r.parent_id, lat: Number(r.lat ?? 0), lon: Number(r.lon ?? 0),
      attachmentStatus: r.attachment_status, reviewStatus: r.review_status, version: Number(r.version ?? 1),
      updatedAt: new Date(r.updated_at).toISOString(),
    }));
  }

  async listEntities(filters = {}) {
    const { cte, clauses, args, add } = this._buildEntityFilterSql(filters);
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const limitSql = filters.limit ? `LIMIT ${add(Math.max(1, Math.min(50000, Number(filters.limit))))}` : '';
    const offsetSql = filters.offset ? `OFFSET ${add(Math.max(0, Number(filters.offset)))}` : '';
    const { rows } = await this.pool.query(`${cte} SELECT e.* FROM rgcs_entities e ${where} ORDER BY e.updated_at DESC, e.id ASC ${limitSql} ${offsetSql}`, args);
    return rows.map((r) => this._rowToEntity(r));
  }

  async listEntitiesPaged(filters = {}) {
    const { cte, clauses, args, add } = this._buildEntityFilterSql(filters);
    const total = filters.skipCount ? null : await this.countEntities(filters);
    const cur = parseCursor(filters.cursor);
    const asc = filters.order === 'asc' || (filters.order !== 'desc' && Boolean(filters.since));
    if (cur) {
      const pTs = add(cur.updatedAt);
      const pId = add(cur.id);
      clauses.push(asc ? `(e.updated_at > ${pTs} OR (e.updated_at = ${pTs} AND e.id > ${pId}))` : `(e.updated_at < ${pTs} OR (e.updated_at = ${pTs} AND e.id > ${pId}))`);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.max(1, Math.min(50000, Number(filters.limit) || 2000));
    const offset = cur ? 0 : Math.max(0, Number(filters.offset) || 0);
    const orderSql = asc ? 'e.updated_at ASC, e.id ASC' : 'e.updated_at DESC, e.id ASC';
    const { rows } = await this.pool.query(`${cte} SELECT e.* FROM rgcs_entities e ${where} ORDER BY ${orderSql} LIMIT ${add(limit + 1)} OFFSET ${add(offset)}`, args);
    const hasMore = rows.length > limit;
    const items = (hasMore ? rows.slice(0, limit) : rows).map((r) => this._rowToEntity(r));
    const last = items[items.length - 1];
    return { items, total, hasMore, nextCursor: hasMore && last ? `${last.updatedAt}|${last.id}` : null };
  }

  async *iterateEntities(filters = {}) {
    let cursor = null;
    while (true) {
      const page = await this.listEntitiesPaged({ ...filters, cursor, limit: 2000, order: 'asc', skipCount: true });
      for (const item of page.items) yield item;
      if (!page.hasMore || !page.nextCursor) break;
      cursor = page.nextCursor;
    }
  }

  async getEntity(id) {
    if (!id) return null;
    const { rows } = await this.pool.query('SELECT * FROM rgcs_entities WHERE id = $1', [String(id)]);
    return rows[0] ? this._rowToEntity(rows[0]) : null;
  }

  async getReception(posteId) {
    if (!posteId) return null;
    const { rows } = await this.pool.query('SELECT payload FROM rgcs_receptions WHERE poste_id = $1', [String(posteId)]);
    return rows[0] ? rows[0].payload : null;
  }

  async upsertEntity(e, actor) {
    const now = new Date().toISOString();
    const ex = (await this.pool.query('SELECT version, created_at, created_by FROM rgcs_entities WHERE id = $1', [e.id])).rows[0];
    const nextVersion = ex ? Number(ex.version) + 1 : (e.version || 1);
    const createdAt = ex ? ex.created_at : (e.createdAt || now);
    const createdBy = ex ? ex.created_by : (e.createdBy || actor);
    const delegation = e.delegation || 'Dakar';
    const geomJson = JSON.stringify(entityToGeoJsonGeom(e));
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(e.globalId || '').replace(/[{}]/g, ''));
    const cleanUuid = isUuid ? String(e.globalId).replace(/[{}]/g, '') : null;

    await this.pool.query(
      `INSERT INTO rgcs_entities (
        id, global_id, code, type, label, delegation, sd, parent_id, attachment_status,
        geometry_type, lat, lon, altitude_m, coords_json, coords_z_json, geom,
        precision_gps, gnss_meta, photo_id, photo_ids_json, terminal_links_json,
        created_at, created_by, updated_at, updated_by, device_id,
        review_status, reviewed_at, reviewed_by, review_comment, photo_rejected, photo_reject_reason, version, attrs
      ) VALUES (
        $1, COALESCE($2::uuid, uuid_generate_v4()), $3, $4, $5, $6, $7, $8, $9,
        $10, $11, $12, $13, $14::jsonb, $15::jsonb, ST_SetSRID(ST_GeomFromGeoJSON($16), 4326),
        $17, $18::jsonb, $19, $20::jsonb, $21::jsonb,
        $22, $23, $24, $25, $26,
        $27, $28, $29, $30, $31, $32, $33, $34::jsonb
      ) ON CONFLICT (id) DO UPDATE SET
        code = EXCLUDED.code, type = EXCLUDED.type, label = EXCLUDED.label, delegation = EXCLUDED.delegation,
        sd = EXCLUDED.sd, parent_id = EXCLUDED.parent_id, attachment_status = EXCLUDED.attachment_status,
        geometry_type = EXCLUDED.geometry_type, lat = EXCLUDED.lat, lon = EXCLUDED.lon, altitude_m = EXCLUDED.altitude_m,
        coords_json = EXCLUDED.coords_json, coords_z_json = EXCLUDED.coords_z_json, geom = EXCLUDED.geom,
        precision_gps = EXCLUDED.precision_gps, gnss_meta = EXCLUDED.gnss_meta, photo_id = EXCLUDED.photo_id,
        photo_ids_json = EXCLUDED.photo_ids_json, terminal_links_json = EXCLUDED.terminal_links_json,
        updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by, device_id = EXCLUDED.device_id,
        review_status = EXCLUDED.review_status, reviewed_at = EXCLUDED.reviewed_at, reviewed_by = EXCLUDED.reviewed_by,
        review_comment = EXCLUDED.review_comment, photo_rejected = EXCLUDED.photo_rejected,
        photo_reject_reason = EXCLUDED.photo_reject_reason, version = EXCLUDED.version, attrs = EXCLUDED.attrs`,
      [
        e.id, cleanUuid, e.code || e.id, e.type, e.label || e.id, delegation, e.sd || e.attrs?.sd || null,
        e.parentId ?? null, e.attachmentStatus || 'CONFIRME', e.geometryType ?? null, Number(e.lat), Number(e.lon),
        typeof e.altitudeM === 'number' && Number.isFinite(e.altitudeM) ? e.altitudeM : null,
        e.coords ? JSON.stringify(e.coords) : null,
        Array.isArray(e.coordsZ) ? JSON.stringify(e.coordsZ) : null,
        geomJson, Number(e.precisionGps ?? 2.0), e.gnssMeta ? JSON.stringify(e.gnssMeta) : null,
        e.photoId ?? null,
        Array.isArray(e.photoIds) && e.photoIds.length ? JSON.stringify(e.photoIds) : null,
        Array.isArray(e.terminalLinks) && e.terminalLinks.length ? JSON.stringify(e.terminalLinks) : null,
        createdAt, createdBy, now, actor || e.updatedBy || createdBy, e.deviceId ?? null,
        e.reviewStatus || 'NON_REVU', e.reviewedAt ?? null, e.reviewedBy ?? null, e.reviewComment ?? null,
        Boolean(e.photoRejected), e.photoRejectReason ?? null, nextVersion, JSON.stringify(e.attrs || {}),
      ]
    );

    await this.pool.query('DELETE FROM rgcs_entity_photos WHERE entity_id = $1', [e.id]);
    const pids = extractPhotoIds(e);
    if (pids.length) {
      await this.pool.query(
        'INSERT INTO rgcs_entity_photos (photo_id, entity_id, delegation) SELECT unnest($1::text[]), $2, $3 ON CONFLICT DO NOTHING',
        [pids, e.id, delegation]
      );
    }

    if (e.type === 'COMPTEUR') {
      await this.pool.query('DELETE FROM rgcs_serial_index WHERE entity_id = $1', [e.id]);
      const serial = String(e.attrs?.numeroSerie || '').trim().toUpperCase();
      if (serial) {
        await this.pool.query(
          'INSERT INTO rgcs_serial_index (serial, entity_id, delegation, updated_at) VALUES ($1,$2,$3,$4) ON CONFLICT (serial) DO UPDATE SET entity_id = EXCLUDED.entity_id, delegation = EXCLUDED.delegation, updated_at = EXCLUDED.updated_at',
          [serial, e.id, delegation, now]
        );
      }
      this.serialVersion += 1;
    }
    return nextVersion;
  }

  async deleteEntity(id) {
    await this.pool.query('DELETE FROM rgcs_serial_index WHERE entity_id = $1', [id]);
    await this.pool.query('DELETE FROM rgcs_entity_photos WHERE entity_id = $1', [id]);
    await this.pool.query('DELETE FROM rgcs_entities WHERE id = $1', [id]);
    this.serialVersion += 1;
  }

  async checkSerialConflict(serial, excludeEntityId) {
    const norm = String(serial || '').trim().toUpperCase();
    if (!norm) return null;
    const { rows } = await this.pool.query('SELECT entity_id, delegation FROM rgcs_serial_index WHERE serial = $1', [norm]);
    return rows[0] && rows[0].entity_id !== excludeEntityId ? rows[0] : null;
  }

  async listAllSerials() {
    return (await this.pool.query('SELECT serial FROM rgcs_serial_index')).rows.map((r) => r.serial);
  }

  async *iterateSerials(delegation = 'ALL', batchSize = 10000) {
    const lim = Math.max(100, Math.min(50000, Number(batchSize) || 10000));
    let lastSerial = '';
    const hasDel = Boolean(delegation && delegation !== 'ALL');
    while (true) {
      const { rows } = hasDel
        ? await this.pool.query(
            'SELECT serial FROM rgcs_serial_index WHERE delegation = $1 AND serial > $2 ORDER BY serial ASC LIMIT $3',
            [delegation, lastSerial, lim]
          )
        : await this.pool.query(
            'SELECT serial FROM rgcs_serial_index WHERE serial > $1 ORDER BY serial ASC LIMIT $2',
            [lastSerial, lim]
          );
      if (!rows.length) break;
      for (const r of rows) yield r.serial;
      lastSerial = rows[rows.length - 1].serial;
      if (rows.length < lim) break;
    }
  }

  async getSerialVersion() {
    const { rows } = await this.pool.query('SELECT COUNT(*)::bigint AS c, MAX(updated_at) AS m FROM rgcs_serial_index');
    return `${rows[0].c}-${rows[0].m ? new Date(rows[0].m).getTime() : 0}`;
  }

  async savePhotoMeta(meta) {
    await this.pool.query(
      `INSERT INTO rgcs_photos_meta (id, file_name, captured_at, captured_by, mime_type, size_bytes, lat, lon, arcgis_attachment_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (id) DO UPDATE SET file_name=EXCLUDED.file_name, mime_type=EXCLUDED.mime_type, size_bytes=EXCLUDED.size_bytes`,
      [meta.id, meta.fileName, meta.capturedAt, meta.capturedBy || null, meta.mimeType, meta.sizeBytes || 0, meta.lat ?? null, meta.lon ?? null, meta.arcgisAttachmentId ?? null]
    );
  }

  async getPhotoAccessInfo(id) {
    const sid = String(id);
    const meta = (await this.pool.query('SELECT captured_by FROM rgcs_photos_meta WHERE id = $1', [sid])).rows[0];
    const dels = (await this.pool.query('SELECT DISTINCT delegation FROM rgcs_entity_photos WHERE photo_id = $1', [sid])).rows.map((r) => r.delegation);
    return { exists: Boolean(meta), capturedBy: meta?.captured_by || null, delegations: dels };
  }

  _rowToPhotoMeta(r) {
    return {
      id: r.id, fileName: r.file_name, capturedAt: new Date(r.captured_at).toISOString(),
      capturedBy: r.captured_by, mimeType: r.mime_type, sizeBytes: Number(r.size_bytes || 0),
      remoteUrl: `/api/photos/${encodeURIComponent(r.id)}`, lat: r.lat ?? undefined, lon: r.lon ?? undefined,
      arcgisAttachmentId: r.arcgis_attachment_id ?? undefined,
    };
  }

  async listPhotosMetaForIds(ids, capturedBy = null) {
    const out = {};
    const list = Array.from(new Set((ids || []).filter(Boolean).map(String)));
    for (let i = 0; i < list.length; i += CHUNK) {
      const chunk = list.slice(i, i + CHUNK);
      const { rows } = await this.pool.query('SELECT * FROM rgcs_photos_meta WHERE id = ANY($1::text[])', [chunk]);
      for (const r of rows) out[r.id] = this._rowToPhotoMeta(r);
    }
    if (capturedBy) {
      const { rows } = await this.pool.query('SELECT * FROM rgcs_photos_meta WHERE captured_by = $1 LIMIT 5000', [capturedBy]);
      for (const r of rows) out[r.id] = this._rowToPhotoMeta(r);
    }
    return out;
  }

  async listPhotosMeta() {
    const out = {};
    const { rows } = await this.pool.query('SELECT * FROM rgcs_photos_meta LIMIT 100000');
    for (const r of rows) out[r.id] = this._rowToPhotoMeta(r);
    return out;
  }

  async setN1Validation(v) {
    await this.pool.query(
      `INSERT INTO rgcs_n1_validations (poste_id, delegation, validated, validated_at, supervisor, comment, blocking_count)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (poste_id) DO UPDATE SET validated=EXCLUDED.validated, validated_at=EXCLUDED.validated_at, supervisor=EXCLUDED.supervisor, comment=EXCLUDED.comment, blocking_count=EXCLUDED.blocking_count`,
      [v.posteId, v.delegation, Boolean(v.validated), v.validatedAt || null, v.supervisor, v.comment || '', v.blockingCount || 0]
    );
  }

  async getN1Validations() {
    const out = {};
    for (const r of (await this.pool.query('SELECT * FROM rgcs_n1_validations')).rows) {
      out[r.poste_id] = {
        posteId: r.poste_id, delegation: r.delegation, validated: Boolean(r.validated),
        validatedAt: r.validated_at ? new Date(r.validated_at).toISOString() : null,
        supervisor: r.supervisor, comment: r.comment, blockingCount: r.blocking_count,
      };
    }
    return out;
  }

  async setReception(posteId, record) {
    await this.pool.query(
      `INSERT INTO rgcs_receptions (poste_id, delegation, sd, status, phase, selected_for_n3, nb_rejets_n3, ouvert_lot1, payload, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,NOW())
       ON CONFLICT (poste_id) DO UPDATE SET status=EXCLUDED.status, phase=EXCLUDED.phase, selected_for_n3=EXCLUDED.selected_for_n3, nb_rejets_n3=EXCLUDED.nb_rejets_n3, ouvert_lot1=EXCLUDED.ouvert_lot1, payload=EXCLUDED.payload, updated_at=NOW()`,
      [posteId, record.delegation || 'Dakar', record.sd || null, record.status || 'EN_COLLECTE', record.phase || 'PILOTE', Boolean(record.selectedForN3), Number(record.nbRejetsN3 || 0), Boolean(record.ouvertLot1), JSON.stringify(record)]
    );
  }

  async getReceptions() {
    const out = {};
    for (const r of (await this.pool.query('SELECT poste_id, payload FROM rgcs_receptions')).rows) out[r.poste_id] = r.payload;
    return out;
  }

  async listAssignments({ delegation = 'ALL', assignedTo = null, status = null, limit = 5000, offset = 0 } = {}) {
    const clauses = [];
    const args = [];
    const add = (v) => { args.push(v); return `$${args.length}`; };
    if (delegation && delegation !== 'ALL') {
      if (assignedTo) clauses.push(`(delegation = ${add(delegation)} OR assigned_to = ${add(assignedTo)})`);
      else clauses.push(`delegation = ${add(delegation)}`);
    }
    if (status && status !== 'ALL') clauses.push(`status = ${add(status)}`);
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const { rows } = await this.pool.query(`SELECT payload_json FROM rgcs_workforce_assignments ${where} ORDER BY updated_at DESC LIMIT ${add(limit)} OFFSET ${add(offset)}`, args);
    return rows.map((r) => r.payload_json).filter(Boolean);
  }

  async getAssignment(id) {
    const { rows } = await this.pool.query('SELECT payload_json FROM rgcs_workforce_assignments WHERE id = $1', [String(id)]);
    return rows[0]?.payload_json || null;
  }

  async upsertAssignment(a) { return this.upsertAssignmentsBatch([a]); }

  async upsertAssignmentsBatch(items) {
    for (const a of items || []) {
      if (!a?.id) continue;
      const ts = pickTimestamp(a);
      await this.pool.query(
        `INSERT INTO rgcs_workforce_assignments (id, title, poste_id, delegation, sd, assigned_to, equipe_code, priority, status, notes, payload_json, created_at, created_by, updated_at, updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14,$15)
         ON CONFLICT (id) DO UPDATE SET status=EXCLUDED.status, assigned_to=EXCLUDED.assigned_to, notes=EXCLUDED.notes, payload_json=EXCLUDED.payload_json, updated_at=EXCLUDED.updated_at, updated_by=EXCLUDED.updated_by
         WHERE EXCLUDED.updated_at >= rgcs_workforce_assignments.updated_at`,
        [a.id, a.title || a.id, a.posteId || null, a.delegation || 'Dakar', a.sd || null, a.assignedTo || '', a.equipeCode || null, a.priority || 'NORMALE', a.status || 'A_ASSIGNER', a.notes || null, JSON.stringify(a), a.createdAt || ts, a.createdBy || 'system', ts, a.updatedBy || 'system']
      );
    }
  }

  async listAnomalies({ delegation = 'ALL', limit = 10000 } = {}) {
    const { rows } = delegation && delegation !== 'ALL'
      ? await this.pool.query('SELECT payload_json FROM rgcs_anomalies WHERE delegation = $1 OR delegation IS NULL ORDER BY updated_at DESC LIMIT $2', [delegation, limit])
      : await this.pool.query('SELECT payload_json FROM rgcs_anomalies ORDER BY updated_at DESC LIMIT $1', [limit]);
    return rows.map((r) => r.payload_json);
  }

  async upsertAnomaliesBatch(items) {
    for (const a of items || []) {
      if (!a?.id) continue;
      await this.pool.query(
        'INSERT INTO rgcs_anomalies (id, delegation, entity_id, updated_at, payload_json) VALUES ($1,$2,$3,$4,$5::jsonb) ON CONFLICT (id) DO UPDATE SET payload_json=EXCLUDED.payload_json, updated_at=EXCLUDED.updated_at WHERE EXCLUDED.updated_at >= rgcs_anomalies.updated_at',
        [a.id, a.delegation || null, a.entityId || null, pickTimestamp(a), JSON.stringify(a)]
      );
    }
  }

  async listReserves({ delegation = 'ALL', limit = 10000 } = {}) {
    const { rows } = delegation && delegation !== 'ALL'
      ? await this.pool.query('SELECT payload_json FROM rgcs_reserves WHERE delegation = $1 OR delegation IS NULL ORDER BY updated_at DESC LIMIT $2', [delegation, limit])
      : await this.pool.query('SELECT payload_json FROM rgcs_reserves ORDER BY updated_at DESC LIMIT $1', [limit]);
    return rows.map((r) => r.payload_json);
  }

  async upsertReservesBatch(items) {
    for (const r of items || []) {
      if (!r?.id) continue;
      await this.pool.query(
        'INSERT INTO rgcs_reserves (id, delegation, poste_id, statut, updated_at, payload_json) VALUES ($1,$2,$3,$4,$5,$6::jsonb) ON CONFLICT (id) DO UPDATE SET statut=EXCLUDED.statut, payload_json=EXCLUDED.payload_json, updated_at=EXCLUDED.updated_at WHERE EXCLUDED.updated_at >= rgcs_reserves.updated_at',
        [r.id, r.delegation || null, r.posteId || null, r.statut || null, pickTimestamp(r), JSON.stringify(r)]
      );
    }
  }

  async listRisks({ delegation = 'ALL', limit = 5000 } = {}) {
    const { rows } = delegation && delegation !== 'ALL'
      ? await this.pool.query("SELECT payload_json FROM rgcs_risks WHERE delegation = $1 OR delegation IN ('Toutes','National') OR delegation IS NULL ORDER BY updated_at DESC LIMIT $2", [delegation, limit])
      : await this.pool.query('SELECT payload_json FROM rgcs_risks ORDER BY updated_at DESC LIMIT $1', [limit]);
    return rows.map((r) => r.payload_json);
  }

  async upsertRisksBatch(items) {
    for (const r of items || []) {
      if (!r?.id) continue;
      await this.pool.query(
        'INSERT INTO rgcs_risks (id, delegation, statut, updated_at, payload_json) VALUES ($1,$2,$3,$4,$5::jsonb) ON CONFLICT (id) DO UPDATE SET statut=EXCLUDED.statut, payload_json=EXCLUDED.payload_json, updated_at=EXCLUDED.updated_at WHERE EXCLUDED.updated_at >= rgcs_risks.updated_at',
        [r.id, r.delegation || null, r.statut || null, pickTimestamp(r), JSON.stringify(r)]
      );
    }
  }

  async listHseLogs({ delegation = 'ALL', limit = 5000 } = {}) {
    const { rows } = delegation && delegation !== 'ALL'
      ? await this.pool.query('SELECT payload_json FROM rgcs_hse_logs WHERE delegation = $1 ORDER BY updated_at DESC LIMIT $2', [delegation, limit])
      : await this.pool.query('SELECT payload_json FROM rgcs_hse_logs ORDER BY updated_at DESC LIMIT $1', [limit]);
    return rows.map((r) => r.payload_json);
  }

  async upsertHseLogsBatch(items) {
    for (const h of items || []) {
      if (!h?.id) continue;
      await this.pool.query(
        'INSERT INTO rgcs_hse_logs (id, delegation, log_date, username, updated_at, payload_json) VALUES ($1,$2,$3,$4,$5,$6::jsonb) ON CONFLICT (id) DO UPDATE SET payload_json=EXCLUDED.payload_json, updated_at=EXCLUDED.updated_at WHERE EXCLUDED.updated_at >= rgcs_hse_logs.updated_at',
        [h.id, h.delegation || null, h.date || null, h.username || null, pickTimestamp(h), JSON.stringify(h)]
      );
    }
  }

  async upsertCrmBatch(items) {
    if (!Array.isArray(items) || !items.length) return 0;
    let count = 0;
    const now = new Date().toISOString();
    await this.runInTransaction(async (client) => {
      for (const r of items) {
        const serial = String(r?.numeroCompteur || '').trim().toUpperCase();
        if (!serial) continue;
        await client.query(
          `INSERT INTO rgcs_crm_h2mc (id, numero_compteur, police_abonnement, code_pdl_crm, delegation, agence, quartier, type_compteur_crm, puissance_souscrite, statut_crm, imported_at, imported_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
           ON CONFLICT (numero_compteur) DO UPDATE SET police_abonnement=EXCLUDED.police_abonnement, code_pdl_crm=EXCLUDED.code_pdl_crm, delegation=EXCLUDED.delegation, agence=EXCLUDED.agence, quartier=EXCLUDED.quartier, type_compteur_crm=EXCLUDED.type_compteur_crm, puissance_souscrite=EXCLUDED.puissance_souscrite, statut_crm=EXCLUDED.statut_crm, imported_at=EXCLUDED.imported_at, imported_by=EXCLUDED.imported_by`,
          [r.id || `CRM-${serial}`, serial, r.policeAbonnement || null, r.codePdlCrm || null, r.delegation || null, r.agence || null, r.quartier || null, r.typeCompteurCrm || null, r.puissanceSouscrite || null, r.statutCrm || 'Actif', r.importedAt || now, r.importedBy || 'import']
        );
        count += 1;
      }
    });
    return count;
  }

  _rowToCrm(r) {
    return {
      id: r.id, numeroCompteur: r.numero_compteur, policeAbonnement: r.police_abonnement ?? undefined,
      codePdlCrm: r.code_pdl_crm ?? undefined, delegation: r.delegation ?? undefined, agence: r.agence ?? undefined,
      quartier: r.quartier ?? undefined, typeCompteurCrm: r.type_compteur_crm ?? undefined,
      puissanceSouscrite: r.puissance_souscrite ?? undefined, statutCrm: r.statut_crm ?? undefined,
      importedAt: new Date(r.imported_at).toISOString(), importedBy: r.imported_by,
    };
  }

  async listCrmPaged({ delegation = 'ALL', search = '', limit = 200, offset = 0 } = {}) {
    const clauses = [];
    const args = [];
    const add = (v) => { args.push(v); return `$${args.length}`; };
    if (delegation && delegation !== 'ALL') clauses.push(`delegation = ${add(delegation)}`);
    const q = String(search || '').trim();
    if (q) {
      const p = add(`%${q}%`);
      clauses.push(`(numero_compteur ILIKE ${p} OR police_abonnement ILIKE ${p} OR quartier ILIKE ${p} OR agence ILIKE ${p})`);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const total = Number((await this.pool.query(`SELECT COUNT(*)::bigint AS c FROM rgcs_crm_h2mc ${where}`, args)).rows[0].c);
    const lim = Math.max(1, Math.min(5000, Number(limit) || 200));
    const off = Math.max(0, Number(offset) || 0);
    const { rows } = await this.pool.query(`SELECT * FROM rgcs_crm_h2mc ${where} ORDER BY numero_compteur ASC LIMIT ${add(lim)} OFFSET ${add(off)}`, args);
    return { records: rows.map((r) => this._rowToCrm(r)), total, limit: lim, offset: off, hasMore: off + rows.length < total };
  }

  async reconcileCrm({ delegation = 'ALL', status = 'ALL', search = '', limit = 100, offset = 0 } = {}) {
    const hasDel = Boolean(delegation && delegation !== 'ALL');
    const delArgs = hasDel ? [delegation] : [];
    const totalCrm = Number((await this.pool.query(`SELECT COUNT(*)::bigint AS c FROM rgcs_crm_h2mc ${hasDel ? 'WHERE delegation = $1' : ''}`, delArgs)).rows[0].c);
    const totalFieldMeters = Number((await this.pool.query(`SELECT COUNT(*)::bigint AS c FROM rgcs_serial_index ${hasDel ? 'WHERE delegation = $1' : ''}`, delArgs)).rows[0].c);
    const matched = Number((await this.pool.query(`SELECT COUNT(*)::bigint AS c FROM rgcs_crm_h2mc c INNER JOIN rgcs_serial_index s ON s.serial = c.numero_compteur WHERE (c.delegation IS NULL OR s.delegation = c.delegation) ${hasDel ? 'AND c.delegation = $1' : ''}`, delArgs)).rows[0].c);
    const mismatch = Number((await this.pool.query(`SELECT COUNT(*)::bigint AS c FROM rgcs_crm_h2mc c INNER JOIN rgcs_serial_index s ON s.serial = c.numero_compteur WHERE c.delegation IS NOT NULL AND s.delegation <> c.delegation ${hasDel ? 'AND c.delegation = $1' : ''}`, delArgs)).rows[0].c);
    const crmOnly = Math.max(0, totalCrm - matched - mismatch);
    const fieldOnly = Number((await this.pool.query(`SELECT COUNT(*)::bigint AS c FROM rgcs_serial_index s LEFT JOIN rgcs_crm_h2mc c ON c.numero_compteur = s.serial WHERE c.numero_compteur IS NULL ${hasDel ? 'AND s.delegation = $1' : ''}`, delArgs)).rows[0].c);
    const matchRatePct = totalCrm > 0 ? Math.round(((matched + mismatch) / totalCrm) * 1000) / 10 : 0;

    const want = String(status || 'ALL').toUpperCase();
    const args = [];
    const add = (v) => { args.push(v); return `$${args.length}`; };
    const clauses = [];
    if (hasDel) clauses.push(`COALESCE(c.delegation, s.delegation) = ${add(delegation)}`);
    if (want === 'MATCHED') clauses.push('c.id IS NOT NULL AND s.entity_id IS NOT NULL AND (c.delegation IS NULL OR s.delegation = c.delegation)');
    else if (want === 'MISMATCH') clauses.push('c.id IS NOT NULL AND s.entity_id IS NOT NULL AND c.delegation IS NOT NULL AND s.delegation <> c.delegation');
    else if (want === 'CRM_ONLY') clauses.push('c.id IS NOT NULL AND s.entity_id IS NULL');
    else if (want === 'FIELD_ONLY') clauses.push('c.id IS NULL AND s.entity_id IS NOT NULL');
    const q = String(search || '').trim();
    if (q) {
      const p = add(`%${q}%`);
      clauses.push(`(COALESCE(c.numero_compteur, s.serial) ILIKE ${p} OR c.police_abonnement ILIKE ${p})`);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const base = `FROM rgcs_crm_h2mc c FULL OUTER JOIN rgcs_serial_index s ON s.serial = c.numero_compteur ${where}`;
    const total = Number((await this.pool.query(`SELECT COUNT(*)::bigint AS c ${base}`, args)).rows[0].c);
    const lim = Math.max(1, Math.min(1000, Number(limit) || 100));
    const off = Math.max(0, Number(offset) || 0);
    const { rows: raw } = await this.pool.query(
      `SELECT c.id AS crm_id, s.entity_id, s.delegation AS field_del, COALESCE(c.numero_compteur, s.serial) AS numero_compteur, COALESCE(c.delegation, s.delegation, '') AS delegation,
              CASE WHEN s.entity_id IS NULL THEN 'CRM_ONLY' WHEN c.id IS NULL THEN 'FIELD_ONLY' WHEN c.delegation IS NOT NULL AND s.delegation <> c.delegation THEN 'MISMATCH' ELSE 'MATCHED' END AS status
       ${base} ORDER BY COALESCE(c.numero_compteur, s.serial) ASC LIMIT ${add(lim)} OFFSET ${add(off)}`,
      args
    );
    const rows = await Promise.all(raw.map(async (r) => {
      const crm = r.crm_id ? this._rowToCrm((await this.pool.query('SELECT * FROM rgcs_crm_h2mc WHERE id = $1', [r.crm_id])).rows[0]) : undefined;
      const entity = r.entity_id ? await this.getEntity(r.entity_id) : undefined;
      return {
        key: `${r.status}-${r.numero_compteur}`,
        status: r.status,
        numeroCompteur: r.numero_compteur,
        delegation: r.delegation || '—',
        crm,
        entity,
        detail: r.status === 'MISMATCH' ? `Délégation CRM (${crm?.delegation}) ≠ terrain (${r.field_del}).`
          : r.status === 'CRM_ONLY' ? 'Présent dans CRM H2MC, non encore relevé terrain.'
          : r.status === 'FIELD_ONLY' ? 'Compteur relevé terrain, absent de l’extrait CRM H2MC.'
          : 'Rapproché sur numéro de compteur.',
      };
    }));
    const summary = { totalCrm, totalFieldMeters, matched, mismatch, crmOnly, fieldOnly, matchRatePct };
    return { ...summary, summary, rows, total, totalFiltered: total, limit: lim, offset: off, hasMore: off + rows.length < total };
  }

  async getKv(key, fallback = null) {
    const { rows } = await this.pool.query('SELECT value_json FROM rgcs_kv_state WHERE key = $1', [key]);
    return rows[0] ? rows[0].value_json : fallback;
  }

  async setKv(key, value) {
    await this.pool.query(
      'INSERT INTO rgcs_kv_state (key, value_json, updated_at) VALUES ($1,$2::jsonb,NOW()) ON CONFLICT (key) DO UPDATE SET value_json=EXCLUDED.value_json, updated_at=NOW()',
      [key, JSON.stringify(value)]
    );
  }

  async requestMdmWipe(deviceId, requestedBy, reason) {
    await this.pool.query(
      'INSERT INTO rgcs_mdm_wipes (device_id, requested_by, reason, acknowledged) VALUES ($1,$2,$3,FALSE) ON CONFLICT (device_id) DO UPDATE SET requested_by=EXCLUDED.requested_by, requested_at=NOW(), reason=EXCLUDED.reason, acknowledged=FALSE',
      [deviceId, requestedBy, reason || 'Fin de mission / perte']
    );
  }

  async getMdmStatus(deviceId) {
    const { rows } = await this.pool.query('SELECT * FROM rgcs_mdm_wipes WHERE device_id = $1', [deviceId]);
    if (!rows[0]) return { wipeRequired: false };
    return { wipeRequired: !rows[0].acknowledged, requestedAt: new Date(rows[0].requested_at).toISOString(), requestedBy: rows[0].requested_by, reason: rows[0].reason };
  }

  async ackMdmWipe(deviceId) {
    await this.pool.query('UPDATE rgcs_mdm_wipes SET acknowledged = TRUE WHERE device_id = $1', [deviceId]);
  }

  async close() {
    await this.pool.end();
  }
}

export async function createDatabase(opts = {}) {
  const dbUrl = (opts.databaseUrl ?? process.env.DATABASE_URL ?? '').trim();
  if (dbUrl && opts.usePostgres !== false && !opts.dbPath) {
    const pgDb = new PgRgcsDatabase(dbUrl, opts);
    await pgDb.init();
    return pgDb;
  }
  const dbPath = opts.dbPath || path.join(opts.dataDir || path.join(__dirname, 'data'), 'rgcs.sqlite');
  return new RgcsDatabase(dbPath);
}
