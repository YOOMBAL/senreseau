import type { AuthRole, ObjectTypeKey, UserSession } from './types';

export type PermissionKey =
  | 'sync:push'
  | 'entity:write:poste'
  | 'entity:write:depart'
  | 'entity:write:any'
  | 'entity:delete:locked_poste'
  | 'photo:upload'
  | 'n1:validate'
  | 'n3:decide'
  | 'quality:config'
  | 'workforce:manage'
  | 'workforce:update_own'
  | 'crm:read'
  | 'crm:import'
  | 'export:gis'
  | 'ogc:read'
  | 'arcgis:read'
  | 'arcgis:push'
  | 'audit:read'
  | 'users:manage'
  | 'mdm:wipe'
  | 'ui:poste'
  | 'ui:depart'
  | 'ui:qualite'
  | 'ui:copil'
  | 'ui:arcgis';

export interface RoleDefinitionDto {
  code: AuthRole;
  label: string;
  shortLabel: string;
  organization: string;
  description: string;
  requiresSingleDelegation: boolean;
  allowedEntityTypes: ObjectTypeKey[];
  permissions: PermissionKey[];
  limits: string[];
  custom?: boolean;
}

const POSTE_TYPES: ObjectTypeKey[] = ['POSTE_HTA_BT', 'TRANSFORMATEUR', 'TABLEAU_BT', 'DEPART_BT'];
const DEPART_TYPES: ObjectTypeKey[] = ['TRONCON_BT', 'SUPPORT_NICHE', 'COFFRET', 'BRANCHEMENT', 'PDL', 'COMPTEUR', 'ECLAIRAGE_PUBLIC', 'SOURCE_ISOLEE'];

export const CLIENT_ROLE_PERMISSIONS: Record<AuthRole, PermissionKey[]> = {
  AGENT_POSTE: ['sync:push', 'entity:write:poste', 'photo:upload', 'workforce:update_own', 'ui:poste'],
  AGENT_DEPART: ['sync:push', 'entity:write:depart', 'photo:upload', 'workforce:update_own', 'ui:depart'],
  SUPERVISEUR_N1: [
    'sync:push', 'entity:write:any', 'photo:upload', 'n1:validate', 'quality:config',
    'workforce:manage', 'workforce:update_own', 'crm:read', 'crm:import',
    'export:gis', 'ogc:read', 'arcgis:read', 'arcgis:push', 'audit:read',
    'ui:poste', 'ui:depart', 'ui:qualite', 'ui:copil', 'ui:arcgis',
  ],
  CONTROLEUR_SENELEC: [
    'n3:decide', 'workforce:manage', 'workforce:update_own',
    'crm:read', 'export:gis', 'ogc:read', 'arcgis:read', 'audit:read',
    'ui:qualite', 'ui:copil', 'ui:arcgis',
  ],
  LECTEUR_COPIL: ['crm:read', 'export:gis', 'ogc:read', 'audit:read', 'ui:copil'],
  ADMIN_SIG: [
    'sync:push', 'entity:write:poste', 'entity:write:depart', 'entity:write:any', 'entity:delete:locked_poste',
    'photo:upload', 'n1:validate', 'n3:decide', 'quality:config',
    'workforce:manage', 'workforce:update_own', 'crm:read', 'crm:import',
    'export:gis', 'ogc:read', 'arcgis:read', 'arcgis:push', 'audit:read',
    'users:manage', 'mdm:wipe', 'ui:poste', 'ui:depart', 'ui:qualite', 'ui:copil', 'ui:arcgis',
  ],
};

export function sessionHasPermission(session: UserSession | null | undefined, perm: PermissionKey): boolean {
  if (!session) return false;
  if (Array.isArray(session.permissions)) {
    return session.permissions.includes(perm);
  }
  const base = CLIENT_ROLE_PERMISSIONS[session.role] || [];
  if (Array.isArray(session.deniedPermissions) && session.deniedPermissions.includes(perm)) return false;
  if (Array.isArray(session.extraPermissions) && session.extraPermissions.includes(perm)) return true;
  return base.includes(perm);
}

export function sessionCanWriteEntityType(session: UserSession | null | undefined, type: ObjectTypeKey): boolean {
  if (!session) return false;
  if (sessionHasPermission(session, 'entity:write:any')) return true;
  if (sessionHasPermission(session, 'entity:write:poste') && POSTE_TYPES.includes(type)) return true;
  if (sessionHasPermission(session, 'entity:write:depart') && DEPART_TYPES.includes(type)) return true;
  return false;
}
