/**
 * Registre centralisé, explicite et extensible des rôles et permissions RBAC.
 * - Source de vérité unique côté backend (exposé via GET /api/auth/roles).
 * - Extensible de 2 façons :
 *   1. Par compte via `extraPermissions` / `deniedPermissions` (sans changer le rôle).
 *   2. Par nouveau rôle dans `ROLE_DEFINITIONS` ou via un fichier JSON `RGCS_EXTRA_ROLES_FILE`.
 * - Conformité §6.4 CDP Sénégal : moindre privilège, séparation N1 / N3, zéro export terrain.
 */
import fs from 'node:fs';

export const VALID_DELEGATIONS = ['Dakar', 'DRCO', 'DRCE', 'DRN', 'DRS'];

export const POSTE_ENTITY_TYPES = [
  'POSTE_HTA_BT',
  'TRANSFORMATEUR',
  'TABLEAU_BT',
  'DEPART_BT',
];

export const DEPART_ENTITY_TYPES = [
  'TRONCON_BT',
  'SUPPORT_NICHE',
  'COFFRET',
  'BRANCHEMENT',
  'PDL',
  'COMPTEUR',
  'ECLAIRAGE_PUBLIC',
  'SOURCE_ISOLEE',
];

export const ALL_ENTITY_TYPES = [...POSTE_ENTITY_TYPES, ...DEPART_ENTITY_TYPES];

export const ALL_PERMISSIONS = {
  'sync:push': 'Pousser une synchronisation delta vers le serveur',
  'entity:write:poste': 'Créer / modifier / supprimer les objets Poste (Poste, Transfo, Tableau BT, Départ)',
  'entity:write:depart': 'Créer / modifier / supprimer les objets Départ (Tronçon, Support, Coffret, Branchement, PDL, Compteur, EP, Source)',
  'entity:write:any': 'Créer / modifier / supprimer les 12 types d’objets réseau (dans sa délégation)',
  'entity:delete:locked_poste': 'Supprimer exceptionnellement un poste déjà accepté N3 ou ouvert Lot 1',
  'photo:upload': 'Téléverser des photographies terrain géolocalisées',
  'n1:validate': 'Exécuter la revue quotidienne et la validation N1 par Poste HTA/BT',
  'n3:decide': 'Prononcer les décisions N2/N3 (tirage, acceptation, réserves, rejet) et ouvrir au Lot 1 (ANSD)',
  'quality:config': 'Modifier les paramètres de règles qualité Q01–Q08',
  'workforce:manage': 'Créer, modifier et assigner des tournées terrain (Workforce)',
  'workforce:update_own': 'Mettre à jour le statut et les notes de sa propre tournée',
  'crm:read': 'Consulter la réconciliation CRM abonnés H2MC (sans téléphone ni donnée financière)',
  'crm:import': 'Importer des extraits CSV/JSON CRM H2MC',
  'export:gis': 'Télécharger les exports SIG et bureautiques (GeoJSON, GPKG, FileGDB, PDF/DOCX/XLSX)',
  'ogc:read': 'Consulter le flux OGC API - Features',
  'arcgis:read': 'Consulter / tester / tirer (pull) depuis un serveur ArcGIS REST',
  'arcgis:push': 'Pousser (applyEdits), joindre des photos et créer des réplicas sur ArcGIS REST',
  'audit:read': 'Consulter le journal d’audit chaîné SHA-256',
  'users:manage': 'Créer, modifier, révoquer et réactiver les comptes nominatifs',
  'mdm:wipe': 'Déclencher un effacement à distance MDM sur une tablette',
  'ui:poste': 'Accéder à l’onglet Équipe Poste',
  'ui:depart': 'Accéder à l’onglet Équipe Départ',
  'ui:qualite': 'Accéder à l’onglet Qualité N1 / N2-N3',
  'ui:copil': 'Accéder au tableau de bord COPIL & Reporting',
  'ui:arcgis': 'Accéder au connecteur ArcGIS REST / Sécurité',
};

export const VALID_PERMISSION_SET = new Set(Object.keys(ALL_PERMISSIONS));

const BASE_ROLE_DEFINITIONS = {
  AGENT_POSTE: {
    code: 'AGENT_POSTE',
    label: 'Agent Équipe Poste (PROQUELEC)',
    shortLabel: 'Agent Poste',
    organization: 'PROQUELEC',
    description: 'Qualification terrain des postes HTA/BT, emprises, transformateurs, tableaux BT et départs BT.',
    requiresSingleDelegation: true,
    allowedEntityTypes: POSTE_ENTITY_TYPES,
    permissions: [
      'sync:push',
      'entity:write:poste',
      'photo:upload',
      'workforce:update_own',
      'ui:poste',
    ],
    limits: [
      'Limité strictement à 1 délégation et aux 4 types d’objets Poste.',
      'Aucun export (SIG, bureautique, OGC) et aucun accès CRM H2MC, ArcGIS ou audit.',
      'Aucune validation N1/N3, aucune création de tournée, aucune manœuvre d’ouvrage.',
    ],
  },
  AGENT_DEPART: {
    code: 'AGENT_DEPART',
    label: 'Agent Équipe Départ (PROQUELEC)',
    shortLabel: 'Agent Départ',
    organization: 'PROQUELEC',
    description: 'Relevé terrain des tronçons BT, supports, coffrets, branchements, PDL, compteurs, EP et sources isolées.',
    requiresSingleDelegation: true,
    allowedEntityTypes: DEPART_ENTITY_TYPES,
    permissions: [
      'sync:push',
      'entity:write:depart',
      'photo:upload',
      'workforce:update_own',
      'ui:depart',
    ],
    limits: [
      'Limité strictement à 1 délégation et aux 8 types d’objets Départ.',
      'Aucun export (SIG, bureautique, OGC) et aucun accès CRM H2MC, ArcGIS ou audit.',
      'Aucune validation N1/N3, aucune création de tournée, aucune manœuvre d’ouvrage.',
    ],
  },
  SUPERVISEUR_N1: {
    code: 'SUPERVISEUR_N1',
    label: 'Superviseur Qualité N1 (PROQUELEC)',
    shortLabel: 'Superviseur N1',
    organization: 'PROQUELEC',
    description: 'Pilotage des équipes terrain, revue quotidienne N1, validation N1 par poste, Workforce, CRM, exports et sync ArcGIS.',
    requiresSingleDelegation: false,
    allowedEntityTypes: ALL_ENTITY_TYPES,
    permissions: [
      'sync:push',
      'entity:write:any',
      'photo:upload',
      'n1:validate',
      'quality:config',
      'workforce:manage',
      'workforce:update_own',
      'crm:read',
      'crm:import',
      'export:gis',
      'ogc:read',
      'arcgis:read',
      'arcgis:push',
      'audit:read',
      'ui:poste',
      'ui:depart',
      'ui:qualite',
      'ui:copil',
      'ui:arcgis',
    ],
    limits: [
      'Ne peut ni prononcer de décision N3 ni ouvrir un poste au Lot 1 (ANSD).',
      'Affecté à 1 délégation pour les 10 superviseurs régionaux (ALL réservé à la coordination nationale).',
      'Ne peut ni gérer les comptes, ni déclencher un wipe MDM, ni supprimer un poste accepté N3.',
    ],
  },
  CONTROLEUR_SENELEC: {
    code: 'CONTROLEUR_SENELEC',
    label: 'Contrôleur N2/N3 (Senelec)',
    shortLabel: 'Contrôleur Senelec',
    organization: 'SENELEC',
    description: 'Contrôle qualité N2/N3 (échantillon 10 %/5 %, 100 % au 2e rejet), ouverture Lot 1 (ANSD), COPIL, consultation CRM et ArcGIS lecture.',
    requiresSingleDelegation: false,
    allowedEntityTypes: [],
    permissions: [
      'n3:decide',
      'workforce:manage',
      'workforce:update_own',
      'crm:read',
      'export:gis',
      'ogc:read',
      'arcgis:read',
      'audit:read',
      'ui:qualite',
      'ui:copil',
      'ui:arcgis',
    ],
    limits: [
      'Ne peut pas créer, modifier ou supprimer d’objets réseau terrain (séparation contrôle / collecte).',
      'Ne peut pas effectuer la validation N1 ni modifier Q01–Q08.',
      'CRM en consultation/réconciliation uniquement (import réservé N1/Admin) ; ArcGIS en lecture/pull uniquement (push réservé N1/Admin).',
    ],
  },
  LECTEUR_COPIL: {
    code: 'LECTEUR_COPIL',
    label: 'Lecteur COPIL / Direction (Lecture seule)',
    shortLabel: 'Lecteur COPIL',
    organization: 'DIRECTION',
    description: 'Consultation des indicateurs COPIL (M1–M13, A01–A07), réconciliation CRM, journal d’audit et exports (mode lecture seule strict).',
    requiresSingleDelegation: false,
    allowedEntityTypes: [],
    permissions: [
      'crm:read',
      'export:gis',
      'ogc:read',
      'audit:read',
      'ui:copil',
    ],
    limits: [
      'Lecture seule stricte : toute opération d’écriture (sync, photo, N1, N3, Workforce, CRM import, ArcGIS) est bloquée (HTTP 403).',
      'Aucun accès à la saisie terrain, à la gestion des comptes ou au MDM.',
    ],
  },
  ADMIN_SIG: {
    code: 'ADMIN_SIG',
    label: 'Administrateur SIG / DSI',
    shortLabel: 'Admin SIG',
    organization: 'DSI',
    description: 'Administration complète de la plateforme, gestion des comptes nominatifs, révocation, effacement à distance MDM et supervision nationale.',
    requiresSingleDelegation: false,
    allowedEntityTypes: ALL_ENTITY_TYPES,
    permissions: Object.keys(ALL_PERMISSIONS),
    limits: [
      'Effectif restreint recommandé : 2 à 3 comptes nominatifs maximum.',
      'Soumis aux mêmes règles absolues : charte CDP, interdiction téléphones, zéro donnée financière, traçabilité SHA-256.',
    ],
  },
};

export const ROLE_DEFINITIONS = { ...BASE_ROLE_DEFINITIONS };

// Extensibilité optionnelle sans modification de code via fichier JSON externe (RGCS_EXTRA_ROLES_FILE)
function loadExtraRolesFromEnv() {
  const filePath = (process.env.RGCS_EXTRA_ROLES_FILE || '').trim();
  if (!filePath) return;
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const list = Array.isArray(raw) ? raw : Array.isArray(raw?.roles) ? raw.roles : [];
    for (const r of list) {
      const code = String(r?.code || '').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '');
      if (!code || ROLE_DEFINITIONS[code]) continue;
      const perms = Array.isArray(r.permissions) ? r.permissions.filter((p) => VALID_PERMISSION_SET.has(p)) : [];
      const types = Array.isArray(r.allowedEntityTypes)
        ? r.allowedEntityTypes.filter((t) => ALL_ENTITY_TYPES.includes(t))
        : [];
      ROLE_DEFINITIONS[code] = {
        code,
        label: String(r.label || code),
        shortLabel: String(r.shortLabel || r.label || code),
        organization: String(r.organization || 'EXTERNE'),
        description: String(r.description || ''),
        requiresSingleDelegation: Boolean(r.requiresSingleDelegation),
        allowedEntityTypes: types,
        permissions: perms,
        limits: Array.isArray(r.limits) ? r.limits.map(String) : [],
        custom: true,
      };
    }
  } catch (err) {
    console.warn(`[RGCS RBAC] Impossible de charger RGCS_EXTRA_ROLES_FILE (${filePath}) : ${err.message}`);
  }
}
loadExtraRolesFromEnv();

export const VALID_AUTH_ROLES = Object.keys(ROLE_DEFINITIONS);

export function getRoleDefinition(role) {
  return ROLE_DEFINITIONS[String(role || '')] || null;
}

export function resolveUserPermissions(user) {
  const set = new Set();
  if (!user || user.revoked) return set;
  const def = getRoleDefinition(user.role);
  if (def) {
    for (const p of def.permissions) set.add(p);
  }
  if (Array.isArray(user.extraPermissions)) {
    for (const p of user.extraPermissions) {
      if (VALID_PERMISSION_SET.has(p)) set.add(p);
    }
  }
  if (Array.isArray(user.deniedPermissions)) {
    for (const p of user.deniedPermissions) set.delete(p);
  }
  return set;
}

export function hasPermission(user, permission) {
  if (!user || user.revoked) return false;
  return resolveUserPermissions(user).has(permission);
}

export function canUserWriteEntityType(user, entityType) {
  if (!user || user.revoked || !entityType) return false;
  const perms = resolveUserPermissions(user);
  if (perms.has('entity:write:any')) return true;
  if (perms.has('entity:write:poste') && POSTE_ENTITY_TYPES.includes(entityType)) return true;
  if (perms.has('entity:write:depart') && DEPART_ENTITY_TYPES.includes(entityType)) return true;
  const def = getRoleDefinition(user.role);
  if (def?.custom && Array.isArray(def.allowedEntityTypes)) {
    return def.allowedEntityTypes.includes(entityType);
  }
  return false;
}

export function canUserCallSyncPush(user) {
  if (!user || user.revoked) return false;
  const perms = resolveUserPermissions(user);
  return perms.has('sync:push') || perms.has('n3:decide') || perms.has('workforce:manage');
}

export function validateUserAssignment({ role, delegation, extraPermissions, deniedPermissions }) {
  const def = getRoleDefinition(role);
  if (!def) {
    return { ok: false, error: `Rôle invalide (${role}). Autorisés : ${Object.keys(ROLE_DEFINITIONS).join(', ')}.` };
  }
  const del = String(delegation || '').trim();
  if (del !== 'ALL' && !VALID_DELEGATIONS.includes(del)) {
    return { ok: false, error: `Délégation invalide (${del}). Autorisées : ${VALID_DELEGATIONS.join(', ')} ou ALL.` };
  }
  if (def.requiresSingleDelegation && del === 'ALL') {
    return { ok: false, error: `Le rôle ${def.code} doit impérativement être affecté à une seule délégation (pas ALL).` };
  }
  if (Array.isArray(extraPermissions)) {
    const bad = extraPermissions.filter((p) => !VALID_PERMISSION_SET.has(p));
    if (bad.length) return { ok: false, error: `Permission(s) inconnue(s) : ${bad.join(', ')}.` };
  }
  if (Array.isArray(deniedPermissions)) {
    const bad = deniedPermissions.filter((p) => !VALID_PERMISSION_SET.has(p));
    if (bad.length) return { ok: false, error: `Permission(s) refusée(s) inconnue(s) : ${bad.join(', ')}.` };
  }
  return { ok: true, def };
}

export function getPublicRolesCatalog() {
  return {
    roles: Object.values(ROLE_DEFINITIONS),
    permissions: ALL_PERMISSIONS,
    delegations: VALID_DELEGATIONS,
    posteEntityTypes: POSTE_ENTITY_TYPES,
    departEntityTypes: DEPART_ENTITY_TYPES,
  };
}
