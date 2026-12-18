-- Schéma PostGIS production — RGCS Field Collector (compatible ArcGIS Enterprise & Martin MVT)
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

CREATE TABLE IF NOT EXISTS rgcs_users (
  username TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('AGENT_POSTE','AGENT_DEPART','SUPERVISEUR_N1','CONTROLEUR_SENELEC','ADMIN_SIG')),
  delegation TEXT NOT NULL,
  equipe_code TEXT,
  password_hash TEXT NOT NULL,
  charter_accepted BOOLEAN NOT NULL DEFAULT FALSE,
  charter_accepted_at TIMESTAMPTZ,
  revoked BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS rgcs_entities (
  id TEXT PRIMARY KEY,
  global_id UUID NOT NULL DEFAULT uuid_generate_v4() UNIQUE,
  object_id BIGSERIAL UNIQUE,
  code TEXT NOT NULL,
  type TEXT NOT NULL,
  label TEXT NOT NULL,
  delegation TEXT NOT NULL,
  sd TEXT,
  parent_id TEXT REFERENCES rgcs_entities(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  attachment_status TEXT NOT NULL DEFAULT 'CONFIRME' CHECK (attachment_status IN ('CONFIRME','A_CONFIRMER')),
  geom GEOMETRY(Geometry, 4326) NOT NULL,
  geom_utm28n GEOMETRY(Geometry, 32628) GENERATED ALWAYS AS (ST_Transform(geom, 32628)) STORED,
  precision_gps DOUBLE PRECISION NOT NULL DEFAULT 2.0,
  gnss_meta JSONB,
  photo_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by TEXT NOT NULL,
  device_id TEXT,
  review_status TEXT NOT NULL DEFAULT 'NON_REVU',
  reviewed_at TIMESTAMPTZ,
  reviewed_by TEXT,
  review_comment TEXT,
  photo_rejected BOOLEAN NOT NULL DEFAULT FALSE,
  photo_reject_reason TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  attrs JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_rgcs_entities_geom ON rgcs_entities USING GIST (geom);
CREATE INDEX IF NOT EXISTS idx_rgcs_entities_geom_utm ON rgcs_entities USING GIST (geom_utm28n);
CREATE INDEX IF NOT EXISTS idx_rgcs_entities_deleg_type ON rgcs_entities (delegation, type);
CREATE INDEX IF NOT EXISTS idx_rgcs_entities_attrs ON rgcs_entities USING GIN (attrs);
CREATE UNIQUE INDEX IF NOT EXISTS idx_rgcs_unique_meter_serial
  ON rgcs_entities ((UPPER(TRIM(attrs->>'numeroSerie'))))
  WHERE type = 'COMPTEUR' AND attrs->>'numeroSerie' IS NOT NULL AND attrs->>'numeroSerie' <> '';

CREATE TABLE IF NOT EXISTS rgcs_receptions (
  poste_id TEXT PRIMARY KEY,
  delegation TEXT NOT NULL,
  sd TEXT,
  status TEXT NOT NULL DEFAULT 'EN_COLLECTE',
  phase TEXT NOT NULL DEFAULT 'PILOTE',
  selected_for_n3 BOOLEAN NOT NULL DEFAULT FALSE,
  nb_rejets_n3 INTEGER NOT NULL DEFAULT 0,
  controle_100_pct BOOLEAN GENERATED ALWAYS AS (nb_rejets_n3 >= 2) STORED,
  ouvert_lot1 BOOLEAN NOT NULL DEFAULT FALSE,
  ouvert_lot1_at TIMESTAMPTZ,
  lot1_divergences INTEGER NOT NULL DEFAULT 0,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS rgcs_audit_logs (
  seq BIGSERIAL PRIMARY KEY,
  id TEXT NOT NULL,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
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

CREATE TABLE IF NOT EXISTS rgcs_photos_meta (
  id TEXT PRIMARY KEY,
  file_name TEXT NOT NULL,
  captured_at TIMESTAMPTZ NOT NULL,
  captured_by TEXT,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  lat DOUBLE PRECISION,
  lon DOUBLE PRECISION,
  arcgis_attachment_id INTEGER
);

CREATE TABLE IF NOT EXISTS rgcs_kv_state (
  key TEXT PRIMARY KEY,
  value_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS rgcs_n1_validations (
  poste_id TEXT PRIMARY KEY,
  delegation TEXT NOT NULL,
  validated BOOLEAN NOT NULL DEFAULT FALSE,
  validated_at TIMESTAMPTZ,
  supervisor TEXT NOT NULL,
  comment TEXT,
  blocking_count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS rgcs_mdm_wipes (
  device_id TEXT PRIMARY KEY,
  requested_by TEXT NOT NULL,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reason TEXT,
  acknowledged BOOLEAN NOT NULL DEFAULT FALSE
);

-- Vue dédiée au serveur de tuiles vectorielles Martin (MVT)
CREATE OR REPLACE VIEW v_rgcs_tiles AS
SELECT object_id, id, type, label, delegation, sd, attachment_status, geom
FROM rgcs_entities;
