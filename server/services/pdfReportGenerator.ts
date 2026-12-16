import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import PDFDocument from 'pdfkit';
import type { Phase10ReportType } from './executiveAnalyticsService.ts';

const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

export interface PdfChartSeries {
  title: string;
  metricLabel: string;
  unit: string;
  provenanceNote: string;
  points: Array<{ timestamp: string; value: number }>;
}

export interface PdfBarChartItem {
  label: string;
  value: number;
  colorHex?: string;
}

export interface ReportPdfDocumentInput {
  reportId: string;
  reportCode: string;
  reportType: Phase10ReportType;
  title: string;
  ownerUid: string;
  generatedBy: string;
  generatedAt: string;
  dataSnapshotVersion: string;
  reportingPeriod: {
    from?: string;
    to?: string;
    label: string;
  };
  dataProvenance: 'SIMULATED' | 'MANUAL_ENTRY' | 'INGESTED_PAYLOAD' | 'MIXED' | 'NONE';
  containsSimulatedData: boolean;
  equipmentSummary?: {
    equipmentId: string;
    equipmentName: string;
    equipmentCategory: string;
    manufacturer: string;
    model: string;
    installationLocation: string;
    operationalStatus: string;
    specs: Array<{ label: string; value: string }>;
  } | null;
  executiveSummary: string;
  aiSummaryStatus: 'COMPLETED' | 'SKIPPED' | 'UNAVAILABLE' | 'FAILED';
  aiGeneratedSummary?: string;
  aiModelUsed?: string;
  aiErrorNotice?: string;
  sourceCounts: Record<string, number>;
  sourceRecordReferences: string[];
  telemetrySection: {
    notice: string;
    sampleCount: number;
    metricStats: Array<{
      metric: string;
      unit: string;
      sampleCount: number;
      min: number;
      average: number;
      max: number;
      latest: number;
      trendDirection: string;
      specLimit: string;
    }>;
    charts: PdfChartSeries[];
  };
  faultsSection: {
    notice: string;
    rows: Array<{
      faultId: string;
      equipmentName: string;
      category: string;
      severity: string;
      status: string;
      detectedAt: string;
      observation: string;
    }>;
  };
  diagnosticsSection: {
    notice: string;
    items: Array<{
      diagnosticId: string;
      faultEventId: string;
      summary: string;
      hypotheses: string[];
      limitations: string[];
      generatedAt: string;
    }>;
  };
  maintenanceSection: {
    notice: string;
    recommendations: Array<{
      recommendationId: string;
      priority: string;
      category: string;
      status: string;
      summary: string;
    }>;
    workOrders: Array<{
      orderCode: string;
      equipmentName: string;
      title: string;
      priority: string;
      approvalStatus: string;
      workStatus: string;
      assignedTo: string;
      dueDate: string;
      completionNotes: string;
    }>;
    history: Array<{
      historyId: string;
      workOrderId: string;
      equipmentName: string;
      completedBy: string;
      completedAt: string;
      status: string;
      summary: string;
      completionNotes: string;
    }>;
  };
  barChart?: {
    title: string;
    items: PdfBarChartItem[];
  } | null;
  limitations: string[];
  recommendedEscalations: string[];
}

export interface GeneratedPdfResult {
  fileStorageReference: string;
  absolutePath: string;
  fileSizeBytes: number;
  pdfSha256: string;
}

const STORAGE_ROOT = path.resolve(process.cwd(), '.fieldfix_storage', 'reports');

function getUserStorageDir(ownerUid: string): string {
  const uidTag = crypto.createHash('sha256').update(ownerUid).digest('hex').slice(0, 16);
  return path.resolve(STORAGE_ROOT, uidTag);
}

export function resolveAuthorizedPdfFilePath(
  ownerUid: string,
  reportId: string,
  fileStorageReference: string
): string | null {
  if (!SAFE_ID_REGEX.test(reportId)) return null;
  const uidTag = crypto.createHash('sha256').update(ownerUid).digest('hex').slice(0, 16);
  const expectedPrefix = `local-pdf://reports/${uidTag}/`;
  if (!fileStorageReference.startsWith(expectedPrefix)) return null;

  const fileName = fileStorageReference.slice(expectedPrefix.length);
  if (!/^[a-zA-Z0-9_-]{1,128}\.pdf$/.test(fileName)) return null;

  const userDir = getUserStorageDir(ownerUid);
  const candidate = path.resolve(userDir, fileName);
  if (!candidate.startsWith(userDir + path.sep)) return null;
  return candidate;
}

const REPORT_TYPE_LABELS: Record<Phase10ReportType, string> = {
  EQUIPMENT_HEALTH_REPORT: 'Equipment Health Intelligence Report',
  FAULT_INVESTIGATION_REPORT: 'Fault Investigation & Diagnostic Report',
  PREVENTIVE_MAINTENANCE_REPORT: 'Preventive Maintenance & Compliance Report',
  COMPLETED_WORK_ORDER_REPORT: 'Completed Work Order Verification Report',
  TELEMETRY_ANALYSIS_REPORT: 'Telemetry & Trend Analysis Report',
  PERIODIC_MAINTENANCE_SUMMARY: 'Periodic Maintenance Operations Summary',
  EXECUTIVE_OPERATIONAL_REPORT: 'Executive Operational Intelligence Report',
};

function sanitizePdfText(input: unknown, fallback = '—'): string {
  if (input === null || input === undefined) return fallback;
  const s = String(input)
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s || fallback;
}

function ensureSpace(doc: PDFKit.PDFDocument, neededHeight: number): void {
  const bottomLimit = doc.page.height - doc.page.margins.bottom - 26;
  if (doc.y + neededHeight > bottomLimit) {
    doc.addPage();
  }
}

function drawSectionHeading(doc: PDFKit.PDFDocument, title: string): void {
  ensureSpace(doc, 38);
  doc.moveDown(0.5);
  const y = doc.y;
  doc
    .rect(doc.page.margins.left, y, 4, 15)
    .fill('#0284C7');
  doc
    .fillColor('#0F172A')
    .font('Helvetica-Bold')
    .fontSize(12)
    .text(title, doc.page.margins.left + 10, y + 1, {
      width: doc.page.width - doc.page.margins.left - doc.page.margins.right - 10,
    });
  doc.moveDown(0.35);
}

function drawTable(
  doc: PDFKit.PDFDocument,
  headers: Array<{ label: string; width: number }>,
  rows: string[][],
  emptyText: string
): void {
  const startX = doc.page.margins.left;
  const totalWidth = headers.reduce((s, h) => s + h.width, 0);

  if (rows.length === 0) {
    ensureSpace(doc, 28);
    doc
      .font('Helvetica-Oblique')
      .fontSize(9)
      .fillColor('#64748B')
      .text(emptyText, startX, doc.y, { width: totalWidth });
    doc.moveDown(0.4);
    return;
  }

  const drawHeaderRow = () => {
    const headerY = doc.y;
    doc.rect(startX, headerY, totalWidth, 20).fill('#0F172A');
    let cx = startX + 4;
    doc.font('Helvetica-Bold').fontSize(8).fillColor('#F8FAFC');
    for (const h of headers) {
      doc.text(h.label, cx, headerY + 6, { width: h.width - 8, ellipsis: true, lineBreak: false });
      cx += h.width;
    }
    doc.y = headerY + 21;
  };

  ensureSpace(doc, 46);
  drawHeaderRow();

  for (let rIdx = 0; rIdx < rows.length; rIdx++) {
    const row = rows[rIdx];
    doc.font('Helvetica').fontSize(8);
    let maxCellHeight = 14;
    for (let cIdx = 0; cIdx < headers.length; cIdx++) {
      const cellText = sanitizePdfText(row[cIdx], '—');
      const h = doc.heightOfString(cellText, { width: headers[cIdx].width - 8 });
      if (h > maxCellHeight) maxCellHeight = h;
    }
    const rowHeight = Math.min(180, maxCellHeight + 8);

    const bottomLimit = doc.page.height - doc.page.margins.bottom - 26;
    if (doc.y + rowHeight > bottomLimit) {
      doc.addPage();
      drawHeaderRow();
    }

    const rowY = doc.y;
    if (rIdx % 2 === 1) {
      doc.rect(startX, rowY, totalWidth, rowHeight).fill('#F8FAFC');
    } else {
      doc.rect(startX, rowY, totalWidth, rowHeight).fill('#FFFFFF');
    }
    doc
      .moveTo(startX, rowY + rowHeight)
      .lineTo(startX + totalWidth, rowY + rowHeight)
      .strokeColor('#E2E8F0')
      .lineWidth(0.5)
      .stroke();

    let cx = startX + 4;
    doc.font('Helvetica').fontSize(8).fillColor('#1E293B');
    for (let cIdx = 0; cIdx < headers.length; cIdx++) {
      const cellText = sanitizePdfText(row[cIdx], '—');
      doc.text(cellText, cx, rowY + 4, {
        width: headers[cIdx].width - 8,
        height: rowHeight - 6,
      });
      cx += headers[cIdx].width;
    }
    doc.y = rowY + rowHeight;
  }
  doc.moveDown(0.5);
}

function drawVectorLineChart(doc: PDFKit.PDFDocument, chart: PdfChartSeries): void {
  if (chart.points.length < 2) return;
  const chartWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const chartHeight = 145;
  ensureSpace(doc, chartHeight + 48);

  const originX = doc.page.margins.left;
  const originY = doc.y;

  doc
    .font('Helvetica-Bold')
    .fontSize(9)
    .fillColor('#0F172A')
    .text(`${chart.title} (${chart.unit || 'units'})`, originX, originY);
  doc
    .font('Helvetica')
    .fontSize(7.5)
    .fillColor('#64748B')
    .text(chart.provenanceNote, originX, originY + 11);

  const boxX = originX + 38;
  const boxY = originY + 24;
  const boxW = chartWidth - 46;
  const boxH = 92;

  doc.rect(boxX, boxY, boxW, boxH).fillAndStroke('#F8FAFC', '#CBD5E1');

  const values = chart.points.map((p) => p.value);
  let minV = Math.min(...values);
  let maxV = Math.max(...values);
  if (minV === maxV) {
    minV -= 1;
    maxV += 1;
  }
  const range = maxV - minV;

  // Grid lines & Y-axis labels
  doc.font('Helvetica').fontSize(7).fillColor('#475569');
  for (let g = 0; g <= 2; g++) {
    const ratio = g / 2;
    const gy = boxY + boxH - ratio * boxH;
    const val = minV + ratio * range;
    doc
      .moveTo(boxX, gy)
      .lineTo(boxX + boxW, gy)
      .strokeColor('#E2E8F0')
      .lineWidth(0.5)
      .stroke();
    doc.text(val.toFixed(1), originX, gy - 4, { width: 34, align: 'right' });
  }

  // Plot line
  const coords = chart.points.map((pt, i) => {
    const x = boxX + 6 + (i / (chart.points.length - 1)) * (boxW - 12);
    const y = boxY + boxH - ((pt.value - minV) / range) * (boxH - 12) - 6;
    return { x, y };
  });

  doc.strokeColor('#0284C7').lineWidth(1.6);
  coords.forEach((pt, idx) => {
    if (idx === 0) doc.moveTo(pt.x, pt.y);
    else doc.lineTo(pt.x, pt.y);
  });
  doc.stroke();

  for (const pt of coords) {
    doc.circle(pt.x, pt.y, 2.3).fill('#0369A1');
  }

  const firstTime = chart.points[0]?.timestamp?.slice(0, 16).replace('T', ' ') || '';
  const lastTime =
    chart.points[chart.points.length - 1]?.timestamp?.slice(0, 16).replace('T', ' ') || '';
  doc
    .font('Helvetica')
    .fontSize(7)
    .fillColor('#64748B')
    .text(`Start: ${firstTime}`, boxX, boxY + boxH + 4, { width: boxW / 2, align: 'left' })
    .text(
      `End: ${lastTime} (${chart.points.length} samples)`,
      boxX + boxW / 2,
      boxY + boxH + 4,
      { width: boxW / 2, align: 'right' }
    );

  doc.y = boxY + boxH + 22;
}

function drawVectorBarChart(
  doc: PDFKit.PDFDocument,
  title: string,
  items: PdfBarChartItem[]
): void {
  if (items.length === 0) return;
  const maxVal = Math.max(1, ...items.map((i) => i.value));
  const chartWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const rowH = 18;
  ensureSpace(doc, 32 + items.length * rowH);

  const originX = doc.page.margins.left;
  doc.font('Helvetica-Bold').fontSize(9).fillColor('#0F172A').text(title, originX, doc.y);
  doc.moveDown(0.3);

  const labelW = 140;
  const barMaxW = chartWidth - labelW - 50;

  for (const item of items) {
    const y = doc.y;
    doc.font('Helvetica').fontSize(8).fillColor('#334155').text(item.label, originX, y + 3, {
      width: labelW - 8,
      ellipsis: true,
    });
    const barW = Math.max(2, (item.value / maxVal) * barMaxW);
    doc.rect(originX + labelW, y + 3, barMaxW, 10).fill('#E2E8F0');
    doc.rect(originX + labelW, y + 3, barW, 10).fill(item.colorHex || '#0284C7');
    doc
      .font('Helvetica-Bold')
      .fontSize(8)
      .fillColor('#0F172A')
      .text(String(item.value), originX + labelW + barMaxW + 8, y + 3, { width: 38 });
    doc.y = y + rowH;
  }
  doc.moveDown(0.4);
}

export async function generateAndStoreReportPdf(
  input: ReportPdfDocumentInput,
  options?: { simulateFailure?: boolean }
): Promise<GeneratedPdfResult> {
  if (options?.simulateFailure) {
    const err = new Error('Simulated PDF rendering engine failure.') as Error & {
      status: number;
      code: string;
    };
    err.status = 500;
    err.code = 'PDF_GENERATION_FAILED';
    throw err;
  }

  if (!SAFE_ID_REGEX.test(input.reportId)) {
    const err = new Error('Invalid reportId for PDF file storage.') as Error & {
      status: number;
      code: string;
    };
    err.status = 400;
    err.code = 'INVALID_REPORT_ID';
    throw err;
  }

  const userDir = getUserStorageDir(input.ownerUid);
  await fs.promises.mkdir(userDir, { recursive: true });
  const fileName = `${input.reportId}.pdf`;
  const targetPath = path.resolve(userDir, fileName);
  if (!targetPath.startsWith(userDir + path.sep)) {
    throw new Error('Invalid PDF destination path.');
  }

  const pdfBuffer = await new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    const doc = new PDFDocument({
      size: 'LETTER',
      margins: { top: 52, bottom: 52, left: 44, right: 44 },
      bufferPages: true,
      info: {
        Title: input.title,
        Author: 'FieldFix AI Automated Reporting Engine',
        Subject: REPORT_TYPE_LABELS[input.reportType],
        Creator: 'FieldFix AI',
      },
    });

    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', (err) => reject(err));

    const contentWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
    const leftX = doc.page.margins.left;

    // -------------------------------------------------------------------------
    // Header Banner
    // -------------------------------------------------------------------------
    doc.rect(leftX, 38, contentWidth, 68).fill('#0B1626');
    doc.rect(leftX, 38, contentWidth, 4).fill('#42C7F5');
    doc
      .fillColor('#42C7F5')
      .font('Helvetica-Bold')
      .fontSize(8.5)
      .text(
        `FIELDFIX AI · ${REPORT_TYPE_LABELS[input.reportType].toUpperCase()} · ${input.reportCode}`,
        leftX + 14,
        48,
        { width: contentWidth - 28 }
      );
    doc
      .fillColor('#F8FAFC')
      .font('Helvetica-Bold')
      .fontSize(16)
      .text(sanitizePdfText(input.title), leftX + 14, 63, {
        width: contentWidth - 28,
        ellipsis: true,
      });
    doc
      .fillColor('#94A3B8')
      .font('Helvetica')
      .fontSize(8)
      .text(
        `Generated: ${input.generatedAt}   |   Snapshot Version: ${input.dataSnapshotVersion.slice(0, 16)}   |   Generated By: ${sanitizePdfText(input.generatedBy)}`,
        leftX + 14,
        88,
        { width: contentWidth - 28 }
      );

    doc.y = 116;

    // Provenance / Simulation Banner
    if (input.containsSimulatedData) {
      doc.rect(leftX, doc.y, contentWidth, 24).fillAndStroke('#FEF3C7', '#F59E0B');
      doc
        .font('Helvetica-Bold')
        .fontSize(8)
        .fillColor('#92400E')
        .text(
          'PROVENANCE NOTICE: This report includes SIMULATED demonstration data alongside persisted records.',
          leftX + 10,
          doc.y + 8,
          { width: contentWidth - 20 }
        );
      doc.y += 30;
    }

    // Metadata Table
    drawTable(
      doc,
      [
        { label: 'Field', width: 150 },
        { label: 'Recorded Value', width: contentWidth - 150 },
      ],
      [
        ['Report ID', input.reportId],
        ['Report Type', `${input.reportType} (${REPORT_TYPE_LABELS[input.reportType]})`],
        ['Reporting Period', input.reportingPeriod.label],
        ['Data Provenance', input.dataProvenance],
        [
          'Source Scope Counts',
          Object.entries(input.sourceCounts)
            .map(([k, v]) => `${k}: ${v}`)
            .join(' | '),
        ],
        [
          'Data Snapshot Hash',
          input.dataSnapshotVersion,
        ],
      ],
      'No report metadata.'
    );

    // -------------------------------------------------------------------------
    // 1. Executive Summary + AI Summary (Explicitly Labeled)
    // -------------------------------------------------------------------------
    drawSectionHeading(doc, '1. Executive Operational Summary');
    doc
      .font('Helvetica')
      .fontSize(9.5)
      .fillColor('#1E293B')
      .text(sanitizePdfText(input.executiveSummary), leftX, doc.y, {
        width: contentWidth,
      });
    doc.moveDown(0.5);

    ensureSpace(doc, 64);
    const aiText =
      input.aiSummaryStatus === 'COMPLETED' && input.aiGeneratedSummary
        ? input.aiGeneratedSummary
        : `AI-Generated Summary Status: ${input.aiSummaryStatus}. ${input.aiErrorNotice || 'Deterministic source records are presented below without AI paraphrase.'}`;
    const aiTextHeight = doc
      .font('Helvetica')
      .fontSize(8.5)
      .heightOfString(aiText, { width: contentWidth - 20 });
    const boxHeight = Math.min(220, aiTextHeight + 30);
    ensureSpace(doc, boxHeight + 8);
    const boxY = doc.y;
    doc.rect(leftX, boxY, contentWidth, boxHeight).fillAndStroke('#F0F9FF', '#38BDF8');
    doc
      .font('Helvetica-Bold')
      .fontSize(8)
      .fillColor('#0369A1')
      .text(
        `AI-GENERATED INTERPRETATION SUMMARY (${input.aiSummaryStatus}${input.aiModelUsed ? ` · ${input.aiModelUsed}` : ''}) — NON-CERTIFICATION SYNTHESIS`,
        leftX + 10,
        boxY + 7,
        { width: contentWidth - 20 }
      );
    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor('#0F172A')
      .text(aiText, leftX + 10, boxY + 20, { width: contentWidth - 20, height: boxHeight - 24 });
    doc.y = boxY + boxHeight + 8;

    // -------------------------------------------------------------------------
    // 2. Equipment Context (if applicable)
    // -------------------------------------------------------------------------
    if (input.equipmentSummary) {
      drawSectionHeading(doc, '2. Target Equipment Nameplate & Operating Specifications');
      const eq = input.equipmentSummary;
      const specRows: string[][] = [
        ['Equipment Name / ID', `${eq.equipmentName} (${eq.equipmentId})`],
        ['Category / OEM / Model', `${eq.equipmentCategory} · ${eq.manufacturer} · ${eq.model}`],
        ['Location / Operational Status', `${eq.installationLocation} · Status: ${eq.operationalStatus.toUpperCase()}`],
        ...eq.specs.map((s) => [s.label, s.value]),
      ];
      drawTable(
        doc,
        [
          { label: 'Attribute', width: 175 },
          { label: 'Recorded Specification / Status', width: contentWidth - 175 },
        ],
        specRows,
        'No equipment metadata available.'
      );
    }

    // -------------------------------------------------------------------------
    // 3. Telemetry Analysis & Charts
    // -------------------------------------------------------------------------
    drawSectionHeading(doc, '3. Telemetry Summary & Quantitative Analysis');
    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor('#475569')
      .text(input.telemetrySection.notice, leftX, doc.y, { width: contentWidth });
    doc.moveDown(0.35);

    if (input.telemetrySection.metricStats.length > 0) {
      drawTable(
        doc,
        [
          { label: 'Metric', width: 92 },
          { label: 'N', width: 32 },
          { label: 'Min', width: 52 },
          { label: 'Avg', width: 52 },
          { label: 'Max', width: 52 },
          { label: 'Latest', width: 54 },
          { label: 'Trend', width: 64 },
          { label: 'Configured Spec', width: contentWidth - 398 },
        ],
        input.telemetrySection.metricStats.map((m) => [
          `${m.metric} (${m.unit})`,
          String(m.sampleCount),
          m.min.toFixed(2),
          m.average.toFixed(2),
          m.max.toFixed(2),
          m.latest.toFixed(2),
          m.trendDirection,
          m.specLimit,
        ]),
        'No telemetry metric statistics computed.'
      );
    }

    for (const chart of input.telemetrySection.charts) {
      if (chart.points.length >= 2) {
        drawVectorLineChart(doc, chart);
      }
    }

    if (input.barChart && input.barChart.items.length > 0) {
      drawVectorBarChart(doc, input.barChart.title, input.barChart.items);
    }

    // -------------------------------------------------------------------------
    // 4. Fault Events & Investigations
    // -------------------------------------------------------------------------
    drawSectionHeading(doc, '4. Fault Events & Detection Evidence');
    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor('#475569')
      .text(input.faultsSection.notice, leftX, doc.y, { width: contentWidth });
    doc.moveDown(0.35);

    drawTable(
      doc,
      [
        { label: 'Fault ID / Asset', width: 112 },
        { label: 'Category', width: 88 },
        { label: 'Severity / State', width: 82 },
        { label: 'Detected At', width: 78 },
        { label: 'Observed Evidence', width: contentWidth - 360 },
      ],
      input.faultsSection.rows.map((r) => [
        `${r.faultId.slice(0, 18)} (${r.equipmentName.slice(0, 22)})`,
        r.category,
        `${r.severity} / ${r.status}`,
        r.detectedAt.slice(0, 16).replace('T', ' '),
        r.observation,
      ]),
      'No fault events recorded for this equipment or reporting period.'
    );

    // -------------------------------------------------------------------------
    // 5. Diagnostic Reports
    // -------------------------------------------------------------------------
    drawSectionHeading(doc, '5. Diagnostic Hypotheses & Limitations');
    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor('#475569')
      .text(input.diagnosticsSection.notice, leftX, doc.y, { width: contentWidth });
    doc.moveDown(0.35);

    drawTable(
      doc,
      [
        { label: 'Diagnostic ID', width: 112 },
        { label: 'Generated', width: 78 },
        { label: 'Summary & Hypotheses (Non-Absolute)', width: 195 },
        { label: 'Known Limitations', width: contentWidth - 385 },
      ],
      input.diagnosticsSection.items.map((d) => [
        d.diagnosticId.slice(0, 20),
        d.generatedAt.slice(0, 16).replace('T', ' '),
        `${d.summary}${d.hypotheses.length ? ` | Hypotheses: ${d.hypotheses.slice(0, 2).join('; ')}` : ''}`,
        d.limitations.slice(0, 2).join('; ') || 'None noted',
      ]),
      'No persisted diagnostic reports matched this scope.'
    );

    // -------------------------------------------------------------------------
    // 6. Maintenance Recommendations, Work Orders & History
    // -------------------------------------------------------------------------
    drawSectionHeading(doc, '6. Maintenance Lifecycle, Work Orders & Completion Records');
    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor('#475569')
      .text(input.maintenanceSection.notice, leftX, doc.y, { width: contentWidth });
    doc.moveDown(0.35);

    if (input.maintenanceSection.recommendations.length > 0) {
      drawTable(
        doc,
        [
          { label: 'Recommendation', width: 108 },
          { label: 'Priority', width: 58 },
          { label: 'Category', width: 82 },
          { label: 'Status', width: 86 },
          { label: 'Recommended Action', width: contentWidth - 334 },
        ],
        input.maintenanceSection.recommendations.map((rec) => [
          rec.recommendationId.slice(0, 18),
          rec.priority,
          rec.category,
          rec.status,
          rec.summary,
        ]),
        'No maintenance recommendations recorded.'
      );
    }

    drawTable(
      doc,
      [
        { label: 'Work Order', width: 68 },
        { label: 'Equipment', width: 92 },
        { label: 'Title', width: 112 },
        { label: 'Approval / Work State', width: 92 },
        { label: 'Assigned / Due', width: 70 },
        { label: 'Completion Notes', width: contentWidth - 434 },
      ],
      input.maintenanceSection.workOrders.map((wo) => [
        `${wo.orderCode} (${wo.priority})`,
        wo.equipmentName,
        wo.title,
        `${wo.approvalStatus} / ${wo.workStatus}`,
        `${wo.assignedTo || 'Unassigned'} | ${wo.dueDate || 'No due date'}`,
        wo.completionNotes || 'No completion notes (not completed)',
      ]),
      'No maintenance work orders recorded for this scope/period.'
    );

    drawTable(
      doc,
      [
        { label: 'History ID', width: 94 },
        { label: 'Work Order', width: 78 },
        { label: 'Completed By', width: 82 },
        { label: 'Completed At', width: 76 },
        { label: 'Work Summary & Notes', width: contentWidth - 330 },
      ],
      input.maintenanceSection.history.map((h) => [
        h.historyId.slice(0, 16),
        h.workOrderId.slice(0, 16),
        h.completedBy,
        h.completedAt.slice(0, 16).replace('T', ' '),
        `${h.summary}${h.completionNotes ? ` — Notes: ${h.completionNotes}` : ''}`,
      ]),
      'No completed maintenance history records exist for this scope/period.'
    );

    // -------------------------------------------------------------------------
    // 7. Source References, Limitations & Safe Escalations
    // -------------------------------------------------------------------------
    drawSectionHeading(doc, '7. Data Limitations, Traceability & Safe Escalation Guidance');
    if (input.limitations.length > 0) {
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#92400E').text('Identified Data Limitations:');
      doc.font('Helvetica').fontSize(8.5).fillColor('#334155');
      for (const lim of input.limitations) {
        ensureSpace(doc, 16);
        doc.text(`• ${sanitizePdfText(lim)}`, leftX + 8, doc.y, { width: contentWidth - 10 });
      }
      doc.moveDown(0.4);
    }

    if (input.recommendedEscalations.length > 0) {
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#0F172A').text('Safe Recommended Next Actions / Escalations:');
      doc.font('Helvetica').fontSize(8.5).fillColor('#334155');
      for (const esc of input.recommendedEscalations) {
        ensureSpace(doc, 16);
        doc.text(`• ${sanitizePdfText(esc)}`, leftX + 8, doc.y, { width: contentWidth - 10 });
      }
      doc.moveDown(0.4);
    }

    ensureSpace(doc, 38);
    doc
      .font('Helvetica-Bold')
      .fontSize(8)
      .fillColor('#0F172A')
      .text(
        `Source Record References (${input.sourceRecordReferences.length}):`,
        leftX,
        doc.y,
        { width: contentWidth }
      );
    doc
      .font('Helvetica')
      .fontSize(7.5)
      .fillColor('#64748B')
      .text(
        input.sourceRecordReferences.length > 0
          ? input.sourceRecordReferences.join(', ')
          : 'None — empty record scope.',
        leftX,
        doc.y,
        { width: contentWidth }
      );

    doc.moveDown(0.4);
    ensureSpace(doc, 26);
    doc
      .font('Helvetica-Oblique')
      .fontSize(7.5)
      .fillColor('#475569')
      .text(
        'Evidence Integrity Disclosure: Generated strictly from persisted FieldFix AI Firestore records. No unrecorded field measurements, third-party certifications, OEM warranty approvals, or human compliance signatures are implied.',
        leftX,
        doc.y,
        { width: contentWidth }
      );

    // -------------------------------------------------------------------------
    // Global Page Headers & Footers (Page X of Y)
    // -------------------------------------------------------------------------
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      const pageNum = i - range.start + 1;
      const totalPages = range.count;

      if (pageNum > 1) {
        doc
          .font('Helvetica')
          .fontSize(7.5)
          .fillColor('#64748B')
          .text(
            `FieldFix AI · ${input.reportCode} · ${REPORT_TYPE_LABELS[input.reportType]}`,
            doc.page.margins.left,
            24,
            { width: contentWidth, align: 'left' }
          );
      }

      const footerY = doc.page.height - doc.page.margins.bottom + 10;
      doc
        .moveTo(doc.page.margins.left, footerY - 4)
        .lineTo(doc.page.width - doc.page.margins.right, footerY - 4)
        .strokeColor('#CBD5E1')
        .lineWidth(0.5)
        .stroke();
      doc
        .font('Helvetica')
        .fontSize(7.5)
        .fillColor('#475569')
        .text(
          `ReportID: ${input.reportId} · Snapshot: ${input.dataSnapshotVersion.slice(0, 12)} · Generated: ${input.generatedAt}`,
          doc.page.margins.left,
          footerY,
          { width: contentWidth - 80, align: 'left' }
        )
        .text(`Page ${pageNum} of ${totalPages}`, doc.page.width - doc.page.margins.right - 75, footerY, {
          width: 75,
          align: 'right',
        });
    }

    doc.end();
  });

  await fs.promises.writeFile(targetPath, pdfBuffer);
  const uidTag = crypto.createHash('sha256').update(input.ownerUid).digest('hex').slice(0, 16);
  const pdfSha256 = crypto.createHash('sha256').update(pdfBuffer).digest('hex');

  return {
    fileStorageReference: `local-pdf://reports/${uidTag}/${fileName}`,
    absolutePath: targetPath,
    fileSizeBytes: pdfBuffer.length,
    pdfSha256,
  };
}
