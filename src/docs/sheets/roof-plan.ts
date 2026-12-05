/**
 * Sheet A1.90 — Dedicated Architectural Roof Plan (`src/docs/sheets/roof-plan.ts`).
 *
 * Projects all canonical `@kruschdev/pascal-mep-kernel` roof segments (`flat`, `shed`, `gable`,
 * `hip`, `dutch`, `mansard`, `conical`) sorted vertically from lower eaves to upper roofs:
 * - Dashed underlying building exterior wall footprint (`A-WALL-PATT`)
 * - Solid eave/overhang perimeters, heavy ridge/hip/mansard/conical apex linework (`A-ROOF`)
 * - Downhill slope direction arrows with formatted pitch callouts (`6.5:12`, `FLAT`)
 * - Roof-hosted skylights (`A-GLAZ`), chimneys (`A-ROOF`), hatches/chases/vents/RTUs (`M-EQPM`)
 * - Optional gutters & downspouts (`model.gutters`)
 * - Sidebar Roof Segment Summary Table, Roof Assembly/Legend, Graphic Scale Bar & North Arrow
 *
 * Pure framework-free TypeScript (`./docs` purity gate).
 */

import {
  type CanonicalRoofSegment,
  evaluateRoofSegmentSurfaceY,
} from '@kruschdev/pascal-mep-kernel/anatomy'
import {
  buildSheetFrameAndTitleBlock,
  collectLayersUsed,
  drawArchitecturalTable,
  drawGraphicScaleBar,
  drawNorthArrow,
  drawViewportTitle,
  truncateText,
} from '../titleblock'
import type {
  ExtractedBuildingModel,
  ExtractedRoofFeature,
  SheetDocument,
  SheetPrimitive,
  SheetViewportRect,
  Vec2,
  XzBounds2D,
} from '../types'
import {
  formatArea,
  formatElevation,
  formatRoofPitch,
  resolveViewportScale,
} from '../units'
import { createPlanTransform } from './floorplan'

type PlacedRect = { readonly minX: number; readonly minY: number; readonly maxX: number; readonly maxY: number }

function rectsOverlap(a: PlacedRect, b: PlacedRect, pad = 0.6): boolean {
  return !(
    a.maxX + pad <= b.minX ||
    b.maxX + pad <= a.minX ||
    a.maxY + pad <= b.minY ||
    b.maxY + pad <= a.minY
  )
}

function insideViewport(r: PlacedRect, vp: SheetViewportRect, margin = 1.2): boolean {
  return (
    r.minX >= vp.x + margin &&
    r.maxX <= vp.x + vp.width - margin &&
    r.minY >= vp.y + margin &&
    r.maxY <= vp.y + vp.height - margin
  )
}

function segmentOverhangHalves(seg: CanonicalRoofSegment): { readonly hw: number; readonly hd: number } {
  const hasEndOverhang = seg.roofType !== 'gable' && seg.roofType !== 'shed'
  return {
    hw: seg.effWidth / 2 + (hasEndOverhang ? seg.overhangM : 0),
    hd: seg.effDepth / 2 + seg.overhangM,
  }
}

function roofLocalToWorld(seg: CanonicalRoofSegment, lx: number, lz: number): Vec2 {
  return [
    seg.cx + lx * seg.effCos + lz * seg.effSin,
    seg.cz - lx * seg.effSin + lz * seg.effCos,
  ]
}

function computeRoofPlanBounds(model: ExtractedBuildingModel): XzBounds2D {
  let minX = model.overallBounds.minX
  let maxX = model.overallBounds.maxX
  let minZ = model.overallBounds.minZ
  let maxZ = model.overallBounds.maxZ

  const expand = (x: number, z: number): void => {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (z < minZ) minZ = z
    if (z > maxZ) maxZ = z
  }

  for (const seg of model.allRoofSegments) {
    const { hw, hd } = segmentOverhangHalves(seg)
    if (seg.roofType === 'conical') {
      const r = Math.max(hw, hd)
      expand(seg.cx - r, seg.cz - r)
      expand(seg.cx + r, seg.cz + r)
    } else {
      for (const [lx, lz] of [
        [-hw, -hd],
        [hw, -hd],
        [hw, hd],
        [-hw, hd],
      ] as const) {
        const [wx, wz] = roofLocalToWorld(seg, lx, lz)
        expand(wx, wz)
      }
    }
  }
  for (const rf of model.allRoofFeatures) {
    const pad = Math.hypot(rf.widthM, rf.depthM) / 2
    expand(rf.worldX - pad, rf.worldZ - pad)
    expand(rf.worldX + pad, rf.worldZ + pad)
  }
  for (const g of model.gutters) {
    if (g.kind === 'downspout') {
      expand(g.position[0], g.position[2])
    } else {
      expand(g.start[0], g.start[1])
      expand(g.end[0], g.end[1])
    }
  }

  if (!Number.isFinite(minX)) return { minX: -5, maxX: 5, minZ: -4, maxZ: 4 }
  return { minX: minX - 0.6, maxX: maxX + 0.6, minZ: minZ - 0.6, maxZ: maxZ + 0.6 }
}

function drawSlopeArrow(params: {
  readonly primitives: SheetPrimitive[]
  readonly startX: number
  readonly startY: number
  readonly dirX: number
  readonly dirY: number
  readonly lengthMm: number
}): void {
  const { primitives, startX, startY, dirX, dirY, lengthMm } = params
  const mag = Math.hypot(dirX, dirY)
  if (mag < 1e-6 || lengthMm < 2.2) return
  const ux = dirX / mag
  const uy = dirY / mag
  const nx = -uy
  const ny = ux
  const ex = startX + ux * lengthMm
  const ey = startY + uy * lengthMm
  const head = Math.min(2.2, lengthMm * 0.35)

  primitives.push({
    kind: 'line',
    layer: 'A-ANNO-SYMB',
    x1: startX,
    y1: startY,
    x2: ex,
    y2: ey,
    strokeWidthMm: 0.2,
  })
  primitives.push({
    kind: 'polyline',
    layer: 'A-ANNO-SYMB',
    points: [
      [ex, ey],
      [ex - ux * head + nx * (head * 0.55), ey - uy * head + ny * (head * 0.55)],
      [ex - ux * head - nx * (head * 0.55), ey - uy * head - ny * (head * 0.55)],
    ],
    closed: true,
    fill: '#0f172a',
    fillOpacity: 0.85,
    strokeWidthMm: 0.14,
  })
}

function formatRoofMaterialLabel(raw: string | undefined): string {
  if (!raw) return 'Architectural Shingle / Standing Seam'
  return raw
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
}

function drawRoofFeatureOnRoofPlan(params: {
  readonly primitives: SheetPrimitive[]
  readonly rf: ExtractedRoofFeature
  readonly tx: ReturnType<typeof createPlanTransform>
  readonly compact: boolean
  readonly tryPlaceText: (cx: number, cy: number, w: number, h: number) => { x: number; y: number } | null
}): void {
  const { primitives, rf, tx, compact, tryPlaceText } = params
  const hw = rf.widthM / 2
  const hd = rf.depthM / 2
  const cos = Math.cos(rf.rotationRad)
  const sin = Math.sin(rf.rotationRad)
  const pt = (lx: number, lz: number): [number, number] => [
    tx.toSheetX(rf.worldX + lx * cos + lz * sin),
    tx.toSheetY(rf.worldZ - lx * sin + lz * cos),
  ]
  const c0 = pt(-hw, -hd)
  const c1 = pt(hw, -hd)
  const c2 = pt(hw, hd)
  const c3 = pt(-hw, hd)
  const cx = tx.toSheetX(rf.worldX)
  const cy = tx.toSheetY(rf.worldZ)

  if (rf.kind === 'skylight') {
    primitives.push({
      kind: 'polyline',
      layer: 'A-GLAZ',
      points: [c0, c1, c2, c3],
      closed: true,
      fill: '#bae6fd',
      fillOpacity: 0.42,
      strokeWidthMm: 0.28,
      lineStyle: 'solid',
    })
    primitives.push({
      kind: 'line',
      layer: 'A-GLAZ',
      x1: c0[0],
      y1: c0[1],
      x2: c2[0],
      y2: c2[1],
      strokeWidthMm: 0.16,
    })
    primitives.push({
      kind: 'line',
      layer: 'A-GLAZ',
      x1: c1[0],
      y1: c1[1],
      x2: c3[0],
      y2: c3[1],
      strokeWidthMm: 0.16,
    })
  } else if (rf.kind === 'chimney') {
    const rWorld = Math.max(hw, hd)
    if (rf.bodyShape === 'round') {
      primitives.push({
        kind: 'circle',
        layer: 'A-ROOF',
        cx,
        cy,
        r: Math.max(1.4, rWorld * tx.mmPerM),
        fill: '#94a3b8',
        fillOpacity: 0.5,
        strokeWidthMm: 0.34,
        lineStyle: 'solid',
      })
    } else {
      primitives.push({
        kind: 'polyline',
        layer: 'A-ROOF',
        points: [c0, c1, c2, c3],
        closed: true,
        fill: '#94a3b8',
        fillOpacity: 0.5,
        strokeWidthMm: 0.34,
        lineStyle: 'solid',
      })
    }
    const flueR = Math.max(0.6, Math.min(rf.widthM, rf.depthM) * 0.22 * tx.mmPerM)
    primitives.push({
      kind: 'circle',
      layer: 'A-ROOF',
      cx,
      cy,
      r: flueR,
      fill: '#ffffff',
      fillOpacity: 0.9,
      strokeWidthMm: 0.2,
      lineStyle: 'solid',
    })
  } else {
    primitives.push({
      kind: 'polyline',
      layer: 'M-EQPM',
      points: [c0, c1, c2, c3],
      closed: true,
      fill: '#e0f2fe',
      fillOpacity: 0.65,
      strokeWidthMm: 0.26,
      lineStyle: 'solid',
    })
    primitives.push({
      kind: 'line',
      layer: 'M-EQPM',
      x1: c0[0],
      y1: c0[1],
      x2: c2[0],
      y2: c2[1],
      strokeWidthMm: 0.14,
    })
    primitives.push({
      kind: 'line',
      layer: 'M-EQPM',
      x1: c1[0],
      y1: c1[1],
      x2: c3[0],
      y2: c3[1],
      strokeWidthMm: 0.14,
    })
  }

  const topY =
    rf.kind === 'chimney' && rf.bodyShape === 'round'
      ? cy - Math.max(1.4, Math.max(hw, hd) * tx.mmPerM)
      : Math.min(c0[1], c1[1], c2[1], c3[1])
  const placed = tryPlaceText(cx, topY - 1.8, rf.mark.length * 1.4 + 2.4, 2.6)
  if (placed) {
    primitives.push({
      kind: 'text',
      layer: 'A-ANNO-NOTE',
      x: placed.x,
      y: placed.y,
      text: rf.mark,
      fontSizeMm: compact ? 1.4 : 1.7,
      fontWeight: 'bold',
      align: 'center',
      baseline: 'middle',
    })
  }
}

export function buildRoofPlanSheet(params: {
  readonly model: ExtractedBuildingModel
  readonly sheetId?: string
  readonly sheetIndexPos: number
  readonly sheetCount: number
}): SheetDocument {
  const { model, sheetId = 'A1.90', sheetIndexPos, sheetCount } = params
  const { config } = model
  const compact = config.paperSize === 'ANSI_B' || config.paperSize === 'ISO_A3'

  const bounds = computeRoofPlanBounds(model)
  const worldW = Math.max(2, bounds.maxX - bounds.minX)
  const worldD = Math.max(2, bounds.maxZ - bounds.minZ)

  const probe = buildSheetFrameAndTitleBlock({
    config,
    sheetId,
    title: 'Architectural Roof Plan',
    subtitle: 'Roof Planes, Ridges, Slopes, Drainage & Roof-Hosted Equipment',
    scaleLabel: 'TBD',
    sheetIndexPos,
    sheetCount,
  })
  const drawArea = probe.layout.drawArea
  const sideGap = compact ? 5 : 8
  const sidePanelW = Math.max(compact ? 56 : 84, Math.min(compact ? 78 : 118, drawArea.width * 0.26))
  const footerReserve = compact ? 15 : 21
  const planPad = compact ? 6 : 10
  const planViewport: SheetViewportRect = {
    x: drawArea.x + planPad,
    y: drawArea.y + planPad,
    width: Math.max(50, drawArea.width - sidePanelW - sideGap - planPad * 2),
    height: Math.max(40, drawArea.height - planPad * 2 - footerReserve),
  }

  const rawScale = resolveViewportScale({
    worldWidthM: worldW,
    worldHeightM: worldD,
    viewportWidthMm: planViewport.width,
    viewportHeightMm: planViewport.height,
    unitSystem: config.unitSystem,
    preset: config.scalePreset,
    fillFraction: 0.88,
  })
  // Fall back to auto-fit if a fixed `scalePreset` overflows `planViewport` (`R2-B-BUG-02`)
  const scale =
    worldW * rawScale.mmPerM > planViewport.width * 0.98 ||
    worldD * rawScale.mmPerM > planViewport.height * 0.98
      ? resolveViewportScale({
          worldWidthM: worldW,
          worldHeightM: worldD,
          viewportWidthMm: planViewport.width,
          viewportHeightMm: planViewport.height,
          unitSystem: config.unitSystem,
          preset: 'auto',
          fillFraction: 0.88,
        })
      : rawScale

  const { layout, primitives } = buildSheetFrameAndTitleBlock({
    config,
    sheetId,
    title: 'Architectural Roof Plan',
    subtitle: 'Roof Framing Slopes, Overhangs, Skylights & Penetrations',
    scaleLabel: scale.label,
    sheetIndexPos,
    sheetCount,
  })

  const tx = createPlanTransform(bounds, planViewport, scale.mmPerM)
  const placedTextRects: PlacedRect[] = []

  const tryPlaceText = (
    cx: number,
    cy: number,
    estW: number,
    estH: number,
  ): { x: number; y: number } | null => {
    const offsets: readonly (readonly [number, number])[] = [
      [0, 0],
      [0, -(estH + 1.2)],
      [0, estH + 1.2],
      [estW * 0.65, 0],
      [-estW * 0.65, 0],
    ]
    for (const [dx, dy] of offsets) {
      const cand: PlacedRect = {
        minX: cx + dx - estW / 2,
        minY: cy + dy - estH / 2,
        maxX: cx + dx + estW / 2,
        maxY: cy + dy + estH / 2,
      }
      if (!insideViewport(cand, planViewport, 1.0)) continue
      if (placedTextRects.some((r) => rectsOverlap(r, cand, 0.5))) continue
      placedTextRects.push(cand)
      return { x: cx + dx, y: cy + dy }
    }
    return null
  }

  // Build lookup from roofSegment reference (with id fallback) -> host level baseElevationM for vertical painter sorting (`AF-P3-05`)
  const segBaseElevByRef = new Map<CanonicalRoofSegment, number>()
  const segBaseElevById = new Map<string, number>()
  for (const lvl of model.levels) {
    for (const seg of lvl.roofShell.segments) {
      if (!segBaseElevByRef.has(seg)) segBaseElevByRef.set(seg, lvl.baseElevationM)
      if (!segBaseElevById.has(seg.id)) segBaseElevById.set(seg.id, lvl.baseElevationM)
    }
  }
  const baseElevOfSeg = (seg: CanonicalRoofSegment): number =>
    segBaseElevByRef.get(seg) ?? segBaseElevById.get(seg.id) ?? 0

  // 1. Dashed Underlying Building Wall Perimeter Reference (`A-WALL-PATT`)
  for (const lvl of model.levels) {
    for (const wall of lvl.walls) {
      primitives.push({
        kind: 'line',
        layer: 'A-WALL-PATT',
        x1: tx.toSheetX(wall.start[0]),
        y1: tx.toSheetY(wall.start[1]),
        x2: tx.toSheetX(wall.end[0]),
        y2: tx.toSheetY(wall.end[1]),
        strokeWidthMm: 0.16,
        lineStyle: 'dashed',
        opacity: 0.45,
      })
    }
  }

  // 2. Roof Segments Sorted Vertically (lower porch / wing roofs first, higher upper roofs on top)
  const sortedSegs = [...model.allRoofSegments].sort((a, b) => {
    const ea = baseElevOfSeg(a) + a.eaveY
    const eb = baseElevOfSeg(b) + b.eaveY
    if (Math.abs(ea - eb) > 0.05) return ea - eb
    const pa = baseElevOfSeg(a) + a.peakY
    const pb = baseElevOfSeg(b) + b.peakY
    return pa - pb
  })

  const roofTableRows: string[][] = []
  let totalRoofPlanAreaM2 = 0

  for (let si = 0; si < sortedSegs.length; si++) {
    const seg = sortedSegs[si]!
    const segMark = `R${si + 1}`
    const baseElev = baseElevOfSeg(seg)
    const worldEaveY = baseElev + seg.eaveY
    const worldPeakY = baseElev + seg.peakY
    const { hw, hd } = segmentOverhangHalves(seg)
    const pt = (lx: number, lz: number): [number, number] => {
      const [wx, wz] = roofLocalToWorld(seg, lx, lz)
      return [tx.toSheetX(wx), tx.toSheetY(wz)]
    }

    const segAreaM2 = seg.roofType === 'conical' ? Math.PI * Math.max(hw, hd) ** 2 : hw * 2 * (hd * 2)
    totalRoofPlanAreaM2 += segAreaM2

    const pitchLabel =
      seg.roofType === 'flat' || seg.pitchDeg < 0.5
        ? 'FLAT'
        : formatRoofPitch(seg.pitchDeg, config.unitSystem)

    roofTableRows.push([
      segMark,
      seg.roofType.toUpperCase(),
      pitchLabel,
      formatElevation(worldEaveY, config.unitSystem),
      formatElevation(worldPeakY, config.unitSystem),
      formatArea(segAreaM2, config.unitSystem),
    ])

    const fillColor = si % 2 === 0 ? '#f8fafc' : '#f1f5f9'

    if (seg.roofType === 'conical') {
      const rM = Math.max(hw, hd)
      const cx = tx.toSheetX(seg.cx)
      const cy = tx.toSheetY(seg.cz)
      const rMm = Math.max(2.0, rM * tx.mmPerM)
      primitives.push({
        kind: 'circle',
        layer: 'A-ROOF',
        cx,
        cy,
        r: rMm,
        fill: fillColor,
        fillOpacity: 0.94,
        strokeWidthMm: 0.34,
        lineStyle: 'solid',
      })
      for (let k = 0; k < 8; k++) {
        const ang = (k * Math.PI) / 4
        primitives.push({
          kind: 'line',
          layer: 'A-ROOF',
          x1: cx,
          y1: cy,
          x2: cx + Math.cos(ang) * rMm,
          y2: cy + Math.sin(ang) * rMm,
          strokeWidthMm: 0.16,
          lineStyle: 'solid',
          opacity: 0.6,
        })
      }
      drawSlopeArrow({
        primitives,
        startX: cx + rMm * 0.2,
        startY: cy,
        dirX: 1,
        dirY: 0,
        lengthMm: Math.min(8, rMm * 0.55),
      })
    } else {
      const c0 = pt(-hw, -hd)
      const c1 = pt(hw, -hd)
      const c2 = pt(hw, hd)
      const c3 = pt(-hw, hd)

      // Solid eave / overhang perimeter outline
      primitives.push({
        kind: 'polyline',
        layer: 'A-ROOF',
        points: [c0, c1, c2, c3],
        closed: true,
        fill: fillColor,
        fillOpacity: 0.94,
        strokeWidthMm: 0.34,
        lineStyle: 'solid',
      })

      const arrowLen = Math.max(3.0, Math.min(compact ? 6.5 : 9.5, Math.min(hw, hd) * tx.mmPerM * 0.62))

      if (seg.roofType === 'gable') {
        const rL = pt(-hw, 0)
        const rR = pt(hw, 0)
        primitives.push({
          kind: 'line',
          layer: 'A-ROOF',
          x1: rL[0],
          y1: rL[1],
          x2: rR[0],
          y2: rR[1],
          strokeWidthMm: 0.42,
          lineStyle: 'solid',
        })
        // Two opposite downhill slope arrows perpendicular to ridge
        const topStart = pt(0, -hd * 0.22)
        const topEnd = pt(0, -hd * 0.78)
        drawSlopeArrow({
          primitives,
          startX: topStart[0],
          startY: topStart[1],
          dirX: topEnd[0] - topStart[0],
          dirY: topEnd[1] - topStart[1],
          lengthMm: arrowLen,
        })
        const botStart = pt(0, hd * 0.22)
        const botEnd = pt(0, hd * 0.78)
        drawSlopeArrow({
          primitives,
          startX: botStart[0],
          startY: botStart[1],
          dirX: botEnd[0] - botStart[0],
          dirY: botEnd[1] - botStart[1],
          lengthMm: arrowLen,
        })
      } else if (seg.roofType === 'hip' || seg.roofType === 'dutch') {
        const rHalf =
          seg.roofType === 'dutch'
            ? Math.max(0.15, hw - hd * 0.55)
            : Math.max(0, hw - hd)
        const rL = pt(-rHalf, 0)
        const rR = pt(rHalf, 0)
        if (rHalf > 0.05) {
          primitives.push({
            kind: 'line',
            layer: 'A-ROOF',
            x1: rL[0],
            y1: rL[1],
            x2: rR[0],
            y2: rR[1],
            strokeWidthMm: 0.42,
            lineStyle: 'solid',
          })
        }
        // 4 diagonal hip lines to corners
        for (const [endPt, corner] of [
          [rL, c0],
          [rL, c3],
          [rR, c1],
          [rR, c2],
        ] as const) {
          primitives.push({
            kind: 'line',
            layer: 'A-ROOF',
            x1: endPt[0],
            y1: endPt[1],
            x2: corner[0],
            y2: corner[1],
            strokeWidthMm: 0.34,
            lineStyle: 'solid',
          })
        }
        const topStart = pt(0, -hd * 0.22)
        const topEnd = pt(0, -hd * 0.78)
        drawSlopeArrow({
          primitives,
          startX: topStart[0],
          startY: topStart[1],
          dirX: topEnd[0] - topStart[0],
          dirY: topEnd[1] - topStart[1],
          lengthMm: arrowLen,
        })
        const botStart = pt(0, hd * 0.22)
        const botEnd = pt(0, hd * 0.78)
        drawSlopeArrow({
          primitives,
          startX: botStart[0],
          startY: botStart[1],
          dirX: botEnd[0] - botStart[0],
          dirY: botEnd[1] - botStart[1],
          lengthMm: arrowLen,
        })
      } else if (seg.roofType === 'mansard') {
        const inset = Math.min(hw * 0.36, hd * 0.36)
        const d0 = pt(-(hw - inset), -(hd - inset))
        const d1 = pt(hw - inset, -(hd - inset))
        const d2 = pt(hw - inset, hd - inset)
        const d3 = pt(-(hw - inset), hd - inset)
        primitives.push({
          kind: 'polyline',
          layer: 'A-ROOF',
          points: [d0, d1, d2, d3],
          closed: true,
          fill: '#ffffff',
          fillOpacity: 0.6,
          strokeWidthMm: 0.34,
          lineStyle: 'solid',
        })
        for (const [oC, iC] of [
          [c0, d0],
          [c1, d1],
          [c2, d2],
          [c3, d3],
        ] as const) {
          primitives.push({
            kind: 'line',
            layer: 'A-ROOF',
            x1: oC[0],
            y1: oC[1],
            x2: iC[0],
            y2: iC[1],
            strokeWidthMm: 0.28,
            lineStyle: 'solid',
          })
        }
      } else if (seg.roofType === 'shed') {
        // Compute exact downhill slope direction from kernel surface evaluator
        const pPosZ = roofLocalToWorld(seg, 0, hd * 0.45)
        const pNegZ = roofLocalToWorld(seg, 0, -hd * 0.45)
        const pPosX = roofLocalToWorld(seg, hw * 0.45, 0)
        const pNegX = roofLocalToWorld(seg, -hw * 0.45, 0)
        const yPosZ = evaluateRoofSegmentSurfaceY(seg, pPosZ[0], pPosZ[1], { footprintPadM: 0.2 }) ?? seg.eaveY
        const yNegZ = evaluateRoofSegmentSurfaceY(seg, pNegZ[0], pNegZ[1], { footprintPadM: 0.2 }) ?? seg.eaveY
        const yPosX = evaluateRoofSegmentSurfaceY(seg, pPosX[0], pPosX[1], { footprintPadM: 0.2 }) ?? seg.eaveY
        const yNegX = evaluateRoofSegmentSurfaceY(seg, pNegX[0], pNegX[1], { footprintPadM: 0.2 }) ?? seg.eaveY

        const dzSlope = yNegZ - yPosZ // >0 means downhill toward +Z
        const dxSlope = yNegX - yPosX // >0 means downhill toward +X
        const fromPt = Math.abs(dzSlope) >= Math.abs(dxSlope)
          ? pt(0, dzSlope >= 0 ? -hd * 0.35 : hd * 0.35)
          : pt(dxSlope >= 0 ? -hw * 0.35 : hw * 0.35, 0)
        const toPt = Math.abs(dzSlope) >= Math.abs(dxSlope)
          ? pt(0, dzSlope >= 0 ? hd * 0.35 : -hd * 0.35)
          : pt(dxSlope >= 0 ? hw * 0.35 : -hw * 0.35, 0)
        drawSlopeArrow({
          primitives,
          startX: fromPt[0],
          startY: fromPt[1],
          dirX: toPt[0] - fromPt[0],
          dirY: toPt[1] - fromPt[1],
          lengthMm: arrowLen * 1.15,
        })
      } else {
        // Flat roof: inner parapet line + subtle dashed drainage valley diagonals to roof drain
        const inset = Math.min(0.22, hw * 0.15, hd * 0.15)
        const p0 = pt(-(hw - inset), -(hd - inset))
        const p1 = pt(hw - inset, -(hd - inset))
        const p2 = pt(hw - inset, hd - inset)
        const p3 = pt(-(hw - inset), hd - inset)
        const center = pt(0, 0)
        primitives.push({
          kind: 'polyline',
          layer: 'A-ROOF',
          points: [p0, p1, p2, p3],
          closed: true,
          fill: 'none',
          strokeWidthMm: 0.18,
          lineStyle: 'solid',
        })
        for (const corner of [p0, p1, p2, p3]) {
          primitives.push({
            kind: 'line',
            layer: 'A-ROOF',
            x1: corner[0],
            y1: corner[1],
            x2: center[0],
            y2: center[1],
            strokeWidthMm: 0.12,
            lineStyle: 'dashed',
            opacity: 0.55,
          })
        }
        primitives.push({
          kind: 'circle',
          layer: 'A-ROOF',
          cx: center[0],
          cy: center[1],
          r: compact ? 1.1 : 1.5,
          fill: '#ffffff',
          strokeWidthMm: 0.22,
          lineStyle: 'solid',
        })
      }
    }

    // Emit concise segment & pitch callout tag offset along ridge so downhill slope arrows remain unobstructed
    const tagText = `${segMark} ${pitchLabel}`
    const tagFont = compact ? 1.4 : 1.75
    const segCenter =
      seg.roofType === 'gable' || seg.roofType === 'hip' || seg.roofType === 'dutch'
        ? pt(hw > 1.6 ? -hw * 0.38 : 0, -hd * 0.45)
        : pt(0, 0)
    const placed = tryPlaceText(segCenter[0], segCenter[1], tagText.length * tagFont * 0.62 + 2.2, tagFont + 1.8)
    if (placed) {
      primitives.push({
        kind: 'rect',
        layer: 'A-ROOF',
        x: placed.x - (tagText.length * tagFont * 0.62 + 2.0) / 2,
        y: placed.y - (tagFont + 1.4) / 2,
        width: tagText.length * tagFont * 0.62 + 2.0,
        height: tagFont + 1.4,
        fill: '#ffffff',
        fillOpacity: 0.9,
        strokeWidthMm: 0.14,
        lineStyle: 'solid',
      })
      primitives.push({
        kind: 'text',
        layer: 'A-ANNO-TEXT',
        x: placed.x,
        y: placed.y,
        text: tagText,
        fontSizeMm: tagFont,
        fontWeight: 'bold',
        align: 'center',
        baseline: 'middle',
      })
    }
  }

  // 3. Optional Gutters & Downspouts (`model.gutters`)
  for (const g of model.gutters) {
    if (g.kind === 'downspout') {
      const dx = tx.toSheetX(g.position[0])
      const dy = tx.toSheetY(g.position[2])
      primitives.push({
        kind: 'circle',
        layer: 'A-ROOF',
        cx: dx,
        cy: dy,
        r: compact ? 1.1 : 1.5,
        fill: '#0f172a',
        fillOpacity: 0.8,
        strokeWidthMm: 0.22,
        lineStyle: 'solid',
      })
    } else {
      primitives.push({
        kind: 'line',
        layer: 'A-ROOF',
        x1: tx.toSheetX(g.start[0]),
        y1: tx.toSheetY(g.start[1]),
        x2: tx.toSheetX(g.end[0]),
        y2: tx.toSheetY(g.end[1]),
        strokeWidthMm: 0.42,
        lineStyle: 'solid',
      })
    }
  }

  // 4. Roof-Hosted Features (Skylights, Chimneys, Hatches, Chases, Vents, RTUs)
  for (const rf of model.allRoofFeatures) {
    drawRoofFeatureOnRoofPlan({ primitives, rf, tx, compact, tryPlaceText })
  }

  // 5. Right-Hand Sidebar: Roof Segment Schedule, Roof Features Summary & Legend
  const sideX = drawArea.x + drawArea.width - sidePanelW
  let curY = drawArea.y + 2
  const tblFont = compact ? 1.45 : 1.85
  const rowH = compact ? 4.3 : 5.4

  const maxSchedRows = compact ? 6 : 10
  const displayRows = roofTableRows.slice(0, maxSchedRows)
  if (displayRows.length === 0) {
    displayRows.push(['R1', 'ROOF', 'N/A', '-', '-', '-'])
  }

  const segTblH = drawArchitecturalTable({
    primitives,
    x: sideX,
    y: curY,
    title: 'Roof Segment Schedule',
    columns: [
      { label: 'Seg', widthMm: sidePanelW * 0.11, align: 'center' },
      { label: 'Type', widthMm: sidePanelW * 0.19, align: 'left' },
      { label: 'Pitch', widthMm: sidePanelW * 0.18, align: 'right' },
      { label: 'Eave', widthMm: sidePanelW * 0.17, align: 'right' },
      { label: 'Peak', widthMm: sidePanelW * 0.17, align: 'right' },
      { label: 'Area', widthMm: sidePanelW * 0.18, align: 'right' },
    ],
    rows: displayRows,
    rowHeightMm: rowH,
    fontSizeMm: tblFont * 0.92,
    maxHeightMm: drawArea.height * 0.44,
  })
  curY += segTblH + (compact ? 4 : 6)

  const skylightCnt = model.allRoofFeatures.filter((f) => f.kind === 'skylight').length
  const chimneyCnt = model.allRoofFeatures.filter((f) => f.kind === 'chimney').length
  const mechCnt = model.allRoofFeatures.filter(
    (f) => f.kind !== 'skylight' && f.kind !== 'chimney',
  ).length

  const summaryRows: string[][] = [
    ['Roof Material', truncateText(formatRoofMaterialLabel(model.trades.surfaces.envelope?.roofMaterial), 20)],
    ['Gross Roof Plan Area', formatArea(totalRoofPlanAreaM2, config.unitSystem)],
    ['Roof Segments', String(sortedSegs.length)],
    ['Max Ridge Height', formatElevation(model.maxRidgeHeightM, config.unitSystem)],
    ['Skylights / Chimneys', `${skylightCnt} SK / ${chimneyCnt} CH`],
    ['Hatches / Vents / RTUs', String(mechCnt)],
  ]

  if (drawArea.y + drawArea.height - curY >= 30) {
    const sumH = drawArchitecturalTable({
      primitives,
      x: sideX,
      y: curY,
      title: 'Roof Assembly & Features',
      columns: [
        { label: 'Parameter', widthMm: sidePanelW * 0.52, align: 'left' },
        { label: 'Value', widthMm: sidePanelW * 0.48, align: 'right' },
      ],
      rows: summaryRows,
      rowHeightMm: rowH,
      fontSizeMm: tblFont * 0.95,
      maxHeightMm: drawArea.height * 0.34,
    })
    curY += sumH + (compact ? 4 : 6)
  }

  // Roof Plan Legend Box
  const legendNeeded = compact ? 28 : 38
  if (drawArea.y + drawArea.height - curY >= legendNeeded) {
    const legH = Math.min(drawArea.y + drawArea.height - curY - 2, compact ? 32 : 44)
    primitives.push({
      kind: 'rect',
      layer: 'A-ANNO-TTLB',
      x: sideX,
      y: curY,
      width: sidePanelW,
      height: legH,
      fill: 'none',
      strokeWidthMm: 0.22,
    })
    primitives.push({
      kind: 'text',
      layer: 'A-ANNO-TEXT',
      x: sideX + 2.5,
      y: curY + (compact ? 2.2 : 3.0),
      text: 'ROOF PLAN LEGEND',
      fontSizeMm: tblFont,
      fontWeight: 'bold',
      align: 'left',
      baseline: 'top',
    })
    const legendItems = [
      { label: 'Ridge / Hip / Eave Line', layer: 'A-ROOF' as const, style: 'solid' as const, w: 0.38 },
      { label: 'Building Wall Below', layer: 'A-WALL-PATT' as const, style: 'dashed' as const, w: 0.18 },
      { label: 'Roof Skylight (SK#)', layer: 'A-GLAZ' as const, style: 'solid' as const, w: 0.28 },
      { label: 'Roof Hatch / Chase / RTU', layer: 'M-EQPM' as const, style: 'solid' as const, w: 0.26 },
    ]
    const startY = curY + (compact ? 6.8 : 9.0)
    const stepY = (legH - (compact ? 8.4 : 11.2)) / legendItems.length
    for (let idx = 0; idx < legendItems.length; idx++) {
      const it = legendItems[idx]!
      const iy = startY + idx * stepY
      primitives.push({
        kind: 'line',
        layer: it.layer,
        x1: sideX + 3,
        y1: iy,
        x2: sideX + (compact ? 14 : 18),
        y2: iy,
        strokeWidthMm: it.w,
        lineStyle: it.style,
      })
      primitives.push({
        kind: 'text',
        layer: 'A-ANNO-TEXT',
        x: sideX + (compact ? 16.5 : 21),
        y: iy,
        text: it.label,
        fontSizeMm: tblFont * 0.88,
        align: 'left',
        baseline: 'middle',
      })
    }
  }

  // 6. Footer: Viewport Title, Scale Bar & North Arrow
  const footerY = drawArea.y + drawArea.height - (compact ? 6.5 : 8.5)
  const mainRight = sideX - sideGap
  drawViewportTitle(
    primitives,
    drawArea.x + 2,
    footerY,
    '1',
    'Architectural Roof Plan',
    scale.label,
    Math.min(compact ? 68 : 102, mainRight - drawArea.x - 42),
  )
  const scaleX = drawArea.x + Math.min(compact ? 74 : 110, mainRight - drawArea.x - 42)
  if (scaleX + 32 < mainRight) {
    drawGraphicScaleBar(primitives, scaleX, footerY - 1, scale.mmPerM, config.unitSystem)
  }
  drawNorthArrow(
    primitives,
    mainRight - (compact ? 8 : 12),
    footerY - 1,
    compact ? 5.2 : 7.0,
    config.northAngleDeg,
  )

  return {
    sheetId,
    discipline: 'A',
    title: 'Architectural Roof Plan',
    subtitle: 'Roof Framing Slopes, Overhangs, Skylights & Penetrations',
    scaleLabel: scale.label,
    scaleRatio: scale.ratio,
    paperSize: config.paperSize,
    widthMm: layout.widthMm,
    heightMm: layout.heightMm,
    unitSystem: config.unitSystem,
    primitives,
    layersUsed: collectLayersUsed(primitives),
    notes: [
      'PROVIDE CRICKETS ON UPSLOPE SIDE OF ALL CHIMNEYS & CURBS WIDER THAN 30" PER IRC R903.2.2.',
      'MIN. 1/4" PER FT POSITIVE DRAINAGE ON ALL FLAT ROOF AREAS PER IRC R905.',
    ],
  }
}
