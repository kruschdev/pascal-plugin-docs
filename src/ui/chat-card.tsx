'use client'

/**
 * PluginChatExtension result card for `docs_*` agent tool calls (`src/ui/chat-card.tsx`).
 */

import { type ChatToolCardProps, openEditorView } from '@pascal-app/editor'
import { DOCS_SHEETS_VIEW_ID } from '../render'
import BlueprintChatCard from './blueprint-chat-card'

export type DocsChatCardProps = Partial<ChatToolCardProps> & {
  /** Optional legacy direct result payload fallback for standalone unit tests. */
  result?: Record<string, unknown>
}

export default function DocsChatCard(props: DocsChatCardProps) {
  if (typeof props.toolName === 'string' && props.toolName.startsWith('blueprint_')) {
    return <BlueprintChatCard {...props} />
  }
  const { output, state, actions } = props
  const dataPayload =
    output?.data && typeof output.data === 'object' ? output.data : props.result
  const res: Record<string, unknown> = dataPayload ?? {}

  const isError = state === 'error' || Boolean(output?.error)
  const isRunning = state === 'running'
  const isCancelled = state === 'cancelled'

  const summary = isError
    ? output?.error ||
      output?.text ||
      (typeof res.summary === 'string' ? res.summary : 'Architectural document operation failed.')
    : isRunning
      ? output?.text || 'Compiling architectural documents...'
      : isCancelled
        ? output?.text || 'Architectural document operation cancelled.'
        : typeof res.summary === 'string' && res.summary.length > 0
          ? res.summary
          : typeof output?.text === 'string' && output.text.length > 0
            ? output.text
            : 'Architectural document operation complete.'

  const sheetCount = typeof res.sheetCount === 'number' ? res.sheetCount : null
  const createdNodeCount = typeof res.createdNodeCount === 'number' ? res.createdNodeCount : null
  const ifcSchema = typeof res.schema === 'string' ? res.schema : null
  const score =
    typeof res.readinessScorePct === 'number'
      ? res.readinessScorePct
      : typeof (res.audit as { scorePct?: number } | undefined)?.scorePct === 'number'
        ? (res.audit as { scorePct: number }).scorePct
        : null

  const borderColor = isError ? 'rgba(248,113,113,0.42)' : 'rgba(56,189,248,0.32)'
  const headerColor = isError ? '#f87171' : '#38bdf8'

  const handleOpenViewer = (): void => {
    if (actions?.openView) {
      actions.openView(DOCS_SHEETS_VIEW_ID, { beside: true })
    } else {
      openEditorView(DOCS_SHEETS_VIEW_ID)
    }
  }

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        padding: 10,
        borderRadius: 8,
        border: `1px solid ${borderColor}`,
        background: 'rgba(15,23,42,0.45)',
        fontSize: 12,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <span style={{ fontWeight: 700, color: headerColor }}>
          {isError ? 'Architectural Docs Error' : isRunning ? 'Architectural Docs (Running)' : 'Architectural Docs'}
        </span>
        {score !== null && !isError && (
          <span
            style={{
              fontSize: 11,
              padding: '2px 6px',
              borderRadius: 999,
              background: score >= 80 ? 'rgba(34,197,94,0.2)' : 'rgba(245,158,11,0.2)',
            }}
          >
            Readiness {score}%
          </span>
        )}
      </div>
      <div style={{ lineHeight: 1.4, opacity: 0.92 }}>{summary}</div>
      {sheetCount !== null && !isError && (
        <div style={{ fontSize: 11, opacity: 0.78 }}>Generated {sheetCount} NCS/AIA draft sheets.</div>
      )}
      {createdNodeCount !== null && !isError && (
        <div style={{ fontSize: 11, opacity: 0.78 }}>
          Imported {createdNodeCount} Pascal scene nodes{ifcSchema ? ` (${ifcSchema})` : ''}.
        </div>
      )}
      {!isRunning && (
        <button
          type="button"
          onClick={handleOpenViewer}
          style={{
            alignSelf: 'flex-start',
            marginTop: 2,
            padding: '5px 10px',
            borderRadius: 6,
            border: '1px solid rgba(56,189,248,0.45)',
            background: 'rgba(14,165,233,0.18)',
            color: 'inherit',
            cursor: 'pointer',
            fontSize: 11,
            fontWeight: 600,
          }}
        >
          View Sheet Set &amp; Export PDF / DXF / IFC4
        </button>
      )}
    </div>
  )
}
