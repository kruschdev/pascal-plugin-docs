/**
 * Dedicated `S1.00` Foundation Plan Sheet (`src/docs/sheets/foundation-plan.ts`).
 *
 * Draws continuous perimeter strip footings / thickened-edge haunches (`S-FNDN`),
 * column spread pad footings (`S-COLS`), hold-down & anchor-bolt markers (`S-CONN`),
 * and a right-hand Foundation & Footing Schedule with IRC R403/R404/R506 notes.
 *
 * Pure framework-free TypeScript (`./docs` purity gate).
 */

import { drawArchitecturalTable } from '../titleblock'
import type { ExtractedBuildingModel, ExtractedLevel, SheetDocument } from '../types'
import { buildDisciplinePlanLayout } from './disciplines'

export function buildFoundationPlanSheet(params: {
  readonly model: ExtractedBuildingModel
  readonly level: ExtractedLevel
  readonly sheetId?: string
  readonly sheetIndexPos: number
  readonly sheetCount: number
}): SheetDocument {
  const { model, level, sheetIndexPos, sheetCount } = params
  const sheetId = params.sheetId ?? 'S1.00'
  const asm = model.trades.structural.assembly
  const rawSystem = asm?.foundationSystem && asm.foundationSystem !== 'auto'
    ? asm.foundationSystem
    : asm?.floorSystem === 'slab-on-grade'
      ? 'monolithic-slab'
      : 'stem-wall-crawlspace'
  const cfg = (asm?.foundationConfig ?? {}) as Record<string, unknown>

  const frostDepthIn = asm?.frostDepthIn ?? 36
  const soilBearingPsf = asm?.soilBearingPsf ?? 1500
  const seismicCat = asm?.seismicCategory ?? 'C'
  const isHighSeismic = seismicCat === 'D0' || seismicCat === 'D1' || seismicCat === 'D2'
  const boltSpacingFt = isHighSeismic ? 4 : 6
  const fpsf = cfg.frostProtectedShallow === true
  const defaultMonolithicDepthIn = fpsf ? 12 : Math.max(12, Math.min(frostDepthIn, 48))

  const footingWidthIn = typeof cfg.footingWidthIn === 'number' && cfg.footingWidthIn > 0
    ? cfg.footingWidthIn
    : rawSystem === 'monolithic-slab'
      ? (typeof cfg.thickenedEdgeWidthIn === 'number' && cfg.thickenedEdgeWidthIn > 0 ? cfg.thickenedEdgeWidthIn : 15)
      : 16
  const footingThickIn = typeof cfg.footingThicknessIn === 'number' && cfg.footingThicknessIn > 0
    ? cfg.footingThicknessIn
    : rawSystem === 'monolithic-slab'
      ? (typeof cfg.thickenedEdgeDepthIn === 'number' && cfg.thickenedEdgeDepthIn > 0 ? cfg.thickenedEdgeDepthIn : defaultMonolithicDepthIn)
      : 8
  const stemWallThickIn = typeof cfg.stemWallThicknessIn === 'number' && cfg.stemWallThicknessIn > 0 ? cfg.stemWallThicknessIn : 8
  const stemWallHeightIn = typeof cfg.stemWallHeightIn === 'number' && cfg.stemWallHeightIn > 0
    ? cfg.stemWallHeightIn
    : rawSystem === 'basement'
      ? 96
      : rawSystem === 'stem-wall-crawlspace'
        ? Math.max(24, frostDepthIn)
        : 0
  const slabThickIn = typeof cfg.slabThicknessIn === 'number' && cfg.slabThicknessIn > 0 ? cfg.slabThicknessIn : 4
  const concretePsi = typeof cfg.concretePsi === 'number' && cfg.concretePsi > 0 ? cfg.concretePsi : 3000

  const cols = model.trades.structural.columns.filter(
    (c) => (c.levelId === level.id || c.levelId === null) && c.footingWidthIn > 0,
  )
  const conns = model.trades.structural.connectors.filter(
    (cn) =>
      (cn.levelId === level.id || cn.levelId === null) &&
      /sstb|sthd|hdu|abu|cb|bp3x3/i.test(`${cn.sku} ${cn.category}`),
  )

  const systemLabel =
    rawSystem === 'monolithic-slab'
      ? 'Monolithic Thickened-Edge Slab-on-Grade'
      : rawSystem === 'basement'
        ? 'Full Basement Concrete Wall & Spread Footing'
        : rawSystem === 'pier-and-beam'
          ? 'Concrete Pier-and-Beam Foundation'
          : rawSystem === 'deep-caisson'
            ? 'Deep Drilled Caisson & Seismic Grade-Beam Foundation'
            : 'Stem-Wall Crawlspace & Continuous Strip Footing'

  return buildDisciplinePlanLayout({
    model,
    level,
    sheetId,
    discipline: 'S',
    title: `${level.name} Foundation Plan`,
    subtitle: `${systemLabel} · ${concretePsi} PSI · ${soilBearingPsf} PSF Soil · ${frostDepthIn}" Frost`,
    sheetIndexPos,
    sheetCount,
    drawOverlay: (primitives, tx, schedVp, compact) => {
      const ftgHalfM = Math.max(0.18, (footingWidthIn * 0.0254) / 2)

      // 1. Continuous perimeter strip footings / thickened-edge haunches along exterior perimeter walls
      // Probe normal-offset points against interior slab polygons so concave L-/U-shaped re-entrant exterior walls are included
      const interiorSlabPolys = level.slabs
        .filter((s) => Array.isArray(s.polygon) && s.polygon.length >= 3 && !/porch|patio|deck|yard|pool|walkway|driveway/i.test(s.name))
        .map((s) => s.polygon)
      const ptInPoly = (px: number, pz: number, poly: ReadonlyArray<readonly [number, number]>): boolean => {
        let inside = false
        for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
          const [xi, zi] = poly[i]!
          const [xj, zj] = poly[j]!
          if (zi > pz !== zj > pz && px < ((xj - xi) * (pz - zi)) / (zj - zi + 1e-12) + xi) {
            inside = !inside
          }
        }
        return inside
      }
      const fBounds = level.footprint.bounds ?? model.overallBounds
      const drawContinuousPerimeter = rawSystem !== 'pier-and-beam' && rawSystem !== 'deep-caisson'
      if (drawContinuousPerimeter) for (const w of level.walls) {
        const dx = w.end[0] - w.start[0]
        const dz = w.end[1] - w.start[1]
        const len = Math.hypot(dx, dz)
        if (len < 0.25) continue
        const mx = (w.start[0] + w.end[0]) / 2
        const mz = (w.start[1] + w.end[1]) / 2
        let isPerim = false
        if (interiorSlabPolys.length > 0) {
          const ux = dx / len
          const uz = dz / len
          const pnx = -uz * 0.35
          const pnz = ux * 0.35
          const sideA = interiorSlabPolys.some((p) => ptInPoly(mx + pnx, mz + pnz, p))
          const sideB = interiorSlabPolys.some((p) => ptInPoly(mx - pnx, mz - pnz, p))
          isPerim = sideA !== sideB || (!sideA && !sideB)
        } else {
          const tol = 0.45
          isPerim =
            Math.abs(mx - fBounds.minX) <= tol ||
            Math.abs(mx - fBounds.maxX) <= tol ||
            Math.abs(mz - fBounds.minZ) <= tol ||
            Math.abs(mz - fBounds.maxZ) <= tol
        }
        if (!isPerim) continue
        const nx = (-dz / len) * ftgHalfM
        const nz = (dx / len) * ftgHalfM
        const x1a = tx.toSheetX(w.start[0] + nx)
        const y1a = tx.toSheetY(w.start[1] + nz)
        const x2a = tx.toSheetX(w.end[0] + nx)
        const y2a = tx.toSheetY(w.end[1] + nz)
        const x1b = tx.toSheetX(w.start[0] - nx)
        const y1b = tx.toSheetY(w.start[1] - nz)
        const x2b = tx.toSheetX(w.end[0] - nx)
        const y2b = tx.toSheetY(w.end[1] - nz)
        primitives.push({
          kind: 'line',
          layer: 'S-FNDN',
          x1: x1a,
          y1: y1a,
          x2: x2a,
          y2: y2a,
          strokeWidthMm: 0.3,
          lineStyle: 'dashed',
        })
        primitives.push({
          kind: 'line',
          layer: 'S-FNDN',
          x1: x1b,
          y1: y1b,
          x2: x2b,
          y2: y2b,
          strokeWidthMm: 0.3,
          lineStyle: 'dashed',
        })
      }

      // 2. Column Spread Pad Footings (F1, F2, ...)
      for (let ci = 0; ci < cols.length; ci++) {
        const c = cols[ci]!
        const cx = tx.toSheetX(c.position[0])
        const cy = tx.toSheetY(c.position[2])
        const fHalfM = Math.max(1.5 / Math.max(0.5, tx.mmPerM), 0.25, (c.footingWidthIn * 0.0254) / 2)
        const cos = Math.cos(c.rotation)
        const sin = Math.sin(c.rotation)
        const fPt = (lx: number, lz: number): [number, number] => [
          tx.toSheetX(c.position[0] + lx * cos + lz * sin),
          tx.toSheetY(c.position[2] - lx * sin + lz * cos),
        ]
        primitives.push({
          kind: 'polyline',
          layer: 'S-FNDN',
          points: [
            fPt(-fHalfM, -fHalfM),
            fPt(fHalfM, -fHalfM),
            fPt(fHalfM, fHalfM),
            fPt(-fHalfM, fHalfM),
          ],
          closed: true,
          fill: '#94a3b8',
          fillOpacity: 0.14,
          strokeWidthMm: 0.3,
          lineStyle: 'dashed',
        })
        primitives.push({
          kind: 'text',
          layer: 'S-COLS',
          x: cx,
          y: cy - 1.5,
          text: `F${ci + 1}`,
          fontSizeMm: compact ? 1.5 : 1.9,
          fontWeight: 'bold',
          align: 'center',
          baseline: 'bottom',
        })
      }

      // 3. Foundation Anchor-Bolt / Hold-Down Hardware Markers
      for (const cn of conns) {
        primitives.push({
          kind: 'circle',
          layer: 'S-CONN',
          cx: tx.toSheetX(cn.position[0]),
          cy: tx.toSheetY(cn.position[2]),
          r: 1.15,
          fill: '#0369a1',
          fillOpacity: 0.85,
          strokeWidthMm: 0.16,
        })
      }

      // 4. Right-hand Foundation Schedule & General IRC Notes
      const rowH = compact ? 4.2 : 5.2
      const fSz = compact ? 1.55 : 1.9
      const gap = compact ? 4 : 6
      let sy = schedVp.y

      const specRows: string[][] = [
        ['System', systemLabel],
        ['Concrete', `${concretePsi} PSI Air-Entrained (IRC R402.2)`],
        ['Soil / Frost', `${soilBearingPsf} PSF Bearing / ${frostDepthIn}" Frost Depth`],
        [
          rawSystem === 'monolithic-slab' ? 'Thickened Edge' : 'Strip Footing',
          `${footingWidthIn}" W x ${footingThickIn}" D, (2) #${isHighSeismic ? '5' : '4'} Cont.`,
        ],
        ...(stemWallHeightIn > 0
          ? [['Stem/Bsmt Wall', `${stemWallThickIn}" Thick x ${stemWallHeightIn}" H`]]
          : []),
        ...(rawSystem === 'monolithic-slab' || rawSystem === 'basement'
          ? [['Floor Slab', `${slabThickIn}" Conc. over 10-mil Vapor & 4" Gravel`]]
          : [['Crawlspace', '10-mil Class I Poly Vapor Barrier (IRC R408.2)']]),
        ['Anchor Bolts', `${isHighSeismic ? '5/8" SSTB16 + BP3x3' : '1/2" Anchor Bolts'} @ ${boltSpacingFt}'-0" OC`],
      ]

      const sH = drawArchitecturalTable({
        primitives,
        x: schedVp.x,
        y: sy,
        title: 'Foundation Design Basis (IRC Ch. 4 & 5)',
        columns: [
          { label: 'Parameter', widthMm: schedVp.width * 0.34, align: 'left' },
          { label: 'Specification', widthMm: schedVp.width * 0.66, align: 'left' },
        ],
        rows: specRows.slice(0, 10),
        rowHeightMm: rowH,
        fontSizeMm: fSz,
      })
      sy += sH + gap

      if (cols.length > 0 && sy + 20 < schedVp.y + schedVp.height) {
        const colRows = cols.map((c, idx) => [
          `F${idx + 1}`,
          `${c.footingWidthIn}"x${c.footingWidthIn}"x${c.footingDepthIn}"`,
          c.footingRebar,
        ])
        drawArchitecturalTable({
          primitives,
          x: schedVp.x,
          y: sy,
          title: `Spread Pad Footing Schedule (${cols.length})`,
          columns: [
            { label: 'Mk', widthMm: schedVp.width * 0.14, align: 'center' },
            { label: 'Pad Size', widthMm: schedVp.width * 0.36, align: 'center' },
            { label: 'Reinforcement', widthMm: schedVp.width * 0.50, align: 'left' },
          ],
          rows: colRows.slice(0, 10),
          rowHeightMm: rowH,
          fontSizeMm: fSz,
        })
      }
    },
  })
}
