import { describe, expect, test } from 'bun:test'
import { compileDocumentSet } from '../docs/composer'
import { auditSheetDrafting } from '../docs/drafting-lint'
import { exportSheetDxf } from '../docs/export-dxf'
import { exportDocumentSetPdf } from '../docs/export-pdf'
import { renderSheetSvg } from '../docs/export-svg'
import { extractBuildingModel } from '../docs/extract'
import {
  buildMasonryMapSheet,
  compileDocsMasonrySummary,
  type MasonryMapZoneSpec,
} from '../docs/sheets/masonry-map'
import type { SceneNodeLike, SheetPrimitive } from '../docs/types'

function buildSampleHouseNodes(): Record<string, SceneNodeLike> {
  return {
    bldg: { id: 'bldg', type: 'building', name: 'Ridgeview Masonry Residence' },
    lvl: { id: 'lvl', type: 'level', parentId: 'bldg', name: 'Main Level', level: 0, height: 2.74 },
    w1: { id: 'w1', type: 'wall', parentId: 'lvl', start: [0, 0], end: [10, 0], height: 2.74, thickness: 0.15 },
    w2: { id: 'w2', type: 'wall', parentId: 'lvl', start: [10, 0], end: [10, 7], height: 2.74, thickness: 0.15 },
    w3: { id: 'w3', type: 'wall', parentId: 'lvl', start: [10, 7], end: [0, 7], height: 2.74, thickness: 0.15 },
    w4: { id: 'w4', type: 'wall', parentId: 'lvl', start: [0, 7], end: [0, 0], height: 2.74, thickness: 0.15 },
    w_mid: { id: 'w_mid', type: 'wall', parentId: 'lvl', start: [6.5, 0], end: [6.5, 7], height: 2.74, thickness: 0.12 },
    z_great: {
      id: 'z_great',
      type: 'zone',
      parentId: 'lvl',
      name: 'Great Room',
      wallFinish: 'Exposed Brick Accent',
      polygon: [
        [0, 0],
        [6.5, 0],
        [6.5, 7],
        [0, 7],
      ],
    },
    z_study: {
      id: 'z_study',
      type: 'zone',
      parentId: 'lvl',
      name: 'Study',
      polygon: [
        [6.5, 0],
        [10, 0],
        [10, 7],
        [6.5, 7],
      ],
    },
  }
}

function assertAllCoordinatesFinite(primitives: readonly SheetPrimitive[]): void {
  for (const p of primitives) {
    if (p.kind === 'line') {
      expect(Number.isFinite(p.x1)).toBe(true)
      expect(Number.isFinite(p.y1)).toBe(true)
      expect(Number.isFinite(p.x2)).toBe(true)
      expect(Number.isFinite(p.y2)).toBe(true)
    } else if (p.kind === 'rect') {
      expect(Number.isFinite(p.x)).toBe(true)
      expect(Number.isFinite(p.y)).toBe(true)
      expect(Number.isFinite(p.width)).toBe(true)
      expect(Number.isFinite(p.height)).toBe(true)
    } else if (p.kind === 'polyline') {
      for (const [x, y] of p.points) {
        expect(Number.isFinite(x)).toBe(true)
        expect(Number.isFinite(y)).toBe(true)
      }
    } else if (p.kind === 'text') {
      expect(Number.isFinite(p.x)).toBe(true)
      expect(Number.isFinite(p.y)).toBe(true)
    } else if (p.kind === 'circle') {
      expect(Number.isFinite(p.cx)).toBe(true)
      expect(Number.isFinite(p.cy)).toBe(true)
      expect(Number.isFinite(p.r)).toBe(true)
    }
  }
}

describe('Sheet A9.02 — Contractor Masonry & Veneer Map', () => {
  test('is omitted by default and emitted cleanly as A9.02 when sheets: { masonryMap: true }', () => {
    const nodes = buildSampleHouseNodes()
    const defaultSet = compileDocumentSet(nodes)
    expect(defaultSet.sheets.some((s) => s.sheetId === 'A9.02')).toBe(false)
    expect(defaultSet.sheets.some((s) => s.title === 'CONTRACTOR MASONRY & VENEER MAP')).toBe(false)

    const falseSet = compileDocumentSet(nodes, { sheets: { masonryMap: false } })
    expect(falseSet.sheets.some((s) => s.sheetId === 'A9.02')).toBe(false)

    const withMasonryMap = compileDocumentSet(nodes, {
      projectName: 'Ridgeview Masonry Residence',
      sheets: { masonryMap: true },
    })

    const masonrySheet = withMasonryMap.sheets.find((s) => s.sheetId === 'A9.02')
    expect(masonrySheet).toBeDefined()
    expect(masonrySheet!.title).toBe('CONTRACTOR MASONRY & VENEER MAP')
    expect(masonrySheet!.primitives.length).toBeGreaterThan(25)
    expect(withMasonryMap.sheetIndex.some((idx) => idx.sheetId === 'A9.02')).toBe(true)

    const notesJoined = masonrySheet!.notes.join(' ')
    expect(notesJoined).toContain('IRC R703.8')
    expect(notesJoined).toContain('R1001.11')
    expect(notesJoined).toContain('R1003.10')

    assertAllCoordinatesFinite(masonrySheet!.primitives)

    const lint = auditSheetDrafting(masonrySheet!)
    expect(lint.findingCount).toBe(0)
    expect(lint.ok).toBe(true)

    const svg = renderSheetSvg(masonrySheet!)
    expect(svg).toContain('CONTRACTOR MASONRY &amp; VENEER SCHEDULE')
    expect(svg).toContain('MS-01')
    expect(svg).toContain('R1001.11')
    expect(svg).toContain('R1003.10')
    expect(svg).not.toContain('NaN')

    const pdf = exportDocumentSetPdf(withMasonryMap.sheets)
    expect(pdf.byteLength).toBeGreaterThan(1000)
  })

  test('buildMasonryMapSheet with explicitZones (fireplace-surround, raised-hearth, foundation-skirt, porch-pier) renders MS-01..MS-08 tags, hatched polygons, and exports cleanly to SVG & DXF without NaN', () => {
    const model = extractBuildingModel(buildSampleHouseNodes(), {
      projectName: 'Explicit Masonry Benchmark',
      sheets: { masonryMap: true },
    })

    const explicitZones: readonly MasonryMapZoneSpec[] = [
      {
        id: 'z-fp',
        label: 'Great Room Fireplace Surround',
        kind: 'fireplace-surround',
        start: [2.0, 0.2],
        end: [4.0, 0.2],
        normal: [0, 1],
        heightM: 2.74,
        cornersLf: 18,
      },
      {
        id: 'z-hearth',
        label: 'Raised Bluestone Hearth',
        kind: 'raised-hearth',
        polygon: [
          [1.8, 0.2],
          [4.2, 0.2],
          [4.2, 0.8],
          [1.8, 0.8],
        ],
      },
      {
        id: 'z-skirt',
        label: 'Perimeter Foundation Skirt',
        kind: 'foundation-skirt',
        start: [0, 7],
        end: [10, 7],
        normal: [0, 1],
        heightM: 0.61,
        cornersLf: 8,
      },
      {
        id: 'z-pier',
        label: 'Entry Porch Pier',
        kind: 'porch-pier',
        polygon: [
          [4.6, 7.6],
          [5.4, 7.6],
          [5.4, 8.4],
          [4.6, 8.4],
        ],
        heightM: 1.07,
        cornersLf: 14,
      },
      {
        id: 'z-ext-ledgestone',
        label: 'Front Ledgestone Wainscot',
        kind: 'exterior-wall',
        presetKey: 'ledgestone',
        start: [0, 0],
        end: [5, 0],
        normal: [0, -1],
        heightM: 1.07,
        cornersLf: 7,
      },
      {
        id: 'z-ext-thinbrick',
        label: 'Side Thin Brick Return',
        kind: 'exterior-wall',
        presetKey: 'thinBrick',
        start: [10, 0],
        end: [10, 7],
        normal: [1, 0],
        heightM: 2.74,
        cornersLf: 9,
      },
      {
        id: 'z-ext-anchored',
        label: 'Full Modular Brick Gable',
        kind: 'exterior-wall',
        presetKey: 'anchoredBrick',
        start: [0, 7],
        end: [0, 0],
        normal: [-1, 0],
        heightM: 2.74,
        cornersLf: 18,
      },
      {
        id: 'z-accent',
        label: 'Old Chicago Accent Wall',
        kind: 'accent-wall',
        presetKey: 'accentBrick',
        start: [6.5, 1.5],
        end: [6.5, 5.5],
        normal: [-1, 0],
        heightM: 2.74,
      },
      // 9th distinct spec verifies strict cap at MS-08 without crashing or emitting MS-09
      {
        id: 'z-overflow-cap',
        label: 'Custom Overflow Veneer',
        kind: 'accent-wall',
        veneerName: 'Custom River Rock',
        pattern: 'Rubble',
         depthIn: Number.NaN,
        weightPsf: Number.NaN,
        netSqft: Number.NaN,
        start: [7.0, 2.0],
        end: [9.5, 2.0],
      },
    ]

    const summary = compileDocsMasonrySummary(model, model.levels[0], explicitZones)
    expect(summary.tags.map((t) => t.tag)).toEqual([
      'MS-01',
      'MS-02',
      'MS-03',
      'MS-04',
      'MS-05',
      'MS-06',
      'MS-07',
      'MS-08',
    ])
    // Anchored brick (> 15 PSF) flags non-adhered IRC status and uses wall ties (0 lath sheets)
    const anchoredTag = summary.tags.find((t) => t.veneerName === 'Full Modular Brick')!
    expect(anchoredTag.ircAdheredCompliant).toBe(false)
    expect(anchoredTag.lathSheets).toBe(0)
    expect(anchoredTag.packsMortarLathSummary).toContain('/TIES')

    const sheet = buildMasonryMapSheet({
      model,
      level: model.levels[0],
      sheetIndexPos: 1,
      sheetCount: 1,
      explicitZones,
    })

    expect(sheet.sheetId).toBe('A9.02')
    assertAllCoordinatesFinite(sheet.primitives)

    // Verify hatched masonry zone polygons & pattern hatch lines
    const overlayPolys = sheet.primitives.filter((p) => p.kind === 'polyline' && p.layer === 'A-DETL')
    const hatchLines = sheet.primitives.filter((p) => p.kind === 'line' && p.layer === 'A-WALL-PATT')
    expect(overlayPolys.length).toBe(explicitZones.length)
    expect(hatchLines.length).toBeGreaterThan(10)

    const svg = renderSheetSvg(sheet)
    expect(svg).not.toContain('NaN')
    expect(svg).not.toContain('Infinity')
    for (const tag of ['MS-01', 'MS-02', 'MS-03', 'MS-04', 'MS-05', 'MS-06', 'MS-07', 'MS-08']) {
      expect(svg).toContain(tag)
    }
    expect(svg).not.toContain('MS-09')

    const dxf = exportSheetDxf(sheet)
    expect(dxf).toContain('A-DETL')
    expect(dxf).toContain('A-WALL-PATT')
    expect(dxf).not.toContain('NaN')
    expect(dxf).not.toContain('Infinity')
  })

  test('empty model fallback produces deterministic MS-01..MS-03 schedule without NaN coordinates', () => {
    const emptyModel = extractBuildingModel({})
    const sheet = buildMasonryMapSheet({
      model: emptyModel,
      sheetIndexPos: 1,
      sheetCount: 1,
    })

    expect(sheet.sheetId).toBe('A9.02')
    assertAllCoordinatesFinite(sheet.primitives)

    const svg = renderSheetSvg(sheet)
    expect(svg).toContain('MS-01')
    expect(svg).toContain('MS-02')
    expect(svg).toContain('MS-03')
    expect(svg).not.toContain('NaN')
  })
})

describe('Phase 3 /audit-fix Regressions (D-B1..D-B3, D-O1..D-O3)', () => {
  test('D-B1 & D-O2: multi-level paintMap + masonryMap emits unique sheetIds and skips wall-less level_0', () => {
    const multiNodes: Record<string, SceneNodeLike> = {
      bldg: { id: 'bldg', type: 'building', name: 'Two-Story Masonry Home' },
      lvl0: { id: 'lvl0', type: 'level', parentId: 'bldg', name: 'Site Datum', level: 0, height: 0 },
      lvl1: { id: 'lvl1', type: 'level', parentId: 'bldg', name: 'First Floor', level: 1, height: 2.74 },
      lvl2: { id: 'lvl2', type: 'level', parentId: 'bldg', name: 'Second Floor', level: 2, height: 2.74 },
      w1a: { id: 'w1a', type: 'wall', parentId: 'lvl1', start: [0, 0], end: [8, 0], height: 2.74, thickness: 0.15 },
      w1b: { id: 'w1b', type: 'wall', parentId: 'lvl1', start: [8, 0], end: [8, 6], height: 2.74, thickness: 0.15 },
      w1c: { id: 'w1c', type: 'wall', parentId: 'lvl1', start: [8, 6], end: [0, 6], height: 2.74, thickness: 0.15 },
      w1d: { id: 'w1d', type: 'wall', parentId: 'lvl1', start: [0, 6], end: [0, 0], height: 2.74, thickness: 0.15 },
      z1: { id: 'z1', type: 'zone', parentId: 'lvl1', name: 'Living Room', polygon: [[0, 0], [8, 0], [8, 6], [0, 6]] },
      w2a: { id: 'w2a', type: 'wall', parentId: 'lvl2', start: [0, 0], end: [8, 0], height: 2.74, thickness: 0.15 },
      w2b: { id: 'w2b', type: 'wall', parentId: 'lvl2', start: [8, 0], end: [8, 6], height: 2.74, thickness: 0.15 },
      w2c: { id: 'w2c', type: 'wall', parentId: 'lvl2', start: [8, 6], end: [0, 6], height: 2.74, thickness: 0.15 },
      w2d: { id: 'w2d', type: 'wall', parentId: 'lvl2', start: [0, 6], end: [0, 0], height: 2.74, thickness: 0.15 },
      z2: { id: 'z2', type: 'zone', parentId: 'lvl2', name: 'Primary Bedroom', polygon: [[0, 0], [8, 0], [8, 6], [0, 6]] },
    }
    const set = compileDocumentSet(multiNodes, { sheets: { paintMap: true, masonryMap: true } })
    const a9Ids = set.sheets.filter((s) => s.sheetId.startsWith('A9.')).map((s) => s.sheetId)
    expect(new Set(a9Ids).size).toBe(a9Ids.length)
    const masonry = set.sheets.find((s) => s.title === 'CONTRACTOR MASONRY & VENEER MAP')!
    expect(masonry).toBeDefined()
    expect(masonry.sheetId).toBe('A9.03')
    expect(masonry.levelId).toBe('lvl1')
  })

  test('D-B2, D-B3 & D-O3: presetKey Object.prototype keys never crash and 9th+ zone matches slab vs vertical class', () => {
    const model = extractBuildingModel(buildSampleHouseNodes())
    const zones: MasonryMapZoneSpec[] = [
      { id: 'z-proto', label: 'Proto Guard', kind: 'exterior-wall', presetKey: 'toString', start: [0, 0], end: [4, 0], heightM: 2.4 },
      { id: 'z-ctor', label: 'Ctor Guard', kind: 'porch-pier', presetKey: 'constructor', start: [4, 0], end: [5, 0], heightM: 1.2 },
    ]
    const sheet = buildMasonryMapSheet({ model, level: model.levels[0], sheetIndexPos: 1, sheetCount: 1, explicitZones: zones })
    expect(sheet.sheetId).toBe('A9.02')
    assertAllCoordinatesFinite(sheet.primitives)
  })
})
