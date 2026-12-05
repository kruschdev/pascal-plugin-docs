/**
 * Sheet A4.01 — Architectural Schedules & Graphical Door/Window Elevation Legends
 * (`src/docs/sheets/schedules-sheet.ts`).
 *
 * Compiles Door Schedule (with rough openings), Window Schedule (with IRC R310.1 egress check),
 * Room Finish Schedule, Consolidated CSI Manufacturer SKU Schedule, and scaled orthographic
 * Graphical Door & Window Elevation Legends with NCS hinge/slide/mullion/egress symbolism.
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
  DocumentSchedules,
  ExtractedBuildingModel,
  ExtractedOpening,
  SheetDocument,
  SheetPrimitive,
  UnitSystem,
} from '../types'
import { formatArea, formatDimension, formatOpeningSize } from '../units'

type OpeningLegendGroup = {
  readonly kind: 'door' | 'window'
  readonly marks: readonly string[]
  readonly widthM: number
  readonly heightM: number
  readonly openingSubType: string
  readonly leafCount: number
  readonly columnSplits: number
  readonly rowSplits: number
  readonly egressCompliant: boolean | null
}

function summarizeMarks(marks: readonly string[]): string {
  if (marks.length === 0) return ''
  if (marks.length <= 2) return marks.join(',')
  // Only collapse into range notation when marks form a strictly contiguous sequence (`P2-BUG-04`)
  const parsed = marks.map((m) => /^([A-Za-z]+)(\d+)$/.exec(m))
  if (
    parsed.every((p) => p !== null && p[1] === parsed[0]![1]) &&
    parsed.every((p, i) => i === 0 || Number(p![2]) === Number(parsed[i - 1]![2]) + 1)
  ) {
    return `${marks[0]}-${marks[marks.length - 1]}`
  }
  return marks.length <= 4 ? marks.join(',') : `${marks[0]},${marks[1]} +${marks.length - 2}`
}

function shortSubTypeLabel(kind: 'door' | 'window', raw: string, egress: boolean | null): string {
  const lower = raw.toLowerCase()
  let base: string
  if (kind === 'door') {
    if (/garage|overhead|sectional|rollup/i.test(lower)) base = 'GARAGE'
    else if (/sliding|gliding/i.test(lower)) base = 'SLIDER'
    else if (/french/i.test(lower)) base = 'FRENCH'
    else if (/pocket/i.test(lower)) base = 'POCKET'
    else if (/bifold|bi[\s_-]*fold/i.test(lower)) base = 'BIFOLD'
    else if (/cased/i.test(lower)) base = 'CASED'
    else if (/double/i.test(lower)) base = 'DOUBLE'
    else base = 'SWING'
  } else {
    if (/double[\s_-]*hung/i.test(lower)) base = 'DBL HUNG'
    else if (/single[\s_-]*hung|(?:^|[^a-z])hung(?:$|[^a-z])/i.test(lower)) base = 'SGL HUNG'
    else if (/casement/i.test(lower)) base = 'CASEMENT'
    else if (/sliding|slider|gliding/i.test(lower)) base = 'SLIDER'
    else if (/awning/i.test(lower)) base = 'AWNING'
    else if (/hopper/i.test(lower)) base = 'HOPPER'
    else if (/fixed|picture|clerestory|transom/i.test(lower)) base = 'FIXED'
    else base = raw.toUpperCase()
    if (egress === true) return `${base} EGR`
    if (egress === false) return `${base} !EGR`
  }
  return base
}

function groupOpeningsForLegend(
  openings: readonly ExtractedOpening[],
  kind: 'door' | 'window',
): OpeningLegendGroup[] {
  const map = new Map<
    string,
    {
      marks: string[]
      widthM: number
      heightM: number
      openingSubType: string
      leafCount: number
      columnSplits: number
      rowSplits: number
      egressCompliant: boolean | null
    }
  >()
  for (const op of openings) {
    const wKey = Math.round(op.widthM * 100)
    const hKey = Math.round(op.heightM * 100)
    const subKey = op.openingSubType.trim().toLowerCase()
    const key =
      kind === 'door'
        ? `${subKey}|${wKey}|${hKey}|${op.leafCount}`
        : `${subKey}|${wKey}|${hKey}|${op.columnSplits}x${op.rowSplits}|${op.egressCompliant === true ? 'P' : op.egressCompliant === false ? 'F' : 'N'}`
    const cur = map.get(key)
    if (cur) {
      cur.marks.push(op.mark)
    } else {
      map.set(key, {
        marks: [op.mark],
        widthM: op.widthM,
        heightM: op.heightM,
        openingSubType: op.openingSubType,
        leafCount: op.leafCount,
        columnSplits: op.columnSplits,
        rowSplits: op.rowSplits,
        egressCompliant: op.egressCompliant,
      })
    }
  }
  return [...map.values()].map((g) => ({ kind, ...g }))
}

function drawDoorElevationGraphic(
  primitives: SheetPrimitive[],
  x: number,
  y: number,
  w: number,
  h: number,
  group: OpeningLegendGroup,
): void {
  const lower = group.openingSubType.toLowerCase()
  const isGarage = /garage|overhead|sectional|rollup/i.test(lower)
  const isSliding = /sliding|gliding/i.test(lower)
  const isFrench = /french/i.test(lower)
  const isPocket = /pocket/i.test(lower)
  const isBifold = /bifold|bi[\s_-]*fold/i.test(lower)
  const isCased = /cased/i.test(lower)
  const isDouble =
    !isGarage &&
    !isCased &&
    !isPocket &&
    !isBifold &&
    (group.leafCount >= 2 || /double/i.test(lower) || isFrench || isSliding)

  const frameT = Math.max(0.55, Math.min(1.4, w * 0.06))

  // Outer door frame
  primitives.push({
    kind: 'rect',
    layer: 'A-DOOR',
    x,
    y,
    width: w,
    height: h,
    fill: '#ffffff',
    fillOpacity: 0.7,
    strokeWidthMm: 0.28,
  })

  if (isCased) {
    primitives.push({
      kind: 'rect',
      layer: 'A-DOOR',
      x: x + frameT,
      y: y + frameT,
      width: Math.max(0.5, w - frameT * 2),
      height: Math.max(0.5, h - frameT),
      fill: 'none',
      strokeWidthMm: 0.16,
    })
    return
  }

  const ix = x + frameT
  const iy = y + frameT
  const iw = Math.max(1, w - frameT * 2)
  const ih = Math.max(1, h - frameT)

  primitives.push({
    kind: 'rect',
    layer: 'A-DOOR',
    x: ix,
    y: iy,
    width: iw,
    height: ih,
    fill: 'none',
    strokeWidthMm: 0.18,
  })

  if (isGarage) {
    const panels = 4
    for (let p = 1; p < panels; p++) {
      const py = iy + (ih * p) / panels
      primitives.push({
        kind: 'line',
        layer: 'A-DOOR',
        x1: ix,
        y1: py,
        x2: ix + iw,
        y2: py,
        strokeWidthMm: 0.16,
      })
    }
    // Top-panel glazing lites
    const liteCount = w >= 22 ? 4 : 3
    const litePad = iw * 0.06
    const liteW = (iw - litePad * (liteCount + 1)) / liteCount
    const liteH = (ih / panels) * 0.52
    const liteY = iy + (ih / panels) * 0.24
    for (let l = 0; l < liteCount; l++) {
      primitives.push({
        kind: 'rect',
        layer: 'A-GLAZ',
        x: ix + litePad + l * (liteW + litePad),
        y: liteY,
        width: Math.max(0.5, liteW),
        height: Math.max(0.5, liteH),
        fill: '#bae6fd',
        fillOpacity: 0.22,
        strokeWidthMm: 0.14,
      })
    }
    return
  }

  if (isSliding) {
    const midX = ix + iw / 2
    primitives.push({
      kind: 'line',
      layer: 'A-DOOR',
      x1: midX,
      y1: iy,
      x2: midX,
      y2: iy + ih,
      strokeWidthMm: 0.24,
    })
    const stile = Math.max(0.5, iw * 0.06)
    for (const side of [0, 1] as const) {
      const lx = ix + side * (iw / 2) + stile
      const lw = Math.max(0.6, iw / 2 - stile * 2)
      primitives.push({
        kind: 'rect',
        layer: 'A-GLAZ',
        x: lx,
        y: iy + stile,
        width: lw,
        height: Math.max(0.8, ih - stile * 2),
        fill: '#bae6fd',
        fillOpacity: 0.2,
        strokeWidthMm: 0.15,
      })
    }
    // Horizontal slide arrow on operable right leaf
    const ay = iy + ih * 0.5
    const ax1 = midX + iw * 0.12
    const ax2 = midX + iw * 0.36
    primitives.push({
      kind: 'line',
      layer: 'A-DOOR',
      x1: ax1,
      y1: ay,
      x2: ax2,
      y2: ay,
      strokeWidthMm: 0.16,
    })
    primitives.push({
      kind: 'polyline',
      layer: 'A-DOOR',
      points: [
        [ax1 + 1.1, ay - 0.8],
        [ax1, ay],
        [ax1 + 1.1, ay + 0.8],
      ],
      fill: 'none',
      strokeWidthMm: 0.16,
    })
    return
  }

  if (isDouble) {
    const midX = ix + iw / 2
    primitives.push({
      kind: 'line',
      layer: 'A-DOOR',
      x1: midX,
      y1: iy,
      x2: midX,
      y2: iy + ih,
      strokeWidthMm: 0.24,
    })
    const leafW = iw / 2
    const pad = Math.max(0.5, leafW * 0.14)
    for (const side of [0, 1] as const) {
      const lx = ix + side * leafW
      if (isFrench) {
        const gx = lx + pad
        const gw = Math.max(0.5, leafW - pad * 2)
        const gy = iy + pad
        const gh = Math.max(0.8, ih - pad * 2.2)
        primitives.push({
          kind: 'rect',
          layer: 'A-GLAZ',
          x: gx,
          y: gy,
          width: gw,
          height: gh,
          fill: '#bae6fd',
          fillOpacity: 0.2,
          strokeWidthMm: 0.14,
        })
        for (let r = 1; r <= 2; r++) {
          primitives.push({
            kind: 'line',
            layer: 'A-GLAZ',
            x1: gx,
            y1: gy + (gh * r) / 3,
            x2: gx + gw,
            y2: gy + (gh * r) / 3,
            strokeWidthMm: 0.1,
          })
        }
      } else {
        // Raised top & bottom panels per leaf
        primitives.push({
          kind: 'rect',
          layer: 'A-DOOR',
          x: lx + pad,
          y: iy + pad,
          width: Math.max(0.4, leafW - pad * 2),
          height: Math.max(0.5, ih * 0.44 - pad),
          fill: 'none',
          strokeWidthMm: 0.12,
        })
        primitives.push({
          kind: 'rect',
          layer: 'A-DOOR',
          x: lx + pad,
          y: iy + ih * 0.54,
          width: Math.max(0.4, leafW - pad * 2),
          height: Math.max(0.5, ih * 0.38 - pad),
          fill: 'none',
          strokeWidthMm: 0.12,
        })
      }
      // NCS dashed hinge triangle pointing to outer jamb hinge
      const hingeX = side === 0 ? lx : lx + leafW
      const latchX = midX
      primitives.push({
        kind: 'polyline',
        layer: 'A-DOOR',
        points: [
          [latchX, iy],
          [hingeX, iy + ih / 2],
          [latchX, iy + ih],
        ],
        fill: 'none',
        strokeWidthMm: 0.12,
        lineStyle: 'dashed',
      })
      // Lever handle dot near astragal
      primitives.push({
        kind: 'circle',
        layer: 'A-DOOR',
        cx: side === 0 ? midX - Math.max(0.55, leafW * 0.14) : midX + Math.max(0.55, leafW * 0.14),
        cy: iy + ih * 0.52,
        r: Math.max(0.28, Math.min(0.55, leafW * 0.05)),
        fill: '#1e293b',
        strokeWidthMm: 0.12,
      })
    }
    return
  }

  // Single-leaf door (hinged, pocket, or bifold)
  const pad = Math.max(0.55, iw * 0.14)
  primitives.push({
    kind: 'rect',
    layer: 'A-DOOR',
    x: ix + pad,
    y: iy + pad,
    width: Math.max(0.5, iw - pad * 2),
    height: Math.max(0.6, ih * 0.44 - pad),
    fill: 'none',
    strokeWidthMm: 0.12,
  })
  primitives.push({
    kind: 'rect',
    layer: 'A-DOOR',
    x: ix + pad,
    y: iy + ih * 0.54,
    width: Math.max(0.5, iw - pad * 2),
    height: Math.max(0.6, ih * 0.38 - pad),
    fill: 'none',
    strokeWidthMm: 0.12,
  })
  if (isPocket) {
    const ay = iy + ih * 0.5
    primitives.push({
      kind: 'line',
      layer: 'A-DOOR',
      x1: ix + iw * 0.2,
      y1: ay,
      x2: ix + iw * 0.8,
      y2: ay,
      strokeWidthMm: 0.15,
      lineStyle: 'dashed',
    })
    primitives.push({
      kind: 'polyline',
      layer: 'A-DOOR',
      points: [
        [ix + iw * 0.68, ay - 0.8],
        [ix + iw * 0.8, ay],
        [ix + iw * 0.68, ay + 0.8],
      ],
      fill: 'none',
      strokeWidthMm: 0.15,
    })
  } else if (isBifold) {
    const midX = ix + iw / 2
    primitives.push({
      kind: 'line',
      layer: 'A-DOOR',
      x1: midX,
      y1: iy,
      x2: midX,
      y2: iy + ih,
      strokeWidthMm: 0.16,
    })
    primitives.push({
      kind: 'polyline',
      layer: 'A-DOOR',
      points: [
        [ix, iy],
        [midX, iy + ih / 2],
        [ix, iy + ih],
      ],
      fill: 'none',
      strokeWidthMm: 0.12,
      lineStyle: 'dashed',
    })
  } else {
    // Standard single-swing NCS hinge-side dashed triangle + lever
    primitives.push({
      kind: 'polyline',
      layer: 'A-DOOR',
      points: [
        [ix + iw, iy],
        [ix, iy + ih / 2],
        [ix + iw, iy + ih],
      ],
      fill: 'none',
      strokeWidthMm: 0.12,
      lineStyle: 'dashed',
    })
    primitives.push({
      kind: 'circle',
      layer: 'A-DOOR',
      cx: ix + iw - Math.max(0.6, iw * 0.12),
      cy: iy + ih * 0.52,
      r: Math.max(0.28, Math.min(0.55, iw * 0.05)),
      fill: '#1e293b',
      strokeWidthMm: 0.12,
    })
  }
}

function drawWindowElevationGraphic(
  primitives: SheetPrimitive[],
  x: number,
  y: number,
  w: number,
  h: number,
  group: OpeningLegendGroup,
): void {
  const lower = group.openingSubType.toLowerCase()
  const isSlider = /sliding|slider|gliding/i.test(lower)
  const isHung = /(?:^|[^a-z])(?:(?:double|single)[\s_-]*hung|hung)(?:$|[^a-z])/i.test(lower)
  const isCasement = /casement/i.test(lower)
  const isAwning = /awning/i.test(lower)
  const isHopper = /hopper/i.test(lower)
  const isFixed = /fixed|picture|clerestory|transom/i.test(lower)

  const frameT = Math.max(0.5, Math.min(1.25, Math.min(w, h) * 0.08))

  // Outer window frame
  primitives.push({
    kind: 'rect',
    layer: 'A-GLAZ',
    x,
    y,
    width: w,
    height: h,
    fill: '#ffffff',
    fillOpacity: 0.75,
    strokeWidthMm: 0.28,
  })
  // Protruding sill bar
  const sillExt = Math.max(0.6, frameT * 0.9)
  primitives.push({
    kind: 'rect',
    layer: 'A-GLAZ',
    x: x - sillExt,
    y: y + h,
    width: w + sillExt * 2,
    height: Math.max(0.55, frameT * 0.8),
    fill: '#ffffff',
    fillOpacity: 0.85,
    strokeWidthMm: 0.22,
  })

  const gx = x + frameT
  const gy = y + frameT
  const gw = Math.max(0.8, w - frameT * 2)
  const gh = Math.max(0.8, h - frameT * 2)

  // Glazing pane fill
  primitives.push({
    kind: 'rect',
    layer: 'A-GLAZ',
    x: gx,
    y: gy,
    width: gw,
    height: gh,
    fill: '#bae6fd',
    fillOpacity: 0.2,
    strokeWidthMm: 0.16,
  })

  // Column mullions
  const cols = Math.max(isSlider ? 2 : 1, Math.round(group.columnSplits || 1))
  for (let c = 1; c < cols; c++) {
    const mx = gx + (gw * c) / cols
    primitives.push({
      kind: 'line',
      layer: 'A-GLAZ',
      x1: mx,
      y1: gy,
      x2: mx,
      y2: gy + gh,
      strokeWidthMm: 0.18,
    })
  }
  // Row mullions / meeting rail
  const rows = Math.max(isHung ? 2 : 1, Math.round(group.rowSplits || 1))
  for (let r = 1; r < rows; r++) {
    const my = gy + (gh * r) / rows
    primitives.push({
      kind: 'line',
      layer: 'A-GLAZ',
      x1: gx,
      y1: my,
      x2: gx + gw,
      y2: my,
      strokeWidthMm: isHung && r === Math.floor(rows / 2) ? 0.26 : 0.16,
    })
  }

  // Operability symbolism
  if (isCasement) {
    const paneW = gw / cols
    for (let c = 0; c < cols; c++) {
      const px = gx + c * paneW
      const hingeLeft = c % 2 === 0
      primitives.push({
        kind: 'polyline',
        layer: 'A-GLAZ',
        points: hingeLeft
          ? [
              [px + paneW, gy],
              [px, gy + gh / 2],
              [px + paneW, gy + gh],
            ]
          : [
              [px, gy],
              [px + paneW, gy + gh / 2],
              [px, gy + gh],
            ],
        fill: 'none',
        strokeWidthMm: 0.12,
        lineStyle: 'dashed',
      })
    }
  } else if (isAwning || isHopper) {
    primitives.push({
      kind: 'polyline',
      layer: 'A-GLAZ',
      points: isAwning
        ? [
            [gx, gy + gh],
            [gx + gw / 2, gy],
            [gx + gw, gy + gh],
          ]
        : [
            [gx, gy],
            [gx + gw / 2, gy + gh],
            [gx + gw, gy],
          ],
      fill: 'none',
      strokeWidthMm: 0.12,
      lineStyle: 'dashed',
    })
  } else if (isSlider) {
    const ay = gy + gh * 0.5
    const ax1 = gx + gw * 0.58
    const ax2 = gx + gw * 0.86
    primitives.push({
      kind: 'line',
      layer: 'A-GLAZ',
      x1: ax1,
      y1: ay,
      x2: ax2,
      y2: ay,
      strokeWidthMm: 0.14,
    })
    primitives.push({
      kind: 'polyline',
      layer: 'A-GLAZ',
      points: [
        [ax1 + 0.9, ay - 0.65],
        [ax1, ay],
        [ax1 + 0.9, ay + 0.65],
      ],
      fill: 'none',
      strokeWidthMm: 0.14,
    })
  } else if (isHung) {
    // Upward arrow on lower sash indicating vertical operation
    const ax = gx + gw * 0.5
    const ay1 = gy + gh * 0.84
    const ay2 = gy + gh * 0.6
    primitives.push({
      kind: 'line',
      layer: 'A-GLAZ',
      x1: ax,
      y1: ay1,
      x2: ax,
      y2: ay2,
      strokeWidthMm: 0.13,
    })
    primitives.push({
      kind: 'polyline',
      layer: 'A-GLAZ',
      points: [
        [ax - 0.65, ay2 + 0.85],
        [ax, ay2],
        [ax + 0.65, ay2 + 0.85],
      ],
      fill: 'none',
      strokeWidthMm: 0.13,
    })
  } else if (isFixed) {
    // Diagonal glazing sheen lines (`//`)
    const cx = gx + gw * 0.5
    const cy = gy + gh * 0.5
    const s = Math.min(gw, gh) * 0.18
    primitives.push({
      kind: 'line',
      layer: 'A-GLAZ',
      x1: cx - s,
      y1: cy + s * 0.6,
      x2: cx + s * 0.4,
      y2: cy - s * 0.8,
      strokeWidthMm: 0.12,
    })
    primitives.push({
      kind: 'line',
      layer: 'A-GLAZ',
      x1: cx - s * 0.3,
      y1: cy + s * 0.9,
      x2: cx + s * 1.1,
      y2: cy - s * 0.5,
      strokeWidthMm: 0.12,
    })
  }
}

function drawOpeningElevationLegendBox(params: {
  readonly primitives: SheetPrimitive[]
  readonly kind: 'door' | 'window'
  readonly groups: readonly OpeningLegendGroup[]
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly unitSystem: UnitSystem
  readonly compact: boolean
}): void {
  const { primitives, kind, groups, x, y, width, height, unitSystem, compact } = params
  if (groups.length === 0 || width < 36 || height < 30) return

  const headerH = compact ? 5.8 : 7.5
  const titleFont = compact ? 1.85 : 2.35
  const dimFont = compact ? 1.45 : 1.75
  const subFont = compact ? 1.3 : 1.55
  const tagR = compact ? 2.1 : 2.65

  // Outer panel container
  primitives.push({
    kind: 'rect',
    layer: 'A-ANNO-TTLB',
    x,
    y,
    width,
    height,
    fill: 'none',
    strokeWidthMm: 0.25,
  })
  // Header strip
  primitives.push({
    kind: 'rect',
    layer: 'A-ANNO-TTLB',
    x,
    y,
    width,
    height: headerH,
    fill: '#0f172a',
    fillOpacity: 0.08,
    strokeWidthMm: 0.2,
  })

  const topReserve = headerH + tagR * 2 + (compact ? 2.4 : 3.4)
  const bottomReserve = compact ? 7.8 : 10.6
  const availDrawH = Math.max(10, height - topReserve - bottomReserve)
  const maxOpeningH = Math.max(1.0, ...groups.map((g) => g.heightM))
  const mmPerM = Math.min(availDrawH / maxOpeningH, compact ? 15 : 24)

  const cellGap = compact ? 2.6 : 4.2
  const innerPadX = compact ? 2.6 : 4.0
  const maxInnerW = width - innerPadX * 2
  const minCellW = compact ? 17.5 : 23.5

  // Pack as many opening types horizontally as fit cleanly without label overlap
  const visibleItems: Array<{ group: OpeningLegendGroup; drawW: number; drawH: number; cellW: number }> = []
  let usedW = 0
  for (const g of groups) {
    const drawW = Math.max(compact ? 4.5 : 6.5, Math.min(maxInnerW * 0.45, g.widthM * mmPerM))
    const drawH = Math.max(compact ? 6.0 : 8.5, Math.min(availDrawH, g.heightM * mmPerM))
    const cellW = Math.max(minCellW, drawW + (compact ? 3.5 : 5.5))
    const nextW = visibleItems.length === 0 ? cellW : usedW + cellGap + cellW
    if (nextW > maxInnerW && visibleItems.length > 0) break
    if (nextW > maxInnerW) {
      // Single ultra-wide door (e.g. double garage on ISO_A3): clamp to box width
      const clampedW = Math.max(10, maxInnerW)
      visibleItems.push({ group: g, drawW: Math.min(drawW, clampedW - 4), drawH, cellW: clampedW })
      usedW = clampedW
      break
    }
    visibleItems.push({ group: g, drawW, drawH, cellW })
    usedW = nextW
  }

  const hiddenCount = groups.length - visibleItems.length
  const titleBase =
    kind === 'door'
      ? `DOOR ELEVATION LEGEND (${groups.length} TYPE${groups.length === 1 ? '' : 'S'})`
      : `WINDOW ELEVATION LEGEND (${groups.length} TYPE${groups.length === 1 ? '' : 'S'})`
  const titleMaxChars = Math.max(16, Math.floor((width * (hiddenCount > 0 ? 0.64 : 0.94)) / (titleFont * 0.6)))
  primitives.push({
    kind: 'text',
    layer: 'A-ANNO-TEXT',
    x: x + 2.4,
    y: y + headerH / 2,
    text: truncateText(titleBase, titleMaxChars),
    fontSizeMm: titleFont,
    fontWeight: 'bold',
    align: 'left',
    baseline: 'middle',
  })
  if (hiddenCount > 0) {
    primitives.push({
      kind: 'text',
      layer: 'A-ANNO-NOTE',
      x: x + width - 2.4,
      y: y + headerH / 2,
      text: `+${hiddenCount} MORE (SEE SCHED.)`,
      fontSizeMm: titleFont * 0.82,
      fontFamily: 'mono',
      align: 'right',
      baseline: 'middle',
    })
  }

  // Center the opening elevation band vertically inside the legend box so badge <-> graphic <-> dimensions stay tightly paired
  const maxActualDrawH = Math.max(compact ? 6.0 : 8.5, ...visibleItems.map((it) => it.drawH))
  const tagSpan = tagR * 2 + (compact ? 2.0 : 2.8)
  const labelSpan = compact ? 6.4 : 8.6
  const totalContentH = tagSpan + maxActualDrawH + labelSpan
  const contentTopY = y + headerH + Math.max(1.2, (height - headerH - totalContentH) / 2)
  const headDatumY = contentTopY + tagSpan
  const datumY = headDatumY + maxActualDrawH

  if (kind === 'door') {
    primitives.push({
      kind: 'line',
      layer: 'A-ANNO-DIMS',
      x1: x + innerPadX,
      y1: datumY,
      x2: x + width - innerPadX,
      y2: datumY,
      strokeWidthMm: 0.22,
    })
  } else {
    primitives.push({
      kind: 'line',
      layer: 'A-ANNO-DIMS',
      x1: x + innerPadX,
      y1: headDatumY,
      x2: x + width - innerPadX,
      y2: headDatumY,
      strokeWidthMm: 0.16,
      lineStyle: 'dashed',
    })
  }

  let curX = x + innerPadX + Math.max(0, (maxInnerW - usedW) / 2)
  for (const item of visibleItems) {
    const cx = curX + item.cellW / 2
    const gx = cx - item.drawW / 2
    const gy = kind === 'door' ? datumY - item.drawH : headDatumY

    if (kind === 'door') {
      drawDoorElevationGraphic(primitives, gx, gy, item.drawW, item.drawH, item.group)
    } else {
      drawWindowElevationGraphic(primitives, gx, gy, item.drawW, item.drawH, item.group)
    }

    // Mark badge strictly centered just above the opening head
    const markStr = summarizeMarks(item.group.marks)
    const tagCy = contentTopY + tagR + (compact ? 0.6 : 0.9)
    const maxTagChars = Math.max(2, Math.floor((item.cellW - 1.2) / (dimFont * 0.6)))
    const safeMark = truncateText(markStr, maxTagChars)
    if (safeMark.length <= 3) {
      if (kind === 'door') {
        primitives.push({
          kind: 'circle',
          layer: 'A-DOOR',
          cx,
          cy: tagCy,
          r: tagR,
          fill: '#ffffff',
          fillOpacity: 0.9,
          strokeWidthMm: 0.2,
        })
      } else {
        primitives.push({
          kind: 'polyline',
          layer: 'A-GLAZ',
          points: [
            [cx - tagR * 1.15, tagCy],
            [cx - tagR * 0.58, tagCy - tagR * 0.9],
            [cx + tagR * 0.58, tagCy - tagR * 0.9],
            [cx + tagR * 1.15, tagCy],
            [cx + tagR * 0.58, tagCy + tagR * 0.9],
            [cx - tagR * 0.58, tagCy + tagR * 0.9],
          ],
          closed: true,
          fill: '#ffffff',
          fillOpacity: 0.9,
          strokeWidthMm: 0.2,
        })
      }
    } else {
      const pillW = Math.min(item.cellW - 1.4, safeMark.length * dimFont * 0.62 + 2.4)
      primitives.push({
        kind: 'rect',
        layer: kind === 'door' ? 'A-DOOR' : 'A-GLAZ',
        x: cx - pillW / 2,
        y: tagCy - tagR * 0.8,
        width: pillW,
        height: tagR * 1.6,
        fill: '#ffffff',
        fillOpacity: 0.9,
        strokeWidthMm: 0.18,
      })
    }
    primitives.push({
      kind: 'text',
      layer: 'A-ANNO-TEXT',
      x: cx,
      y: tagCy,
      text: safeMark,
      fontSizeMm: dimFont,
      fontWeight: 'bold',
      align: 'center',
      baseline: 'middle',
    })

    // Dimension & subtype lines below datum, clamped strictly inside cell width
    const dimText = formatOpeningSize(item.group.widthM, item.group.heightM, unitSystem)
    const maxDimChars = Math.max(6, Math.floor((item.cellW - 1.2) / (dimFont * 0.62)))
    const dimY = datumY + (compact ? 2.4 : 3.2)
    primitives.push({
      kind: 'text',
      layer: 'A-ANNO-DIMS',
      x: cx,
      y: dimY,
      text: truncateText(dimText, maxDimChars),
      fontSizeMm: dimFont,
      fontFamily: 'mono',
      align: 'center',
      baseline: 'middle',
    })

    const subText = shortSubTypeLabel(kind, item.group.openingSubType, item.group.egressCompliant)
    const maxSubChars = Math.max(5, Math.floor((item.cellW - 1.2) / (subFont * 0.6)))
    const subY = dimY + (compact ? 2.7 : 3.6)
    if (subY + subFont * 0.5 < y + height - 0.6) {
      primitives.push({
        kind: 'text',
        layer: 'A-ANNO-TEXT',
        x: cx,
        y: subY,
        text: truncateText(subText, maxSubChars),
        fontSizeMm: subFont,
        align: 'center',
        baseline: 'middle',
      })
    }

    curX += item.cellW + cellGap
  }
}

export function buildSchedulesSheet(params: {
  readonly model: ExtractedBuildingModel
  readonly schedules: DocumentSchedules
  readonly sheetIndexPos: number
  readonly sheetCount: number
}): SheetDocument {
  const { model, schedules, sheetIndexPos, sheetCount } = params
  const { config } = model
  const { layout, primitives } = buildSheetFrameAndTitleBlock({
    config,
    sheetId: 'A4.01',
    title: 'Architectural Schedules',
    subtitle: 'Door & Window Schedules, Graphical Opening Legends, Room Finishes & CSI SKUs',
    scaleLabel: 'N.T.S.',
    sheetIndexPos,
    sheetCount,
  })

  const area = layout.drawArea
  const compact = layout.heightMm < 320
  const gap = compact ? 5 : 8.5
  const colW = (area.width - gap) / 2
  const leftX = area.x
  const rightX = area.x + colW + gap
  const rowH = compact ? 4.2 : 5.4
  const fontSz = compact ? 1.6 : 2.0

  // Deduplicate graphical door & window elevation groups across all levels
  const allDoors = model.levels.flatMap((l) => l.doors)
  const allWindows = model.levels.flatMap((l) => l.windows)
  const doorGroups = groupOpeningsForLegend(allDoors, 'door')
  const windowGroups = groupOpeningsForLegend(allWindows, 'window')
  const hasLegends = doorGroups.length > 0 || windowGroups.length > 0

  // Reserve lower band for Graphical Opening Elevation Legends when doors or windows exist
  const legendBandH = hasLegends ? Math.min(compact ? 74 : 132, Math.max(compact ? 54 : 88, area.height * 0.28)) : 0
  const tablesMaxH = hasLegends ? area.height - legendBandH - gap : area.height

  // 1. Top-Left: Door Schedule
  const doorRows = schedules.doors.map((d) => [
    d.mark,
    d.level,
    d.room,
    formatOpeningSize(d.widthM, d.heightM, config.unitSystem),
    formatOpeningSize(d.roughWidthM, d.roughHeightM, config.unitSystem),
    `${d.location.slice(0, 3)} / ${d.doorType}`,
  ])
  const doorH = drawArchitecturalTable({
    primitives,
    x: leftX,
    y: area.y,
    title: `Door Schedule (${schedules.doors.length} Units)`,
    columns: [
      { label: 'Mark', widthMm: colW * 0.09, align: 'center' },
      { label: 'Level', widthMm: colW * 0.14, align: 'left' },
      { label: 'Room', widthMm: colW * 0.19, align: 'left' },
      { label: 'Size (W x H)', widthMm: colW * 0.2, align: 'center' },
      { label: 'Rough Opening', widthMm: colW * 0.2, align: 'center' },
      { label: 'Type', widthMm: colW * 0.18, align: 'left' },
    ],
    rows: doorRows,
    rowHeightMm: rowH,
    fontSizeMm: fontSz,
    maxHeightMm: tablesMaxH * 0.48,
  })

  // 2. Mid-Left: Window Schedule (with IRC R310.1 Egress status)
  const winY = area.y + doorH + gap
  const winAvailH = area.y + tablesMaxH - winY
  if (winAvailH >= 24) {
    const winRows = schedules.windows.map((w) => [
      w.mark,
      w.room,
      formatOpeningSize(w.widthM, w.heightM, config.unitSystem),
      formatDimension(w.sillM, config.unitSystem, { precisionDenom: 2, metricSuffix: true }),
      formatDimension(w.headM, config.unitSystem, { precisionDenom: 2, metricSuffix: true }),
      w.windowType,
      w.egressStatus,
    ])
    drawArchitecturalTable({
      primitives,
      x: leftX,
      y: winY,
      title: `Window Schedule & IRC R310 Egress (${schedules.windows.length} Units)`,
      columns: [
        { label: 'Mark', widthMm: colW * 0.09, align: 'center' },
        { label: 'Room', widthMm: colW * 0.19, align: 'left' },
        { label: 'Size (W x H)', widthMm: colW * 0.21, align: 'center' },
        { label: 'Sill', widthMm: colW * 0.11, align: 'right' },
        { label: 'Head', widthMm: colW * 0.11, align: 'right' },
        { label: 'Type', widthMm: colW * 0.17, align: 'left' },
        { label: 'Egress', widthMm: colW * 0.12, align: 'center' },
      ],
      rows: winRows,
      rowHeightMm: rowH,
      fontSizeMm: fontSz,
      maxHeightMm: winAvailH,
    })
  }

  // 3. Top-Right: Room Finish Schedule
  const roomRows = schedules.rooms.map((r) => [
    r.number,
    r.name,
    formatArea(r.areaM2, config.unitSystem),
    formatDimension(r.ceilingHeightM, config.unitSystem, { precisionDenom: 2, metricSuffix: true }),
    r.floorFinish,
    r.wallFinish,
    r.ceilingFinish,
  ])
  const roomH = drawArchitecturalTable({
    primitives,
    x: rightX,
    y: area.y,
    title: `Room Finish Schedule (${schedules.rooms.length} Spaces)`,
    columns: [
      { label: 'No.', widthMm: colW * 0.08, align: 'center' },
      { label: 'Room Name', widthMm: colW * 0.19, align: 'left' },
      { label: 'Area', widthMm: colW * 0.12, align: 'right' },
      { label: 'Clg Ht', widthMm: colW * 0.1, align: 'right' },
      { label: 'Floor', widthMm: colW * 0.17, align: 'left' },
      { label: 'Walls', widthMm: colW * 0.18, align: 'left' },
      { label: 'Ceiling', widthMm: colW * 0.16, align: 'left' },
    ],
    rows: roomRows,
    rowHeightMm: rowH,
    fontSizeMm: fontSz,
    maxHeightMm: schedules.skus.length > 0 ? tablesMaxH * 0.54 : tablesMaxH,
  })

  // 4. Mid-Right: Consolidated Manufacturer & FF&E SKU Summary (when space permits)
  const skuY = area.y + roomH + gap
  const skuAvailH = area.y + tablesMaxH - skuY
  if (skuAvailH >= 24) {
    const skuRows = schedules.skus.map((s) => [
      s.sku,
      s.csiDivision,
      s.description,
      s.brand,
      s.rooms,
      String(s.quantity),
    ])
    drawArchitecturalTable({
      primitives,
      x: rightX,
      y: skuY,
      title: `Manufacturer & FF&E SKU Schedule (${schedules.skus.length} Line Items)`,
      columns: [
        { label: 'SKU / Kind', widthMm: colW * 0.2, align: 'left' },
        { label: 'CSI Div', widthMm: colW * 0.14, align: 'left' },
        { label: 'Description', widthMm: colW * 0.28, align: 'left' },
        { label: 'Brand', widthMm: colW * 0.14, align: 'left' },
        { label: 'Location', widthMm: colW * 0.16, align: 'left' },
        { label: 'Qty', widthMm: colW * 0.08, align: 'right' },
      ],
      rows: skuRows,
      rowHeightMm: rowH,
      fontSizeMm: fontSz,
      maxHeightMm: skuAvailH,
    })
  }

  // 5. Bottom Band: Graphical Door & Window Elevation Legends
  if (hasLegends && legendBandH >= 32) {
    const legendY = area.y + tablesMaxH + gap
    if (doorGroups.length > 0 && windowGroups.length > 0) {
      drawOpeningElevationLegendBox({
        primitives,
        kind: 'door',
        groups: doorGroups,
        x: leftX,
        y: legendY,
        width: colW,
        height: legendBandH,
        unitSystem: config.unitSystem,
        compact,
      })
      drawOpeningElevationLegendBox({
        primitives,
        kind: 'window',
        groups: windowGroups,
        x: rightX,
        y: legendY,
        width: colW,
        height: legendBandH,
        unitSystem: config.unitSystem,
        compact,
      })
    } else if (doorGroups.length > 0) {
      drawOpeningElevationLegendBox({
        primitives,
        kind: 'door',
        groups: doorGroups,
        x: leftX,
        y: legendY,
        width: area.width,
        height: legendBandH,
        unitSystem: config.unitSystem,
        compact,
      })
    } else {
      drawOpeningElevationLegendBox({
        primitives,
        kind: 'window',
        groups: windowGroups,
        x: leftX,
        y: legendY,
        width: area.width,
        height: legendBandH,
        unitSystem: config.unitSystem,
        compact,
      })
    }
  }

  return {
    sheetId: 'A4.01',
    discipline: 'A',
    title: 'Architectural Schedules',
    subtitle: 'Door & Window Schedules, Graphical Opening Legends, Room Finishes & CSI SKUs',
    scaleLabel: 'N.T.S.',
    scaleRatio: null,
    paperSize: config.paperSize,
    widthMm: layout.widthMm,
    heightMm: layout.heightMm,
    unitSystem: config.unitSystem,
    primitives,
    layersUsed: collectLayersUsed(primitives),
    notes: [],
  }
}
