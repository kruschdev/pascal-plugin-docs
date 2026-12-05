import { describe, expect, test } from 'bun:test'
import { docsAgentOperations } from '../agent-operations'
import { docsAgentTools } from '../agent-tools'
import { compileDocumentSet } from '../docs/composer'
import { emitFloorplanDimensionChains } from '../docs/dimensions'
import { exportSheetDxf } from '../docs/export-dxf'
import { exportDocumentSetPdf } from '../docs/export-pdf'
import { renderSheetSvg } from '../docs/export-svg'
import { extractBuildingModel } from '../docs/extract'
import { formatSchedulesCsv } from '../docs/schedules'
import { buildSectionSheet } from '../docs/sheets/sections'
import { drawArchitecturalTable, drawGraphicScaleBar } from '../docs/titleblock'
import {
  csvCell,
  formatDimension,
  isSleepingRoomName,
  PAPER_SIZES,
  sanitizeFilenameSlug,
} from '../docs/units'
import {
  buildDocsElevationMarkerFloorplan,
  buildDocsElevationMarkerGeometry,
  DocsElevationMarkerNode,
  docsElevationMarkerRenderDefinition,
} from '../nodes/elevation-marker'
import {
  buildDocsSectionCutFloorplan,
  DocsSectionCutNode,
} from '../nodes/section-cut'
import type { SceneNodeLike, SheetDocument, SheetPrimitive } from '../docs/types'
import type { AgentContext, SceneNodes } from '@pascal-app/core/agent-operations'

const EMPTY_CTX: AgentContext = { activeLevelId: null }

function makeBoxScene(extra: Record<string, SceneNodeLike> = {}): Record<string, SceneNodeLike> {
  return {
    lvl1: { id: 'lvl1', type: 'level', name: 'Main Floor', level: 0, baseElevation: 0, height: 2.8 },
    wN: { id: 'wN', type: 'wall', parentId: 'lvl1', start: [-5, -4], end: [5, -4], thickness: 0.2, height: 2.8, frontSide: 'exterior', backSide: 'interior' },
    wS: { id: 'wS', type: 'wall', parentId: 'lvl1', start: [-5, 4], end: [5, 4], thickness: 0.2, height: 2.8, frontSide: 'exterior', backSide: 'interior' },
    wW: { id: 'wW', type: 'wall', parentId: 'lvl1', start: [-5, -4], end: [-5, 4], thickness: 0.2, height: 2.8, frontSide: 'exterior', backSide: 'interior' },
    wE: { id: 'wE', type: 'wall', parentId: 'lvl1', start: [5, -4], end: [5, 4], thickness: 0.2, height: 2.8, frontSide: 'exterior', backSide: 'interior' },
    dFront: { id: 'dFront', type: 'door', parentId: 'wS', wallId: 'wS', position: [5, 1.05, 0], width: 0.9144, height: 2.1, doorType: 'single-swing' },
    ...extra,
  }
}

describe('/audit-fix Round 1 Regression Suite (BUG-01..20, OPT-01..09, CON-01..05)', () => {
  test('BUG-01: IRC R310.1 egress math (hung vs slider vs awning, grade elevation, interior-only, per-bedroom)', () => {
    const scene = makeBoxScene({
      // Split into Bedroom 1 (west) and Bedroom 2 (east), plus Upper Floor Bedroom 3
      wMid: { id: 'wMid', type: 'wall', parentId: 'lvl1', start: [0, -4], end: [0, 4], thickness: 0.14, height: 2.8, frontSide: 'interior', backSide: 'interior' },
      zBed1: { id: 'zBed1', type: 'zone', parentId: 'lvl1', name: 'Bedroom 1', polygon: [[-5, -4], [0, -4], [0, 4], [-5, 4]] },
      zBed2: { id: 'zBed2', type: 'zone', parentId: 'lvl1', name: 'Bedroom 2', polygon: [[0, -4], [5, -4], [5, 4], [0, 4]] },
      // Double-hung 0.9m x 1.2m -> netH = 0.6m (23.6" < 24") => FAIL
      wHungFail: { id: 'wHungFail', type: 'window', parentId: 'wN', wallId: 'wN', position: [2, 1.4, 0], width: 0.9, height: 1.2, windowType: 'double-hung' },
      // Slider 1.2m x 1.2m -> netW = 0.6m (23.6" >= 20"), netH = 1.2m (47.2" >= 24"), area = 0.72 m2 (7.75 SF >= 5.0) => PASS
      wSliderPass: { id: 'wSliderPass', type: 'window', parentId: 'wW', wallId: 'wW', position: [4, 1.3, 0], width: 1.2, height: 1.2, windowType: 'slider' },
      // Interior window in Bedroom 2 -> must FAIL regardless of size
      wIntFail: { id: 'wIntFail', type: 'window', parentId: 'wMid', wallId: 'wMid', position: [4, 1.3, 0], width: 1.4, height: 1.4, windowType: 'casement' },
      // Awning at grade: 0.8m x 1.8m -> netW=0.8m (31.5"), netH=0.63m (24.8" >= 24"), area=0.504m2 = 5.42 SF (>=5.0 grade, <5.7 upper)
      wAwningGrade: { id: 'wAwningGrade', type: 'window', parentId: 'wE', wallId: 'wE', position: [4, 1.5, 0], width: 0.8, height: 1.8, windowType: 'awning' },
      // Level 2 with identical awning -> must FAIL 5.7 SF upper-floor threshold
      lvl2: { id: 'lvl2', type: 'level', name: 'Second Floor', level: 1, baseElevation: 0, height: 2.8 },
      w2N: { id: 'w2N', type: 'wall', parentId: 'lvl2', start: [-5, -4], end: [5, -4], thickness: 0.2, height: 2.8, frontSide: 'exterior', backSide: 'interior' },
      w2S: { id: 'w2S', type: 'wall', parentId: 'lvl2', start: [-5, 4], end: [5, 4], thickness: 0.2, height: 2.8, frontSide: 'exterior', backSide: 'interior' },
      w2W: { id: 'w2W', type: 'wall', parentId: 'lvl2', start: [-5, -4], end: [-5, 4], thickness: 0.2, height: 2.8, frontSide: 'exterior', backSide: 'interior' },
      w2E: { id: 'w2E', type: 'wall', parentId: 'lvl2', start: [5, -4], end: [5, 4], thickness: 0.2, height: 2.8, frontSide: 'exterior', backSide: 'interior' },
      zBed3: { id: 'zBed3', type: 'zone', parentId: 'lvl2', name: 'Bedroom 3', polygon: [[-5, -4], [5, -4], [5, 4], [-5, 4]] },
      wAwningUpper: { id: 'wAwningUpper', type: 'window', parentId: 'w2E', wallId: 'w2E', position: [4, 1.5, 0], width: 0.8, height: 1.8, windowType: 'awning' },
    })

    const compiled = compileDocumentSet(scene)
    const byId = new Map(compiled.model.levels.flatMap((l) => l.windows).map((w) => [w.id, w]))
    expect(byId.get('wHungFail')!.egressCompliant).toBe(false)
    expect(byId.get('wSliderPass')!.egressCompliant).toBe(true)
    expect(byId.get('wIntFail')!.egressCompliant).toBe(false)
    expect(byId.get('wAwningGrade')!.egressCompliant).toBe(true)
    expect(byId.get('wAwningUpper')!.egressCompliant).toBe(false)

    // Per-bedroom audit: Bedroom 1 & 2 pass, Bedroom 3 fails
    const r310Findings = compiled.audit.findings.filter((f) => f.code === 'DOC-EGRESS-R310')
    expect(r310Findings.length).toBe(1)
    expect(r310Findings[0]!.message).toContain('Bedroom 3')
  })

  test('BUG-02 & OPT-06: dedupeSorted preserves far building corner & 5% slope tolerance dimensions skewed facade', () => {
    const scene = makeBoxScene({
      // Interior wall only 0.25m from far east corner x=5 (within minWorldGapM ~0.45m)
      wNearFar: { id: 'wNearFar', type: 'wall', parentId: 'lvl1', start: [4.75, -4], end: [4.75, 4], thickness: 0.1, height: 2.8 },
      // Skewed south wall (~3% slope: dz = 0.28 over dx = 10)
      wS: { id: 'wS', type: 'wall', parentId: 'lvl1', start: [-5, 4], end: [5, 4.28], thickness: 0.2, height: 2.8, frontSide: 'exterior' },
    })
    const model = extractBuildingModel(scene)
    const lvl = model.levels[0]!
    const prims: SheetPrimitive[] = []
    const mmPerM = 20.8333 // 1/4" = 1'-0"
    const tx = {
      mmPerM,
      toSheetX: (wx: number) => 200 + wx * mmPerM,
      toSheetY: (wz: number) => 200 + wz * mmPerM,
    }
    emitFloorplanDimensionChains({
      primitives: prims,
      walls: lvl.walls,
      bounds: lvl.footprint.bounds!,
      tx,
      unitSystem: 'metric',
    })
    // All horizontal dimension lines above/below building must close cleanly to far corner x = +5m
    const farCornerX = tx.toSheetX(lvl.footprint.bounds!.maxX)
    const horizDimLines = prims.filter(
      (p) => p.kind === 'line' && Math.abs(p.y1 - p.y2) < 1e-4 && Math.abs(p.x2 - p.x1) > 100,
    )
    expect(horizDimLines.length).toBeGreaterThanOrEqual(2)
    for (const line of horizDimLines) {
      if (line.kind === 'line') {
        expect(Math.max(line.x1, line.x2)).toBeCloseTo(farCornerX, 1)
      }
    }
    // Skewed south wall opening (dFront near x=0) must generate south opening dimension texts (~5000 mm halves)
    const southTexts = prims.filter(
      (p) => p.kind === 'text' && p.y > tx.toSheetY(lvl.footprint.bounds!.maxZ),
    )
    expect(
      southTexts.some((t) => {
        if (t.kind !== 'text') return false
        const mm = Number(t.text)
        return Number.isFinite(mm) && mm >= 4900 && mm <= 5100
      }),
    ).toBe(true)
  })

  test('BUG-03 & R2-OPT-01: csvCell strips control bytes, keeps bare signed numbers, and safely quotes unit-suffixed negatives', () => {
    expect(csvCell('\x00=SUM(A1:A2)')).toBe("'=SUM(A1:A2)")
    expect(csvCell('\x07+cmd|/C calc')).toBe("'+cmd|/C calc")
    expect(csvCell('-12.5')).toBe('-12.5')
    expect(csvCell("-2'-6\"")).toBe(`"'-2'-6"""`)
    expect(csvCell('-1.50 m')).toBe("'-1.50 m")
    expect(csvCell('-1+1')).toBe("'-1+1")
  })

  test('BUG-04 & OPT-03: Basement elevation alias stacking, below-grade clearance, and 0 conditioned area', () => {
    const scene: Record<string, SceneNodeLike> = {
      lvl0: { id: 'lvl0', type: 'level', name: 'Basement', level: -1, elevation: -2.6, height: 2.6 },
      w0N: { id: 'w0N', type: 'wall', parentId: 'lvl0', start: [-4, -3], end: [4, -3], thickness: 0.25, height: 2.6 },
      w0S: { id: 'w0S', type: 'wall', parentId: 'lvl0', start: [-4, 3], end: [4, 3], thickness: 0.25, height: 2.6 },
      w0W: { id: 'w0W', type: 'wall', parentId: 'lvl0', start: [-4, -3], end: [-4, 3], thickness: 0.25, height: 2.6 },
      w0E: { id: 'w0E', type: 'wall', parentId: 'lvl0', start: [4, -3], end: [4, 3], thickness: 0.25, height: 2.6 },
      zGar: { id: 'zGar', type: 'zone', parentId: 'lvl0', name: 'Garage Storage', polygon: [[-4, -3], [4, -3], [4, 3], [-4, 3]] },
      lvl1: { id: 'lvl1', type: 'level', name: 'Main Floor', level: 0, baseElevation: 0, height: 2.8 },
      w1N: { id: 'w1N', type: 'wall', parentId: 'lvl1', start: [-4, -3], end: [4, -3], thickness: 0.2, height: 2.8 },
      w1S: { id: 'w1S', type: 'wall', parentId: 'lvl1', start: [-4, 3], end: [4, 3], thickness: 0.2, height: 2.8 },
      w1W: { id: 'w1W', type: 'wall', parentId: 'lvl1', start: [-4, -3], end: [-4, 3], thickness: 0.2, height: 2.8 },
      w1E: { id: 'w1E', type: 'wall', parentId: 'lvl1', start: [4, -3], end: [4, 3], thickness: 0.2, height: 2.8 },
    }
    const compiled = compileDocumentSet(scene)
    expect(compiled.model.levels[0]!.baseElevationM).toBeCloseTo(-2.6, 3)
    expect(compiled.model.levels[1]!.baseElevationM).toBeCloseTo(0, 3)
    // Basement has only Garage zone -> conditionedAreaM2 must be 0, NOT grossAreaM2
    expect(compiled.model.levels[0]!.conditionedAreaM2).toBe(0)
    expect(compiled.model.levels[0]!.grossAreaM2).toBeGreaterThan(40)

    // Elevation and section sheets render cleanly with below-grade basement without NaN
    const a201 = compiled.sheets.find((s) => s.sheetId === 'A2.01')!
    const a301 = compiled.sheets.find((s) => s.sheetId === 'A3.01')!
    expect(renderSheetSvg(a201)).not.toContain('NaN')
    expect(renderSheetSvg(a301)).not.toContain('NaN')
  })

  test('BUG-05: Multi-flight stair step sum and level-scoped surface roomOverrides', () => {
    const scene = makeBoxScene({
      lvl2: { id: 'lvl2', type: 'level', name: 'Upper Floor', level: 1, baseElevation: 0, height: 2.8 },
      w2N: { id: 'w2N', type: 'wall', parentId: 'lvl2', start: [-5, -4], end: [5, -4], thickness: 0.2, height: 2.8 },
      w2S: { id: 'w2S', type: 'wall', parentId: 'lvl2', start: [-5, 4], end: [5, 4], thickness: 0.2, height: 2.8 },
      w2W: { id: 'w2W', type: 'wall', parentId: 'lvl2', start: [-5, -4], end: [-5, 4], thickness: 0.2, height: 2.8 },
      w2E: { id: 'w2E', type: 'wall', parentId: 'lvl2', start: [5, -4], end: [5, 4], thickness: 0.2, height: 2.8 },
      zBath1: { id: 'zBath1', type: 'zone', parentId: 'lvl1', name: 'Bath', polygon: [[-5, -4], [0, -4], [0, 4], [-5, 4]] },
      zBath2: { id: 'zBath2', type: 'zone', parentId: 'lvl2', name: 'Bath', polygon: [[-5, -4], [0, -4], [0, 4], [-5, 4]] },
      srf1: { id: 'srf1', type: 'surfaces:floor-finish', parentId: 'lvl1', roomName: 'Bath', flooringKind: 'marble-tile' },
      srf2: { id: 'srf2', type: 'surfaces:floor-finish', parentId: 'lvl2', roomName: 'Bath', flooringKind: 'oak-plank' },
      st1: { id: 'st1', type: 'stair', parentId: 'lvl1', position: [1, 0, 0], width: 1.0, totalRise: 2.8 },
      seg1: { id: 'seg1', type: 'stair-segment', parentId: 'st1', stepCount: 8, width: 1.0, length: 2.2 },
      seg2: { id: 'seg2', type: 'stair-segment', parentId: 'st1', stepCount: 9, width: 1.0, length: 2.4 },
    })
    const compiled = compileDocumentSet(scene)
    expect(compiled.model.levels[0]!.stairs[0]!.stepCount).toBe(17)
    const bath1 = compiled.schedules.rooms.find((r) => r.level === 'Main Floor' && r.name === 'Bath')!
    const bath2 = compiled.schedules.rooms.find((r) => r.level === 'Upper Floor' && r.name === 'Bath')!
    expect(bath1.floorFinish).toContain('marble')
    expect(bath2.floorFinish).toContain('oak')
  })

  test('BUG-06 & BUG-08: IRC R311.2 side-hinged exit door check, garage nominal RO, and finite unitPrice guard', () => {
    const scene = makeBoxScene({
      dFront: { id: 'dFront', type: 'door', parentId: 'wS', wallId: 'wS', position: [5, 1.1, 0], width: 2.4384, height: 2.1336, doorType: 'garage' },
      skuBadPrice: { id: 'skuBadPrice', type: 'catalog:sku-item', parentId: 'lvl1', sku: 'BAD-1', name: 'Bad Price Item', unitPriceOverrideUsd: Number.NaN },
      skuNegPrice: { id: 'skuNegPrice', type: 'catalog:sku-item', parentId: 'lvl1', sku: 'NEG-1', name: 'Neg Price Item', unitPriceOverrideUsd: -120 },
    })
    const compiled = compileDocumentSet(scene)
    // Garage-only exterior door must fail IRC R311.2 side-hinged exit door check
    expect(compiled.audit.findings.some((f) => f.code === 'DOC-EGRESS-R311')).toBe(true)
    // Garage door RO must equal nominal width/height (not +50mm)
    const garRow = compiled.schedules.doors[0]!
    expect(garRow.roughWidthM).toBeCloseTo(garRow.widthM, 4)
    expect(garRow.roughHeightM).toBeCloseTo(garRow.heightM, 4)
    // Invalid unit prices stripped cleanly to null
    expect(compiled.model.trades.catalogAndFurnishings.every((s) => s.unitPriceUsd === null)).toBe(true)
  })

  test('BUG-07 & OPT-05: Table maxHeightMm clamp, compact Cover Sheet neatline, signed zero, and large-scale bar', () => {
    // 1. Table overflow stays strictly inside maxHeightMm
    const prims: SheetPrimitive[] = []
    const rows = Array.from({ length: 30 }, (_, i) => [String(i + 1), `Row ${i + 1}`])
    const maxHeightMm = 28
    const used = drawArchitecturalTable({
      primitives: prims,
      x: 10,
      y: 20,
      title: 'TALL TABLE',
      columns: [
        { label: '#', widthMm: 15 },
        { label: 'ITEM', widthMm: 60 },
      ],
      rows,
      maxHeightMm,
    })
    expect(used).toBeLessThanOrEqual(maxHeightMm + 0.01)

    // 2. Compact ANSI_B cover sheet readiness box does not exceed neatline bottom
    const compiled = compileDocumentSet(makeBoxScene(), { paperSize: 'ANSI_B' })
    const g001 = compiled.sheets.find((s) => s.sheetId === 'G0.01')!
    const neatBottom = g001.heightMm - PAPER_SIZES[g001.paperSize].marginMm
    for (const p of g001.primitives) {
      if (p.kind === 'rect') {
        expect(p.y + p.height).toBeLessThanOrEqual(neatBottom + 1.0)
      }
    }

    // 3. No signed -0'-0" or -0.00 m
    expect(formatDimension(-0.0001, 'imperial')).toBe(`0'-0"`)
    expect(formatDimension(-0.0001, 'metric', { metricMode: 'm' })).toBe('0.00 m')
    expect(formatDimension(-0.0001, 'metric')).toBe('0')

    // 4. Large-scale 1/2"=1'-0" (mmPerM = 41.67) and 1:20 (mmPerM = 50) graphic scale bars emit compact 1ft / 0.25m ticks
    const barImp: SheetPrimitive[] = []
    drawGraphicScaleBar(barImp, 10, 10, 1000 / 24, 'imperial')
    expect(barImp.some((p) => p.kind === 'text' && p.text === "1'")).toBe(true)
    const barMet: SheetPrimitive[] = []
    drawGraphicScaleBar(barMet, 10, 10, 1000 / 20, 'metric')
    expect(barMet.some((p) => p.kind === 'text' && p.text === '1m')).toBe(true)
  })

  test('BUG-09 & BUG-10: Gable/shed overhang axes & depth-sorted porch columns in elevations', () => {
    const scene = makeBoxScene({
      col1: { id: 'col1', type: 'column', parentId: 'lvl1', position: [-3, 0, 5.2], width: 0.25, depth: 0.25, height: 2.8, rotation: Math.PI / 4 },
      roof1: { id: 'roof1', type: 'roof', parentId: 'lvl1', position: [0, 2.8, 0], rotation: 0 },
      rseg1: { id: 'rseg1', type: 'roof-segment', parentId: 'roof1', width: 10, depth: 8, roofType: 'gable', roofHeight: 2.4, overhang: 0.5 },
    })
    const compiled = compileDocumentSet(scene)
    const a201 = compiled.sheets.find((s) => s.sheetId === 'A2.01')!
    const noColCompiled = compileDocumentSet(makeBoxScene({
      roof1: { id: 'roof1', type: 'roof', parentId: 'lvl1', position: [0, 2.8, 0], rotation: 0 },
      rseg1: { id: 'rseg1', type: 'roof-segment', parentId: 'roof1', width: 10, depth: 8, roofType: 'gable', roofHeight: 2.4, overhang: 0.5 },
    }))
    const a201NoCol = noColCompiled.sheets.find((s) => s.sheetId === 'A2.01')!
    // Porch column emits additional A-ELEV rects (one per elevation view on A2.01)
    const elevRectsWithCol = a201.primitives.filter((p) => p.kind === 'rect' && p.layer === 'A-ELEV').length
    const elevRectsNoCol = a201NoCol.primitives.filter((p) => p.kind === 'rect' && p.layer === 'A-ELEV').length
    expect(elevRectsWithCol).toBeGreaterThan(elevRectsNoCol)
    // Rotated column renders as rotated closed polyline on floorplan A-WALL layer
    const a101 = compiled.sheets.find((s) => s.sheetId === 'A1.01')!
    expect(a101.primitives.some((p) => p.layer === 'A-WALL' && p.kind === 'polyline' && p.points.length === 4)).toBe(true)
  })

  test('BUG-11 & BUG-12: Multiple section sheets, lookDirection flip, oblique cut width, courtyard clipping & empty guard', () => {
    // U-shaped courtyard building: West wing [-6..-2], East wing [2..6], North connector [-2..2, -4..-2], open courtyard at z=0
    const uScene: Record<string, SceneNodeLike> = {
      lvl1: { id: 'lvl1', type: 'level', name: 'Main Floor', level: 0, baseElevation: 0, height: 2.8 },
      w1: { id: 'w1', type: 'wall', parentId: 'lvl1', start: [-6, -4], end: [6, -4], thickness: 0.2, height: 2.8 },
      w2: { id: 'w2', type: 'wall', parentId: 'lvl1', start: [-6, -4], end: [-6, 4], thickness: 0.2, height: 2.8 },
      w3: { id: 'w3', type: 'wall', parentId: 'lvl1', start: [-6, 4], end: [-2, 4], thickness: 0.2, height: 2.8 },
      w4: { id: 'w4', type: 'wall', parentId: 'lvl1', start: [-2, 4], end: [-2, -2], thickness: 0.2, height: 2.8 },
      w5: { id: 'w5', type: 'wall', parentId: 'lvl1', start: [-2, -2], end: [2, -2], thickness: 0.2, height: 2.8 },
      w6: { id: 'w6', type: 'wall', parentId: 'lvl1', start: [2, -2], end: [2, 4], thickness: 0.2, height: 2.8 },
      w7: { id: 'w7', type: 'wall', parentId: 'lvl1', start: [2, 4], end: [6, 4], thickness: 0.2, height: 2.8 },
      w8: { id: 'w8', type: 'wall', parentId: 'lvl1', start: [6, 4], end: [6, -4], thickness: 0.2, height: 2.8 },
      // Two explicit section cuts with opposite lookDirection
      secA: { id: 'secA', type: 'docs:section-cut', parentId: 'lvl1', start: [-7, 1], end: [7, 1], label: 'A', sheetRef: 'A3.01', lookDirection: 1 },
      secB: { id: 'secB', type: 'docs:section-cut', parentId: 'lvl1', start: [-7, 1], end: [7, 1], label: 'B', sheetRef: 'A3.02', lookDirection: -1 },
    }
    const compiled = compileDocumentSet(uScene)
    const ids = compiled.sheets.map((s) => s.sheetId)
    expect(ids).toContain('A3.01')
    expect(ids).toContain('A3.02')

    // Verify floor deck splits into separate west & east wing spans (not bridging the open courtyard)
    const a301 = compiled.sheets.find((s) => s.sheetId === 'A3.01')!
    const a302 = compiled.sheets.find((s) => s.sheetId === 'A3.02')!
    const slabRectsA = a301.primitives.filter((p) => p.kind === 'rect' && p.layer === 'A-SECT' && p.fill === '#475569')
    expect(slabRectsA.length).toBe(2)

    // Opposite lookDirection flips the projected drawing horizontally
    expect(renderSheetSvg(a301)).not.toBe(renderSheetSvg(a302))

    // Guard empty sectionCuts cleanly without throwing
    const emptyModel = { ...compiled.model, sectionCuts: [] }
    const fallbackSection = buildSectionSheet({ model: emptyModel, sheetIndexPos: 1, sheetCount: 1 })
    expect(fallbackSection.sheetId).toBe('A3.01')
  })

  test('BUG-13, BUG-14, BUG-15 & OPT-09: Rotated panel clearance, multi-panel circuit directory, unscoped Y-matching & scalePreset guard', () => {
    const scene = makeBoxScene({
      set1: { id: 'set1', type: 'docs:sheet-set', parentId: 'lvl1', scalePreset: 'invalid-scale-999' },
      lvl2: { id: 'lvl2', type: 'level', name: 'Upper Floor', level: 1, baseElevation: 0, height: 2.8 },
      w2N: { id: 'w2N', type: 'wall', parentId: 'lvl2', start: [-5, -4], end: [5, -4], thickness: 0.2, height: 2.8 },
      w2S: { id: 'w2S', type: 'wall', parentId: 'lvl2', start: [-5, 4], end: [5, 4], thickness: 0.2, height: 2.8 },
      w2W: { id: 'w2W', type: 'wall', parentId: 'lvl2', start: [-5, -4], end: [-5, 4], thickness: 0.2, height: 2.8 },
      w2E: { id: 'w2E', type: 'wall', parentId: 'lvl2', start: [5, -4], end: [5, 4], thickness: 0.2, height: 2.8 },
      // Two panels (one rotated 90deg) each with circuit #1
      p1: { id: 'p1', type: 'electrical:panel', parentId: 'lvl1', name: 'MDP-1', position: [4.6, 1.5, 2], rotation: Math.PI / 2, busRatingAmps: 200, mainBreakerAmps: 200, spaces: 40 },
      p2: { id: 'p2', type: 'electrical:panel', parentId: 'lvl1', name: 'SUB-1', position: [-4.6, 1.5, 2], rotation: 0, busRatingAmps: 100, mainBreakerAmps: 100, spaces: 20 },
      // Circuit #1 on p1 has BOTH a GFCI device and an AFCI device -> must lattice-merge to DF
      d1a: { id: 'd1a', type: 'electrical:device', parentId: 'lvl1', panelId: 'p1', position: [3, 0.4, 0], deviceKind: 'gfci-duplex', circuitNumber: 1, breakerAmps: 20, loadVa: 180, gfciProtected: true },
      d1b: { id: 'd1b', type: 'electrical:device', parentId: 'lvl1', panelId: 'p1', position: [3, 0.4, -1], deviceKind: 'duplex', circuitNumber: 1, breakerAmps: 20, loadVa: 180, afciProtected: true },
      // Circuit #1 on p2
      d2a: { id: 'd2a', type: 'electrical:device', parentId: 'lvl1', panelId: 'p2', position: [-3, 0.4, 0], deviceKind: 'duplex', circuitNumber: 1, breakerAmps: 15, loadVa: 150 },
      // Conduit-only circuit #9 on p1
      c9: { id: 'c9', type: 'electrical:conduit-run', parentId: 'lvl1', panelId: 'p1', path: [[4.6, 1.8, 2], [2, 1.8, 2]], racewayType: 'emt', wireGauge: '10', circuitNumber: 9 },
      // Unscoped device at Y=3.2m (should route to lvl2 at baseElevation 2.8m, NOT dropped)
      dUpper: { id: 'dUpper', type: 'electrical:device', position: [0, 3.2, 0], deviceKind: 'recessed-led', circuitNumber: 3, breakerAmps: 15, loadVa: 120 },
    })

    const compiled = compileDocumentSet(scene)
    // Invalid scalePreset fell back to 'auto'
    expect(compiled.model.config.scalePreset).toBe('auto')

    const e101 = compiled.sheets.find((s) => s.sheetId === 'E1.01')!
    const e102 = compiled.sheets.find((s) => s.sheetId === 'E1.02')!
    const e101Text = e101.primitives.filter((p) => p.kind === 'text').map((p) => p.text).join('\n')
    // Both panels' Circuit #1 appear, GFCI+AFCI merges to DF, conduit-only circuit #9 appears
    expect(e101Text).toContain('MDP-1-1')
    expect(e101Text).toContain('SUB-1-1')
    expect(e101Text).toContain('DF')
    expect(e101Text).toContain('MDP-1-9')
    // Rotated panel clearance rendered as closed 4-vertex dashed polyline on E-CLRN and body on E-PANL
    expect(e101.primitives.some((p) => p.kind === 'polyline' && p.layer === 'E-CLRN' && p.lineStyle === 'dashed')).toBe(true)
    expect(e101.primitives.some((p) => p.kind === 'polyline' && p.layer === 'E-PANL' && p.closed === true)).toBe(true)
    // Unscoped upper device routed onto E1.02 (Level 2)
    expect(e102.primitives.some((p) => p.layer === 'E-LITE')).toBe(true)
  })

  test('BUG-16, BUG-17, OPT-07, CON-01 & CON-05: PDF/SVG/DXF edge cases, WinAnsi escapes, full arcs & metric suffixes', () => {
    // 1. Empty PDF produces valid 1-page placeholder with intact xref
    const emptyPdf = exportDocumentSetPdf([])
    const emptyPdfText = new TextDecoder('latin1').decode(emptyPdf)
    expect(emptyPdfText.startsWith('%PDF-1.4\n')).toBe(true)
    expect(emptyPdfText).toContain('/Count 1')
    expect(emptyPdfText.endsWith('%%EOF\n')).toBe(true)

    // 2. Synthetic sheet exercising full-circle arc, negative-sweep arc, unclosed fill-only polyline, WinAnsi chars, DXF %% & baseline
    const synthSheet: SheetDocument = {
      sheetId: 'A9.99',
      discipline: 'A',
      title: 'TEST SHEET',
      subtitle: 'EDGE CASES',
      paperSize: 'ARCH_D',
      widthMm: 914.4,
      heightMm: 609.6,
      unitSystem: 'metric',
      scaleLabel: '1 : 50',
      scaleRatio: 50,
      layersUsed: ['A-ANNO-TEXT', 'A-WALL'],
      notes: [],
      primitives: [
        { kind: 'arc', cx: 100, cy: 100, r: 20, startRad: 0, endRad: Math.PI * 2, layer: 'A-WALL' },
        { kind: 'arc', cx: 160, cy: 100, r: 15, startRad: 1.5, endRad: -0.5, layer: 'A-WALL' },
        { kind: 'polyline', points: [[20, 20], [50, 20], [50, 40]], closed: false, stroke: 'none', fill: '#cccccc', layer: 'A-WALL' },
        { kind: 'text', x: 80, y: 80, text: '45° Ø150 ±2mm 12m² 100%% OK', fontSizeMm: 3, layer: 'A-ANNO-TEXT' },
      ],
    }

    const svg = renderSheetSvg(synthSheet)
    expect(svg).toContain('<circle cx="100" cy="100" r="20"')

    const pdfText = new TextDecoder('latin1').decode(exportDocumentSetPdf([synthSheet]))
    // WinAnsi octal escapes emitted for ° (\260), Ø (\330), ± (\261), ² (\262)
    expect(pdfText).toContain('\\260')
    expect(pdfText).toContain('\\330')
    expect(pdfText).toContain('\\261')
    expect(pdfText).toContain('\\262')
    // Unclosed fill-only polyline is skipped (never emits closing `f` on open path, `R2-BUG-13`)
    expect(pdfText).not.toContain('20.00 ')

    const dxf = exportSheetDxf(synthSheet)
    expect(dxf).toContain('CIRCLE\n')
    expect(dxf).toContain('ARC\n')
    expect(dxf).not.toContain('100%%')
    // Default baseline undefined -> vJust = 2 (`73\n2`)
    expect(dxf).toContain('73\n2\n')

    // CON-05: Metric schedule cells get explicit `mm` suffix, while ISO dimension lines remain unitless
    expect(formatDimension(1.2, 'metric', { metricSuffix: true })).toBe('1200 mm')
    expect(formatDimension(1.2, 'metric')).toBe('1200')
    const metCompiled = compileDocumentSet(makeBoxScene(), { unitSystem: 'metric', paperSize: 'ISO_A1' })
    const metCsv = formatSchedulesCsv(metCompiled.schedules, 'metric')
    expect(metCsv).toContain(' mm')
  })

  test('BUG-18, BUG-20, OPT-08 & CON-03: Node transforms, schema hygiene, rev collision guard & filename sanitization', () => {
    // 1. docs:section-cut host position + rotation matches between floorplan & extractor
    const secNode = DocsSectionCutNode.parse({
      id: 'docsec_rot',
      type: 'docs:section-cut',
      start: [-4, 0],
      end: [4, 0],
      label: 'X',
      sheetRef: 'A3.01',
    })
    const movedSec = Object.assign({}, secNode, { position: [2, 0, 3], rotation: Math.PI / 2 })
    const fp = buildDocsSectionCutFloorplan(movedSec as unknown as DocsSectionCutNode, {} as never) as unknown as {
      children: Array<{ points: Array<[number, number]> }>
    }
    const model = extractBuildingModel(makeBoxScene({ docsec_rot: movedSec as unknown as SceneNodeLike }))
    const extCut = model.sectionCuts.find((c) => c.id === 'docsec_rot')!
    expect(fp.children[0]!.points[0]![0]).toBeCloseTo(extCut.start[0], 4)
    expect(fp.children[0]!.points[0]![1]).toBeCloseTo(extCut.start[1], 4)

    // 2. docs:elevation-marker geometryKey tracks directionRad and 3D/2D align
    const em1 = DocsElevationMarkerNode.parse({ id: 'docelev_1', type: 'docs:elevation-marker', directionRad: 0.25 })
    const em2 = DocsElevationMarkerNode.parse({ id: 'docelev_1', type: 'docs:elevation-marker', directionRad: 1.5 })
    expect(docsElevationMarkerRenderDefinition.geometryKey!(em1)).not.toBe(
      docsElevationMarkerRenderDefinition.geometryKey!(em2),
    )
    const g3d = buildDocsElevationMarkerGeometry(em2, {} as never)
    expect(g3d.children.length).toBe(2)
    const fp2 = buildDocsElevationMarkerFloorplan(em2, {} as never) as unknown as { children: unknown[] }
    expect(fp2.children.length).toBe(2)

    // 3. docs_add_revision omits disclaimerText and avoids revision number collisions
    const revOut = docsAgentOperations.docs_add_revision(
      makeBoxScene() as unknown as SceneNodes,
      { description: '  Issued for Plan Check  ' },
      EMPTY_CTX,
    )
    const createdSet = revOut.changes.create![0]!.node as unknown as Record<string, unknown>
    expect('disclaimerText' in createdSet).toBe(false)
    expect(revOut.result.revision.rev).toBe('1')
    expect(revOut.result.revision.description).toBe('Issued for Plan Check')

    const existingSetScene = makeBoxScene({
      docset_1: {
        id: 'docset_1',
        type: 'docs:sheet-set',
        parentId: 'lvl1',
        revisions: [
          { rev: 'A', date: '2026-01-01', description: 'Concept', by: 'K' },
          { rev: '3', date: '2026-02-01', description: 'DD', by: 'K' },
        ],
      },
    })
    const rev2 = docsAgentOperations.docs_add_revision(
      existingSetScene as unknown as SceneNodes,
      { description: 'Permit Set' },
      EMPTY_CTX,
    )
    expect(rev2.result.revision.rev).toBe('4')

    // 4. Tool schema rejects whitespace-only required strings
    const calloutTool = docsAgentTools.tools.find((t) => t.name === 'docs_place_callout_note')!
    const textField = (calloutTool.input as Record<string, { safeParse: (v: unknown) => { success: boolean } }>).text!
    expect(textField.safeParse('   ').success).toBe(false)
    expect(textField.safeParse('Verify header').success).toBe(true)

    // 5. Filename sanitization removes traversal & illegal chars
    expect(sanitizeFilenameSlug('../2026/01:A*?<>"|', 'project')).toBe('2026-01-a')
    const exp = docsAgentOperations.docs_export_sheet(
      makeBoxScene({
        docset_1: { id: 'docset_1', type: 'docs:sheet-set', parentId: 'lvl1', projectNumber: '../PRJ:99/A' },
      }) as unknown as SceneNodes,
      { format: 'schedules-csv' },
      EMPTY_CTX,
    )
    expect(exp.result.filename).toBe('prj-99-a-schedules.csv')

    // 6. docs_init_sheet_set aligns 0.43 depth & clamps planeHeightM <= 20
    const tallScene = makeBoxScene({
      wN: { id: 'wN', type: 'wall', parentId: 'lvl1', start: [-5, -4], end: [5, -4], thickness: 0.2, height: 30 },
    })
    const initOut = docsAgentOperations.docs_init_sheet_set(tallScene as unknown as SceneNodes, {}, EMPTY_CTX)
    const createdSec = initOut.changes.create!.find(
      (c) => (c.node as unknown as { type: string }).type === 'docs:section-cut',
    )!.node as unknown as {
      start: [number, number]
      planeHeightM: number
    }
    expect(createdSec.planeHeightM).toBeLessThanOrEqual(20)
    expect(createdSec.start[1]).toBeCloseTo(-4 + 8 * 0.43, 2)
  })

  test('OPT-02 & OPT-04: Merges explicit zone with unzoned room polygons & co-reports IRC R308.4.3 tempered glazing', () => {
    const scene: Record<string, SceneNodeLike> = {
      lvl1: { id: 'lvl1', type: 'level', name: 'Main Floor', level: 0, baseElevation: 0, height: 2.8 },
      // Split N/S walls at x=0 so planar graph forms two closed rooms: west [-5..0] and east [0..5]
      wNW: { id: 'wNW', type: 'wall', parentId: 'lvl1', start: [-5, -4], end: [0, -4], thickness: 0.2, height: 2.8, frontSide: 'exterior' },
      wNE: { id: 'wNE', type: 'wall', parentId: 'lvl1', start: [0, -4], end: [5, -4], thickness: 0.2, height: 2.8, frontSide: 'exterior' },
      wSW: { id: 'wSW', type: 'wall', parentId: 'lvl1', start: [-5, 4], end: [0, 4], thickness: 0.2, height: 2.8, frontSide: 'exterior' },
      wSE: { id: 'wSE', type: 'wall', parentId: 'lvl1', start: [0, 4], end: [5, 4], thickness: 0.2, height: 2.8, frontSide: 'exterior' },
      wW: { id: 'wW', type: 'wall', parentId: 'lvl1', start: [-5, -4], end: [-5, 4], thickness: 0.2, height: 2.8, frontSide: 'exterior' },
      wE: { id: 'wE', type: 'wall', parentId: 'lvl1', start: [5, -4], end: [5, 4], thickness: 0.2, height: 2.8, frontSide: 'exterior' },
      wDiv: { id: 'wDiv', type: 'wall', parentId: 'lvl1', start: [0, -4], end: [0, 4], thickness: 0.14, height: 2.8 },
      dFront: { id: 'dFront', type: 'door', parentId: 'wSW', wallId: 'wSW', position: [2.5, 1.05, 0], width: 0.9144, height: 2.1, doorType: 'single-swing' },
      // Explicit zone on west half + Pascal `room` node on east half (not a `zone` node)
      zWest: { id: 'zWest', type: 'zone', parentId: 'lvl1', name: 'Bedroom 1', polygon: [[-5, -4], [0, -4], [0, 4], [-5, 4]] },
      rEast: { id: 'rEast', type: 'room', parentId: 'lvl1', name: 'Study', polygon: [[0, -4], [5, -4], [5, 4], [0, 4]] },
      // Large low-sill bedroom casement window: sill 0.25m (< 18"), area 1.5*1.5=2.25m2 (> 9 SF), head 1.75m (> 36")
      wBigLow: { id: 'wBigLow', type: 'window', parentId: 'wW', wallId: 'wW', position: [4, 1.0, 0], width: 1.5, height: 1.5, windowType: 'casement' },
    }
    const compiled = compileDocumentSet(scene)
    // Both the explicit Bedroom 1 zone and the unzoned Study room must be merged
    expect(compiled.model.levels[0]!.rooms.length).toBe(2)
    // Window must report BOTH IRC R310.1 egress and IRC R308.4.3 tempered glazing
    const wRow = compiled.schedules.windows[0]!
    expect(wRow.notes).toContain('IRC R310.1')
    expect(wRow.notes).toContain('IRC R308.4.3')
  })

  test('Multi-building stacking (Main 2-Story + Detached ADU) & Master W.I.C. non-sleeping room guard', () => {
    expect(isSleepingRoomName('Master Bedroom')).toBe(true)
    expect(isSleepingRoomName('Primary Suite')).toBe(true)
    expect(isSleepingRoomName('Bedroom 2')).toBe(true)
    expect(isSleepingRoomName('Master W.I.C.')).toBe(false)
    expect(isSleepingRoomName('Master Bathroom')).toBe(false)
    expect(isSleepingRoomName('Master Balcony')).toBe(false)

    const multiBldgScene: Record<string, SceneNodeLike> = {
      bMain: { id: 'bMain', type: 'building', name: 'Main Residence' },
      bAdu: { id: 'bAdu', type: 'building', name: 'Detached ADU' },
      l1: { id: 'l1', type: 'level', parentId: 'bMain', name: '1st Floor', level: 0, baseElevation: 0, height: 3.353 },
      w1N: { id: 'w1N', type: 'wall', parentId: 'l1', start: [0, 0], end: [9, 0], thickness: 0.2, height: 2.997 },
      w1S: { id: 'w1S', type: 'wall', parentId: 'l1', start: [0, 10], end: [9, 10], thickness: 0.2, height: 2.997 },
      w1W: { id: 'w1W', type: 'wall', parentId: 'l1', start: [0, 0], end: [0, 10], thickness: 0.2, height: 2.997 },
      w1E: { id: 'w1E', type: 'wall', parentId: 'l1', start: [9, 0], end: [9, 10], thickness: 0.2, height: 2.997 },
      l2: { id: 'l2', type: 'level', parentId: 'bMain', name: '2nd Floor', level: 1, baseElevation: 0, height: 2.794 },
      w2N: { id: 'w2N', type: 'wall', parentId: 'l2', start: [0, 0], end: [9, 0], thickness: 0.2, height: 2.794 },
      w2S: { id: 'w2S', type: 'wall', parentId: 'l2', start: [0, 10], end: [9, 10], thickness: 0.2, height: 2.794 },
      w2W: { id: 'w2W', type: 'wall', parentId: 'l2', start: [0, 0], end: [0, 10], thickness: 0.2, height: 2.794 },
      w2E: { id: 'w2E', type: 'wall', parentId: 'l2', start: [9, 0], end: [9, 10], thickness: 0.2, height: 2.794 },
      zWic: { id: 'zWic', type: 'zone', parentId: 'l2', name: 'Master W.I.C.', polygon: [[0, 0], [3, 0], [3, 3], [0, 3]] },
      lAdu: { id: 'lAdu', type: 'level', parentId: 'bAdu', name: 'ADU Ground Floor', level: 0, baseElevation: 0, height: 2.438 },
      waN: { id: 'waN', type: 'wall', parentId: 'lAdu', start: [0, -8], end: [6, -8], thickness: 0.2, height: 2.438 },
      waS: { id: 'waS', type: 'wall', parentId: 'lAdu', start: [0, -2], end: [6, -2], thickness: 0.2, height: 2.438 },
      waW: { id: 'waW', type: 'wall', parentId: 'lAdu', start: [0, -8], end: [0, -2], thickness: 0.2, height: 2.438 },
      waE: { id: 'waE', type: 'wall', parentId: 'lAdu', start: [6, -8], end: [6, -2], thickness: 0.2, height: 2.438 },
    }
    const compiled = compileDocumentSet(multiBldgScene)
    const byId = new Map(compiled.model.levels.map((l) => [l.id, l]))
    // ADU stays at grade 0'-0", NOT stacked on top of Main 1F
    expect(byId.get('lAdu')!.baseElevationM).toBeCloseTo(0, 3)
    // Main 2F stacks strictly on Main 1F's floor-to-floor height (3.353m = 11'-0"), NOT on ADU
    expect(byId.get('l2')!.baseElevationM).toBeCloseTo(3.353, 3)
    // Master W.I.C. must NOT trigger a false IRC R310.1 sleeping-room egress error
    expect(compiled.audit.findings.some((f) => f.code === 'DOC-EGRESS-R310')).toBe(false)
  })
})
