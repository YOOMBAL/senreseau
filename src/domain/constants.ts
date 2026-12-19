import type {
  AnomalyCircuitId,
  AuthRole,
  DelegationCode,
  GeometryKind,
  ObjectTypeKey,
  PhaseType,
  QualityConfig,
  ResourceStats,
  RoleId,
} from './types';

/* ============================================================================
 * RÉFÉRENTIELS OFFICIELS — PROJET RGCS LOT 2 (ZÉRO DONNÉE FINANCIÈRE)
 * Sources : Projet_RGCS_Offre_Lot2.pdf (§2.2, §5, §6, §7, §8, §10.6, Annexes C–F)
 * ========================================================================== */

export const ROLES: {
  id: RoleId;
  label: string;
  badge: string;
  allowedAuthRoles: AuthRole[];
}[] = [
  { id: 'poste', label: 'Équipe Poste', badge: '18 éq.', allowedAuthRoles: ['AGENT_POSTE', 'SUPERVISEUR_N1', 'ADMIN_SIG'] },
  { id: 'depart', label: 'Équipe Départ', badge: '120→138', allowedAuthRoles: ['AGENT_DEPART', 'SUPERVISEUR_N1', 'ADMIN_SIG'] },
  { id: 'qualite', label: 'Qualité N1 / N2-N3', badge: '10 sup.', allowedAuthRoles: ['SUPERVISEUR_N1', 'CONTROLEUR_SENELEC', 'ADMIN_SIG'] },
  { id: 'arcgis_copil', label: 'ArcGIS / COPIL', badge: 'SIG / Lot 1', allowedAuthRoles: ['SUPERVISEUR_N1', 'CONTROLEUR_SENELEC', 'LECTEUR_COPIL', 'ADMIN_SIG'] },
];

export const AUTH_ROLE_LABELS: Record<AuthRole, string> = {
  AGENT_POSTE: 'Agent Équipe Poste (PROQUELEC)',
  AGENT_DEPART: 'Agent Équipe Départ (PROQUELEC)',
  SUPERVISEUR_N1: 'Superviseur Qualité N1 (PROQUELEC)',
  CONTROLEUR_SENELEC: 'Contrôleur N2/N3 (Senelec)',
  LECTEUR_COPIL: 'Lecteur COPIL / Direction (Lecture seule)',
  ADMIN_SIG: 'Administrateur SIG / DSI',
};

export interface DelegationDef {
  code: DelegationCode;
  nom: string;
  villes: string;
  sds: string[];
  ciblePostes: number;
  cibleDeparts: number;
  eqPoste: number;
  eqDepartM5M9: number;
  eqDepartM10M12: number;
  agentsTerrain: number;
  superviseurs: number;
  vehiculesPoste: number;
  vehiculesDepart: number;
  center: [number, number];
  zoom: number;
  hivernagePriorite?: boolean;
  zonesInsulaires?: boolean;
}

// Tableau officiel §7.2 (pp. 14–15) — Somme = 9 789 postes / 34 000 départs / 18 + 120 éq. / 276 agents / 10 sup.
export const DELEGATIONS: DelegationDef[] = [
  {
    code: 'Dakar',
    nom: 'Délégation Régionale de Dakar',
    villes: 'Dakar, Pikine, Guédiawaye, Rufisque',
    sds: ['SD Dakar Centre', 'SD Dakar Nord', 'SD Dakar Ouest', 'SD Pikine', 'SD Guédiawaye', 'SD Rufisque'],
    ciblePostes: 2210,
    cibleDeparts: 12500,
    eqPoste: 4,
    eqDepartM5M9: 46,
    eqDepartM10M12: 50,
    agentsTerrain: 100,
    superviseurs: 4,
    vehiculesPoste: 4,
    vehiculesDepart: 23,
    center: [14.725, -17.435],
    zoom: 12,
    zonesInsulaires: true,
  },
  {
    code: 'DRCO',
    nom: 'Délégation Centre-Ouest (Thiès / Mbour)',
    villes: 'Thiès, Mbour, Diourbel, Tivaouane',
    sds: ['SD Thiès', 'SD Mbour', 'SD Diourbel', 'SD Tivaouane'],
    ciblePostes: 2830,
    cibleDeparts: 8343,
    eqPoste: 5,
    eqDepartM5M9: 30,
    eqDepartM10M12: 35,
    agentsTerrain: 70,
    superviseurs: 2,
    vehiculesPoste: 5,
    vehiculesDepart: 15,
    center: [14.791, -16.934],
    zoom: 15,
  },
  {
    code: 'DRCE',
    nom: 'Délégation Centre-Est (Kaolack / Fatick)',
    villes: 'Kaolack, Fatick, Kaffrine, Tambacounda',
    sds: ['SD Kaolack', 'SD Fatick', 'SD Kaffrine', 'SD Tambacounda'],
    ciblePostes: 2402,
    cibleDeparts: 7783,
    eqPoste: 5,
    eqDepartM5M9: 26,
    eqDepartM10M12: 31,
    agentsTerrain: 62,
    superviseurs: 2,
    vehiculesPoste: 5,
    vehiculesDepart: 13,
    center: [14.1525, -16.0695],
    zoom: 15,
    zonesInsulaires: true,
  },
  {
    code: 'DRN',
    nom: 'Délégation Nord (Saint-Louis / Louga)',
    villes: 'Saint-Louis, Louga, Matam, Richard-Toll',
    sds: ['SD Saint-Louis', 'SD Louga', 'SD Matam', 'SD Richard-Toll'],
    ciblePostes: 1407,
    cibleDeparts: 3474,
    eqPoste: 2,
    eqDepartM5M9: 12,
    eqDepartM10M12: 14,
    agentsTerrain: 28,
    superviseurs: 1,
    vehiculesPoste: 2,
    vehiculesDepart: 6,
    center: [16.0175, -16.4865],
    zoom: 15,
  },
  {
    code: 'DRS',
    nom: 'Délégation Sud (Ziguinchor / Kolda)',
    villes: 'Ziguinchor, Kolda, Sédhiou, Bignona',
    sds: ['SD Ziguinchor', 'SD Kolda', 'SD Sédhiou', 'SD Bignona'],
    ciblePostes: 940,
    cibleDeparts: 1900,
    eqPoste: 2,
    eqDepartM5M9: 6,
    eqDepartM10M12: 8,
    agentsTerrain: 16,
    superviseurs: 1,
    vehiculesPoste: 2,
    vehiculesDepart: 3,
    center: [12.565, -16.271],
    zoom: 15,
    hivernagePriorite: true,
    zonesInsulaires: true,
  },
];

export const ALL_SDS: { sd: string; delegation: DelegationCode }[] = DELEGATIONS.flatMap((d) =>
  d.sds.map((sd) => ({ sd, delegation: d.code }))
);

export const OFFICIAL_TOTALS = {
  postes: 9789,
  departs: 34000,
  clientsEstimes: 2300000,
  tablettes: 148, // §5 p. 10
  effectifMobilise: 291, // 276 terrain + 10 sup + 3 encadrants + 1 HSE + 1 logisticien
  effectifForme: 286,
  joursOuvresMois: 26,
  cadencePosteEqJour: 6,
  cadenceDepartEqJour: 2,
  a01CibleMensuellePct: 13,
  slaReserveJoursOuvres: 10,
  n3PilotePct: 10,
  n3CroisierePct: 5,
  dureeMois: 13,
};

export interface MonthlyPlanRow {
  mois: string;
  index: number;
  phase: string;
  ciblePostes: number;
  cibleDeparts: number;
  eqPoste: number;
  eqDep: number;
  cibleA01CumulPct: number;
  contrainte?: string;
}

// Planning officiel M1–M13 (§4 p. 9, §7.1 p. 14, §8 pp. 19–21)
// Somme postes = 489 + 2808*3 + 876 = 9 789
// Somme départs = 1700 + 6240*4 + 7176 + 164 = 34 000
export const COPIL_MONTHLY_PLAN: MonthlyPlanRow[] = [
  { mois: 'M1', index: 1, phase: 'Préparation', ciblePostes: 0, cibleDeparts: 0, eqPoste: 0, eqDep: 0, cibleA01CumulPct: 0, contrainte: 'Rapport démarrage / SD' },
  { mois: 'M2', index: 2, phase: 'Recrutement', ciblePostes: 0, cibleDeparts: 0, eqPoste: 0, eqDep: 0, cibleA01CumulPct: 0, contrainte: 'Approvisionnement tablettes' },
  { mois: 'M3', index: 3, phase: 'Formation', ciblePostes: 0, cibleDeparts: 0, eqPoste: 0, eqDep: 0, cibleA01CumulPct: 0, contrainte: '286 agents à former' },
  { mois: 'M4', index: 4, phase: 'Habilitation', ciblePostes: 0, cibleDeparts: 0, eqPoste: 0, eqDep: 0, cibleA01CumulPct: 0, contrainte: 'Test pratique Senelec' },
  { mois: 'M5', index: 5, phase: 'Pilote 5 %', ciblePostes: 489, cibleDeparts: 1700, eqPoste: 18, eqDep: 120, cibleA01CumulPct: 5, contrainte: 'N3 = 10 % · Rapport pilote' },
  { mois: 'M6', index: 6, phase: 'Croisière', ciblePostes: 2808, cibleDeparts: 6240, eqPoste: 18, eqDep: 120, cibleA01CumulPct: 18, contrainte: 'Ouverture Lot 1 (ANSD)' },
  { mois: 'M7', index: 7, phase: 'Croisière', ciblePostes: 2808, cibleDeparts: 6240, eqPoste: 18, eqDep: 120, cibleA01CumulPct: 31, contrainte: 'Priorité Sud (hivernage)' },
  { mois: 'M8', index: 8, phase: 'Croisière', ciblePostes: 2808, cibleDeparts: 6240, eqPoste: 18, eqDep: 120, cibleA01CumulPct: 44, contrainte: 'Hivernage' },
  { mois: 'M9', index: 9, phase: 'Fin postes', ciblePostes: 876, cibleDeparts: 6240, eqPoste: 18, eqDep: 120, cibleA01CumulPct: 57, contrainte: 'Zones insulaires (vedette)' },
  { mois: 'M10', index: 10, phase: 'Renfort 138', ciblePostes: 0, cibleDeparts: 7176, eqPoste: 0, eqDep: 138, cibleA01CumulPct: 70, contrainte: 'Bascule 18 éq. postes' },
  { mois: 'M11', index: 11, phase: 'Fin départs', ciblePostes: 0, cibleDeparts: 164, eqPoste: 0, eqDep: 138, cibleA01CumulPct: 83, contrainte: 'Solde 164 + reprises' },
  { mois: 'M12', index: 12, phase: 'Reprises N2/N3', ciblePostes: 0, cibleDeparts: 0, eqPoste: 0, eqDep: 138, cibleA01CumulPct: 96, contrainte: 'Levée réserves 10 j' },
  { mois: 'M13', index: 13, phase: 'Clôture', ciblePostes: 0, cibleDeparts: 0, eqPoste: 0, eqDep: 0, cibleA01CumulPct: 100, contrainte: 'Rapport clôture / purge' },
];

export const MAP_PRESETS = [
  { id: 'senegal', label: 'Tout le Sénégal', center: [14.48, -14.85] as [number, number], zoom: 7 },
  { id: 'dakar_medina', label: 'Dakar — Médina / Gueule Tapée', center: [14.6845, -17.4505] as [number, number], zoom: 16 },
  { id: 'dakar_yoff', label: 'Dakar — Yoff (Poste à qualifier)', center: [14.7495, -17.486] as [number, number], zoom: 16 },
  { id: 'guediawaye', label: 'Guédiawaye — Wakhinane', center: [14.7735, -17.391] as [number, number], zoom: 16 },
  { id: 'thies', label: 'Thiès (DRCO) — Randoulène', center: [14.791, -16.933] as [number, number], zoom: 16 },
  { id: 'kaolack', label: 'Kaolack (DRCE) — Kasnack', center: [14.1525, -16.0695] as [number, number], zoom: 16 },
  { id: 'saintlouis', label: 'Saint-Louis (DRN) — Sor', center: [16.0175, -16.4865] as [number, number], zoom: 16 },
  { id: 'ziguinchor', label: 'Ziguinchor (DRS) — Boucotte', center: [12.565, -16.271] as [number, number], zoom: 16 },
];

export interface ObjectTypeDef {
  key: ObjectTypeKey;
  label: string;
  short: string;
  layer: string;
  layerId: number;
  geom: GeometryKind;
  parentTypes: ObjectTypeKey[];
  prefix: string;
  tag: string;
  color: string;
  glyph: string;
  photoRequired: boolean;
}

export const OBJECT_TYPES: ObjectTypeDef[] = [
  { key: 'POSTE_HTA_BT', label: 'Poste HTA/BT', short: 'Poste', layer: 'Postes_HTA_BT', layerId: 0, geom: 'Point', parentTypes: [], prefix: 'PST', tag: 'POSTE', color: '#0f172a', glyph: 'P', photoRequired: true },
  { key: 'TRANSFORMATEUR', label: 'Transformateur', short: 'Transfo', layer: 'Transformateurs', layerId: 1, geom: 'Point', parentTypes: ['POSTE_HTA_BT'], prefix: 'TRF', tag: 'TRANSFO', color: '#4338ca', glyph: 'T', photoRequired: true },
  { key: 'TABLEAU_BT', label: 'Tableau BT', short: 'Tableau BT', layer: 'Tableaux_BT', layerId: 2, geom: 'Point', parentTypes: ['TRANSFORMATEUR', 'POSTE_HTA_BT'], prefix: 'TBT', tag: 'TABLEAU', color: '#0369a1', glyph: 'B', photoRequired: true },
  { key: 'DEPART_BT', label: 'Départ BT', short: 'Départ', layer: 'Departs_BT', layerId: 3, geom: 'LineString', parentTypes: ['TABLEAU_BT', 'POSTE_HTA_BT'], prefix: 'DEP', tag: 'DEPART', color: '#1d4ed8', glyph: 'D', photoRequired: true },
  { key: 'TRONCON_BT', label: 'Tronçon BT', short: 'Tronçon', layer: 'Troncons_BT', layerId: 4, geom: 'LineString', parentTypes: ['DEPART_BT', 'TRONCON_BT'], prefix: 'TRC', tag: 'TRONCON', color: '#2563eb', glyph: 'L', photoRequired: false },
  { key: 'SUPPORT_NICHE', label: 'Support / Niche / Regard', short: 'Support', layer: 'Supports_Niches', layerId: 5, geom: 'Point', parentTypes: ['TRONCON_BT', 'DEPART_BT'], prefix: 'SUP', tag: 'SUPPORT', color: '#334155', glyph: 'S', photoRequired: true },
  { key: 'COFFRET', label: 'Coffret', short: 'Coffret', layer: 'Coffrets', layerId: 6, geom: 'Point', parentTypes: ['SUPPORT_NICHE', 'TRONCON_BT', 'DEPART_BT'], prefix: 'COF', tag: 'COFFRET', color: '#b45309', glyph: 'C', photoRequired: true },
  { key: 'BRANCHEMENT', label: 'Branchement', short: 'Branchement', layer: 'Branchements', layerId: 7, geom: 'LineString', parentTypes: ['COFFRET', 'SUPPORT_NICHE', 'TRONCON_BT'], prefix: 'BRC', tag: 'BRANCH', color: '#0f766e', glyph: 'R', photoRequired: false },
  { key: 'PDL', label: 'PDL', short: 'PDL', layer: 'PDL', layerId: 8, geom: 'Point', parentTypes: ['BRANCHEMENT', 'COFFRET', 'SUPPORT_NICHE'], prefix: 'PDL', tag: 'PDL', color: '#6d28d9', glyph: 'L', photoRequired: false },
  { key: 'COMPTEUR', label: 'Compteur (BT / HTA)', short: 'Compteur', layer: 'Compteurs', layerId: 9, geom: 'Point', parentTypes: ['PDL', 'BRANCHEMENT', 'COFFRET', 'SUPPORT_NICHE'], prefix: 'CPT', tag: 'COMPTEUR', color: '#059669', glyph: 'M', photoRequired: true },
  { key: 'ECLAIRAGE_PUBLIC', label: 'Éclairage public & EP', short: 'Éclairage', layer: 'Eclairage_Public', layerId: 10, geom: 'Point', parentTypes: ['SUPPORT_NICHE', 'COFFRET', 'DEPART_BT'], prefix: 'EPB', tag: 'ECLAIRAGE', color: '#ca8a04', glyph: 'E', photoRequired: true },
  { key: 'SOURCE_ISOLEE', label: 'Source isolée', short: 'Source', layer: 'Sources_Isolees', layerId: 11, geom: 'Point', parentTypes: ['POSTE_HTA_BT', 'DEPART_BT', 'SUPPORT_NICHE'], prefix: 'SRC', tag: 'SOURCE', color: '#be185d', glyph: 'I', photoRequired: true },
];

export const OBJECT_TYPE_MAP: Record<ObjectTypeKey, ObjectTypeDef> = Object.fromEntries(
  OBJECT_TYPES.map((t) => [t.key, t])
) as Record<ObjectTypeKey, ObjectTypeDef>;

export const DEPART_COLORS = ['#2563eb', '#d97706', '#059669', '#7c3aed', '#0891b2', '#db2777', '#65a30d', '#ea580c'];

// §2.2 p. 6–7 : ajout explicite "En loge"
export const POSTE_TYPES = ['Aérien H61', 'Sur socle', 'En loge', 'Cabine maçonnée', 'Préfabriqué'];
export const TRANSFO_PUISSANCES = [50, 100, 160, 250, 400, 630];
export const TENSIONS_PRIMAIRES = ['30 kV', '6,6 kV', '15 kV'];
export const TABLEAU_TYPES = ['TUR', 'TIPI', 'T4800', 'Autre'];
export const MODES_POSE: ('aérien' | 'souterrain')[] = ['aérien', 'souterrain'];
export const SOURCES_GEOMETRIE: ('relevé' | 'plan as-built' | 'détection' | 'estimé')[] = [
  'relevé',
  'plan as-built',
  'détection',
  'estimé',
];
export const CABLE_SECTIONS = {
  aérien: ['3x70+54.6+16', '3x50+54.6+16', '3x35+54.6'],
  souterrain: ['4x240', '4x150', '4x95', '4x50'],
  branchement: ['4x16', '2x16'],
};
// Annexe D.2 p. 34 : ajout Regard, Boîte de jonction, Point entrée/sortie câble
export const SUPPORT_TYPES = [
  'Poteau Béton Armé BA',
  'Bois traité',
  'Métallique',
  'Console façade',
  'Niche maçonnée',
  'Regard BT',
  'Boîte de jonction',
  'Point entrée/sortie câble',
];
export const ETATS_CONSTATES = ['Bon', 'Moyen', 'Dégradé', 'Critique', 'Inaccessible'];
export const MISE_A_LA_TERRE = ['Oui', 'Non', 'À vérifier'];
export const PHASES: PhaseType[] = ['L1', 'L2', 'L3', 'Triphasé'];
export const PHASE_COLORS: Record<PhaseType, string> = {
  L1: '#dc2626',
  L2: '#d97706',
  L3: '#2563eb',
  Triphasé: '#7c3aed',
};
export const COFFRET_TYPES = ['Distribution', 'Branchement', 'Fausse coupure', 'Répartiteur'];
export const PDL_USAGES = ['Domestique', 'Professionnel', 'Commercial', 'Administration', 'Artisanal', 'Industriel'];
export const EP_CATEGORIES = ['Point lumineux', 'Armoire EP', 'Compteur EP', 'Équipement espace public'];
export const EP_TECHNOLOGIES = ['LED', 'Sodium haute pression', 'Solaire autonome', 'Halogène / Mixte'];
export const SOURCE_ISOLEE_TYPES = ['Centrale photovoltaïque', 'Groupe générateur', 'Hybride PV + groupe', 'Micro-réseau batteries'];
export const COMPTEUR_TYPES = ['Woyofal (Prépaiement)', 'Classique (Postpaiement)', 'Communicant / Smart'];

// Annexe F.3 p. 38 : BT = 230 V / 400 V ; §7.4 p. 18 : interdiction de manipuler les ouvrages (appel point focal réseau)
export const IDENTIFICATION_METHODS = [
  'Identificateur de câble non intrusif (BT 230/400 V — MADE LCI-400)',
  'Manœuvre / coupure par point focal réseau Senelec',
  'Détecteur de câbles / appui Essais et Mesures',
  'Suivi visuel & plan as-built validé',
];

export const DEPART_STATUTS = [
  'À qualifier',
  'Prêt pour relevé terrain',
  'En cours relevé',
  'Relevé terminé',
  'Validé N1',
];

export const HSE_ESCALATION_CHAIN = [
  { level: 1, label: 'Constat incident terrain', role: 'Agent / Monteur (mode constat strict)' },
  { level: 2, label: 'Chef d’équipe', role: 'Sécurisation périmètre & arrêt travaux' },
  { level: 3, label: 'Superviseur PROQUELEC', role: 'Enregistrement & confirmation' },
  { level: 4, label: 'Responsable HSE PROQUELEC', role: 'Analyse & suivi urgence 48h' },
  { level: 5, label: 'Point focal réseau Senelec', role: 'Seul habilité à manœuvrer / consigner' },
];

export const ANOMALY_CIRCUITS: Record<
  AnomalyCircuitId,
  {
    id: AnomalyCircuitId;
    label: string;
    delai: string;
    heures: number;
    color: string;
    bgClass: string;
    badgeClass: string;
    motifs: string[];
  }
> = {
  SECURITE: {
    id: 'SECURITE',
    label: 'Sécurité',
    delai: 'Urgence 48h',
    heures: 48,
    color: '#dc2626',
    bgClass: 'bg-red-50 border-red-300 text-red-900',
    badgeClass: 'bg-red-600 text-white',
    motifs: ['Câble nu', 'Poteau endommagé', 'Coffret ouvert / dangereux', 'Conducteur tombé au sol', 'Risque électrique immédiat'],
  },
  COMMERCIAL: {
    id: 'COMMERCIAL',
    label: 'Commercial',
    delai: '15 jours',
    heures: 15 * 24,
    color: '#d97706',
    bgClass: 'bg-amber-50 border-amber-300 text-amber-900',
    badgeClass: 'bg-amber-600 text-white',
    motifs: ['Fraude', 'Branchement clandestin', 'Compteur sans scellé', 'Compteur absent', 'Compteur inaccessible'],
  },
  RESEAU: {
    id: 'RESEAU',
    label: 'Réseau',
    delai: '15 jours',
    heures: 15 * 24,
    color: '#1d4ed8',
    bgClass: 'bg-blue-50 border-blue-300 text-blue-900',
    badgeClass: 'bg-blue-700 text-white',
    motifs: ['Surcharge', 'Déséquilibre de phase critique', 'Équipement vétuste', "Défaut d'étiquetage", 'Chute de tension (> 700 m)'],
  },
};

export const PROQUELEC_SUPERVISEURS = [
  'SUP-01 · Mamadou Diop (Dakar)',
  'SUP-02 · Awa Ndiaye (Dakar)',
  'SUP-03 · Ibrahima Fall (Dakar)',
  'SUP-04 · Fatou Sarr (Dakar)',
  'SUP-05 · Cheikh Tidiane Ba (DRCO)',
  'SUP-06 · Khady Mbaye (DRCO)',
  'SUP-07 · Ousmane Seck (DRCE)',
  'SUP-08 · Mariama Diallo (DRCE)',
  'SUP-09 · Abdoulaye Faye (DRN)',
  'SUP-10 · Ndeye Aminata Sy (DRS)',
];

// §7.4 p. 18 & Annexe E.4 p. 36 (inclut lunettes, badge, lettre d'introduction, interdiction de manœuvre)
export const HSE_EPI_ITEMS = [
  { id: 'casque', label: 'Casque isolant avec visière anti-arc électrique (EN 397 / EN 50365)' },
  { id: 'lunettes', label: 'Lunettes de protection conformes portées (Annexe E.4)' },
  { id: 'gants', label: 'Gants isolants BT classe 00/0 + sur-gants cuir vérifiés' },
  { id: 'chaussures', label: 'Chaussures de sécurité isolantes et tenue coton ignifugée' },
  { id: 'gilet', label: 'Gilet haute visibilité et balisage périmètre' },
  { id: 'badge', label: 'Badge RGCS visible, lettre d’introduction Senelec & attestation d’assurance' },
  { id: 'non_manipulation', label: 'Interdiction formelle de manipuler les ouvrages (appel point focal réseau Senelec)' },
  { id: 'constat', label: 'Mode constat strict sur anomalies/fraudes & zéro collecte de n° de téléphone client' },
];

export const DEFAULT_QUALITY_CONFIG: QualityConfig = {
  version: '1.0-lot2',
  source: 'Annexe D.4 (modifiable selon livrable atelier Toubab Dialaw)',
  maxGnssM: 5.0,
  maxRemoteDistanceM: 150,
  enforceRemoteDistance: true,
  maxDepartLengthM: 700,
  maxPhaseImbalancePct: 35,
  allowAttachmentToConfirm: false,
  requireDailyReviewForN1: false,
  rules: [
    { code: 'Q01', title: 'Rattachement Compteur → Poste source (100 %)', blocking: true, enabled: true, thresholdPct: 100 },
    { code: 'Q02', title: 'Unicité numéros de compteur (0 doublon)', blocking: true, enabled: true, workshopPending: true, thresholdPct: 100 },
    { code: 'Q03', title: 'Complétude numéros de série (Compteurs / Transfos)', blocking: true, enabled: true, workshopPending: true, thresholdPct: 100 },
    { code: 'Q04', title: 'Géométrie WGS84, précision GNSS ≤ 5 m & saisie sur site', blocking: true, enabled: true, workshopPending: true, thresholdPct: 100 },
    { code: 'Q05', title: 'Présence, validité & nommage photos terrain Senelec', blocking: true, enabled: true, workshopPending: true, thresholdPct: 100 },
    { code: 'Q06', title: 'Identification départs actifs & étiquettes posées', blocking: true, enabled: true, workshopPending: true, thresholdPct: 100 },
    { code: 'Q07', title: 'Chaîne topologique 100 %, état constaté & zéro téléphone', blocking: true, enabled: true, thresholdPct: 100 },
    { code: 'Q08', title: 'Alertes ingénierie BT (> 700 m / déséquilibre phases)', blocking: false, enabled: true, workshopPending: true, thresholdPct: 90 },
  ],
};

export const ACTIVITY_KPIS_META = [
  { code: 'A01', label: 'Avancement mensuel postes réceptionnés', cible: '13 % / mois', confirmed: true },
  { code: 'A02', label: 'Taux d’ouverture des zones au Lot 1 (ANSD)', cible: 'À confirmer (atelier)', confirmed: false },
  { code: 'A03', label: 'Productivité terrain (objets / agent / jour)', cible: 'Fixé post-pilote M5', confirmed: true },
  { code: 'A04', label: 'Taux de revue quotidienne N1 réalisée', cible: '100 % / jour (à confirmer)', confirmed: false },
  { code: 'A05', label: 'Taux d’acceptation directe au premier passage N2/N3', cible: 'À confirmer (atelier)', confirmed: false },
  { code: 'A06', label: 'Respect du délai de levée des réserves (≤ 10 j ouvrés)', cible: '100 % (à confirmer)', confirmed: false },
  { code: 'A07', label: 'Délai de transmission des anomalies sécurité (≤ 48 h)', cible: '100 % (à confirmer)', confirmed: false },
];

export const DEFAULT_RESOURCE_STATS: ResourceStats = {
  tablettesCible: 148,
  tablettesDeployees: 142,
  tablettesSav: 4,
  effectifMobilise: 291,
  effectifForme: 286,
  habilitationsValidees: 268,
  vehiculesPoste: 18,
  vehiculesDepart: 60,
  vehiculesSupervision: 12,
  clientsEstimes: 2300000,
};

export const SENEGAL_OUTLINE: [number, number][] = [
  [16.06, -16.51], [16.46, -16.09], [16.69, -14.96], [16.17, -13.91],
  [15.63, -13.25], [14.91, -12.46], [14.11, -12.22], [13.02, -11.46],
  [12.41, -11.38], [12.31, -12.22], [12.68, -13.71], [12.68, -15.55],
  [12.35, -16.71], [13.15, -16.78], [13.6, -16.52], [14.08, -16.74],
  [14.44, -17.02], [14.74, -17.52], [15.16, -16.92], [16.06, -16.51],
];

export const CDP_CHARTER_TEXT = `CHARTE DE CONFIDENTIALITÉ & PROTECTION DES DONNÉES (CDP SÉNÉGAL — §6.4)
1. Mon compte est strictement nominatif et personnel ; il sera révoqué en fin de mission.
2. Aucune copie, capture ou conservation des données réseau et photos Senelec hors de la plateforme autorisée.
3. Interdiction absolue de collecter le numéro de téléphone des clients dans tout champ texte ou observation.
4. Interdiction formelle de manipuler les ouvrages électriques (mode constat strict ; appel du point focal réseau Senelec).
5. Toute saisie est réalisée exclusivement sur site avec géolocalisation active et soumise à journal d'audit immuable.`;
