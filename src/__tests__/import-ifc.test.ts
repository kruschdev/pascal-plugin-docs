import { describe, expect, it } from 'bun:test'
import { docsAgentOperations } from '../agent-operations'
import { compileDocumentSet } from '../docs/composer'
import { encodeStepString, exportSceneToIfc4 } from '../docs/export-ifc'
import { decodeStepString, importIfc4ToScene, parseIfcStep } from '../docs/import-ifc'

function buildRichMultiBuildingScene(): Record<string, Record<string, unknown>> {
  return {
    site1: { id: 'site1', type: 'site', name: '420 Oak Ave, Pasadena, CA' },
    bMain: {
      id: 'bMain',
      type: 'building',
      name: 'Main Residence',
      parentId: 'site1',
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      metadata: { isAdu: false },
    },
    lvl1: { id: 'lvl1', type: 'level', name: '1F', level: 0, baseElevation: 0, height: 3.048, parentId: 'bMain' },
    lvl2: { id: 'lvl2', type: 'level', name: '2F', level: 1, baseElevation: 0, height: 2.743, parentId: 'bMain' },
    w1: { id: 'w1', type: 'wall', name: '1F North', parentId: 'lvl1', start: [0, 0], end: [8, 0], height: 3.048, thickness: 0.18, frontSide: 'exterior', backSide: 'interior' },
    w2: { id: 'w2', type: 'wall', name: '1F South', parentId: 'lvl1', start: [0, 6], end: [8, 6], height: 3.048, thickness: 0.18, frontSide: 'exterior', backSide: 'interior' },
    w3: { id: 'w3', type: 'wall', name: '1F West', parentId: 'lvl1', start: [0, 0], end: [0, 6], height: 3.048, thickness: 0.18, frontSide: 'exterior', backSide: 'interior' },
    w4: { id: 'w4', type: 'wall', name: '1F East', parentId: 'lvl1', start: [8, 0], end: [8, 6], height: 3.048, thickness: 0.18, frontSide: 'exterior', backSide: 'interior' },
    wHidden: { id: 'wHidden', type: 'wall', name: 'Hidden Wall', visible: false, parentId: 'lvl1', start: [2, 0], end: [2, 6], height: 3.048, thickness: 0.12 },
    d1: { id: 'd1', type: 'door', name: 'Front Entry', mark: 'D1', parentId: 'w2', wallId: 'w2', position: [3, 1.067, 0], width: 0.914, height: 2.134, doorType: 'hinged', leafCount: 1 },
    win1: { id: 'win1', type: 'window', name: 'Living Picture', mark: 'W1', parentId: 'w1', wallId: 'w1', position: [4, 1.5, 0], width: 1.8, height: 1.4, windowType: 'casement' },
    slab1: {
      id: 'slab1',
      type: 'slab',
      name: '1F Slab',
      parentId: 'lvl1',
      elevation: 0,
      thickness: 0.15,
      polygon: [[0, 0], [8, 0], [8, 6], [0, 6]],
      holes: [[[5, 1], [7, 1], [7, 2.5], [5, 2.5]]],
    },
    ceil1: {
      id: 'ceil1',
      type: 'ceiling',
      name: '1F Drywall Ceiling',
      parentId: 'lvl1',
      height: 3.0,
      polygon: [[0, 0], [8, 0], [8, 6], [0, 6]],
      holes: [],
    },
    z1: {
      id: 'z1',
      type: 'zone',
      name: 'Café & Great Room',
      roomNumber: '101',
      parentId: 'lvl1',
      ceilingHeight: 3.048,
      polygon: [[0, 0], [8, 0], [8, 6], [0, 6]],
      wallFinish: 'Gypsum Board',
      floorFinish: 'White Oak',
    },
    stair1: {
      id: 'stair1',
      type: 'stair',
      name: 'Main Stair',
      parentId: 'lvl1',
      position: [5.5, 0, 1.2],
      rotation: Math.PI / 2,
      width: 1.05,
      totalRise: 3.048,
      stepCount: 16,
      stairType: 'straight',
    },
    fence1: {
      id: 'fence1',
      type: 'fence',
      name: 'Rear Cedar Fence',
      parentId: 'lvl1',
      start: [-2, -2],
      end: [10, -2],
      height: 1.83,
      thickness: 0.06,
    },
    beam1: {
      id: 'beam1',
      type: 'structural:beam',
      name: 'GLB-1',
      parentId: 'lvl1',
      start: [0, 3],
      end: [8, 3],
      elevationY: 2.75,
      widthIn: 5.25,
      depthIn: 11.875,
      designation: '3-1/2x11-7/8 LVL',
      role: 'ridge',
      species: 'Douglas Fir',
    },
    col1: {
      id: 'col1',
      type: 'structural:column',
      name: 'POST-1',
      parentId: 'lvl1',
      position: [4, 0, 3],
      heightM: 2.75,
      widthIn: 5.5,
      depthIn: 5.5,
      designation: '6x6 DF #1',
      axialLoadLbs: 4200,
    },
    pipe1: {
      id: 'pipe1',
      type: 'plumbing:pipe-run',
      name: 'Cold Main',
      parentId: 'lvl1',
      system: 'cold-water',
      material: 'PEX-A',
      nominalSize: '3/4"',
      slopeInPerFt: 0,
      path: [[0.5, 0.4, 0.5], [0.5, 2.8, 0.5], [4.5, 2.8, 0.5], [4.5, 2.8, 4.5]],
    },
    duct1: {
      id: 'duct1',
      type: 'hvac:duct-run',
      name: 'Main Supply Trunk',
      parentId: 'lvl1',
      system: 'supply',
      shape: 'rectangular',
      width: 14,
      height: 8,
      airflowCfm: 650,
      insulationR: 8,
      path: [[1, 2.9, 3], [7, 2.9, 3]],
    },
    cond1: {
      id: 'cond1',
      type: 'electrical:conduit-run',
      name: 'Kitchen CKT-3',
      parentId: 'lvl1',
      circuitNumber: 3,
      racewayType: 'emt',
      tradeSize: '3/4"',
      wireGauge: '12 AWG',
      voltage: 120,
      loadAmps: 16,
      path: [[0.3, 1.4, 0.3], [0.3, 2.95, 0.3], [6, 2.95, 0.3]],
    },
    panel1: {
      id: 'panel1',
      type: 'electrical:panel',
      name: 'MDP-200A',
      parentId: 'lvl1',
      position: [0.3, 1.45, 0.3],
      rotation: Math.PI / 2,
      busRatingAmps: 200,
      mainBreakerAmps: 200,
      spaces: 40,
    },
    furn1: {
      id: 'furn1',
      type: 'catalog:sku-item',
      name: 'Walnut Dining Table',
      sku: 'SKU-TABLE-84',
      parentId: 'lvl1',
      position: [3, 0, 3],
      rotation: 0.25,
      widthM: 2.1,
      depthM: 1.0,
      heightM: 0.76,
    },
    // Second floor (note baseElevation: 0 -> must stack cumulatively at +3.048m!)
    w2n: { id: 'w2n', type: 'wall', name: '2F North', parentId: 'lvl2', start: [0, 0], end: [8, 0], height: 2.743, thickness: 0.18 },
    w2s: { id: 'w2s', type: 'wall', name: '2F South', parentId: 'lvl2', start: [0, 6], end: [8, 6], height: 2.743, thickness: 0.18 },
    w2w: { id: 'w2w', type: 'wall', name: '2F West', parentId: 'lvl2', start: [0, 0], end: [0, 6], height: 2.743, thickness: 0.18 },
    w2e: { id: 'w2e', type: 'wall', name: '2F East', parentId: 'lvl2', start: [8, 0], end: [8, 6], height: 2.743, thickness: 0.18 },
    roofGable: {
      id: 'roofGable',
      type: 'roof-segment',
      name: 'Main Gable Roof',
      parentId: 'lvl2',
      roofType: 'gable',
      position: [4, 2.743, 3],
      rotation: 0,
      width: 8.6,
      depth: 6.6,
      pitch: 28,
      overhang: 0.3,
    },
    // Detached ADU (separate building at grade Z=0 with a hip roof!)
    bAdu: {
      id: 'bAdu',
      type: 'building',
      name: 'Detached ADU',
      parentId: 'site1',
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      metadata: { isAdu: true },
    },
    lvlAdu: { id: 'lvlAdu', type: 'level', name: 'ADU 1F', level: 0, baseElevation: 0, height: 2.743, parentId: 'bAdu' },
    wA1: { id: 'wA1', type: 'wall', name: 'ADU N', parentId: 'lvlAdu', start: [12, 0], end: [17, 0], height: 2.743, thickness: 0.15 },
    wA2: { id: 'wA2', type: 'wall', name: 'ADU S', parentId: 'lvlAdu', start: [12, 4], end: [17, 4], height: 2.743, thickness: 0.15 },
    wA3: { id: 'wA3', type: 'wall', name: 'ADU W', parentId: 'lvlAdu', start: [12, 0], end: [12, 4], height: 2.743, thickness: 0.15 },
    wA4: { id: 'wA4', type: 'wall', name: 'ADU E', parentId: 'lvlAdu', start: [17, 0], end: [17, 4], height: 2.743, thickness: 0.15 },
    roofHip: {
      id: 'roofHip',
      type: 'roof-segment',
      name: 'ADU Hip Roof',
      parentId: 'lvlAdu',
      roofType: 'hip',
      position: [14.5, 2.743, 2],
      rotation: 0,
      width: 5.6,
      depth: 4.6,
      pitch: 22,
      overhang: 0.3,
    },
  }
}

describe('Zero-Dependency IFC4 STEP Parser & Importer (src/docs/import-ifc.ts)', () => {
  it('round-trips STEP ISO-10303-21 strings losslessly (quotes, backslashes, BMP & astral Unicode)', () => {
    const sample = `Café 12'-6" × 14' — A\\B & 'Single' 🏗️`
    const encoded = encodeStepString(sample)
    expect(encoded.startsWith("'")).toBe(true)
    expect(encoded.endsWith("'")).toBe(true)
    const inner = encoded.slice(1, -1)
    expect(decodeStepString(inner)).toBe(sample)
  })

  it('losslessly round-trips a multi-building, multi-story, multi-trade scene through IFC4 STEP and compiles identical sheets', () => {
    const orig = buildRichMultiBuildingScene()
    const exported = exportSceneToIfc4(orig, {
      projectName: 'Oak Residence & ADU',
      siteAddress: '420 Oak Ave, Pasadena, CA',
      author: 'Test Architect',
      timestampIso: '2026-12-04T12:00:00Z',
    })

    // Hidden wall must be skipped; 2 buildings + 3 storeys with cumulative stacking on 2F (+3.048m)
    expect(exported.stats.buildings).toBe(2)
    expect(exported.stats.storeys).toBe(3)
    expect(exported.stats.walls).toBe(12) // 4 + 4 + 4 (hidden wall excluded)
    expect(exported.ifc).toContain(".HIP_ROOF.")
    expect(exported.ifc).toContain('IFCFACETEDBREP(')

    const imported = importIfc4ToScene(exported.ifc)
    expect(imported.schema).toBe('IFC4')
    expect(imported.warnings).toEqual([])
    expect(imported.projectInfo.projectName).toBe('Oak Residence & ADU')
    expect(imported.projectInfo.siteAddress).toBe('420 Oak Ave, Pasadena, CA')
    expect(imported.stats.buildings).toBe(2)
    expect(imported.stats.levels).toBe(3)
    expect(imported.stats.walls).toBe(12)
    expect(imported.stats.doors).toBe(1)
    expect(imported.stats.windows).toBe(1)
    expect(imported.stats.slabs).toBe(1)
    expect(imported.stats.ceilings).toBe(1)
    expect(imported.stats.zones).toBe(1)
    expect(imported.stats.roofs).toBe(2)
    expect(imported.stats.stairs).toBe(1)
    expect(imported.stats.fences).toBe(1)
    expect(imported.stats.structuralMembers).toBe(2)
    expect(imported.stats.pipeRuns).toBe(1)
    expect(imported.stats.ductRuns).toBe(1)
    expect(imported.stats.conduitRuns).toBe(1)
    expect(imported.stats.equipmentAndFixtures).toBe(1)
    expect(imported.stats.furnishings).toBe(1)

    // Verify 2F stacked cumulatively to +3.048m while ADU 1F stayed at grade 0.0m!
    const lvl2 = imported.nodes.lvl2 as { baseElevation: number }
    const lvlAdu = imported.nodes.lvlAdu as { baseElevation: number }
    expect(lvl2.baseElevation).toBeCloseTo(3.048, 3)
    expect(lvlAdu.baseElevation).toBeCloseTo(0, 3)

    // Verify stitched 4-point pipe path & Unicode room name & slab hole survival
    const pipe = imported.nodes.pipe1 as { path: [number, number, number][]; nominalSize: string }
    expect(pipe.path.length).toBe(4)
    expect(pipe.path[0]).toEqual([0.5, 0.4, 0.5])
    expect(pipe.path[3]).toEqual([4.5, 2.8, 4.5])
    expect(pipe.nominalSize).toBe('3/4"')

    const zone = imported.nodes.z1 as { name: string; roomNumber: string }
    expect(zone.name).toBe('Café & Great Room')
    expect(zone.roomNumber).toBe('101')

    const slab = imported.nodes.slab1 as { holes: [number, number][][] }
    expect(slab.holes.length).toBe(1)
    expect(slab.holes[0]!.length).toBe(4)

    const furn = imported.nodes.furn1 as { type: string; sku: string; rotation: number }
    expect(furn.type).toBe('catalog:sku-item')
    expect(furn.sku).toBe('SKU-TABLE-84')
    expect(furn.rotation).toBeCloseTo(0.25, 3)

    // Verify re-imported scene compiles identically through compileDocumentSet
    const origComp = compileDocumentSet(orig as never)
    const rtComp = compileDocumentSet(imported.nodes as never)
    expect(rtComp.sheets.map((s) => s.sheetId)).toEqual(origComp.sheets.map((s) => s.sheetId))
    expect(rtComp.model.totalGrossAreaM2).toBeCloseTo(origComp.model.totalGrossAreaM2, 2)
  })

  it('imports external millimeter-scale & imperial-foot-scale IFC4 files with diagonal polygon walls & comments', () => {
    // Hand-crafted Revit/ArchiCAD-style IFC4 in MILLIMETRES with /* comments */, IFCMAPPEDITEM,
    // IFCCOMPOSITECURVE, and a 45-degree diagonal wall defined via IFCARBITRARYCLOSEDPROFILEDEF
    const mmIfc = `
ISO-10303-21;
HEADER;
/* Block comment inside header */
FILE_DESCRIPTION(('ViewDefinition [CoordinationView_V2.0]'),'2;1');
FILE_NAME('RevitExport.ifc','2026-12-04T09:00:00',('Architect'),('Firm'),'Revit','Revit 2026','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);
#2=IFCUNITASSIGNMENT((#1));
#3=IFCCARTESIANPOINT((0.,0.,0.));
#4=IFCDIRECTION((0.,0.,1.));
#5=IFCDIRECTION((1.,0.,0.));
#6=IFCAXIS2PLACEMENT3D(#3,#4,#5);
#7=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#6,$);
#8=IFCPROJECT('0001',$,'Millimeter Studio',$,$,$,$,(#7),#2);
#9=IFCLOCALPLACEMENT($,#6);
#10=IFCSITE('0002',$,'100 Revit Way',$,$,#9,$,$,.ELEMENT.,$,$,$,$,$);
#11=IFCBUILDING('0003',$,'Studio Building',$,$,#9,$,$,.ELEMENT.,$,$,$);
#12=IFCBUILDINGSTOREY('0004',$,'Ground Floor',$,$,#9,$,$,.ELEMENT.,0.);
#13=IFCRELAGGREGATES('r1',$,$,$,#8,(#10));
#14=IFCRELAGGREGATES('r2',$,$,$,#10,(#11));
#15=IFCRELAGGREGATES('r3',$,$,$,#11,(#12));
/* Diagonal wall from (0,0) to (4000,3000) mm = 5.0 m long, 200 mm thick, 3000 mm tall */
#20=IFCCARTESIANPOINT((0.,0.));
#21=IFCCARTESIANPOINT((4000.,3000.));
#22=IFCCARTESIANPOINT((3880.,3160.));
#23=IFCCARTESIANPOINT((-120.,160.));
#24=IFCPOLYLINE((#20,#21,#22,#23,#20));
#25=IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,#24);
#26=IFCEXTRUDEDAREASOLID(#25,#6,#4,3000.);
#27=IFCSHAPEREPRESENTATION(#7,'Body','SweptSolid',(#26));
#28=IFCPRODUCTDEFINITIONSHAPE($,$,(#27));
#29=IFCWALLSTANDARDCASE('w001',$,'Diagonal Exterior Wall',$,$,#9,#28,$,.STANDARD.);
/* Window hosted on diagonal wall via void/fill */
#30=IFCCARTESIANPOINT((2000.,1500.,900.));
#31=IFCAXIS2PLACEMENT3D(#30,#4,#5);
#32=IFCLOCALPLACEMENT(#9,#31);
#33=IFCOPENINGELEMENT('o001',$,'Win Opening',$,$,#32,$,$,.OPENING.);
#34=IFCRELVOIDSELEMENT('rv1',$,$,$,#29,#33);
#35=IFCWINDOW('win001',$,'Casement 1200x1400',$,$,#32,$,$,1400.,1200.,.WINDOW.,.NOTDEFINED.,$);
#36=IFCRELFILLSELEMENT('rf1',$,$,$,#33,#35);
#37=IFCRELCONTAINEDINSPATIALSTRUCTURE('rc1',$,$,$,(#29,#35),#12);
ENDSEC;
END-ISO-10303-21;
`
    const imp = importIfc4ToScene(mmIfc)
    expect(imp.stats.lengthUnitToMeters).toBe(0.001)
    expect(imp.stats.walls).toBe(1)
    expect(imp.stats.windows).toBe(1)

    const wall = Object.values(imp.nodes).find((n) => n.type === 'wall') as {
      start: [number, number]
      end: [number, number]
      height: number
      thickness: number
    }
    const wallLen = Math.hypot(wall.end[0] - wall.start[0], wall.end[1] - wall.start[1])
    expect(wallLen).toBeCloseTo(5.0, 2)
    expect(wall.height).toBeCloseTo(3.0, 2)
    expect(wall.thickness).toBeCloseTo(0.2, 2)

    const win = Object.values(imp.nodes).find((n) => n.type === 'window') as {
      width: number
      height: number
      sillHeight: number
      position: [number, number, number]
    }
    expect(win.width).toBeCloseTo(1.2, 2)
    expect(win.height).toBeCloseTo(1.4, 2)
    expect(win.sillHeight).toBeCloseTo(0.9, 2)
    expect(win.position[0]).toBeCloseTo(2.5, 1)

    // Verify FOOT conversion unit parsing
    const ftIfc = mmIfc
      .replace('#1=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);', "#1=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);\n#100=IFCDIMENSIONALEXPONENTS(1,0,0,0,0,0,0);\n#101=IFCMEASUREWITHUNIT(IFCLENGTHMEASURE(0.3048),#1);\n#102=IFCCONVERSIONBASEDUNIT(#100,.LENGTHUNIT.,'FOOT',#101);")
      .replace('#2=IFCUNITASSIGNMENT((#1));', '#2=IFCUNITASSIGNMENT((#102));')
    const impFt = importIfc4ToScene(ftIfc)
    expect(impFt.stats.lengthUnitToMeters).toBeCloseTo(0.3048, 4)
  })

  it('guards against malformed STEP files and cyclic IFCLOCALPLACEMENT chains', () => {
    expect(() => parseIfcStep('')).toThrow(/empty/i)
    expect(() => parseIfcStep('NOT A STEP FILE')).toThrow(/ISO-10303-21/i)
    expect(() => parseIfcStep('ISO-10303-21;\nHEADER;\nENDSEC;\nEND-ISO-10303-21;')).toThrow(/DATA/i)

    const cyclic = `ISO-10303-21;
HEADER;
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1=IFCAXIS2PLACEMENT3D($,$,$);
#2=IFCLOCALPLACEMENT(#3,#1);
#3=IFCLOCALPLACEMENT(#2,#1);
#4=IFCBUILDINGSTOREY('s1',$,'L1',$,$,#2,$,$,.ELEMENT.,0.);
ENDSEC;
END-ISO-10303-21;`
    const res = importIfc4ToScene(cyclic)
    expect(res.warnings.some((w) => w.includes('Cycle detected'))).toBe(true)
    expect(res.stats.levels).toBe(1)
  })

  it('supports docs_import_ifc merge & replace modes cleanly without duplicating child IDs', () => {
    const existing = {
      site_main: { id: 'site_main', type: 'site', name: 'Existing Site', parentId: null, children: ['b_old'] },
      b_old: { id: 'b_old', type: 'building', name: 'Old Building', parentId: 'site_main', children: ['lvl_old'] },
      lvl_old: { id: 'lvl_old', type: 'level', name: 'Old 1F', parentId: 'b_old', children: [] },
    }
    const sampleIfc = exportSceneToIfc4({
      lvl1: { id: 'lvl1', type: 'level', name: 'Imported 1F', baseElevation: 0 },
      w1: { id: 'w1', type: 'wall', name: 'Wall A', parentId: 'lvl1', start: [0, 0], end: [5, 0], height: 2.8, thickness: 0.15 },
    }).ifc

    // Merge mode keeps existing building and attaches imported building under existing site_main
    const merged = docsAgentOperations.docs_import_ifc(
      existing as never,
      { ifcContent: sampleIfc, mode: 'merge', offsetXZ: [10, 0] },
      {} as never,
    )
    expect(merged.changes.delete).toBeUndefined()
    expect(merged.result.deletedRootCount).toBe(0)
    const firstCreate = merged.changes.create![0]!
    expect(firstCreate.node.type).toBe('building')
    expect(firstCreate.parentId).toBe('site_main')
    // Every created node must have empty children[] so Pascal createNodes doesn't duplicate links
    for (const c of merged.changes.create!) {
      if (Array.isArray((c.node as Record<string, unknown>).children)) {
        expect(((c.node as Record<string, unknown>).children as unknown[]).length).toBe(0)
      }
    }
    const importedWall = merged.changes.create!.find((c) => c.node.type === 'wall')!.node as unknown as {
      start: [number, number]
      end: [number, number]
    }
    expect(importedWall.start[0]).toBeCloseTo(10, 3)
    expect(importedWall.end[0]).toBeCloseTo(15, 3)

    // Replace mode deletes old building root under site_main and preserves site_main
    const replaced = docsAgentOperations.docs_import_ifc(
      existing as never,
      { ifcContent: sampleIfc, mode: 'replace', initSheetSet: true },
      {} as never,
    )
    expect(replaced.changes.delete).toEqual(['b_old'])
    expect(replaced.result.deletedRootCount).toBe(1)
    expect(replaced.result.sheetSetId).toBeTruthy()
  })

  it('seals Phase 1 /audit-fix exporter regressions (IFC4 schema enums/arities, num(), level-less buildings, rings, stem walls, fences)', () => {
    const nodes: Record<string, Record<string, unknown>> = {
      b1: { id: 'b1', type: 'building', name: 'Main', position: [0, 0, 0] },
      lvl1: { id: 'lvl1', type: 'level', name: '1F', level: 0, baseElevation: 0, parentId: 'b1' },
      b2: { id: 'b2', type: 'building', name: 'ADU', position: [20, 0, 0], metadata: { isAdu: true } },
      // Wall with nullable/empty fields & building-parented wall on level-less b2
      wNull: { id: 'wNull', type: 'wall', parentId: 'lvl1', start: [0, 0], end: [4, 0], height: null, thickness: '' },
      wAdu: { id: 'wAdu', type: 'wall', parentId: 'b2', start: [0, 0], end: [3, 0], height: 2.7, thickness: 0.15 },
      // Already-closed slab polygon with adjacent duplicate vertex + thick slab + outdoor slab
      gradeSlab: { id: 'gradeSlab', type: 'slab', name: 'Site Grade', parentId: 'lvl1', elevation: -0.2, thickness: 0.1, polygon: [[-5, -5], [10, -5], [10, 10], [-5, 10]] },
      thickSlab: { id: 'thickSlab', type: 'slab', name: 'Thick Mat', parentId: 'lvl1', elevation: 0, thickness: 0.35, polygon: [[0, 0], [0, 0], [4, 0], [4, 3], [0, 3], [0, 0]] },
      outdoorSlab: { id: 'outdoorSlab', type: 'slab', name: 'Driveway', parentId: 'lvl1', elevation: 0, thickness: 0.1, polygon: [[5, 0], [8, 0], [8, 3], [5, 3]], metadata: { isOutdoor: true } },
      // Fence + panel + water softener (IFCFLOWTREATMENTDEVICE) + numeric 0.75" pipe + NaN property
      fence1: { id: 'fence1', type: 'fence', parentId: 'lvl1', start: [0, -1], end: [4, -1], height: 1.8, thickness: 0.05 },
      panel1: { id: 'panel1', type: 'electrical:panel', parentId: 'lvl1', position: [0.5, 1.4, 0.2], busRatingAmps: null, spaces: '' },
      softener1: { id: 'softener1', type: 'plumbing:equipment', name: 'Water Softener', equipmentKind: 'water-softener', parentId: 'lvl1', position: [1, 0, 1], airflowCfm: Number.NaN },
      pipeNum: { id: 'pipeNum', type: 'plumbing:pipe-run', parentId: 'lvl1', nominalSize: 0.75, path: [[0, 1, 0], [2, 1, 0]] },
    }

    const exp = exportSceneToIfc4(nodes, { includeStructural: false })
    expect(exp.stats.buildings).toBe(2) // level-less b2 preserved
    expect(exp.stats.fences).toBe(1)
    expect(exp.stats.structuralMembers).toBe(0) // fence not double-counted; stem walls gated by includeStructural + thick/outdoor guards
    expect(exp.ifc).toContain('.DISTRIBUTIONBOARD.')
    expect(exp.ifc).not.toContain('.MAINBOARD.')
    expect(exp.ifc).not.toContain("IFCLABEL('NaN')")
    // IFCFLOWTREATMENTDEVICE must have exactly 8 arguments (no 9th PredefinedType)
    const ftdMatch = exp.ifc.match(/IFCFLOWTREATMENTDEVICE\(([^;]+)\);/)
    expect(ftdMatch).not.toBeNull()
    expect(ftdMatch![1]!.split(',').length).toBe(8)
    expect(ftdMatch![1]!).not.toContain('.NOTDEFINED.')

    // Verify numeric 0.75" pipe exported with radius ~0.00953m (0.75 * 0.0254 / 2), not 0.375m
    const reimp = importIfc4ToScene(exp.ifc)
    const wNullRe = reimp.nodes.wNull as { height: number; thickness: number }
    expect(wNullRe.height).toBeCloseTo(2.743, 2)
    expect(wNullRe.thickness).toBeCloseTo(0.127, 2)
    const wAduRe = reimp.nodes.wAdu as { start: [number, number]; end: [number, number] }
    expect(wAduRe.start[0]).toBeCloseTo(20, 2) // stayed in b2's [20,0,0] coordinate frame
    expect(wAduRe.end[0]).toBeCloseTo(23, 2)
    const panelRe = reimp.nodes.panel1 as { busRatingAmps: number; spaces: number }
    expect(panelRe.busRatingAmps).toBe(200)
    expect(panelRe.spaces).toBe(40)
    expect(exp.ifc).toContain('IFCCIRCLEPROFILEDEF(.AREA.,$,#')
    const circleMatch = exp.ifc.match(/IFCCIRCLEPROFILEDEF\(\.AREA\.,\$,#\d+,([0-9.]+)\)/)
    expect(Number(circleMatch![1])).toBeCloseTo((0.75 * 0.0254) / 2, 4)
  })

  it('seals Phase 1 /audit-fix importer regressions (chained units, O(N) unclosed \\X2\\, \\S\\\', __proto__, IfcBeamStandardCase, unplaced storeys, Y-railing, reversed pipe)', () => {
    // 1. O(N) linear decodeStepString on massive unclosed \X2\ + empty \X2\\X0\ + \S\' (§)
    const hostile = '\\X2\\A'.repeat(20000)
    const t0 = performance.now()
    const decoded = decodeStepString(hostile)
    expect(performance.now() - t0).toBeLessThan(100)
    expect(decoded.length).toBe(hostile.length)
    expect(decodeStepString('A\\X2\\\\X0\\B')).toBe('AB')

    // 2. Chained FOOT -> 12 * INCH -> 25.4 * MM + \S\' string + __proto__ PascalId + unplaced storeys +
    //    horizontal IfcBeamStandardCase + Y-axis IFCRAILING + reversed 1st pipe segment
    const step = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION((''),'2;1');
FILE_NAME('Test.ifc','2026-12-04T00:00:00',(''),(''),'','','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);
#2=IFCDIMENSIONALEXPONENTS(1,0,0,0,0,0,0);
#3=IFCMEASUREWITHUNIT(IFCLENGTHMEASURE(25.4),#1);
#4=IFCCONVERSIONBASEDUNIT(#2,.LENGTHUNIT.,'INCH',#3);
#5=IFCMEASUREWITHUNIT(IFCLENGTHMEASURE(12.),#4);
#6=IFCCONVERSIONBASEDUNIT(#2,.LENGTHUNIT.,'FOOT',#5);
#7=IFCUNITASSIGNMENT((#6));
#8=IFCCARTESIANPOINT((0.,0.,0.));
#9=IFCDIRECTION((0.,0.,1.));
#10=IFCDIRECTION((1.,0.,0.));
#11=IFCDIRECTION((0.,1.,0.));
#12=IFCAXIS2PLACEMENT3D(#8,#9,#10);
#13=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#12,$);
#14=IFCPROJECT('p1',$,'BauGB \\S\\' 34 Project',$,$,$,$,(#13),#7);
#15=IFCLOCALPLACEMENT($,#12);
#16=IFCSITE('s1',$,'Site',$,$,#15,$,$,.ELEMENT.,$,$,$,$,$);
#17=IFCBUILDING('b1',$,'Bldg',$,$,#15,$,$,.ELEMENT.,$,$,$);
#18=IFCBUILDINGSTOREY('st1',$,'1F',$,$,$,$,$,.ELEMENT.,0.);
#19=IFCBUILDINGSTOREY('st2',$,'2F',$,$,$,$,$,.ELEMENT.,10.);
#20=IFCRELAGGREGATES('r1',$,$,$,#14,(#16));
#21=IFCRELAGGREGATES('r2',$,$,$,#16,(#17));
#22=IFCRELAGGREGATES('r3',$,$,$,#17,(#18,#19));
/* Horizontal IfcBeamStandardCase: 0.5ft wide x 1.0ft deep extruded 10ft along +X (world) via local Z = +X */
#30=IFCCARTESIANPOINT((0.,0.,9.));
#31=IFCAXIS2PLACEMENT3D(#30,#10,#11);
#32=IFCLOCALPLACEMENT($,#31);
#33=IFCAXIS2PLACEMENT2D(#8,#10);
#34=IFCRECTANGLEPROFILEDEF(.AREA.,$,#33,0.5,1.0);
#35=IFCEXTRUDEDAREASOLID(#34,#12,#9,10.);
#36=IFCSHAPEREPRESENTATION(#13,'Body','SweptSolid',(#35));
#37=IFCPRODUCTDEFINITIONSHAPE($,$,(#36));
#38=IFCBEAM('bm1',$,'Main Beam',$,$,#32,#37,$,.BEAM.);
/* Hostile __proto__ PascalId Pset attached to #38 */
#39=IFCPROPERTYSINGLEVALUE('PascalId',$,IFCLABEL('__proto__'),$);
#40=IFCPROPERTYSET('ps1',$,'Pset_PascalStructural',$,(#39));
#41=IFCRELDEFINESBYPROPERTIES('rd1',$,$,$,(#38),#40);
/* North-South IFCRAILING running 10ft along local Y */
#50=IFCRECTANGLEPROFILEDEF(.AREA.,$,#33,0.2,10.);
#51=IFCEXTRUDEDAREASOLID(#50,#12,#9,3.5);
#52=IFCSHAPEREPRESENTATION(#13,'Body','SweptSolid',(#51));
#53=IFCPRODUCTDEFINITIONSHAPE($,$,(#52));
#54=IFCRAILING('rl1',$,'NS Fence',$,$,#15,#53,$,.BALUSTRADE.);
/* Reversed 1st pipe segment (B->A) followed by 2nd segment (B->C) */
#60=IFCCARTESIANPOINT((10.,0.,3.));
#61=IFCDIRECTION((-1.,0.,0.));
#62=IFCAXIS2PLACEMENT3D(#60,#61,#11);
#63=IFCLOCALPLACEMENT($,#62);
#64=IFCCIRCLEPROFILEDEF(.AREA.,$,#33,0.1);
#65=IFCEXTRUDEDAREASOLID(#64,#12,#9,10.);
#66=IFCSHAPEREPRESENTATION(#13,'Body','SweptSolid',(#65));
#67=IFCPRODUCTDEFINITIONSHAPE($,$,(#66));
#68=IFCPIPESEGMENT('pp1',$,'Run #1',$,$,#63,#67,'pipe_rev',.RIGIDSEGMENT.);
#69=IFCAXIS2PLACEMENT3D(#60,#11,#10);
#70=IFCLOCALPLACEMENT($,#69);
#71=IFCPIPESEGMENT('pp2',$,'Run #2',$,$,#70,#67,'pipe_rev',.RIGIDSEGMENT.);
#80=IFCRELCONTAINEDINSPATIALSTRUCTURE('rc1',$,$,$,(#38,#54,#68,#71),#18);
ENDSEC;
END-ISO-10303-21;`

    const imp = importIfc4ToScene(step, { targetSiteId: 'site_1' })
    expect(imp.stats.lengthUnitToMeters).toBeCloseTo(0.3048, 5) // chained FOOT -> 12 * 25.4 * 0.001
    expect(imp.projectInfo.projectName).toBe('BauGB § 34 Project')
    // Unplaced 2F storey uses attrElev (10 ft = 3.048 m), NOT collapsed to 0
    const storeys = Object.values(imp.nodes).filter((n) => n.type === 'level') as Array<{ name: string; baseElevation: number }>
    expect(storeys.find((s) => s.name === '2F')!.baseElevation).toBeCloseTo(3.048, 2)
    // Prototype pollution blocked & horizontal beam reconstructed (length 10ft = 3.048m)
    expect(Object.getPrototypeOf(imp.nodes)).toBe(Object.prototype)
    expect(Object.hasOwn(imp.nodes, '__proto__')).toBe(false)
    const beam = Object.values(imp.nodes).find((n) => n.type === 'structural:beam') as { start: [number, number]; end: [number, number] }
    expect(beam).toBeDefined()
    expect(Math.hypot(beam.end[0] - beam.start[0], beam.end[1] - beam.start[1])).toBeCloseTo(3.048, 2)
    // Y-axis railing length = 10ft (3.048m), thickness = 0.2ft (0.061m)
    const fence = Object.values(imp.nodes).find((n) => n.type === 'fence') as { start: [number, number]; end: [number, number]; thickness: number }
    expect(Math.hypot(fence.end[0] - fence.start[0], fence.end[1] - fence.start[1])).toBeCloseTo(3.048, 2)
    expect(fence.thickness).toBeCloseTo(0.061, 2)
    // Reversed first pipe segment stitched cleanly into 3-point polyline [A, B, C] (no backtrack spike)
    const pipe = Object.values(imp.nodes).find((n) => n.type === 'plumbing:pipe-run') as { path: [number, number, number][] }
    expect(pipe.path.length).toBe(3)
    expect(pipe.path[0]![0]).toBeCloseTo(0, 2)
    expect(pipe.path[1]![0]).toBeCloseTo(3.048, 2)
    expect(pipe.path[2]![2]).toBeCloseTo(-3.048, 2)
  })

  it('seals Phase 1 /audit-fix docs_import_ifc agent-operation & tool-annotation regressions', () => {
    const multiSite = {
      site_1: { id: 'site_1', type: 'site', name: 'Site 1', parentId: null, children: ['b1'] },
      b1: { id: 'b1', type: 'building', name: 'B1', parentId: 'site_1', children: ['lvl1'] },
      lvl1: { id: 'lvl1', type: 'level', name: '1F', parentId: 'b1', children: [] },
      site_2: { id: 'site_2', type: 'site', name: 'Site 2', parentId: null, children: ['b2'] },
      b2: { id: 'b2', type: 'building', name: 'B2', parentId: 'site_2', children: ['lvl_survive'] },
      lvl_survive: { id: 'lvl_survive', type: 'level', name: '2F', parentId: 'b2', children: ['docset_1'] },
      docset_1: { id: 'docset_1', type: 'docs:sheet-set', name: 'Existing Set', parentId: 'lvl_survive', visible: true },
    }
    const ifc = exportSceneToIfc4({
      lvl_survive: { id: 'lvl_survive', type: 'level', name: 'Imp 1F', baseElevation: 0 },
      w1: { id: 'w1', type: 'wall', parentId: 'lvl_survive', start: [0, 0], end: [4, 0], height: 2.8, thickness: 0.15 },
    }).ifc

    // 1. Invalid targetSiteId must refuse instead of wiping fallback site
    expect(() =>
      docsAgentOperations.docs_import_ifc(multiSite as never, { ifcContent: ifc, mode: 'replace', targetSiteId: 'typo_site' }, {} as never),
    ).toThrow(/does not exist/i)

    // 2. Replace on site_1 keeps site_2's surviving `lvl_survive` ID protected and reuses surviving `docset_1`
    const rep = docsAgentOperations.docs_import_ifc(
      multiSite as never,
      { ifcContent: ifc, mode: 'replace', targetSiteId: 'site_1', initSheetSet: true },
      {} as never,
    )
    expect(rep.changes.delete).toEqual(['b1'])
    const createdIds = rep.changes.create!.map((c) => c.node.id)
    expect(createdIds).not.toContain('lvl_survive')
    expect(rep.changes.create!.filter((c) => String(c.node.type) === 'docs:sheet-set').length).toBe(0)
    expect(rep.result.sheetSetId).toBe('docset_1')

    // 3. Empty DATA IFC refuses without wiping existing scene
    const emptyIfc = `ISO-10303-21;\nHEADER;\nFILE_SCHEMA(('IFC4'));\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;`
    expect(() =>
      docsAgentOperations.docs_import_ifc(multiSite as never, { ifcContent: emptyIfc, mode: 'replace' }, {} as never),
    ).toThrow(/no importable/i)

    // 4. Phase 4 Delta: replaced IDs never collide with changes.delete (order-independent host safety)
    const sameIdIfc = exportSceneToIfc4({
      b1: { id: 'b1', type: 'building', name: 'New B1' },
      lvl1: { id: 'lvl1', type: 'level', name: 'New 1F', parentId: 'b1', baseElevation: 0 },
      w1: { id: 'w1', type: 'wall', parentId: 'lvl1', start: [0, 0], end: [4, 0], height: 2.8, thickness: 0.15 },
    }).ifc
    const repDisjoint = docsAgentOperations.docs_import_ifc(
      multiSite as never,
      { ifcContent: sameIdIfc, mode: 'replace', targetSiteId: 'site_1' },
      {} as never,
    )
    const delSet = new Set(repDisjoint.changes.delete ?? [])
    for (const c of repDisjoint.changes.create ?? []) {
      expect(delSet.has(c.node.id)).toBe(false)
    }
  })

  it('seals Phase 4 delta regressions (\\S\\\\\\ -> Ü, horizontal-punch IFCOPENINGELEMENT, horizontal polygon IFCBEAM)', () => {
    expect(decodeStepString('\\S\\\\\\')).toBe('Ü')
    const step = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION((''),'2;1');
FILE_NAME('Delta.ifc','2026-12-04T00:00:00',(''),(''),'','','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);
#2=IFCUNITASSIGNMENT((#1));
#3=IFCCARTESIANPOINT((0.,0.,0.));
#4=IFCDIRECTION((0.,0.,1.));
#5=IFCDIRECTION((1.,0.,0.));
#6=IFCDIRECTION((0.,1.,0.));
#7=IFCAXIS2PLACEMENT3D(#3,#4,#5);
#8=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#7,$);
#9=IFCPROJECT('p1',$,'M\\S\\\\\\ller \\S\\'' Haus',$,$,$,$,(#8),#2);
#10=IFCLOCALPLACEMENT($,#7);
#11=IFCSITE('s1',$,'Site',$,$,#10,$,$,.ELEMENT.,$,$,$,$,$);
#12=IFCBUILDING('b1',$,'Bldg',$,$,#10,$,$,.ELEMENT.,$,$,$);
#13=IFCBUILDINGSTOREY('st1',$,'1F',$,$,#10,$,$,.ELEMENT.,0.);
#14=IFCRELAGGREGATES('r1',$,$,$,#9,(#11));
#15=IFCRELAGGREGATES('r2',$,$,$,#11,(#12));
#16=IFCRELAGGREGATES('r3',$,$,$,#12,(#13));
/* Wall along X: 6m x 0.2m x 3m */
#20=IFCAXIS2PLACEMENT2D(#3,#5);
#21=IFCRECTANGLEPROFILEDEF(.AREA.,$,#20,6.,0.2);
#22=IFCCARTESIANPOINT((3.,0.,0.));
#23=IFCAXIS2PLACEMENT3D(#22,#4,#5);
#24=IFCEXTRUDEDAREASOLID(#21,#23,#4,3.);
#25=IFCSHAPEREPRESENTATION(#8,'Body','SweptSolid',(#24));
#26=IFCPRODUCTDEFINITIONSHAPE($,$,(#25));
#27=IFCWALL('w1',$,'Wall',$,$,#10,#26,$,.STANDARD.);
/* Horizontal-punch IFCOPENINGELEMENT: local X=0.9m width, local Y=2.1m height, local Z=0.25m through wall (axis=+Y, ref=+X) */
#30=IFCCARTESIANPOINT((2.,-0.125,1.05));
#31=IFCAXIS2PLACEMENT3D(#30,#6,#5);
#32=IFCLOCALPLACEMENT(#10,#31);
#33=IFCRECTANGLEPROFILEDEF(.AREA.,$,#20,0.9,2.1);
#34=IFCEXTRUDEDAREASOLID(#33,#7,#4,0.25);
#35=IFCSHAPEREPRESENTATION(#8,'Body','SweptSolid',(#34));
#36=IFCPRODUCTDEFINITIONSHAPE($,$,(#35));
#37=IFCOPENINGELEMENT('o1',$,'DoorVoid',$,$,#32,#36,$,.OPENING.);
#38=IFCRELVOIDSELEMENT('rv1',$,$,$,#27,#37);
/* Door without OverallHeight/OverallWidth attributes so it derives from horizontal-punch opening bounds */
#39=IFCDOOR('d1',$,'Door',$,$,#32,$,$,$,$,.DOOR.,.NOTDEFINED.,$);
#40=IFCRELFILLSELEMENT('rf1',$,$,$,#37,#39);
/* Arbitrary polygon horizontal diagonal beam (0.2m wide x 0.3m deep x 4m long along 45 deg) */
#50=IFCDIRECTION((0.70710678,0.70710678,0.));
#51=IFCDIRECTION((-0.70710678,0.70710678,0.));
#52=IFCCARTESIANPOINT((0.,0.,2.5));
#53=IFCAXIS2PLACEMENT3D(#52,#50,#51);
#54=IFCLOCALPLACEMENT(#10,#53);
#55=IFCCARTESIANPOINT((-0.1,0.));
#56=IFCCARTESIANPOINT((0.1,0.));
#57=IFCCARTESIANPOINT((0.1,0.3));
#58=IFCCARTESIANPOINT((-0.1,0.3));
#59=IFCPOLYLINE((#55,#56,#57,#58,#55));
#60=IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,#59);
#61=IFCEXTRUDEDAREASOLID(#60,#7,#4,4.);
#62=IFCSHAPEREPRESENTATION(#8,'Body','SweptSolid',(#61));
#63=IFCPRODUCTDEFINITIONSHAPE($,$,(#62));
#64=IFCBEAM('bm1',$,'Diag Steel Beam',$,$,#54,#63,$,.BEAM.);
#70=IFCRELCONTAINEDINSPATIALSTRUCTURE('rc1',$,$,$,(#27,#39,#64),#13);
ENDSEC;
END-ISO-10303-21;`

    const imp = importIfc4ToScene(step)
    expect(imp.projectInfo.projectName).toBe('MÜller § Haus')
    const door = Object.values(imp.nodes).find((n) => n.type === 'door') as { width: number; height: number }
    expect(door.width).toBeCloseTo(0.9, 2)
    expect(door.height).toBeCloseTo(2.1, 2)
    const beam = Object.values(imp.nodes).find((n) => n.type === 'structural:beam') as {
      start: [number, number]
      end: [number, number]
      widthIn: number
      depthIn: number
    }
    expect(Math.hypot(beam.end[0] - beam.start[0], beam.end[1] - beam.start[1])).toBeCloseTo(4.0, 2)
    expect(beam.widthIn).toBeCloseTo(0.2 / 0.0254, 1)
    expect(beam.depthIn).toBeCloseTo(0.3 / 0.0254, 1)
  })
})
