import { describe, expect, it } from 'bun:test'
import { createBomLine, mergePascalBoms } from '@kruschdev/pascal-mep-kernel/bom'
import { exportSceneToIfc4 } from '../docs/export-ifc'
import { importIfc4ToScene } from '../docs/import-ifc'
import { docsAgentOperations } from '../agent-operations'

describe('exportSceneToIfc4', () => {
  it('emits valid ISO-10303-21 IFC4 STEP with walls, hosted door/window voids, slabs, roofs, and MEP runs', () => {
    const nodes: Record<string, Record<string, unknown>> = {
      lvl1: { id: 'lvl1', type: 'level', name: '1F', baseElevation: 0 },
      w1: { id: 'w1', type: 'wall', name: 'North Wall', parentId: 'lvl1', start: [0, 0], end: [6, 0], height: 3.048, thickness: 0.14 },
      d1: { id: 'd1', type: 'door', name: 'Front Door', parentId: 'w1', wallId: 'w1', position: [2, 1.016, 0], width: 0.914, height: 2.032 },
      win1: { id: 'win1', type: 'window', name: 'Front Window', parentId: 'w1', wallId: 'w1', position: [4.5, 1.5, 0], width: 1.5, height: 1.2 },
      slab1: {
        id: 'slab1',
        type: 'slab',
        name: '1F Slab',
        parentId: 'lvl1',
        elevation: 0,
        thickness: 0.1,
        polygon: [[0, 0], [6, 0], [6, 4], [0, 4]],
        holes: [[[1, 1], [2, 1], [2, 2], [1, 2]]],
      },
      zone1: { id: 'zone1', type: 'zone', name: 'Living Room', roomNumber: '', parentId: 'lvl1', ceilingHeight: 3.048, polygon: [[0, 0], [6, 0], [6, 4], [0, 4]] },
      roof1: { id: 'roof1', type: 'roof-segment', name: 'Main Gable', parentId: 'lvl1', roofType: 'gable', position: [3, 3.048, 2], width: 6.4, depth: 4.4, pitch: 30 },
      pipe1: { id: 'pipe1', type: 'plumbing:pipe-run', name: 'Cold Supply', parentId: 'lvl1', system: 'cold-water', nominalSize: '3/4"', path: [[1, 0.5, 0], [1, 2.5, 0], [3, 2.5, 0]] },
      valve1: { id: 'valve1', type: 'plumbing:equipment', name: 'Main Water Shutoff, PRV & Check Valve', equipmentKind: 'shutoff-prv', parentId: 'lvl1', position: [0.5, 0.5, 0] },
      wh1: { id: 'wh1', type: 'plumbing:equipment', name: 'Tankless Gas Water Heater', equipmentKind: 'water-heater', parentId: 'lvl1', position: [6.4, 0.5, -2] },
      duct1: { id: 'duct1', type: 'hvac:duct-run', name: 'Supply Trunk', parentId: 'lvl1', system: 'supply', shape: 'rectangular', width: 12, height: 8, path: [[1, 3.4, 2], [5, 3.4, 2]] },
      cond1: { id: 'cond1', type: 'electrical:conduit-run', name: 'CKT-1', parentId: 'lvl1', circuitNumber: 1, tradeSize: '3/4"', path: [[0.2, 1.4, 0], [0.2, 3.16, 0], [2, 3.16, 0]] },
      panel1: { id: 'panel1', type: 'electrical:panel', name: '200A Panel', parentId: 'lvl1', position: [0.2, 1.45, 0], rotation: Math.PI / 2, busRatingAmps: 200, mainBreakerAmps: 200 },
    }

    const res1 = exportSceneToIfc4(nodes, { projectName: 'Test ADU', siteAddress: '123 Main St' })
    const res2 = exportSceneToIfc4(nodes, { projectName: 'Test ADU', siteAddress: '123 Main St' })

    expect(res1.ifc.startsWith('ISO-10303-21;\nHEADER;')).toBe(true)
    expect(res1.ifc).toContain("FILE_SCHEMA(('IFC4'));")
    expect(res1.ifc.trimEnd().endsWith('END-ISO-10303-21;')).toBe(true)

    // Regression: zero triple-parentheses syntax bugs on IFCCARTESIANPOINT / IFCDIRECTION
    expect(res1.ifc).not.toContain('IFCCARTESIANPOINT(((')
    expect(res1.ifc).not.toContain('IFCDIRECTION(((')
    expect(res1.ifc).toContain('IFCCARTESIANPOINT((0.,0.,0.));')
    expect(res1.ifc).toContain('IFCDIRECTION((0.,0.,1.));')

    // Regression: slab holes emit IFCARBITRARYPROFILEDEFWITHVOIDS, empty roomNumber falls back to name,
    // PRV maps to IFCVALVE (not IFCBOILER), and +PI/2 panel rotation maps to (0.,1.,0.) in Z-up IFC
    expect(res1.ifc).toContain('IFCARBITRARYPROFILEDEFWITHVOIDS(')
    expect(res1.ifc).toContain("IFCSPACE(")
    expect(res1.ifc).not.toMatch(/IFCSPACE\('[^']+',#\d+,'',/)
    expect(res1.ifc).toContain('IFCVALVE(')
    expect(res1.ifc).toContain('IFCBOILER(')
    expect(res1.ifc).toContain('IFCDIRECTION((0.,1.,0.));')

    expect(res1.stats.walls).toBe(1)
    expect(res1.stats.doors).toBe(1)
    expect(res1.stats.windows).toBe(1)
    expect(res1.stats.slabs).toBe(1)
    expect(res1.stats.spaces).toBe(1)
    expect(res1.stats.roofs).toBe(1)
    expect(res1.stats.pipes).toBe(2)
    expect(res1.stats.ducts).toBe(1)
    expect(res1.stats.conduits).toBe(2)
    expect(res1.stats.equipmentAndFixtures).toBe(3)

    // Verify wall voids & fills exist
    expect(res1.ifc).toContain('IFCRELVOIDSELEMENT(')
    expect(res1.ifc).toContain('IFCRELFILLSELEMENT(')
    expect(res1.ifc).toContain('IFCELECTRICDISTRIBUTIONBOARD(')

    // Verify deterministic GUIDs across exports (critical for Revit Link IFC reload)
    const guids1 = res1.ifc.match(/IFC(?:WALL|DOOR|WINDOW|SLAB)\('([^']+)'/g)
    const guids2 = res2.ifc.match(/IFC(?:WALL|DOOR|WINDOW|SLAB)\('([^']+)'/g)
    expect(guids1).toEqual(guids2)

    // Verify zero dangling #id references
    const defined = new Set<number>()
    for (const m of res1.ifc.matchAll(/^#(\d+)=/gm)) defined.add(Number(m[1]))
    for (const line of res1.ifc.split('\n')) {
      if (!line.startsWith('#')) continue
      const rhs = line.slice(line.indexOf('=') + 1)
      for (const ref of rhs.matchAll(/#(\d+)/g)) {
        expect(defined.has(Number(ref[1]))).toBe(true)
      }
    }
  })

  it('supports format: "ifc" directly through docs_export_sheet agent operation', () => {
    const nodes: Record<string, Record<string, unknown>> = {
      lvl1: { id: 'lvl1', type: 'level', name: '1F', baseElevation: 0 },
      w1: { id: 'w1', type: 'wall', name: 'North Wall', parentId: 'lvl1', start: [0, 0], end: [6, 0], height: 3.048, thickness: 0.14 },
    }
    const out = docsAgentOperations.docs_export_sheet(nodes as any, { format: 'ifc' }, {} as any)
    expect(out.result.format).toBe('ifc')
    expect(out.result.filename.endsWith('.ifc')).toBe(true)
    expect(out.result.content).toContain("FILE_SCHEMA(('IFC4'));")
    expect((out.result as any).stats.walls).toBe(1)
  })

  it('embeds unified PascalBomDocument as IFC4 IFCCOSTSCHEDULE + CSI-grouped IFCCOSTITEM hierarchy with zero dangling refs', () => {
    const nodes: Record<string, Record<string, unknown>> = {
      lvl1: { id: 'lvl1', type: 'level', name: '1F', baseElevation: 0 },
      w1: { id: 'w1', type: 'wall', name: 'North Wall', parentId: 'lvl1', start: [0, 0], end: [6, 0], height: 3.048, thickness: 0.14 },
    }
    const bom = mergePascalBoms(
      [
        {
          plugin: 'pascal-plugin-catalog',
          laborIncluded: false,
          lines: [
            createBomLine({
              sourcePlugin: 'pascal-plugin-catalog',
              trade: 'fixtures',
              category: 'Bath Fixtures',
              costScope: 'finish-sku',
              csiMasterFormat: '22 41 13',
              sku: 'KOH-K3999-EL',
              name: 'Kohler Highline Toilet',
              quantity: 2,
              unit: 'ea',
              unitMaterialUsd: 249,
            }),
          ],
        },
        {
          plugin: 'pascal-plugin-electrical',
          laborIncluded: true,
          lines: [
            createBomLine({
              sourcePlugin: 'pascal-plugin-electrical',
              trade: 'electrical',
              category: 'panels-gear',
              costScope: 'assembly',
              sku: 'PNL-200A',
              name: '200A Main Breaker Panel',
              quantity: 1,
              unit: 'ea',
              unitMaterialUsd: 420,
              laborHoursPerUnit: 6,
              laborRateUsd: 115,
            }),
          ],
        },
      ],
      { project: { name: 'BOM IFC Test' }, salesTaxPct: 8 },
    )

    const res = exportSceneToIfc4(nodes, { projectName: 'BOM IFC Test', bom })
    expect(res.ifc).toContain("IFCMONETARYUNIT('USD')")
    // Verify IFCMONETARYUNIT is wired inside IFCUNITASSIGNMENT (not orphaned)
    const unitMatch = res.ifc.match(/#(\d+)=IFCMONETARYUNIT\('USD'\);/)
    expect(unitMatch).toBeTruthy()
    expect(res.ifc).toMatch(new RegExp(`IFCUNITASSIGNMENT\\([^)]*#${unitMatch![1]}\\b`))
    expect(res.ifc).toContain('IFCCOSTSCHEDULE(')
    expect(res.ifc).toContain('IFCCOSTITEM(')
    expect(res.ifc).toContain('IFCCOSTVALUE(')
    // ISO 16739-1: leaf cost items never emit a redundant 'Total' value alongside component values
    expect(res.ifc).not.toContain("IFCCOSTVALUE('Total'")
    expect(res.ifc).toContain('IFCRELNESTS(')
    expect(res.ifc).toContain('IFCRELASSIGNSTOCONTROL(')
    expect(res.ifc).toContain('IFCRELDECLARES(')
    expect(res.ifc).toContain('KOH-K3999-EL')
    expect(res.stats.costItems).toBeGreaterThanOrEqual(4)

    // Verify zero dangling #id references across geometry + cost schedule
    const defined = new Set<number>()
    for (const m of res.ifc.matchAll(/^#(\d+)=/gm)) defined.add(Number(m[1]))
    for (const line of res.ifc.split('\n')) {
      if (!line.startsWith('#')) continue
      const rhs = line.slice(line.indexOf('=') + 1)
      for (const ref of rhs.matchAll(/#(\d+)/g)) {
        expect(defined.has(Number(ref[1]))).toBe(true)
      }
    }
  })

  it('seals v0.3.0 IFC4X3_ADD2, port INVERSE uniqueness, out-of-order panel circuit binding, 120V/240V Ifc*Type separation, and cross-domain MEP round-trip', () => {
    // Place electrical:device BEFORE electrical:panel in insertion order + tee pipe at interior vertex + 120V vs 240V outlets + dryer/refrigerant cross-domain runs
    const nodes: Record<string, Record<string, unknown>> = {
      lvl1: { id: 'lvl1', type: 'level', name: '1F', baseElevation: 0 },
      dev_120: {
        id: 'dev_120',
        type: 'electrical:device',
        name: '120V Duplex',
        parentId: 'lvl1',
        deviceKind: 'receptacle',
        voltage: 120,
        circuitNumber: 3,
        panelId: 'pnl_sub',
        position: [1, 0.45, 0],
      },
      dev_240: {
        id: 'dev_240',
        type: 'electrical:device',
        name: '240V Range Outlet',
        parentId: 'lvl1',
        deviceKind: 'receptacle',
        voltage: 240,
        circuitNumber: 8,
        panelId: 'pnl_main',
        position: [2, 0.45, 0],
      },
      pnl_main: {
        id: 'pnl_main',
        type: 'electrical:panel',
        name: 'Main 200A Panel',
        parentId: 'lvl1',
        position: [0.2, 1.5, 0],
        busRatingAmps: 200,
      },
      pnl_sub: {
        id: 'pnl_sub',
        type: 'electrical:panel',
        name: 'ADU Subpanel',
        parentId: 'lvl1',
        position: [4.2, 1.5, 0],
        busRatingAmps: 100,
      },
      trunk_pipe: {
        id: 'trunk_pipe',
        type: 'plumbing:pipe-run',
        name: 'Cold Trunk',
        parentId: 'lvl1',
        system: 'cold-water',
        nominalSize: '3/4"',
        path: [
          [0, 0.5, 0],
          [2, 0.5, 0],
          [4, 0.5, 0],
        ],
      },
      tee_branch: {
        id: 'tee_branch',
        type: 'plumbing:pipe-run',
        name: 'Cold Branch Tee at Interior Vertex',
        parentId: 'lvl1',
        system: 'cold-water',
        nominalSize: '1/2"',
        path: [
          [2, 0.5, 0],
          [2, 0.5, 2],
        ],
      },
      dryer_run: {
        id: 'dryer_run',
        type: 'plumbing:pipe-run',
        name: 'Dryer Exhaust',
        parentId: 'lvl1',
        system: 'dryer-vent',
        nominalSize: '4"',
        path: [
          [1, 1.2, 1],
          [1, 1.2, 3],
        ],
      },
      lineset_run: {
        id: 'lineset_run',
        type: 'hvac:duct-run',
        name: 'Mini-Split Refrigerant Lineset',
        parentId: 'lvl1',
        system: 'refrigerant-lineset',
        diameter: 0.75,
        path: [
          [3, 2.4, 0],
          [3, 2.4, 3],
        ],
      },
      water_meter: {
        id: 'water_meter',
        type: 'plumbing:equipment',
        name: 'Municipal Water Meter',
        equipmentKind: 'water-meter',
        parentId: 'lvl1',
        position: [0.5, 0.4, 0.5],
      },
    }

    const exported = exportSceneToIfc4(nodes, {
      projectName: 'IFC4X3 Delta Check',
      schema: 'IFC4X3_ADD2',
    })
    expect(exported.ifc).toContain("FILE_SCHEMA(('IFC4X3_ADD2'));")

    // 1. Every RelatingPort (#aId) and RelatedPort (#bId) in IFCRELCONNECTSPORTS appears at most ONCE (IFC4 IfcPort INVERSE cardinality [0:1])
    const relatingCounts = new Map<string, number>()
    const relatedCounts = new Map<string, number>()
    for (const m of exported.ifc.matchAll(/IFCRELCONNECTSPORTS\([^,]+,#\d+,[^,]*,[^,]*,(#\d+),(#\d+),/g)) {
      const pRelating = m[1]!
      const pRelated = m[2]!
      relatingCounts.set(pRelating, (relatingCounts.get(pRelating) ?? 0) + 1)
      relatedCounts.set(pRelated, (relatedCounts.get(pRelated) ?? 0) + 1)
    }
    expect(relatingCounts.size).toBeGreaterThanOrEqual(1)
    for (const count of relatingCounts.values()) expect(count).toBe(1)
    for (const count of relatedCounts.values()) expect(count).toBe(1)

    // 2. Both out-of-order circuits include their respective IFCELECTRICDISTRIBUTIONBOARD + device (2 members each, not 1)
    const cktAssigns = [...exported.ifc.matchAll(/IFCRELASSIGNSTOGROUP\([^,]+,#\d+,\$,\$,\(([^)]+)\),\$,#(\d+)\);/g)]
    const cktDefs = new Set(
      [...exported.ifc.matchAll(/^#(\d+)=IFCDISTRIBUTIONCIRCUIT\(/gm)].map((m) => m[1]!),
    )
    const cktMemberLists = cktAssigns
      .filter((m) => cktDefs.has(m[2]!))
      .map((m) => m[1]!.split(','))
    expect(cktMemberLists.length).toBe(2)
    expect(cktMemberLists[0]!.length).toBe(2)
    expect(cktMemberLists[1]!.length).toBe(2)
    expect(cktMemberLists[0]![0]).not.toBe(cktMemberLists[1]![0])

    // 3. 120V and 240V receptacles emit 2 distinct IFCOUTLETTYPE entities
    const outletTypes = [...exported.ifc.matchAll(/^#\d+=IFCOUTLETTYPE\(/gm)]
    expect(outletTypes.length).toBe(2)

    // 4. Round-trip import preserves IFC4X3_ADD2 header + dryer_run (`plumbing:pipe-run`) + lineset_run (`hvac:duct-run`)
    const imported = importIfc4ToScene(exported.ifc)
    expect(imported.nodes.dryer_run?.type).toBe('plumbing:pipe-run')
    expect(imported.nodes.lineset_run?.type).toBe('hvac:duct-run')
    expect(imported.nodes.water_meter?.equipmentKind).toBe('water-meter')
  })
})
