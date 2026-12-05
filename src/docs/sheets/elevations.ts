/**
 * Sheets A2.01 & A2.02 — 4-Side Orthographic Exterior Elevations (North, South, East, West)
 * (`src/docs/sheets/elevations.ts`).
 *
 * Projects multi-story walls, doors, windows (with frame/mullion detail), porch columns, and
 * all 7 canonical `@kruschdev/pascal-mep-kernel` roof shells (`flat`, `shed`, `gable`, `hip`,
 * `dutch`, `mansard`, `conical`) in a unified depth-sorted painter's queue with effective roof
 * axes (`effWidth`/`effDepth`/`effCos`/`effSin`), basement vertical clearance, and right-side
 * elevation datum markers.
 *
 * Pure framework-free TypeScript (`./docs` purity gate).
 */

import { evaluateRoofSegmentSurfaceY } from '@kruschdev/pascal-mep-kernel/anatomy'
import {
  buildSheetFrameAndTitleBlock,
  collectLayersUsed,
  drawViewportTitle,
} from '../titleblock'
import type {
  ExtractedBuildingModel,
  SheetDocument,
  SheetPrimitive,
  SheetViewportRect,
} from '../types'
import { formatElevation, formatRoofPitch, resolveViewportScale } from '../units'

export type ElevationDirection = 'SOUTH' | 'NORTH' | 'EAST' | 'WEST'

type ElevationDrawItem = {
  readonly depth: number // Larger = closer to viewer (drawn later on top)
  readonly priority: number // Tie-breaker at equal depth: 0 = wall, 1 = column, 2 = roof
  readonly emit: () => void
}

function projectCoord(x: number, z: number, dir: ElevationDirection): { readonly h: number; readonly depth: number } {
  switch (dir) {
    case 'SOUTH':
      return { h: x, depth: z }
    case 'NORTH':
      return { h: -x, depth: -z }
    case 'EAST':
      return { h: -z, depth: x }
    case 'WEST':
      return { h: z, depth: -x }
  }
}

function unprojectPoint(h: number, d: number, dir: ElevationDirection): [number, number] {
  switch (dir) {
    case 'SOUTH':
      return [h, d]
    case 'NORTH':
      return [-h, -d]
    case 'EAST':
      return [d, -h]
    case 'WEST':
      return [-d, h]
  }
}

function renderSingleElevation(params: {
  readonly primitives: SheetPrimitive[]
  readonly model: ExtractedBuildingModel
  readonly direction: ElevationDirection
  readonly viewport: SheetViewportRect
  readonly detailNum: string
  readonly mmPerM: number
  readonly scaleLabel: string
  readonly minBaseElevationM: number
  readonly compact: boolean
}): void {
  const {
    primitives,
    model,
    direction,
    viewport,
    detailNum,
    mmPerM,
    scaleLabel,
    minBaseElevationM,
    compact,
  } = params
  const { config, overallBounds } = model

  const corners = [
    projectCoord(overallBounds.minX, overallBounds.minZ, direction),
    projectCoord(overallBounds.maxX, overallBounds.minZ, direction),
    projectCoord(overallBounds.maxX, overallBounds.maxZ, direction),
    projectCoord(overallBounds.minX, overallBounds.maxZ, direction),
  ]
  const minH = Math.min(...corners.map((c) => c.h))
  const maxH = Math.max(...corners.map((c) => c.h))
  const spanH = Math.max(2, maxH - minH)

  const datumRightReserve = compact ? 30 : 42
  const titleBottomReserve = compact ? 13 : 17
  const usableW = Math.max(40, viewport.width - datumRightReserve)
  const usableH = Math.max(30, viewport.height - titleBottomReserve)

  const hMid = (minH + maxH) / 2
  const vpCenterX = viewport.x + usableW / 2
  // Shift grade line upward when below-grade basement levels exist (`OPT-03`)
  const belowGradeShiftMm = Math.max(0, -minBaseElevationM) * mmPerM
  const gradeSheetY = viewport.y + usableH - (compact ? 4 : 6) - belowGradeShiftMm

  const toX = (h: number): number => vpCenterX + (h - hMid) * mmPerM
  const toY = (worldY: number): number => gradeSheetY - worldY * mmPerM

  const drawQueue: ElevationDrawItem[] = []
  const datumMarks = new Map<string, number>()
  datumMarks.set('T.O. FINISH GRADE', 0)

  const sidingKind = model.trades.surfaces.envelope?.exteriorSiding ?? ''
  let maxProjectedRoofY = 0
  let dominantPitchDeg = 0

  for (let li = 0; li < model.levels.length; li++) {
    const lvl = model.levels[li]!
    const y0 = lvl.baseElevationM
    const y1 = lvl.baseElevationM + lvl.heightM
    datumMarks.set(`T.O. L${li + 1} SUBFLOOR`, y0)
    datumMarks.set(`T.O. L${li + 1} PLATE`, y1)

    const doorMap = new Map(lvl.doors.map((d) => [d.id, d]))
    const winMap = new Map(lvl.windows.map((w) => [w.id, w]))

    // 1. Queue walls
    for (const wall of lvl.walls) {
      const pA = projectCoord(wall.start[0], wall.start[1], direction)
      const pB = projectCoord(wall.end[0], wall.end[1], direction)
      if (Math.abs(pB.h - pA.h) < 0.08) continue

      const h0 = Math.min(pA.h, pB.h)
      const h1 = Math.max(pA.h, pB.h)
      const depth = (pA.depth + pB.depth) / 2
      const yTopWorld = y0 + wall.heightM

      const ops = wall.openings.map((op) => {
        const sX = wall.start[0] + wall.ux * op.startU
        const sZ = wall.start[1] + wall.uz * op.startU
        const eX = wall.start[0] + wall.ux * op.endU
        const eZ = wall.start[1] + wall.uz * op.endU
        const oA = projectCoord(sX, sZ, direction)
        const oB = projectCoord(eX, eZ, direction)
        const extraDoor = doorMap.get(op.id)
        const extraWin = winMap.get(op.id)
        return {
          kind: op.kind,
          h0: Math.min(oA.h, oB.h),
          h1: Math.max(oA.h, oB.h),
          yBot: y0 + op.rawSillYM,
          yTop: y0 + op.headYM,
          colSplits: extraWin?.columnSplits ?? extraDoor?.leafCount ?? 1,
          rowSplits: extraWin?.rowSplits ?? 1,
        }
      })

      drawQueue.push({
        depth,
        priority: 0,
        emit: () => {
          const xL = toX(h0)
          const xR = toX(h1)
          const yTop = toY(yTopWorld)
          const yBot = toY(y0)
          primitives.push({
            kind: 'rect',
            layer: 'A-ELEV',
            x: xL,
            y: yTop,
            width: xR - xL,
            height: yBot - yTop,
            fill: '#ffffff',
            fillOpacity: 0.98,
            strokeWidthMm: 0.34,
          })

          // Clamp lap-siding hatch strictly above grade so below-grade basement walls stay un-sided (`R2-OPT-08`)
          const sidingBotY = Math.min(yBot, gradeSheetY)
          if (/lap|cedar|vinyl|smartside/i.test(sidingKind) && sidingBotY - yTop > 8) {
            const lapStepMm = Math.max(1.8, 0.2 * mmPerM)
            for (let sy = yTop + lapStepMm; sy < sidingBotY - 0.8; sy += lapStepMm) {
              primitives.push({
                kind: 'line',
                layer: 'A-WALL-PATT',
                x1: xL + 0.3,
                y1: sy,
                x2: xR - 0.3,
                y2: sy,
                strokeWidthMm: 0.08,
                opacity: 0.45,
              })
            }
          }

          for (const op of ops) {
            const oxL = toX(op.h0)
            const oxR = toX(op.h1)
            const oyTop = toY(op.yTop)
            const oyBot = toY(op.yBot)
            const ow = Math.max(0.6, oxR - oxL)
            const oh = Math.max(0.6, oyBot - oyTop)
            const opLayer = op.kind === 'door' ? 'A-DOOR' : 'A-GLAZ'

            primitives.push({
              kind: 'rect',
              layer: opLayer,
              x: oxL,
              y: oyTop,
              width: ow,
              height: oh,
              fill: op.kind === 'window' ? '#e0f2fe' : '#f1f5f9',
              fillOpacity: op.kind === 'window' ? 0.45 : 0.6,
              strokeWidthMm: 0.24,
            })
            const inset = Math.min(0.8, ow * 0.12, oh * 0.12)
            if (ow > inset * 3 && oh > inset * 3) {
              primitives.push({
                kind: 'rect',
                layer: opLayer,
                x: oxL + inset,
                y: oyTop + inset,
                width: ow - inset * 2,
                height: oh - inset * 2,
                fill: 'none',
                strokeWidthMm: 0.14,
              })
            }
            for (let c = 1; c < op.colSplits; c++) {
              const mx = oxL + (ow * c) / op.colSplits
              primitives.push({
                kind: 'line',
                layer: opLayer,
                x1: mx,
                y1: oyTop,
                x2: mx,
                y2: oyBot,
                strokeWidthMm: 0.14,
              })
            }
            for (let r = 1; r < op.rowSplits; r++) {
              const my = oyTop + (oh * r) / op.rowSplits
              primitives.push({
                kind: 'line',
                layer: opLayer,
                x1: oxL,
                y1: my,
                x2: oxL + ow,
                y2: my,
                strokeWidthMm: 0.14,
              })
            }
            if (op.kind === 'window') {
              primitives.push({
                kind: 'line',
                layer: opLayer,
                x1: oxL - 0.6,
                y1: oyBot + 0.4,
                x2: oxL + ow + 0.6,
                y2: oyBot + 0.4,
                strokeWidthMm: 0.26,
              })
            }
          }
        },
      })
    }

    // 2. Queue porch & architectural columns with exact rotated projected width (`BUG-10` / `R2-BUG-08`)
    for (const col of lvl.columns) {
      const pCol = projectCoord(col.position[0], col.position[2], direction)
      let colMinH = pCol.h - col.widthM / 2
      let colMaxH = pCol.h + col.widthM / 2
      if (col.crossSection !== 'round') {
        const cos = Math.cos(col.rotation ?? 0)
        const sin = Math.sin(col.rotation ?? 0)
        const hw = col.widthM / 2
        const hd = col.depthM / 2
        const cHs = [
          projectCoord(col.position[0] - hw * cos - hd * sin, col.position[2] + hw * sin - hd * cos, direction).h,
          projectCoord(col.position[0] + hw * cos - hd * sin, col.position[2] - hw * sin - hd * cos, direction).h,
          projectCoord(col.position[0] + hw * cos + hd * sin, col.position[2] - hw * sin + hd * cos, direction).h,
          projectCoord(col.position[0] - hw * cos + hd * sin, col.position[2] + hw * sin + hd * cos, direction).h,
        ]
        colMinH = Math.min(...cHs)
        colMaxH = Math.max(...cHs)
      }
      const colW = Math.max(0.1, colMaxH - colMinH)
      const colCenterH = (colMinH + colMaxH) / 2
      const colBaseY = y0 + col.position[1]
      const colTopY = colBaseY + col.heightM
      drawQueue.push({
        depth: pCol.depth,
        priority: 1,
        emit: () => {
          const xL = toX(colCenterH - colW / 2)
          const xR = toX(colCenterH + colW / 2)
          const yTop = toY(colTopY)
          const yBot = toY(colBaseY)
          primitives.push({
            kind: 'rect',
            layer: 'A-ELEV',
            x: xL,
            y: yTop,
            width: Math.max(0.8, xR - xL),
            height: Math.max(1, yBot - yTop),
            fill: '#f8fafc',
            fillOpacity: 0.98,
            strokeWidthMm: 0.28,
          })
        },
      })
    }

    // 3. Queue roof segments using effective axes (`effWidth`/`effDepth`/`effCos`/`effSin`)
    // and gable/shed end-overhang rules (`BUG-09` & `R2-BUG-07`)
    const roofSampleCount = 48
    const depthSampleCount = 14

    for (const seg of lvl.roofShell.segments) {
      const hasEndOverhang = seg.roofType !== 'gable' && seg.roofType !== 'shed'
      const hw = seg.effWidth / 2 + (hasEndOverhang ? seg.overhangM : 0)
      const hd = seg.effDepth / 2 + seg.overhangM

      const segCorners = [
        projectCoord(seg.cx - hw * seg.effCos - hd * seg.effSin, seg.cz + hw * seg.effSin - hd * seg.effCos, direction),
        projectCoord(seg.cx + hw * seg.effCos - hd * seg.effSin, seg.cz - hw * seg.effSin - hd * seg.effCos, direction),
        projectCoord(seg.cx + hw * seg.effCos + hd * seg.effSin, seg.cz - hw * seg.effSin + hd * seg.effCos, direction),
        projectCoord(seg.cx - hw * seg.effCos + hd * seg.effSin, seg.cz + hw * seg.effSin + hd * seg.effCos, direction),
      ]
      const sMinH = Math.min(...segCorners.map((c) => c.h))
      const sMaxH = Math.max(...segCorners.map((c) => c.h))
      const sMinD = Math.min(...segCorners.map((c) => c.depth))
      const sMaxD = Math.max(...segCorners.map((c) => c.depth))
      if (sMaxH - sMinH < 0.2) continue

      const sampled: Array<{ h: number; y: number }> = []
      const eaveWorldY = y0 + seg.eaveY

      for (let i = 0; i <= roofSampleCount; i++) {
        const h = sMinH + ((sMaxH - sMinH) * i) / roofSampleCount
        let bestY = -Infinity
        for (let j = 0; j <= depthSampleCount; j++) {
          const d = sMinD + ((sMaxD - sMinD) * j) / depthSampleCount
          const [wx, wz] = unprojectPoint(h, d, direction)
          const sy = evaluateRoofSegmentSurfaceY(seg, wx, wz, { footprintPadM: 0.05 })
          if (sy !== null && sy > bestY) {
            bestY = sy
          }
        }
        if (bestY > -Infinity) {
          const worldY = y0 + bestY
          if (worldY > maxProjectedRoofY) {
            maxProjectedRoofY = worldY
            dominantPitchDeg = seg.pitchDeg
          }
          sampled.push({ h, y: worldY })
        }
      }

      if (sampled.length >= 2) {
        const first = sampled[0]!
        const last = sampled[sampled.length - 1]!
        const baseYLeft = Math.min(eaveWorldY, first.y)
        const baseYRight = Math.min(eaveWorldY, last.y)
        const polyPts: Array<[number, number]> = [
          [toX(first.h), toY(baseYLeft)],
          ...sampled.map((pt) => [toX(pt.h), toY(pt.y)] as [number, number]),
          [toX(last.h), toY(baseYRight)],
        ]
        // Sort roof by near-front eave depth (`sMaxD - 0.02`) so foreground eaves/porch roofs occlude walls
        // directly behind them while attached rear wing roofs stay behind taller foreground facades (`BUG-10` / `R2-BUG-06`)
        const roofDepth = sMaxD - 0.02
        drawQueue.push({
          depth: roofDepth,
          priority: 2,
          emit: () => {
            primitives.push({
              kind: 'polyline',
              layer: 'A-ELEV',
              points: polyPts,
              closed: true,
              fill: '#e2e8f0',
              fillOpacity: 0.96,
              strokeWidthMm: 0.38,
            })
          },
        })
      }
    }

    // 3b. Queue roof-hosted features (skylights, chimneys, mechanical roof chases/hatches/vents)
    for (const rf of lvl.roofFeatures) {
      const hw = rf.widthM / 2
      const hd = rf.depthM / 2
      const c = Math.cos(rf.rotationRad)
      const s = Math.sin(rf.rotationRad)
      const projCorners = [
        projectCoord(rf.worldX - hw * c - hd * s, rf.worldZ + hw * s - hd * c, direction),
        projectCoord(rf.worldX + hw * c - hd * s, rf.worldZ - hw * s - hd * c, direction),
        projectCoord(rf.worldX + hw * c + hd * s, rf.worldZ - hw * s + hd * c, direction),
        projectCoord(rf.worldX - hw * c + hd * s, rf.worldZ + hw * s + hd * c, direction),
      ]
      const fMinH = Math.min(...projCorners.map((p) => p.h))
      const fMaxH = Math.max(...projCorners.map((p) => p.h))
      const fMaxD = Math.max(...projCorners.map((p) => p.depth))
      const xL = toX(fMinH)
      const xR = toX(fMaxH)
      const wMm = Math.max(1.2, xR - xL)
      const baseWorldY = y0 + rf.surfaceYM
      const topWorldY = y0 + rf.topYM
      const yBot = toY(baseWorldY)
      const yTop = toY(topWorldY)
      const hMm = Math.max(1.0, yBot - yTop)

      drawQueue.push({
        depth: fMaxD + 0.05,
        priority: 3,
        emit: () => {
          if (rf.kind === 'skylight') {
            const curbMm = Math.max(0.7, Math.min(hMm, (rf.curbHeightM + 0.06) * mmPerM))
            primitives.push({
              kind: 'rect',
              layer: 'A-ELEV',
              x: xL,
              y: yBot - curbMm,
              width: wMm,
              height: curbMm,
              fill: '#cbd5e1',
              fillOpacity: 0.92,
              strokeWidthMm: 0.24,
            })
            if (rf.lanternHeightM > 0.05) {
              const midX = (xL + xR) / 2
              primitives.push({
                kind: 'polyline',
                layer: 'A-GLAZ',
                points: [
                  [xL, yBot - curbMm],
                  [midX, yTop],
                  [xR, yBot - curbMm],
                ],
                closed: true,
                fill: '#bae6fd',
                fillOpacity: 0.35,
                strokeWidthMm: 0.22,
              })
            } else {
              primitives.push({
                kind: 'line',
                layer: 'A-GLAZ',
                x1: xL - 0.3,
                y1: yBot - curbMm,
                x2: xR + 0.3,
                y2: yBot - curbMm,
                strokeWidthMm: 0.32,
              })
            }
          } else if (rf.kind === 'chimney') {
            // Chimney vertical masonry shaft + cap overhang + flue pot(s)
            primitives.push({
              kind: 'rect',
              layer: 'A-ELEV',
              x: xL,
              y: yTop,
              width: wMm,
              height: hMm,
              fill: '#f1f5f9',
              fillOpacity: 0.96,
              strokeWidthMm: 0.32,
            })
            if (rf.hasCap) {
              const capH = Math.max(0.7, 0.08 * mmPerM)
              const capOv = Math.max(0.4, 0.05 * mmPerM)
              primitives.push({
                kind: 'rect',
                layer: 'A-ELEV',
                x: xL - capOv,
                y: yTop - capH,
                width: wMm + capOv * 2,
                height: capH,
                fill: '#cbd5e1',
                fillOpacity: 0.96,
                strokeWidthMm: 0.28,
              })
            }
            const flues = Math.max(0, Math.min(3, rf.flueCount))
            if (flues > 0) {
              const flueH = Math.max(0.8, 0.24 * mmPerM)
              const flueW = Math.max(0.7, Math.min(wMm / (flues * 1.8), 0.22 * mmPerM))
              const capTop = rf.hasCap ? yTop - Math.max(0.7, 0.08 * mmPerM) : yTop
              for (let fi = 0; fi < flues; fi++) {
                const fx = xL + ((fi + 0.5) / flues) * wMm - flueW / 2
                primitives.push({
                  kind: 'rect',
                  layer: 'A-ELEV',
                  x: fx,
                  y: capTop - flueH,
                  width: flueW,
                  height: flueH,
                  fill: '#94a3b8',
                  fillOpacity: 0.85,
                  strokeWidthMm: 0.2,
                })
              }
            }
          } else {
            // Mechanical roof chase, access hatch, box-vent, or rooftop HVAC unit
            primitives.push({
              kind: 'rect',
              layer: rf.kind === 'rooftop-unit' ? 'M-EQPM' : 'A-ELEV',
              x: xL,
              y: yTop,
              width: wMm,
              height: hMm,
              fill: '#e2e8f0',
              fillOpacity: 0.94,
              strokeWidthMm: 0.26,
            })
            const lidH = Math.max(0.5, 0.06 * mmPerM)
            primitives.push({
              kind: 'rect',
              layer: rf.kind === 'rooftop-unit' ? 'M-EQPM' : 'A-ELEV',
              x: xL - 0.35,
              y: yTop - lidH,
              width: wMm + 0.7,
              height: lidH,
              fill: '#94a3b8',
              fillOpacity: 0.9,
              strokeWidthMm: 0.22,
            })
          }
        },
      })
    }
  }

  // Paint back-to-front in unified depth-sorted order
  drawQueue.sort((a, b) => a.depth - b.depth || a.priority - b.priority)
  for (const item of drawQueue) item.emit()

  if (maxProjectedRoofY > 0.1) {
    datumMarks.set('T.O. RIDGE', maxProjectedRoofY)
  }

  // 4. Heavy Ground / Finish Grade Line
  const gradeLeft = toX(minH - 1.5)
  const gradeRight = toX(maxH + 1.5)
  primitives.push({
    kind: 'line',
    layer: 'A-ELEV',
    x1: gradeLeft,
    y1: gradeSheetY,
    x2: gradeRight,
    y2: gradeSheetY,
    strokeWidthMm: 0.65,
  })

  // 5. Roof Pitch Triangle Callout
  if (dominantPitchDeg > 0.5 && maxProjectedRoofY > 1) {
    const pitchLabel = formatRoofPitch(dominantPitchDeg, config.unitSystem)
    const ptx = toX(hMid + spanH * 0.18)
    const pty = toY(maxProjectedRoofY) - 2
    primitives.push({
      kind: 'polyline',
      layer: 'A-ANNO-SYMB',
      points: [
        [ptx, pty + 4],
        [ptx + 8, pty + 4],
        [ptx + 8, pty],
      ],
      closed: true,
      fill: 'none',
      strokeWidthMm: 0.2,
    })
    primitives.push({
      kind: 'text',
      layer: 'A-ANNO-TEXT',
      x: ptx + 9.5,
      y: pty + 2,
      text: pitchLabel,
      fontSizeMm: compact ? 1.8 : 2.2,
      fontFamily: 'mono',
      fontWeight: 'bold',
      align: 'left',
      baseline: 'middle',
    })
  }

  // 6. Right-Side Elevation Datum Markers (clamped within viewport so oversized scales never collide with Title Block, `DOC-O4`)
  const maxDatumX = viewport.x + viewport.width - (compact ? 30 : 40)
  const datumX = Math.min(maxDatumX, Math.max(gradeRight + 3, viewport.x + usableW - 4))
  const sortedDatums = [...datumMarks.entries()].sort((a, b) => a[1] - b[1])
  let lastLabelY = Infinity
  for (const [label, elevM] of sortedDatums) {
    const dy = toY(elevM)
    if (Math.abs(lastLabelY - dy) < (compact ? 4.8 : 6.2)) continue
    lastLabelY = dy

    primitives.push({
      kind: 'line',
      layer: 'A-ANNO-DIMS',
      x1: Math.min(gradeRight - 2, datumX - 2),
      y1: dy,
      x2: datumX + (compact ? 28 : 38),
      y2: dy,
      strokeWidthMm: 0.16,
      lineStyle: 'center',
    })
    primitives.push({
      kind: 'circle',
      layer: 'A-ANNO-SYMB',
      cx: datumX,
      cy: dy,
      r: 1.4,
      fill: 'none',
      strokeWidthMm: 0.2,
    })
    primitives.push({
      kind: 'text',
      layer: 'A-ANNO-TEXT',
      x: datumX + 2.4,
      y: dy - 0.7,
      text: label,
      fontSizeMm: compact ? 1.55 : 1.9,
      fontWeight: 'bold',
      align: 'left',
      baseline: 'bottom',
    })
    primitives.push({
      kind: 'text',
      layer: 'A-ANNO-TEXT',
      x: datumX + 2.4,
      y: dy + 0.6,
      text: formatElevation(elevM, config.unitSystem),
      fontSizeMm: compact ? 1.5 : 1.85,
      fontFamily: 'mono',
      align: 'left',
      baseline: 'top',
    })
  }

  const env = model.trades.surfaces.envelope
  if (env) {
    primitives.push({
      kind: 'text',
      layer: 'A-ANNO-NOTE',
      x: viewport.x + 2,
      y: viewport.y + 3,
      text: `CLADDING: ${env.exteriorSiding.toUpperCase()}  |  ROOF: ${env.roofMaterial.toUpperCase()}`,
      fontSizeMm: compact ? 1.65 : 2.0,
      fontFamily: 'mono',
      align: 'left',
      baseline: 'top',
    })
  }

  drawViewportTitle(
    primitives,
    viewport.x + 2,
    viewport.y + viewport.height - (compact ? 5.5 : 7.5),
    detailNum,
    `${direction} EXTERIOR ELEVATION`,
    scaleLabel,
    compact ? 72 : 104,
  )
}

export function buildElevationSheets(params: {
  readonly model: ExtractedBuildingModel
  readonly startIndexPos: number
  readonly sheetCount: number
}): SheetDocument[] {
  const { model, startIndexPos, sheetCount } = params
  const { config, overallBounds } = model
  const compact = config.paperSize === 'ANSI_B' || config.paperSize === 'ISO_A3'

  const pairs: ReadonlyArray<{
    readonly sheetId: string
    readonly title: string
    readonly dirs: readonly [ElevationDirection, ElevationDirection]
  }> = [
    { sheetId: 'A2.01', title: 'Exterior Elevations (South / North)', dirs: ['SOUTH', 'NORTH'] },
    { sheetId: 'A2.02', title: 'Exterior Elevations (East / West)', dirs: ['EAST', 'WEST'] },
  ]

  const minBaseElevationM = Math.min(0, ...model.levels.map((l) => l.baseElevationM))
  const maxHorizSpanM = Math.max(
    4,
    overallBounds.maxX - overallBounds.minX + 3,
    overallBounds.maxZ - overallBounds.minZ + 3,
  )
  const totalHeightM = Math.max(4, model.maxRidgeHeightM - minBaseElevationM + 1.8)

  return pairs.map((pair, idx) => {
    const probe = buildSheetFrameAndTitleBlock({
      config,
      sheetId: pair.sheetId,
      title: pair.title,
      subtitle: 'Orthographic Exterior Elevations',
      scaleLabel: 'TBD',
      sheetIndexPos: startIndexPos + idx,
      sheetCount,
    })
    const drawArea = probe.layout.drawArea
    const gapMm = compact ? 6 : 10
    const halfH = (drawArea.height - gapMm) / 2
    const datumReserve = compact ? 30 : 42

    const scale = resolveViewportScale({
      worldWidthM: maxHorizSpanM,
      worldHeightM: totalHeightM,
      viewportWidthMm: Math.max(40, drawArea.width - datumReserve),
      viewportHeightMm: Math.max(30, halfH - (compact ? 16 : 22)),
      unitSystem: config.unitSystem,
      preset: config.scalePreset,
      fillFraction: 0.88,
    })

    const { layout, primitives } = buildSheetFrameAndTitleBlock({
      config,
      sheetId: pair.sheetId,
      title: pair.title,
      subtitle: 'Orthographic Exterior Elevations',
      scaleLabel: scale.label,
      sheetIndexPos: startIndexPos + idx,
      sheetCount,
    })

    const topVp: SheetViewportRect = {
      x: drawArea.x,
      y: drawArea.y,
      width: drawArea.width,
      height: halfH,
    }
    const botVp: SheetViewportRect = {
      x: drawArea.x,
      y: drawArea.y + halfH + gapMm,
      width: drawArea.width,
      height: halfH,
    }

    renderSingleElevation({
      primitives,
      model,
      direction: pair.dirs[0],
      viewport: topVp,
      detailNum: '1',
      mmPerM: scale.mmPerM,
      scaleLabel: scale.label,
      minBaseElevationM,
      compact,
    })
    renderSingleElevation({
      primitives,
      model,
      direction: pair.dirs[1],
      viewport: botVp,
      detailNum: '2',
      mmPerM: scale.mmPerM,
      scaleLabel: scale.label,
      minBaseElevationM,
      compact,
    })

    return {
      sheetId: pair.sheetId,
      discipline: 'A',
      title: pair.title,
      subtitle: 'Orthographic Exterior Elevations',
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
  })
}
