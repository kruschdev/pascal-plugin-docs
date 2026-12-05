'use client'

/**
 * Full-pane EditorHostView (`krusch:docs:sheets`) — Interactive Architectural Sheet Set Viewer.
 *
 * Displays live, pan/zoomable vector SVG drafting sheets (`G0.01`, `A1.xx`, `A2.xx`, `A3.01`,
 * `A4.01`, `S1`, `M1`, `P1`, `E1`), Plot-White vs Blueprint themes, AIA CAD layer toggles,
 * inline Revision Log append, Readiness Audit panel, and one-click PDF/SVG/DXF/CSV exports.
 */

import { type AnyNode, runAsSingleSceneHistoryStep } from '@pascal-app/core'
import { useScene, useViewer } from '@pascal-app/editor'
import { useEffect, useMemo, useRef, useState } from 'react'
import { docsAgentOperations } from '../agent-operations'
import { compileDocumentSet } from '../docs/composer'
import { exportSheetDxf } from '../docs/export-dxf'
import { exportSceneToIfc4 } from '../docs/export-ifc'
import { exportDocumentSetPdf } from '../docs/export-pdf'
import { renderSheetSvg } from '../docs/export-svg'
import { formatSchedulesCsv } from '../docs/schedules'
import type { PaperSizeId, PlotTheme, ScalePresetId, SceneNodeLike, UnitSystem } from '../docs/types'
import { ALL_SCALES, PAPER_SIZES, sanitizeFilenameSlug } from '../docs/units'
import { activeLevelOf, computeSceneConfigSyncKey, triggerBlobDownload } from './docs-panel'
import { useDocsUi } from './store'

const downloadBlob = triggerBlobDownload

export default function DocsSheetsView() {
  const nodes = useScene((s) => s.nodes)
  const createNodes = useScene((s) => s.createNodes)
  const updateNodes = useScene((s) => s.updateNodes)
  const selectedLevelId = useViewer((s) => s.selection.levelId)

  const activeSheetId = useDocsUi((s) => s.activeSheetId)
  const setActiveSheetId = useDocsUi((s) => s.setActiveSheetId)
  const theme = useDocsUi((s) => s.theme)
  const setTheme = useDocsUi((s) => s.setTheme)
  const zoom = useDocsUi((s) => s.zoom)
  const setZoom = useDocsUi((s) => s.setZoom)
  const resetView = useDocsUi((s) => s.resetView)
  const unitOverride = useDocsUi((s) => s.unitSystemOverride)
  const setUnitOverride = useDocsUi((s) => s.setUnitSystemOverride)
  const paperOverride = useDocsUi((s) => s.paperSizeOverride)
  const setPaperOverride = useDocsUi((s) => s.setPaperSizeOverride)
  const scaleOverride = useDocsUi((s) => s.scalePresetOverride)
  const setScaleOverride = useDocsUi((s) => s.setScalePresetOverride)
  const syncSceneConfigKey = useDocsUi((s) => s.syncSceneConfigKey)
  const hiddenLayers = useDocsUi((s) => s.hiddenLayers)
  const toggleLayer = useDocsUi((s) => s.toggleLayer)
  const clearHiddenLayers = useDocsUi((s) => s.clearHiddenLayers)

  const [revNote, setRevNote] = useState('')
  const [showAudit, setShowAudit] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string>('')

  const record = nodes as unknown as Readonly<Record<string, SceneNodeLike>>
  const sceneSyncKey = useMemo(() => computeSceneConfigSyncKey(record), [record])

  useEffect(() => {
    syncSceneConfigKey(sceneSyncKey)
  }, [sceneSyncKey, syncSceneConfigKey])

  const compiled = useMemo(
    () =>
      compileDocumentSet(record, {
        ...(unitOverride ? { unitSystem: unitOverride } : {}),
        ...(paperOverride ? { paperSize: paperOverride } : {}),
        ...(scaleOverride ? { scalePreset: scaleOverride } : {}),
      }),
    [record, unitOverride, paperOverride, scaleOverride],
  )

  const activeSheet = useMemo(
    () => compiled.sheets.find((s) => s.sheetId === activeSheetId) ?? compiled.sheets[0] ?? null,
    [compiled.sheets, activeSheetId],
  )

  const hiddenSet = useMemo(() => new Set(hiddenLayers), [hiddenLayers])

  const svgMarkup = useMemo(
    () =>
      activeSheet
        ? renderSheetSvg(activeSheet, { theme, hiddenLayers: hiddenSet, responsive: true })
        : '',
    [activeSheet, theme, hiddenSet],
  )

  const handleAddRevision = (): void => {
    const desc = revNote.trim()
    if (!desc) return
    const lvlId = activeLevelOf(nodes, selectedLevelId)
    try {
      const op = docsAgentOperations.docs_add_revision(
        nodes as never,
        { description: desc },
        { activeLevelId: lvlId } as never,
      )
      runAsSingleSceneHistoryStep(useScene, () => {
        if (op.changes.create && op.changes.create.length > 0) {
          createNodes(
            op.changes.create.map((c) => {
              const rawNode = c.node as unknown as Record<string, unknown>
              return {
                node:
                  rawNode.type === 'docs:sheet-set'
                    ? ({
                        ...rawNode,
                        ...(unitOverride ? { unitSystem: unitOverride } : {}),
                        ...(paperOverride ? { paperSize: paperOverride } : {}),
                        ...(scaleOverride ? { scalePreset: scaleOverride } : {}),
                      } as unknown as AnyNode)
                    : c.node,
                ...(c.parentId ? { parentId: c.parentId as AnyNode['id'] } : {}),
              }
            }),
          )
        }
        if (op.changes.update && op.changes.update.length > 0) {
          updateNodes(
            op.changes.update.map((u) => ({
              id: u.id as AnyNode['id'],
              data: u.data,
            })),
          )
        }
      })
      setRevNote('')
      setErrorMsg('')
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <div
      style={{
        display: 'flex',
        width: '100%',
        height: '100%',
        background: '#0b1120',
        color: '#e2e8f0',
        fontFamily: 'Inter, system-ui, sans-serif',
        fontSize: 12,
        overflow: 'hidden',
      }}
    >
      {/* Left Sheet Index & Layers Rail */}
      <aside
        style={{
          width: 248,
          minWidth: 220,
          borderRight: '1px solid rgba(148,163,184,0.2)',
          display: 'flex',
          flexDirection: 'column',
          background: '#0f172a',
        }}
      >
        <div style={{ padding: '12px 12px 8px', borderBottom: '1px solid rgba(148,163,184,0.16)' }}>
          <div style={{ fontWeight: 700, fontSize: 13 }}>Architectural Draft Set</div>
          <div style={{ fontSize: 11, opacity: 0.72, marginTop: 2 }}>
            {compiled.model.config.projectName}
          </div>
          <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
            <select
              value={unitOverride ?? compiled.model.config.unitSystem}
              onChange={(e) => setUnitOverride(e.target.value as UnitSystem)}
              style={{
                flex: 1,
                padding: '4px 6px',
                borderRadius: 5,
                background: '#1e293b',
                color: '#f1f5f9',
                border: '1px solid rgba(148,163,184,0.28)',
                fontSize: 11,
              }}
            >
              <option value="imperial">Imperial</option>
              <option value="metric">Metric</option>
            </select>
            <select
              value={paperOverride ?? compiled.model.config.paperSize}
              onChange={(e) => setPaperOverride(e.target.value as PaperSizeId)}
              style={{
                flex: 1,
                padding: '4px 6px',
                borderRadius: 5,
                background: '#1e293b',
                color: '#f1f5f9',
                border: '1px solid rgba(148,163,184,0.28)',
                fontSize: 11,
              }}
            >
              {Object.values(PAPER_SIZES).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.id.replace('_', ' ')}
                </option>
              ))}
            </select>
          </div>
          <select
            value={scaleOverride ?? compiled.model.config.scalePreset}
            onChange={(e) => setScaleOverride(e.target.value as ScalePresetId)}
            style={{
              width: '100%',
              marginTop: 6,
              padding: '4px 6px',
              borderRadius: 5,
              background: '#1e293b',
              color: '#f1f5f9',
              border: '1px solid rgba(148,163,184,0.28)',
              fontSize: 11,
            }}
          >
            <option value="auto">Scale: Auto-Fit</option>
            {ALL_SCALES.map((sc) => (
              <option key={sc.id} value={sc.id}>
                Scale: {sc.label}
              </option>
            ))}
          </select>
        </div>

        {/* Sheet List */}
        <div style={{ flex: 1, overflowY: 'auto', padding: 8, display: 'flex', flexDirection: 'column', gap: 4 }}>
          {compiled.sheetIndex.map((s) => {
            const isSel = activeSheet?.sheetId === s.sheetId
            return (
              <button
                key={s.sheetId}
                type="button"
                onClick={() => setActiveSheetId(s.sheetId)}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 2,
                  padding: '7px 8px',
                  borderRadius: 6,
                  border: isSel ? '1px solid #38bdf8' : '1px solid rgba(148,163,184,0.14)',
                  background: isSel ? 'rgba(56,189,248,0.18)' : 'rgba(30,41,59,0.55)',
                  color: '#f1f5f9',
                  cursor: 'pointer',
                  textAlign: 'left',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontWeight: 700, fontFamily: 'monospace', color: '#38bdf8' }}>
                    {s.sheetId}
                  </span>
                  <span style={{ fontSize: 10, opacity: 0.7, fontFamily: 'monospace' }}>
                    {s.scaleLabel}
                  </span>
                </div>
                <div style={{ fontSize: 11, opacity: 0.9 }}>{s.title}</div>
              </button>
            )
          })}
        </div>

        {/* Active Sheet AIA Layers */}
        {activeSheet && (
          <div
            style={{
              borderTop: '1px solid rgba(148,163,184,0.18)',
              padding: 8,
              maxHeight: 155,
              overflowY: 'auto',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 5 }}>
              <span style={{ fontSize: 11, fontWeight: 700 }}>AIA CAD Layers</span>
              {hiddenLayers.length > 0 && (
                <button
                  type="button"
                  onClick={clearHiddenLayers}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: '#38bdf8',
                    cursor: 'pointer',
                    fontSize: 10,
                    padding: 0,
                  }}
                >
                  Show All
                </button>
              )}
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
              {activeSheet.layersUsed.map((lyr) => {
                const isOff = hiddenSet.has(lyr)
                return (
                  <button
                    key={lyr}
                    type="button"
                    onClick={() => toggleLayer(lyr)}
                    style={{
                      padding: '2px 5px',
                      borderRadius: 4,
                      fontSize: 10,
                      fontFamily: 'monospace',
                      cursor: 'pointer',
                      border: '1px solid rgba(148,163,184,0.28)',
                      background: isOff ? 'transparent' : 'rgba(56,189,248,0.18)',
                      color: isOff ? '#64748b' : '#e2e8f0',
                      textDecoration: isOff ? 'line-through' : 'none',
                    }}
                  >
                    {lyr}
                  </button>
                )
              })}
            </div>
          </div>
        )}

        {/* Quick Revision Append */}
        <div style={{ borderTop: '1px solid rgba(148,163,184,0.18)', padding: 8, display: 'flex', gap: 4 }}>
          <input
            value={revNote}
            onChange={(e) => setRevNote(e.target.value)}
            placeholder="Log revision note..."
            style={{
              flex: 1,
              padding: '4px 6px',
              borderRadius: 5,
              background: '#1e293b',
              color: '#f1f5f9',
              border: '1px solid rgba(148,163,184,0.25)',
              fontSize: 11,
            }}
          />
          <button
            type="button"
            onClick={handleAddRevision}
            style={{
              padding: '4px 8px',
              borderRadius: 5,
              border: '1px solid rgba(56,189,248,0.45)',
              background: 'rgba(14,165,233,0.2)',
              color: '#f1f5f9',
              cursor: 'pointer',
              fontSize: 11,
              fontWeight: 600,
            }}
          >
            +Rev
          </button>
        </div>
      </aside>

      {/* Main Vector Drafting Canvas */}
      <main style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        {/* Top Action Toolbar */}
        <header
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '8px 14px',
            borderBottom: '1px solid rgba(148,163,184,0.2)',
            background: '#0f172a',
            gap: 8,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ fontWeight: 700, fontFamily: 'monospace', color: '#38bdf8', fontSize: 14 }}>
              {activeSheet?.sheetId ?? '---'}
            </span>
            <span style={{ fontWeight: 600 }}>{activeSheet?.title ?? 'No Sheets'}</span>
            <span style={{ fontSize: 11, opacity: 0.7, fontFamily: 'monospace' }}>
              {activeSheet ? `${activeSheet.paperSize.replace('_', ' ')} | ${activeSheet.scaleLabel}` : ''}
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => setZoom(zoom - 0.2)}
              style={{ padding: '4px 8px', borderRadius: 5, background: '#1e293b', color: '#f1f5f9', border: '1px solid rgba(148,163,184,0.3)', cursor: 'pointer' }}
            >
              -
            </button>
            <button
              type="button"
              onClick={resetView}
              style={{ padding: '4px 8px', borderRadius: 5, background: '#1e293b', color: '#f1f5f9', border: '1px solid rgba(148,163,184,0.3)', cursor: 'pointer', fontFamily: 'monospace' }}
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => setZoom(zoom + 0.2)}
              style={{ padding: '4px 8px', borderRadius: 5, background: '#1e293b', color: '#f1f5f9', border: '1px solid rgba(148,163,184,0.3)', cursor: 'pointer' }}
            >
              +
            </button>

            <select
              value={theme}
              onChange={(e) => setTheme(e.target.value as PlotTheme)}
              style={{
                padding: '4px 7px',
                borderRadius: 5,
                background: '#1e293b',
                color: '#f1f5f9',
                border: '1px solid rgba(148,163,184,0.3)',
                fontSize: 11,
              }}
            >
              <option value="plot-white">Plot White</option>
              <option value="blueprint">Blueprint</option>
            </select>

            <button
              type="button"
              onClick={() => setShowAudit((v) => !v)}
              style={{
                padding: '4px 9px',
                borderRadius: 5,
                border: '1px solid rgba(251,191,36,0.45)',
                background: showAudit ? 'rgba(251,191,36,0.22)' : '#1e293b',
                color: '#fde68a',
                cursor: 'pointer',
                fontSize: 11,
                fontWeight: 600,
              }}
            >
              Audit {compiled.audit.scorePct}%
            </button>

            <button
              type="button"
              disabled={compiled.sheets.length === 0}
              onClick={() => {
                if (compiled.sheets.length === 0) return
                try {
                  const pdf = exportDocumentSetPdf(compiled.sheets, {
                    theme,
                    hiddenLayers: hiddenSet,
                    title: `${compiled.model.config.projectName} - Architectural Draft Set`,
                    author: compiled.model.config.designerName,
                  })
                  downloadBlob(
                    `${sanitizeFilenameSlug(compiled.model.config.projectNumber, 'project')}-arch-draft-set.pdf`,
                    new Uint8Array(pdf),
                    'application/pdf',
                  )
                  setErrorMsg('')
                } catch (err) {
                  setErrorMsg(err instanceof Error ? err.message : String(err))
                }
              }}
              style={{
                padding: '4px 10px',
                borderRadius: 5,
                border: '1px solid rgba(56,189,248,0.55)',
                background: 'rgba(14,165,233,0.28)',
                color: '#f8fafc',
                cursor: compiled.sheets.length === 0 ? 'not-allowed' : 'pointer',
                opacity: compiled.sheets.length === 0 ? 0.5 : 1,
                fontSize: 11,
                fontWeight: 700,
              }}
            >
              Export PDF Set
            </button>

            {activeSheet && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    try {
                      downloadBlob(
                        `${sanitizeFilenameSlug(activeSheet.sheetId, 'sheet')}.svg`,
                        renderSheetSvg(activeSheet, { theme, hiddenLayers: hiddenSet }),
                        'image/svg+xml',
                      )
                      setErrorMsg('')
                    } catch (err) {
                      setErrorMsg(err instanceof Error ? err.message : String(err))
                    }
                  }}
                  style={{ padding: '4px 8px', borderRadius: 5, background: '#1e293b', color: '#f1f5f9', border: '1px solid rgba(148,163,184,0.3)', cursor: 'pointer', fontSize: 11 }}
                >
                  SVG
                </button>
                <button
                  type="button"
                  onClick={() => {
                    try {
                      downloadBlob(
                        `${sanitizeFilenameSlug(activeSheet.sheetId, 'sheet')}.dxf`,
                        exportSheetDxf(activeSheet, { hiddenLayers: hiddenSet }),
                        'application/dxf',
                      )
                      setErrorMsg('')
                    } catch (err) {
                      setErrorMsg(err instanceof Error ? err.message : String(err))
                    }
                  }}
                  style={{ padding: '4px 8px', borderRadius: 5, background: '#1e293b', color: '#f1f5f9', border: '1px solid rgba(148,163,184,0.3)', cursor: 'pointer', fontSize: 11 }}
                >
                  DXF
                </button>
                <button
                  type="button"
                  onClick={() => {
                    try {
                      downloadBlob(
                        `${sanitizeFilenameSlug(compiled.model.config.projectNumber, 'project')}-schedules.csv`,
                        formatSchedulesCsv(compiled.schedules, compiled.model.config.unitSystem),
                        'text/csv;charset=utf-8',
                      )
                      setErrorMsg('')
                    } catch (err) {
                      setErrorMsg(err instanceof Error ? err.message : String(err))
                    }
                  }}
                  style={{ padding: '4px 8px', borderRadius: 5, background: '#1e293b', color: '#f1f5f9', border: '1px solid rgba(148,163,184,0.3)', cursor: 'pointer', fontSize: 11 }}
                >
                  CSV
                </button>
                <button
                  type="button"
                  onClick={() => {
                    try {
                      const ifcRes = exportSceneToIfc4(record as unknown as Record<string, Record<string, unknown>>, {
                        projectName: compiled.model.config.projectName || 'Pascal BIM Project',
                        siteAddress: compiled.model.config.projectAddress || '',
                        author: compiled.model.config.designerName || 'Pascal BIM',
                      })
                      const slug = sanitizeFilenameSlug(compiled.model.config.projectNumber || compiled.model.config.projectName, 'project')
                      downloadBlob(`${slug}.ifc`, ifcRes.ifc, 'application/x-step;charset=utf-8')
                      setErrorMsg('')
                    } catch (err) {
                      setErrorMsg(err instanceof Error ? err.message : String(err))
                    }
                  }}
                  style={{ padding: '4px 8px', borderRadius: 5, background: '#1e293b', color: '#38bdf8', border: '1px solid rgba(56,189,248,0.45)', cursor: 'pointer', fontSize: 11, fontWeight: 600 }}
                >
                  IFC4
                </button>
              </>
            )}
          </div>
        </header>

        {/* Optional Error Banner */}
        {errorMsg && (
          <div
            style={{
              padding: '6px 14px',
              background: 'rgba(127,29,29,0.45)',
              borderBottom: '1px solid rgba(248,113,113,0.4)',
              color: '#fecaca',
              fontSize: 11,
            }}
          >
            {errorMsg}
          </div>
        )}

        {/* Optional Readiness Audit Drawer */}
        {showAudit && (
          <div
            style={{
              padding: '8px 14px',
              background: '#1e293b',
              borderBottom: '1px solid rgba(148,163,184,0.2)',
              maxHeight: 145,
              overflowY: 'auto',
              display: 'flex',
              flexDirection: 'column',
              gap: 4,
            }}
          >
            <div style={{ fontWeight: 700, fontSize: 11 }}>
              Permit-Draft Readiness Checklist ({compiled.audit.errorCount} Errors, {compiled.audit.warningCount} Warnings, {compiled.audit.infoCount} Info)
            </div>
            {compiled.audit.findings.length === 0 ? (
              <div style={{ color: '#4ade80', fontSize: 11 }}>All architectural document checks passed cleanly.</div>
            ) : (
              compiled.audit.findings.map((f) => (
                <div key={f.id} style={{ fontSize: 11, display: 'flex', gap: 6 }}>
                  <span
                    style={{
                      fontWeight: 700,
                      color: f.severity === 'error' ? '#f87171' : f.severity === 'warning' ? '#fbbf24' : '#38bdf8',
                    }}
                  >
                    [{f.severity.toUpperCase()} {f.code}]
                  </span>
                  <span>
                    {f.message} — <em style={{ opacity: 0.78 }}>{f.recommendation}</em>
                  </span>
                </div>
              ))
            )}
          </div>
        )}

        {/* Zoomable Vector SVG Sheet Viewport (`margin: auto` avoids flexbox top-left scroll clipping, `BUG-19`) */}
        <div
          style={{
            flex: 1,
            overflow: 'auto',
            display: 'flex',
            padding: 20,
            background: '#090d16',
          }}
        >
          {activeSheet ? (
            <div
              style={{
                margin: 'auto',
                flexShrink: 0,
                width: `${Math.round(zoom * 94)}%`,
                maxWidth: `${Math.round(zoom * 1400)}px`,
                aspectRatio: `${activeSheet.widthMm} / ${activeSheet.heightMm}`,
                boxShadow: '0 18px 48px rgba(0,0,0,0.55)',
                borderRadius: 4,
                overflow: 'hidden',
              }}
              // SVG markup is deterministically generated & XML-escaped by `renderSheetSvg`
              dangerouslySetInnerHTML={{ __html: svgMarkup }}
            />
          ) : (
            <div style={{ margin: 'auto', opacity: 0.7 }}>No sheets compiled. Add walls/levels to the scene to draft drawings.</div>
          )}
        </div>
      </main>
    </div>
  )
}
