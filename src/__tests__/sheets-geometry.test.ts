import { describe, expect, test } from 'bun:test'
import { compileDocumentSet } from '../docs/composer'
import { PRELIMINARY_DISCLAIMER_TEXT, type SceneNodeLike, type SheetDocument } from '../docs/types'

function buildTwoStoryHouseScene(roofType = 'gable'): Record<string, SceneNodeLike> {
  return {
    site1: { id: 'site1', type: 'site', name: 'Oak Ridge Residence' },
    bldg1: { id: 'bldg1', type: 'building', name: 'Oak Ridge Residence', parentId: 'site1' },
    lvl1: { id: 'lvl1', type: 'level', name: 'First Floor', parentId: 'bldg1', level: 0, baseElevation: 0, height: 2.9 },
    lvl2: { id: 'lvl2', type: 'level', name: 'Second Floor', parentId: 'bldg1', level: 1, baseElevation: 2.9, height: 2.6 },

    // Level 1 walls
    w1n: { id: 'w1n', type: 'wall', parentId: 'lvl1', start: [-6, -4], end: [6, -4], thickness: 0.2, height: 2.9, frontSide: 'exterior', backSide: 'interior' },
    w1s: { id: 'w1s', type: 'wall', parentId: 'lvl1', start: [-6, 4], end: [6, 4], thickness: 0.2, height: 2.9, frontSide: 'exterior', backSide: 'interior' },
    w1w: { id: 'w1w', type: 'wall', parentId: 'lvl1', start: [-6, -4], end: [-6, 4], thickness: 0.2, height: 2.9, frontSide: 'exterior', backSide: 'interior' },
    w1e: { id: 'w1e', type: 'wall', parentId: 'lvl1', start: [6, -4], end: [6, 4], thickness: 0.2, height: 2.9, frontSide: 'exterior', backSide: 'interior' },
    w1mid: { id: 'w1mid', type: 'wall', parentId: 'lvl1', start: [0, -4], end: [0, 4], thickness: 0.14, height: 2.9, frontSide: 'interior', backSide: 'interior' },

    // Level 1 openings & stair
    door1: { id: 'door1', type: 'door', parentId: 'w1s', wallId: 'w1s', position: [3, 1.05, 0], width: 0.9144, height: 2.1, doorType: 'single-swing', side: 'front' },
    door2: { id: 'door2', type: 'door', parentId: 'w1mid', wallId: 'w1mid', position: [4, 1.02, 0], width: 0.8128, height: 2.032, doorType: 'single-swing', side: 'front' },
    win1: { id: 'win1', type: 'window', parentId: 'w1n', wallId: 'w1n', position: [3, 1.5, 0], width: 1.8, height: 1.4, windowType: 'casement', columnRatios: [0.5, 0.5], rowRatios: [1] },
    win2: { id: 'win2', type: 'window', parentId: 'w1s', wallId: 'w1s', position: [9, 1.5, 0], width: 1.5, height: 1.4, windowType: 'double-hung' },
    stair1: { id: 'stair1', type: 'stair', parentId: 'lvl1', name: 'Main Stair', position: [-1.5, 0, -2.2], rotation: 0, width: 1.05, length: 3.4, totalRise: 2.9, stepCount: 15 },
    z1a: { id: 'z1a', type: 'zone', parentId: 'lvl1', name: 'Great Room', polygon: [[-6, -4], [0, -4], [0, 4], [-6, 4]], ceilingHeight: 2.9 },
    z1b: { id: 'z1b', type: 'zone', parentId: 'lvl1', name: 'Kitchen & Dining', polygon: [[0, -4], [6, -4], [6, 4], [0, 4]], ceilingHeight: 2.9 },

    // Level 2 walls & openings
    w2n: { id: 'w2n', type: 'wall', parentId: 'lvl2', start: [-6, -4], end: [6, -4], thickness: 0.2, height: 2.6, frontSide: 'exterior', backSide: 'interior' },
    w2s: { id: 'w2s', type: 'wall', parentId: 'lvl2', start: [-6, 4], end: [6, 4], thickness: 0.2, height: 2.6, frontSide: 'exterior', backSide: 'interior' },
    w2w: { id: 'w2w', type: 'wall', parentId: 'lvl2', start: [-6, -4], end: [-6, 4], thickness: 0.2, height: 2.6, frontSide: 'exterior', backSide: 'interior' },
    w2e: { id: 'w2e', type: 'wall', parentId: 'lvl2', start: [6, -4], end: [6, 4], thickness: 0.2, height: 2.6, frontSide: 'exterior', backSide: 'interior' },
    win3: { id: 'win3', type: 'window', parentId: 'w2s', wallId: 'w2s', position: [3, 1.4, 0], width: 1.2, height: 1.35, windowType: 'casement' },
    z2a: { id: 'z2a', type: 'zone', parentId: 'lvl2', name: 'Primary Bedroom', polygon: [[-6, -4], [6, -4], [6, 4], [-6, 4]], ceilingHeight: 2.6 },

    // Roof on Level 2
    roof1: { id: 'roof1', type: 'roof', parentId: 'lvl2', position: [0, 0, 0], rotation: 0 },
    rseg1: {
      id: 'rseg1',
      type: 'roof-segment',
      parentId: 'roof1',
      position: [0, 0, 0],
      rotation: 0,
      roofType,
      width: 12,
      depth: 8,
      pitch: 26.57,
      overhang: 0.45,
      wallHeight: 0.1,
    },

    // Explicit docs nodes
    docset1: {
      id: 'docset1',
      type: 'docs:sheet-set',
      parentId: 'lvl1',
      projectName: 'Oak Ridge Residence',
      projectNumber: 'OR-2026',
      projectAddress: '412 Oak Ridge Ln, Bend, OR',
      unitSystem: 'imperial',
      paperSize: 'ARCH_D',
      scalePreset: 'auto',
    },
    docsec1: {
      id: 'docsec1',
      type: 'docs:section-cut',
      parentId: 'lvl1',
      start: [-7.5, 0],
      end: [7.5, 0],
      label: 'A',
      sheetRef: 'A3.01',
    },
    docnote1: {
      id: 'docnote1',
      type: 'docs:callout-note',
      parentId: 'lvl1',
      position: [1.5, 0, 1.0],
      targetPosition: [3.2, -0.5],
      code: 'KN-01',
      text: 'VERIFY ISLAND PLUMBING STUB',
      discipline: 'A',
    },
  }
}

function assertSheetFinite(sheet: SheetDocument): void {
  expect(Number.isFinite(sheet.widthMm) && sheet.widthMm > 100).toBe(true)
  expect(Number.isFinite(sheet.heightMm) && sheet.heightMm > 100).toBe(true)
  expect(sheet.primitives.length).toBeGreaterThan(20)
  for (const p of sheet.primitives) {
    if (p.kind === 'line') {
      expect(Number.isFinite(p.x1) && Number.isFinite(p.y1) && Number.isFinite(p.x2) && Number.isFinite(p.y2)).toBe(true)
    } else if (p.kind === 'rect') {
      expect(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.width) && Number.isFinite(p.height)).toBe(true)
    } else if (p.kind === 'circle') {
      expect(Number.isFinite(p.cx) && Number.isFinite(p.cy) && Number.isFinite(p.r)).toBe(true)
    } else if (p.kind === 'arc') {
      expect(Number.isFinite(p.cx) && Number.isFinite(p.cy) && Number.isFinite(p.r) && Number.isFinite(p.startRad) && Number.isFinite(p.endRad)).toBe(true)
    } else if (p.kind === 'polyline') {
      for (const [x, y] of p.points) {
        expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true)
      }
    } else if (p.kind === 'text') {
      expect(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.fontSizeMm)).toBe(true)
    }
  }
}

describe('Core Architectural Sheet Set Compilation', () => {
  test('compiles complete G0, A1.01, A1.02, A2.01, A2.02, A3.01, A4.01 sheet set with legal disclaimer', () => {
    const compiled = compileDocumentSet(buildTwoStoryHouseScene('gable'))
    const ids = compiled.sheets.map((s) => s.sheetId)
    expect(ids).toEqual(['G0.01', 'A1.01', 'A1.02', 'A2.01', 'A2.02', 'A3.01', 'A4.01'])
    expect(compiled.sheetIndex.length).toBe(7)
    expect(compiled.audit.passed).toBe(true)
    expect(compiled.audit.scorePct).toBeGreaterThanOrEqual(90)

    for (const sheet of compiled.sheets) {
      assertSheetFinite(sheet)
      // Every sheet must carry the non-removable preliminary draft disclaimer
      const hasDisclaimer = sheet.primitives.some(
        (p) => p.kind === 'text' && p.text === PRELIMINARY_DISCLAIMER_TEXT,
      )
      expect(hasDisclaimer).toBe(true)
      // Every sheet carries exact `SHEET (k OF 7)`
      const hasSheetOf = sheet.primitives.some(
        (p) => p.kind === 'text' && /^SHEET \(\d+ OF 7\)$/.test(p.text),
      )
      expect(hasSheetOf).toBe(true)
    }

    // Verify floorplan A1.01 contains door marks, window marks, stair treads, section cut, and KN-01
    const a101 = compiled.sheets.find((s) => s.sheetId === 'A1.01')!
    const texts = a101.primitives.filter((p) => p.kind === 'text').map((p) => p.text)
    expect(texts).toContain('D1')
    expect(texts).toContain('W1')
    expect(texts).toContain('KN-01')
    expect(texts).toContain('GREAT ROOM')
    expect(texts.some((t) => t.startsWith('UP 15R'))).toBe(true)
  })

  test('projects elevations & cross-sections cleanly across all 7 canonical roof types', () => {
    const roofTypes = ['flat', 'shed', 'gable', 'hip', 'dutch', 'mansard', 'conical'] as const
    for (const rt of roofTypes) {
      const compiled = compileDocumentSet(buildTwoStoryHouseScene(rt))
      const a201 = compiled.sheets.find((s) => s.sheetId === 'A2.01')!
      const a301 = compiled.sheets.find((s) => s.sheetId === 'A3.01')!
      assertSheetFinite(a201)
      assertSheetFinite(a301)
      expect(a201.layersUsed).toContain('A-ELEV')
      expect(a301.layersUsed).toContain('A-SECT')
      expect(a301.layersUsed).toContain('A-DETL')
    }
  })

  test('stacks upper levels cumulatively when Pascal sets baseElevation: 0 and ignores giant lawn slabs for bounds', () => {
    const scene = buildTwoStoryHouseScene('gable')
    // Simulate Pascal default where Floor 2 stores baseElevation: 0 + giant 40m lawn slab
    ;(scene.lvl2 as Record<string, unknown>).baseElevation = 0
    scene.lawn = {
      id: 'lawn',
      type: 'slab',
      parentId: 'lvl1',
      name: 'Farmhouse Lawn',
      polygon: [[-20, -20], [20, -20], [20, 20], [-20, 20]],
      elevation: 0,
      thickness: 0.05,
    }
    const compiled = compileDocumentSet(scene)
    // Level 2 must stack above Level 1 (2.9m), not collapse onto 0m
    expect(compiled.model.levels[1]!.baseElevationM).toBeCloseTo(2.9, 3)
    // Overall bounds must remain tightly around the 12m x 8m walls, not the 40m lawn
    expect(compiled.model.overallBounds.maxX - compiled.model.overallBounds.minX).toBeCloseTo(12, 2)
    expect(compiled.model.overallBounds.maxZ - compiled.model.overallBounds.minZ).toBeCloseTo(8, 2)
  })
})
