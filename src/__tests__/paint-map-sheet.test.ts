import { describe, expect, test } from 'bun:test'
import { compileDocumentSet } from '../docs/composer'
import { auditSheetDrafting } from '../docs/drafting-lint'
import { exportSheetDxf } from '../docs/export-dxf'
import { exportDocumentSetPdf } from '../docs/export-pdf'
import { renderSheetSvg } from '../docs/export-svg'
import { DEFAULT_SHEET_VISIBILITY, type SceneNodeLike } from '../docs/types'

function buildSampleHouseNodes(): Record<string, SceneNodeLike> {
  return {
    bldg: { id: 'bldg', type: 'building', name: 'Ridgeview Showcase' },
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
      name: 'Vaulted Great Room',
      polygon: [
        [0, 0],
        [6.5, 0],
        [6.5, 7],
        [0, 7],
      ],
    },
    z_bath: {
      id: 'z_bath',
      type: 'zone',
      parentId: 'lvl',
      name: 'Primary Bath',
      polygon: [
        [6.5, 0],
        [10, 0],
        [10, 7],
        [6.5, 7],
      ],
    },
  }
}

describe('Sheet A9.01 — Contractor Paint & Finish Map', () => {
  test('is omitted by default and emitted cleanly as A9.01 with zero drafting findings when paintMap: true', () => {
    const nodes = buildSampleHouseNodes()
    const defaultSet = compileDocumentSet(nodes)
    expect(defaultSet.sheets.some((s) => s.sheetId === 'A9.01')).toBe(false)

    const withPaintMap = compileDocumentSet(nodes, {
      projectName: 'Ridgeview Showcase Residence',
      sheets: { paintMap: true },
    })
    const paintSheet = withPaintMap.sheets.find((s) => s.sheetId === 'A9.01')
    expect(paintSheet).toBeDefined()
    expect(paintSheet!.title).toBe('CONTRACTOR PAINT & FINISH MAP')
    expect(withPaintMap.sheetIndex.some((idx) => idx.sheetId === 'A9.01')).toBe(true)

    const lint = auditSheetDrafting(paintSheet!)
    expect(lint.findingCount).toBe(0)
    expect(lint.ok).toBe(true)

    const svg = renderSheetSvg(paintSheet!)
    expect(svg).toContain('CONTRACTOR PAINT &amp; PRIMER SCHEDULE')
    expect(svg).toContain('PT-01')

    const dxf = exportSheetDxf(paintSheet!)
    expect(dxf).toContain('A-WALL-PATT')

    const pdf = exportDocumentSetPdf(withPaintMap.sheets)
    expect(pdf.byteLength).toBeGreaterThan(1000)
  })

  test('scopes multi-level A9.xx schedules per level and numbers sequentially when an empty level precedes populated levels', () => {
    const nodes: Record<string, SceneNodeLike> = {
      ...buildSampleHouseNodes(),
      lvl_empty: { id: 'lvl_empty', type: 'level', parentId: 'bldg', name: 'Crawlspace', level: -1, height: 1.2 },
      lvl2: { id: 'lvl2', type: 'level', parentId: 'bldg', name: 'Upper Level', level: 1, height: 2.74 },
      w2_1: { id: 'w2_1', type: 'wall', parentId: 'lvl2', start: [0, 0], end: [6, 0], height: 2.74, thickness: 0.15 },
      w2_2: { id: 'w2_2', type: 'wall', parentId: 'lvl2', start: [6, 0], end: [6, 5], height: 2.74, thickness: 0.15 },
      w2_3: { id: 'w2_3', type: 'wall', parentId: 'lvl2', start: [6, 5], end: [0, 5], height: 2.74, thickness: 0.15 },
      w2_4: { id: 'w2_4', type: 'wall', parentId: 'lvl2', start: [0, 5], end: [0, 0], height: 2.74, thickness: 0.15 },
      z2: {
        id: 'z2',
        type: 'zone',
        parentId: 'lvl2',
        name: 'Loft Suite',
        polygon: [
          [0, 0],
          [6, 0],
          [6, 5],
          [0, 5],
        ],
      },
    }
    const set = compileDocumentSet(nodes, { sheets: { paintMap: true } })
    const a9Sheets = set.sheets.filter((s) => s.sheetId.startsWith('A9.'))
    expect(a9Sheets.map((s) => s.sheetId)).toEqual(['A9.01', 'A9.02'])
    for (const s of a9Sheets) {
      expect(auditSheetDrafting(s).findingCount).toBe(0)
    }
  })

  test('Phase 3 /audit-fix regressions: DEFAULT_SHEET_VISIBILITY spread with paintMap:true, docs:sheet-set persistence, Showcase/Garden word boundaries, custom #RRGGBB schedule label, and zone-only multi-level emission', () => {
    const nodes = buildSampleHouseNodes()
    const baselineCount = compileDocumentSet(nodes).sheets.length

    // 1. Spreading DEFAULT_SHEET_VISIBILITY solely to enable paintMap:true adds ONLY A9.01 (never force-emits synthetic A0.01/A1.51/A1.90/A5.xx/S1.00)
    const spreadSet = compileDocumentSet(nodes, {
      sheets: { ...DEFAULT_SHEET_VISIBILITY, paintMap: true },
    })
    expect(spreadSet.sheets.some((s) => s.sheetId === 'A9.01')).toBe(true)
    expect(spreadSet.sheets.length).toBe(baselineCount + 1)

    // 2. Persistent docs:sheet-set scene node with sheets.paintMap=true activates A9.01 without configOverrides
    const withPersistentNode: Record<string, SceneNodeLike> = {
      ...nodes,
      docset_1: {
        id: 'docset_1',
        type: 'docs:sheet-set',
        parentId: 'lvl',
        visible: true,
        sheets: { paintMap: true },
      },
      z_great: {
        ...(nodes.z_great as SceneNodeLike),
        name: 'Showcase Garden Room', // "shoWCase" must NOT match wc; "garDEN" must NOT match den
        wallFinish: 'Custom Navy #1B365D',
      },
    }
    const fromNodeSet = compileDocumentSet(withPersistentNode)
    const a9 = fromNodeSet.sheets.find((s) => s.sheetId === 'A9.01')!
    expect(a9).toBeDefined()
    const svg = renderSheetSvg(a9)
    // "Showcase Garden Room" is NOT classified as wet room (no Satin Mildew on its ceiling; only Primary Bath is wet)
    expect(svg).toContain('#1B365D')
    expect(svg).toContain('Custom Finish')
    expect(svg).not.toContain('SW 7008 Alabaster')

    // 3. Multi-level zone-only model (walls.length === 0, rooms.length > 0) still emits A9.01 & A9.02 cleanly
    const zoneOnlyMulti: Record<string, SceneNodeLike> = {
      bldg: { id: 'bldg', type: 'building', name: 'Zone Only Multi' },
      l1: { id: 'l1', type: 'level', parentId: 'bldg', name: 'L1', level: 0, height: 2.74 },
      l2: { id: 'l2', type: 'level', parentId: 'bldg', name: 'L2', level: 1, height: 2.74 },
      r1: { id: 'r1', type: 'zone', parentId: 'l1', name: 'Room 1', polygon: [[0, 0], [4, 0], [4, 4], [0, 4]] },
      r2: { id: 'r2', type: 'zone', parentId: 'l2', name: 'Room 2', polygon: [[0, 0], [4, 0], [4, 4], [0, 4]] },
    }
    const zoneSet = compileDocumentSet(zoneOnlyMulti, { sheets: { paintMap: true } })
    expect(zoneSet.sheets.filter((s) => s.sheetId.startsWith('A9.')).map((s) => s.sheetId)).toEqual(['A9.01', 'A9.02'])

    // 4. Phase 4 delta: two rooms with identical custom #1B365D hex share a single PT-01 bucket (not split across Eggshell/Matte), and garage-only level is skipped on multi-level models
    const dedupCustomMulti: Record<string, SceneNodeLike> = {
      bldg: { id: 'bldg', type: 'building', name: 'Dedup Custom' },
      lg: { id: 'lg', type: 'level', parentId: 'bldg', name: 'Garage Level', level: 0, height: 2.74 },
      l1: { id: 'l1', type: 'level', parentId: 'bldg', name: 'Living Level', level: 1, height: 2.74 },
      rg: { id: 'rg', type: 'zone', parentId: 'lg', name: 'Garage', polygon: [[0, 0], [6, 0], [6, 6], [0, 6]] },
      ra: { id: 'ra', type: 'zone', parentId: 'l1', name: 'Living Room', wallFinish: 'Navy #1B365D', polygon: [[0, 0], [5, 0], [5, 5], [0, 5]] },
      rb: { id: 'rb', type: 'zone', parentId: 'l1', name: 'Family Room', wallFinish: 'Navy #1B365D', polygon: [[5, 0], [10, 0], [10, 5], [5, 5]] },
    }
    const dedupSet = compileDocumentSet(dedupCustomMulti, { sheets: { paintMap: true } })
    const dedupA9 = dedupSet.sheets.filter((s) => s.sheetId.startsWith('A9.'))
    expect(dedupA9.map((s) => s.sheetId)).toEqual(['A9.01'])
    const dedupSvg = renderSheetSvg(dedupA9[0]!)
    expect(dedupSvg).toContain('PT-01')
    expect(dedupSvg).not.toContain('PT-02')
  })
})
