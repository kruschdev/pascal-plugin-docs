'use client'

/**
 * InspectorExtension card for `docs:blueprint-underlay` (and legacy `blueprints:underlay`):
 * Live sheet ID, architectural scale calibration, history-batched opacity slider, lock toggle, and world dimensions.
 */

import {
  type AnyNode,
  type SceneHistoryPauseSession,
  beginSceneHistoryPauseSession,
} from '@pascal-app/core'
import { useScene } from '@pascal-app/editor'
import { useEffect, useRef, useState } from 'react'

type UnderlayLike = {
  id: AnyNode['id']
  type?: string
  sheetId?: string
  sheetTitle?: string
  sheetKind?: string
  widthM?: number
  depthM?: number
  opacity?: number
  locked?: boolean
  scaleLabel?: string
}

export default function BlueprintInspectorCard({ node }: { node?: AnyNode }) {
  const updateNodes = useScene((s) => s.updateNodes)
  const raw = node as unknown as UnderlayLike | undefined
  const [draftOpacity, setDraftOpacity] = useState<number | null>(null)
  const pauseSessionRef = useRef<SceneHistoryPauseSession | null>(null)
  const latestDraftRef = useRef<number | null>(null)
  const initialOpacityRef = useRef<number | null>(null)
  const rawId = raw?.id

  useEffect(() => {
    const nodeId = rawId
    setDraftOpacity(null)
    latestDraftRef.current = null
    initialOpacityRef.current = null
    return () => {
      const session = pauseSessionRef.current
      const pending = latestDraftRef.current
      const initial = initialOpacityRef.current
      pauseSessionRef.current = null
      latestDraftRef.current = null
      initialOpacityRef.current = null
      if (session) {
        if (nodeId && pending !== null && (initial === null || Math.abs(pending - initial) > 1e-6)) {
          if (initial !== null) {
            updateNodes([{ id: nodeId, data: { opacity: initial } as Partial<AnyNode> }])
          }
          session.commitStep(() => {
            updateNodes([{ id: nodeId, data: { opacity: pending } as Partial<AnyNode> }])
          })
        }
        session.end()
      }
    }
  }, [rawId, updateNodes])

  if (!raw || (raw.type !== 'docs:blueprint-underlay' && raw.type !== 'blueprints:underlay')) return null

  const numOpacity = Number(raw.opacity)
  const committedOpacity = Math.min(1, Math.max(0.05, Number.isFinite(numOpacity) ? numOpacity : 0.65))
  const displayOpacity = draftOpacity ?? committedOpacity
  const locked = Boolean(raw.locked)
  const rawWidthM = Number(raw.widthM)
  const rawDepthM = Number(raw.depthM)
  const safeWidthM = Number.isFinite(rawWidthM) && rawWidthM > 0 ? rawWidthM : 18
  const safeDepthM = Number.isFinite(rawDepthM) && rawDepthM > 0 ? rawDepthM : 12
  const widthFt = (safeWidthM / 0.3048).toFixed(1)
  const depthFt = (safeDepthM / 0.3048).toFixed(1)

  const startOpacityGesture = () => {
    if (!pauseSessionRef.current) {
      initialOpacityRef.current = committedOpacity
      pauseSessionRef.current = beginSceneHistoryPauseSession(useScene, {
        gesture: `blueprints-underlay-opacity:${raw.id}`,
      })
    }
  }

  const commitOpacityGesture = () => {
    const pending = latestDraftRef.current
    const initial = initialOpacityRef.current
    const session = pauseSessionRef.current
    pauseSessionRef.current = null
    latestDraftRef.current = null
    initialOpacityRef.current = null
    setDraftOpacity(null)
    if (session) {
      if (pending !== null && (initial === null || Math.abs(pending - initial) > 1e-6)) {
        // Restore pre-gesture baseline while paused so commitStep records one exact before->after undo delta
        if (initial !== null) {
          updateNodes([{ id: raw.id, data: { opacity: initial } as Partial<AnyNode> }])
        }
        session.commitStep(() => {
          updateNodes([{ id: raw.id, data: { opacity: pending } as Partial<AnyNode> }])
        })
      }
      session.end()
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 10, fontSize: 12 }}>
      <div style={{ fontWeight: 700, fontSize: 13 }}>
        {raw.sheetId ?? 'A1.0'} · {raw.sheetTitle ?? 'Blueprint Underlay'}
      </div>
      <div style={{ color: '#94A3B8', fontSize: 11 }}>
        Scale: <strong style={{ color: '#E2E8F0' }}>{raw.scaleLabel ?? '1/4" = 1\'-0"'}</strong> · Footprint:{' '}
        {widthFt}&apos; × {depthFt}&apos;
      </div>

      <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <span>Opacity ({Math.round(displayOpacity * 100)}%)</span>
        <input
          type="range"
          min={0.05}
          max={1}
          step={0.05}
          value={displayOpacity}
          onPointerDown={startOpacityGesture}
          onPointerUp={commitOpacityGesture}
          onPointerCancel={commitOpacityGesture}
          onBlur={commitOpacityGesture}
          onChange={(e) => {
            const nextVal = Math.min(1, Math.max(0.05, Number(e.target.value)))
            if (pauseSessionRef.current) {
              latestDraftRef.current = nextVal
              setDraftOpacity(nextVal)
              updateNodes([{ id: raw.id, data: { opacity: nextVal } as Partial<AnyNode> }])
            } else {
              // Keyboard step adjustment without pointer drag: commit directly as one step
              updateNodes([{ id: raw.id, data: { opacity: nextVal } as Partial<AnyNode> }])
            }
          }}
        />
      </label>

      <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
        <input
          type="checkbox"
          checked={locked}
          onChange={(e) =>
            updateNodes([{ id: raw.id, data: { locked: e.target.checked } as Partial<AnyNode> }])
          }
        />
        <span>Lock underlay position during wall tracing</span>
      </label>
    </div>
  )
}
