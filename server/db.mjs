import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { computeAuditHash, getDemoUsersSeed, hashPassword } from './auth.mjs';

const SYNC_CHUNK = 500;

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
  const updatedAt = s.slice(0, idx);
  const id = s.slice(idx + 1);
  if (!updatedAt || !id) return null;
  return { updatedAt, id };
}

function pickTimestamp(item) {
  return String(item?.updatedAt || item?.createdAt || item?.timestamp || item?.validatedAt || new Date().toISOString());
}

export class RgcsDatabase {
  constructor(dbPath) {
    this.dbPath = dbPath;
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.engine = process.env.DATABASE_URL ? 'postgis-configured-sqlite-fallback' : 'sqlite-3.51';
    this.isAsync = false;
    this.serialVersion = 1;
    this._inTx = false;
    this._jtiPruneTick = 0;
    this.db = new DatabaseSync(dbPath);
    // Réglages haute concurrence SQLite WAL (148+ tablettes simultanées sans SQLITE_BUSY)
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 15000;
      PRAGMA foreign_keys = ON;
      PRAGMA temp_store = MEMORY;
      PRAGMA cache_size = -64000;
      PRAGMA mmap_size = 268435456;
      PRAGMA wal_autocheckpoint = 2000;
    `);
    this._initSchema();
    this._migrateLegacyKvAndPhotos();
    this._seedDemoUsers();
  }

  _initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        username TEXT PRIMARY KEY,
        full_name TEXT NOT NULL,
        role TEXT NOT NULL,
        delegation TEXT NOT NULL,
        equipe_code TEXT,
        password_hash TEXT NOT NULL,
        charter_accepted INTEGER NOT NULL DEFAULT 0,
        charter_accepted_at TEXT,
        revoked INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS entities (
        id TEXT PRIMARY KEY,
        global_id TEXT NOT NULL,
        object_id INTEGER,
        code TEXT NOT NULL,
        type TEXT NOT NULL,
        label TEXT NOT NULL,
        delegation TEXT NOT NULL,
        sd TEXT,
        parent_id TEXT,
        attachment_status TEXT NOT NULL DEFAULT 'CONFIRME',
        lat REAL NOT NULL,
        lon REAL NOT NULL,
        coords_json TEXT,
        precision_gps REAL NOT NULL DEFAULT 2.0,
        gnss_meta_json TEXT,
        photo_id TEXT,
        created_at TEXT NOT NULL,
        created_by TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        updated_by TEXT NOT NULL,
        device_id TEXT,
        review_status TEXT NOT NULL DEFAULT 'NON_REVU',
        reviewed_at TEXT,
        reviewed_by TEXT,
        review_comment TEXT,
        photo_rejected INTEGER NOT NULL DEFAULT 0,
        photo_reject_reason TEXT,
        version INTEGER NOT NULL DEFAULT 1,
        attrs_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_entities_deleg ON entities(delegation);
      CREATE INDEX IF NOT EXISTS idx_entities_type ON entities(type);
      CREATE INDEX IF NOT EXISTS idx_entities_parent ON entities(parent_id);
      CREATE INDEX IF NOT EXISTS idx_entities_del_type ON entities(delegation, type);
      CREATE INDEX IF NOT EXISTS idx_entities_updated_id ON entities(updated_at, id);
      CREATE INDEX IF NOT EXISTS idx_entities_del_updated_id ON entities(delegation, updated_at, id);
      CREATE INDEX IF NOT EXISTS idx_entities_del_lat_lon ON entities(delegation, lat, lon);
      CREATE INDEX IF NOT EXISTS idx_entities_photo ON entities(photo_id);

      CREATE TABLE IF NOT EXISTS serial_index (
        serial TEXT PRIMARY KEY,
        entity_id TEXT NOT NULL,
        delegation TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_serial_entity ON serial_index(entity_id);
      CREATE INDEX IF NOT EXISTS idx_serial_deleg ON serial_index(delegation);

      CREATE TABLE IF NOT EXISTS entity_photos (
        photo_id TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        delegation TEXT NOT NULL,
        PRIMARY KEY (photo_id, entity_id)
      );
      CREATE INDEX IF NOT EXISTS idx_entity_photos_entity ON entity_photos(entity_id);

      CREATE TABLE IF NOT EXISTS photos_meta (
        id TEXT PRIMARY KEY,
        file_name TEXT NOT NULL,
        captured_at TEXT NOT NULL,
        captured_by TEXT,
        mime_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL DEFAULT 0,
        lat REAL,
        lon REAL,
        arcgis_attachment_id INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_photos_captured_by ON photos_meta(captured_by);

      CREATE TABLE IF NOT EXISTS kv_state (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS n1_validations (
        poste_id TEXT PRIMARY KEY,
        delegation TEXT NOT NULL,
        validated INTEGER NOT NULL,
        validated_at TEXT,
        supervisor TEXT NOT NULL,
        comment TEXT,
        blocking_count INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS receptions (
        poste_id TEXT PRIMARY KEY,
        payload_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS crm_records (
        id TEXT PRIMARY KEY,
        numero_compteur TEXT UNIQUE NOT NULL,
        police_abonnement TEXT,
        code_pdl_crm TEXT,
        delegation TEXT,
        agence TEXT,
        quartier TEXT,
        type_compteur_crm TEXT,
        puissance_souscrite TEXT,
        statut_crm TEXT,
        imported_at TEXT NOT NULL,
        imported_by TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_crm_del_serial ON crm_records(delegation, numero_compteur);
      CREATE INDEX IF NOT EXISTS idx_crm_police ON crm_records(police_abonnement);

      CREATE TABLE IF NOT EXISTS assignments (
        id TEXT PRIMARY KEY,
        delegation TEXT,
        poste_id TEXT,
        assigned_to TEXT,
        equipe_code TEXT,
        status TEXT,
        priority TEXT,
        updated_at TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_wf_del_status ON assignments(delegation, status);
      CREATE INDEX IF NOT EXISTS idx_wf_assigned ON assignments(assigned_to);

      CREATE TABLE IF NOT EXISTS anomalies (
        id TEXT PRIMARY KEY,
        delegation TEXT,
        entity_id TEXT,
        updated_at TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ano_del ON anomalies(delegation);
      CREATE INDEX IF NOT EXISTS idx_ano_ent ON anomalies(entity_id);

      CREATE TABLE IF NOT EXISTS reserves (
        id TEXT PRIMARY KEY,
        delegation TEXT,
        poste_id TEXT,
        statut TEXT,
        updated_at TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_res_del ON reserves(delegation);
      CREATE INDEX IF NOT EXISTS idx_res_poste ON reserves(poste_id);

      CREATE TABLE IF NOT EXISTS risks (
        id TEXT PRIMARY KEY,
        delegation TEXT,
        statut TEXT,
        updated_at TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_risk_del ON risks(delegation);

      CREATE TABLE IF NOT EXISTS hse_logs (
        id TEXT PRIMARY KEY,
        delegation TEXT,
        log_date TEXT,
        username TEXT,
        updated_at TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_hse_del_date ON hse_logs(delegation, log_date);

      CREATE TABLE IF NOT EXISTS revoked_jtis (
        jti TEXT PRIMARY KEY,
        expires_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_revoked_jtis_exp ON revoked_jtis(expires_at);

      CREATE TABLE IF NOT EXISTS audit_logs (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        actor TEXT NOT NULL,
        role TEXT NOT NULL,
        action TEXT NOT NULL,
        target_type TEXT NOT NULL,
        target_id TEXT NOT NULL,
        summary TEXT NOT NULL,
        device_id TEXT,
        prev_hash TEXT NOT NULL,
        hash TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS mdm_wipes (
        device_id TEXT PRIMARY KEY,
        requested_by TEXT NOT NULL,
        requested_at TEXT NOT NULL,
        reason TEXT,
        acknowledged INTEGER NOT NULL DEFAULT 0
      );
    `);
    this._ensureColumn('entities', 'geometry_type', 'TEXT');
    this._ensureColumn('entities', 'altitude_m', 'REAL');
    this._ensureColumn('entities', 'coords_z_json', 'TEXT');
    this._ensureColumn('entities', 'photo_ids_json', 'TEXT');
    this._ensureColumn('entities', 'terminal_links_json', 'TEXT');
    this._ensureColumn('users', 'sd', 'TEXT');
    this._ensureColumn('users', 'organization', 'TEXT');
    this._ensureColumn('users', 'job_title', 'TEXT');
    this._ensureColumn('users', 'wave', 'TEXT');
    this._ensureColumn('users', 'must_change_password', 'INTEGER NOT NULL DEFAULT 0');
    this._ensureColumn('users', 'extra_permissions_json', 'TEXT');
    this._ensureColumn('users', 'denied_permissions_json', 'TEXT');
    this._ensureColumn('users', 'updated_at', 'TEXT');
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_users_role_del ON users(role, delegation);');
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_users_wave ON users(wave);');
    this.db.exec("UPDATE users SET wave = 'DEMO' WHERE wave IS NULL AND username IN ('agent.dakar','agent.poste.dkr','sup.n1','controleur.senelec','lecteur.copil','admin.sig');");
  }

  _ensureColumn(table, column, typeSql) {
    const cols = this.db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
    if (!cols.includes(column)) {
      this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${typeSql};`);
    }
  }

  _migrateLegacyKvAndPhotos() {
    // Backfill one-shot de entity_photos pour les bases antérieures au Lot F
    const epCount = this.db.prepare('SELECT COUNT(*) as c FROM entity_photos').get().c;
    if (epCount === 0) {
      const hasPhotoEnt = this.db.prepare('SELECT 1 FROM entities WHERE photo_id IS NOT NULL OR photo_ids_json IS NOT NULL LIMIT 1').get();
      if (hasPhotoEnt) {
        const ins = this.db.prepare('INSERT OR IGNORE INTO entity_photos (photo_id, entity_id, delegation) VALUES (?, ?, ?)');
        this.runInTransaction(() => {
          const stmt = this.db.prepare('SELECT id, delegation, photo_id, photo_ids_json FROM entities WHERE photo_id IS NOT NULL OR photo_ids_json IS NOT NULL');
          for (const r of stmt.iterate()) {
            const ids = new Set();
            if (r.photo_id) ids.add(String(r.photo_id));
            if (r.photo_ids_json) {
              try {
                for (const pid of JSON.parse(r.photo_ids_json)) if (pid) ids.add(String(pid));
              } catch { /* ignore */ }
            }
            for (const pid of ids) ins.run(pid, r.id, r.delegation || 'Dakar');
          }
        });
      }
    }

    // Migration transparente des anciens tableaux JSON stockés dans kv_state
    const migrateKey = (key, fn) => {
      const row = this.db.prepare('SELECT value_json FROM kv_state WHERE key = ?').get(key);
      if (!row) return;
      try {
        const arr = JSON.parse(row.value_json);
        if (Array.isArray(arr) && arr.length) fn(arr);
        this.db.prepare('DELETE FROM kv_state WHERE key = ?').run(key);
      } catch { /* ignore */ }
    };
    migrateKey('crmRecords', (arr) => this.upsertCrmBatch(arr));
    migrateKey('assignments', (arr) => this.upsertAssignmentsBatch(arr));
    migrateKey('anomalies', (arr) => this.upsertAnomaliesBatch(arr));
    migrateKey('reserves', (arr) => this.upsertReservesBatch(arr));
    migrateKey('risks', (arr) => this.upsertRisksBatch(arr));
    migrateKey('hseLogs', (arr) => this.upsertHseLogsBatch(arr));
  }

  runInTransaction(fn) {
    if (this._inTx) return fn();
    let lastErr;
    for (let attempt = 0; attempt < 8; attempt += 1) {
      try {
        this.db.exec('BEGIN IMMEDIATE');
        this._inTx = true;
        try {
          const out = fn();
          this.db.exec('COMMIT');
          this._inTx = false;
          return out;
        } catch (err) {
          this._inTx = false;
          try { this.db.exec('ROLLBACK'); } catch { /* ignore */ }
          throw err;
        }
      } catch (err) {
        lastErr = err;
        const msg = String(err?.message || '');
        if ((msg.includes('SQLITE_BUSY') || msg.includes('database is locked')) && attempt < 7) {
          continue;
        }
        throw err;
      }
    }
    throw lastErr;
  }

  _rowToUser(r, includeSecret = false) {
    if (!r) return null;
    const parseArr = (v) => {
      if (!v) return [];
      try { const a = JSON.parse(v); return Array.isArray(a) ? a : []; } catch { return []; }
    };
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
      extraPermissions: parseArr(r.extra_permissions_json),
      deniedPermissions: parseArr(r.denied_permissions_json),
      charterAccepted: Boolean(r.charter_accepted),
      charterAcceptedAt: r.charter_accepted_at || null,
      revoked: Boolean(r.revoked),
      createdAt: r.created_at || null,
      updatedAt: r.updated_at || null,
    };
    if (includeSecret) out.passwordHash = r.password_hash;
    return out;
  }

  _seedDemoUsers() {
    if (process.env.NODE_ENV === 'production' || process.env.RGCS_ALLOW_DEMO_USERS === 'false') return;
    const count = this.db.prepare('SELECT COUNT(*) as c FROM users').get().c;
    if (count > 0) return;
    const seed = getDemoUsersSeed();
    if (!seed.length) return;
    const now = new Date().toISOString();
    const ins = this.db.prepare(
      'INSERT OR IGNORE INTO users (username, full_name, role, delegation, sd, equipe_code, organization, job_title, wave, must_change_password, password_hash, charter_accepted, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 0, ?, ?)'
    );
    this.runInTransaction(() => {
      for (const u of seed) {
        ins.run(u.username, u.fullName, u.role, u.delegation, u.sd || null, u.equipeCode || null, u.organization || null, u.jobTitle || null, u.wave || 'DEMO', hashPassword(u.password), now, now);
      }
    });
  }

  createUser({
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
    if (this.getUser(clean)) {
      throw new Error(`Le compte ${clean} existe déjà.`);
    }
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO users (
          username, full_name, role, delegation, sd, equipe_code, organization, job_title, wave,
          must_change_password, extra_permissions_json, denied_permissions_json,
          password_hash, charter_accepted, revoked, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
      )
      .run(
        clean,
        String(fullName || clean).trim(),
        role,
        delegation,
        sd || null,
        equipeCode || null,
        organization || null,
        jobTitle || null,
        wave || null,
        mustChangePassword ? 1 : 0,
        Array.isArray(extraPermissions) && extraPermissions.length ? JSON.stringify(extraPermissions) : null,
        Array.isArray(deniedPermissions) && deniedPermissions.length ? JSON.stringify(deniedPermissions) : null,
        hashPassword(password),
        revoked ? 1 : 0,
        now,
        now
      );
    return this._rowToUser(this.db.prepare('SELECT * FROM users WHERE username = ?').get(clean), false);
  }

  updateUser(username, patch = {}) {
    const clean = String(username || '').trim();
    const cur = this.getUser(clean);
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
    this.db
      .prepare(
        `UPDATE users SET
          full_name = ?, role = ?, delegation = ?, sd = ?, equipe_code = ?,
          organization = ?, job_title = ?, wave = ?, must_change_password = ?,
          extra_permissions_json = ?, denied_permissions_json = ?, revoked = ?, updated_at = ?
        WHERE username = ?`
      )
      .run(
        next.fullName, next.role, next.delegation, next.sd, next.equipeCode,
        next.organization, next.jobTitle, next.wave, next.mustChangePassword ? 1 : 0,
        next.extraPermissions.length ? JSON.stringify(next.extraPermissions) : null,
        next.deniedPermissions.length ? JSON.stringify(next.deniedPermissions) : null,
        next.revoked ? 1 : 0, now, clean
      );
    if (patch.password) {
      if (String(patch.password).length < 8) throw new Error('Mot de passe de 8 caractères minimum.');
      this.setUserPassword(clean, patch.password, patch.mustChangePassword !== false);
    }
    return this._rowToUser(this.db.prepare('SELECT * FROM users WHERE username = ?').get(clean), false);
  }

  setUserPassword(username, newPassword, mustChangePassword = false) {
    if (!newPassword || String(newPassword).length < 8) {
      throw new Error('Mot de passe de 8 caractères minimum.');
    }
    const now = new Date().toISOString();
    this.db
      .prepare('UPDATE users SET password_hash = ?, must_change_password = ?, updated_at = ? WHERE username = ?')
      .run(hashPassword(newPassword), mustChangePassword ? 1 : 0, now, username);
  }

  setWaveRevoked(wave, revoked) {
    const now = new Date().toISOString();
    const info = this.db
      .prepare('UPDATE users SET revoked = ?, updated_at = ? WHERE wave = ?')
      .run(revoked ? 1 : 0, now, String(wave || ''));
    return Number(info?.changes || 0);
  }

  getUser(username) {
    const r = this.db.prepare('SELECT * FROM users WHERE username = ?').get(username);
    return this._rowToUser(r, true);
  }

  listUsers(filters = null) {
    if (!filters) {
      return this.db
        .prepare('SELECT * FROM users ORDER BY username')
        .all()
        .map((r) => this._rowToUser(r, false));
    }
    const where = [];
    const params = [];
    if (filters.role && filters.role !== 'ALL') { where.push('role = ?'); params.push(filters.role); }
    if (filters.delegation && filters.delegation !== 'ALL') { where.push('delegation = ?'); params.push(filters.delegation); }
    if (filters.wave && filters.wave !== 'ALL') { where.push('wave = ?'); params.push(filters.wave); }
    if (filters.status === 'active') { where.push('revoked = 0'); }
    else if (filters.status === 'revoked') { where.push('revoked = 1'); }
    if (filters.search) {
      const q = `%${String(filters.search).trim().toLowerCase()}%`;
      where.push('(LOWER(username) LIKE ? OR LOWER(full_name) LIKE ? OR LOWER(COALESCE(equipe_code, \'\')) LIKE ? OR LOWER(COALESCE(sd, \'\')) LIKE ?)');
      params.push(q, q, q, q);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = this.db.prepare(`SELECT COUNT(*) AS c FROM users ${whereSql}`).get(...params).c;
    const limit = filters.limit ? Math.min(2000, Math.max(1, Number(filters.limit))) : 5000;
    const offset = filters.offset ? Math.max(0, Number(filters.offset)) : 0;
    const rows = this.db
      .prepare(`SELECT * FROM users ${whereSql} ORDER BY username LIMIT ? OFFSET ?`)
      .all(...params, limit, offset)
      .map((r) => this._rowToUser(r, false));
    return { users: rows, total, limit, offset, hasMore: offset + rows.length < total };
  }

  acceptCharter(username) {
    const now = new Date().toISOString();
    this.db.prepare('UPDATE users SET charter_accepted = 1, charter_accepted_at = ? WHERE username = ?').run(now, username);
    return now;
  }

  revokeUser(username, revoked = true) {
    this.db.prepare('UPDATE users SET revoked = ? WHERE username = ?').run(revoked ? 1 : 0, username);
  }

  revokeJti(jti, expiresAtSec) {
    if (!jti) return;
    const exp = Number(expiresAtSec) || Math.floor(Date.now() / 1000) + 86400;
    this.db.prepare('INSERT OR REPLACE INTO revoked_jtis (jti, expires_at) VALUES (?, ?)').run(String(jti), exp);
    this._jtiPruneTick += 1;
    if (this._jtiPruneTick % 100 === 0) {
      this.db.prepare('DELETE FROM revoked_jtis WHERE expires_at < ?').run(Math.floor(Date.now() / 1000));
    }
  }

  isJtiRevoked(jti) {
    if (!jti) return false;
    const r = this.db.prepare('SELECT expires_at FROM revoked_jtis WHERE jti = ?').get(String(jti));
    if (!r) return false;
    if (r.expires_at * 1000 <= Date.now()) {
      this.db.prepare('DELETE FROM revoked_jtis WHERE jti = ?').run(String(jti));
      return false;
    }
    return true;
  }

  appendAudit({ actor, role, action, targetType, targetId, summary, deviceId = null }) {
    return this.runInTransaction(() => {
      const last = this.db.prepare('SELECT hash FROM audit_logs ORDER BY seq DESC LIMIT 1').get();
      const prevHash = last ? last.hash : 'GENESIS';
      const timestamp = new Date().toISOString();
      const id = `AUD-${Date.now()}-${Math.floor(Math.random() * 9999)}`;
      const entry = { id, timestamp, actor, role, action, targetType, targetId, summary, deviceId };
      const hash = computeAuditHash(prevHash, entry);
      this.db
        .prepare(
          'INSERT INTO audit_logs (id, timestamp, actor, role, action, target_type, target_id, summary, device_id, prev_hash, hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        )
        .run(id, timestamp, actor, role, action, targetType, targetId, summary, deviceId, prevHash, hash);
      return { ...entry, prevHash, hash };
    });
  }

  getAuditLogs(limit = 200, opts = {}) {
    const total = this.db.prepare('SELECT COUNT(*) as c FROM audit_logs').get().c;
    const verify = opts.verify === true || (opts.verify !== false && total <= 10000);
    let chainValid = true;
    if (verify) {
      let prev = 'GENESIS';
      const stmt = this.db.prepare('SELECT timestamp, actor, role, action, target_type, target_id, summary, prev_hash, hash FROM audit_logs ORDER BY seq ASC');
      for (const row of stmt.iterate()) {
        const expected = computeAuditHash(prev, {
          timestamp: row.timestamp,
          actor: row.actor,
          role: row.role,
          action: row.action,
          targetType: row.target_type,
          targetId: row.target_id,
          summary: row.summary,
        });
        if (row.prev_hash !== prev || row.hash !== expected) {
          chainValid = false;
          break;
        }
        prev = row.hash;
      }
    }
    const cap = Math.max(1, Math.min(5000, Number(limit) || 200));
    const items = this.db
      .prepare('SELECT * FROM audit_logs ORDER BY seq DESC LIMIT ?')
      .all(cap)
      .map((r) => ({
        id: r.id,
        timestamp: r.timestamp,
        actor: r.actor,
        role: r.role,
        action: r.action,
        targetType: r.target_type,
        targetId: r.target_id,
        summary: r.summary,
        deviceId: r.device_id,
        hash: r.hash,
      }));
    return { items, total, chainValid };
  }

  _rowToEntity(r) {
    return {
      id: r.id,
      globalId: r.global_id,
      objectId: r.object_id ?? undefined,
      code: r.code,
      type: r.type,
      label: r.label,
      delegation: r.delegation,
      sd: r.sd ?? undefined,
      parentId: r.parent_id,
      attachmentStatus: r.attachment_status,
      geometryType: r.geometry_type ?? undefined,
      lat: r.lat,
      lon: r.lon,
      altitudeM: r.altitude_m ?? undefined,
      coords: r.coords_json ? JSON.parse(r.coords_json) : undefined,
      coordsZ: r.coords_z_json ? JSON.parse(r.coords_z_json) : undefined,
      precisionGps: r.precision_gps,
      gnssMeta: r.gnss_meta_json ? JSON.parse(r.gnss_meta_json) : undefined,
      photoId: r.photo_id,
      photoIds: r.photo_ids_json ? JSON.parse(r.photo_ids_json) : undefined,
      terminalLinks: r.terminal_links_json ? JSON.parse(r.terminal_links_json) : undefined,
      createdAt: r.created_at,
      createdBy: r.created_by,
      updatedAt: r.updated_at,
      updatedBy: r.updated_by,
      deviceId: r.device_id ?? undefined,
      reviewStatus: r.review_status,
      reviewedAt: r.reviewed_at,
      reviewedBy: r.reviewed_by,
      reviewComment: r.review_comment ?? undefined,
      photoRejected: Boolean(r.photo_rejected),
      photoRejectReason: r.photo_reject_reason ?? undefined,
      version: r.version,
      attrs: JSON.parse(r.attrs_json || '{}'),
    };
  }

  _buildEntityFilterSql(filters = {}) {
    const clauses = [];
    const args = [];
    let cte = '';
    const rootId = filters.departId || filters.posteId;
    if (rootId) {
      cte = `WITH RECURSIVE sub(id) AS (
        SELECT id FROM entities WHERE id = ?
        UNION ALL
        SELECT e.id FROM entities e INNER JOIN sub s ON e.parent_id = s.id
      )`;
      args.push(String(rootId));
      clauses.push('e.id IN (SELECT id FROM sub)');
    }
    if (filters.delegation && filters.delegation !== 'ALL') {
      clauses.push('e.delegation = ?');
      args.push(filters.delegation);
    }
    if (filters.type && filters.type !== 'ALL') {
      clauses.push('e.type = ?');
      args.push(filters.type);
    }
    if (filters.parentId) {
      clauses.push('e.parent_id = ?');
      args.push(String(filters.parentId));
    }
    const bb = parseBbox(filters.bbox);
    if (bb) {
      clauses.push('e.lon BETWEEN ? AND ? AND e.lat BETWEEN ? AND ?');
      args.push(bb.minLon, bb.maxLon, bb.minLat, bb.maxLat);
    }
    if (filters.since) {
      clauses.push('e.updated_at > ?');
      args.push(String(filters.since));
    }
    return { cte, clauses, args };
  }

  countEntities(filters = {}) {
    const { cte, clauses, args } = this._buildEntityFilterSql(filters);
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    return this.db.prepare(`${cte} SELECT COUNT(*) as c FROM entities e ${where}`).get(...args).c;
  }

  countSerials(delegation = 'ALL') {
    if (delegation && delegation !== 'ALL') {
      return this.db.prepare('SELECT COUNT(*) as c FROM serial_index WHERE delegation = ?').get(delegation).c;
    }
    return this.db.prepare('SELECT COUNT(*) as c FROM serial_index').get().c;
  }

  countPhotos() {
    return this.db.prepare('SELECT COUNT(*) as c FROM photos_meta').get().c;
  }

  countCrm(filters = {}) {
    if (filters.delegation && filters.delegation !== 'ALL') {
      return this.db.prepare('SELECT COUNT(*) as c FROM crm_records WHERE delegation = ?').get(filters.delegation).c;
    }
    return this.db.prepare('SELECT COUNT(*) as c FROM crm_records').get().c;
  }

  getEntityCountsByType(delegation = 'ALL') {
    const rows = delegation && delegation !== 'ALL'
      ? this.db.prepare('SELECT type, COUNT(*) as c FROM entities WHERE delegation = ? GROUP BY type').all(delegation)
      : this.db.prepare('SELECT type, COUNT(*) as c FROM entities GROUP BY type').all();
    const out = {};
    for (const r of rows) out[r.type] = r.c;
    return out;
  }

  listPostesSummary(delegation = 'ALL', includeDeparts = true) {
    const types = includeDeparts ? "('POSTE_HTA_BT','DEPART_BT')" : "('POSTE_HTA_BT')";
    const sql = delegation && delegation !== 'ALL'
      ? `SELECT id, code, type, label, delegation, sd, parent_id, lat, lon, attachment_status, review_status, version, updated_at FROM entities WHERE type IN ${types} AND delegation = ? ORDER BY code ASC`
      : `SELECT id, code, type, label, delegation, sd, parent_id, lat, lon, attachment_status, review_status, version, updated_at FROM entities WHERE type IN ${types} ORDER BY code ASC`;
    const rows = delegation && delegation !== 'ALL'
      ? this.db.prepare(sql).all(delegation)
      : this.db.prepare(sql).all();
    return rows.map((r) => ({
      id: r.id,
      code: r.code,
      type: r.type,
      label: r.label,
      delegation: r.delegation,
      sd: r.sd ?? undefined,
      parentId: r.parent_id,
      lat: r.lat,
      lon: r.lon,
      attachmentStatus: r.attachment_status,
      reviewStatus: r.review_status,
      version: r.version,
      updatedAt: r.updated_at,
    }));
  }

  listEntities(filters = {}) {
    const { cte, clauses, args } = this._buildEntityFilterSql(filters);
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const limitSql = filters.limit ? `LIMIT ${Math.max(1, Math.min(50000, Number(filters.limit)))}` : '';
    const offsetSql = filters.offset ? `OFFSET ${Math.max(0, Number(filters.offset))}` : '';
    return this.db
      .prepare(`${cte} SELECT e.* FROM entities e ${where} ORDER BY e.updated_at DESC, e.id ASC ${limitSql} ${offsetSql}`)
      .all(...args)
      .map((r) => this._rowToEntity(r));
  }

  listEntitiesPaged(filters = {}) {
    const { cte, clauses, args } = this._buildEntityFilterSql(filters);
    const total = filters.skipCount ? null : this.countEntities(filters);
    const cur = parseCursor(filters.cursor);
    const pageClauses = [...clauses];
    const pageArgs = [...args];
    const asc = filters.order === 'asc' || (filters.order !== 'desc' && Boolean(filters.since));
    if (cur) {
      if (asc) {
        pageClauses.push('(e.updated_at > ? OR (e.updated_at = ? AND e.id > ?))');
      } else {
        pageClauses.push('(e.updated_at < ? OR (e.updated_at = ? AND e.id > ?))');
      }
      pageArgs.push(cur.updatedAt, cur.updatedAt, cur.id);
    }
    const where = pageClauses.length ? `WHERE ${pageClauses.join(' AND ')}` : '';
    const limit = Math.max(1, Math.min(50000, Number(filters.limit) || 2000));
    const offset = cur ? 0 : Math.max(0, Number(filters.offset) || 0);
    const orderSql = asc ? 'e.updated_at ASC, e.id ASC' : 'e.updated_at DESC, e.id ASC';
    const rows = this.db
      .prepare(`${cte} SELECT e.* FROM entities e ${where} ORDER BY ${orderSql} LIMIT ? OFFSET ?`)
      .all(...pageArgs, limit + 1, offset);
    const hasMore = rows.length > limit;
    const slice = hasMore ? rows.slice(0, limit) : rows;
    const items = slice.map((r) => this._rowToEntity(r));
    const last = items[items.length - 1];
    const nextCursor = hasMore && last ? `${last.updatedAt}|${last.id}` : null;
    return { items, total, hasMore, nextCursor };
  }

  *iterateEntities(filters = {}) {
    const { cte, clauses, args } = this._buildEntityFilterSql(filters);
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const stmt = this.db.prepare(`${cte} SELECT e.* FROM entities e ${where} ORDER BY e.updated_at ASC, e.id ASC`);
    for (const r of stmt.iterate(...args)) {
      yield this._rowToEntity(r);
    }
  }

  getEntity(id) {
    if (!id) return null;
    const row = this.db.prepare('SELECT * FROM entities WHERE id = ?').get(String(id));
    return row ? this._rowToEntity(row) : null;
  }

  getReception(posteId) {
    if (!posteId) return null;
    const row = this.db.prepare('SELECT payload_json FROM receptions WHERE poste_id = ?').get(String(posteId));
    return row ? JSON.parse(row.payload_json) : null;
  }

  upsertEntity(e, actor) {
    const now = new Date().toISOString();
    const existing = this.db.prepare('SELECT version, created_at, created_by FROM entities WHERE id = ?').get(e.id);
    const nextVersion = existing ? existing.version + 1 : (e.version || 1);
    const createdAt = existing ? existing.created_at : (e.createdAt || now);
    const createdBy = existing ? existing.created_by : (e.createdBy || actor);
    const delegation = e.delegation || 'Dakar';

    this.db
      .prepare(`
        INSERT OR REPLACE INTO entities (
          id, global_id, object_id, code, type, label, delegation, sd, parent_id, attachment_status,
          geometry_type, lat, lon, altitude_m, coords_json, coords_z_json, precision_gps, gnss_meta_json,
          photo_id, photo_ids_json, terminal_links_json, created_at, created_by,
          updated_at, updated_by, device_id, review_status, reviewed_at, reviewed_by, review_comment,
          photo_rejected, photo_reject_reason, version, attrs_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        e.id, e.globalId || e.id, e.objectId ?? null, e.code || e.id, e.type, e.label || e.id,
        delegation, e.sd || e.attrs?.sd || null, e.parentId ?? null,
        e.attachmentStatus || 'CONFIRME', e.geometryType ?? null, Number(e.lat), Number(e.lon),
        typeof e.altitudeM === 'number' && Number.isFinite(e.altitudeM) ? e.altitudeM : null,
        e.coords ? JSON.stringify(e.coords) : null,
        Array.isArray(e.coordsZ) ? JSON.stringify(e.coordsZ) : null,
        Number(e.precisionGps ?? 2.0),
        e.gnssMeta ? JSON.stringify(e.gnssMeta) : null,
        e.photoId ?? null,
        Array.isArray(e.photoIds) && e.photoIds.length ? JSON.stringify(e.photoIds) : null,
        Array.isArray(e.terminalLinks) && e.terminalLinks.length ? JSON.stringify(e.terminalLinks) : null,
        createdAt, createdBy, now, actor || e.updatedBy || createdBy, e.deviceId ?? null,
        e.reviewStatus || 'NON_REVU', e.reviewedAt ?? null, e.reviewedBy ?? null, e.reviewComment ?? null,
        e.photoRejected ? 1 : 0, e.photoRejectReason ?? null, nextVersion, JSON.stringify(e.attrs || {})
      );

    // Maintien de l'index O(1) entity_photos (multi-photos ACL)
    this.db.prepare('DELETE FROM entity_photos WHERE entity_id = ?').run(e.id);
    const pids = extractPhotoIds(e);
    if (pids.length) {
      const insEp = this.db.prepare('INSERT OR IGNORE INTO entity_photos (photo_id, entity_id, delegation) VALUES (?, ?, ?)');
      for (const pid of pids) insEp.run(pid, e.id, delegation);
    }

    if (e.type === 'COMPTEUR') {
      const delRes = this.db.prepare('DELETE FROM serial_index WHERE entity_id = ?').run(e.id);
      if (delRes.changes > 0) this.serialVersion += 1;
      if (e.attrs?.numeroSerie) {
        const serial = String(e.attrs.numeroSerie).trim().toUpperCase();
        if (serial) {
          this.db
            .prepare('INSERT OR REPLACE INTO serial_index (serial, entity_id, delegation, updated_at) VALUES (?, ?, ?, ?)')
            .run(serial, e.id, delegation, now);
          this.serialVersion += 1;
        }
      }
    }
    return nextVersion;
  }

  deleteEntity(id) {
    const delSer = this.db.prepare('DELETE FROM serial_index WHERE entity_id = ?').run(id);
    if (delSer.changes > 0) this.serialVersion += 1;
    this.db.prepare('DELETE FROM entity_photos WHERE entity_id = ?').run(id);
    this.db.prepare('DELETE FROM entities WHERE id = ?').run(id);
  }

  checkSerialConflict(serial, excludeEntityId) {
    const norm = String(serial || '').trim().toUpperCase();
    if (!norm) return null;
    const row = this.db.prepare('SELECT entity_id, delegation FROM serial_index WHERE serial = ?').get(norm);
    if (row && row.entity_id !== excludeEntityId) return row;
    return null;
  }

  listAllSerials() {
    return this.db.prepare('SELECT serial FROM serial_index').all().map((r) => r.serial);
  }

  *iterateSerials(delegation = 'ALL') {
    const stmt = delegation && delegation !== 'ALL'
      ? this.db.prepare('SELECT serial FROM serial_index WHERE delegation = ?').iterate(delegation)
      : this.db.prepare('SELECT serial FROM serial_index').iterate();
    for (const r of stmt) {
      yield r.serial;
    }
  }

  getSerialVersion() {
    return `${this.serialVersion}-${this.countSerials()}`;
  }

  savePhotoMeta(meta) {
    this.db
      .prepare('INSERT OR REPLACE INTO photos_meta (id, file_name, captured_at, captured_by, mime_type, size_bytes, lat, lon, arcgis_attachment_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(meta.id, meta.fileName, meta.capturedAt, meta.capturedBy || null, meta.mimeType, meta.sizeBytes || 0, meta.lat ?? null, meta.lon ?? null, meta.arcgisAttachmentId ?? null);
  }

  getPhotoAccessInfo(id) {
    const sid = String(id);
    const meta = this.db.prepare('SELECT captured_by FROM photos_meta WHERE id = ?').get(sid);
    const delegations = this.db
      .prepare('SELECT DISTINCT delegation FROM entity_photos WHERE photo_id = ?')
      .all(sid)
      .map((r) => r.delegation);
    return {
      exists: Boolean(meta),
      capturedBy: meta?.captured_by || null,
      delegations,
    };
  }

  _rowToPhotoMeta(r) {
    return {
      id: r.id,
      fileName: r.file_name,
      capturedAt: r.captured_at,
      capturedBy: r.captured_by,
      mimeType: r.mime_type,
      sizeBytes: r.size_bytes,
      remoteUrl: `/api/photos/${encodeURIComponent(r.id)}`,
      lat: r.lat ?? undefined,
      lon: r.lon ?? undefined,
      arcgisAttachmentId: r.arcgis_attachment_id ?? undefined,
    };
  }

  listPhotosMetaForIds(ids, capturedBy = null) {
    const out = {};
    const list = Array.from(new Set((ids || []).filter(Boolean).map(String)));
    for (let i = 0; i < list.length; i += SYNC_CHUNK) {
      const chunk = list.slice(i, i + SYNC_CHUNK);
      const ph = chunk.map(() => '?').join(',');
      const rows = this.db.prepare(`SELECT * FROM photos_meta WHERE id IN (${ph})`).all(...chunk);
      for (const r of rows) out[r.id] = this._rowToPhotoMeta(r);
    }
    if (capturedBy) {
      const rows = this.db.prepare('SELECT * FROM photos_meta WHERE captured_by = ? LIMIT 5000').all(capturedBy);
      for (const r of rows) out[r.id] = this._rowToPhotoMeta(r);
    }
    return out;
  }

  listPhotosMeta() {
    const rows = this.db.prepare('SELECT * FROM photos_meta').all();
    const out = {};
    for (const r of rows) out[r.id] = this._rowToPhotoMeta(r);
    return out;
  }

  setN1Validation(v) {
    this.db
      .prepare('INSERT OR REPLACE INTO n1_validations (poste_id, delegation, validated, validated_at, supervisor, comment, blocking_count) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(v.posteId, v.delegation, v.validated ? 1 : 0, v.validatedAt || null, v.supervisor, v.comment || '', v.blockingCount || 0);
  }

  getN1Validations() {
    const out = {};
    for (const r of this.db.prepare('SELECT * FROM n1_validations').all()) {
      out[r.poste_id] = {
        posteId: r.poste_id,
        delegation: r.delegation,
        validated: Boolean(r.validated),
        validatedAt: r.validated_at,
        supervisor: r.supervisor,
        comment: r.comment,
        blockingCount: r.blocking_count,
      };
    }
    return out;
  }

  setReception(posteId, record) {
    this.db
      .prepare('INSERT OR REPLACE INTO receptions (poste_id, payload_json, updated_at) VALUES (?, ?, ?)')
      .run(posteId, JSON.stringify(record), new Date().toISOString());
  }

  getReceptions() {
    const out = {};
    for (const r of this.db.prepare('SELECT * FROM receptions').all()) {
      out[r.poste_id] = JSON.parse(r.payload_json);
    }
    return out;
  }

  // --- Tables dédiées indexées (remplace les anciens blobs JSON kv_state) ---

  _upsertPayloadRows(table, items, mapCols) {
    if (!Array.isArray(items) || !items.length) return;
    const cols = Object.keys(mapCols(items[0]));
    const colSql = cols.join(', ');
    const phSql = cols.map(() => '?').join(', ');
    const sel = this.db.prepare(`SELECT updated_at FROM ${table} WHERE id = ?`);
    const ins = this.db.prepare(`INSERT OR REPLACE INTO ${table} (${colSql}) VALUES (${phSql})`);
    this.runInTransaction(() => {
      for (const item of items) {
        if (!item || !item.id) continue;
        const ts = pickTimestamp(item);
        const cur = sel.get(String(item.id));
        if (cur && cur.updated_at && ts < cur.updated_at) continue;
        const vals = mapCols(item, ts);
        ins.run(...cols.map((c) => vals[c]));
      }
    });
  }

  listAssignments({ delegation = 'ALL', assignedTo = null, status = null, limit = 5000, offset = 0 } = {}) {
    const clauses = [];
    const args = [];
    if (delegation && delegation !== 'ALL') {
      if (assignedTo) {
        clauses.push('(delegation = ? OR assigned_to = ?)');
        args.push(delegation, assignedTo);
      } else {
        clauses.push('delegation = ?');
        args.push(delegation);
      }
    }
    if (status && status !== 'ALL') {
      clauses.push('status = ?');
      args.push(status);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    return this.db
      .prepare(`SELECT payload_json FROM assignments ${where} ORDER BY updated_at DESC LIMIT ? OFFSET ?`)
      .all(...args, Math.min(10000, Number(limit) || 5000), Math.max(0, Number(offset) || 0))
      .map((r) => JSON.parse(r.payload_json));
  }

  getAssignment(id) {
    const r = this.db.prepare('SELECT payload_json FROM assignments WHERE id = ?').get(String(id));
    return r ? JSON.parse(r.payload_json) : null;
  }

  upsertAssignment(a) {
    this.upsertAssignmentsBatch([a]);
  }

  upsertAssignmentsBatch(items) {
    this._upsertPayloadRows('assignments', items, (a, ts) => ({
      id: String(a.id),
      delegation: a.delegation || null,
      poste_id: a.posteId || null,
      assigned_to: a.assignedTo || '',
      equipe_code: a.equipeCode || null,
      status: a.status || 'A_ASSIGNER',
      priority: a.priority || 'NORMALE',
      updated_at: ts || pickTimestamp(a),
      payload_json: JSON.stringify(a),
    }));
  }

  listAnomalies({ delegation = 'ALL', limit = 10000 } = {}) {
    const rows = delegation && delegation !== 'ALL'
      ? this.db.prepare('SELECT payload_json FROM anomalies WHERE delegation = ? OR delegation IS NULL ORDER BY updated_at DESC LIMIT ?').all(delegation, limit)
      : this.db.prepare('SELECT payload_json FROM anomalies ORDER BY updated_at DESC LIMIT ?').all(limit);
    return rows.map((r) => JSON.parse(r.payload_json));
  }

  upsertAnomaliesBatch(items) {
    this._upsertPayloadRows('anomalies', items, (a, ts) => ({
      id: String(a.id),
      delegation: a.delegation || null,
      entity_id: a.entityId || null,
      updated_at: ts || pickTimestamp(a),
      payload_json: JSON.stringify(a),
    }));
  }

  listReserves({ delegation = 'ALL', limit = 10000 } = {}) {
    const rows = delegation && delegation !== 'ALL'
      ? this.db.prepare('SELECT payload_json FROM reserves WHERE delegation = ? OR delegation IS NULL ORDER BY updated_at DESC LIMIT ?').all(delegation, limit)
      : this.db.prepare('SELECT payload_json FROM reserves ORDER BY updated_at DESC LIMIT ?').all(limit);
    return rows.map((r) => JSON.parse(r.payload_json));
  }

  upsertReservesBatch(items) {
    this._upsertPayloadRows('reserves', items, (r, ts) => ({
      id: String(r.id),
      delegation: r.delegation || null,
      poste_id: r.posteId || null,
      statut: r.statut || null,
      updated_at: ts || pickTimestamp(r),
      payload_json: JSON.stringify(r),
    }));
  }

  listRisks({ delegation = 'ALL', limit = 5000 } = {}) {
    const rows = delegation && delegation !== 'ALL'
      ? this.db.prepare("SELECT payload_json FROM risks WHERE delegation = ? OR delegation IN ('Toutes','National') OR delegation IS NULL ORDER BY updated_at DESC LIMIT ?").all(delegation, limit)
      : this.db.prepare('SELECT payload_json FROM risks ORDER BY updated_at DESC LIMIT ?').all(limit);
    return rows.map((r) => JSON.parse(r.payload_json));
  }

  upsertRisksBatch(items) {
    this._upsertPayloadRows('risks', items, (r, ts) => ({
      id: String(r.id),
      delegation: r.delegation || null,
      statut: r.statut || null,
      updated_at: ts || pickTimestamp(r),
      payload_json: JSON.stringify(r),
    }));
  }

  listHseLogs({ delegation = 'ALL', limit = 5000 } = {}) {
    const rows = delegation && delegation !== 'ALL'
      ? this.db.prepare('SELECT payload_json FROM hse_logs WHERE delegation = ? ORDER BY updated_at DESC LIMIT ?').all(delegation, limit)
      : this.db.prepare('SELECT payload_json FROM hse_logs ORDER BY updated_at DESC LIMIT ?').all(limit);
    return rows.map((r) => JSON.parse(r.payload_json));
  }

  upsertHseLogsBatch(items) {
    this._upsertPayloadRows('hse_logs', items, (h, ts) => ({
      id: String(h.id),
      delegation: h.delegation || null,
      log_date: h.date || null,
      username: h.username || null,
      updated_at: ts || pickTimestamp(h),
      payload_json: JSON.stringify(h),
    }));
  }

  // --- CRM H2MC indexé & réconciliation SQL (2,3M+ abonnés) ---

  upsertCrmBatch(items) {
    if (!Array.isArray(items) || !items.length) return 0;
    const now = new Date().toISOString();
    const ins = this.db.prepare(`
      INSERT OR REPLACE INTO crm_records (
        id, numero_compteur, police_abonnement, code_pdl_crm, delegation,
        agence, quartier, type_compteur_crm, puissance_souscrite, statut_crm,
        imported_at, imported_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    let count = 0;
    this.runInTransaction(() => {
      for (const r of items) {
        const serial = String(r?.numeroCompteur || '').trim().toUpperCase();
        if (!serial) continue;
        ins.run(
          r.id || `CRM-${serial}`,
          serial,
          r.policeAbonnement || null,
          r.codePdlCrm || null,
          r.delegation || null,
          r.agence || null,
          r.quartier || null,
          r.typeCompteurCrm || null,
          r.puissanceSouscrite || null,
          r.statutCrm || 'Actif',
          r.importedAt || now,
          r.importedBy || 'import'
        );
        count += 1;
      }
    });
    return count;
  }

  _rowToCrm(r) {
    return {
      id: r.id,
      numeroCompteur: r.numero_compteur,
      policeAbonnement: r.police_abonnement ?? undefined,
      codePdlCrm: r.code_pdl_crm ?? undefined,
      delegation: r.delegation ?? undefined,
      agence: r.agence ?? undefined,
      quartier: r.quartier ?? undefined,
      typeCompteurCrm: r.type_compteur_crm ?? undefined,
      puissanceSouscrite: r.puissance_souscrite ?? undefined,
      statutCrm: r.statut_crm ?? undefined,
      importedAt: r.imported_at,
      importedBy: r.imported_by,
    };
  }

  listCrmPaged({ delegation = 'ALL', search = '', limit = 200, offset = 0 } = {}) {
    const clauses = [];
    const args = [];
    if (delegation && delegation !== 'ALL') {
      clauses.push('delegation = ?');
      args.push(delegation);
    }
    const q = String(search || '').trim();
    if (q) {
      clauses.push('(numero_compteur LIKE ? OR police_abonnement LIKE ? OR quartier LIKE ? OR agence LIKE ?)');
      const pat = `%${q.toUpperCase()}%`;
      const patRaw = `%${q}%`;
      args.push(pat, patRaw, patRaw, patRaw);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const total = this.db.prepare(`SELECT COUNT(*) as c FROM crm_records ${where}`).get(...args).c;
    const lim = Math.max(1, Math.min(5000, Number(limit) || 200));
    const off = Math.max(0, Number(offset) || 0);
    const records = this.db
      .prepare(`SELECT * FROM crm_records ${where} ORDER BY numero_compteur ASC LIMIT ? OFFSET ?`)
      .all(...args, lim, off)
      .map((r) => this._rowToCrm(r));
    return { records, total, limit: lim, offset: off, hasMore: off + records.length < total };
  }

  reconcileCrm({ delegation = 'ALL', status = 'ALL', search = '', limit = 100, offset = 0 } = {}) {
    const hasDel = Boolean(delegation && delegation !== 'ALL');
    const crmWhere = hasDel ? 'WHERE c.delegation = ?' : '';
    const crmArgs = hasDel ? [delegation] : [];
    const fieldWhere = hasDel ? 'WHERE s.delegation = ?' : '';
    const fieldArgs = hasDel ? [delegation] : [];

    const totalCrm = this.db.prepare(`SELECT COUNT(*) as c FROM crm_records c ${crmWhere}`).get(...crmArgs).c;
    const totalFieldMeters = this.db.prepare(`SELECT COUNT(*) as c FROM serial_index s ${fieldWhere}`).get(...fieldArgs).c;
    const matched = this.db.prepare(`
      SELECT COUNT(*) as c FROM crm_records c
      INNER JOIN serial_index s ON s.serial = c.numero_compteur
      ${hasDel ? 'WHERE c.delegation = ? AND (s.delegation = c.delegation OR c.delegation IS NULL)' : 'WHERE c.delegation IS NULL OR s.delegation = c.delegation'}
    `).get(...crmArgs).c;
    const mismatch = this.db.prepare(`
      SELECT COUNT(*) as c FROM crm_records c
      INNER JOIN serial_index s ON s.serial = c.numero_compteur
      WHERE c.delegation IS NOT NULL AND s.delegation <> c.delegation
      ${hasDel ? 'AND c.delegation = ?' : ''}
    `).get(...crmArgs).c;
    const crmOnly = Math.max(0, totalCrm - matched - mismatch);
    const fieldOnly = this.db.prepare(`
      SELECT COUNT(*) as c FROM serial_index s
      LEFT JOIN crm_records c ON c.numero_compteur = s.serial
      WHERE c.numero_compteur IS NULL ${hasDel ? 'AND s.delegation = ?' : ''}
    `).get(...fieldArgs).c;
    const matchRatePct = totalCrm > 0 ? Math.round(((matched + mismatch) / totalCrm) * 1000) / 10 : 0;

    // Construction de la vue paginée selon le filtre de statut & recherche
    const parts = [];
    const qArgs = [];
    const want = String(status || 'ALL').toUpperCase();
    const q = String(search || '').trim();
    const qLike = q ? `%${q}%` : null;

    if (want === 'ALL' || want === 'MATCHED' || want === 'MISMATCH' || want === 'CRM_ONLY') {
      const sub = [];
      if (hasDel) { sub.push('c.delegation = ?'); qArgs.push(delegation); }
      if (want === 'MATCHED') sub.push('s.entity_id IS NOT NULL AND (c.delegation IS NULL OR s.delegation = c.delegation)');
      else if (want === 'MISMATCH') sub.push('s.entity_id IS NOT NULL AND c.delegation IS NOT NULL AND s.delegation <> c.delegation');
      else if (want === 'CRM_ONLY') sub.push('s.entity_id IS NULL');
      if (qLike) {
        sub.push('(c.numero_compteur LIKE ? OR c.police_abonnement LIKE ? OR c.delegation LIKE ?)');
        qArgs.push(qLike.toUpperCase(), qLike, qLike);
      }
      parts.push(`
        SELECT
          CASE
            WHEN s.entity_id IS NULL THEN 'CRM_ONLY'
            WHEN c.delegation IS NOT NULL AND s.delegation <> c.delegation THEN 'MISMATCH'
            ELSE 'MATCHED'
          END AS status,
          c.numero_compteur AS numero_compteur,
          COALESCE(c.delegation, s.delegation, '') AS delegation,
          c.id AS crm_id,
          s.entity_id AS entity_id,
          s.delegation AS field_delegation
        FROM crm_records c
        LEFT JOIN serial_index s ON s.serial = c.numero_compteur
        ${sub.length ? `WHERE ${sub.join(' AND ')}` : ''}
      `);
    }
    if (want === 'ALL' || want === 'FIELD_ONLY') {
      const sub = ['c.numero_compteur IS NULL'];
      if (hasDel) { sub.push('s.delegation = ?'); qArgs.push(delegation); }
      if (qLike) {
        sub.push('(s.serial LIKE ? OR s.delegation LIKE ? OR s.entity_id LIKE ?)');
        qArgs.push(qLike.toUpperCase(), qLike, qLike);
      }
      parts.push(`
        SELECT
          'FIELD_ONLY' AS status,
          s.serial AS numero_compteur,
          COALESCE(s.delegation, '') AS delegation,
          NULL AS crm_id,
          s.entity_id AS entity_id,
          s.delegation AS field_delegation
        FROM serial_index s
        LEFT JOIN crm_records c ON c.numero_compteur = s.serial
        WHERE ${sub.join(' AND ')}
      `);
    }

    const unionSql = parts.join(' UNION ALL ');
    const total = this.db.prepare(`SELECT COUNT(*) as c FROM (${unionSql})`).get(...qArgs).c;
    const lim = Math.max(1, Math.min(1000, Number(limit) || 100));
    const off = Math.max(0, Number(offset) || 0);
    const rawRows = this.db
      .prepare(`SELECT * FROM (${unionSql}) ORDER BY numero_compteur ASC LIMIT ? OFFSET ?`)
      .all(...qArgs, lim, off);

    const rows = rawRows.map((r) => {
      const crm = r.crm_id ? this._rowToCrm(this.db.prepare('SELECT * FROM crm_records WHERE id = ?').get(r.crm_id)) : undefined;
      const entity = r.entity_id ? this.getEntity(r.entity_id) : undefined;
      let detail = 'Rapproché sur numéro de compteur.';
      if (r.status === 'MISMATCH') detail = `Délégation CRM (${crm?.delegation}) ≠ terrain (${r.field_delegation}).`;
      else if (r.status === 'CRM_ONLY') detail = 'Présent dans CRM H2MC, non encore relevé terrain.';
      else if (r.status === 'FIELD_ONLY') detail = 'Compteur relevé terrain, absent de l’extrait CRM H2MC.';
      return {
        key: `${r.status}-${r.numero_compteur}`,
        status: r.status,
        numeroCompteur: r.numero_compteur,
        delegation: r.delegation || '—',
        crm,
        entity,
        detail,
      };
    });

    const summary = { totalCrm, totalFieldMeters, matched, mismatch, crmOnly, fieldOnly, matchRatePct };
    return {
      ...summary,
      summary,
      rows,
      total,
      totalFiltered: total,
      limit: lim,
      offset: off,
      hasMore: off + rows.length < total,
    };
  }

  getKv(key, fallback = null) {
    const r = this.db.prepare('SELECT value_json FROM kv_state WHERE key = ?').get(key);
    return r ? JSON.parse(r.value_json) : fallback;
  }

  setKv(key, value) {
    this.db
      .prepare('INSERT OR REPLACE INTO kv_state (key, value_json, updated_at) VALUES (?, ?, ?)')
      .run(key, JSON.stringify(value), new Date().toISOString());
  }

  requestMdmWipe(deviceId, requestedBy, reason) {
    const now = new Date().toISOString();
    this.db
      .prepare('INSERT OR REPLACE INTO mdm_wipes (device_id, requested_by, requested_at, reason, acknowledged) VALUES (?, ?, ?, ?, 0)')
      .run(deviceId, requestedBy, now, reason || 'Fin de mission / perte');
  }

  getMdmStatus(deviceId) {
    const r = this.db.prepare('SELECT * FROM mdm_wipes WHERE device_id = ?').get(deviceId);
    if (!r) return { wipeRequired: false };
    return { wipeRequired: !r.acknowledged, requestedAt: r.requested_at, requestedBy: r.requested_by, reason: r.reason };
  }

  ackMdmWipe(deviceId) {
    this.db.prepare('UPDATE mdm_wipes SET acknowledged = 1 WHERE device_id = ?').run(deviceId);
  }

  close() {
    this.db.close();
  }
}
