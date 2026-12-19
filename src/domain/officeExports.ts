/* ============================================================================
 * Exports bureautiques natifs (.xlsx, .pdf, .docx)
 * - .xlsx : générateur OOXML multi-feuilles basé sur JSZip (zéro dépendance
 *   supplémentaire, en-têtes en gras, largeurs automatiques, types numériques)
 * - .pdf  : jsPDF + jspdf-autotable (import dynamique lazy)
 * - .docx : docx (import dynamique lazy)
 * - Zéro donnée financière — mention CDP Sénégal
 * ========================================================================== */

import JSZip from 'jszip';
import { DELEGATIONS, OFFICIAL_TOTALS } from './constants';
import type { ReconciliationSummary } from './crmReconciliation';
import { formatDateTimeFR } from './engineering';
import { generateAnnexeCReport, REPORT_CATALOG, type ReportKind } from './reports';
import type { NetworkEntity, WorkspaceState } from './types';
import { getEntityPhotoIds } from './utilityNetwork';

export interface XlsxSheetSpec {
  name: string;
  headers: string[];
  rows: (string | number | boolean | null | undefined)[][];
}

export interface OfficeReportSection {
  heading: string;
  bullets?: string[];
  table?: { headers: string[]; rows: string[][] };
}

function xmlEscape(s: unknown): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colLetter(idx: number): string {
  let n = idx + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function sanitizeSheetName(name: string, used: Set<string>): string {
  const base = name.replace(/[\\/*?:[\]]/g, ' ').trim().slice(0, 28) || 'Feuille';
  let cand = base;
  let i = 2;
  while (used.has(cand.toLowerCase())) {
    cand = `${base.slice(0, 25)}_${i++}`;
  }
  used.add(cand.toLowerCase());
  return cand;
}

function buildWorksheetXml(sheet: XlsxSheetSpec): string {
  const widths = sheet.headers.map((h, ci) => {
    let maxLen = String(h).length;
    for (const r of sheet.rows.slice(0, 500)) {
      const len = String(r[ci] ?? '').length;
      if (len > maxLen) maxLen = len;
    }
    return Math.min(48, Math.max(10, maxLen + 3));
  });

  const colsXml = `<cols>${widths
    .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
    .join('')}</cols>`;

  const renderRow = (cells: (string | number | boolean | null | undefined)[], rowNum: number, isHeader: boolean) => {
    const style = isHeader ? ' s="1"' : '';
    const inner = cells
      .map((val, ci) => {
        const ref = `${colLetter(ci)}${rowNum}`;
        if (val === null || val === undefined || val === '') return '';
        if (!isHeader && typeof val === 'number' && Number.isFinite(val)) {
          return `<c r="${ref}" t="n"><v>${val}</v></c>`;
        }
        const txt = typeof val === 'boolean' ? (val ? 'Oui' : 'Non') : String(val);
        return `<c r="${ref}" t="inlineStr"${style}><is><t xml:space="preserve">${xmlEscape(txt)}</t></is></c>`;
      })
      .join('');
    return `<row r="${rowNum}">${inner}</row>`;
  };

  const rowsXml = [
    renderRow(sheet.headers, 1, true),
    ...sheet.rows.map((r, idx) => renderRow(r, idx + 2, false)),
  ].join('');

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  ${colsXml}
  <sheetData>${rowsXml}</sheetData>
</worksheet>`;
}

/** Génère un classeur Excel .xlsx OOXML natif multi-feuilles (octets Uint8Array). */
export async function buildXlsxBytes(sheets: XlsxSheetSpec[]): Promise<Uint8Array> {
  const zip = new JSZip();
  const usedNames = new Set<string>();
  const normalized = (sheets.length ? sheets : [{ name: 'Donnees', headers: ['Vide'], rows: [] }]).map((s) => ({
    ...s,
    name: sanitizeSheetName(s.name, usedNames),
  }));

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${normalized
    .map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
    .join('\n  ')}
</Types>`
  );

  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`
  );

  zip.file(
    'xl/workbook.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    ${normalized.map((s, i) => `<sheet name="${xmlEscape(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('\n    ')}
  </sheets>
</workbook>`
  );

  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${normalized
    .map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
    .join('\n  ')}
  <Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`
  );

  zip.file(
    'xl/styles.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="10"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF0F172A"/></patternFill></fill>
  </fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="2">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
  </cellXfs>
</styleSheet>`
  );

  normalized.forEach((s, i) => {
    zip.file(`xl/worksheets/sheet${i + 1}.xml`, buildWorksheetXml(s));
  });

  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function buildPdfReportBytes(
  title: string,
  subtitle: string,
  metaLines: string[],
  sections: OfficeReportSection[]
): Promise<Uint8Array> {
  const { jsPDF } = await import('jspdf');
  const autoTableMod = await import('jspdf-autotable');
  const autoTable = autoTableMod.default || (autoTableMod as unknown as (doc: unknown, opts: unknown) => void);

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  let y = 16;

  // Bandeau titre
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageWidth, 26, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(title, margin, 12);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(subtitle, margin, 19);

  y = 34;
  doc.setTextColor(51, 65, 85);
  doc.setFontSize(8.5);
  for (const line of metaLines) {
    doc.text(line, margin, y);
    y += 4.5;
  }
  y += 3;

  const ensureSpace = (needed: number) => {
    if (y + needed > pageHeight - 16) {
      doc.addPage();
      y = 16;
    }
  };

  for (const sec of sections) {
    ensureSpace(16);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text(sec.heading, margin, y);
    y += 2;
    doc.setDrawColor(37, 99, 235);
    doc.setLineWidth(0.4);
    doc.line(margin, y, pageWidth - margin, y);
    y += 5;

    if (sec.bullets) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.8);
      doc.setTextColor(30, 41, 59);
      for (const b of sec.bullets) {
        const wrapped = doc.splitTextToSize(`• ${b}`, pageWidth - margin * 2) as string[];
        ensureSpace(wrapped.length * 4.2 + 2);
        doc.text(wrapped, margin, y);
        y += wrapped.length * 4.2 + 1;
      }
      y += 2;
    }

    if (sec.table && sec.table.rows.length > 0) {
      autoTable(doc, {
        startY: y,
        head: [sec.table.headers],
        body: sec.table.rows,
        margin: { left: margin, right: margin },
        styles: { fontSize: 7.5, cellPadding: 1.8 },
        headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontStyle: 'bold' },
        alternateRowStyles: { fillColor: [248, 250, 252] },
      });
      y = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || y + 20) + 6;
    }
  }

  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text('RGCS Senelec Lot 2 — Document opérationnel (zéro donnée financière, conforme CDP Sénégal)', margin, pageHeight - 8);
    doc.text(`Page ${p} / ${totalPages}`, pageWidth - margin, pageHeight - 8, { align: 'right' });
  }

  return new Uint8Array(doc.output('arraybuffer'));
}

export async function buildDocxReportBytes(
  title: string,
  subtitle: string,
  metaLines: string[],
  sections: OfficeReportSection[]
): Promise<Uint8Array> {
  const {
    AlignmentType,
    BorderStyle,
    Document,
    HeadingLevel,
    Packer,
    Paragraph,
    ShadingType,
    Table,
    TableCell,
    TableRow,
    TextRun,
    WidthType,
  } = await import('docx');

  const children: (InstanceType<typeof Paragraph> | InstanceType<typeof Table>)[] = [
    new Paragraph({
      text: title,
      heading: HeadingLevel.TITLE,
      spacing: { after: 80 },
    }),
    new Paragraph({
      children: [new TextRun({ text: subtitle, italics: true, color: '475569', size: 20 })],
      spacing: { after: 160 },
    }),
    ...metaLines.map(
      (line) =>
        new Paragraph({
          children: [new TextRun({ text: line, size: 18, color: '334155' })],
          spacing: { after: 40 },
        })
    ),
  ];

  const thinBorder = { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' };
  const cellBorders = { top: thinBorder, bottom: thinBorder, left: thinBorder, right: thinBorder };

  for (const sec of sections) {
    children.push(
      new Paragraph({
        text: sec.heading,
        heading: HeadingLevel.HEADING_2,
        spacing: { before: 240, after: 100 },
      })
    );
    if (sec.bullets) {
      for (const b of sec.bullets) {
        children.push(
          new Paragraph({
            children: [new TextRun({ text: b, size: 19 })],
            bullet: { level: 0 },
            spacing: { after: 50 },
          })
        );
      }
    }
    if (sec.table && sec.table.rows.length > 0) {
      const headerRow = new TableRow({
        tableHeader: true,
        children: sec.table.headers.map(
          (h) =>
            new TableCell({
              borders: cellBorders,
              shading: { type: ShadingType.CLEAR, fill: '0F172A' },
              children: [
                new Paragraph({
                  children: [new TextRun({ text: h, bold: true, color: 'FFFFFF', size: 17 })],
                }),
              ],
            })
        ),
      });
      const bodyRows = sec.table.rows.map(
        (r) =>
          new TableRow({
            children: r.map(
              (cell) =>
                new TableCell({
                  borders: cellBorders,
                  children: [new Paragraph({ children: [new TextRun({ text: String(cell ?? ''), size: 16 })] })],
                })
            ),
          })
      );
      children.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: [headerRow, ...bodyRows],
        })
      );
    }
  }

  children.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 300 },
      children: [
        new TextRun({
          text: 'RGCS Senelec Lot 2 — Zéro donnée financière · Zéro numéro de téléphone client (§6.4 CDP)',
          size: 16,
          italics: true,
          color: '64748B',
        }),
      ],
    })
  );

  const doc = new Document({ sections: [{ children }] });
  const ab = await Packer.toArrayBuffer(doc);
  return new Uint8Array(ab);
}

function parseMarkdownToSections(markdown: string): { meta: string[]; sections: OfficeReportSection[] } {
  const lines = markdown.split(/\r?\n/);
  const meta: string[] = [];
  const sections: OfficeReportSection[] = [];
  let current: OfficeReportSection | null = null;
  let tableBuf: string[] = [];

  const flushTable = () => {
    if (!current || tableBuf.length < 2) {
      tableBuf = [];
      return;
    }
    const splitRow = (l: string) => l.replace(/^\||\|$/g, '').split('|').map((c) => c.trim().replace(/\*\*/g, ''));
    const headers = splitRow(tableBuf[0]);
    const rows = tableBuf
      .slice(1)
      .filter((l) => !/^\|?[\s:|-]+\|?$/.test(l))
      .map(splitRow);
    current.table = { headers, rows };
    tableBuf = [];
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      flushTable();
      continue;
    }
    if (line.startsWith('# ')) continue;
    if (line.startsWith('## ')) {
      flushTable();
      current = { heading: line.slice(3).replace(/\*\*/g, ''), bullets: [] };
      sections.push(current);
      continue;
    }
    if (line.startsWith('|')) {
      tableBuf.push(line);
      continue;
    }
    flushTable();
    const cleaned = line.replace(/^-\s*(\[[ x]\]\s*)?/, '').replace(/\*\*/g, '');
    if (!current) meta.push(cleaned);
    else current.bullets!.push(cleaned);
  }
  flushTable();
  return { meta, sections };
}

export async function exportWorkspaceWorkbookBytes(
  ws: WorkspaceState,
  entities: NetworkEntity[] = ws.entities
): Promise<Uint8Array> {
  const postes = entities.filter((e) => e.type === 'POSTE_HTA_BT');
  const departs = entities.filter((e) => e.type === 'DEPART_BT');
  const compteurs = entities.filter((e) => e.type === 'COMPTEUR');

  const sheets: XlsxSheetSpec[] = [
    {
      name: 'Synthese_Delegations',
      headers: ['Délégation', 'Postes base', 'Postes cible §7.2', 'Départs base', 'Départs cible §7.2', 'Compteurs', 'Éq. Poste', 'Éq. Départ M5-M9'],
      rows: [
        ...DELEGATIONS.map((d) => [
          d.code,
          postes.filter((e) => e.delegation === d.code).length,
          d.ciblePostes,
          departs.filter((e) => e.delegation === d.code).length,
          d.cibleDeparts,
          compteurs.filter((e) => e.delegation === d.code).length,
          d.eqPoste,
          d.eqDepartM5M9,
        ]),
        ['TOTAL', postes.length, OFFICIAL_TOTALS.postes, departs.length, OFFICIAL_TOTALS.departs, compteurs.length, 18, 120],
      ],
    },
    {
      name: 'Objets_SIG',
      headers: ['ID', 'GlobalID', 'Type', 'Géométrie', 'Code', 'Libellé', 'Délégation', 'SD', 'Parent', 'Lat', 'Lon', 'Altitude_Z_m', 'GPS_m', 'Nb_Photos', 'Revue_N1', 'Auteur', 'MAJ'],
      rows: entities.map((e) => [
        e.id,
        e.globalId,
        e.type,
        e.geometryType || (Array.isArray(e.coords) && e.coords.length >= 2 ? 'LineString' : 'Point'),
        e.code,
        e.label,
        e.delegation,
        e.sd || '',
        e.parentId || '',
        Number(e.lat.toFixed(6)),
        Number(e.lon.toFixed(6)),
        e.altitudeM ?? e.gnssMeta?.altitudeM ?? null,
        e.precisionGps,
        getEntityPhotoIds(e).length,
        e.reviewStatus,
        e.createdBy,
        e.updatedAt,
      ]),
    },
    {
      name: 'Compteurs_H2MC',
      headers: ['ID', 'Numéro série', 'Type', 'Tension', 'Phase', 'Délégation', 'Rattachement', 'État', 'Lat', 'Lon'],
      rows: compteurs.map((c) => [
        c.id,
        String(c.attrs?.numeroSerie || ''),
        String(c.attrs?.typeCompteur || ''),
        String(c.attrs?.niveauTension || 'BT'),
        String(c.attrs?.phase || ''),
        c.delegation,
        c.attachmentStatus,
        String(c.attrs?.etatConstate || ''),
        Number(c.lat.toFixed(6)),
        Number(c.lon.toFixed(6)),
      ]),
    },
    {
      name: 'Anomalies',
      headers: ['ID', 'Circuit', 'Objet', 'Délégation', 'Motif', 'Statut', 'Escalade', 'Date', 'Auteur'],
      rows: ws.anomalies.map((a) => [a.id, a.circuit, a.entityCode, a.delegation, a.motif, a.statut, a.escalationLevel, a.createdAt, a.createdBy]),
    },
    {
      name: 'Reserves_N2_N3',
      headers: ['ID', 'Délégation', 'Poste', 'Motif', 'Statut', 'Jours ouvrés', 'SLA'],
      rows: ws.reserves.map((r) => [r.id, r.delegation, r.posteId || '', r.motif, r.statut, r.joursOuvresEcoules, r.slaJoursOuvres]),
    },
    {
      name: 'Workforce_Tournees',
      headers: ['ID', 'Titre', 'Poste', 'Délégation', 'Assigné à', 'Équipe', 'Priorité', 'Statut', 'Échéance'],
      rows: (ws.assignments || []).map((a) => [a.id, a.title, a.posteId || '', a.delegation, a.assignedTo, a.equipeCode || '', a.priority, a.status, a.dueDate || '']),
    },
    {
      name: 'Journaux_HSE',
      headers: ['Date', 'Équipe', 'Utilisateur', 'Délégation', 'Badge', 'Monteur', 'Points cochés', 'Validé le'],
      rows: (ws.hseLogs || []).map((h) => [h.date, h.equipeCode, h.username, h.delegation, h.badgeRgcs, h.monteurNom, h.checkedCount, h.validatedAt]),
    },
  ];
  return buildXlsxBytes(sheets);
}

export async function exportWorkspaceWorkbookXlsx(
  ws: WorkspaceState
): Promise<{ filename: string; mime: string; bytes: Uint8Array }> {
  const dateTag = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return {
    filename: `RGCS_Senelec_Lot2_Classeur_${dateTag}.xlsx`,
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    bytes: await exportWorkspaceWorkbookBytes(ws),
  };
}

export async function exportAnnexeCReportNative(
  kind: ReportKind,
  ws: WorkspaceState,
  actor: string,
  format: 'pdf' | 'docx' | 'xlsx'
): Promise<{ filename: string; mime: string; bytes: Uint8Array }> {
  const rep = generateAnnexeCReport(kind, ws, actor);
  const baseName = rep.filename.replace(/\.md$/, '');
  const metaInfo = REPORT_CATALOG.find((r) => r.id === kind)!;
  const { meta, sections } = parseMarkdownToSections(rep.markdown);

  if (format === 'xlsx') {
    const bytes = await exportWorkspaceWorkbookBytes(ws);
    return {
      filename: `${baseName}.xlsx`,
      mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      bytes,
    };
  }
  const title = `RGCS Lot 2 — ${metaInfo.label}`;
  const subtitle = `${metaInfo.annexe} · ${metaInfo.cadence} · Senelec`;
  if (format === 'pdf') {
    return {
      filename: `${baseName}.pdf`,
      mime: 'application/pdf',
      bytes: await buildPdfReportBytes(title, subtitle, meta, sections),
    };
  }
  return {
    filename: `${baseName}.docx`,
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    bytes: await buildDocxReportBytes(title, subtitle, meta, sections),
  };
}

export async function exportCrmReconciliationNative(
  summary: ReconciliationSummary,
  format: 'csv' | 'xlsx' | 'pdf' | 'docx'
): Promise<{ filename: string; mime: string; bytes: Uint8Array }> {
  const dateTag = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const headers = ['Statut', 'N° Compteur', 'Délégation', 'Police H2MC', 'Code terrain', 'Quartier / Agence', 'Détail'];
  const rows = summary.rows.map((r) => [
    r.status,
    r.numeroCompteur,
    r.delegation,
    r.crm?.policeAbonnement || '',
    r.entity?.code || '',
    r.crm?.quartier || r.crm?.agence || '',
    r.detail,
  ]);

  if (format === 'csv') {
    const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const csv = [headers.map(esc).join(';'), ...rows.map((r) => r.map(esc).join(';'))].join('\n');
    return {
      filename: `RGCS_Reconciliation_CRM_H2MC_${dateTag}.csv`,
      mime: 'text/csv;charset=utf-8',
      bytes: new TextEncoder().encode(`\uFEFF${csv}`),
    };
  }
  if (format === 'xlsx') {
    const bytes = await buildXlsxBytes([
      {
        name: 'Synthese',
        headers: ['Indicateur', 'Valeur'],
        rows: [
          ['Abonnés CRM H2MC importés', summary.totalCrm],
          ['Compteurs collectés terrain', summary.totalFieldMeters],
          ['Rapprochés conformes (MATCHED)', summary.matched],
          ['Divergences (MISMATCH)', summary.mismatch],
          ['CRM uniquement (CRM_ONLY)', summary.crmOnly],
          ['Terrain uniquement (FIELD_ONLY)', summary.fieldOnly],
          ['Taux de rapprochement (%)', summary.matchRatePct],
        ],
      },
      { name: 'Reconciliation', headers, rows },
    ]);
    return {
      filename: `RGCS_Reconciliation_CRM_H2MC_${dateTag}.xlsx`,
      mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      bytes,
    };
  }
  const title = 'Réconciliation CRM H2MC — Lot 1 / Lot 2';
  const subtitle = `Généré le ${formatDateTimeFR(new Date().toISOString())} · Taux de rapprochement : ${summary.matchRatePct} %`;
  const meta = [
    `Abonnés CRM H2MC : ${summary.totalCrm} · Compteurs terrain : ${summary.totalFieldMeters}`,
    `Conformes : ${summary.matched} · Divergences : ${summary.mismatch} · CRM seuls : ${summary.crmOnly} · Terrain seuls : ${summary.fieldOnly}`,
    'Confidentialité CDP Sénégal : zéro numéro de téléphone, zéro donnée financière.',
  ];
  const sections: OfficeReportSection[] = [
    { heading: 'Détail des écarts et rapprochements', table: { headers, rows: rows.slice(0, 500) } },
  ];
  if (format === 'pdf') {
    return {
      filename: `RGCS_Reconciliation_CRM_H2MC_${dateTag}.pdf`,
      mime: 'application/pdf',
      bytes: await buildPdfReportBytes(title, subtitle, meta, sections),
    };
  }
  return {
    filename: `RGCS_Reconciliation_CRM_H2MC_${dateTag}.docx`,
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    bytes: await buildDocxReportBytes(title, subtitle, meta, sections),
  };
}
