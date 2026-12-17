import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  Ban,
  BarChart3,
  Camera,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock,
  Compass,
  Copy,
  Crosshair,
  Database,
  Download,
  Edit3,
  Eye,
  FileJson,
  FileSpreadsheet,
  Flag,
  Gauge,
  GitBranch,
  HardHat,
  Image as ImageIcon,
  Layers,
  Link2,
  List,
  Lock,
  Plus,
  Radio,
  RefreshCw,
  Repeat,
  RotateCcw,
  Satellite,
  ScanBarcode,
  Search,
  Send,
  Server,
  ShieldAlert,
  ShieldCheck,
  Sun,
  Trash2,
  Unlock,
  Upload,
  Wifi,
  WifiOff,
  X,
  XCircle,
  Zap,
} from 'lucide-react';

/* ============================================================================
 * 1. CONSTANTES & RÉFÉRENTIELS MÉTIER SENELEC (ZÉRO DONNÉE FINANCIÈRE)
 * ========================================================================== */

const ROLES = [
  { id: 'poste', label: 'Équipe Poste', badge: '18 éq.', icon: Zap },
  { id: 'depart', label: 'Équipe Départ', badge: '120→138', icon: GitBranch },
  { id: 'qualite', label: 'Superviseur Qualité N1', badge: '10 sup.', icon: ClipboardCheck },
  { id: 'arcgis_copil', label: 'Connecteur ArcGIS / COPIL', badge: 'SIG / N2-N3', icon: Server },
];

const DELEGATIONS = [
  {
    code: 'Dakar',
    nom: 'Délégation Régionale de Dakar',
    villes: 'Dakar, Pikine, Guédiawaye, Rufisque',
    ciblePostes: 3916,
    cibleDeparts: 13600,
    eqPoste: 7,
    eqDepartM5M9: 48,
    eqDepartM10M12: 55,
    superviseurs: 4,
    center: [14.725, -17.435],
    zoom: 12,
    prodPosteJour: 5.8,
    prodDepartJour: 1.9,
  },
  {
    code: 'DRCO',
    nom: 'Délégation Centre-Ouest (Thiès / Mbour)',
    villes: 'Thiès, Mbour, Diourbel, Tivaouane',
    ciblePostes: 1958,
    cibleDeparts: 6800,
    eqPoste: 4,
    eqDepartM5M9: 24,
    eqDepartM10M12: 28,
    superviseurs: 2,
    center: [14.791, -16.934],
    zoom: 15,
    prodPosteJour: 6.2,
    prodDepartJour: 2.1,
  },
  {
    code: 'DRCE',
    nom: 'Délégation Centre-Est (Kaolack / Fatick)',
    villes: 'Kaolack, Fatick, Kaffrine, Tambacounda',
    ciblePostes: 1468,
    cibleDeparts: 5100,
    eqPoste: 3,
    eqDepartM5M9: 18,
    eqDepartM10M12: 21,
    superviseurs: 2,
    center: [14.1525, -16.0695],
    zoom: 15,
    prodPosteJour: 6.4,
    prodDepartJour: 2.2,
  },
  {
    code: 'DRN',
    nom: 'Délégation Nord (Saint-Louis / Louga)',
    villes: 'Saint-Louis, Louga, Matam, Richard-Toll',
    ciblePostes: 1273,
    cibleDeparts: 4420,
    eqPoste: 2,
    eqDepartM5M9: 16,
    eqDepartM10M12: 18,
    superviseurs: 1,
    center: [16.0175, -16.4865],
    zoom: 15,
    prodPosteJour: 6.1,
    prodDepartJour: 2.0,
  },
  {
    code: 'DRS',
    nom: 'Délégation Sud (Ziguinchor / Kolda)',
    villes: 'Ziguinchor, Kolda, Sédhiou, Bignona',
    ciblePostes: 1174,
    cibleDeparts: 4080,
    eqPoste: 2,
    eqDepartM5M9: 14,
    eqDepartM10M12: 16,
    superviseurs: 1,
    center: [12.565, -16.271],
    zoom: 15,
    prodPosteJour: 5.4,
    prodDepartJour: 1.75,
  },
];

const MAP_PRESETS = [
  { id: 'senegal', label: 'Tout le Sénégal', center: [14.48, -14.85], zoom: 7 },
  { id: 'dakar_medina', label: 'Dakar — Médina / Gueule Tapée', center: [14.6845, -17.4505], zoom: 16 },
  { id: 'dakar_yoff', label: 'Dakar — Yoff (Poste à qualifier)', center: [14.7495, -17.486], zoom: 16 },
  { id: 'guediawaye', label: 'Guédiawaye — Wakhinane', center: [14.7735, -17.391], zoom: 16 },
  { id: 'thies', label: 'Thiès (DRCO) — Randoulène', center: [14.791, -16.933], zoom: 16 },
  { id: 'kaolack', label: 'Kaolack (DRCE) — Kasnack ✓ N1', center: [14.1525, -16.0695], zoom: 16 },
  { id: 'saintlouis', label: 'Saint-Louis (DRN) — Sor (prêt N1)', center: [16.0175, -16.4865], zoom: 16 },
  { id: 'ziguinchor', label: 'Ziguinchor (DRS) — Boucotte', center: [12.565, -16.271], zoom: 16 },
];

const OBJECT_TYPES = [
  { key: 'POSTE_HTA_BT', label: 'Poste HTA/BT', short: 'Poste', layer: 'Postes_HTA_BT', geom: 'Point', parentTypes: [], prefix: 'PST', tag: 'POSTE', color: '#0f172a', glyph: 'P' },
  { key: 'TRANSFORMATEUR', label: 'Transformateur', short: 'Transfo', layer: 'Transformateurs', geom: 'Point', parentTypes: ['POSTE_HTA_BT'], prefix: 'TRF', tag: 'TRANSFO', color: '#4338ca', glyph: 'T' },
  { key: 'TABLEAU_BT', label: 'Tableau BT', short: 'Tableau BT', layer: 'Tableaux_BT', geom: 'Point', parentTypes: ['TRANSFORMATEUR', 'POSTE_HTA_BT'], prefix: 'TBT', tag: 'TABLEAU', color: '#0369a1', glyph: 'B' },
  { key: 'DEPART_BT', label: 'Départ BT', short: 'Départ', layer: 'Departs_BT', geom: 'LineString', parentTypes: ['TABLEAU_BT', 'POSTE_HTA_BT'], prefix: 'DEP', tag: 'DEPART', color: '#1d4ed8', glyph: 'D' },
  { key: 'TRONCON_BT', label: 'Tronçon BT', short: 'Tronçon', layer: 'Troncons_BT', geom: 'LineString', parentTypes: ['DEPART_BT', 'TRONCON_BT'], prefix: 'TRC', tag: 'TRONCON', color: '#2563eb', glyph: 'L' },
  { key: 'SUPPORT_NICHE', label: 'Support / Niche', short: 'Support', layer: 'Supports_Niches', geom: 'Point', parentTypes: ['TRONCON_BT', 'DEPART_BT'], prefix: 'SUP', tag: 'SUPPORT', color: '#334155', glyph: 'S' },
  { key: 'COFFRET', label: 'Coffret', short: 'Coffret', layer: 'Coffrets', geom: 'Point', parentTypes: ['SUPPORT_NICHE', 'TRONCON_BT', 'DEPART_BT'], prefix: 'COF', tag: 'COFFRET', color: '#b45309', glyph: 'C' },
  { key: 'BRANCHEMENT', label: 'Branchement', short: 'Branchement', layer: 'Branchements', geom: 'LineString', parentTypes: ['COFFRET', 'SUPPORT_NICHE', 'TRONCON_BT'], prefix: 'BRC', tag: 'BRANCH', color: '#0f766e', glyph: 'R' },
  { key: 'PDL', label: 'PDL', short: 'PDL', layer: 'PDL', geom: 'Point', parentTypes: ['BRANCHEMENT', 'COFFRET', 'SUPPORT_NICHE'], prefix: 'PDL', tag: 'PDL', color: '#6d28d9', glyph: 'L' },
  { key: 'COMPTEUR', label: 'Compteur', short: 'Compteur', layer: 'Compteurs', geom: 'Point', parentTypes: ['PDL', 'BRANCHEMENT', 'COFFRET', 'SUPPORT_NICHE'], prefix: 'CPT', tag: 'COMPTEUR', color: '#059669', glyph: 'M' },
  { key: 'ECLAIRAGE_PUBLIC', label: 'Éclairage public', short: 'Éclairage', layer: 'Eclairage_Public', geom: 'Point', parentTypes: ['SUPPORT_NICHE', 'COFFRET', 'DEPART_BT'], prefix: 'EPB', tag: 'ECLAIRAGE', color: '#ca8a04', glyph: 'E' },
  { key: 'SOURCE_ISOLEE', label: 'Source isolée', short: 'Source', layer: 'Sources_Isolees', geom: 'Point', parentTypes: ['POSTE_HTA_BT', 'DEPART_BT', 'SUPPORT_NICHE'], prefix: 'SRC', tag: 'SOURCE', color: '#be185d', glyph: 'I' },
];

const OBJECT_TYPE_MAP = Object.fromEntries(OBJECT_TYPES.map((t) => [t.key, t]));

const DEPART_COLORS = ['#2563eb', '#d97706', '#059669', '#7c3aed', '#0891b2', '#db2777', '#65a30d', '#ea580c'];

const POSTE_TYPES = ['Aérien H61', 'Cabine maçonnée', 'Sur socle', 'Préfabriqué'];
const TRANSFO_PUISSANCES = [50, 100, 160, 250, 400, 630];
const TABLEAU_TYPES = ['TUR', 'TIPI', 'T4800'];
const MODES_POSE = ['aérien', 'souterrain'];
const SOURCES_GEOMETRIE = ['relevé', 'plan as-built', 'détection', 'estimé'];
const CABLE_SECTIONS = {
  aérien: ['3x70+54.6+16', '3x50+54.6+16', '3x35+54.6'],
  souterrain: ['4x240', '4x150', '4x95', '4x50'],
  branchement: ['4x16', '2x16'],
};
const SUPPORT_TYPES = ['Poteau Béton Armé BA', 'Bois traité', 'Métallique', 'Console façade', 'Niche maçonnée'];
const ETATS_MECANIQUES = ['Bon', 'Moyen', 'Dégradé', 'Critique'];
const MISE_A_LA_TERRE = ['Oui', 'Non', 'À vérifier'];
const PHASES = ['L1', 'L2', 'L3', 'Triphasé'];
const PHASE_COLORS = { L1: '#dc2626', L2: '#d97706', L3: '#2563eb', Triphasé: '#7c3aed' };
const IDENTIFICATION_METHODS = [
  'Identificateur de câble MADE LCI-400 (BT 440 V)',
  'Coupure ciblée',
];
const DEPART_STATUTS = [
  'À qualifier',
  'Prêt pour relevé terrain',
  'En cours relevé',
  'Relevé terminé',
  'Validé N1',
];

const ANOMALY_CIRCUITS = {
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

const PROQUELEC_SUPERVISEURS = [
  'SUP-01 · Mamadou Diop (PROQUELEC)',
  'SUP-02 · Awa Ndiaye (PROQUELEC)',
  'SUP-03 · Ibrahima Fall (PROQUELEC)',
  'SUP-04 · Fatou Sarr (PROQUELEC)',
  'SUP-05 · Cheikh Tidiane Ba (PROQUELEC)',
  'SUP-06 · Khady Mbaye (PROQUELEC)',
  'SUP-07 · Ousmane Seck (PROQUELEC)',
  'SUP-08 · Mariama Diallo (PROQUELEC)',
  'SUP-09 · Abdoulaye Faye (PROQUELEC)',
  'SUP-10 · Ndeye Aminata Sy (PROQUELEC)',
];

const HSE_EPI_ITEMS = [
  { id: 'casque', label: 'Casque isolant avec visière anti-arc électrique (EN 397 / EN 50365)' },
  { id: 'gants', label: 'Gants isolants BT classe 00/0 + sur-gants cuir vérifiés' },
  { id: 'chaussures', label: 'Chaussures de sécurité isolantes et tenue coton ignifugée' },
  { id: 'gilet', label: 'Gilet haute visibilité et balisage zone d’intervention' },
  { id: 'vat', label: 'VAT (Vérificateur d’Absence de Tension) / tapis isolant & MADE LCI-400 vérifiés' },
  { id: 'constat', label: 'Rappel consignes : mode constat strict sur anomalies/fraudes (aucune intervention)' },
];

const ARCGIS_REF_LAYERS = [
  { id: 0, name: 'Postes_HTA_BT (Référentiel Senelec)', count: 9789 },
  { id: 1, name: 'Transformateurs_HTA_BT', count: 10412 },
  { id: 2, name: 'Limites_Delegations_Agences_SD', count: 47 },
  { id: 3, name: 'Ilots_Quartiers_ANSD_Lot1', count: 18640 },
  { id: 4, name: 'Plans_AsBuilt_BT_Souterrain', count: 3120 },
];

// A01 : Trajectoire nationale M5–M12 (somme postes = 9 789, somme départs = 34 000)
const COPIL_MONTHLY_PLAN = [
  { mois: 'M5', phase: 'Pilote 5%', ciblePostes: 489, capPostes: 489, realPostes: 462, cibleDeparts: 1700, realDeparts: 1590, eqDep: 120 },
  { mois: 'M6', phase: 'Croisière', ciblePostes: 2808, capPostes: 2808, realPostes: 2640, cibleDeparts: 3800, realDeparts: 3520, eqDep: 120 },
  { mois: 'M7', phase: 'Croisière', ciblePostes: 2808, capPostes: 2808, realPostes: 0, cibleDeparts: 4300, realDeparts: 0, eqDep: 120 },
  { mois: 'M8', phase: 'Croisière', ciblePostes: 2808, capPostes: 2808, realPostes: 0, cibleDeparts: 4500, realDeparts: 0, eqDep: 120 },
  { mois: 'M9', phase: 'Croisière*', ciblePostes: 876, capPostes: 2808, realPostes: 0, cibleDeparts: 4700, realDeparts: 0, eqDep: 120 },
  { mois: 'M10', phase: 'Renfort 138', ciblePostes: 0, capPostes: 0, realPostes: 0, cibleDeparts: 5200, realDeparts: 0, eqDep: 138 },
  { mois: 'M11', phase: 'Renfort 138', ciblePostes: 0, capPostes: 0, realPostes: 0, cibleDeparts: 5100, realDeparts: 0, eqDep: 138 },
  { mois: 'M12', phase: 'Clôture', ciblePostes: 0, capPostes: 0, realPostes: 0, cibleDeparts: 4700, realDeparts: 0, eqDep: 138 },
];

// Contour simplifié du Sénégal (WGS84 [lat, lon]) pour le fond cartographique hors-ligne
const SENEGAL_OUTLINE = [
  [16.05, -16.51], [16.46, -16.05], [16.65, -14.98], [16.12, -13.85], [15.55, -13.18],
  [14.82, -12.24], [14.18, -12.16], [13.52, -12.02], [12.92, -11.42], [12.39, -11.55],
  [12.33, -12.55], [12.66, -13.68], [12.67, -15.48], [12.35, -16.72], [12.88, -16.79],
  [13.07, -16.72], [13.15, -16.02], [13.38, -15.05], [13.28, -14.22], [13.42, -13.8],
  [13.58, -14.25], [13.78, -14.95], [13.59, -16.52], [14.12, -16.76], [14.48, -17.08],
  [14.66, -17.45], [14.75, -17.53], [14.86, -17.22], [15.32, -16.82], [16.05, -16.51],
];

const TRANSPARENT_TILE =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

const IDB_NAME = 'RGCS_FIELD_COLLECTOR_DB';
const IDB_VERSION = 1;
const IDB_STORE = 'workspace_state';
const LS_FALLBACK_KEY = 'rgcs_field_collector_state_v1';

/* ============================================================================
 * 2. PERSISTANCE 100 % HORS-LIGNE (INDEXEDDB + REPLI LOCALSTORAGE)
 * ========================================================================== */

function openRGCSDatabase() {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      reject(new Error('IndexedDB indisponible'));
      return;
    }
    const req = window.indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = (ev) => {
      const db = ev.target.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Erreur ouverture IndexedDB'));
  });
}

async function loadPersistedState() {
  try {
    const db = await openRGCSDatabase();
    const record = await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get('snapshot');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (record && record.payload) {
      return { data: record.payload, engine: 'IndexedDB' };
    }
    return { data: null, engine: 'IndexedDB' };
  } catch {
    try {
      const raw = window.localStorage.getItem(LS_FALLBACK_KEY);
      return { data: raw ? JSON.parse(raw) : null, engine: 'localStorage (repli)' };
    } catch {
      return { data: null, engine: 'Mémoire locale' };
    }
  }
}

async function savePersistedState(payload) {
  const serialized = JSON.stringify(payload);
  const bytes = new Blob([serialized]).size;
  try {
    const db = await openRGCSDatabase();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.put({ key: 'snapshot', updatedAt: new Date().toISOString(), payload });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return { engine: 'IndexedDB', bytes };
  } catch {
    try {
      window.localStorage.setItem(LS_FALLBACK_KEY, serialized);
      return { engine: 'localStorage (repli)', bytes };
    } catch {
      return { engine: 'Mémoire locale', bytes };
    }
  }
}

/* ============================================================================
 * 3. UTILITAIRES SIG, INGÉNIERIE BT, PHOTOS, EXPORT RFC 7946 & IMPORT
 * ========================================================================== */

function formatDateCompact(iso) {
  const d = iso ? new Date(iso) : new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}${m}${day}`;
}

function formatDateTimeFR(iso) {
  if (!iso) return 'Jamais';
  const d = new Date(iso);
  return d.toLocaleString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatBytes(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} Mo`;
}

function sanitizeToken(val) {
  if (!val) return 'NA';
  const clean = String(val)
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Z0-9-]/g, '');
  return clean || 'NA';
}

function buildSenelecPhotoName({ delegation, idPoste, idDepart, objetTag, idObjet, dateIso }) {
  return `${sanitizeToken(delegation)}_${sanitizeToken(idPoste)}_${sanitizeToken(idDepart)}_${sanitizeToken(objetTag)}_${sanitizeToken(idObjet)}_${formatDateCompact(dateIso)}.jpg`;
}

function createFieldPhotoDataUrl({ fileName, title, subtitle, delegation, lat, lon, accent = '#1d4ed8', dateStr }) {
  const safe = (s) =>
    String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  const coords = Number.isFinite(lat) && Number.isFinite(lon) ? `${lat.toFixed(5)}, ${lon.toFixed(5)} WGS84` : 'GPS N/A';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="300" viewBox="0 0 480 300">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#0f172a"/>
        <stop offset="100%" stop-color="#1e293b"/>
      </linearGradient>
    </defs>
    <rect width="480" height="300" fill="url(#bg)"/>
    <g stroke="#334155" stroke-width="1" opacity="0.6">
      <line x1="0" y1="75" x2="480" y2="75"/><line x1="0" y1="150" x2="480" y2="150"/><line x1="0" y1="225" x2="480" y2="225"/>
      <line x1="120" y1="0" x2="120" y2="300"/><line x1="240" y1="0" x2="240" y2="300"/><line x1="360" y1="0" x2="360" y2="300"/>
    </g>
    <rect x="20" y="20" width="440" height="200" rx="10" fill="none" stroke="${safe(accent)}" stroke-width="2" stroke-dasharray="10 6"/>
    <circle cx="240" cy="112" r="36" fill="${safe(accent)}" opacity="0.22" stroke="${safe(accent)}" stroke-width="2"/>
    <path d="M244 86 L225 116 H239 L236 138 L255 108 H241 Z" fill="#f8fafc"/>
    <rect x="28" y="28" width="128" height="24" rx="4" fill="${safe(accent)}"/>
    <text x="92" y="44" text-anchor="middle" font-family="monospace" font-size="11" font-weight="bold" fill="#ffffff">${safe(delegation || 'SENELEC')}</text>
    <text x="450" y="44" text-anchor="end" font-family="monospace" font-size="11" fill="#cbd5e1">RGCS CAM · ${safe(dateStr || formatDateCompact())}</text>
    <text x="240" y="176" text-anchor="middle" font-family="sans-serif" font-size="18" font-weight="bold" fill="#ffffff">${safe(title)}</text>
    <text x="240" y="198" text-anchor="middle" font-family="sans-serif" font-size="12" fill="#cbd5e1">${safe(subtitle)}</text>
    <rect x="0" y="232" width="480" height="68" fill="#020617" opacity="0.92"/>
    <text x="18" y="256" font-family="monospace" font-size="11" fill="#38bdf8">${safe(coords)}</text>
    <text x="462" y="256" text-anchor="end" font-family="monospace" font-size="11" fill="#34d399">HORODATÉ OK</text>
    <text x="18" y="280" font-family="monospace" font-size="10" fill="#e2e8f0">${safe(fileName)}</text>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function captureCanvasPhotoJpeg(meta) {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 400;
    const ctx = canvas.getContext('2d');
    if (!ctx) return createFieldPhotoDataUrl(meta);
    const grad = ctx.createLinearGradient(0, 0, 640, 400);
    grad.addColorStop(0, '#0f172a');
    grad.addColorStop(1, '#1e3a5f');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 640, 400);
    ctx.strokeStyle = 'rgba(148,163,184,0.28)';
    ctx.lineWidth = 1;
    for (let x = 80; x < 640; x += 80) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 400);
      ctx.stroke();
    }
    for (let y = 80; y < 400; y += 80) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(640, y);
      ctx.stroke();
    }
    ctx.strokeStyle = meta.accent || '#38bdf8';
    ctx.lineWidth = 3;
    ctx.strokeRect(24, 24, 592, 276);
    ctx.fillStyle = meta.accent || '#1d4ed8';
    ctx.fillRect(36, 36, 170, 32);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 14px monospace';
    ctx.fillText(`SENELEC · ${meta.delegation || 'SN'}`, 48, 57);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#e2e8f0';
    ctx.fillText(new Date().toLocaleString('fr-FR'), 604, 57);
    ctx.textAlign = 'center';
    ctx.font = 'bold 26px sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(meta.title || 'Capture terrain', 320, 170);
    ctx.font = '16px sans-serif';
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText(meta.subtitle || 'Relevé géolocalisé RGCS BT', 320, 205);
    ctx.fillStyle = 'rgba(2,6,23,0.92)';
    ctx.fillRect(0, 315, 640, 85);
    ctx.textAlign = 'left';
    ctx.font = '14px monospace';
    ctx.fillStyle = '#38bdf8';
    const latTxt = Number.isFinite(meta.lat) ? meta.lat.toFixed(6) : '0';
    const lonTxt = Number.isFinite(meta.lon) ? meta.lon.toFixed(6) : '0';
    ctx.fillText(`WGS84: ${latTxt}, ${lonTxt}  |  GPS ±${meta.precision ?? 2.1} m`, 24, 348);
    ctx.fillStyle = '#f8fafc';
    ctx.font = '12px monospace';
    ctx.fillText(meta.fileName || 'PHOTO.jpg', 24, 378);
    return canvas.toDataURL('image/jpeg', 0.78);
  } catch {
    return createFieldPhotoDataUrl(meta);
  }
}

function haversineMeters(lat1, lon1, lat2, lon2) {
  if (![lat1, lon1, lat2, lon2].every(Number.isFinite)) return 0;
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function polylineLengthMeters(coords) {
  if (!Array.isArray(coords) || coords.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < coords.length; i += 1) {
    total += haversineMeters(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]);
  }
  return total;
}

function containsSenegalPhone(text) {
  if (!text) return false;
  const compact = String(text).replace(/[\s.\-()]/g, '');
  return /(?<!\d)(?:\+221|00221)?(?:7[05678]|3[03])\d{7}(?!\d)/.test(compact);
}

function generateWoyofalSerial(existingSet) {
  const prefixes = ['041', '042', '043', '071', '072', '142', '241', '371'];
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const p = prefixes[Math.floor(Math.random() * prefixes.length)];
    let body = '';
    for (let i = 0; i < 8; i += 1) body += Math.floor(Math.random() * 10);
    const candidate = `${p}${body}`;
    if (!existingSet || !existingSet.has(candidate)) return candidate;
  }
  return `041${String(Date.now()).slice(-8)}`;
}

function generateEntityId(typeKey, delegation, existingIds) {
  const def = OBJECT_TYPE_MAP[typeKey] || { prefix: 'OBJ' };
  const delCode =
    delegation === 'Dakar' ? 'DKR' : sanitizeToken(delegation).slice(0, 4) || 'SN';
  let seq = 1;
  while (seq < 9999) {
    const candidate = `${def.prefix}-${delCode}-${String(seq).padStart(3, '0')}`;
    if (!existingIds.has(candidate)) return candidate;
    seq += 1;
  }
  return `${def.prefix}-${delCode}-${Date.now().toString().slice(-4)}`;
}

function resolveFKChain(entity, entityMap) {
  const chain = {
    ID_POSTE: null,
    ID_TRANSFO: null,
    ID_TABLEAU_BT: null,
    ID_DEPART: null,
    ID_TRONCON: null,
    ID_SUPPORT: null,
    ID_COFFRET: null,
    ID_BRANCHEMENT: null,
    ID_PDL: null,
    NUM_COMPTEUR: null,
  };
  const visited = new Set();
  let cur = entity;
  while (cur && !visited.has(cur.id)) {
    visited.add(cur.id);
    switch (cur.type) {
      case 'POSTE_HTA_BT':
        if (!chain.ID_POSTE) chain.ID_POSTE = cur.code || cur.id;
        break;
      case 'TRANSFORMATEUR':
        if (!chain.ID_TRANSFO) chain.ID_TRANSFO = cur.code || cur.id;
        break;
      case 'TABLEAU_BT':
        if (!chain.ID_TABLEAU_BT) chain.ID_TABLEAU_BT = cur.code || cur.id;
        break;
      case 'DEPART_BT':
        if (!chain.ID_DEPART) chain.ID_DEPART = cur.code || cur.id;
        break;
      case 'TRONCON_BT':
        if (!chain.ID_TRONCON) chain.ID_TRONCON = cur.code || cur.id;
        break;
      case 'SUPPORT_NICHE':
        if (!chain.ID_SUPPORT) chain.ID_SUPPORT = cur.code || cur.id;
        break;
      case 'COFFRET':
        if (!chain.ID_COFFRET) chain.ID_COFFRET = cur.code || cur.id;
        break;
      case 'BRANCHEMENT':
        if (!chain.ID_BRANCHEMENT) chain.ID_BRANCHEMENT = cur.code || cur.id;
        break;
      case 'PDL':
        if (!chain.ID_PDL) chain.ID_PDL = cur.code || cur.id;
        break;
      case 'COMPTEUR':
        if (!chain.NUM_COMPTEUR) chain.NUM_COMPTEUR = cur.attrs?.numeroSerie || null;
        break;
      default:
        break;
    }
    cur = cur.parentId ? entityMap.get(cur.parentId) : null;
  }
  return chain;
}

function getNearestAttachmentSupport(entity, entityMap) {
  const visited = new Set();
  let cur = entity?.parentId ? entityMap.get(entity.parentId) : null;
  while (cur && !visited.has(cur.id)) {
    visited.add(cur.id);
    if (cur.type === 'COFFRET' || cur.type === 'SUPPORT_NICHE') return cur;
    cur = cur.parentId ? entityMap.get(cur.parentId) : null;
  }
  return entity?.parentId ? entityMap.get(entity.parentId) || null : null;
}

function parsePrimarySectionMm2(sectionStr) {
  if (!sectionStr) return 50;
  const m = String(sectionStr).match(/[x×](\d+(?:\.\d+)?)/i);
  if (m) return Number(m[1]) || 50;
  return 50;
}

function computeDepartEngineering(depart, entities, entityMap) {
  if (!depart) return null;
  const departCode = depart.code || depart.id;
  const troncons = [];
  const supports = [];
  const compteurs = [];
  for (const e of entities) {
    const fk = resolveFKChain(e, entityMap);
    if (fk.ID_DEPART !== departCode) continue;
    if (e.type === 'TRONCON_BT') troncons.push(e);
    else if (e.type === 'SUPPORT_NICHE') supports.push(e);
    else if (e.type === 'COMPTEUR') compteurs.push(e);
  }
  let longueurAutoM = troncons.reduce((acc, t) => acc + polylineLengthMeters(t.coords), 0);
  if (longueurAutoM === 0 && supports.length >= 2) {
    longueurAutoM = polylineLengthMeters(supports.map((s) => [s.lat, s.lon]));
  }
  longueurAutoM = Math.round(longueurAutoM);
  const ajustee = Number(depart.attrs?.longueurAjusteeM || 0);
  const longueurTotaleM = ajustee > 0 ? ajustee : longueurAutoM;

  const phases = { L1: 0, L2: 0, L3: 0, Triphasé: 0 };
  for (const c of compteurs) {
    const ph = c.attrs?.phase;
    if (ph && Object.prototype.hasOwnProperty.call(phases, ph)) {
      phases[ph] += 1;
    }
  }
  const totalMono = phases.L1 + phases.L2 + phases.L3;
  const maxP = Math.max(phases.L1, phases.L2, phases.L3);
  const minP = Math.min(phases.L1, phases.L2, phases.L3);
  const ecart = maxP - minP;
  const desequilibrePct = totalMono >= 2 && maxP > 0 ? Math.round(((maxP - minP) / maxP) * 100) : 0;

  let phaseRecommandee = 'L1';
  if (phases.L2 < phases[phaseRecommandee]) phaseRecommandee = 'L2';
  if (phases.L3 < phases[phaseRecommandee]) phaseRecommandee = 'L3';

  let etatEquilibre = 'N/A';
  if (totalMono > 0) {
    if (ecart <= 1 || desequilibrePct <= 20) etatEquilibre = 'Équilibré';
    else if (desequilibrePct <= 35) etatEquilibre = 'À surveiller';
    else etatEquilibre = 'Critique';
  }

  const mainSection = troncons[0]?.attrs?.section || '3x50+54.6+16';
  const sectionMm2 = parsePrimarySectionMm2(mainSection);
  const modes = new Set(troncons.map((t) => t.attrs?.modePose).filter(Boolean));
  const modeGlobal = modes.size === 0 ? depart.attrs?.modePose || 'aérien' : modes.size === 1 ? [...modes][0] : 'mixte';

  // Estimation indicative de chute de tension ΔU (%) en triphasé 400 V (charge répartie, Alu/Cu)
  const rho = modeGlobal === 'souterrain' ? 0.029 : 0.033;
  const totalClients = compteurs.length + phases.Triphasé * 2;
  const courantEstimeA = Math.max(40, Math.round(totalClients * 9));
  const deltaUPct =
    longueurTotaleM > 0
      ? Number((((Math.sqrt(3) * rho * (longueurTotaleM * 0.58) * courantEstimeA) / sectionMm2 / 400) * 100).toFixed(1))
      : 0;

  return {
    departId: depart.id,
    longueurAutoM,
    longueurTotaleM,
    estAjustee: ajustee > 0,
    nbTroncons: troncons.length,
    nbSupports: supports.length,
    nbCompteurs: compteurs.length,
    phases,
    totalMono,
    ecart,
    desequilibrePct,
    phaseRecommandee,
    etatEquilibre,
    alerteLongueur: longueurTotaleM > 700,
    alerteDesequilibre: totalMono >= 3 && ecart >= 2 && desequilibrePct > 35,
    modeGlobal,
    mainSection,
    courantEstimeA,
    deltaUPct,
  };
}

function isInSenegalBounds(lat, lon) {
  return Number.isFinite(lat) && Number.isFinite(lon) && lat >= 11.8 && lat <= 17.0 && lon >= -18.0 && lon <= -11.0;
}

function evaluateN1Quality(delegationCode, entities, photos, entityMap, posteFilter = 'ALL') {
  // Doublons globaux sur toute la base locale
  const serialCounts = new Map();
  for (const e of entities) {
    if (e.type === 'COMPTEUR' && e.attrs?.numeroSerie) {
      const s = String(e.attrs.numeroSerie).trim();
      if (s) serialCounts.set(s, (serialCounts.get(s) || 0) + 1);
    }
  }

  let scoped = entities.filter((e) => e.delegation === delegationCode);
  if (posteFilter && posteFilter !== 'ALL') {
    scoped = scoped.filter((e) => {
      const fk = resolveFKChain(e, entityMap);
      return fk.ID_POSTE === posteFilter || e.id === posteFilter;
    });
  }

  const photoRequiredTypes = new Set([
    'POSTE_HTA_BT',
    'TRANSFORMATEUR',
    'TABLEAU_BT',
    'DEPART_BT',
    'SUPPORT_NICHE',
    'COFFRET',
    'COMPTEUR',
    'ECLAIRAGE_PUBLIC',
    'SOURCE_ISOLEE',
  ]);

  const errors = [];
  const addErr = (code, entity, message, severity = 'blocking') => {
    errors.push({
      id: `${code}-${entity.id}-${errors.length}`,
      code,
      entityId: entity.id,
      entityCode: entity.code || entity.id,
      entityType: entity.type,
      label: entity.label,
      message,
      severity,
      lat: entity.lat,
      lon: entity.lon,
    });
  };

  const compteurs = scoped.filter((e) => e.type === 'COMPTEUR');
  const departs = scoped.filter((e) => e.type === 'DEPART_BT');
  const activeDeparts = departs.filter((d) => d.attrs?.statut && d.attrs.statut !== 'À qualifier');
  const nonPostes = scoped.filter((e) => e.type !== 'POSTE_HTA_BT');
  const withPhotoReq = scoped.filter((e) => photoRequiredTypes.has(e.type));

  // Q01 (Bloquant) : Rattachement 100% compteur -> poste source
  let q01Ok = 0;
  for (const c of compteurs) {
    const fk = resolveFKChain(c, entityMap);
    if (fk.ID_POSTE && fk.ID_DEPART) q01Ok += 1;
    else addErr('Q01', c, `Compteur sans rattachement complet jusqu'au poste source (Poste: ${fk.ID_POSTE || 'manquant'}, Départ: ${fk.ID_DEPART || 'manquant'}).`);
  }

  // Q02 (Bloquant) : Unicité numéro de compteur (0 doublon global)
  let q02Ok = 0;
  for (const c of compteurs) {
    const s = String(c.attrs?.numeroSerie || '').trim();
    if (!s || (serialCounts.get(s) || 0) <= 1) q02Ok += 1;
    else addErr('Q02', c, `Doublon de numéro de compteur détecté en base locale : ${s} (${serialCounts.get(s)} occurrences).`);
  }

  // Q03 (Bloquant) : Complétude numéros de série (Compteur & Transfo)
  const serialTargets = scoped.filter((e) => e.type === 'COMPTEUR' || e.type === 'TRANSFORMATEUR');
  let q03Ok = 0;
  for (const e of serialTargets) {
    const s = String(e.attrs?.numeroSerie || '').trim();
    if (s.length >= 4) q03Ok += 1;
    else addErr('Q03', e, `Numéro de série manquant ou incomplet sur ${OBJECT_TYPE_MAP[e.type]?.label || e.type}.`);
  }

  // Q04 (Bloquant) : Complétude géométrique & précision GNSS <= 5 m
  let q04Ok = 0;
  for (const e of scoped) {
    const p = Number(e.precisionGps);
    const inBounds = isInSenegalBounds(e.lat, e.lon);
    if (inBounds && Number.isFinite(p) && p <= 5.0) q04Ok += 1;
    else if (!inBounds) addErr('Q04', e, 'Coordonnées WGS84 absentes ou hors emprise Sénégal.');
    else addErr('Q04', e, `Précision GNSS hors tolérance : ± ${p.toFixed(1)} m (seuil maximal < 5,0 m).`);
  }

  // Q05 (Bloquant) : Présence & conformité photo terrain
  let q05Ok = 0;
  for (const e of withPhotoReq) {
    const hasPhoto = Boolean(e.photoId && photos[e.photoId]);
    if (hasPhoto) q05Ok += 1;
    else addErr('Q05', e, `Photo terrain obligatoire manquante (convention Senelec requise).`);
  }

  // Q06 (Bloquant) : Identification départs actifs (MADE LCI-400 / étiquette câble)
  let q06Ok = 0;
  for (const d of activeDeparts) {
    const hasTag = Boolean(String(d.attrs?.numeroEtiquette || '').trim());
    const hasMethod = Boolean(d.attrs?.methodeIdentification);
    if (hasTag && hasMethod) q06Ok += 1;
    else addErr('Q06', d, `Départ actif sans étiquette de câble posée ou méthode d'identification MADE LCI-400 / coupure.`);
  }

  // Q07 (Bloquant) : Chaîne topologique 100% (zéro orphelin) & conformité attributs (phase, zéro téléphone)
  let q07Ok = 0;
  for (const e of nonPostes) {
    const fk = resolveFKChain(e, entityMap);
    const parentExists = Boolean(e.parentId && entityMap.has(e.parentId));
    const phaseOk = e.type !== 'COMPTEUR' || Boolean(e.attrs?.phase);
    const noPhone = !containsSenegalPhone(e.attrs?.observation) && !containsSenegalPhone(e.label);
    if (parentExists && fk.ID_POSTE && phaseOk && noPhone) q07Ok += 1;
    else if (!parentExists || !fk.ID_POSTE) addErr('Q07', e, `Objet orphelin : parent manquant ou rupture de chaîne vers le Poste HTA/BT.`);
    else if (!phaseOk) addErr('Q07', e, `Phase d'alimentation (L1/L2/L3 ou Triphasé) non renseignée.`);
    else addErr('Q07', e, `Numéro de téléphone détecté dans le libellé/observation (collecte strictement interdite).`);
  }

  // Q08 (Non bloquant / Avertissement) : Alertes ingénierie BT (> 700 m ou déséquilibre > 35%)
  let q08Warnings = 0;
  for (const d of departs) {
    const eng = computeDepartEngineering(d, entities, entityMap);
    if (eng?.alerteLongueur) {
      q08Warnings += 1;
      addErr('Q08', d, `Alerte chute de tension : départ de ${eng.longueurTotaleM} m (> 700 m).`, 'warning');
    }
    if (eng?.alerteDesequilibre) {
      q08Warnings += 1;
      addErr('Q08', d, `Déséquilibre de phase critique : ${eng.desequilibrePct}% (L1:${eng.phases.L1} / L2:${eng.phases.L2} / L3:${eng.phases.L3}).`, 'warning');
    }
  }

  const makeInd = (code, title, blocking, ok, total, errCount) => {
    const rate = total === 0 ? 100 : Math.round((ok / total) * 100);
    let status = 'green';
    if (blocking && errCount > 0) status = 'red';
    else if (!blocking && errCount > 0) status = 'orange';
    return { code, title, blocking, ok, total, rate, errCount, status };
  };

  const indicators = [
    makeInd('Q01', 'Rattachement Compteur → Poste source (100 %)', true, q01Ok, compteurs.length, errors.filter((e) => e.code === 'Q01').length),
    makeInd('Q02', 'Unicité numéros de compteur (0 doublon)', true, q02Ok, compteurs.length, errors.filter((e) => e.code === 'Q02').length),
    makeInd('Q03', 'Complétude numéros de série (Compteurs / Transfos)', true, q03Ok, serialTargets.length, errors.filter((e) => e.code === 'Q03').length),
    makeInd('Q04', 'Géométrie WGS84 & précision GNSS < 5 m', true, q04Ok, scoped.length, errors.filter((e) => e.code === 'Q04').length),
    makeInd('Q05', 'Présence & nommage photos terrain Senelec', true, q05Ok, withPhotoReq.length, errors.filter((e) => e.code === 'Q05').length),
    makeInd('Q06', 'Traçabilité MADE LCI-400 & étiquettes départs', true, q06Ok, activeDeparts.length, errors.filter((e) => e.code === 'Q06').length),
    makeInd('Q07', 'Chaîne topologique & zéro objet orphelin (100 %)', true, q07Ok, nonPostes.length, errors.filter((e) => e.code === 'Q07').length),
    makeInd('Q08', 'Alertes ingénierie BT (> 700 m / déséquilibre phases)', false, Math.max(0, departs.length - q08Warnings), departs.length, q08Warnings),
  ];

  const blockingErrors = errors.filter((e) => e.severity === 'blocking');
  const warningErrors = errors.filter((e) => e.severity === 'warning');
  return {
    delegation: delegationCode,
    totalEntities: scoped.length,
    indicators,
    errors,
    blockingErrors,
    warningErrors,
    canValidate: scoped.length > 0 && blockingErrors.length === 0,
  };
}

function buildDepartLineCoords(depart, entities, entityMap) {
  const departCode = depart.code || depart.id;
  const troncons = entities.filter((e) => {
    if (e.type !== 'TRONCON_BT') return false;
    return resolveFKChain(e, entityMap).ID_DEPART === departCode && Array.isArray(e.coords) && e.coords.length >= 2;
  });
  if (troncons.length === 1) {
    return { type: 'LineString', coordinates: troncons[0].coords.map(([lat, lon]) => [Number(lon.toFixed(6)), Number(lat.toFixed(6))]) };
  }
  if (troncons.length > 1) {
    return {
      type: 'MultiLineString',
      coordinates: troncons.map((t) => t.coords.map(([lat, lon]) => [Number(lon.toFixed(6)), Number(lat.toFixed(6))])),
    };
  }
  if (Array.isArray(depart.coords) && depart.coords.length >= 2) {
    return { type: 'LineString', coordinates: depart.coords.map(([lat, lon]) => [Number(lon.toFixed(6)), Number(lat.toFixed(6))]) };
  }
  return {
    type: 'LineString',
    coordinates: [
      [Number(depart.lon.toFixed(6)), Number(depart.lat.toFixed(6))],
      [Number((depart.lon + 0.0001).toFixed(6)), Number(depart.lat.toFixed(6))],
    ],
  };
}

function buildGeoJSONExport({ entities, photos, entityMap, delegationFilter, layerFilter, geomFilter, n1Validations }) {
  const features = [];
  const filtered = entities.filter((e) => {
    if (delegationFilter !== 'ALL' && e.delegation !== delegationFilter) return false;
    const def = OBJECT_TYPE_MAP[e.type];
    if (!def) return false;
    if (geomFilter === 'points' && def.geom !== 'Point') return false;
    if (geomFilter === 'lines' && def.geom !== 'LineString') return false;
    if (layerFilter !== 'ALL' && def.layer !== layerFilter) return false;
    return true;
  });

  for (const e of filtered) {
    const def = OBJECT_TYPE_MAP[e.type];
    const fk = resolveFKChain(e, entityMap);
    const photo = e.photoId ? photos[e.photoId] : null;
    const n1 = n1Validations[e.delegation];
    let geometry;
    if (def.geom === 'Point') {
      geometry = { type: 'Point', coordinates: [Number(e.lon.toFixed(6)), Number(e.lat.toFixed(6))] };
    } else if (e.type === 'DEPART_BT') {
      geometry = buildDepartLineCoords(e, entities, entityMap);
    } else if (Array.isArray(e.coords) && e.coords.length >= 2) {
      geometry = {
        type: 'LineString',
        coordinates: e.coords.map(([lat, lon]) => [Number(lon.toFixed(6)), Number(lat.toFixed(6))]),
      };
    } else {
      const parent = e.parentId ? entityMap.get(e.parentId) : null;
      const pLat = parent?.lat ?? e.lat;
      const pLon = parent?.lon ?? e.lon + 0.00008;
      geometry = {
        type: 'LineString',
        coordinates: [
          [Number(pLon.toFixed(6)), Number(pLat.toFixed(6))],
          [Number(e.lon.toFixed(6)), Number(e.lat.toFixed(6))],
        ],
      };
    }

    const cleanAttrs = { ...(e.attrs || {}) };
    delete cleanAttrs.telephone;
    delete cleanAttrs.phone;

    const props = {
      couche_arcgis: def.layer,
      type_objet: e.type,
      libelle: e.label,
      id_objet: e.code || e.id,
      delegation: e.delegation,
      srid: 'EPSG:4326',
      statut_validation_n1: n1?.validated ? 'VALIDE_N1' : 'EN_ATTENTE_N1',
      // Chaîne stricte de clés étrangères Senelec
      ID_POSTE: fk.ID_POSTE,
      ID_TRANSFO: fk.ID_TRANSFO,
      ID_TABLEAU_BT: fk.ID_TABLEAU_BT,
      ID_DEPART: fk.ID_DEPART,
      ID_TRONCON: fk.ID_TRONCON,
      ID_SUPPORT: fk.ID_SUPPORT,
      ID_BRANCHEMENT: fk.ID_BRANCHEMENT,
      ID_PDL: fk.ID_PDL,
      NUM_COMPTEUR: fk.NUM_COMPTEUR,
      precision_gnss_m: Number(e.precisionGps || 0),
      photo_nom_senelec: photo?.fileName || null,
      date_releve: e.createdAt,
      ...cleanAttrs,
    };

    if (e.type === 'TRONCON_BT' || e.type === 'DEPART_BT') {
      props.mode_pose = e.attrs?.modePose || 'aérien';
      props.source_geometrie = e.attrs?.sourceGeometrie || 'relevé';
      if (e.type === 'TRONCON_BT') {
        props.longueur_haversine_m = Math.round(polylineLengthMeters(e.coords));
      } else {
        const eng = computeDepartEngineering(e, entities, entityMap);
        if (eng) {
          props.longueur_totale_m = eng.longueurTotaleM;
          props.clients_l1 = eng.phases.L1;
          props.clients_l2 = eng.phases.L2;
          props.clients_l3 = eng.phases.L3;
          props.clients_triphase = eng.phases.Triphasé;
          props.desequilibre_phase_pct = eng.desequilibrePct;
          props.alerte_chute_tension_700m = eng.alerteLongueur;
        }
      }
    }

    features.push({
      type: 'Feature',
      id: e.code || e.id,
      geometry,
      properties: props,
    });
  }

  // RFC 7946 strict (WGS84 / EPSG:4326, [lon, lat], pas de membre crs legacy)
  return {
    type: 'FeatureCollection',
    features,
  };
}

function escapeCsvCell(val, sep = ';') {
  if (val === null || val === undefined) return '';
  const str = String(val);
  if (str.includes(sep) || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function buildNormalizedCsvH2MC(entities, photos, entityMap, sep = ';') {
  const headers = [
    'COUCHE', 'TYPE_OBJET', 'ID_OBJET', 'LIBELLE', 'DELEGATION', 'AGENCE', 'SD', 'QUARTIER',
    'LAT_WGS84', 'LON_WGS84', 'PRECISION_GNSS_M',
    'ID_POSTE', 'ID_TRANSFO', 'ID_TABLEAU_BT', 'ID_DEPART', 'ID_TRONCON', 'ID_SUPPORT', 'ID_BRANCHEMENT', 'ID_PDL', 'NUM_COMPTEUR',
    'TYPE_COMPTEUR', 'PHASE', 'MODE_POSE', 'SECTION_CABLE', 'SOURCE_GEOMETRIE', 'TYPE_POSTE', 'PUISSANCE_KVA', 'TABLEAU_BT', 'ETIQUETTE_DEPART', 'STATUT', 'PHOTO_SENELEC', 'DATE_RELEVE',
  ];
  const rows = [headers.join(sep)];
  for (const e of entities) {
    const def = OBJECT_TYPE_MAP[e.type];
    const fk = resolveFKChain(e, entityMap);
    const poste = fk.ID_POSTE ? entities.find((x) => x.type === 'POSTE_HTA_BT' && (x.code === fk.ID_POSTE || x.id === fk.ID_POSTE)) : null;
    const depart = fk.ID_DEPART ? entities.find((x) => x.type === 'DEPART_BT' && (x.code === fk.ID_DEPART || x.id === fk.ID_DEPART)) : null;
    const photo = e.photoId ? photos[e.photoId] : null;
    const vals = [
      def?.layer || e.type, e.type, e.code || e.id, e.label, e.delegation,
      e.attrs?.agence || poste?.attrs?.agence || '',
      e.attrs?.sd || poste?.attrs?.sd || '',
      e.attrs?.quartier || depart?.attrs?.quartier || '',
      e.lat.toFixed(6), e.lon.toFixed(6), e.precisionGps,
      fk.ID_POSTE, fk.ID_TRANSFO, fk.ID_TABLEAU_BT, fk.ID_DEPART, fk.ID_TRONCON, fk.ID_SUPPORT, fk.ID_BRANCHEMENT, fk.ID_PDL, fk.NUM_COMPTEUR,
      e.attrs?.typeCompteur || '', e.attrs?.phase || '', e.attrs?.modePose || '', e.attrs?.section || '', e.attrs?.sourceGeometrie || '',
      e.attrs?.typePoste || '', e.attrs?.puissanceKva || '', e.attrs?.typeTableau || '', e.attrs?.numeroEtiquette || '',
      e.attrs?.statut || '', photo?.fileName || '', e.createdAt,
    ];
    rows.push(vals.map((v) => escapeCsvCell(v, sep)).join(sep));
  }
  return `\uFEFF${rows.join('\r\n')}`;
}

function buildPhotoManifestCsv(entities, photos, entityMap, anomalies, sep = ';') {
  const headers = ['FICHIER_PHOTO_SENELEC', 'DELEGATION', 'ID_POSTE', 'ID_DEPART', 'TYPE_OBJET', 'ID_OBJET', 'ORIGINE', 'LAT_WGS84', 'LON_WGS84', 'DATE_CAPTURE'];
  const rows = [headers.join(sep)];
  for (const e of entities) {
    if (!e.photoId || !photos[e.photoId]) continue;
    const ph = photos[e.photoId];
    const fk = resolveFKChain(e, entityMap);
    rows.push(
      [ph.fileName, e.delegation, fk.ID_POSTE || 'NA', fk.ID_DEPART || 'NA', e.type, e.code || e.id, 'ENTITE_BT', e.lat.toFixed(6), e.lon.toFixed(6), ph.capturedAt || e.createdAt]
        .map((v) => escapeCsvCell(v, sep))
        .join(sep)
    );
  }
  for (const a of anomalies) {
    if (!a.photoId || !photos[a.photoId]) continue;
    const ph = photos[a.photoId];
    rows.push(
      [ph.fileName, a.delegation, a.posteId || 'NA', a.departId || 'NA', `ANOMALIE_${a.circuit}`, a.id, 'CONSTAT_ANOMALIE', a.lat.toFixed(6), a.lon.toFixed(6), ph.capturedAt || a.createdAt]
        .map((v) => escapeCsvCell(v, sep))
        .join(sep)
    );
  }
  return `\uFEFF${rows.join('\r\n')}`;
}

function downloadTextFile(filename, content, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function parseCsvLines(text) {
  const cleaned = text.replace(/^\uFEFF/, '').trim();
  if (!cleaned) return [];
  const firstLine = cleaned.split(/\r?\n/)[0];
  const sep = (firstLine.match(/;/g) || []).length >= (firstLine.match(/,/g) || []).length ? ';' : ',';
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    const next = cleaned[i + 1];
    if (ch === '"' && inQuotes && next === '"') {
      cell += '"';
      i += 1;
    } else if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === sep && !inQuotes) {
      row.push(cell.trim());
      cell = '';
    } else if ((ch === '\n' || ch === '\r') && !inQuotes) {
      if (ch === '\r' && next === '\n') i += 1;
      row.push(cell.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    if (row.some((c) => c !== '')) rows.push(row);
  }
  return rows;
}

function normalizeDelegationInput(raw) {
  const s = sanitizeToken(raw);
  if (s.includes('DAKAR') || s === 'DKR') return 'Dakar';
  if (s.includes('DRCO') || s.includes('THIES') || s.includes('MBOUR')) return 'DRCO';
  if (s.includes('DRCE') || s.includes('KAOLACK') || s.includes('FATICK')) return 'DRCE';
  if (s.includes('DRN') || s.includes('SAINT') || s.includes('LOUGA')) return 'DRN';
  if (s.includes('DRS') || s.includes('ZIGUINCHOR') || s.includes('KOLDA')) return 'DRS';
  return 'Dakar';
}

function parseImportedPostes(fileName, text) {
  const lower = fileName.toLowerCase();
  const parsed = [];
  const skipped = [];

  if (lower.endsWith('.geojson') || lower.endsWith('.json')) {
    const obj = JSON.parse(text);
    const list = obj.type === 'FeatureCollection' ? obj.features : obj.type === 'Feature' ? [obj] : [];
    list.forEach((f, idx) => {
      const coords = f.geometry?.type === 'Point' ? f.geometry.coordinates : null;
      const p = f.properties || {};
      const lon = Number(coords ? coords[0] : p.lon ?? p.longitude ?? p.LON ?? p.X);
      const lat = Number(coords ? coords[1] : p.lat ?? p.latitude ?? p.LAT ?? p.Y);
      if (!isInSenegalBounds(lat, lon)) {
        skipped.push(`Entité #${idx + 1} : coordonnées invalides ou hors Sénégal`);
        return;
      }
      const code = String(p.code_poste || p.Code_Poste || p.CODE_POSTE || p.ID_POSTE || p.code || `PST-IMP-${Date.now().toString().slice(-3)}${idx}`).trim();
      parsed.push({
        code,
        label: p.libelle || p.nom || p.NOM || `Poste ${code}`,
        delegation: normalizeDelegationInput(p.delegation || p.Delegation || p.DELEGATION || 'Dakar'),
        lat,
        lon,
        agence: p.agence || p.Agence || p.AGENCE || 'Agence importée',
        sd: p.sd || p.SD || 'SD-01',
        typePoste: POSTE_TYPES.includes(p.type_poste || p.Type_Poste) ? (p.type_poste || p.Type_Poste) : 'Cabine maçonnée',
        puissanceKva: Number(p.puissance || p.puissance_kva || p.Puissance || 250) || 250,
        statut: p.statut || p.Statut || 'Importé ArcGIS',
      });
    });
  } else {
    const rows = parseCsvLines(text);
    if (rows.length < 2) throw new Error('Le fichier CSV doit contenir un en-tête et au moins une ligne.');
    const headers = rows[0].map((h) => sanitizeToken(h).replace(/-/g, ''));
    const findIdx = (...keys) => headers.findIndex((h) => keys.some((k) => h === k || h.includes(k)));
    const iCode = findIdx('CODEPOSTE', 'IDPOSTE', 'CODE');
    const iNom = findIdx('NOM', 'LIBELLE', 'LABEL', 'DESIGNATION');
    const iDel = findIdx('DELEGATION', 'DEL');
    const iAg = findIdx('AGENCE');
    const iSd = findIdx('SD', 'SECTEUR');
    const iLat = findIdx('LAT', 'LATITUDE', 'Y');
    const iLon = findIdx('LON', 'LNG', 'LONGITUDE', 'X');
    const iType = findIdx('TYPEPOSTE', 'TYPE');
    const iPuis = findIdx('PUISSANCE', 'KVA');
    const iStat = findIdx('STATUT', 'STATUS');
    if (iLat < 0 || iLon < 0) throw new Error('Colonnes coordonnées introuvables (attendu : lat/lon ou latitude/longitude).');

    for (let r = 1; r < rows.length; r += 1) {
      const cols = rows[r];
      const lat = Number(String(cols[iLat] || '').replace(',', '.'));
      const lon = Number(String(cols[iLon] || '').replace(',', '.'));
      if (!isInSenegalBounds(lat, lon)) {
        skipped.push(`Ligne ${r + 1} : coordonnées invalides (${cols[iLat]}, ${cols[iLon]})`);
        continue;
      }
      const code = (iCode >= 0 && cols[iCode]) || `PST-CSV-${r}`;
      parsed.push({
        code: String(code).trim(),
        label: (iNom >= 0 && cols[iNom]) || `Poste ${code}`,
        delegation: normalizeDelegationInput(iDel >= 0 ? cols[iDel] : 'Dakar'),
        lat,
        lon,
        agence: (iAg >= 0 && cols[iAg]) || 'Agence importée',
        sd: (iSd >= 0 && cols[iSd]) || 'SD-01',
        typePoste: iType >= 0 && POSTE_TYPES.includes(cols[iType]) ? cols[iType] : 'Cabine maçonnée',
        puissanceKva: iPuis >= 0 ? Number(String(cols[iPuis]).replace(/[^\d.]/g, '')) || 250 : 250,
        statut: (iStat >= 0 && cols[iStat]) || 'Importé ArcGIS',
      });
    }
  }
  return { parsed, skipped };
}

/* ============================================================================
 * 4. JEU DE DONNÉES DE DÉMONSTRATION RÉALISTE (SÉNÉGAL — 6 VILLES / 5 DR)
 * ========================================================================== */

function createSeedWorkspace() {
  const entities = [];
  const photos = {};
  const baseDate = '2026-12-16T09:15:00.000Z';

  const makePhoto = (delegation, idPoste, idDepart, typeKey, idObjet, title, subtitle, lat, lon, accent) => {
    const def = OBJECT_TYPE_MAP[typeKey] || { tag: 'OBJET', color: '#1d4ed8' };
    const fileName = buildSenelecPhotoName({ delegation, idPoste, idDepart, objetTag: def.tag, idObjet, dateIso: baseDate });
    const pid = `PH-${idObjet}`;
    photos[pid] = {
      id: pid,
      fileName,
      capturedAt: baseDate,
      dataUrl: createFieldPhotoDataUrl({
        fileName,
        title,
        subtitle,
        delegation,
        lat,
        lon,
        accent: accent || def.color,
        dateStr: '20261216',
      }),
    };
    return pid;
  };

  const addChain = (cfg) => {
    const {
      delegation, posteId, posteLabel, agence, sd, lat, lon, typePoste, puissanceKva,
      typeTableau, departs,
    } = cfg;
    const pPhoto = makePhoto(delegation, posteId, null, 'POSTE_HTA_BT', posteId, posteLabel, `${typePoste} · ${puissanceKva} kVA`, lat, lon, '#0f172a');
    entities.push({
      id: posteId, code: posteId, type: 'POSTE_HTA_BT', label: posteLabel, delegation,
      parentId: null, lat, lon, precisionGps: 1.8, photoId: pPhoto, createdAt: baseDate,
      attrs: { agence, sd, typePoste, puissanceKva, statut: cfg.posteStatut || 'Qualifié Poste' },
    });

    const trfId = posteId.replace('PST', 'TRF');
    const tPhoto = makePhoto(delegation, posteId, null, 'TRANSFORMATEUR', trfId, `Transfo ${puissanceKva} kVA`, `${posteId} · 30/0,4 kV`, lat + 0.00008, lon + 0.00008, '#4338ca');
    entities.push({
      id: trfId, code: trfId, type: 'TRANSFORMATEUR', label: `Transfo ${puissanceKva} kVA (${posteId})`, delegation,
      parentId: posteId, lat: lat + 0.00008, lon: lon + 0.00008, precisionGps: 1.9, photoId: tPhoto, createdAt: baseDate,
      attrs: { puissanceKva, numeroSerie: `SN-TRF-${posteId.slice(-3)}41`, tensionPrimaire: '30 kV', etat: 'Bon' },
    });

    const tbtId = posteId.replace('PST', 'TBT');
    const bPhoto = makePhoto(delegation, posteId, null, 'TABLEAU_BT', tbtId, `Tableau ${typeTableau}`, `${posteId} · ${departs.length} départ(s)`, lat - 0.00007, lon + 0.00008, '#0369a1');
    entities.push({
      id: tbtId, code: tbtId, type: 'TABLEAU_BT', label: `Tableau BT ${typeTableau}`, delegation,
      parentId: trfId, lat: lat - 0.00007, lon: lon + 0.00008, precisionGps: 2.0, photoId: bPhoto, createdAt: baseDate,
      attrs: { typeTableau, nbDeparts: departs.length, etat: 'Bon' },
    });

    departs.forEach((dep) => {
      const dPhoto = dep.skipPhoto
        ? null
        : makePhoto(delegation, posteId, dep.id, 'DEPART_BT', dep.id, dep.label, dep.etiquette || 'Sans étiquette', lat, lon, dep.color);
      entities.push({
        id: dep.id, code: dep.id, type: 'DEPART_BT', label: dep.label, delegation,
        parentId: tbtId, lat, lon, precisionGps: 2.1, photoId: dPhoto, createdAt: baseDate,
        attrs: {
          quartier: dep.quartier,
          methodeIdentification: dep.methode,
          numeroEtiquette: dep.etiquette,
          statut: dep.statut,
          modePose: dep.modePose,
          sourceGeometrie: dep.sourceGeometrie || 'relevé',
          color: dep.color,
          longueurAjusteeM: 0,
        },
      });

      const pts = [[lat, lon], ...(dep.supports || []).map((s) => [s.lat, s.lon])];
      let lastTrcId = null;
      (dep.supports || []).forEach((s, idx) => {
        const segCoords = [pts[idx], pts[idx + 1]];
        const trcId = `TRC-${dep.id.replace('DEP-', '')}-${String(idx + 1).padStart(2, '0')}`;
        const midLat = (segCoords[0][0] + segCoords[1][0]) / 2;
        const midLon = (segCoords[0][1] + segCoords[1][1]) / 2;
        entities.push({
          id: trcId, code: trcId, type: 'TRONCON_BT', label: `Tronçon ${idx + 1} (${dep.label})`, delegation,
          parentId: lastTrcId || dep.id, lat: midLat, lon: midLon, coords: segCoords,
          precisionGps: 2.2, photoId: null, createdAt: baseDate,
          attrs: {
            modePose: s.modePose || dep.modePose,
            section: s.section || dep.section,
            sourceGeometrie: s.sourceGeometrie || dep.sourceGeometrie || 'relevé',
          },
        });
        lastTrcId = trcId;

        const supId = s.id;
        const sPhoto = s.skipPhoto
          ? null
          : makePhoto(delegation, posteId, dep.id, 'SUPPORT_NICHE', supId, `${s.typologie || 'Poteau BA'}`, `${supId} · Terre: ${s.terre || 'Oui'}`, s.lat, s.lon, dep.color);
        entities.push({
          id: supId, code: supId, type: 'SUPPORT_NICHE', label: s.label || `Support ${supId}`, delegation,
          parentId: trcId, lat: s.lat, lon: s.lon, precisionGps: s.gps || 2.1, photoId: sPhoto, createdAt: baseDate,
          attrs: {
            typologie: s.typologie || (dep.modePose === 'souterrain' ? 'Niche maçonnée' : 'Poteau Béton Armé BA'),
            etatMecanique: s.etat || 'Bon',
            miseALaTerre: s.terre || 'Oui',
          },
        });

        let attachParentId = supId;
        if (s.coffret) {
          const cofId = s.coffret.id;
          const cLat = s.lat + 0.0001;
          const cLon = s.lon + 0.00012;
          const cofPhoto = makePhoto(delegation, posteId, dep.id, 'COFFRET', cofId, `Coffret ${cofId}`, `${dep.quartier}`, cLat, cLon, '#b45309');
          entities.push({
            id: cofId, code: cofId, type: 'COFFRET', label: `Coffret ${cofId}`, delegation,
            parentId: supId, lat: cLat, lon: cLon, precisionGps: 2.3, photoId: cofPhoto, createdAt: baseDate,
            attrs: { typeCoffret: s.coffret.type || 'REMBT / Distribution', etat: 'Bon', nbDepartsBranchement: s.compteurs?.length || 2 },
          });
          attachParentId = cofId;
        }

        if (s.eclairage) {
          const epId = s.eclairage;
          const epPhoto = makePhoto(delegation, posteId, dep.id, 'ECLAIRAGE_PUBLIC', epId, `Foyer EP ${epId}`, `${dep.quartier} · LED 120W`, s.lat - 0.00009, s.lon - 0.00009, '#ca8a04');
          entities.push({
            id: epId, code: epId, type: 'ECLAIRAGE_PUBLIC', label: `Foyer EP ${epId}`, delegation,
            parentId: supId, lat: s.lat - 0.00009, lon: s.lon - 0.00009, precisionGps: 2.0, photoId: epPhoto, createdAt: baseDate,
            attrs: { technologie: 'LED', etatFonctionnement: 'Opérationnel' },
          });
        }

        (s.compteurs || []).forEach((m, mi) => {
          const angle = (mi * 1.45) + 0.6;
          const dist = 0.00028 + (mi % 2) * 0.00008;
          const mLat = s.lat + Math.sin(angle) * dist;
          const mLon = s.lon + Math.cos(angle) * dist;
          const brcId = `BRC-${m.id.replace('CPT-', '')}`;
          const pdlId = `PDL-${m.id.replace('CPT-', '')}`;
          const anchor = entities.find((x) => x.id === attachParentId) || { lat: s.lat, lon: s.lon };

          if (!m.orphan) {
            entities.push({
              id: brcId, code: brcId, type: 'BRANCHEMENT', label: `Branchement ${brcId}`, delegation,
              parentId: attachParentId, lat: (anchor.lat + mLat) / 2, lon: (anchor.lon + mLon) / 2,
              coords: [[anchor.lat, anchor.lon], [mLat, mLon]], precisionGps: 2.4, photoId: null, createdAt: baseDate,
              attrs: { section: m.phase === 'Triphasé' ? '4x16' : '2x16', modePose: dep.modePose },
            });
            entities.push({
              id: pdlId, code: pdlId, type: 'PDL', label: `PDL ${pdlId}`, delegation,
              parentId: brcId, lat: mLat, lon: mLon, precisionGps: 2.4, photoId: null, createdAt: baseDate,
              attrs: { usage: m.usage || 'Domestique', quartier: dep.quartier },
            });
          }

          const mPhoto = m.skipPhoto
            ? null
            : makePhoto(delegation, m.orphan ? null : posteId, m.orphan ? null : dep.id, 'COMPTEUR', m.id, `${m.typeCompteur || 'Woyofal'} ${m.serial || 'SANS N°'}`, `Phase ${m.phase} · ${dep.quartier}`, mLat, mLon, PHASE_COLORS[m.phase] || '#059669');
          entities.push({
            id: m.id, code: m.id, type: 'COMPTEUR', label: `Compteur ${m.serial || '(n° manquant)'}`, delegation,
            parentId: m.orphan ? null : pdlId, lat: mLat, lon: mLon,
            precisionGps: m.gps ?? 2.1, photoId: mPhoto, createdAt: baseDate,
            attrs: {
              numeroSerie: m.serial ?? '',
              typeCompteur: m.typeCompteur || 'Woyofal',
              phase: m.phase || 'L1',
              accessible: m.accessible !== false,
              scelleIntact: m.scelleIntact !== false,
              observation: m.observation || '',
            },
          });
        });
      });

      if (dep.sourceIsolee) {
        const si = dep.sourceIsolee;
        const siPhoto = makePhoto(delegation, posteId, dep.id, 'SOURCE_ISOLEE', si.id, si.label, si.techno, si.lat, si.lon, '#be185d');
        entities.push({
          id: si.id, code: si.id, type: 'SOURCE_ISOLEE', label: si.label, delegation,
          parentId: dep.id, lat: si.lat, lon: si.lon, precisionGps: 2.5, photoId: siPhoto, createdAt: baseDate,
          attrs: { technologie: si.techno, puissanceKw: si.puissanceKw, quartier: dep.quartier },
        });
      }
    });
  };

  // 1. DAKAR — Médina / Gueule Tapée (souterrain + long départ aérien > 700 m + déséquilibre + doublon + photo manquante)
  addChain({
    delegation: 'Dakar', posteId: 'PST-DKR-001', posteLabel: 'Poste Médina Centrale', agence: 'Agence Dakar Centre', sd: 'SD-Médina',
    lat: 14.6825, lon: -17.4545, typePoste: 'Cabine maçonnée', puissanceKva: 400, typeTableau: 'TUR',
    departs: [
      {
        id: 'DEP-DKR-001-D1', label: 'Départ D1 — Médina Nord', quartier: 'Médina Rue 22',
        methode: IDENTIFICATION_METHODS[0], etiquette: 'ETQ-DKR-001-D1', statut: 'Prêt pour relevé terrain',
        modePose: 'souterrain', section: '4x150', sourceGeometrie: 'plan as-built', color: DEPART_COLORS[0],
        supports: [
          {
            id: 'SUP-DKR-101', lat: 14.684, lon: -17.454, typologie: 'Niche maçonnée',
            coffret: { id: 'COF-DKR-101' },
            compteurs: [
              { id: 'CPT-DKR-101', serial: '04128951001', phase: 'L1', typeCompteur: 'Woyofal' },
              { id: 'CPT-DKR-102', serial: '04128951002', phase: 'L2', typeCompteur: 'Woyofal' },
            ],
          },
          {
            id: 'SUP-DKR-102', lat: 14.6856, lon: -17.4534, typologie: 'Niche maçonnée', eclairage: 'EPB-DKR-101',
            compteurs: [
              { id: 'CPT-DKR-103', serial: '04231041003', phase: 'L3', typeCompteur: 'Classique', usage: 'Commercial' },
              { id: 'CPT-DKR-104', serial: '04128951004', phase: 'Triphasé', typeCompteur: 'Woyofal', usage: 'Boulangerie' },
            ],
          },
          {
            id: 'SUP-DKR-103', lat: 14.6871, lon: -17.4526, typologie: 'Niche maçonnée',
            compteurs: [
              { id: 'CPT-DKR-105', serial: '04128951005', phase: 'L1', typeCompteur: 'Woyofal' },
              { id: 'CPT-DKR-106', serial: '04128951006', phase: 'L2', typeCompteur: 'Woyofal' },
            ],
          },
        ],
      },
      {
        id: 'DEP-DKR-001-D2', label: 'Départ D2 — Gueule Tapée', quartier: 'Gueule Tapée',
        methode: IDENTIFICATION_METHODS[0], etiquette: 'ETQ-DKR-001-D2', statut: 'Prêt pour relevé terrain',
        modePose: 'aérien', section: '3x70+54.6+16', sourceGeometrie: 'relevé', color: DEPART_COLORS[1],
        supports: [
          {
            id: 'SUP-DKR-201', lat: 14.6828, lon: -17.4524,
            compteurs: [
              { id: 'CPT-DKR-201', serial: '04128954321', phase: 'L1', typeCompteur: 'Woyofal' }, // DOUBLON VOLONTAIRE #1
              { id: 'CPT-DKR-202', serial: '04128952002', phase: 'L1', typeCompteur: 'Woyofal' },
            ],
          },
          {
            id: 'SUP-DKR-202', lat: 14.6832, lon: -17.4503,
            compteurs: [
              { id: 'CPT-DKR-203', serial: '04128952003', phase: 'L1', typeCompteur: 'Woyofal', skipPhoto: true }, // PHOTO MANQUANTE VOLONTAIRE
            ],
          },
          {
            id: 'SUP-DKR-203', lat: 14.6838, lon: -17.4482,
            coffret: { id: 'COF-DKR-203' },
            compteurs: [
              { id: 'CPT-DKR-204', serial: '04128952004', phase: 'L1', typeCompteur: 'Classique', scelleIntact: false },
              { id: 'CPT-DKR-205', serial: '04128952005', phase: 'L2', typeCompteur: 'Woyofal' },
            ],
          },
          {
            id: 'SUP-DKR-204', lat: 14.6844, lon: -17.4461,
            compteurs: [
              { id: 'CPT-DKR-206', serial: '04128952006', phase: 'L1', typeCompteur: 'Woyofal' },
            ],
          },
        ],
      },
    ],
  });

  // 2. DAKAR — Yoff (Poste à qualifier pour tester le workflow Équipe Poste)
  addChain({
    delegation: 'Dakar', posteId: 'PST-DKR-002', posteLabel: 'Poste Yoff Layène', agence: 'Agence Almadies / Ngor', sd: 'SD-Yoff',
    lat: 14.7495, lon: -17.486, typePoste: 'Préfabriqué', puissanceKva: 250, typeTableau: 'TIPI', posteStatut: 'En cours Poste',
    departs: [
      {
        id: 'DEP-DKR-002-D1', label: 'Départ D1 — Yoff Village', quartier: 'Yoff Layène',
        methode: IDENTIFICATION_METHODS[0], etiquette: '', statut: 'À qualifier',
        modePose: 'aérien', section: '3x50+54.6+16', color: DEPART_COLORS[3], supports: [],
      },
    ],
  });

  // 3. GUÉDIAWAYE (Dakar) — Doublon #2 + compteur orphelin volontaire
  addChain({
    delegation: 'Dakar', posteId: 'PST-DKR-003', posteLabel: 'Poste Guédiawaye Wakhinane', agence: 'Agence Guédiawaye', sd: 'SD-Wakhinane',
    lat: 14.7745, lon: -17.392, typePoste: 'Sur socle', puissanceKva: 250, typeTableau: 'TIPI',
    departs: [
      {
        id: 'DEP-DKR-003-D1', label: 'Départ D1 — Sam Notaire', quartier: 'Sam Notaire',
        methode: IDENTIFICATION_METHODS[1], etiquette: 'ETQ-DKR-003-D1', statut: 'Prêt pour relevé terrain',
        modePose: 'aérien', section: '3x50+54.6+16', color: DEPART_COLORS[2],
        supports: [
          {
            id: 'SUP-GDW-101', lat: 14.7734, lon: -17.3908, etat: 'Dégradé',
            compteurs: [
              { id: 'CPT-GDW-101', serial: '04128954321', phase: 'L2', typeCompteur: 'Woyofal' }, // DOUBLON VOLONTAIRE #2
              { id: 'CPT-GDW-102', serial: '07144558899', phase: 'L3', typeCompteur: 'Woyofal', orphan: true }, // ORPHELIN VOLONTAIRE
            ],
          },
          {
            id: 'SUP-GDW-102', lat: 14.7722, lon: -17.3897, eclairage: 'EPB-GDW-101',
            compteurs: [
              { id: 'CPT-GDW-103', serial: '07144558901', phase: 'L1', typeCompteur: 'Woyofal' },
            ],
          },
        ],
      },
    ],
  });

  // 4. THIÈS (DRCO) — 1 GPS > 5 m volontaire + Source isolée
  addChain({
    delegation: 'DRCO', posteId: 'PST-DRCO-001', posteLabel: 'Poste Thiès Randoulène', agence: 'Agence Thiès Centre', sd: 'SD-Thiès Nord',
    lat: 14.791, lon: -16.9355, typePoste: 'Aérien H61', puissanceKva: 160, typeTableau: 'T4800',
    departs: [
      {
        id: 'DEP-DRCO-001-D1', label: 'Départ D1 — Randoulène', quartier: 'Randoulène Sud',
        methode: IDENTIFICATION_METHODS[0], etiquette: 'ETQ-DRCO-001-D1', statut: 'Prêt pour relevé terrain',
        modePose: 'aérien', section: '3x50+54.6+16', color: DEPART_COLORS[4],
        sourceIsolee: { id: 'SRC-DRCO-001', label: 'Solaire autonome Forage', techno: 'Photovoltaïque + batteries', puissanceKw: 15, lat: 14.7894, lon: -16.9312 },
        supports: [
          {
            id: 'SUP-THS-101', lat: 14.7912, lon: -16.9336,
            compteurs: [
              { id: 'CPT-THS-101', serial: '14290011221', phase: 'L1', typeCompteur: 'Woyofal' },
              { id: 'CPT-THS-102', serial: '14290011222', phase: 'L2', typeCompteur: 'Woyofal', gps: 6.8 }, // GPS > 5 m VOLONTAIRE
            ],
          },
          {
            id: 'SUP-THS-102', lat: 14.7916, lon: -16.9315,
            compteurs: [
              { id: 'CPT-THS-103', serial: '14290011223', phase: 'L3', typeCompteur: 'Classique' },
            ],
          },
        ],
      },
    ],
  });

  // 5. KAOLACK (DRCE) — 100 % PROPRE ET DÉJÀ VALIDÉ N1 (export ArcGIS immédiat!)
  addChain({
    delegation: 'DRCE', posteId: 'PST-DRCE-001', posteLabel: 'Poste Kaolack Kasnack', agence: 'Agence Kaolack Commune', sd: 'SD-Kasnack',
    lat: 14.1512, lon: -16.0722, typePoste: 'Cabine maçonnée', puissanceKva: 250, typeTableau: 'TUR', posteStatut: 'Validé N1',
    departs: [
      {
        id: 'DEP-DRCE-001-D1', label: 'Départ D1 — Kasnack Marché', quartier: 'Kasnack',
        methode: IDENTIFICATION_METHODS[0], etiquette: 'ETQ-DRCE-001-D1', statut: 'Validé N1',
        modePose: 'aérien', section: '3x70+54.6+16', color: DEPART_COLORS[2],
        supports: [
          {
            id: 'SUP-KLK-101', lat: 14.152, lon: -16.0706,
            coffret: { id: 'COF-KLK-101' },
            compteurs: [
              { id: 'CPT-KLK-101', serial: '24155001101', phase: 'L1', typeCompteur: 'Woyofal' },
              { id: 'CPT-KLK-102', serial: '24155001102', phase: 'L2', typeCompteur: 'Woyofal' },
            ],
          },
          {
            id: 'SUP-KLK-102', lat: 14.1529, lon: -16.0689, eclairage: 'EPB-KLK-101',
            compteurs: [
              { id: 'CPT-KLK-103', serial: '24155001103', phase: 'L3', typeCompteur: 'Woyofal' },
              { id: 'CPT-KLK-104', serial: '24155001104', phase: 'L1', typeCompteur: 'Classique', usage: 'Boutique' },
            ],
          },
          {
            id: 'SUP-KLK-103', lat: 14.1538, lon: -16.0672,
            compteurs: [
              { id: 'CPT-KLK-105', serial: '24155001105', phase: 'L2', typeCompteur: 'Woyofal' },
              { id: 'CPT-KLK-106', serial: '24155001106', phase: 'L3', typeCompteur: 'Woyofal' },
            ],
          },
        ],
      },
    ],
  });

  // 6. SAINT-LOUIS (DRN) — 100 % PROPRE, PRÊT À VALIDER N1 EN 1 CLIC
  addChain({
    delegation: 'DRN', posteId: 'PST-DRN-001', posteLabel: 'Poste Saint-Louis Sor', agence: 'Agence Saint-Louis', sd: 'SD-Sor',
    lat: 16.0175, lon: -16.489, typePoste: 'Cabine maçonnée', puissanceKva: 160, typeTableau: 'TIPI',
    departs: [
      {
        id: 'DEP-DRN-001-D1', label: 'Départ D1 — Sor Diaminar', quartier: 'Diaminar',
        methode: IDENTIFICATION_METHODS[0], etiquette: 'ETQ-DRN-001-D1', statut: 'Relevé terminé',
        modePose: 'souterrain', section: '4x95', sourceGeometrie: 'plan as-built', color: DEPART_COLORS[5],
        supports: [
          {
            id: 'SUP-STL-101', lat: 16.0176, lon: -16.4871, typologie: 'Niche maçonnée',
            compteurs: [
              { id: 'CPT-STL-101', serial: '37188002201', phase: 'L1', typeCompteur: 'Woyofal' },
              { id: 'CPT-STL-102', serial: '37188002202', phase: 'L2', typeCompteur: 'Woyofal' },
            ],
          },
          {
            id: 'SUP-STL-102', lat: 16.0179, lon: -16.4851, typologie: 'Niche maçonnée',
            compteurs: [
              { id: 'CPT-STL-103', serial: '37188002203', phase: 'L3', typeCompteur: 'Woyofal' },
            ],
          },
        ],
      },
    ],
  });

  // 7. ZIGUINCHOR (DRS) — Numéro de série manquant volontaire + Source isolée
  addChain({
    delegation: 'DRS', posteId: 'PST-DRS-001', posteLabel: 'Poste Ziguinchor Boucotte', agence: 'Agence Ziguinchor', sd: 'SD-Escale',
    lat: 12.5675, lon: -16.2715, typePoste: 'Aérien H61', puissanceKva: 100, typeTableau: 'TIPI',
    departs: [
      {
        id: 'DEP-DRS-001-D1', label: 'Départ D1 — Boucotte Est', quartier: 'Boucotte',
        methode: IDENTIFICATION_METHODS[1], etiquette: 'ETQ-DRS-001-D1', statut: 'Prêt pour relevé terrain',
        modePose: 'aérien', section: '3x35+54.6', color: DEPART_COLORS[6],
        sourceIsolee: { id: 'SRC-DRS-001', label: 'Mini-centrale solaire dispensaire', techno: 'Hybride PV / stockage', puissanceKw: 20, lat: 12.5632, lon: -16.2692 },
        supports: [
          {
            id: 'SUP-ZIG-101', lat: 12.566, lon: -16.2712, typologie: 'Bois traité', etat: 'Critique', terre: 'Non',
            compteurs: [
              { id: 'CPT-ZIG-101', serial: '04377003301', phase: 'L1', typeCompteur: 'Woyofal' },
              { id: 'CPT-ZIG-102', serial: '', phase: 'L2', typeCompteur: 'Woyofal' }, // NUMÉRO DE SÉRIE MANQUANT VOLONTAIRE
            ],
          },
          {
            id: 'SUP-ZIG-102', lat: 12.5644, lon: -16.2708,
            compteurs: [
              { id: 'CPT-ZIG-103', serial: '04377003303', phase: 'L3', typeCompteur: 'Classique' },
            ],
          },
        ],
      },
    ],
  });

  // Anomalies de démonstration (3 circuits)
  const makeAnomPhoto = (id, del, posteId, depId, motif, lat, lon, color) => {
    const fileName = buildSenelecPhotoName({ delegation: del, idPoste: posteId, idDepart: depId, objetTag: 'ANOMALIE', idObjet: id, dateIso: baseDate });
    const pid = `PH-${id}`;
    photos[pid] = {
      id: pid,
      fileName,
      capturedAt: baseDate,
      dataUrl: createFieldPhotoDataUrl({ fileName, title: `CONSTAT · ${motif}`, subtitle: 'Aucune intervention agent', delegation: del, lat, lon, accent: color, dateStr: '20261216' }),
    };
    return pid;
  };

  const anomalies = [
    {
      id: 'ANO-001', circuit: 'SECURITE', motif: 'Câble nu', entityId: 'SUP-GDW-101', posteId: 'PST-DKR-003', departId: 'DEP-DKR-003-D1',
      delegation: 'Dakar', lat: 14.7734, lon: -17.3908, statut: 'Ouverte', createdAt: '2026-12-16T10:20:00.000Z',
      echeance: '2026-12-18T10:20:00.000Z', observation: 'Isolant détérioré sur portée aérienne à hauteur de traversée piétonne. Périmètre photographié sans contact.',
      photoId: makeAnomPhoto('ANO-001', 'Dakar', 'PST-DKR-003', 'DEP-DKR-003-D1', 'Câble nu', 14.7734, -17.3908, '#dc2626'),
    },
    {
      id: 'ANO-002', circuit: 'COMMERCIAL', motif: 'Compteur sans scellé', entityId: 'CPT-DKR-204', posteId: 'PST-DKR-001', departId: 'DEP-DKR-001-D2',
      delegation: 'Dakar', lat: 14.684, lon: -17.448, statut: 'Transmise Senelec', createdAt: '2026-12-16T11:05:00.000Z',
      echeance: '2026-12-31T11:05:00.000Z', observation: 'Capot cache-bornes dépourvu de scellé officiel Senelec. Constat visuel strict.',
      photoId: makeAnomPhoto('ANO-002', 'Dakar', 'PST-DKR-001', 'DEP-DKR-001-D2', 'Compteur sans scellé', 14.684, -17.448, '#d97706'),
    },
    {
      id: 'ANO-003', circuit: 'RESEAU', motif: 'Équipement vétuste', entityId: 'PST-DRCO-001', posteId: 'PST-DRCO-001', departId: 'DEP-DRCO-001-D1',
      delegation: 'DRCO', lat: 14.791, lon: -16.9355, statut: 'Ouverte', createdAt: '2026-12-15T14:40:00.000Z',
      echeance: '2026-12-30T14:40:00.000Z', observation: 'Corrosion avancée sur ferrure support H61 et porte tableau T4800.',
      photoId: makeAnomPhoto('ANO-003', 'DRCO', 'PST-DRCO-001', 'DEP-DRCO-001-D1', 'Équipement vétuste', 14.791, -16.9355, '#1d4ed8'),
    },
    {
      id: 'ANO-004', circuit: 'SECURITE', motif: 'Poteau endommagé', entityId: 'SUP-ZIG-101', posteId: 'PST-DRS-001', departId: 'DEP-DRS-001-D1',
      delegation: 'DRS', lat: 12.566, lon: -16.2712, statut: 'Ouverte', createdAt: '2026-12-16T08:30:00.000Z',
      echeance: '2026-12-18T08:30:00.000Z', observation: 'Base de poteau bois traité fissurée avec forte inclinaison (~12°). Urgence 48h.',
      photoId: makeAnomPhoto('ANO-004', 'DRS', 'PST-DRS-001', 'DEP-DRS-001-D1', 'Poteau endommagé', 12.566, -16.2712, '#dc2626'),
    },
    {
      id: 'ANO-005', circuit: 'RESEAU', motif: 'Chute de tension (> 700 m)', entityId: 'DEP-DKR-001-D2', posteId: 'PST-DKR-001', departId: 'DEP-DKR-001-D2',
      delegation: 'Dakar', lat: 14.6844, lon: -17.4461, statut: 'Ouverte', createdAt: '2026-12-16T15:10:00.000Z',
      echeance: '2026-12-31T15:10:00.000Z', observation: 'Longueur totale > 900 m cumulée avec déséquilibre phase L1 prononcé.',
      photoId: makeAnomPhoto('ANO-005', 'Dakar', 'PST-DKR-001', 'DEP-DKR-001-D2', 'Chute tension > 700m', 14.6844, -17.4461, '#1d4ed8'),
    },
  ];

  const reserves = [
    { id: 'RES-2026-01', delegation: 'Dakar', lot: 'Lot DKR-M5-03', niveau: 'N2 (Senelec)', motif: 'Harmonisation 2 n° compteurs Woyofal en doublon (Médina / Guédiawaye)', joursOuvresEcoules: 6, statut: 'Ouverte', responsable: 'SUP-01 · Mamadou Diop' },
    { id: 'RES-2026-02', delegation: 'DRCO', lot: 'Lot DRCO-M5-01', niveau: 'N2 (Senelec)', motif: 'Reprise GPS < 5 m sur tronçon Randoulène Sud', joursOuvresEcoules: 9, statut: 'Ouverte', responsable: 'SUP-05 · Cheikh Tidiane Ba' },
    { id: 'RES-2026-03', delegation: 'DRCE', lot: 'Lot DRCE-M5-02', niveau: 'N3 (DSI SIG)', motif: 'Alignement nommage manifeste photos H2MC', joursOuvresEcoules: 4, statut: 'Levée', responsable: 'SUP-06 · Khady Mbaye' },
    { id: 'RES-2026-04', delegation: 'DRS', lot: 'Lot DRS-M5-01', niveau: 'N2 (Senelec)', motif: 'Complément photo plaque signalétique compteur Boucotte', joursOuvresEcoules: 11, statut: 'Ouverte', responsable: 'SUP-10 · Ndeye Aminata Sy' },
    { id: 'RES-2026-05', delegation: 'DRN', lot: 'Lot DRN-M5-01', niveau: 'N3 (DSI SIG)', motif: 'Validation source_geometrie plan as-built Sor', joursOuvresEcoules: 3, statut: 'Levée', responsable: 'SUP-08 · Mariama Diallo' },
  ];

  return {
    entities,
    photos,
    anomalies,
    reserves,
    syncQueue: [
      { id: 'SQ-1', type: 'CREATE', target: 'CPT-DKR-206', summary: 'Création compteur Woyofal 04128952006 (Dakar)', timestamp: '2026-12-16T15:18:00.000Z' },
      { id: 'SQ-2', type: 'ANOMALIE', target: 'ANO-005', summary: 'Signalement Réseau (15j) sur DEP-DKR-001-D2', timestamp: '2026-12-16T15:20:00.000Z' },
    ],
    lastSyncAt: '2026-12-16T14:30:00.000Z',
    hse: {
      validated: false,
      validatedAt: null,
      equipeCode: 'EQ-DEP-DKR-014',
      monteurNom: 'Modou Dieng',
      habilitation: 'B1V / BR',
      agentNom: 'Aïssatou Kane',
      checked: {},
    },
    n1Validations: {
      DRCE: {
        validated: true,
        validatedAt: '2026-12-16T12:00:00.000Z',
        supervisor: 'SUP-06 · Khady Mbaye (PROQUELEC)',
        comment: 'Lot Kaolack Kasnack conforme Q01–Q08. Autorisé pour export staging ArcGIS Senelec (N2/N3).',
      },
    },
    arcgisLogs: [
      {
        id: 'LOG-1',
        timestamp: '2026-12-16T08:00:00.000Z',
        direction: 'Senelec → App',
        status: 'Succès',
        detail: 'Initialisation référentiel staging (7 postes HTA/BT démo répartis sur 5 délégations).',
      },
      {
        id: 'LOG-2',
        timestamp: '2026-12-16T12:02:00.000Z',
        direction: 'App → Senelec',
        status: 'Prêt N1',
        detail: 'Lot DRCE validé par SUP-06 PROQUELEC — éligible export GeoJSON RFC 7946 / H2MC.',
      },
    ],
  };
}

/* ============================================================================
 * 5. SOUS-COMPOSANTS INTERNES (INTÉGRÉS DANS App.jsx — FICHIER UNIQUE)
 * ========================================================================== */

function PhotoField({
  photo,
  expectedFileName,
  onCaptureSimulated,
  onUploadFile,
  onRemove,
  label = 'Photo terrain obligatoire',
  compact = false,
}) {
  const inputRef = useRef(null);
  return (
    <div className="rounded-xl border border-slate-300 bg-slate-50 p-3 sl-muted">
      <div className="flex items-center justify-between gap-2 mb-2">
        <span className="text-xs font-bold uppercase tracking-wide text-slate-700 flex items-center gap-1.5">
          <Camera className="w-3.5 h-3.5" />
          {label}
        </span>
        {photo ? (
          <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300">
            <CheckCircle2 className="w-3 h-3" /> Présente
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-red-100 text-red-800 border border-red-300">
            <AlertTriangle className="w-3 h-3" /> Manquante
          </span>
        )}
      </div>

      {photo ? (
        <div className="space-y-2">
          <div className="relative rounded-lg overflow-hidden border border-slate-300 bg-slate-900">
            <img
              src={photo.dataUrl}
              alt={photo.fileName}
              className={`w-full object-cover ${compact ? 'h-28' : 'h-36'}`}
            />
            {onRemove && (
              <button
                type="button"
                onClick={onRemove}
                className="absolute top-1.5 right-1.5 p-1.5 rounded-lg bg-slate-900/80 text-white hover:bg-red-600 transition"
                title="Supprimer la photo"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <p className="text-[10px] font-mono text-slate-600 break-all bg-white px-2 py-1 rounded border border-slate-200">
            {photo.fileName}
          </p>
        </div>
      ) : (
        <p className="text-[11px] font-mono text-slate-500 break-all mb-2">
          Nommage : {expectedFileName}
        </p>
      )}

      <div className="grid grid-cols-2 gap-2 mt-2">
        <button
          type="button"
          onClick={onCaptureSimulated}
          className="min-h-[42px] px-2.5 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition sl-primary-btn"
        >
          <Camera className="w-4 h-4 shrink-0" />
          <span>{photo ? 'Reprendre (sim.)' : 'Capturer (sim.)'}</span>
        </button>
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="min-h-[42px] px-2.5 py-2 rounded-lg bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 text-xs font-bold flex items-center justify-center gap-1.5 transition"
        >
          <Upload className="w-4 h-4 shrink-0" />
          <span>Caméra / Fichier</span>
        </button>
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = () => {
              if (typeof reader.result === 'string') onUploadFile(reader.result);
            };
            reader.readAsDataURL(file);
            e.target.value = '';
          }}
        />
      </div>
    </div>
  );
}

function PhaseBalanceCard({ depart, eng, onAdjustLength, compact = false }) {
  if (!depart || !eng) return null;
  const maxBar = Math.max(1, eng.phases.L1, eng.phases.L2, eng.phases.L3, eng.phases.Triphasé);
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm sl-card space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
            <Gauge className="w-3.5 h-3.5 text-blue-700" />
            Équilibrage phases & chute de tension
          </p>
          <p className="text-xs font-bold text-slate-900 mt-0.5 truncate">{depart.label}</p>
        </div>
        <span
          className={`text-[11px] font-bold px-2 py-0.5 rounded-full border shrink-0 ${
            eng.etatEquilibre === 'Critique'
              ? 'bg-red-100 text-red-800 border-red-300'
              : eng.etatEquilibre === 'À surveiller'
              ? 'bg-amber-100 text-amber-800 border-amber-300'
              : 'bg-emerald-100 text-emerald-800 border-emerald-300'
          }`}
        >
          {eng.etatEquilibre} {eng.totalMono >= 2 ? `(${eng.desequilibrePct}%)` : ''}
        </span>
      </div>

      {eng.alerteLongueur && (
        <div className="rounded-lg bg-red-50 border-2 border-red-500 p-2.5 flex items-start gap-2 text-red-900">
          <AlertOctagon className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
          <div className="text-xs leading-snug">
            <p className="font-extrabold">ALERTE CHUTE DE TENSION (&gt; 700 m)</p>
            <p>
              Longueur départ <strong>{eng.longueurTotaleM} m</strong> (ΔU indicatif ≈{' '}
              <strong>{eng.deltaUPct} %</strong> sur {eng.mainSection}).
            </p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded-lg bg-slate-50 border border-slate-200 p-2 sl-muted">
          <p className="text-[10px] font-bold uppercase text-slate-500">Longueur</p>
          <p className={`text-sm font-extrabold font-mono ${eng.alerteLongueur ? 'text-red-700' : 'text-slate-900'}`}>
            {eng.longueurTotaleM} m
          </p>
          <p className="text-[10px] text-slate-500">
            {eng.estAjustee ? `Ajustée (auto ${eng.longueurAutoM}m)` : 'Auto Haversine'}
          </p>
        </div>
        <div className="rounded-lg bg-slate-50 border border-slate-200 p-2 sl-muted" title={`Estimation triphasée 400 V sur charge répartie (réf. ${eng.courantEstimeA} A)`}>
          <p className="text-[10px] font-bold uppercase text-slate-500">ΔU indicatif</p>
          <p className={`text-sm font-extrabold font-mono ${eng.deltaUPct > 5 ? 'text-red-700' : 'text-slate-900'}`}>
            {eng.deltaUPct} %
          </p>
          <p className="text-[10px] text-slate-500 truncate">{eng.mainSection}</p>
        </div>
        <div className="rounded-lg bg-slate-50 border border-slate-200 p-2 sl-muted">
          <p className="text-[10px] font-bold uppercase text-slate-500">Clients</p>
          <p className="text-sm font-extrabold font-mono text-slate-900">{eng.nbCompteurs}</p>
          <p className="text-[10px] text-slate-500 capitalize">{eng.modeGlobal}</p>
        </div>
      </div>

      <div className="space-y-1.5">
        {PHASES.map((ph) => {
          const count = eng.phases[ph];
          const pct = Math.round((count / maxBar) * 100);
          return (
            <div key={ph} className="flex items-center gap-2 text-xs">
              <span
                className="w-16 font-bold text-[11px] flex items-center gap-1"
                style={{ color: PHASE_COLORS[ph] }}
              >
                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: PHASE_COLORS[ph] }} />
                {ph === 'Triphasé' ? 'Tri' : ph}
              </span>
              <div className="flex-1 h-2.5 bg-slate-100 rounded-full overflow-hidden border border-slate-200">
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{ width: `${count > 0 ? Math.max(10, pct) : 0}%`, backgroundColor: PHASE_COLORS[ph] }}
                />
              </div>
              <span className="w-7 text-right font-mono font-bold text-slate-800">{count}</span>
            </div>
          );
        })}
      </div>

      <div className="flex items-center justify-between gap-2 text-[11px] pt-1 border-t border-slate-100">
        <span className="text-slate-600">
          Phase conseillée (prochain mono) :{' '}
          <strong className="px-1.5 py-0.5 rounded text-white" style={{ backgroundColor: PHASE_COLORS[eng.phaseRecommandee] }}>
            {eng.phaseRecommandee}
          </strong>
        </span>
        {!compact && onAdjustLength && (
          <label className="flex items-center gap-1 text-slate-600">
            <span>Ajust. (m):</span>
            <input
              type="number"
              min="0"
              placeholder={String(eng.longueurAutoM)}
              value={depart.attrs?.longueurAjusteeM || ''}
              onChange={(e) => onAdjustLength(depart.id, Number(e.target.value) || 0)}
              className="w-16 px-1.5 py-0.5 text-xs font-mono border border-slate-300 rounded bg-white"
            />
          </label>
        )}
      </div>
    </div>
  );
}

function FieldMap({
  entities,
  entityMap,
  anomalies,
  selectedEntityId,
  selectedDepartId,
  onSelectEntity,
  captureMode,
  draftCoords,
  onMapClick,
  onFinishDraft,
  onCancelCapture,
  isOnline,
  sunlightMode,
  mapViewRef,
  flyTarget,
  layoutTick,
  errorEntityIds,
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const layersRef = useRef({});
  const tileGroupRef = useRef(null);
  const [basemap, setBasemap] = useState(() => mapViewRef.current?.basemap || 'plan');
  const [showLegend, setShowLegend] = useState(false);
  const [presetId, setPresetId] = useState(() => mapViewRef.current?.presetId || 'dakar_medina');
  const [currentZoom, setCurrentZoom] = useState(() => mapViewRef.current?.zoom || 16);
  const [planProviderIdx, setPlanProviderIdx] = useState(0);
  const [tileOfflineFallback, setTileOfflineFallback] = useState(false);
  const [layerVis, setLayerVis] = useState({
    reseau: true,
    branchements: true,
    supports: true,
    compteurs: true,
    postes: true,
    anomalies: true,
    annexes: true,
  });

  const onMapClickRef = useRef(onMapClick);
  const onSelectRef = useRef(onSelectEntity);
  useEffect(() => {
    onMapClickRef.current = onMapClick;
  }, [onMapClick]);
  useEffect(() => {
    onSelectRef.current = onSelectEntity;
  }, [onSelectEntity]);

  useEffect(() => {
    mapViewRef.current = { ...(mapViewRef.current || {}), basemap };
  }, [basemap, mapViewRef]);

  // Initialisation Leaflet + nettoyage strict au démontage + ResizeObserver
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return undefined;

    const initial = mapViewRef.current || { center: [14.6845, -17.4505], zoom: 16 };
    const map = L.map(el, {
      center: initial.center,
      zoom: initial.zoom,
      minZoom: 6,
      maxZoom: 20,
      zoomControl: false,
      preferCanvas: true,
    });
    L.control.zoom({ position: 'bottomright' }).addTo(map);
    L.control.scale({ position: 'bottomleft', imperial: false, metric: true }).addTo(map);

    // Couche grille vectorielle hors-ligne WGS84
    const OfflineGrid = L.GridLayer.extend({
      createTile(coords) {
        const tile = document.createElement('canvas');
        const size = this.getTileSize();
        tile.width = size.x;
        tile.height = size.y;
        const ctx = tile.getContext('2d');
        if (!ctx) return tile;
        const isSun = document.documentElement.querySelector('.sunlight-mode') !== null;
        ctx.fillStyle = isSun ? '#ffffff' : '#e8eef5';
        ctx.fillRect(0, 0, size.x, size.y);
        ctx.strokeStyle = isSun ? '#cbd5e1' : '#cbd5e1';
        ctx.lineWidth = isSun ? 1 : 0.75;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(size.x, 0);
        ctx.moveTo(0, 0);
        ctx.lineTo(size.x, size.y);
        ctx.stroke();
        ctx.strokeStyle = isSun ? '#e2e8f0' : '#dbe3ec';
        ctx.lineWidth = 0.5;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(size.x / 2, 0);
        ctx.lineTo(size.x / 2, size.y);
        ctx.moveTo(0, size.y / 2);
        ctx.lineTo(size.x, size.y / 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = isSun ? '#475569' : '#94a3b8';
        ctx.font = '9px monospace';
        ctx.fillText(`z${coords.z} ${coords.x}/${coords.y}`, 6, 13);
        return tile;
      },
    });
    const offlineGrid = new OfflineGrid({ zIndex: 1 }).addTo(map);

    // Fond vectoriel Sénégal (contour + labels villes affiché uniquement en mode hors-ligne / repli)
    const senegalGroup = L.layerGroup();
    L.polygon(SENEGAL_OUTLINE, {
      color: '#64748b',
      weight: 1.5,
      fillColor: '#f8fafc',
      fillOpacity: 0.72,
      interactive: false,
    }).addTo(senegalGroup);

    const cityLabels = [
      ['DAKAR', 14.716, -17.46],
      ['THIÈS (DRCO)', 14.79, -16.93],
      ['KAOLACK (DRCE)', 14.15, -16.07],
      ['SAINT-LOUIS (DRN)', 16.02, -16.49],
      ['ZIGUINCHOR (DRS)', 12.56, -16.27],
    ];
    cityLabels.forEach(([name, lat, lon]) => {
      L.marker([lat, lon], {
        interactive: false,
        icon: L.divIcon({
          className: 'rgcs-div-icon',
          html: `<div style="transform:translate(-50%,-150%);white-space:nowrap;font-size:10px;font-weight:800;letter-spacing:0.06em;color:#334155;background:rgba(255,255,255,0.88);padding:1px 6px;border-radius:4px;border:1px solid #cbd5e1;">${name}</div>`,
        }),
      }).addTo(senegalGroup);
    });

    layersRef.current = {
      offlineGrid,
      senegalGroup,
      lines: L.layerGroup().addTo(map),
      branches: L.layerGroup().addTo(map),
      markers: L.layerGroup().addTo(map),
      anomalies: L.layerGroup().addTo(map),
      draft: L.layerGroup().addTo(map),
    };

    map.on('click', (e) => {
      onMapClickRef.current?.(e.latlng.lat, e.latlng.lng);
    });

    const syncViewport = () => {
      const c = map.getCenter();
      const z = map.getZoom();
      setCurrentZoom(z);
      const matched = MAP_PRESETS.find(
        (p) => Math.abs(p.zoom - z) <= 1 && Math.abs(p.center[0] - c.lat) < (z <= 8 ? 1.5 : 0.03) && Math.abs(p.center[1] - c.lng) < (z <= 8 ? 1.5 : 0.03)
      );
      const nextPreset = matched ? matched.id : 'custom';
      setPresetId(nextPreset);
      mapViewRef.current = { ...(mapViewRef.current || {}), center: [c.lat, c.lng], zoom: z, presetId: nextPreset };
    };
    map.on('moveend zoomend', syncViewport);

    mapRef.current = map;

    const ro = new ResizeObserver(() => {
      map.invalidateSize({ animate: false });
    });
    ro.observe(el);

    const t = setTimeout(() => map.invalidateSize({ animate: false }), 150);

    return () => {
      clearTimeout(t);
      ro.disconnect();
      map.remove();
      mapRef.current = null;
      tileGroupRef.current = null;
    };
  }, [mapViewRef]);

  // Recalcul taille lors de changements d'onglet / tiroirs / modales
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;
    const raf = requestAnimationFrame(() => map.invalidateSize({ animate: false }));
    const t = setTimeout(() => map.invalidateSize({ animate: false }), 240);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(t);
    };
  }, [layoutTick, sunlightMode]);

  // Redessin fond grille en mode plein soleil
  useEffect(() => {
    if (layersRef.current.offlineGrid && mapRef.current) {
      layersRef.current.offlineGrid.redraw();
    }
  }, [sunlightMode]);

  // Affichage du fond vectoriel Sénégal uniquement hors-ligne ou en repli tuiles
  useEffect(() => {
    const map = mapRef.current;
    const sg = layersRef.current.senegalGroup;
    if (!map || !sg) return;
    const showOffline = !isOnline || basemap === 'offline' || tileOfflineFallback;
    if (showOffline && !map.hasLayer(sg)) sg.addTo(map);
    else if (!showOffline && map.hasLayer(sg)) map.removeLayer(sg);
  }, [isOnline, basemap, tileOfflineFallback]);

  // Gestion fond de carte (Esri ArcGIS World Street Map / World Imagery + labels / Hors-ligne)
  // Évite tile.openstreetmap.org qui renvoie HTTP 403 dans les environnements proxifiés
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileGroupRef.current) {
      map.removeLayer(tileGroupRef.current);
      tileGroupRef.current = null;
    }
    setTileOfflineFallback(false);

    if (!isOnline || basemap === 'offline') {
      return;
    }

    const planProviders = [
      {
        url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
        attribution: 'Tiles &copy; Esri &mdash; ArcGIS World Street Map',
      },
      {
        url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
        attribution: 'Tiles &copy; Esri &mdash; ArcGIS World Topo Map',
      },
    ];

    const group = L.layerGroup();
    let errorCount = 0;

    if (basemap === 'satellite') {
      const imgLayer = L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        {
          maxNativeZoom: 18,
          maxZoom: 20,
          attribution: 'Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics',
          errorTileUrl: TRANSPARENT_TILE,
          zIndex: 2,
          opacity: sunlightMode ? 0.9 : 1,
        }
      );
      imgLayer.on('tileerror', () => {
        errorCount += 1;
        if (errorCount >= 3) setTileOfflineFallback(true);
      });
      imgLayer.addTo(group);

      // Surcouche noms de lieux & routes pour repérage terrain sur satellite
      L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
        { maxNativeZoom: 18, maxZoom: 20, errorTileUrl: TRANSPARENT_TILE, zIndex: 3, opacity: 0.9 }
      ).addTo(group);
      L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}',
        { maxNativeZoom: 18, maxZoom: 20, errorTileUrl: TRANSPARENT_TILE, zIndex: 3, opacity: 0.6 }
      ).addTo(group);
    } else {
      const provider = planProviders[Math.min(planProviderIdx, planProviders.length - 1)];
      const tl = L.tileLayer(provider.url, {
        maxNativeZoom: 18,
        maxZoom: 20,
        attribution: provider.attribution,
        errorTileUrl: TRANSPARENT_TILE,
        zIndex: 2,
        opacity: sunlightMode ? 0.88 : 1,
      });
      tl.on('tileerror', () => {
        errorCount += 1;
        if (errorCount === 3) {
          if (planProviderIdx < planProviders.length - 1) {
            setPlanProviderIdx((i) => i + 1);
          } else {
            setTileOfflineFallback(true);
          }
        }
      });
      tl.addTo(group);
    }

    group.addTo(map);
    tileGroupRef.current = group;
  }, [basemap, isOnline, sunlightMode, planProviderIdx]);

  // Déplacement ciblé (clic erreur N1, sélection poste/ville)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !flyTarget) return;
    if (flyTarget.bounds) {
      map.fitBounds(flyTarget.bounds, { padding: [50, 50], maxZoom: 17 });
    } else if (Number.isFinite(flyTarget.lat) && Number.isFinite(flyTarget.lon)) {
      map.flyTo([flyTarget.lat, flyTarget.lon], flyTarget.zoom || 17, { duration: 0.45 });
    }
  }, [flyTarget]);

  // Rendu symbologie SIG (lignes continues aérien / pointillées souterrain, branchements auto, marqueurs)
  useEffect(() => {
    const map = mapRef.current;
    const { lines, branches, markers, anomalies: anomGroup } = layersRef.current;
    if (!map || !lines) return;

    lines.clearLayers();
    branches.clearLayers();
    markers.clearLayers();
    anomGroup.clearLayers();

    // Couleur par départ
    const departColorMap = new Map();
    let dIdx = 0;
    entities.forEach((e) => {
      if (e.type === 'DEPART_BT') {
        departColorMap.set(e.code || e.id, e.attrs?.color || DEPART_COLORS[dIdx % DEPART_COLORS.length]);
        dIdx += 1;
      }
    });

    const getColorForEntity = (e) => {
      const fk = resolveFKChain(e, entityMap);
      if (fk.ID_DEPART && departColorMap.has(fk.ID_DEPART)) return departColorMap.get(fk.ID_DEPART);
      return OBJECT_TYPE_MAP[e.type]?.color || '#1d4ed8';
    };

    // 1. Tronçons BT (continu = aérien, pointillé = souterrain) — masqués au dézoom national (< 11)
    if (layerVis.reseau && currentZoom >= 11) {
      entities
        .filter((e) => e.type === 'TRONCON_BT' && Array.isArray(e.coords) && e.coords.length >= 2)
        .forEach((trc) => {
          const fk = resolveFKChain(trc, entityMap);
          const color = getColorForEntity(trc);
          const isSub = trc.attrs?.modePose === 'souterrain';
          const isSelected = trc.id === selectedEntityId || (selectedDepartId && fk.ID_DEPART === selectedDepartId);
          const poly = L.polyline(trc.coords, {
            color: sunlightMode ? '#000000' : color,
            weight: isSelected ? 6 : 4,
            opacity: isSelected ? 1 : 0.9,
            dashArray: isSub ? '10, 7' : null,
            lineCap: 'round',
          });
          poly.bindTooltip(
            `<strong>${trc.code}</strong> · ${trc.attrs?.modePose || 'aérien'} · ${trc.attrs?.section || ''} (${Math.round(polylineLengthMeters(trc.coords))} m)<br/>Source : ${trc.attrs?.sourceGeometrie || 'relevé'}`,
            { sticky: true }
          );
          poly.on('click', (ev) => {
            if (!captureMode) {
              L.DomEvent.stopPropagation(ev);
              onSelectRef.current?.(trc.id);
            }
          });
          poly.addTo(lines);
          if (sunlightMode) {
            L.polyline(trc.coords, {
              color,
              weight: isSelected ? 3.5 : 2.5,
              dashArray: isSub ? '10, 7' : null,
              interactive: false,
            }).addTo(lines);
          }
        });
    }

    // 2. Branchements automatiques (chaque compteur relié à son support/coffret parent) — masqués au dézoom (< 14)
    if (layerVis.branchements && currentZoom >= 14) {
      entities
        .filter((e) => e.type === 'COMPTEUR')
        .forEach((cpt) => {
          const anchor = getNearestAttachmentSupport(cpt, entityMap);
          if (!anchor || !Number.isFinite(anchor.lat)) return;
          const color = getColorForEntity(cpt);
          const isSel = cpt.id === selectedEntityId;
          const line = L.polyline(
            [
              [anchor.lat, anchor.lon],
              [cpt.lat, cpt.lon],
            ],
            {
              color: errorEntityIds.has(cpt.id) ? '#dc2626' : color,
              weight: isSel ? 3 : 1.75,
              opacity: isSel ? 1 : 0.72,
              dashArray: '3, 4',
              interactive: false,
            }
          );
          line.addTo(branches);
        });
    }

    // 3. Points SIG (désencombrement automatique à l'échelle nationale < z12 : seuls les Postes HTA/BT restent affichés)
    entities.forEach((e) => {
      if (e.type === 'TRONCON_BT' || e.type === 'DEPART_BT' || e.type === 'BRANCHEMENT' || e.type === 'PDL') return;
      if (currentZoom < 12 && e.type !== 'POSTE_HTA_BT') return;
      if (e.type === 'POSTE_HTA_BT' && !layerVis.postes) return;
      if ((e.type === 'TRANSFORMATEUR' || e.type === 'TABLEAU_BT' || e.type === 'ECLAIRAGE_PUBLIC' || e.type === 'SOURCE_ISOLEE') && !layerVis.annexes) return;
      if ((e.type === 'SUPPORT_NICHE' || e.type === 'COFFRET') && !layerVis.supports) return;
      if (e.type === 'COMPTEUR' && !layerVis.compteurs) return;
      if (!Number.isFinite(e.lat) || !Number.isFinite(e.lon)) return;

      const isSel = e.id === selectedEntityId;
      const hasErr = errorEntityIds.has(e.id);
      const depColor = getColorForEntity(e);
      let html = '';
      let size = [22, 22];

      if (e.type === 'POSTE_HTA_BT') {
        const s = currentZoom < 10 ? 26 : 32;
        size = [s, s];
        const border = isSel ? '#facc15' : hasErr ? '#dc2626' : '#ffffff';
        html = `<div style="width:${s}px;height:${s}px;border-radius:7px;background:#0f172a;border:3px solid ${border};box-shadow:0 3px 8px rgba(0,0,0,0.4);display:flex;align-items:center;justify-content:center;color:#facc15;font-weight:900;font-size:${currentZoom < 10 ? 11 : 13}px;">⚡</div>`;
      } else if (e.type === 'SUPPORT_NICHE') {
        size = [16, 16];
        const isNiche = String(e.attrs?.typologie || '').toLowerCase().includes('niche');
        html = `<div style="width:16px;height:16px;border-radius:${isNiche ? '3px' : '999px'};background:#ffffff;border:3.5px solid ${hasErr ? '#dc2626' : depColor};box-shadow:0 1px 4px rgba(0,0,0,0.35);${isSel ? 'outline:3px solid #facc15;' : ''}"></div>`;
      } else if (e.type === 'COFFRET') {
        size = [18, 18];
        html = `<div style="width:18px;height:18px;border-radius:4px;background:#d97706;border:2px solid ${isSel ? '#000' : '#fff'};color:#fff;font-size:9px;font-weight:900;display:flex;align-items:center;justify-content:center;box-shadow:0 1px 4px rgba(0,0,0,0.35);">C</div>`;
      } else if (e.type === 'COMPTEUR') {
        size = [20, 20];
        const phColor = PHASE_COLORS[e.attrs?.phase] || '#059669';
        const phTxt = e.attrs?.phase === 'Triphasé' ? '3φ' : e.attrs?.phase || '?';
        html = `<div style="width:20px;height:20px;border-radius:999px;background:${phColor};border:${hasErr ? '3px solid #dc2626' : '2px solid #ffffff'};color:#ffffff;font-size:8px;font-weight:900;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 5px rgba(0,0,0,0.4);${isSel ? 'transform:scale(1.25);outline:2px solid #0f172a;' : ''}${hasErr ? 'outline:2px solid #fef08a;' : ''}">${phTxt}</div>`;
      } else if (e.type === 'ECLAIRAGE_PUBLIC') {
        size = [18, 18];
        html = `<div style="width:18px;height:18px;border-radius:999px;background:#facc15;border:2px solid #0f172a;color:#0f172a;font-size:9px;font-weight:900;display:flex;align-items:center;justify-content:center;">E</div>`;
      } else if (e.type === 'SOURCE_ISOLEE') {
        size = [20, 20];
        html = `<div style="width:18px;height:18px;transform:rotate(45deg);border-radius:3px;background:#be185d;border:2px solid #fff;box-shadow:0 2px 4px rgba(0,0,0,0.35);"></div>`;
      } else {
        size = [14, 14];
        const def = OBJECT_TYPE_MAP[e.type];
        html = `<div style="width:14px;height:14px;border-radius:3px;background:${def?.color || '#475569'};border:1.5px solid #fff;color:#fff;font-size:8px;font-weight:800;display:flex;align-items:center;justify-content:center;">${def?.glyph || '•'}</div>`;
      }

      const marker = L.marker([e.lat, e.lon], {
        icon: L.divIcon({
          className: 'rgcs-div-icon',
          html,
          iconSize: size,
          iconAnchor: [size[0] / 2, size[1] / 2],
        }),
        zIndexOffset: e.type === 'POSTE_HTA_BT' ? 600 : isSel ? 500 : hasErr ? 400 : 100,
      });

      const sub =
        e.type === 'COMPTEUR'
          ? `${e.attrs?.typeCompteur || ''} · Phase ${e.attrs?.phase || '?'} · ±${e.precisionGps}m`
          : e.type === 'POSTE_HTA_BT'
          ? `${e.attrs?.typePoste || ''} · ${e.attrs?.puissanceKva || ''} kVA`
          : OBJECT_TYPE_MAP[e.type]?.label || e.type;
      marker.bindTooltip(
        `<div style="font-size:11px;"><strong>${e.label}</strong><div style="color:#475569;">${e.code} · ${sub}</div>${hasErr ? '<div style="color:#dc2626;font-weight:700;">⚠ Anomalie qualité N1</div>' : ''}</div>`,
        { direction: 'top', offset: [0, -10] }
      );
      marker.on('click', (ev) => {
        if (!captureMode) {
          L.DomEvent.stopPropagation(ev);
          if (e.type === 'POSTE_HTA_BT' && map.getZoom() < 12) {
            map.flyTo([e.lat, e.lon], 16, { duration: 0.45 });
          }
          onSelectRef.current?.(e.id);
        }
      });
      marker.addTo(markers);
    });

    // 4. Anomalies terrain (marqueurs pulsants)
    if (layerVis.anomalies) {
      anomalies
        .filter((a) => a.statut !== 'Résolue')
        .forEach((a) => {
          if (!Number.isFinite(a.lat) || !Number.isFinite(a.lon)) return;
          const circ = ANOMALY_CIRCUITS[a.circuit] || ANOMALY_CIRCUITS.RESEAU;
          const m = L.marker([a.lat, a.lon], {
            icon: L.divIcon({
              className: 'rgcs-div-icon',
              html: `<div style="position:relative;width:22px;height:22px;transform:translate(10px,-10px);">
                <span class="rgcs-anomaly-pulse" style="position:absolute;inset:0;border-radius:999px;background:${circ.color};"></span>
                <span style="position:relative;width:20px;height:20px;border-radius:999px;background:${circ.color};border:2px solid #fff;color:#fff;font-size:11px;font-weight:900;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 6px rgba(0,0,0,0.4);">!</span>
              </div>`,
              iconSize: [22, 22],
              iconAnchor: [11, 11],
            }),
            zIndexOffset: 700,
          });
          m.bindTooltip(
            `<div style="font-size:11px;"><strong style="color:${circ.color};">${circ.label.toUpperCase()} (${circ.delai})</strong><div>${a.motif} · ${a.entityId}</div></div>`,
            { direction: 'top' }
          );
          m.on('click', (ev) => {
            L.DomEvent.stopPropagation(ev);
            if (entityMap.has(a.entityId)) onSelectRef.current?.(a.entityId);
          });
          m.addTo(anomGroup);
        });
    }
  }, [entities, entityMap, anomalies, selectedEntityId, selectedDepartId, layerVis, captureMode, sunlightMode, errorEntityIds, currentZoom]);

  // Rendu tracé brouillon en cours (Tronçon BT / Branchement)
  useEffect(() => {
    const { draft } = layersRef.current;
    if (!draft) return;
    draft.clearLayers();
    if (!captureMode || !draftCoords.length) return;
    if (draftCoords.length >= 2) {
      L.polyline(draftCoords, { color: '#ef4444', weight: 4, dashArray: '6, 6' }).addTo(draft);
    }
    draftCoords.forEach((pt, idx) => {
      L.circleMarker(pt, { radius: 6, color: '#ffffff', weight: 2, fillColor: '#ef4444', fillOpacity: 1 })
        .bindTooltip(`Sommet ${idx + 1}`, { permanent: false })
        .addTo(draft);
    });
  }, [captureMode, draftCoords]);

  const handlePresetChange = (id) => {
    if (id === 'custom') return;
    setPresetId(id);
    const p = MAP_PRESETS.find((x) => x.id === id);
    if (p && mapRef.current) {
      mapRef.current.flyTo(p.center, p.zoom, { duration: 0.55 });
    }
  };

  const isLineCapture = captureMode && OBJECT_TYPE_MAP[captureMode.type]?.geom === 'LineString';

  return (
    <div className={`relative w-full h-full min-h-[380px] ${captureMode ? 'rgcs-capture-cursor' : ''}`}>
      <div ref={containerRef} className="w-full h-full" />

      {/* Bandeau guidage en mode capture carte (positionné en bas pour éviter tout chevauchement et faciliter la prise en main tablette) */}
      {captureMode && (
        <div className="absolute bottom-8 left-1/2 -translate-x-1/2 z-[20] max-w-[92%] rounded-xl bg-slate-900 text-white border-2 border-amber-400 shadow-2xl px-4 py-2.5 flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 text-xs sm:text-sm font-bold">
            <Crosshair className="w-4 h-4 text-amber-400 animate-pulse shrink-0" />
            <span>
              Mode saisie : <strong className="text-amber-300">{OBJECT_TYPE_MAP[captureMode.type]?.label}</strong> —{' '}
              {isLineCapture
                ? `Cliquez ${draftCoords.length === 0 ? 'au moins 2 points' : `(${draftCoords.length} pt${draftCoords.length > 1 ? 's' : ''}, ${Math.round(polylineLengthMeters(draftCoords))} m)`}`
                : 'Cliquez sur la carte pour placer le point'}
            </span>
          </div>
          <div className="flex items-center gap-2 ml-auto">
            {isLineCapture && (
              <button
                type="button"
                disabled={draftCoords.length < 2}
                onClick={onFinishDraft}
                className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-600 disabled:bg-slate-600 text-white text-xs font-extrabold flex items-center gap-1"
              >
                <Check className="w-3.5 h-3.5" /> Terminer tracé
              </button>
            )}
            <button
              type="button"
              onClick={onCancelCapture}
              className="px-3 py-1.5 rounded-lg bg-slate-700 hover:bg-red-600 text-white text-xs font-bold flex items-center gap-1"
            >
              <X className="w-3.5 h-3.5" /> Annuler
            </button>
          </div>
        </div>
      )}

      {/* Contrôles haut-gauche : saut géographique & fond de carte */}
      <div className="absolute top-3 left-3 z-[15] flex flex-wrap items-center gap-2 max-w-[calc(100%-64px)]">
        <div className="flex items-center bg-white/95 backdrop-blur border border-slate-300 rounded-xl shadow-md px-2 py-1 sl-card">
          <Compass className="w-4 h-4 text-blue-700 mr-1.5 shrink-0" />
          <select
            aria-label="Saut géographique"
            value={presetId}
            onChange={(e) => handlePresetChange(e.target.value)}
            className="text-xs font-bold text-slate-800 bg-transparent outline-none py-1 pr-1 max-w-[200px] sm:max-w-[240px]"
          >
            {presetId === 'custom' && (
              <option value="custom">Vue libre (zoom {currentZoom})</option>
            )}
            {MAP_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center bg-white/95 backdrop-blur border border-slate-300 rounded-xl shadow-md p-0.5 sl-card">
          {[
            { id: 'plan', label: 'Plan' },
            { id: 'satellite', label: 'Satellite' },
            { id: 'offline', label: 'Hors-ligne' },
          ].map((b) => {
            const activeBm = !isOnline ? 'offline' : basemap;
            return (
              <button
                key={b.id}
                type="button"
                onClick={() => {
                  if (b.id === 'plan') setPlanProviderIdx(0);
                  setBasemap(b.id);
                }}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition ${
                  activeBm === b.id
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                {b.label}
              </button>
            );
          })}
        </div>

        {(!isOnline || tileOfflineFallback || basemap === 'offline') && (
          <span className="px-2.5 py-1 rounded-lg bg-slate-900/90 text-amber-300 text-[10px] font-bold border border-amber-400/50 shadow">
            Fond local WGS84 actif
          </span>
        )}
      </div>

      {/* Bouton Couches & Légende SIG haut-droite */}
      <div className="absolute top-3 right-3 z-[15] flex flex-col items-end gap-2">
        <button
          type="button"
          onClick={() => setShowLegend((v) => !v)}
          className="min-h-[40px] px-3 py-2 rounded-xl bg-white/95 hover:bg-slate-50 border border-slate-300 shadow-md text-xs font-bold text-slate-800 flex items-center gap-1.5 sl-card"
        >
          <Layers className="w-4 h-4 text-blue-700" />
          <span className="hidden sm:inline">Couches & Légende</span>
        </button>

        {showLegend && (
          <div className="w-64 rounded-xl bg-white border border-slate-300 shadow-xl p-3 text-xs space-y-3 sl-card">
            <div>
              <p className="font-extrabold uppercase text-[10px] tracking-wider text-slate-500 mb-1.5">
                Visibilité des couches
              </p>
              <div className="grid grid-cols-1 gap-1">
                {[
                  ['postes', 'Postes HTA/BT'],
                  ['reseau', 'Tronçons & Départs BT'],
                  ['branchements', 'Lignes de branchement auto'],
                  ['supports', 'Supports / Niches & Coffrets'],
                  ['compteurs', 'Compteurs (phases L1/L2/L3)'],
                  ['annexes', 'Transfos, Tableaux, EP, Sources'],
                  ['anomalies', 'Anomalies / Fraudes actives'],
                ].map(([k, lbl]) => (
                  <label key={k} className="flex items-center gap-2 py-0.5 cursor-pointer font-medium text-slate-800">
                    <input
                      type="checkbox"
                      checked={layerVis[k]}
                      onChange={(e) => setLayerVis((prev) => ({ ...prev, [k]: e.target.checked }))}
                      className="rounded border-slate-400 text-blue-700"
                    />
                    {lbl}
                  </label>
                ))}
              </div>
            </div>
            <div className="border-t border-slate-200 pt-2 space-y-1.5">
              <p className="font-extrabold uppercase text-[10px] tracking-wider text-slate-500">
                Symbologie SIG Senelec
              </p>
              <div className="flex items-center gap-2">
                <span className="w-8 h-1 bg-blue-600 rounded" />
                <span>Réseau BT aérien (continu)</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-8 border-t-[3px] border-dashed border-amber-600" />
                <span>Réseau BT souterrain (pointillé)</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-8 border-t-2 border-dotted border-slate-600" />
                <span>Rattachement compteur → support</span>
              </div>
              <div className="flex items-center gap-2 pt-1 flex-wrap">
                {PHASES.map((ph) => (
                  <span key={ph} className="inline-flex items-center gap-1 text-[10px] font-bold">
                    <span className="w-3 h-3 rounded-full" style={{ backgroundColor: PHASE_COLORS[ph] }} />
                    {ph === 'Triphasé' ? '3φ' : ph}
                  </span>
                ))}
              </div>
              <div className="flex items-center gap-2 text-[10px] text-red-700 font-bold">
                <span className="w-3.5 h-3.5 rounded-full bg-red-600 text-white inline-flex items-center justify-center">!</span>
                <span>Anomalie / Fraude (constat)</span>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function CopilDashboard({ entities, anomalies, reserves, onResolveReserve, n1Validations }) {
  const [delegationFilter, setDelegationFilter] = useState('Toutes');
  const [metricA01, setMetricA01] = useState('postes');

  const delObj = delegationFilter === 'Toutes' ? null : DELEGATIONS.find((d) => d.code === delegationFilter);
  const sharePostes = delObj ? delObj.ciblePostes / 9789 : 1;
  const shareDeparts = delObj ? delObj.cibleDeparts / 34000 : 1;

  const totalCiblePostes = delObj ? delObj.ciblePostes : 9789;
  const totalCibleDeparts = delObj ? delObj.cibleDeparts : 34000;
  const eqPosteCount = delObj ? delObj.eqPoste : 18;
  const eqDepM5M9 = delObj ? delObj.eqDepartM5M9 : 120;
  const eqDepM10M12 = delObj ? delObj.eqDepartM10M12 : 138;
  const supCount = delObj ? delObj.superviseurs : 10;

  const monthlyData = useMemo(() => {
    return COPIL_MONTHLY_PLAN.map((m) => ({
      ...m,
      cibleP: Math.round(m.ciblePostes * sharePostes),
      capP: Math.round(m.capPostes * sharePostes),
      realP: Math.round(m.realPostes * sharePostes),
      cibleD: Math.round(m.cibleDeparts * shareDeparts),
      realD: Math.round(m.realDeparts * shareDeparts),
    }));
  }, [sharePostes, shareDeparts]);

  const maxBarVal = useMemo(() => {
    if (metricA01 === 'postes') return Math.max(100, ...monthlyData.map((m) => Math.max(m.cibleP, m.capP, m.realP)));
    return Math.max(100, ...monthlyData.map((m) => Math.max(m.cibleD, m.realD)));
  }, [monthlyData, metricA01]);

  const scopedAnomalies = useMemo(
    () => anomalies.filter((a) => delegationFilter === 'Toutes' || a.delegation === delegationFilter),
    [anomalies, delegationFilter]
  );
  const scopedReserves = useMemo(
    () => reserves.filter((r) => delegationFilter === 'Toutes' || r.delegation === delegationFilter),
    [reserves, delegationFilter]
  );
  const scopedEntities = useMemo(
    () => entities.filter((e) => delegationFilter === 'Toutes' || e.delegation === delegationFilter),
    [entities, delegationFilter]
  );

  const localPostes = scopedEntities.filter((e) => e.type === 'POSTE_HTA_BT').length;
  const localDeparts = scopedEntities.filter((e) => e.type === 'DEPART_BT').length;
  const localCompteurs = scopedEntities.filter((e) => e.type === 'COMPTEUR').length;
  const validatedLotsCount = Object.values(n1Validations).filter((v) => v?.validated).length;

  const avgProdPoste = delObj
    ? delObj.prodPosteJour
    : Number((DELEGATIONS.reduce((a, d) => a + d.prodPosteJour * d.eqPoste, 0) / 18).toFixed(2));
  const avgProdDepart = delObj
    ? delObj.prodDepartJour
    : Number((DELEGATIONS.reduce((a, d) => a + d.prodDepartJour * d.eqDepartM5M9, 0) / 120).toFixed(2));

  const m5Row = monthlyData[0];
  const m6Row = monthlyData[1];
  const cumulRealPostes = monthlyData.reduce((a, m) => a + m.realP, 0);
  const cumulRealDeparts = monthlyData.reduce((a, m) => a + m.realD, 0);

  return (
    <div className="space-y-5">
      {/* En-tête + filtre délégation */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-2xl p-4 shadow-sm sl-card">
        <div>
          <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
            <BarChart3 className="w-5 h-5 text-blue-700" />
            Pilotage Opérationnel COPIL — Campagne M5–M12 (8 mois)
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Indicateurs strictement techniques et opérationnels · <strong>26 jours ouvrés/mois</strong> · Aucune donnée financière exposée.
          </p>
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          {['Toutes', ...DELEGATIONS.map((d) => d.code)].map((code) => (
            <button
              key={code}
              type="button"
              onClick={() => setDelegationFilter(code)}
              className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold border transition ${
                delegationFilter === code
                  ? 'bg-slate-900 text-white border-slate-900 sl-primary-btn'
                  : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
              }`}
            >
              {code}
            </button>
          ))}
        </div>
      </div>

      {/* Cartes KPI nationales / filtrées */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm sl-card">
          <p className="text-[11px] font-bold uppercase text-slate-500">Périmètre Postes HTA/BT</p>
          <p className="text-2xl font-extrabold font-mono text-slate-900 mt-1">
            {totalCiblePostes.toLocaleString('fr-FR')}
          </p>
          <p className="text-xs text-slate-600 mt-1">
            Cumul campagne M5–M6 : <strong className="text-blue-700">{cumulRealPostes.toLocaleString('fr-FR')}</strong> ({Math.round((cumulRealPostes / totalCiblePostes) * 100)} %)
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">Base locale démo : {localPostes} poste(s)</p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm sl-card">
          <p className="text-[11px] font-bold uppercase text-slate-500">Périmètre Départs BT</p>
          <p className="text-2xl font-extrabold font-mono text-slate-900 mt-1">
            {totalCibleDeparts.toLocaleString('fr-FR')}
          </p>
          <p className="text-xs text-slate-600 mt-1">
            Cumul campagne M5–M6 : <strong className="text-emerald-700">{cumulRealDeparts.toLocaleString('fr-FR')}</strong> ({Math.round((cumulRealDeparts / totalCibleDeparts) * 100)} %)
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">Base locale : {localDeparts} départ(s) · {localCompteurs} compteurs</p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm sl-card">
          <p className="text-[11px] font-bold uppercase text-slate-500">Dispositif Équipes Terrain</p>
          <p className="text-2xl font-extrabold font-mono text-slate-900 mt-1">
            {eqPosteCount} <span className="text-sm font-sans font-bold text-slate-500">Poste</span> · {eqDepM5M9}→{eqDepM10M12}{' '}
            <span className="text-sm font-sans font-bold text-slate-500">Départ</span>
          </p>
          <p className="text-xs text-slate-600 mt-1">
            Renfort M10–M12 (+{eqDepM10M12 - eqDepM5M9} éq.) · <strong>{supCount}</strong> sup. PROQUELEC
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">Lots délégations validés N1 : {validatedLotsCount} / 5</p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm sl-card">
          <p className="text-[11px] font-bold uppercase text-slate-500">Anomalies & Réserves (Live)</p>
          <p className="text-2xl font-extrabold font-mono text-slate-900 mt-1">
            {scopedAnomalies.filter((a) => a.statut !== 'Résolue').length}{' '}
            <span className="text-sm font-sans font-bold text-red-600">anomalies</span>
          </p>
          <p className="text-xs text-slate-600 mt-1">
            Dont <strong className="text-red-700">{scopedAnomalies.filter((a) => a.circuit === 'SECURITE' && a.statut !== 'Résolue').length}</strong> urgence Sécurité 48h
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Réserves ouvertes : {scopedReserves.filter((r) => r.statut === 'Ouverte').length} (délai 10 j ouvrés)
          </p>
        </div>
      </div>

      {/* A01 + A03 */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* A01 */}
        <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 p-5 shadow-sm sl-card space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-extrabold text-slate-900">
                A01 — Avancement mensuel vs cible (M5–M12)
              </h3>
              <p className="text-xs text-slate-600">
                {metricA01 === 'postes'
                  ? `Pilote M5 (5 %) : ${m5Row.cibleP.toLocaleString('fr-FR')} postes · Régime croisière M6–M9 : ${m6Row.capP.toLocaleString('fr-FR')} postes/mois (${eqPosteCount} × 6 × 26 j)`
                  : `Pilote M5 (5 %) : ${m5Row.cibleD.toLocaleString('fr-FR')} départs · Montée en puissance jusqu'à ${eqDepM10M12} équipes en M10–M12`}
              </p>
            </div>
            <div className="flex rounded-xl bg-slate-100 p-1 border border-slate-200">
              <button
                type="button"
                onClick={() => setMetricA01('postes')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold ${
                  metricA01 === 'postes' ? 'bg-blue-700 text-white' : 'text-slate-700'
                }`}
              >
                Postes HTA/BT
              </button>
              <button
                type="button"
                onClick={() => setMetricA01('departs')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold ${
                  metricA01 === 'departs' ? 'bg-emerald-700 text-white' : 'text-slate-700'
                }`}
              >
                Départs BT
              </button>
            </div>
          </div>

          <div className="grid grid-cols-8 gap-2 sm:gap-3 items-end h-56 pt-6 pb-2 px-2 bg-slate-50 rounded-xl border border-slate-200 relative sl-muted">
            {monthlyData.map((m) => {
              const cible = metricA01 === 'postes' ? m.cibleP : m.cibleD;
              const real = metricA01 === 'postes' ? m.realP : m.realD;
              const hCible = Math.round((cible / maxBarVal) * 100);
              const hReal = Math.round((real / maxBarVal) * 100);
              return (
                <div key={m.mois} className="flex flex-col items-center h-full justify-end group">
                  <div className="text-[10px] font-mono font-bold text-slate-600 mb-1">
                    {real > 0 ? real.toLocaleString('fr-FR') : cible > 0 ? cible.toLocaleString('fr-FR') : '—'}
                  </div>
                  <div className="w-full max-w-[44px] flex-1 flex items-end justify-center gap-1">
                    <div
                      className="w-1/2 rounded-t bg-slate-300 border border-slate-400 transition-all"
                      style={{ height: `${cible > 0 ? Math.max(4, hCible) : 0}%` }}
                      title={`${m.mois} Cible : ${cible.toLocaleString('fr-FR')}`}
                    />
                    <div
                      className={`w-1/2 rounded-t transition-all ${
                        metricA01 === 'postes' ? 'bg-blue-700' : 'bg-emerald-600'
                      }`}
                      style={{ height: `${real > 0 ? Math.max(4, hReal) : 0}%` }}
                      title={`${m.mois} Réalisé (campagne) : ${real.toLocaleString('fr-FR')}`}
                    />
                  </div>
                  <div className="mt-1.5 text-center">
                    <p className="text-[11px] font-extrabold text-slate-900">{m.mois}</p>
                    <p className="text-[9px] text-slate-500 hidden sm:block truncate max-w-[60px]">{m.phase}</p>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
            <div className="flex items-center gap-4">
              <span className="inline-flex items-center gap-1.5 font-semibold">
                <span className="w-3 h-3 rounded bg-slate-300 border border-slate-400" /> Cible mensuelle
              </span>
              <span className="inline-flex items-center gap-1.5 font-semibold">
                <span className={`w-3 h-3 rounded ${metricA01 === 'postes' ? 'bg-blue-700' : 'bg-emerald-600'}`} /> Réalisé campagne (M5–M6 démo)
              </span>
            </div>
            {metricA01 === 'postes' && (
              <span className="text-[10px] text-slate-500">
                *M9 : capacité croisière 2 808 postes/mois plafonnée au solde cumulé de 9 789 postes.
              </span>
            )}
          </div>
        </div>

        {/* A03 */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm sl-card space-y-4">
          <div>
            <h3 className="text-sm font-extrabold text-slate-900">
              A03 — Productivité / équipe / jour
            </h3>
            <p className="text-xs text-slate-600">Base 26 jours ouvrés/mois</p>
          </div>

          <div className="space-y-3">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 sl-muted">
              <div className="flex items-center justify-between text-xs font-bold mb-1">
                <span>Équipes Poste ({eqPosteCount})</span>
                <span className={avgProdPoste >= 6 ? 'text-emerald-700' : 'text-amber-700'}>
                  {avgProdPoste} / 6,0 postes/j
                </span>
              </div>
              <div className="h-3 bg-slate-200 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full ${avgProdPoste >= 6 ? 'bg-emerald-600' : 'bg-amber-500'}`}
                  style={{ width: `${Math.min(100, Math.round((avgProdPoste / 6) * 100))}%` }}
                />
              </div>
              <p className="text-[10px] text-slate-500 mt-1">
                Cadence mensuelle : {Math.round(avgProdPoste * eqPosteCount * 26).toLocaleString('fr-FR')} postes/mois
              </p>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 sl-muted">
              <div className="flex items-center justify-between text-xs font-bold mb-1">
                <span>Équipes Départ ({eqDepM5M9} en M5–M9)</span>
                <span className={avgProdDepart >= 2 ? 'text-emerald-700' : 'text-amber-700'}>
                  {avgProdDepart} / 2,0 départs/j
                </span>
              </div>
              <div className="h-3 bg-slate-200 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full ${avgProdDepart >= 2 ? 'bg-emerald-600' : 'bg-amber-500'}`}
                  style={{ width: `${Math.min(100, Math.round((avgProdDepart / 2) * 100))}%` }}
                />
              </div>
              <p className="text-[10px] text-slate-500 mt-1">
                Cadence M5–M9 : {Math.round(avgProdDepart * eqDepM5M9 * 26).toLocaleString('fr-FR')} dép./mois
              </p>
            </div>
          </div>

          <div className="border-t border-slate-200 pt-3 space-y-1.5">
            <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
              Détail par délégation (Postes/j · Dép./j)
            </p>
            {DELEGATIONS.map((d) => (
              <div key={d.code} className="flex items-center justify-between text-xs py-1 border-b border-slate-100 last:border-0">
                <span className="font-bold text-slate-800">{d.code}</span>
                <div className="flex items-center gap-3 font-mono text-[11px]">
                  <span className={d.prodPosteJour >= 6 ? 'text-emerald-700 font-bold' : 'text-amber-700 font-bold'}>
                    {d.prodPosteJour.toFixed(1)} p/j
                  </span>
                  <span className={d.prodDepartJour >= 2 ? 'text-emerald-700 font-bold' : 'text-amber-700 font-bold'}>
                    {d.prodDepartJour.toFixed(2)} d/j
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Anomalies 3 circuits + Suivi des réserves (10 jours ouvrés) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm sl-card space-y-3">
          <h3 className="text-sm font-extrabold text-slate-900">
            Répartition anomalies (3 circuits Senelec)
          </h3>
          {Object.values(ANOMALY_CIRCUITS).map((c) => {
            const list = scopedAnomalies.filter((a) => a.circuit === c.id);
            const open = list.filter((a) => a.statut !== 'Résolue').length;
            const total = Math.max(1, scopedAnomalies.length);
            return (
              <div key={c.id} className={`rounded-xl border p-3 ${c.bgClass}`}>
                <div className="flex items-center justify-between">
                  <span className="font-extrabold text-xs">{c.label}</span>
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${c.badgeClass}`}>{c.delai}</span>
                </div>
                <div className="flex items-baseline justify-between mt-2">
                  <span className="text-xl font-extrabold font-mono">{list.length}</span>
                  <span className="text-[11px] font-semibold">
                    {open} ouverte(s) · {Math.round((list.length / total) * 100)} %
                  </span>
                </div>
                <div className="h-2 bg-white/70 rounded-full overflow-hidden mt-1.5">
                  <div className="h-full rounded-full" style={{ width: `${Math.round((list.length / total) * 100)}%`, backgroundColor: c.color }} />
                </div>
              </div>
            );
          })}
        </div>

        <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 p-5 shadow-sm sl-card space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-extrabold text-slate-900">
                Suivi des réserves N2 / N3 (délai contractuel : 10 jours ouvrés)
              </h3>
              <p className="text-xs text-slate-600">
                Contrôle de la levée des réserves avant réception définitive dans la géodatabase Senelec.
              </p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-[10px] uppercase text-slate-500">
                  <th className="py-2 pr-3">Réf. / Lot</th>
                  <th className="py-2 pr-3">DR</th>
                  <th className="py-2 pr-3">Motif de la réserve</th>
                  <th className="py-2 pr-3">Délai / 10 j</th>
                  <th className="py-2 pr-3">Statut</th>
                  <th className="py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {scopedReserves.map((r) => {
                  const isLate = r.statut === 'Ouverte' && r.joursOuvresEcoules > 10;
                  const isRisk = r.statut === 'Ouverte' && r.joursOuvresEcoules >= 8 && r.joursOuvresEcoules <= 10;
                  return (
                    <tr key={r.id} className="border-b border-slate-100 last:border-0">
                      <td className="py-2.5 pr-3">
                        <p className="font-mono font-bold text-slate-900">{r.id}</p>
                        <p className="text-[10px] text-slate-500">{r.lot} · {r.niveau}</p>
                      </td>
                      <td className="py-2.5 pr-3 font-bold">{r.delegation}</td>
                      <td className="py-2.5 pr-3 text-slate-700 max-w-[260px]">{r.motif}</td>
                      <td className="py-2.5 pr-3 font-mono font-bold">
                        <span className={isLate ? 'text-red-700' : isRisk ? 'text-amber-700' : 'text-slate-800'}>
                          {r.joursOuvresEcoules} / 10 j
                        </span>
                      </td>
                      <td className="py-2.5 pr-3">
                        {r.statut === 'Levée' ? (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">Levée</span>
                        ) : isLate ? (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-red-600 text-white">En retard</span>
                        ) : isRisk ? (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800">À risque</span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-blue-800">Dans les délais</span>
                        )}
                      </td>
                      <td className="py-2.5 text-right">
                        {r.statut === 'Ouverte' && (
                          <button
                            type="button"
                            onClick={() => onResolveReserve(r.id)}
                            className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold"
                          >
                            Marquer levée
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {scopedReserves.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-slate-500">
                      Aucune réserve enregistrée pour cette délégation.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}

function ArcGisConnector({
  entities,
  photos,
  anomalies,
  entityMap,
  n1Validations,
  arcgisLogs,
  onImportPostes,
  onSimulateRestSync,
  onPreviewGeoJson,
  onLogExport,
  isOnline,
}) {
  const [serviceUrl, setServiceUrl] = useState('https://sig.senelec.sn/server/rest/services/RGCS_BT_Staging/FeatureServer');
  const [token, setToken] = useState('ESRI-SENELEC-STAGING-DEMO-TOKEN-2026');
  const [selectedRefLayers, setSelectedRefLayers] = useState([0, 1, 2]);
  const [syncingRef, setSyncingRef] = useState(false);
  const [importFeedback, setImportFeedback] = useState(null);
  const fileInputRef = useRef(null);

  // Paramètres export
  const [exportDel, setExportDel] = useState('DRCE');
  const [exportGeom, setExportGeom] = useState('all');
  const [exportLayer, setExportLayer] = useState('ALL');
  const [onlyValidated, setOnlyValidated] = useState(true);
  const [csvSep, setCsvSep] = useState(';');

  const validatedDelegations = useMemo(
    () => DELEGATIONS.map((d) => d.code).filter((c) => n1Validations[c]?.validated),
    [n1Validations]
  );

  const exportableEntities = useMemo(() => {
    return entities.filter((e) => {
      if (onlyValidated && !n1Validations[e.delegation]?.validated) return false;
      if (exportDel !== 'ALL' && e.delegation !== exportDel) return false;
      return true;
    });
  }, [entities, onlyValidated, n1Validations, exportDel]);

  const exportableAnomalies = useMemo(() => {
    return anomalies.filter((a) => {
      if (onlyValidated && !n1Validations[a.delegation]?.validated) return false;
      if (exportDel !== 'ALL' && a.delegation !== exportDel) return false;
      return true;
    });
  }, [anomalies, onlyValidated, n1Validations, exportDel]);

  const handleFileUpload = (ev) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const text = String(reader.result || '');
        const { parsed, skipped } = parseImportedPostes(file.name, text);
        const res = onImportPostes(parsed, file.name);
        setImportFeedback({
          ok: true,
          fileName: file.name,
          added: res.added,
          updated: res.updated,
          skipped,
        });
      } catch (err) {
        setImportFeedback({ ok: false, fileName: file.name, error: err.message || 'Fichier illisible.' });
      }
    };
    reader.readAsText(file, 'utf-8');
    ev.target.value = '';
  };

  const handleRestSync = () => {
    if (!serviceUrl.trim()) return;
    setSyncingRef(true);
    setTimeout(() => {
      const names = ARCGIS_REF_LAYERS.filter((l) => selectedRefLayers.includes(l.id)).map((l) => l.name);
      onSimulateRestSync({ serviceUrl, layerNames: names, isOnline });
      setSyncingRef(false);
    }, 650);
  };

  const buildCurrentGeoJson = () =>
    buildGeoJSONExport({
      entities: exportableEntities,
      photos,
      entityMap,
      delegationFilter: exportDel,
      layerFilter: exportLayer,
      geomFilter: exportGeom,
      n1Validations,
    });

  const handleDownloadGeoJson = () => {
    const fc = buildCurrentGeoJson();
    const fname = `RGCS_SENELEC_${exportDel}_${exportLayer}_${formatDateCompact()}.geojson`;
    downloadTextFile(fname, JSON.stringify(fc, null, 2), 'application/geo+json;charset=utf-8');
    onLogExport(`Export GeoJSON RFC 7946 : ${fname} (${fc.features.length} entité(s), WGS84 EPSG:4326).`);
  };

  const handleDownloadCsvH2MC = () => {
    const csv = buildNormalizedCsvH2MC(exportableEntities, photos, entityMap, csvSep);
    const fname = `RGCS_H2MC_ANSD_${exportDel}_${formatDateCompact()}.csv`;
    downloadTextFile(fname, csv, 'text/csv;charset=utf-8');
    onLogExport(`Export CSV normalisé H2MC / Lot 1 ANSD : ${fname} (${exportableEntities.length} ligne(s)).`);
  };

  const handleDownloadManifest = () => {
    const csv = buildPhotoManifestCsv(exportableEntities, photos, entityMap, exportableAnomalies, csvSep);
    const fname = `RGCS_MANIFESTE_PHOTOS_${exportDel}_${formatDateCompact()}.csv`;
    downloadTextFile(fname, csv, 'text/csv;charset=utf-8');
    onLogExport(`Export Manifeste Photos Senelec : ${fname}.`);
  };

  const downloadSampleCsv = () => {
    const sample = [
      'Code_Poste;Libelle;Delegation;Agence;SD;Latitude;Longitude;Type_Poste;Puissance_kVA;Statut',
      'PST-DKR-901;Poste Parcelles Assainies U15;Dakar;Agence Parcelles;SD-PA;14.7642;-17.4418;Cabine maçonnée;400;À qualifier',
      'PST-DRCO-902;Poste Mbour Saly Nord;DRCO;Agence Mbour;SD-Mbour;14.4485;-16.9892;Préfabriqué;250;À qualifier',
    ].join('\r\n');
    downloadTextFile('MODELE_IMPORT_POSTES_SENELEC.csv', `\uFEFF${sample}`, 'text/csv;charset=utf-8');
  };

  const downloadSampleGeoJson = () => {
    const sample = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [-17.4285, 14.7312] },
          properties: {
            code_poste: 'PST-DKR-902',
            libelle: 'Poste Hann Maristes',
            delegation: 'Dakar',
            agence: 'Agence Pikine',
            sd: 'SD-Hann',
            type_poste: 'Sur socle',
            puissance_kva: 250,
            statut: 'À qualifier',
          },
        },
      ],
    };
    downloadTextFile('MODELE_IMPORT_POSTES_SENELEC.geojson', JSON.stringify(sample, null, 2), 'application/geo+json');
  };

  const isSelectedDelBlocked = onlyValidated && exportDel !== 'ALL' && !n1Validations[exportDel]?.validated;

  return (
    <div className="space-y-5">
      <div className="bg-blue-950 text-white rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 shadow">
        <div className="flex items-start gap-3">
          <div className="p-2.5 rounded-xl bg-blue-800/80 border border-blue-600">
            <Server className="w-5 h-5 text-amber-300" />
          </div>
          <div>
            <h2 className="text-base font-extrabold">Connecteur & Échange Bidirectionnel ArcGIS (Esri)</h2>
            <p className="text-xs text-blue-200 mt-0.5">
              Zone de staging sécurisée — <strong>aucune écriture directe</strong> dans la géodatabase de production Senelec. Validation N1 requise avant transfert N2/N3.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span className="px-2.5 py-1 rounded-lg bg-emerald-500/20 border border-emerald-400/50 text-emerald-200 font-bold">
            RFC 7946 · WGS84 / EPSG:4326 [lon, lat]
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* IMPORT Senelec -> App */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm sl-card space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
              <Upload className="w-4 h-4 text-blue-700" />
              1. Import depuis ArcGIS (Senelec → App)
            </h3>
            <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-blue-50 text-blue-800 border border-blue-200">
              Postes HTA/BT
            </span>
          </div>

          <div className="rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 p-4 text-center space-y-2 sl-muted">
            <p className="text-xs font-bold text-slate-800">
              Importer un fichier réel GeoJSON ou CSV géolocalisé
            </p>
            <p className="text-[11px] text-slate-500">
              Champs reconnus : Code Poste, Délégation, Agence, SD, Latitude/Longitude (WGS84), Type de poste, Puissance, Statut.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold flex items-center gap-1.5 sl-primary-btn"
              >
                <Upload className="w-4 h-4" /> Choisir .geojson / .csv
              </button>
              <button type="button" onClick={downloadSampleCsv} className="px-3 py-2 rounded-xl bg-white border border-slate-300 text-[11px] font-bold hover:bg-slate-100">
                Modèle CSV
              </button>
              <button type="button" onClick={downloadSampleGeoJson} className="px-3 py-2 rounded-xl bg-white border border-slate-300 text-[11px] font-bold hover:bg-slate-100">
                Modèle GeoJSON
              </button>
            </div>
            <input ref={fileInputRef} type="file" accept=".geojson,.json,.csv" className="hidden" onChange={handleFileUpload} />
          </div>

          {importFeedback && (
            <div
              className={`rounded-xl p-3 text-xs border ${
                importFeedback.ok ? 'bg-emerald-50 border-emerald-300 text-emerald-900' : 'bg-red-50 border-red-300 text-red-900'
              }`}
            >
              {importFeedback.ok ? (
                <>
                  <p className="font-extrabold">Import terminé : {importFeedback.fileName}</p>
                  <p>
                    {importFeedback.added} poste(s) ajouté(s), {importFeedback.updated} mis à jour
                    {importFeedback.skipped.length > 0 ? `, ${importFeedback.skipped.length} ligne(s) ignorée(s)` : ''}.
                  </p>
                </>
              ) : (
                <p className="font-bold">Erreur d’import : {importFeedback.error}</p>
              )}
            </div>
          )}

          {/* Connecteur simulé ArcGIS REST Feature Service */}
          <div className="border-t border-slate-200 pt-4 space-y-3">
            <p className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
              <Radio className="w-4 h-4 text-indigo-700" />
              Connecteur ArcGIS REST Feature Service (simulé)
            </p>
            <div className="space-y-2">
              <label className="block text-[11px] font-bold text-slate-700">
                URL du service FeatureServer
                <input
                  type="url"
                  value={serviceUrl}
                  onChange={(e) => setServiceUrl(e.target.value)}
                  className="mt-1 w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 bg-white"
                />
              </label>
              <label className="block text-[11px] font-bold text-slate-700">
                Token d’authentification (OAuth2 / ArcGIS Portal)
                <input
                  type="password"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  className="mt-1 w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 bg-white"
                />
              </label>
            </div>
            <div className="space-y-1">
              <p className="text-[11px] font-bold text-slate-700">Couches référentielles à synchroniser :</p>
              {ARCGIS_REF_LAYERS.map((l) => (
                <label key={l.id} className="flex items-center justify-between text-xs py-1 px-2 rounded hover:bg-slate-50 cursor-pointer">
                  <span className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={selectedRefLayers.includes(l.id)}
                      onChange={(e) =>
                        setSelectedRefLayers((prev) =>
                          e.target.checked ? [...prev, l.id] : prev.filter((x) => x !== l.id)
                        )
                      }
                    />
                    <span className="font-mono text-[11px]">[{l.id}]</span> {l.name}
                  </span>
                  <span className="text-[10px] font-mono text-slate-500">{l.count.toLocaleString('fr-FR')}</span>
                </label>
              ))}
            </div>
            <button
              type="button"
              disabled={syncingRef || selectedRefLayers.length === 0}
              onClick={handleRestSync}
              className="w-full min-h-[44px] rounded-xl bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white text-xs font-bold flex items-center justify-center gap-2 sl-primary-btn"
            >
              <RefreshCw className={`w-4 h-4 ${syncingRef ? 'animate-spin' : ''}`} />
              {syncingRef ? 'Interrogation FeatureServer...' : 'Synchroniser les référentiels Senelec'}
            </button>
          </div>
        </div>

        {/* EXPORT App -> Senelec */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm sl-card space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
              <Download className="w-4 h-4 text-emerald-700" />
              2. Export vers ArcGIS (App → Senelec)
            </h3>
            <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
              {validatedDelegations.length} lot(s) validé(s) N1
            </span>
          </div>

          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs space-y-2 sl-muted">
            <label className="flex items-center gap-2 font-bold text-slate-900 cursor-pointer">
              <input
                type="checkbox"
                checked={onlyValidated}
                onChange={(e) => setOnlyValidated(e.target.checked)}
              />
              Export officiel : limiter strictement aux lots validés N1
            </label>
            <p className="text-[11px] text-slate-600">
              Lots autorisés N1 :{' '}
              {validatedDelegations.length > 0 ? (
                <strong className="text-emerald-700">{validatedDelegations.join(', ')}</strong>
              ) : (
                <strong className="text-red-700">Aucun</strong>
              )}
              . Décocher uniquement pour inspection technique interne.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <label className="text-[11px] font-bold text-slate-700">
              Délégation / Lot
              <select
                value={exportDel}
                onChange={(e) => setExportDel(e.target.value)}
                className="mt-1 w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-xs"
              >
                <option value="ALL">Toutes ({onlyValidated ? 'validées N1' : 'complètes'})</option>
                {DELEGATIONS.map((d) => (
                  <option key={d.code} value={d.code}>
                    {d.code} {n1Validations[d.code]?.validated ? '✓ Validé N1' : '🔒 Non validé'}
                  </option>
                ))}
              </select>
            </label>

            <label className="text-[11px] font-bold text-slate-700">
              Géométrie
              <select
                value={exportGeom}
                onChange={(e) => {
                  setExportGeom(e.target.value);
                  setExportLayer('ALL');
                }}
                className="mt-1 w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-xs"
              >
                <option value="all">Points + Lignes</option>
                <option value="points">Points uniquement</option>
                <option value="lines">Lignes uniquement</option>
              </select>
            </label>

            <label className="text-[11px] font-bold text-slate-700">
              Couche ArcGIS
              <select
                value={exportLayer}
                onChange={(e) => setExportLayer(e.target.value)}
                className="mt-1 w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-xs"
              >
                <option value="ALL">Toutes les couches</option>
                {OBJECT_TYPES.filter((t) =>
                  exportGeom === 'points' ? t.geom === 'Point' : exportGeom === 'lines' ? t.geom === 'LineString' : true
                ).map((t) => (
                  <option key={t.layer} value={t.layer}>
                    {t.layer} ({t.geom})
                  </option>
                ))}
              </select>
            </label>
          </div>

          {isSelectedDelBlocked && (
            <div className="rounded-xl bg-amber-50 border border-amber-400 p-3 text-xs text-amber-950 flex items-start gap-2">
              <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <span>
                Le lot <strong>{exportDel}</strong> n’est pas encore validé N1. Passez dans l’onglet{' '}
                <strong>Superviseur Qualité N1</strong> pour lever les blocages Q01–Q07 (ou sélectionnez <strong>DRCE</strong>, déjà validé N1).
              </span>
            </div>
          )}

          <div className="rounded-xl border border-slate-200 p-3 bg-white text-[11px] space-y-1">
            <p className="font-bold text-slate-800">Chaîne de clés étrangères conservée :</p>
            <p className="font-mono text-[10px] text-blue-800 break-all">
              ID_POSTE → ID_TRANSFO → ID_TABLEAU_BT → ID_DEPART → ID_TRONCON → ID_SUPPORT → ID_BRANCHEMENT → ID_PDL → NUM_COMPTEUR
            </p>
            <p className="text-slate-600 pt-1">
              Sélection prête : <strong>{exportableEntities.length}</strong> entité(s) ·{' '}
              <strong>{exportableEntities.filter((e) => e.photoId && photos[e.photoId]).length + exportableAnomalies.length}</strong> photo(s) au manifeste.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={exportableEntities.length === 0}
              onClick={() => onPreviewGeoJson(buildCurrentGeoJson(), `${exportDel}_${exportLayer}`)}
              className="min-h-[44px] px-3 py-2 rounded-xl bg-white hover:bg-slate-100 disabled:opacity-50 border border-slate-300 text-slate-900 text-xs font-bold flex items-center justify-center gap-1.5"
            >
              <Eye className="w-4 h-4 text-blue-700" /> Prévisualiser GeoJSON
            </button>
            <button
              type="button"
              disabled={exportableEntities.length === 0}
              onClick={handleDownloadGeoJson}
              className="min-h-[44px] px-3 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-400 text-white text-xs font-bold flex items-center justify-center gap-1.5 sl-primary-btn"
            >
              <FileJson className="w-4 h-4" /> Télécharger GeoJSON
            </button>
            <button
              type="button"
              disabled={exportableEntities.length === 0}
              onClick={handleDownloadCsvH2MC}
              className="min-h-[44px] px-3 py-2 rounded-xl bg-blue-700 hover:bg-blue-800 disabled:bg-slate-400 text-white text-xs font-bold flex items-center justify-center gap-1.5"
            >
              <FileSpreadsheet className="w-4 h-4" /> CSV H2MC / Lot 1 ANSD
            </button>
            <button
              type="button"
              disabled={exportableEntities.length === 0}
              onClick={handleDownloadManifest}
              className="min-h-[44px] px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white text-xs font-bold flex items-center justify-center gap-1.5"
            >
              <ImageIcon className="w-4 h-4" /> Manifeste Photos (.csv)
            </button>
          </div>

          <div className="flex items-center justify-between text-[11px] text-slate-600 pt-1">
            <span>Séparateur CSV :</span>
            <div className="flex gap-2">
              {[';', ','].map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setCsvSep(s)}
                  className={`px-2 py-0.5 rounded border font-mono font-bold ${csvSep === s ? 'bg-slate-900 text-white border-slate-900' : 'bg-white border-slate-300'}`}
                >
                  {s === ';' ? '; (Excel FR)' : ', (Standard)'}
                </button>
              ))}
            </div>
          </div>

          <p className="text-[10px] font-mono text-slate-500 bg-slate-50 p-2 rounded border border-slate-200 break-all">
            Convention photo : {'{DELEGATION}_{ID_POSTE}_{ID_DEPART}_{OBJET}_{ID_OBJET}_{DATE}.jpg'}
          </p>
        </div>
      </div>

      {/* Journal de synchronisation ArcGIS */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm sl-card">
        <h3 className="text-sm font-extrabold text-slate-900 mb-3 flex items-center gap-2">
          <Activity className="w-4 h-4 text-blue-700" />
          Journal de synchronisation & d’échanges SIG
        </h3>
        <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
          {arcgisLogs.map((log) => (
            <div key={log.id} className="flex flex-wrap items-center justify-between gap-2 text-xs p-2.5 rounded-xl bg-slate-50 border border-slate-200 sl-muted">
              <div className="flex items-center gap-2.5">
                <span className="font-mono text-[10px] text-slate-500 shrink-0">{formatDateTimeFR(log.timestamp)}</span>
                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-100 text-blue-800 shrink-0">{log.direction}</span>
                <span className="text-slate-800 font-medium">{log.detail}</span>
              </div>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 shrink-0">{log.status}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * 6. COMPOSANT PRINCIPAL EXPORTÉ : RGCS Field Collector
 * ========================================================================== */

export default function App() {
  const [hydrated, setHydrated] = useState(false);
  const [storageEngine, setStorageEngine] = useState('IndexedDB');
  const [storageBytes, setStorageBytes] = useState(0);

  // Données métier persistées hors-ligne
  const [entities, setEntities] = useState([]);
  const [photos, setPhotos] = useState({});
  const [anomalies, setAnomalies] = useState([]);
  const [reserves, setReserves] = useState([]);
  const [syncQueue, setSyncQueue] = useState([]);
  const [lastSyncAt, setLastSyncAt] = useState(null);
  const [hse, setHse] = useState({ validated: false, checked: {} });
  const [n1Validations, setN1Validations] = useState({});
  const [arcgisLogs, setArcgisLogs] = useState([]);

  // État UI & session terrain
  const [activeRole, setActiveRole] = useState('depart');
  const [adminTab, setAdminTab] = useState('copil');
  const [isOnline, setIsOnline] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [gnssPrecision, setGnssPrecision] = useState(2.1);
  const [showGnssPopover, setShowGnssPopover] = useState(false);
  const [sunlightMode, setSunlightMode] = useState(false);
  const [panelOpen, setPanelOpen] = useState(true);
  const [layoutTick, setLayoutTick] = useState(0);

  // Sélections terrain
  const [selectedEntityId, setSelectedEntityId] = useState(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [posteSearch, setPosteSearch] = useState('');
  const [posteDelFilter, setPosteDelFilter] = useState('Toutes');
  const [selectedPosteId, setSelectedPosteId] = useState('PST-DKR-002');
  const [departDelFilter, setDepartDelFilter] = useState('Dakar');
  const [selectedDepartId, setSelectedDepartId] = useState('DEP-DKR-001-D2');
  const [n1Delegation, setN1Delegation] = useState('Dakar');
  const [n1PosteFilter, setN1PosteFilter] = useState('ALL');
  const [n1Supervisor, setN1Supervisor] = useState(PROQUELEC_SUPERVISEURS[0]);

  // Formulaire création Départ dans vue Équipe Poste
  const [newDepartOpen, setNewDepartOpen] = useState(false);
  const [newDepartDraft, setNewDepartDraft] = useState({
    label: '',
    quartier: '',
    methodeIdentification: IDENTIFICATION_METHODS[0],
    numeroEtiquette: '',
    modePose: 'aérien',
    photo: null,
  });

  // Mode capture carte & formulaire d'objet
  const [captureMode, setCaptureMode] = useState(null); // { type }
  const [draftCoords, setDraftCoords] = useState([]);
  const [captureForm, setCaptureForm] = useState(null);
  const [burstMode, setBurstMode] = useState(false);
  const [burstCount, setBurstCount] = useState(0);
  const [scanFlash, setScanFlash] = useState(false);

  // Modales
  const [showHseModal, setShowHseModal] = useState(false);
  const [anomalyModalEntity, setAnomalyModalEntity] = useState(null);
  const [anomalyDraft, setAnomalyDraft] = useState({
    circuit: 'SECURITE',
    motif: ANOMALY_CIRCUITS.SECURITE.motifs[0],
    observation: '',
    photo: null,
  });
  const [showQueueModal, setShowQueueModal] = useState(false);
  const [geojsonPreview, setGeojsonPreview] = useState(null); // { title, text, count }
  const [copiedGeoJson, setCopiedGeoJson] = useState(false);
  const [showResetModal, setShowResetModal] = useState(false);
  const [toast, setToast] = useState(null);

  const mapViewRef = useRef({ center: [14.6845, -17.4505], zoom: 16 });
  const [flyTarget, setFlyTarget] = useState(null);
  const toastTimerRef = useRef(null);

  const showToast = useCallback((message, tone = 'info') => {
    setToast({ message, tone });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 3800);
  }, []);

  const applyWorkspace = useCallback((ws) => {
    setEntities(ws.entities || []);
    setPhotos(ws.photos || {});
    setAnomalies(ws.anomalies || []);
    setReserves(ws.reserves || []);
    setSyncQueue(ws.syncQueue || []);
    setLastSyncAt(ws.lastSyncAt || null);
    setHse(ws.hse || { validated: false, checked: {} });
    setN1Validations(ws.n1Validations || {});
    setArcgisLogs(ws.arcgisLogs || []);
  }, []);

  // Hydratation initiale IndexedDB / localStorage
  useEffect(() => {
    let active = true;
    loadPersistedState().then(({ data, engine }) => {
      if (!active) return;
      setStorageEngine(engine);
      if (data && Array.isArray(data.entities) && data.entities.length > 0) {
        applyWorkspace(data);
      } else {
        applyWorkspace(createSeedWorkspace());
      }
      setHydrated(true);
    });
    return () => {
      active = false;
    };
  }, [applyWorkspace]);

  // Sauvegarde automatique hors-ligne (debounced)
  useEffect(() => {
    if (!hydrated) return undefined;
    const t = setTimeout(() => {
      const payload = { entities, photos, anomalies, reserves, syncQueue, lastSyncAt, hse, n1Validations, arcgisLogs };
      savePersistedState(payload).then(({ engine, bytes }) => {
        setStorageEngine(engine);
        setStorageBytes(bytes);
      });
    }, 280);
    return () => clearTimeout(t);
  }, [hydrated, entities, photos, anomalies, reserves, syncQueue, lastSyncAt, hse, n1Validations, arcgisLogs]);

  // Recalcul carte lors des changements de vue / tiroirs / modales
  useEffect(() => {
    setLayoutTick((t) => t + 1);
  }, [activeRole, panelOpen, detailOpen, captureForm, showHseModal, anomalyModalEntity, showQueueModal, geojsonPreview, showResetModal]);

  const entityMap = useMemo(() => new Map(entities.map((e) => [e.id, e])), [entities]);
  const existingIds = useMemo(() => new Set(entities.map((e) => e.id)), [entities]);
  const existingSerialCounts = useMemo(() => {
    const m = new Map();
    entities.forEach((e) => {
      if (e.type === 'COMPTEUR' && e.attrs?.numeroSerie) {
        const s = String(e.attrs.numeroSerie).trim();
        if (s) m.set(s, (m.get(s) || 0) + 1);
      }
    });
    return m;
  }, [entities]);

  const existingSerialSet = useMemo(() => new Set(existingSerialCounts.keys()), [existingSerialCounts]);

  const enqueueSync = useCallback((type, target, summary) => {
    setSyncQueue((prev) => [
      { id: `SQ-${Date.now()}-${Math.floor(Math.random() * 999)}`, type, target, summary, timestamp: new Date().toISOString() },
      ...prev,
    ]);
  }, []);

  const flyTo = useCallback((lat, lon, zoom = 17) => {
    setFlyTarget({ lat, lon, zoom, ts: Date.now() });
  }, []);

  // Audit qualité global (pour surligner les marqueurs en erreur sur la carte)
  const errorEntityIds = useMemo(() => {
    const ids = new Set();
    DELEGATIONS.forEach((d) => {
      const res = evaluateN1Quality(d.code, entities, photos, entityMap);
      res.blockingErrors.forEach((err) => ids.add(err.entityId));
    });
    return ids;
  }, [entities, photos, entityMap]);

  // Validations N1 effectivement actives (invalide automatiquement l'export si une erreur bloquante apparaît après coup)
  const effectiveN1Validations = useMemo(() => {
    const out = {};
    DELEGATIONS.forEach((d) => {
      const v = n1Validations[d.code];
      if (v?.validated) {
        const rep = evaluateN1Quality(d.code, entities, photos, entityMap);
        if (rep.blockingErrors.length === 0) out[d.code] = v;
      }
    });
    return out;
  }, [n1Validations, entities, photos, entityMap]);

  // Audit qualité du lot N1 sélectionné
  const n1Report = useMemo(
    () => evaluateN1Quality(n1Delegation, entities, photos, entityMap, n1PosteFilter),
    [n1Delegation, entities, photos, entityMap, n1PosteFilter]
  );

  const selectedEntity = selectedEntityId ? entityMap.get(selectedEntityId) || null : null;
  const selectedPoste = selectedPosteId ? entityMap.get(selectedPosteId) || null : null;
  const selectedDepart = selectedDepartId ? entityMap.get(selectedDepartId) || null : null;

  const selectedDepartEng = useMemo(
    () => computeDepartEngineering(selectedDepart, entities, entityMap),
    [selectedDepart, entities, entityMap]
  );

  // Listes filtrées Équipe Poste
  const filteredPostes = useMemo(() => {
    const q = posteSearch.trim().toLowerCase();
    return entities.filter((e) => {
      if (e.type !== 'POSTE_HTA_BT') return false;
      if (posteDelFilter !== 'Toutes' && e.delegation !== posteDelFilter) return false;
      if (q && !`${e.code} ${e.label} ${e.attrs?.agence || ''} ${e.attrs?.sd || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [entities, posteDelFilter, posteSearch]);

  const posteChildren = useMemo(() => {
    if (!selectedPoste) return { transfos: [], tableaux: [], departs: [] };
    const pid = selectedPoste.code || selectedPoste.id;
    const transfos = [];
    const tableaux = [];
    const departs = [];
    entities.forEach((e) => {
      const fk = resolveFKChain(e, entityMap);
      if (fk.ID_POSTE !== pid) return;
      if (e.type === 'TRANSFORMATEUR') transfos.push(e);
      if (e.type === 'TABLEAU_BT') tableaux.push(e);
      if (e.type === 'DEPART_BT') departs.push(e);
    });
    return { transfos, tableaux, departs };
  }, [selectedPoste, entities, entityMap]);

  // Listes filtrées Équipe Départ (uniquement "Prêt pour relevé terrain" et suivis actifs — jamais "À qualifier")
  const departQueueStats = useMemo(() => {
    const allInDel = entities.filter((e) => e.type === 'DEPART_BT' && e.delegation === departDelFilter);
    const ready = allInDel.filter((d) => d.attrs?.statut === 'Prêt pour relevé terrain');
    const inProgress = allInDel.filter((d) => d.attrs?.statut === 'En cours relevé');
    const lockedPoste = allInDel.filter((d) => d.attrs?.statut === 'À qualifier');
    const done = allInDel.filter((d) => d.attrs?.statut === 'Relevé terminé' || d.attrs?.statut === 'Validé N1');
    return { ready, inProgress, lockedPoste, done, allInDel };
  }, [entities, departDelFilter]);

  // Actions synchro & réinitialisation
  const handleForceSync = () => {
    if (!isOnline) {
      showToast('Mode hors-ligne actif : basculez En ligne pour synchroniser la file locale.', 'warn');
      return;
    }
    if (syncQueue.length === 0) {
      const now = new Date().toISOString();
      setLastSyncAt(now);
      showToast('Base locale déjà à jour (0 élément en attente).', 'success');
      return;
    }
    setIsSyncing(true);
    const count = syncQueue.length;
    setTimeout(() => {
      const now = new Date().toISOString();
      setSyncQueue([]);
      setLastSyncAt(now);
      setArcgisLogs((prev) => [
        {
          id: `LOG-${Date.now()}`,
          timestamp: now,
          direction: 'App → Staging',
          status: 'Synchronisé',
          detail: `${count} opération(s) terrain poussée(s) depuis la file locale hors-ligne.`,
        },
        ...prev,
      ]);
      setIsSyncing(false);
      showToast(`Synchronisation réussie : ${count} opération(s) transmise(s).`, 'success');
    }, 650);
  };

  const handleResetDemo = () => {
    const ws = createSeedWorkspace();
    applyWorkspace(ws);
    setSelectedEntityId(null);
    setDetailOpen(false);
    setCaptureMode(null);
    setCaptureForm(null);
    setDraftCoords([]);
    setBurstMode(false);
    setBurstCount(0);
    setGnssPrecision(2.1);
    setSelectedDepartId('DEP-DKR-001-D2');
    setSelectedPosteId('PST-DKR-002');
    setN1Delegation('Dakar');
    setDepartDelFilter('Dakar');
    setShowResetModal(false);
    flyTo(14.6845, -17.4505, 16);
    showToast('Données de démonstration Senelec réinitialisées (IndexedDB mis à jour).', 'success');
  };

  // Actions Équipe Poste : créer Départ & passer en "Prêt pour relevé terrain"
  const handleCreateDepart = () => {
    if (!selectedPoste) return;
    if (!hse.validated) {
      setShowHseModal(true);
      showToast('Veuillez valider le briefing HSE avant de créer un départ.', 'warn');
      return;
    }
    const parentTableau = posteChildren.tableaux[0] || selectedPoste;
    const newId = `DEP-${selectedPoste.id.replace('PST-', '')}-D${posteChildren.departs.length + 1}`;
    const safeId = existingIds.has(newId) ? generateEntityId('DEPART_BT', selectedPoste.delegation, existingIds) : newId;
    const now = new Date().toISOString();
    let photoId = null;
    if (newDepartDraft.photo) {
      photoId = `PH-${safeId}-${Date.now()}`;
      setPhotos((prev) => ({ ...prev, [photoId]: { ...newDepartDraft.photo, id: photoId } }));
    }
    const depEntity = {
      id: safeId,
      code: safeId,
      type: 'DEPART_BT',
      label: newDepartDraft.label.trim() || `Départ D${posteChildren.departs.length + 1} — ${newDepartDraft.quartier || 'Secteur'}`,
      delegation: selectedPoste.delegation,
      parentId: parentTableau.id,
      lat: selectedPoste.lat,
      lon: selectedPoste.lon,
      precisionGps: gnssPrecision,
      photoId,
      createdAt: now,
      attrs: {
        quartier: newDepartDraft.quartier.trim(),
        methodeIdentification: newDepartDraft.methodeIdentification,
        numeroEtiquette: newDepartDraft.numeroEtiquette.trim(),
        statut: 'À qualifier',
        modePose: newDepartDraft.modePose,
        sourceGeometrie: 'relevé',
        color: DEPART_COLORS[posteChildren.departs.length % DEPART_COLORS.length],
        longueurAjusteeM: 0,
      },
    };
    setEntities((prev) => [...prev, depEntity]);
    enqueueSync('CREATE', safeId, `Création départ ${safeId} sur ${selectedPoste.code}`);
    setNewDepartDraft({
      label: '',
      quartier: '',
      methodeIdentification: IDENTIFICATION_METHODS[0],
      numeroEtiquette: '',
      modePose: 'aérien',
      photo: null,
    });
    setNewDepartOpen(false);
    showToast(`Départ ${safeId} créé sur ${selectedPoste.code}.`, 'success');
  };

  const handleMarkDepartReady = (depart) => {
    const missing = [];
    if (posteChildren.transfos.length === 0) missing.push('Transformateur');
    if (posteChildren.tableaux.length === 0) missing.push('Tableau BT');
    if (!depart.attrs?.numeroEtiquette?.trim()) missing.push("n° d'étiquette câble");
    if (!depart.attrs?.quartier?.trim()) missing.push('quartier/village');
    if (!depart.photoId || !photos[depart.photoId]) missing.push('photo du marquage');
    if (missing.length > 0) {
      showToast(`Impossible de valider : manque ${missing.join(', ')}.`, 'error');
      return;
    }
    setEntities((prev) =>
      prev.map((e) =>
        e.id === depart.id
          ? { ...e, attrs: { ...e.attrs, statut: 'Prêt pour relevé terrain' } }
          : e.id === selectedPoste?.id
          ? { ...e, attrs: { ...e.attrs, statut: 'Qualifié Poste' } }
          : e
      )
    );
    enqueueSync('STATUS', depart.id, `${depart.code} passé en « Prêt pour relevé terrain »`);
    showToast(`${depart.code} est maintenant « Prêt pour relevé terrain » pour les Équipes Départ !`, 'success');
  };

  const handleQuickAddTransfoOrTableau = (typeKey) => {
    if (!selectedPoste) return;
    const isTransfo = typeKey === 'TRANSFORMATEUR';
    const id = generateEntityId(typeKey, selectedPoste.delegation, existingIds);
    const parentId = isTransfo ? selectedPoste.id : posteChildren.transfos[0]?.id || selectedPoste.id;
    const now = new Date().toISOString();
    const lat = selectedPoste.lat + (isTransfo ? 0.00009 : -0.00009);
    const lon = selectedPoste.lon + 0.00009;
    const fileName = buildSenelecPhotoName({
      delegation: selectedPoste.delegation,
      idPoste: selectedPoste.code,
      idDepart: null,
      objetTag: OBJECT_TYPE_MAP[typeKey].tag,
      idObjet: id,
      dateIso: now,
    });
    const photoId = `PH-${id}`;
    const dataUrl = captureCanvasPhotoJpeg({
      fileName,
      title: isTransfo ? `Transfo ${selectedPoste.attrs?.puissanceKva || 250} kVA` : 'Tableau BT TIPI',
      subtitle: selectedPoste.code,
      delegation: selectedPoste.delegation,
      lat,
      lon,
      precision: gnssPrecision,
      accent: OBJECT_TYPE_MAP[typeKey].color,
    });
    setPhotos((prev) => ({ ...prev, [photoId]: { id: photoId, fileName, dataUrl, capturedAt: now } }));
    const ent = {
      id,
      code: id,
      type: typeKey,
      label: isTransfo ? `Transfo ${selectedPoste.attrs?.puissanceKva || 250} kVA` : 'Tableau BT TIPI',
      delegation: selectedPoste.delegation,
      parentId,
      lat,
      lon,
      precisionGps: gnssPrecision,
      photoId,
      createdAt: now,
      attrs: isTransfo
        ? { puissanceKva: selectedPoste.attrs?.puissanceKva || 250, numeroSerie: `SN-TRF-${id.slice(-3)}99`, tensionPrimaire: '30 kV', etat: 'Bon' }
        : { typeTableau: 'TIPI', nbDeparts: Math.max(1, posteChildren.departs.length), etat: 'Bon' },
    };
    setEntities((prev) => [...prev, ent]);
    enqueueSync('CREATE', id, `Ajout ${OBJECT_TYPE_MAP[typeKey].label} sur ${selectedPoste.code}`);
    showToast(`${OBJECT_TYPE_MAP[typeKey].label} ${id} ajouté.`, 'success');
  };

  // Capture sur la carte (12 objets normalisés)
  const buildDefaultCaptureForm = useCallback(
    (typeKey, lat, lon, coords = null, keepParentId = null) => {
      const def = OBJECT_TYPE_MAP[typeKey];
      const delegation = activeRole === 'poste' && selectedPoste ? selectedPoste.delegation : selectedDepart?.delegation || departDelFilter || 'Dakar';
      const id = generateEntityId(typeKey, delegation, existingIds);

      // Choix intelligent du parent valide dans le départ/poste actif
      const validParents = entities.filter((e) => def.parentTypes.includes(e.type));
      let parentId = keepParentId && entityMap.has(keepParentId) ? keepParentId : '';
      if (!parentId && validParents.length > 0) {
        const inActiveDep = selectedDepart
          ? validParents.filter((e) => resolveFKChain(e, entityMap).ID_DEPART === (selectedDepart.code || selectedDepart.id))
          : [];
        const inActivePoste = selectedPoste
          ? validParents.filter((e) => resolveFKChain(e, entityMap).ID_POSTE === (selectedPoste.code || selectedPoste.id))
          : [];
        if (typeKey === 'COMPTEUR' && inActiveDep.length > 0) {
          const supportOrCof = inActiveDep.filter((x) => x.type === 'COFFRET' || x.type === 'SUPPORT_NICHE');
          parentId = (supportOrCof[supportOrCof.length - 1] || inActiveDep[inActiveDep.length - 1]).id;
        } else if (inActiveDep.length > 0) {
          parentId = inActiveDep[inActiveDep.length - 1].id;
        } else if (inActivePoste.length > 0) {
          parentId = inActivePoste[inActivePoste.length - 1].id;
        } else {
          parentId = validParents[0].id;
        }
      }

      const defaultPhase = selectedDepartEng?.phaseRecommandee || 'L1';
      return {
        id,
        type: typeKey,
        delegation,
        label: typeKey === 'COMPTEUR' ? '' : `${def.label} ${id}`,
        parentId,
        lat,
        lon,
        coords,
        autoCreateChain: typeKey === 'COMPTEUR',
        photo: null,
        attrs: {
          agence: 'Agence Dakar Centre',
          sd: 'SD-01',
          typePoste: POSTE_TYPES[1],
          puissanceKva: 250,
          typeTableau: 'TIPI',
          quartier: selectedDepart?.attrs?.quartier || '',
          methodeIdentification: IDENTIFICATION_METHODS[0],
          numeroEtiquette: '',
          statut: typeKey === 'DEPART_BT' ? 'À qualifier' : 'Actif',
          modePose: selectedDepart?.attrs?.modePose || 'aérien',
          section: selectedDepart?.attrs?.modePose === 'souterrain' ? CABLE_SECTIONS.souterrain[1] : CABLE_SECTIONS.aérien[0],
          sourceGeometrie: 'relevé',
          typologie: SUPPORT_TYPES[0],
          etatMecanique: 'Bon',
          miseALaTerre: 'Oui',
          typeCoffret: 'REMBT / Distribution',
          usage: 'Domestique',
          typeCompteur: 'Woyofal',
          numeroSerie: '',
          phase: defaultPhase,
          scelleIntact: true,
          accessible: true,
          technologie: typeKey === 'ECLAIRAGE_PUBLIC' ? 'LED' : 'Photovoltaïque + batteries',
          puissanceKw: 10,
          observation: '',
        },
      };
    },
    [activeRole, selectedPoste, selectedDepart, departDelFilter, existingIds, entities, entityMap, selectedDepartEng]
  );

  const startCapture = (typeKey) => {
    if (!hse.validated) {
      setShowHseModal(true);
      showToast('Validation HSE de démarrage requise avant la collecte terrain.', 'warn');
      return;
    }
    setDetailOpen(false);
    setDraftCoords([]);
    setBurstCount(0);
    setCaptureMode({ type: typeKey });
    if (window.innerWidth < 900) setPanelOpen(false);
    showToast(`Cliquez sur la carte pour placer : ${OBJECT_TYPE_MAP[typeKey].label}`, 'info');
  };

  const handleMapClick = useCallback(
    (lat, lon) => {
      if (!captureMode) return;
      const def = OBJECT_TYPE_MAP[captureMode.type];
      if (def.geom === 'LineString') {
        setDraftCoords((prev) => [...prev, [lat, lon]]);
      } else {
        setCaptureForm(buildDefaultCaptureForm(captureMode.type, lat, lon, null));
        setCaptureMode(null);
      }
    },
    [captureMode, buildDefaultCaptureForm]
  );

  const handleFinishDraft = () => {
    if (!captureMode || draftCoords.length < 2) return;
    const mid = draftCoords[Math.floor(draftCoords.length / 2)];
    setCaptureForm(buildDefaultCaptureForm(captureMode.type, mid[0], mid[1], draftCoords));
    setCaptureMode(null);
    setDraftCoords([]);
  };

  // Validation temps réel (règles bloquantes zéro orphelin)
  const captureValidation = useMemo(() => {
    if (!captureForm) return { rules: [], ok: false };
    const def = OBJECT_TYPE_MAP[captureForm.type];
    const needsParent = captureForm.type !== 'POSTE_HTA_BT';
    const needsSerial = captureForm.type === 'COMPTEUR' || captureForm.type === 'TRANSFORMATEUR';
    const needsPhoto = !['TRONCON_BT', 'BRANCHEMENT', 'PDL'].includes(captureForm.type);
    const serial = String(captureForm.attrs.numeroSerie || '').trim();
    const isDuplicate = captureForm.type === 'COMPTEUR' && serial.length > 0 && existingSerialSet.has(serial);
    const hasPhone = containsSenegalPhone(captureForm.attrs.observation) || containsSenegalPhone(captureForm.label);

    const rules = [
      { id: 'hse', label: 'Briefing HSE validé', pass: Boolean(hse.validated) },
      { id: 'gps', label: `Précision GNSS < 5 m (± ${gnssPrecision.toFixed(1)} m)`, pass: gnssPrecision <= 5.0 },
      ...(needsParent
        ? [{ id: 'parent', label: 'Parent hiérarchique rattaché (zéro orphelin)', pass: Boolean(captureForm.parentId && entityMap.has(captureForm.parentId)) }]
        : []),
      ...(needsSerial ? [{ id: 'serial', label: 'Numéro de série renseigné', pass: serial.length >= 4 }] : []),
      ...(captureForm.type === 'COMPTEUR' ? [{ id: 'dup', label: 'Unicité n° compteur (aucun doublon local)', pass: !isDuplicate }] : []),
      ...(needsPhoto ? [{ id: 'photo', label: 'Photo terrain jointe (nommage Senelec)', pass: Boolean(captureForm.photo) }] : []),
      { id: 'nophone', label: 'Aucun n° de téléphone client saisi', pass: !hasPhone },
    ];
    return { rules, ok: rules.every((r) => r.pass) };
  }, [captureForm, hse.validated, gnssPrecision, entityMap, existingSerialSet]);

  const handleSaveCapture = () => {
    if (!captureForm || !captureValidation.ok) return;
    const now = new Date().toISOString();
    const newEntities = [];
    let actualParentId = captureForm.parentId || null;

    // Si Compteur rattaché à un Support/Coffret et option activée, création auto Branchement + PDL
    const chosenParent = actualParentId ? entityMap.get(actualParentId) : null;
    if (
      captureForm.type === 'COMPTEUR' &&
      captureForm.autoCreateChain &&
      chosenParent &&
      (chosenParent.type === 'SUPPORT_NICHE' || chosenParent.type === 'COFFRET')
    ) {
      const brcId = `BRC-${captureForm.id.replace('CPT-', '')}-${Date.now().toString().slice(-2)}`;
      const pdlId = `PDL-${captureForm.id.replace('CPT-', '')}-${Date.now().toString().slice(-2)}`;
      newEntities.push({
        id: brcId,
        code: brcId,
        type: 'BRANCHEMENT',
        label: `Branchement ${brcId}`,
        delegation: captureForm.delegation,
        parentId: chosenParent.id,
        lat: (chosenParent.lat + captureForm.lat) / 2,
        lon: (chosenParent.lon + captureForm.lon) / 2,
        coords: [
          [chosenParent.lat, chosenParent.lon],
          [captureForm.lat, captureForm.lon],
        ],
        precisionGps: gnssPrecision,
        photoId: null,
        createdAt: now,
        attrs: { section: captureForm.attrs.phase === 'Triphasé' ? '4x16' : '2x16', modePose: 'aérien' },
      });
      newEntities.push({
        id: pdlId,
        code: pdlId,
        type: 'PDL',
        label: `PDL ${pdlId}`,
        delegation: captureForm.delegation,
        parentId: brcId,
        lat: captureForm.lat,
        lon: captureForm.lon,
        precisionGps: gnssPrecision,
        photoId: null,
        createdAt: now,
        attrs: { usage: captureForm.attrs.usage || 'Domestique', quartier: captureForm.attrs.quartier || '' },
      });
      actualParentId = pdlId;
    }

    let photoId = null;
    if (captureForm.photo) {
      photoId = `PH-${captureForm.id}-${Date.now()}`;
      setPhotos((prev) => ({ ...prev, [photoId]: { ...captureForm.photo, id: photoId } }));
    }

    const finalLabel =
      captureForm.type === 'COMPTEUR'
        ? `Compteur ${captureForm.attrs.numeroSerie.trim()}`
        : captureForm.label.trim() || `${OBJECT_TYPE_MAP[captureForm.type].label} ${captureForm.id}`;

    const created = {
      id: captureForm.id,
      code: captureForm.id,
      type: captureForm.type,
      label: finalLabel,
      delegation: captureForm.delegation,
      parentId: actualParentId,
      lat: captureForm.lat,
      lon: captureForm.lon,
      coords: captureForm.coords || undefined,
      precisionGps: gnssPrecision,
      photoId,
      createdAt: now,
      attrs: { ...captureForm.attrs },
    };
    if (captureForm.type === 'DEPART_BT' && !created.attrs.color) {
      created.attrs.color = DEPART_COLORS[entities.filter((e) => e.type === 'DEPART_BT').length % DEPART_COLORS.length];
    }

    newEntities.push(created);
    setEntities((prev) => [...prev, ...newEntities]);
    enqueueSync('CREATE', created.id, `Création ${OBJECT_TYPE_MAP[created.type].label} ${created.code} (${created.delegation})`);

    // Mode Saisie en rafale (Compteur uniquement)
    if (captureForm.type === 'COMPTEUR' && burstMode) {
      const nextCount = burstCount + 1;
      setBurstCount(nextCount);
      const nextIds = new Set([...existingIds, ...newEntities.map((x) => x.id)]);
      const nextId = generateEntityId('COMPTEUR', captureForm.delegation, nextIds);
      const phaseOrder = ['L1', 'L2', 'L3'];
      const curIdx = phaseOrder.indexOf(captureForm.attrs.phase);
      const nextPhase = curIdx >= 0 ? phaseOrder[(curIdx + 1) % 3] : 'L1';
      // Légère dispersion cartographique (~3 m) pour lisibilité des pastilles sur la carte
      const jitterLat = (Math.random() - 0.5) * 0.00005;
      const jitterLon = (Math.random() - 0.5) * 0.00005;
      setCaptureForm((prev) => ({
        ...prev,
        id: nextId,
        lat: prev.lat + jitterLat,
        lon: prev.lon + jitterLon,
        photo: null,
        attrs: { ...prev.attrs, numeroSerie: '', phase: nextPhase, observation: '' },
      }));
      showToast(`Rafale #${nextCount} : ${finalLabel} enregistré ! Prêt pour le suivant (phase ${nextPhase}).`, 'success');
    } else {
      setCaptureForm(null);
      setSelectedEntityId(created.id);
      if (created.type === 'POSTE_HTA_BT') setSelectedPosteId(created.id);
      showToast(`${OBJECT_TYPE_MAP[created.type].label} ${created.code} enregistré hors-ligne.`, 'success');
    }
  };

  // Édition rapide / correction N1 d'une entité existante
  const updateEntity = (id, patch) => {
    setEntities((prev) => prev.map((e) => (e.id === id ? { ...e, ...patch, attrs: { ...e.attrs, ...(patch.attrs || {}) } } : e)));
    enqueueSync('UPDATE', id, `Mise à jour fiche ${id}`);
  };

  const deleteEntity = (id) => {
    const target = entityMap.get(id);
    if (!target) return;
    setEntities((prev) => prev.filter((e) => e.id !== id));
    enqueueSync('DELETE', id, `Suppression ${target.code}`);
    setDetailOpen(false);
    setSelectedEntityId(null);
    showToast(`Entité ${target.code} supprimée.`, 'info');
  };

  // Validation N1 (toujours vérifiée sur le lot complet de la délégation, même si un filtre poste est actif)
  const fullDelegationN1Report = useMemo(
    () => evaluateN1Quality(n1Delegation, entities, photos, entityMap, 'ALL'),
    [n1Delegation, entities, photos, entityMap]
  );

  const handleValidateN1Lot = () => {
    if (!fullDelegationN1Report.canValidate) {
      showToast(`Impossible de valider ${n1Delegation} : ${fullDelegationN1Report.blockingErrors.length} anomalie(s) bloquante(s) sur l'ensemble de la délégation.`, 'error');
      return;
    }
    const now = new Date().toISOString();
    setN1Validations((prev) => ({
      ...prev,
      [n1Delegation]: {
        validated: true,
        validatedAt: now,
        supervisor: n1Supervisor,
        comment: `Lot ${n1Delegation} validé (${fullDelegationN1Report.totalEntities} entités, 0 erreur bloquante Q01–Q07).`,
      },
    }));
    setEntities((prev) =>
      prev.map((e) =>
        e.delegation === n1Delegation && (e.type === 'DEPART_BT' || e.type === 'POSTE_HTA_BT')
          ? { ...e, attrs: { ...e.attrs, statut: 'Validé N1' } }
          : e
      )
    );
    setArcgisLogs((prev) => [
      {
        id: `LOG-${Date.now()}`,
        timestamp: now,
        direction: 'Qualité N1',
        status: 'Validé N1',
        detail: `Lot ${n1Delegation} approuvé par ${n1Supervisor} — export ArcGIS Senelec (N2/N3) autorisé.`,
      },
      ...prev,
    ]);
    enqueueSync('VALIDATE_N1', n1Delegation, `Validation lot N1 ${n1Delegation} par ${n1Supervisor}`);
    showToast(`Lot ${n1Delegation} validé N1 ! Export ArcGIS Senelec (N2/N3) déverrouillé.`, 'success');
  };

  // Signalement anomalie / fraude
  const openAnomalyModal = (entity) => {
    setAnomalyModalEntity(entity);
    setAnomalyDraft({
      circuit: 'SECURITE',
      motif: ANOMALY_CIRCUITS.SECURITE.motifs[0],
      observation: '',
      photo: null,
    });
  };

  const handleSaveAnomaly = () => {
    if (!anomalyModalEntity || !anomalyDraft.photo) {
      showToast('La photo de constat est obligatoire pour signaler une anomalie.', 'error');
      return;
    }
    const fk = resolveFKChain(anomalyModalEntity, entityMap);
    const now = new Date();
    const circ = ANOMALY_CIRCUITS[anomalyDraft.circuit];
    const echeance = new Date(now.getTime() + circ.heures * 3600 * 1000).toISOString();
    const id = `ANO-${String(anomalies.length + 1).padStart(3, '0')}-${now.getTime().toString().slice(-2)}`;
    const photoId = `PH-${id}`;
    setPhotos((prev) => ({ ...prev, [photoId]: { ...anomalyDraft.photo, id: photoId } }));
    const item = {
      id,
      circuit: anomalyDraft.circuit,
      motif: anomalyDraft.motif,
      entityId: anomalyModalEntity.id,
      posteId: fk.ID_POSTE || null,
      departId: fk.ID_DEPART || null,
      delegation: anomalyModalEntity.delegation,
      lat: anomalyModalEntity.lat,
      lon: anomalyModalEntity.lon,
      statut: 'Ouverte',
      createdAt: now.toISOString(),
      echeance,
      observation: anomalyDraft.observation.trim(),
      photoId,
    };
    setAnomalies((prev) => [item, ...prev]);
    enqueueSync('ANOMALIE', id, `Constat ${circ.label} (${circ.delai}) : ${item.motif} sur ${anomalyModalEntity.code}`);
    setAnomalyModalEntity(null);
    showToast(`Anomalie ${id} enregistrée (circuit ${circ.label} — ${circ.delai}).`, 'success');
  };

  // Import réel ArcGIS Postes
  const handleImportPostes = (parsed, fileName) => {
    const now = new Date().toISOString();
    let added = 0;
    let updated = 0;
    setEntities((prev) => {
      const next = [...prev];
      parsed.forEach((p) => {
        const idx = next.findIndex((e) => e.type === 'POSTE_HTA_BT' && (e.code === p.code || e.id === p.code));
        if (idx >= 0) {
          next[idx] = {
            ...next[idx],
            label: p.label,
            delegation: p.delegation,
            lat: p.lat,
            lon: p.lon,
            attrs: { ...next[idx].attrs, agence: p.agence, sd: p.sd, typePoste: p.typePoste, puissanceKva: p.puissanceKva, statut: p.statut },
          };
          updated += 1;
        } else {
          next.push({
            id: p.code,
            code: p.code,
            type: 'POSTE_HTA_BT',
            label: p.label,
            delegation: p.delegation,
            parentId: null,
            lat: p.lat,
            lon: p.lon,
            precisionGps: 2.0,
            photoId: null,
            createdAt: now,
            attrs: { agence: p.agence, sd: p.sd, typePoste: p.typePoste, puissanceKva: p.puissanceKva, statut: p.statut },
          });
          added += 1;
        }
      });
      return next;
    });
    setArcgisLogs((prev) => [
      {
        id: `LOG-${Date.now()}`,
        timestamp: now,
        direction: 'Senelec → App',
        status: 'Importé',
        detail: `Fichier ${fileName} : ${added} poste(s) ajouté(s), ${updated} mis à jour (note : photos terrain à compléter sur site).`,
      },
      ...prev,
    ]);
    enqueueSync('IMPORT', fileName, `Import référentiel ${fileName} (${added} ajoutés, ${updated} MAJ)`);
    showToast(`Import ${fileName} : ${added} ajouté(s), ${updated} mis à jour.`, 'success');
    return { added, updated };
  };

  const handleSimulateRestSync = ({ serviceUrl, layerNames, isOnline: online }) => {
    const now = new Date().toISOString();
    setArcgisLogs((prev) => [
      {
        id: `LOG-${Date.now()}`,
        timestamp: now,
        direction: 'ArcGIS REST',
        status: online ? 'Succès' : 'Mis en cache',
        detail: `${online ? 'Synchronisation' : 'Demande différée (hors-ligne)'} FeatureServer (${serviceUrl.slice(0, 52)}…) — Couches : ${layerNames.join(', ')}.`,
      },
      ...prev,
    ]);
    showToast(
      online
        ? `Référentiels Senelec synchronisés (${layerNames.length} couche(s)).`
        : 'Hors-ligne : synchronisation des référentiels mise en attente.',
      online ? 'success' : 'warn'
    );
  };

  const gnssValid = gnssPrecision <= 5.0;
  const isMapRole = activeRole !== 'arcgis_copil';

  const makeExpectedPhotoName = (typeKey, delegation, idObjet, parentId) => {
    const def = OBJECT_TYPE_MAP[typeKey] || { tag: 'OBJET' };
    const parent = parentId ? entityMap.get(parentId) : null;
    const fk = parent ? resolveFKChain(parent, entityMap) : {};
    return buildSenelecPhotoName({
      delegation,
      idPoste: typeKey === 'POSTE_HTA_BT' ? idObjet : fk.ID_POSTE || null,
      idDepart: typeKey === 'DEPART_BT' ? idObjet : fk.ID_DEPART || null,
      objetTag: def.tag,
      idObjet,
    });
  };

  return (
    <div className={`h-screen flex flex-col overflow-hidden bg-slate-100 text-slate-900 ${sunlightMode ? 'sunlight-mode' : ''}`}>
      {/* ==================== 1. EN-TÊTE PERMANENT + RÔLES ==================== */}
      <header className="bg-slate-900 text-white border-b border-slate-700 px-3 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0 z-30 sl-header">
        <div className="flex items-center gap-2.5">
          {isMapRole && (
            <button
              type="button"
              onClick={() => setPanelOpen((v) => !v)}
              className="lg:hidden min-h-[40px] min-w-[40px] rounded-xl bg-slate-800 hover:bg-slate-700 flex items-center justify-center border border-slate-600"
              title="Afficher / masquer le panneau terrain"
            >
              {panelOpen ? <ChevronLeft className="w-5 h-5" /> : <List className="w-5 h-5" />}
            </button>
          )}
          <div className="w-9 h-9 rounded-xl bg-amber-400 text-slate-950 flex items-center justify-center font-black shadow">
            <Zap className="w-5 h-5 fill-slate-950" />
          </div>
          <div className="leading-tight">
            <h1 className="text-sm sm:text-base font-extrabold tracking-tight flex items-center gap-1.5">
              RGCS Field Collector
              <span className="hidden md:inline text-[10px] font-mono px-1.5 py-0.5 rounded bg-blue-600/80 text-white">
                SENELEC BT
              </span>
            </h1>
            <p className="text-[10px] text-slate-300 hidden sm:block">
              9 789 postes · 34 000 départs · Compatible ArcGIS (Esri)
            </p>
          </div>
        </div>

        {/* Sélecteur de rôle permanent */}
        <nav aria-label="Sélecteur de rôle" className="flex items-center gap-1.5 overflow-x-auto py-0.5 max-w-full">
          {ROLES.map((r) => {
            const Icon = r.icon;
            const active = activeRole === r.id;
            return (
              <button
                key={r.id}
                type="button"
                onClick={() => {
                  setActiveRole(r.id);
                  setCaptureMode(null);
                  setDraftCoords([]);
                  if (r.id !== 'arcgis_copil') setPanelOpen(true);
                }}
                className={`min-h-[40px] px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap border transition ${
                  active
                    ? 'bg-blue-600 text-white border-blue-400 shadow sl-active-tab'
                    : 'bg-slate-800/90 text-slate-200 border-slate-700 hover:bg-slate-700'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{r.label}</span>
              </button>
            );
          })}
        </nav>

        <button
          type="button"
          onClick={() => setSunlightMode((v) => !v)}
          className={`min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-extrabold flex items-center gap-1.5 border transition ${
            sunlightMode
              ? 'bg-amber-300 text-black border-white'
              : 'bg-slate-800 text-amber-300 border-slate-600 hover:bg-slate-700'
          }`}
          title="Activer le contraste élevé pour lecture extérieure"
        >
          <Sun className="w-4 h-4" />
          <span className="hidden xl:inline">{sunlightMode ? 'Plein Soleil ON' : 'Mode Plein Soleil'}</span>
        </button>
      </header>

      {/* ==================== 2. BARRE DE STATUT TERRAIN PERMANENTE ==================== */}
      <div className="bg-white border-b border-slate-300 px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0 z-20 sl-status">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setIsOnline((v) => !v);
              showToast(!isOnline ? 'Connexion rétablie (mode En ligne).' : 'Mode Hors-ligne activé — toutes les saisies sont stockées localement.', !isOnline ? 'success' : 'warn');
            }}
            className={`min-h-[34px] px-2.5 py-1 rounded-lg font-bold flex items-center gap-1.5 border transition ${
              isOnline
                ? 'bg-emerald-50 text-emerald-800 border-emerald-300 hover:bg-emerald-100'
                : 'bg-amber-100 text-amber-950 border-amber-500 hover:bg-amber-200'
            }`}
          >
            {isOnline ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
            <span>{isOnline ? 'En ligne' : 'Hors-ligne'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowQueueModal(true)}
            className="min-h-[34px] px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 font-bold text-slate-800 flex items-center gap-1.5"
          >
            <Clock className="w-3.5 h-3.5 text-blue-700" />
            <span>File synchro :</span>
            <span className={`px-1.5 py-0.5 rounded-full text-[11px] font-mono ${syncQueue.length > 0 ? 'bg-amber-500 text-white' : 'bg-emerald-600 text-white'}`}>
              {syncQueue.length}
            </span>
          </button>

          <button
            type="button"
            disabled={isSyncing}
            onClick={handleForceSync}
            className="min-h-[34px] px-2.5 py-1 rounded-lg bg-blue-700 hover:bg-blue-800 disabled:bg-slate-400 text-white font-bold flex items-center gap-1.5 sl-primary-btn"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
            <span>{isSyncing ? 'Synchro...' : 'Forcer la synchro'}</span>
          </button>

          <span className="hidden xl:inline text-[11px] text-slate-500 font-medium">
            Dernière : <strong className="text-slate-800">{formatDateTimeFR(lastSyncAt)}</strong>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 relative">
          {/* Jauge GNSS simulée */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowGnssPopover((v) => !v)}
              className={`min-h-[34px] px-2.5 py-1 rounded-lg font-bold font-mono text-[11px] flex items-center gap-1.5 border ${
                gnssValid
                  ? 'bg-emerald-50 text-emerald-900 border-emerald-400'
                  : 'bg-red-100 text-red-900 border-red-500 animate-pulse'
              }`}
              title="Cliquer pour simuler la précision GNSS"
            >
              <Satellite className="w-3.5 h-3.5 shrink-0" />
              <span>
                ± {gnssPrecision.toFixed(1)} m — {gnssValid ? 'Précision valide < 5m' : 'BLOQUÉ > 5m'}
              </span>
            </button>
            {showGnssPopover && (
              <div className="absolute right-0 mt-1.5 w-72 rounded-xl bg-white border-2 border-slate-300 shadow-2xl p-3 z-50 text-xs text-slate-900 space-y-2.5 sl-card">
                <div className="flex items-center justify-between">
                  <span className="font-extrabold">Simulateur récepteur GNSS</span>
                  <button type="button" onClick={() => setShowGnssPopover(false)} className="p-1 hover:bg-slate-100 rounded">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <label className="block">
                  <span className="text-[11px] font-bold">Précision horizontale HRMS : ± {gnssPrecision.toFixed(1)} m</span>
                  <input
                    type="range"
                    min="0.6"
                    max="9.5"
                    step="0.1"
                    value={gnssPrecision}
                    onChange={(e) => setGnssPrecision(Number(e.target.value))}
                    className="w-full mt-1"
                  />
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  {[
                    [1.2, 'RTK ±1,2 m'],
                    [2.1, 'Valide ±2,1 m'],
                    [4.6, 'Limite ±4,6 m'],
                    [7.4, 'Dégradé ±7,4 m'],
                  ].map(([val, lbl]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => {
                        setGnssPrecision(val);
                        setShowGnssPopover(false);
                      }}
                      className={`px-2 py-1.5 rounded-lg border text-[11px] font-bold ${
                        val > 5 ? 'bg-red-50 border-red-300 text-red-800' : 'bg-emerald-50 border-emerald-300 text-emerald-800'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <span className="hidden sm:inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 border border-slate-300 text-[11px] font-mono text-slate-700" title="Persistance hors-ligne locale">
            <Database className="w-3 h-3 text-indigo-700" />
            {storageEngine} · {formatBytes(storageBytes)}
          </span>

          <button
            type="button"
            onClick={() => setShowResetModal(true)}
            className="min-h-[34px] px-2.5 py-1 rounded-lg bg-white hover:bg-red-50 text-red-700 border border-red-300 font-bold flex items-center gap-1 text-[11px]"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Réinitialiser démo</span>
          </button>
        </div>
      </div>

      {/* ==================== 3. CONTENU PRINCIPAL ==================== */}
      {isMapRole ? (
        <div className="flex-1 flex min-h-0 overflow-hidden relative">
          {/* Panneau latéral métier */}
          <aside
            className={`${
              panelOpen ? 'flex' : 'hidden lg:flex'
            } flex-col w-full sm:w-[410px] xl:w-[445px] shrink-0 bg-slate-50 border-r border-slate-300 min-h-0 overflow-y-auto z-[18] absolute lg:static inset-0 sl-surface`}
          >
            {/* Bandeau HSE pour Équipes Poste & Départ */}
            {(activeRole === 'poste' || activeRole === 'depart') && (
              <div
                className={`px-3.5 py-2.5 border-b flex items-center justify-between gap-2 shrink-0 ${
                  hse.validated ? 'bg-emerald-50 border-emerald-300 text-emerald-950' : 'bg-amber-100 border-amber-400 text-amber-950'
                }`}
              >
                <div className="flex items-center gap-2 text-xs min-w-0">
                  {hse.validated ? (
                    <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                  ) : (
                    <HardHat className="w-4 h-4 text-amber-800 shrink-0" />
                  )}
                  <div className="truncate">
                    <p className="font-extrabold leading-tight">
                      {hse.validated ? 'HSE validé — Collecte autorisée' : 'Briefing HSE requis avant collecte'}
                    </p>
                    <p className="text-[10px] truncate">
                      {hse.validated
                        ? `${hse.equipeCode} · ${hse.monteurNom} (${hse.habilitation}) & ${hse.agentNom}`
                        : 'EPI obligatoires + habilitation binôme (1 monteur + 1 agent)'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowHseModal(true)}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-extrabold shrink-0 border ${
                    hse.validated
                      ? 'bg-white border-emerald-400 text-emerald-900'
                      : 'bg-slate-900 border-slate-900 text-amber-300'
                  }`}
                >
                  {hse.validated ? 'Voir HSE' : 'Valider HSE'}
                </button>
              </div>
            )}

            {/* ---------------- VUE ÉQUIPE POSTE ---------------- */}
            {activeRole === 'poste' && (
              <div className="p-3.5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-extrabold text-slate-900">Équipe Poste HTA/BT (18 équipes)</h2>
                    <p className="text-[11px] text-slate-600">Étape 1 : qualifier poste, transfo, tableau & étiqueter les départs.</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => startCapture('POSTE_HTA_BT')}
                    className="min-h-[38px] px-2.5 py-1.5 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold flex items-center gap-1 shrink-0 sl-primary-btn"
                  >
                    <Plus className="w-4 h-4" /> Poste
                  </button>
                </div>

                {/* Filtre & liste Postes */}
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      placeholder="Rechercher poste / agence..."
                      value={posteSearch}
                      onChange={(e) => setPosteSearch(e.target.value)}
                      className="w-full pl-8 pr-2.5 py-2 text-xs rounded-xl border border-slate-300 bg-white"
                    />
                  </div>
                  <select
                    value={posteDelFilter}
                    onChange={(e) => setPosteDelFilter(e.target.value)}
                    className="px-2.5 py-2 text-xs font-bold rounded-xl border border-slate-300 bg-white"
                  >
                    <option value="Toutes">Toutes DR</option>
                    {DELEGATIONS.map((d) => (
                      <option key={d.code} value={d.code}>{d.code}</option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5 max-h-40 overflow-y-auto pr-0.5">
                  {filteredPostes.map((p) => {
                    const active = p.id === selectedPosteId;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setSelectedPosteId(p.id);
                          setSelectedEntityId(p.id);
                          flyTo(p.lat, p.lon, 17);
                        }}
                        className={`w-full text-left p-2.5 rounded-xl border text-xs transition flex items-center justify-between gap-2 ${
                          active ? 'bg-slate-900 text-white border-slate-900' : 'bg-white hover:bg-slate-100 border-slate-200 sl-card'
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="font-extrabold truncate">{p.label}</p>
                          <p className={`text-[10px] font-mono truncate ${active ? 'text-slate-300' : 'text-slate-500'}`}>
                            {p.code} · {p.delegation} · {p.attrs?.typePoste} · {p.attrs?.puissanceKva} kVA
                          </p>
                        </div>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                            p.attrs?.statut === 'Validé N1'
                              ? 'bg-emerald-500 text-white'
                              : p.attrs?.statut === 'Qualifié Poste'
                              ? 'bg-blue-500 text-white'
                              : 'bg-amber-400 text-slate-950'
                          }`}
                        >
                          {p.attrs?.statut || 'À qualifier'}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Fiche du poste sélectionné */}
                {selectedPoste && (
                  <div className="space-y-3 border-t border-slate-300 pt-3">
                    <div className="bg-white rounded-xl border border-slate-200 p-3 space-y-2.5 sl-card">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-[10px] font-mono font-bold text-blue-700">{selectedPoste.code}</p>
                          <h3 className="text-sm font-extrabold text-slate-900">{selectedPoste.label}</h3>
                          <p className="text-[11px] text-slate-600">{selectedPoste.attrs?.agence} · {selectedPoste.attrs?.sd}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => openAnomalyModal(selectedPoste)}
                          className="px-2.5 py-1.5 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 border border-red-300 text-[11px] font-bold flex items-center gap-1"
                        >
                          <Flag className="w-3.5 h-3.5" /> Anomalie
                        </button>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <label className="text-[10px] font-bold text-slate-600">
                          Type de poste
                          <select
                            value={selectedPoste.attrs?.typePoste || POSTE_TYPES[0]}
                            onChange={(e) => updateEntity(selectedPoste.id, { attrs: { typePoste: e.target.value } })}
                            className="mt-0.5 w-full px-2 py-1.5 text-xs rounded-lg border border-slate-300 bg-white"
                          >
                            {POSTE_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                          </select>
                        </label>
                        <label className="text-[10px] font-bold text-slate-600">
                          Puissance (kVA)
                          <select
                            value={selectedPoste.attrs?.puissanceKva || 250}
                            onChange={(e) => updateEntity(selectedPoste.id, { attrs: { puissanceKva: Number(e.target.value) } })}
                            className="mt-0.5 w-full px-2 py-1.5 text-xs rounded-lg border border-slate-300 bg-white font-mono"
                          >
                            {TRANSFO_PUISSANCES.map((k) => <option key={k} value={k}>{k} kVA</option>)}
                          </select>
                        </label>
                      </div>

                      {/* Transfo & Tableau BT */}
                      <div className="grid grid-cols-2 gap-2 pt-1">
                        <div className="rounded-lg bg-slate-50 border border-slate-200 p-2 sl-muted">
                          <div className="flex items-center justify-between">
                            <span className="text-[10px] font-extrabold text-indigo-800">Transformateur</span>
                            <button
                              type="button"
                              onClick={() => handleQuickAddTransfoOrTableau('TRANSFORMATEUR')}
                              className="text-[10px] font-bold text-blue-700 hover:underline"
                            >
                              + Ajouter
                            </button>
                          </div>
                          {posteChildren.transfos.length > 0 ? (
                            posteChildren.transfos.map((tr) => (
                              <button
                                key={tr.id}
                                type="button"
                                onClick={() => { setSelectedEntityId(tr.id); setDetailOpen(true); }}
                                className="mt-1 w-full text-left text-[11px] font-bold text-slate-800 hover:text-blue-700 truncate"
                              >
                                {tr.attrs?.puissanceKva} kVA · {tr.attrs?.numeroSerie}
                              </button>
                            ))
                          ) : (
                            <p className="text-[10px] text-red-600 font-bold mt-1">Requis avant départ</p>
                          )}
                        </div>

                        <div className="rounded-lg bg-slate-50 border border-slate-200 p-2 sl-muted">
                          <div className="flex items-center justify-between">
                            <span className="text-[10px] font-extrabold text-sky-800">Tableau BT</span>
                            <button
                              type="button"
                              onClick={() => handleQuickAddTransfoOrTableau('TABLEAU_BT')}
                              className="text-[10px] font-bold text-blue-700 hover:underline"
                            >
                              + Ajouter
                            </button>
                          </div>
                          {posteChildren.tableaux.length > 0 ? (
                            posteChildren.tableaux.map((tb) => (
                              <div key={tb.id} className="mt-1 flex items-center justify-between gap-1">
                                <select
                                  value={tb.attrs?.typeTableau || 'TIPI'}
                                  onChange={(e) => updateEntity(tb.id, { label: `Tableau BT ${e.target.value}`, attrs: { typeTableau: e.target.value } })}
                                  className="w-full text-[11px] font-bold px-1.5 py-0.5 rounded border border-slate-300 bg-white"
                                >
                                  {TABLEAU_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                                </select>
                              </div>
                            ))
                          ) : (
                            <p className="text-[10px] text-red-600 font-bold mt-1">TUR/TIPI/T4800 requis</p>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Départs BT du poste */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <h4 className="text-xs font-extrabold uppercase tracking-wide text-slate-700">
                          Départs BT ({posteChildren.departs.length})
                        </h4>
                        <button
                          type="button"
                          onClick={() => setNewDepartOpen((v) => !v)}
                          className="min-h-[34px] px-2.5 py-1 rounded-lg bg-slate-900 text-white text-[11px] font-bold flex items-center gap-1"
                        >
                          <Plus className="w-3.5 h-3.5" /> Nouveau départ
                        </button>
                      </div>

                      {newDepartOpen && (
                        <div className="bg-white rounded-xl border-2 border-blue-600 p-3 space-y-2.5 shadow sl-card">
                          <p className="text-xs font-extrabold text-blue-900">Créer & identifier un Départ BT</p>
                          <input
                            type="text"
                            placeholder="Nom du départ (ex: Départ D2 — Cité Mixta)"
                            value={newDepartDraft.label}
                            onChange={(e) => setNewDepartDraft((d) => ({ ...d, label: e.target.value }))}
                            className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-300"
                          />
                          <div className="grid grid-cols-2 gap-2">
                            <input
                              type="text"
                              placeholder="Quartier / Village *"
                              value={newDepartDraft.quartier}
                              onChange={(e) => setNewDepartDraft((d) => ({ ...d, quartier: e.target.value }))}
                              className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-300"
                            />
                            <select
                              value={newDepartDraft.modePose}
                              onChange={(e) => setNewDepartDraft((d) => ({ ...d, modePose: e.target.value }))}
                              className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-300 bg-white"
                            >
                              {MODES_POSE.map((m) => <option key={m} value={m} className="capitalize">{m}</option>)}
                            </select>
                          </div>
                          <label className="block text-[10px] font-bold text-slate-600">
                            Méthode d’identification câble
                            <select
                              value={newDepartDraft.methodeIdentification}
                              onChange={(e) => setNewDepartDraft((d) => ({ ...d, methodeIdentification: e.target.value }))}
                              className="mt-0.5 w-full px-2.5 py-2 text-xs rounded-lg border border-slate-300 bg-white"
                            >
                              {IDENTIFICATION_METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
                            </select>
                          </label>
                          <input
                            type="text"
                            placeholder="N° étiquette câble posée (ex: ETQ-DKR-002-D2) *"
                            value={newDepartDraft.numeroEtiquette}
                            onChange={(e) => setNewDepartDraft((d) => ({ ...d, numeroEtiquette: e.target.value }))}
                            className="w-full px-2.5 py-2 text-xs font-mono rounded-lg border border-slate-300"
                          />
                          <PhotoField
                            compact
                            label="Photo marquage étiquette *"
                            photo={newDepartDraft.photo}
                            expectedFileName={buildSenelecPhotoName({
                              delegation: selectedPoste.delegation,
                              idPoste: selectedPoste.code,
                              idDepart: `DEP-${selectedPoste.id.replace('PST-', '')}-D${posteChildren.departs.length + 1}`,
                              objetTag: 'DEPART',
                              idObjet: `DEP-D${posteChildren.departs.length + 1}`,
                            })}
                            onCaptureSimulated={() => {
                              const fileName = buildSenelecPhotoName({
                                delegation: selectedPoste.delegation,
                                idPoste: selectedPoste.code,
                                idDepart: `DEP-${selectedPoste.id.replace('PST-', '')}-D${posteChildren.departs.length + 1}`,
                                objetTag: 'DEPART',
                                idObjet: `DEP-D${posteChildren.departs.length + 1}`,
                              });
                              setNewDepartDraft((d) => ({
                                ...d,
                                photo: {
                                  fileName,
                                  capturedAt: new Date().toISOString(),
                                  dataUrl: captureCanvasPhotoJpeg({
                                    fileName,
                                    title: `Étiquette ${d.numeroEtiquette || 'DEPART'}`,
                                    subtitle: d.methodeIdentification.slice(0, 34),
                                    delegation: selectedPoste.delegation,
                                    lat: selectedPoste.lat,
                                    lon: selectedPoste.lon,
                                    precision: gnssPrecision,
                                  }),
                                },
                              }));
                            }}
                            onUploadFile={(dataUrl) => {
                              const fileName = buildSenelecPhotoName({
                                delegation: selectedPoste.delegation,
                                idPoste: selectedPoste.code,
                                idDepart: `DEP-NEW`,
                                objetTag: 'DEPART',
                                idObjet: `DEP-NEW`,
                              });
                              setNewDepartDraft((d) => ({ ...d, photo: { fileName, dataUrl, capturedAt: new Date().toISOString() } }));
                            }}
                            onRemove={() => setNewDepartDraft((d) => ({ ...d, photo: null }))}
                          />
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={handleCreateDepart}
                              className="flex-1 min-h-[40px] rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold sl-primary-btn"
                            >
                              Enregistrer le départ
                            </button>
                            <button
                              type="button"
                              onClick={() => setNewDepartOpen(false)}
                              className="px-3 rounded-xl bg-slate-100 border border-slate-300 text-xs font-bold"
                            >
                              Annuler
                            </button>
                          </div>
                        </div>
                      )}

                      {posteChildren.departs.map((dep) => {
                        const isReady = dep.attrs?.statut !== 'À qualifier';
                        return (
                          <div key={dep.id} className="bg-white rounded-xl border border-slate-200 p-3 space-y-2 sl-card">
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: dep.attrs?.color || '#2563eb' }} />
                                <div className="min-w-0">
                                  <p className="text-xs font-extrabold text-slate-900 truncate">{dep.label}</p>
                                  <p className="text-[10px] font-mono text-slate-500">
                                    {dep.code} · {dep.attrs?.quartier || 'Sans quartier'}
                                  </p>
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => { setSelectedEntityId(dep.id); setDetailOpen(true); }}
                                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600"
                                title="Modifier la fiche départ"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                            <div className="grid grid-cols-2 gap-1.5 text-[10px]">
                              <span className="px-2 py-1 rounded bg-slate-100 text-slate-700 font-semibold truncate">
                                {dep.attrs?.methodeIdentification?.includes('MADE') ? 'MADE LCI-400 (440V)' : 'Coupure ciblée'}
                              </span>
                              <input
                                type="text"
                                placeholder="N° étiquette *"
                                value={dep.attrs?.numeroEtiquette || ''}
                                onChange={(e) => updateEntity(dep.id, { attrs: { numeroEtiquette: e.target.value } })}
                                className={`px-2 py-1 rounded border font-mono text-[10px] ${
                                  dep.attrs?.numeroEtiquette ? 'border-emerald-300 bg-emerald-50' : 'border-red-400 bg-red-50'
                                }`}
                              />
                            </div>
                            {!isReady ? (
                              <button
                                type="button"
                                onClick={() => handleMarkDepartReady(dep)}
                                className="w-full min-h-[38px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1.5"
                              >
                                <CheckCircle2 className="w-4 h-4" /> Passer « Prêt pour relevé terrain »
                              </button>
                            ) : (
                              <div className="text-[11px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5 flex items-center justify-between">
                                <span className="flex items-center gap-1">
                                  <CheckCircle2 className="w-3.5 h-3.5" /> {dep.attrs?.statut}
                                </span>
                                <span className="font-mono text-[10px]">{dep.attrs?.numeroEtiquette}</span>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* ---------------- VUE ÉQUIPE DÉPART ---------------- */}
            {activeRole === 'depart' && (
              <div className="p-3.5 space-y-4">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-extrabold text-slate-900">Équipe Départ BT (120→138 éq.)</h2>
                    <select
                      aria-label="Délégation Équipe Départ"
                      value={departDelFilter}
                      onChange={(e) => {
                        const code = e.target.value;
                        setDepartDelFilter(code);
                        const dObj = DELEGATIONS.find((x) => x.code === code);
                        if (dObj) flyTo(dObj.center[0], dObj.center[1], dObj.zoom);
                        const nextReady = entities.find((x) => x.type === 'DEPART_BT' && x.delegation === code && x.attrs?.statut === 'Prêt pour relevé terrain');
                        setSelectedDepartId(nextReady?.id || null);
                      }}
                      className="px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-extrabold"
                    >
                      {DELEGATIONS.map((d) => <option key={d.code} value={d.code}>{d.code}</option>)}
                    </select>
                  </div>
                  <p className="text-[11px] text-slate-600 mt-0.5">
                    Étape 2 : seuls les départs <strong>« Prêt pour relevé terrain »</strong> sont affectables.
                    {departQueueStats.lockedPoste.length > 0 && (
                      <span className="text-amber-700 font-bold"> ({departQueueStats.lockedPoste.length} encore en préparation Poste)</span>
                    )}
                  </p>
                </div>

                {/* Liste départs prêts pour relevé terrain */}
                <div className="space-y-1.5">
                  {departQueueStats.ready.map((dep) => {
                    const active = dep.id === selectedDepartId;
                    const eng = computeDepartEngineering(dep, entities, entityMap);
                    return (
                      <button
                        key={dep.id}
                        type="button"
                        onClick={() => {
                          setSelectedDepartId(dep.id);
                          flyTo(dep.lat, dep.lon, 16);
                        }}
                        className={`w-full text-left p-2.5 rounded-xl border text-xs transition ${
                          active ? 'bg-slate-900 text-white border-slate-900' : 'bg-white hover:bg-slate-100 border-slate-200 sl-card'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-extrabold flex items-center gap-1.5 truncate">
                            <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: dep.attrs?.color || '#2563eb' }} />
                            {dep.label}
                          </span>
                          <span className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded ${eng?.alerteLongueur ? 'bg-red-600 text-white' : active ? 'bg-slate-700 text-amber-300' : 'bg-slate-100 text-slate-700'}`}>
                            {eng?.longueurTotaleM || 0} m
                          </span>
                        </div>
                        <div className={`flex items-center justify-between text-[10px] mt-1 ${active ? 'text-slate-300' : 'text-slate-500'}`}>
                          <span className="font-mono">{dep.attrs?.numeroEtiquette} · {dep.attrs?.modePose}</span>
                          <span>{eng?.nbCompteurs || 0} compteurs</span>
                        </div>
                      </button>
                    );
                  })}
                  {departQueueStats.ready.length === 0 && (
                    <div className="rounded-xl bg-amber-50 border border-amber-300 p-3 text-xs text-amber-950">
                      Aucun départ au statut <strong>« Prêt pour relevé terrain »</strong> dans <strong>{departDelFilter}</strong>.
                      {departQueueStats.done.length > 0 && ` (${departQueueStats.done.length} déjà terminé(s)/validé(s) N1).`}
                    </div>
                  )}
                </div>

                {/* Calculateur temps réel phases & chute de tension */}
                {selectedDepart && selectedDepartEng && (
                  <PhaseBalanceCard
                    depart={selectedDepart}
                    eng={selectedDepartEng}
                    onAdjustLength={(depId, val) => updateEntity(depId, { attrs: { longueurAjusteeM: val } })}
                  />
                )}

                {/* Palette des 12 objets normalisés à saisir sur la carte */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-extrabold uppercase tracking-wide text-slate-700">
                      Saisir sur la carte (12 objets Senelec)
                    </h3>
                    <span className="text-[10px] text-slate-500 font-semibold">Clic carte</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {OBJECT_TYPES.map((obj) => {
                      const isActive = captureMode?.type === obj.key;
                      const count = entities.filter((e) => {
                        if (e.type !== obj.key) return false;
                        if (!selectedDepart) return e.delegation === departDelFilter;
                        return resolveFKChain(e, entityMap).ID_DEPART === (selectedDepart.code || selectedDepart.id) || e.id === selectedDepart.id;
                      }).length;
                      return (
                        <button
                          key={obj.key}
                          type="button"
                          onClick={() => startCapture(obj.key)}
                          className={`min-h-[44px] px-2.5 py-2 rounded-xl border text-left transition flex items-center justify-between gap-1.5 ${
                            isActive
                              ? 'bg-amber-400 text-slate-950 border-slate-950 ring-2 ring-amber-300 font-extrabold'
                              : 'bg-white hover:bg-blue-50 border-slate-300 text-slate-900 sl-card'
                          }`}
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <span
                              className="w-6 h-6 rounded-lg text-white text-[10px] font-black flex items-center justify-center shrink-0"
                              style={{ backgroundColor: obj.color }}
                            >
                              {obj.glyph}
                            </span>
                            <span className="text-[11px] font-bold leading-tight truncate">{obj.short}</span>
                          </span>
                          <span className="text-[10px] font-mono text-slate-500 shrink-0">{count}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Alerte stricte vie privée */}
                <div className="rounded-xl bg-slate-900 text-slate-100 p-3 text-[11px] flex items-start gap-2">
                  <Ban className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  <span>
                    <strong>Interdiction stricte :</strong> ne jamais collecter le <strong>numéro de téléphone client</strong>. Sur anomalie/fraude, rester en <strong>constat strict</strong> sans intervention technique.
                  </span>
                </div>
              </div>
            )}

            {/* ---------------- VUE SUPERVISEUR QUALITÉ N1 ---------------- */}
            {activeRole === 'qualite' && (
              <div className="p-3.5 space-y-4">
                <div>
                  <h2 className="text-sm font-extrabold text-slate-900">Autocontrôle Qualité N1 (PROQUELEC)</h2>
                  <p className="text-[11px] text-slate-600">8 indicateurs (Q01–Q07 bloquants, Q08 alerte ingénierie BT).</p>
                </div>

                <div className="grid grid-cols-1 gap-2">
                  <div className="grid grid-cols-2 gap-2">
                    <label className="text-[10px] font-bold text-slate-600">
                      Lot Délégation
                      <select
                        value={n1Delegation}
                        onChange={(e) => {
                          setN1Delegation(e.target.value);
                          setN1PosteFilter('ALL');
                          const d = DELEGATIONS.find((x) => x.code === e.target.value);
                          if (d) flyTo(d.center[0], d.center[1], d.zoom);
                        }}
                        className="mt-0.5 w-full px-2.5 py-2 text-xs font-bold rounded-xl border border-slate-300 bg-white"
                      >
                        {DELEGATIONS.map((d) => (
                          <option key={d.code} value={d.code}>
                            {d.code} {effectiveN1Validations[d.code]?.validated ? '✓ Validé' : ''}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="text-[10px] font-bold text-slate-600">
                      Filtrer par Poste
                      <select
                        value={n1PosteFilter}
                        onChange={(e) => setN1PosteFilter(e.target.value)}
                        className="mt-0.5 w-full px-2.5 py-2 text-xs rounded-xl border border-slate-300 bg-white"
                      >
                        <option value="ALL">Tous les postes</option>
                        {entities
                          .filter((e) => e.type === 'POSTE_HTA_BT' && e.delegation === n1Delegation)
                          .map((p) => (
                            <option key={p.id} value={p.code}>{p.code}</option>
                          ))}
                      </select>
                    </label>
                  </div>
                  <label className="text-[10px] font-bold text-slate-600">
                    Superviseur signataire (10 superviseurs PROQUELEC)
                    <select
                      value={n1Supervisor}
                      onChange={(e) => setN1Supervisor(e.target.value)}
                      className="mt-0.5 w-full px-2.5 py-2 text-xs rounded-xl border border-slate-300 bg-white"
                    >
                      {PROQUELEC_SUPERVISEURS.map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                  </label>
                </div>

                {/* Bouton de validation N1 verrouillé tant qu'il reste un blocage sur le lot délégation */}
                {effectiveN1Validations[n1Delegation]?.validated ? (
                  <div className="rounded-xl bg-emerald-50 border-2 border-emerald-500 p-3 text-xs text-emerald-950 space-y-1">
                    <p className="font-extrabold flex items-center gap-1.5">
                      <Unlock className="w-4 h-4 text-emerald-700" />
                      Lot {n1Delegation} VALIDÉ N1 — Export ArcGIS autorisé
                    </p>
                    <p className="text-[11px]">{effectiveN1Validations[n1Delegation].supervisor}</p>
                    <p className="text-[10px] font-mono text-emerald-800">{formatDateTimeFR(effectiveN1Validations[n1Delegation].validatedAt)}</p>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={!fullDelegationN1Report.canValidate}
                    onClick={handleValidateN1Lot}
                    className={`w-full min-h-[48px] px-3 py-2.5 rounded-xl text-xs font-extrabold flex items-center justify-center gap-2 border-2 transition ${
                      fullDelegationN1Report.canValidate
                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-800 shadow-lg sl-primary-btn'
                        : 'bg-slate-200 text-slate-500 border-slate-300 cursor-not-allowed'
                    }`}
                  >
                    {fullDelegationN1Report.canValidate ? <Unlock className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
                    <span>
                      {fullDelegationN1Report.canValidate
                        ? 'Valider lot N1 → Autoriser export Senelec (N2/N3)'
                        : `Verrouillé — ${fullDelegationN1Report.blockingErrors.length} anomalie(s) bloquante(s)`}
                    </span>
                  </button>
                )}

                {/* 8 indicateurs Q01–Q08 */}
                <div className="space-y-1.5">
                  {n1Report.indicators.map((ind) => (
                    <div key={ind.code} className="bg-white rounded-xl border border-slate-200 p-2.5 flex items-center justify-between gap-2 text-xs sl-card">
                      <div className="min-w-0">
                        <p className="font-extrabold text-slate-900 flex items-center gap-1.5">
                          <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-slate-100 border border-slate-300">{ind.code}</span>
                          <span className="truncate">{ind.title}</span>
                        </p>
                        <p className="text-[10px] text-slate-500 mt-0.5">
                          {ind.blocking ? 'Indicateur bloquant' : 'Avertissement non bloquant'} · {ind.ok}/{ind.total} conforme(s)
                        </p>
                      </div>
                      <span
                        className={`px-2 py-1 rounded-lg text-[10px] font-extrabold shrink-0 ${
                          ind.status === 'green'
                            ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                            : ind.status === 'orange'
                            ? 'bg-amber-100 text-amber-900 border border-amber-400'
                            : 'bg-red-600 text-white'
                        }`}
                      >
                        {ind.errCount === 0 ? 'OK 100%' : `${ind.errCount} ${ind.blocking ? 'ERR' : 'ALRT'}`}
                      </span>
                    </div>
                  ))}
                </div>

                {/* Liste cliquable des erreurs à corriger */}
                <div className="space-y-2">
                  <h3 className="text-xs font-extrabold uppercase tracking-wide text-slate-700">
                    Points à corriger ({n1Report.errors.length})
                  </h3>
                  {n1Report.errors.length === 0 ? (
                    <div className="rounded-xl bg-emerald-50 border border-emerald-300 p-3 text-xs text-emerald-900 font-semibold flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      Aucune erreur détectée sur ce périmètre. Astuce : testez Dakar, DRCO ou DRS pour voir le blocage en action.
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {n1Report.errors.map((err) => (
                        <button
                          key={err.id}
                          type="button"
                          onClick={() => {
                            setSelectedEntityId(err.entityId);
                            setDetailOpen(true);
                            if (Number.isFinite(err.lat)) flyTo(err.lat, err.lon, 18);
                            if (window.innerWidth < 900) setPanelOpen(false);
                          }}
                          className={`w-full text-left p-2.5 rounded-xl border text-xs transition hover:shadow ${
                            err.severity === 'blocking'
                              ? 'bg-red-50 hover:bg-red-100 border-red-300 text-red-950'
                              : 'bg-amber-50 hover:bg-amber-100 border-amber-300 text-amber-950'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono font-extrabold text-[11px]">
                              {err.code} · {err.entityCode}
                            </span>
                            <span className="text-[10px] font-bold flex items-center gap-0.5 underline">
                              Corriger <ChevronRight className="w-3 h-3" />
                            </span>
                          </div>
                          <p className="text-[11px] mt-0.5 leading-snug">{err.message}</p>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </aside>

          {/* Carte Leaflet */}
          <main className="flex-1 relative min-w-0 min-h-0">
            <FieldMap
              entities={entities}
              entityMap={entityMap}
              anomalies={anomalies}
              selectedEntityId={selectedEntityId}
              selectedDepartId={activeRole === 'depart' ? selectedDepartId : null}
              onSelectEntity={(id) => {
                setSelectedEntityId(id);
                const ent = entityMap.get(id);
                if (activeRole === 'poste' && ent?.type === 'POSTE_HTA_BT') {
                  setSelectedPosteId(id);
                } else {
                  setDetailOpen(true);
                }
              }}
              captureMode={captureMode}
              draftCoords={draftCoords}
              onMapClick={handleMapClick}
              onFinishDraft={handleFinishDraft}
              onCancelCapture={() => {
                setCaptureMode(null);
                setDraftCoords([]);
              }}
              isOnline={isOnline}
              sunlightMode={sunlightMode}
              mapViewRef={mapViewRef}
              flyTarget={flyTarget}
              layoutTick={layoutTick}
              errorEntityIds={errorEntityIds}
            />
          </main>
        </div>
      ) : (
        /* ---------------- VUE CONNECTEUR ARCGIS / COPIL ---------------- */
        <main className="flex-1 overflow-y-auto p-4 sm:p-6">
          <div className="max-w-[1380px] mx-auto space-y-5">
            <div className="flex flex-wrap items-center gap-2 bg-white border border-slate-200 rounded-2xl p-1.5 shadow-sm sl-card w-fit">
              {[
                { id: 'copil', label: 'Pilotage COPIL (A01 / A03)', icon: BarChart3 },
                { id: 'arcgis', label: 'Connecteur & Échange ArcGIS', icon: Server },
                { id: 'anomalies', label: `Registre Anomalies (${anomalies.length})`, icon: ShieldAlert },
              ].map((tab) => {
                const Icon = tab.icon;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setAdminTab(tab.id)}
                    className={`min-h-[42px] px-4 py-2 rounded-xl text-xs font-extrabold flex items-center gap-2 transition ${
                      adminTab === tab.id ? 'bg-slate-900 text-white sl-primary-btn' : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {adminTab === 'copil' && (
              <CopilDashboard
                entities={entities}
                anomalies={anomalies}
                reserves={reserves}
                n1Validations={effectiveN1Validations}
                onResolveReserve={(resId) => {
                  setReserves((prev) => prev.map((r) => (r.id === resId ? { ...r, statut: 'Levée' } : r)));
                  enqueueSync('RESERVE', resId, `Réserve ${resId} marquée levée`);
                  showToast(`Réserve ${resId} marquée levée.`, 'success');
                }}
              />
            )}

            {adminTab === 'arcgis' && (
              <ArcGisConnector
                entities={entities}
                photos={photos}
                anomalies={anomalies}
                entityMap={entityMap}
                n1Validations={effectiveN1Validations}
                arcgisLogs={arcgisLogs}
                isOnline={isOnline}
                onImportPostes={handleImportPostes}
                onSimulateRestSync={handleSimulateRestSync}
                onPreviewGeoJson={(fc, title) => {
                  setCopiedGeoJson(false);
                  setGeojsonPreview({ title, count: fc.features.length, text: JSON.stringify(fc, null, 2) });
                }}
                onLogExport={(detail) => {
                  setArcgisLogs((prev) => [
                    { id: `LOG-${Date.now()}`, timestamp: new Date().toISOString(), direction: 'App → Senelec', status: 'Exporté', detail },
                    ...prev,
                  ]);
                  showToast(detail, 'success');
                }}
              />
            )}

            {adminTab === 'anomalies' && (
              <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm sl-card space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-extrabold text-slate-900">Registre des Anomalies & Fraudes (Mode constat strict)</h2>
                    <p className="text-xs text-slate-600">Sécurité (urgence 48h) · Commercial (15 jours) · Réseau (15 jours)</p>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {anomalies.map((a) => {
                    const circ = ANOMALY_CIRCUITS[a.circuit];
                    const ph = a.photoId ? photos[a.photoId] : null;
                    return (
                      <div key={a.id} className="rounded-2xl border border-slate-200 overflow-hidden bg-slate-50 flex flex-col sl-card">
                        {ph && <img src={ph.dataUrl} alt={ph.fileName} className="w-full h-32 object-cover bg-slate-900" />}
                        <div className="p-3.5 space-y-2 flex-1 flex flex-col">
                          <div className="flex items-center justify-between gap-2">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${circ.badgeClass}`}>
                              {circ.label} · {circ.delai}
                            </span>
                            <span className="font-mono text-[10px] font-bold text-slate-500">{a.id} · {a.delegation}</span>
                          </div>
                          <p className="text-sm font-extrabold text-slate-900">{a.motif}</p>
                          <p className="text-xs text-slate-700 flex-1">{a.observation || 'Aucune observation complémentaire.'}</p>
                          <p className="text-[10px] font-mono text-slate-500">
                            Objet : {a.entityId} · Échéance : {formatDateTimeFR(a.echeance)}
                          </p>
                          <div className="flex items-center gap-2 pt-2 border-t border-slate-200">
                            <button
                              type="button"
                              onClick={() => {
                                setActiveRole('qualite');
                                setN1Delegation(a.delegation);
                                setSelectedEntityId(a.entityId);
                                setDetailOpen(true);
                                flyTo(a.lat, a.lon, 18);
                              }}
                              className="flex-1 py-1.5 rounded-lg bg-white border border-slate-300 text-[11px] font-bold hover:bg-slate-100"
                            >
                              Voir sur carte
                            </button>
                            <select
                              value={a.statut}
                              onChange={(e) => {
                                setAnomalies((prev) => prev.map((x) => (x.id === a.id ? { ...x, statut: e.target.value } : x)));
                                enqueueSync('ANOMALIE_STATUT', a.id, `${a.id} → ${e.target.value}`);
                              }}
                              className="py-1.5 px-2 rounded-lg border border-slate-300 bg-white text-[11px] font-bold"
                            >
                              <option value="Ouverte">Ouverte</option>
                              <option value="Transmise Senelec">Transmise Senelec</option>
                              <option value="Résolue">Résolue</option>
                            </select>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </main>
      )}

      {/* ==================== 4. TIROIR FICHE OBJET & CORRECTION N1 ==================== */}
      {detailOpen && selectedEntity && (
        <div className="fixed inset-0 z-40 flex justify-end bg-slate-950/40 backdrop-blur-[1px]" onClick={() => setDetailOpen(false)}>
          <div
            className="w-full max-w-md bg-white h-full shadow-2xl border-l border-slate-300 flex flex-col overflow-hidden sl-surface"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 bg-slate-900 text-white flex items-start justify-between gap-2 shrink-0">
              <div className="min-w-0">
                <p className="text-[10px] font-mono text-amber-300 font-bold">
                  {OBJECT_TYPE_MAP[selectedEntity.type]?.label} · {selectedEntity.code} · {selectedEntity.delegation}
                </p>
                <h3 className="text-sm font-extrabold truncate mt-0.5">{selectedEntity.label}</h3>
              </div>
              <button type="button" onClick={() => setDetailOpen(false)} className="p-1.5 rounded-lg hover:bg-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
              {/* Bouton rapide Anomalie / Fraude */}
              <button
                type="button"
                onClick={() => openAnomalyModal(selectedEntity)}
                className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white font-extrabold flex items-center justify-center gap-2 shadow"
              >
                <ShieldAlert className="w-4 h-4" />
                Signaler une anomalie / fraude (constat strict)
              </button>

              {/* Erreurs N1 éventuelles sur cet objet */}
              {(() => {
                const errs = evaluateN1Quality(selectedEntity.delegation, entities, photos, entityMap).errors.filter(
                  (er) => er.entityId === selectedEntity.id
                );
                if (errs.length === 0) return null;
                return (
                  <div className="space-y-1.5">
                    {errs.map((er) => (
                      <div
                        key={er.id}
                        className={`p-2.5 rounded-xl border text-[11px] font-semibold flex items-start gap-2 ${
                          er.severity === 'blocking' ? 'bg-red-50 border-red-400 text-red-950' : 'bg-amber-50 border-amber-400 text-amber-950'
                        }`}
                      >
                        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>
                          <strong>{er.code} :</strong> {er.message}
                        </span>
                      </div>
                    ))}
                  </div>
                );
              })()}

              {/* Chaîne de clés étrangères Senelec */}
              {(() => {
                const fk = resolveFKChain(selectedEntity, entityMap);
                const keys = ['ID_POSTE', 'ID_TRANSFO', 'ID_TABLEAU_BT', 'ID_DEPART', 'ID_TRONCON', 'ID_SUPPORT', 'ID_BRANCHEMENT', 'ID_PDL', 'NUM_COMPTEUR'];
                return (
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-1.5 sl-muted">
                    <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                      <Link2 className="w-3.5 h-3.5 text-blue-700" /> Chaîne de clés étrangères (ArcGIS / H2MC)
                    </p>
                    <div className="grid grid-cols-2 gap-1 text-[10px] font-mono">
                      {keys.map((k) => (
                        <div key={k} className="flex flex-col bg-white px-2 py-1 rounded border border-slate-200">
                          <span className="text-slate-400 text-[9px]">{k}</span>
                          <span className={`font-bold truncate ${fk[k] ? 'text-slate-900' : 'text-slate-300'}`}>
                            {fk[k] || '—'}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {/* Champs éditables (permet la correction immédiate des blocages N1) */}
              <div className="space-y-3">
                <label className="block font-bold text-slate-700">
                  Libellé
                  <input
                    type="text"
                    value={selectedEntity.label}
                    onChange={(e) => updateEntity(selectedEntity.id, { label: e.target.value })}
                    className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                  />
                </label>

                {selectedEntity.type !== 'POSTE_HTA_BT' && (
                  <label className="block font-bold text-slate-700">
                    Parent hiérarchique (correction orphelin Q01/Q07)
                    <select
                      value={selectedEntity.parentId || ''}
                      onChange={(e) => updateEntity(selectedEntity.id, { parentId: e.target.value || null })}
                      className={`mt-1 w-full px-3 py-2 rounded-lg border bg-white ${
                        selectedEntity.parentId && entityMap.has(selectedEntity.parentId) ? 'border-slate-300' : 'border-red-500 bg-red-50'
                      }`}
                    >
                      <option value="">— Aucun (ORPHELIN BLOQUANT) —</option>
                      {entities
                        .filter((p) => OBJECT_TYPE_MAP[selectedEntity.type]?.parentTypes.includes(p.type) && p.id !== selectedEntity.id)
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            [{p.delegation}] {p.code} — {p.label}
                          </option>
                        ))}
                    </select>
                  </label>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <div className="p-2 rounded-lg bg-slate-50 border border-slate-200 font-mono text-[10px]">
                    <span className="text-slate-500 block">WGS84 (lat, lon)</span>
                    <strong>{selectedEntity.lat.toFixed(6)}, {selectedEntity.lon.toFixed(6)}</strong>
                  </div>
                  <label className="font-bold text-slate-700 text-[11px]">
                    Précision GNSS (m)
                    <div className="flex gap-1 mt-0.5">
                      <input
                        type="number"
                        step="0.1"
                        min="0.1"
                        value={selectedEntity.precisionGps}
                        onChange={(e) => updateEntity(selectedEntity.id, { precisionGps: Number(e.target.value) || 0 })}
                        className={`w-full px-2 py-1.5 rounded-lg border font-mono ${
                          selectedEntity.precisionGps > 5 ? 'border-red-500 bg-red-50 text-red-900' : 'border-slate-300 bg-white'
                        }`}
                      />
                      {selectedEntity.precisionGps > 5 && (
                        <button
                          type="button"
                          onClick={() => updateEntity(selectedEntity.id, { precisionGps: Math.min(2.2, gnssPrecision) })}
                          className="px-2 rounded-lg bg-emerald-600 text-white text-[10px] font-bold shrink-0"
                          title="Reprendre la mesure GNSS courante"
                        >
                          Fix
                        </button>
                      )}
                    </div>
                  </label>
                </div>

                {selectedEntity.type === 'COMPTEUR' && (
                  <div className="space-y-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200 sl-muted">
                    <label className="block font-bold text-slate-700">
                      Numéro de série compteur (Q02 / Q03)
                      <div className="flex gap-1.5 mt-1">
                        <input
                          type="text"
                          value={selectedEntity.attrs?.numeroSerie || ''}
                          onChange={(e) =>
                            updateEntity(selectedEntity.id, {
                              label: `Compteur ${e.target.value || '(n° manquant)'}`,
                              attrs: { numeroSerie: e.target.value },
                            })
                          }
                          className="flex-1 px-3 py-2 rounded-lg border border-slate-300 font-mono bg-white"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const s = generateWoyofalSerial(existingSerialSet);
                            updateEntity(selectedEntity.id, { label: `Compteur ${s}`, attrs: { numeroSerie: s } });
                            showToast(`Nouveau n° Woyofal scanné : ${s}`, 'success');
                          }}
                          className="px-2.5 rounded-lg bg-slate-900 text-amber-300 text-[11px] font-bold flex items-center gap-1"
                        >
                          <ScanBarcode className="w-4 h-4" /> Scan
                        </button>
                      </div>
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="font-bold text-slate-700">
                        Type
                        <select
                          value={selectedEntity.attrs?.typeCompteur || 'Woyofal'}
                          onChange={(e) => updateEntity(selectedEntity.id, { attrs: { typeCompteur: e.target.value } })}
                          className="mt-1 w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                        >
                          <option value="Woyofal">Woyofal (prépaiement)</option>
                          <option value="Classique">Classique</option>
                        </select>
                      </label>
                      <label className="font-bold text-slate-700">
                        Phase
                        <select
                          value={selectedEntity.attrs?.phase || 'L1'}
                          onChange={(e) => updateEntity(selectedEntity.id, { attrs: { phase: e.target.value } })}
                          className="mt-1 w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                        >
                          {PHASES.map((ph) => <option key={ph} value={ph}>{ph}</option>)}
                        </select>
                      </label>
                    </div>
                  </div>
                )}

                {selectedEntity.type === 'DEPART_BT' && (
                  <div className="space-y-2 p-3 rounded-xl bg-slate-50 border border-slate-200 sl-muted">
                    <label className="block font-bold text-slate-700">
                      N° étiquette câble posée (Q06)
                      <input
                        type="text"
                        value={selectedEntity.attrs?.numeroEtiquette || ''}
                        onChange={(e) => updateEntity(selectedEntity.id, { attrs: { numeroEtiquette: e.target.value } })}
                        className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-300 font-mono bg-white"
                      />
                    </label>
                    <label className="block font-bold text-slate-700">
                      Statut du départ
                      <select
                        value={selectedEntity.attrs?.statut || 'À qualifier'}
                        onChange={(e) => updateEntity(selectedEntity.id, { attrs: { statut: e.target.value } })}
                        className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                      >
                        {DEPART_STATUTS.map((s) => <option key={s} value={s}>{s}</option>)}
                      </select>
                    </label>
                  </div>
                )}

                {selectedEntity.type === 'TRONCON_BT' && (
                  <div className="grid grid-cols-2 gap-2 p-3 rounded-xl bg-slate-50 border border-slate-200 sl-muted">
                    <label className="font-bold text-slate-700">
                      Mode de pose
                      <select
                        value={selectedEntity.attrs?.modePose || 'aérien'}
                        onChange={(e) => updateEntity(selectedEntity.id, { attrs: { modePose: e.target.value, section: CABLE_SECTIONS[e.target.value][0] } })}
                        className="mt-1 w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white"
                      >
                        {MODES_POSE.map((m) => <option key={m} value={m}>{m}</option>)}
                      </select>
                    </label>
                    <label className="font-bold text-slate-700">
                      Section câble
                      <select
                        value={selectedEntity.attrs?.section || CABLE_SECTIONS.aérien[0]}
                        onChange={(e) => updateEntity(selectedEntity.id, { attrs: { section: e.target.value } })}
                        className="mt-1 w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white font-mono"
                      >
                        {(CABLE_SECTIONS[selectedEntity.attrs?.modePose || 'aérien'] || CABLE_SECTIONS.aérien).map((s) => (
                          <option key={s} value={s}>{s}</option>
                        ))}
                      </select>
                    </label>
                    <label className="col-span-2 font-bold text-slate-700">
                      Source géométrie
                      <select
                        value={selectedEntity.attrs?.sourceGeometrie || 'relevé'}
                        onChange={(e) => updateEntity(selectedEntity.id, { attrs: { sourceGeometrie: e.target.value } })}
                        className="mt-1 w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white"
                      >
                        {SOURCES_GEOMETRIE.map((s) => <option key={s} value={s}>{s}</option>)}
                      </select>
                    </label>
                  </div>
                )}

                <PhotoField
                  photo={selectedEntity.photoId ? photos[selectedEntity.photoId] : null}
                  expectedFileName={makeExpectedPhotoName(selectedEntity.type, selectedEntity.delegation, selectedEntity.code, selectedEntity.parentId)}
                  onCaptureSimulated={() => {
                    const fileName = makeExpectedPhotoName(selectedEntity.type, selectedEntity.delegation, selectedEntity.code, selectedEntity.parentId);
                    const pid = `PH-${selectedEntity.id}-${Date.now()}`;
                    const dataUrl = captureCanvasPhotoJpeg({
                      fileName,
                      title: selectedEntity.label,
                      subtitle: `${OBJECT_TYPE_MAP[selectedEntity.type]?.label} · Reprise terrain`,
                      delegation: selectedEntity.delegation,
                      lat: selectedEntity.lat,
                      lon: selectedEntity.lon,
                      precision: selectedEntity.precisionGps,
                      accent: OBJECT_TYPE_MAP[selectedEntity.type]?.color,
                    });
                    setPhotos((prev) => ({ ...prev, [pid]: { id: pid, fileName, dataUrl, capturedAt: new Date().toISOString() } }));
                    updateEntity(selectedEntity.id, { photoId: pid });
                    showToast('Photo terrain mise à jour (convention Senelec).', 'success');
                  }}
                  onUploadFile={(dataUrl) => {
                    const fileName = makeExpectedPhotoName(selectedEntity.type, selectedEntity.delegation, selectedEntity.code, selectedEntity.parentId);
                    const pid = `PH-${selectedEntity.id}-${Date.now()}`;
                    setPhotos((prev) => ({ ...prev, [pid]: { id: pid, fileName, dataUrl, capturedAt: new Date().toISOString() } }));
                    updateEntity(selectedEntity.id, { photoId: pid });
                  }}
                  onRemove={() => updateEntity(selectedEntity.id, { photoId: null })}
                />
              </div>

              {/* Anomalies rattachées */}
              {(() => {
                const linked = anomalies.filter((a) => a.entityId === selectedEntity.id);
                if (linked.length === 0) return null;
                return (
                  <div className="space-y-1.5 border-t border-slate-200 pt-3">
                    <p className="font-extrabold text-slate-800">Anomalies signalées ({linked.length})</p>
                    {linked.map((a) => (
                      <div key={a.id} className={`p-2.5 rounded-xl border text-[11px] ${ANOMALY_CIRCUITS[a.circuit].bgClass}`}>
                        <p className="font-extrabold">{ANOMALY_CIRCUITS[a.circuit].label} ({ANOMALY_CIRCUITS[a.circuit].delai}) — {a.motif}</p>
                        <p className="mt-0.5">{a.observation}</p>
                      </div>
                    ))}
                  </div>
                );
              })()}
            </div>

            <div className="p-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2 shrink-0">
              <button
                type="button"
                onClick={() => deleteEntity(selectedEntity.id)}
                className="min-h-[40px] px-3 rounded-xl bg-white hover:bg-red-50 text-red-700 border border-red-300 text-xs font-bold flex items-center gap-1"
              >
                <Trash2 className="w-4 h-4" /> Supprimer
              </button>
              <button
                type="button"
                onClick={() => setDetailOpen(false)}
                className="min-h-[40px] px-4 rounded-xl bg-slate-900 text-white text-xs font-bold sl-primary-btn"
              >
                Fermer
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== 5. MODALE SAISIE NOUVEL OBJET (12 OBJETS + RAFALE) ==================== */}
      {captureForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 backdrop-blur-[1px]">
          <div className="w-full max-w-lg max-h-[92vh] bg-white rounded-2xl shadow-2xl border-2 border-slate-300 flex flex-col overflow-hidden sl-surface">
            <div className="p-4 bg-slate-900 text-white flex items-center justify-between gap-2 shrink-0">
              <div>
                <p className="text-[10px] font-mono text-amber-300 font-bold">
                  NOUVELLE CAPTURE · {captureForm.id} · {captureForm.delegation}
                </p>
                <h3 className="text-sm font-extrabold">{OBJECT_TYPE_MAP[captureForm.type]?.label}</h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setCaptureForm(null);
                  setBurstCount(0);
                }}
                className="p-1.5 rounded-lg hover:bg-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3 text-xs">
              {/* Mode Saisie en rafale (Compteur) */}
              {captureForm.type === 'COMPTEUR' && (
                <div className="rounded-xl bg-indigo-50 border border-indigo-300 p-3 flex items-center justify-between gap-2">
                  <label className="flex items-center gap-2 font-extrabold text-indigo-950 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={burstMode}
                      onChange={(e) => setBurstMode(e.target.checked)}
                      className="w-4 h-4"
                    />
                    <Repeat className="w-4 h-4 text-indigo-700" />
                    Mode « Saisie en rafale »
                  </label>
                  <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-indigo-700 text-white">
                    {burstCount} en rafale
                  </span>
                </div>
              )}

              {/* Parent hiérarchique */}
              {captureForm.type !== 'POSTE_HTA_BT' && (
                <label className="block font-bold text-slate-700">
                  Objet parent (obligatoire — zéro orphelin) *
                  <select
                    value={captureForm.parentId}
                    onChange={(e) => setCaptureForm((f) => ({ ...f, parentId: e.target.value }))}
                    className="mt-1 w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white"
                  >
                    <option value="">— Sélectionner un parent —</option>
                    {entities
                      .filter((p) => OBJECT_TYPE_MAP[captureForm.type]?.parentTypes.includes(p.type))
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          [{p.delegation}] {p.code} — {p.label}
                        </option>
                      ))}
                  </select>
                </label>
              )}

              {/* Champs spécifiques par type */}
              {captureForm.type === 'COMPTEUR' ? (
                <div className="space-y-3">
                  <div className="rounded-lg bg-amber-50 border border-amber-400 px-3 py-2 text-[11px] text-amber-950 font-bold flex items-center gap-2">
                    <Ban className="w-4 h-4 text-red-600 shrink-0" />
                    Interdiction stricte : ne jamais collecter le numéro de téléphone client.
                  </div>

                  <label className="block font-bold text-slate-700">
                    Numéro de série compteur (11 chiffres Woyofal) *
                    <div className="flex gap-2 mt-1">
                      <input
                        type="text"
                        placeholder="Ex: 04128959876"
                        value={captureForm.attrs.numeroSerie}
                        onChange={(e) => setCaptureForm((f) => ({ ...f, attrs: { ...f.attrs, numeroSerie: e.target.value } }))}
                        className={`flex-1 px-3 py-2.5 rounded-xl border font-mono text-sm ${
                          scanFlash ? 'bg-emerald-100 border-emerald-500' : 'bg-white border-slate-300'
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const s = generateWoyofalSerial(existingSerialSet);
                          setCaptureForm((f) => ({ ...f, attrs: { ...f.attrs, numeroSerie: s, typeCompteur: 'Woyofal' } }));
                          setScanFlash(true);
                          setTimeout(() => setScanFlash(false), 500);
                        }}
                        className="min-h-[44px] px-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-amber-300 font-extrabold text-[11px] flex items-center gap-1.5 shrink-0"
                      >
                        <ScanBarcode className="w-4 h-4" />
                        Simulateur Scan
                      </button>
                    </div>
                  </label>

                  <div className="grid grid-cols-2 gap-2.5">
                    <label className="font-bold text-slate-700">
                      Type de compteur
                      <select
                        value={captureForm.attrs.typeCompteur}
                        onChange={(e) => setCaptureForm((f) => ({ ...f, attrs: { ...f.attrs, typeCompteur: e.target.value } }))}
                        className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 bg-white"
                      >
                        <option value="Woyofal">Woyofal</option>
                        <option value="Classique">Classique</option>
                      </select>
                    </label>
                    <label className="font-bold text-slate-700">
                      Phase d’alimentation *
                      <select
                        value={captureForm.attrs.phase}
                        onChange={(e) => setCaptureForm((f) => ({ ...f, attrs: { ...f.attrs, phase: e.target.value } }))}
                        className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-bold"
                      >
                        {PHASES.map((ph) => <option key={ph} value={ph}>{ph}</option>)}
                      </select>
                    </label>
                  </div>

                  <label className="flex items-center gap-2 text-[11px] font-semibold text-slate-700 bg-slate-50 p-2 rounded-lg border border-slate-200">
                    <input
                      type="checkbox"
                      checked={captureForm.autoCreateChain}
                      onChange={(e) => setCaptureForm((f) => ({ ...f, autoCreateChain: e.target.checked }))}
                    />
                    Créer automatiquement Branchement + PDL si rattaché à un Support/Coffret
                  </label>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <label className="block font-bold text-slate-700">
                    Libellé / Désignation
                    <input
                      type="text"
                      value={captureForm.label}
                      onChange={(e) => setCaptureForm((f) => ({ ...f, label: e.target.value }))}
                      className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300"
                    />
                  </label>

                  {captureForm.type === 'POSTE_HTA_BT' && (
                    <div className="grid grid-cols-2 gap-2">
                      <label className="font-bold">
                        Délégation
                        <select
                          value={captureForm.delegation}
                          onChange={(e) => setCaptureForm((f) => ({ ...f, delegation: e.target.value }))}
                          className="mt-1 w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                        >
                          {DELEGATIONS.map((d) => <option key={d.code} value={d.code}>{d.code}</option>)}
                        </select>
                      </label>
                      <label className="font-bold">
                        Type de poste
                        <select
                          value={captureForm.attrs.typePoste}
                          onChange={(e) => setCaptureForm((f) => ({ ...f, attrs: { ...f.attrs, typePoste: e.target.value } }))}
                          className="mt-1 w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                        >
                          {POSTE_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                        </select>
                      </label>
                      <label className="font-bold">
                        Puissance (kVA)
                        <select
                          value={captureForm.attrs.puissanceKva}
                          onChange={(e) => setCaptureForm((f) => ({ ...f, attrs: { ...f.attrs, puissanceKva: Number(e.target.value) } }))}
                          className="mt-1 w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                        >
                          {TRANSFO_PUISSANCES.map((k) => <option key={k} value={k}>{k} kVA</option>)}
                        </select>
                      </label>
                      <label className="font-bold">
                        Agence
                        <input
                          type="text"
                          value={captureForm.attrs.agence}
                          onChange={(e) => setCaptureForm((f) => ({ ...f, attrs: { ...f.attrs, agence: e.target.value } }))}
                          className="mt-1 w-full px-2.5 py-2 rounded-lg border border-slate-300"
                        />
                      </label>
                    </div>
                  )}

                  {captureForm.type === 'TRANSFORMATEUR' && (
                    <div className="grid grid-cols-2 gap-2">
                      <label className="font-bold">
                        Puissance (kVA)
                        <select
                          value={captureForm.attrs.puissanceKva}
                          onChange={(e) => setCaptureForm((f) => ({ ...f, attrs: { ...f.attrs, puissanceKva: Number(e.target.value) } }))}
                          className="mt-1 w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                        >
                          {TRANSFO_PUISSANCES.map((k) => <option key={k} value={k}>{k} kVA</option>)}
                        </select>
                      </label>
                      <label className="font-bold">
                        N° série transfo *
                        <input
                          type="text"
                          placeholder="SN-TRF-..."
                          value={captureForm.attrs.numeroSerie}
                          onChange={(e) => setCaptureForm((f) => ({ ...f, attrs: { ...f.attrs, numeroSerie: e.target.value } }))}
                          className="mt-1 w-full px-2.5 py-2 rounded-lg border border-slate-300 font-mono"
                        />
                      </label>
                    </div>
                  )}

                  {captureForm.type === 'TABLEAU_BT' && (
                    <label className="block font-bold">
                      Type de tableau BT
                      <select
                        value={captureForm.attrs.typeTableau}
                        onChange={(e) => setCaptureForm((f) => ({ ...f, attrs: { ...f.attrs, typeTableau: e.target.value } }))}
                        className="mt-1 w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                      >
                        {TABLEAU_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                      </select>
                    </label>
                  )}

                  {captureForm.type === 'TRONCON_BT' && (
                    <div className="grid grid-cols-2 gap-2">
                      <label className="font-bold">
                        Mode de pose
                        <select
                          value={captureForm.attrs.modePose}
                          onChange={(e) => setCaptureForm((f) => ({ ...f, attrs: { ...f.attrs, modePose: e.target.value, section: CABLE_SECTIONS[e.target.value][0] } }))}
                          className="mt-1 w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                        >
                          {MODES_POSE.map((m) => <option key={m} value={m}>{m}</option>)}
                        </select>
                      </label>
                      <label className="font-bold">
                        Section câble
                        <select
                          value={captureForm.attrs.section}
                          onChange={(e) => setCaptureForm((f) => ({ ...f, attrs: { ...f.attrs, section: e.target.value } }))}
                          className="mt-1 w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white font-mono"
                        >
                          {(CABLE_SECTIONS[captureForm.attrs.modePose] || CABLE_SECTIONS.aérien).map((s) => (
                            <option key={s} value={s}>{s}</option>
                          ))}
                        </select>
                      </label>
                      <label className="col-span-2 font-bold">
                        Source géométrie
                        <select
                          value={captureForm.attrs.sourceGeometrie}
                          onChange={(e) => setCaptureForm((f) => ({ ...f, attrs: { ...f.attrs, sourceGeometrie: e.target.value } }))}
                          className="mt-1 w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                        >
                          {SOURCES_GEOMETRIE.map((s) => <option key={s} value={s}>{s}</option>)}
                        </select>
                      </label>
                    </div>
                  )}

                  {captureForm.type === 'SUPPORT_NICHE' && (
                    <div className="grid grid-cols-2 gap-2">
                      <label className="col-span-2 font-bold">
                        Typologie support / niche
                        <select
                          value={captureForm.attrs.typologie}
                          onChange={(e) => setCaptureForm((f) => ({ ...f, attrs: { ...f.attrs, typologie: e.target.value } }))}
                          className="mt-1 w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                        >
                          {SUPPORT_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                        </select>
                      </label>
                      <label className="font-bold">
                        État mécanique
                        <select
                          value={captureForm.attrs.etatMecanique}
                          onChange={(e) => setCaptureForm((f) => ({ ...f, attrs: { ...f.attrs, etatMecanique: e.target.value } }))}
                          className="mt-1 w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                        >
                          {ETATS_MECANIQUES.map((t) => <option key={t} value={t}>{t}</option>)}
                        </select>
                      </label>
                      <label className="font-bold">
                        Mise à la terre
                        <select
                          value={captureForm.attrs.miseALaTerre}
                          onChange={(e) => setCaptureForm((f) => ({ ...f, attrs: { ...f.attrs, miseALaTerre: e.target.value } }))}
                          className="mt-1 w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                        >
                          {MISE_A_LA_TERRE.map((t) => <option key={t} value={t}>{t}</option>)}
                        </select>
                      </label>
                    </div>
                  )}

                  {captureForm.type === 'BRANCHEMENT' && (
                    <label className="block font-bold">
                      Section branchement
                      <select
                        value={captureForm.attrs.section}
                        onChange={(e) => setCaptureForm((f) => ({ ...f, attrs: { ...f.attrs, section: e.target.value } }))}
                        className="mt-1 w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white font-mono"
                      >
                        {CABLE_SECTIONS.branchement.map((s) => <option key={s} value={s}>{s}</option>)}
                      </select>
                    </label>
                  )}

                  {captureForm.type === 'DEPART_BT' && (
                    <div className="space-y-2">
                      <input
                        type="text"
                        placeholder="Quartier / Village"
                        value={captureForm.attrs.quartier}
                        onChange={(e) => setCaptureForm((f) => ({ ...f, attrs: { ...f.attrs, quartier: e.target.value } }))}
                        className="w-full px-2.5 py-2 rounded-lg border border-slate-300"
                      />
                      <input
                        type="text"
                        placeholder="N° étiquette câble posée"
                        value={captureForm.attrs.numeroEtiquette}
                        onChange={(e) => setCaptureForm((f) => ({ ...f, attrs: { ...f.attrs, numeroEtiquette: e.target.value } }))}
                        className="w-full px-2.5 py-2 rounded-lg border border-slate-300 font-mono"
                      />
                    </div>
                  )}
                </div>
              )}

              <label className="block font-bold text-slate-700">
                Observation technique (sans numéro de téléphone)
                <input
                  type="text"
                  placeholder="Facultatif..."
                  value={captureForm.attrs.observation}
                  onChange={(e) => setCaptureForm((f) => ({ ...f, attrs: { ...f.attrs, observation: e.target.value } }))}
                  className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300"
                />
              </label>

              {!['TRONCON_BT', 'BRANCHEMENT', 'PDL'].includes(captureForm.type) && (
                <PhotoField
                  compact
                  photo={captureForm.photo}
                  expectedFileName={makeExpectedPhotoName(captureForm.type, captureForm.delegation, captureForm.id, captureForm.parentId)}
                  onCaptureSimulated={() => {
                    const fileName = makeExpectedPhotoName(captureForm.type, captureForm.delegation, captureForm.id, captureForm.parentId);
                    setCaptureForm((f) => ({
                      ...f,
                      photo: {
                        fileName,
                        capturedAt: new Date().toISOString(),
                        dataUrl: captureCanvasPhotoJpeg({
                          fileName,
                          title: f.type === 'COMPTEUR' ? `${f.attrs.typeCompteur} ${f.attrs.numeroSerie || ''}` : f.label,
                          subtitle: `Phase ${f.attrs.phase || ''} · ${f.delegation}`,
                          delegation: f.delegation,
                          lat: f.lat,
                          lon: f.lon,
                          precision: gnssPrecision,
                          accent: OBJECT_TYPE_MAP[f.type]?.color,
                        }),
                      },
                    }));
                  }}
                  onUploadFile={(dataUrl) => {
                    const fileName = makeExpectedPhotoName(captureForm.type, captureForm.delegation, captureForm.id, captureForm.parentId);
                    setCaptureForm((f) => ({ ...f, photo: { fileName, dataUrl, capturedAt: new Date().toISOString() } }));
                  }}
                  onRemove={() => setCaptureForm((f) => ({ ...f, photo: null }))}
                />
              )}

              {/* Règles bloquantes temps réel */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1 sl-muted">
                <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                  Contrôles bloquants temps réel (zéro objet orphelin)
                </p>
                {captureValidation.rules.map((r) => (
                  <div key={r.id} className={`flex items-center gap-1.5 text-[11px] font-bold ${r.pass ? 'text-emerald-700' : 'text-red-700'}`}>
                    {r.pass ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <XCircle className="w-3.5 h-3.5 shrink-0" />}
                    <span>{r.label}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="p-3 bg-slate-50 border-t border-slate-200 flex gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setCaptureForm(null);
                  setBurstCount(0);
                }}
                className="min-h-[44px] px-4 rounded-xl bg-white border border-slate-300 text-xs font-bold"
              >
                Fermer
              </button>
              <button
                type="button"
                disabled={!captureValidation.ok}
                onClick={handleSaveCapture}
                className="flex-1 min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 disabled:text-slate-500 text-white text-xs font-extrabold flex items-center justify-center gap-2 sl-primary-btn"
              >
                <Check className="w-4 h-4" />
                {captureForm.type === 'COMPTEUR' && burstMode ? 'Enregistrer & Compteur suivant (rafale)' : 'Enregistrer hors-ligne'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== 6. MODALE VALIDATION HSE DE DÉMARRAGE ==================== */}
      {showHseModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-3">
          <div className="w-full max-w-lg max-h-[92vh] bg-white rounded-2xl shadow-2xl border-2 border-amber-400 flex flex-col overflow-hidden sl-surface">
            <div className="p-4 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <HardHat className="w-5 h-5 text-amber-400" />
                <div>
                  <h3 className="text-sm font-extrabold">Validation HSE de démarrage terrain</h3>
                  <p className="text-[11px] text-slate-300">EPI obligatoires & habilitation électrique du binôme</p>
                </div>
              </div>
              <button type="button" onClick={() => setShowHseModal(false)} className="p-1.5 rounded-lg hover:bg-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-2.5">
                <label className="font-bold">
                  Code équipe
                  <input
                    type="text"
                    value={hse.equipeCode || ''}
                    onChange={(e) => setHse((h) => ({ ...h, equipeCode: e.target.value }))}
                    className="mt-1 w-full px-2.5 py-2 rounded-lg border border-slate-300 font-mono"
                  />
                </label>
                <label className="font-bold">
                  Habilitation monteur
                  <select
                    value={hse.habilitation || 'B1V / BR'}
                    onChange={(e) => setHse((h) => ({ ...h, habilitation: e.target.value }))}
                    className="mt-1 w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="B1V / BR">B1V / BR</option>
                    <option value="B2V / BC">B2V / BC</option>
                    <option value="B1V / H1V">B1V / H1V</option>
                  </select>
                </label>
                <label className="font-bold">
                  1. Monteur électricien *
                  <input
                    type="text"
                    value={hse.monteurNom || ''}
                    onChange={(e) => setHse((h) => ({ ...h, monteurNom: e.target.value }))}
                    className="mt-1 w-full px-2.5 py-2 rounded-lg border border-slate-300"
                  />
                </label>
                <label className="font-bold">
                  2. Agent de collecte *
                  <input
                    type="text"
                    value={hse.agentNom || ''}
                    onChange={(e) => setHse((h) => ({ ...h, agentNom: e.target.value }))}
                    className="mt-1 w-full px-2.5 py-2 rounded-lg border border-slate-300"
                  />
                </label>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <p className="font-extrabold text-slate-900">Vérification des EPI obligatoires</p>
                  <button
                    type="button"
                    onClick={() =>
                      setHse((h) => ({
                        ...h,
                        checked: Object.fromEntries(HSE_EPI_ITEMS.map((i) => [i.id, true])),
                      }))
                    }
                    className="text-[11px] font-bold text-blue-700 hover:underline"
                  >
                    Tout cocher
                  </button>
                </div>
                {HSE_EPI_ITEMS.map((item) => (
                  <label key={item.id} className="flex items-start gap-2.5 p-2.5 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer hover:bg-slate-100 sl-muted">
                    <input
                      type="checkbox"
                      checked={Boolean(hse.checked?.[item.id])}
                      onChange={(e) =>
                        setHse((h) => ({ ...h, checked: { ...(h.checked || {}), [item.id]: e.target.checked } }))
                      }
                      className="mt-0.5 w-4 h-4 shrink-0"
                    />
                    <span className="font-medium text-slate-800">{item.label}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="p-3 bg-slate-50 border-t border-slate-200 flex gap-2">
              <button type="button" onClick={() => setShowHseModal(false)} className="min-h-[44px] px-4 rounded-xl bg-white border border-slate-300 text-xs font-bold">
                Annuler
              </button>
              <button
                type="button"
                disabled={
                  !hse.monteurNom?.trim() ||
                  !hse.agentNom?.trim() ||
                  !HSE_EPI_ITEMS.every((i) => hse.checked?.[i.id])
                }
                onClick={() => {
                  const now = new Date().toISOString();
                  setHse((h) => ({ ...h, validated: true, validatedAt: now }));
                  enqueueSync('HSE', hse.equipeCode || 'BINOME', `Validation HSE binôme ${hse.monteurNom} & ${hse.agentNom}`);
                  setShowHseModal(false);
                  showToast('Briefing HSE validé ! La collecte terrain est déverrouillée.', 'success');
                }}
                className="flex-1 min-h-[44px] rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white text-xs font-extrabold flex items-center justify-center gap-2 sl-primary-btn"
              >
                <ShieldCheck className="w-4 h-4" /> Valider le briefing HSE du jour
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== 7. MODALE SIGNALEMENT ANOMALIE / FRAUDE ==================== */}
      {anomalyModalEntity && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-3">
          <div className="w-full max-w-lg max-h-[92vh] bg-white rounded-2xl shadow-2xl border-2 border-red-500 flex flex-col overflow-hidden sl-surface">
            <div className="p-4 bg-red-700 text-white flex items-center justify-between">
              <div>
                <h3 className="text-sm font-extrabold flex items-center gap-2">
                  <ShieldAlert className="w-5 h-5" /> Signaler une anomalie / fraude
                </h3>
                <p className="text-[11px] text-red-100 font-mono">
                  {anomalyModalEntity.code} · {anomalyModalEntity.lat.toFixed(5)}, {anomalyModalEntity.lon.toFixed(5)} WGS84
                </p>
              </div>
              <button type="button" onClick={() => setAnomalyModalEntity(null)} className="p-1.5 rounded-lg hover:bg-red-800">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3 text-xs">
              <div className="rounded-xl bg-amber-100 border-2 border-amber-500 p-3 text-amber-950 font-extrabold flex items-start gap-2">
                <AlertOctagon className="w-5 h-5 text-red-700 shrink-0" />
                <span>
                  MODE CONSTAT STRICT : aucune intervention technique de l’agent (ne pas toucher, ne pas débrancher, photographier à distance de sécurité).
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2">
                {Object.values(ANOMALY_CIRCUITS).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setAnomalyDraft((d) => ({ ...d, circuit: c.id, motif: c.motifs[0] }))}
                    className={`p-2.5 rounded-xl border-2 text-left transition ${
                      anomalyDraft.circuit === c.id ? `${c.bgClass} border-current shadow` : 'bg-white border-slate-200'
                    }`}
                  >
                    <p className="font-extrabold">{c.label}</p>
                    <p className="text-[10px] font-bold mt-0.5">{c.delai}</p>
                  </button>
                ))}
              </div>

              <label className="block font-bold text-slate-700">
                Motif constaté
                <select
                  value={anomalyDraft.motif}
                  onChange={(e) => setAnomalyDraft((d) => ({ ...d, motif: e.target.value }))}
                  className="mt-1 w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white"
                >
                  {ANOMALY_CIRCUITS[anomalyDraft.circuit].motifs.map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                </select>
              </label>

              <label className="block font-bold text-slate-700">
                Observation factuelle (constat)
                <textarea
                  rows={2}
                  placeholder="Décrire la situation constatée..."
                  value={anomalyDraft.observation}
                  onChange={(e) => setAnomalyDraft((d) => ({ ...d, observation: e.target.value }))}
                  className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300"
                />
              </label>

              <PhotoField
                compact
                label="Photo de constat obligatoire *"
                photo={anomalyDraft.photo}
                expectedFileName={buildSenelecPhotoName({
                  delegation: anomalyModalEntity.delegation,
                  idPoste: resolveFKChain(anomalyModalEntity, entityMap).ID_POSTE,
                  idDepart: resolveFKChain(anomalyModalEntity, entityMap).ID_DEPART,
                  objetTag: 'ANOMALIE',
                  idObjet: `ANO-${anomalies.length + 1}`,
                })}
                onCaptureSimulated={() => {
                  const fk = resolveFKChain(anomalyModalEntity, entityMap);
                  const fileName = buildSenelecPhotoName({
                    delegation: anomalyModalEntity.delegation,
                    idPoste: fk.ID_POSTE,
                    idDepart: fk.ID_DEPART,
                    objetTag: 'ANOMALIE',
                    idObjet: `ANO-${anomalies.length + 1}`,
                  });
                  setAnomalyDraft((d) => ({
                    ...d,
                    photo: {
                      fileName,
                      capturedAt: new Date().toISOString(),
                      dataUrl: captureCanvasPhotoJpeg({
                        fileName,
                        title: `CONSTAT · ${d.motif}`,
                        subtitle: 'Aucune intervention agent',
                        delegation: anomalyModalEntity.delegation,
                        lat: anomalyModalEntity.lat,
                        lon: anomalyModalEntity.lon,
                        precision: gnssPrecision,
                        accent: ANOMALY_CIRCUITS[d.circuit].color,
                      }),
                    },
                  }));
                }}
                onUploadFile={(dataUrl) => {
                  const fk = resolveFKChain(anomalyModalEntity, entityMap);
                  const fileName = buildSenelecPhotoName({
                    delegation: anomalyModalEntity.delegation,
                    idPoste: fk.ID_POSTE,
                    idDepart: fk.ID_DEPART,
                    objetTag: 'ANOMALIE',
                    idObjet: `ANO-${anomalies.length + 1}`,
                  });
                  setAnomalyDraft((d) => ({ ...d, photo: { fileName, dataUrl, capturedAt: new Date().toISOString() } }));
                }}
                onRemove={() => setAnomalyDraft((d) => ({ ...d, photo: null }))}
              />
            </div>

            <div className="p-3 bg-slate-50 border-t border-slate-200 flex gap-2">
              <button type="button" onClick={() => setAnomalyModalEntity(null)} className="min-h-[44px] px-4 rounded-xl bg-white border border-slate-300 text-xs font-bold">
                Annuler
              </button>
              <button
                type="button"
                disabled={!anomalyDraft.photo}
                onClick={handleSaveAnomaly}
                className="flex-1 min-h-[44px] rounded-xl bg-red-600 hover:bg-red-700 disabled:bg-slate-300 text-white text-xs font-extrabold flex items-center justify-center gap-2"
              >
                <Send className="w-4 h-4" /> Enregistrer le constat ({ANOMALY_CIRCUITS[anomalyDraft.circuit].delai})
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== 8. MODALE PRÉVISUALISATION GEOJSON ==================== */}
      {geojsonPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-3">
          <div className="w-full max-w-3xl max-h-[90vh] bg-white rounded-2xl shadow-2xl border border-slate-300 flex flex-col overflow-hidden sl-surface">
            <div className="p-4 bg-slate-900 text-white flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-extrabold flex items-center gap-2">
                  <FileJson className="w-4 h-4 text-emerald-400" />
                  Prévisualisation GeoJSON RFC 7946 — {geojsonPreview.title}
                </h3>
                <p className="text-[11px] text-slate-300 font-mono">
                  {geojsonPreview.count} entité(s) · WGS84 / EPSG:4326 [lon, lat] · {formatBytes(new Blob([geojsonPreview.text]).size)}
                </p>
              </div>
              <button type="button" onClick={() => setGeojsonPreview(null)} className="p-1.5 rounded-lg hover:bg-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <pre className="flex-1 overflow-auto p-4 bg-slate-950 text-emerald-300 text-[11px] font-mono leading-relaxed">
              {geojsonPreview.text}
            </pre>
            <div className="p-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(geojsonPreview.text);
                    setCopiedGeoJson(true);
                    setTimeout(() => setCopiedGeoJson(false), 2000);
                  } catch {
                    showToast('Copie presse-papiers bloquée par le navigateur.', 'warn');
                  }
                }}
                className="min-h-[42px] px-4 rounded-xl bg-white border border-slate-300 text-xs font-bold flex items-center gap-1.5 hover:bg-slate-100"
              >
                {copiedGeoJson ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                {copiedGeoJson ? 'Copié !' : 'Copier'}
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadTextFile(`RGCS_SENELEC_${geojsonPreview.title}_${formatDateCompact()}.geojson`, geojsonPreview.text, 'application/geo+json;charset=utf-8')
                }
                className="min-h-[42px] px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-extrabold flex items-center gap-1.5"
              >
                <Download className="w-4 h-4" /> Télécharger .geojson
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== 9. MODALE FILE DE SYNCHRONISATION ==================== */}
      {showQueueModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3" onClick={() => setShowQueueModal(false)}>
          <div className="w-full max-w-lg max-h-[80vh] bg-white rounded-2xl shadow-2xl border border-slate-300 flex flex-col overflow-hidden sl-surface" onClick={(e) => e.stopPropagation()}>
            <div className="p-4 bg-slate-900 text-white flex items-center justify-between">
              <div>
                <h3 className="text-sm font-extrabold">File d’attente de synchronisation ({syncQueue.length})</h3>
                <p className="text-[11px] text-slate-300">Stockage : {storageEngine} · {formatBytes(storageBytes)} · Dernière : {formatDateTimeFR(lastSyncAt)}</p>
              </div>
              <button type="button" onClick={() => setShowQueueModal(false)} className="p-1.5 rounded-lg hover:bg-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 space-y-2 text-xs">
              {syncQueue.length === 0 ? (
                <p className="text-center text-slate-500 py-8 font-semibold">Aucune opération en attente.</p>
              ) : (
                syncQueue.map((q) => (
                  <div key={q.id} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2 sl-muted">
                    <div>
                      <span className="px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 font-mono text-[10px] font-bold mr-2">{q.type}</span>
                      <span className="font-semibold text-slate-800">{q.summary}</span>
                      <p className="text-[10px] font-mono text-slate-500 mt-0.5">{formatDateTimeFR(q.timestamp)}</p>
                    </div>
                  </div>
                ))
              )}
            </div>
            <div className="p-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button type="button" onClick={() => setShowQueueModal(false)} className="px-3 py-2 rounded-xl bg-white border border-slate-300 text-xs font-bold">Fermer</button>
              <button type="button" onClick={() => { handleForceSync(); setShowQueueModal(false); }} className="px-4 py-2 rounded-xl bg-blue-700 text-white text-xs font-bold">Forcer la synchro</button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== 10. MODALE RÉINITIALISATION DÉMO ==================== */}
      {showResetModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-300 p-5 space-y-4 sl-surface">
            <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
              <RotateCcw className="w-5 h-5 text-red-600" /> Réinitialiser les données de démo ?
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Toutes les modifications stockées localement ({storageEngine}) seront remplacées par le jeu de données initial Senelec (Dakar, Guédiawaye, Thiès, Kaolack, Saint-Louis, Ziguinchor).
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowResetModal(false)} className="min-h-[40px] px-4 rounded-xl bg-slate-100 border border-slate-300 text-xs font-bold">
                Annuler
              </button>
              <button type="button" onClick={handleResetDemo} className="min-h-[40px] px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-extrabold">
                Confirmer la réinitialisation
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== TOAST NOTIFICATION ==================== */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-4 left-1/2 -translate-x-1/2 z-[60] max-w-[92vw] px-4 py-2.5 rounded-xl shadow-2xl border text-xs font-extrabold flex items-center gap-2 ${
            toast.tone === 'success'
              ? 'bg-emerald-900 text-white border-emerald-400'
              : toast.tone === 'error'
              ? 'bg-red-900 text-white border-red-400'
              : toast.tone === 'warn'
              ? 'bg-amber-900 text-amber-100 border-amber-400'
              : 'bg-slate-900 text-white border-slate-500'
          }`}
        >
          <span>{toast.message}</span>
        </div>
      )}
    </div>
  );
}
