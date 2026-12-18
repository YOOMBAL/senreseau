export type RoleId = 'poste' | 'depart' | 'qualite' | 'arcgis_copil';

export type AuthRole =
  | 'AGENT_POSTE'
  | 'AGENT_DEPART'
  | 'SUPERVISEUR_N1'
  | 'CONTROLEUR_SENELEC'
  | 'LECTEUR_COPIL'
  | 'ADMIN_SIG';

export type DelegationCode = 'Dakar' | 'DRCO' | 'DRCE' | 'DRN' | 'DRS';

export type ObjectTypeKey =
  | 'POSTE_HTA_BT'
  | 'TRANSFORMATEUR'
  | 'TABLEAU_BT'
  | 'DEPART_BT'
  | 'TRONCON_BT'
  | 'SUPPORT_NICHE'
  | 'COFFRET'
  | 'BRANCHEMENT'
  | 'PDL'
  | 'COMPTEUR'
  | 'ECLAIRAGE_PUBLIC'
  | 'SOURCE_ISOLEE';

export type GeometryKind = 'Point' | 'LineString';

export type AttachmentStatus = 'CONFIRME' | 'A_CONFIRMER';

export type DailyReviewStatus = 'NON_REVU' | 'VALIDE' | 'A_REPRENDRE';

export type ReceptionStatus =
  | 'EN_COLLECTE'
  | 'VALIDE_N1'
  | 'LIVRE_N2'
  | 'ACCEPTE'
  | 'ACCEPTE_AVEC_RESERVES'
  | 'REJETE';

export type ProjectPhase = 'PILOTE' | 'CROISIERE';

export type PhaseType = 'L1' | 'L2' | 'L3' | 'Triphasé';

export type AnomalyCircuitId = 'SECURITE' | 'COMMERCIAL' | 'RESEAU';

export type CrsCode = 'EPSG:4326' | 'EPSG:32628';

export type EntityAttrs = Record<string, unknown> & {
  agence?: string;
  sd?: string;
  quartier?: string;
  typePoste?: string;
  puissanceKva?: number;
  tensionPrimaire?: string;
  typeTableau?: string;
  nbDeparts?: number;
  numeroSerie?: string;
  niveauTension?: 'BT' | 'HTA';
  typeCompteur?: string;
  phase?: PhaseType;
  methodeIdentification?: string;
  demandePointFocal?: boolean;
  numeroEtiquette?: string;
  statut?: string;
  modePose?: 'aérien' | 'souterrain';
  section?: string;
  sourceGeometrie?: 'relevé' | 'plan as-built' | 'détection' | 'estimé';
  appuiEssaisMesures?: boolean;
  typologie?: string;
  etatConstate?: string;
  etat?: string;
  miseALaTerre?: string;
  typeCoffret?: string;
  usage?: string;
  categorieEp?: string;
  technologie?: string;
  puissanceKw?: number;
  color?: string;
  longueurAjusteeM?: number;
  observation?: string;
  anomalieSignalee?: boolean;
  // Utility Network (terminaux & organes de coupure)
  organeCoupure?: boolean;
  etatOrgane?: 'FERME' | 'OUVERT';
  terminalAmont?: string;
  terminalAval?: string;
};

export interface GnssMetadata {
  precisionM: number;
  hdop?: number | null;
  satellites?: number | null;
  altitudeM?: number | null;
  fixQuality?: number | null;
  source: 'SIMULE' | 'GEOLOCATION' | 'NMEA_INTERNE' | 'NMEA_BLUETOOTH';
  capturedLat?: number | null;
  capturedLon?: number | null;
  offsetFromGpsM?: number | null;
  dualBandL1L5?: boolean;
  timestampIso?: string;
}

export interface TerminalLink {
  toId: string;
  fromTerminal?: string;
  toTerminal?: string;
}

export interface NetworkEntity {
  id: string;
  globalId: string; // UUIDv4 Esri ArcGIS compatible
  objectId?: number;
  code: string;
  type: ObjectTypeKey;
  label: string;
  delegation: DelegationCode;
  sd?: string;
  parentId: string | null;
  attachmentStatus: AttachmentStatus;
  geometryType?: 'Point' | 'LineString' | 'Polygon';
  lat: number;
  lon: number;
  altitudeM?: number | null; // Altitude Z (3D, mètres)
  coords?: [number, number][]; // [lat, lon] internal WGS84 (LineString ou anneau Polygon)
  coordsZ?: (number | null)[]; // Altitudes Z par sommet (3D)
  precisionGps: number;
  gnssMeta?: GnssMetadata;
  photoId: string | null; // Photo principale (rétro-compatible)
  photoIds?: string[]; // Galerie multi-photos par objet
  terminalLinks?: TerminalLink[]; // Connectivité Utility Network explicite
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
  deviceId?: string;
  reviewStatus: DailyReviewStatus;
  reviewedAt?: string | null;
  reviewedBy?: string | null;
  reviewComment?: string;
  photoRejected?: boolean;
  photoRejectReason?: string;
  version: number;
  attrs: EntityAttrs;
}

export interface FieldPhoto {
  id: string;
  fileName: string;
  capturedAt: string;
  capturedBy?: string;
  mimeType: string;
  sizeBytes?: number;
  dataUrl?: string; // Preview / legacy SVG
  blobStored?: boolean; // Stored as binary Blob in normalized IDB
  remoteUrl?: string; // Uploaded on backend/MinIO
  arcgisAttachmentId?: number;
  lat?: number;
  lon?: number;
  altitudeM?: number | null;
  exifInjected?: boolean;
}

export interface AnomalyRecord {
  id: string;
  entityId: string;
  entityCode: string;
  delegation: DelegationCode;
  circuit: AnomalyCircuitId;
  motif: string;
  observation: string;
  photoId: string | null;
  createdAt: string;
  createdBy: string;
  statut: 'Signalée' | 'Transmise' | 'En cours Senelec' | 'Clôturée';
  escalationLevel: 1 | 2 | 3 | 4 | 5;
  pointFocalNotifie?: boolean;
}

export interface ReserveRecord {
  id: string;
  delegation: DelegationCode;
  posteId?: string;
  lot: string;
  niveau: 'N1 (PROQUELEC)' | 'N2 (Senelec)' | 'N3 (DSI SIG)';
  motif: string;
  joursOuvresEcoules: number;
  slaJoursOuvres: number; // 10 jours ouvrés
  statut: 'Ouverte' | 'Levée';
  responsable: string;
  createdAt?: string;
  resolvedAt?: string | null;
}

export interface N1PosteValidation {
  posteId: string;
  delegation: DelegationCode;
  validated: boolean;
  validatedAt: string | null;
  supervisor: string;
  comment: string;
  blockingCount: number;
}

export interface PosteReceptionRecord {
  posteId: string;
  delegation: DelegationCode;
  sd?: string;
  status: ReceptionStatus;
  phase: ProjectPhase;
  selectedForN3: boolean;
  n2CheckedAt?: string | null;
  n2Passed?: boolean | null;
  n2Summary?: string;
  n3CheckedAt?: string | null;
  n3Controller?: string;
  n3Comment?: string;
  nbRejetsN3: number;
  controle100Pct: boolean; // True automatically when nbRejetsN3 >= 2
  deliveredAt?: string | null;
  decidedAt?: string | null;
  ouvertLot1: boolean; // Rolling opening ANSD (only if ACCEPTE or ACCEPTE_AVEC_RESERVES)
  ouvertLot1At?: string | null;
  lot1Divergences: number;
  lot1Note?: string;
}

export interface RiskItem {
  id: string;
  code: string;
  categorie: 'Terrain' | 'Sécurité' | 'Qualité' | 'SIG / SI' | 'Logistique' | 'Interface Lot 1';
  titre: string;
  delegation: DelegationCode | 'National';
  criticite: 'Faible' | 'Moyenne' | 'Élevée' | 'Critique';
  mesure: string;
  statut: 'Ouvert' | 'Surveillé' | 'Maîtrisé';
  updatedAt: string;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  actor: string;
  role: AuthRole;
  action: string;
  targetType: string;
  targetId: string;
  summary: string;
  deviceId?: string;
  hash?: string;
}

export interface SyncQueueItem {
  id: string;
  type: 'CREATE' | 'UPDATE' | 'DELETE' | 'ANOMALIE' | 'N1' | 'RECEPTION' | 'PHOTO' | 'HSE' | 'RISK' | 'WORKFORCE' | 'CRM';
  target: string;
  summary: string;
  timestamp: string;
  payload?: unknown;
  retries?: number;
  status?: 'PENDING' | 'SYNCED' | 'FAILED';
  lastError?: string;
}

export type WorkforceStatus = 'A_ASSIGNER' | 'ASSIGNE' | 'EN_COURS' | 'TERMINE' | 'BLOQUE' | 'ANNULE';

export interface WorkforceAssignment {
  id: string;
  title: string;
  posteId?: string | null;
  delegation: DelegationCode;
  sd?: string;
  assignedTo: string; // username nominatif ou ''
  equipeCode?: string;
  priority: 'BASSE' | 'NORMALE' | 'HAUTE' | 'URGENTE';
  status: WorkforceStatus;
  dueDate?: string;
  notes?: string;
  lat?: number;
  lon?: number;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
}

export interface CrmSubscriberRecord {
  id: string;
  numeroCompteur: string;
  policeAbonnement?: string;
  codePdlCrm?: string;
  delegation?: DelegationCode;
  agence?: string;
  quartier?: string;
  typeCompteurCrm?: string;
  puissanceSouscrite?: string;
  statutCrm?: string;
  importedAt: string;
  importedBy: string;
}

export interface HseLogEntry {
  id: string;
  date: string;
  username: string;
  fullName: string;
  delegation: DelegationCode | 'ALL';
  equipeCode: string;
  badgeRgcs: string;
  monteurNom: string;
  controleurSenelec: string;
  validated: boolean;
  validatedAt: string;
  checkedCount: number;
  deviceId?: string | null;
}

export interface SyncConflict {
  id: string;
  kind?: 'SERIAL' | 'VERSION';
  serial?: string;
  existingEntityId?: string;
  delegation?: string;
  clientVersion?: number;
  serverVersion?: number;
  reason?: string;
}

export interface HseState {
  validated: boolean;
  validatedAt: string | null;
  equipeCode: string;
  monteurNom: string;
  habilitation: string;
  agentNom: string;
  controleurSenelec: string;
  badgeRgcs: string;
  lettreIntroduction: boolean;
  attestationAssurance: boolean;
  checked: Record<string, boolean>;
}

export interface ArcGisLogEntry {
  id: string;
  timestamp: string;
  direction: 'Senelec → App' | 'App → Senelec' | 'Système';
  status: 'Succès' | 'Prêt N1' | 'Erreur' | 'Info';
  detail: string;
}

export interface QualityRuleConfig {
  code: 'Q01' | 'Q02' | 'Q03' | 'Q04' | 'Q05' | 'Q06' | 'Q07' | 'Q08';
  title: string;
  blocking: boolean;
  enabled: boolean;
  workshopPending?: boolean;
  thresholdPct: number;
}

export interface QualityConfig {
  version: string;
  source: string;
  maxGnssM: number;
  maxRemoteDistanceM: number;
  enforceRemoteDistance: boolean;
  maxDepartLengthM: number;
  maxPhaseImbalancePct: number;
  allowAttachmentToConfirm: boolean;
  requireDailyReviewForN1: boolean;
  enforceHseBeforeCapture?: boolean;
  rules: QualityRuleConfig[];
}

export interface QualityError {
  id: string;
  code: QualityRuleConfig['code'];
  entityId: string;
  entityCode: string;
  entityType: ObjectTypeKey;
  label: string;
  message: string;
  severity: 'blocking' | 'warning';
  lat: number;
  lon: number;
}

export interface QualityIndicator {
  code: QualityRuleConfig['code'];
  title: string;
  blocking: boolean;
  enabled: boolean;
  workshopPending?: boolean;
  ok: number;
  total: number;
  rate: number;
  errCount: number;
  status: 'green' | 'orange' | 'red' | 'gray';
}

export interface QualityReport {
  scopeLabel: string;
  delegation: DelegationCode;
  posteId: string;
  totalEntities: number;
  reviewedCount: number;
  unreviewedCount: number;
  toConfirmCount: number;
  indicators: QualityIndicator[];
  errors: QualityError[];
  blockingErrors: QualityError[];
  warningErrors: QualityError[];
  canValidate: boolean;
}

export interface FKChain {
  ID_POSTE: string | null;
  ID_TRANSFO: string | null;
  ID_TABLEAU_BT: string | null;
  ID_DEPART: string | null;
  ID_TRONCON: string | null;
  ID_SUPPORT: string | null;
  ID_COFFRET: string | null;
  ID_BRANCHEMENT: string | null;
  ID_PDL: string | null;
  NUM_COMPTEUR: string | null;
}

export interface DepartEngineering {
  longueurCalculeeM: number;
  longueurAjusteeM: number;
  longueurTotaleM: number;
  alerteLongueur: boolean;
  nbTroncons: number;
  nbSupports: number;
  nbCompteurs: number;
  phases: Record<PhaseType, number>;
  desequilibrePct: number;
  alerteDesequilibre: boolean;
  courantEstimeA: number;
  deltaUPct: number;
  alerteDeltaU: boolean;
}

export interface UserSession {
  username: string;
  fullName: string;
  role: AuthRole;
  delegation: DelegationCode | 'ALL';
  sd?: string | null;
  equipeCode?: string | null;
  organization?: string | null;
  jobTitle?: string | null;
  wave?: string | null;
  mustChangePassword?: boolean;
  extraPermissions?: string[];
  deniedPermissions?: string[];
  permissions?: string[];
  token?: string | null;
  charterAccepted: boolean;
  charterAcceptedAt?: string | null;
  mode: 'BACKEND' | 'OFFLINE_LOCAL';
  deviceId: string;
}

export interface OfflineTilePack {
  id: string;
  name: string;
  delegation: DelegationCode;
  sd?: string;
  bbox: [number, number, number, number]; // [minLon, minLat, maxLon, maxLat]
  minZoom: number;
  maxZoom: number;
  tileCount: number;
  sizeBytes: number;
  format: 'MBTILES' | 'PMTILES' | 'IDB_CACHE';
  url?: string;
  createdAt: string;
}

export interface WorkspaceState {
  entities: NetworkEntity[];
  photos: Record<string, FieldPhoto>;
  anomalies: AnomalyRecord[];
  reserves: ReserveRecord[];
  syncQueue: SyncQueueItem[];
  deletedIds?: string[]; // File persistée des suppressions en cascade avant synchro
  dirtyIds?: string[]; // IDs d'entités modifiées depuis la dernière synchro (delta sync)
  lastSyncAt: string | null;
  hse: HseState;
  hseLogs?: HseLogEntry[];
  assignments?: WorkforceAssignment[];
  crmRecords?: CrmSubscriberRecord[];
  n1Validations: Record<string, N1PosteValidation>; // Keyed by POSTE ID (and migrated cleanly)
  receptions: Record<string, PosteReceptionRecord>; // Keyed by POSTE ID
  risks: RiskItem[];
  auditLogs: AuditLogEntry[];
  arcgisLogs: ArcGisLogEntry[];
  qualityConfig: QualityConfig;
  projectPhase: ProjectPhase;
  activeLockedPosteId: string | null; // "un poste à la fois"
  enforceOnePosteAtATime: boolean;
  offlinePacks: OfflineTilePack[];
  activePmtilesUrl?: string | null;
  resourceStats: ResourceStats;
}

export interface ResourceStats {
  tablettesCible: number;
  tablettesDeployees: number;
  tablettesSav: number;
  effectifMobilise: number;
  effectifForme: number;
  habilitationsValidees: number;
  vehiculesPoste: number;
  vehiculesDepart: number;
  vehiculesSupervision: number;
  clientsEstimes: number;
}
