import { describe, expect, test } from 'bun:test'
import { docsAgentOperations } from '../agent-operations'
import { docsAgentTools } from '../agent-tools'
import {
  DocsBlueprintUnderlayNode,
  DocsCalloutNoteNode,
  DocsElevationMarkerNode,
  DocsSectionCutNode,
  DocsSheetSetNode,
  buildBlueprintUnderlayFloorplan,
  buildBlueprintUnderlayGeometry,
  buildDocsCalloutNoteFloorplan,
  buildDocsCalloutNoteGeometry,
  buildDocsElevationMarkerFloorplan,
  buildDocsElevationMarkerGeometry,
  buildDocsSectionCutFloorplan,
  buildDocsSectionCutGeometry,
  buildDocsSheetSetFloorplan,
  buildDocsSheetSetGeometry,
  docsRenderPlugin,
} from '../render'

const BASE_SCENE = {
  lvl1: { id: 'lvl1', type: 'level', name: 'Main Floor', level: 0, baseElevation: 0, height: 2.8 },
  w1: { id: 'w1', type: 'wall', parentId: 'lvl1', start: [0, 0], end: [10, 0], thickness: 0.2, height: 2.8 },
  w2: { id: 'w2', type: 'wall', parentId: 'lvl1', start: [0, 7], end: [10, 7], thickness: 0.2, height: 2.8 },
  w3: { id: 'w3', type: 'wall', parentId: 'lvl1', start: [0, 0], end: [0, 7], thickness: 0.2, height: 2.8 },
  w4: { id: 'w4', type: 'wall', parentId: 'lvl1', start: [10, 0], end: [10, 7], thickness: 0.2, height: 2.8 },
  d1: { id: 'd1', type: 'door', parentId: 'w2', wallId: 'w2', position: [5, 1.05, 0], width: 0.9144, height: 2.1 },
  z1: { id: 'z1', type: 'zone', parentId: 'lvl1', name: 'Great Room', polygon: [[0, 0], [10, 0], [10, 7], [0, 7]] },
}

describe('Pascal Plugin Nodes, 3D/2D Renderers & 16 Agent Tools/Operations', () => {
  test('registers 5 docs:* nodes on docsRenderPlugin with valid schemas, 3D groups & 2D floorplans', () => {
    expect(docsRenderPlugin.id).toBe('krusch:docs')
    expect(docsRenderPlugin.apiVersion).toBe(1)
    expect(docsRenderPlugin.nodes?.length).toBe(5)

    const ss = DocsSheetSetNode.parse({ id: 'docset_1', type: 'docs:sheet-set', showMarker3D: true })
    expect(buildDocsSheetSetGeometry(ss, {} as never).children.length).toBe(1)
    expect(buildDocsSheetSetFloorplan(ss, {} as never).kind).toBe('group')

    const sc = DocsSectionCutNode.parse({ id: 'docsec_1', type: 'docs:section-cut', start: [-2, 3.5], end: [12, 3.5] })
    expect(buildDocsSectionCutGeometry(sc, {} as never).children.length).toBe(3)
    expect(buildDocsSectionCutFloorplan(sc, {} as never).kind).toBe('group')

    const em = DocsElevationMarkerNode.parse({ id: 'docelev_1', type: 'docs:elevation-marker', position: [5, 0, -2] })
    expect(buildDocsElevationMarkerGeometry(em, {} as never).children.length).toBe(2)
    expect(buildDocsElevationMarkerFloorplan(em, {} as never).kind).toBe('group')

    const cn = DocsCalloutNoteNode.parse({ id: 'docnote_1', type: 'docs:callout-note', position: [3, 0, 3], text: 'NOTE' })
    expect(buildDocsCalloutNoteGeometry(cn, {} as never).children.length).toBe(1)
    expect(buildDocsCalloutNoteFloorplan(cn, {} as never).kind).toBe('group')

    const ul = DocsBlueprintUnderlayNode.parse({ id: 'bpul_1', type: 'docs:blueprint-underlay' })
    expect(buildBlueprintUnderlayGeometry(ul, {} as never).children.length).toBeGreaterThanOrEqual(4)
    expect(buildBlueprintUnderlayFloorplan(ul).kind).toBe('group')
  })

  test('executes all 16 unified docs + blueprints agent tools & operations cleanly', () => {
    expect(docsAgentTools.tools.length).toBe(16)
    expect(Object.keys(docsAgentOperations).length).toBe(16)

    // 1. docs_init_sheet_set
    const init = docsAgentOperations.docs_init_sheet_set(
      BASE_SCENE as never,
      { projectName: 'Cedar Modern ADU', projectAddress: '100 Cedar Way', autoPlaceSectionCut: true },
      { activeLevelId: 'lvl1' } as never,
    )
    expect(init.changes.create?.length).toBe(2) // sheet-set + section-cut
    expect(init.result.sheetCount).toBe(6)

    // 2. docs_place_section_cut
    const sec = docsAgentOperations.docs_place_section_cut(
      BASE_SCENE as never,
      { start: [5, -1], end: [5, 8], label: 'B', sheetRef: 'A3.01' },
      { activeLevelId: 'lvl1' } as never,
    )
    expect(sec.changes.create?.length).toBe(1)
    expect(sec.result.label).toBe('B')

    // 3. docs_place_callout_note
    const note = docsAgentOperations.docs_place_callout_note(
      BASE_SCENE as never,
      { position: [2, 0, 2], text: 'INSULATE HEADER' },
      { activeLevelId: 'lvl1' } as never,
    )
    expect(note.result.code).toBe('KN-01')

    // 4. docs_compile_sheet_set
    const compiled = docsAgentOperations.docs_compile_sheet_set(BASE_SCENE as never, {}, {} as never)
    expect(compiled.result.sheetCount).toBe(6)

    // 5. docs_export_sheet (PDF, SVG, DXF, CSV)
    const pdfExp = docsAgentOperations.docs_export_sheet(BASE_SCENE as never, { format: 'pdf' }, {} as never)
    expect(pdfExp.result.format).toBe('pdf')
    expect((pdfExp.result as { pageCount: number }).pageCount).toBe(6)

    const svgExp = docsAgentOperations.docs_export_sheet(BASE_SCENE as never, { format: 'svg', sheetId: 'A1.01' }, {} as never)
    expect((svgExp.result as { content: string }).content).toContain('<svg')

    const dxfExp = docsAgentOperations.docs_export_sheet(BASE_SCENE as never, { format: 'dxf', sheetId: 'A1.01' }, {} as never)
    expect((dxfExp.result as { content: string }).content).toContain('AC1009')

    const csvExp = docsAgentOperations.docs_export_sheet(BASE_SCENE as never, { format: 'schedules-csv' }, {} as never)
    expect((csvExp.result as { content: string }).content).toContain('DOOR SCHEDULE')

    const ifcExp = docsAgentOperations.docs_export_sheet(BASE_SCENE as never, { format: 'ifc' }, {} as never)
    expect(ifcExp.result.format).toBe('ifc')
    const ifcContent = (ifcExp.result as { content: string }).content
    expect(ifcContent).toContain("FILE_SCHEMA(('IFC4'));")

    // 6. docs_import_ifc
    const ifcImp = docsAgentOperations.docs_import_ifc(
      {} as never,
      { ifcContent, mode: 'merge', initSheetSet: true },
      {} as never,
    )
    expect(ifcImp.result.schema).toBe('IFC4')
    expect(ifcImp.result.stats.walls).toBe(4)
    expect(ifcImp.result.stats.doors).toBe(1)
    expect(ifcImp.result.stats.zones).toBe(1)
    expect(ifcImp.changes.create?.length).toBeGreaterThanOrEqual(8)

    // 7. docs_audit_readiness
    const audit = docsAgentOperations.docs_audit_readiness(BASE_SCENE as never, {}, {} as never)
    expect(audit.result.audit.scorePct).toBeGreaterThan(0)

    // 8. docs_add_revision
    const rev = docsAgentOperations.docs_add_revision(
      BASE_SCENE as never,
      { description: 'Added owner kitchen changes' },
      { activeLevelId: 'lvl1' } as never,
    )
    expect(rev.result.revision.rev).toBe('1')
    expect(rev.result.totalRevisions).toBe(2)
  })
})
