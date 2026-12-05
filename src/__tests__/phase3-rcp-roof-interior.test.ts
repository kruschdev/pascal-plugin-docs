import { describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import { compileDocumentSet } from '../docs/composer'
import { exportSheetDxf } from '../docs/export-dxf'
import { exportDocumentSetPdf } from '../docs/export-pdf'
import { renderSheetSvg } from '../docs/export-svg'
import { extractBuildingModel } from '../docs/extract'
import { selectInteriorElevationTargets } from '../docs/sheets/interior-elevations'
import {
  CAD_LAYER_SPECS,
  DEFAULT_SHEET_VISIBILITY,
  type PaperSizeId,
  type SceneNodeLike,
} from '../docs/types'
import { useDocsUi } from '../ui/store'

function buildPhase3FullHomeScene(): Record<string, SceneNodeLike> {
  return {
    site1: {
      id: 'site1',
      type: 'site',
      name: 'Cedar Ridge Residence',
      polygon: [
        [-4, -4],
        [18, -4],
        [18, 18],
        [-4, 18],
      ],
      frontEdge: 0,
      setbacks: { front: 5, rear: 4, side: 2 },
    },
    bldg1: { id: 'bldg1', type: 'building', parentId: 'site1', name: 'Cedar Ridge Residence' },
    lvl1: {
      id: 'lvl1',
      type: 'level',
      parentId: 'bldg1',
      name: 'Main Floor',
      level: 0,
      baseElevation: 0,
      height: 2.95,
    },
    // Exterior walls: 12m x 10m footprint
    wN: { id: 'wN', type: 'wall', parentId: 'lvl1', start: [0, 0], end: [12, 0], height: 2.95, thickness: 0.2 },
    wE: { id: 'wE', type: 'wall', parentId: 'lvl1', start: [12, 0], end: [12, 10], height: 2.95, thickness: 0.2 },
    wS: { id: 'wS', type: 'wall', parentId: 'lvl1', start: [12, 10], end: [0, 10], height: 2.95, thickness: 0.2 },
    wW: { id: 'wW', type: 'wall', parentId: 'lvl1', start: [0, 10], end: [0, 0], height: 2.95, thickness: 0.2 },
    // Interior partitions separating Kitchen, Master Bath, Powder Room, Bath 2, Laundry, Living Room
    wP1: { id: 'wP1', type: 'wall', parentId: 'lvl1', start: [6, 0], end: [6, 10], height: 2.95, thickness: 0.14 },
    wP2: { id: 'wP2', type: 'wall', parentId: 'lvl1', start: [6, 5], end: [12, 5], height: 2.95, thickness: 0.14 },
    wP3: { id: 'wP3', type: 'wall', parentId: 'lvl1', start: [9, 5], end: [9, 10], height: 2.95, thickness: 0.14 },
    wP4: { id: 'wP4', type: 'wall', parentId: 'lvl1', start: [0, 6], end: [6, 6], height: 2.95, thickness: 0.14 },
    wP5: { id: 'wP5', type: 'wall', parentId: 'lvl1', start: [3, 6], end: [3, 10], height: 2.95, thickness: 0.14 },

    // Openings (kitchen window over sink, front door)
    winKitchen: {
      id: 'winKitchen',
      type: 'window',
      parentId: 'wE',
      wallId: 'wE',
      position: [2.5, 1.55, 0],
      width: 1.5,
      height: 1.05,
      windowType: 'casement',
    },
    doorFront: {
      id: 'doorFront',
      type: 'door',
      parentId: 'wN',
      wallId: 'wN',
      position: [2.5, 1.05, 0],
      width: 0.9144,
      height: 2.13,
      doorType: 'single-swing',
    },

    // Zones (5 wet rooms -> paginates A5.01 [4] + A5.02 [1], plus Living Room)
    zLiv: {
      id: 'zLiv',
      type: 'zone',
      parentId: 'lvl1',
      name: 'Living Room',
      polygon: [
        [0, 0],
        [6, 0],
        [6, 6],
        [0, 6],
      ],
    },
    zKit: {
      id: 'zKit',
      type: 'zone',
      parentId: 'lvl1',
      name: 'Kitchen',
      polygon: [
        [6, 0],
        [12, 0],
        [12, 5],
        [6, 5],
      ],
    },
    zMBath: {
      id: 'zMBath',
      type: 'zone',
      parentId: 'lvl1',
      name: 'Master Bathroom',
      polygon: [
        [6, 5],
        [9, 5],
        [9, 10],
        [6, 10],
      ],
    },
    zBath2: {
      id: 'zBath2',
      type: 'zone',
      parentId: 'lvl1',
      name: 'Bathroom 2',
      polygon: [
        [9, 5],
        [12, 5],
        [12, 10],
        [9, 10],
      ],
    },
    zPow: {
      id: 'zPow',
      type: 'zone',
      parentId: 'lvl1',
      name: 'Powder Room',
      polygon: [
        [0, 6],
        [3, 6],
        [3, 10],
        [0, 10],
      ],
    },
    zLaun: {
      id: 'zLaun',
      type: 'zone',
      parentId: 'lvl1',
      name: 'Laundry',
      polygon: [
        [3, 6],
        [6, 6],
        [6, 10],
        [3, 10],
      ],
    },

    // Explicit Ceiling with Stairwell Opening Hole
    clg1: {
      id: 'clg1',
      type: 'ceiling',
      parentId: 'lvl1',
      name: '1F 5/8" Type-X Gypsum Ceiling',
      height: 2.95,
      polygon: [
        [0, 0],
        [12, 0],
        [12, 10],
        [0, 10],
      ],
      holes: [
        [
          [0.8, 0.8],
          [3.6, 0.8],
          [3.6, 2.6],
          [0.8, 2.6],
        ],
      ],
    },

    // Multi-segment roof covering diverse canonical types + roof features + gutters
    rsegMain: {
      id: 'rsegMain',
      type: 'roof-segment',
      parentId: 'lvl1',
      position: [6, 0, 5],
      width: 12,
      depth: 10,
      roofType: 'gable',
      pitch: 28,
      overhang: 0.45,
    },
    rsegPorch: {
      id: 'rsegPorch',
      type: 'roof-segment',
      parentId: 'lvl1',
      position: [3, 0, -1.2],
      width: 5,
      depth: 2.4,
      roofType: 'shed',
      pitch: 14,
      overhang: 0.3,
    },
    sk1: {
      id: 'sk1',
      type: 'skylight',
      parentId: 'lvl1',
      roofSegmentId: 'rsegMain',
      name: 'Kitchen Velux Skylight',
      position: [9.0, 0, 2.5],
      width: 1.1,
      depth: 1.4,
      curbHeight: 0.15,
    },
    ch1: {
      id: 'ch1',
      type: 'chimney',
      parentId: 'lvl1',
      roofSegmentId: 'rsegMain',
      name: 'Great Room Chimney',
      position: [2.2, 0, 4.5],
      width: 0.9,
      depth: 0.9,
      height: 1.2,
      bodyShape: 'square',
      flueCount: 1,
    },
    rh1: {
      id: 'rh1',
      type: 'roof-hatch',
      parentId: 'lvl1',
      roofSegmentId: 'rsegMain',
      name: 'Service Roof Hatch',
      position: [4.5, 0, 7.2],
      width: 0.9,
      depth: 0.9,
      height: 0.35,
    },
    gutN: {
      id: 'gutN',
      type: 'gutter',
      parentId: 'lvl1',
      start: [-0.45, -0.45],
      end: [12.45, -0.45],
      sizeIn: 5,
    },
    dsNE: {
      id: 'dsNE',
      type: 'downspout',
      parentId: 'lvl1',
      position: [12.45, 0, -0.45],
      sizeIn: 3,
    },

    // RCP Electrical Luminaires, Fan, Smoke/CO, Switches & GFCI Outlets
    eLum1: { id: 'eLum1', type: 'electrical:device', parentId: 'lvl1', position: [8.0, 2.9, 2.0], deviceKind: 'luminaire', circuitNumber: 3 },
    eLum2: { id: 'eLum2', type: 'electrical:device', parentId: 'lvl1', position: [10.0, 2.9, 2.0], deviceKind: 'recessed-led', circuitNumber: 3 },
    eFan1: { id: 'eFan1', type: 'electrical:device', parentId: 'lvl1', position: [3.0, 2.9, 4.0], deviceKind: 'ceiling-fan', circuitNumber: 4 },
    eSmoke1: { id: 'eSmoke1', type: 'electrical:device', parentId: 'lvl1', position: [5.2, 2.9, 3.0], deviceKind: 'smoke-co', circuitNumber: 5 },
    eSw1: { id: 'eSw1', type: 'electrical:device', parentId: 'lvl1', position: [6.2, 1.2, 1.5], deviceKind: 'switch-1p', circuitNumber: 3 },
    eGfciKit: { id: 'eGfciKit', type: 'electrical:device', parentId: 'lvl1', position: [11.8, 1.07, 1.4], deviceKind: 'gfci', circuitNumber: 6, gfciProtected: true },

    // RCP HVAC Ceiling Diffusers & Return Grille
    hSup1: { id: 'hSup1', type: 'hvac:terminal', parentId: 'lvl1', position: [8.5, 2.92, 3.5], terminalKind: 'supply-ceiling-diffuser', roomName: 'Kitchen', designCfm: 180, neckSizeIn: 8 },
    hRet1: { id: 'hRet1', type: 'hvac:terminal', parentId: 'lvl1', position: [4.0, 2.92, 4.8], terminalKind: 'return-grille', roomName: 'Living Room', designCfm: 350, neckSizeIn: 12 },

    // Surfaces Envelope + Countertop Slabs for all 5 wet rooms
    srfEnv: {
      id: 'srfEnv',
      type: 'surfaces:assembly',
      parentId: 'lvl1',
      climateZone: '4A',
      drywallFinishLevel: 5,
      roofMaterial: 'standing-seam-metal',
    },
    csKitPerim: {
      id: 'csKitPerim',
      type: 'surfaces:counter-slab',
      parentId: 'lvl1',
      roomName: 'Kitchen',
      application: 'kitchen-counter',
      slabKind: 'quartzite-natural',
      position: [11.55, 0.914, 2.5],
      rotation: Math.PI / 2,
      lengthM: 4.2,
      depthM: 0.65,
      thicknessCm: 3,
      includeBacksplash: true,
    },
    csKitIsland: {
      id: 'csKitIsland',
      type: 'surfaces:counter-slab',
      parentId: 'lvl1',
      roomName: 'Kitchen',
      application: 'island',
      slabKind: 'quartzite-natural',
      position: [9.4, 0.914, 2.5],
      rotation: Math.PI / 2,
      lengthM: 2.8,
      depthM: 1.05,
      thicknessCm: 3,
      includeBacksplash: false,
    },
    csMBath: {
      id: 'csMBath',
      type: 'surfaces:counter-slab',
      parentId: 'lvl1',
      roomName: 'Master Bathroom',
      application: 'vanity',
      slabKind: 'carrara-marble',
      position: [7.5, 0.914, 9.6],
      rotation: 0,
      lengthM: 2.0,
      depthM: 0.56,
      thicknessCm: 3,
      includeBacksplash: true,
    },
    csBath2: {
      id: 'csBath2',
      type: 'surfaces:counter-slab',
      parentId: 'lvl1',
      roomName: 'Bathroom 2',
      application: 'vanity',
      slabKind: 'white-quartz',
      position: [10.5, 0.914, 9.6],
      rotation: 0,
      lengthM: 1.22,
      depthM: 0.56,
      thicknessCm: 3,
      includeBacksplash: false,
    },
    csPow: {
      id: 'csPow',
      type: 'surfaces:counter-slab',
      parentId: 'lvl1',
      roomName: 'Powder Room',
      application: 'vanity',
      slabKind: 'honed-limestone',
      position: [1.5, 0.914, 9.6],
      rotation: 0,
      lengthM: 0.92,
      depthM: 0.54,
      thicknessCm: 3,
      includeBacksplash: false,
    },
    csLaun: {
      id: 'csLaun',
      type: 'surfaces:counter-slab',
      parentId: 'lvl1',
      roomName: 'Laundry',
      application: 'vanity',
      slabKind: 'butcher-block',
      position: [4.5, 0.914, 9.6],
      rotation: 0,
      lengthM: 1.8,
      depthM: 0.64,
      thicknessCm: 3.5,
      includeBacksplash: true,
    },

    // Plumbing Fixtures & Kitchen Appliances
    pSinkKit: { id: 'pSinkKit', type: 'plumbing:fixture', parentId: 'lvl1', position: [11.6, 0.85, 2.5], fixtureKind: 'kitchen-sink', roomName: 'Kitchen', dfu: 2, wsfuTotal: 1.4 },
    pLavMB: { id: 'pLavMB', type: 'plumbing:fixture', parentId: 'lvl1', position: [7.5, 0.85, 9.6], fixtureKind: 'lavatory', roomName: 'Master Bathroom', dfu: 1, wsfuTotal: 1.0 },
    pTubMB: { id: 'pTubMB', type: 'plumbing:fixture', parentId: 'lvl1', position: [6.7, 0.4, 9.5], fixtureKind: 'shower', roomName: 'Master Bathroom', dfu: 2, wsfuTotal: 2.0 },
    pWcPow: { id: 'pWcPow', type: 'plumbing:fixture', parentId: 'lvl1', position: [2.4, 0.4, 9.5], fixtureKind: 'water-closet', roomName: 'Powder Room', dfu: 3, wsfuTotal: 2.5 },
    pWashLaun: { id: 'pWashLaun', type: 'plumbing:fixture', parentId: 'lvl1', position: [4.5, 0.5, 9.5], fixtureKind: 'washer', roomName: 'Laundry', dfu: 2, wsfuTotal: 2.0 },
    skuRange: {
      id: 'skuRange',
      type: 'catalog:sku-item',
      parentId: 'lvl1',
      sku: 'WOLF-DF366',
      name: '36" Dual-Fuel Range',
      roomName: 'Kitchen',
      position: [11.55, 0, 1.0],
      widthM: 0.914,
      heightM: 0.94,
      depthM: 0.72,
    },
    skuFridge: {
      id: 'skuFridge',
      type: 'catalog:sku-item',
      parentId: 'lvl1',
      sku: 'SZ-BI36S',
      name: '36" Built-In Refrigerator',
      roomName: 'Kitchen',
      position: [11.55, 0, 4.1],
      widthM: 0.914,
      heightM: 2.13,
      depthM: 0.64,
    },
  }
}

describe('Phase 3 Permit-Set Sheets (RCP A1.51+, Roof Plan A1.90, Interior Elevations A5.01+)', () => {
  test('registers A-CLNG and A-CASE AIA layers and extracts ceilings, counterSlabs, gutters, and SKU heights', () => {
    expect(CAD_LAYER_SPECS['A-CLNG'].id).toBe('A-CLNG')
    expect(CAD_LAYER_SPECS['A-CASE'].id).toBe('A-CASE')

    const model = extractBuildingModel(buildPhase3FullHomeScene())
    expect(model.levels[0]!.ceilings.length).toBe(1)
    expect(model.levels[0]!.ceilings[0]!.holes.length).toBe(1)
    expect(model.levels[0]!.ceilings[0]!.heightM).toBeCloseTo(2.95, 2)

    expect(model.trades.surfaces.counterSlabs.length).toBe(6)
    expect(model.gutters.length).toBe(2)

    const fridge = model.trades.catalogAndFurnishings.find((s) => s.sku === 'SZ-BI36S')!
    expect(fridge.widthM).toBeCloseTo(0.914, 2)
    expect(fridge.heightM).toBeCloseTo(2.13, 2)
    expect(fridge.depthM).toBeCloseTo(0.64, 2)
  })

  test('compiles A1.51 RCP, A1.90 Roof Plan, and A5.01/A5.02 Interior Elevations with SVG/PDF/DXF parity & 0 drafting-lint issues across all 5 paper sizes', () => {
    const scene = buildPhase3FullHomeScene()
    const compiled = compileDocumentSet(scene, { paperSize: 'ARCH_D' })
    const ids = compiled.sheets.map((s) => s.sheetId)

    expect(ids).toContain('A1.51')
    expect(ids).toContain('A1.90')
    expect(ids).toContain('A5.01')
    expect(ids).toContain('A5.02')

    // Verify NCS ordering: A1.01 < A1.51 < A1.90 < A2.01 < A4.01 < A5.01 < A5.02
    expect(ids.indexOf('A1.01')).toBeLessThan(ids.indexOf('A1.51'))
    expect(ids.indexOf('A1.51')).toBeLessThan(ids.indexOf('A1.90'))
    expect(ids.indexOf('A1.90')).toBeLessThan(ids.indexOf('A2.01'))
    expect(ids.indexOf('A4.01')).toBeLessThan(ids.indexOf('A5.01'))
    expect(ids.indexOf('A5.01')).toBeLessThan(ids.indexOf('A5.02'))

    // Verify RCP A1.51 contents
    const rcp = compiled.sheets.find((s) => s.sheetId === 'A1.51')!
    expect(rcp.layersUsed).toContain('A-CLNG')
    expect(rcp.layersUsed).toContain('E-LITE')
    expect(rcp.layersUsed).toContain('M-DUCT-SUPP')
    expect(rcp.layersUsed).toContain('M-DUCT-RETN')
    expect(rcp.layersUsed).toContain('A-GLAZ')
    // True RCP convention: no floor-level door swing arcs on A-DOOR
    expect(rcp.primitives.some((p) => p.layer === 'A-DOOR' && p.kind === 'arc')).toBe(false)

    // Verify Roof Plan A1.90 contents
    const roof = compiled.sheets.find((s) => s.sheetId === 'A1.90')!
    expect(roof.layersUsed).toContain('A-ROOF')
    expect(roof.layersUsed).toContain('A-GLAZ')
    expect(roof.layersUsed).toContain('M-EQPM')
    expect(roof.layersUsed).toContain('A-WALL-PATT')
    const roofTexts = roof.primitives.filter((p) => p.kind === 'text').map((p) => p.text)
    expect(roofTexts.some((t) => t.includes('SK1'))).toBe(true)
    expect(roofTexts.some((t) => t.includes('CH1'))).toBe(true)
    expect(roofTexts.some((t) => t.includes('RH1'))).toBe(true)

    // Verify Interior Elevations A5.01 & A5.02 contents
    const a501 = compiled.sheets.find((s) => s.sheetId === 'A5.01')!
    expect(a501.layersUsed).toContain('A-CASE')
    expect(a501.layersUsed).toContain('P-EQPM')
    expect(a501.layersUsed).toContain('A-GLAZ')
    expect(a501.layersUsed).toContain('A-FURN')
    expect(a501.layersUsed).toContain('E-POWR')
    expect(a501.layersUsed).toContain('A-ANNO-DIMS')

    const targets = selectInteriorElevationTargets(compiled.model)
    expect(targets.length).toBe(5)
    expect(targets[0]!.room.name).toBe('Kitchen')
    expect(targets[1]!.room.name).toBe('Master Bathroom')

    // Verify SVG, DXF & PDF serialization of new AIA layers
    const rcpSvg = renderSheetSvg(rcp)
    expect(rcpSvg).toContain('data-layer="A-CLNG"')
    const rcpDxf = exportSheetDxf(rcp)
    expect(rcpDxf).toContain('A-CLNG\n')

    const a5Svg = renderSheetSvg(a501)
    expect(a5Svg).toContain('data-layer="A-CASE"')
    const a5Dxf = exportSheetDxf(a501)
    expect(a5Dxf).toContain('A-CASE\n')

    const pdf = exportDocumentSetPdf([rcp, roof, a501])
    expect(pdf.byteLength).toBeGreaterThan(5000)

    // 0 drafting-lint findings on A1.51, A1.90, A5.01, A5.02 across all 5 paper sizes
    const papers: readonly PaperSizeId[] = ['ARCH_D', 'ARCH_C', 'ANSI_B', 'ISO_A1', 'ISO_A3']
    for (const paperSize of papers) {
      const unitSystem = paperSize.startsWith('ISO_') ? 'metric' : 'imperial'
      const c = compileDocumentSet(scene, { paperSize, unitSystem })
      for (const sid of ['A1.51', 'A1.90', 'A5.01', 'A5.02']) {
        const audit = c.draftingAudit.sheets.find((s) => s.sheetId === sid)!
        expect(audit).toBeDefined()
        expect(audit.ok).toBe(true)
      }
    }
  })

  test('renders all 7 canonical roof types on A1.90 without NaN or drafting-lint issues', () => {
    const types = ['flat', 'shed', 'gable', 'hip', 'dutch', 'mansard', 'conical'] as const
    const scene: Record<string, SceneNodeLike> = {
      lvl1: { id: 'lvl1', type: 'level', name: 'Main', level: 0, height: 2.8 },
      w1: { id: 'w1', type: 'wall', parentId: 'lvl1', start: [0, 0], end: [28, 0], height: 2.8, thickness: 0.15 },
      w2: { id: 'w2', type: 'wall', parentId: 'lvl1', start: [28, 0], end: [28, 6], height: 2.8, thickness: 0.15 },
      w3: { id: 'w3', type: 'wall', parentId: 'lvl1', start: [28, 6], end: [0, 6], height: 2.8, thickness: 0.15 },
      w4: { id: 'w4', type: 'wall', parentId: 'lvl1', start: [0, 6], end: [0, 0], height: 2.8, thickness: 0.15 },
    }
    types.forEach((rt, idx) => {
      scene[`rs_${rt}`] = {
        id: `rs_${rt}`,
        type: 'roof-segment',
        parentId: 'lvl1',
        position: [2 + idx * 4, 0, 3],
        width: 3.4,
        depth: 4.8,
        roofType: rt,
        pitch: rt === 'flat' ? 0 : 25,
        overhang: 0.3,
      }
    })

    const compiled = compileDocumentSet(scene, { paperSize: 'ARCH_D' })
    const roof = compiled.sheets.find((s) => s.sheetId === 'A1.90')!
    expect(roof).toBeDefined()
    const svg = renderSheetSvg(roof)
    expect(svg).not.toContain('NaN')
    expect(compiled.draftingAudit.sheets.find((s) => s.sheetId === 'A1.90')!.ok).toBe(true)
  })

  test('supports suppressing and forcing A1.51, A1.90, and A5.01 via SheetVisibilityFlags', () => {
    const scene = buildPhase3FullHomeScene()
    const suppressed = compileDocumentSet(scene, {
      sheets: {
        ...DEFAULT_SHEET_VISIBILITY,
        reflectedCeilingPlans: false,
        roofPlan: false,
        interiorElevations: false,
      },
    })
    expect(suppressed.sheets.some((s) => s.sheetId.startsWith('A1.5'))).toBe(false)
    expect(suppressed.sheets.some((s) => s.sheetId === 'A1.90')).toBe(false)
    expect(suppressed.sheets.some((s) => s.sheetId.startsWith('A5.'))).toBe(false)

    // Minimal single-roof scene without ceilings/counters only emits A1.51/A1.90/A5.01 when forced
    const minimal: Record<string, SceneNodeLike> = {
      lvl1: { id: 'lvl1', type: 'level', name: 'Main', level: 0, height: 2.8 },
      w1: { id: 'w1', type: 'wall', parentId: 'lvl1', start: [0, 0], end: [6, 0], height: 2.8, thickness: 0.15 },
      w2: { id: 'w2', type: 'wall', parentId: 'lvl1', start: [6, 0], end: [6, 5], height: 2.8, thickness: 0.15 },
      w3: { id: 'w3', type: 'wall', parentId: 'lvl1', start: [6, 5], end: [0, 5], height: 2.8, thickness: 0.15 },
      w4: { id: 'w4', type: 'wall', parentId: 'lvl1', start: [0, 5], end: [0, 0], height: 2.8, thickness: 0.15 },
      zKit: { id: 'zKit', type: 'zone', parentId: 'lvl1', name: 'Kitchen', polygon: [[0, 0], [6, 0], [6, 5], [0, 5]] },
      r1: { id: 'r1', type: 'roof-segment', parentId: 'lvl1', position: [3, 0, 2.5], width: 6, depth: 5, roofType: 'gable', pitch: 25 },
    }
    const autoMin = compileDocumentSet(minimal)
    expect(autoMin.sheets.some((s) => s.sheetId === 'A1.51')).toBe(false)
    expect(autoMin.sheets.some((s) => s.sheetId === 'A1.90')).toBe(false)
    expect(autoMin.sheets.some((s) => s.sheetId === 'A5.01')).toBe(false)

    const forcedMin = compileDocumentSet(minimal, {
      sheets: {
        reflectedCeilingPlans: true,
        roofPlan: true,
        interiorElevations: true,
      },
    })
    expect(forcedMin.sheets.some((s) => s.sheetId === 'A1.51')).toBe(true)
    expect(forcedMin.sheets.some((s) => s.sheetId === 'A1.90')).toBe(true)
    expect(forcedMin.sheets.some((s) => s.sheetId === 'A5.01')).toBe(true)
    // Partial override does not force unrelated optional sheets (A0.01)
    expect(forcedMin.sheets.some((s) => s.sheetId === 'A0.01')).toBe(false)

    // Spreading DEFAULT_SHEET_VISIBILITY purely to suppress sitePlan must NOT falsely force A1.51/A1.90/A5.01
    const suppressSiteOnly = compileDocumentSet(minimal, {
      sheets: { ...DEFAULT_SHEET_VISIBILITY, sitePlan: false },
    })
    expect(suppressSiteOnly.sheets.some((s) => s.sheetId === 'A1.51')).toBe(false)
    expect(suppressSiteOnly.sheets.some((s) => s.sheetId === 'A1.90')).toBe(false)
    expect(suppressSiteOnly.sheets.some((s) => s.sheetId === 'A5.01')).toBe(false)
  })

  test('seals Phase 1 /audit-fix findings across extract, RCP, Roof Plan & Interior Elevations', () => {
    const scene: Record<string, SceneNodeLike> = {
      bldg: { id: 'bldg', type: 'building', name: 'Audit Regression House' },
      lvlBase: {
        id: 'lvlBase',
        type: 'level',
        parentId: 'bldg',
        name: 'Basement',
        level: -1,
        baseElevation: -3.0,
        height: 2.6,
      },
      lvlMain: {
        id: 'lvlMain',
        type: 'level',
        parentId: 'bldg',
        name: 'Main Floor',
        level: 0,
        baseElevation: 0,
        height: 2.8,
      },
      // Basement walls + wet bar bath with negative world-Y counter & thick monolithic slab
      bw1: { id: 'bw1', type: 'wall', parentId: 'lvlBase', start: [0, 0], end: [6, 0], height: 2.6, thickness: 0.2 },
      bw2: { id: 'bw2', type: 'wall', parentId: 'lvlBase', start: [6, 0], end: [6, 4], height: 2.6, thickness: 0.2 },
      bw3: { id: 'bw3', type: 'wall', parentId: 'lvlBase', start: [6, 4], end: [0, 4], height: 2.6, thickness: 0.2 },
      bw4: { id: 'bw4', type: 'wall', parentId: 'lvlBase', start: [0, 4], end: [0, 0], height: 2.6, thickness: 0.2 },
      zBaseBath: {
        id: 'zBaseBath',
        type: 'zone',
        parentId: 'lvlBase',
        name: 'Basement Bath',
        polygon: [[0, 0], [6, 0], [6, 4], [0, 4]],
      },
      // Counter specifying thicknessM (without thicknessCm) + negative basement world Y + tall backsplash
      csBase: {
        id: 'csBase',
        type: 'surfaces:counter-slab',
        parentId: 'lvlBase',
        roomName: 'Basement Bath',
        application: 'vanity',
        position: [3.0, -2.086, 0.35],
        rotation: 0,
        lengthM: 1.5,
        depthM: 0.56,
        thicknessM: 0.06,
        includeBacksplash: true,
        backsplashHeightIn: 96, // intentionally exceeds ceiling -> must stay clamped within [topY, bsTopY]
      },
      // High transom window over vanity (sill = 2.1m > mirror top 1.96m -> mirror must still render!)
      winTransom: {
        id: 'winTransom',
        type: 'window',
        parentId: 'bw1',
        wallId: 'bw1',
        position: [3.0, 2.3, 0],
        width: 1.2,
        height: 0.35,
        windowType: 'fixed',
      },
      // Main Floor with Kitchen, empty ADU Kitchen (substring bleed test), and Master Bath sharing partition wShared
      mw1: { id: 'mw1', type: 'wall', parentId: 'lvlMain', start: [0, 0], end: [10, 0], height: 2.8, thickness: 0.2 },
      mw2: { id: 'mw2', type: 'wall', parentId: 'lvlMain', start: [10, 0], end: [10, 6], height: 2.8, thickness: 0.2 },
      mw3: { id: 'mw3', type: 'wall', parentId: 'lvlMain', start: [10, 6], end: [0, 6], height: 2.8, thickness: 0.2 },
      mw4: { id: 'mw4', type: 'wall', parentId: 'lvlMain', start: [0, 6], end: [0, 0], height: 2.8, thickness: 0.2 },
      wShared: { id: 'wShared', type: 'wall', parentId: 'lvlMain', start: [5, 0], end: [5, 6], height: 2.8, thickness: 0.14 },
      zKitMain: {
        id: 'zKitMain',
        type: 'zone',
        parentId: 'lvlMain',
        name: 'Kitchen',
        polygon: [[0, 0], [5, 0], [5, 6], [0, 6]],
      },
      zAduKitEmpty: {
        id: 'zAduKitEmpty',
        type: 'zone',
        parentId: 'lvlMain',
        name: 'ADU Kitchen',
        polygon: [[5, 0], [10, 0], [10, 6], [5, 6]],
      },
      // Kitchen counter sitting right against shared wall (x=4.65) — must NOT bleed into empty ADU Kitchen
      csKitMain: {
        id: 'csKitMain',
        type: 'surfaces:counter-slab',
        parentId: 'lvlMain',
        roomName: 'Kitchen',
        application: 'kitchen-counter',
        position: [4.65, 0.914, 3.0],
        rotation: Math.PI / 2,
        lengthM: 3.6,
        depthM: 0.65,
        thicknessM: 0.85, // extreme thick slab -> must clamp and never emit negative rect height
        includeBacksplash: true,
      },
      // Corner sink right near jamb (z=0.1) -> must clamp cleanly inside wall jambs
      pSinkCorner: {
        id: 'pSinkCorner',
        type: 'plumbing:fixture',
        parentId: 'lvlMain',
        position: [4.65, 0.85, 0.1],
        fixtureKind: 'kitchen-sink',
        roomName: 'Kitchen',
      },
      // Cantilevered cedar wood ceiling + rotated column + 45-deg skylight + transformed 3D gutter & downspout
      clgWood: {
        id: 'clgWood',
        type: 'ceiling',
        parentId: 'lvlMain',
        name: 'Cedar Wood Plank Ceiling',
        height: 2.8,
        polygon: [[-2.0, -1.5], [12.0, -1.5], [12.0, 7.5], [-2.0, 7.5]],
      },
      colRot: {
        id: 'colRot',
        type: 'column',
        parentId: 'lvlMain',
        position: [2.5, 0, 3.0],
        rotation: Math.PI / 4,
        width: 0.3,
        depth: 0.5,
      },
      r1: { id: 'r1', type: 'roof-segment', parentId: 'lvlMain', position: [5, 0, 3], width: 10, depth: 6, roofType: 'gable', pitch: 25, overhang: 0.5 },
      skRot: { id: 'skRot', type: 'skylight', parentId: 'lvlMain', roofSegmentId: 'r1', position: [9.2, 0, 5.2], width: 1.4, depth: 1.0, rotation: Math.PI / 4 },
      gut3d: {
        id: 'gut3d',
        type: 'gutter',
        parentId: 'lvlMain',
        position: [1, 2.8, -0.5],
        rotation: 0,
        start: [0, 0, 0],
        end: [8, 0, 0],
        sizeIn: 5,
      },
      dsFar: {
        id: 'dsFar',
        type: 'downspout',
        parentId: 'lvlMain',
        position: [11.5, 0, -0.6],
        sizeIn: 3,
      },
    }

    const model = extractBuildingModel(scene)
    // 1. thicknessM fallback reachable & negative basement Y preserved
    const baseCs = model.trades.surfaces.counterSlabs.find((c) => c.id === 'csBase')!
    expect(baseCs.thicknessM).toBeCloseTo(0.06, 3)
    expect(baseCs.position[1]).toBeCloseTo(-2.086, 3)

    // 2. Host position + 3D Vec3 start/end applied on gutter
    const g = model.gutters.find((x) => x.id === 'gut3d')!
    expect(g.start[0]).toBeCloseTo(1, 2)
    expect(g.start[1]).toBeCloseTo(-0.5, 2)
    expect(g.end[0]).toBeCloseTo(9, 2)

    // 3. Explicit ceiling finish propagated to room.ceilingFinish (A4 / RCP parity)
    const kitRoom = model.levels.find((l) => l.id === 'lvlMain')!.rooms.find((r) => r.name === 'Kitchen')!
    expect(kitRoom.ceilingFinish).toBe('Wood Plank')

    // 4. Zero cross-room bleed: empty 'ADU Kitchen' does NOT steal 'Kitchen' counter/sink
    const targets = selectInteriorElevationTargets(model)
    expect(targets.map((t) => t.room.name)).toContain('Kitchen')
    expect(targets.map((t) => t.room.name)).toContain('Basement Bath')
    expect(targets.map((t) => t.room.name)).not.toContain('ADU Kitchen')

    // 5. Compile on compact ANSI_B with aggressive fixed preset -> 0 negative rect heights & 0 drafting-lint overflows
    const compiled = compileDocumentSet(scene, { paperSize: 'ANSI_B', scalePreset: '1/2"=1\'-0"' })
    for (const sid of ['A1.51', 'A1.90', 'A5.01']) {
      const sh = compiled.sheets.find((s) => s.sheetId === sid)!
      expect(sh).toBeDefined()
      for (const pr of sh.primitives) {
        if (pr.kind === 'rect') {
          expect(pr.width).toBeGreaterThanOrEqual(0)
          expect(pr.height).toBeGreaterThanOrEqual(0)
        }
      }
      expect(compiled.draftingAudit.sheets.find((a) => a.sheetId === sid)!.ok).toBe(true)
    }

    // 6. Rotated column rendered as closed polyline on RCP A1.51
    const rcp = compiled.sheets.find((s) => s.sheetId === 'A1.51')!
    expect(rcp.primitives.some((p) => p.layer === 'A-WALL-PATT' && p.kind === 'polyline' && p.points.length === 4)).toBe(true)

    // 7. Vanity mirror actually renders beneath high transom window even over full-height slab backsplash (`AF-P4-09`)
    const a501 = compiled.sheets.find((s) => s.sheetId === 'A5.01')!
    expect(a501.primitives.some((p) => p.layer === 'A-CASE' && p.kind === 'rect' && p.fill === '#e0f2fe')).toBe(true)

    // 8. Duplicate normalized room names ('Bathroom' vs 'Restroom') on same level never cross-bleed (`AF-P4-08`)
    const dupScene: Record<string, SceneNodeLike> = {
      lvl1: { id: 'lvl1', type: 'level', name: 'Main', level: 0, height: 2.8 },
      w1: { id: 'w1', type: 'wall', parentId: 'lvl1', start: [0, 0], end: [6, 0], height: 2.8, thickness: 0.15 },
      w2: { id: 'w2', type: 'wall', parentId: 'lvl1', start: [6, 0], end: [6, 4], height: 2.8, thickness: 0.15 },
      w3: { id: 'w3', type: 'wall', parentId: 'lvl1', start: [6, 4], end: [0, 4], height: 2.8, thickness: 0.15 },
      w4: { id: 'w4', type: 'wall', parentId: 'lvl1', start: [0, 4], end: [0, 0], height: 2.8, thickness: 0.15 },
      wMid: { id: 'wMid', type: 'wall', parentId: 'lvl1', start: [3, 0], end: [3, 4], height: 2.8, thickness: 0.14 },
      zA: { id: 'zA', type: 'zone', parentId: 'lvl1', name: 'Bathroom', polygon: [[0, 0], [3, 0], [3, 4], [0, 4]] },
      zB: { id: 'zB', type: 'zone', parentId: 'lvl1', name: 'Restroom', polygon: [[3, 0], [6, 0], [6, 4], [3, 4]] },
      vanA: { id: 'vanA', type: 'surfaces:counter-slab', parentId: 'lvl1', roomName: 'Bathroom', application: 'vanity', position: [1.5, 0.914, 0.35], lengthM: 1.2, depthM: 0.55 },
      // Downspout with omitted position falling back to start (`AF-P4-05`)
      dsStartOnly: { id: 'dsStartOnly', type: 'downspout', parentId: 'lvl1', start: [6.2, 4.2], sizeIn: 3 },
      // Exterior soffit luminaire far east of walls -> clipped cleanly to planViewport on RCP (`AF-P4-02`)
      clg1: { id: 'clg1', type: 'ceiling', parentId: 'lvl1', name: 'Gyp', height: 2.8, polygon: [[0, 0], [6, 0], [6, 4], [0, 4]] },
      eFar: { id: 'eFar', type: 'electrical:device', parentId: 'lvl1', position: [25, 2.7, 2], deviceKind: 'luminaire' },
    }
    const dupModel = extractBuildingModel(dupScene)
    const dupTargets = selectInteriorElevationTargets(dupModel)
    expect(dupTargets.map((t) => t.room.name)).toEqual(['Bathroom'])
    expect(dupModel.gutters.find((g) => g.id === 'dsStartOnly')!.position[0]).toBeCloseTo(6.2, 2)
    const dupCompiled = compileDocumentSet(dupScene, { paperSize: 'ANSI_B' })
    expect(dupCompiled.draftingAudit.sheets.find((s) => s.sheetId === 'A1.51')!.ok).toBe(true)
  })

  test('seals Round 2 /audit-fix findings across UI store sync, RCP/Roof fixed-scale fallback, short walls, corner SKUs & low-ceiling showers', () => {
    // 1. Store-level syncSceneConfigKey clears stale overrides even across panel unmount/remount (`R2-UI-01`)
    useDocsUi.setState({
      lastSceneSyncKey: null,
      unitSystemOverride: null,
      paperSizeOverride: null,
      scalePresetOverride: null,
    })
    useDocsUi.getState().syncSceneConfigKey('lvl1|docset1:imperial:ARCH_D:auto')
    useDocsUi.getState().setUnitSystemOverride('metric')
    useDocsUi.getState().setPaperSizeOverride('ISO_A1')
    expect(useDocsUi.getState().unitSystemOverride).toBe('metric')
    // Same key keeps user overrides intact
    useDocsUi.getState().syncSceneConfigKey('lvl1|docset1:imperial:ARCH_D:auto')
    expect(useDocsUi.getState().unitSystemOverride).toBe('metric')
    // Different scene/chat-updated key clears stale overrides
    useDocsUi.getState().syncSceneConfigKey('lvl1|docset1:imperial:ARCH_C:auto')
    expect(useDocsUi.getState().unitSystemOverride).toBeNull()
    expect(useDocsUi.getState().paperSizeOverride).toBeNull()

    // 2. Short 0.90m powder room wall keeps true 0.90m dimension (not stretched to 1.20m), corner fridge clips cleanly,
    //    low 2.10m ceiling shower at 1:200 stays below clgY, 6-vertex orthogonal ceiling hole keeps void X, and fixed 1/2"=1'-0" falls back cleanly on ANSI_B
    const edgeScene: Record<string, SceneNodeLike> = {
      lvl1: { id: 'lvl1', type: 'level', name: 'Main', level: 0, height: 2.1 },
      w1: { id: 'w1', type: 'wall', parentId: 'lvl1', start: [0, 0], end: [0.9, 0], height: 2.1, thickness: 0.14 },
      w2: { id: 'w2', type: 'wall', parentId: 'lvl1', start: [0.9, 0], end: [0.9, 2.0], height: 2.1, thickness: 0.14 },
      w3: { id: 'w3', type: 'wall', parentId: 'lvl1', start: [0.9, 2.0], end: [0, 2.0], height: 2.1, thickness: 0.14 },
      w4: { id: 'w4', type: 'wall', parentId: 'lvl1', start: [0, 2.0], end: [0, 0], height: 2.1, thickness: 0.14 },
      zPow: {
        id: 'zPow',
        type: 'zone',
        parentId: 'lvl1',
        name: 'Powder Room',
        polygon: [[0, 0], [0.9, 0], [0.9, 2.0], [0, 2.0]],
        ceilingHeight: 2.1,
      },
      // Place vanity flush on 0.90m North wall so 0.90m wall wins as feature wall
      csPowShort: {
        id: 'csPowShort',
        type: 'surfaces:counter-slab',
        parentId: 'lvl1',
        roomName: 'Powder Room',
        application: 'vanity',
        position: [0.45, 0.914, 0.25],
        rotation: 0,
        lengthM: 0.75,
        depthM: 0.45,
        includeBacksplash: false,
        backsplashHeightIn: 12,
      },
      pShowerLow: {
        id: 'pShowerLow',
        type: 'plumbing:fixture',
        parentId: 'lvl1',
        position: [0.45, 0.4, 0.3],
        fixtureKind: 'shower',
        roomName: 'Powder Room',
      },
      // 6-vertex orthogonal ceiling hole (collinear mid-edge vertices) -> void X-cross must still render
      clg6: {
        id: 'clg6',
        type: 'ceiling',
        parentId: 'lvl1',
        name: 'Gyp',
        height: 2.1,
        polygon: [[0, 0], [8, 0], [8, 6], [0, 6]],
        holes: [[[2, 1], [4, 1], [6, 1], [6, 3], [4, 3], [2, 3]]],
      },
      r1: { id: 'r1', type: 'roof-segment', parentId: 'lvl1', position: [4, 0, 3], width: 8, depth: 6, roofType: 'gable', pitch: 25 },
      r2: { id: 'r2', type: 'roof-segment', parentId: 'lvl1', position: [10, 0, 3], width: 4, depth: 4, roofType: 'hip', pitch: 25 },
    }

    const compiledMetric = compileDocumentSet(edgeScene, {
      unitSystem: 'metric',
      paperSize: 'ISO_A3',
      scalePreset: '1:200',
    })
    const a5 = compiledMetric.sheets.find((s) => s.sheetId === 'A5.01')!
    expect(a5).toBeDefined()
    const dimTexts = a5.primitives.flatMap((p) => (p.kind === 'text' && p.layer === 'A-ANNO-DIMS' ? [p.text] : []))
    expect(dimTexts).toContain('0.90 m')
    expect(dimTexts).not.toContain('1.20 m')

    // Showerhead circle must stay below ceiling datum line (`cy - r >= clgY`)
    const clgLine = a5.primitives.find((p) => p.kind === 'line' && p.layer === 'A-CLNG')!
    const showerCircles = a5.primitives.filter((p) => p.kind === 'circle' && p.layer === 'P-EQPM')
    expect(showerCircles.length).toBeGreaterThanOrEqual(2)
    for (const c of showerCircles) {
      if (c.kind === 'circle' && clgLine.kind === 'line') {
        expect(c.cy - c.r).toBeGreaterThanOrEqual(clgLine.y1)
      }
    }

    // 6-vertex orthogonal ceiling void hole renders 2 dashed X lines on A-CLNG inside the plan viewport (+ 1 in legend)
    const rcp = compiledMetric.sheets.find((s) => s.sheetId === 'A1.51')!
    const planVoidDiags = rcp.primitives.filter(
      (p) => p.kind === 'line' && p.layer === 'A-CLNG' && p.lineStyle === 'dashed' && p.x1 < rcp.widthMm * 0.65,
    )
    expect(planVoidDiags.length).toBe(2)

    // Oversized fixed scale preset (1/2"=1'-0") on compact ANSI_B falls back to auto-fit on A1.51 & A1.90 with 0 overflows
    const compiledFixed = compileDocumentSet(edgeScene, {
      unitSystem: 'imperial',
      paperSize: 'ANSI_B',
      scalePreset: '1/2"=1\'-0"',
    })
    expect(compiledFixed.draftingAudit.sheets.find((s) => s.sheetId === 'A1.51')!.ok).toBe(true)
    expect(compiledFixed.draftingAudit.sheets.find((s) => s.sheetId === 'A1.90')!.ok).toBe(true)
  })

  test('compiles external multi-plugin scenes provided via PASCAL_DOCS_TEST_SCENES cleanly (0 NaN, 0 drafting errors)', () => {
    const rawPaths = (process.env.PASCAL_DOCS_TEST_SCENES ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    for (const p of rawPaths) {
      if (!fs.existsSync(p)) continue
      const raw = JSON.parse(fs.readFileSync(p, 'utf8')) as { nodes?: Record<string, SceneNodeLike> }
      const compiled = compileDocumentSet(raw.nodes ?? (raw as unknown as Record<string, SceneNodeLike>), {
        paperSize: 'ARCH_D',
      })
      const phase3Sheets = compiled.sheets.filter(
        (s) => s.sheetId.startsWith('A1.5') || s.sheetId === 'A1.90' || s.sheetId.startsWith('A5.'),
      )
      expect(phase3Sheets.length).toBeGreaterThanOrEqual(3)
      for (const sh of phase3Sheets) {
        const svg = renderSheetSvg(sh)
        expect(svg).not.toContain('NaN')
        const audit = compiled.draftingAudit.sheets.find((a) => a.sheetId === sh.sheetId)!
        expect(audit.ok).toBe(true)
      }
    }
  })
})
