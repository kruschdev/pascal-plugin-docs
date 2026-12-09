/**
 * Sheet G0.02 — Conversion & Modeling Decisions Report Appendix
 * (`src/docs/sheets/conversion-report-sheet.ts`).
 *
 * Pure framework-free TypeScript (`INV-PLAMO-06` / `./docs` purity gate):
 * renders `ConversionReport` into a standard NCS/AIA `SheetDocument` sequenced
 * immediately after `G0.01` Cover Sheet.
 */

import type { ConversionReport } from '../conversion-report'
import {
  buildSheetFrameAndTitleBlock,
  collectLayersUsed,
  drawArchitecturalTable,
  truncateText,
} from '../titleblock'
import {
  type CadLayerId,
  DEFAULT_DOCUMENT_CONFIG,
  type DocumentSetConfig,
  type SheetDocument,
  type SheetPrimitive,
  type UnitSystem,
} from '../types'
import { formatDimension } from '../units'

export interface BuildConversionReportSheetParams {
  readonly report: ConversionReport
  readonly config?: DocumentSetConfig | undefined
  readonly sheetIndexPos?: number | undefined
  readonly sheetCount?: number | undefined
}

type ColumnRatioSpec = {
  readonly label: string
  readonly ratio: number
  readonly align?: 'left' | 'center' | 'right'
}

type PlannedTableSpec = {
  readonly title: string
  readonly columns: ReadonlyArray<{
    readonly label: string
    readonly widthMm: number
    readonly align?: 'left' | 'center' | 'right'
  }>
  readonly rows: readonly (readonly string[])[]
  readonly weight: number
  readonly layer?: CadLayerId
}

function buildProportionalColumns(
  totalWidthMm: number,
  specs: readonly ColumnRatioSpec[],
): ReadonlyArray<{
  readonly label: string
  readonly widthMm: number
  readonly align?: 'left' | 'center' | 'right'
}> {
  if (specs.length === 0) return []
  const safeTotalW = Number.isFinite(totalWidthMm) ? Math.max(0, totalWidthMm) : 0
  const safeRatios = specs.map((s) => (Number.isFinite(s.ratio) && s.ratio > 0 ? s.ratio : 0))
  const ratioSum = safeRatios.reduce((acc, r) => acc + r, 0) || 1
  const minColW = Math.min(4, safeTotalW / specs.length)
  let consumed = 0
  return specs.map((spec, idx) => {
    const ratio = safeRatios[idx]!
    const isLast = idx === specs.length - 1
    const remainingMin = (specs.length - 1 - idx) * minColW
    const maxAllowed = Math.max(0, safeTotalW - consumed - remainingMin)
    const widthMm = isLast
      ? Math.max(0, safeTotalW - consumed)
      : Math.min(maxAllowed, Math.max(minColW, (safeTotalW * ratio) / ratioSum))
    consumed += widthMm
    return {
      label: spec.label,
      widthMm,
      ...(spec.align !== undefined ? { align: spec.align } : {}),
    }
  })
}

function formatSignedElevation(meters: number, unitSystem: UnitSystem): string {
  if (!Number.isFinite(meters)) return '0'
  if (meters < 0) {
    return `-${formatDimension(Math.abs(meters), unitSystem, { metricSuffix: true })}`
  }
  return formatDimension(meters, unitSystem, { metricSuffix: true })
}

function shortHash(hash: string | null): string {
  if (!hash) return 'N/A'
  const cps = Array.from(hash)
  return cps.length > 14 ? `${cps.slice(0, 12).join('')}..` : hash
}

function drawColumnStack(params: {
  readonly primitives: SheetPrimitive[]
  readonly x: number
  readonly startY: number
  readonly endY: number
  readonly gapMm: number
  readonly rowHeightMm: number
  readonly fontSizeMm: number
  readonly tables: readonly PlannedTableSpec[]
}): void {
  const { primitives, x, startY, endY, gapMm, rowHeightMm, fontSizeMm, tables } = params
  if (tables.length === 0) return

  // Minimum height of a 1-row architectural table (`titleH + headerH + 1 * rowHeightMm` = 3.35 * rowHeightMm)
  const minTableH = rowHeightMm * 3.35
  let curY = startY

  for (let i = 0; i < tables.length; i++) {
    const spec = tables[i]!
    const remainingTables = tables.length - 1 - i
    const reservedBelow = remainingTables * (minTableH + gapMm)
    const availableForThisAndRest = Math.max(minTableH, endY - curY)
    const hardMaxH = Math.max(minTableH, availableForThisAndRest - reservedBelow)

    let remainingWeight = 0
    for (let j = i; j < tables.length; j++) {
      remainingWeight += tables[j]!.weight
    }
    const freePool = Math.max(
      0,
      endY - curY - remainingTables * gapMm,
    )
    const targetH =
      remainingTables === 0
        ? hardMaxH
        : Math.max(minTableH, (freePool * spec.weight) / Math.max(0.01, remainingWeight))
    const maxHeightMm = Math.min(hardMaxH, targetH)

    if (curY + minTableH > endY + 1e-4) break

    const drawnH = drawArchitecturalTable({
      primitives,
      x,
      y: curY,
      title: spec.title,
      columns: spec.columns,
      rows: spec.rows,
      rowHeightMm,
      fontSizeMm,
      maxHeightMm,
      ...(spec.layer !== undefined ? { layer: spec.layer } : {}),
    })
    curY += drawnH + gapMm
  }
}

/**
 * Compile NCS/AIA Sheet `G0.02` ("Conversion & Modeling Decisions Report") from a pure `ConversionReport`.
 */
export function buildConversionReportSheet(
  params: BuildConversionReportSheetParams,
): SheetDocument {
  const { report } = params
  const config: DocumentSetConfig = params.config ?? {
    ...DEFAULT_DOCUMENT_CONFIG,
    projectName: report.projectName,
    projectNumber: report.projectNumber,
  }
  const sheetIndexPos = params.sheetIndexPos ?? 2
  const sheetCount = Math.max(sheetIndexPos, params.sheetCount ?? 2)

  const { layout, primitives } = buildSheetFrameAndTitleBlock({
    config,
    sheetId: 'G0.02',
    title: 'Conversion & Modeling Decisions Report',
    subtitle: 'Blueprint Reconciliation, Datums, Layer Locks, Trade Audits & STEP Provenance',
    scaleLabel: 'N.T.S.',
    sheetIndexPos,
    sheetCount,
  })

  const area = layout.drawArea
  const compact = layout.heightMm < 320
  const pad = compact ? 3.2 : 6.0
  const bannerH = compact ? 17 : 28
  const titleFont = compact ? 4.2 : 6.8
  const metaFont = compact ? 1.75 : 2.35
  const rowHeightMm = compact ? 3.8 : 5.2
  const tableFontMm = compact ? 1.65 : 2.05

  // Top Report Summary Banner
  primitives.push({
    kind: 'rect',
    layer: 'A-ANNO-TTLB',
    x: area.x,
    y: area.y,
    width: area.width,
    height: bannerH,
    fill: '#0f172a',
    fillOpacity: 0.06,
    strokeWidthMm: 0.35,
  })
  const bannerTitleName = (params.config?.projectName?.trim() || report.projectName).toUpperCase()
  primitives.push({
    kind: 'text',
    layer: 'A-ANNO-TEXT',
    x: area.x + pad,
    y: area.y + bannerH * 0.34,
    text: truncateText(
      `CONVERSION & MODELING DECISIONS REPORT — ${bannerTitleName} (${report.houseSlug})`,
      compact ? 74 : 96,
    ),
    fontSizeMm: titleFont,
    fontWeight: 'bold',
    align: 'left',
    baseline: 'middle',
  })

  const c = report.summaryCounts
  const sp = report.skuStepProvenance
  const summaryRibbon =
    `SCHEMA: ${report.schemaVersion}  |  RECONCILED: ${c.blueprintMatchedCount}/${c.blueprintMetricsTotal}  |  ` +
    `DATUMS: ${c.datumCount} (${c.assumedDatumCount} ASSUMED)  |  LOCKS: ${c.activeLayerLockCount} ACTIVE  |  ` +
    `STEP SKUS: ${sp.resolvedStepInstances}/${sp.totalSkuInstances} (${c.missingStepSkuCount} MISSING)  |  ` +
    `AMBIGUITIES: ${c.unresolvedAmbiguityCount}`
  primitives.push({
    kind: 'text',
    layer: c.unresolvedAmbiguityCount > 0 ? 'A-ANNO-NOTE' : 'A-ANNO-TEXT',
    x: area.x + pad,
    y: area.y + bannerH * 0.74,
    text: truncateText(summaryRibbon, compact ? 105 : 138),
    fontSizeMm: metaFont,
    fontFamily: 'mono',
    align: 'left',
    baseline: 'middle',
  })

  // 2-Column Body Grid inside `layout.drawArea`
  const bodyY = area.y + bannerH + pad
  const bodyEndY = area.y + area.height
  const colGap = compact ? 4.5 : 8.0
  const leftW = (area.width - colGap) * 0.49
  const rightW = area.width - colGap - leftW
  const leftX = area.x
  const rightX = area.x + leftW + colGap

  // Left Column Tables:
  // (1) Blueprint Reconciliation
  const bpRows = report.blueprintReconciliation.map((r) => [
    r.metric,
    r.blueprintTruthValue,
    r.compiledModelValue,
    r.delta,
    r.status.toUpperCase(),
  ])

  // (2) Vertical Datum Resolutions
  const datumRows = report.datumResolutions.map((d) => [
    `${d.floorTag} (${d.levelId})`,
    formatSignedElevation(d.baseElevationM, config.unitSystem),
    formatSignedElevation(d.plateHeightM, config.unitSystem),
    formatSignedElevation(d.floorToFloorM, config.unitSystem),
    d.source.toUpperCase(),
  ])

  // (3) 6-Trade Audit Summary
  const tradeRows = report.tradeAudits.map((t) => [
    t.trade.toUpperCase(),
    t.status.toUpperCase(),
    t.defectCodes.length > 0 ? t.defectCodes.join(',') : 'NONE',
    t.notes,
  ])

  // (4) Turn-0 Input Fingerprints & STEP Provenance Digest
  const provenanceRows: string[][] = [
    [
      'STEP ASSEMBLY MANIFEST',
      shortHash(sp.manifestSha256),
      `${sp.resolvedStepInstances}/${sp.totalSkuInstances} INST (${sp.uniqueStepParts} PARTS)`,
    ],
  ]
  if (sp.missingStepSkus.length > 0) {
    provenanceRows.push([
      'MISSING STEP SKUS',
      `${sp.missingStepSkus.length} UNRESOLVED`,
      sp.missingStepSkus.join(', '),
    ])
  }
  const fpKeys = Object.keys(report.inputFingerprints).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  for (const key of fpKeys) {
    provenanceRows.push([
      `INPUT: ${key}`,
      shortHash(report.inputFingerprints[key] ?? null),
      'TURN-0 SHA256',
    ])
  }

  const leftTables: readonly PlannedTableSpec[] = [
    {
      title: '1. Blueprint Truth vs. Compiled Model',
      columns: buildProportionalColumns(leftW, [
        { label: 'Metric', ratio: 0.3 },
        { label: 'Truth', ratio: 0.2, align: 'right' },
        { label: 'Compiled', ratio: 0.2, align: 'right' },
        { label: 'Delta', ratio: 0.14, align: 'right' },
        { label: 'Status', ratio: 0.16, align: 'center' },
      ]),
      rows: bpRows,
      weight: 1.25,
    },
    {
      title: '2. Vertical Datum & Story Resolutions',
      columns: buildProportionalColumns(leftW, [
        { label: 'Level', ratio: 0.26 },
        { label: 'Base', ratio: 0.19, align: 'right' },
        { label: 'Plate', ratio: 0.19, align: 'right' },
        { label: 'Flr-Flr', ratio: 0.19, align: 'right' },
        { label: 'Source', ratio: 0.17, align: 'center' },
      ]),
      rows: datumRows,
      weight: 1.0,
    },
    {
      title: '3. Multi-Trade Coordination Audits',
      columns: buildProportionalColumns(leftW, [
        { label: 'Trade', ratio: 0.22 },
        { label: 'Status', ratio: 0.16, align: 'center' },
        { label: 'Defects', ratio: 0.22 },
        { label: 'Audit Notes', ratio: 0.4 },
      ]),
      rows: tradeRows,
      weight: 1.15,
    },
    {
      title: '4. Turn-0 Input Fingerprints & STEP Provenance',
      columns: buildProportionalColumns(leftW, [
        { label: 'Artifact / Scope', ratio: 0.42 },
        { label: 'SHA-256', ratio: 0.24, align: 'center' },
        { label: 'Provenance', ratio: 0.34 },
      ]),
      rows: provenanceRows,
      weight: 0.95,
    },
  ]

  drawColumnStack({
    primitives,
    x: leftX,
    startY: bodyY,
    endY: bodyEndY,
    gapMm: pad,
    rowHeightMm,
    fontSizeMm: tableFontMm,
    tables: leftTables,
  })

  // Right Column Tables:
  // (5) Layer Locks (`LOCK-LAYER-01`)
  const lockRows = report.layerLocks.map((l) => [
    l.scopeKey,
    l.active ? 'ACTIVE' : 'RELSD',
    l.lockedAtPhase,
    String(l.lockedNodeCount),
    shortHash(l.contentHash),
  ])

  // (6) Modeling Decisions
  const decisionRows = report.modelingDecisions.map((d) => [
    d.id,
    d.category.toUpperCase(),
    d.confidence.toUpperCase(),
    `${d.summary} (${d.sourceRef})`,
  ])

  // (7) Unresolved Ambiguities
  const ambiguityRows = report.unresolvedAmbiguities.map((a) => [
    a.id,
    a.category.toUpperCase(),
    a.sourceKey,
    `${a.description} -> ${a.recommendedAction}`,
  ])

  const rightTables: readonly PlannedTableSpec[] = [
    {
      title: '5. Layer Immutability Locks (LOCK-LAYER-01)',
      columns: buildProportionalColumns(rightW, [
        { label: 'Scope Key', ratio: 0.32 },
        { label: 'State', ratio: 0.14, align: 'center' },
        { label: 'Phase', ratio: 0.16, align: 'center' },
        { label: 'Nodes', ratio: 0.12, align: 'right' },
        { label: 'Digest', ratio: 0.26, align: 'center' },
      ]),
      rows: lockRows,
      weight: 0.95,
    },
    {
      title: '6. Modeling Decisions Log',
      columns: buildProportionalColumns(rightW, [
        { label: 'ID', ratio: 0.13, align: 'center' },
        { label: 'Category', ratio: 0.18 },
        { label: 'Confidence', ratio: 0.17, align: 'center' },
        { label: 'Decision & Source Reference', ratio: 0.52 },
      ]),
      rows: decisionRows,
      weight: 1.35,
    },
    {
      title: '7. Unresolved Ambiguities & Required Actions',
      columns: buildProportionalColumns(rightW, [
        { label: 'ID', ratio: 0.13, align: 'center' },
        { label: 'Cat', ratio: 0.16, align: 'center' },
        { label: 'Source', ratio: 0.21 },
        { label: 'Ambiguity & Recommended Action', ratio: 0.5 },
      ]),
      rows: ambiguityRows,
      weight: 1.35,
      layer: report.unresolvedAmbiguities.length > 0 ? 'A-ANNO-NOTE' : 'A-ANNO-TEXT',
    },
  ]

  drawColumnStack({
    primitives,
    x: rightX,
    startY: bodyY,
    endY: bodyEndY,
    gapMm: pad,
    rowHeightMm,
    fontSizeMm: tableFontMm,
    tables: rightTables,
  })

  const sheetNotes: string[] = [
    `1. SCHEMA ${report.schemaVersion}: Generated deterministically at ${report.generatedAt} for ${report.houseSlug}.`,
    `2. BLUEPRINT RECONCILIATION: ${c.blueprintMatchedCount} of ${c.blueprintMetricsTotal} metrics matched/within tolerance (${c.blueprintDivergedCount} diverged).`,
    `3. LAYER LOCKS (LOCK-LAYER-01): ${c.activeLayerLockCount} active lock scopes and ${c.inactiveLayerLockCount} released lock scopes recorded.`,
    `4. STEP PROVENANCE: ${sp.resolvedStepInstances}/${sp.totalSkuInstances} SKU instances backed by ${sp.uniqueStepParts} verified B-Rep STEP part files.`,
    `5. AMBIGUITIES: ${c.unresolvedAmbiguityCount} unresolved items require licensed Architect / PE verification prior to construction issue.`,
  ]

  return {
    sheetId: 'G0.02',
    discipline: 'G',
    title: 'Conversion & Modeling Decisions Report',
    subtitle: 'Blueprint Reconciliation, Datums, Layer Locks, Trade Audits & STEP Provenance',
    scaleLabel: 'N.T.S.',
    scaleRatio: null,
    paperSize: config.paperSize,
    widthMm: layout.widthMm,
    heightMm: layout.heightMm,
    unitSystem: config.unitSystem,
    primitives,
    layersUsed: collectLayersUsed(primitives),
    notes: sheetNotes,
  }
}
