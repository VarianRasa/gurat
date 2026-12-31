import type { MeasurementConfig } from '../core/types';

export type PdfPaperSize = 'A4' | 'A3';
export type PdfOrientation = 'landscape' | 'portrait';
export type PdfScaleMode = 'exact-scale' | 'fit-to-page';

export interface PdfVectorSegment {
  /** Coordinates in physical meters */
  x1Meters: number;
  y1Meters: number;
  x2Meters: number;
  y2Meters: number;
  strokeHex?: string;
  lineWidthPt?: number;
}

export interface PdfDimensionLabel {
  x1Meters: number;
  y1Meters: number;
  x2Meters: number;
  y2Meters: number;
  text: string;
}

export interface PdfPresentationViewport {
  title: string;
  kind: 'orthographic-plan' | 'perspective-3d';
  versionLabel?: string;
  scaleDenominator?: number;
  segments?: PdfVectorSegment[];
  dimensions?: PdfDimensionLabel[];
  notes?: string;
}

export interface PdfExportOptions {
  title: string;
  paperSize: PdfPaperSize;
  orientation: PdfOrientation;
  scaleMode: PdfScaleMode;
  /** E.g. 50 for 1:50 (4 m = 80 mm on paper). Only applied to calibrated orthographic views. */
  scaleDenominator: number;
  measurement?: MeasurementConfig;
  viewports: PdfPresentationViewport[];
  legendLines?: string[];
}

export interface PdfExportResult {
  pdfText: string;
  bytes: Uint8Array;
  pageWidthMm: number;
  pageHeightMm: number;
  /** Exact rendered paper length in mm for a 1-meter real line on scaled ortho views */
  mmPerMeterOnPaper: number;
  warnings: string[];
}

const MM_TO_PT = 72 / 25.4;

const PAPER_DIMS_MM: Record<PdfPaperSize, [number, number]> = {
  A4: [210, 297],
  A3: [297, 420],
};

function escapePdfString(raw: string): string {
  return raw
    .replace(/[^\x20-\x7e]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function hexToPdfRgb(hex = '#1e293b'): string {
  const clean = /^#?([0-9a-fA-F]{6})$/.exec(hex)?.[1] ?? '1e293b';
  const r = (parseInt(clean.slice(0, 2), 16) / 255).toFixed(3);
  const g = (parseInt(clean.slice(2, 4), 16) / 255).toFixed(3);
  const b = (parseInt(clean.slice(4, 6), 16) / 255).toFixed(3);
  return `${r} ${g} ${b}`;
}

/**
 * R2.5 & R2.6 & R4.3: Pure zero-dependency PDF 1.4 vector sheet generator.
 * Guarantees exact physical drawing scale on calibrated orthographic views:
 * e.g. at 1:50, a 4.00 m line is drawn at 80.00 mm = 226.7717 PDF points!
 */
export function generateScaledVectorPdf(options: PdfExportOptions): PdfExportResult {
  const [shortMm, longMm] = PAPER_DIMS_MM[options.paperSize];
  const pageWidthMm = options.orientation === 'landscape' ? longMm : shortMm;
  const pageHeightMm = options.orientation === 'landscape' ? shortMm : longMm;
  const pageWidthPt = pageWidthMm * MM_TO_PT;
  const pageHeightPt = pageHeightMm * MM_TO_PT;

  const warnings: string[] = [];
  const isCalibrated = Boolean(options.measurement?.calibrated);
  const denom = Math.max(1, options.scaleDenominator || 50);
  const mmPerMeterOnPaper = 1000 / denom; // e.g., 1:50 => 20 mm/m => 4 m = 80 mm!

  if (options.scaleMode === 'exact-scale' && !isCalibrated) {
    warnings.push(
      'Project is not physically calibrated. Scale bar and 1:N scale ratios are omitted until calibrated.',
    );
  }

  const marginMm = 15;
  const titleBlockHeightMm = 22;
  const drawAreaLeftMm = marginMm;
  const drawAreaBottomMm = marginMm + titleBlockHeightMm + 4;
  const drawAreaWidthMm = pageWidthMm - marginMm * 2;
  const drawAreaHeightMm = pageHeightMm - drawAreaBottomMm - marginMm;

  const cmds: string[] = [];
  // White background & crisp page frame
  cmds.push('1 1 1 rg');
  cmds.push(`0 0 ${pageWidthPt.toFixed(4)} ${pageHeightPt.toFixed(4)} re f`);
  cmds.push('0.12 0.15 0.22 RG 0.8 w');
  cmds.push(
    `${(marginMm * MM_TO_PT).toFixed(4)} ${(marginMm * MM_TO_PT).toFixed(4)} ${(
      (pageWidthMm - marginMm * 2) *
      MM_TO_PT
    ).toFixed(4)} ${((pageHeightMm - marginMm * 2) * MM_TO_PT).toFixed(4)} re S`,
  );

  // Title block bar at bottom
  const tbY = marginMm * MM_TO_PT;
  const tbH = titleBlockHeightMm * MM_TO_PT;
  cmds.push(
    `${(marginMm * MM_TO_PT).toFixed(4)} ${(tbY + tbH).toFixed(4)} m ${(
      (pageWidthMm - marginMm) *
      MM_TO_PT
    ).toFixed(4)} ${(tbY + tbH).toFixed(4)} l S`,
  );

  const scaleBadge =
    isCalibrated && options.scaleMode === 'exact-scale'
      ? `Scale 1:${denom} (100% True Print)`
      : 'Fit to Page / Not to Scale';
  cmds.push('0.08 0.10 0.14 rg');
  cmds.push(`BT /F1 12 Tf ${(marginMm * MM_TO_PT + 10).toFixed(2)} ${(tbY + tbH - 18).toFixed(2)} Td (${escapePdfString(options.title)}) Tj ET`);
  cmds.push(`BT /F1 9 Tf ${(marginMm * MM_TO_PT + 10).toFixed(2)} ${(tbY + 12).toFixed(2)} Td (${escapePdfString(`${options.paperSize} ${options.orientation} | ${scaleBadge}`)}) Tj ET`);

  // Draw calibrated scale bar (1 m / 2 m) inside title block when calibrated + exact-scale
  if (isCalibrated && options.scaleMode === 'exact-scale') {
    const barMeters = denom >= 100 ? 5 : 2;
    const barWidthMm = barMeters * mmPerMeterOnPaper;
    const barWidthPt = barWidthMm * MM_TO_PT;
    const barX = (pageWidthMm - marginMm) * MM_TO_PT - barWidthPt - 12;
    const barY = tbY + 14;
    cmds.push('0.08 0.10 0.14 RG 1 w');
    cmds.push(`${barX.toFixed(4)} ${barY.toFixed(4)} ${barWidthPt.toFixed(4)} 6 re S`);
    cmds.push(`${barX.toFixed(4)} ${barY.toFixed(4)} ${(barWidthPt * 0.5).toFixed(4)} 6 re f`);
    cmds.push(
      `BT /F1 8 Tf ${barX.toFixed(2)} ${(barY + 10).toFixed(2)} Td (0) Tj ET`,
    );
    cmds.push(
      `BT /F1 8 Tf ${(barX + barWidthPt - 14).toFixed(2)} ${(barY + 10).toFixed(2)} Td (${barMeters} m) Tj ET`,
    );
  }

  // Layout viewports side by side cleanly
  const count = Math.max(1, options.viewports.length);
  const gapMm = 6;
  const vpWidthMm = (drawAreaWidthMm - gapMm * (count - 1)) / count;

  options.viewports.forEach((vp, idx) => {
    const vpXMm = drawAreaLeftMm + idx * (vpWidthMm + gapMm);
    const vpYMm = drawAreaBottomMm;
    const vpHMm = drawAreaHeightMm;

    // Viewport frame + title header
    cmds.push('0.80 0.84 0.88 RG 0.5 w');
    cmds.push(
      `${(vpXMm * MM_TO_PT).toFixed(4)} ${(vpYMm * MM_TO_PT).toFixed(4)} ${(
        vpWidthMm * MM_TO_PT
      ).toFixed(4)} ${(vpHMm * MM_TO_PT).toFixed(4)} re S`,
    );

    const vpScaleText =
      vp.kind === 'orthographic-plan' && isCalibrated && options.scaleMode === 'exact-scale'
        ? `Scale 1:${vp.scaleDenominator ?? denom}`
        : 'Not to Scale';
    const headerStr = `${vp.title}${vp.versionLabel ? ` [${vp.versionLabel}]` : ''} - ${vpScaleText}`;
    cmds.push('0.12 0.15 0.22 rg');
    cmds.push(
      `BT /F1 9 Tf ${(vpXMm * MM_TO_PT + 8).toFixed(2)} ${(
        (vpYMm + vpHMm) * MM_TO_PT -
        14
      ).toFixed(2)} Td (${escapePdfString(headerStr)}) Tj ET`,
    );

    if (vp.notes) {
      cmds.push(
        `BT /F1 8 Tf ${(vpXMm * MM_TO_PT + 8).toFixed(2)} ${(vpYMm * MM_TO_PT + 8).toFixed(2)} Td (${escapePdfString(vp.notes)}) Tj ET`,
      );
    }

    const segs = vp.segments ?? [];
    if (segs.length === 0) return;

    // Compute bounds in meters
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const s of segs) {
      minX = Math.min(minX, s.x1Meters, s.x2Meters);
      maxX = Math.max(maxX, s.x1Meters, s.x2Meters);
      minY = Math.min(minY, s.y1Meters, s.y2Meters);
      maxY = Math.max(maxY, s.y1Meters, s.y2Meters);
    }
    const spanX = Math.max(1e-4, maxX - minX);
    const spanY = Math.max(1e-4, maxY - minY);
    const innerPadMm = 12;
    const availW = Math.max(10, vpWidthMm - innerPadMm * 2);
    const availH = Math.max(10, vpHMm - innerPadMm * 2 - 8);

    const vpDenom = vp.scaleDenominator ?? denom;
    let localMmPerMeter =
      vp.kind === 'orthographic-plan' && isCalibrated && options.scaleMode === 'exact-scale'
        ? 1000 / vpDenom
        : Math.min(availW / spanX, availH / spanY);

    if (
      vp.kind === 'orthographic-plan' &&
      options.scaleMode === 'exact-scale' &&
      (spanX * localMmPerMeter > availW || spanY * localMmPerMeter > availH)
    ) {
      warnings.push(
        `Viewport "${vp.title}" exceeds ${options.paperSize} printable area at 1:${vpDenom} and may be clipped.`,
      );
    }

    const originXMm = vpXMm + vpWidthMm * 0.5 - ((minX + maxX) * 0.5) * localMmPerMeter;
    const originYMm = vpYMm + vpHMm * 0.5 - ((minY + maxY) * 0.5) * localMmPerMeter;

    const toPtX = (xm: number) => (originXMm + xm * localMmPerMeter) * MM_TO_PT;
    const toPtY = (ym: number) => (originYMm + ym * localMmPerMeter) * MM_TO_PT;

    for (const s of segs) {
      cmds.push(`${hexToPdfRgb(s.strokeHex)} RG ${(s.lineWidthPt ?? 0.9).toFixed(2)} w`);
      cmds.push(
        `${toPtX(s.x1Meters).toFixed(4)} ${toPtY(s.y1Meters).toFixed(4)} m ${toPtX(
          s.x2Meters,
        ).toFixed(4)} ${toPtY(s.y2Meters).toFixed(4)} l S`,
      );
    }

    for (const dim of vp.dimensions ?? []) {
      const x1 = toPtX(dim.x1Meters);
      const y1 = toPtY(dim.y1Meters);
      const x2 = toPtX(dim.x2Meters);
      const y2 = toPtY(dim.y2Meters);
      cmds.push('0.14 0.38 0.85 RG 0.6 w');
      cmds.push(`${x1.toFixed(4)} ${y1.toFixed(4)} m ${x2.toFixed(4)} ${y2.toFixed(4)} l S`);
      const mx = (x1 + x2) * 0.5;
      const my = (y1 + y2) * 0.5 + 4;
      cmds.push('0.14 0.38 0.85 rg');
      cmds.push(`BT /F1 8 Tf ${mx.toFixed(2)} ${my.toFixed(2)} Td (${escapePdfString(dim.text)}) Tj ET`);
    }
  });

  if (options.legendLines && options.legendLines.length > 0) {
    cmds.push('0.25 0.30 0.38 rg');
    options.legendLines.slice(0, 3).forEach((line, i) => {
      cmds.push(
        `BT /F1 7.5 Tf ${(pageWidthPt * 0.45).toFixed(2)} ${(tbY + tbH - 12 - i * 9).toFixed(2)} Td (${escapePdfString(line)}) Tj ET`,
      );
    });
  }

  const streamContent = `${cmds.join('\n')}\n`;
  const pdfText = assemblePdf14Document(pageWidthPt, pageHeightPt, streamContent);
  const bytes = new TextEncoder().encode(pdfText);

  return {
    pdfText,
    bytes,
    pageWidthMm,
    pageHeightMm,
    mmPerMeterOnPaper,
    warnings,
  };
}

function assemblePdf14Document(
  pageWidthPt: number,
  pageHeightPt: number,
  streamContent: string,
): string {
  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidthPt.toFixed(4)} ${pageHeightPt.toFixed(4)}] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`,
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    `5 0 obj\n<< /Length ${streamContent.length} >>\nstream\n${streamContent}endstream\nendobj\n`,
  ];

  let out = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(out.length);
    out += obj;
  }
  const xrefPos = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return out;
}
