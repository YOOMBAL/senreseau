import {
  CABLE_SECTIONS,
  COFFRET_TYPES,
  COMPTEUR_TYPES,
  DEPART_STATUTS,
  EP_CATEGORIES,
  EP_TECHNOLOGIES,
  ETATS_CONSTATES,
  IDENTIFICATION_METHODS,
  MISE_A_LA_TERRE,
  MODES_POSE,
  PDL_USAGES,
  PHASES,
  POSTE_TYPES,
  SOURCE_ISOLEE_TYPES,
  SOURCES_GEOMETRIE,
  SUPPORT_TYPES,
  TABLEAU_TYPES,
  TENSIONS_PRIMAIRES,
  TRANSFO_PUISSANCES,
} from './constants';
import type { ObjectTypeKey } from './types';

export type FieldInputType = 'text' | 'number' | 'select' | 'checkbox' | 'textarea' | 'barcode';

export interface SmartFieldDef {
  name: string;
  label: string;
  type: FieldInputType;
  required?: boolean;
  placeholder?: string;
  options?: { value: string | number; label: string }[];
  defaultValue?: unknown;
  visibleWhen?: string; // Expression sécurisée style Arcade ex: "modePose == 'souterrain'"
  requiredWhen?: string;
  helpText?: string;
}

export interface SmartFormSchema {
  objectType: ObjectTypeKey;
  title: string;
  fields: SmartFieldDef[];
}

// Évaluateur d'expression booléenne sécurisé style ArcGIS Arcade (sans eval/Function)
export function evaluateArcadeCondition(expr: string | undefined, attrs: Record<string, unknown>): boolean {
  if (!expr || !expr.trim()) return true;
  const trimmed = expr.trim();
  if (trimmed.includes('||')) {
    return trimmed.split('||').some((part) => evaluateArcadeCondition(part, attrs));
  }
  if (trimmed.includes('&&')) {
    return trimmed.split('&&').every((part) => evaluateArcadeCondition(part, attrs));
  }
  const m = trimmed.match(/^(?:\$feature\.)?([A-Za-z_][A-Za-z0-9_]*)\s*(==|!=|>=|<=|>|<)\s*(.+)$/);
  if (!m) {
    // Variable booléenne simple
    const key = trimmed.replace(/^\$feature\./, '').replace(/^!/, '');
    const truthy = Boolean(attrs[key]);
    return trimmed.startsWith('!') ? !truthy : truthy;
  }
  const [, key, op, rawRight] = m;
  const left = attrs[key];
  let right: unknown = rawRight.trim();
  if ((right === 'true' || right === 'false')) right = right === 'true';
  else if (right === 'null') right = null;
  else if (/^['"].*['"]$/.test(String(right))) right = String(right).slice(1, -1);
  else if (!Number.isNaN(Number(right))) right = Number(right);

  switch (op) {
    case '==':
      return left === right || String(left ?? '') === String(right ?? '');
    case '!=':
      return left !== right && String(left ?? '') !== String(right ?? '');
    case '>':
      return Number(left) > Number(right);
    case '>=':
      return Number(left) >= Number(right);
    case '<':
      return Number(left) < Number(right);
    case '<=':
      return Number(left) <= Number(right);
    default:
      return true;
  }
}

const opts = (arr: (string | number)[]) => arr.map((v) => ({ value: v, label: String(v) }));

const COMMON_TAIL: SmartFieldDef[] = [
  { name: 'etatConstate', label: 'État constaté', type: 'select', required: true, options: opts(ETATS_CONSTATES), defaultValue: 'Bon' },
  { name: 'observation', label: 'Observation terrain (zéro n° de téléphone)', type: 'textarea', placeholder: 'Remarque visuelle, accès, sécurité…' },
];

export const DEFAULT_SMART_FORMS: Record<ObjectTypeKey, SmartFormSchema> = {
  POSTE_HTA_BT: {
    objectType: 'POSTE_HTA_BT',
    title: 'Poste HTA/BT',
    fields: [
      { name: 'typePoste', label: 'Type de poste', type: 'select', required: true, options: opts(POSTE_TYPES), defaultValue: 'Cabine maçonnée' },
      { name: 'agence', label: 'Agence Senelec', type: 'text', placeholder: 'Ex: Agence Dakar Centre' },
      { name: 'sd', label: 'Secteur de Distribution (SD)', type: 'text', placeholder: 'Ex: SD Dakar Centre' },
      { name: 'puissanceKva', label: 'Puissance nominale (kVA)', type: 'select', options: opts(TRANSFO_PUISSANCES), defaultValue: 250 },
      ...COMMON_TAIL,
    ],
  },
  TRANSFORMATEUR: {
    objectType: 'TRANSFORMATEUR',
    title: 'Transformateur',
    fields: [
      { name: 'puissanceKva', label: 'Puissance (kVA)', type: 'select', required: true, options: opts(TRANSFO_PUISSANCES), defaultValue: 250 },
      { name: 'tensionPrimaire', label: 'Tension primaire', type: 'select', options: opts(TENSIONS_PRIMAIRES), defaultValue: '30 kV' },
      { name: 'numeroSerie', label: 'N° de série plaque signalétique', type: 'text', required: true, placeholder: 'Ex: SN-TRF-4012' },
      ...COMMON_TAIL,
    ],
  },
  TABLEAU_BT: {
    objectType: 'TABLEAU_BT',
    title: 'Tableau BT',
    fields: [
      { name: 'typeTableau', label: 'Type de tableau', type: 'select', required: true, options: opts(TABLEAU_TYPES), defaultValue: 'TUR' },
      { name: 'nbDeparts', label: 'Nombre de départs équipés', type: 'number', defaultValue: 4 },
      ...COMMON_TAIL,
    ],
  },
  DEPART_BT: {
    objectType: 'DEPART_BT',
    title: 'Départ BT',
    fields: [
      { name: 'quartier', label: 'Quartier / Zone desservie', type: 'text', required: true, placeholder: 'Ex: Médina Nord' },
      { name: 'statut', label: 'Statut départ', type: 'select', required: true, options: opts(DEPART_STATUTS), defaultValue: 'Prêt pour relevé terrain' },
      { name: 'methodeIdentification', label: 'Méthode d’identification', type: 'select', options: opts(IDENTIFICATION_METHODS), defaultValue: IDENTIFICATION_METHODS[0] },
      { name: 'demandePointFocal', label: 'Demande d’appui point focal réseau Senelec (aucune manœuvre agent)', type: 'checkbox', visibleWhen: "methodeIdentification == 'Manœuvre / coupure par point focal réseau Senelec'" },
      { name: 'numeroEtiquette', label: 'N° étiquette posée sur câble', type: 'text', placeholder: 'Ex: ETQ-DKR-001-D3' },
      { name: 'modePose', label: 'Mode de pose', type: 'select', required: true, options: opts(MODES_POSE), defaultValue: 'aérien' },
      { name: 'sourceGeometrie', label: 'Source géométrie (souterrain)', type: 'select', options: opts(SOURCES_GEOMETRIE), visibleWhen: "modePose == 'souterrain'", requiredWhen: "modePose == 'souterrain'", defaultValue: 'relevé' },
      ...COMMON_TAIL,
    ],
  },
  TRONCON_BT: {
    objectType: 'TRONCON_BT',
    title: 'Tronçon BT',
    fields: [
      { name: 'modePose', label: 'Mode de pose', type: 'select', required: true, options: opts(MODES_POSE), defaultValue: 'aérien' },
      { name: 'section', label: 'Section câble', type: 'select', required: true, options: opts([...CABLE_SECTIONS.aérien, ...CABLE_SECTIONS.souterrain]), defaultValue: '3x70+54.6+16' },
      { name: 'sourceGeometrie', label: 'Source de la géométrie', type: 'select', options: opts(SOURCES_GEOMETRIE), visibleWhen: "modePose == 'souterrain'", requiredWhen: "modePose == 'souterrain'", defaultValue: 'relevé' },
      { name: 'appuiEssaisMesures', label: 'Appui Essais & Mesures / détecteur / visite conjointe SD requis', type: 'checkbox', visibleWhen: "modePose == 'souterrain'" },
      ...COMMON_TAIL,
    ],
  },
  SUPPORT_NICHE: {
    objectType: 'SUPPORT_NICHE',
    title: 'Support / Niche / Regard',
    fields: [
      { name: 'typologie', label: 'Typologie', type: 'select', required: true, options: opts(SUPPORT_TYPES), defaultValue: 'Poteau Béton Armé BA' },
      { name: 'miseALaTerre', label: 'Mise à la terre', type: 'select', options: opts(MISE_A_LA_TERRE), defaultValue: 'Oui' },
      ...COMMON_TAIL,
    ],
  },
  COFFRET: {
    objectType: 'COFFRET',
    title: 'Coffret',
    fields: [
      { name: 'typeCoffret', label: 'Type de coffret', type: 'select', required: true, options: opts(COFFRET_TYPES), defaultValue: 'Branchement' },
      { name: 'modePose', label: 'Pose', type: 'select', options: opts(MODES_POSE), defaultValue: 'souterrain' },
      { name: 'sourceGeometrie', label: 'Source géométrie', type: 'select', options: opts(SOURCES_GEOMETRIE), visibleWhen: "modePose == 'souterrain'", defaultValue: 'relevé' },
      ...COMMON_TAIL,
    ],
  },
  BRANCHEMENT: {
    objectType: 'BRANCHEMENT',
    title: 'Branchement',
    fields: [
      { name: 'section', label: 'Section branchement', type: 'select', required: true, options: opts(CABLE_SECTIONS.branchement), defaultValue: '2x16' },
      { name: 'modePose', label: 'Mode de pose', type: 'select', required: true, options: opts(MODES_POSE), defaultValue: 'aérien' },
      ...COMMON_TAIL,
    ],
  },
  PDL: {
    objectType: 'PDL',
    title: 'Point de Livraison (PDL)',
    fields: [
      { name: 'usage', label: 'Usage / Catégorie', type: 'select', required: true, options: opts(PDL_USAGES), defaultValue: 'Domestique' },
      { name: 'quartier', label: 'Quartier / Îlot', type: 'text', placeholder: 'Ex: Îlot 14 — Rue 11' },
      ...COMMON_TAIL,
    ],
  },
  COMPTEUR: {
    objectType: 'COMPTEUR',
    title: 'Compteur (BT / HTA)',
    fields: [
      { name: 'niveauTension', label: 'Niveau de tension', type: 'select', required: true, options: opts(['BT', 'HTA']), defaultValue: 'BT' },
      { name: 'typeCompteur', label: 'Type de compteur', type: 'select', required: true, options: opts(COMPTEUR_TYPES), defaultValue: COMPTEUR_TYPES[0] },
      { name: 'numeroSerie', label: 'Numéro de compteur (clé commune Lot 1 ANSD)', type: 'barcode', required: true, placeholder: 'Ex: 04128951234' },
      { name: 'phase', label: 'Phase d’alimentation', type: 'select', required: true, options: opts(PHASES), defaultValue: 'L1' },
      ...COMMON_TAIL,
    ],
  },
  ECLAIRAGE_PUBLIC: {
    objectType: 'ECLAIRAGE_PUBLIC',
    title: 'Éclairage public & équipement EP',
    fields: [
      { name: 'categorieEp', label: 'Catégorie', type: 'select', required: true, options: opts(EP_CATEGORIES), defaultValue: 'Point lumineux' },
      { name: 'technologie', label: 'Technologie', type: 'select', options: opts(EP_TECHNOLOGIES), defaultValue: 'LED' },
      { name: 'puissanceKw', label: 'Puissance estimée (kW)', type: 'number', defaultValue: 0.12 },
      ...COMMON_TAIL,
    ],
  },
  SOURCE_ISOLEE: {
    objectType: 'SOURCE_ISOLEE',
    title: 'Source de production (réseau isolé)',
    fields: [
      { name: 'technologie', label: 'Type de source', type: 'select', required: true, options: opts(SOURCE_ISOLEE_TYPES), defaultValue: 'Centrale photovoltaïque' },
      { name: 'puissanceKw', label: 'Puissance installée (kW)', type: 'number', defaultValue: 50 },
      ...COMMON_TAIL,
    ],
  },
};

// Fusionne un JSON de couche ArcGIS FeatureServer (/{layerId}?f=json) avec un SmartFormSchema
export function mergeArcGisLayerDomains(
  base: SmartFormSchema,
  arcgisLayerJson: {
    fields?: {
      name: string;
      alias?: string;
      nullable?: boolean;
      type?: string;
      domain?: { type: string; codedValues?: { name: string; code: string | number }[] };
    }[];
  }
): SmartFormSchema {
  if (!Array.isArray(arcgisLayerJson.fields)) return base;
  const byName = new Map(arcgisLayerJson.fields.map((f) => [f.name.toLowerCase(), f]));
  const updatedFields = base.fields.map((field) => {
    const remote = byName.get(field.name.toLowerCase());
    if (!remote) return field;
    const coded = remote.domain?.type === 'codedValue' ? remote.domain.codedValues : undefined;
    return {
      ...field,
      label: remote.alias || field.label,
      required: remote.nullable === false ? true : field.required,
      options: coded && coded.length > 0 ? coded.map((cv) => ({ value: cv.code, label: cv.name })) : field.options,
      type: coded && coded.length > 0 ? 'select' : field.type,
    };
  });
  return { ...base, fields: updatedFields };
}
