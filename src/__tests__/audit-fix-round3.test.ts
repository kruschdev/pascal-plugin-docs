import { describe, expect, test } from 'bun:test'
import {
  getInspectorExtensions,
  isRegistryMovable,
  isRegistrySelectable,
  loadPlugin,
  nodeRegistry,
} from '@pascal-app/core'
import type { AgentContext, SceneNodes } from '@pascal-app/core/agent-operations'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'
import { docsAgentOperations } from '../agent-operations'
import { docsAgentTools } from '../agent-tools'
import { compileDocumentSet } from '../docs/composer'
import { exportSheetDxf } from '../docs/export-dxf'
import { exportDocumentSetPdf } from '../docs/export-pdf'
import { renderSheetSvg } from '../docs/export-svg'
import { extractBuildingModel } from '../docs/extract'
import {
  csvCell,
  formatElevation,
  PAPER_SIZES,
  resolveThemeColor,
} from '../docs/units'
import type { CadLayerId, SceneNodeLike, SheetDocument } from '../docs/types'
import { docsChatExtension, docsPlugin } from '../index'
import {
  DocsElevationMarkerNode,
  DocsSectionCutNode,
  DOCS_SHEETS_VIEW_ID,
  docsRenderPlugin,
  getDocsElevationMarkerPorts,
  getDocsSectionCutPorts,
} from '../render'
import DocsChatCard from '../ui/chat-card'
import { activeLevelOf, computeSceneConfigSyncKey, triggerBlobDownload } from '../ui/docs-panel'
import { useDocsUi } from '../ui/store'

const EMPTY_CTX: AgentContext = { activeLevelId: null }

function makeBox(extra: Record<string, SceneNodeLike> = {}): Record<string, SceneNodeLike> {
  return {
    lvl1: { id: 'lvl1', type: 'level', name: 'Main Floor', level: 0, baseElevation: 0, height: 2.8 },
    wN: { id: 'wN', type: 'wall', parentId: 'lvl1', start: [-5, -4], end: [5, -4], thickness: 0.2, height: 2.8, frontSide: 'exterior' },
    wS: { id: 'wS', type: 'wall', parentId: 'lvl1', start: [-5, 4], end: [5, 4], thickness: 0.2, height: 2.8, frontSide: 'exterior' },
    wW: { id: 'wW', type: 'wall', parentId: 'lvl1', start: [-5, -4], end: [-5, 4], thickness: 0.2, height: 2.8, frontSide: 'exterior' },
    wE: { id: 'wE', type: 'wall', parentId: 'lvl1', start: [5, -4], end: [5, 4], thickness: 0.2, height: 2.8, frontSide: 'exterior' },
    dFront: { id: 'dFront', type: 'door', parentId: 'wS', wallId: 'wS', position: [5, 1.05, 0], width: 0.9144, height: 2.1, doorType: 'single-swing' },
    ...extra,
  }
}

describe('/audit-fix Round 3 Regression Suite (DOC-B1..B8, DOC-O1..O7, DOC-C1..C4)', () => {
  test('DOC-B1: loadPlugin(docsRenderPlugin) & loadPlugin(docsPlugin) succeed with schemaVersion: 1, category: utility, defaults, capabilities & presentation', async () => {
    const kinds = [
      'docs:sheet-set',
      'docs:section-cut',
      'docs:elevation-marker',
      'docs:callout-note',
    ] as const

    // 1. Test viewer-only `docsRenderPlugin`
    const restoreRender = nodeRegistry._snapshot()
    try {
      await loadPlugin(docsRenderPlugin)
      for (const kind of kinds) {
        const def = nodeRegistry.get(kind)
        expect(def).toBeDefined()
        expect(def!.schemaVersion).toBe(1)
        expect(def!.category).toBe('utility')
        expect(def!.presentation?.label.length).toBeGreaterThan(2)
        expect(def!.presentation?.icon).toBeDefined()
        const dflt = def!.defaults()
        expect(dflt.object).toBe('node')
        expect(isRegistrySelectable(kind)).toBe(true)
        expect(isRegistryMovable(kind)).toBe(true)
      }
    } finally {
      restoreRender()
    }

    // 2. Test full editor `docsPlugin` (+ inspectorExtensions & parametrics)
    const restoreFull = nodeRegistry._snapshot()
    try {
      await loadPlugin(docsPlugin)
      for (const kind of kinds) {
        const def = nodeRegistry.get(kind)
        expect(def).toBeDefined()
        expect(def!.parametrics).toBeDefined()
        expect(getInspectorExtensions(kind).some((ext) => ext.pluginId === 'krusch:docs')).toBe(true)
      }
    } finally {
      restoreFull()
    }
  })

  test('DOC-B2: DocsChatCard implements ChatToolCardProps (output.data, state, error, actions.openView beside:true) & legacy result fallback', async () => {
    // Verify lazy card registration in `docsChatExtension`
    const cardMod = await docsChatExtension.cards!.docs_compile_sheet_set!()
    expect(cardMod.default).toBe(DocsChatCard)

    const openedViews: Array<{ viewId: string; options?: { beside?: boolean } }> = []
    const mockActions = {
      openView: (viewId: string, options?: { beside?: boolean }) => {
        openedViews.push({ viewId, options })
      },
      select: () => {},
      send: () => {},
    }

    // 1. Standard ChatToolCardProps `done` state with `output.data`
    const doneHtml = renderToStaticMarkup(
      createElement(DocsChatCard, {
        toolName: 'docs_compile_sheet_set',
        input: {},
        output: {
          data: {
            summary: 'Compiled 8 multi-trade sheets.',
            sheetCount: 8,
            readinessScorePct: 96,
          },
        },
        state: 'done',
        actions: mockActions,
      }),
    )
    expect(doneHtml).toContain('Compiled 8 multi-trade sheets.')
    expect(doneHtml).toContain('Readiness 96%')
    expect(doneHtml).toContain('Generated 8 NCS/AIA draft sheets.')

    // Invoke rendered button onClick handler directly via element tree inspection
    const elTree = DocsChatCard({
      toolName: 'docs_compile_sheet_set',
      input: {},
      output: { data: { summary: 'Done' } },
      state: 'done',
      actions: mockActions,
    })
    const children = (elTree.props as { children: Array<{ type?: string; props?: { onClick?: () => void } } | false> })
      .children
    const btn = children.find((c) => Boolean(c && typeof c === 'object' && c.type === 'button')) as {
      props: { onClick: () => void }
    }
    btn.props.onClick()
    expect(openedViews[0]).toEqual({ viewId: DOCS_SHEETS_VIEW_ID, options: { beside: true } })

    // 2. Error & running states
    const errHtml = renderToStaticMarkup(
      createElement(DocsChatCard, {
        toolName: 'docs_export_sheet',
        input: {},
        output: { error: 'Sheet A9.99 not found in compiled set.' },
        state: 'error',
        actions: mockActions,
      }),
    )
    expect(errHtml).toContain('Architectural Docs Error')
    expect(errHtml).toContain('Sheet A9.99 not found in compiled set.')

    const runHtml = renderToStaticMarkup(
      createElement(DocsChatCard, {
        toolName: 'docs_compile_sheet_set',
        input: {},
        output: undefined,
        state: 'running',
        actions: mockActions,
      }),
    )
    expect(runHtml).toContain('Running')
    expect(runHtml).not.toContain('<button')

    // 3. Legacy `result` prop fallback
    const legacyHtml = renderToStaticMarkup(
      createElement(DocsChatCard, {
        toolName: 'docs_audit_readiness',
        result: { summary: 'Legacy audit summary', audit: { scorePct: 88 } },
      }),
    )
    expect(legacyHtml).toContain('Legacy audit summary')
    expect(legacyHtml).toContain('Readiness 88%')
  })

  test('DOC-B3: DocsSectionCutNode preserves position/rotation through Zod parse and transforms section & elevation ports', () => {
    const parsedCut = DocsSectionCutNode.parse({
      id: 'docsec_dragged',
      type: 'docs:section-cut',
      position: [3, 0.5, -2],
      rotation: Math.PI / 2,
      start: [-4, 0],
      end: [4, 0],
    })
    expect(parsedCut.position).toEqual([3, 0.5, -2])
    expect(parsedCut.rotation).toBeCloseTo(Math.PI / 2, 6)

    const cutPorts = getDocsSectionCutPorts(parsedCut)
    // cos(pi/2)=0, sin(pi/2)=1 -> sx = 3 + 0, sz = -2 - (-4) = +2; ex = 3, ez = -2 - 4 = -6
    expect(cutPorts[0]!.position[0]).toBeCloseTo(3, 5)
    expect(cutPorts[0]!.position[1]).toBeCloseTo(0.5, 5)
    expect(cutPorts[0]!.position[2]).toBeCloseTo(2, 5)
    expect(cutPorts[1]!.position[0]).toBeCloseTo(3, 5)
    expect(cutPorts[1]!.position[2]).toBeCloseTo(-6, 5)

    const parsedElev = DocsElevationMarkerNode.parse({
      id: 'docelev_rot',
      type: 'docs:elevation-marker',
      position: [1, 0, 2],
      directionRad: Math.PI / 2,
      rotation: Math.PI / 2,
    })
    const elevPorts = getDocsElevationMarkerPorts(parsedElev)
    // dir = directionRad - rotation = 0 -> [cos(0), 0, sin(0)] = [1, 0, 0]
    expect(elevPorts[0]!.direction[0]).toBeCloseTo(1, 5)
    expect(elevPorts[0]!.direction[2]).toBeCloseTo(0, 5)
  })

  test('DOC-B4: findRoomForOpening prefers indoor Bedroom over adjacent outdoor Balcony/Porch so R310 egress never gets stolen', () => {
    // Wall wS sits between Bedroom (z: -4..4) and South Balcony (z: 4..6.5); wall normal (+nz) probes Balcony FIRST if unguarded!
    const scene = makeBox({
      zBalcony: {
        id: 'zBalcony',
        type: 'zone',
        parentId: 'lvl1',
        name: 'Covered Porch',
        polygon: [[-5, 4], [5, 4], [5, 6.5], [-5, 6.5]],
      },
      zPrimaryBed: {
        id: 'zPrimaryBed',
        type: 'zone',
        parentId: 'lvl1',
        name: 'Primary Bedroom',
        polygon: [[-5, -4], [5, -4], [5, 4], [-5, 4]],
      },
      // Egress casement window on wS (between Primary Bedroom and Covered Porch)
      wBedEgress: {
        id: 'wBedEgress',
        type: 'window',
        parentId: 'wS',
        wallId: 'wS',
        position: [2.5, 1.3, 0],
        width: 1.2,
        height: 1.4,
        windowType: 'casement',
      },
      // Move entry door to North wall so wS only has the bedroom window
      dFront: {
        id: 'dFront',
        type: 'door',
        parentId: 'wN',
        wallId: 'wN',
        position: [5, 1.05, 0],
        width: 0.9144,
        height: 2.1,
        doorType: 'single-swing',
      },
    })

    const compiled = compileDocumentSet(scene)
    const win = compiled.model.levels[0]!.windows.find((w) => w.id === 'wBedEgress')!
    expect(win.roomName).toBe('Primary Bedroom')
    expect(win.egressCompliant).toBe(true)
    expect(compiled.audit.findings.some((f) => f.code === 'DOC-EGRESS-R310')).toBe(false)
  })

  test('DOC-B5: Cross-plugin extraction parity (surfaces jobDomain, catalog dimsMm[2] & metadata, beam/firestop offsets, transformer, plenum, plant, structural:assembly fallback, plumbing equipment tags)', () => {
    const scene = makeBox({
      lvl2: { id: 'lvl2', type: 'level', name: 'Second Floor', level: 1, baseElevation: 0, height: 2.8 },
      w2N: { id: 'w2N', type: 'wall', parentId: 'lvl2', start: [-5, -4], end: [5, -4], thickness: 0.2, height: 2.8 },
      w2S: { id: 'w2S', type: 'wall', parentId: 'lvl2', start: [-5, 4], end: [5, 4], thickness: 0.2, height: 2.8 },
      w2W: { id: 'w2W', type: 'wall', parentId: 'lvl2', start: [-5, -4], end: [-5, 4], thickness: 0.2, height: 2.8 },
      w2E: { id: 'w2E', type: 'wall', parentId: 'lvl2', start: [5, -4], end: [5, 4], thickness: 0.2, height: 2.8 },
      zSpa: { id: 'zSpa', type: 'zone', parentId: 'lvl1', name: 'Spa Bath', polygon: [[-5, -4], [0, -4], [0, 4], [-5, 4]] },
      zDeck: { id: 'zDeck', type: 'zone', parentId: 'lvl1', name: 'Sun Room', polygon: [[0, -4], [5, -4], [5, 4], [0, 4]] },
      // surfaces:floor-finish with jobDomain='tiling' (must pick tileMaterial 'zellige', NOT default flooringKind 'solid-hardwood'!) and includeCeilingDrywall=false
      srfFloorTile: {
        id: 'srfFloorTile',
        type: 'surfaces:floor-finish',
        parentId: 'lvl1',
        roomName: 'Spa Bath',
        jobDomain: 'tiling',
        flooringKind: 'solid-hardwood',
        tileMaterial: 'zellige',
        tileAreaKind: 'floor',
        includeCeilingDrywall: false,
        ceilingSystem: 'act-drop-2x2',
      },
      // surfaces:floor-finish with jobDomain='ceiling' (must NOT clobber Sun Room floor with default flooringKind!)
      srfCeilingOnly: {
        id: 'srfCeilingOnly',
        type: 'surfaces:floor-finish',
        parentId: 'lvl1',
        roomName: 'Sun Room',
        jobDomain: 'ceiling',
        flooringKind: 'epoxy-garage-floor',
        includeCeilingDrywall: true,
        ceilingSystem: 'tg-cedar-plank',
      },
      // surfaces:wall-finish: exterior siding must be skipped; decorative plaster must beat base drywall; insulationKind captured
      srfExtSiding: {
        id: 'srfExtSiding',
        type: 'surfaces:wall-finish',
        parentId: 'lvl1',
        roomName: 'Spa Bath',
        side: 'exterior',
        jobDomain: 'siding',
        sidingKind: 'board-and-batten',
      },
      srfVenetian: {
        id: 'srfVenetian',
        type: 'surfaces:wall-finish',
        parentId: 'lvl1',
        roomName: 'Spa Bath',
        side: 'interior',
        jobDomain: 'plaster',
        plasterKind: 'tadelakt-waterproof',
        insulationKind: 'mineral-wool-r23',
      },
      srfBaseDrywall: {
        id: 'srfBaseDrywall',
        type: 'surfaces:wall-finish',
        parentId: 'lvl1',
        roomName: 'Spa Bath',
        side: 'interior',
        jobDomain: 'drywall',
        drywallBoard: 'mold-resistant-1/2',
      },
      // catalog:sku-item: customDimensionsMm = [widthMm, heightMm, depthMm] -> depthM must come from index [2] (650mm = 0.65m, NOT 2100mm height!) + metadata brand/CSI fallback
      skuFridge: {
        id: 'skuFridge',
        type: 'catalog:sku-item',
        parentId: 'lvl1',
        sku: 'SUBZERO-48',
        name: 'Built-In Refrigerator',
        customDimensionsMm: [1219, 2134, 610],
        metadata: { manufacturer: 'Sub-Zero', csiDivision: 'Div 11 Appliances' },
      },
      // furnishings:plant
      plant1: {
        id: 'plant1',
        type: 'furnishings:plant',
        parentId: 'lvl1',
        plantKind: 'fiddle-leaf-fig',
        species: 'Ficus lyrata',
        placement: 'indoor-potted',
        canopyRadiusM: 0.55,
        position: [2, 0, 1],
      },
      // structural:assembly WITHOUT surfaces:assembly -> must hydrate A3.01 wall & floor assembly callouts
      strAsm: {
        id: 'strAsm',
        type: 'structural:assembly',
        parentId: 'lvl1',
        studSize: '2x4',
        studSpacingIn: 24,
        floorSystem: 'open-web-truss',
        joistDepthIn: 14,
      },
      // Unparented structural:firestop at Y=3.6m + host position offset [1, 0, 2] -> must route to S1.02 (lvl2), NOT S1.01!
      fsUpper: {
        id: 'fsUpper',
        type: 'structural:firestop',
        position: [1, 0, 2],
        start: [-2, 0],
        end: [2, 0],
        elevationY: 3.6,
      },
      beamOffset: {
        id: 'beamOffset',
        type: 'structural:beam',
        parentId: 'lvl1',
        position: [2, 0.2, -1],
        start: [-3, 0],
        end: [3, 0],
        elevationY: 2.4,
      },
      // hvac:plenum (sole HVAC node -> must still trigger M1.01!)
      plenum1: {
        id: 'plenum1',
        type: 'hvac:plenum',
        parentId: 'lvl1',
        plenumKind: 'supply-plenum',
        widthIn: 20,
        depthIn: 24,
        airflowCfm: 1400,
        position: [0, 2.4, 0],
      },
      // electrical:transformer (sole electrical node -> must trigger E1.01!)
      tx1: {
        id: 'tx1',
        type: 'electrical:transformer',
        parentId: 'lvl1',
        name: 'TX-MAIN',
        kvaRating: 75,
        primaryVoltage: 480,
        secondaryVoltage: 208,
        position: [3, 0, -2],
      },
      // plumbing:equipment with diverse equipmentKinds -> GM, SP, PRV tags + Equipment Schedule on P1.01
      peqGas: { id: 'peqGas', type: 'plumbing:equipment', parentId: 'lvl1', equipmentKind: 'gas-meter', position: [-4, 0, 3], gasBtuh: 199000 },
      peqSump: { id: 'peqSump', type: 'plumbing:equipment', parentId: 'lvl1', equipmentKind: 'sump-pump', position: [-3, 0, 3], watts: 800 },
      peqPrv: { id: 'peqPrv', type: 'plumbing:equipment', parentId: 'lvl1', equipmentKind: 'main-shutoff-prv', position: [-2, 0, 3], capacityGal: 0 },
    })

    const compiled = compileDocumentSet(scene)
    const spa = compiled.schedules.rooms.find((r) => r.name === 'Spa Bath')!
    const sun = compiled.schedules.rooms.find((r) => r.name === 'Sun Room')!
    expect(spa.floorFinish).toBe('zellige')
    expect(spa.ceilingFinish).toBe('5/8" Gypsum Board, Flat') // includeCeilingDrywall: false ignored act-drop-2x2
    expect(spa.wallFinish).toBe('tadelakt-waterproof') // beat mold-resistant-1/2 & ignored exterior board-and-batten
    expect(spa.insulation).toBe('mineral-wool-r23')
    expect(sun.floorFinish).not.toBe('epoxy-garage-floor') // jobDomain='ceiling' skipped floor override
    expect(sun.ceilingFinish).toBe('tg-cedar-plank')

    // SKU dimensions & metadata
    const fridgeModel = compiled.model.trades.catalogAndFurnishings.find((s) => s.id === 'skuFridge')!
    expect(fridgeModel.widthM).toBeCloseTo(1.219, 3)
    expect(fridgeModel.depthM).toBeCloseTo(0.61, 3)
    expect(fridgeModel.brand).toBe('Sub-Zero')
    expect(fridgeModel.csiDivision).toBe('Div 11 Appliances')
    expect(compiled.schedules.skus.some((s) => s.description.includes('Ficus lyrata'))).toBe(true)

    // Beam & firestop host position offsets
    const beam = compiled.model.trades.structural.beams[0]!
    expect(beam.start).toEqual([-1, -1])
    expect(beam.end).toEqual([5, -1])
    expect(beam.elevationY).toBeCloseTo(2.6, 3)
    const fs = compiled.model.trades.structural.firestops[0]!
    expect(fs.start).toEqual([-1, 2])
    expect(fs.elevationY).toBeCloseTo(3.6, 3)

    // S1.01 (lvl1 beam) & S1.02 (lvl2 firestop at Y=3.6m), M1.01 (plenum), P1.01 (GM/SP/PRV + equipment schedule), E1.01 (TX-MAIN), A3.01 (2x4 @ 24" OC + 14" OPEN-WEB-TRUSS)
    const s102 = compiled.sheets.find((s) => s.sheetId === 'S1.02')!
    expect(s102).toBeDefined()
    expect(s102.primitives.some((p) => p.layer === 'S-FIRE')).toBe(true)

    const m101 = compiled.sheets.find((s) => s.sheetId === 'M1.01')!
    expect(m101).toBeDefined()
    expect(m101.primitives.some((p) => p.kind === 'text' && p.text === 'PL-1')).toBe(true)

    const p101 = compiled.sheets.find((s) => s.sheetId === 'P1.01')!
    const pText = p101.primitives.filter((p) => p.kind === 'text').map((p) => p.text).join('\n')
    expect(pText).toContain('GM')
    expect(pText).toContain('SP')
    expect(pText).toContain('PRV')
    expect(pText).toContain('PLUMBING EQUIPMENT SCHEDULE')

    const e101 = compiled.sheets.find((s) => s.sheetId === 'E1.01')!
    const eText = e101.primitives.filter((p) => p.kind === 'text').map((p) => p.text).join('\n')
    expect(eText).toContain('TX-MAIN')
    expect(eText).toContain('TRANSFORMER SCHEDULE')

    const a301 = compiled.sheets.find((s) => s.sheetId === 'A3.01')!
    const a3Text = a301.primitives.filter((p) => p.kind === 'text').map((p) => p.text).join('\n')
    expect(a3Text).toContain('2x4 @ 24" OC')
    expect(a3Text).toContain('14" OPEN-WEB-TRUSS')

    const a101 = compiled.sheets.find((s) => s.sheetId === 'A1.01')!
    expect(a101.primitives.some((p) => p.layer === 'A-FURN' && p.kind === 'circle')).toBe(true)
  })

  test('DOC-B6: Excludes empty datum levels from story stacking, stacks baseElevationM inductively, renders parented vertical risers on upper levels & matches multi-building XZ', () => {
    const scene: Record<string, SceneNodeLike> = {
      bMain: { id: 'bMain', type: 'building', name: 'Main House' },
      bAdu: { id: 'bAdu', type: 'building', name: 'ADU' },
      // Empty datum level at level -1 with height 3.5m -> MUST NOT inflate l1/l2/l3 elevations!
      lEmptyDatum: { id: 'lEmptyDatum', type: 'level', parentId: 'bMain', name: 'Site Datum', level: -1, baseElevation: 0, height: 3.5 },
      l1: { id: 'l1', type: 'level', parentId: 'bMain', name: '1F', level: 0, baseElevation: 0, height: 3.0 },
      w1N: { id: 'w1N', type: 'wall', parentId: 'l1', start: [0, 0], end: [8, 0], thickness: 0.2, height: 3.0 },
      w1S: { id: 'w1S', type: 'wall', parentId: 'l1', start: [0, 6], end: [8, 6], thickness: 0.2, height: 3.0 },
      w1W: { id: 'w1W', type: 'wall', parentId: 'l1', start: [0, 0], end: [0, 6], thickness: 0.2, height: 3.0 },
      w1E: { id: 'w1E', type: 'wall', parentId: 'l1', start: [8, 0], end: [8, 6], thickness: 0.2, height: 3.0 },
      // l2 has explicit plinth elevation 4.2m (> 3.0m) -> l3 (baseElevation: 0) MUST stack inductively to 4.2 + 2.8 = 7.0m (NOT 3.0 + 2.8 = 5.8m)!
      l2: { id: 'l2', type: 'level', parentId: 'bMain', name: '2F', level: 1, baseElevation: 4.2, height: 2.8 },
      w2N: { id: 'w2N', type: 'wall', parentId: 'l2', start: [0, 0], end: [8, 0], thickness: 0.2, height: 2.8 },
      w2S: { id: 'w2S', type: 'wall', parentId: 'l2', start: [0, 6], end: [8, 6], thickness: 0.2, height: 2.8 },
      w2W: { id: 'w2W', type: 'wall', parentId: 'l2', start: [0, 0], end: [0, 6], thickness: 0.2, height: 2.8 },
      w2E: { id: 'w2E', type: 'wall', parentId: 'l2', start: [8, 0], end: [8, 6], thickness: 0.2, height: 2.8 },
      l3: { id: 'l3', type: 'level', parentId: 'bMain', name: '3F', level: 2, baseElevation: 0, height: 2.7 },
      w3N: { id: 'w3N', type: 'wall', parentId: 'l3', start: [0, 0], end: [8, 0], thickness: 0.2, height: 2.7 },
      w3S: { id: 'w3S', type: 'wall', parentId: 'l3', start: [0, 6], end: [8, 6], thickness: 0.2, height: 2.7 },
      w3W: { id: 'w3W', type: 'wall', parentId: 'l3', start: [0, 0], end: [0, 6], thickness: 0.2, height: 2.7 },
      w3E: { id: 'w3E', type: 'wall', parentId: 'l3', start: [8, 0], end: [8, 6], thickness: 0.2, height: 2.7 },
      // Detached ADU at x: 20..26, z: 0..5, y: 0
      lAdu: { id: 'lAdu', type: 'level', parentId: 'bAdu', name: 'ADU 1F', level: 0, baseElevation: 0, height: 2.6 },
      waN: { id: 'waN', type: 'wall', parentId: 'lAdu', start: [20, 0], end: [26, 0], thickness: 0.2, height: 2.6 },
      waS: { id: 'waS', type: 'wall', parentId: 'lAdu', start: [20, 5], end: [26, 5], thickness: 0.2, height: 2.6 },
      waW: { id: 'waW', type: 'wall', parentId: 'lAdu', start: [20, 0], end: [20, 5], thickness: 0.2, height: 2.6 },
      waE: { id: 'waE', type: 'wall', parentId: 'lAdu', start: [26, 0], end: [26, 5], thickness: 0.2, height: 2.6 },
      // Plumbing stack riser PARENTED to l2 (level-local Y = 0.2m -> 3.6m => worldY = 4.4m -> 7.8m), must appear on BOTH l2 AND l3!
      pStack: {
        id: 'pStack',
        type: 'plumbing:pipe-run',
        parentId: 'l2',
        system: 'sanitary-drain',
        nominalSize: '3"',
        path: [[4, 0.2, 3], [4, 3.6, 3]],
      },
      // Unparented electrical panel located inside ADU [23, 1.4, 2.5] -> must route to ADU (NOT Main 1F!)
      pAduUnparented: {
        id: 'pAduUnparented',
        type: 'electrical:panel',
        name: 'ADU-SUB',
        position: [23, 1.4, 2.5],
        busRatingAmps: 100,
      },
    }

    const compiled = compileDocumentSet(scene)
    const byId = new Map(compiled.model.levels.map((l) => [l.id, l]))
    expect(byId.has('lEmptyDatum')).toBe(false)
    expect(byId.get('l1')!.baseElevationM).toBeCloseTo(0, 3)
    expect(byId.get('l2')!.baseElevationM).toBeCloseTo(4.2, 3)
    expect(byId.get('l3')!.baseElevationM).toBeCloseTo(7.0, 3)

    // Plumbing sheets generated for BOTH 2F and 3F from the l2-parented vertical stack!
    const pSheets = compiled.sheets.filter((s) => s.discipline === 'P')
    expect(pSheets.map((s) => s.levelId)).toEqual(['l2', 'l3'])

    // Unparented ADU panel matched strictly to ADU 1F via XZ containment!
    const eSheets = compiled.sheets.filter((s) => s.discipline === 'E')
    expect(eSheets.length).toBe(1)
    expect(eSheets[0]!.levelId).toBe('lAdu')
  })

  test('DOC-B7: Vector exporters guard NaN/degenerate primitives, #rgb/uppercase hex, XML attr escaping, DXF R12 POLYLINE 10/20/30 & ASCII, csvCell tab-negative & formatElevation -0.00 m', () => {
    // 1. Units: csvCell raw leading whitespace & formatElevation metric signed-zero prevention & #rgb color normalization
    expect(csvCell('\t-12.5')).toBe("'\t-12.5")
    expect(csvCell(' -12.5')).toBe("' -12.5")
    expect(csvCell('-12.5')).toBe('-12.5')
    expect(formatElevation(-0.004, 'metric')).toBe('0.00 m')
    expect(formatElevation(0.004, 'metric')).toBe('0.00 m')
    expect(resolveThemeColor('#FFF', 'A-WALL', 'blueprint')).toBe('#0c2340')
    expect(resolveThemeColor('#ABC', 'A-WALL', 'plot-white')).toBe('#aabbcc')
    expect(resolveThemeColor(undefined, 'CUSTOM-NONEXISTENT' as CadLayerId, 'plot-white')).toBe('#0f172a')

    // 2. Hostile / degenerate SheetDocument across SVG, PDF 1.4 & DXF R12
    const hostileSheet: SheetDocument = {
      sheetId: 'A9.01',
      discipline: 'A',
      title: 'Hostile Sheet',
      subtitle: 'Degenerate Primitives',
      scaleLabel: '1:50',
      scaleRatio: 50,
      paperSize: 'ANSI_B" onload="evil' as SheetDocument['paperSize'],
      widthMm: 0, // degenerate -> must fall back to ANSI_B 431.8 x 279.4
      heightMm: Number.NaN,
      unitSystem: 'metric',
      layersUsed: ['A-WALL', 'A-WALL', 'X-BAD"LAYER' as CadLayerId],
      notes: [],
      primitives: [
        { kind: 'arc', layer: 'A-WALL', cx: 50, cy: 50, r: Number.NaN, startRad: 0, endRad: 1.5 },
        { kind: 'arc', layer: 'A-WALL', cx: 50, cy: 50, r: 10, startRad: Number.NaN, endRad: 1.5 },
        { kind: 'circle', layer: 'A-WALL', cx: 40, cy: 40, r: 0 },
        { kind: 'circle', layer: 'A-WALL', cx: 40, cy: 40, r: -5 },
        { kind: 'rect', layer: 'A-WALL', x: 10, y: 10, width: 0, height: 20 },
        { kind: 'line', layer: 'A-WALL', x1: 10, y1: 10, x2: 10, y2: 10 },
        { kind: 'polyline', layer: 'X-BAD"LAYER' as CadLayerId, points: [[10, 10], [Number.NaN, 20], [30, 30]], stroke: '#F0A' },
        { kind: 'text', layer: 'A-ANNO-TEXT', x: 60, y: 60, text: '50%Ø 18m² — Item • A…\x00\x07\x7F', fontSizeMm: 3, color: '#09F' },
      ],
    }

    const svg = renderSheetSvg(hostileSheet)
    expect(svg).not.toContain('viewBox="0 0 0 0"')
    expect(svg).toContain('viewBox="0 0 431.8 279.4"')
    expect(svg).not.toContain('NaN')
    expect(svg).toContain('data-layer="X-BAD&quot;LAYER"')
    expect(svg).toContain('data-paper="ANSI_B&quot; onload=&quot;evil"')
    expect(svg).toContain('stroke="#ff00aa"')

    const pdfBytes = exportDocumentSetPdf([hostileSheet])
    const pdfText = new TextDecoder('latin1').decode(pdfBytes)
    expect(pdfText).not.toContain('NaN')
    // Must never emit bare `S` line without a preceding path `m`/`l`
    const streamSlice = pdfText.slice(pdfText.indexOf('stream\n') + 7, pdfText.indexOf('endstream'))
    const streamLines = streamSlice.trim().split('\n')
    expect(streamLines.some((ln) => ln.trim() === 'S')).toBe(false)

    const dxf = exportSheetDxf(hostileSheet)
    expect(dxf).not.toContain('NaN')
    // POLYLINE header emits 10/20/30 0.0 before 70 flag
    expect(dxf).toContain('POLYLINE\n8\nX-BAD_LAYER\n6\nCONTINUOUS\n66\n1\n10\n0.0\n20\n0.0\n30\n0.0\n70\n0\n')
    // Zero/negative-radius circles & NaN arcs omitted completely
    expect(dxf).not.toContain('\nCIRCLE\n')
    expect(dxf).not.toContain('\nARC\n')
    // Deduplicated LAYER table: `2\nA-WALL` appears once in TABLE LAYER
    const layerTable = dxf.slice(dxf.indexOf('TABLE\n2\nLAYER'), dxf.indexOf('ENDTAB', dxf.indexOf('TABLE\n2\nLAYER')))
    expect(layerTable.match(/\n2\nA-WALL\n/g)?.length ?? 0).toBe(1)
    // DXF text sanitized to pure 7-bit ASCII while preserving `50% %%C`
    expect(dxf).toContain('50% %%C 18m^2 - Item * A...')
    for (let i = 0; i < dxf.length; i++) {
      const code = dxf.charCodeAt(i)
      expect(code === 10 || (code >= 32 && code <= 126)).toBe(true)
    }
  })

  test('DOC-B8 & DOC-O5: activeLevelOf validates type==="level", Zustand clearConfigOverrides, WeakMap compileDocumentSet memoization & safe 60s Blob revocation', () => {
    // 1. activeLevelOf rejects non-level selected IDs and falls back to real level
    const nodes = makeBox() as unknown as Record<string, never>
    expect(activeLevelOf(nodes, 'wN')).toBe('lvl1')
    expect(activeLevelOf(nodes, 'lvl1')).toBe('lvl1')
    expect(activeLevelOf({ wOnly: { id: 'wOnly', type: 'wall' } } as never, 'wOnly')).toBeNull()

    // 2. Zustand config overrides clear cleanly
    useDocsUi.getState().setUnitSystemOverride('metric')
    useDocsUi.getState().setPaperSizeOverride('ISO_A3')
    useDocsUi.getState().setScalePresetOverride('1:100')
    expect(useDocsUi.getState().unitSystemOverride).toBe('metric')
    useDocsUi.getState().clearConfigOverrides()
    expect(useDocsUi.getState().unitSystemOverride).toBeNull()
    expect(useDocsUi.getState().paperSizeOverride).toBeNull()
    expect(useDocsUi.getState().scalePresetOverride).toBeNull()

    // 3. computeSceneConfigSyncKey changes when sheet-set updates
    const s1 = makeBox()
    const s2 = makeBox({ set1: { id: 'set1', type: 'docs:sheet-set', unitSystem: 'metric' } })
    expect(computeSceneConfigSyncKey(s1)).not.toBe(computeSceneConfigSyncKey(s2))

    // 4. WeakMap memoization returns identical reference for unchanged scene + overrides
    const c1 = compileDocumentSet(s1, { paperSize: 'ARCH_D', unitSystem: 'imperial' })
    const c2 = compileDocumentSet(s1, { unitSystem: 'imperial', paperSize: 'ARCH_D' })
    expect(c1).toBe(c2)

    // 5. triggerBlobDownload revokes URL even when `a.click()` throws, using >= 60_000ms timeout
    const origDoc = globalThis.document
    const origCreate = URL.createObjectURL
    const origRevoke = URL.revokeObjectURL
    const origSetTimeout = globalThis.setTimeout
    let scheduledDelay = 0
    let revokedUrl = ''
    try {
      URL.createObjectURL = () => 'blob:mock-test-url'
      URL.revokeObjectURL = (u: string) => {
        revokedUrl = u
      }
      globalThis.setTimeout = ((fn: () => void, ms?: number) => {
        scheduledDelay = ms ?? 0
        fn()
        return { unref: () => {} }
      }) as unknown as typeof setTimeout
      globalThis.document = {
        createElement: () => ({
          href: '',
          download: '',
          rel: '',
          click: () => {
            throw new Error('Synthetic click block')
          },
          remove: () => {},
        }),
        body: { appendChild: () => {} },
      } as unknown as Document

      expect(() => triggerBlobDownload('test.pdf', 'bytes', 'application/pdf')).toThrow('Synthetic click block')
      expect(scheduledDelay).toBe(60_000)
      expect(revokedUrl).toBe('blob:mock-test-url')
    } finally {
      globalThis.document = origDoc
      URL.createObjectURL = origCreate
      URL.revokeObjectURL = origRevoke
      globalThis.setTimeout = origSetTimeout
    }
  })

  test('DOC-O1, DOC-O2, DOC-O3, DOC-O4, DOC-O6, DOC-O7 & DOC-C1..C4: Multi-building auto-section, elevationMarkers & S/M/P/E keynotes, stilt footings, room ceilingHeightM, datumX clamp, DOC-ARCH-04, hidden unhide, post-mutation score, KN-(max+1), single-sheet PDF slug, 4-bool MCP annotations, Basement B1 & SKU (+N)', () => {
    // 1. Multi-building Z-separated scene where overall 43% Z falls in empty yard between Main [0..6] and ADU [-20..-14]
    const multiZ: Record<string, SceneNodeLike> = {
      bMain: { id: 'bMain', type: 'building', name: 'Main' },
      bAdu: { id: 'bAdu', type: 'building', name: 'ADU' },
      lMain: { id: 'lMain', type: 'level', parentId: 'bMain', name: 'Main 1F', level: 0, baseElevation: 0, height: 3.0 },
      wm1: { id: 'wm1', type: 'wall', parentId: 'lMain', start: [0, 0], end: [8, 0], thickness: 0.2, height: 3.0 },
      wm2: { id: 'wm2', type: 'wall', parentId: 'lMain', start: [0, 6], end: [8, 6], thickness: 0.2, height: 3.0 },
      wm3: { id: 'wm3', type: 'wall', parentId: 'lMain', start: [0, 0], end: [0, 6], thickness: 0.2, height: 3.0 },
      wm4: { id: 'wm4', type: 'wall', parentId: 'lMain', start: [8, 0], end: [8, 6], thickness: 0.2, height: 3.0 },
      // User room named "SHEET (1)" must NOT be clobbered by composer SHEET (k OF 99) replacement!
      zVault: { id: 'zVault', type: 'zone', parentId: 'lMain', name: 'SHEET (1)', ceilingHeight: 2.4, polygon: [[0, 0], [8, 0], [8, 6], [0, 6]] },
      lAdu: { id: 'lAdu', type: 'level', parentId: 'bAdu', name: 'Basement Suite', level: -1, baseElevation: 2.2, height: 2.6 }, // stilt/elevated > 0.45m with negative index for subtitle check
      wa1: { id: 'wa1', type: 'wall', parentId: 'lAdu', start: [0, -20], end: [6, -20], thickness: 0.2, height: 2.6 },
      wa2: { id: 'wa2', type: 'wall', parentId: 'lAdu', start: [0, -14], end: [6, -14], thickness: 0.2, height: 2.6 },
      wa3: { id: 'wa3', type: 'wall', parentId: 'lAdu', start: [0, -20], end: [0, -14], thickness: 0.2, height: 2.6 },
      wa4: { id: 'wa4', type: 'wall', parentId: 'lAdu', start: [6, -20], end: [6, -14], thickness: 0.2, height: 2.6 },
      em1: { id: 'em1', type: 'docs:elevation-marker', parentId: 'lMain', label: 'E1', sheetRef: 'A2.01', position: [4, 0, -1.5], directionRad: Math.PI / 2 },
      knStruct: { id: 'knStruct', type: 'docs:callout-note', parentId: 'lMain', code: 'S-01', text: 'SIMPSON HDU4 HOLDOWN', discipline: 'S', position: [2, 0, 2], targetPosition: [3, 1] },
      strBeam: { id: 'strBeam', type: 'structural:beam', parentId: 'lMain', start: [0, 3], end: [8, 3], elevationY: 2.6 },
    }

    const extracted = extractBuildingModel(multiZ)
    // Auto-section anchored into Main [0..6] (`z = 2.58`), NOT empty yard `z = -8.82`!
    expect(extracted.sectionCuts[0]!.start[1]).toBeGreaterThanOrEqual(0)
    expect(extracted.sectionCuts[0]!.start[1]).toBeLessThanOrEqual(6)

    const compiled = compileDocumentSet(multiZ)
    const a101 = compiled.sheets.find((s) => s.sheetId === 'A1.01')!
    const a102 = compiled.sheets.find((s) => s.sheetId === 'A1.02')!
    // Elevation marker E1 rendered on A1.01; auto-section over Main NOT drawn on distant ADU A1.02!
    expect(a101.primitives.some((p) => p.kind === 'text' && p.text === 'E1')).toBe(true)
    expect(a101.primitives.some((p) => p.kind === 'text' && p.text === 'A3.01')).toBe(true)
    expect(a102.primitives.some((p) => p.kind === 'text' && p.text === 'A3.01')).toBe(false)
    // Basement negative levelIndex formats as `Basement B1 ...`
    expect(a102.subtitle).toContain('Basement B1')
    // Literal `SHEET (` text outside `SHEET (k OF 99)` preserved
    expect(a101.primitives.some((p) => p.kind === 'text' && p.text === 'SHEET (1)')).toBe(true)

    // Structural keynote rendered on S1.01
    const s101 = compiled.sheets.find((s) => s.sheetId === 'S1.01')!
    expect(s101.notes).toContain('S-01: SIMPSON HDU4 HOLDOWN')
    expect(s101.primitives.some((p) => p.kind === 'text' && p.text === 'S-01')).toBe(true)

    // Room `ceilingHeight: 2.4` reflected on A3.01 (`7'-10 1/2"`), and stilt-only scene omits floating concrete footings
    const a301 = compiled.sheets.find((s) => s.sheetId === 'A3.01')!
    expect(a301.primitives.some((p) => p.kind === 'text' && p.text.includes("7'-10 1/2\""))).toBe(true)

    const stiltScene = makeBox({
      lvl1: { id: 'lvl1', type: 'level', name: 'Stilt Deck', level: 0, baseElevation: 2.4, height: 2.8 },
    })
    const stiltCompiled = compileDocumentSet(stiltScene)
    const stiltA3 = stiltCompiled.sheets.find((s) => s.sheetId === 'A3.01')!
    const stiltFootings = stiltA3.primitives.filter(
      (p) => p.kind === 'rect' && p.layer === 'A-SECT' && p.fill === '#64748b' && p.fillOpacity === 0.4,
    )
    expect(stiltFootings.length).toBe(0)

    // Oversized fixed scale triggers DOC-ARCH-04 warning AND clamps datumX strictly left of Title Block!
    const overflowCompiled = compileDocumentSet(makeBox(), {
      paperSize: 'ANSI_B',
      scalePreset: '1/2"=1\'-0"',
    })
    expect(overflowCompiled.audit.findings.some((f) => f.code === 'DOC-ARCH-04')).toBe(true)
    const tbX = PAPER_SIZES.ANSI_B.widthMm - PAPER_SIZES.ANSI_B.marginMm - PAPER_SIZES.ANSI_B.titleBlockWidthMm
    for (const sid of ['A2.01', 'A3.01']) {
      const sh = overflowCompiled.sheets.find((s) => s.sheetId === sid)!
      const datumTexts = sh.primitives.filter(
        (p) => p.kind === 'text' && (p.text.includes('FINISH GRADE') || p.text.includes('SUBFLOOR')),
      )
      expect(datumTexts.length).toBeGreaterThan(0)
      for (const dt of datumTexts) {
        if (dt.kind === 'text') expect(dt.x).toBeLessThan(tbX)
      }
    }

    // Agent operations: hidden sheet-set un-hidden (`visible: true`), post-mutation readinessScorePct exact, KN-(max+1), single-sheet PDF slug & scalePreset
    const hiddenSetScene = makeBox({
      docset_1: {
        id: 'docset_1',
        type: 'docs:sheet-set',
        parentId: 'lvl1',
        visible: false,
        projectName: 'Hidden Draft',
        revisions: [{ rev: '2', date: '2026-03-01', description: 'Rev2', by: 'K' }],
      },
      knExisting: {
        id: 'knExisting',
        type: 'docs:callout-note',
        parentId: 'lvl1',
        code: 'KN-04',
        text: 'Existing note after deletion of KN-01..03',
        position: [0, 0, 0],
      },
    })
    const initOp = docsAgentOperations.docs_init_sheet_set(
      hiddenSetScene as unknown as SceneNodes,
      { projectName: 'Unhidden Residence', projectAddress: '42 Oak St', autoPlaceSectionCut: true },
      EMPTY_CTX,
    )
    expect((initOp.changes.update![0]!.data as { visible?: boolean }).visible).toBe(true)
    // Apply changes and verify `docs_audit_readiness` matches `initOp.result.readinessScorePct` 1:1
    const postScene: Record<string, SceneNodeLike> = { ...hiddenSetScene }
    for (const c of initOp.changes.create ?? []) {
      const cn = c.node as unknown as SceneNodeLike
      postScene[cn.id] = cn
    }
    for (const u of initOp.changes.update ?? []) {
      postScene[u.id] = { ...postScene[u.id]!, ...(u.data as Record<string, unknown>) }
    }
    const postAudit = docsAgentOperations.docs_audit_readiness(postScene as unknown as SceneNodes, {}, EMPTY_CTX)
    expect(initOp.result.readinessScorePct).toBe(postAudit.result.audit.scorePct)

    const revOp = docsAgentOperations.docs_add_revision(
      hiddenSetScene as unknown as SceneNodes,
      { description: 'Unhide & bump from rev 2 -> 3' },
      EMPTY_CTX,
    )
    expect(revOp.result.revision.rev).toBe('3')
    expect((revOp.changes.update![0]!.data as { visible?: boolean }).visible).toBe(true)

    const knOp = docsAgentOperations.docs_place_callout_note(
      hiddenSetScene as unknown as SceneNodes,
      { position: [1, 0, 1], text: 'Next sequential keynote' },
      EMPTY_CTX,
    )
    expect(knOp.result.code).toBe('KN-05')

    const singlePdf = docsAgentOperations.docs_export_sheet(
      makeBox() as unknown as SceneNodes,
      { format: 'pdf', sheetId: 'A1.01', scalePreset: '1/8"=1\'-0"' },
      EMPTY_CTX,
    )
    expect(singlePdf.result.filename).toBe('prj-001-a1.01.pdf')

    // 4-boolean MCP annotations on all 7 tools
    for (const tool of docsAgentTools.tools) {
      expect(typeof tool.annotations?.readOnlyHint).toBe('boolean')
      expect(typeof tool.annotations?.destructiveHint).toBe('boolean')
      expect(typeof tool.annotations?.idempotentHint).toBe('boolean')
      expect(typeof tool.annotations?.openWorldHint).toBe('boolean')
    }

    // Garage walk-door vs sectional notes & SKU (+N) room overflow count
    const garAndSkuScene = makeBox({
      dFront: {
        id: 'dFront',
        type: 'door',
        parentId: 'wS',
        wallId: 'wS',
        position: [5, 1.05, 0],
        width: 0.9144,
        height: 2.032,
        doorType: 'garage-entry',
      },
      s1: { id: 's1', type: 'furnishings:item', parentId: 'lvl1', customSku: 'CHAIR-X', roomName: 'R1', position: [0, 0, 0] },
      s2: { id: 's2', type: 'furnishings:item', parentId: 'lvl1', customSku: 'CHAIR-X', roomName: 'R2', position: [1, 0, 0] },
      s3: { id: 's3', type: 'furnishings:item', parentId: 'lvl1', customSku: 'CHAIR-X', roomName: 'R3', position: [2, 0, 0] },
      s4: { id: 's4', type: 'furnishings:item', parentId: 'lvl1', customSku: 'CHAIR-X', roomName: 'R4', position: [3, 0, 0] },
      s5: { id: 's5', type: 'furnishings:item', parentId: 'lvl1', customSku: 'CHAIR-X', roomName: 'R5', position: [4, 0, 0] },
    })
    const garCompiled = compileDocumentSet(garAndSkuScene)
    expect(garCompiled.schedules.doors[0]!.notes).toContain('Weather-stripped, deadbolt')
    expect(garCompiled.schedules.doors[0]!.notes).not.toContain('sectional')
    expect(garCompiled.schedules.skus[0]!.rooms).toBe('R1, R2, R3 (+2)')
  })

  test('Phase 4 Delta Convergence: hidden sheet-set metadata & metric ISO_A1, multi-empty/datum/hidden levels & floorplan host fallback, dedicated ceiling & shower-floor precedence, and color:none text parity across SVG/PDF/DXF', () => {
    // 1a. Metric `docs_init_sheet_set` without `paperSize` defaults to `ISO_A1` & tolerates nullish scene entries
    const metricScene: Record<string, SceneNodeLike> = {
      ...makeBox(),
      nullGhost: undefined as unknown as SceneNodeLike,
    }
    const metricInit = docsAgentOperations.docs_init_sheet_set(
      metricScene as unknown as SceneNodes,
      { unitSystem: 'metric' },
      EMPTY_CTX,
    )
    const createdMetricSet = metricInit.changes.create!.find(
      (c) => (c.node as { type?: string }).type === 'docs:sheet-set',
    )!.node as unknown as Record<string, unknown>
    expect(createdMetricSet.unitSystem).toBe('metric')
    expect(createdMetricSet.paperSize).toBe('ISO_A1')
    expect(metricInit.result.summary).toContain('ISO_A1')

    // 1b. Unhiding a hidden `docs:sheet-set` preserves all omitted metadata fields
    const richHiddenScene = makeBox({
      docset_hidden: {
        id: 'docset_hidden',
        type: 'docs:sheet-set',
        parentId: 'lvl1',
        visible: false,
        projectName: 'Preserved Villa',
        projectNumber: 'PRJ-888',
        projectAddress: '888 Cedar Way',
        parcelApn: '042-119-08',
        ownerName: 'Ada Lovelace',
        designerName: 'Analytical Studio',
        codeCycle: '2025 CBC / CRC',
        occupancyGroup: 'R-3 / U',
        constructionType: 'Type V-A',
        unitSystem: 'metric',
        paperSize: 'ISO_A3',
        scalePreset: '1:100',
        northAngleDeg: 27,
        issueDate: '2026-11-30',
      },
    })
    const unhideOp = docsAgentOperations.docs_init_sheet_set(
      richHiddenScene as unknown as SceneNodes,
      { projectName: 'Unhidden Villa' },
      EMPTY_CTX,
    )
    const updatedData = unhideOp.changes.update![0]!.data as Record<string, unknown>
    expect(updatedData.visible).toBe(true)
    expect(updatedData.projectName).toBe('Unhidden Villa')
    expect(updatedData.projectNumber).toBe('PRJ-888')
    expect(updatedData.projectAddress).toBe('888 Cedar Way')
    expect(updatedData.parcelApn).toBe('042-119-08')
    expect(updatedData.ownerName).toBe('Ada Lovelace')
    expect(updatedData.designerName).toBe('Analytical Studio')
    expect(updatedData.codeCycle).toBe('2025 CBC / CRC')
    expect(updatedData.occupancyGroup).toBe('R-3 / U')
    expect(updatedData.constructionType).toBe('Type V-A')
    expect(updatedData.unitSystem).toBe('metric')
    expect(updatedData.paperSize).toBe('ISO_A3')
    expect(updatedData.scalePreset).toBe('1:100')
    expect(updatedData.northAngleDeg).toBe(27)
    expect(updatedData.issueDate).toBe('2026-11-30')

    // 2a. `extractBuildingModel` with 2+ empty/wall-less levels falls back to `[orderedLevels[0]!]` instead of `[]`
    const twoEmptyLevels: Record<string, SceneNodeLike> = {
      lEmpty1: { id: 'lEmpty1', type: 'level', name: 'Empty Ground', level: 0, baseElevation: 0, height: 2.8 },
      lEmpty2: { id: 'lEmpty2', type: 'level', name: 'Empty Upper', level: 1, baseElevation: 2.8, height: 2.8 },
    }
    const emptyModel = extractBuildingModel(twoEmptyLevels)
    expect(emptyModel.levels.length).toBe(1)
    expect(emptyModel.levels[0]!.id).toBe('lEmpty1')

    // 2b. `activeLevelOf` & `resolveLevelId` ignore `visible: false` levels and prefer visible levels hosting walls/zones/slabs
    const datumAndHiddenScene: Record<string, SceneNodeLike> = {
      lHidden: { id: 'lHidden', type: 'level', name: 'Hidden Basement', visible: false, level: -1 },
      lDatum: { id: 'lDatum', type: 'level', name: 'Empty Site Datum', visible: true, level: 0 },
      ...makeBox({
        // `lvl1` hosts visible walls `wN..wE`
        // Host furnishings, elevation marker & keynote on excluded `lDatum` to test `floorplan.ts` fallback!
        skuOnDatum: {
          id: 'skuOnDatum',
          type: 'furnishings:item',
          parentId: 'lDatum',
          customSku: 'SOFA-DATUM',
          name: 'Datum Sofa',
          position: [0, 0, 0],
        },
        emOnDatum: {
          id: 'emOnDatum',
          type: 'docs:elevation-marker',
          parentId: 'lDatum',
          label: 'EDAT',
          sheetRef: 'A2.01',
          position: [0, 0, -5],
          directionRad: Math.PI / 2,
        },
        knOnDatum: {
          id: 'knOnDatum',
          type: 'docs:callout-note',
          parentId: 'lDatum',
          code: 'KN-DAT',
          text: 'DATUM HOSTED KEYNOTE',
          discipline: 'A',
          position: [1, 0, 1],
          targetPosition: [2, 2],
        },
      }),
    }
    expect(activeLevelOf(datumAndHiddenScene as never, 'lHidden')).toBe('lvl1')
    expect(activeLevelOf(datumAndHiddenScene as never, null)).toBe('lvl1')
    // Explicit hidden `levelId` is refused by `resolveLevelId`, while hidden `ctx.activeLevelId` falls back to `lvl1`
    expect(() =>
      docsAgentOperations.docs_place_callout_note(
        datumAndHiddenScene as unknown as SceneNodes,
        { levelId: 'lHidden', position: [0, 0, 0], text: 'Should refuse' },
        EMPTY_CTX,
      ),
    ).toThrow()
    const autoHostNote = docsAgentOperations.docs_place_callout_note(
      datumAndHiddenScene as unknown as SceneNodes,
      { position: [0, 0, 0], text: 'Auto hosted on walled lvl1' },
      { activeLevelId: 'lHidden' },
    )
    expect(autoHostNote.changes.create![0]!.parentId).toBe('lvl1')

    // 2c. `floorplan.ts` renders furnishings, elevation markers, and callout notes whose host `lDatum` was excluded
    const datumCompiled = compileDocumentSet(datumAndHiddenScene, {
      sheets: { furnishingsUnderlay: true } as never,
    })
    const datumA1 = datumCompiled.sheets.find((s) => s.sheetId === 'A1.01')!
    expect(datumA1.primitives.some((p) => p.layer === 'A-FURN')).toBe(true)
    expect(datumA1.primitives.some((p) => p.kind === 'text' && p.text === 'EDAT')).toBe(true)
    expect(datumA1.primitives.some((p) => p.kind === 'text' && p.text === 'KN-DAT')).toBe(true)
    expect(datumA1.notes.some((n) => n.includes('DATUM HOSTED KEYNOTE'))).toBe(true)

    // 3. `surfaces:floor-finish` dedicated ceiling precedence (`includeCeilingDrywall: false`) & `shower-floor` vs primary floor
    const surfacesPrecedenceScene = makeBox({
      zMasterBath: {
        id: 'zMasterBath',
        type: 'zone',
        parentId: 'lvl1',
        name: 'Master Bath',
        polygon: [[-5, -4], [0, -4], [0, 4], [-5, 4]],
      },
      zShowerOnly: {
        id: 'zShowerOnly',
        type: 'zone',
        parentId: 'lvl1',
        name: 'Pool Shower',
        polygon: [[0, -4], [5, -4], [5, 4], [0, 4]],
      },
      // Dedicated ceiling with `includeCeilingDrywall: false` BEFORE main floor (`includeCeilingDrywall: true`)
      srfClgDedicated: {
        id: 'srfClgDedicated',
        type: 'surfaces:floor-finish',
        parentId: 'lvl1',
        roomName: 'Master Bath',
        jobDomain: 'ceiling',
        includeCeilingDrywall: false,
        ceilingSystem: 'teak-slat-acoustic',
      },
      srfPrimaryFloor: {
        id: 'srfPrimaryFloor',
        type: 'surfaces:floor-finish',
        parentId: 'lvl1',
        roomName: 'Master Bath',
        jobDomain: 'tiling',
        tileAreaKind: 'floor',
        tileMaterial: 'carrara-marble-hex',
        includeCeilingDrywall: true,
        ceilingSystem: 'gypsum-flat-5/8',
      },
      // Subsequent `shower-floor` and `backsplash` must NOT clobber primary floor or dedicated ceiling
      srfShowerPanAfter: {
        id: 'srfShowerPanAfter',
        type: 'surfaces:floor-finish',
        parentId: 'lvl1',
        roomName: 'Master Bath',
        jobDomain: 'tiling',
        tileAreaKind: 'shower-floor',
        tileMaterial: 'pebble-mosaic',
        includeCeilingDrywall: true,
        ceilingSystem: 'act-2x4',
      },
      // Room with ONLY `shower-floor` + `backsplash` (non-room-floor ceiling ignored, `shower-floor` accepted!)
      srfBacksplash: {
        id: 'srfBacksplash',
        type: 'surfaces:floor-finish',
        parentId: 'lvl1',
        roomName: 'Pool Shower',
        jobDomain: 'tiling',
        tileAreaKind: 'backsplash',
        tileMaterial: 'subway-gloss',
        includeCeilingDrywall: true,
        ceilingSystem: 'wrong-backsplash-ceiling',
      },
      srfShowerOnly: {
        id: 'srfShowerOnly',
        type: 'surfaces:floor-finish',
        parentId: 'lvl1',
        roomName: 'Pool Shower',
        jobDomain: 'tiling',
        tileAreaKind: 'shower-floor',
        tileMaterial: 'slate-penny-tile',
        includeCeilingDrywall: false,
      },
    })
    const srfCompiled = compileDocumentSet(surfacesPrecedenceScene)
    const masterBath = srfCompiled.schedules.rooms.find((r) => r.name === 'Master Bath')!
    const poolShower = srfCompiled.schedules.rooms.find((r) => r.name === 'Pool Shower')!
    expect(masterBath.floorFinish).toBe('carrara-marble-hex')
    expect(masterBath.ceilingFinish).toBe('teak-slat-acoustic')
    expect(poolShower.floorFinish).toBe('slate-penny-tile')
    expect(poolShower.ceilingFinish).not.toBe('wrong-backsplash-ceiling')

    // 4. `color: 'none'` text primitive parity across SVG, PDF, and DXF
    const baseSheet = datumCompiled.sheets[0]!
    const sheetWithHiddenText: SheetDocument = {
      ...baseSheet,
      primitives: [
        ...baseSheet.primitives,
        {
          kind: 'text',
          layer: 'A-ANNO-TEXT',
          x: 120,
          y: 120,
          text: 'GHOST_NONE_TEXT_SENTINEL',
          fontSizeMm: 4,
          color: 'none',
        },
        {
          kind: 'text',
          layer: 'A-ANNO-TEXT',
          x: 120,
          y: 130,
          text: 'VISIBLE_TEXT_SENTINEL',
          fontSizeMm: 4,
        },
      ],
    }
    const svgOut = renderSheetSvg(sheetWithHiddenText)
    const pdfOut = new TextDecoder('latin1').decode(exportDocumentSetPdf([sheetWithHiddenText]))
    const dxfOut = exportSheetDxf(sheetWithHiddenText)

    expect(svgOut).toContain('VISIBLE_TEXT_SENTINEL')
    expect(svgOut).not.toContain('GHOST_NONE_TEXT_SENTINEL')
    expect(pdfOut).toContain('VISIBLE_TEXT_SENTINEL')
    expect(pdfOut).not.toContain('GHOST_NONE_TEXT_SENTINEL')
    expect(dxfOut).toContain('VISIBLE_TEXT_SENTINEL')
    expect(dxfOut).not.toContain('GHOST_NONE_TEXT_SENTINEL')
  })
})
