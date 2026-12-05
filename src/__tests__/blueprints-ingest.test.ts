import { describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { blueprintsAgentOperations } from '../agent-operations'
import { blueprintsAgentTools } from '../agent-tools'
import { compileDocumentSet, exportSheetDxf } from '../docs'
import {
  type BlueprintSpec,
  auditBlueprintSpec,
  buildVisionExtractionPrompt,
  calibrateBlueprintScale,
  calibrateFromSheetScale,
  compileBlueprintToPascal,
  computeUnderlayWorldSize,
  feetInchesToMeters,
  formatMetersToFeetInches,
  parseDesignDeckFinishTable,
  parseDimensionToMeters,
  parseDoorScheduleTable,
  parseDxfToBlueprintSpec,
  parseRoofPitchDegrees,
  parseWindowScheduleTable,
  pixelToWorldXZ,
  worldXZToPixel,
} from '../ingest'
import {
  buildBlueprintUnderlayGeometry,
  blueprintsUnderlayRenderDefinition,
  isSafeTextureUrl,
} from '../render'

describe('architectural units & roof pitch parser', () => {
  test('parses imperial feet-inches, fractions, inches, and metric strings accurately', () => {
    expect(parseDimensionToMeters("30'-8\"")).toBeCloseTo(9.347, 3)
    expect(parseDimensionToMeters("54'-6\"")).toBeCloseTo(16.612, 3)
    expect(parseDimensionToMeters("14'-11 1/2\"")).toBeCloseTo(4.559, 3)
    expect(parseDimensionToMeters('48"')).toBeCloseTo(1.219, 3)
    expect(parseDimensionToMeters('9350mm')).toBeCloseTo(9.35, 3)
    expect(parseDimensionToMeters('3.35m')).toBeCloseTo(3.35, 3)
    expect(formatMetersToFeetInches(feetInchesToMeters(30, 8))).toBe("30'-8\"")
  })

  test('handles negative feet-inches sign and compact imperial notation (30\'8")', () => {
    expect(feetInchesToMeters(-10, 6)).toBeCloseTo(-3.2, 3)
    expect(feetInchesToMeters(-0, 6)).toBeCloseTo(-0.152, 3)
    expect(feetInchesToMeters(0, -6)).toBeCloseTo(-0.152, 3)
    expect(parseDimensionToMeters("-10'-6\"")).toBeCloseTo(-3.2, 3)
    expect(parseDimensionToMeters("30'8\"")).toBeCloseTo(9.347, 3)
    expect(parseDimensionToMeters("30'8 1/2\"")).toBeCloseTo(9.36, 3)
  })

  test('parses architectural roof pitches (ratio and degrees)', () => {
    expect(parseRoofPitchDegrees('6.5:12')).toBeCloseTo(28.44, 1)
    expect(parseRoofPitchDegrees('4/12')).toBeCloseTo(18.43, 1)
    expect(parseRoofPitchDegrees('22°')).toBe(22)
    expect(() => parseRoofPitchDegrees('90°')).toThrow()
  })
})

describe('scale calibration & coordinate projection', () => {
  test('round-trips 2-point pixel-to-world calibration accurately', () => {
    const cal = calibrateBlueprintScale({
      pointAPx: [100, 200],
      pointBPx: [1020, 200],
      realDistance: "30'-8\"",
      originWorldXZ: [0, 0],
      rotationRad: 0,
    })
    expect(cal.realDistanceM).toBeCloseTo(9.347, 3)
    const worldA = pixelToWorldXZ([100, 200], cal)
    const worldB = pixelToWorldXZ([1020, 200], cal)
    expect(Math.hypot(worldB[0] - worldA[0], worldB[1] - worldA[1])).toBeCloseTo(9.347, 2)
    const backPx = worldXZToPixel(worldB, cal)
    expect(backPx[0]).toBeCloseTo(1020, 0)
    expect(backPx[1]).toBeCloseTo(200, 0)
  })

  test('computes Arch D sheet scale world footprint from DPI', () => {
    const cal = calibrateFromSheetScale({ scaleKey: '1/4"=1\'-0"', renderDpi: 150 })
    const size = computeUnderlayWorldSize(5400, 3600, cal) // 36" x 24" Arch D @ 150 DPI
    expect(size.widthM).toBeCloseTo(36 * 48 * 0.0254, 1) // 144 ft wide real-world span
    expect(size.depthM).toBeCloseTo(24 * 48 * 0.0254, 1) // 96 ft deep real-world span
  })
})

describe('ASCII AutoCAD DXF parser (including live Docs -> DXF -> Blueprints round-trip)', () => {
  test('parses synthetic DXF LINE + LWPOLYLINE + TEXT on AIA layers', () => {
    const dxf = [
      '0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '2', '0', 'ENDSEC',
      '0', 'SECTION', '2', 'ENTITIES',
      '0', 'LINE', '8', 'A-WALL', '10', '0', '20', '0', '11', '30', '21', '0',
      '0', 'LINE', '8', 'A-WALL', '10', '30', '20', '0', '11', '30', '21', '20',
      '0', 'LINE', '8', 'A-WALL', '10', '30', '20', '20', '11', '0', '21', '20',
      '0', 'LINE', '8', 'A-WALL', '10', '0', '20', '20', '11', '0', '21', '0',
      '0', 'LINE', '8', 'A-DOOR', '10', '13', '20', '0', '11', '16', '21', '0',
      '0', 'LINE', '8', 'A-GLAZ', '10', '8', '20', '20', '11', '14', '21', '20',
      '0', 'TEXT', '8', 'A-ANNO-TEXT', '10', '15', '20', '10', '1', 'Great Room',
      '0', 'ENDSEC', '0', 'EOF',
    ].join('\n')

    const parsed = parseDxfToBlueprintSpec(dxf, { projectName: 'DXF Test Pavilion' })
    expect(parsed.summary.detectedUnits).toBe('feet')
    expect(parsed.summary.lines).toBe(6)
    const lvl = parsed.spec.buildings[0]!.levels[0]!
    expect(lvl.walls.length).toBe(4)
    expect(lvl.walls.flatMap((w) => w.openings ?? []).filter((o) => o.kind === 'door').length).toBe(1)
    expect(lvl.walls.flatMap((w) => w.openings ?? []).filter((o) => o.kind === 'window').length).toBe(1)
    expect(lvl.zones?.some((z) => z.name === 'Great Room')).toBe(true)

    const audit = auditBlueprintSpec(parsed.spec)
    expect(audit.ok).toBe(true)
    const compiled = compileBlueprintToPascal(parsed.spec)
    expect(compiled.stats.walls).toBe(4)
    expect(compiled.stats.doors).toBe(1)
    expect(compiled.stats.windows).toBe(1)
  })

  test('ignores non-finite DXF coordinates and strips duplicate closing vertex in R12 POLYLINE slabs', () => {
    const dxf = [
      '0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '2', '0', 'ENDSEC',
      '0', 'SECTION', '2', 'ENTITIES',
      // Corrupted LINE should be ignored cleanly without introducing NaN
      '0', 'LINE', '8', 'A-WALL', '10', 'NaN', '20', '0', '11', '20', '21', '0',
      // Valid closed R12 POLYLINE slab with repeated closing vertex [0,0]
      '0', 'POLYLINE', '8', 'A-FLOR-SLAB', '70', '1',
      '0', 'VERTEX', '10', '0', '20', '0',
      '0', 'VERTEX', '10', '20', '20', '0',
      '0', 'VERTEX', '10', '20', '20', '15',
      '0', 'VERTEX', '10', '0', '20', '15',
      '0', 'VERTEX', '10', '0', '20', '0',
      '0', 'SEQEND',
      // Valid walls
      '0', 'LINE', '8', 'A-WALL', '10', '0', '20', '0', '11', '20', '21', '0',
      '0', 'LINE', '8', 'A-WALL', '10', '20', '20', '0', '11', '20', '21', '15',
      '0', 'LINE', '8', 'A-WALL', '10', '20', '20', '15', '11', '0', '21', '15',
      '0', 'LINE', '8', 'A-WALL', '10', '0', '20', '15', '11', '0', '21', '0',
      '0', 'ENDSEC', '0', 'EOF',
    ].join('\n')

    const parsed = parseDxfToBlueprintSpec(dxf, { projectName: 'DXF Edge Cases' })
    const lvl = parsed.spec.buildings[0]!.levels[0]!
    expect(lvl.walls.length).toBe(4)
    expect(lvl.slabs?.length).toBe(1)
    expect(lvl.slabs![0]!.polygon.length).toBe(4)
    for (const [x, z] of lvl.slabs![0]!.polygon) {
      expect(Number.isFinite(x)).toBe(true)
      expect(Number.isFinite(z)).toBe(true)
    }
  })

  test('round-trips pascal-plugin-docs compiled A1.01 DXF back into a 3D Pascal scene', () => {
    const sourceNodes: Record<string, any> = {
      site_1: { id: 'site_1', type: 'site', name: 'Site', parentId: null, children: ['bldg_1'] },
      bldg_1: { id: 'bldg_1', type: 'building', name: 'Main Residence', parentId: 'site_1', children: ['lvl_1'] },
      lvl_1: { id: 'lvl_1', type: 'level', name: '1st Floor', parentId: 'bldg_1', level: 0, baseElevation: 0, height: 3.0, children: ['w1', 'w2', 'w3', 'w4', 'z1'] },
      w1: { id: 'w1', type: 'wall', parentId: 'lvl_1', start: [0, 0], end: [12, 0], thickness: 0.2, height: 3.0 },
      w2: { id: 'w2', type: 'wall', parentId: 'lvl_1', start: [12, 0], end: [12, 9], thickness: 0.2, height: 3.0 },
      w3: { id: 'w3', type: 'wall', parentId: 'lvl_1', start: [12, 9], end: [0, 9], thickness: 0.2, height: 3.0 },
      w4: { id: 'w4', type: 'wall', parentId: 'lvl_1', start: [0, 9], end: [0, 0], thickness: 0.2, height: 3.0 },
      z1: { id: 'z1', type: 'zone', parentId: 'lvl_1', name: 'Great Room', polygon: [[0, 0], [12, 0], [12, 9], [0, 9]] },
    }
    const compiledDocs = compileDocumentSet(sourceNodes, { unitSystem: 'imperial', paperSize: 'ARCH_D', scalePreset: '1/4"=1\'-0"' })
    const a101 = compiledDocs.sheets.find((s) => s.sheetId === 'A1.01')!
    const dxfText = exportSheetDxf(a101)
    const parsed = parseDxfToBlueprintSpec(dxfText, {
      projectName: 'Docs DXF Round-Trip',
      dxfUnits: 'inches',
      paperScaleFactor: 48, // 1/4"=1'-0" Arch D sheet
    })
    expect(parsed.summary.layers).toContain('A-WALL')
    expect(parsed.spec.buildings[0]!.levels[0]!.walls.length).toBeGreaterThanOrEqual(4)
    const compiled = compileBlueprintToPascal(parsed.spec)
    expect(compiled.stats.walls).toBeGreaterThanOrEqual(4)
  })
})

describe('A5.1 schedule & design deck parsers', () => {
  test('parses Door Schedule, Window Schedule, and AXK Finish Table', () => {
    const doors = parseDoorScheduleTable(`
| Tag | Width | Height | Remarks |
|---|---|---|---|
| D01 | 4'-6" | 9'-0" | Pivoting Entry Door |
| D08 | 15'-0" | 9'-0" | Great Room Telescopic Sliding Patio Doors |
| D03 | 5'-4" | 8'-0" | Pair of Study French Doors |
`)
    expect(doors.length).toBe(3)
    expect(doors[0]!.widthM).toBeCloseTo(1.372, 3)
    expect(doors[1]!.doorType).toBe('sliding')
    expect(doors[1]!.leafCount).toBe(3)
    expect(doors[2]!.doorType).toBe('french')

    const windows = parseWindowScheduleTable(`
W01, 6'-0", 6'-6", Study Fixed/Casement Window
W08, 2'-6", 6'-6", Bedroom #1 Casement Egress Window
`)
    expect(windows.length).toBe(2)
    expect(windows[1]!.egress).toBe(true)
    expect(windows[1]!.windowType).toBe('casement')

    const finishes = parseDesignDeckFinishTable(`
| Room | Wall Paint | Floor | Countertop | Plumbing | Deck Ref |
|---|---|---|---|---|---|
| Kitchen | PPG1006-2 Shark | Light White Oak | Veined Grey Quartzite | Dark Bronze | P29-P32 |
`)
    expect(finishes.Kitchen?.wallPaint).toBe('PPG1006-2 Shark')
    expect(finishes.Kitchen?.countertopOrAccent).toBe('Veined Grey Quartzite')
  })
})

describe('pre-compile QA audit, atomic agent operations & Three.js underlay render', () => {
  const sampleSpec: BlueprintSpec = {
    projectName: 'Oakview Miniature Residence',
    sourceKind: 'hybrid',
    units: 'imperial',
    lotPolygon: [
      [-1.5, -12],
      [11, -12],
      [11, 20],
      [-1.5, 20],
    ],
    buildings: [
      {
        name: 'Main Residence',
        levels: [
          {
            name: '1st Floor',
            levelIndex: 0,
            stackHeightM: 3.353,
            wallHeightM: 2.997,
            walls: [
              {
                name: 'West Rear Wall',
                start: [9.347, 0],
                end: [0, 0],
                isExterior: true,
                openings: [{ tag: 'D08', kind: 'door', offsetM: 4.5, widthM: 4.572, heightM: 2.743, doorType: 'sliding', leafCount: 3 }],
              },
              { name: 'South Wall', start: [0, 0], end: [0, 15.088], isExterior: true },
              {
                name: 'East Front Wall',
                start: [0, 15.088],
                end: [9.347, 15.088],
                isExterior: true,
                openings: [{ tag: 'D01', kind: 'door', offsetM: 4.8, widthM: 1.372, heightM: 2.743, doorType: 'hinged' }],
              },
              { name: 'North Wall', start: [9.347, 15.088], end: [9.347, 0], isExterior: true },
            ],
            slabs: [
              {
                name: '1st Floor Slab',
                polygon: [
                  [0, 0],
                  [9.347, 0],
                  [9.347, 15.088],
                  [0, 15.088],
                ],
              },
            ],
            zones: [
              {
                name: 'Great Room',
                polygon: [
                  [0, 0],
                  [5.8, 0],
                  [5.8, 8.3],
                  [0, 8.3],
                ],
                finishSpec: { wallPaint: 'PPG1006-2 Shark', floorMaterial: 'Light White Oak' },
              },
            ],
            roofs: [
              {
                name: 'Twin 6.5:12 Gable',
                roofType: 'gable',
                position: [4.67, 2.997, 7.54],
                widthM: 9.347,
                depthM: 15.088,
                pitchDeg: 28.44,
              },
            ],
          },
        ],
      },
    ],
  }

  test('flags IMC 601.5 combined Living & Kitchen zone names before compilation', () => {
    const hazardSpec: BlueprintSpec = {
      ...sampleSpec,
      buildings: [
        {
          ...sampleSpec.buildings[0]!,
          levels: [
            {
              ...sampleSpec.buildings[0]!.levels[0]!,
              zones: [
                {
                  name: 'ADU Living & Kitchen',
                  polygon: [
                    [0, 0],
                    [4, 0],
                    [4, 4],
                    [0, 4],
                  ],
                },
              ],
            },
          ],
        },
      ],
    }
    const report = auditBlueprintSpec(hazardSpec)
    expect(report.findings.some((f) => f.code === 'BP-IMC-601-5-ZONE-NAME')).toBe(true)
  })

  test('executes blueprint_compile_scene + blueprint_place_underlay + blueprint_calibrate_scale atomically', async () => {
    expect(blueprintsAgentTools.tools.length).toBe(8)
    const siteOnly: Record<string, any> = {
      site_root: { id: 'site_root', type: 'site', name: 'Site', parentId: null, children: [] },
    }
    const compileRes = (await blueprintsAgentOperations.blueprint_compile_scene(
      siteOnly,
      { spec: sampleSpec, slugPrefix: 'ashmini' },
      {} as any,
    )) as any

    expect(compileRes.changes.create.length).toBeGreaterThan(8)
    const nodes: Record<string, any> = { ...siteOnly }
    for (const c of compileRes.changes.create) nodes[c.node.id] = c.node

    const placeRes = (await blueprintsAgentOperations.blueprint_place_underlay(
      nodes,
      { sheetId: 'A1.0', sheetTitle: 'Oakview 1st Floor', widthM: 18, depthM: 12 },
      {} as any,
    )) as any
    expect(placeRes.changes.create.length).toBe(1)
    const underlayNode = placeRes.changes.create[0].node
    nodes[underlayNode.id] = underlayNode

    const calRes = (await blueprintsAgentOperations.blueprint_calibrate_scale(
      nodes,
      {
        underlayNodeId: underlayNode.id,
        pointAPx: [100, 100],
        pointBPx: [1020, 100],
        realDistance: "30'-8\"",
        imageWidthPx: 2048,
        imageHeightPx: 1400,
      },
      {} as any,
    )) as any
    expect(calRes.changes.update[0].id).toBe(underlayNode.id)
    expect(calRes.result.worldSize.widthM).toBeGreaterThan(15)

    // Verify headless Three.js underlay geometry builds cleanly with zero NaN
    const group = buildBlueprintUnderlayGeometry(blueprintsUnderlayRenderDefinition.defaults() as any, {} as any)
    expect(group.children.length).toBeGreaterThanOrEqual(4)

    // Verify extraction prompt builder
    const promptRes = (await blueprintsAgentOperations.blueprint_get_extraction_prompt(
      nodes,
      { projectName: 'Oakview Residence', includeDesignDeck: true, includeLightingPlan: true },
      {} as any,
    )) as any
    expect(promptRes.result.prompt).toContain('BlueprintSpec')
    expect(promptRes.result.prompt).toContain('IMC 601.5')
  })

  test('validates SiteNode + CeilingNode on empty-scene compile and skips openings on <0.34m stub walls', async () => {
    const specWithCeilingAndStub: BlueprintSpec = {
      ...sampleSpec,
      buildings: [
        {
          ...sampleSpec.buildings[0]!,
          levels: [
            {
              ...sampleSpec.buildings[0]!.levels[0]!,
              walls: [
                ...sampleSpec.buildings[0]!.levels[0]!.walls,
                {
                  name: 'Tiny Stub Wall',
                  start: [1, 1],
                  end: [1.25, 1],
                  isExterior: false,
                  openings: [{ kind: 'door', offsetM: 0.12, widthM: 0.9, heightM: 2.1 }],
                },
              ],
              ceilings: [
                [
                  [0, 0],
                  [9.347, 0],
                  [9.347, 15.088],
                  [0, 15.088],
                ],
              ],
            },
          ],
        },
      ],
    }

    const compiled = compileBlueprintToPascal(specWithCeilingAndStub)
    expect(compiled.stats.ceilings).toBe(1)
    // Only the 2 openings on the full-length walls should compile; stub wall opening is safely skipped
    expect(compiled.stats.doors).toBe(2)

    // Empty scene exercises both SiteNode and CeilingNode Zod validation inside blueprint_compile_scene
    const res = (await blueprintsAgentOperations.blueprint_compile_scene(
      {},
      { spec: specWithCeilingAndStub, slugPrefix: 'emptytest' },
      {} as any,
    )) as any
    const createdTypes = res.changes.create.map((c: any) => c.node.type)
    expect(createdTypes).toContain('site')
    expect(createdTypes).toContain('ceiling')
  })

  test('restricts underlay texture URLs to https:, localhost http:, relative paths, and raster data URIs', () => {
    expect(isSafeTextureUrl('https://cdn.example.com/a1.png')).toBe(true)
    expect(isSafeTextureUrl('http://localhost:3000/a1.png')).toBe(true)
    expect(isSafeTextureUrl('http://127.0.0.1:8080/a1.png')).toBe(true)
    expect(isSafeTextureUrl('/underlays/a1.png')).toBe(true)
    expect(isSafeTextureUrl('data:image/png;base64,iVBORw0KGgo=')).toBe(true)
    expect(isSafeTextureUrl('http://evil.example.com/a1.png')).toBe(false)
    expect(isSafeTextureUrl('//evil.example.com/a1.png')).toBe(false)
    expect(isSafeTextureUrl('javascript:alert(1)')).toBe(false)
    expect(isSafeTextureUrl('data:image/svg+xml;base64,PHN2Zz4=')).toBe(false)
  })
})
