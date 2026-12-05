/**
 * Automated 3-Tier Architectural Exterior Dimension Chains (`src/docs/dimensions.ts`).
 *
 * Emits classic US / ISO architectural dimension chains on all 4 sides of a floorplan:
 * - Tier 1 (inner): Opening centerlines & edges along exterior faces
 * - Tier 2 (middle): Major wall-to-wall bay jogs / interior partition intersections
 * - Tier 3 (outer): Overall building envelope width & depth
 *
 * Pure framework-free TypeScript (`./docs` purity gate).
 */

import type { CanonicalWall } from '@kruschdev/pascal-mep-kernel/anatomy'
import type { SheetPrimitive, UnitSystem, XzBounds2D } from './types'
import { formatDimension } from './units'

export type PlanTransform = {
  readonly mmPerM: number
  readonly toSheetX: (wx: number) => number
  readonly toSheetY: (wz: number) => number
}

function dedupeSorted(values: number[], minGapM: number): number[] {
  const raw = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b)
  const sorted = raw.filter((v, idx) => idx === 0 || v - raw[idx - 1]! > 1e-4)
  if (sorted.length <= 2) return sorted
  const last = sorted[sorted.length - 1]!
  const out: number[] = [sorted[0]!]
  for (let i = 1; i < sorted.length - 1; i++) {
    const v = sorted[i]!
    const prev = out[out.length - 1]!
    // Keep interior stops only when safely separated from both previous stop and outer corner (`BUG-02`)
    if (v - prev >= minGapM && last - v >= minGapM) {
      out.push(v)
    }
  }
  if (last - out[out.length - 1]! > 1e-4) {
    out.push(last)
  }
  return out
}

/**
 * Draw a single horizontal architectural dimension string at sheet `dimY` across sorted world X stops.
 */
function emitHorizontalChain(params: {
  readonly primitives: SheetPrimitive[]
  readonly stopsX: readonly number[]
  readonly anchorWorldZ: number
  readonly dimSheetY: number
  readonly direction: -1 | 1 // -1 = above (North), +1 = below (South)
  readonly tx: PlanTransform
  readonly unitSystem: UnitSystem
  readonly fontSizeMm: number
}): void {
  const { primitives, stopsX, anchorWorldZ, dimSheetY, direction, tx, unitSystem, fontSizeMm } = params
  if (stopsX.length < 2) return

  const anchorSheetY = tx.toSheetY(anchorWorldZ)
  const extGap = 1.6 * direction
  const extOver = 2.0 * direction
  const tickHalf = 1.1

  const xStart = tx.toSheetX(stopsX[0]!)
  const xEnd = tx.toSheetX(stopsX[stopsX.length - 1]!)

  // Main continuous dimension line
  primitives.push({
    kind: 'line',
    layer: 'A-ANNO-DIMS',
    x1: xStart,
    y1: dimSheetY,
    x2: xEnd,
    y2: dimSheetY,
    strokeWidthMm: 0.18,
  })

  // Extension lines + 45-degree architectural ticks
  for (const wx of stopsX) {
    const sx = tx.toSheetX(wx)
    primitives.push({
      kind: 'line',
      layer: 'A-ANNO-DIMS',
      x1: sx,
      y1: anchorSheetY + extGap,
      x2: sx,
      y2: dimSheetY + extOver,
      strokeWidthMm: 0.14,
    })
    primitives.push({
      kind: 'line',
      layer: 'A-ANNO-DIMS',
      x1: sx - tickHalf,
      y1: dimSheetY + tickHalf,
      x2: sx + tickHalf,
      y2: dimSheetY - tickHalf,
      strokeWidthMm: 0.32,
    })
  }

  // Segment labels (skip ultra-cramped labels < 7mm wide unless only 1 segment)
  for (let i = 0; i < stopsX.length - 1; i++) {
    const a = stopsX[i]!
    const b = stopsX[i + 1]!
    const distM = Math.abs(b - a)
    if (distM < 0.05) continue
    const sxA = tx.toSheetX(a)
    const sxB = tx.toSheetX(b)
    const spanMm = Math.abs(sxB - sxA)
    if (spanMm < 6.5 && stopsX.length > 2) continue
    const midX = (sxA + sxB) / 2
    const label = formatDimension(distM, unitSystem, { precisionDenom: 4 })
    primitives.push({
      kind: 'text',
      layer: 'A-ANNO-DIMS',
      x: midX,
      y: dimSheetY - 1.1,
      text: label,
      fontSizeMm,
      fontFamily: 'mono',
      align: 'center',
      baseline: 'bottom',
    })
  }
}

/**
 * Draw a single vertical architectural dimension string at sheet `dimX` across sorted world Z stops.
 */
function emitVerticalChain(params: {
  readonly primitives: SheetPrimitive[]
  readonly stopsZ: readonly number[]
  readonly anchorWorldX: number
  readonly dimSheetX: number
  readonly direction: -1 | 1 // -1 = left (West), +1 = right (East)
  readonly tx: PlanTransform
  readonly unitSystem: UnitSystem
  readonly fontSizeMm: number
}): void {
  const { primitives, stopsZ, anchorWorldX, dimSheetX, direction, tx, unitSystem, fontSizeMm } = params
  if (stopsZ.length < 2) return

  const anchorSheetX = tx.toSheetX(anchorWorldX)
  const extGap = 1.6 * direction
  const extOver = 2.0 * direction
  const tickHalf = 1.1

  const yStart = tx.toSheetY(stopsZ[0]!)
  const yEnd = tx.toSheetY(stopsZ[stopsZ.length - 1]!)

  primitives.push({
    kind: 'line',
    layer: 'A-ANNO-DIMS',
    x1: dimSheetX,
    y1: yStart,
    x2: dimSheetX,
    y2: yEnd,
    strokeWidthMm: 0.18,
  })

  for (const wz of stopsZ) {
    const sy = tx.toSheetY(wz)
    primitives.push({
      kind: 'line',
      layer: 'A-ANNO-DIMS',
      x1: anchorSheetX + extGap,
      y1: sy,
      x2: dimSheetX + extOver,
      y2: sy,
      strokeWidthMm: 0.14,
    })
    primitives.push({
      kind: 'line',
      layer: 'A-ANNO-DIMS',
      x1: dimSheetX - tickHalf,
      y1: sy + tickHalf,
      x2: dimSheetX + tickHalf,
      y2: sy - tickHalf,
      strokeWidthMm: 0.32,
    })
  }

  for (let i = 0; i < stopsZ.length - 1; i++) {
    const a = stopsZ[i]!
    const b = stopsZ[i + 1]!
    const distM = Math.abs(b - a)
    if (distM < 0.05) continue
    const syA = tx.toSheetY(a)
    const syB = tx.toSheetY(b)
    const spanMm = Math.abs(syB - syA)
    if (spanMm < 6.5 && stopsZ.length > 2) continue
    const midY = (syA + syB) / 2
    const label = formatDimension(distM, unitSystem, { precisionDenom: 4 })
    primitives.push({
      kind: 'text',
      layer: 'A-ANNO-DIMS',
      x: dimSheetX - 1.3,
      y: midY,
      text: label,
      fontSizeMm,
      fontFamily: 'mono',
      align: 'center',
      baseline: 'bottom',
      rotationDeg: 90,
    })
  }
}

/**
 * Emit complete exterior architectural dimension chains around a floorplan level.
 */
export function emitFloorplanDimensionChains(params: {
  readonly primitives: SheetPrimitive[]
  readonly walls: readonly CanonicalWall[]
  readonly bounds: XzBounds2D
  readonly tx: PlanTransform
  readonly unitSystem: UnitSystem
  readonly compact?: boolean
}): void {
  const { primitives, walls, bounds, tx, unitSystem, compact = false } = params
  if (walls.length === 0) return

  const fontSizeMm = compact ? 1.8 : 2.3
  const tierStepMm = compact ? 6.5 : 8.5
  const baseOffsetMm = compact ? 7.5 : 10.0

  // Minimum world distance between consecutive chain stops so labels never collide (~9mm on sheet)
  const minWorldGapM = Math.max(0.35, 9.5 / Math.max(1, tx.mmPerM))
  const edgeTolM = 0.65

  // Collect exterior bay stops & opening centerlines for North (minZ), South (maxZ), West (minX), East (maxX)
  const northBays: number[] = [bounds.minX, bounds.maxX]
  const southBays: number[] = [bounds.minX, bounds.maxX]
  const westBays: number[] = [bounds.minZ, bounds.maxZ]
  const eastBays: number[] = [bounds.minZ, bounds.maxZ]

  const northOps: number[] = [bounds.minX, bounds.maxX]
  const southOps: number[] = [bounds.minX, bounds.maxX]
  const westOps: number[] = [bounds.minZ, bounds.maxZ]
  const eastOps: number[] = [bounds.minZ, bounds.maxZ]

  for (const w of walls) {
    const dx = Math.abs(w.end[0] - w.start[0])
    const dz = Math.abs(w.end[1] - w.start[1])
    // Relative 5% slope tolerance so slightly skewed facades still dimension (`OPT-06`)
    const isHoriz = dx > 0.1 && dz <= Math.max(0.15, dx * 0.05)
    const isVert = dz > 0.1 && dx <= Math.max(0.15, dz * 0.05)

    if (isHoriz) {
      const zAvg = (w.start[1] + w.end[1]) / 2
      if (Math.abs(zAvg - bounds.minZ) <= edgeTolM) {
        northBays.push(w.start[0], w.end[0])
        for (const op of w.openings) northOps.push(op.centerX)
      }
      if (Math.abs(zAvg - bounds.maxZ) <= edgeTolM) {
        southBays.push(w.start[0], w.end[0])
        for (const op of w.openings) southOps.push(op.centerX)
      }
    } else if (isVert) {
      const xAvg = (w.start[0] + w.end[0]) / 2
      if (Math.abs(xAvg - bounds.minX) <= edgeTolM) {
        westBays.push(w.start[1], w.end[1])
        for (const op of w.openings) westOps.push(op.centerZ)
      }
      if (Math.abs(xAvg - bounds.maxX) <= edgeTolM) {
        eastBays.push(w.start[1], w.end[1])
        for (const op of w.openings) eastOps.push(op.centerZ)
      }
      // Interior vertical wall intersecting north or south perimeter adds a bay stop
      const zMinW = Math.min(w.start[1], w.end[1])
      const zMaxW = Math.max(w.start[1], w.end[1])
      if (Math.abs(zMinW - bounds.minZ) <= edgeTolM) northBays.push(xAvg)
      if (Math.abs(zMaxW - bounds.maxZ) <= edgeTolM) southBays.push(xAvg)
    }
  }

  // Interior horizontal walls intersecting west or east perimeter add vertical bay stops
  for (const w of walls) {
    const dx = Math.abs(w.end[0] - w.start[0])
    const dz = Math.abs(w.end[1] - w.start[1])
    const isHoriz = dx > 0.1 && dz <= Math.max(0.15, dx * 0.05)
    if (isHoriz) {
      const zAvg = (w.start[1] + w.end[1]) / 2
      const xMinW = Math.min(w.start[0], w.end[0])
      const xMaxW = Math.max(w.start[0], w.end[0])
      if (Math.abs(xMinW - bounds.minX) <= edgeTolM) westBays.push(zAvg)
      if (Math.abs(xMaxW - bounds.maxX) <= edgeTolM) eastBays.push(zAvg)
    }
  }

  const nOpsClean = dedupeSorted(northOps, minWorldGapM)
  const nBaysClean = dedupeSorted(northBays, minWorldGapM)
  const sOpsClean = dedupeSorted(southOps, minWorldGapM)
  const sBaysClean = dedupeSorted(southBays, minWorldGapM)
  const wOpsClean = dedupeSorted(westOps, minWorldGapM)
  const wBaysClean = dedupeSorted(westBays, minWorldGapM)
  const eOpsClean = dedupeSorted(eastOps, minWorldGapM)
  const eBaysClean = dedupeSorted(eastBays, minWorldGapM)

  const topY = tx.toSheetY(bounds.minZ)
  const botY = tx.toSheetY(bounds.maxZ)
  const leftX = tx.toSheetX(bounds.minX)
  const rightX = tx.toSheetX(bounds.maxX)

  // North side (top)
  let nTier = 0
  if (nOpsClean.length > 2) {
    emitHorizontalChain({
      primitives,
      stopsX: nOpsClean,
      anchorWorldZ: bounds.minZ,
      dimSheetY: topY - baseOffsetMm - nTier * tierStepMm,
      direction: -1,
      tx,
      unitSystem,
      fontSizeMm,
    })
    nTier += 1
  }
  if (nBaysClean.length > 2) {
    emitHorizontalChain({
      primitives,
      stopsX: nBaysClean,
      anchorWorldZ: bounds.minZ,
      dimSheetY: topY - baseOffsetMm - nTier * tierStepMm,
      direction: -1,
      tx,
      unitSystem,
      fontSizeMm,
    })
    nTier += 1
  }
  emitHorizontalChain({
    primitives,
    stopsX: [bounds.minX, bounds.maxX],
    anchorWorldZ: bounds.minZ,
    dimSheetY: topY - baseOffsetMm - nTier * tierStepMm,
    direction: -1,
    tx,
    unitSystem,
    fontSizeMm,
  })

  // South side (bottom)
  let sTier = 0
  if (sOpsClean.length > 2) {
    emitHorizontalChain({
      primitives,
      stopsX: sOpsClean,
      anchorWorldZ: bounds.maxZ,
      dimSheetY: botY + baseOffsetMm + sTier * tierStepMm,
      direction: 1,
      tx,
      unitSystem,
      fontSizeMm,
    })
    sTier += 1
  }
  if (sBaysClean.length > 2) {
    emitHorizontalChain({
      primitives,
      stopsX: sBaysClean,
      anchorWorldZ: bounds.maxZ,
      dimSheetY: botY + baseOffsetMm + sTier * tierStepMm,
      direction: 1,
      tx,
      unitSystem,
      fontSizeMm,
    })
    sTier += 1
  }
  emitHorizontalChain({
    primitives,
    stopsX: [bounds.minX, bounds.maxX],
    anchorWorldZ: bounds.maxZ,
    dimSheetY: botY + baseOffsetMm + sTier * tierStepMm,
    direction: 1,
    tx,
    unitSystem,
    fontSizeMm,
  })

  // West side (left)
  let wTier = 0
  if (wOpsClean.length > 2) {
    emitVerticalChain({
      primitives,
      stopsZ: wOpsClean,
      anchorWorldX: bounds.minX,
      dimSheetX: leftX - baseOffsetMm - wTier * tierStepMm,
      direction: -1,
      tx,
      unitSystem,
      fontSizeMm,
    })
    wTier += 1
  }
  if (wBaysClean.length > 2) {
    emitVerticalChain({
      primitives,
      stopsZ: wBaysClean,
      anchorWorldX: bounds.minX,
      dimSheetX: leftX - baseOffsetMm - wTier * tierStepMm,
      direction: -1,
      tx,
      unitSystem,
      fontSizeMm,
    })
    wTier += 1
  }
  emitVerticalChain({
    primitives,
    stopsZ: [bounds.minZ, bounds.maxZ],
    anchorWorldX: bounds.minX,
    dimSheetX: leftX - baseOffsetMm - wTier * tierStepMm,
    direction: -1,
    tx,
    unitSystem,
    fontSizeMm,
  })

  // East side (right)
  let eTier = 0
  if (eOpsClean.length > 2) {
    emitVerticalChain({
      primitives,
      stopsZ: eOpsClean,
      anchorWorldX: bounds.maxX,
      dimSheetX: rightX + baseOffsetMm + eTier * tierStepMm,
      direction: 1,
      tx,
      unitSystem,
      fontSizeMm,
    })
    eTier += 1
  }
  if (eBaysClean.length > 2) {
    emitVerticalChain({
      primitives,
      stopsZ: eBaysClean,
      anchorWorldX: bounds.maxX,
      dimSheetX: rightX + baseOffsetMm + eTier * tierStepMm,
      direction: 1,
      tx,
      unitSystem,
      fontSizeMm,
    })
    eTier += 1
  }
  emitVerticalChain({
    primitives,
    stopsZ: [bounds.minZ, bounds.maxZ],
    anchorWorldX: bounds.maxX,
    dimSheetX: rightX + baseOffsetMm + eTier * tierStepMm,
    direction: 1,
    tx,
    unitSystem,
    fontSizeMm,
  })
}
