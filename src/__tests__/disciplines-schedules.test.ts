import { describe, expect, test } from 'bun:test'
import { compileDocumentSet } from '../docs/composer'
import { formatSchedulesCsv } from '../docs/schedules'
import type { SceneNodeLike } from '../docs/types'

function buildSixPluginScene(): Record<string, SceneNodeLike> {
  return {
    lvl1: { id: 'lvl1', type: 'level', name: 'Main Floor', level: 0, baseElevation: 0, height: 2.8 },
    wN: { id: 'wN', type: 'wall', parentId: 'lvl1', start: [-5, -4], end: [5, -4], thickness: 0.2, height: 2.8, frontSide: 'exterior', backSide: 'interior' },
    wS: { id: 'wS', type: 'wall', parentId: 'lvl1', start: [-5, 4], end: [5, 4], thickness: 0.2, height: 2.8, frontSide: 'exterior', backSide: 'interior' },
    wW: { id: 'wW', type: 'wall', parentId: 'lvl1', start: [-5, -4], end: [-5, 4], thickness: 0.2, height: 2.8, frontSide: 'exterior', backSide: 'interior' },
    wE: { id: 'wE', type: 'wall', parentId: 'lvl1', start: [5, -4], end: [5, 4], thickness: 0.2, height: 2.8, frontSide: 'exterior', backSide: 'interior' },
    zBed: { id: 'zBed', type: 'zone', parentId: 'lvl1', name: 'Bedroom 1', polygon: [[-5, -4], [0, -4], [0, 4], [-5, 4]], ceilingHeight: 2.8 },
    zLiv: { id: 'zLiv', type: 'zone', parentId: 'lvl1', name: 'Living Room', polygon: [[0, -4], [5, -4], [5, 4], [0, 4]], ceilingHeight: 2.8 },
    dFront: { id: 'dFront', type: 'door', parentId: 'wS', wallId: 'wS', position: [7, 1.05, 0], width: 0.9144, height: 2.1, doorType: 'single-swing' },
    // Fixed window in bedroom -> should trigger IRC R310.1 egress failure
    wBadEgress: { id: 'wBadEgress', type: 'window', parentId: 'wN', wallId: 'wN', position: [2, 1.5, 0], width: 0.8, height: 0.9, windowType: 'fixed' },
    // Compliant casement window in bedroom
    wGoodEgress: { id: 'wGoodEgress', type: 'window', parentId: 'wW', wallId: 'wW', position: [4, 1.35, 0], width: 1.0, height: 1.3, windowType: 'casement' },

    // Structural plugin nodes
    sAsm: { id: 'sAsm', type: 'structural:assembly', parentId: 'lvl1', studSize: '2x6', studSpacingIn: 16 },
    sBeam: { id: 'sBeam', type: 'structural:beam', parentId: 'lvl1', start: [-5, 0], end: [5, 0], elevationY: 2.6, designation: '(2) 1-3/4x11-7/8 LVL', jackStudsEachEnd: 2 },
    sCol: { id: 'sCol', type: 'structural:column', parentId: 'lvl1', position: [0, 0, 0], designation: '6x6 DF-L Post', footingWidthIn: 24, footingDepthIn: 12, axialLoadLbs: 5400 },
    sConn: { id: 'sConn', type: 'structural:connector', parentId: 'lvl1', position: [0, 2.5, 0], sku: 'HUS210', category: 'joist-hanger', quantity: 6 },
    sFire: { id: 'sFire', type: 'structural:firestop', parentId: 'lvl1', start: [-5, 0], end: [0, 0], codeRef: 'IRC R302.11' },

    // HVAC plugin nodes
    hEq: { id: 'hEq', type: 'hvac:equipment', parentId: 'lvl1', position: [-3.5, 0, 2.5], equipmentKind: 'air-handler', coolingTons: 3, airflowCfm: 1200, seer2: 16.0 },
    hDuct1: { id: 'hDuct1', type: 'hvac:duct-run', parentId: 'lvl1', path: [[-3.5, 2.6, 2.5], [2.5, 2.6, 2.5], [2.5, 2.6, -1.5]], system: 'supply-trunk', shape: 'rectangular', width: 14, height: 8, airflowCfm: 650 },
    hDuct2: { id: 'hDuct2', type: 'hvac:duct-run', parentId: 'lvl1', path: [[0, 2.6, 0], [-3.5, 2.6, 2.5]], system: 'return-trunk', shape: 'round', diameter: 14, airflowCfm: 1200 },
    hTerm1: { id: 'hTerm1', type: 'hvac:terminal', parentId: 'lvl1', position: [2.5, 2.75, -1.5], terminalKind: 'supply-ceiling-diffuser', roomName: 'Living Room', designCfm: 220, neckSizeIn: 8 },

    // Plumbing plugin nodes
    pFix1: { id: 'pFix1', type: 'plumbing:fixture', parentId: 'lvl1', position: [-4.2, 0.5, -2.5], fixtureKind: 'water-closet', roomName: 'Bath', dfu: 3, wsfuTotal: 2.5, drainSize: '3"' },
    pPipe1: { id: 'pPipe1', type: 'plumbing:pipe-run', parentId: 'lvl1', path: [[-4.2, -0.2, -2.5], [-4.2, -0.35, 3.8]], system: 'dwv-drain', nominalSize: '3"', slopeInPerFt: 0.25, dfuLoad: 3 },
    pEq1: { id: 'pEq1', type: 'plumbing:equipment', parentId: 'lvl1', position: [-4.0, 0, 3.0], equipmentKind: 'water-heater-heat-pump', capacityGal: 65, watts: 4500 },
    pMan1: { id: 'pMan1', type: 'plumbing:manifold', parentId: 'lvl1', position: [-4.5, 1.35, 1.0], portCount: 16, supplyMaterial: 'pex-a' },

    // Electrical plugin nodes
    ePan1: { id: 'ePan1', type: 'electrical:panel', parentId: 'lvl1', name: 'MDP-1', position: [4.7, 1.52, 2.5], busRatingAmps: 200, mainBreakerAmps: 200, spaces: 40 },
    eDev1: { id: 'eDev1', type: 'electrical:device', parentId: 'lvl1', position: [4.7, 0.38, -1.0], deviceKind: 'gfci-duplex', circuitNumber: 1, poles: 1, breakerAmps: 20, loadVa: 180, gfciProtected: true },
    eDev2: { id: 'eDev2', type: 'electrical:device', parentId: 'lvl1', position: [2.0, 2.7, 0.0], deviceKind: 'recessed-led', circuitNumber: 2, poles: 1, breakerAmps: 15, loadVa: 120, afciProtected: true },
    eRun1: { id: 'eRun1', type: 'electrical:conduit-run', parentId: 'lvl1', path: [[4.7, 1.8, 2.5], [4.7, 2.5, -1.0], [4.7, 0.38, -1.0]], racewayType: 'nm-b', wireGauge: '12', circuitNumber: 1 },

    // Surfaces + Catalog + Furnishings nodes
    srfAsm: {
      id: 'srfAsm',
      type: 'surfaces:assembly',
      parentId: 'lvl1',
      climateZone: '4A',
      drywallFinishLevel: 5,
      exteriorSheathing: 'zip-system-7/16',
      exteriorSiding: 'board-and-batten',
      roofMaterial: 'standing-seam-metal',
      wallInsulationKind: 'rockwool-thermal-r23',
      atticInsulationKind: 'blown-cellulose-r49',
      vaporBarrier: 'smart-membrane',
    },
    catSku: { id: 'catSku', type: 'catalog:sku-item', parentId: 'lvl1', sku: 'AND-400-TW3050', name: 'Andersen 400 Window', customManufacturer: 'Andersen', customCsiDivision: 'Div 08', roomName: 'Living Room', position: [2, 0, 1], quantity: 2 },
    frnItem: { id: 'frnItem', type: 'furnishings:item', parentId: 'lvl1', itemKind: 'sofa-3seat', name: 'Walnut Sofa', roomName: 'Living Room', position: [2.5, 0, 0.5], widthM: 2.2, depthM: 0.9, quantity: 1 },
  }
}

describe('Multi-Trade Discipline Sheets, Schedules & Readiness Audit', () => {
  test('auto-includes S1.01, M1.01, P1.01, E1.01 when all sibling plugin nodes exist', () => {
    const compiled = compileDocumentSet(buildSixPluginScene())
    const ids = compiled.sheets.map((s) => s.sheetId)
    expect(ids).toEqual(['G0.01', 'A1.01', 'A2.01', 'A2.02', 'A3.01', 'A4.01', 'S1.01', 'M1.01', 'P1.01', 'E1.01'])
    expect(compiled.model.detectedPlugins).toEqual([
      'catalog',
      'electrical',
      'furnishings',
      'hvac',
      'plumbing',
      'structural',
      'surfaces',
    ])

    // Check discipline layers populated
    expect(compiled.sheets.find((s) => s.sheetId === 'S1.01')!.layersUsed).toContain('S-BEAM')
    expect(compiled.sheets.find((s) => s.sheetId === 'M1.01')!.layersUsed).toContain('M-DUCT-SUPP')
    expect(compiled.sheets.find((s) => s.sheetId === 'P1.01')!.layersUsed).toContain('P-SANR')
    expect(compiled.sheets.find((s) => s.sheetId === 'E1.01')!.layersUsed).toContain('E-PANL')
  })

  test('evaluates IRC R310.1 per sleeping room (passes bedroom with compliant egress + fixed accent; fails when only fixed window remains)', () => {
    const sceneWithBoth = buildSixPluginScene()
    const compiledPass = compileDocumentSet(sceneWithBoth)
    const bad = compiledPass.schedules.windows.find((w) => w.egressStatus === 'FAIL')
    const good = compiledPass.schedules.windows.find((w) => w.egressStatus === 'PASS')
    expect(bad).toBeDefined()
    expect(good).toBeDefined()
    // Bedroom 1 has wGoodEgress, so per-room IRC R310.1 audit passes!
    expect(compiledPass.audit.passed).toBe(true)

    // Remove the compliant egress window -> Bedroom 1 now has only fixed window and MUST fail IRC R310.1
    const sceneOnlyFixed = buildSixPluginScene()
    delete sceneOnlyFixed.wGoodEgress
    const compiledFail = compileDocumentSet(sceneOnlyFixed)
    expect(compiledFail.audit.passed).toBe(false)
    expect(compiledFail.audit.findings.some((f) => f.code === 'DOC-EGRESS-R310')).toBe(true)
  })

  test('hydrates Room Finish Schedule & Envelope details from surfaces:* and formats safe CSV', () => {
    const compiled = compileDocumentSet(buildSixPluginScene())
    expect(compiled.schedules.rooms.length).toBe(2)
    expect(compiled.schedules.rooms[0]!.wallFinish).toContain('GA-214 L5')
    expect(compiled.schedules.skus.length).toBe(2)

    const csv = formatSchedulesCsv(compiled.schedules, 'imperial')
    expect(csv).toContain('DOOR SCHEDULE')
    expect(csv).toContain('WINDOW SCHEDULE')
    expect(csv).toContain('ROOM FINISH SCHEDULE')
    expect(csv).toContain('AND-400-TW3050')
  })
})
