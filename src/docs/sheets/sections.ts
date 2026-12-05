/**
 * Sheet A3.01 — Building Cross-Sections & Typical Architectural Envelope Assembly Details
 * (`src/docs/sheets/sections.ts`).
 *
 * Slices the 3D Pascal building along `docs:section-cut` lines (or auto-centered Section A),
 * rendering cut walls with poché, floor/ceiling slab decks, room height dimensions, and roof
 * profiles sampled directly from `@kruschdev/pascal-mep-kernel`'s 7-type roof shell, alongside
 * scaled Wall, Roof, and Floor assembly detail callouts hydrated from `surfaces:*` & `structural:*`.
 *
 * Pure framework-free TypeScript (`./docs` purity gate).
 */

import { evaluateRoofSegmentSurfaceY, pointInPolygon2D } from '@kruschdev/pascal-mep-kernel/anatomy'
import { computeAutoSectionCutLine } from '../extract'
import {
  buildSheetFrameAndTitleBlock,
  collectLayersUsed,
  drawViewportTitle,
  truncateText,
} from '../titleblock'
import type {
  ExtractedBuildingModel,
  ExtractedSectionCut,
  SheetDocument,
  SheetPrimitive,
  SheetViewportRect,
} from '../types'
import { formatDimension, formatElevation, resolveViewportScale } from '../units'

/**
 * Exact 2D segment-segment intersection parameter `t` along cut segment `A->B` and `u` along wall `C->D`.
 */
function intersectSegments2D(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  cx: number,
  cz: number,
  dx: number,
  dz: number,
): { readonly t: number; readonly u: number } | null {
  const rx = bx - ax
  const rz = bz - az
  const sx = dx - cx
  const sz = dz - cz
  const denom = rx * sz - rz * sx
  if (Math.abs(denom) < 1e-8) return null
  const qpx = cx - ax
  const qpz = cz - az
  const t = (qpx * sz - qpz * sx) / denom
  const u = (qpx * rz - qpz * rx) / denom
  if (t >= -1e-5 && t <= 1 + 1e-5 && u >= -1e-5 && u <= 1 + 1e-5) {
    return { t, u }
  }
  return null
}

function renderCrossSection(params: {
  readonly primitives: SheetPrimitive[]
  readonly model: ExtractedBuildingModel
  readonly cut: ExtractedSectionCut
  readonly viewport: SheetViewportRect
  readonly mmPerM: number
  readonly scaleLabel: string
  readonly minBaseElevationM: number
  readonly compact: boolean
}): void {
  const { primitives, model, cut, viewport, mmPerM, scaleLabel, minBaseElevationM, compact } = params
  const { config } = model

  const dx = cut.end[0] - cut.start[0]
  const dz = cut.end[1] - cut.start[1]
  const cutLenM = Math.max(2, Math.hypot(dx, dz))
  const dirX = dx / cutLenM
  const dirZ = dz / cutLenM

  const datumRightReserve = compact ? 30 : 42
  const titleBottomReserve = compact ? 14 : 18
  const usableW = Math.max(40, viewport.width - datumRightReserve)
  const usableH = Math.max(30, viewport.height - titleBottomReserve)

  const vpCenterX = viewport.x + usableW / 2
  // Shift grade line up when basement levels exist (`OPT-03`)
  const belowGradeShiftMm = Math.max(0, -minBaseElevationM) * mmPerM
  const gradeSheetY = viewport.y + usableH - (compact ? 6 : 9) - belowGradeShiftMm

  // Honor `cut.lookDirection` so looking opposite side mirrors section horizontally (`BUG-11`)
  const toX = (sM: number): number =>
    vpCenterX + (cut.lookDirection === -1 ? cutLenM / 2 - sM : sM - cutLenM / 2) * mmPerM
  const toY = (worldY: number): number => gradeSheetY - worldY * mmPerM

  const datumMarks = new Map<string, number>()
  datumMarks.set('FINISH GRADE', 0)

  // Track lowest-level bearing wall cut positions & enclosed foundation boundaries for subgrade footings (`BUG-12` / `R2-BUG-10`)
  let lowestBearingBaseY = Infinity
  let lowestBearingHitsS: number[] = []
  let lowestEnclosedEdgesS: number[] = []

  for (let li = 0; li < model.levels.length; li++) {
    const lvl = model.levels[li]!
    const y0 = lvl.baseElevationM
    const y1 = lvl.baseElevationM + lvl.heightM
    datumMarks.set(`L${li + 1} SUBFLOOR`, y0)
    datumMarks.set(`L${li + 1} CLG / PLATE`, y1)

    const cutWallHits: Array<{ sM: number; halfT: number }> = []

    for (const wall of lvl.walls) {
      const hit = intersectSegments2D(
        cut.start[0],
        cut.start[1],
        cut.end[0],
        cut.end[1],
        wall.start[0],
        wall.start[1],
        wall.end[0],
        wall.end[1],
      )
      if (!hit) continue
      const sM = hit.t * cutLenM

      // Scale cut thickness by 1 / sin(theta) for oblique wall intersections (`BUG-11`)
      const sinTheta = Math.max(0.25, Math.abs(dirX * wall.nx + dirZ * wall.nz))
      const halfT = Math.max(0.08, wall.thicknessM) / (2 * sinTheta)
      cutWallHits.push({ sM, halfT })
      const xA = toX(sM - halfT)
      const xB = toX(sM + halfT)
      const wxL = Math.min(xA, xB)
      const wxR = Math.max(xA, xB)
      const wyTop = toY(y0 + wall.heightM)
      const wyBot = toY(y0)

      const hitU = hit.u * wall.lengthM
      const hitOp = wall.openings.find((op) => hitU >= op.startU && hitU <= op.endU)

      if (hitOp) {
        const opTopY = toY(y0 + hitOp.headYM)
        const opBotY = toY(y0 + hitOp.rawSillYM)
        if (opTopY > wyTop + 0.3) {
          primitives.push({
            kind: 'rect',
            layer: 'A-SECT',
            x: wxL,
            y: wyTop,
            width: Math.max(0.8, wxR - wxL),
            height: opTopY - wyTop,
            fill: '#1e293b',
            fillOpacity: 0.55,
            strokeWidthMm: 0.45,
          })
        }
        if (wyBot > opBotY + 0.3) {
          primitives.push({
            kind: 'rect',
            layer: 'A-SECT',
            x: wxL,
            y: opBotY,
            width: Math.max(0.8, wxR - wxL),
            height: wyBot - opBotY,
            fill: '#1e293b',
            fillOpacity: 0.55,
            strokeWidthMm: 0.45,
          })
        }
        primitives.push({
          kind: 'rect',
          layer: hitOp.kind === 'window' ? 'A-GLAZ' : 'A-DOOR',
          x: (wxL + wxR) / 2 - 0.35,
          y: opTopY,
          width: 0.7,
          height: Math.max(0.6, opBotY - opTopY),
          fill: '#bae6fd',
          fillOpacity: 0.5,
          strokeWidthMm: 0.2,
        })
      } else {
        primitives.push({
          kind: 'rect',
          layer: 'A-SECT',
          x: wxL,
          y: wyTop,
          width: Math.max(0.9, wxR - wxL),
          height: wyBot - wyTop,
          fill: '#1e293b',
          fillOpacity: 0.55,
          strokeWidthMm: 0.48,
        })
      }
    }

    const levelEnclosedEdges: number[] = []
    // Draw floor/ceiling decks & space labels per consecutive span ONLY where enclosed (`BUG-12` / `R2-BUG-09`)
    if (cutWallHits.length >= 2) {
      cutWallHits.sort((a, b) => a.sM - b.sM)
      const deckH = Math.max(1.2, 0.25 * mmPerM)

      for (let k = 0; k < cutWallHits.length - 1; k++) {
        const hitA = cutWallHits[k]!
        const hitB = cutWallHits[k + 1]!
        const sA = hitA.sM
        const sB = hitB.sM
        if (sB - sA < 0.25) continue
        const sMid = (sA + sB) / 2
        const wx = cut.start[0] + dirX * sMid
        const wz = cut.start[1] + dirZ * sMid
        const hitRoom = lvl.rooms.find(
          (r) => !r.isOutdoor && r.polygon.length >= 3 && pointInPolygon2D(wx, wz, r.polygon),
        )
        const inFootprint =
          hitRoom !== undefined ||
          lvl.footprint.isPointInside(wx, wz) ||
          (lvl.rooms.length === 0 && lvl.slabs.some((sl) => !sl.isOutdoor && pointInPolygon2D(wx, wz, sl.polygon)))

        // Skip open outdoor courtyards / gaps between building wings
        const hasEnclosedBoundary =
          lvl.rooms.length > 0 ||
          lvl.footprint.roomPolygons.length > 0 ||
          lvl.footprint.boundedFaces.length > 0 ||
          lvl.slabs.some((sl) => !sl.isOutdoor)
        if (!inFootprint && hasEnclosedBoundary) continue

        levelEnclosedEdges.push(sA, sB)

        // Extend slab/ceiling bearing across cut wall half-thickness (`R2-BUG-09`)
        const x1 = toX(sA - hitA.halfT)
        const x2 = toX(sB + hitB.halfT)
        const sxL = Math.min(x1, x2)
        const sxW = Math.max(0.5, Math.abs(x2 - x1))

        // Floor slab / joist deck for this enclosed span
        primitives.push({
          kind: 'rect',
          layer: 'A-SECT',
          x: sxL,
          y: toY(y0),
          width: sxW,
          height: deckH,
          fill: '#475569',
          fillOpacity: 0.35,
          strokeWidthMm: 0.4,
        })

        // Ceiling deck for this enclosed span (honoring room `ceilingHeightM`, `DOC-O4`)
        const roomClgH = hitRoom ? Math.max(1.2, hitRoom.ceilingHeightM) : lvl.heightM
        const clgWorldY = y0 + Math.min(Math.max(1.2, lvl.heightM + 1.5), roomClgH)
        primitives.push({
          kind: 'rect',
          layer: 'A-SECT',
          x: sxL,
          y: toY(clgWorldY) - deckH * 0.75,
          width: sxW,
          height: deckH * 0.75,
          fill: '#64748b',
          fillOpacity: 0.25,
          strokeWidthMm: 0.3,
        })

        if (sB - sA < 0.8) continue
        const label = hitRoom ? hitRoom.name.toUpperCase() : `SPACE ${k + 1}`
        const spanMm = (sB - sA) * mmPerM
        if (spanMm >= 10) {
          primitives.push({
            kind: 'text',
            layer: 'A-ANNO-TEXT',
            x: toX(sMid),
            y: toY(y0 + roomClgH * 0.56),
            text: truncateText(label, Math.max(6, Math.floor(spanMm / 1.5))),
            fontSizeMm: compact ? 1.7 : 2.2,
            fontWeight: 'bold',
            align: 'center',
            baseline: 'middle',
          })
          primitives.push({
            kind: 'text',
            layer: 'A-ANNO-DIMS',
            x: toX(sMid),
            y: toY(y0 + roomClgH * 0.4),
            text: `CLG ${formatDimension(roomClgH, config.unitSystem, { precisionDenom: 2, metricSuffix: true })}`,
            fontSizeMm: compact ? 1.45 : 1.8,
            fontFamily: 'mono',
            align: 'center',
            baseline: 'middle',
          })
        }
      }
    }

    if (cutWallHits.length > 0 && y0 < lowestBearingBaseY) {
      lowestBearingBaseY = y0
      lowestBearingHitsS = cutWallHits.map((h) => h.sM)
      lowestEnclosedEdgesS = levelEnclosedEdges
    }

    // Roof section profile sampled cleanly along the cut line
    const roofSamples = 72
    const upperPts: Array<[number, number]> = []
    let maxCutRoofY = -Infinity

    for (let i = 0; i <= roofSamples; i++) {
      const sM = (cutLenM * i) / roofSamples
      const wx = cut.start[0] + dirX * sM
      const wz = cut.start[1] + dirZ * sM
      let bestY = -Infinity
      for (const seg of lvl.roofShell.segments) {
        const sy = evaluateRoofSegmentSurfaceY(seg, wx, wz, { footprintPadM: 0.05 })
        if (sy !== null && sy > bestY) {
          bestY = sy
        }
      }
      if (bestY > -Infinity) {
        const worldY = y0 + bestY
        if (worldY > maxCutRoofY) maxCutRoofY = worldY
        upperPts.push([toX(sM), toY(worldY)])
      } else if (upperPts.length >= 2) {
        const rafterDepthMm = Math.max(1.4, 0.24 * mmPerM)
        const lowerPts = [...upperPts].reverse().map(([px, py]) => [px, py + rafterDepthMm] as const)
        primitives.push({
          kind: 'polyline',
          layer: 'A-SECT',
          points: [...upperPts, ...lowerPts],
          closed: true,
          fill: '#334155',
          fillOpacity: 0.45,
          strokeWidthMm: 0.42,
        })
        upperPts.length = 0
      } else {
        upperPts.length = 0
      }
    }
    if (upperPts.length >= 2) {
      const rafterDepthMm = Math.max(1.4, 0.24 * mmPerM)
      const lowerPts = [...upperPts].reverse().map(([px, py]) => [px, py + rafterDepthMm] as const)
      primitives.push({
        kind: 'polyline',
        layer: 'A-SECT',
        points: [...upperPts, ...lowerPts],
        closed: true,
        fill: '#334155',
        fillOpacity: 0.45,
        strokeWidthMm: 0.42,
      })
    }
    if (maxCutRoofY > 0.1) {
      datumMarks.set('T.O. ROOF RIDGE', maxCutRoofY)
    }

    // Project roof-hosted features clipped strictly against the section slab `[0, cutLenM] x [-0.75, 0.75]` (`P4-03`)
    const clipSlab = (
      poly: readonly (readonly [number, number])[],
      evalFn: (pt: readonly [number, number]) => number,
    ): Array<readonly [number, number]> => {
      if (poly.length < 3) return []
      const out: Array<readonly [number, number]> = []
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i]!
        const b = poly[(i + 1) % poly.length]!
        const da = evalFn(a)
        const db = evalFn(b)
        const inA = da >= -1e-6
        const inB = db >= -1e-6
        if (inA && inB) {
          out.push(b)
        } else if (inA && !inB) {
          const denom = da - db
          if (Math.abs(denom) > 1e-9) {
            const t = da / denom
            out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])
          }
        } else if (!inA && inB) {
          const denom = da - db
          if (Math.abs(denom) > 1e-9) {
            const t = da / denom
            out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])
          }
          out.push(b)
        }
      }
      return out
    }

    for (const rf of lvl.roofFeatures) {
      const c = Math.cos(rf.rotationRad)
      const s = Math.sin(rf.rotationRad)
      const hw = rf.widthM / 2
      const hd = rf.depthM / 2
      const cornersSP: Array<readonly [number, number]> = (
        [
          [rf.worldX - hw * c - hd * s, rf.worldZ + hw * s - hd * c],
          [rf.worldX + hw * c - hd * s, rf.worldZ - hw * s - hd * c],
          [rf.worldX + hw * c + hd * s, rf.worldZ - hw * s + hd * c],
          [rf.worldX - hw * c + hd * s, rf.worldZ + hw * s + hd * c],
        ] as const
      ).map(([wx, wz]) => [
        (wx - cut.start[0]) * dirX + (wz - cut.start[1]) * dirZ,
        (wx - cut.start[0]) * -dirZ + (wz - cut.start[1]) * dirX,
      ])
      let clipped = clipSlab(cornersSP, (pt) => pt[0])
      clipped = clipSlab(clipped, (pt) => cutLenM - pt[0])
      clipped = clipSlab(clipped, (pt) => pt[1] + 0.75)
      clipped = clipSlab(clipped, (pt) => 0.75 - pt[1])
      if (clipped.length < 3) continue
      const sMin = Math.min(...clipped.map((pt) => pt[0]))
      const sMax = Math.max(...clipped.map((pt) => pt[0]))
      const x1 = toX(sMin)
      const x2 = toX(sMax)
      const xL = Math.min(x1, x2)
      const wMm = Math.max(1.4, Math.abs(x2 - x1))
      const ySurf = toY(y0 + rf.surfaceYM)
      const yTop = toY(y0 + rf.topYM)
      const hMm = Math.max(1.2, ySurf - yTop)

      if (rf.kind === 'skylight') {
        // Light-well break through roof deck + curb + glazing bar on A-GLAZ
        const wellDropMm = Math.max(1.4, 0.24 * mmPerM)
        primitives.push({
          kind: 'rect',
          layer: 'A-GLAZ',
          x: xL,
          y: yTop,
          width: wMm,
          height: hMm + wellDropMm,
          fill: '#bae6fd',
          fillOpacity: 0.26,
          strokeWidthMm: 0.26,
        })
        primitives.push({
          kind: 'line',
          layer: 'A-GLAZ',
          x1: xL - 0.4,
          y1: yTop,
          x2: xL + wMm + 0.4,
          y2: yTop,
          strokeWidthMm: 0.34,
        })
      } else {
        // Vertical chimney / mechanical roof chase / hatch shaft penetrating roof deck
        const penMm = Math.max(1.4, 0.28 * mmPerM)
        primitives.push({
          kind: 'rect',
          layer: rf.kind === 'rooftop-unit' ? 'M-EQPM' : 'A-SECT',
          x: xL,
          y: yTop,
          width: wMm,
          height: hMm + penMm,
          fill: '#e2e8f0',
          fillOpacity: 0.92,
          strokeWidthMm: 0.34,
        })
        if (rf.hasCap) {
          const capH = Math.max(0.6, 0.08 * mmPerM)
          primitives.push({
            kind: 'rect',
            layer: rf.kind === 'rooftop-unit' ? 'M-EQPM' : 'A-SECT',
            x: xL - 0.4,
            y: yTop - capH,
            width: wMm + 0.8,
            height: capH,
            fill: '#94a3b8',
            fillOpacity: 0.9,
            strokeWidthMm: 0.24,
          })
        }
      }
      const labelY = Math.max(viewport.y + 3.0, yTop - (compact ? 2.2 : 3.0))
      primitives.push({
        kind: 'text',
        layer: 'A-ANNO-NOTE',
        x: xL + wMm / 2,
        y: labelY,
        text: rf.mark,
        fontSizeMm: compact ? 1.5 : 1.85,
        fontWeight: 'bold',
        fontFamily: 'mono',
        align: 'center',
        baseline: 'bottom',
      })
    }
  }

  // Stem wall footings anchored under every lowest-level exterior/wing boundary wall at/below grade (`BUG-12` / `R2-BUG-10` / `DOC-O4`)
  if (lowestBearingHitsS.length >= 1 && Number.isFinite(lowestBearingBaseY) && lowestBearingBaseY <= 0.45) {
    const rawFootingXs: number[] = []
    if (lowestEnclosedEdgesS.length >= 2) {
      // Coalesce contiguous or <=0.25m plumbing-chase/double-stud spans into continuous wing intervals
      const mergedWings: Array<[number, number]> = []
      for (let i = 0; i < lowestEnclosedEdgesS.length; i += 2) {
        const a = lowestEnclosedEdgesS[i]!
        const b = lowestEnclosedEdgesS[i + 1]!
        const prev = mergedWings[mergedWings.length - 1]
        if (prev && a - prev[1] <= 0.25 + 1e-6) {
          prev[1] = Math.max(prev[1], b)
        } else {
          mergedWings.push([a, b])
        }
      }
      for (const [wA, wB] of mergedWings) {
        rawFootingXs.push(wA, wB)
      }
    }
    if (rawFootingXs.length === 0) {
      const sMin = Math.min(...lowestBearingHitsS)
      const sMax = Math.max(...lowestBearingHitsS)
      rawFootingXs.push(sMin)
      if (Math.abs(sMax - sMin) > 0.25) rawFootingXs.push(sMax)
    }
    const ftW = Math.max(2.2, 0.45 * mmPerM)
    const ftH = Math.max(1.8, 0.3 * mmPerM)
    const footingTopY = toY(lowestBearingBaseY) + 0.8
    for (const sEdge of rawFootingXs) {
      primitives.push({
        kind: 'rect',
        layer: 'A-SECT',
        x: toX(sEdge) - ftW / 2,
        y: footingTopY,
        width: ftW,
        height: ftH,
        fill: '#64748b',
        fillOpacity: 0.4,
        strokeWidthMm: 0.35,
      })
    }
  }

  // Heavy Finish Grade earth line
  const gX0 = toX(0)
  const gX1 = toX(cutLenM)
  const gLeft = Math.min(gX0, gX1)
  const gRight = Math.max(gX0, gX1)
  primitives.push({
    kind: 'line',
    layer: 'A-SECT',
    x1: gLeft,
    y1: gradeSheetY,
    x2: gRight,
    y2: gradeSheetY,
    strokeWidthMm: 0.65,
  })

  // Right-side Datum Markers (clamped within viewport so oversized scales never collide with Title Block, `DOC-O4`)
  const maxDatumX = viewport.x + viewport.width - (compact ? 28 : 38)
  const datumX = Math.min(maxDatumX, Math.max(gRight + 3, viewport.x + usableW - 4))
  const sortedDatums = [...datumMarks.entries()].sort((a, b) => a[1] - b[1])
  let lastY = Infinity
  for (const [label, elevM] of sortedDatums) {
    const dy = toY(elevM)
    if (Math.abs(lastY - dy) < (compact ? 5.0 : 6.5)) continue
    lastY = dy
    primitives.push({
      kind: 'line',
      layer: 'A-ANNO-DIMS',
      x1: Math.min(gRight - 2, datumX - 2),
      y1: dy,
      x2: datumX + (compact ? 26 : 36),
      y2: dy,
      strokeWidthMm: 0.16,
      lineStyle: 'center',
    })
    primitives.push({
      kind: 'text',
      layer: 'A-ANNO-TEXT',
      x: datumX + 2,
      y: dy - 0.6,
      text: label,
      fontSizeMm: compact ? 1.5 : 1.85,
      fontWeight: 'bold',
      align: 'left',
      baseline: 'bottom',
    })
    primitives.push({
      kind: 'text',
      layer: 'A-ANNO-TEXT',
      x: datumX + 2,
      y: dy + 0.6,
      text: formatElevation(elevM, config.unitSystem),
      fontSizeMm: compact ? 1.45 : 1.8,
      fontFamily: 'mono',
      align: 'left',
      baseline: 'top',
    })
  }

  drawViewportTitle(
    primitives,
    viewport.x + 2,
    viewport.y + viewport.height - (compact ? 5.5 : 7.5),
    '1',
    `BUILDING SECTION ${cut.label}-${cut.label}`,
    scaleLabel,
    compact ? 74 : 112,
  )
}

/**
 * Draw 3 scaled Architectural Assembly Detail callouts hydrated from `surfaces:*` and `structural:*`.
 */
function renderAssemblyDetailsRow(params: {
  readonly primitives: SheetPrimitive[]
  readonly model: ExtractedBuildingModel
  readonly viewport: SheetViewportRect
  readonly compact: boolean
}): void {
  const { primitives, model, viewport, compact } = params
  const env = model.trades.surfaces.envelope
  const strAsm = model.trades.structural.assembly ?? null
  const effStudSize = env?.studSize ?? strAsm?.studSize ?? '2x6'
  const effStudSpacing = env?.studSpacing ?? strAsm?.studSpacing ?? '16" OC'
  const structuralDeckLabel = strAsm
    ? strAsm.floorSystem === 'slab-on-grade'
      ? 'STRUCTURAL DECK: 4" REINFORCED SLAB-ON-GRADE'
      : `STRUCTURAL DECK: ${strAsm.joistDepthIn}" ${strAsm.floorSystem.toUpperCase()} FLOOR SYSTEM`
    : 'STRUCTURAL DECK: 2x10 / TJI JOISTS OR 4" CONC. SLAB'
  const gap = compact ? 5 : 8
  const cardW = (viewport.width - gap * 2) / 3
  const cardH = viewport.height

  const details: ReadonlyArray<{
    readonly num: string
    readonly title: string
    readonly layers: ReadonlyArray<{ readonly label: string; readonly fill: string; readonly thicknessRatio: number }>
  }> = [
    {
      num: '2',
      title: 'TYP. EXTERIOR WALL ASSEMBLY',
      layers: [
        { label: `EXT. CLADDING: ${(env?.exteriorSiding ?? 'fiber-cement-lap').toUpperCase()}`, fill: '#cbd5e1', thicknessRatio: 0.14 },
        { label: 'WRB / RAIN SCREEN + FLASHING', fill: '#93c5fd', thicknessRatio: 0.08 },
        { label: `SHEATHING: ${(env?.exteriorSheathing ?? 'osb-7/16').toUpperCase()}`, fill: '#fde68a', thicknessRatio: 0.14 },
        {
          label: `FRAMING: ${effStudSize} @ ${effStudSpacing} W/ ${(env?.wallInsulationKind ?? 'R-21 BATT').toUpperCase()}`,
          fill: '#fbcfe8',
          thicknessRatio: 0.42,
        },
        { label: `VAPOR CONTROL: ${(env?.vaporBarrier ?? 'kraft-faced').toUpperCase()}`, fill: '#a5f3fc', thicknessRatio: 0.07 },
        { label: `INT. FINISH: 1/2" GYP BD (GA-214 L${env?.drywallFinishLevel ?? 4}) + 2 COATS PAINT`, fill: '#f1f5f9', thicknessRatio: 0.15 },
      ],
    },
    {
      num: '3',
      title: 'TYP. ROOF / ATTIC ASSEMBLY',
      layers: [
        { label: `ROOFING: ${(env?.roofMaterial ?? 'asphalt-architectural').toUpperCase()}`, fill: '#94a3b8', thicknessRatio: 0.16 },
        { label: 'SYNTHETIC UNDERLAYMENT + ICE/WATER SHIELD', fill: '#64748b', thicknessRatio: 0.09 },
        { label: 'ROOF DECK: 1/2" CDX PLYWOOD / OSB W/ H-CLIPS', fill: '#fde68a', thicknessRatio: 0.15 },
        { label: `ATTIC / CAVITY: ${(env?.atticInsulationKind ?? 'BLOWN R-49').toUpperCase()} + VENT BAFFLES`, fill: '#fbcfe8', thicknessRatio: 0.44 },
        { label: 'CEILING: 5/8" SAG-RESISTANT GYP BD', fill: '#f1f5f9', thicknessRatio: 0.16 },
      ],
    },
    {
      num: '4',
      title: 'TYP. FLOOR / SLAB ASSEMBLY',
      layers: [
        { label: 'FINISH FLOORING: HARDWOOD / TILE / LVP PER A4.01', fill: '#fed7aa', thicknessRatio: 0.16 },
        { label: 'UNDERLAYMENT / ACOUSTIC MEMBRANE', fill: '#bfdbfe', thicknessRatio: 0.08 },
        { label: 'SUBFLOOR: 23/32" T&G OSB GLUED & SCREWED', fill: '#fde68a', thicknessRatio: 0.16 },
        { label: structuralDeckLabel, fill: '#cbd5e1', thicknessRatio: 0.42 },
        { label: '6-MIL POLY VAPOR RETARDER / 4" GRAVEL BASE (AT GRADE)', fill: '#e2e8f0', thicknessRatio: 0.18 },
      ],
    },
  ]

  for (let i = 0; i < details.length; i++) {
    const det = details[i]!
    const cx = viewport.x + i * (cardW + gap)
    const cy = viewport.y

    primitives.push({
      kind: 'rect',
      layer: 'A-ANNO-TTLB',
      x: cx,
      y: cy,
      width: cardW,
      height: cardH,
      fill: 'none',
      strokeWidthMm: 0.25,
    })

    const diagramX = cx + (compact ? 4 : 6)
    const diagramY = cy + (compact ? 5 : 8)
    const diagramW = Math.min(compact ? 18 : 28, cardW * 0.24)
    const diagramH = Math.max(22, cardH - (compact ? 22 : 30))
    const labelStartX = diagramX + diagramW + (compact ? 6 : 9)
    const maxChars = Math.max(18, Math.floor((cx + cardW - labelStartX - 3) / (compact ? 1.05 : 1.3)))

    let curY = diagramY
    for (const lyr of det.layers) {
      const lh = diagramH * lyr.thicknessRatio
      primitives.push({
        kind: 'rect',
        layer: 'A-DETL',
        x: diagramX,
        y: curY,
        width: diagramW,
        height: lh,
        fill: lyr.fill,
        fillOpacity: 0.72,
        strokeWidthMm: 0.22,
      })
      const midY = curY + lh / 2
      // Leader line to layer callout text
      primitives.push({
        kind: 'line',
        layer: 'A-ANNO-DIMS',
        x1: diagramX + diagramW,
        y1: midY,
        x2: labelStartX - 1.5,
        y2: midY,
        strokeWidthMm: 0.15,
      })
      primitives.push({
        kind: 'text',
        layer: 'A-ANNO-TEXT',
        x: labelStartX,
        y: midY,
        text: truncateText(lyr.label, maxChars),
        fontSizeMm: compact ? 1.55 : 2.0,
        fontFamily: 'mono',
        align: 'left',
        baseline: 'middle',
      })
      curY += lh
    }

    drawViewportTitle(
      primitives,
      cx + 2.5,
      cy + cardH - (compact ? 5.2 : 7.0),
      det.num,
      det.title,
      'N.T.S. (DIAGRAMMATIC)',
      cardW - 5,
    )
  }
}

function buildSingleSectionSheet(params: {
  readonly model: ExtractedBuildingModel
  readonly cut: ExtractedSectionCut
  readonly sheetId: string
  readonly sheetIndexPos: number
  readonly sheetCount: number
}): SheetDocument {
  const { model, cut, sheetId, sheetIndexPos, sheetCount } = params
  const { config } = model
  const compact = config.paperSize === 'ANSI_B' || config.paperSize === 'ISO_A3'
  const cutLenM = Math.max(
    4,
    Math.hypot(cut.end[0] - cut.start[0], cut.end[1] - cut.start[1]),
  )
  const minBaseElevationM = Math.min(0, ...model.levels.map((l) => l.baseElevationM))
  const maxTopY = Math.max(
    model.maxRidgeHeightM,
    ...model.levels.map((l) => l.baseElevationM + l.heightM),
  )
  const totalHeightM = Math.max(4, maxTopY - minBaseElevationM + 1.8)

  const probe = buildSheetFrameAndTitleBlock({
    config,
    sheetId,
    title: 'Building Sections & Details',
    subtitle: `Cross-Section ${cut.label}-${cut.label} & Envelope Assemblies`,
    scaleLabel: 'TBD',
    sheetIndexPos,
    sheetCount,
  })
  const drawArea = probe.layout.drawArea
  const gap = compact ? 6 : 10
  const topH = drawArea.height * 0.56 - gap / 2
  const botH = drawArea.height - topH - gap

  const scale = resolveViewportScale({
    worldWidthM: cutLenM,
    worldHeightM: totalHeightM,
    viewportWidthMm: Math.max(40, drawArea.width - (compact ? 30 : 42)),
    viewportHeightMm: Math.max(30, topH - (compact ? 16 : 22)),
    unitSystem: config.unitSystem,
    preset: config.scalePreset,
    fillFraction: 0.88,
  })

  const { layout, primitives } = buildSheetFrameAndTitleBlock({
    config,
    sheetId,
    title: 'Building Sections & Details',
    subtitle: `Cross-Section ${cut.label}-${cut.label} & Envelope Assemblies`,
    scaleLabel: scale.label,
    sheetIndexPos,
    sheetCount,
  })

  renderCrossSection({
    primitives,
    model,
    cut,
    viewport: { x: drawArea.x, y: drawArea.y, width: drawArea.width, height: topH },
    mmPerM: scale.mmPerM,
    scaleLabel: scale.label,
    minBaseElevationM,
    compact,
  })

  renderAssemblyDetailsRow({
    primitives,
    model,
    viewport: { x: drawArea.x, y: drawArea.y + topH + gap, width: drawArea.width, height: botH },
    compact,
  })

  return {
    sheetId,
    discipline: 'A',
    title: 'Building Sections & Details',
    subtitle: `Cross-Section ${cut.label}-${cut.label} & Envelope Assemblies`,
    scaleLabel: scale.label,
    scaleRatio: scale.ratio,
    paperSize: config.paperSize,
    widthMm: layout.widthMm,
    heightMm: layout.heightMm,
    unitSystem: config.unitSystem,
    primitives,
    layersUsed: collectLayersUsed(primitives),
    notes: [],
  }
}

function resolveFallbackCut(model: ExtractedBuildingModel): ExtractedSectionCut {
  const autoCut = computeAutoSectionCutLine(model.levels, model.overallBounds)
  return {
    id: 'fallback-section-a',
    label: 'A',
    sheetRef: 'A3.01',
    start: autoCut.start,
    end: autoCut.end,
    lookDirection: 1,
    autoGenerated: true,
  }
}

/**
 * Build one section sheet per `docs:section-cut` (`A3.01`, `A3.02`, ...) with safe fallback
 * when `model.sectionCuts` is empty (`BUG-11`).
 */
export function buildSectionSheets(params: {
  readonly model: ExtractedBuildingModel
  readonly startIndexPos: number
  readonly sheetCount: number
}): SheetDocument[] {
  const { model, startIndexPos, sheetCount } = params
  const cuts = model.sectionCuts.length > 0 ? model.sectionCuts : [resolveFallbackCut(model)]
  const usedIds = new Set<string>()
  return cuts.map((cut, idx) => {
    // Honor unique explicit `cut.sheetRef` so section sheets match floorplan callout bubbles (`R2-CON-02`)
    const preferred = cut.sheetRef?.trim()
    let sheetId = preferred && !usedIds.has(preferred) ? preferred : `A3.${String(idx + 1).padStart(2, '0')}`
    let suffix = idx + 1
    while (usedIds.has(sheetId)) {
      suffix += 1
      sheetId = `A3.${String(suffix).padStart(2, '0')}`
    }
    usedIds.add(sheetId)
    return buildSingleSectionSheet({
      model,
      cut,
      sheetId,
      sheetIndexPos: startIndexPos + idx,
      sheetCount,
    })
  })
}

export function buildSectionSheet(params: {
  readonly model: ExtractedBuildingModel
  readonly sheetIndexPos: number
  readonly sheetCount: number
}): SheetDocument {
  const cut = params.model.sectionCuts[0] ?? resolveFallbackCut(params.model)
  return buildSingleSectionSheet({
    model: params.model,
    cut,
    sheetId: 'A3.01',
    sheetIndexPos: params.sheetIndexPos,
    sheetCount: params.sheetCount,
  })
}
