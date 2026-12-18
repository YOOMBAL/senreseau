import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { computeAuditHash, getDemoUsersSeed, hashPassword } from './auth.mjs';

export class RgcsDatabase {
  constructor(dbPath) {
    this.dbPath = dbPath;
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.engine = process.env.DATABASE_URL ? 'postgis-configured-sqlite-fallback' : 'sqlite-3.51';
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    this._initSchema();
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

      CREATE TABLE IF NOT EXISTS serial_index (
        serial TEXT PRIMARY KEY,
        entity_id TEXT NOT NULL,
        delegation TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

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
  }

  _ensureColumn(table, column, typeSql) {
    const cols = this.db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
    if (!cols.includes(column)) {
      this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${typeSql};`);
    }
  }

  _seedDemoUsers() {
    if (process.env.NODE_ENV === 'production' || process.env.RGCS_ALLOW_DEMO_USERS === 'false') return;
    const count = this.db.prepare('SELECT COUNT(*) as c FROM users').get().c;
    if (count > 0) return;
    const seed = getDemoUsersSeed();
    if (!seed.length) return;
    const now = new Date().toISOString();
    const ins = this.db.prepare(
      'INSERT INTO users (username, full_name, role, delegation, equipe_code, password_hash, charter_accepted, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)'
    );
    for (const u of seed) {
      ins.run(u.username, u.fullName, u.role, u.delegation, u.equipeCode, hashPassword(u.password), now);
    }
  }

  createUser({ username, fullName, role, delegation = 'Dakar', equipeCode = null, password }) {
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
        'INSERT INTO users (username, full_name, role, delegation, equipe_code, password_hash, charter_accepted, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)'
      )
      .run(clean, String(fullName || clean).trim(), role, delegation, equipeCode, hashPassword(password), now);
    return { username: clean, fullName: String(fullName || clean).trim(), role, delegation, equipeCode, charterAccepted: false, revoked: false, createdAt: now };
  }

  getUser(username) {
    const r = this.db.prepare('SELECT * FROM users WHERE username = ?').get(username);
    if (!r) return null;
    return {
      username: r.username,
      fullName: r.full_name,
      role: r.role,
      delegation: r.delegation,
      equipeCode: r.equipe_code,
      passwordHash: r.password_hash,
      charterAccepted: Boolean(r.charter_accepted),
      charterAcceptedAt: r.charter_accepted_at,
      revoked: Boolean(r.revoked),
    };
  }

  listUsers() {
    return this.db
      .prepare('SELECT username, full_name, role, delegation, equipe_code, charter_accepted, charter_accepted_at, revoked, created_at FROM users ORDER BY username')
      .all()
      .map((r) => ({
        username: r.username,
        fullName: r.full_name,
        role: r.role,
        delegation: r.delegation,
        equipeCode: r.equipe_code,
        charterAccepted: Boolean(r.charter_accepted),
        charterAcceptedAt: r.charter_accepted_at,
        revoked: Boolean(r.revoked),
      }));
  }

  acceptCharter(username) {
    const now = new Date().toISOString();
    this.db.prepare('UPDATE users SET charter_accepted = 1, charter_accepted_at = ? WHERE username = ?').run(now, username);
    return now;
  }

  revokeUser(username, revoked = true) {
    this.db.prepare('UPDATE users SET revoked = ? WHERE username = ?').run(revoked ? 1 : 0, username);
  }

  appendAudit({ actor, role, action, targetType, targetId, summary, deviceId = null }) {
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
  }

  getAuditLogs(limit = 200) {
    const all = this.db.prepare('SELECT * FROM audit_logs ORDER BY seq ASC').all();
    let chainValid = true;
    let prev = 'GENESIS';
    for (const row of all) {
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
    const items = all.slice(-limit).reverse().map((r) => ({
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
    return { items, total: all.length, chainValid };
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

  listEntities(filters = {}) {
    const clauses = [];
    const args = [];
    if (filters.delegation && filters.delegation !== 'ALL') {
      clauses.push('delegation = ?');
      args.push(filters.delegation);
    }
    if (filters.type && filters.type !== 'ALL') {
      clauses.push('type = ?');
      args.push(filters.type);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const limitSql = filters.limit ? `LIMIT ${Math.max(1, Math.min(50000, Number(filters.limit)))}` : '';
    return this.db.prepare(`SELECT * FROM entities ${where} ORDER BY updated_at DESC ${limitSql}`).all(...args).map((r) => this._rowToEntity(r));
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
        e.delegation || 'Dakar', e.sd || e.attrs?.sd || null, e.parentId ?? null,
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

    if (e.type === 'COMPTEUR') {
      this.db.prepare('DELETE FROM serial_index WHERE entity_id = ?').run(e.id);
      if (e.attrs?.numeroSerie) {
        const serial = String(e.attrs.numeroSerie).trim().toUpperCase();
        if (serial) {
          this.db
            .prepare('INSERT OR REPLACE INTO serial_index (serial, entity_id, delegation, updated_at) VALUES (?, ?, ?, ?)')
            .run(serial, e.id, e.delegation || 'Dakar', now);
        }
      }
    }
    return nextVersion;
  }

  deleteEntity(id) {
    this.db.prepare('DELETE FROM serial_index WHERE entity_id = ?').run(id);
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

  savePhotoMeta(meta) {
    this.db
      .prepare('INSERT OR REPLACE INTO photos_meta (id, file_name, captured_at, captured_by, mime_type, size_bytes, lat, lon, arcgis_attachment_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(meta.id, meta.fileName, meta.capturedAt, meta.capturedBy || null, meta.mimeType, meta.sizeBytes || 0, meta.lat ?? null, meta.lon ?? null, meta.arcgisAttachmentId ?? null);
  }

  getPhotoAccessInfo(id) {
    const sid = String(id);
    const meta = this.db.prepare('SELECT captured_by FROM photos_meta WHERE id = ?').get(sid);
    const delegations = new Set(
      this.db.prepare('SELECT DISTINCT delegation FROM entities WHERE photo_id = ?').all(sid).map((r) => r.delegation)
    );
    const multiRows = this.db.prepare('SELECT delegation, photo_ids_json FROM entities WHERE photo_ids_json IS NOT NULL').all();
    for (const r of multiRows) {
      try {
        const arr = JSON.parse(r.photo_ids_json || '[]');
        if (Array.isArray(arr) && arr.includes(sid)) delegations.add(r.delegation);
      } catch { /* ignore */ }
    }
    return {
      exists: Boolean(meta),
      capturedBy: meta?.captured_by || null,
      delegations: Array.from(delegations),
    };
  }

  listPhotosMeta() {
    const rows = this.db.prepare('SELECT * FROM photos_meta').all();
    const out = {};
    for (const r of rows) {
      out[r.id] = {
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
