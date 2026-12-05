import { describe, expect, test } from 'bun:test'
import { createBomLine, mergePascalBoms } from '@kruschdev/pascal-mep-kernel/bom'
import {
  CAD_LAYER_SPECS,
  compileDocumentSet,
  DEFAULT_SHEET_VISIBILITY,
  exportDocumentSetPdf,
  exportSceneToIfc4,
  exportSheetDxf,
  extractBuildingModel,
  importIfc4ToScene,
  renderSheetSvg,
  type PaperSizeId,
  type SceneNodeLike,
} from '../docs/index'

function makePermitShowcaseScene(): Record<string, SceneNodeLike> {
  return {
    site1: {
      id: 'site1',
      type: 'site',
      name: '742 Evergreen Terrace',
      parentId: null,
      visible: true,
      zone: 'RS-60',
      parcel: { apn: '5009-012-034' },
      polygon: {
        type: 'polygon',
        points: [
          [-10, -14],
          [10, -14],
          [10, 14],
          [-10, 14],
        ],
      } as unknown as SceneNodeLike['polygon'],
      setbacks: { front: 6.096, rear: 4.572, side: 1.829 },
    },
    bldg1: { id: 'bldg1', type: 'building', name: 'Main Residence', parentId: 'site1', visible: true },
    lvl1: {
      id: 'lvl1',
      type: 'level',
      name: 'First Floor',
      level: 0,
      baseElevation: 0,
      height: 3.0,
      parentId: 'bldg1',
      visible: true,
    },
    w1: { id: 'w1', type: 'wall', parentId: 'lvl1', start: [-6, -5], end: [6, -5], height: 3.0, thickness: 0.2, frontSide: 'exterior' },
    w2: { id: 'w2', type: 'wall', parentId: 'lvl1', start: [6, -5], end: [6, 5], height: 3.0, thickness: 0.2, frontSide: 'exterior' },
    w3: { id: 'w3', type: 'wall', parentId: 'lvl1', start: [6, 5], end: [-6, 5], height: 3.0, thickness: 0.2, frontSide: 'exterior' },
    w4: { id: 'w4', type: 'wall', parentId: 'lvl1', start: [-6, 5], end: [-6, -5], height: 3.0, thickness: 0.2, frontSide: 'exterior' },
    w5: { id: 'w5', type: 'wall', parentId: 'lvl1', start: [0, -5], end: [0, 5], height: 3.0, thickness: 0.14 },
    // Diverse door types (including duplicate single-swing to test deduplication)
    d1: { id: 'd1', type: 'door', parentId: 'w3', wallId: 'w3', position: [2.2, 1.07, 0], width: 0.914, height: 2.134, doorType: 'single-swing' },
    d2: { id: 'd2', type: 'door', parentId: 'w5', wallId: 'w5', position: [3.0, 1.07, 0], width: 0.914, height: 2.134, doorType: 'single-swing' },
    d3: { id: 'd3', type: 'door', parentId: 'w1', wallId: 'w1', position: [3.0, 1.07, 0], width: 1.829, height: 2.134, doorType: 'french', leafCount: 2 },
    d4: { id: 'd4', type: 'door', parentId: 'w2', wallId: 'w2', position: [5.0, 1.07, 0], width: 2.438, height: 2.134, doorType: 'sliding', leafCount: 2 },
    d5: { id: 'd5', type: 'door', parentId: 'w3', wallId: 'w3', position: [9.0, 1.07, 0], width: 2.743, height: 2.134, doorType: 'garage-sectional' },
    d6: { id: 'd6', type: 'door', parentId: 'w5', wallId: 'w5', position: [7.0, 1.07, 0], width: 0.813, height: 2.032, doorType: 'pocket' },
    // Diverse window types
    win1: { id: 'win1', type: 'window', parentId: 'w3', wallId: 'w3', position: [4.5, 1.4, 0], width: 1.219, height: 1.524, windowType: 'double-hung' },
    win2: { id: 'win2', type: 'window', parentId: 'w4', wallId: 'w4', position: [5.0, 1.4, 0], width: 1.524, height: 1.219, windowType: 'casement', columnRatios: [0.5, 0.5] },
    win3: { id: 'win3', type: 'window', parentId: 'w1', wallId: 'w1', position: [9.0, 1.4, 0], width: 1.829, height: 1.219, windowType: 'sliding', columnRatios: [0.5, 0.5] },
    win4: { id: 'win4', type: 'window', parentId: 'w2', wallId: 'w2', position: [2.0, 1.8, 0], width: 1.219, height: 0.61, windowType: 'awning' },
    win5: { id: 'win5', type: 'window', parentId: 'w4', wallId: 'w4', position: [2.0, 1.4, 0], width: 1.219, height: 1.524, windowType: 'fixed' },
    z1: { id: 'z1', type: 'zone', parentId: 'lvl1', name: 'Great Room', polygon: [[-6, -5], [0, -5], [0, 5], [-6, 5]], ceilingHeight: 3.0 },
    z2: { id: 'z2', type: 'zone', parentId: 'lvl1', name: 'Primary Bedroom', polygon: [[0, -5], [6, -5], [6, 5], [0, 5]], ceilingHeight: 3.0 },
    driveway: {
      id: 'driveway',
      type: 'slab',
      parentId: 'lvl1',
      name: 'Concrete Driveway',
      polygon: [[1.5, 5.2], [5.8, 5.2], [5.8, 13.8], [1.5, 13.8]],
      elevation: -0.05,
      thickness: 0.12,
    },
    fence1: { id: 'fence1', type: 'fence', parentId: 'lvl1', name: 'West Perimeter Fence', start: [-9.8, -13.8], end: [-9.8, 10], height: 1.8 },
    balconyRail: { id: 'balconyRail', type: 'fence', parentId: 'lvl1', name: 'Upper Balcony Guardrail', start: [-2, 5.2], end: [2, 5.2], height: 1.07 },
    roof1: { id: 'roof1', type: 'roof', parentId: 'lvl1', position: [0, 0, 0], rotation: 0 },
    rseg1: {
      id: 'rseg1',
      type: 'roof-segment',
      parentId: 'roof1',
      roofType: 'gable',
      position: [0, 3.0, 0],
      rotation: 0,
      width: 12.6,
      depth: 10.6,
      pitch: 26.5,
      overhang: 0.45,
      deckThickness: 0.22,
    },
    sky1: {
      id: 'sky1',
      type: 'skylight',
      parentId: 'rseg1',
      roofSegmentId: 'rseg1',
      name: 'Great Room Skylight',
      position: [-3.0, 0, -0.7],
      width: 1.2,
      height: 1.5,
      skylightType: 'flat',
      curb: true,
      curbHeight: 0.12,
    },
    sky2: {
      id: 'sky2',
      type: 'skylight',
      parentId: 'rseg1',
      roofSegmentId: 'rseg1',
      name: 'Entry Roof Lantern',
      position: [2.5, 0, -0.7],
      width: 1.4,
      height: 1.4,
      skylightType: 'lantern',
      curb: true,
      curbHeight: 0.16,
      lanternHeight: 0.5,
    },
    ch1: {
      id: 'ch1',
      type: 'chimney',
      parentId: 'rseg1',
      roofSegmentId: 'rseg1',
      name: 'Hearth Chimney',
      position: [-4.5, 0, -0.6],
      width: 0.8,
      depth: 0.8,
      heightAboveRidge: 0.9,
      flueCount: 2,
      cap: true,
    },
    hatch1: {
      id: 'hatch1',
      type: 'roof-hatch',
      parentId: 'rseg1',
      roofSegmentId: 'rseg1',
      name: 'Mech Roof Access Hatch',
      position: [4.2, 0, -0.7],
      width: 0.9,
      depth: 0.9,
      height: 0.45,
    },
    vent1: {
      id: 'vent1',
      type: 'box-vent',
      parentId: 'rseg1',
      roofSegmentId: 'rseg1',
      name: 'Attic Exhaust Vent',
      position: [0.5, 0, -2.0],
      width: 0.4,
      depth: 0.4,
      height: 0.18,
    },
  }
}

describe('Phase 2 Permit-Set Upgrades (Site Plan A0.01, A4.01 Legends, Roof Features + IFC4)', () => {
  test('registers C-PROP, C-PROP-SETB & C-SITE AIA layers and emits A0.01 Site Plan with exact coverage, FAR & setbacks', () => {
    expect(CAD_LAYER_SPECS['C-PROP'].defaultStyle).toBe('center')
    expect(CAD_LAYER_SPECS['C-PROP-SETB'].defaultStyle).toBe('dashed')
    expect(CAD_LAYER_SPECS['C-SITE'].defaultStyle).toBe('solid')

    const scene = makePermitShowcaseScene()
    const compiled = compileDocumentSet(scene, { paperSize: 'ARCH_D' })
    const ids = compiled.sheets.map((s) => s.sheetId)
    expect(ids[0]).toBe('G0.01')
    expect(ids[1]).toBe('A0.01')
    expect(ids[2]).toBe('A1.01')

    const site = compiled.model.site!
    expect(site).not.toBeNull()
    expect(site.areaM2).toBeCloseTo(560, 1) // 20m x 28m
    expect(site.buildingFootprintM2).toBeCloseTo(120, 1) // 12m x 10m
    expect(site.lotCoveragePct).toBeCloseTo((120 / 560) * 100, 1)
    expect(site.far).toBeCloseTo(120 / 560, 2)
    expect(site.setbackPolygon.length).toBe(4)
    expect(site.providedSetbacksM.front).toBeCloseTo(9.0, 1)
    expect(site.providedSetbacksM.rear).toBeCloseTo(9.0, 1)
    expect(site.providedSetbacksM.left).toBeCloseTo(4.0, 1)
    expect(site.providedSetbacksM.right).toBeCloseTo(4.0, 1)
    // West Perimeter Fence is ground-level; Balcony Guardrail is excluded from ground-level site fences
    expect(site.fences.filter((f) => f.isGroundLevel).map((f) => f.id)).toEqual(['fence1'])

    const a0 = compiled.sheets.find((s) => s.sheetId === 'A0.01')!
    expect(a0.layersUsed).toContain('C-PROP')
    expect(a0.layersUsed).toContain('C-PROP-SETB')
    expect(a0.layersUsed).toContain('C-SITE')

    // Vector exporters (SVG, PDF, DXF) serialize A0.01 cleanly with civil layers
    const svg = renderSheetSvg(a0)
    expect(svg).toContain('data-layer="C-PROP"')
    expect(svg).toContain('data-layer="C-PROP-SETB"')
    const dxf = exportSheetDxf(a0)
    expect(dxf).toContain('C-PROP\n')
    expect(dxf).toContain('C-PROP-SETB\n')
    const pdf = exportDocumentSetPdf([a0])
    expect(pdf.byteLength).toBeGreaterThan(2000)

    // Verify 0 drafting-lint issues on A0.01 & A4.01 across all 5 paper formats
    const papers: readonly PaperSizeId[] = ['ARCH_D', 'ARCH_C', 'ANSI_B', 'ISO_A1', 'ISO_A3']
    for (const paperSize of papers) {
      const c = compileDocumentSet(scene, { paperSize })
      const a0Audit = c.draftingAudit.sheets.find((s) => s.sheetId === 'A0.01')!
      const a4Audit = c.draftingAudit.sheets.find((s) => s.sheetId === 'A4.01')!
      expect(a0Audit.ok).toBe(true)
      expect(a4Audit.ok).toBe(true)
    }
  })

  test('supports suppressing A0.01 via sheets.sitePlan=false, forcing synthetic A0.01 via override, and irregular trapezoidal lots', () => {
    const scene = makePermitShowcaseScene()
    const suppressed = compileDocumentSet(scene, {
      sheets: { ...DEFAULT_SHEET_VISIBILITY, sitePlan: false },
    })
    expect(suppressed.sheets.some((s) => s.sheetId === 'A0.01')).toBe(false)

    // Minimal parcel-less scene does not auto-emit A0.01, unless explicitly requested via configOverrides
    const bareScene: Record<string, SceneNodeLike> = {
      lvl1: { id: 'lvl1', type: 'level', name: 'Main', level: 0, height: 2.8 },
      w1: { id: 'w1', type: 'wall', parentId: 'lvl1', start: [0, 0], end: [8, 0], height: 2.8, thickness: 0.15 },
      w2: { id: 'w2', type: 'wall', parentId: 'lvl1', start: [8, 0], end: [8, 6], height: 2.8, thickness: 0.15 },
      w3: { id: 'w3', type: 'wall', parentId: 'lvl1', start: [8, 6], end: [0, 6], height: 2.8, thickness: 0.15 },
      w4: { id: 'w4', type: 'wall', parentId: 'lvl1', start: [0, 6], end: [0, 0], height: 2.8, thickness: 0.15 },
    }
    expect(compileDocumentSet(bareScene).sheets.some((s) => s.sheetId === 'A0.01')).toBe(false)
    const forced = compileDocumentSet(bareScene, {
      sheets: { ...DEFAULT_SHEET_VISIBILITY, sitePlan: true },
    })
    expect(forced.sheets.some((s) => s.sheetId === 'A0.01')).toBe(true)

    // Irregular trapezoidal parcel clips inward setbacks cleanly via Sutherland-Hodgman
    const trapScene: Record<string, SceneNodeLike> = {
      ...bareScene,
      siteTrap: {
        id: 'siteTrap',
        type: 'site',
        name: 'Trapezoid Lot',
        polygon: [
          [-6, -8],
          [16, -6],
          [18, 16],
          [-8, 14],
        ],
        setbacks: { front: 5, rear: 4, side: 2 },
      },
    }
    const trapModel = extractBuildingModel(trapScene)
    expect(trapModel.site).not.toBeNull()
    expect(trapModel.site!.setbackPolygon.length).toBe(4)
    expect(trapModel.site!.areaM2).toBeGreaterThan(400)
  })

  test('renders deduplicated Graphical Door & Window Elevation Legends on A4.01 across all opening variants', () => {
    const scene = makePermitShowcaseScene()
    const compiled = compileDocumentSet(scene, { paperSize: 'ARCH_D' })
    const a4 = compiled.sheets.find((s) => s.sheetId === 'A4.01')!

    const texts = a4.primitives.filter((p) => p.kind === 'text').map((p) => p.text)
    // 6 doors deduplicated to 5 distinct types (d1 & d2 share single-swing 3'-0" x 7'-0")
    expect(texts.some((t) => t.startsWith('DOOR ELEVATION LEGEND (5 TYPES)'))).toBe(true)
    // 5 distinct window types
    expect(texts.some((t) => t.startsWith('WINDOW ELEVATION LEGEND (5 TYPES)'))).toBe(true)
    expect(a4.layersUsed).toContain('A-DOOR')
    expect(a4.layersUsed).toContain('A-GLAZ')
    // Graphic primitives emitted for doors & windows on A4.01
    expect(a4.primitives.filter((p) => p.layer === 'A-DOOR').length).toBeGreaterThan(15)
    expect(a4.primitives.filter((p) => p.layer === 'A-GLAZ').length).toBeGreaterThan(15)
  })

  test('extracts and projects roof skylights, chimneys & mechanical roof hatches across A1.01, A2.01 & A3.01 (including rotated roofs)', () => {
    const scene = makePermitShowcaseScene()
    const compiled = compileDocumentSet(scene, { paperSize: 'ARCH_D' })
    const feats = compiled.model.allRoofFeatures
    expect(feats.length).toBe(5)
    expect(feats.map((f) => f.kind)).toEqual(['skylight', 'skylight', 'chimney', 'roof-hatch', 'roof-vent'])
    expect(feats.map((f) => f.mark)).toEqual(['SK1', 'SK2', 'CH1', 'RH1', 'RV1'])

    // Verify lantern skylight rises higher than flat skylight and chimney rises above roof ridge
    const sk1 = feats.find((f) => f.mark === 'SK1')!
    const sk2 = feats.find((f) => f.mark === 'SK2')!
    const ch1 = feats.find((f) => f.mark === 'CH1')!
    expect(sk2.heightM).toBeGreaterThan(sk1.heightM)
    expect(ch1.topYM).toBeGreaterThan(sk2.topYM)

    // Verify marks appear on A1.01 floorplan & A3.01 cross-section, and elevation has roof feature graphics
    const a1Texts = compiled.sheets.find((s) => s.sheetId === 'A1.01')!.primitives
      .filter((p) => p.kind === 'text')
      .map((p) => p.text)
    expect(a1Texts).toContain('SK1')
    expect(a1Texts).toContain('SK2')
    expect(a1Texts).toContain('CH1')
    expect(a1Texts).toContain('RH1')

    const a3Texts = compiled.sheets.find((s) => s.sheetId === 'A3.01')!.primitives
      .filter((p) => p.kind === 'text')
      .map((p) => p.text)
    expect(a3Texts).toContain('SK1')
    expect(a3Texts).toContain('CH1')

    // Verify 90-deg rotated roof-segment transforms local [lx, 0, lz] to world [cx + lz, cz - lx]
    const rotatedScene: Record<string, SceneNodeLike> = {
      lvl1: { id: 'lvl1', type: 'level', name: 'L1', level: 0, height: 3.0 },
      w1: { id: 'w1', type: 'wall', parentId: 'lvl1', start: [0, 0], end: [6, 0], height: 3.0, thickness: 0.2 },
      w2: { id: 'w2', type: 'wall', parentId: 'lvl1', start: [6, 0], end: [6, 6], height: 3.0, thickness: 0.2 },
      w3: { id: 'w3', type: 'wall', parentId: 'lvl1', start: [6, 6], end: [0, 6], height: 3.0, thickness: 0.2 },
      w4: { id: 'w4', type: 'wall', parentId: 'lvl1', start: [0, 6], end: [0, 0], height: 3.0, thickness: 0.2 },
      roof1: { id: 'roof1', type: 'roof', parentId: 'lvl1', position: [0, 0, 0], rotation: 0 },
      rseg: {
        id: 'rseg',
        type: 'roof-segment',
        parentId: 'roof1',
        roofType: 'gable',
        position: [3, 3.0, 3],
        rotation: Math.PI / 2,
        width: 6,
        depth: 6,
        pitch: 25,
      },
      chRot: {
        id: 'chRot',
        type: 'chimney',
        parentId: 'rseg',
        roofSegmentId: 'rseg',
        position: [0.5, 0, 2.0],
        width: 0.65,
        depth: 0.65,
        heightAboveRidge: 0.6,
      },
    }
    const rotModel = extractBuildingModel(rotatedScene)
    expect(rotModel.allRoofFeatures.length).toBe(1)
    expect(rotModel.allRoofFeatures[0]!.worldX).toBeCloseTo(5.0, 3) // 3 + 0.5*0 + 2.0*1
    expect(rotModel.allRoofFeatures[0]!.worldZ).toBeCloseTo(2.5, 3) // 3 - 0.5*1 + 2.0*0
  })

  test('losslessly round-trips site parcel/setbacks, skylights, chimneys & roof hatches through IFC4 STEP and imports external M_Skylight IFCWINDOWs', () => {
    const scene = makePermitShowcaseScene()
    const exported = exportSceneToIfc4(scene, { projectName: 'Permit Showcase' })
    expect(exported.stats.skylights).toBe(2)
    expect(exported.stats.chimneys).toBe(1)
    expect(exported.stats.roofFeatures).toBe(2)
    expect(exported.ifc).toContain('.SKYLIGHT.')
    expect(exported.ifc).toContain('IFCCHIMNEY(')
    expect(exported.ifc).toContain('Pset_PascalSite')
    expect(exported.ifc).toContain('Pset_PascalSkylight')
    expect(exported.ifc).toContain('Pset_PascalChimney')
    expect(exported.ifc).toContain('Pset_PascalRoofFeature')

    const imported = importIfc4ToScene(exported.ifc)
    expect(imported.warnings).toEqual([])
    expect(imported.stats.skylights).toBe(2)
    expect(imported.stats.chimneys).toBe(1)
    expect(imported.stats.roofFeatures).toBe(2)

    const rtCompiled = compileDocumentSet(imported.nodes as unknown as Record<string, SceneNodeLike>)
    expect(rtCompiled.sheets.some((s) => s.sheetId === 'A0.01')).toBe(true)
    expect(rtCompiled.model.site?.areaM2).toBeCloseTo(560, 1)
    expect(rtCompiled.model.site?.setbacks?.front).toBeCloseTo(6.096, 2)
    expect(rtCompiled.model.allRoofFeatures.length).toBe(5)

    // External Revit-style IFC2x3 file with unhosted `M_Skylight` IFCWINDOW imports cleanly without warnings
    const extRevitIfc = [
      'ISO-10303-21;',
      'HEADER;',
      "FILE_DESCRIPTION(('ViewDefinition [CoordinationView]'),'2;1');",
      "FILE_NAME('revit-skylight.ifc','2026-12-04T00:00:00',('Test Architect'),('Test Org'),'IfcOpenShell','Revit','');",
      "FILE_SCHEMA(('IFC2X3'));",
      'ENDSEC;',
      'DATA;',
      '#1= IFCPERSON($,\'Test\',$,$,$,$,$,$);',
      '#2= IFCORGANIZATION($,\'Org\',$,$,$);',
      '#3= IFCPERSONANDORGANIZATION(#1,#2,$);',
      '#4= IFCAPPLICATION(#2,\'1.0\',\'Revit\',\'REVIT\');',
      '#5= IFCOWNERHISTORY(#3,#4,$,.ADDED.,$,$,$,0);',
      '#6= IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);',
      '#7= IFCUNITASSIGNMENT((#6));',
      '#8= IFCCARTESIANPOINT((0.,0.,0.));',
      '#9= IFCDIRECTION((0.,0.,1.));',
      '#10= IFCDIRECTION((1.,0.,0.));',
      '#11= IFCAXIS2PLACEMENT3D(#8,#9,#10);',
      '#12= IFCGEOMETRICREPRESENTATIONCONTEXT($,\'Model\',3,1.E-05,#11,$);',
      '#13= IFCPROJECT(\'0000000000000000000001\',#5,\'Revit Skylight\',$,$,$,$,(#12),#7);',
      '#14= IFCLOCALPLACEMENT($,#11);',
      '#15= IFCSITE(\'0000000000000000000002\',#5,\'Site\',$,$,#14,$,$,.ELEMENT.,$,$,$,$,$);',
      '#16= IFCBUILDING(\'0000000000000000000003\',#5,\'House\',$,$,#14,$,$,.ELEMENT.,$,$,$);',
      '#17= IFCBUILDINGSTOREY(\'0000000000000000000004\',#5,\'Roof\',$,$,#14,$,$,.ELEMENT.,3.);',
      '#18= IFCRELAGGREGATES(\'0000000000000000000005\',#5,$,$,#13,(#15));',
      '#19= IFCRELAGGREGATES(\'0000000000000000000006\',#5,$,$,#15,(#16));',
      '#20= IFCRELAGGREGATES(\'0000000000000000000007\',#5,$,$,#16,(#17));',
      '#21= IFCCARTESIANPOINT((2.,-3.,3.2));',
      '#22= IFCAXIS2PLACEMENT3D(#21,#9,#10);',
      '#23= IFCLOCALPLACEMENT(#14,#22);',
      '#24= IFCRECTANGLEPROFILEDEF(.AREA.,$,$,1.18,1.17);',
      '#25= IFCEXTRUDEDAREASOLID(#24,#11,#9,0.2);',
      '#26= IFCSHAPEREPRESENTATION(#12,\'Body\',\'SweptSolid\',(#25));',
      '#27= IFCPRODUCTDEFINITIONSHAPE($,$,(#26));',
      "#28= IFCWINDOW('0000000000000000000008',#5,'M_Skylight:1180 x 1170mm:185337',$,'1180 x 1170mm',#23,#27,'185337',0.635,1.173);",
      '#29= IFCRELCONTAINEDINSPATIALSTRUCTURE(\'0000000000000000000009\',#5,$,$,(#28),#17);',
      'ENDSEC;',
      'END-ISO-10303-21;',
    ].join('\n')

    const extImp = importIfc4ToScene(extRevitIfc)
    expect(extImp.warnings).toEqual([])
    expect(extImp.stats.skylights).toBe(1)
    expect(extImp.stats.windows).toBe(0)
    const skyNode = Object.values(extImp.nodes).find((n) => n.type === 'skylight')!
    expect(skyNode).toBeDefined()
    expect(skyNode.width).toBeCloseTo(1.18, 2)
    expect(skyNode.height).toBeCloseTo(1.17, 2)
    expect(skyNode.depth).toBeCloseTo(1.17, 2)
  })

  test('seals /audit-fix site-plan & extraction regressions (P2-BUG-01..03, P2-OPT-01..03, P2-OPT-05)', () => {
    // P2-BUG-01 + P2-BUG-02: Asymmetric left/right setbacks on a closed-ring GeoJSON parcel
    const asymScene: Record<string, SceneNodeLike> = {
      site1: {
        id: 'site1',
        type: 'site',
        name: 'Auto', // Also exercises P2-OPT-05 ('AUTO' project name must not be clobbered by scale label)
        polygon: [
          [-10, -10],
          [10, -10],
          [10, 10],
          [-10, 10],
          [-10, -10], // GeoJSON closing duplicate vertex
        ],
        setbacks: { front: 5, rear: 4, left: 1.5, right: 3.5 },
      },
      lvl1: { id: 'lvl1', type: 'level', name: 'Main', level: 0, baseElevation: 0, height: 3.0 },
      // Building offset toward West (-X): X in [-8, +4], Z in [-5, +4] -> West (left) clearance = 2m, East (right) clearance = 6m
      w1: { id: 'w1', type: 'wall', parentId: 'lvl1', start: [-8, -5], end: [4, -5], height: 3.0, thickness: 0.2 },
      w2: { id: 'w2', type: 'wall', parentId: 'lvl1', start: [4, -5], end: [4, 4], height: 3.0, thickness: 0.2 },
      w3: { id: 'w3', type: 'wall', parentId: 'lvl1', start: [4, 4], end: [-8, 4], height: 3.0, thickness: 0.2 },
      w4: { id: 'w4', type: 'wall', parentId: 'lvl1', start: [-8, 4], end: [-8, -5], height: 3.0, thickness: 0.2 },
    }
    const asymCompiled = compileDocumentSet(asymScene, { projectName: 'Auto' })
    const site = asymCompiled.model.site!
    expect(site.polygon.length).toBe(4) // closing duplicate removed
    expect(site.setbackPolygon.length).toBe(4) // not wiped to []
    const sbXs = site.setbackPolygon.map((p) => p[0])
    expect(Math.min(...sbXs)).toBeCloseTo(-8.5, 2) // West (-10 + 1.5 left setback)
    expect(Math.max(...sbXs)).toBeCloseTo(6.5, 2) // East (+10 - 3.5 right setback)
    expect(site.providedSetbacksM.left).toBeCloseTo(2.0, 2) // West clearance = 2m
    expect(site.providedSetbacksM.right).toBeCloseTo(6.0, 2) // East clearance = 6m
    const a0Texts = asymCompiled.sheets.find((s) => s.sheetId === 'A0.01')!.primitives
      .filter((p) => p.kind === 'text')
      .map((p) => p.text)
    expect(a0Texts).toContain('AUTO') // Project name 'AUTO' preserved (P2-OPT-05)

    // P2-BUG-03: Parcel-less site with setbacks must NOT auto-emit A0.01
    const noPolyScene: Record<string, SceneNodeLike> = {
      siteOnlySb: { id: 'siteOnlySb', type: 'site', name: 'NoPoly', setbacks: { front: 5, rear: 4, side: 1.5 } },
      lvl1: { id: 'lvl1', type: 'level', name: 'Main', level: 0, height: 3.0 },
      w1: { id: 'w1', type: 'wall', parentId: 'lvl1', start: [0, 0], end: [6, 0], height: 3.0, thickness: 0.2 },
      w2: { id: 'w2', type: 'wall', parentId: 'lvl1', start: [6, 0], end: [6, 6], height: 3.0, thickness: 0.2 },
      w3: { id: 'w3', type: 'wall', parentId: 'lvl1', start: [6, 6], end: [0, 6], height: 3.0, thickness: 0.2 },
      w4: { id: 'w4', type: 'wall', parentId: 'lvl1', start: [0, 6], end: [0, 0], height: 3.0, thickness: 0.2 },
    }
    expect(compileDocumentSet(noPolyScene).sheets.some((s) => s.sheetId === 'A0.01')).toBe(false)

    // P2-OPT-03: Zero-lot-line & left/right-only setbacks without fabricating 1.524
    const zeroLot = extractBuildingModel({
      ...noPolyScene,
      siteOnlySb: { id: 'siteOnlySb', type: 'site', name: 'ZeroLot', setbacks: { left: 0, right: 0 } },
    })
    expect(zeroLot.site?.setbacks?.side).toBe(0)
    expect(zeroLot.site?.setbacks?.left).toBe(0)
    expect(zeroLot.site?.setbacks?.right).toBe(0)

    // P2-OPT-01: Roof-parented skylight gets roof transform; level-parented RTU with roofSegmentId is NOT double-offset
    const transformModel = extractBuildingModel({
      lvl1: { id: 'lvl1', type: 'level', name: 'L1', level: 0, height: 3.0 },
      w1: { id: 'w1', type: 'wall', parentId: 'lvl1', start: [0, 0], end: [10, 0], height: 3.0, thickness: 0.2 },
      w2: { id: 'w2', type: 'wall', parentId: 'lvl1', start: [10, 0], end: [10, 8], height: 3.0, thickness: 0.2 },
      w3: { id: 'w3', type: 'wall', parentId: 'lvl1', start: [10, 8], end: [0, 8], height: 3.0, thickness: 0.2 },
      w4: { id: 'w4', type: 'wall', parentId: 'lvl1', start: [0, 8], end: [0, 0], height: 3.0, thickness: 0.2 },
      roof1: { id: 'roof1', type: 'roof', parentId: 'lvl1', position: [5, 0, 4], rotation: 0 },
      rseg1: { id: 'rseg1', type: 'roof-segment', parentId: 'roof1', roofType: 'flat', position: [0, 3.0, 0], width: 10, depth: 8, pitch: 0 },
      skyDirect: { id: 'skyDirect', type: 'skylight', parentId: 'roof1', position: [1, 0, 1], width: 1, height: 1 },
      rtuLevel: { id: 'rtuLevel', type: 'hvac:equipment', parentId: 'lvl1', roofSegmentId: 'rseg1', equipmentKind: 'rooftop-rtu', position: [2, 3.2, 2] },
    })
    const skDir = transformModel.allRoofFeatures.find((f) => f.id === 'skyDirect')!
    const rtuLvl = transformModel.allRoofFeatures.find((f) => f.id === 'rtuLevel')!
    expect(skDir.worldX).toBeCloseTo(6.0, 2) // 5 + 1
    expect(skDir.worldZ).toBeCloseTo(5.0, 2) // 4 + 1
    expect(rtuLvl.worldX).toBeCloseTo(2.0, 2) // NOT double-offset by roof1's [5, 4]
    expect(rtuLvl.worldZ).toBeCloseTo(2.0, 2)

    // P2-OPT-02: Partial basement (-2.4m) + raised main floor (+1.5m) picks +1.5m for ground footprint
    const raisedModel = extractBuildingModel({
      site1: { id: 'site1', type: 'site', name: 'Hillside', polygon: [[-10, -10], [10, -10], [10, 10], [-10, 10]] },
      b1: { id: 'b1', type: 'building', name: 'B', parentId: 'site1' },
      lvlBase: { id: 'lvlBase', type: 'level', name: 'Basement', level: -1, baseElevation: -2.4, height: 2.4, parentId: 'b1' },
      lvlMain: { id: 'lvlMain', type: 'level', name: 'Main', level: 0, baseElevation: 1.5, height: 3.0, parentId: 'b1' },
      wb1: { id: 'wb1', type: 'wall', parentId: 'lvlBase', start: [-2, -2], end: [2, -2], height: 2.4, thickness: 0.2 },
      wb2: { id: 'wb2', type: 'wall', parentId: 'lvlBase', start: [2, -2], end: [2, 2], height: 2.4, thickness: 0.2 },
      wb3: { id: 'wb3', type: 'wall', parentId: 'lvlBase', start: [2, 2], end: [-2, 2], height: 2.4, thickness: 0.2 },
      wb4: { id: 'wb4', type: 'wall', parentId: 'lvlBase', start: [-2, 2], end: [-2, -2], height: 2.4, thickness: 0.2 },
      wm1: { id: 'wm1', type: 'wall', parentId: 'lvlMain', start: [-6, -4], end: [6, -4], height: 3.0, thickness: 0.2 },
      wm2: { id: 'wm2', type: 'wall', parentId: 'lvlMain', start: [6, -4], end: [6, 4], height: 3.0, thickness: 0.2 },
      wm3: { id: 'wm3', type: 'wall', parentId: 'lvlMain', start: [6, 4], end: [-6, 4], height: 3.0, thickness: 0.2 },
      wm4: { id: 'wm4', type: 'wall', parentId: 'lvlMain', start: [-6, 4], end: [-6, -4], height: 3.0, thickness: 0.2 },
    })
    expect(raisedModel.site!.providedSetbacksM.left).toBeCloseTo(4.0, 2) // Main floor at -6 -> 4m from -10 (NOT basement at -2 -> 8m)
  })

  test('seals /audit-fix drafting regressions (P2-BUG-04..06, P2-OPT-04, P2-OPT-07a)', () => {
    // P2-BUG-04: Non-contiguous marks emit D1,D3,D5 (never false range D1..D5); P2-BUG-05: 2-leaf bifold uses bifold graphics
    const scene: Record<string, SceneNodeLike> = {
      lvl1: { id: 'lvl1', type: 'level', name: 'L1', level: 0, height: 3.0 },
      w1: { id: 'w1', type: 'wall', parentId: 'lvl1', start: [-8, -5], end: [8, -5], height: 3.0, thickness: 0.2 },
      w2: { id: 'w2', type: 'wall', parentId: 'lvl1', start: [8, -5], end: [8, 5], height: 3.0, thickness: 0.2 },
      w3: { id: 'w3', type: 'wall', parentId: 'lvl1', start: [8, 5], end: [-8, 5], height: 3.0, thickness: 0.2 },
      w4: { id: 'w4', type: 'wall', parentId: 'lvl1', start: [-8, 5], end: [-8, -5], height: 3.0, thickness: 0.2 },
      d1: { id: 'd1', type: 'door', parentId: 'w1', wallId: 'w1', position: [2, 1.07, 0], width: 0.914, height: 2.134, doorType: 'single-swing' },
      d2: { id: 'd2', type: 'door', parentId: 'w1', wallId: 'w1', position: [6, 1.07, 0], width: 1.524, height: 2.134, doorType: 'bifold', leafCount: 2 },
      d3: { id: 'd3', type: 'door', parentId: 'w1', wallId: 'w1', position: [10, 1.07, 0], width: 0.914, height: 2.134, doorType: 'single-swing' },
      d4: { id: 'd4', type: 'door', parentId: 'w3', wallId: 'w3', position: [4, 1.07, 0], width: 2.438, height: 2.134, doorType: 'garage-sectional' },
      d5: { id: 'd5', type: 'door', parentId: 'w3', wallId: 'w3', position: [12, 1.07, 0], width: 0.914, height: 2.134, doorType: 'single-swing' },
      roof1: { id: 'roof1', type: 'roof', parentId: 'lvl1', position: [0, 0, 0], rotation: 0 },
      rseg1: { id: 'rseg1', type: 'roof-segment', parentId: 'roof1', roofType: 'flat', position: [0, 3.0, 0], width: 16, depth: 10, pitch: 0 },
      // P2-BUG-06: Wide parallel skylight (4m x 0.6m) at Z = +2.6m (auto-section cuts at Z = -0.7m -> 3.3m away > 0.3+0.75m)
      farSky: { id: 'farSky', type: 'skylight', parentId: 'rseg1', roofSegmentId: 'rseg1', position: [0, 0, 2.6], width: 4.0, height: 0.6, rotation: 0 },
      // P2-OPT-04: 90-deg rotated wide skylight (3.0m x 0.8m) -> plan span along Z is 3.0m
      rotSky: { id: 'rotSky', type: 'skylight', parentId: 'rseg1', roofSegmentId: 'rseg1', position: [-4, 0, -0.7], width: 3.0, height: 0.8, rotation: Math.PI / 2 },
    }
    const compiled = compileDocumentSet(scene)
    const a4 = compiled.sheets.find((s) => s.sheetId === 'A4.01')!
    const a4Texts = a4.primitives.filter((p) => p.kind === 'text').map((p) => p.text)
    expect(a4Texts).toContain('D1,D3,D5')
    expect(a4Texts).not.toContain('D1..D5')

    // P2-BUG-06: Distant parallel skylight SK1 must NOT be cut into A3.01, while intersected rotSky SK2 MUST appear
    const a3Texts = compiled.sheets.find((s) => s.sheetId === 'A3.01')!.primitives
      .filter((p) => p.kind === 'text')
      .map((p) => p.text)
    expect(a3Texts).not.toContain('SK1')
    expect(a3Texts).toContain('SK2')

    // P2-OPT-04: Rotated SK2 tag Y must sit strictly above its topmost A-GLAZ corner on A1.01
    const a1 = compiled.sheets.find((s) => s.sheetId === 'A1.01')!
    const sk2Tag = a1.primitives.find((p) => p.kind === 'text' && p.text === 'SK2')!
    const sk2Polys = a1.primitives.filter((p) => p.kind === 'polyline' && p.layer === 'A-GLAZ')
    expect(sk2Tag.kind).toBe('text')
    if (sk2Tag.kind === 'text' && sk2Polys.length >= 2) {
      const rotPoly = sk2Polys[1]!
      if (rotPoly.kind === 'polyline') {
        const minPolyY = Math.min(...rotPoly.points.map((pt) => pt[1]))
        expect(sk2Tag.y).toBeLessThan(minPolyY)
      }
    }
  })

  test('seals /audit-fix IFC4 regressions (P2-BUG-07..09, P2-OPT-06, P2-OPT-07b)', () => {
    // P2-BUG-07 & P2-BUG-08: Standalone IFCSLAB.ROOF + 45-deg rotated IFCWINDOW.SKYLIGHT & 90-deg IFCCHIMNEY
    const cos45 = Math.SQRT1_2
    const sin45 = Math.SQRT1_2
    const extIfc = [
      'ISO-10303-21;',
      'HEADER;',
      "FILE_DESCRIPTION(('ViewDefinition [ReferenceView]'),'2;1');",
      "FILE_NAME('rot-roof-slab.ifc','2026-12-04T00:00:00',('Test Architect'),('Test Org'),'PASCAL','PASCAL','');",
      "FILE_SCHEMA(('IFC4'));",
      'ENDSEC;',
      'DATA;',
      "#1= IFCPERSON($,'Test',$,$,$,$,$,$);",
      "#2= IFCORGANIZATION($,'Org',$,$,$);",
      '#3= IFCPERSONANDORGANIZATION(#1,#2,$);',
      "#4= IFCAPPLICATION(#2,'1.0','Test','TEST');",
      '#5= IFCOWNERHISTORY(#3,#4,$,.ADDED.,$,$,$,0);',
      '#6= IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);',
      '#7= IFCUNITASSIGNMENT((#6));',
      '#8= IFCCARTESIANPOINT((0.,0.,0.));',
      '#9= IFCDIRECTION((0.,0.,1.));',
      '#10= IFCDIRECTION((1.,0.,0.));',
      '#11= IFCAXIS2PLACEMENT3D(#8,#9,#10);',
      "#12= IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#11,$);",
      "#13= IFCPROJECT('0000000000000000000001',#5,'Rot Test',$,$,$,$,(#12),#7);",
      '#14= IFCLOCALPLACEMENT($,#11);',
      "#15= IFCSITE('0000000000000000000002',#5,'Site',$,$,#14,$,$,.ELEMENT.,$,$,$,$,$);",
      "#16= IFCBUILDING('0000000000000000000003',#5,'House',$,$,#14,$,$,.ELEMENT.,$,$,$);",
      "#17= IFCBUILDINGSTOREY('0000000000000000000004',#5,'L1',$,$,#14,$,$,.ELEMENT.,0.);",
      "#18= IFCRELAGGREGATES('0000000000000000000005',#5,$,$,#13,(#15));",
      "#19= IFCRELAGGREGATES('0000000000000000000006',#5,$,$,#15,(#16));",
      "#20= IFCRELAGGREGATES('0000000000000000000007',#5,$,$,#16,(#17));",
      // Standalone IFCSLAB.ROOF (10m x 8m at Z=3.0)
      '#21= IFCCARTESIANPOINT((0.,0.,3.));',
      '#22= IFCAXIS2PLACEMENT3D(#21,#9,#10);',
      '#23= IFCLOCALPLACEMENT(#14,#22);',
      '#24= IFCRECTANGLEPROFILEDEF(.AREA.,$,$,10.,8.);',
      '#25= IFCEXTRUDEDAREASOLID(#24,#11,#9,0.22);',
      "#26= IFCSHAPEREPRESENTATION(#12,'Body','SweptSolid',(#25));",
      '#27= IFCPRODUCTDEFINITIONSHAPE($,$,(#26));',
      "#28= IFCSLAB('0000000000000000000008',#5,'Flat Roof Slab',$,$,#23,#27,$,.ROOF.);",
      // 45-deg rotated 1.0m x 1.0m skylight voiding IFCSLAB.ROOF #28
      `#29= IFCDIRECTION((${cos45.toFixed(6)},${sin45.toFixed(6)},0.));`,
      '#30= IFCCARTESIANPOINT((1.,-1.,3.1));',
      '#31= IFCAXIS2PLACEMENT3D(#30,#9,#29);',
      '#32= IFCLOCALPLACEMENT(#14,#31);',
      '#33= IFCRECTANGLEPROFILEDEF(.AREA.,$,$,1.0,1.0);',
      '#34= IFCEXTRUDEDAREASOLID(#33,#11,#9,0.2);',
      "#35= IFCSHAPEREPRESENTATION(#12,'Body','SweptSolid',(#34));",
      '#36= IFCPRODUCTDEFINITIONSHAPE($,$,(#35));',
      "#37= IFCOPENINGELEMENT('0000000000000000000009',#5,'Sky Open',$,$,#32,#36,$,.OPENING.);",
      "#38= IFCRELVOIDSELEMENT('0000000000000000000010',#5,$,$,#28,#37);",
      "#39= IFCWINDOW('0000000000000000000011',#5,'45-deg Skylight',$,$,#32,#36,$,1.0,1.0,.SKYLIGHT.,.NOTDEFINED.,$);",
      "#40= IFCRELFILLSELEMENT('0000000000000000000012',#5,$,$,#37,#39);",
      // 90-deg rotated 0.6m x 1.2m chimney
      '#41= IFCDIRECTION((0.,1.,0.));',
      '#42= IFCCARTESIANPOINT((-2.,1.,3.0));',
      '#43= IFCAXIS2PLACEMENT3D(#42,#9,#41);',
      '#44= IFCLOCALPLACEMENT(#14,#43);',
      '#45= IFCRECTANGLEPROFILEDEF(.AREA.,$,$,0.6,1.2);',
      '#46= IFCEXTRUDEDAREASOLID(#45,#11,#9,1.5);',
      "#47= IFCSHAPEREPRESENTATION(#12,'Body','SweptSolid',(#46));",
      '#48= IFCPRODUCTDEFINITIONSHAPE($,$,(#47));',
      "#49= IFCCHIMNEY('0000000000000000000013',#5,'90-deg Chimney',$,$,#44,#48,$,.NOTDEFINED.);",
      "#50= IFCRELCONTAINEDINSPATIALSTRUCTURE('0000000000000000000014',#5,$,$,(#28,#39,#49),#17);",
      'ENDSEC;',
      'END-ISO-10303-21;',
    ].join('\n')

    const imp = importIfc4ToScene(extIfc)
    expect(imp.warnings).toEqual([])
    expect(imp.stats.roofs).toBe(1) // standalone IFCSLAB.ROOF imported as roof-segment
    expect(imp.stats.skylights).toBe(1)
    expect(imp.stats.chimneys).toBe(1)
    const rseg = Object.values(imp.nodes).find((n) => n.type === 'roof-segment')!
    const sky = Object.values(imp.nodes).find((n) => n.type === 'skylight')!
    const ch = Object.values(imp.nodes).find((n) => n.type === 'chimney')!
    // Hosted directly on the standalone IFCSLAB.ROOF segment
    expect(sky.roofSegmentId).toBe(rseg.id)
    expect(ch.roofSegmentId).toBe(rseg.id)
    // Uninflated 45-deg skylight (1.0 x 1.0, NOT 1.414 x 1.414) & unswapped 90-deg chimney (0.6 x 1.2)
    expect(sky.width).toBeCloseTo(1.0, 2)
    expect(sky.depth).toBeCloseTo(1.0, 2)
    expect(sky.height).toBeCloseTo(1.0, 2)
    expect(ch.width).toBeCloseTo(0.6, 2)
    expect(ch.depth).toBeCloseTo(1.2, 2)

    // P2-BUG-09: IFCMONETARYUNIT joins IFCUNITASSIGNMENT & non-finite BOM USD never emits NaN
    const realBom = mergePascalBoms(
      [
        {
          plugin: 'pascal-plugin-structural',
          laborIncluded: false,
          lines: [
            createBomLine({
              sourcePlugin: 'pascal-plugin-structural',
              trade: 'structural',
              category: 'Framing',
              costScope: 'assembly',
              csiMasterFormat: '06 10 00',
              sku: 'SKU-1',
              name: 'Framing',
              quantity: 1,
              unit: 'ea',
              unitMaterialUsd: Number.NaN,
            }),
          ],
        },
      ],
      { project: { name: 'Money Unit Test' }, salesTaxPct: 0 },
    )
    const bomExp = exportSceneToIfc4(
      {
        site1: { id: 'site1', type: 'site', name: 'S', setbacks: { left: 2, right: 3 } },
        lvl1: { id: 'lvl1', type: 'level', name: '1F', baseElevation: 0 },
        w1: { id: 'w1', type: 'wall', parentId: 'lvl1', start: [0, 0], end: [5, 0], height: 2.8, thickness: 0.15 },
      },
      {
        projectName: 'Money Unit Test',
        bom: realBom,
      },
    )
    expect(bomExp.ifc).not.toContain('IFCMONETARYMEASURE(NaN)')
    const moneyMatch = /^#(\d+)=\s*IFCMONETARYUNIT\('USD'\);/m.exec(bomExp.ifc)
    expect(moneyMatch).not.toBeNull()
    const unitAssignLine = bomExp.ifc.split('\n').find((l) => l.includes('IFCUNITASSIGNMENT('))!
    expect(unitAssignLine).toContain(`#${moneyMatch![1]}`)

    // P2-OPT-06: Left/right-only site setbacks round-trip cleanly without fabricating side: 1.524
    const sbImp = importIfc4ToScene(bomExp.ifc)
    const impSite = Object.values(sbImp.nodes).find((n) => n.type === 'site') as Record<string, any>
    expect(impSite.setbacks).toBeDefined()
    expect(impSite.setbacks.left).toBeCloseTo(2, 2)
    expect(impSite.setbacks.right).toBeCloseTo(3, 2)
    expect(impSite.setbacks.side).toBeCloseTo(2, 2)
  })

  test('seals Phase 4 delta regressions (P4-01..08: frontEdge remap, L-shaped concave parcel, double_hung label, merge roof ID collision)', () => {
    // P4-01: Duplicate vertex before frontEdge must NOT shift frontEdge by 90 deg
    const dupFrontModel = extractBuildingModel({
      siteDup: {
        id: 'siteDup',
        type: 'site',
        name: 'Dup Front',
        polygon: [
          [0, 0],
          [0, 0], // duplicate vertex at index 1
          [20, 0],
          [20, 30],
          [0, 30],
        ],
        frontEdge: 2, // intended edge [20,0] -> [20,30] (East), which becomes index 1 after dedup
      },
      lvl1: { id: 'lvl1', type: 'level', name: 'L1', level: 0, height: 3 },
      w1: { id: 'w1', type: 'wall', parentId: 'lvl1', start: [5, 5], end: [15, 5], height: 3, thickness: 0.2 },
      w2: { id: 'w2', type: 'wall', parentId: 'lvl1', start: [15, 5], end: [15, 15], height: 3, thickness: 0.2 },
      w3: { id: 'w3', type: 'wall', parentId: 'lvl1', start: [15, 15], end: [5, 15], height: 3, thickness: 0.2 },
      w4: { id: 'w4', type: 'wall', parentId: 'lvl1', start: [5, 15], end: [5, 5], height: 3, thickness: 0.2 },
    })
    expect(dupFrontModel.site!.frontEdgeIndex).toBe(1)

    // P4-02: L-shaped concave lot does not emit false-zero setbacks on walls well inside the lot
    const lLotModel = extractBuildingModel({
      siteL: {
        id: 'siteL',
        type: 'site',
        name: 'L-Shaped Lot',
        polygon: [
          [0, 0],
          [20, 0],
          [20, 10],
          [10, 10],
          [10, 20],
          [0, 20],
        ],
        setbacks: { front: 3, rear: 3, side: 2 },
      },
      lvl1: { id: 'lvl1', type: 'level', name: 'L1', level: 0, height: 3 },
      w1: { id: 'w1', type: 'wall', parentId: 'lvl1', start: [2, 2], end: [8, 2], height: 3, thickness: 0.2 },
      w2: { id: 'w2', type: 'wall', parentId: 'lvl1', start: [8, 2], end: [8, 16], height: 3, thickness: 0.2 },
      w3: { id: 'w3', type: 'wall', parentId: 'lvl1', start: [8, 16], end: [2, 16], height: 3, thickness: 0.2 },
      w4: { id: 'w4', type: 'wall', parentId: 'lvl1', start: [2, 16], end: [2, 2], height: 3, thickness: 0.2 },
      winUnderscore: { id: 'winUnderscore', type: 'window', parentId: 'w1', wallId: 'w1', position: [3, 1.4, 0], width: 1.2, height: 1.4, windowType: 'double_hung' },
    })
    expect(lLotModel.site!.setbackPolygon).toEqual([]) // concave polygon skips convex half-plane clipper
    expect(lLotModel.site!.providedSetbacksM.left).toBeCloseTo(2.0, 2)
    expect(lLotModel.site!.providedSetbacksM.right).toBeCloseTo(2.0, 2)
    expect(lLotModel.site!.providedSetbacksM.rear).toBeCloseTo(2.0, 2)
    // South-facing notch edge [20,10]->[10,10] lies 2.0m from wall [8,2]->[8,16] (not false 0 from infinite half-plane)
    expect(lLotModel.site!.providedSetbacksM.front).toBeCloseTo(2.0, 2)

    // P4-05: Underscore `double_hung` renders `DBL HUNG` (not `SGL HUNG`)
    const lCompiled = compileDocumentSet({
      lvl1: { id: 'lvl1', type: 'level', name: 'L1', level: 0, height: 3 },
      w1: { id: 'w1', type: 'wall', parentId: 'lvl1', start: [0, 0], end: [6, 0], height: 3, thickness: 0.2 },
      w2: { id: 'w2', type: 'wall', parentId: 'lvl1', start: [6, 0], end: [6, 6], height: 3, thickness: 0.2 },
      w3: { id: 'w3', type: 'wall', parentId: 'lvl1', start: [6, 6], end: [0, 6], height: 3, thickness: 0.2 },
      w4: { id: 'w4', type: 'wall', parentId: 'lvl1', start: [0, 6], end: [0, 0], height: 3, thickness: 0.2 },
      winUnderscore: { id: 'winUnderscore', type: 'window', parentId: 'w1', wallId: 'w1', position: [3, 1.4, 0], width: 1.2, height: 1.4, windowType: 'double_hung' },
    })
    const a4Texts = lCompiled.sheets.find((s) => s.sheetId === 'A4.01')!.primitives
      .filter((p) => p.kind === 'text')
      .map((p) => p.text)
    expect(a4Texts).toContain('DBL HUNG')
    expect(a4Texts).not.toContain('SGL HUNG')

    // P4-06: Merge-mode import with colliding roofSegmentId still binds skylight to the newly imported roof-segment
    const exported = exportSceneToIfc4(makePermitShowcaseScene(), { projectName: 'Merge Collision' })
    const mergedImp = importIfc4ToScene(exported.ifc, {
      existingIds: new Set(['rseg1', 'sky1', 'sky2', 'ch1', 'hatch1', 'vent1']),
    })
    const importedRseg = Object.values(mergedImp.nodes).find((n) => n.type === 'roof-segment')!
    const importedSky = Object.values(mergedImp.nodes).find((n) => n.type === 'skylight')!
    expect(importedRseg.id).not.toBe('rseg1')
    expect(importedSky.roofSegmentId).toBe(importedRseg.id)
    expect(importedSky.parentId).toBe(importedRseg.id)
  })
})
