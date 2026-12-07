import { describe, expect, test } from 'bun:test'
import { compileDocumentSet } from '../docs/composer'
import { exportSceneToIfc4 } from '../docs/export-ifc'
import { importIfc4ToScene } from '../docs/import-ifc'
import type { SceneNodeLike } from '../docs/types'

function makeFoundationScene(): Record<string, SceneNodeLike> {
  return {
    level_0: { id: 'level_0', type: 'level', name: 'Ground Floor', level: 0, elevation: 0 },
    slab_0: {
      id: 'slab_0',
      type: 'slab',
      name: 'Main Floor Slab',
      parentId: 'level_0',
      elevation: 0,
      polygon: [
        [0, 0],
        [10, 0],
        [10, 8],
        [0, 8],
      ],
    },
    w_n: { id: 'w_n', type: 'wall', parentId: 'level_0', start: [0, 0], end: [10, 0], height: 2.74 },
    w_e: { id: 'w_e', type: 'wall', parentId: 'level_0', start: [10, 0], end: [10, 8], height: 2.74 },
    w_s: { id: 'w_s', type: 'wall', parentId: 'level_0', start: [10, 8], end: [0, 8], height: 2.74 },
    w_w: { id: 'w_w', type: 'wall', parentId: 'level_0', start: [0, 8], end: [0, 0], height: 2.74 },
    asm_0: {
      id: 'asm_0',
      type: 'structural:assembly',
      parentId: 'level_0',
      assemblyKind: 'wall-framing',
      floorSystem: 'slab-on-grade',
      foundationSystem: 'monolithic-slab',
      foundationConfig: { concretePsi: 3500, slabThicknessIn: 4, thickenedEdgeWidthIn: 16, thickenedEdgeDepthIn: 18 },
      designParams: { frostDepthIn: 24, soilBearingPsf: 2000, seismicCategory: 'D1' },
    },
    col_1: {
      id: 'col_1',
      type: 'structural:column',
      parentId: 'level_0',
      position: [5, 0, 4],
      rotation: 0,
      designation: '6x6 DF-L #2 Post',
      footingWidthIn: 30,
      footingDepthIn: 12,
      footingRebar: '(5) #4 EW',
    },
  }
}

describe('Tier 2 Foundation Plan Sheet (S1.00) & IFCFOOTING Round-Trip', () => {
  test('emits S1.00 Foundation Plan when structural:assembly has explicit foundationSystem', () => {
    const docSet = compileDocumentSet(makeFoundationScene())
    const fdnSheet = docSet.sheets.find((s) => s.sheetId === 'S1.00')
    expect(fdnSheet).toBeDefined()
    expect(fdnSheet?.title).toContain('Foundation Plan')
    expect(fdnSheet?.primitives.some((p) => p.layer === 'S-FNDN')).toBe(true)
    expect(fdnSheet?.primitives.some((p) => p.kind === 'text' && p.text.includes('3500 PSI'))).toBe(true)
    expect(fdnSheet?.primitives.some((p) => p.kind === 'text' && p.text === 'F1')).toBe(true)
  })

  test('does not emit S1.00 for legacy scenes without explicit foundationSystem unless overridden', () => {
    const legacy = makeFoundationScene()
    delete legacy.asm_0
    const docDefault = compileDocumentSet(legacy)
    expect(docDefault.sheets.some((s) => s.sheetId === 'S1.00')).toBe(false)

    const docForced = compileDocumentSet(legacy, { sheets: { foundationPlan: true } })
    expect(docForced.sheets.some((s) => s.sheetId === 'S1.00')).toBe(true)
  })

  test('round-trips IFCFOOTING with Pset_PascalFoundation through exportSceneToIfc4 and importIfcToPascalScene', () => {
    const exported = exportSceneToIfc4(makeFoundationScene())
    expect(exported.ifc).toContain('IFCFOOTING')
    expect(exported.ifc).toContain('Pset_PascalFoundation')
    expect(exported.ifc).toContain('monolithic-slab')

    const imported = importIfc4ToScene(exported.ifc)
    const asm = Object.values(imported.nodes).find((n) => n.type === 'structural:assembly')
    expect(asm).toBeDefined()
    expect(asm?.foundationSystem).toBe('monolithic-slab')
    expect((asm?.foundationConfig as Record<string, unknown> | undefined)?.concretePsi).toBe(3500)
    expect((asm?.designParams as Record<string, unknown> | undefined)?.frostDepthIn).toBe(24)
    expect((asm?.designParams as Record<string, unknown> | undefined)?.soilBearingPsf).toBe(2000)
  })

  test('/audit-fix regressions (B5, O1, O2, C1): concave L-shape S-FNDN walls, wall-less datum level_0, and 2F assembly non-overwrite', () => {
    // O1: Concave L-shaped house — re-entrant exterior walls at (5,4)->(10,4) and (5,4)->(5,8) must emit S-FNDN lines
    const lScene: Record<string, SceneNodeLike> = {
      level_site: { id: 'level_site', type: 'level', name: 'Site Datum', level: -1, elevation: -0.3 }, // O2: wall-less first level
      level_0: { id: 'level_0', type: 'level', name: 'Ground Floor', level: 0, elevation: 0 },
      level_1: { id: 'level_1', type: 'level', name: 'Second Floor', level: 1, elevation: 3.0 },
      slab_0: {
        id: 'slab_0',
        type: 'slab',
        name: 'L-Shape Main Slab',
        parentId: 'level_0',
        elevation: 0,
        polygon: [
          [0, 0],
          [10, 0],
          [10, 4],
          [5, 4],
          [5, 8],
          [0, 8],
        ],
      },
      w1: { id: 'w1', type: 'wall', parentId: 'level_0', start: [0, 0], end: [10, 0], height: 2.74 },
      w2: { id: 'w2', type: 'wall', parentId: 'level_0', start: [10, 0], end: [10, 4], height: 2.74 },
      w3: { id: 'w3', type: 'wall', parentId: 'level_0', start: [10, 4], end: [5, 4], height: 2.74 }, // re-entrant
      w4: { id: 'w4', type: 'wall', parentId: 'level_0', start: [5, 4], end: [5, 8], height: 2.74 }, // re-entrant
      w5: { id: 'w5', type: 'wall', parentId: 'level_0', start: [5, 8], end: [0, 8], height: 2.74 },
      w6: { id: 'w6', type: 'wall', parentId: 'level_0', start: [0, 8], end: [0, 0], height: 2.74 },
      asm_0: {
        id: 'asm_0',
        type: 'structural:assembly',
        parentId: 'level_0',
        floorSystem: 'slab-on-grade',
        foundationSystem: 'auto',
        foundationConfig: { concretePsi: 3500, thickenedEdgeWidthIn: 18, thickenedEdgeDepthIn: 24 },
      },
      // C1: 2nd-floor assembly iterated after 1st-floor assembly must NOT overwrite 1F slab-on-grade
      asm_1: {
        id: 'asm_1',
        type: 'structural:assembly',
        parentId: 'level_1',
        floorSystem: 'tji-ijoist',
        foundationSystem: 'auto',
      },
    }

    const docSet = compileDocumentSet(lScene)
    const fdnSheet = docSet.sheets.find((s) => s.sheetId === 'S1.00')
    expect(fdnSheet).toBeDefined()
    // 6 exterior walls * 2 dashed offset lines = 12 S-FNDN lines (including both re-entrant walls!)
    const fdnLines = fdnSheet!.primitives.filter((p) => p.layer === 'S-FNDN' && p.kind === 'line')
    expect(fdnLines.length).toBe(12)
    // C1: Subtitle must reflect Monolithic Slab-on-Grade (not overwritten by 2F tji-ijoist)
    expect(fdnSheet!.subtitle).toContain('Monolithic')

    // B5: exportSceneToIfc4 infers monolithic-slab for foundationSystem='auto' + floorSystem='slab-on-grade'
    const ifc = exportSceneToIfc4(lScene)
    expect(ifc.ifc).toContain('monolithic-slab')
    expect(ifc.ifc).toContain('ThickenedEdgeDepthIn')
    const reimp = importIfc4ToScene(ifc.ifc)
    const reimpAsm = Object.values(reimp.nodes).find((n) => n.type === 'structural:assembly')
    expect((reimpAsm?.foundationConfig as Record<string, unknown> | undefined)?.thickenedEdgeDepthIn).toBe(24)

    // P4-B3: Upper-story explicit foundation must NOT hijack S1.00 when ground level is 'auto'
    const upperHijack: Record<string, SceneNodeLike> = {
      level_0: { id: 'level_0', type: 'level', name: 'Ground Floor', level: 0, elevation: 0 },
      level_1: { id: 'level_1', type: 'level', name: 'Second Floor', level: 1, elevation: 3.0 },
      w0: { id: 'w0', type: 'wall', parentId: 'level_0', start: [0, 0], end: [8, 0], height: 2.74 },
      w1: { id: 'w1', type: 'wall', parentId: 'level_1', start: [0, 0], end: [8, 0], height: 2.74 },
      asm_0: { id: 'asm_0', type: 'structural:assembly', parentId: 'level_0', foundationSystem: 'auto' },
      asm_1: {
        id: 'asm_1',
        type: 'structural:assembly',
        parentId: 'level_1',
        foundationSystem: 'monolithic-slab',
        foundationConfig: { concretePsi: 2000 },
      },
    }
    expect(compileDocumentSet(upperHijack).sheets.some((s) => s.sheetId === 'S1.00')).toBe(false)
  })
})
