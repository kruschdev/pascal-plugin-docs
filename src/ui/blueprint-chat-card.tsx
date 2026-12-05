'use client'

/**
 * Compact chat result card for `krusch:blueprints` agent tools.
 * Implements `ChatToolCardProps` from `@pascal-app/editor` while preserving optional
 * legacy `result?: Record<string, unknown>` fallback for headless unit tests.
 */

import type { ChatToolCardProps } from '@pascal-app/editor'
import { DOCS_BLUEPRINT_REVIEW_VIEW_ID } from '../render'

export type BlueprintChatCardProps = Partial<ChatToolCardProps> & {
  result?: Record<string, unknown>
}

export default function BlueprintChatCard({
  toolName,
  output,
  state,
  actions,
  result,
}: BlueprintChatCardProps) {
  const rawPayload = output?.data ?? result
  const payload =
    rawPayload && typeof rawPayload === 'object' && !Array.isArray(rawPayload)
      ? (rawPayload as Record<string, unknown>)
      : undefined
  const errorMessage = output?.error ?? (state === 'error' ? 'Blueprint operation failed.' : undefined)
  const isRunning = state === 'running'
  const isCancelled = state === 'cancelled'

  if (!payload && !output?.text && !errorMessage && !isRunning && !isCancelled) {
    return null
  }

  const candidateStats = payload?.stats ?? payload?.summary
  const rawStats =
    candidateStats && typeof candidateStats === 'object' && !Array.isArray(candidateStats)
      ? (candidateStats as Record<string, unknown>)
      : undefined
  const fallbackMetrics: Record<string, unknown> = {}
  if (!rawStats && payload) {
    for (const k of ['underlayId', 'levelId', 'scaleLabel', 'doorCount', 'windowCount', 'roomFinishCount', 'createdNodeCount']) {
      if (typeof payload[k] === 'number' || typeof payload[k] === 'string') {
        fallbackMetrics[k] = payload[k]
      }
    }
    const rawImpact = payload.impact
    if (rawImpact && typeof rawImpact === 'object' && !Array.isArray(rawImpact)) {
      const impactObj = rawImpact as Record<string, unknown>
      if (Array.isArray(impactObj.changed)) {
        fallbackMetrics.changed = impactObj.changed.length
      } else if (typeof impactObj.changed === 'number') {
        fallbackMetrics.changed = impactObj.changed
      }
      if (typeof impactObj.unchangedCount === 'number') {
        fallbackMetrics.unchanged = impactObj.unchangedCount
      } else if (typeof impactObj.unchanged === 'number') {
        fallbackMetrics.unchanged = impactObj.unchanged
      }
    }
  }
  const displayStats = rawStats ?? (Object.keys(fallbackMetrics).length > 0 ? fallbackMetrics : undefined)

  const rawAudit = payload?.audit
  const audit = (
    rawAudit && typeof rawAudit === 'object' && !Array.isArray(rawAudit)
      ? rawAudit
      : typeof payload?.ok === 'boolean' && typeof payload?.errorCount === 'number'
        ? payload
        : undefined
  ) as { ok?: boolean; errorCount?: number; warningCount?: number } | undefined

  const lockCandidate =
    payload?.lock && typeof payload.lock === 'object' && !Array.isArray(payload.lock)
      ? payload.lock
      : typeof payload?.checked === 'boolean' && Array.isArray(payload?.locked)
        ? payload
        : undefined
  const lockReport = lockCandidate as
    | { ok?: boolean; checked?: boolean; locked?: unknown; violations?: unknown; refused?: unknown }
    | undefined

  const selectableIds: string[] = []
  if (typeof payload?.underlayId === 'string') selectableIds.push(payload.underlayId)
  else if (typeof payload?.updatedNodeId === 'string') selectableIds.push(payload.updatedNodeId)
  else if (typeof payload?.siteId === 'string') selectableIds.push(payload.siteId)

  const showReviewButton =
    Boolean(actions?.openView) &&
    (toolName === 'blueprint_compile_scene' ||
      toolName === 'blueprint_place_underlay' ||
      toolName === 'blueprint_audit_spec' ||
      toolName === 'blueprint_parse_schedules' ||
      Boolean(payload))

  return (
    <div
      style={{
        border: errorMessage ? '1px solid rgba(248, 113, 113, 0.45)' : '1px solid rgba(56, 189, 248, 0.35)',
        borderRadius: 10,
        padding: '10px 12px',
        background: 'rgba(15, 23, 42, 0.75)',
        fontSize: 12,
        color: '#E2E8F0',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
        <div style={{ fontWeight: 700, color: errorMessage ? '#F87171' : '#38BDF8' }}>
          Blueprint Ingest · {toolName ?? 'operation'}
        </div>
        {isRunning && <span style={{ fontSize: 11, color: '#94A3B8' }}>Running…</span>}
        {isCancelled && <span style={{ fontSize: 11, color: '#FBBF24' }}>Cancelled</span>}
      </div>

      {errorMessage && (
        <div style={{ color: '#FCA5A5', fontSize: 11, marginBottom: 4 }}>
          {output?.code ? `[${output.code}] ` : ''}
          {errorMessage}
        </div>
      )}

      {typeof payload?.projectName === 'string' && (
        <div style={{ fontWeight: 600, marginBottom: 4 }}>{payload.projectName}</div>
      )}

      {output?.text && <div style={{ fontSize: 11, color: '#CBD5E1', marginBottom: 4 }}>{output.text}</div>}

      {displayStats && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, fontSize: 11, color: '#CBD5E1' }}>
          {Object.entries(displayStats)
            .filter(([, v]) => typeof v === 'number' || typeof v === 'string')
            .slice(0, 6)
            .map(([k, v]) => (
              <span key={k}>
                <strong>{k}:</strong> {String(v)}
              </span>
            ))}
        </div>
      )}

      {audit && (
        <div style={{ marginTop: 6, fontSize: 11, color: audit.ok ? '#34D399' : '#F87171' }}>
          QA Audit: {audit.ok ? 'PASS' : 'FAIL'} ({audit.errorCount ?? 0} err, {audit.warningCount ?? 0} warn)
        </div>
      )}

      {lockReport && (
        <div style={{ marginTop: 6, fontSize: 11, color: lockReport.ok ? '#34D399' : '#F87171' }}>
          Lock Check: {lockReport.ok ? 'PASS' : 'FAIL'} (
          {Array.isArray(lockReport.locked) ? lockReport.locked.length : 0} locked,{' '}
          {Array.isArray(lockReport.violations) ? lockReport.violations.length : 0} violations,{' '}
          {Array.isArray(lockReport.refused) ? lockReport.refused.length : 0} refused)
        </div>
      )}

      {(showReviewButton || (Boolean(actions?.select) && selectableIds.length > 0)) && (
        <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
          {Boolean(actions?.select) && selectableIds.length > 0 && (
            <button
              type="button"
              onClick={() => actions?.select(selectableIds)}
              style={{
                fontSize: 11,
                padding: '3px 8px',
                borderRadius: 6,
                border: '1px solid rgba(56, 189, 248, 0.4)',
                background: 'rgba(56, 189, 248, 0.14)',
                color: '#E0F2FE',
                cursor: 'pointer',
              }}
            >
              Select in Scene
            </button>
          )}
          {showReviewButton && (
            <button
              type="button"
              onClick={() => actions?.openView(DOCS_BLUEPRINT_REVIEW_VIEW_ID)}
              style={{
                fontSize: 11,
                padding: '3px 8px',
                borderRadius: 6,
                border: '1px solid rgba(148, 163, 184, 0.35)',
                background: 'rgba(30, 41, 59, 0.7)',
                color: '#E2E8F0',
                cursor: 'pointer',
              }}
            >
              Open Review
            </button>
          )}
        </div>
      )}
    </div>
  )
}
