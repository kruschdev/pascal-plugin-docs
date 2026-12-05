/**
 * Main browser entry (`@kruschdev/pascal-plugin-docs`).
 *
 * Exports the unified bidirectional Pascal Plugin API v1 surface (Architectural Docs + Blueprints Ingest):
 * - `docsPlugin`: Core `Plugin` manifest (`apiVersion: 1`, 5 `docs:*` nodes incl. `docs:blueprint-underlay` + InspectorExtension)
 * - `docsHostPanel`: Unified left-rail `EditorHostPanel` (`Draft Sheets & Export` | `Blueprints Ingest`)
 * - `docsSheetSetView`: Full-pane `EditorHostView` (Interactive NCS/AIA Sheet Set Viewer + PDF/SVG/DXF/IFC4 Export)
 * - `docsBlueprintReviewView`: Full-pane `EditorHostView` (Blueprint Underlays, Compiled Stats & Room Finish Review)
 * - `docsChatExtension`: `PluginChatExtension` (`/` actions, file `accepts`, + lazy tool result cards for all 16 tools)
 */

import type { AnyNodeDefinition, InspectorExtension, NodeDefinition, Plugin } from '@pascal-app/core'
import type { EditorHostPanel, EditorHostView, PluginChatExtension } from '@pascal-app/editor'
import { docsBlueprintUnderlayRenderDefinition } from './nodes/blueprint-underlay'
import { type DocsCalloutNoteNode, docsCalloutNoteRenderDefinition } from './nodes/callout-note'
import { type DocsElevationMarkerNode, docsElevationMarkerRenderDefinition } from './nodes/elevation-marker'
import {
  docsCalloutNoteParametrics,
  docsElevationMarkerParametrics,
  docsSectionCutParametrics,
  docsSheetSetParametrics,
} from './nodes/parametrics'
import { type DocsSectionCutNode, docsSectionCutRenderDefinition } from './nodes/section-cut'
import { type DocsSheetSetNode, docsSheetSetRenderDefinition } from './nodes/sheet-set'
import {
  DOCS_BLUEPRINT_REVIEW_VIEW_ID,
  DOCS_PLUGIN_ID,
  DOCS_SHEETS_VIEW_ID,
  docsRenderPlugin,
} from './render'

export const docsInspectorExtensions: InspectorExtension[] = [
  {
    id: `${DOCS_PLUGIN_ID}:draft-inspector`,
    pluginId: DOCS_PLUGIN_ID,
    kinds: [
      'docs:sheet-set',
      'docs:section-cut',
      'docs:elevation-marker',
      'docs:callout-note',
      'docs:blueprint-underlay',
      'blueprints:underlay',
    ],
    icon: { kind: 'iconify', name: 'lucide:file-spreadsheet' },
    title: 'Architectural Docs & Blueprints',
    component: () => import('./ui/inspector-card'),
  },
]

const typedSheetSetDef: NodeDefinition<typeof DocsSheetSetNode> = {
  ...docsSheetSetRenderDefinition,
  snapProfile: 'item',
  parametrics: docsSheetSetParametrics,
}

const typedSectionCutDef: NodeDefinition<typeof DocsSectionCutNode> = {
  ...docsSectionCutRenderDefinition,
  snapProfile: 'structural',
  parametrics: docsSectionCutParametrics,
}

const typedElevationMarkerDef: NodeDefinition<typeof DocsElevationMarkerNode> = {
  ...docsElevationMarkerRenderDefinition,
  snapProfile: 'item',
  parametrics: docsElevationMarkerParametrics,
}

const typedCalloutNoteDef: NodeDefinition<typeof DocsCalloutNoteNode> = {
  ...docsCalloutNoteRenderDefinition,
  snapProfile: 'item',
  parametrics: docsCalloutNoteParametrics,
}

export const docsSheetSetDefinition: AnyNodeDefinition = typedSheetSetDef as unknown as AnyNodeDefinition
export const docsSectionCutDefinition: AnyNodeDefinition = typedSectionCutDef as unknown as AnyNodeDefinition
export const docsElevationMarkerDefinition: AnyNodeDefinition = typedElevationMarkerDef as unknown as AnyNodeDefinition
export const docsCalloutNoteDefinition: AnyNodeDefinition = typedCalloutNoteDef as unknown as AnyNodeDefinition
export const docsBlueprintUnderlayDefinition: AnyNodeDefinition = {
  ...docsBlueprintUnderlayRenderDefinition,
} as unknown as AnyNodeDefinition

export const docsPlugin: Plugin = {
  ...docsRenderPlugin,
  nodes: [
    docsSheetSetDefinition,
    docsSectionCutDefinition,
    docsElevationMarkerDefinition,
    docsCalloutNoteDefinition,
    docsBlueprintUnderlayDefinition,
  ],
  inspectorExtensions: docsInspectorExtensions,
}

export const docsHostPanel: EditorHostPanel = {
  id: `${DOCS_PLUGIN_ID}:panel`,
  pluginId: DOCS_PLUGIN_ID,
  label: 'Arch Docs & Blueprints',
  summary:
    'Bidirectional 2D <-> 3D Architectural Docs & Blueprints: compile live NCS/AIA Permit-Draft Sets (G0/A0-A5/S/M/P/E) with Vector PDF, SVG, Layered DXF & IFC4 export, and ingest AutoCAD DXF plans, calibrated 2D underlays, A5.1 schedules & BlueprintSpec JSON directly into 3D.',
  description:
    'Compile any Pascal building and coordinated trade nodes into live to-scale architectural permit-draft sets and Revit-ready IFC4 BIM files — or ingest AutoCAD DXF floorplans, calibrated 2D blueprint underlays, A5.1 schedules, and multimodal BlueprintSpec JSON directly into live 3D Pascal geometry.',
  category: 'Architecture & Drafting',
  creator: {
    name: 'Kevin Ruschman (@kruschdev)',
    url: 'https://github.com/kruschdev',
  },
  pluginUrl: 'https://github.com/kruschdev/pascal-plugin-docs',
  icon: { kind: 'iconify', name: 'lucide:file-spreadsheet' },
  component: () => import('./ui/docs-panel'),
  defaultInstalled: false,
}

export const docsSheetSetView: EditorHostView = {
  id: DOCS_SHEETS_VIEW_ID,
  pluginId: DOCS_PLUGIN_ID,
  label: 'Architectural Sheets',
  description:
    'Interactive pan/zoom vector blueprint viewer for G0/A1/A2/A3/A4 and S1/M1/P1/E1 draft sets with multi-page Vector PDF, standalone SVG, Layered AutoCAD DXF, IFC4 3D BIM, and Schedules CSV export.',
  icon: { kind: 'iconify', name: 'lucide:file-spreadsheet' },
  component: () => import('./ui/sheets-view'),
  workspaces: ['edit'],
  defaultPinned: false,
}

export const docsBlueprintReviewView: EditorHostView = {
  id: DOCS_BLUEPRINT_REVIEW_VIEW_ID,
  pluginId: DOCS_PLUGIN_ID,
  label: 'Blueprint Review',
  description:
    'Review placed blueprint underlays, compiled wall/opening counts, and interior design deck room finish schedules.',
  icon: { kind: 'iconify', name: 'lucide:layers' },
  component: () => import('./ui/blueprint-review-view'),
  workspaces: ['edit'],
  defaultPinned: false,
}

export const docsChatExtension: PluginChatExtension = {
  pluginId: DOCS_PLUGIN_ID,
  accepts: [
    '.dxf',
    'application/dxf',
    'image/vnd.dxf',
    '.ifc',
    '.pdf',
    'application/pdf',
    '.png',
    'image/png',
    '.jpg',
    '.jpeg',
    'image/jpeg',
    '.webp',
    'image/webp',
    '.csv',
    'text/csv',
    '.json',
    'application/json',
  ],
  cards: {
    docs_init_sheet_set: () => import('./ui/chat-card'),
    docs_place_section_cut: () => import('./ui/chat-card'),
    docs_place_callout_note: () => import('./ui/chat-card'),
    docs_compile_sheet_set: () => import('./ui/chat-card'),
    docs_export_sheet: () => import('./ui/chat-card'),
    docs_import_ifc: () => import('./ui/chat-card'),
    docs_audit_readiness: () => import('./ui/chat-card'),
    docs_add_revision: () => import('./ui/chat-card'),
    blueprint_place_underlay: () => import('./ui/chat-card'),
    blueprint_calibrate_scale: () => import('./ui/chat-card'),
    blueprint_parse_dxf: () => import('./ui/chat-card'),
    blueprint_parse_schedules: () => import('./ui/chat-card'),
    blueprint_audit_spec: () => import('./ui/chat-card'),
    blueprint_compile_scene: () => import('./ui/chat-card'),
    blueprint_get_extraction_prompt: () => import('./ui/chat-card'),
    blueprint_check_locks: () => import('./ui/chat-card'),
  },
  actions: [
    {
      id: 'docs-draft-set',
      label: 'Generate Architectural Draft Set',
      hint: 'Initialize title block, place Section A, and compile G0/A1/A2/A3/A4 (+ S/M/P/E) sheets',
      prompt:
        'Run docs_init_sheet_set and docs_compile_sheet_set on this building, then summarize all generated sheets and readiness findings.',
    },
    {
      id: 'docs-audit-readiness',
      label: 'Audit Permit-Draft Readiness',
      hint: 'Check title block, room labels, IRC R310.1 bedroom egress windows, exterior exits & section cuts',
      prompt: 'Run docs_audit_readiness on this building and list any errors or warnings to resolve.',
    },
    {
      id: 'docs-export-pdf',
      label: 'Export Vector PDF / DXF / IFC4',
      hint: 'Generate to-scale ARCH D / 11x17 Vector PDF set, Layered AutoCAD DXF, or Revit-ready IFC4 BIM',
      prompt: 'Run docs_export_sheet with format "pdf" (or "ifc" for Revit 3D BIM) and report the exported size and summary.',
    },
    {
      id: 'blueprint-dxf',
      label: 'Import AutoCAD DXF Blueprint',
      hint: 'Parse an ASCII AutoCAD .dxf floorplan into a validated 3D Pascal scene',
      prompt:
        'Use blueprint_parse_dxf followed by blueprint_audit_spec and blueprint_compile_scene to turn this DXF floorplan into 3D geometry.',
    },
    {
      id: 'blueprint-underlay',
      label: 'Place Blueprint Tracing Underlay',
      hint: 'Place a calibrated 1/4"=1\'-0" 2D floorplan underlay on the active level',
      prompt: 'Call blueprint_place_underlay on the active level with scaleLabel 1/4"=1\'-0".',
    },
    {
      id: 'blueprint-prompt',
      label: 'PDF & Design Deck Extraction Prompt',
      hint: 'Get the strict BlueprintSpec JSON extraction prompt for permit PDFs and design decks',
      prompt: 'Call blueprint_get_extraction_prompt with includeDesignDeck=true and includeLightingPlan=true.',
    },
  ],
}

export default docsPlugin
export * from './render'
export * from './docs'
export { METERS_TO_FEET } from './docs'
export * from './ingest'
