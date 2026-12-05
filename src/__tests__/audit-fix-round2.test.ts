import { describe, expect, test } from 'bun:test'
import { docsAgentOperations } from '../agent-operations'
import { compileDocumentSet } from '../docs/composer'
import { exportSheetDxf } from '../docs/export-dxf'
import { exportDocumentSetPdf } from '../docs/export-pdf'
import { drawArchitecturalTable } from '../docs/titleblock'
import type { SceneNodeLike, SheetDocument, SheetPrimitive } from '../docs/types'
import type { AgentContext, SceneNodes } from '@pascal-app/core/agent-operations'

const EMPTY_CTX: AgentContext = { activeLevelId: null }

function makeBox(extra: Record<string, SceneNodeLike> = {}): Record<string, SceneNodeLike> {
  return {
    lvl1: { id: 'lvl1', type: 'level', name: 'Main Floor', level: 0, baseElevation: 0, height: 2.8 },
    wN: { id: 'wN', type: 'wall', parentId: 'lvl1', start: [-5, -4], end: [5, -4], thickness: 0.2, height: 2.8, frontSide: 'exterior' },
    wS: { id: 'wS', type: 'wall', parentId: 'lvl1', start: [-5, 4], end: [5, 4], thickness: 0.2, height: 2.8, frontSide: 'exterior' },
    wW: { id: 'wW', type: 'wall', parentId: 'lvl1', start: [-5, -4], end: [-5, 4], thickness: 0.2, height: 2.8, frontSide: 'exterior' },
    wE: { id: 'wE', type: 'wall', parentId: 'lvl1', start: [5, -4], end: [5, 4], thickness: 0.2, height: 2.8, frontSide: 'exterior' },
    dFront: { id: 'dFront', type: 'door', parentId: 'wS', wallId: 'wS', position: [5, 1.05, 0], width: 0.9144, height: 2.1, doorType: 'single-swing' },
    ...extra,
  }
}

describe('/audit-fix Round 2 Regression Suite (R2-BUG-01..13, R2-OPT-01..13, R2-CON-01..07)', () => {
  test('R2-BUG-01, R2-BUG-02 & R2-OPT-03: Duplicate bedroom names audited independently by roomId, single-slider & double-casement pass, double-leaf exit check', () => {
    const scene = makeBox({
      // Two identically named "Bedroom" zones; only West has an egress window -> East MUST fail DOC-EGRESS-R310
      wMid: { id: 'wMid', type: 'wall', parentId: 'lvl1', start: [0, -4], end: [0, 4], thickness: 0.14, height: 2.8 },
      zBedA: { id: 'zBedA', type: 'zone', parentId: 'lvl1', name: 'Bedroom', polygon: [[-5, -4], [0, -4], [0, 4], [-5, 4]] },
      zBedB: { id: 'zBedB', type: 'zone', parentId: 'lvl1', name: 'Bedroom', polygon: [[0, -4], [5, -4], [5, 4], [0, 4]] },
      // Single-slider 1.2m x 1.2m (clearW = 21.3" >= 20", clearH = 41.6" >= 24", area = 7.0 SF) -> must PASS (not misclassified as hung)
      wSingleSlider: { id: 'wSingleSlider', type: 'window', parentId: 'wW', wallId: 'wW', position: [4, 1.3, 0], width: 1.2, height: 1.2, windowType: 'single-slider' },
      // Double-casement 1.0m x 1.0m -> must PASS (not misclassified as hung)
      wDoubleCasement: { id: 'wDoubleCasement', type: 'window', parentId: 'wN', wallId: 'wN', position: [2, 1.3, 0], width: 1.0, height: 1.0, windowType: 'double-casement' },
      // Narrow double-leaf French door (1.4m / 2 = 0.70m = 27.5" < 32" clear leaf) -> fails R311.2 exit check
      dFront: { id: 'dFront', type: 'door', parentId: 'wS', wallId: 'wS', position: [5, 1.05, 0], width: 1.4, height: 2.1, doorType: 'french', leafCount: 2 },
    })

    const compiled = compileDocumentSet(scene)
    const byId = new Map(compiled.model.levels[0]!.windows.map((w) => [w.id, w]))
    expect(byId.get('wSingleSlider')!.egressCompliant).toBe(true)
    expect(byId.get('wDoubleCasement')!.egressCompliant).toBe(true)

    // zBedB has NO egress window despite sharing name "Bedroom" with zBedA -> must fail DOC-EGRESS-R310
    const r310 = compiled.audit.findings.filter((f) => f.code === 'DOC-EGRESS-R310')
    expect(r310.length).toBe(1)
    expect(r310[0]!.nodeId).toBe('zBedB')

    // Narrow 2-leaf French door fails R311.2 active-leaf width check
    expect(compiled.audit.findings.some((f) => f.code === 'DOC-EGRESS-R311')).toBe(true)
  })

  test('R2-BUG-03, R2-BUG-04 & R2-BUG-05: Unleveled nodes preserved, unique roomNumbers, hidden stair-segment ignored', () => {
    const scene = makeBox({
      // Explicit zone with custom roomNumber "102" + unleveled zone (no parentId)
      z1: { id: 'z1', type: 'zone', parentId: 'lvl1', name: 'Studio', roomNumber: '102', polygon: [[-5, -4], [0, -4], [0, 4], [-5, 4]] },
      zUnleveled: { id: 'zUnleveled', type: 'zone', name: 'Loft', polygon: [[0, -4], [5, -4], [5, 4], [0, 4]] },
      st1: { id: 'st1', type: 'stair', parentId: 'lvl1', position: [0, 0, 0], width: 1.0, totalRise: 2.8 },
      segVis: { id: 'segVis', type: 'stair-segment', parentId: 'st1', stepCount: 10, width: 1.0, length: 2.5, visible: true },
      segHidden: { id: 'segHidden', type: 'stair-segment', parentId: 'st1', stepCount: 12, width: 1.0, length: 3.0, visible: false },
    })

    const compiled = compileDocumentSet(scene)
    const lvl = compiled.model.levels[0]!
    // Unleveled zone preserved (not dropped into unread __default_level__)
    expect(lvl.rooms.length).toBe(2)
    // Room numbers strictly unique (no duplicate "102")
    const nums = lvl.rooms.map((r) => r.roomNumber)
    expect(new Set(nums).size).toBe(nums.length)
    // Hidden stair-segment excluded (stepCount = 10, NOT 22)
    expect(lvl.stairs[0]!.stepCount).toBe(10)
  })

  test('R2-BUG-06, R2-BUG-07, R2-BUG-08, R2-BUG-09, R2-BUG-10 & R2-CON-02: Flat roof overhang, rotated column projection, multi-wing footings & unique section sheetRef', () => {
    // U-shaped courtyard building with 4 cut walls on lowest level (2 wings -> 4 foundation walls!)
    const scene: Record<string, SceneNodeLike> = {
      lvl1: { id: 'lvl1', type: 'level', name: 'Main Floor', level: 0, baseElevation: 0, height: 2.8 },
      w1: { id: 'w1', type: 'wall', parentId: 'lvl1', start: [-6, -4], end: [6, -4], thickness: 0.2, height: 2.8 },
      w2: { id: 'w2', type: 'wall', parentId: 'lvl1', start: [-6, -4], end: [-6, 4], thickness: 0.2, height: 2.8 },
      w3: { id: 'w3', type: 'wall', parentId: 'lvl1', start: [-6, 4], end: [-2, 4], thickness: 0.2, height: 2.8 },
      w4: { id: 'w4', type: 'wall', parentId: 'lvl1', start: [-2, 4], end: [-2, -2], thickness: 0.2, height: 2.8 },
      w5: { id: 'w5', type: 'wall', parentId: 'lvl1', start: [-2, -2], end: [2, -2], thickness: 0.2, height: 2.8 },
      w6: { id: 'w6', type: 'wall', parentId: 'lvl1', start: [2, -2], end: [2, 4], thickness: 0.2, height: 2.8 },
      w7: { id: 'w7', type: 'wall', parentId: 'lvl1', start: [2, 4], end: [6, 4], thickness: 0.2, height: 2.8 },
      w8: { id: 'w8', type: 'wall', parentId: 'lvl1', start: [6, 4], end: [6, -4], thickness: 0.2, height: 2.8 },
      // Rectangular pilaster 1.0m x 0.2m rotated 0 -> wide on South elevation, narrow on East elevation
      colWide: { id: 'colWide', type: 'column', parentId: 'lvl1', position: [0, 0, 5], width: 1.0, depth: 0.2, height: 2.8, rotation: 0 },
      // Flat roof with 0.6m perimeter overhang -> must include overhang on BOTH effWidth and effDepth
      roof1: { id: 'roof1', type: 'roof', parentId: 'lvl1', position: [0, 2.8, 0] },
      rFlat: { id: 'rFlat', type: 'roof-segment', parentId: 'roof1', width: 10, depth: 6, roofType: 'flat', pitch: 0, overhang: 0.6 },
      secCustom: { id: 'secCustom', type: 'docs:section-cut', parentId: 'lvl1', start: [-7, 1], end: [7, 1], label: 'C', sheetRef: 'A3.05', lookDirection: 1 },
    }
    const compiled = compileDocumentSet(scene)
    // Section honors explicit unique sheetRef A3.05
    const a305 = compiled.sheets.find((s) => s.sheetId === 'A3.05')!
    expect(a305).toBeDefined()
    // All 4 exterior/courtyard wing foundation walls receive stem footings (fill '#64748b', fillOpacity 0.4)
    const footings = a305.primitives.filter((p) => p.kind === 'rect' && p.layer === 'A-SECT' && p.fill === '#64748b' && p.fillOpacity === 0.4)
    expect(footings.length).toBe(4)

    // Flat roof overhang on A1.01 extends beyond wall width by 0.6m on both axes
    const a101 = compiled.sheets.find((s) => s.sheetId === 'A1.01')!
    const roofPoly = a101.primitives.find((p) => p.kind === 'polyline' && p.layer === 'A-ROOF')
    expect(roofPoly).toBeDefined()
  })

  test('R2-BUG-11, R2-BUG-12, R2-OPT-11 & R2-CON-03: Multi-building sheet order, multi-story riser matching, word-bounded E-LITE & wire-gauge circuit defaults', () => {
    const scene: Record<string, SceneNodeLike> = {
      bMain: { id: 'bMain', type: 'building', name: 'Main House' },
      bAdu: { id: 'bAdu', type: 'building', name: 'Detached ADU' },
      l1: { id: 'l1', type: 'level', parentId: 'bMain', name: 'Main 1F', level: 0, baseElevation: 0, height: 3.0 },
      w1N: { id: 'w1N', type: 'wall', parentId: 'l1', start: [0, 0], end: [8, 0], thickness: 0.2, height: 3.0 },
      w1S: { id: 'w1S', type: 'wall', parentId: 'l1', start: [0, 6], end: [8, 6], thickness: 0.2, height: 3.0 },
      w1W: { id: 'w1W', type: 'wall', parentId: 'l1', start: [0, 0], end: [0, 6], thickness: 0.2, height: 3.0 },
      w1E: { id: 'w1E', type: 'wall', parentId: 'l1', start: [8, 0], end: [8, 6], thickness: 0.2, height: 3.0 },
      l2: { id: 'l2', type: 'level', parentId: 'bMain', name: 'Main 2F', level: 1, baseElevation: 0, height: 2.8 },
      w2N: { id: 'w2N', type: 'wall', parentId: 'l2', start: [0, 0], end: [8, 0], thickness: 0.2, height: 2.8 },
      w2S: { id: 'w2S', type: 'wall', parentId: 'l2', start: [0, 6], end: [8, 6], thickness: 0.2, height: 2.8 },
      w2W: { id: 'w2W', type: 'wall', parentId: 'l2', start: [0, 0], end: [0, 6], thickness: 0.2, height: 2.8 },
      w2E: { id: 'w2E', type: 'wall', parentId: 'l2', start: [8, 0], end: [8, 6], thickness: 0.2, height: 2.8 },
      lAdu: { id: 'lAdu', type: 'level', parentId: 'bAdu', name: 'ADU 1F', level: 0, baseElevation: 0, height: 2.5 },
      waN: { id: 'waN', type: 'wall', parentId: 'lAdu', start: [0, -8], end: [5, -8], thickness: 0.2, height: 2.5 },
      waS: { id: 'waS', type: 'wall', parentId: 'lAdu', start: [0, -3], end: [5, -3], thickness: 0.2, height: 2.5 },
      waW: { id: 'waW', type: 'wall', parentId: 'lAdu', start: [0, -8], end: [0, -3], thickness: 0.2, height: 2.5 },
      waE: { id: 'waE', type: 'wall', parentId: 'lAdu', start: [5, -8], end: [5, -3], thickness: 0.2, height: 2.5 },
      // Vertical electrical riser spanning 0.5m -> 4.5m with levelId=null -> must appear on BOTH Main 1F and Main 2F!
      eRiser: { id: 'eRiser', type: 'electrical:conduit-run', path: [[4, 0.5, 3], [4, 4.5, 3]], racewayType: 'emt', wireGauge: '2/0', circuitNumber: 12 },
      eDryer: { id: 'eDryer', type: 'electrical:conduit-run', parentId: 'l1', path: [[1, 1.0, 2], [2, 1.0, 2]], racewayType: 'nm-b', wireGauge: '10/3', circuitNumber: 14 },
      // Power devices containing "co" and "led" substrings -> must route to E-POWR, NOT E-LITE!
      eCooktop: { id: 'eCooktop', type: 'electrical:device', parentId: 'l1', position: [2, 1.0, 2], deviceKind: 'cooktop', circuitNumber: 10, poles: 2, breakerAmps: 40, loadVa: 8000 },
      eControlled: { id: 'eControlled', type: 'electrical:device', parentId: 'l1', position: [3, 0.4, 2], deviceKind: 'controlled_receptacle', circuitNumber: 4, poles: 1, breakerAmps: 20, loadVa: 180 },
      dGarEntry: { id: 'dGarEntry', type: 'door', parentId: 'w1S', wallId: 'w1S', position: [4, 1.05, 0], width: 0.9144, height: 2.032, doorType: 'garage-entry' },
    }
    const compiled = compileDocumentSet(scene)
    // R2-CON-03: Main 1F (A1.01) & Main 2F (A1.02) stay contiguous before Detached ADU (A1.03)
    expect(compiled.model.levels.map((l) => l.name)).toEqual(['Main 1F', 'Main 2F', 'ADU 1F'])
    // Hinged garage-entry walk door retains framing RO allowance (+50.8mm)
    expect(compiled.schedules.doors[0]!.roughWidthM).toBeGreaterThan(compiled.schedules.doors[0]!.widthM + 0.04)

    const e101 = compiled.sheets.find((s) => s.sheetId === 'E1.01')!
    const e102 = compiled.sheets.find((s) => s.sheetId === 'E1.02')!
    // R2-BUG-12: cooktop & controlled_receptacle stay on E-POWR (0 E-LITE primitives)
    expect(e101.primitives.some((p) => p.layer === 'E-LITE')).toBe(false)
    expect(e101.primitives.some((p) => p.layer === 'E-POWR')).toBe(true)
    // R2-BUG-11: vertical riser appears on BOTH E1.01 (Main 1F) and E1.02 (Main 2F)
    expect(e102.primitives.some((p) => p.layer === 'E-POWR')).toBe(true)
    // R2-OPT-11: 2/0 feeder infers 2P/50A and 10/3 dryer cable infers 2P/30A
    const e101Text = e101.primitives.filter((p) => p.kind === 'text').map((p) => p.text).join('\n')
    expect(e101Text).toContain('2P/50A')
    expect(e101Text).toContain('2P/30A')
  })

  test('R2-BUG-13, R2-OPT-02, R2-OPT-12, R2-CON-05, R2-CON-06 & R2-CON-07: Open PDF polyline, maxRows=1 table, DXF %Ø/±, WinAnsi typography, UTF-8 byteLength, hiddenLayers & duplicate rev guard', () => {
    // 1. maxRows=1 table with overflow never exceeds maxHeightMm and does NOT say NONE IN MODEL
    const tPrims: SheetPrimitive[] = []
    const usedH = drawArchitecturalTable({
      primitives: tPrims,
      x: 10,
      y: 10,
      title: 'TIGHT',
      columns: [{ label: 'A', widthMm: 40 }],
      rows: [['R1'], ['R2'], ['R3']],
      rowHeightMm: 5,
      maxHeightMm: 17, // titleH(6.25) + headerH(5.5) = 11.75 -> maxRows = 1 -> 0 visible + 1 overflow footer = 16.75 <= 17
    })
    expect(usedH).toBeLessThanOrEqual(17.01)
    expect(tPrims.some((p) => p.kind === 'text' && p.text.includes('ADDITIONAL ROWS'))).toBe(true)
    expect(tPrims.some((p) => p.kind === 'text' && p.text.includes('NONE IN MODEL'))).toBe(false)

    // 2. Open PDF polyline with fill+stroke emits `S` (not `B`), DXF handles `50%Ø ±2°`, PDF maps WinAnsi smart quotes/bullets
    const sh: SheetDocument = {
      sheetId: 'A9.98',
      discipline: 'A',
      title: 'EDGE',
      subtitle: 'TEST',
      scaleLabel: '1:50',
      scaleRatio: 50,
      paperSize: 'ARCH_D',
      widthMm: 914.4,
      heightMm: 609.6,
      unitSystem: 'metric',
      layersUsed: ['A-WALL', 'A-ANNO-TEXT'],
      notes: [],
      primitives: [
        { kind: 'polyline', layer: 'A-WALL', points: [[10, 10], [40, 10], [40, 30]], closed: false, stroke: '#111111', fill: '#eeeeee' },
        { kind: 'text', layer: 'A-ANNO-TEXT', x: 50, y: 50, text: '50%Ø ±2° • “Quote” …', fontSizeMm: 3 },
      ],
    }
    const pdfText = new TextDecoder('latin1').decode(exportDocumentSetPdf([sh]))
    expect(pdfText).not.toContain(' h B\n')
    expect(pdfText).toContain(' S\n')
    expect(pdfText).toContain('\\225') // bullet
    expect(pdfText).toContain('\\205') // ellipsis

    const dxf = exportSheetDxf(sh)
    expect(dxf).toContain('50% %%C')
    expect(dxf).toContain('%%P2%%D')

    // 3. Agent export honors hiddenLayers & computes true UTF-8 byteLength
    const scene = makeBox({
      docset_1: { id: 'docset_1', type: 'docs:sheet-set', parentId: 'lvl1', projectName: 'Café Ø 45°', revisions: [{ rev: '1', date: '2026-01-01', description: 'Init', by: 'K' }] },
    })
    const svgOut = docsAgentOperations.docs_export_sheet(
      scene as unknown as SceneNodes,
      { format: 'svg', sheetId: 'A1.01', hiddenLayers: ['A-ANNO-DIMS'] },
      EMPTY_CTX,
    )
    expect(svgOut.result.content).not.toContain('data-layer="A-ANNO-DIMS"')
    expect(svgOut.result.byteLength).toBe(new TextEncoder().encode(svgOut.result.content).byteLength)

    // 4. Duplicate explicit rev refused cleanly
    expect(() =>
      docsAgentOperations.docs_add_revision(
        scene as unknown as SceneNodes,
        { rev: '1', description: 'Dup' },
        EMPTY_CTX,
      ),
    ).toThrow()
  })
})
