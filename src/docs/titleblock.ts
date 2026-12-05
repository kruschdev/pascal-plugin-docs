/**
 * NCS / AIA Architectural Sheet Border, Title Block, North Arrow, Scale Bar & Table Builder
 * (`src/docs/titleblock.ts`).
 *
 * Pure framework-free TypeScript (`./docs` purity gate).
 */

import {
  type CadLayerId,
  type DocumentSetConfig,
  PRELIMINARY_DISCLAIMER_TEXT,
  type SheetPrimitive,
  type SheetViewportRect,
  type UnitSystem,
} from './types'
import { PAPER_SIZES, safeFinite } from './units'

export type SheetFrameLayout = {
  readonly widthMm: number
  readonly heightMm: number
  readonly marginMm: number
  readonly titleBlockX: number
  readonly titleBlockW: number
  readonly drawArea: SheetViewportRect
}

export function computeSheetLayout(config: DocumentSetConfig): SheetFrameLayout {
  const spec = Object.hasOwn(PAPER_SIZES, config.paperSize)
    ? PAPER_SIZES[config.paperSize]
    : PAPER_SIZES.ANSI_B
  const m = spec.marginMm
  const tbW = spec.titleBlockWidthMm
  const innerRight = spec.widthMm - m
  const titleBlockX = innerRight - tbW
  const drawPad = Math.max(4, m * 0.45)
  const drawArea: SheetViewportRect = {
    x: m + drawPad,
    y: m + drawPad,
    width: Math.max(60, titleBlockX - m - drawPad * 2),
    height: Math.max(50, spec.heightMm - m * 2 - drawPad * 2),
  }
  return {
    widthMm: spec.widthMm,
    heightMm: spec.heightMm,
    marginMm: m,
    titleBlockX,
    titleBlockW: tbW,
    drawArea,
  }
}

export function isCombiningCodePoint(cp: number): boolean {
  return (
    (cp >= 0x0300 && cp <= 0x036f) ||
    (cp >= 0x1ab0 && cp <= 0x1aff) ||
    (cp >= 0x1dc0 && cp <= 0x1dff) ||
    (cp >= 0x200b && cp <= 0x200d) ||
    cp === 0x2060 ||
    (cp >= 0x20d0 && cp <= 0x20ff) ||
    (cp >= 0xfe00 && cp <= 0xfe0f) ||
    (cp >= 0xfe20 && cp <= 0xfe2f) ||
    cp === 0xfeff
  )
}

export function isWideCodePoint(cp: number): boolean {
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0x303e) ||
    (cp >= 0x3040 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe6f) ||
    (cp >= 0xff01 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1faff) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
  )
}

function textColumnWidth(clean: string): number {
  let cols = 0
  for (const ch of clean) {
    const cp = ch.codePointAt(0)
    if (cp === undefined || isCombiningCodePoint(cp)) continue
    cols += isWideCodePoint(cp) ? 2 : 1
  }
  return cols
}

export function truncateText(text: string, maxCols: number): string {
  const clean = String(text ?? '')
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim()
  if (!(maxCols > 0) || !clean) return ''

  const tokens: Array<{ ch: string; cols: number }> = []
  let totalCols = 0
  for (const ch of clean) {
    const cp = ch.codePointAt(0)
    if (cp === undefined) continue
    if (cp >= 0xd800 && cp <= 0xdfff) {
      tokens.push({ ch: '?', cols: 1 })
      totalCols += 1
    } else if (isCombiningCodePoint(cp)) {
      tokens.push({ ch, cols: 0 })
    } else if (isWideCodePoint(cp)) {
      tokens.push({ ch, cols: 2 })
      totalCols += 2
    } else {
      tokens.push({ ch, cols: 1 })
      totalCols += 1
    }
  }

  if (totalCols <= maxCols) {
    return tokens.map((t) => t.ch).join('')
  }

  const budget = maxCols <= 3 ? maxCols : maxCols - 3
  let out = ''
  let used = 0
  for (const tok of tokens) {
    if (used + tok.cols > budget) break
    if (tok.cols === 0 && out.length === 0) continue
    out += tok.ch
    used += tok.cols
  }
  out = out.replace(/\u200d+$/g, '')
  return maxCols <= 3 ? out : `${out}...`
}

/**
 * Emit the outer border, inner neatline, right-hand NCS/AIA Title Block, revision table,
 * and non-removable Preliminary Architectural Draft legal banner.
 */
export function buildSheetFrameAndTitleBlock(params: {
  readonly config: DocumentSetConfig
  readonly sheetId: string
  readonly title: string
  readonly subtitle: string
  readonly scaleLabel: string
  readonly sheetIndexPos: number
  readonly sheetCount: number
}): { readonly layout: SheetFrameLayout; readonly primitives: SheetPrimitive[] } {
  const { config, sheetId, title, subtitle, scaleLabel, sheetIndexPos, sheetCount } = params
  const layout = computeSheetLayout(config)
  const { widthMm: W, heightMm: H, marginMm: m, titleBlockX: tbX, titleBlockW: tbW } = layout
  const p: SheetPrimitive[] = []

  const innerW = W - m * 2
  const innerH = H - m * 2
  const compact = H < 320
  const baseFont = compact ? 2.1 : 2.8

  // Double architectural border
  p.push({
    kind: 'rect',
    layer: 'G-ANNO-BDR',
    x: m,
    y: m,
    width: innerW,
    height: innerH,
    fill: 'none',
    strokeWidthMm: compact ? 0.55 : 0.75,
  })
  p.push({
    kind: 'rect',
    layer: 'A-ANNO-TTLB',
    x: m + 1.4,
    y: m + 1.4,
    width: innerW - 2.8,
    height: innerH - 2.8,
    fill: 'none',
    strokeWidthMm: 0.25,
  })

  // Right-side Title Block vertical divider
  p.push({
    kind: 'line',
    layer: 'A-ANNO-TTLB',
    x1: tbX,
    y1: m + 1.4,
    x2: tbX,
    y2: H - m - 1.4,
    strokeWidthMm: 0.45,
  })

  const tbPad = compact ? 2.4 : 3.5
  const tbTextX = tbX + tbPad
  const tbCenterX = tbX + tbW / 2
  const tbRightX = W - m - 1.4
  const innerTextW = Math.max(24, tbW - tbPad * 2)
  const maxChars = Math.max(14, Math.floor(innerTextW / (baseFont * 0.58)))
  const kvMaxChars = Math.max(14, Math.floor(innerTextW / (baseFont * 0.85 * 0.53)))
  const revMaxChars = Math.max(16, Math.floor(innerTextW / (baseFont * 0.65 * 0.6)))
  const titleMaxChars = Math.max(12, Math.floor(innerTextW / (baseFont * 1.15 * 0.58)))
  const subtitleMaxChars = Math.max(14, Math.floor(innerTextW / (baseFont * 0.78 * 0.53)))

  const hDiv = (y: number, sw = 0.28): void => {
    p.push({
      kind: 'line',
      layer: 'A-ANNO-TTLB',
      x1: tbX,
      y1: y,
      x2: tbRightX,
      y2: y,
      strokeWidthMm: sw,
    })
  }

  let curY = m + 1.4

  // 1. Studio / Author Header
  const headerH = compact ? 24 : 36
  p.push({
    kind: 'text',
    layer: 'A-ANNO-TEXT',
    x: tbCenterX,
    y: curY + headerH * 0.34,
    text: truncateText(config.designerName.toUpperCase(), Math.max(12, maxChars - 8)),
    fontSizeMm: baseFont * 1.05,
    fontWeight: 'bold',
    align: 'center',
    baseline: 'middle',
  })
  p.push({
    kind: 'text',
    layer: 'A-ANNO-TEXT',
    x: tbCenterX,
    y: curY + headerH * 0.66,
    text: 'PASCAL ARCHITECTURAL DOCS',
    fontSizeMm: baseFont * 0.72,
    fontFamily: 'mono',
    align: 'center',
    baseline: 'middle',
  })
  curY += headerH
  hDiv(curY)

  // 2. Non-removable Preliminary Stamp Box (red / amber caution highlight)
  const stampH = compact ? 32 : 46
  p.push({
    kind: 'rect',
    layer: 'A-ANNO-NOTE',
    x: tbX + 2.2,
    y: curY + 2.2,
    width: tbW - 4.4,
    height: stampH - 4.4,
    fill: 'none',
    strokeWidthMm: 0.35,
    lineStyle: 'dashed',
  })
  p.push({
    kind: 'text',
    layer: 'A-ANNO-NOTE',
    x: tbCenterX,
    y: curY + stampH * 0.28,
    text: 'PRELIMINARY DRAFT',
    fontSizeMm: baseFont * 1.05,
    fontWeight: 'bold',
    align: 'center',
    baseline: 'middle',
  })
  p.push({
    kind: 'text',
    layer: 'A-ANNO-NOTE',
    x: tbCenterX,
    y: curY + stampH * 0.53,
    text: 'NOT FOR CONSTRUCTION',
    fontSizeMm: baseFont * 0.88,
    fontWeight: 'bold',
    align: 'center',
    baseline: 'middle',
  })
  p.push({
    kind: 'text',
    layer: 'A-ANNO-NOTE',
    x: tbCenterX,
    y: curY + stampH * 0.77,
    text: 'ARCHITECT / PE STAMP REQ.',
    fontSizeMm: baseFont * 0.68,
    align: 'center',
    baseline: 'middle',
  })
  curY += stampH
  hDiv(curY)

  // 3. Project Info Block
  const projH = compact ? 46 : 74
  const lineStep = compact ? 5.0 : 7.5
  let py = curY + (compact ? 4.5 : 6.5)
  const kv = (k: string, v: string): void => {
    p.push({
      kind: 'text',
      layer: 'A-ANNO-TEXT',
      x: tbTextX,
      y: py,
      text: k,
      fontSizeMm: baseFont * 0.65,
      fontWeight: 'bold',
      align: 'left',
      baseline: 'top',
    })
    py += baseFont * 0.95
    p.push({
      kind: 'text',
      layer: 'A-ANNO-TEXT',
      x: tbTextX,
      y: py,
      text: truncateText(v, kvMaxChars),
      fontSizeMm: baseFont * 0.85,
      align: 'left',
      baseline: 'top',
    })
    py += lineStep
  }
  kv('PROJECT:', config.projectName)
  kv('ADDRESS:', config.projectAddress)
  kv('OWNER:', config.ownerName)
  kv('APN / PARCEL:', config.parcelApn)
  kv('CODES:', config.codeCycle)
  curY += projH
  hDiv(curY)

  // 4. Revision Log Table (fills space down to Sheet Title block)
  const bottomBlockH = compact ? 86 : 134
  const revEndY = Math.max(curY + 26, H - m - 1.4 - bottomBlockH)
  p.push({
    kind: 'text',
    layer: 'A-ANNO-TEXT',
    x: tbTextX,
    y: curY + 2.2,
    text: 'REVISIONS',
    fontSizeMm: baseFont * 0.72,
    fontWeight: 'bold',
    align: 'left',
    baseline: 'top',
  })
  const revHeaderY = curY + (compact ? 7 : 9)
  hDiv(revHeaderY, 0.2)
  const revRowH = compact ? 5.2 : 7.0
  const maxRows = Math.max(1, Math.floor((revEndY - revHeaderY - 2) / revRowH))
  const revs = config.revisions.slice(-maxRows)
  for (let i = 0; i < revs.length; i++) {
    const rev = revs[i]!
    const ry = revHeaderY + 1.5 + i * revRowH
    p.push({
      kind: 'text',
      layer: 'A-ANNO-TEXT',
      x: tbTextX,
      y: ry,
      text: truncateText(`#${rev.rev} ${rev.date} ${rev.description}`, revMaxChars),
      fontSizeMm: baseFont * 0.65,
      fontFamily: 'mono',
      align: 'left',
      baseline: 'top',
    })
  }
  curY = revEndY
  hDiv(curY, 0.4)

  // 5. Sheet Title & Subtitle
  const titleH = compact ? 32 : 52
  p.push({
    kind: 'text',
    layer: 'A-ANNO-TEXT',
    x: tbTextX,
    y: curY + 2.5,
    text: 'SHEET TITLE',
    fontSizeMm: baseFont * 0.65,
    fontWeight: 'bold',
    align: 'left',
    baseline: 'top',
  })
  p.push({
    kind: 'text',
    layer: 'A-ANNO-TEXT',
    x: tbTextX,
    y: curY + (compact ? 9 : 13),
    text: truncateText(title.toUpperCase(), titleMaxChars),
    fontSizeMm: baseFont * 1.15,
    fontWeight: 'bold',
    align: 'left',
    baseline: 'top',
  })
  if (subtitle) {
    p.push({
      kind: 'text',
      layer: 'A-ANNO-TEXT',
      x: tbTextX,
      y: curY + (compact ? 17 : 25),
      text: truncateText(subtitle, subtitleMaxChars),
      fontSizeMm: baseFont * 0.78,
      align: 'left',
      baseline: 'top',
    })
  }
  curY += titleH
  hDiv(curY)

  // 6. Scale / Date / Project # Metadata Row
  const metaH = compact ? 24 : 36
  const midX = tbX + tbW * 0.5
  p.push({
    kind: 'line',
    layer: 'A-ANNO-TTLB',
    x1: midX,
    y1: curY,
    x2: midX,
    y2: curY + metaH,
    strokeWidthMm: 0.22,
  })
  p.push({
    kind: 'text',
    layer: 'A-ANNO-TEXT',
    x: tbTextX,
    y: curY + 2.2,
    text: 'SCALE',
    fontSizeMm: baseFont * 0.62,
    fontWeight: 'bold',
    align: 'left',
    baseline: 'top',
  })
  p.push({
    kind: 'text',
    layer: 'A-ANNO-TEXT',
    x: tbTextX,
    y: curY + (compact ? 8.5 : 12),
    text: truncateText(scaleLabel, 14),
    fontSizeMm: baseFont * 0.82,
    fontFamily: 'mono',
    align: 'left',
    baseline: 'top',
  })
  p.push({
    kind: 'text',
    layer: 'A-ANNO-TEXT',
    x: midX + 2.2,
    y: curY + 2.2,
    text: 'DATE / PRJ #',
    fontSizeMm: baseFont * 0.62,
    fontWeight: 'bold',
    align: 'left',
    baseline: 'top',
  })
  p.push({
    kind: 'text',
    layer: 'A-ANNO-TEXT',
    x: midX + 2.2,
    y: curY + (compact ? 8.5 : 12),
    text: truncateText(config.issueDate, 12),
    fontSizeMm: baseFont * 0.76,
    fontFamily: 'mono',
    align: 'left',
    baseline: 'top',
  })
  p.push({
    kind: 'text',
    layer: 'A-ANNO-TEXT',
    x: midX + 2.2,
    y: curY + (compact ? 14.5 : 21),
    text: truncateText(config.projectNumber, 12),
    fontSizeMm: baseFont * 0.74,
    fontFamily: 'mono',
    align: 'left',
    baseline: 'top',
  })
  curY += metaH
  hDiv(curY, 0.45)

  // 7. Large NCS Sheet Number Box (scale down smoothly by rendered column width, `BUG-07` / `R2-CON-01`)
  const sheetBoxH = H - m - 1.4 - curY
  const displaySheetId = truncateText(sheetId, 10)
  const displaySheetCols = textColumnWidth(displaySheetId)
  const baseSheetFont = compact ? 8.5 : 13.0
  const sheetFont = displaySheetCols > 5 ? baseSheetFont * (5 / displaySheetCols) : baseSheetFont
  p.push({
    kind: 'text',
    layer: 'A-ANNO-TEXT',
    x: tbTextX,
    y: curY + 2.2,
    text: `SHEET (${sheetIndexPos} OF ${sheetCount})`,
    fontSizeMm: baseFont * 0.62,
    fontWeight: 'bold',
    align: 'left',
    baseline: 'top',
  })
  p.push({
    kind: 'text',
    layer: 'A-ANNO-TEXT',
    x: tbCenterX,
    y: curY + sheetBoxH * 0.6,
    text: displaySheetId,
    fontSizeMm: sheetFont,
    fontWeight: 'bold',
    fontFamily: 'mono',
    align: 'center',
    baseline: 'middle',
  })

  // Subtle bottom margin legal ribbon
  p.push({
    kind: 'text',
    layer: 'A-ANNO-NOTE',
    x: m + 3,
    y: H - m * 0.45,
    text: PRELIMINARY_DISCLAIMER_TEXT,
    fontSizeMm: compact ? 1.8 : 2.3,
    fontFamily: 'mono',
    align: 'left',
    baseline: 'middle',
  })

  return { layout, primitives: p }
}

/**
 * Draw a crisp architectural North Arrow in sheet space.
 */
export function drawNorthArrow(
  primitives: SheetPrimitive[],
  cx: number,
  cy: number,
  radiusMm: number,
  northAngleDeg = 0,
): void {
  const rad = (safeFinite(northAngleDeg, 0) * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  const rot = (dx: number, dy: number): [number, number] => [
    cx + dx * cos - dy * sin,
    cy + dx * sin + dy * cos,
  ]

  primitives.push({
    kind: 'circle',
    layer: 'A-ANNO-SYMB',
    cx,
    cy,
    r: radiusMm,
    fill: 'none',
    strokeWidthMm: 0.25,
  })
  // Filled north pointer triangle
  primitives.push({
    kind: 'polyline',
    layer: 'A-ANNO-SYMB',
    points: [rot(0, -radiusMm * 1.18), rot(-radiusMm * 0.36, 0), rot(0, -radiusMm * 0.15)],
    closed: true,
    fill: '#0f172a',
    fillOpacity: 0.85,
    strokeWidthMm: 0.22,
  })
  primitives.push({
    kind: 'polyline',
    layer: 'A-ANNO-SYMB',
    points: [rot(0, -radiusMm * 1.18), rot(radiusMm * 0.36, 0), rot(0, -radiusMm * 0.15)],
    closed: true,
    fill: 'none',
    strokeWidthMm: 0.22,
  })
  const [sx, sy] = rot(0, radiusMm)
  primitives.push({
    kind: 'line',
    layer: 'A-ANNO-SYMB',
    x1: cx,
    y1: cy,
    x2: sx,
    y2: sy,
    strokeWidthMm: 0.22,
  })
  const [nx, ny] = rot(0, -radiusMm * 1.48)
  primitives.push({
    kind: 'text',
    layer: 'A-ANNO-SYMB',
    x: nx,
    y: ny,
    text: 'N',
    fontSizeMm: radiusMm * 0.58,
    fontWeight: 'bold',
    align: 'center',
    baseline: 'middle',
  })
}

/**
 * Draw a true-to-scale architectural graphic scale bar matching `mmPerM`.
 */
export function drawGraphicScaleBar(
  primitives: SheetPrimitive[],
  x: number,
  y: number,
  mmPerM: number,
  unitSystem: UnitSystem,
): void {
  const safeMmPerM = Math.max(0.5, safeFinite(mmPerM, 10))
  const barH = 2.2
  // Pick clean unit step in meters so total 4-segment bar stays ~40-85 mm wide even at 1:20 / 1/2" (`OPT-05`)
  const stepM =
    unitSystem === 'metric'
      ? safeMmPerM >= 35
        ? 0.25
        : safeMmPerM >= 18
          ? 0.5
          : safeMmPerM >= 9
            ? 1
            : safeMmPerM >= 4.5
              ? 2
              : 5
      : safeMmPerM >= 35
        ? 0.3048 // 1 ft
        : safeMmPerM >= 18
          ? 0.6096 // 2 ft
          : safeMmPerM >= 8
            ? 1.2192 // 4 ft
            : safeMmPerM >= 4
              ? 2.4384 // 8 ft
              : 4.8768 // 16 ft

  const segments = 4
  const segW = stepM * safeMmPerM
  const totalW = segW * segments

  primitives.push({
    kind: 'rect',
    layer: 'A-ANNO-SYMB',
    x,
    y,
    width: totalW,
    height: barH,
    fill: 'none',
    strokeWidthMm: 0.25,
  })

  for (let i = 0; i < segments; i++) {
    const sx = x + i * segW
    if (i % 2 === 0) {
      primitives.push({
        kind: 'rect',
        layer: 'A-ANNO-SYMB',
        x: sx,
        y,
        width: segW,
        height: barH,
        fill: '#0f172a',
        fillOpacity: 0.85,
        strokeWidthMm: 0.15,
      })
    }
    const valLabel =
      unitSystem === 'metric'
        ? `${i * stepM}m`
        : `${Math.round(i * stepM * 3.28084)}'`
    primitives.push({
      kind: 'text',
      layer: 'A-ANNO-TEXT',
      x: sx,
      y: y - 1.2,
      text: valLabel,
      fontSizeMm: 2.1,
      fontFamily: 'mono',
      align: i === 0 ? 'left' : 'center',
      baseline: 'bottom',
    })
  }
  const endLabel =
    unitSystem === 'metric'
      ? `${segments * stepM}m`
      : `${Math.round(segments * stepM * 3.28084)}'`
  primitives.push({
    kind: 'text',
    layer: 'A-ANNO-TEXT',
    x: x + totalW,
    y: y - 1.2,
    text: endLabel,
    fontSizeMm: 2.1,
    fontFamily: 'mono',
    align: 'right',
    baseline: 'bottom',
  })
}

/**
 * Draw an architectural drawing title block under a viewport (circle detail #, bold title, scale).
 */
export function drawViewportTitle(
  primitives: SheetPrimitive[],
  x: number,
  y: number,
  detailNum: string,
  title: string,
  scaleLabel: string,
  widthMm = 95,
): void {
  const r = 4.2
  const cx = x + r
  const cy = y
  primitives.push({
    kind: 'circle',
    layer: 'A-ANNO-SYMB',
    cx,
    cy,
    r,
    fill: 'none',
    strokeWidthMm: 0.35,
  })
  primitives.push({
    kind: 'text',
    layer: 'A-ANNO-TEXT',
    x: cx,
    y: cy,
    text: detailNum,
    fontSizeMm: 3.1,
    fontWeight: 'bold',
    align: 'center',
    baseline: 'middle',
  })
  primitives.push({
    kind: 'line',
    layer: 'A-ANNO-SYMB',
    x1: cx + r,
    y1: cy,
    x2: x + widthMm,
    y2: cy,
    strokeWidthMm: 0.4,
  })
  const maxTitleChars = Math.max(16, Math.floor((widthMm - r * 2 - 4) / (3.4 * 0.62)))
  primitives.push({
    kind: 'text',
    layer: 'A-ANNO-TEXT',
    x: cx + r + 2.4,
    y: cy - 1.2,
    text: truncateText(title.toUpperCase(), maxTitleChars),
    fontSizeMm: 3.4,
    fontWeight: 'bold',
    align: 'left',
    baseline: 'bottom',
  })
  primitives.push({
    kind: 'text',
    layer: 'A-ANNO-TEXT',
    x: cx + r + 2.4,
    y: cy + 1.3,
    text: `SCALE: ${scaleLabel}`,
    fontSizeMm: 2.2,
    fontFamily: 'mono',
    align: 'left',
    baseline: 'top',
  })
}

/**
 * Draw a crisp vector architectural schedule / data table in sheet coordinates.
 */
export function drawArchitecturalTable(params: {
  readonly primitives: SheetPrimitive[]
  readonly x: number
  readonly y: number
  readonly title: string
  readonly columns: ReadonlyArray<{ readonly label: string; readonly widthMm: number; readonly align?: 'left' | 'center' | 'right' }>
  readonly rows: readonly (readonly string[])[]
  readonly rowHeightMm?: number
  readonly fontSizeMm?: number
  readonly maxHeightMm?: number
  readonly layer?: CadLayerId
}): number {
  const {
    primitives,
    x,
    y,
    title,
    columns,
    rows,
    rowHeightMm = 5.4,
    fontSizeMm = 2.1,
    maxHeightMm = 240,
    layer = 'A-ANNO-TEXT',
  } = params

  const totalW = columns.reduce((acc, c) => acc + c.widthMm, 0)
  const titleH = rowHeightMm * 1.25
  const headerH = rowHeightMm * 1.1
  const maxRows = Math.max(1, Math.floor((maxHeightMm - titleH - headerH) / rowHeightMm))
  const hasOverflow = rows.length > maxRows
  // Reserve 1 slot for the overflow footer so table never exceeds `maxHeightMm` even when `maxRows === 1` (`BUG-07` / `R2-OPT-02`)
  const visibleRows = hasOverflow ? rows.slice(0, Math.max(0, maxRows - 1)) : rows
  const overflowCount = Math.max(0, rows.length - visibleRows.length)
  const effectiveRowCount = visibleRows.length + (overflowCount > 0 ? 1 : 0)
  const totalH = titleH + headerH + Math.max(1, effectiveRowCount) * rowHeightMm

  // Outer frame
  primitives.push({
    kind: 'rect',
    layer: 'A-ANNO-TTLB',
    x,
    y,
    width: totalW,
    height: totalH,
    fill: 'none',
    strokeWidthMm: 0.35,
  })
  // Title bar fill
  primitives.push({
    kind: 'rect',
    layer: 'A-ANNO-TTLB',
    x,
    y,
    width: totalW,
    height: titleH,
    fill: '#0f172a',
    fillOpacity: 0.1,
    strokeWidthMm: 0.28,
  })
  const titleFont = fontSizeMm * 1.12
  const maxTitleCols = Math.max(4, Math.floor((totalW - 4.4) / (titleFont * 0.58)))
  primitives.push({
    kind: 'text',
    layer,
    x: x + 2.2,
    y: y + titleH / 2,
    text: truncateText(title.toUpperCase(), maxTitleCols),
    fontSizeMm: titleFont,
    fontWeight: 'bold',
    align: 'left',
    baseline: 'middle',
  })

  // Column header row
  const headerY = y + titleH
  primitives.push({
    kind: 'line',
    layer: 'A-ANNO-TTLB',
    x1: x,
    y1: headerY + headerH,
    x2: x + totalW,
    y2: headerY + headerH,
    strokeWidthMm: 0.3,
  })

  let colX = x
  for (let c = 0; c < columns.length; c++) {
    const col = columns[c]!
    if (c > 0) {
      primitives.push({
        kind: 'line',
        layer: 'A-ANNO-TTLB',
        x1: colX,
        y1: headerY,
        x2: colX,
        y2: y + totalH,
        strokeWidthMm: 0.16,
      })
    }
    const maxChars = Math.max(1, Math.floor(Math.max(0, col.widthMm - 2.8) / (fontSizeMm * 0.9 * 0.58)))
    const tx = col.align === 'right' ? colX + col.widthMm - 1.4 : col.align === 'center' ? colX + col.widthMm / 2 : colX + 1.4
    primitives.push({
      kind: 'text',
      layer,
      x: tx,
      y: headerY + headerH / 2,
      text: truncateText(col.label.toUpperCase(), maxChars),
      fontSizeMm: fontSizeMm * 0.9,
      fontWeight: 'bold',
      align: col.align ?? 'left',
      baseline: 'middle',
    })
    colX += col.widthMm
  }

  // Body rows
  const bodyStartY = headerY + headerH
  if (rows.length === 0) {
    primitives.push({
      kind: 'text',
      layer,
      x: x + totalW / 2,
      y: bodyStartY + rowHeightMm / 2,
      text: 'NONE IN MODEL',
      fontSizeMm,
      align: 'center',
      baseline: 'middle',
    })
    return totalH
  }

  for (let r = 0; r < visibleRows.length; r++) {
    const ry = bodyStartY + r * rowHeightMm
    if (r > 0) {
      primitives.push({
        kind: 'line',
        layer: 'A-ANNO-TTLB',
        x1: x,
        y1: ry,
        x2: x + totalW,
        y2: ry,
        strokeWidthMm: 0.12,
      })
    }
    const row = visibleRows[r]!
    let cx = x
    for (let c = 0; c < columns.length; c++) {
      const col = columns[c]!
      const maxChars = Math.max(1, Math.floor(Math.max(0, col.widthMm - 2.8) / (fontSizeMm * 0.6)))
      const tx = col.align === 'right' ? cx + col.widthMm - 1.4 : col.align === 'center' ? cx + col.widthMm / 2 : cx + 1.4
      primitives.push({
        kind: 'text',
        layer,
        x: tx,
        y: ry + rowHeightMm / 2,
        text: truncateText(row[c] ?? '', maxChars),
        fontSizeMm,
        fontFamily: 'mono',
        align: col.align ?? 'left',
        baseline: 'middle',
      })
      cx += col.widthMm
    }
  }

  if (overflowCount > 0) {
    const ry = bodyStartY + visibleRows.length * rowHeightMm
    primitives.push({
      kind: 'line',
      layer: 'A-ANNO-TTLB',
      x1: x,
      y1: ry,
      x2: x + totalW,
      y2: ry,
      strokeWidthMm: 0.14,
    })
    const footerFont = fontSizeMm * 0.85
    const maxFooterCols = Math.max(4, Math.floor((totalW - 4.0) / (footerFont * 0.6)))
    primitives.push({
      kind: 'text',
      layer,
      x: x + 2,
      y: ry + rowHeightMm / 2,
      text: truncateText(
        `+ ${overflowCount} ADDITIONAL ROWS (EXPORT CSV FOR FULL SCHEDULE)`,
        maxFooterCols,
      ),
      fontSizeMm: footerFont,
      fontFamily: 'mono',
      align: 'left',
      baseline: 'middle',
    })
  }

  return totalH
}

export function collectLayersUsed(primitives: readonly SheetPrimitive[]): CadLayerId[] {
  const seen = new Set<CadLayerId>()
  for (const prim of primitives) seen.add(prim.layer)
  return [...seen]
}
