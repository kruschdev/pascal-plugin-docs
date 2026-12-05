/**
 * Read-only viewer entry (`@kruschdev/pascal-plugin-docs/render`).
 * Strictly editor-free: zero `@pascal-app/editor` or `next` imports (verified by `bun run check:render`).
 */

import type { AnyNodeDefinition, Plugin } from '@pascal-app/core'
import { docsBlueprintUnderlayRenderDefinition } from './nodes/blueprint-underlay'
import { docsCalloutNoteRenderDefinition } from './nodes/callout-note'
import { docsElevationMarkerRenderDefinition } from './nodes/elevation-marker'
import { docsSectionCutRenderDefinition } from './nodes/section-cut'
import { docsSheetSetRenderDefinition } from './nodes/sheet-set'

export const DOCS_PLUGIN_ID = 'krusch:docs' as const
export const DOCS_SHEETS_VIEW_ID = 'krusch:docs:sheets' as const
export const DOCS_BLUEPRINT_REVIEW_VIEW_ID = 'krusch:docs:blueprint-review' as const
/** Backward-compatible alias for `DOCS_BLUEPRINT_REVIEW_VIEW_ID`. */
export const BLUEPRINTS_REVIEW_VIEW_ID = DOCS_BLUEPRINT_REVIEW_VIEW_ID

export const docsRenderPlugin: Plugin = {
  id: DOCS_PLUGIN_ID,
  apiVersion: 1,
  nodes: [
    docsSheetSetRenderDefinition as unknown as AnyNodeDefinition,
    docsSectionCutRenderDefinition as unknown as AnyNodeDefinition,
    docsElevationMarkerRenderDefinition as unknown as AnyNodeDefinition,
    docsCalloutNoteRenderDefinition as unknown as AnyNodeDefinition,
    docsBlueprintUnderlayRenderDefinition as unknown as AnyNodeDefinition,
  ],
}

export default docsRenderPlugin
export {
  DocsSheetSetNode,
  UnitSystemEnum,
  PaperSizeEnum,
  ScalePresetEnum,
  RevisionEntrySchema,
  SheetVisibilitySchema,
  DEFAULT_SHEET_VISIBILITY_OBJ,
  docsSheetSetRenderDefinition,
  buildDocsSheetSetGeometry,
  buildDocsSheetSetFloorplan,
  getDocsSheetSetPorts,
} from './nodes/sheet-set'
export {
  DocsSectionCutNode,
  docsSectionCutRenderDefinition,
  buildDocsSectionCutGeometry,
  buildDocsSectionCutFloorplan,
  getDocsSectionCutPorts,
} from './nodes/section-cut'
export {
  DocsElevationMarkerNode,
  docsElevationMarkerRenderDefinition,
  buildDocsElevationMarkerGeometry,
  buildDocsElevationMarkerFloorplan,
  getDocsElevationMarkerPorts,
} from './nodes/elevation-marker'
export {
  DocsCalloutNoteNode,
  DisciplineEnum,
  docsCalloutNoteRenderDefinition,
  buildDocsCalloutNoteGeometry,
  buildDocsCalloutNoteFloorplan,
  getDocsCalloutNotePorts,
} from './nodes/callout-note'
export {
  DocsBlueprintUnderlayNode,
  BlueprintsUnderlayNode,
  docsBlueprintUnderlayRenderDefinition,
  blueprintsUnderlayRenderDefinition,
  buildBlueprintUnderlayGeometry,
  buildBlueprintUnderlayFloorplan,
  isSafeTextureUrl,
  isBlueprintUnderlayNodeType,
} from './nodes/blueprint-underlay'
