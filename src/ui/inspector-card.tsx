'use client'

/**
 * InspectorExtension card for `docs:*` nodes (`src/ui/inspector-card.tsx`).
 */

import type { AnyNode } from '@pascal-app/core'
import { openEditorView, useScene } from '@pascal-app/editor'
import { useEffect, useMemo } from 'react'
import { compileDocumentSet } from '../docs/composer'
import type { SceneNodeLike } from '../docs/types'
import { DOCS_SHEETS_VIEW_ID, isBlueprintUnderlayNodeType } from '../render'
import { computeSceneConfigSyncKey } from './docs-panel'
import { useDocsUi } from './store'
import BlueprintInspectorCard from './underlay-inspector-card'

export default function DocsInspectorCard(props: { nodeId?: string; node?: { id: string; type: string; name?: string } }) {
  const nodes = useScene((s) => s.nodes)
  const unitOverride = useDocsUi((s) => s.unitSystemOverride)
  const paperOverride = useDocsUi((s) => s.paperSizeOverride)
  const scaleOverride = useDocsUi((s) => s.scalePresetOverride)
  const syncSceneConfigKey = useDocsUi((s) => s.syncSceneConfigKey)
  const record = nodes as unknown as Readonly<Record<string, SceneNodeLike>>
  const sceneSyncKey = useMemo(() => computeSceneConfigSyncKey(record), [record])

  useEffect(() => {
    syncSceneConfigKey(sceneSyncKey)
  }, [sceneSyncKey, syncSceneConfigKey])
  const targetNode = props.node ?? (props.nodeId ? (record[props.nodeId] as { id: string; type: string; name?: string } | undefined) : undefined)
  const isUnderlay = isBlueprintUnderlayNodeType(targetNode?.type)

  const summary = useMemo(() => {
    if (isUnderlay) return null
    const compiled = compileDocumentSet(record, {
      ...(unitOverride ? { unitSystem: unitOverride } : {}),
      ...(paperOverride ? { paperSize: paperOverride } : {}),
      ...(scaleOverride ? { scalePreset: scaleOverride } : {}),
    })
    return {
      sheetCount: compiled.sheets.length,
      scorePct: compiled.audit.scorePct,
      errors: compiled.audit.errorCount,
      warnings: compiled.audit.warningCount,
      paper: compiled.model.config.paperSize,
      units: compiled.model.config.unitSystem,
    }
  }, [isUnderlay, record, unitOverride, paperOverride, scaleOverride])

  if (isUnderlay) {
    return <BlueprintInspectorCard node={targetNode as unknown as AnyNode} />
  }
  if (!summary) return null

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12, padding: 6 }}>
      <div style={{ fontWeight: 600 }}>
        {targetNode?.name ?? 'Architectural Draft Node'} ({targetNode?.type ?? 'docs:*'})
      </div>
      <div style={{ opacity: 0.85, lineHeight: 1.45 }}>
        Live Sheet Set: <strong>{summary.sheetCount} sheets</strong> ({summary.paper}, {summary.units})
        <br />
        Draft Readiness: <strong>{summary.scorePct}%</strong> ({summary.errors} errors / {summary.warnings} warnings)
      </div>
      <button
        type="button"
        onClick={() => openEditorView(DOCS_SHEETS_VIEW_ID)}
        style={{
          padding: '6px 10px',
          borderRadius: 6,
          border: '1px solid rgba(56,189,248,0.45)',
          background: 'rgba(14,165,233,0.16)',
          color: 'inherit',
          cursor: 'pointer',
          fontWeight: 600,
          fontSize: 11,
        }}
      >
        Open Architectural Sheet Viewer
      </button>
    </div>
  )
}
