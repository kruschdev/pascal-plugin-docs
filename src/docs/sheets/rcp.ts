/**
 * Sheets A1.51..A1.5n — Reflected Ceiling Plans (`src/docs/sheets/rcp.ts`).
 *
 * Renders true architectural Reflected Ceiling Plans per building level:
 * - Muted continuous wall outlines with overhead door/window header lines (no floor door swings)
 * - Ceiling planes (`A-CLNG`), ceiling voids / stairwell cutouts (`holes` with diagonal X & callouts),
 *   and roof skylight ceiling light-wells (`A-GLAZ`)
 * - Ceiling-mounted lighting fixtures, fans, smoke/CO detectors & switch legs (`E-LITE`)
 * - HVAC ceiling supply diffusers & return/exhaust grilles (`M-DUCT-SUPP` / `M-DUCT-RETN`)
 * - Per-room ceiling height (`CLG 9'-8"`) & finish tags with collision-safe placement
 * - Sidebar Ceiling Schedule summary, graphic RCP Symbol Legend, Scale Bar & North Arrow
 *
 * Pure framework-free TypeScript (`./docs` purity gate).
 */

import { pointInPolygon2D, polygonAreaAndCentroid } from '@kruschdev/pascal-mep-kernel/anatomy'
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
  ExtractedElectricalDevice,
  ExtractedHvacTerminal,
  ExtractedLevel,
  ExtractedRoom,
  SheetDocument,
  SheetPrimitive,
  SheetViewportRect,
  Vec2,
} from '../types'
import { formatDimension, resolveViewportScale } from '../units'
import { matchesLevel } from './disciplines'
import { computeWallTightBounds, createPlanTransform } from './floorplan'

type PlacedRect = { readonly minX: number; readonly minY: number; readonly maxX: number; readonly maxY: number }

function rectsOverlap(a: PlacedRect, b: PlacedRect, pad = 0.6): boolean {
  return !(
    a.maxX + pad <= b.minX ||
    b.maxX + pad <= a.minX ||
    a.maxY + pad <= b.minY ||
    b.maxY + pad <= a.minY
  )
}

function makeCenteredRect(cx: number, cy: number, w: number, h: number): PlacedRect {
  return { minX: cx - w / 2, minY: cy - h / 2, maxX: cx + w / 2, maxY: cy + h / 2 }
}

function insideViewport(r: PlacedRect, vp: SheetViewportRect, margin = 1.5): boolean {
  return (
    r.minX >= vp.x + margin &&
    r.maxX <= vp.x + vp.width - margin &&
    r.minY >= vp.y + margin &&
    r.maxY <= vp.y + vp.height - margin
  )
}

function shortenCeilingFinish(raw: string): string {
  const s = raw.trim()
  if (!s) return 'GYP BD'
  if (/wood|cedar|oak|plank|tongue/i.test(s)) return 'WOOD PLANK'
  if (/acoustic|act|drop|tile/i.test(s)) return 'ACT CEILING'
  if (/concrete|exposed|beam/i.test(s)) return 'EXPOSED'
  if (/gypsum|gyp|drywall|sheetrock/i.test(s)) return '5/8" GYP BD'
  return truncateText(s.toUpperCase(), 14)
}

function classifyRcpElectricalDevice(
  dev: ExtractedElectricalDevice,
): 'luminaire' | 'fan' | 'smoke' | 'switch' | 'other' {
  const k = dev.deviceKind.toLowerCase()
  if (/smoke|co\b|carbon|detector|alarm/.test(k)) return 'smoke'
  if (/ceiling[-_\s]?fan|exhaust[-_\s]?fan|\bfan\b/.test(k)) return 'fan'
  if (/luminaire|recessed|pendant|chandelier|sconce|light|fixture|track|linear|downlight/.test(k)) {
    return 'luminaire'
  }
  if (/switch|dimmer/.test(k)) return 'switch'
  return 'other'
}

function classifyRcpHvacTerminal(
  term: ExtractedHvacTerminal,
): 'supply' | 'return' | 'other' {
  const k = term.terminalKind.toLowerCase()
  if (/thermostat|mini[-_\s]?split|wall[-_\s]?head|wall[-_\s]?register|floor[-_\s]?register/.test(k)) {
    return 'other'
  }
  if (/supply|diffuser|intake/.test(k)) return 'supply'
  if (/return|exhaust|transfer|grille/.test(k)) return 'return'
  return 'other'
}

function findRoomContaining(rooms: readonly ExtractedRoom[], x: number, z: number): ExtractedRoom | null {
  for (const r of rooms) {
    if (r.polygon.length >= 3 && pointInPolygon2D(x, z, r.polygon)) return r
  }
  return null
}

function polygonBounds(pts: readonly Vec2[]): { minX: number; maxX: number; minZ: number; maxZ: number } {
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (const p of pts) {
    if (p[0] < minX) minX = p[0]
    if (p[0] > maxX) maxX = p[0]
    if (p[1] < minZ) minZ = p[1]
    if (p[1] > maxZ) maxZ = p[1]
  }
  return { minX, maxX, minZ, maxZ }
}

export function buildReflectedCeilingPlanSheet(params: {
  readonly model: ExtractedBuildingModel
  readonly level: ExtractedLevel
  readonly sheetId: string
  readonly sheetIndexPos: number
  readonly sheetCount: number
}): SheetDocument {
  const { model, level, sheetId, sheetIndexPos, sheetCount } = params
  const { config } = model
  const compact = config.paperSize === 'ANSI_B' || config.paperSize === 'ISO_A3'

  const wallBounds = computeWallTightBounds(level.walls, level.footprint.bounds ?? model.overallBounds)
  // Expand RCP viewport bounds to include cantilevered ceilings and skylights so none spill into sidebar (`AF-P3-07`)
  let bMinX = wallBounds.minX
  let bMaxX = wallBounds.maxX
  let bMinZ = wallBounds.minZ
  let bMaxZ = wallBounds.maxZ
  const expandB = (x: number, z: number): void => {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return
    if (x < bMinX) bMinX = x
    if (x > bMaxX) bMaxX = x
    if (z < bMinZ) bMinZ = z
    if (z > bMaxZ) bMaxZ = z
  }
  for (const clg of level.ceilings) {
    for (const p of clg.polygon) expandB(p[0], p[1])
  }
  for (const col of level.columns) {
    const pad = Math.hypot(col.widthM, col.depthM) / 2
    expandB(col.position[0] - pad, col.position[2] - pad)
    expandB(col.position[0] + pad, col.position[2] + pad)
  }
  for (const rf of level.roofFeatures) {
    if (rf.kind !== 'skylight') continue
    const pad = Math.hypot(rf.widthM, rf.depthM) / 2
    expandB(rf.worldX - pad, rf.worldZ - pad)
    expandB(rf.worldX + pad, rf.worldZ + pad)
  }
  const bounds = { minX: bMinX, maxX: bMaxX, minZ: bMinZ, maxZ: bMaxZ }
  const worldW = Math.max(2, bounds.maxX - bounds.minX)
  const worldD = Math.max(2, bounds.maxZ - bounds.minZ)

  const probe = buildSheetFrameAndTitleBlock({
    config,
    sheetId,
    title: `${level.name} Reflected Ceiling Plan`,
    subtitle: 'Ceiling Planes, Lighting & HVAC Diffuser Coordination',
    scaleLabel: 'TBD',
    sheetIndexPos,
    sheetCount,
  })
  const drawArea = probe.layout.drawArea
  const sideGap = compact ? 5 : 8
  const sidePanelW = Math.max(compact ? 52 : 78, Math.min(compact ? 74 : 112, drawArea.width * 0.24))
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
    fillFraction: 0.9,
  })
  // If a fixed `scalePreset` overflows `planViewport`, gracefully fall back to auto-fit so geometry never bleeds into the sidebar (`R2-B-BUG-02`)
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
          fillFraction: 0.9,
        })
      : rawScale

  const storyLabel =
    level.levelIndex < 0 ? `Basement B${Math.abs(level.levelIndex)}` : `Level ${level.levelIndex + 1}`
  const subtitle = `${storyLabel} Reflected Ceiling Plan (RCP)`

  const { layout, primitives } = buildSheetFrameAndTitleBlock({
    config,
    sheetId,
    title: `${level.name} Reflected Ceiling Plan`,
    subtitle,
    scaleLabel: scale.label,
    sheetIndexPos,
    sheetCount,
  })

  const tx = createPlanTransform(bounds, planViewport, scale.mmPerM)
  const placedTextRects: PlacedRect[] = []

  const tryPlaceCenteredText = (
    cx: number,
    cy: number,
    estW: number,
    estH: number,
  ): { x: number; y: number } | null => {
    const offsets: readonly (readonly [number, number])[] = [
      [0, 0],
      [0, -(estH + 1.4)],
      [0, estH + 1.4],
      [estW * 0.65, 0],
      [-estW * 0.65, 0],
      [estW * 0.55, -(estH + 1.2)],
      [-estW * 0.55, estH + 1.2],
    ]
    for (const [dx, dy] of offsets) {
      const cand = makeCenteredRect(cx + dx, cy + dy, estW, estH)
      if (!insideViewport(cand, planViewport, 1.0)) continue
      if (placedTextRects.some((r) => rectsOverlap(r, cand, 0.5))) continue
      placedTextRects.push(cand)
      return { x: cx + dx, y: cy + dy }
    }
    return null
  }

  // 1. Ceiling Plane Polygons & Void/Stairwell Cutout Holes (`A-CLNG`)
  for (const clg of level.ceilings) {
    if (clg.polygon.length >= 3) {
      primitives.push({
        kind: 'polyline',
        layer: 'A-CLNG',
        points: clg.polygon.map((p) => [tx.toSheetX(p[0]), tx.toSheetY(p[1])]),
        closed: true,
        fill: '#ccfbf1',
        fillOpacity: 0.1,
        strokeWidthMm: 0.24,
      })
    }
    for (const hole of clg.holes) {
      if (hole.length < 3) continue
      const pts: [number, number][] = hole.map((p) => [tx.toSheetX(p[0]), tx.toSheetY(p[1])])
      primitives.push({
        kind: 'polyline',
        layer: 'A-CLNG',
        points: pts,
        closed: true,
        fill: '#ffffff',
        fillOpacity: 0.88,
        strokeWidthMm: 0.24,
        lineStyle: 'dashed',
      })
      const hb = polygonBounds(hole)
      const x0 = tx.toSheetX(hb.minX)
      const x1 = tx.toSheetX(hb.maxX)
      const y0 = tx.toSheetY(hb.minZ)
      const y1 = tx.toSheetY(hb.maxZ)
      // Architectural ceiling void X-cross: connect exact opposite corners on 4-gons, or AABB diagonals on orthogonal >4-gons when corners stay inside (`AF-P4-04` / `R2-B-OPT-02`)
      if (pts.length === 4) {
        primitives.push({
          kind: 'line',
          layer: 'A-CLNG',
          x1: pts[0]![0],
          y1: pts[0]![1],
          x2: pts[2]![0],
          y2: pts[2]![1],
          strokeWidthMm: 0.14,
          lineStyle: 'dashed',
          opacity: 0.75,
        })
        primitives.push({
          kind: 'line',
          layer: 'A-CLNG',
          x1: pts[1]![0],
          y1: pts[1]![1],
          x2: pts[3]![0],
          y2: pts[3]![1],
          strokeWidthMm: 0.14,
          lineStyle: 'dashed',
          opacity: 0.75,
        })
      } else if (
        pts.length > 4 &&
        pointInPolygon2D((hb.minX + hb.maxX) / 2, (hb.minZ + hb.maxZ) / 2, hole) &&
        pointInPolygon2D(hb.minX + (hb.maxX - hb.minX) * 0.12, hb.minZ + (hb.maxZ - hb.minZ) * 0.12, hole) &&
        pointInPolygon2D(hb.maxX - (hb.maxX - hb.minX) * 0.12, hb.maxZ - (hb.maxZ - hb.minZ) * 0.12, hole) &&
        pointInPolygon2D(hb.maxX - (hb.maxX - hb.minX) * 0.12, hb.minZ + (hb.maxZ - hb.minZ) * 0.12, hole) &&
        pointInPolygon2D(hb.minX + (hb.maxX - hb.minX) * 0.12, hb.maxZ - (hb.maxZ - hb.minZ) * 0.12, hole)
      ) {
        primitives.push({
          kind: 'line',
          layer: 'A-CLNG',
          x1: x0,
          y1: y0,
          x2: x1,
          y2: y1,
          strokeWidthMm: 0.14,
          lineStyle: 'dashed',
          opacity: 0.75,
        })
        primitives.push({
          kind: 'line',
          layer: 'A-CLNG',
          x1: x1,
          y1: y0,
          x2: x0,
          y2: y1,
          strokeWidthMm: 0.14,
          lineStyle: 'dashed',
          opacity: 0.75,
        })
      }
      const holeW = Math.abs(x1 - x0)
      const holeH = Math.abs(y1 - y0)
      if (holeW >= 11 && holeH >= 5.5) {
        const { centroid } = polygonAreaAndCentroid(hole)
        const hcx = tx.toSheetX(centroid[0])
        const hcy = tx.toSheetY(centroid[1])
        const placed = tryPlaceCenteredText(hcx, hcy, 15, 3.2)
        if (placed) {
          primitives.push({
            kind: 'text',
            layer: 'A-ANNO-NOTE',
            x: placed.x,
            y: placed.y,
            text: 'OPEN TO BELOW',
            fontSizeMm: compact ? 1.3 : 1.6,
            fontWeight: 'bold',
            align: 'center',
            baseline: 'middle',
          })
        }
      }
    }
  }

  // 2. True RCP Muted Continuous Wall Underlay (header lines across door/window openings, NO door swings)
  for (const wall of level.walls) {
    const halfT = Math.max(0.06, wall.thicknessM) / 2
    const quad: [number, number][] = [
      [tx.toSheetX(wall.start[0] + wall.nx * halfT), tx.toSheetY(wall.start[1] + wall.nz * halfT)],
      [tx.toSheetX(wall.end[0] + wall.nx * halfT), tx.toSheetY(wall.end[1] + wall.nz * halfT)],
      [tx.toSheetX(wall.end[0] - wall.nx * halfT), tx.toSheetY(wall.end[1] - wall.nz * halfT)],
      [tx.toSheetX(wall.start[0] - wall.nx * halfT), tx.toSheetY(wall.start[1] - wall.nz * halfT)],
    ]
    primitives.push({
      kind: 'polyline',
      layer: 'A-WALL-PATT',
      points: quad,
      closed: true,
      fill: '#cbd5e1',
      fillOpacity: 0.22,
      strokeWidthMm: 0.22,
      opacity: 0.72,
    })

    // Subtle overhead header break ticks at door & window jambs
    for (const op of wall.openings) {
      for (const u of [op.startU, op.endU]) {
        const jx = wall.start[0] + wall.ux * u
        const jz = wall.start[1] + wall.uz * u
        primitives.push({
          kind: 'line',
          layer: 'A-WALL-PATT',
          x1: tx.toSheetX(jx + wall.nx * halfT),
          y1: tx.toSheetY(jz + wall.nz * halfT),
          x2: tx.toSheetX(jx - wall.nx * halfT),
          y2: tx.toSheetY(jz - wall.nz * halfT),
          strokeWidthMm: 0.14,
          lineStyle: 'dashed',
          opacity: 0.65,
        })
      }
    }
  }

  // Columns on RCP underlay
  for (const col of level.columns) {
    const cx = tx.toSheetX(col.position[0])
    const cy = tx.toSheetY(col.position[2])
    const wMm = Math.max(1.2, col.widthM * tx.mmPerM)
    const dMm = Math.max(1.2, col.depthM * tx.mmPerM)
    if (col.crossSection === 'round') {
      primitives.push({
        kind: 'circle',
        layer: 'A-WALL-PATT',
        cx,
        cy,
        r: Math.max(wMm, dMm) / 2,
        fill: '#94a3b8',
        fillOpacity: 0.3,
        strokeWidthMm: 0.2,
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
        layer: 'A-WALL-PATT',
        points: [pt(-hw, -hd), pt(hw, -hd), pt(hw, hd), pt(-hw, hd)],
        closed: true,
        fill: '#94a3b8',
        fillOpacity: 0.3,
        strokeWidthMm: 0.2,
      })
    } else {
      primitives.push({
        kind: 'rect',
        layer: 'A-WALL-PATT',
        x: cx - wMm / 2,
        y: cy - dMm / 2,
        width: wMm,
        height: dMm,
        fill: '#94a3b8',
        fillOpacity: 0.3,
        strokeWidthMm: 0.2,
      })
    }
  }

  // 3. Skylight Ceiling Light-Wells (`A-GLAZ`)
  const levelSkylights = level.roofFeatures.filter((rf) => rf.kind === 'skylight')
  for (const sk of levelSkylights) {
    const hw = sk.widthM / 2
    const hd = sk.depthM / 2
    const cos = Math.cos(sk.rotationRad)
    const sin = Math.sin(sk.rotationRad)
    const pt = (lx: number, lz: number): [number, number] => [
      tx.toSheetX(sk.worldX + lx * cos + lz * sin),
      tx.toSheetY(sk.worldZ - lx * sin + lz * cos),
    ]
    const c0 = pt(-hw, -hd)
    const c1 = pt(hw, -hd)
    const c2 = pt(hw, hd)
    const c3 = pt(-hw, hd)
    primitives.push({
      kind: 'polyline',
      layer: 'A-GLAZ',
      points: [c0, c1, c2, c3],
      closed: true,
      fill: '#bae6fd',
      fillOpacity: 0.22,
      strokeWidthMm: 0.26,
      lineStyle: 'solid',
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
    const scx = tx.toSheetX(sk.worldX)
    const scy = tx.toSheetY(sk.worldZ)
    const placed = tryPlaceCenteredText(scx, scy - 2.6, 6.5, 2.6)
    if (placed) {
      primitives.push({
        kind: 'text',
        layer: 'A-ANNO-NOTE',
        x: placed.x,
        y: placed.y,
        text: sk.mark,
        fontSizeMm: compact ? 1.35 : 1.65,
        fontWeight: 'bold',
        align: 'center',
        baseline: 'middle',
      })
    }
  }

  // 4. Ceiling Lighting, Fans, Smoke/CO Detectors & Switch Legs (`E-LITE`)
  const levelElecDevices = model.trades.electrical.devices.filter((d) =>
    matchesLevel(d.levelId, level, model.levels, d.position[1], [d.position[0], d.position[2]]),
  )
  const luminaires: ExtractedElectricalDevice[] = []
  const fans: ExtractedElectricalDevice[] = []
  const smokeDetectors: ExtractedElectricalDevice[] = []
  const switches: ExtractedElectricalDevice[] = []

  for (const dev of levelElecDevices) {
    const cls = classifyRcpElectricalDevice(dev)
    if (cls === 'luminaire') luminaires.push(dev)
    else if (cls === 'fan') fans.push(dev)
    else if (cls === 'smoke') smokeDetectors.push(dev)
    else if (cls === 'switch') switches.push(dev)
  }

  const symR = compact ? 1.35 : 1.85
  const pointInPlanVp = (sx: number, sy: number, r: number): boolean =>
    insideViewport(makeCenteredRect(sx, sy, r * 2, r * 2), planViewport, 0.5)

  // Recessed luminaires & light fixtures (clipped to `planViewport` to prevent sidebar bleed, `AF-P4-02`)
  for (const lum of luminaires) {
    const cx = tx.toSheetX(lum.position[0])
    const cy = tx.toSheetY(lum.position[2])
    const arm = symR * 1.45
    if (!pointInPlanVp(cx, cy, arm)) continue
    primitives.push({
      kind: 'circle',
      layer: 'E-LITE',
      cx,
      cy,
      r: symR,
      fill: '#fef9c3',
      fillOpacity: 0.45,
      strokeWidthMm: 0.24,
    })
    primitives.push({
      kind: 'line',
      layer: 'E-LITE',
      x1: cx - arm,
      y1: cy,
      x2: cx + arm,
      y2: cy,
      strokeWidthMm: 0.16,
    })
    primitives.push({
      kind: 'line',
      layer: 'E-LITE',
      x1: cx,
      y1: cy - arm,
      x2: cx,
      y2: cy + arm,
      strokeWidthMm: 0.16,
    })
  }

  // Ceiling fans / exhaust fans
  for (const fan of fans) {
    const cx = tx.toSheetX(fan.position[0])
    const cy = tx.toSheetY(fan.position[2])
    const fr = symR * 1.15
    if (!pointInPlanVp(cx, cy, fr * 1.7)) continue
    primitives.push({
      kind: 'circle',
      layer: 'E-LITE',
      cx,
      cy,
      r: fr * 0.55,
      fill: '#ffffff',
      fillOpacity: 0.9,
      strokeWidthMm: 0.24,
    })
    for (let bi = 0; bi < 4; bi++) {
      const ang = (bi * Math.PI) / 2 + Math.PI / 4
      primitives.push({
        kind: 'line',
        layer: 'E-LITE',
        x1: cx + Math.cos(ang) * fr * 0.55,
        y1: cy + Math.sin(ang) * fr * 0.55,
        x2: cx + Math.cos(ang) * fr * 1.7,
        y2: cy + Math.sin(ang) * fr * 1.7,
        strokeWidthMm: 0.26,
      })
    }
  }

  // Smoke / CO detectors
  for (const sd of smokeDetectors) {
    const cx = tx.toSheetX(sd.position[0])
    const cy = tx.toSheetY(sd.position[2])
    if (!pointInPlanVp(cx, cy, symR * 1.1)) continue
    primitives.push({
      kind: 'circle',
      layer: 'E-LITE',
      cx,
      cy,
      r: symR * 1.05,
      fill: '#ffffff',
      fillOpacity: 0.92,
      strokeWidthMm: 0.24,
    })
    primitives.push({
      kind: 'text',
      layer: 'E-LITE',
      x: cx,
      y: cy,
      text: 'SD',
      fontSizeMm: compact ? 1.1 : 1.35,
      fontWeight: 'bold',
      align: 'center',
      baseline: 'middle',
    })
  }

  // Wall switches + dashed switch-leg cues to nearest luminaire in the same room
  for (const sw of switches) {
    const sx = tx.toSheetX(sw.position[0])
    const sy = tx.toSheetY(sw.position[2])
    if (!pointInPlanVp(sx, sy, symR * 0.8)) continue
    const is3Way = /3way|3-way/i.test(sw.deviceKind)
    primitives.push({
      kind: 'circle',
      layer: 'E-LITE',
      cx: sx,
      cy: sy,
      r: symR * 0.65,
      fill: '#ffffff',
      fillOpacity: 0.9,
      strokeWidthMm: 0.2,
    })
    primitives.push({
      kind: 'text',
      layer: 'E-LITE',
      x: sx,
      y: sy,
      text: is3Way ? 'S3' : 'S',
      fontSizeMm: compact ? 1.05 : 1.25,
      fontWeight: 'bold',
      align: 'center',
      baseline: 'middle',
    })

    // Connect switch leg to nearest luminaire within 4.5 m in same room
    const swRoom = findRoomContaining(level.rooms, sw.position[0], sw.position[2])
    let bestLum: ExtractedElectricalDevice | null = null
    let bestDist = 4.5
    for (const lum of luminaires) {
      const d = Math.hypot(lum.position[0] - sw.position[0], lum.position[2] - sw.position[2])
      if (d < 0.2 || d > bestDist) continue
      if (swRoom) {
        const lumRoom = findRoomContaining(level.rooms, lum.position[0], lum.position[2])
        if (lumRoom && lumRoom.id !== swRoom.id) continue
      }
      bestDist = d
      bestLum = lum
    }
    if (bestLum) {
      const lx = tx.toSheetX(bestLum.position[0])
      const ly = tx.toSheetY(bestLum.position[2])
      if (pointInPlanVp(lx, ly, symR)) {
        primitives.push({
          kind: 'line',
          layer: 'E-LITE',
          x1: sx,
          y1: sy,
          x2: lx,
          y2: ly,
          strokeWidthMm: 0.12,
          lineStyle: 'dashed',
          opacity: 0.5,
        })
      }
    }
  }

  // 5. HVAC Ceiling Supply Diffusers & Return/Exhaust Grilles (`M-DUCT-SUPP` / `M-DUCT-RETN`)
  const levelHvacTerms = model.trades.hvac.terminals.filter((t) =>
    matchesLevel(t.levelId, level, model.levels, t.position[1], [t.position[0], t.position[2]]),
  )
  let supplyDiffuserCount = 0
  let returnGrilleCount = 0
  const diffHalf = compact ? 1.55 : 2.1

  for (const term of levelHvacTerms) {
    const cls = classifyRcpHvacTerminal(term)
    if (cls === 'other') continue
    const cx = tx.toSheetX(term.position[0])
    const cy = tx.toSheetY(term.position[2])
    if (!pointInPlanVp(cx, cy, diffHalf)) continue
    if (cls === 'supply') {
      supplyDiffuserCount += 1
      primitives.push({
        kind: 'rect',
        layer: 'M-DUCT-SUPP',
        x: cx - diffHalf,
        y: cy - diffHalf,
        width: diffHalf * 2,
        height: diffHalf * 2,
        fill: '#ffffff',
        fillOpacity: 0.9,
        strokeWidthMm: 0.24,
      })
      primitives.push({
        kind: 'line',
        layer: 'M-DUCT-SUPP',
        x1: cx - diffHalf,
        y1: cy - diffHalf,
        x2: cx + diffHalf,
        y2: cy + diffHalf,
        strokeWidthMm: 0.16,
      })
      primitives.push({
        kind: 'line',
        layer: 'M-DUCT-SUPP',
        x1: cx + diffHalf,
        y1: cy - diffHalf,
        x2: cx - diffHalf,
        y2: cy + diffHalf,
        strokeWidthMm: 0.16,
      })
    } else {
      returnGrilleCount += 1
      primitives.push({
        kind: 'rect',
        layer: 'M-DUCT-RETN',
        x: cx - diffHalf,
        y: cy - diffHalf,
        width: diffHalf * 2,
        height: diffHalf * 2,
        fill: '#ffffff',
        fillOpacity: 0.9,
        strokeWidthMm: 0.24,
      })
      primitives.push({
        kind: 'line',
        layer: 'M-DUCT-RETN',
        x1: cx - diffHalf,
        y1: cy + diffHalf,
        x2: cx + diffHalf,
        y2: cy - diffHalf,
        strokeWidthMm: 0.18,
      })
    }
  }

  // 6. Per-Room Ceiling Height & Finish Callouts (`A-AREA-IDEN`) — collision-checked
  const sortedRooms = [...level.rooms]
    .filter((r) => !r.isOutdoor && r.areaM2 >= 1.2 && r.polygon.length >= 3)
    .sort((a, b) => b.areaM2 - a.areaM2)

  for (const room of sortedRooms) {
    const rcx = tx.toSheetX(room.centroid[0])
    const rcy = tx.toSheetY(room.centroid[1])
    const rb = polygonBounds(room.polygon)
    const roomWmm = Math.abs(tx.toSheetX(rb.maxX) - tx.toSheetX(rb.minX))
    const roomHmm = Math.abs(tx.toSheetY(rb.maxZ) - tx.toSheetY(rb.minZ))
    if (!Number.isFinite(roomWmm) || !Number.isFinite(roomHmm) || roomWmm < 7 || roomHmm < 5.5) continue

    const nameFont = compact ? 1.45 : 1.85
    const clgFont = compact ? 1.25 : 1.55
    const labelText = truncateText(room.name.toUpperCase(), Math.max(6, Math.floor(roomWmm / (nameFont * 0.65))))
    const clgStr = `CLG ${formatDimension(room.ceilingHeightM, config.unitSystem, {
      precisionDenom: 4,
      metricMode: 'm',
    })}`
    const estW = Math.max(labelText.length * nameFont * 0.62, clgStr.length * clgFont * 0.62) + 2.4
    const estH = nameFont + clgFont + 2.2
    const placed = tryPlaceCenteredText(rcx, rcy, estW, estH)
    if (!placed) continue

    // Crisp pill tag box on A-CLNG
    primitives.push({
      kind: 'rect',
      layer: 'A-CLNG',
      x: placed.x - estW / 2,
      y: placed.y - estH / 2,
      width: estW,
      height: estH,
      fill: '#ffffff',
      fillOpacity: 0.88,
      strokeWidthMm: 0.16,
    })
    primitives.push({
      kind: 'text',
      layer: 'A-AREA-IDEN',
      x: placed.x,
      y: placed.y - clgFont * 0.65,
      text: labelText,
      fontSizeMm: nameFont,
      fontWeight: 'bold',
      align: 'center',
      baseline: 'middle',
    })
    primitives.push({
      kind: 'text',
      layer: 'A-AREA-IDEN',
      x: placed.x,
      y: placed.y + nameFont * 0.65,
      text: clgStr,
      fontSizeMm: clgFont,
      fontFamily: 'mono',
      align: 'center',
      baseline: 'middle',
    })
  }

  // 7. Right-Hand Sidebar: Ceiling Schedule, Device Totals & Graphic RCP Symbol Legend
  const sideX = drawArea.x + drawArea.width - sidePanelW
  let curY = drawArea.y + 2
  const tblFont = compact ? 1.55 : 2.0
  const rowH = compact ? 4.4 : 5.6

  // Group unique ceiling height / finish specs on this level
  const ceilingSpecCounts = new Map<string, { heightM: number; finish: string; rooms: number }>()
  for (const r of sortedRooms) {
    const hKey = r.ceilingHeightM.toFixed(2)
    const fin = shortenCeilingFinish(r.ceilingFinish)
    const key = `${hKey}|${fin}`
    const prev = ceilingSpecCounts.get(key)
    if (prev) prev.rooms += 1
    else ceilingSpecCounts.set(key, { heightM: r.ceilingHeightM, finish: fin, rooms: 1 })
  }
  const specRows: string[][] = [...ceilingSpecCounts.values()]
    .sort((a, b) => b.rooms - a.rooms)
    .slice(0, compact ? 4 : 6)
    .map((s) => [
      formatDimension(s.heightM, config.unitSystem, { precisionDenom: 4, metricMode: 'm' }),
      s.finish,
      String(s.rooms),
    ])

  if (specRows.length === 0) {
    specRows.push([
      formatDimension(level.heightM, config.unitSystem, { precisionDenom: 4, metricMode: 'm' }),
      '5/8" GYP BD',
      String(Math.max(1, level.ceilings.length)),
    ])
  }

  const schedH = drawArchitecturalTable({
    primitives,
    x: sideX,
    y: curY,
    title: 'Ceiling Heights & Finishes',
    columns: [
      { label: 'Height', widthMm: sidePanelW * 0.32, align: 'left' },
      { label: 'Finish', widthMm: sidePanelW * 0.48, align: 'left' },
      { label: 'Rms', widthMm: sidePanelW * 0.2, align: 'right' },
    ],
    rows: specRows,
    rowHeightMm: rowH,
    fontSizeMm: tblFont,
    maxHeightMm: drawArea.height * 0.34,
  })
  curY += schedH + (compact ? 4 : 6)

  const deviceRows: string[][] = [
    ['Ceiling Planes', String(level.ceilings.length)],
    ['Luminaires / Cans', String(luminaires.length)],
    ['Ceiling / Exh. Fans', String(fans.length)],
    ['Smoke / CO Alarms', String(smokeDetectors.length)],
    ['Supply Diffusers', String(supplyDiffuserCount)],
    ['Return / Exh. Grilles', String(returnGrilleCount)],
    ['Skylight Wells', String(levelSkylights.length)],
  ]

  if (drawArea.y + drawArea.height - curY >= 32) {
    const devH = drawArchitecturalTable({
      primitives,
      x: sideX,
      y: curY,
      title: 'RCP Device Summary',
      columns: [
        { label: 'Item', widthMm: sidePanelW * 0.72, align: 'left' },
        { label: 'Qty', widthMm: sidePanelW * 0.28, align: 'right' },
      ],
      rows: deviceRows,
      rowHeightMm: rowH,
      fontSizeMm: tblFont,
      maxHeightMm: drawArea.height * 0.36,
    })
    curY += devH + (compact ? 4 : 6)
  }

  // Graphic RCP Symbol Legend
  const legendNeeded = compact ? 36 : 48
  if (drawArea.y + drawArea.height - curY >= legendNeeded) {
    const legH = Math.min(drawArea.y + drawArea.height - curY - 2, compact ? 44 : 58)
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
      text: 'RCP SYMBOL LEGEND',
      fontSizeMm: tblFont * 1.02,
      fontWeight: 'bold',
      align: 'left',
      baseline: 'top',
    })
    const legendEntries = [
      { kind: 'ceiling', label: 'Ceiling Plane Boundary' },
      { kind: 'void', label: 'Ceiling Opening / Void' },
      { kind: 'luminaire', label: 'Recessed Luminaire' },
      { kind: 'smoke', label: 'Smoke / CO Alarm (IRC R314)' },
      { kind: 'supply', label: 'HVAC Supply Diffuser' },
      { kind: 'return', label: 'HVAC Return / Exh. Grille' },
      { kind: 'skylight', label: 'Skylight Light-Well' },
    ] as const
    const startY = curY + (compact ? 7.2 : 9.4)
    const stepY = (legH - (compact ? 9.0 : 11.8)) / legendEntries.length
    const iconX = sideX + (compact ? 6.5 : 8.0)
    const textX = sideX + (compact ? 13 : 16.5)

    for (let idx = 0; idx < legendEntries.length; idx++) {
      const ent = legendEntries[idx]!
      const iy = startY + idx * stepY
      if (ent.kind === 'ceiling') {
        primitives.push({
          kind: 'rect',
          layer: 'A-CLNG',
          x: iconX - 3.2,
          y: iy - 1.4,
          width: 6.4,
          height: 2.8,
          fill: '#ccfbf1',
          fillOpacity: 0.22,
          strokeWidthMm: 0.22,
        })
      } else if (ent.kind === 'void') {
        primitives.push({
          kind: 'rect',
          layer: 'A-CLNG',
          x: iconX - 3.2,
          y: iy - 1.4,
          width: 6.4,
          height: 2.8,
          fill: 'none',
          strokeWidthMm: 0.2,
          lineStyle: 'dashed',
        })
        primitives.push({
          kind: 'line',
          layer: 'A-CLNG',
          x1: iconX - 3.2,
          y1: iy - 1.4,
          x2: iconX + 3.2,
          y2: iy + 1.4,
          strokeWidthMm: 0.14,
          lineStyle: 'dashed',
        })
      } else if (ent.kind === 'luminaire') {
        primitives.push({
          kind: 'circle',
          layer: 'E-LITE',
          cx: iconX,
          cy: iy,
          r: 1.4,
          fill: '#fef9c3',
          fillOpacity: 0.45,
          strokeWidthMm: 0.22,
        })
        primitives.push({
          kind: 'line',
          layer: 'E-LITE',
          x1: iconX - 2.1,
          y1: iy,
          x2: iconX + 2.1,
          y2: iy,
          strokeWidthMm: 0.14,
        })
        primitives.push({
          kind: 'line',
          layer: 'E-LITE',
          x1: iconX,
          y1: iy - 2.1,
          x2: iconX,
          y2: iy + 2.1,
          strokeWidthMm: 0.14,
        })
      } else if (ent.kind === 'smoke') {
        primitives.push({
          kind: 'circle',
          layer: 'E-LITE',
          cx: iconX,
          cy: iy,
          r: 1.5,
          fill: '#ffffff',
          strokeWidthMm: 0.22,
        })
        primitives.push({
          kind: 'text',
          layer: 'E-LITE',
          x: iconX,
          y: iy,
          text: 'SD',
          fontSizeMm: 1.05,
          fontWeight: 'bold',
          align: 'center',
          baseline: 'middle',
        })
      } else if (ent.kind === 'supply') {
        primitives.push({
          kind: 'rect',
          layer: 'M-DUCT-SUPP',
          x: iconX - 1.5,
          y: iy - 1.5,
          width: 3.0,
          height: 3.0,
          fill: '#ffffff',
          strokeWidthMm: 0.22,
        })
        primitives.push({
          kind: 'line',
          layer: 'M-DUCT-SUPP',
          x1: iconX - 1.5,
          y1: iy - 1.5,
          x2: iconX + 1.5,
          y2: iy + 1.5,
          strokeWidthMm: 0.14,
        })
        primitives.push({
          kind: 'line',
          layer: 'M-DUCT-SUPP',
          x1: iconX + 1.5,
          y1: iy - 1.5,
          x2: iconX - 1.5,
          y2: iy + 1.5,
          strokeWidthMm: 0.14,
        })
      } else if (ent.kind === 'return') {
        primitives.push({
          kind: 'rect',
          layer: 'M-DUCT-RETN',
          x: iconX - 1.5,
          y: iy - 1.5,
          width: 3.0,
          height: 3.0,
          fill: '#ffffff',
          strokeWidthMm: 0.22,
        })
        primitives.push({
          kind: 'line',
          layer: 'M-DUCT-RETN',
          x1: iconX - 1.5,
          y1: iy + 1.5,
          x2: iconX + 1.5,
          y2: iy - 1.5,
          strokeWidthMm: 0.16,
        })
      } else {
        primitives.push({
          kind: 'rect',
          layer: 'A-GLAZ',
          x: iconX - 2.6,
          y: iy - 1.4,
          width: 5.2,
          height: 2.8,
          fill: '#bae6fd',
          fillOpacity: 0.25,
          strokeWidthMm: 0.22,
        })
      }

      primitives.push({
        kind: 'text',
        layer: 'A-ANNO-TEXT',
        x: textX,
        y: iy,
        text: truncateText(ent.label, compact ? 22 : 28),
        fontSizeMm: tblFont * 0.86,
        align: 'left',
        baseline: 'middle',
      })
    }
  }

  // 8. Footer: Viewport Title, Graphic Scale Bar & North Arrow
  const footerY = drawArea.y + drawArea.height - (compact ? 6.5 : 8.5)
  const mainRight = sideX - sideGap
  drawViewportTitle(
    primitives,
    drawArea.x + 2,
    footerY,
    '1',
    `${level.name} Reflected Ceiling Plan`,
    scale.label,
    Math.min(compact ? 72 : 108, mainRight - drawArea.x - 42),
  )
  const scaleX = drawArea.x + Math.min(compact ? 78 : 116, mainRight - drawArea.x - 42)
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
    title: `${level.name} Reflected Ceiling Plan`,
    subtitle,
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
    notes: [
      'ALL CEILING HEIGHTS MEASURED FROM FINISHED FLOOR LEVEL (AFF).',
      'RECESSED LUMINAIRES IN INSULATED CEILINGS SHALL BE UL-LISTED IC-RATED & AIRTIGHT.',
      'INTERCONNECTED SMOKE/CO ALARMS PER IRC R314 & R315.',
    ],
  }
}
