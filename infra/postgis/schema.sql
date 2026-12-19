-- Schéma PostGIS production — RGCS Field Collector (compatible ArcGIS Enterprise & Martin MVT)
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

CREATE TABLE IF NOT EXISTS rgcs_users (
  username TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL,
  delegation TEXT NOT NULL,
  sd TEXT,
  equipe_code TEXT,
  organization TEXT,
  job_title TEXT,
  wave TEXT,
  must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
  extra_permissions_json JSONB,
  denied_permissions_json JSONB,
  password_hash TEXT NOT NULL,
  charter_accepted BOOLEAN NOT NULL DEFAULT FALSE,
  charter_accepted_at TIMESTAMPTZ,
  revoked BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_rgcs_users_role_del ON rgcs_users (role, delegation);
CREATE INDEX IF NOT EXISTS idx_rgcs_users_wave ON rgcs_users (wave);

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

ALTER TABLE rgcs_entities ADD COLUMN IF NOT EXISTS geometry_type TEXT;
ALTER TABLE rgcs_entities ADD COLUMN IF NOT EXISTS altitude_m DOUBLE PRECISION;
ALTER TABLE rgcs_entities ADD COLUMN IF NOT EXISTS coords_z_json JSONB;
ALTER TABLE rgcs_entities ADD COLUMN IF NOT EXISTS photo_ids_json JSONB;
ALTER TABLE rgcs_entities ADD COLUMN IF NOT EXISTS terminal_links_json JSONB;
ALTER TABLE rgcs_entities ADD COLUMN IF NOT EXISTS lat DOUBLE PRECISION;
ALTER TABLE rgcs_entities ADD COLUMN IF NOT EXISTS lon DOUBLE PRECISION;
ALTER TABLE rgcs_entities ADD COLUMN IF NOT EXISTS coords_json JSONB;

-- Index composites haute volumétrie (2,3M+ clients, sync delta par curseur, sous-arbres, BBOX)
CREATE INDEX IF NOT EXISTS idx_rgcs_entities_parent ON rgcs_entities (parent_id);
CREATE INDEX IF NOT EXISTS idx_rgcs_entities_updated_id ON rgcs_entities (updated_at, id);
CREATE INDEX IF NOT EXISTS idx_rgcs_entities_del_updated_id ON rgcs_entities (delegation, updated_at, id);
CREATE INDEX IF NOT EXISTS idx_rgcs_entities_photo ON rgcs_entities (photo_id) WHERE photo_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_rgcs_entities_del_lat_lon ON rgcs_entities (delegation, lat, lon);

CREATE TABLE IF NOT EXISTS rgcs_serial_index (
  serial TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL,
  delegation TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_rgcs_serial_entity ON rgcs_serial_index (entity_id);
CREATE INDEX IF NOT EXISTS idx_rgcs_serial_deleg ON rgcs_serial_index (delegation);

CREATE TABLE IF NOT EXISTS rgcs_entity_photos (
  photo_id TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  delegation TEXT NOT NULL,
  PRIMARY KEY (photo_id, entity_id)
);
CREATE INDEX IF NOT EXISTS idx_rgcs_entity_photos_entity ON rgcs_entity_photos (entity_id);

CREATE TABLE IF NOT EXISTS rgcs_revoked_jtis (
  jti TEXT PRIMARY KEY,
  expires_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rgcs_revoked_jtis_exp ON rgcs_revoked_jtis (expires_at);

CREATE TABLE IF NOT EXISTS rgcs_anomalies (
  id TEXT PRIMARY KEY,
  delegation TEXT,
  entity_id TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  payload_json JSONB NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rgcs_anomalies_del ON rgcs_anomalies (delegation);
CREATE INDEX IF NOT EXISTS idx_rgcs_anomalies_ent ON rgcs_anomalies (entity_id);

CREATE TABLE IF NOT EXISTS rgcs_reserves (
  id TEXT PRIMARY KEY,
  delegation TEXT,
  poste_id TEXT,
  statut TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  payload_json JSONB NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rgcs_reserves_del ON rgcs_reserves (delegation);
CREATE INDEX IF NOT EXISTS idx_rgcs_reserves_poste ON rgcs_reserves (poste_id);

CREATE TABLE IF NOT EXISTS rgcs_risks (
  id TEXT PRIMARY KEY,
  delegation TEXT,
  statut TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  payload_json JSONB NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rgcs_risks_del ON rgcs_risks (delegation);

CREATE TABLE IF NOT EXISTS rgcs_hse_logs (
  id TEXT PRIMARY KEY,
  delegation TEXT,
  log_date TEXT,
  username TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  payload_json JSONB NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rgcs_hse_del_date ON rgcs_hse_logs (delegation, log_date);

CREATE TABLE IF NOT EXISTS rgcs_workforce_assignments (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  poste_id TEXT,
  delegation TEXT NOT NULL,
  sd TEXT,
  assigned_to TEXT NOT NULL DEFAULT '',
  equipe_code TEXT,
  priority TEXT NOT NULL DEFAULT 'NORMALE',
  status TEXT NOT NULL DEFAULT 'A_ASSIGNER',
  due_date DATE,
  notes TEXT,
  geom geometry(Point, 4326),
  payload_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by TEXT NOT NULL
);
ALTER TABLE rgcs_workforce_assignments ADD COLUMN IF NOT EXISTS payload_json JSONB;
CREATE INDEX IF NOT EXISTS idx_rgcs_wf_del_status ON rgcs_workforce_assignments (delegation, status);
CREATE INDEX IF NOT EXISTS idx_rgcs_wf_assigned ON rgcs_workforce_assignments (assigned_to);

CREATE TABLE IF NOT EXISTS rgcs_crm_h2mc (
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
  imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  imported_by TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rgcs_crm_del_serial ON rgcs_crm_h2mc (delegation, numero_compteur);
CREATE INDEX IF NOT EXISTS idx_rgcs_crm_police ON rgcs_crm_h2mc (police_abonnement);

-- Vue dédiée au serveur de tuiles vectorielles Martin (MVT)
CREATE OR REPLACE VIEW v_rgcs_tiles AS
SELECT object_id, id, type, label, delegation, sd, attachment_status, geom
FROM rgcs_entities;
