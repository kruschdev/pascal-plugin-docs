'use client'

/**
 * Full-pane EditorHostView (`krusch:blueprints:review`):
 * Shows all active `blueprints:underlay` sheets, compiled building/level/wall/opening counts,
 * and room-level Design Deck finish metadata extracted onto scene zones.
 */

import { useScene } from '@pascal-app/editor'
import { useMemo } from 'react'

type UnderlayReviewItem = {
  id: string
  sheetId?: string
  sheetTitle?: string
  sheetKind?: string
  scaleLabel?: string
  widthM?: number
  depthM?: number
  opacity?: number
  locked?: boolean
}

type ZoneReviewItem = {
  id: string
  name?: string
  wallFinish?: string
  floorFinish?: string
  ceilingFinish?: string
  metadata?: {
    finishSpec?: {
      wallPaint?: string
      wallFinish?: string
      floorMaterial?: string
      floorFinish?: string
      ceilingFinish?: string
      countertopOrAccent?: string
      plumbingFinish?: string
      deckRef?: string
      deckPages?: string
    }
  }
}

export default function BlueprintReviewView() {
  const nodes = useScene((s) => s.nodes)

  const summary = useMemo(() => {
    const all = Object.values(nodes).filter(Boolean)
    return {
      underlays: all.filter(
        (n) => String(n.type) === 'docs:blueprint-underlay' || String(n.type) === 'blueprints:underlay',
      ) as unknown as UnderlayReviewItem[],
      buildings: all.filter((n) => n.type === 'building').length,
      levels: all.filter((n) => n.type === 'level').length,
      walls: all.filter((n) => n.type === 'wall').length,
      doors: all.filter((n) => n.type === 'door').length,
      windows: all.filter((n) => n.type === 'window').length,
      zones: all.filter((n) => n.type === 'zone') as unknown as ZoneReviewItem[],
    }
  }, [nodes])

  return (
    <div style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 18, fontSize: 13 }}>
      <div>
        <h2 style={{ margin: 0, fontSize: 18 }}>Blueprint Ingestion &amp; Schedule Review</h2>
        <p style={{ margin: '4px 0 0', color: '#94A3B8', fontSize: 12 }}>
          Live scene geometry parity check across placed blueprint underlays, walls, openings, and design-deck room zones.
        </p>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0, 1fr))', gap: 10 }}>
        {[
          ['Underlays', summary.underlays.length],
          ['Buildings', summary.buildings],
          ['Levels', summary.levels],
          ['Walls', summary.walls],
          ['Doors', summary.doors],
          ['Windows', summary.windows],
        ].map(([lbl, val]) => (
          <div key={String(lbl)} style={{ padding: 12, borderRadius: 10, border: '1px solid rgba(148,163,184,0.22)' }}>
            <div style={{ fontSize: 20, fontWeight: 800 }}>{String(val)}</div>
            <div style={{ fontSize: 11, color: '#94A3B8' }}>{String(lbl)}</div>
          </div>
        ))}
      </div>

      <div>
        <h3 style={{ fontSize: 14, marginBottom: 8 }}>Placed Blueprint Tracing Underlays ({summary.underlays.length})</h3>
        {summary.underlays.length === 0 ? (
          <div style={{ padding: 12, borderRadius: 8, border: '1px dashed rgba(148,163,184,0.3)', color: '#94A3B8', fontSize: 12 }}>
            No blueprint tracing underlays placed yet. Use the Blueprints Ingest panel or <code>blueprint_place_underlay</code> to register a floorplan sheet.
          </div>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
            <thead>
              <tr style={{ textAlign: 'left', borderBottom: '1px solid rgba(148,163,184,0.25)' }}>
                <th style={{ padding: 6 }}>Sheet</th>
                <th style={{ padding: 6 }}>Kind</th>
                <th style={{ padding: 6 }}>Scale</th>
                <th style={{ padding: 6 }}>World Size</th>
                <th style={{ padding: 6 }}>Opacity / Lock</th>
              </tr>
            </thead>
            <tbody>
              {summary.underlays.map((u) => (
                <tr key={u.id} style={{ borderBottom: '1px solid rgba(148,163,184,0.12)' }}>
                  <td style={{ padding: 6, fontWeight: 600 }}>
                    {u.sheetId ?? 'A1.0'} · {u.sheetTitle ?? u.id}
                  </td>
                  <td style={{ padding: 6 }}>{u.sheetKind ?? 'floor-plan'}</td>
                  <td style={{ padding: 6 }}>{u.scaleLabel ?? '1/4" = 1\'-0"'}</td>
                  <td style={{ padding: 6 }}>
                    {(Number.isFinite(Number(u.widthM)) && Number(u.widthM) > 0 ? Number(u.widthM) : 18).toFixed(1)}m ×{' '}
                    {(Number.isFinite(Number(u.depthM)) && Number(u.depthM) > 0 ? Number(u.depthM) : 12).toFixed(1)}m
                  </td>
                  <td style={{ padding: 6 }}>
                    {Math.round(
                      Math.min(1, Math.max(0.05, Number.isFinite(Number(u.opacity)) ? Number(u.opacity) : 0.65)) * 100,
                    )}
                    %{u.locked ? ' · Locked' : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div>
        <h3 style={{ fontSize: 14, marginBottom: 8 }}>Digitized Room Zones ({summary.zones.length})</h3>
        {summary.zones.length === 0 ? (
          <div style={{ padding: 12, borderRadius: 8, border: '1px dashed rgba(148,163,184,0.3)', color: '#94A3B8', fontSize: 12 }}>
            No digitized room zones in scene yet. Import a DXF floorplan or compile a BlueprintSpec JSON to populate room finish schedules.
          </div>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
            <thead>
              <tr style={{ textAlign: 'left', borderBottom: '1px solid rgba(148,163,184,0.25)' }}>
                <th style={{ padding: 6 }}>Room</th>
                <th style={{ padding: 6 }}>Wall Finish</th>
                <th style={{ padding: 6 }}>Floor Finish</th>
                <th style={{ padding: 6 }}>Ceiling / Countertop / Accent</th>
                <th style={{ padding: 6 }}>Deck Ref</th>
              </tr>
            </thead>
            <tbody>
              {summary.zones.map((z) => {
                const fs = z.metadata?.finishSpec ?? {}
                const wallStr = fs.wallPaint || fs.wallFinish || z.wallFinish || '—'
                const floorStr = fs.floorMaterial || fs.floorFinish || z.floorFinish || '—'
                const accentOrCeilingStr =
                  fs.countertopOrAccent || fs.ceilingFinish || z.ceilingFinish || fs.plumbingFinish || '—'
                const deckStr = fs.deckRef || fs.deckPages || '—'
                return (
                  <tr key={z.id} style={{ borderBottom: '1px solid rgba(148,163,184,0.12)' }}>
                    <td style={{ padding: 6, fontWeight: 600 }}>{z.name || z.id}</td>
                    <td style={{ padding: 6 }}>{wallStr}</td>
                    <td style={{ padding: 6 }}>{floorStr}</td>
                    <td style={{ padding: 6 }}>{accentOrCeilingStr}</td>
                    <td style={{ padding: 6 }}>{deckStr}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
