/**
 * Sheets A1.xx — Dimensioned Architectural Floor Plans + Shared Plan Underlay Renderer
 * (`src/docs/sheets/floorplan.ts`).
 *
 * Pure framework-free TypeScript (`./docs` purity gate).
 */

import type { CanonicalWall } from '@kruschdev/pascal-mep-kernel/anatomy'
import { type PlanTransform, emitFloorplanDimensionChains } from '../dimensions'
import {
  buildSheetFrameAndTitleBlock,
  collectLayersUsed,
  drawGraphicScaleBar,
  drawNorthArrow,
  drawViewportTitle,
  truncateText,
} from '../titleblock'
import type {
  ExtractedBuildingModel,
  ExtractedCalloutNote,
  ExtractedElevationMarker,
  ExtractedLevel,
  ExtractedOpening,
  ExtractedSectionCut,
  SheetDocument,
  SheetPrimitive,
  SheetViewportRect,
  UnitSystem,
  Vec2,
  XzBounds2D,
} from '../types'
import { formatArea, formatDimension, resolveViewportScale } from '../units'

export function createPlanTransform(
  bounds: XzBounds2D,
  viewport: SheetViewportRect,
  mmPerM: number,
): PlanTransform {
  const worldMidX = (bounds.minX + bounds.maxX) / 2
  const worldMidZ = (bounds.minZ + bounds.maxZ) / 2
  const vpMidX = viewport.x + viewport.width / 2
  const vpMidY = viewport.y + viewport.height / 2
  return {
    mmPerM,
    toSheetX: (wx: number) => vpMidX + (wx - worldMidX) * mmPerM,
    toSheetY: (wz: number) => vpMidY + (wz - worldMidZ) * mmPerM,
  }
}

function wallSegmentQuad(
  wall: CanonicalWall,
  u0: number,
  u1: number,
  tx: PlanTransform,
): [number, number][] {
  const halfT = Math.max(0.06, wall.thicknessM) / 2
  const x0 = wall.start[0] + wall.ux * u0
  const z0 = wall.start[1] + wall.uz * u0
  const x1 = wall.start[0] + wall.ux * u1
  const z1 = wall.start[1] + wall.uz * u1
  return [
    [tx.toSheetX(x0 + wall.nx * halfT), tx.toSheetY(z0 + wall.nz * halfT)],
    [tx.toSheetX(x1 + wall.nx * halfT), tx.toSheetY(z1 + wall.nz * halfT)],
    [tx.toSheetX(x1 - wall.nx * halfT), tx.toSheetY(z1 - wall.nz * halfT)],
    [tx.toSheetX(x0 - wall.nx * halfT), tx.toSheetY(z0 - wall.nz * halfT)],
  ]
}

function drawWallWithPoche(
  primitives: SheetPrimitive[],
  wall: CanonicalWall,
  tx: PlanTransform,
  underlayMode: boolean,
): void {
  // Sort openings along wall centerline to break solid wall cleanly at openings
  const sortedOps = [...wall.openings].sort((a, b) => a.startU - b.startU)
  const segments: Array<[number, number]> = []
  let cursor = 0
  for (const op of sortedOps) {
    const s = Math.max(cursor, Math.min(wall.lengthM, op.startU))
    const e = Math.max(s, Math.min(wall.lengthM, op.endU))
    if (s - cursor > 0.02) {
      segments.push([cursor, s])
    }
    cursor = Math.max(cursor, e)
  }
  if (wall.lengthM - cursor > 0.02) {
    segments.push([cursor, wall.lengthM])
  }

  for (const [u0, u1] of segments) {
    const quad = wallSegmentQuad(wall, u0, u1, tx)
    primitives.push({
      kind: 'polyline',
      layer: underlayMode ? 'A-WALL-PATT' : 'A-WALL',
      points: quad,
      closed: true,
      fill: underlayMode ? '#cbd5e1' : '#334155',
      fillOpacity: underlayMode ? 0.22 : 0.35,
      strokeWidthMm: underlayMode ? 0.16 : 0.45,
      opacity: underlayMode ? 0.55 : 1,
    })
  }
}

function drawDoorSymbol(
  primitives: SheetPrimitive[],
  wall: CanonicalWall,
  door: ExtractedOpening,
  tx: PlanTransform,
  underlayMode: boolean,
  showTags: boolean,
): void {
  const halfT = Math.max(0.06, wall.thicknessM) / 2
  const sX = wall.start[0] + wall.ux * door.startU
  const sZ = wall.start[1] + wall.uz * door.startU
  const eX = wall.start[0] + wall.ux * door.endU
  const eZ = wall.start[1] + wall.uz * door.endU
  const layer = underlayMode ? 'A-WALL-PATT' : 'A-DOOR'
  const opAlpha = underlayMode ? 0.45 : 1

  // Jamb ticks
  for (const [jx, jz] of [
    [sX, sZ],
    [eX, eZ],
  ] as const) {
    primitives.push({
      kind: 'line',
      layer,
      x1: tx.toSheetX(jx + wall.nx * halfT),
      y1: tx.toSheetY(jz + wall.nz * halfT),
      x2: tx.toSheetX(jx - wall.nx * halfT),
      y2: tx.toSheetY(jz - wall.nz * halfT),
      strokeWidthMm: underlayMode ? 0.14 : 0.25,
      opacity: opAlpha,
    })
  }

  const isGarage =
    /\b(?:overhead|sectional|rollup|tiltup)\b/i.test(door.openingSubType) ||
    (/\bgarage\b/i.test(door.openingSubType) &&
      !/\b(?:hinged|swing|entry|man|passage|walk)\b/i.test(door.openingSubType)) ||
    door.widthM >= 2.3
  const isSliding = /sliding|pocket|bifold/i.test(door.openingSubType)

  if (isGarage || isSliding) {
    // Threshold dashed double track
    primitives.push({
      kind: 'line',
      layer,
      x1: tx.toSheetX(sX + wall.nx * halfT * 0.45),
      y1: tx.toSheetY(sZ + wall.nz * halfT * 0.45),
      x2: tx.toSheetX(eX + wall.nx * halfT * 0.45),
      y2: tx.toSheetY(eZ + wall.nz * halfT * 0.45),
      strokeWidthMm: 0.22,
      lineStyle: isGarage ? 'dashed' : 'solid',
      opacity: opAlpha,
    })
    primitives.push({
      kind: 'line',
      layer,
      x1: tx.toSheetX(sX - wall.nx * halfT * 0.45),
      y1: tx.toSheetY(sZ - wall.nz * halfT * 0.45),
      x2: tx.toSheetX(eX - wall.nx * halfT * 0.45),
      y2: tx.toSheetY(eZ - wall.nz * halfT * 0.45),
      strokeWidthMm: 0.22,
      lineStyle: isGarage ? 'dashed' : 'solid',
      opacity: opAlpha,
    })
  } else {
    // Standard single or double swing leaf + 90-degree quarter-circle arc
    const sign = door.swingSide === 'back' ? -1 : 1
    const leaves = door.leafCount >= 2 ? 2 : 1
    const leafLen = door.widthM / leaves

    const drawLeaf = (hingeX: number, hingeZ: number, dirSign: 1 | -1): void => {
      const closedTipX = hingeX + wall.ux * dirSign * leafLen
      const closedTipZ = hingeZ + wall.uz * dirSign * leafLen
      const openTipX = hingeX + wall.nx * sign * leafLen
      const openTipZ = hingeZ + wall.nz * sign * leafLen

      const hx = tx.toSheetX(hingeX)
      const hy = tx.toSheetY(hingeZ)
      const ox = tx.toSheetX(openTipX)
      const oy = tx.toSheetY(openTipZ)
      const cx = tx.toSheetX(closedTipX)
      const cy = tx.toSheetY(closedTipZ)

      // Door leaf line
      primitives.push({
        kind: 'line',
        layer,
        x1: hx,
        y1: hy,
        x2: ox,
        y2: oy,
        strokeWidthMm: underlayMode ? 0.14 : 0.28,
        opacity: opAlpha,
      })

      // 90-degree swing arc
      const rMm = leafLen * tx.mmPerM
      let a1 = Math.atan2(cy - hy, cx - hx)
      let a2 = Math.atan2(oy - hy, ox - hx)
      let diff = a2 - a1
      while (diff > Math.PI) diff -= Math.PI * 2
      while (diff < -Math.PI) diff += Math.PI * 2
      a2 = a1 + diff
      primitives.push({
        kind: 'arc',
        layer,
        cx: hx,
        cy: hy,
        r: rMm,
        startRad: Math.min(a1, a2),
        endRad: Math.max(a1, a2),
        fill: 'none',
        strokeWidthMm: underlayMode ? 0.1 : 0.16,
        lineStyle: 'dashed',
        opacity: opAlpha,
      })
    }

    drawLeaf(sX, sZ, 1)
    if (leaves === 2) {
      drawLeaf(eX, eZ, -1)
    }
  }

  // Circular Door Mark Tag (`D1`, `D2`, ...)
  if (showTags && !underlayMode) {
    const tagOff = Math.max(0.45, wall.thicknessM * 2.5)
    const sign = door.swingSide === 'back' ? -1 : 1
    const txPos = tx.toSheetX(door.centerX + wall.nx * sign * tagOff)
    const tyPos = tx.toSheetY(door.centerZ + wall.nz * sign * tagOff)
    const r = 2.1
    primitives.push({
      kind: 'circle',
      layer: 'A-DOOR',
      cx: txPos,
      cy: tyPos,
      r,
      fill: '#ffffff',
      fillOpacity: 0.9,
      strokeWidthMm: 0.22,
    })
    primitives.push({
      kind: 'text',
      layer: 'A-ANNO-TEXT',
      x: txPos,
      y: tyPos,
      text: door.mark,
      fontSizeMm: 1.6,
      fontWeight: 'bold',
      align: 'center',
      baseline: 'middle',
    })
  }
}

function drawWindowSymbol(
  primitives: SheetPrimitive[],
  wall: CanonicalWall,
  win: ExtractedOpening,
  tx: PlanTransform,
  underlayMode: boolean,
  showTags: boolean,
): void {
  const halfT = Math.max(0.06, wall.thicknessM) / 2
  const sX = wall.start[0] + wall.ux * win.startU
  const sZ = wall.start[1] + wall.uz * win.startU
  const eX = wall.start[0] + wall.ux * win.endU
  const eZ = wall.start[1] + wall.uz * win.endU
  const layer = underlayMode ? 'A-WALL-PATT' : 'A-GLAZ'
  const opAlpha = underlayMode ? 0.45 : 1

  // Outer sill lines + central glazing bar
  for (const offset of [halfT, 0, -halfT]) {
    primitives.push({
      kind: 'line',
      layer,
      x1: tx.toSheetX(sX + wall.nx * offset),
      y1: tx.toSheetY(sZ + wall.nz * offset),
      x2: tx.toSheetX(eX + wall.nx * offset),
      y2: tx.toSheetY(eZ + wall.nz * offset),
      strokeWidthMm: offset === 0 ? (underlayMode ? 0.14 : 0.3) : underlayMode ? 0.1 : 0.18,
      opacity: opAlpha,
    })
  }
  // Jamb end caps
  for (const [jx, jz] of [
    [sX, sZ],
    [eX, eZ],
  ] as const) {
    primitives.push({
      kind: 'line',
      layer,
      x1: tx.toSheetX(jx + wall.nx * halfT),
      y1: tx.toSheetY(jz + wall.nz * halfT),
      x2: tx.toSheetX(jx - wall.nx * halfT),
      y2: tx.toSheetY(jz - wall.nz * halfT),
      strokeWidthMm: 0.22,
      opacity: opAlpha,
    })
  }

  // Hexagonal Window Tag (`W1`, `W2`, ...)
  if (showTags && !underlayMode) {
    const tagOff = Math.max(0.45, wall.thicknessM * 2.5)
    const cx = tx.toSheetX(win.centerX - wall.nx * tagOff)
    const cy = tx.toSheetY(win.centerZ - wall.nz * tagOff)
    const r = 2.2
    primitives.push({
      kind: 'polyline',
      layer: 'A-GLAZ',
      points: [
        [cx - r, cy],
        [cx - r * 0.5, cy - r * 0.86],
        [cx + r * 0.5, cy - r * 0.86],
        [cx + r, cy],
        [cx + r * 0.5, cy + r * 0.86],
        [cx - r * 0.5, cy + r * 0.86],
      ],
      closed: true,
      fill: '#ffffff',
      fillOpacity: 0.9,
      strokeWidthMm: 0.22,
    })
    primitives.push({
      kind: 'text',
      layer: 'A-ANNO-TEXT',
      x: cx,
      y: cy,
      text: win.mark,
      fontSizeMm: 1.55,
      fontWeight: 'bold',
      align: 'center',
      baseline: 'middle',
    })
  }
}

/**
 * Shared architectural plan renderer used both for full `A1.xx` sheets and as a crisp muted
 * underlay on `S1.xx`, `M1.xx`, `P1.xx`, and `E1.xx` discipline sheets.
 */
export function emitArchitecturalPlanGeometry(params: {
  readonly primitives: SheetPrimitive[]
  readonly level: ExtractedLevel
  readonly model: ExtractedBuildingModel
  readonly tx: PlanTransform
  readonly unitSystem: UnitSystem
  readonly underlayMode: boolean
  readonly showOpeningTags?: boolean
  readonly showRoomTags?: boolean
  readonly showFurnishings?: boolean
}): void {
  const {
    primitives,
    level,
    model,
    tx,
    unitSystem,
    underlayMode,
    showOpeningTags = true,
    showRoomTags = true,
    showFurnishings = false,
  } = params

  // 1. Slabs (porch / building outline)
  for (const slab of level.slabs) {
    if (slab.polygon.length < 3) continue
    // Skip giant landscape lawn slabs (> 4x building footprint) so plan stays crisp
    const xs = slab.polygon.map((p) => p[0])
    const zs = slab.polygon.map((p) => p[1])
    const sw = Math.max(...xs) - Math.min(...xs)
    const sd = Math.max(...zs) - Math.min(...zs)
    const bW = Math.max(1, model.overallBounds.maxX - model.overallBounds.minX)
    const bD = Math.max(1, model.overallBounds.maxZ - model.overallBounds.minZ)
    if (slab.isOutdoor && (sw > bW * 1.45 || sd > bD * 1.45)) continue

    primitives.push({
      kind: 'polyline',
      layer: 'A-FLOR-SLAB',
      points: slab.polygon.map((p) => [tx.toSheetX(p[0]), tx.toSheetY(p[1])] as const),
      closed: true,
      fill: 'none',
      strokeWidthMm: slab.isOutdoor ? 0.16 : 0.2,
      lineStyle: slab.isOutdoor ? 'dashed' : 'solid',
      opacity: underlayMode ? 0.35 : 0.7,
    })
  }

  // 2. Optional muted furnishings, plants & catalog SKU underlay
  if (showFurnishings && !underlayMode) {
    const levelBounds = computeWallTightBounds(
      level.walls,
      level.footprint.bounds ?? model.overallBounds,
    )
    const containsItemXz = (lvl: ExtractedLevel, x: number, z: number): boolean => {
      const b = computeWallTightBounds(
        lvl.walls,
        lvl.footprint.bounds ?? { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity },
      )
      if (!Number.isFinite(b.minX)) return false
      return x >= b.minX - 6 && x <= b.maxX + 6 && z >= b.minZ - 6 && z <= b.maxZ + 6
    }
    for (const item of model.trades.catalogAndFurnishings) {
      const hasExtractedHost = Boolean(
        item.levelId !== null && model.levels.some((l) => l.id === item.levelId),
      )
      if (hasExtractedHost && item.levelId !== level.id) continue
      if (!hasExtractedHost && model.levels.length > 1) {
        const [ix, y, iz] = item.position
        const anyLevelContainsXz = model.levels.some((l) => containsItemXz(l, ix, iz))
        if (anyLevelContainsXz && Number.isFinite(levelBounds.minX)) {
          const inThisXz =
            ix >= levelBounds.minX - 6 &&
            ix <= levelBounds.maxX + 6 &&
            iz >= levelBounds.minZ - 6 &&
            iz <= levelBounds.maxZ + 6
          if (!inThisXz) continue
        }
        const matchesBand = y >= level.baseElevationM - 0.5 && y < level.baseElevationM + level.heightM - 0.1
        if (!matchesBand && !(Math.abs(level.baseElevationM) <= 0.6 && Math.abs(y) <= 0.6)) {
          continue
        }
      }
      const [ix, , iz] = item.position
      if (item.isPlant) {
        const rMm = Math.max(1.2, (item.widthM / 2) * tx.mmPerM)
        const cx = tx.toSheetX(ix)
        const cy = tx.toSheetY(iz)
        primitives.push({
          kind: 'circle',
          layer: 'A-FURN',
          cx,
          cy,
          r: rMm,
          fill: '#86efac',
          fillOpacity: 0.14,
          strokeWidthMm: 0.14,
        })
        const tick = Math.min(1.4, rMm * 0.35)
        primitives.push({
          kind: 'line',
          layer: 'A-FURN',
          x1: cx - tick,
          y1: cy,
          x2: cx + tick,
          y2: cy,
          strokeWidthMm: 0.12,
        })
        primitives.push({
          kind: 'line',
          layer: 'A-FURN',
          x1: cx,
          y1: cy - tick,
          x2: cx,
          y2: cy + tick,
          strokeWidthMm: 0.12,
        })
        continue
      }
      const hw = item.widthM / 2
      const hd = item.depthM / 2
      const cos = Math.cos(item.rotation)
      const sin = Math.sin(item.rotation)
      const corner = (lx: number, lz: number): [number, number] => [
        tx.toSheetX(ix + lx * cos + lz * sin),
        tx.toSheetY(iz - lx * sin + lz * cos),
      ]
      primitives.push({
        kind: 'polyline',
        layer: 'A-FURN',
        points: [corner(-hw, -hd), corner(hw, -hd), corner(hw, hd), corner(-hw, hd)],
        closed: true,
        fill: '#94a3b8',
        fillOpacity: 0.1,
        strokeWidthMm: 0.13,
      })
    }
  }

  // 3. Cut architectural walls with poché
  const wallById = new Map<string, CanonicalWall>()
  for (const w of level.walls) {
    wallById.set(w.id, w)
    drawWallWithPoche(primitives, w, tx, underlayMode)
  }

  // 4. Doors & Windows
  for (const d of level.doors) {
    const w = wallById.get(d.wallId)
    if (w) drawDoorSymbol(primitives, w, d, tx, underlayMode, showOpeningTags)
  }
  for (const win of level.windows) {
    const w = wallById.get(win.wallId)
    if (w) drawWindowSymbol(primitives, w, win, tx, underlayMode, showOpeningTags)
  }

  // 5. Stairs with tread lines & UP directional arrow
  for (const st of level.stairs) {
    const [sx, , sz] = st.position
    const cos = Math.cos(st.rotation)
    const sin = Math.sin(st.rotation)
    const hw = st.widthM / 2
    const pt = (lx: number, lz: number): [number, number] => [
      tx.toSheetX(sx + lx * cos + lz * sin),
      tx.toSheetY(sz - lx * sin + lz * cos),
    ]
    const layer = underlayMode ? 'A-WALL-PATT' : 'A-FLOR-STRS'
    const op = underlayMode ? 0.45 : 1
    primitives.push({
      kind: 'polyline',
      layer,
      points: [pt(-hw, 0), pt(hw, 0), pt(hw, st.lengthM), pt(-hw, st.lengthM)],
      closed: true,
      fill: 'none',
      strokeWidthMm: underlayMode ? 0.16 : 0.28,
      opacity: op,
    })
    for (let t = 1; t < st.stepCount; t++) {
      const lz = (st.lengthM * t) / st.stepCount
      const [aX, aY] = pt(-hw, lz)
      const [bX, bY] = pt(hw, lz)
      primitives.push({
        kind: 'line',
        layer,
        x1: aX,
        y1: aY,
        x2: bX,
        y2: bY,
        strokeWidthMm: 0.14,
        opacity: op,
      })
    }
    // Center directional arrow + UP label
    const [a0x, a0y] = pt(0, st.lengthM * 0.15)
    const [a1x, a1y] = pt(0, st.lengthM * 0.85)
    primitives.push({
      kind: 'line',
      layer,
      x1: a0x,
      y1: a0y,
      x2: a1x,
      y2: a1y,
      strokeWidthMm: 0.22,
      opacity: op,
    })
    if (!underlayMode) {
      const [midX, midY] = pt(0, st.lengthM * 0.5)
      primitives.push({
        kind: 'text',
        layer: 'A-ANNO-TEXT',
        x: midX,
        y: midY,
        text: `UP ${st.stepCount}R`,
        fontSizeMm: 1.7,
        fontWeight: 'bold',
        align: 'center',
        baseline: 'middle',
      })
    }
  }

  // 6. Architectural columns / porch posts (honoring yaw rotation, `OPT-09`)
  for (const col of level.columns) {
    const cx = tx.toSheetX(col.position[0])
    const cy = tx.toSheetY(col.position[2])
    const wMm = Math.max(1.2, col.widthM * tx.mmPerM)
    const dMm = Math.max(1.2, col.depthM * tx.mmPerM)
    if (col.crossSection === 'round') {
      primitives.push({
        kind: 'circle',
        layer: underlayMode ? 'A-WALL-PATT' : 'A-WALL',
        cx,
        cy,
        r: wMm / 2,
        fill: '#475569',
        fillOpacity: underlayMode ? 0.2 : 0.45,
        strokeWidthMm: 0.24,
      })
    } else if (Math.abs(col.rotation) > 1e-3) {
      const hw = col.widthM / 2
      const hd = col.depthM / 2
      const cos = Math.cos(col.rotation)
      const sin = Math.sin(col.rotation)
      const pt = (lx: number, lz: number): [number, number] => [
        tx.toSheetX(col.position[0] + lx * cos + lz * sin),
        tx.toSheetY(col.position[2] - lx * sin + lz * cos),
      ]
      primitives.push({
        kind: 'polyline',
        layer: underlayMode ? 'A-WALL-PATT' : 'A-WALL',
        points: [pt(-hw, -hd), pt(hw, -hd), pt(hw, hd), pt(-hw, hd)],
        closed: true,
        fill: '#475569',
        fillOpacity: underlayMode ? 0.2 : 0.45,
        strokeWidthMm: 0.24,
      })
    } else {
      primitives.push({
        kind: 'rect',
        layer: underlayMode ? 'A-WALL-PATT' : 'A-WALL',
        x: cx - wMm / 2,
        y: cy - dMm / 2,
        width: wMm,
        height: dMm,
        fill: '#475569',
        fillOpacity: underlayMode ? 0.2 : 0.45,
        strokeWidthMm: 0.24,
      })
    }
  }

  // 6b. Roof-hosted features (skylights, chimneys, mechanical roof chases/hatches/vents) projected overhead
  if (!underlayMode && level.roofFeatures.length > 0) {
    for (const rf of level.roofFeatures) {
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
        // Dashed overhead skylight frame + internal glazing X-cross on A-GLAZ
        primitives.push({
          kind: 'polyline',
          layer: 'A-GLAZ',
          points: [c0, c1, c2, c3],
          closed: true,
          fill: '#bae6fd',
          fillOpacity: 0.14,
          strokeWidthMm: 0.22,
          lineStyle: 'dashed',
        })
        primitives.push({
          kind: 'line',
          layer: 'A-GLAZ',
          x1: c0[0],
          y1: c0[1],
          x2: c2[0],
          y2: c2[1],
          strokeWidthMm: 0.14,
          lineStyle: 'dashed',
        })
        primitives.push({
          kind: 'line',
          layer: 'A-GLAZ',
          x1: c1[0],
          y1: c1[1],
          x2: c3[0],
          y2: c3[1],
          strokeWidthMm: 0.14,
          lineStyle: 'dashed',
        })
      } else if (rf.kind === 'chimney') {
        // Chimney shaft + centered flue circle on A-ROOF
        if (rf.bodyShape === 'round') {
          primitives.push({
            kind: 'circle',
            layer: 'A-ROOF',
            cx,
            cy,
            r: Math.max(1.2, (rf.widthM / 2) * tx.mmPerM),
            fill: '#64748b',
            fillOpacity: 0.25,
            strokeWidthMm: 0.28,
            lineStyle: 'solid',
          })
        } else {
          primitives.push({
            kind: 'polyline',
            layer: 'A-ROOF',
            points: [c0, c1, c2, c3],
            closed: true,
            fill: '#64748b',
            fillOpacity: 0.25,
            strokeWidthMm: 0.28,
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
          fill: 'none',
          strokeWidthMm: 0.18,
          lineStyle: 'solid',
        })
      } else {
        // Mechanical roof chase, access hatch, box-vent, or RTU curb on M-EQPM
        primitives.push({
          kind: 'polyline',
          layer: 'M-EQPM',
          points: [c0, c1, c2, c3],
          closed: true,
          fill: '#0284c7',
          fillOpacity: 0.1,
          strokeWidthMm: 0.22,
          lineStyle: 'dashed',
        })
        primitives.push({
          kind: 'line',
          layer: 'M-EQPM',
          x1: c0[0],
          y1: c0[1],
          x2: c2[0],
          y2: c2[1],
          strokeWidthMm: 0.14,
          lineStyle: 'dashed',
        })
      }

      if (showOpeningTags) {
        const topFeatureY =
          rf.kind === 'chimney' && rf.bodyShape === 'round'
            ? cy - Math.max(1.2, (rf.widthM / 2) * tx.mmPerM)
            : Math.min(c0[1], c1[1], c2[1], c3[1])
        primitives.push({
          kind: 'text',
          layer: 'A-ANNO-NOTE',
          x: cx,
          y: Math.min(cy - 1.8, topFeatureY - 1.2),
          text: rf.mark,
          fontSizeMm: 1.55,
          fontWeight: 'bold',
          fontFamily: 'mono',
          align: 'center',
          baseline: 'bottom',
        })
      }
    }
  }

  // 7. Room labels with Room #, Area & Ceiling Height
  if (showRoomTags) {
    const roomTagLayer = underlayMode ? 'A-ANNO-TEXT' : 'A-AREA-IDEN'
    for (const r of level.rooms) {
      const rx = tx.toSheetX(r.centroid[0])
      const ry = tx.toSheetY(r.centroid[1])
      primitives.push({
        kind: 'text',
        layer: roomTagLayer,
        x: rx,
        y: ry - (underlayMode ? 0 : 1.7),
        text: truncateText(r.name.toUpperCase(), 20),
        fontSizeMm: underlayMode ? 1.9 : 2.3,
        fontWeight: 'bold',
        align: 'center',
        baseline: 'middle',
        opacity: underlayMode ? 0.45 : 1,
      })
      if (!underlayMode) {
        primitives.push({
          kind: 'text',
          layer: roomTagLayer,
          x: rx,
          y: ry + 1.1,
          text: `${formatArea(r.areaM2, unitSystem)} | CLG ${formatDimension(r.ceilingHeightM, unitSystem, { precisionDenom: 2 })}`,
          fontSizeMm: 1.65,
          fontFamily: 'mono',
          align: 'center',
          baseline: 'middle',
        })
      }
    }
  }
}

function drawSectionCutLine(
  primitives: SheetPrimitive[],
  cut: ExtractedSectionCut,
  tx: PlanTransform,
): void {
  const x1 = tx.toSheetX(cut.start[0])
  const y1 = tx.toSheetY(cut.start[1])
  const x2 = tx.toSheetX(cut.end[0])
  const y2 = tx.toSheetY(cut.end[1])

  // Dashed section cutting plane line
  primitives.push({
    kind: 'line',
    layer: 'A-ANNO-SYMB',
    x1,
    y1,
    x2,
    y2,
    strokeWidthMm: 0.35,
    lineStyle: 'center',
  })

  // Callout bubbles with directional sight-arrow fin indicating `cut.lookDirection` (`BUG-11`)
  const r = 4.2
  const segLen = Math.hypot(x2 - x1, y2 - y1) || 1
  const ux = (x2 - x1) / segLen
  const uy = (y2 - y1) / segLen
  // Sight normal: lookDirection === 1 looks "left" of start->end (North/-Y for West->East cut)
  const lookSign = cut.lookDirection === -1 ? -1 : 1
  const lx = uy * lookSign
  const ly = -ux * lookSign

  for (const [bx, by] of [
    [x1, y1],
    [x2, y2],
  ] as const) {
    // Filled directional sight pointer fin on the look side of the bubble
    primitives.push({
      kind: 'polyline',
      layer: 'A-ANNO-SYMB',
      points: [
        [bx + lx * (r * 1.55), by + ly * (r * 1.55)],
        [bx + ux * r * 0.72 + lx * r * 0.65, by + uy * r * 0.72 + ly * r * 0.65],
        [bx - ux * r * 0.72 + lx * r * 0.65, by - uy * r * 0.72 + ly * r * 0.65],
      ],
      closed: true,
      fill: '#0f172a',
      fillOpacity: 0.85,
      strokeWidthMm: 0.22,
    })
    primitives.push({
      kind: 'circle',
      layer: 'A-ANNO-SYMB',
      cx: bx,
      cy: by,
      r,
      fill: '#ffffff',
      fillOpacity: 0.95,
      strokeWidthMm: 0.32,
    })
    primitives.push({
      kind: 'line',
      layer: 'A-ANNO-SYMB',
      x1: bx - r,
      y1: by,
      x2: bx + r,
      y2: by,
      strokeWidthMm: 0.22,
    })
    primitives.push({
      kind: 'text',
      layer: 'A-ANNO-TEXT',
      x: bx,
      y: by - 1.7,
      text: cut.label,
      fontSizeMm: 2.4,
      fontWeight: 'bold',
      align: 'center',
      baseline: 'middle',
    })
    primitives.push({
      kind: 'text',
      layer: 'A-ANNO-TEXT',
      x: bx,
      y: by + 1.9,
      text: cut.sheetRef,
      fontSizeMm: 1.7,
      fontFamily: 'mono',
      align: 'center',
      baseline: 'middle',
    })
  }
}

export function segmentIntersectsExpandedBounds(
  start: Vec2,
  end: Vec2,
  bounds: XzBounds2D,
  padM = 4,
): boolean {
  const minX = bounds.minX - padM
  const maxX = bounds.maxX + padM
  const minZ = bounds.minZ - padM
  const maxZ = bounds.maxZ + padM

  let t0 = 0
  let t1 = 1
  const dx = end[0] - start[0]
  const dz = end[1] - start[1]

  const clip = (p: number, q: number): boolean => {
    if (Math.abs(p) < 1e-9) return q >= 0
    const r = q / p
    if (p < 0) {
      if (r > t1) return false
      if (r > t0) t0 = r
    } else {
      if (r < t0) return false
      if (r < t1) t1 = r
    }
    return true
  }

  return (
    clip(-dx, start[0] - minX) &&
    clip(dx, maxX - start[0]) &&
    clip(-dz, start[1] - minZ) &&
    clip(dz, maxZ - start[1])
  )
}

function drawElevationMarkerSymbol(
  primitives: SheetPrimitive[],
  marker: ExtractedElevationMarker,
  tx: PlanTransform,
): void {
  const mx = tx.toSheetX(marker.position[0])
  const my = tx.toSheetY(marker.position[1])
  const r = 3.2
  const fx = Math.cos(marker.directionRad)
  const fy = Math.sin(marker.directionRad)
  const lx = -fy
  const ly = fx

  primitives.push({
    kind: 'polyline',
    layer: 'A-ANNO-SYMB',
    points: [
      [mx + fx * (r * 1.65), my + fy * (r * 1.65)],
      [mx + fx * (r * 0.72) + lx * (r * 0.68), my + fy * (r * 0.72) + ly * (r * 0.68)],
      [mx + fx * (r * 0.72) - lx * (r * 0.68), my + fy * (r * 0.72) - ly * (r * 0.68)],
    ],
    closed: true,
    fill: '#0f172a',
    fillOpacity: 0.85,
    strokeWidthMm: 0.2,
  })
  primitives.push({
    kind: 'circle',
    layer: 'A-ANNO-SYMB',
    cx: mx,
    cy: my,
    r,
    fill: '#ffffff',
    fillOpacity: 0.95,
    strokeWidthMm: 0.28,
  })
  primitives.push({
    kind: 'line',
    layer: 'A-ANNO-SYMB',
    x1: mx - r,
    y1: my,
    x2: mx + r,
    y2: my,
    strokeWidthMm: 0.2,
  })
  primitives.push({
    kind: 'text',
    layer: 'A-ANNO-TEXT',
    x: mx,
    y: my - 1.3,
    text: truncateText(marker.label, 4),
    fontSizeMm: 1.9,
    fontWeight: 'bold',
    align: 'center',
    baseline: 'middle',
  })
  primitives.push({
    kind: 'text',
    layer: 'A-ANNO-TEXT',
    x: mx,
    y: my + 1.4,
    text: truncateText(marker.sheetRef, 8),
    fontSizeMm: 1.35,
    fontFamily: 'mono',
    align: 'center',
    baseline: 'middle',
  })
}

export function emitCalloutNotesOverlay(
  primitives: SheetPrimitive[],
  notes: readonly ExtractedCalloutNote[],
  tx: PlanTransform,
): void {
  for (const note of notes) {
    const nx = tx.toSheetX(note.position[0])
    const ny = tx.toSheetY(note.position[1])
    const kx = tx.toSheetX(note.targetPosition[0])
    const ky = tx.toSheetY(note.targetPosition[1])
    primitives.push({
      kind: 'line',
      layer: 'A-ANNO-NOTE',
      x1: nx,
      y1: ny,
      x2: kx,
      y2: ky,
      strokeWidthMm: 0.22,
    })
    primitives.push({
      kind: 'circle',
      layer: 'A-ANNO-NOTE',
      cx: nx,
      cy: ny,
      r: 0.8,
      fill: '#b45309',
      strokeWidthMm: 0.18,
    })
    primitives.push({
      kind: 'rect',
      layer: 'A-ANNO-NOTE',
      x: kx - 4.5,
      y: ky - 2.2,
      width: 9,
      height: 4.4,
      fill: '#ffffff',
      fillOpacity: 0.95,
      strokeWidthMm: 0.24,
    })
    primitives.push({
      kind: 'text',
      layer: 'A-ANNO-NOTE',
      x: kx,
      y: ky,
      text: truncateText(note.code, 6),
      fontSizeMm: 1.7,
      fontWeight: 'bold',
      align: 'center',
      baseline: 'middle',
    })
  }
}

export function computeWallTightBounds(
  walls: readonly CanonicalWall[],
  fallback: XzBounds2D,
): XzBounds2D {
  if (walls.length === 0) return fallback
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (const w of walls) {
    if (w.start[0] < minX) minX = w.start[0]
    if (w.start[0] > maxX) maxX = w.start[0]
    if (w.end[0] < minX) minX = w.end[0]
    if (w.end[0] > maxX) maxX = w.end[0]
    if (w.start[1] < minZ) minZ = w.start[1]
    if (w.start[1] > maxZ) maxZ = w.start[1]
    if (w.end[1] < minZ) minZ = w.end[1]
    if (w.end[1] > maxZ) maxZ = w.end[1]
  }
  if (!Number.isFinite(minX)) return fallback
  return { minX, maxX, minZ, maxZ }
}

export function buildFloorplanSheet(params: {
  readonly model: ExtractedBuildingModel
  readonly level: ExtractedLevel
  readonly sheetId: string
  readonly sheetIndexPos: number
  readonly sheetCount: number
}): SheetDocument {
  const { model, level, sheetId, sheetIndexPos, sheetCount } = params
  const { config } = model
  const compact = config.paperSize === 'ANSI_B' || config.paperSize === 'ISO_A3'

  const bounds = computeWallTightBounds(level.walls, level.footprint.bounds ?? model.overallBounds)
  const worldW = Math.max(2, bounds.maxX - bounds.minX)
  const worldD = Math.max(2, bounds.maxZ - bounds.minZ)

  // Compute preliminary frame layout to solve exact architectural scale
  const probe = buildSheetFrameAndTitleBlock({
    config,
    sheetId,
    title: `${level.name} Floor Plan`,
    subtitle: 'Dimensioned Architectural Plan',
    scaleLabel: 'TBD',
    sheetIndexPos,
    sheetCount,
  })
  const drawArea = probe.layout.drawArea
  const dimReserve = compact ? 26 : 38
  const footerReserve = compact ? 16 : 22
  const planViewport: SheetViewportRect = {
    x: drawArea.x + dimReserve,
    y: drawArea.y + dimReserve,
    width: Math.max(40, drawArea.width - dimReserve * 2),
    height: Math.max(40, drawArea.height - dimReserve * 2 - footerReserve),
  }

  const scale = resolveViewportScale({
    worldWidthM: worldW,
    worldHeightM: worldD,
    viewportWidthMm: planViewport.width,
    viewportHeightMm: planViewport.height,
    unitSystem: config.unitSystem,
    preset: config.scalePreset,
    fillFraction: 0.92,
  })

  const storyLabel =
    level.levelIndex < 0
      ? `Basement B${Math.abs(level.levelIndex)}`
      : `Level ${level.levelIndex + 1}`
  const sheetSubtitle = `${storyLabel} Dimensioned Architectural Plan`

  const { layout, primitives } = buildSheetFrameAndTitleBlock({
    config,
    sheetId,
    title: `${level.name} Floor Plan`,
    subtitle: sheetSubtitle,
    scaleLabel: scale.label,
    sheetIndexPos,
    sheetCount,
  })

  const tx = createPlanTransform(bounds, planViewport, scale.mmPerM)

  // Dashed roof overhang outline using effective roof axes; flat/conical/hip/dutch/mansard overhang on all sides (`BUG-09` / `R2-BUG-07`)
  for (const seg of level.roofShell.segments) {
    const hasEndOverhang = seg.roofType !== 'gable' && seg.roofType !== 'shed'
    const hw = seg.effWidth / 2 + (hasEndOverhang ? seg.overhangM : 0)
    const hd = seg.effDepth / 2 + seg.overhangM
    const c = (lx: number, lz: number): [number, number] => [
      tx.toSheetX(seg.cx + lx * seg.effCos + lz * seg.effSin),
      tx.toSheetY(seg.cz - lx * seg.effSin + lz * seg.effCos),
    ]
    primitives.push({
      kind: 'polyline',
      layer: 'A-ROOF',
      points: [c(-hw, -hd), c(hw, -hd), c(hw, hd), c(-hw, hd)],
      closed: true,
      fill: 'none',
      strokeWidthMm: 0.18,
      lineStyle: 'dashed',
      opacity: 0.55,
    })
  }

  emitArchitecturalPlanGeometry({
    primitives,
    level,
    model,
    tx,
    unitSystem: config.unitSystem,
    underlayMode: false,
    showOpeningTags: true,
    showRoomTags: true,
    showFurnishings: config.sheets.furnishingsUnderlay,
  })

  emitFloorplanDimensionChains({
    primitives,
    walls: level.walls,
    bounds,
    tx,
    unitSystem: config.unitSystem,
    compact,
  })

  // Section cut lines filtered to cuts within 4m of this level's footprint (`DOC-O2`)
  for (const cut of model.sectionCuts) {
    if (model.levels.length > 1 && !segmentIntersectsExpandedBounds(cut.start, cut.end, bounds, 4)) {
      continue
    }
    drawSectionCutLine(primitives, cut, tx)
  }

  // Elevation callout markers (`docs:elevation-marker`) on `A1.xx` (`DOC-O2`)
  const levelElevMarkers = model.elevationMarkers.filter((em) => {
    if (em.levelId === level.id) return true
    if (em.levelId !== null && model.levels.some((l) => l.id === em.levelId)) return false
    if (model.levels.length <= 1) return true
    return (
      em.position[0] >= bounds.minX - 8 &&
      em.position[0] <= bounds.maxX + 8 &&
      em.position[1] >= bounds.minZ - 8 &&
      em.position[1] <= bounds.maxZ + 8
    )
  })
  for (const marker of levelElevMarkers) {
    drawElevationMarkerSymbol(primitives, marker, tx)
  }

  // Custom architectural callout keynotes for this level
  const levelNotes = model.calloutNotes.filter((cn) => {
    if (cn.discipline !== 'A' && cn.discipline !== 'G') return false
    if (cn.levelId === level.id) return true
    if (cn.levelId !== null && model.levels.some((l) => l.id === cn.levelId)) return false
    if (model.levels.length <= 1) return true
    return (
      cn.position[0] >= bounds.minX - 6 &&
      cn.position[0] <= bounds.maxX + 6 &&
      cn.position[1] >= bounds.minZ - 6 &&
      cn.position[1] <= bounds.maxZ + 6
    )
  })
  emitCalloutNotesOverlay(primitives, levelNotes, tx)

  // Viewport title, graphic scale bar & North arrow along bottom of draw area
  const footerY = drawArea.y + drawArea.height - (compact ? 6.5 : 8.5)
  drawViewportTitle(
    primitives,
    drawArea.x + 2,
    footerY,
    '1',
    `${level.name} Floor Plan`,
    scale.label,
    compact ? 75 : 108,
  )
  drawGraphicScaleBar(
    primitives,
    drawArea.x + (compact ? 84 : 118),
    footerY - 1,
    scale.mmPerM,
    config.unitSystem,
  )
  drawNorthArrow(
    primitives,
    drawArea.x + drawArea.width - (compact ? 11 : 15),
    footerY - 1,
    compact ? 5.5 : 7.5,
    config.northAngleDeg,
  )

  return {
    sheetId,
    discipline: 'A',
    title: `${level.name} Floor Plan`,
    subtitle: sheetSubtitle,
    scaleLabel: scale.label,
    scaleRatio: scale.ratio,
    paperSize: config.paperSize,
    widthMm: layout.widthMm,
    heightMm: layout.heightMm,
    unitSystem: config.unitSystem,
    levelId: level.id,
    levelName: level.name,
    primitives,
    layersUsed: collectLayersUsed(primitives),
    notes: levelNotes.map((n) => `${n.code}: ${n.text}`),
  }
}
