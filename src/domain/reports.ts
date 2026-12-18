import { DELEGATIONS, OFFICIAL_TOTALS } from './constants';
import { formatDateTimeFR } from './engineering';
import type { WorkspaceState } from './types';

export type ReportKind =
  | 'QUOTIDIEN'
  | 'FLASH_HEBDO'
  | 'MENSUEL_COPIL'
  | 'PILOTE_M5'
  | 'CLOTURE_M13';

export const REPORT_CATALOG: { id: ReportKind; label: string; cadence: string; annexe: string }[] = [
  { id: 'QUOTIDIEN', label: 'Point quotidien N1', cadence: 'Journalier', annexe: 'Annexe C.2' },
  { id: 'FLASH_HEBDO', label: 'Flash hebdomadaire (≤ 2 p.)', cadence: 'Hebdomadaire', annexe: 'Annexe C.2' },
  { id: 'MENSUEL_COPIL', label: 'Rapport mensuel COPIL', cadence: 'Mensuel (M1–M13)', annexe: 'Annexe C.2' },
  { id: 'PILOTE_M5', label: 'Rapport de pilote (M5 — 5 %)', cadence: 'Jalon M5', annexe: 'Annexe C.2' },
  { id: 'CLOTURE_M13', label: 'Rapport de clôture (M13)', cadence: 'Jalon M13', annexe: 'Annexe C.2' },
];

export function generateAnnexeCReport(
  kind: ReportKind,
  ws: WorkspaceState,
  generatedBy = 'system'
): { filename: string; markdown: string; html: string } {
  const now = new Date().toISOString();
  const dateTag = now.slice(0, 10).replace(/-/g, '');
  const postes = ws.entities.filter((e) => e.type === 'POSTE_HTA_BT');
  const departs = ws.entities.filter((e) => e.type === 'DEPART_BT');
  const compteurs = ws.entities.filter((e) => e.type === 'COMPTEUR');
  const reviewed = ws.entities.filter((e) => e.reviewStatus === 'VALIDE').length;
  const toConfirm = ws.entities.filter((e) => e.attachmentStatus === 'A_CONFIRMER').length;
  const recs = Object.values(ws.receptions);
  const acceptes = recs.filter((r) => r.status === 'ACCEPTE').length;
  const avecReserves = recs.filter((r) => r.status === 'ACCEPTE_AVEC_RESERVES').length;
  const rejetes = recs.filter((r) => r.status === 'REJETE').length;
  const doubleRejet = recs.filter((r) => r.controle100Pct).length;
  const ouvertsLot1 = recs.filter((r) => r.ouvertLot1).length;
  const openReserves = ws.reserves.filter((r) => r.statut === 'Ouverte');
  const overdueReserves = openReserves.filter((r) => r.joursOuvresEcoules > r.slaJoursOuvres);
  const secAnomalies = ws.anomalies.filter((a) => a.circuit === 'SECURITE');
  const openRisks = ws.risks.filter((r) => r.statut !== 'Maîtrisé');

  const meta = REPORT_CATALOG.find((r) => r.id === kind)!;
  const reviewPct = ws.entities.length ? Math.round((reviewed / ws.entities.length) * 100) : 100;
  const n3Rate = ws.projectPhase === 'PILOTE' ? OFFICIAL_TOTALS.n3PilotePct : OFFICIAL_TOTALS.n3CroisierePct;

  const delRows = DELEGATIONS.map((d) => {
    const p = postes.filter((e) => e.delegation === d.code).length;
    const dp = departs.filter((e) => e.delegation === d.code).length;
    const cp = compteurs.filter((e) => e.delegation === d.code).length;
    const l1 = recs.filter((r) => r.delegation === d.code && r.ouvertLot1).length;
    return `| ${d.code} | ${p} / ${d.ciblePostes} | ${dp} / ${d.cibleDeparts} | ${cp} | ${l1} |`;
  }).join('\n');

  const extraSection =
    kind === 'PILOTE_M5'
      ? `\n## Spécificités Pilote M5 (5 %)\n- Cible pilote : **489 postes HTA/BT** et **1 700 départs BT**.\n- Taux d'échantillonnage N3 contradictoire appliqué : **10 %**.\n- Recommandation post-pilote : fixer la cible définitive **A03 (objets/agent/jour)** et figer les seuils Q02–Q06 / Q08.\n`
      : kind === 'CLOTURE_M13'
        ? `\n## Checklist de clôture M13 (§6.4 & §5)\n- [ ] Réception finale Senelec de tous les postes HTA/BT (9 789 cibles).\n- [ ] Levée de l'ensemble des réserves N2/N3 (SLA 10 jours ouvrés).\n- [ ] Révocation de tous les comptes nominatifs et purge locale des tablettes.\n- [ ] Restitution du parc tablettes effacées à Senelec (${ws.resourceStats.tablettesCible} unités).\n- [ ] Conformité CDP Sénégal vérifiée (zéro copie hors plateforme, zéro téléphone client).\n`
        : '';

  const markdown = `# RGCS Lot 2 — ${meta.label}

- **Référence :** ${meta.annexe} · Cadence : ${meta.cadence}
- **Date d'émission :** ${formatDateTimeFR(now)}
- **Émis par (compte nominatif) :** ${generatedBy}
- **Phase projet :** ${ws.projectPhase} (échantillonnage N3 : ${n3Rate} %)
- **Cibles nationales :** ${OFFICIAL_TOTALS.postes} postes HTA/BT · ${OFFICIAL_TOTALS.departs} départs BT · ~${OFFICIAL_TOTALS.clientsEstimes.toLocaleString('fr-FR')} clients

## 1. Synthèse opérationnelle
- **Objets SIG enregistrés (instance) :** ${ws.entities.length} (${postes.length} postes, ${departs.length} départs, ${compteurs.length} compteurs)
- **Revue quotidienne N1 (A04) :** ${reviewed} / ${ws.entities.length} (${reviewPct} %)
- **Rattachements « à confirmer » :** ${toConfirm}
- **Réception Senelec N2/N3 :** ${acceptes} accepté(s), ${avecReserves} avec réserves, ${rejetes} rejeté(s) (**${doubleRejet}** en contrôle 100 % après double rejet)
- **Ouverture glissante Lot 1 (ANSD) :** ${ouvertsLot1} / ${postes.length} poste(s) ouvert(s)
- **Anomalies signalées :** ${ws.anomalies.length} (dont **${secAnomalies.length}** Sécurité urgence 48h — mode constat strict)
- **Réserves ouvertes :** ${openReserves.length} (dont **${overdueReserves.length}** au-delà de 10 jours ouvrés)
- **Cible A01 contractuelle :** ${OFFICIAL_TOTALS.a01CibleMensuellePct} % / mois

## 2. Avancement par délégation (cibles §7.2)
| Délégation | Postes (base / cible) | Départs (base / cible) | Compteurs | Postes ouverts Lot 1 |
|---|---:|---:|---:|---:|
${delRows}

## 3. Ressources & Logistique (§7)
- **Effectifs :** ${ws.resourceStats.effectifMobilise} mobilisés · ${ws.resourceStats.effectifForme} formés · ${ws.resourceStats.habilitationsValidees} habilitations validées
- **Tablettes Android 10" :** ${ws.resourceStats.tablettesDeployees} / ${ws.resourceStats.tablettesCible} déployées (${ws.resourceStats.tablettesSav} SAV)
- **Véhicules :** ${ws.resourceStats.vehiculesPoste} postes · ${ws.resourceStats.vehiculesDepart} départs · ${ws.resourceStats.vehiculesSupervision} supervision

## 4. Risques actifs (extrait matrice 39 risques)
${openRisks.length === 0 ? '_Aucun risque ouvert._' : openRisks.map((r) => `- **[${r.code} · ${r.criticite}]** (${r.delegation}) ${r.titre} — _${r.mesure}_`).join('\n')}
${extraSection}
---
*Document généré automatiquement par RGCS Field Collector — strictement exempt de toute donnée financière et de tout numéro de téléphone client (§6.4 CDP Sénégal).*
`;

  const escaped = markdown
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  const html = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${meta.label}</title><style>body{font-family:system-ui,sans-serif;max-width:860px;margin:24px auto;padding:0 16px;color:#0f172a;line-height:1.5}pre{white-space:pre-wrap;font-family:inherit}</style></head><body><pre>${escaped}</pre></body></html>`;

  return {
    filename: `RGCS_${kind}_${dateTag}.md`,
    markdown,
    html,
  };
}
