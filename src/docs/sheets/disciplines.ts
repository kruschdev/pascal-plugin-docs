/**
 * Coordinated Structural & MEP Discipline Sheets (`S1.xx`, `M1.xx`, `P1.xx`, `E1.xx`)
 * (`src/docs/sheets/disciplines.ts`).
 *
 * Auto-included whenever matching sibling plugin nodes (`structural:*`, `hvac:*`, `plumbing:*`,
 * `electrical:*`) exist in the Pascal scene graph. Each sheet layers crisp discipline vector
 * symbols & linework over a muted architectural floorplan underlay alongside a discipline schedule.
 *
 * Pure framework-free TypeScript (`./docs` purity gate).
 */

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
  CadLayerId,
  ExtractedBuildingModel,
  ExtractedLevel,
  SheetDiscipline,
  SheetDocument,
  SheetPrimitive,
  SheetViewportRect,
} from '../types'
import { formatDimension, resolveViewportScale } from '../units'
import {
  computeWallTightBounds,
  createPlanTransform,
  emitArchitecturalPlanGeometry,
  emitCalloutNotesOverlay,
} from './floorplan'

function levelBoundsOf(lvl: ExtractedLevel): { minX: number; maxX: number; minZ: number; maxZ: number } | null {
  const b = computeWallTightBounds(
    lvl.walls,
    lvl.footprint.bounds ?? { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity },
  )
  return Number.isFinite(b.minX) ? b : null
}

function levelContainsXz(lvl: ExtractedLevel, xz: readonly [number, number], padM = 1.2): boolean {
  const b = levelBoundsOf(lvl)
  if (!b) return false
  return (
    xz[0] >= b.minX - padM &&
    xz[0] <= b.maxX + padM &&
    xz[1] >= b.minZ - padM &&
    xz[1] <= b.maxZ + padM
  )
}

function xzDistanceToLevel(lvl: ExtractedLevel, xz: readonly [number, number]): number {
  const b = levelBoundsOf(lvl)
  if (!b) return Infinity
  const dx = Math.max(b.minX - xz[0], 0, xz[0] - b.maxX)
  const dz = Math.max(b.minZ - xz[1], 0, xz[1] - b.maxZ)
  return Math.hypot(dx, dz)
}

function resolveGroundFallbackLevel(
  candidates: readonly ExtractedLevel[],
  nodeXz?: readonly [number, number],
): ExtractedLevel {
  let best = candidates[0]!
  let bestAbs = Math.abs(best.baseElevationM)
  let bestXz = nodeXz ? xzDistanceToLevel(best, nodeXz) : 0
  for (const candidate of candidates) {
    const absY = Math.abs(candidate.baseElevationM)
    const xzDist = nodeXz ? xzDistanceToLevel(candidate, nodeXz) : 0
    if (absY < bestAbs - 1e-3 || (Math.abs(absY - bestAbs) <= 1e-3 && xzDist < bestXz)) {
      bestAbs = absY
      bestXz = xzDist
      best = candidate
    }
  }
  return best
}

/**
 * Match a trade node to a target level; when `nodeLevelId === null` on multi-story / multi-building scenes,
 * prefer XZ-containing levels first and resolve the matching story by Y-elevation (`BUG-15` / `DOC-B6`).
 */
export function matchesLevel(
  nodeLevelId: string | null,
  level: ExtractedLevel,
  allLevels: readonly ExtractedLevel[],
  nodeElevY?: number,
  nodeXz?: readonly [number, number],
): boolean {
  if (nodeLevelId === level.id) return true
  if (nodeLevelId !== null && allLevels.some((c) => c.id === nodeLevelId)) return false
  if (allLevels.length <= 1) return true

  const xzPool = nodeXz ? allLevels.filter((c) => levelContainsXz(c, nodeXz, 1.2)) : []
  const pool = xzPool.length > 0 ? xzPool : allLevels

  if (typeof nodeElevY === 'number' && Number.isFinite(nodeElevY)) {
    const bandMatches = pool.filter(
      (c) => nodeElevY >= c.baseElevationM - 0.5 && nodeElevY < c.baseElevationM + c.heightM - 0.1,
    )
    if (bandMatches.length === 1) {
      return bandMatches[0]!.id === level.id
    }
    if (bandMatches.length > 1) {
      if (!nodeXz) return bandMatches[0]!.id === level.id
      let best = bandMatches[0]!
      let bestDist = xzDistanceToLevel(best, nodeXz)
      for (const candidate of bandMatches) {
        const d = xzDistanceToLevel(candidate, nodeXz)
        if (d < bestDist) {
          bestDist = d
          best = candidate
        }
      }
      return best.id === level.id
    }

    let best = pool[0]!
    let bestDistY = Infinity
    let bestDistXz = Infinity
    for (const candidate of pool) {
      const midY = candidate.baseElevationM + candidate.heightM / 2
      const distY = Math.abs(nodeElevY - midY)
      const distXz = nodeXz ? xzDistanceToLevel(candidate, nodeXz) : 0
      if (distY < bestDistY - 1e-3 || (Math.abs(distY - bestDistY) <= 1e-3 && distXz < bestDistXz)) {
        bestDistY = distY
        bestDistXz = distXz
        best = candidate
      }
    }
    return best.id === level.id
  }

  return level.id === resolveGroundFallbackLevel(pool, nodeXz).id
}

/**
 * Match a 3D routed MEP path (duct, pipe, or conduit) onto every level band it traverses so vertical risers
 * (`maxWorldY - minWorldY > 1.5`, converting level-local `pt[1]` via `hostLevel.baseElevationM + pt[1]`)
 * appear on all stories they cross even when `nodeLevelId !== null` (`R2-BUG-11` / `DOC-B6`).
 */
function matchesPathLevel(
  nodeLevelId: string | null,
  level: ExtractedLevel,
  allLevels: readonly ExtractedLevel[],
  path: readonly (readonly [number, number, number])[],
): boolean {
  if (nodeLevelId === level.id) return true
  if (allLevels.length <= 1) return nodeLevelId === null || nodeLevelId === level.id

  const hostLevel = nodeLevelId ? allLevels.find((c) => c.id === nodeLevelId) : undefined
  const yOffset = hostLevel ? hostLevel.baseElevationM : 0

  let minWorldY = Infinity
  let maxWorldY = -Infinity
  let sumWorldY = 0
  let sumX = 0
  let sumZ = 0
  let count = 0
  for (const pt of path) {
    const y = pt[1]
    if (!Number.isFinite(y)) continue
    const wy = yOffset + y
    if (wy < minWorldY) minWorldY = wy
    if (wy > maxWorldY) maxWorldY = wy
    sumWorldY += wy
    sumX += Number.isFinite(pt[0]) ? pt[0] : 0
    sumZ += Number.isFinite(pt[2]) ? pt[2] : 0
    count += 1
  }

  const isVerticalRiser = count >= 2 && maxWorldY - minWorldY > 1.5

  if (hostLevel && !isVerticalRiser) {
    return false
  }
  if (count === 0) {
    return matchesLevel(null, level, allLevels)
  }

  const avgXz: readonly [number, number] = [sumX / count, sumZ / count]
  if (!isVerticalRiser) {
    return matchesLevel(null, level, allLevels, sumWorldY / count, avgXz)
  }

  const bandMin = level.baseElevationM - 0.5
  const bandMax = level.baseElevationM + level.heightM - 0.1
  if (maxWorldY >= bandMin && minWorldY < bandMax) {
    // Disambiguate detached buildings sharing the same elevation band
    if (
      !levelContainsXz(level, avgXz, 1.5) &&
      allLevels.some(
        (c) =>
          c.id !== level.id &&
          maxWorldY >= c.baseElevationM - 0.5 &&
          minWorldY < c.baseElevationM + c.heightM - 0.1 &&
          levelContainsXz(c, avgXz, 1.5),
      )
    ) {
      return false
    }
    return true
  }

  // If the riser sits outside every explicit level band, fall back to nearest level to its midpoint Y
  const anyHit = allLevels.some(
    (c) => maxWorldY >= c.baseElevationM - 0.5 && minWorldY < c.baseElevationM + c.heightM - 0.1,
  )
  if (!anyHit) {
    return matchesLevel(null, level, allLevels, sumWorldY / count, avgXz)
  }
  return false
}

function plumbingEquipmentTag(equipmentKind: string): string {
  const k = equipmentKind.toLowerCase()
  if (k.includes('gas-meter') || k.includes('meter')) return 'GM'
  if (k.includes('sump') || k.includes('ejector')) return 'SP'
  if (k.includes('softener') || k.includes('filter')) return 'WS'
  if (k.includes('expansion')) return 'ET'
  if (k.includes('prv') || k.includes('shutoff')) return 'PRV'
  if (k.includes('recirc')) return 'RP'
  if (k.includes('backwater')) return 'BWV'
  return 'WH'
}

function inferCircuitDefaultsFromGauge(wireGauge: string): { readonly poles: number; readonly amps: number } {
  if (/\b[1-4]\s*\/\s*0\b/.test(wireGauge)) return { poles: 2, amps: 50 }
  const match = wireGauge.match(/(?:#|\b)(\d{1,2})\b/)
  const numGauge = match ? Number.parseInt(match[1]!, 10) : Number.NaN
  if (numGauge === 14) return { poles: 1, amps: 15 }
  if (numGauge === 12) return { poles: 1, amps: 20 }
  if (numGauge === 10) return { poles: 2, amps: 30 }
  if (numGauge === 8) return { poles: 2, amps: 40 }
  if (numGauge > 0 && numGauge <= 6) return { poles: 2, amps: 50 }
  return { poles: 1, amps: 20 }
}

export function buildDisciplinePlanLayout(params: {
  readonly model: ExtractedBuildingModel
  readonly level: ExtractedLevel
  readonly sheetId: string
  readonly discipline: SheetDiscipline
  readonly title: string
  readonly subtitle: string
  readonly sheetIndexPos: number
  readonly sheetCount: number
  readonly drawOverlay: (
    primitives: SheetPrimitive[],
    tx: ReturnType<typeof createPlanTransform>,
    scheduleBox: SheetViewportRect,
    compact: boolean,
  ) => void
}): SheetDocument {
  const { model, level, sheetId, discipline, title, subtitle, sheetIndexPos, sheetCount, drawOverlay } =
    params
  const { config } = model
  const compact = config.paperSize === 'ANSI_B' || config.paperSize === 'ISO_A3'
  const bounds = computeWallTightBounds(level.walls, level.footprint.bounds ?? model.overallBounds)
  const worldW = Math.max(2, bounds.maxX - bounds.minX)
  const worldD = Math.max(2, bounds.maxZ - bounds.minZ)

  const probe = buildSheetFrameAndTitleBlock({
    config,
    sheetId,
    title,
    subtitle,
    scaleLabel: 'TBD',
    sheetIndexPos,
    sheetCount,
  })
  const drawArea = probe.layout.drawArea
  const gap = compact ? 5 : 8
  const schedW = drawArea.width * 0.31
  const planW = drawArea.width - schedW - gap
  const footerReserve = compact ? 14 : 20

  const planVp: SheetViewportRect = {
    x: drawArea.x + 6,
    y: drawArea.y + 6,
    width: Math.max(40, planW - 12),
    height: Math.max(40, drawArea.height - 12 - footerReserve),
  }
  const schedVp: SheetViewportRect = {
    x: drawArea.x + planW + gap,
    y: drawArea.y,
    width: schedW,
    height: drawArea.height,
  }

  const scale = resolveViewportScale({
    worldWidthM: worldW,
    worldHeightM: worldD,
    viewportWidthMm: planVp.width,
    viewportHeightMm: planVp.height,
    unitSystem: config.unitSystem,
    preset: config.scalePreset,
    fillFraction: 0.9,
  })

  const { layout, primitives } = buildSheetFrameAndTitleBlock({
    config,
    sheetId,
    title,
    subtitle,
    scaleLabel: scale.label,
    sheetIndexPos,
    sheetCount,
  })

  const tx = createPlanTransform(bounds, planVp, scale.mmPerM)

  emitArchitecturalPlanGeometry({
    primitives,
    level,
    model,
    tx,
    unitSystem: config.unitSystem,
    underlayMode: true,
    showOpeningTags: false,
    showRoomTags: true,
    showFurnishings: false,
  })

  drawOverlay(primitives, tx, schedVp, compact)

  // Discipline-specific keynote callouts (`S`, `M`, `P`, `E`) (`DOC-O2`)
  const discNotes = model.calloutNotes.filter(
    (cn) =>
      cn.discipline === discipline &&
      matchesLevel(cn.levelId, level, model.levels, undefined, cn.position),
  )
  emitCalloutNotesOverlay(primitives, discNotes, tx)

  const footerY = drawArea.y + drawArea.height - (compact ? 6.5 : 8.5)
  drawViewportTitle(primitives, drawArea.x + 2, footerY, '1', title, scale.label, Math.min(planW - 22, compact ? 68 : 102))
  if (planW > 110) {
    drawGraphicScaleBar(primitives, drawArea.x + (compact ? 74 : 108), footerY - 1, scale.mmPerM, config.unitSystem)
  }
  drawNorthArrow(primitives, drawArea.x + planW - 10, footerY - 1, compact ? 5 : 6.8, config.northAngleDeg)

  return {
    sheetId,
    discipline,
    title,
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
    notes: discNotes.map((n) => `${n.code}: ${n.text}`),
  }
}

export function buildStructuralSheets(params: {
  readonly model: ExtractedBuildingModel
  readonly startIndexPos: number
  readonly sheetCount: number
}): SheetDocument[] {
  const { model, startIndexPos, sheetCount } = params
  const st = model.trades.structural
  if (
    st.beams.length === 0 &&
    st.columns.length === 0 &&
    st.connectors.length === 0 &&
    st.firestops.length === 0
  ) {
    return []
  }

  const sheets: SheetDocument[] = []
  for (const lvl of model.levels) {
    const beams = st.beams.filter((b) =>
      matchesLevel(b.levelId, lvl, model.levels, b.elevationY, [
        (b.start[0] + b.end[0]) / 2,
        (b.start[1] + b.end[1]) / 2,
      ]),
    )
    const cols = st.columns.filter((c) =>
      matchesLevel(c.levelId, lvl, model.levels, c.position[1], [c.position[0], c.position[2]]),
    )
    const conns = st.connectors.filter((c) =>
      matchesLevel(c.levelId, lvl, model.levels, c.position[1], [c.position[0], c.position[2]]),
    )
    const fires = st.firestops.filter((f) =>
      matchesLevel(f.levelId, lvl, model.levels, f.elevationY, [
        (f.start[0] + f.end[0]) / 2,
        (f.start[1] + f.end[1]) / 2,
      ]),
    )
    if (beams.length === 0 && cols.length === 0 && conns.length === 0 && fires.length === 0) {
      continue
    }

    const sheetId = `S1.${String(sheets.length + 1).padStart(2, '0')}`
    sheets.push(
      buildDisciplinePlanLayout({
        model,
        level: lvl,
        sheetId,
        discipline: 'S',
        title: `${lvl.name} Structural Framing Plan`,
        subtitle: 'IRC / NDS Beams, Columns, Hardware & R302.11 Fire Blocking',
        sheetIndexPos: startIndexPos + sheets.length,
        sheetCount,
        drawOverlay: (primitives, tx, schedVp, compact) => {
          // Beams
          for (let bi = 0; bi < beams.length; bi++) {
            const b = beams[bi]!
            const x1 = tx.toSheetX(b.start[0])
            const y1 = tx.toSheetY(b.start[1])
            const x2 = tx.toSheetX(b.end[0])
            const y2 = tx.toSheetY(b.end[1])
            primitives.push({
              kind: 'line',
              layer: 'S-BEAM',
              x1,
              y1,
              x2,
              y2,
              strokeWidthMm: 0.55,
            })
            primitives.push({
              kind: 'text',
              layer: 'S-BEAM',
              x: (x1 + x2) / 2,
              y: (y1 + y2) / 2 - 1.5,
              text: `B${bi + 1}`,
              fontSizeMm: compact ? 1.6 : 2.0,
              fontWeight: 'bold',
              align: 'center',
              baseline: 'bottom',
            })
          }

          // Columns + Footing dashed square (rotated by yaw when non-zero, `OPT-09`)
          for (let ci = 0; ci < cols.length; ci++) {
            const c = cols[ci]!
            const cx = tx.toSheetX(c.position[0])
            const cy = tx.toSheetY(c.position[2])
            // Enforce sheet-space minimum symbol floor (`>= 1.3 mm` half-width) for small-scale plans (`R2-OPT-09`)
            const fHalfM = Math.max(1.3 / Math.max(0.5, tx.mmPerM), 0.2, (c.footingWidthIn * 0.0254) / 2)
            const cos = Math.cos(c.rotation)
            const sin = Math.sin(c.rotation)
            const fPt = (lx: number, lz: number): [number, number] => [
              tx.toSheetX(c.position[0] + lx * cos + lz * sin),
              tx.toSheetY(c.position[2] - lx * sin + lz * cos),
            ]
            primitives.push({
              kind: 'polyline',
              layer: 'S-COLS',
              points: [
                fPt(-fHalfM, -fHalfM),
                fPt(fHalfM, -fHalfM),
                fPt(fHalfM, fHalfM),
                fPt(-fHalfM, fHalfM),
              ],
              closed: true,
              fill: 'none',
              strokeWidthMm: 0.2,
              lineStyle: 'dashed',
            })
            primitives.push({
              kind: 'rect',
              layer: 'S-COLS',
              x: cx - 1.2,
              y: cy - 1.2,
              width: 2.4,
              height: 2.4,
              fill: '#b45309',
              fillOpacity: 0.85,
              strokeWidthMm: 0.25,
            })
            primitives.push({
              kind: 'text',
              layer: 'S-COLS',
              x: cx + 2.0,
              y: cy - 1.4,
              text: `C${ci + 1}`,
              fontSizeMm: compact ? 1.5 : 1.9,
              fontWeight: 'bold',
              align: 'left',
              baseline: 'bottom',
            })
          }

          // Firestops
          for (const fs of fires) {
            primitives.push({
              kind: 'line',
              layer: 'S-FIRE',
              x1: tx.toSheetX(fs.start[0]),
              y1: tx.toSheetY(fs.start[1]),
              x2: tx.toSheetX(fs.end[0]),
              y2: tx.toSheetY(fs.end[1]),
              strokeWidthMm: 0.3,
              lineStyle: 'dashed',
            })
          }

          // Connectors
          for (const cn of conns) {
            primitives.push({
              kind: 'circle',
              layer: 'S-CONN',
              cx: tx.toSheetX(cn.position[0]),
              cy: tx.toSheetY(cn.position[2]),
              r: 1.1,
              fill: '#0369a1',
              fillOpacity: 0.85,
              strokeWidthMm: 0.16,
            })
          }

          // Structural Schedules on right column
          const rowH = compact ? 4.2 : 5.2
          const fSz = compact ? 1.55 : 1.9
          const gap = compact ? 4 : 6
          let sy = schedVp.y

          const beamRows = beams.map((b, idx) => [
            `B${idx + 1}`,
            b.designation,
            formatDimension(b.spanM, model.config.unitSystem, { precisionDenom: 2 }),
            `${b.jackStudsEachEnd}J`,
          ])
          const bH = drawArchitecturalTable({
            primitives,
            x: schedVp.x,
            y: sy,
            title: `Beam & Header Schedule (${beams.length})`,
            columns: [
              { label: 'Mk', widthMm: schedVp.width * 0.12, align: 'center' },
              { label: 'Member Designation', widthMm: schedVp.width * 0.52, align: 'left' },
              { label: 'Span', widthMm: schedVp.width * 0.22, align: 'right' },
              { label: 'Jacks', widthMm: schedVp.width * 0.14, align: 'center' },
            ],
            rows: beamRows,
            rowHeightMm: rowH,
            fontSizeMm: fSz,
            maxHeightMm: schedVp.height * 0.48,
          })
          sy += bH + gap

          if (cols.length > 0 && schedVp.y + schedVp.height - sy > 24) {
            const colRows = cols.map((c, idx) => [
              `C${idx + 1}`,
              c.designation,
              `${c.footingWidthIn}"x${c.footingDepthIn}"`,
              `${Math.round(c.axialLoadLbs)}#`,
            ])
            const cH = drawArchitecturalTable({
              primitives,
              x: schedVp.x,
              y: sy,
              title: `Column & Footing Schedule (${cols.length})`,
              columns: [
                { label: 'Mk', widthMm: schedVp.width * 0.12, align: 'center' },
                { label: 'Column', widthMm: schedVp.width * 0.42, align: 'left' },
                { label: 'Footing', widthMm: schedVp.width * 0.24, align: 'center' },
                { label: 'Load', widthMm: schedVp.width * 0.22, align: 'right' },
              ],
              rows: colRows,
              rowHeightMm: rowH,
              fontSizeMm: fSz,
              maxHeightMm: schedVp.height * 0.28,
            })
            sy += cH + gap
          }

          if (conns.length > 0 && schedVp.y + schedVp.height - sy > 20) {
            const grouped = new Map<string, { sku: string; cat: string; qty: number; fast: string }>()
            for (const c of conns) {
              const g = grouped.get(c.sku)
              if (g) g.qty += c.quantity
              else grouped.set(c.sku, { sku: c.sku, cat: c.category, qty: c.quantity, fast: c.fastenerSpec })
            }
            drawArchitecturalTable({
              primitives,
              x: schedVp.x,
              y: sy,
              title: 'Connector Hardware Schedule',
              columns: [
                { label: 'SKU', widthMm: schedVp.width * 0.22, align: 'left' },
                { label: 'Category', widthMm: schedVp.width * 0.34, align: 'left' },
                { label: 'Fasteners', widthMm: schedVp.width * 0.3, align: 'left' },
                { label: 'Qty', widthMm: schedVp.width * 0.14, align: 'right' },
              ],
              rows: [...grouped.values()].map((g) => [g.sku, g.cat, g.fast, String(g.qty)]),
              rowHeightMm: rowH,
              fontSizeMm: fSz,
              maxHeightMm: Math.max(20, schedVp.y + schedVp.height - sy),
            })
          }
        },
      }),
    )
  }

  return sheets
}

export function buildMechanicalSheets(params: {
  readonly model: ExtractedBuildingModel
  readonly startIndexPos: number
  readonly sheetCount: number
}): SheetDocument[] {
  const { model, startIndexPos, sheetCount } = params
  const hv = model.trades.hvac
  if (
    hv.ducts.length === 0 &&
    hv.equipment.length === 0 &&
    hv.terminals.length === 0 &&
    hv.plenums.length === 0
  ) {
    return []
  }

  const sheets: SheetDocument[] = []
  for (const lvl of model.levels) {
    const ducts = hv.ducts.filter((d) => matchesPathLevel(d.levelId, lvl, model.levels, d.path))
    const equip = hv.equipment.filter((e) =>
      matchesLevel(e.levelId, lvl, model.levels, e.position[1], [e.position[0], e.position[2]]),
    )
    const terms = hv.terminals.filter((t) =>
      matchesLevel(t.levelId, lvl, model.levels, t.position[1], [t.position[0], t.position[2]]),
    )
    const plenums = hv.plenums.filter((pl) =>
      matchesLevel(pl.levelId, lvl, model.levels, pl.position[1], [pl.position[0], pl.position[2]]),
    )
    if (ducts.length === 0 && equip.length === 0 && terms.length === 0 && plenums.length === 0) continue

    const sheetId = `M1.${String(sheets.length + 1).padStart(2, '0')}`
    sheets.push(
      buildDisciplinePlanLayout({
        model,
        level: lvl,
        sheetId,
        discipline: 'M',
        title: `${lvl.name} Mechanical / HVAC Plan`,
        subtitle: 'IMC Ductwork, Equipment, Terminals & Manual J/D Schedule',
        sheetIndexPos: startIndexPos + sheets.length,
        sheetCount,
        drawOverlay: (primitives, tx, schedVp, compact) => {
          for (const d of ducts) {
            const isRet = /return|exhaust|intake/i.test(d.system)
            const layer: CadLayerId = isRet ? 'M-DUCT-RETN' : 'M-DUCT-SUPP'
            const pts = d.path.map((p) => [tx.toSheetX(p[0]), tx.toSheetY(p[2])] as const)
            primitives.push({
              kind: 'polyline',
              layer,
              points: pts,
              closed: false,
              fill: 'none',
              strokeWidthMm: /trunk/i.test(d.system) ? 0.55 : 0.32,
              lineStyle: isRet ? 'dashed' : 'solid',
            })
            // Tag midpoint with duct size & CFM
            const mid = pts[Math.floor(pts.length / 2)]
            if (mid) {
              const sz = d.shape === 'rectangular' ? `${d.widthIn}x${d.heightIn}"` : `${d.diameterIn}"Ø`
              primitives.push({
                kind: 'text',
                layer,
                x: mid[0],
                y: mid[1] - 1.2,
                text: `${sz} ${Math.round(d.airflowCfm)}CFM`,
                fontSizeMm: compact ? 1.35 : 1.7,
                fontFamily: 'mono',
                align: 'center',
                baseline: 'bottom',
              })
            }
          }

          for (const t of terms) {
            const cx = tx.toSheetX(t.position[0])
            const cy = tx.toSheetY(t.position[2])
            const isRet = /return|exhaust/i.test(t.terminalKind)
            const layer: CadLayerId = isRet ? 'M-DUCT-RETN' : 'M-DUCT-SUPP'
            primitives.push({
              kind: 'rect',
              layer,
              x: cx - 1.8,
              y: cy - 1.8,
              width: 3.6,
              height: 3.6,
              fill: '#ffffff',
              fillOpacity: 0.9,
              strokeWidthMm: 0.24,
            })
            // X inside supply diffuser; single diagonal inside return grille
            primitives.push({ kind: 'line', layer, x1: cx - 1.8, y1: cy - 1.8, x2: cx + 1.8, y2: cy + 1.8, strokeWidthMm: 0.16 })
            if (!isRet) {
              primitives.push({ kind: 'line', layer, x1: cx + 1.8, y1: cy - 1.8, x2: cx - 1.8, y2: cy + 1.8, strokeWidthMm: 0.16 })
            }
          }

          for (let ei = 0; ei < equip.length; ei++) {
            const e = equip[ei]!
            const cx = tx.toSheetX(e.position[0])
            const cy = tx.toSheetY(e.position[2])
            primitives.push({
              kind: 'rect',
              layer: 'M-EQPM',
              x: cx - 3.6,
              y: cy - 2.6,
              width: 7.2,
              height: 5.2,
              fill: '#e0f2fe',
              fillOpacity: 0.7,
              strokeWidthMm: 0.35,
            })
            primitives.push({
              kind: 'text',
              layer: 'M-EQPM',
              x: cx,
              y: cy,
              text: `M-${ei + 1}`,
              fontSizeMm: compact ? 1.5 : 1.9,
              fontWeight: 'bold',
              align: 'center',
              baseline: 'middle',
            })
          }

          for (let pi = 0; pi < plenums.length; pi++) {
            const pl = plenums[pi]!
            const [px, , pz] = pl.position
            const cos = Math.cos(pl.rotation)
            const sin = Math.sin(pl.rotation)
            const hw = Math.max(1.8 / Math.max(0.5, tx.mmPerM), (pl.widthIn * 0.0254) / 2)
            const hd = Math.max(1.3 / Math.max(0.5, tx.mmPerM), (pl.depthIn * 0.0254) / 2)
            const ptPl = (lx: number, lz: number): [number, number] => [
              tx.toSheetX(px + lx * cos + lz * sin),
              tx.toSheetY(pz - lx * sin + lz * cos),
            ]
            primitives.push({
              kind: 'polyline',
              layer: 'M-EQPM',
              points: [ptPl(-hw, -hd), ptPl(hw, -hd), ptPl(hw, hd), ptPl(-hw, hd)],
              closed: true,
              fill: '#bae6fd',
              fillOpacity: 0.65,
              strokeWidthMm: 0.3,
            })
            primitives.push({
              kind: 'text',
              layer: 'M-EQPM',
              x: tx.toSheetX(px),
              y: tx.toSheetY(pz),
              text: `PL-${pi + 1}`,
              fontSizeMm: compact ? 1.35 : 1.65,
              fontWeight: 'bold',
              align: 'center',
              baseline: 'middle',
            })
          }

          const rowH = compact ? 4.2 : 5.2
          const fSz = compact ? 1.55 : 1.9
          const eqRows = [
            ...equip.map((e, idx) => [
              `M-${idx + 1}`,
              truncateText(e.equipmentKind, 18),
              e.coolingTons > 0 ? `${e.coolingTons}T` : `${Math.round(e.heatingBtuh / 1000)}k`,
              `${e.airflowCfm} / ${e.seer2}`,
            ]),
            ...plenums.map((pl, idx) => [
              `PL-${idx + 1}`,
              truncateText(pl.plenumKind, 18),
              `${pl.widthIn}x${pl.depthIn}"`,
              `${Math.round(pl.airflowCfm)} CFM`,
            ]),
          ]
          const eqH = drawArchitecturalTable({
            primitives,
            x: schedVp.x,
            y: schedVp.y,
            title: `HVAC Equipment & Plenums (${eqRows.length})`,
            columns: [
              { label: 'Tag', widthMm: schedVp.width * 0.14, align: 'center' },
              { label: 'Equipment', widthMm: schedVp.width * 0.38, align: 'left' },
              { label: 'Cap/Sz', widthMm: schedVp.width * 0.22, align: 'right' },
              { label: 'CFM / SEER2', widthMm: schedVp.width * 0.26, align: 'right' },
            ],
            rows: eqRows,
            rowHeightMm: rowH,
            fontSizeMm: fSz,
            maxHeightMm: schedVp.height * 0.45,
          })

          const termY = schedVp.y + eqH + (compact ? 4 : 6)
          if (schedVp.y + schedVp.height - termY > 24) {
            drawArchitecturalTable({
              primitives,
              x: schedVp.x,
              y: termY,
              title: `Air Terminals & Registers (${terms.length})`,
              columns: [
                { label: 'Room', widthMm: schedVp.width * 0.34, align: 'left' },
                { label: 'Type', widthMm: schedVp.width * 0.34, align: 'left' },
                { label: 'Neck', widthMm: schedVp.width * 0.14, align: 'center' },
                { label: 'CFM', widthMm: schedVp.width * 0.18, align: 'right' },
              ],
              rows: terms.map((t) => [t.roomName, t.terminalKind, `${t.neckSizeIn}"`, String(Math.round(t.designCfm))]),
              rowHeightMm: rowH,
              fontSizeMm: fSz,
              maxHeightMm: Math.max(20, schedVp.y + schedVp.height - termY),
            })
          }
        },
      }),
    )
  }
  return sheets
}

export function buildPlumbingSheets(params: {
  readonly model: ExtractedBuildingModel
  readonly startIndexPos: number
  readonly sheetCount: number
}): SheetDocument[] {
  const { model, startIndexPos, sheetCount } = params
  const pl = model.trades.plumbing
  if (
    pl.pipes.length === 0 &&
    pl.fixtures.length === 0 &&
    pl.equipment.length === 0 &&
    pl.manifolds.length === 0
  ) {
    return []
  }

  const sheets: SheetDocument[] = []
  for (const lvl of model.levels) {
    const pipes = pl.pipes.filter((p) => matchesPathLevel(p.levelId, lvl, model.levels, p.path))
    const fixtures = pl.fixtures.filter((f) =>
      matchesLevel(f.levelId, lvl, model.levels, f.position[1], [f.position[0], f.position[2]]),
    )
    const equip = pl.equipment.filter((e) =>
      matchesLevel(e.levelId, lvl, model.levels, e.position[1], [e.position[0], e.position[2]]),
    )
    const manifolds = pl.manifolds.filter((m) =>
      matchesLevel(m.levelId, lvl, model.levels, m.position[1], [m.position[0], m.position[2]]),
    )
    if (pipes.length === 0 && fixtures.length === 0 && equip.length === 0 && manifolds.length === 0) {
      continue
    }

    const sheetId = `P1.${String(sheets.length + 1).padStart(2, '0')}`
    sheets.push(
      buildDisciplinePlanLayout({
        model,
        level: lvl,
        sheetId,
        discipline: 'P',
        title: `${lvl.name} Plumbing DWV & Supply Plan`,
        subtitle: 'IPC/UPC Sanitary, Vent, PEX Supply, Fuel Gas & Fixture Schedule',
        sheetIndexPos: startIndexPos + sheets.length,
        sheetCount,
        drawOverlay: (primitives, tx, schedVp, compact) => {
          for (const pipe of pipes) {
            const sys = pipe.system.toLowerCase()
            const layer: CadLayerId = sys.includes('vent')
              ? 'P-VENT'
              : sys.includes('gas')
                ? 'P-GAS'
                : sys.includes('water') || sys.includes('hot') || sys.includes('cold')
                  ? 'P-DOMW'
                  : 'P-SANR'
            const pts = pipe.path.map((p) => [tx.toSheetX(p[0]), tx.toSheetY(p[2])] as const)
            primitives.push({
              kind: 'polyline',
              layer,
              points: pts,
              closed: false,
              fill: 'none',
              strokeWidthMm: layer === 'P-SANR' ? 0.42 : 0.26,
              lineStyle: layer === 'P-VENT' ? 'dashed' : layer === 'P-GAS' ? 'center' : 'solid',
            })
            if (layer === 'P-SANR' && pipe.slopeInPerFt > 0 && pts.length >= 2) {
              const mid = pts[Math.floor(pts.length / 2)]!
              primitives.push({
                kind: 'text',
                layer,
                x: mid[0],
                y: mid[1] - 1.1,
                text: `${pipe.nominalSize} @ ${pipe.slopeInPerFt}"/FT`,
                fontSizeMm: compact ? 1.3 : 1.65,
                fontFamily: 'mono',
                align: 'center',
                baseline: 'bottom',
              })
            }
          }

          for (let fi = 0; fi < fixtures.length; fi++) {
            const f = fixtures[fi]!
            const cx = tx.toSheetX(f.position[0])
            const cy = tx.toSheetY(f.position[2])
            primitives.push({
              kind: 'circle',
              layer: 'P-EQPM',
              cx,
              cy,
              r: 1.9,
              fill: '#ccfbf1',
              fillOpacity: 0.8,
              strokeWidthMm: 0.26,
            })
            primitives.push({
              kind: 'text',
              layer: 'P-EQPM',
              x: cx,
              y: cy - 2.3,
              text: `P-${fi + 1}`,
              fontSizeMm: compact ? 1.35 : 1.65,
              fontWeight: 'bold',
              align: 'center',
              baseline: 'bottom',
            })
          }

          for (const eq of equip) {
            const cx = tx.toSheetX(eq.position[0])
            const cy = tx.toSheetY(eq.position[2])
            const eqTag = plumbingEquipmentTag(eq.equipmentKind)
            primitives.push({
              kind: 'circle',
              layer: 'P-EQPM',
              cx,
              cy,
              r: 3.0,
              fill: '#99f6e4',
              fillOpacity: 0.7,
              strokeWidthMm: 0.35,
            })
            primitives.push({
              kind: 'text',
              layer: 'P-EQPM',
              x: cx,
              y: cy,
              text: eqTag,
              fontSizeMm: compact ? 1.5 : 1.85,
              fontWeight: 'bold',
              align: 'center',
              baseline: 'middle',
            })
          }

          for (const man of manifolds) {
            const cx = tx.toSheetX(man.position[0])
            const cy = tx.toSheetY(man.position[2])
            primitives.push({
              kind: 'rect',
              layer: 'P-DOMW',
              x: cx - 2.5,
              y: cy - 1.5,
              width: 5.0,
              height: 3.0,
              fill: '#dbeafe',
              fillOpacity: 0.85,
              strokeWidthMm: 0.3,
            })
            primitives.push({
              kind: 'text',
              layer: 'P-DOMW',
              x: cx,
              y: cy,
              text: `M${man.portCount}`,
              fontSizeMm: 1.45,
              fontWeight: 'bold',
              align: 'center',
              baseline: 'middle',
            })
          }

          const rowH = compact ? 4.2 : 5.2
          const fSz = compact ? 1.55 : 1.9
          const hasEquipSched = equip.length > 0
          const fixH = drawArchitecturalTable({
            primitives,
            x: schedVp.x,
            y: schedVp.y,
            title: `Plumbing Fixture Schedule (${fixtures.length})`,
            columns: [
              { label: 'Tag', widthMm: schedVp.width * 0.14, align: 'center' },
              { label: 'Fixture', widthMm: schedVp.width * 0.34, align: 'left' },
              { label: 'Room', widthMm: schedVp.width * 0.24, align: 'left' },
              { label: 'DFU/WS', widthMm: schedVp.width * 0.14, align: 'right' },
              { label: 'Drain', widthMm: schedVp.width * 0.14, align: 'center' },
            ],
            rows: fixtures.map((f, idx) => [
              `P-${idx + 1}`,
              f.fixtureKind,
              f.roomName,
              `${f.dfu}/${f.wsfuTotal.toFixed(1)}`,
              f.drainSize,
            ]),
            rowHeightMm: rowH,
            fontSizeMm: fSz,
            maxHeightMm: hasEquipSched ? schedVp.height * 0.54 : schedVp.height,
          })

          const eqY = schedVp.y + fixH + (compact ? 4 : 6)
          if (hasEquipSched && schedVp.y + schedVp.height - eqY > 20) {
            drawArchitecturalTable({
              primitives,
              x: schedVp.x,
              y: eqY,
              title: `Plumbing Equipment Schedule (${equip.length})`,
              columns: [
                { label: 'Tag', widthMm: schedVp.width * 0.16, align: 'center' },
                { label: 'Equipment', widthMm: schedVp.width * 0.38, align: 'left' },
                { label: 'Room', widthMm: schedVp.width * 0.22, align: 'left' },
                { label: 'Rating', widthMm: schedVp.width * 0.24, align: 'right' },
              ],
              rows: equip.map((e, idx) => {
                const tag = plumbingEquipmentTag(e.equipmentKind)
                const rating =
                  e.gasBtuh > 0
                    ? `${Math.round(e.gasBtuh / 1000)}k BTU`
                    : e.capacityGal > 0 && tag === 'WH'
                      ? `${e.capacityGal} GAL`
                      : e.watts > 0
                        ? `${e.watts}W`
                        : e.capacityGal > 0
                          ? `${e.capacityGal}G`
                          : 'STD'
                return [`${tag}-${idx + 1}`, e.equipmentKind, e.roomName, rating]
              }),
              rowHeightMm: rowH,
              fontSizeMm: fSz,
              maxHeightMm: Math.max(20, schedVp.y + schedVp.height - eqY),
            })
          }
        },
      }),
    )
  }
  return sheets
}

export function buildElectricalSheets(params: {
  readonly model: ExtractedBuildingModel
  readonly startIndexPos: number
  readonly sheetCount: number
}): SheetDocument[] {
  const { model, startIndexPos, sheetCount } = params
  const el = model.trades.electrical
  if (
    el.panels.length === 0 &&
    el.devices.length === 0 &&
    el.runs.length === 0 &&
    el.transformers.length === 0
  ) {
    return []
  }

  const sheets: SheetDocument[] = []
  for (const lvl of model.levels) {
    const panels = el.panels.filter((p) =>
      matchesLevel(p.levelId, lvl, model.levels, p.position[1], [p.position[0], p.position[2]]),
    )
    const devices = el.devices.filter((d) =>
      matchesLevel(d.levelId, lvl, model.levels, d.position[1], [d.position[0], d.position[2]]),
    )
    const runs = el.runs.filter((r) => matchesPathLevel(r.levelId, lvl, model.levels, r.path))
    const transformers = el.transformers.filter((t) =>
      matchesLevel(t.levelId, lvl, model.levels, t.position[1], [t.position[0], t.position[2]]),
    )
    if (panels.length === 0 && devices.length === 0 && runs.length === 0 && transformers.length === 0) continue

    const sheetId = `E1.${String(sheets.length + 1).padStart(2, '0')}`
    sheets.push(
      buildDisciplinePlanLayout({
        model,
        level: lvl,
        sheetId,
        discipline: 'E',
        title: `${lvl.name} Electrical Power & Lighting Plan`,
        subtitle: 'NEC Branch Circuits, Panelboard Schedule & 110.26 Working Clearances',
        sheetIndexPos: startIndexPos + sheets.length,
        sheetCount,
        drawOverlay: (primitives, tx, schedVp, compact) => {
          // Conduit / NM-B runs
          for (const run of runs) {
            const pts = run.path.map((p) => [tx.toSheetX(p[0]), tx.toSheetY(p[2])] as const)
            primitives.push({
              kind: 'polyline',
              layer: 'E-POWR',
              points: pts,
              closed: false,
              fill: 'none',
              strokeWidthMm: 0.24,
              lineStyle: run.racewayType === 'nm-b' ? 'dashed' : 'solid',
            })
          }

          // Panels + rotated NEC 110.26 30" x 36" working clearance polygon (`BUG-13`)
          for (const pan of panels) {
            const [px, , pz] = pan.position
            const cos = Math.cos(pan.rotation)
            const sin = Math.sin(pan.rotation)
            const rotPt = (lx: number, lz: number): [number, number] => [
              tx.toSheetX(px + lx * cos + lz * sin),
              tx.toSheetY(pz - lx * sin + lz * cos),
            ]
            // Enforce sheet-space minimum readable panel body sizes & place label opposite clearance normal (`R2-OPT-09`)
            const panHalfW = Math.max(2.4 / Math.max(0.5, tx.mmPerM), 0.2)
            const panHalfD = Math.max(1.0 / Math.max(0.5, tx.mmPerM), 0.08)
            const clHalfW = 0.381 // 30" / 2
            const clDepth = 0.9144 // 36"

            primitives.push({
              kind: 'polyline',
              layer: 'E-CLRN',
              points: [
                rotPt(-clHalfW, panHalfD),
                rotPt(clHalfW, panHalfD),
                rotPt(clHalfW, panHalfD + clDepth),
                rotPt(-clHalfW, panHalfD + clDepth),
              ],
              closed: true,
              fill: '#fee2e2',
              fillOpacity: 0.25,
              strokeWidthMm: 0.18,
              lineStyle: 'dashed',
            })
            primitives.push({
              kind: 'polyline',
              layer: 'E-PANL',
              points: [
                rotPt(-panHalfW, -panHalfD),
                rotPt(panHalfW, -panHalfD),
                rotPt(panHalfW, panHalfD),
                rotPt(-panHalfW, panHalfD),
              ],
              closed: true,
              fill: '#991b1b',
              fillOpacity: 0.85,
              strokeWidthMm: 0.35,
            })
            const labelOffsetM = panHalfD + 2.2 / Math.max(0.5, tx.mmPerM)
            const [lx, ly] = rotPt(0, -labelOffsetM)
            primitives.push({
              kind: 'text',
              layer: 'E-PANL',
              x: lx,
              y: ly,
              text: `${pan.name} (${pan.busRatingAmps}A)`,
              fontSizeMm: compact ? 1.55 : 1.9,
              fontWeight: 'bold',
              align: 'center',
              baseline: 'middle',
            })
          }

          // Dry-Type Step-Down Transformers (`electrical:transformer`) (`DOC-B5`)
          for (const tr of transformers) {
            const [txX, , txZ] = tr.position
            const cos = Math.cos(tr.rotation)
            const sin = Math.sin(tr.rotation)
            const rotTx = (lx: number, lz: number): [number, number] => [
              tx.toSheetX(txX + lx * cos + lz * sin),
              tx.toSheetY(txZ - lx * sin + lz * cos),
            ]
            const hw = Math.max(2.2 / Math.max(0.5, tx.mmPerM), tr.widthM / 2)
            const hd = Math.max(1.6 / Math.max(0.5, tx.mmPerM), tr.depthM / 2)
            if (tr.showClearanceZone) {
              const clHalfW = Math.max(0.381, hw)
              const clDepth = tr.primaryVoltage > 250 || tr.secondaryVoltage > 250 ? 1.0668 : 0.9144
              primitives.push({
                kind: 'polyline',
                layer: 'E-CLRN',
                points: [
                  rotTx(-clHalfW, hd),
                  rotTx(clHalfW, hd),
                  rotTx(clHalfW, hd + clDepth),
                  rotTx(-clHalfW, hd + clDepth),
                ],
                closed: true,
                fill: '#fee2e2',
                fillOpacity: 0.22,
                strokeWidthMm: 0.16,
                lineStyle: 'dashed',
              })
            }
            primitives.push({
              kind: 'polyline',
              layer: 'E-PANL',
              points: [rotTx(-hw, -hd), rotTx(hw, -hd), rotTx(hw, hd), rotTx(-hw, hd)],
              closed: true,
              fill: '#fca5a5',
              fillOpacity: 0.65,
              strokeWidthMm: 0.35,
            })
            const [lblX, lblY] = rotTx(0, -(hd + 2.0 / Math.max(0.5, tx.mmPerM)))
            primitives.push({
              kind: 'text',
              layer: 'E-PANL',
              x: lblX,
              y: lblY,
              text: `${tr.name} (${tr.kvaRating}kVA)`,
              fontSizeMm: compact ? 1.5 : 1.85,
              fontWeight: 'bold',
              align: 'center',
              baseline: 'middle',
            })
          }

          // Devices (ANSI/IEEE symbols; word-bounded tokens prevent `convenience_outlet`/`cooktop` hitting `E-LITE`, `R2-BUG-12`)
          for (const dev of devices) {
            const cx = tx.toSheetX(dev.position[0])
            const cy = tx.toSheetY(dev.position[2])
            const normalizedKind = dev.deviceKind.replace(/[_-]+/g, ' ')
            const isLightOrSwitch =
              /\b(light|luminaire|sconce|recessed|led|pendant|chandelier|fan|switch|dimmer|smoke|co)\b/i.test(
                normalizedKind,
              )
            const layer: CadLayerId = isLightOrSwitch ? 'E-LITE' : 'E-POWR'
            primitives.push({
              kind: 'circle',
              layer,
              cx,
              cy,
              r: 1.5,
              fill: '#ffffff',
              fillOpacity: 0.9,
              strokeWidthMm: 0.24,
            })
            if (dev.gfciProtected) {
              primitives.push({
                kind: 'text',
                layer,
                x: cx + 2.0,
                y: cy,
                text: 'GFI',
                fontSizeMm: 1.35,
                fontWeight: 'bold',
                align: 'left',
                baseline: 'middle',
              })
            } else if (/switch|dimmer/i.test(dev.deviceKind)) {
              primitives.push({
                kind: 'text',
                layer,
                x: cx,
                y: cy,
                text: 'S',
                fontSizeMm: 1.5,
                fontWeight: 'bold',
                align: 'center',
                baseline: 'middle',
              })
            } else if (/smoke|co/i.test(dev.deviceKind)) {
              primitives.push({
                kind: 'text',
                layer,
                x: cx,
                y: cy,
                text: 'SD',
                fontSizeMm: 1.25,
                fontWeight: 'bold',
                align: 'center',
                baseline: 'middle',
              })
            } else {
              // Duplex parallel slots
              primitives.push({ kind: 'line', layer, x1: cx - 1.5, y1: cy - 0.5, x2: cx + 1.5, y2: cy - 0.5, strokeWidthMm: 0.16 })
              primitives.push({ kind: 'line', layer, x1: cx - 1.5, y1: cy + 0.5, x2: cx + 1.5, y2: cy + 0.5, strokeWidthMm: 0.16 })
            }
          }

          // Multi-panel Circuit Directory keyed by (panelId, circuitNumber) with GFCI/AFCI lattice merge (`BUG-14`)
          const panelNameById = new Map(panels.map((p) => [p.id, p.name]))
          const defaultPanelKey = panels[0]?.id ?? 'PNL'
          const multiPanel = panels.length > 1 || new Set(devices.map((d) => d.panelId).filter(Boolean)).size > 1
          const cktMap = new Map<
            string,
            {
              panelTag: string
              ckt: number
              poles: number
              amps: number
              loadVa: number
              kinds: Set<string>
              hasGfci: boolean
              hasAfci: boolean
            }
          >()
          for (const d of devices) {
            const pKey = d.panelId || defaultPanelKey
            const pTag = panelNameById.get(pKey) ?? (d.panelId ? d.panelId.slice(0, 6) : 'PNL')
            const mapKey = `${pKey}:${d.circuitNumber}`
            const cur = cktMap.get(mapKey)
            if (cur) {
              cur.loadVa += d.loadVa
              cur.poles = Math.max(cur.poles, d.poles)
              cur.amps = Math.max(cur.amps, d.breakerAmps)
              cur.kinds.add(d.deviceKind)
              cur.hasGfci = cur.hasGfci || d.gfciProtected
              cur.hasAfci = cur.hasAfci || d.afciProtected
            } else {
              cktMap.set(mapKey, {
                panelTag: pTag,
                ckt: d.circuitNumber,
                poles: d.poles,
                amps: d.breakerAmps,
                loadVa: d.loadVa,
                kinds: new Set([d.deviceKind]),
                hasGfci: d.gfciProtected,
                hasAfci: d.afciProtected,
              })
            }
          }
          // Seed conduit-only / dedicated appliance circuits with wire-gauge ampacity/pole defaults (`R2-OPT-11`)
          for (const r of runs) {
            const pKey = r.panelId || defaultPanelKey
            const pTag = panelNameById.get(pKey) ?? (r.panelId ? r.panelId.slice(0, 6) : 'PNL')
            const mapKey = `${pKey}:${r.circuitNumber}`
            if (!cktMap.has(mapKey)) {
              const inferred = inferCircuitDefaultsFromGauge(r.wireGauge)
              cktMap.set(mapKey, {
                panelTag: pTag,
                ckt: r.circuitNumber,
                poles: inferred.poles,
                amps: inferred.amps,
                loadVa: 0,
                kinds: new Set([`${r.racewayType} #${r.wireGauge}`]),
                hasGfci: false,
                hasAfci: false,
              })
            }
          }

          const cktRows = [...cktMap.values()]
            .sort((a, b) => a.panelTag.localeCompare(b.panelTag) || a.ckt - b.ckt)
            .map((c) => {
              const prot = c.hasGfci && c.hasAfci ? 'DF' : c.hasGfci ? 'GFCI' : c.hasAfci ? 'AFCI' : 'STD'
              return [
                multiPanel ? `${c.panelTag}-${c.ckt}` : `CKT-${c.ckt}`,
                `${c.poles}P/${c.amps}A`,
                truncateText([...c.kinds].slice(0, 2).join(', '), 20),
                prot,
                `${Math.round(c.loadVa)}VA`,
              ]
            })

          const totalVa = [...cktMap.values()].reduce((acc, c) => acc + c.loadVa, 0)
          const busLabel =
            panels.length === 0
              ? 'SUB'
              : panels.length === 1
                ? `${panels[0]!.busRatingAmps}A`
                : `${panels.length} PNLS`
          cktRows.push(['TOTAL', busLabel, 'CONNECTED LOAD', 'NEC 220', `${Math.round(totalVa)}VA`])

          const rowH = compact ? 4.2 : 5.2
          const fSz = compact ? 1.55 : 1.9
          const hasTxSched = transformers.length > 0
          const cktTableH = drawArchitecturalTable({
            primitives,
            x: schedVp.x,
            y: schedVp.y,
            title: `Panelboard Circuit Directory (${cktMap.size} Ckts)`,
            columns: [
              { label: 'Ckt', widthMm: schedVp.width * 0.16, align: 'center' },
              { label: 'Bkr', widthMm: schedVp.width * 0.18, align: 'center' },
              { label: 'Description', widthMm: schedVp.width * 0.34, align: 'left' },
              { label: 'Prot', widthMm: schedVp.width * 0.14, align: 'center' },
              { label: 'Load', widthMm: schedVp.width * 0.18, align: 'right' },
            ],
            rows: cktRows,
            rowHeightMm: rowH,
            fontSizeMm: fSz,
            maxHeightMm: hasTxSched ? schedVp.height * 0.68 : schedVp.height,
          })

          const txY = schedVp.y + cktTableH + (compact ? 4 : 6)
          if (hasTxSched && schedVp.y + schedVp.height - txY > 20) {
            drawArchitecturalTable({
              primitives,
              x: schedVp.x,
              y: txY,
              title: `Transformer Schedule (${transformers.length})`,
              columns: [
                { label: 'Tag', widthMm: schedVp.width * 0.24, align: 'left' },
                { label: 'kVA', widthMm: schedVp.width * 0.18, align: 'right' },
                { label: 'Pri/Sec', widthMm: schedVp.width * 0.32, align: 'center' },
                { label: 'NEMA', widthMm: schedVp.width * 0.26, align: 'center' },
              ],
              rows: transformers.map((tr) => [
                tr.name,
                `${tr.kvaRating}`,
                `${tr.primaryVoltage}/${tr.secondaryVoltage}V`,
                tr.nemaRating,
              ]),
              rowHeightMm: rowH,
              fontSizeMm: fSz,
              maxHeightMm: Math.max(20, schedVp.y + schedVp.height - txY),
            })
          }
        },
      }),
    )
  }
  return sheets
}
