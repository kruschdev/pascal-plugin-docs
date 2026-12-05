import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  DoorNode,
  RoofSegmentNode,
  StairNode,
  WindowNode,
  ZoneNode,
} from '@pascal-app/core'
import { applySceneChanges } from '@pascal-app/core/agent-operations'
import { renderToStaticMarkup } from 'react-dom/server'
import { Texture } from 'three'
import { z } from 'zod'
import {
  assertNonClobberingOutput,
  buildGeminiVisionRequestBody,
  deriveSceneOutPath,
  deriveSpecOutPath,
  extractGeminiJsonText,
  parseFlags,
} from '../../bin/pascal-docs'
import { blueprintsAgentOperations } from '../agent-operations'
import { BlueprintSpecZodSchema, blueprintsAgentTools } from '../agent-tools'
import { DOCS_BLUEPRINT_REVIEW_VIEW_ID as BLUEPRINTS_REVIEW_VIEW_ID, docsChatExtension } from '../index'
import {
  type BlueprintSpec,
  auditBlueprintSpec,
  buildVisionExtractionPrompt,
  calibrateBlueprintScale,
  calibrateFromSheetScale,
  classifyBlueprintDocument,
  classifySheetPage,
  cleanDxfText,
  compileBlueprintToPascal,
  computeUnderlayWorldSize,
  feetInchesToMeters,
  formatMetersToFeetInches,
  isSafeTextureUrl,
  parseDesignDeckFinishTable,
  parseDimensionToMeters,
  parseDoorScheduleTable,
  parseDxfToBlueprintSpec,
  parseRoofPitchDegrees,
  parseWindowScheduleTable,
  pixelToWorldXZ,
  round3,
  worldXZToPixel,
} from '../ingest'
import {
  blueprintsUnderlayRenderDefinition,
  buildBlueprintUnderlayFloorplan,
  buildBlueprintUnderlayGeometry,
} from '../render'
import BlueprintChatCard from '../ui/blueprint-chat-card'

function makeMinimalValidSpec(projectName = 'Regression Residence'): BlueprintSpec {
  return {
    projectName,
    sourceKind: 'manual',
    units: 'imperial',
    buildings: [
      {
        name: 'Main Building',
        levels: [
          {
            name: 'Level 1',
            levelIndex: 0,
            stackHeightM: 3.3,
            wallHeightM: 3.0,
            walls: [
              {
                name: 'South',
                start: [0, 0],
                end: [8, 0],
                isExterior: true,
                openings: [{ tag: 'D01', kind: 'door', offsetM: 4, widthM: 1.0, heightM: 2.1, doorType: 'hinged' }],
              },
              { name: 'East', start: [8, 0], end: [8, 6], isExterior: true },
              { name: 'North', start: [8, 6], end: [0, 6], isExterior: true },
              { name: 'West', start: [0, 6], end: [0, 0], isExterior: true },
            ],
          },
        ],
      },
    ],
  }
}

describe('BP-B1: ChatToolCardProps contract & docsChatExtension blueprint registration', () => {
  test('registers all 8 blueprint tools and file accepts on docsChatExtension', () => {
    const cardKeys = Object.keys(docsChatExtension.cards ?? {})
      .filter((k) => k.startsWith('blueprint_'))
      .sort()
    const toolNames = blueprintsAgentTools.tools.map((t) => t.name).sort()
    expect(toolNames).toHaveLength(8)
    expect(cardKeys).toEqual(toolNames)
    expect(cardKeys).toContain('blueprint_get_extraction_prompt')
    expect(cardKeys).toContain('blueprint_check_locks')
    expect(blueprintsAgentTools.skills?.[0]?.body).toContain('blueprint_check_locks')
    expect(docsChatExtension.accepts).toContain('.dxf')
    expect(docsChatExtension.accepts).toContain('.pdf')
    expect(docsChatExtension.accepts).toContain('.csv')
    expect(docsChatExtension.accepts).toContain('.json')
  })

  test('renders ChatToolCardProps states, output.data/error/text, legacy result, and wires actions', () => {
    expect(renderToStaticMarkup(BlueprintChatCard({}) as any)).toBe('')

    let openedView = ''
    let selectedIds: readonly string[] = []
    const actions = {
      openView: (id: string) => {
        openedView = id
      },
      select: (ids: readonly string[]) => {
        selectedIds = ids
      },
      send: () => {},
    }

    const doneMarkup = renderToStaticMarkup(
      BlueprintChatCard({
        toolName: 'blueprint_compile_scene',
        input: {},
        state: 'done',
        output: {
          text: 'Compiled 4 exterior walls.',
          data: {
            projectName: 'Villa Moderna',
            siteId: 'site_villa0001',
            stats: { walls: 4, doors: 1 },
            audit: { ok: true, errorCount: 0, warningCount: 1 },
          },
        },
        actions,
      }) as any,
    )
    expect(doneMarkup).toContain('Villa Moderna')
    expect(doneMarkup).toContain('Compiled 4 exterior walls.')
    expect(doneMarkup).toContain('QA Audit: PASS')
    expect(doneMarkup).toContain('Select in Scene')
    expect(doneMarkup).toContain('Open Review')

    // Invoke the button onClick handlers directly on the rendered React element tree
    const tree = BlueprintChatCard({
      toolName: 'blueprint_place_underlay',
      input: {},
      state: 'done',
      output: { data: { underlayId: 'bpul_1' } },
      actions,
    }) as any
    const actionRow = tree.props.children.at(-1)
    const buttons = actionRow.props.children.filter(Boolean)
    buttons[0].props.onClick()
    buttons[1].props.onClick()
    expect(selectedIds).toEqual(['bpul_1'])
    expect(openedView).toBe(BLUEPRINTS_REVIEW_VIEW_ID)

    // Error state & legacy fallback
    const errMarkup = renderToStaticMarkup(
      BlueprintChatCard({
        toolName: 'blueprint_place_underlay',
        state: 'error',
        output: { code: 'unsafe_image_url', error: 'Unsafe image URL blocked' },
      }) as any,
    )
    expect(errMarkup).toContain('[unsafe_image_url]')
    expect(errMarkup).toContain('Unsafe image URL blocked')

    const legacyMarkup = renderToStaticMarkup(
      BlueprintChatCard({
        toolName: 'blueprint_parse_dxf',
        result: { projectName: 'Legacy Card', summary: { lines: 12 } },
      }) as any,
    )
    expect(legacyMarkup).toContain('Legacy Card')
    expect(legacyMarkup).toContain('12')

    // WS4-O5: BlueprintChatCard lock rendering (nested impact+lock, direct BlueprintLockReport, array/malformed guards)
    const lockOpMarkup = renderToStaticMarkup(
      BlueprintChatCard({
        toolName: 'blueprint_check_locks',
        state: 'done',
        output: {
          data: {
            ok: true,
            impact: { ok: true, unchangedCount: 14, changed: [{ id: 'w1' }, { id: 'w2' }] },
            lock: { ok: true, checked: true, locked: ['w_north', 'r_bath'], violations: [], refused: [] },
          },
        },
      }) as any,
    )
    expect(lockOpMarkup).toContain('Lock Check: PASS')
    expect(lockOpMarkup).toContain('2 locked')
    expect(lockOpMarkup).toContain('changed:')
    expect(lockOpMarkup).toContain('2')
    expect(lockOpMarkup).toContain('unchanged:')
    expect(lockOpMarkup).toContain('14')

    const directLockMarkup = renderToStaticMarkup(
      BlueprintChatCard({
        toolName: 'blueprint_check_locks',
        state: 'done',
        output: {
          data: {
            ok: false,
            checked: true,
            locked: ['w_north'],
            violations: [{ id: 'w_north' }],
            refused: 'corrupted-non-array' as any,
          },
        },
      }) as any,
    )
    expect(directLockMarkup).toContain('Lock Check: FAIL')
    expect(directLockMarkup).toContain('1 locked')
    expect(directLockMarkup).toContain('1 violations')
    expect(directLockMarkup).toContain('0 refused')

    const arrayGuardMarkup = renderToStaticMarkup(
      BlueprintChatCard({
        toolName: 'blueprint_check_locks',
        state: 'done',
        output: {
          data: {
            projectName: 'Array Guard',
            stats: ['bad', 'array'],
            lock: ['w_north'],
          },
        },
      }) as any,
    )
    expect(arrayGuardMarkup).toContain('Array Guard')
    expect(arrayGuardMarkup).not.toContain('Lock Check:')
    expect(arrayGuardMarkup).not.toContain('0:')
  })
})

describe('BP-B2 & BP-B5: Underlay FloorplanGeometry, VRAM disposal & lock capability overrides', () => {
  test('returns genuine group FloorplanGeometry honoring position, rotation, and safe imageUrl', () => {
    const base = blueprintsUnderlayRenderDefinition.defaults()
    const fpNoImg = buildBlueprintUnderlayFloorplan({
      ...base,
      id: 'bpul_test1' as any,
      type: 'docs:blueprint-underlay',
      position: [4.5, 0.015, -3.25],
      rotation: Math.PI / 2,
      widthM: 20,
      depthM: 10,
      imageUrl: '',
    })
    expect(fpNoImg.kind).toBe('group')
    if (fpNoImg.kind === 'group') {
      expect(fpNoImg.transform?.translate).toEqual([4.5, -3.25])
      expect(fpNoImg.transform?.rotate).toBeCloseTo(-Math.PI / 2, 5)
      expect(fpNoImg.children.length).toBe(1)
      expect(fpNoImg.children[0]!.kind).toBe('polygon')
    }

    const fpSafeImg = buildBlueprintUnderlayFloorplan({
      ...base,
      id: 'bpul_test2' as any,
      type: 'docs:blueprint-underlay',
      imageUrl: 'https://cdn.example.com/sheet.png',
    })
    if (fpSafeImg.kind === 'group') {
      expect(fpSafeImg.children.some((c) => c.kind === 'image')).toBe(true)
    }

    const fpUnsafeImg = buildBlueprintUnderlayFloorplan({
      ...base,
      id: 'bpul_test3' as any,
      type: 'docs:blueprint-underlay',
      imageUrl: '/\\evil.example.com/sheet.png',
    })
    if (fpUnsafeImg.kind === 'group') {
      expect(fpUnsafeImg.children.some((c) => c.kind === 'image')).toBe(false)
    }
  })

  test('disposes planeMat.map texture on material dispose and blocks move/rotate when locked', () => {
    const base = blueprintsUnderlayRenderDefinition.defaults()
    const group = buildBlueprintUnderlayGeometry(
      { ...base, id: 'bpul_vram' as any, type: 'docs:blueprint-underlay' },
      {} as any,
    )
    const sheetMesh = group.children[0] as any
    const tex = new Texture()
    let texDisposed = false
    tex.addEventListener('dispose', () => {
      texDisposed = true
    })
    sheetMesh.material.map = tex
    sheetMesh.material.dispose()
    expect(texDisposed).toBe(true)
    expect(sheetMesh.material.map).toBeNull()

    const movableOverride = blueprintsUnderlayRenderDefinition.capabilities?.movable?.override
    const rotatableOverride = blueprintsUnderlayRenderDefinition.capabilities?.rotatable?.override
    expect(movableOverride?.({ node: { ...base, locked: true } as any } as any)).toBeNull()
    expect(rotatableOverride?.({ node: { ...base, locked: true } as any } as any)).toBeNull()
    expect(movableOverride?.({ node: { ...base, locked: false } as any } as any)).not.toBeNull()
    expect(rotatableOverride?.({ node: { ...base, locked: false } as any } as any)).not.toBeNull()
  })
})

describe('BP-B3: BlueprintSpecZodSchema completeness, JSON Schema generation, roof types & MCP annotations', () => {
  test('supports all 8 newly wired fields, dutch/mansard/conical roofs, leafCount & ceilingHeightM, and z.toJSONSchema', () => {
    const jsonSchema = z.toJSONSchema(BlueprintSpecZodSchema)
    expect(jsonSchema).toBeDefined()
    expect((jsonSchema as any).type).toBe('object')

    const richSpec = {
      ...makeMinimalValidSpec('Full Schema Twin'),
      surfacePlan: { envelope: 'stucco' },
      calibration: {
        pointAPx: [0, 0],
        pointBPx: [150, 0],
        realDistanceM: 1.219,
        metersPerPixel: 0.008128,
        originWorldXZ: [0, 0],
        rotationRad: 0,
        scaleLabel: '1/4"=1\'-0" @ 150 DPI',
      },
      buildings: [
        {
          name: 'Chateau Wing',
          surfacePlan: { facade: 'limestone' },
          levels: [
            {
              name: 'Ground',
              levelIndex: 0,
              stackHeightM: 3.4,
              wallHeightM: 3.0,
              walls: [
                {
                  name: 'South',
                  start: [0, 0],
                  end: [10, 0],
                  isExterior: true,
                  surfacePlan: { finish: 'limewash' },
                  openings: [
                    { tag: 'D01', kind: 'door', offsetM: 5, widthM: 2.4, heightM: 2.4, doorType: 'sliding', leafCount: 6 },
                  ],
                },
                { name: 'East', start: [10, 0], end: [10, 8], isExterior: true },
                { name: 'North', start: [10, 8], end: [0, 8], isExterior: true },
                { name: 'West', start: [0, 8], end: [0, 0], isExterior: true },
              ],
              zones: [
                {
                  name: 'Salon',
                  polygon: [
                    [0, 0],
                    [10, 0],
                    [10, 8],
                    [0, 8],
                  ],
                  ceilingHeightM: 2.9,
                  finishSpec: {
                    wallFinish: 'Venetian Plaster',
                    floorFinish: 'Herringbone Oak',
                    ceilingFinish: 'Coffered Gypsum',
                    deckPages: 'P12-P15',
                  },
                  surfacePlan: { baseboards: 'tall-oak' },
                  furnishingPlan: { style: 'parisian' },
                },
              ],
              roofs: [
                { name: 'Mansard Main', roofType: 'mansard', position: [5, 3, 4], widthM: 10, depthM: 8, pitchDeg: 35, surfacePlan: { slate: true } },
                { name: 'Dutch Wing', roofType: 'dutch', position: [5, 3, 4], widthM: 6, depthM: 6, pitchDeg: 28 },
                { name: 'Turret Cap', roofType: 'conical', position: [1, 3, 1], widthM: 3, depthM: 3, pitchDeg: 40 },
              ],
            },
          ],
        },
      ],
    }

    const parsed = BlueprintSpecZodSchema.parse(richSpec)
    expect(parsed.surfacePlan).toEqual({ envelope: 'stucco' })
    expect(parsed.calibration?.metersPerPixel).toBe(0.008128)
    expect(parsed.buildings[0]!.surfacePlan).toEqual({ facade: 'limestone' })
    expect(parsed.buildings[0]!.levels[0]!.zones![0]!.furnishingPlan).toEqual({ style: 'parisian' })
    expect(parsed.buildings[0]!.levels[0]!.zones![0]!.finishSpec?.deckPages).toBe('P12-P15')

    const compiled = compileBlueprintToPascal(parsed as BlueprintSpec)
    const rsegs = Object.values(compiled.nodes).filter((n) => n.type === 'roof-segment')
    expect(rsegs.length).toBe(3)
    for (const rs of rsegs) {
      expect(() => RoofSegmentNode.parse(rs)).not.toThrow()
    }

    // Reject invalid leafCount (5) and tiny ceilingHeightM (0.05)
    const badLeaf = structuredClone(richSpec) as any
    badLeaf.buildings[0].levels[0].walls[0].openings[0].leafCount = 5
    expect(BlueprintSpecZodSchema.safeParse(badLeaf).success).toBe(false)

    const badCeiling = structuredClone(richSpec) as any
    badCeiling.buildings[0].levels[0].zones[0].ceilingHeightM = 0.05
    expect(BlueprintSpecZodSchema.safeParse(badCeiling).success).toBe(false)

    // Programmatic compiler normalizes out-of-band leafCount so DoorNode.parse still succeeds
    const compiledNormalized = compileBlueprintToPascal(badLeaf as BlueprintSpec)
    const door = Object.values(compiledNormalized.nodes).find((n) => n.type === 'door')!
    expect(door.leafCount).toBe(6)
    expect(() => DoorNode.parse(door)).not.toThrow()
  })

  test('declares 4-boolean MCP annotations on all 8 tools, valid JSON Schemas, whitespace/comma lock rejection (WS4-B1), and exact enums in prompts', () => {
    expect(blueprintsAgentTools.tools).toHaveLength(8)
    for (const t of blueprintsAgentTools.tools) {
      expect(typeof t.annotations?.readOnlyHint).toBe('boolean')
      expect(typeof t.annotations?.destructiveHint).toBe('boolean')
      expect(typeof t.annotations?.idempotentHint).toBe('boolean')
      expect(typeof t.annotations?.openWorldHint).toBe('boolean')
      const toolSchema = z.object(t.input)
      const jsonSchema = z.toJSONSchema(toolSchema)
      expect((jsonSchema as any).type).toBe('object')
    }

    // WS4-B1: Reject whitespace/comma-only lock strings & arrays in both Zod schema and agent-operations
    const checkLocksTool = blueprintsAgentTools.tools.find((t) => t.name === 'blueprint_check_locks')!
    const checkLocksInputSchema = z.object(checkLocksTool.input)
    const spec = makeMinimalValidSpec('Lock Gate')
    for (const badLock of ['', '   ', ',', ' , , ', [], ['   '], [', ,']]) {
      expect(checkLocksInputSchema.safeParse({ before: spec, after: spec, lock: badLock }).success).toBe(false)
      expect(() =>
        blueprintsAgentOperations.blueprint_check_locks(
          {},
          { before: spec, after: spec, lock: badLock as any },
          {} as any,
        ),
      ).toThrow(/empty_lock_list|non-empty element id/)
    }
    expect(checkLocksInputSchema.safeParse({ before: spec, after: spec, lock: 'w_north, r_bath' }).success).toBe(true)
    expect(checkLocksInputSchema.safeParse({ before: spec, after: spec, lock: ['w_north'] }).success).toBe(true)

    const prompt = buildVisionExtractionPrompt({ includeDesignDeck: true, includeLightingPlan: true })
    for (const tok of ['mansard', 'dutch', 'conical', 'garage-sectional', 'double-hung']) {
      expect(prompt).toContain(tok)
    }
  })
})

describe('BP-B4 & BP-B6: Collision-free additive compile, underlay preservation & URL/input hardening', () => {
  test('derives collision-free slugPrefix on repeated additive compiles and preserves underlays on replaceExistingGeometry=true', async () => {
    const spec = makeMinimalValidSpec('LongRepeatedProjectName')
    let scene: Record<string, any> = {}

    const first = (await blueprintsAgentOperations.blueprint_compile_scene(
      scene,
      { spec, replaceExistingGeometry: false },
      {} as any,
    )) as any
    scene = applySceneChanges(scene, first.changes)

    // Place a calibrated underlay onto the first compiled level
    const place = (await blueprintsAgentOperations.blueprint_place_underlay(
      scene,
      { sheetId: 'A1.0', scaleLabel: '1/8"=1\'-0"', imageUrl: '/plans/a1.png' },
      {} as any,
    )) as any
    expect(place.result.metersPerPixel).toBeCloseTo(calibrateFromSheetScale({ scaleKey: '1/8"=1\'-0"', renderDpi: 150 }).metersPerPixel, 6)
    scene = applySceneChanges(scene, place.changes)
    const underlayId = place.result.underlayId

    // Second additive compile (replaceExistingGeometry: false) must mint non-colliding IDs
    const second = (await blueprintsAgentOperations.blueprint_compile_scene(
      scene,
      { spec, replaceExistingGeometry: false },
      {} as any,
    )) as any
    for (const c of second.changes.create) {
      expect(scene[c.node.id]).toBeUndefined()
    }
    scene = applySceneChanges(scene, second.changes)
    expect(Object.values(scene).filter((n: any) => n.type === 'building').length).toBe(2)

    // Third compile with replaceExistingGeometry: true must replace buildings/walls while keeping underlay alive & reparented!
    const third = (await blueprintsAgentOperations.blueprint_compile_scene(
      scene,
      { spec: makeMinimalValidSpec('Replaced Building'), replaceExistingGeometry: true },
      {} as any,
    )) as any
    const afterReplace = applySceneChanges(scene, third.changes) as Record<string, any>
    expect(Object.values(afterReplace).filter((n: any) => n.type === 'building').length).toBe(1)
    const preserved = afterReplace[underlayId]
    expect(preserved).toBeDefined()
    expect(preserved.imageUrl).toBe('/plans/a1.png')
    expect(afterReplace[preserved.parentId]?.type).toBe('level')
    expect(afterReplace[preserved.parentId]?.children).toContain(underlayId)
  })

  test('hardens isSafeTextureUrl and refuses unsafe URLs or invalid target IDs in agent-operations', () => {
    expect(isSafeTextureUrl('/\\evil.example.com/a.png')).toBe(false)
    expect(isSafeTextureUrl('/plans/..\\secret.png')).toBe(false)
    expect(isSafeTextureUrl('/plans/../secret.png')).toBe(false)
    expect(isSafeTextureUrl('/plans/%2e%2e/secret.png')).toBe(false)
    expect(isSafeTextureUrl('/%2fevil.example.com/a.png')).toBe(false)
    expect(isSafeTextureUrl('/plans/%2f/evil')).toBe(false)
    expect(isSafeTextureUrl('https://cdn.example.com/a.png\n')).toBe(false)
    expect(isSafeTextureUrl('https://user:pass@cdn.example.com/a.png')).toBe(false)
    expect(isSafeTextureUrl('data:image/png;base64,')).toBe(false)
    expect(isSafeTextureUrl('data:image/png;base64,not_base64!')).toBe(false)
    expect(isSafeTextureUrl('data:image/webp;base64,UklGRg==')).toBe(true)

    const nodes: Record<string, any> = {
      level_1: { id: 'level_1', type: 'level', name: 'L1', parentId: null, children: [] },
    }
    expect(() =>
      blueprintsAgentOperations.blueprint_place_underlay(
        nodes,
        { imageUrl: '/\\evil.com/x.png' },
        {} as any,
      ),
    ).toThrow(/unsafe_image_url|Underlay imageUrl/)

    expect(() =>
      blueprintsAgentOperations.blueprint_place_underlay(
        nodes,
        { levelId: 'level_missing' },
        {} as any,
      ),
    ).toThrow(/Explicit levelId/)

    expect(() =>
      blueprintsAgentOperations.blueprint_calibrate_scale(
        nodes,
        { underlayNodeId: 'bpul_missing', scaleKey: '1:100', renderDpi: 150 },
        {} as any,
      ),
    ).toThrow(/not found/)

    expect(() =>
      blueprintsAgentOperations.blueprint_parse_dxf(nodes, { dxfText: '   ' }, {} as any),
    ).toThrow(/empty/)
  })
})

describe('BP-B7 & BP-O3: DXF parser leading blanks, fallback layer filtering, MTEXT, span overlap, ARC/bulge & INSERT', () => {
  test('handles leading blank lines, cleans MTEXT escapes in a single pass (WS3-B2), excludes non-wall fallback layers, and deduplicates overlapping spans', () => {
    expect(cleanDxfText('{\\fArial|b1;\\H2.5x;Primary\\PBedroom\\~Suite}')).toBe('Primary Bedroom Suite')
    expect(cleanDxfText('%%uKitchen%%u 90%%d %%c4" %%p1/8"')).toBe('Kitchen 90° Ø4" ±1/8"')
    expect(cleanDxfText('C:\\U+005CPlans\\U+005CLabel; 1')).toBe('C:\\Plans\\Label; 1')
    expect(cleanDxfText('Caf\\U+00E9\\P2nd Line')).toBe('Café 2nd Line')
    expect(cleanDxfText('\\fArial;Kitchen')).toBe('Kitchen')
    expect(cleanDxfText('\\\\P')).toBe('\\P')
    expect(cleanDxfText('\\U+D800')).toBe('?')
    expect(cleanDxfText('\\{101\\}')).toBe('{101}')
    expect(cleanDxfText('\\U+007BA\\U+007D')).toBe('{A}')
    expect(cleanDxfText('\\U+0025%d')).toBe('%%d')

    const dxfWithLeadingNewlines = `\n\n   \n${[
      '0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '6', '0', 'ENDSEC',
      '0', 'SECTION', '2', 'ENTITIES',
      // Layer "0" walls (no A-WALL layer!) alongside DEFPOINTS / TITLEBLOCK / DIM / A-GLAZ
      '0', 'LINE', '8', '0', '10', '0', '20', '0', '11', '10', '21', '0',
      '0', 'LINE', '8', '0', '10', '10', '20', '0', '11', '10', '21', '8',
      '0', 'LINE', '8', '0', '10', '10', '20', '8', '11', '0', '21', '8',
      '0', 'LINE', '8', '0', '10', '0', '20', '8', '11', '0', '21', '0',
      '0', 'LINE', '8', 'TITLEBLOCK', '10', '-50', '20', '-50', '11', '100', '21', '-50',
      '0', 'LINE', '8', 'DEFPOINTS', '10', '0', '20', '0', '11', '50', '21', '50',
      '0', 'LINE', '8', 'A-ANNO-DIMS', '10', '0', '20', '-2', '11', '10', '21', '-2',
      // Two overlapping 2.0m window lines 0.6m apart (>0.35m old threshold, but overlapping by 1.4m!)
      '0', 'LINE', '8', 'A-GLAZ', '10', '2.0', '20', '0', '11', '4.0', '21', '0',
      '0', 'LINE', '8', 'A-GLAZ', '10', '2.6', '20', '0', '11', '4.6', '21', '0',
      // Partial VERTEX missing code 20 must be ignored
      '0', 'POLYLINE', '8', 'A-FLOR-SLAB', '70', '1',
      '0', 'VERTEX', '10', '0', '20', '0',
      '0', 'VERTEX', '10', '999',
      '0', 'VERTEX', '10', '10', '20', '0',
      '0', 'VERTEX', '10', '10', '20', '8',
      '0', 'VERTEX', '10', '0', '20', '8',
      '0', 'SEQEND',
      // MTEXT with \P break
      '0', 'MTEXT', '8', 'A-ANNO-TEXT', '10', '5', '20', '4', '1', '{\\fCalibri;Primary\\PBedroom}',
      '0', 'ENDSEC', '0', 'EOF',
    ].join('\n')}`

    const parsed = parseDxfToBlueprintSpec(dxfWithLeadingNewlines)
    const lvl = parsed.spec.buildings[0]!.levels[0]!
    expect(lvl.walls.length).toBe(4)
    const windows = lvl.walls.flatMap((w) => w.openings ?? []).filter((o) => o.kind === 'window')
    expect(windows.length).toBe(1)
    expect(lvl.zones?.some((z) => z.name === 'Primary Bedroom')).toBe(true)
    expect(auditBlueprintSpec(parsed.spec).ok).toBe(true)
  })

  test('expands BLOCKS + INSERT (with cycle guard), ARC entities, and LWPOLYLINE code 42 bulge arcs', () => {
    const dxf = [
      '0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '6', '0', 'ENDSEC',
      '0', 'SECTION', '2', 'BLOCKS',
      '0', 'BLOCK', '2', 'WALL_BOX', '10', '0', '20', '0',
      // Closed LWPOLYLINE with a bulged east bay wall (code 42 = 0.4142) and recursive self-INSERT cycle guard
      '0', 'LWPOLYLINE', '8', '0', '70', '1',
      '10', '0', '20', '0',
      '10', '8', '20', '0', '42', '0.4142',
      '10', '8', '20', '6',
      '10', '0', '20', '6',
      '0', 'INSERT', '2', 'WALL_BOX', '10', '0', '20', '0',
      '0', 'ENDBLK',
      '0', 'ENDSEC',
      '0', 'SECTION', '2', 'ENTITIES',
      '0', 'INSERT', '8', 'A-WALL', '2', 'WALL_BOX', '10', '10', '20', '20', '41', '1', '42', '1', '50', '0',
      // 90-deg door swing ARC on A-DOOR anchored at (13, 20) with radius 0.9m along south wall
      '0', 'ARC', '8', 'A-DOOR', '10', '13', '20', '20', '40', '0.9', '50', '0', '51', '90',
      // Curved garden wall ARC on A-WALL
      '0', 'ARC', '8', 'A-WALL', '10', '14', '20', '23', '40', '2.0', '50', '0', '51', '90',
      '0', 'ENDSEC', '0', 'EOF',
    ].join('\n')

    const parsed = parseDxfToBlueprintSpec(dxf, { projectName: 'Block Bulge Arc Test' })
    const lvl = parsed.spec.buildings[0]!.levels[0]!
    // Bulged wall + 3 straight walls + tessellated curved ARC segments -> > 6 wall segments
    expect(lvl.walls.length).toBeGreaterThan(6)
    const doors = lvl.walls.flatMap((w) => w.openings ?? []).filter((o) => o.kind === 'door')
    expect(doors.length).toBe(1)
    expect(doors[0]!.widthM).toBeCloseTo(0.9, 2)
  })
})

describe('BP-B9: Schedule parser RFC-4180 CSV, positive dimensions & prototype-pollution defense', () => {
  test('parses RFC-4180 escaped quotes/commas, skips invalid rows, and blocks __proto__ pollution', () => {
    const csvDoors = [
      'Tag,Width,Height,Remarks',
      '"D01","4\'-6""","9\'-0""","Front Entry, Pivoting"',
      '"","3\'-0""","7\'-0""","Empty tag must skip"',
      '"D02","0""","7\'-0""","Zero width must skip"',
      '"D03","-3\'-0""","7\'-0""","Negative width must skip"',
    ].join('\n')
    const doors = parseDoorScheduleTable(csvDoors)
    expect(doors.length).toBe(1)
    expect(doors[0]!.tag).toBe('D01')
    expect(doors[0]!.widthM).toBeCloseTo(1.372, 3)
    expect(doors[0]!.remarks).toBe('Front Entry, Pivoting')

    const finishes = parseDesignDeckFinishTable(
      [
        '| Room | Wall Paint | Floor | Countertop |',
        '| __proto__ | Polluted | Oak | Quartz |',
        '| constructor | Polluted | Oak | Quartz |',
        '| prototype | Polluted | Oak | Quartz |',
        '| Study | Navy Matte | Walnut | Brass |',
      ].join('\n'),
    )
    expect(({} as any).wallPaint).toBeUndefined()
    expect(Object.keys(finishes)).toEqual(['Study'])
    expect(finishes.Study?.wallPaint).toBe('Navy Matte')
  })
})

describe('BP-B10 & BP-O1..O6: Compiler, Auditor, Units/Scale, Classifier & CLI regressions', () => {
  test('compiler preserves floor-to-ceiling windows, sets mark/spaceRole/finishes, sorts levels, links stairs & skips degenerate fences', () => {
    const spec: BlueprintSpec = {
      projectName: 'Two Story Spec',
      sourceKind: 'manual',
      buildings: [
        {
          name: 'Main',
          levels: [
            // Intentionally unsorted: Level 1 listed BEFORE Level 0
            {
              name: '2nd Floor',
              levelIndex: 1,
              stackHeightM: 3.0,
              wallHeightM: 2.7,
              walls: [
                { name: 'W1', start: [0, 0], end: [6, 0], isExterior: true },
                { name: 'W2', start: [6, 0], end: [6, 6], isExterior: true },
                { name: 'W3', start: [6, 6], end: [0, 6], isExterior: true },
                { name: 'W4', start: [0, 6], end: [0, 0], isExterior: true },
              ],
              roofs: [
                { name: 'High Tower Roof', roofType: 'hip', position: [30, 3, 30], widthM: 12, depthM: 12, pitchDeg: 35 },
              ],
            },
            {
              name: '1st Floor',
              levelIndex: 0,
              stackHeightM: 3.3,
              wallHeightM: 3.0,
              walls: [
                {
                  name: 'South',
                  start: [0, 0],
                  end: [6, 0],
                  isExterior: true,
                  openings: [
                    { tag: 'D01', kind: 'door', offsetM: 1.5, widthM: 1.0, heightM: 2.4 },
                    { tag: 'W01', kind: 'window', offsetM: 4.2, widthM: 2.0, heightM: 2.8, sillHeightM: 0 },
                  ],
                },
                { name: 'East', start: [6, 0], end: [6, 6], isExterior: true },
                { name: 'North', start: [6, 6], end: [0, 6], isExterior: true },
                { name: 'West', start: [0, 6], end: [0, 0], isExterior: true },
              ],
              zones: [
                {
                  name: 'Living Room',
                  polygon: [
                    [0, 0],
                    [6, 0],
                    [6, 6],
                    [0, 6],
                  ],
                  finishSpec: {
                    wallFinish: 'Limewash White',
                    floorFinish: 'Wide Plank Oak',
                    ceilingFinish: 'Smooth Drywall',
                  },
                },
              ],
              stairs: [
                { name: 'Main Stair', position: [2, 0, 2], widthM: 1.0, totalRiseM: 3.3, lengthM: 4.0, stepCount: 18 },
              ],
              fences: [
                { name: 'Zero Fence', start: [1, 1], end: [1, 1], heightM: 1.8 },
                { name: 'Yard Fence', start: [0, -2], end: [6, -2], heightM: 1.8 },
              ],
            },
          ],
        },
      ],
    }

    const compiled = compileBlueprintToPascal(spec)
    const nodes = Object.values(compiled.nodes)
    const bldg = nodes.find((n) => n.type === 'building')!
    const childLevels = (bldg.children as string[]).map((id) => compiled.nodes[id]!)
    expect(childLevels[0]!.level).toBe(0)
    expect(childLevels[1]!.level).toBe(1)

    const win = nodes.find((n) => n.type === 'window')!
    expect(win.mark).toBe('W01')
    expect(win.sillHeight).toBe(0)
    expect(win.position).toEqual([4.2, 1.4, 0])
    expect(() => WindowNode.parse(win)).not.toThrow()

    const door = nodes.find((n) => n.type === 'door')!
    expect(door.mark).toBe('D01')

    const zone = nodes.find((n) => n.type === 'zone')!
    expect(zone.spaceRole).toBe('room')
    expect(zone.wallFinish).toBe('Limewash White')
    expect(zone.floorFinish).toBe('Wide Plank Oak')
    expect(zone.ceilingFinish).toBe('Smooth Drywall')
    expect(() => ZoneNode.parse(zone)).not.toThrow()

    const stair = nodes.find((n) => n.type === 'stair')!
    expect(stair.fromLevelId).toBe(childLevels[0]!.id)
    expect(stair.toLevelId).toBe(childLevels[1]!.id)
    expect(() => StairNode.parse(stair)).not.toThrow()

    expect(compiled.stats.fences).toBe(1)
    const site = nodes.find((n) => n.type === 'site')! as any
    // Camera target X/Z reflects roof at [30, 3, 30]
    expect(site.camera.target[0]).toBeGreaterThan(10)
  })

  test('auditor flags duplicate levelIndex, NaN coordinates, and sillHeightM + heightM > wallH', () => {
    const base = makeMinimalValidSpec('Audit Checks')
    const dupLvlSpec: BlueprintSpec = {
      ...base,
      buildings: [
        {
          name: 'Main',
          levels: [
            base.buildings[0]!.levels[0]!,
            { ...base.buildings[0]!.levels[0]!, name: 'Duplicate Ground', levelIndex: 0 },
          ],
        },
      ],
    }
    const dupReport = auditBlueprintSpec(dupLvlSpec)
    expect(dupReport.ok).toBe(false)
    expect(dupReport.findings.some((f) => f.code === 'BP-DUPLICATE-LEVEL-INDEX')).toBe(true)

    const sillTallSpec: BlueprintSpec = {
      ...base,
      buildings: [
        {
          name: 'Main',
          levels: [
            {
              ...base.buildings[0]!.levels[0]!,
              walls: [
                ...base.buildings[0]!.levels[0]!.walls.slice(0, 3),
                {
                  name: 'West',
                  start: [0, 6],
                  end: [0, 0],
                  isExterior: true,
                  openings: [{ tag: 'W99', kind: 'window', offsetM: 3, widthM: 1.2, heightM: 2.0, sillHeightM: 1.5 }],
                },
              ],
            },
          ],
        },
      ],
    }
    const sillReport = auditBlueprintSpec(sillTallSpec)
    expect(sillReport.findings.some((f) => f.code === 'BP-OPENING-HEAD-HEIGHT')).toBe(true)

    const nanPolySpec: BlueprintSpec = {
      ...base,
      lotPolygon: [
        [0, 0],
        [Number.NaN, 10],
        [10, 10],
      ],
    }
    expect(auditBlueprintSpec(nanPolySpec).ok).toBe(false)
  })

  test('units & scale support hyphenated/Unicode fractions, clamped ratio pitches, no -0, and NaN guards', () => {
    expect(parseDimensionToMeters("14'-11-1/2\"")).toBeCloseTo(4.559, 3)
    expect(parseDimensionToMeters("14'-11½\"")).toBeCloseTo(4.559, 3)
    expect(parseDimensionToMeters('¾"')).toBeCloseTo(0.019, 3)
    expect(parseRoofPitchDegrees('60:12')).toBe(75)
    expect(Object.is(round3(-0.0001), -0)).toBe(false)
    expect(Object.is(feetInchesToMeters(-0, 0), -0)).toBe(false)
    expect(formatMetersToFeetInches(-0.0001)).toBe("0'-0\"")

    const validCal = calibrateFromSheetScale({ scaleKey: '1:100', renderDpi: 150 })
    expect(() => pixelToWorldXZ([Number.NaN, 0], validCal)).toThrow()
    expect(() => worldXZToPixel([1, 2], { ...validCal, metersPerPixel: 0 })).toThrow()
    expect(() => computeUnderlayWorldSize(0, 100, validCal)).toThrow()
    expect(() =>
      calibrateBlueprintScale({ pointAPx: [Number.NaN, 0], pointBPx: [100, 0], realDistance: 5 }),
    ).toThrow()
  })

  test('sheet classifier handles T1./G0. cover indices, structural/MEP room labels, and empty []', () => {
    expect(classifyBlueprintDocument([]).documentKind).toBe('unknown')
    expect(
      classifySheetPage({
        pageNumber: 1,
        text: 'T1.0 TITLE SHEET — SHEET INDEX: A1.0 FLOOR PLANS, A5.1 DOOR & WINDOW SCHEDULE',
      }).kind,
    ).toBe('site-plan')
    expect(
      classifySheetPage({
        pageNumber: 1,
        text: 'G0.1 COVER SHEET: A1.0 FIRST FLOOR PLAN, A5.1 WINDOW SCHEDULE',
      }).kind,
    ).toBe('site-plan')
    expect(
      classifySheetPage({
        pageNumber: 12,
        text: 'S2.1 SECOND FLOOR FRAMING PLAN — KITCHEN & GREAT ROOM',
      }).kind,
    ).toBe('structural')
    expect(
      classifySheetPage({
        pageNumber: 15,
        text: 'P1.0 PLUMBING PLAN — KITCHEN & PRIMARY BATH',
      }).kind,
    ).toBe('mep')
  })

  test('CLI flags, output clobber guards, Gemini request/response helpers & compiled dist/bin executable', () => {
    const parsedFlags = parseFlags(['inspect', '--json', 'plans.pdf'])
    expect(parsedFlags.flags.json).toBe(true)
    expect(parsedFlags.positionals).toEqual(['inspect', 'plans.pdf'])

    const dryFlags = parseFlags(['pdf', '--dry-run', 'plans.pdf', '--dpi', '150'])
    expect(dryFlags.flags['dry-run']).toBe(true)
    expect(dryFlags.positionals).toEqual(['pdf', 'plans.pdf'])

    expect(deriveSceneOutPath('/tmp/villa.spec.json')).toBe(path.resolve('villa.pascal.json'))
    expect(deriveSceneOutPath('/tmp/villa.pascal.json')).toBe(path.resolve('villa.pascal.json'))
    expect(deriveSpecOutPath('/tmp/out.spec.json')).not.toBe('/tmp/out.spec.json')
    expect(() =>
      assertNonClobberingOutput('/tmp/same.json', [{ label: 'input', filePath: '/tmp/same.json' }]),
    ).toThrow(/Refusing to overwrite/)

    const reqBody = buildGeminiVisionRequestBody([{ text: 'extract' }])
    expect(reqBody.toolConfig).toEqual({ functionCallingConfig: { mode: 'NONE' } })
    const extracted = extractGeminiJsonText({
      finishReason: 'STOP',
      content: {
        parts: [
          { thought: true, text: 'Let me think about the walls first...' },
          { text: '{"projectName":"Clean"}' },
        ],
      },
    })
    expect(extracted).toBe('{"projectName":"Clean"}')

    // End-to-end CLI validation on --units, --scale, and --out clobber refusal
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bp-cli-reg-'))
    try {
      const dxfPath = path.join(tmpDir, 'plan.dxf')
      fs.writeFileSync(dxfPath, '0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n')
      const binTs = path.resolve(import.meta.dirname, '../../bin/pascal-docs.ts')

      const badUnits = spawnSync('bun', [binTs, 'dxf', dxfPath, '--units', 'cubits'], { encoding: 'utf8' })
      expect(badUnits.status).toBe(1)
      expect(badUnits.stderr).toContain('Invalid --units')

      const badScale = spawnSync('bun', [binTs, 'dxf', dxfPath, '--scale', '-10'], { encoding: 'utf8' })
      expect(badScale.status).toBe(1)
      expect(badScale.stderr).toContain('Invalid --scale')

      const clobber = spawnSync('bun', [binTs, 'dxf', dxfPath, '--out', dxfPath], { encoding: 'utf8' })
      expect(clobber.status).toBe(1)
      expect(clobber.stderr).toContain('Refusing to overwrite')

      // Symlinked parent directory clobber check (non-existent output file inside symlinked dir)
      const realDir = path.join(tmpDir, 'real-dir')
      const symDir = path.join(tmpDir, 'sym-dir')
      fs.mkdirSync(realDir, { recursive: true })
      fs.symlinkSync(realDir, symDir)
      const realInput = path.join(realDir, 'house.dxf')
      fs.writeFileSync(
        realInput,
        [
          '0', 'SECTION', '2', 'ENTITIES',
          '0', 'LWPOLYLINE', '8', 'A-WALL', '70', '1',
          '10', '0', '20', '0',
          '10', '6', '20', '0',
          '10', '6', '20', '5',
          '10', '0', '20', '5',
          '0', 'ENDSEC', '0', 'EOF', '',
        ].join('\n'),
      )
      const symClobber = spawnSync('bun', [binTs, 'dxf', realInput, '--out', path.join(symDir, 'house.dxf')], {
        encoding: 'utf8',
      })
      expect(symClobber.status).toBe(1)
      expect(symClobber.stderr).toContain('Refusing to overwrite')

      // Empty DXF fails pre-compile QA audit unless --allow-errors is passed
      const emptyFail = spawnSync('bun', [binTs, 'dxf', dxfPath, '--out', path.join(tmpDir, 'empty.pascal.json')], {
        encoding: 'utf8',
      })
      expect(emptyFail.status).toBe(1)
      expect(emptyFail.stderr).toContain('failed pre-compile QA audit')

      // Unconditional Node 22 dist CLI & ESM subpath import verification
      const pkgRoot = path.resolve(import.meta.dirname, '../..')
      const distBin = path.join(pkgRoot, 'dist/bin/pascal-docs.js')
      expect(fs.existsSync(distBin)).toBe(true)
      const firstLine = fs.readFileSync(distBin, 'utf8').split('\n')[0]
      expect(firstLine).toBe('#!/usr/bin/env node')
      const stat = fs.statSync(distBin)
      expect(stat.mode & 0o111).toBeGreaterThan(0)

      const outScenePath = path.join(tmpDir, 'compiled-node.pascal.json')
      const nodeDxfRun = spawnSync('node', [distBin, 'dxf', realInput, '--units', 'meters', '--out', outScenePath], {
        encoding: 'utf8',
      })
      expect(nodeDxfRun.status).toBe(0)
      expect(fs.existsSync(outScenePath)).toBe(true)

      const nodeImportRun = spawnSync(
        'node',
        [
          '--input-type=module',
          '-e',
          `const ing = await import(${JSON.stringify(path.join(pkgRoot, 'dist/ingest/index.js'))}); if (typeof ing.parseDxfToBlueprintSpec !== 'function') process.exit(2);`,
        ],
        { encoding: 'utf8' },
      )
      expect(nodeImportRun.status).toBe(0)
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})
