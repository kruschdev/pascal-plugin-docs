/**
 * Sheet G0.01 — Cover Sheet, Sheet Index, Project Data, Legends & General Notes
 * (`src/docs/sheets/cover.ts`).
 *
 * Pure framework-free TypeScript (`./docs` purity gate).
 */

import {
  buildSheetFrameAndTitleBlock,
  collectLayersUsed,
  drawArchitecturalTable,
  truncateText,
} from '../titleblock'
import type {
  DocumentReadinessAudit,
  DocumentSchedules,
  ExtractedBuildingModel,
  SheetDiscipline,
  SheetDocument,
  SheetPrimitive,
} from '../types'
import { formatArea, formatDimension } from '../units'

export function buildCoverSheet(params: {
  readonly model: ExtractedBuildingModel
  readonly schedules: DocumentSchedules
  readonly audit: DocumentReadinessAudit
  readonly sheetIndex: ReadonlyArray<{
    readonly sheetId: string
    readonly discipline: SheetDiscipline
    readonly title: string
    readonly scaleLabel: string
  }>
  readonly sheetIndexPos: number
  readonly sheetCount: number
}): SheetDocument {
  const { model, schedules, audit, sheetIndex, sheetIndexPos, sheetCount } = params
  const { config } = model
  const { layout, primitives } = buildSheetFrameAndTitleBlock({
    config,
    sheetId: 'G0.01',
    title: 'Cover Sheet & Index',
    subtitle: 'Project Data, Code Summary, Legends & General Notes',
    scaleLabel: 'N.T.S.',
    sheetIndexPos,
    sheetCount,
  })

  const area = layout.drawArea
  const compact = layout.heightMm < 320
  const pad = compact ? 4 : 7
  const titleFont = compact ? 5.6 : 9.2
  const bodyFont = compact ? 1.9 : 2.5

  // Top Project Banner Header
  const bannerH = compact ? 26 : 38
  primitives.push({
    kind: 'rect',
    layer: 'A-ANNO-TTLB',
    x: area.x,
    y: area.y,
    width: area.width,
    height: bannerH,
    fill: '#0f172a',
    fillOpacity: 0.06,
    strokeWidthMm: 0.4,
  })
  primitives.push({
    kind: 'text',
    layer: 'A-ANNO-TEXT',
    x: area.x + pad,
    y: area.y + bannerH * 0.34,
    text: truncateText(config.projectName.toUpperCase(), 58),
    fontSizeMm: titleFont,
    fontWeight: 'bold',
    align: 'left',
    baseline: 'middle',
  })
  primitives.push({
    kind: 'text',
    layer: 'A-ANNO-TEXT',
    x: area.x + pad,
    y: area.y + bannerH * 0.72,
    text: truncateText(
      `${config.projectAddress}  |  ${config.occupancyGroup}  |  ${config.constructionType}`,
      96,
    ),
    fontSizeMm: bodyFont * 1.05,
    fontFamily: 'mono',
    align: 'left',
    baseline: 'middle',
  })

  // 2-Column Body Grid below Banner
  const bodyY = area.y + bannerH + pad
  const bodyH = area.height - bannerH - pad
  const colGap = compact ? 5 : 9
  const leftW = area.width * 0.48 - colGap / 2
  const rightW = area.width * 0.52 - colGap / 2
  const leftX = area.x
  const rightX = area.x + leftW + colGap

  // Left Column: (1) Sheet Index Table
  const indexRows = sheetIndex.map((s) => [s.sheetId, s.discipline, s.title, s.scaleLabel])
  const idxH = drawArchitecturalTable({
    primitives,
    x: leftX,
    y: bodyY,
    title: 'Drawing Sheet Index',
    columns: [
      { label: 'Sheet', widthMm: leftW * 0.16, align: 'center' },
      { label: 'Disc', widthMm: leftW * 0.11, align: 'center' },
      { label: 'Sheet Title', widthMm: leftW * 0.51, align: 'left' },
      { label: 'Scale', widthMm: leftW * 0.22, align: 'right' },
    ],
    rows: indexRows,
    rowHeightMm: compact ? 4.4 : 5.8,
    fontSizeMm: compact ? 1.75 : 2.2,
    maxHeightMm: bodyH * 0.5,
  })

  // Left Column: (2) Project Area & Envelope Summary Table
  const areaTableY = bodyY + idxH + pad
  const areaRows: string[][] = model.levels.map((lvl) => [
    lvl.name,
    formatArea(lvl.grossAreaM2, config.unitSystem),
    formatArea(lvl.conditionedAreaM2, config.unitSystem),
    formatDimension(lvl.heightM, config.unitSystem, { metricSuffix: true }),
    `${lvl.doors.length}D / ${lvl.windows.length}W`,
  ])
  areaRows.push([
    'TOTAL BUILDING',
    formatArea(model.totalGrossAreaM2, config.unitSystem),
    formatArea(model.totalConditionedAreaM2, config.unitSystem),
    `RIDGE ${formatDimension(model.maxRidgeHeightM, config.unitSystem, { metricSuffix: true })}`,
    `${model.totalDoors}D / ${model.totalWindows}W`,
  ])

  const areaTableH = drawArchitecturalTable({
    primitives,
    x: leftX,
    y: areaTableY,
    title: 'Building Area & Story Data',
    columns: [
      { label: 'Level', widthMm: leftW * 0.28, align: 'left' },
      { label: 'Gross Area', widthMm: leftW * 0.18, align: 'right' },
      { label: 'Conditioned', widthMm: leftW * 0.18, align: 'right' },
      { label: 'Clg / Height', widthMm: leftW * 0.2, align: 'right' },
      { label: 'Openings', widthMm: leftW * 0.16, align: 'center' },
    ],
    rows: areaRows,
    rowHeightMm: compact ? 4.4 : 5.8,
    fontSizeMm: compact ? 1.7 : 2.1,
    maxHeightMm: Math.max(28, bodyH - idxH - pad * 2 - (compact ? 26 : 42)),
  })

  // Left Column: (3) Drafting Readiness & Coordinated Trades Summary Box (never overflows neatline, `BUG-07` / `R2-OPT-06`)
  const coordY = areaTableY + areaTableH + pad
  const coordH = area.y + area.height - coordY
  if (coordH >= 20) {
    primitives.push({
      kind: 'rect',
      layer: 'A-ANNO-TTLB',
      x: leftX,
      y: coordY,
      width: leftW,
      height: coordH,
      fill: 'none',
      strokeWidthMm: 0.3,
    })
    primitives.push({
      kind: 'text',
      layer: 'A-ANNO-TEXT',
      x: leftX + 2.5,
      y: coordY + 3.5,
      text: `DOCUMENT READINESS AUDIT: ${audit.scorePct}% (${audit.errorCount} ERR / ${audit.warningCount} WARN / ${audit.infoCount} INFO)`,
      fontSizeMm: bodyFont * 0.92,
      fontWeight: 'bold',
      align: 'left',
      baseline: 'top',
    })
    primitives.push({
      kind: 'text',
      layer: 'A-ANNO-TEXT',
      x: leftX + 2.5,
      y: coordY + (compact ? 8.2 : 10.5),
      text: truncateText(
        `COORDINATED PLUGINS DETECTED: ${model.detectedPlugins.length > 0 ? model.detectedPlugins.join(', ').toUpperCase() : 'CORE ARCHITECTURE ONLY'}`,
        72,
      ),
      fontSizeMm: bodyFont * 0.8,
      fontFamily: 'mono',
      align: 'left',
      baseline: 'top',
    })
    const topFindings = audit.findings.slice(0, compact ? 2 : 4)
    const stepY = compact ? 4.2 : 5.6
    for (let i = 0; i < topFindings.length; i++) {
      const f = topFindings[i]!
      const fy = coordY + (compact ? 12.6 : 16.5) + i * stepY
      if (fy + stepY > coordY + coordH) break
      primitives.push({
        kind: 'text',
        layer: f.severity === 'error' ? 'A-ANNO-NOTE' : 'A-ANNO-TEXT',
        x: leftX + 2.5,
        y: fy,
        text: truncateText(`[${f.severity.toUpperCase()}] ${f.code}: ${f.message}`, 74),
        fontSizeMm: bodyFont * 0.74,
        fontFamily: 'mono',
        align: 'left',
        baseline: 'top',
      })
    }
  }

  // Right Column: (1) General Architectural & Code Notes
  const notesH = bodyH * 0.56
  primitives.push({
    kind: 'rect',
    layer: 'A-ANNO-TTLB',
    x: rightX,
    y: bodyY,
    width: rightW,
    height: notesH,
    fill: 'none',
    strokeWidthMm: 0.35,
  })
  primitives.push({
    kind: 'rect',
    layer: 'A-ANNO-TTLB',
    x: rightX,
    y: bodyY,
    width: rightW,
    height: compact ? 6 : 8,
    fill: '#0f172a',
    fillOpacity: 0.1,
    strokeWidthMm: 0.25,
  })
  primitives.push({
    kind: 'text',
    layer: 'A-ANNO-TEXT',
    x: rightX + 2.5,
    y: bodyY + (compact ? 3 : 4),
    text: 'GENERAL ARCHITECTURAL & DRAFTING NOTES',
    fontSizeMm: bodyFont * 0.96,
    fontWeight: 'bold',
    align: 'left',
    baseline: 'middle',
  })

  const env = model.trades.surfaces.envelope
  const generalNotes: string[] = [
    `1. PRELIMINARY STATUS: These drawings are an automated architectural draft generated from the 3D Pascal BIM scene. Do NOT construct or submit for permit without licensed Architect / Structural PE verification and stamp.`,
    `2. GOVERNING CODES: ${config.codeCycle}. Occupancy: ${config.occupancyGroup}. Construction: ${config.constructionType}. Verify all local AHJ amendments, setbacks, and seismic/wind design categories.`,
    `3. DIMENSIONS: Verify all dimensions on site prior to fabrication. Written dimensions govern over scaled measurements. Exterior walls dimensioned to face of framing/sheathing unless noted otherwise.`,
    `4. EGRESS & LIFE SAFETY (IRC R310 / R311 / R314): Sleeping rooms require emergency escape openings >=5.7 SF net clear (5.0 SF grade), min 20"W x 24"H, sill <=44". Interconnected smoke/CO alarms per IRC R314/R315.`,
    `5. GLAZING (IRC R308.4): Provide tempered safety glazing at all doors, tubs/showers, stair landings, and windows with sill <18" above floor and area >9 SF.`,
    `6. ENVELOPE & ENERGY (IECC): ${env ? `Climate Zone ${env.climateZone}; Wall ${env.wallInsulationKind}; Attic ${env.atticInsulationKind}; Sheathing ${env.exteriorSheathing}; Siding ${env.exteriorSiding}; Roof ${env.roofMaterial}; Drywall GA-214 L${env.drywallFinishLevel}.` : 'Verify IECC climate zone R-values, continuous air barrier, WRB flashing, and blower-door compliance.'}`,
    `7. STRUCTURAL & MEP COORDINATION: Framing members, engineered LVL/Glulam beams, Simpson connectors, DWV slope (min 1/4"/FT), Manual J/D HVAC sizing, and NEC Art. 220/110.26 clearances coordinated via @kruschdev/pascal-mep-kernel.`,
    `8. SCHEDULES: ${schedules.doors.length} doors, ${schedules.windows.length} windows, ${schedules.rooms.length} rooms, and ${schedules.skus.length} grouped manufacturer/FF&E SKUs indexed on Sheet A4.01.`,
  ]

  const noteLineH = compact ? 3.5 : 5.0
  const maxNoteChars = Math.max(48, Math.floor((rightW - 6) / (bodyFont * 0.48)))
  let noteY = bodyY + (compact ? 8 : 11)
  for (const rawNote of generalNotes) {
    // Simple word-wrap into lines
    const words = rawNote.split(' ')
    let cur = ''
    for (const w of words) {
      if ((cur ? `${cur} ${w}` : w).length > maxNoteChars) {
        if (noteY + noteLineH > bodyY + notesH - 2) break
        primitives.push({
          kind: 'text',
          layer: 'A-ANNO-TEXT',
          x: rightX + 2.5,
          y: noteY,
          text: cur,
          fontSizeMm: bodyFont * 0.78,
          align: 'left',
          baseline: 'top',
        })
        noteY += noteLineH
        cur = `   ${w}`
      } else {
        cur = cur ? `${cur} ${w}` : w
      }
    }
    if (cur && noteY + noteLineH <= bodyY + notesH - 2) {
      primitives.push({
        kind: 'text',
        layer: 'A-ANNO-TEXT',
        x: rightX + 2.5,
        y: noteY,
        text: cur,
        fontSizeMm: bodyFont * 0.78,
        align: 'left',
        baseline: 'top',
      })
      noteY += noteLineH * 1.25
    }
  }

  // Right Column: (2) Symbols & Abbreviations Legend
  const legY = bodyY + notesH + pad
  const legH = Math.max(24, area.y + area.height - legY)
  primitives.push({
    kind: 'rect',
    layer: 'A-ANNO-TTLB',
    x: rightX,
    y: legY,
    width: rightW,
    height: legH,
    fill: 'none',
    strokeWidthMm: 0.35,
  })
  primitives.push({
    kind: 'rect',
    layer: 'A-ANNO-TTLB',
    x: rightX,
    y: legY,
    width: rightW,
    height: compact ? 6 : 8,
    fill: '#0f172a',
    fillOpacity: 0.1,
    strokeWidthMm: 0.25,
  })
  primitives.push({
    kind: 'text',
    layer: 'A-ANNO-TEXT',
    x: rightX + 2.5,
    y: legY + (compact ? 3 : 4),
    text: 'ARCHITECTURAL SYMBOLS & ABBREVIATIONS',
    fontSizeMm: bodyFont * 0.96,
    fontWeight: 'bold',
    align: 'left',
    baseline: 'middle',
  })

  // Draw crisp graphic symbols on the left half of the legend box
  const symBaseY = legY + (compact ? 11 : 15)
  const symRow = compact ? 8.5 : 12
  const symX = rightX + 8
  const symLabelX = rightX + 22

  // Door tag symbol
  primitives.push({ kind: 'circle', layer: 'A-DOOR', cx: symX, cy: symBaseY, r: 2.6, fill: 'none', strokeWidthMm: 0.25 })
  primitives.push({ kind: 'text', layer: 'A-ANNO-TEXT', x: symX, y: symBaseY, text: 'D1', fontSizeMm: 1.8, fontWeight: 'bold', align: 'center', baseline: 'middle' })
  primitives.push({ kind: 'text', layer: 'A-ANNO-TEXT', x: symLabelX, y: symBaseY, text: 'DOOR SCHEDULE MARK', fontSizeMm: bodyFont * 0.78, align: 'left', baseline: 'middle' })

  // Window tag symbol (hexagon)
  const wy = symBaseY + symRow
  const wr = 2.8
  primitives.push({
    kind: 'polyline',
    layer: 'A-GLAZ',
    points: [
      [symX - wr, wy],
      [symX - wr * 0.5, wy - wr * 0.85],
      [symX + wr * 0.5, wy - wr * 0.85],
      [symX + wr, wy],
      [symX + wr * 0.5, wy + wr * 0.85],
      [symX - wr * 0.5, wy + wr * 0.85],
    ],
    closed: true,
    fill: 'none',
    strokeWidthMm: 0.25,
  })
  primitives.push({ kind: 'text', layer: 'A-ANNO-TEXT', x: symX, y: wy, text: 'W1', fontSizeMm: 1.7, fontWeight: 'bold', align: 'center', baseline: 'middle' })
  primitives.push({ kind: 'text', layer: 'A-ANNO-TEXT', x: symLabelX, y: wy, text: 'WINDOW SCHEDULE MARK', fontSizeMm: bodyFont * 0.78, align: 'left', baseline: 'middle' })

  // Section cut bubble symbol
  const sy = symBaseY + symRow * 2
  primitives.push({ kind: 'circle', layer: 'A-ANNO-SYMB', cx: symX, cy: sy, r: 2.9, fill: 'none', strokeWidthMm: 0.28 })
  primitives.push({ kind: 'line', layer: 'A-ANNO-SYMB', x1: symX - 2.9, y1: sy, x2: symX + 2.9, y2: sy, strokeWidthMm: 0.22 })
  primitives.push({ kind: 'text', layer: 'A-ANNO-TEXT', x: symX, y: sy - 1.3, text: 'A', fontSizeMm: 1.5, fontWeight: 'bold', align: 'center', baseline: 'middle' })
  primitives.push({ kind: 'text', layer: 'A-ANNO-TEXT', x: symX, y: sy + 1.4, text: 'A3.01', fontSizeMm: 1.2, align: 'center', baseline: 'middle' })
  primitives.push({ kind: 'text', layer: 'A-ANNO-TEXT', x: symLabelX, y: sy, text: 'BUILDING SECTION CUT CALLOUT', fontSizeMm: bodyFont * 0.78, align: 'left', baseline: 'middle' })

  // Wall poche sample
  const py2 = symBaseY + symRow * 3
  if (py2 + 4 < legY + legH) {
    primitives.push({ kind: 'rect', layer: 'A-WALL', x: symX - 4, y: py2 - 1.5, width: 8, height: 3, fill: '#94a3b8', fillOpacity: 0.45, strokeWidthMm: 0.45 })
    primitives.push({ kind: 'text', layer: 'A-ANNO-TEXT', x: symLabelX, y: py2, text: 'CUT ARCHITECTURAL WALL POCHE', fontSizeMm: bodyFont * 0.78, align: 'left', baseline: 'middle' })
  }

  // Abbreviations right half of legend box
  const abbrX = rightX + rightW * 0.54
  const abbrs = [
    'AFF   ABOVE FINISHED FLOOR',
    'CLG   CEILING HEIGHT',
    'DWV   DRAIN, WASTE & VENT',
    'GFCI  GROUND FAULT CIRCUIT INT.',
    'LVL   LAMINATED VENEER LUMBER',
    'NEC   NATIONAL ELECTRICAL CODE',
    'OC    ON CENTER SPACING',
    'RO    ROUGH OPENING',
    'T.O.  TOP OF (PLATE / SUBFLOOR)',
  ]
  const abbrStep = compact ? 3.8 : 5.2
  for (let i = 0; i < abbrs.length; i++) {
    const ay = legY + (compact ? 8 : 11) + i * abbrStep
    if (ay + abbrStep > legY + legH - 1.5) break
    primitives.push({
      kind: 'text',
      layer: 'A-ANNO-TEXT',
      x: abbrX,
      y: ay,
      text: abbrs[i]!,
      fontSizeMm: bodyFont * 0.72,
      fontFamily: 'mono',
      align: 'left',
      baseline: 'top',
    })
  }

  return {
    sheetId: 'G0.01',
    discipline: 'G',
    title: 'Cover Sheet & Index',
    subtitle: 'Project Data, Code Summary, Legends & General Notes',
    scaleLabel: 'N.T.S.',
    scaleRatio: null,
    paperSize: config.paperSize,
    widthMm: layout.widthMm,
    heightMm: layout.heightMm,
    unitSystem: config.unitSystem,
    primitives,
    layersUsed: collectLayersUsed(primitives),
    notes: generalNotes,
  }
}
