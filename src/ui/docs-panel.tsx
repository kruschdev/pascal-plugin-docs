'use client'

/**
 * Left-rail EditorHostPanel for `krusch:docs` (`src/ui/docs-panel.tsx`).
 * Uses scoped inline styles and Pascal CSS variables so zero global CSS leaks.
 */

import { type AnyNode, runAsSingleSceneHistoryStep } from '@pascal-app/core'
import { openEditorView, useScene, useViewer } from '@pascal-app/editor'
import { useEffect, useMemo, useRef, useState } from 'react'
import { docsAgentOperations } from '../agent-operations'
import { compileDocumentSet } from '../docs/composer'
import { exportSheetDxf } from '../docs/export-dxf'
import { exportSceneToIfc4 } from '../docs/export-ifc'
import { exportDocumentSetPdf } from '../docs/export-pdf'
import { renderSheetSvg } from '../docs/export-svg'
import { selectFallbackVisibleLevelId } from '../docs/extract'
import { formatSchedulesCsv } from '../docs/schedules'
import type { PaperSizeId, ScalePresetId, SceneNodeLike, UnitSystem } from '../docs/types'
import { ALL_SCALES, PAPER_SIZES, sanitizeFilenameSlug } from '../docs/units'
import { DOCS_SHEETS_VIEW_ID } from '../render'
import BlueprintsIngestTab from './blueprints-ingest-tab'
import { useDocsUi } from './store'

export function triggerBlobDownload(filename: string, data: BlobPart, mime: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return
  }
  const blob = new Blob([data], { type: mime })
  const url = URL.createObjectURL(blob)
  try {
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    a.rel = 'noopener'
    document.body?.appendChild(a)
    try {
      a.click()
    } finally {
      a.remove?.()
    }
  } finally {
    const timer = setTimeout(() => {
      URL.revokeObjectURL(url)
    }, 60_000)
    if (typeof timer === 'object' && timer !== null && 'unref' in timer && typeof timer.unref === 'function') {
      timer.unref()
    }
  }
}

export function activeLevelOf(
  nodes: Readonly<Record<string, AnyNode>>,
  selectedLevelId: string | null,
): string | null {
  if (selectedLevelId) {
    const selected = nodes[selectedLevelId] as { type?: string; visible?: boolean } | undefined
    if (selected?.type === 'level' && selected.visible !== false) return selectedLevelId
  }
  return selectFallbackVisibleLevelId(nodes as unknown as Readonly<Record<string, SceneNodeLike>>)
}

export function computeSceneConfigSyncKey(record: Readonly<Record<string, SceneNodeLike>>): string {
  let firstLevelId = ''
  let sheetSetKey = 'none'
  for (const n of Object.values(record)) {
    if (!n || typeof n !== 'object') continue
    if (!firstLevelId && n.type === 'level' && n.visible !== false) {
      firstLevelId = n.id
    }
    if (n.type === 'docs:sheet-set' && n.visible !== false) {
      const s = n as Record<string, unknown>
      sheetSetKey = `${n.id}:${String(s.unitSystem ?? '')}:${String(s.paperSize ?? '')}:${String(s.scalePreset ?? '')}`
    }
  }
  return `${firstLevelId}|${sheetSetKey}`
}

const inputStyle = {
  width: '100%',
  padding: '5px 7px',
  borderRadius: 6,
  background: 'var(--bg-secondary, rgba(255,255,255,0.06))',
  border: '1px solid var(--border, rgba(255,255,255,0.16))',
  color: 'inherit',
  fontSize: 12,
  boxSizing: 'border-box',
} as const

const btnStyle = {
  padding: '6px 9px',
  borderRadius: 6,
  border: '1px solid rgba(56,189,248,0.4)',
  background: 'rgba(14,165,233,0.14)',
  color: 'inherit',
  cursor: 'pointer',
  fontSize: 11,
  fontWeight: 600,
} as const

export default function DocsHostPanel() {
  const [panelMode, setPanelMode] = useState<'docs' | 'blueprints'>('docs')
  const nodes = useScene((s) => s.nodes)
  const createNodes = useScene((s) => s.createNodes)
  const updateNodes = useScene((s) => s.updateNodes)
  const deleteNodes = useScene((s) => s.deleteNodes)
  const selectedLevelId = useViewer((s) => s.selection.levelId)
  const ifcFileInputRef = useRef<HTMLInputElement | null>(null)

  const unitOverride = useDocsUi((s) => s.unitSystemOverride)
  const paperOverride = useDocsUi((s) => s.paperSizeOverride)
  const scaleOverride = useDocsUi((s) => s.scalePresetOverride)
  const theme = useDocsUi((s) => s.theme)
  const hiddenLayers = useDocsUi((s) => s.hiddenLayers)
  const setUnitOverride = useDocsUi((s) => s.setUnitSystemOverride)
  const setPaperOverride = useDocsUi((s) => s.setPaperSizeOverride)
  const setScaleOverride = useDocsUi((s) => s.setScalePresetOverride)
  const clearConfigOverrides = useDocsUi((s) => s.clearConfigOverrides)
  const syncSceneConfigKey = useDocsUi((s) => s.syncSceneConfigKey)
  const setActiveSheetId = useDocsUi((s) => s.setActiveSheetId)

  const record = nodes as unknown as Readonly<Record<string, SceneNodeLike>>
  const hiddenSet = useMemo(() => new Set(hiddenLayers), [hiddenLayers])
  const sceneSyncKey = useMemo(() => computeSceneConfigSyncKey(record), [record])
  const prevSyncKeyRef = useRef<string>(sceneSyncKey)

  useEffect(() => {
    syncSceneConfigKey(sceneSyncKey)
    if (prevSyncKeyRef.current !== sceneSyncKey) {
      prevSyncKeyRef.current = sceneSyncKey
      setNameDraft(null)
      setAddressDraft(null)
    }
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

  // Dirty-draft tracking so external agent/undo updates never get clobbered (`BUG-19`)
  const [nameDraft, setNameDraft] = useState<string | null>(null)
  const [addressDraft, setAddressDraft] = useState<string | null>(null)
  const [statusMsg, setStatusMsg] = useState<string>('')
  const [importingIfc, setImportingIfc] = useState<boolean>(false)
  const importingIfcRef = useRef<boolean>(false)
  const projectName = nameDraft ?? compiled.model.config.projectName
  const projectAddress = addressDraft ?? compiled.model.config.projectAddress

  const applyChanges = (changes: {
    create?: Array<{ node: AnyNode; parentId?: string }>
    update?: Array<{ id: string; data: Partial<AnyNode> }>
    delete?: string[]
  }): void => {
    runAsSingleSceneHistoryStep(useScene, () => {
      if (changes.delete && changes.delete.length > 0) {
        deleteNodes(changes.delete as AnyNode['id'][])
      }
      if (changes.create && changes.create.length > 0) {
        createNodes(
          changes.create.map((c) => ({
            node: c.node,
            ...(c.parentId ? { parentId: c.parentId as AnyNode['id'] } : {}),
          })),
        )
      }
      if (changes.update && changes.update.length > 0) {
        updateNodes(
          changes.update.map((u) => ({
            id: u.id as AnyNode['id'],
            data: u.data,
          })),
        )
      }
    })
  }

  const handleInitSheetSet = (): void => {
    const lvlId = activeLevelOf(nodes, selectedLevelId)
    if (!lvlId) {
      setStatusMsg('No building level found in scene.')
      return
    }
    try {
      const op = docsAgentOperations.docs_init_sheet_set(
        nodes as never,
        {
          levelId: lvlId,
          projectName: projectName.trim() || compiled.model.config.projectName,
          projectAddress: addressDraft !== null ? addressDraft.trim() : compiled.model.config.projectAddress,
          unitSystem: unitOverride ?? compiled.model.config.unitSystem,
          paperSize: paperOverride ?? compiled.model.config.paperSize,
          scalePreset: scaleOverride ?? compiled.model.config.scalePreset,
          autoPlaceSectionCut: true,
        },
        { activeLevelId: lvlId } as never,
      )
      applyChanges(op.changes)
      clearConfigOverrides()
      setNameDraft(null)
      setAddressDraft(null)
      setStatusMsg(op.result.summary)
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err))
    }
  }

  const handlePlaceKeynote = (): void => {
    const lvlId = activeLevelOf(nodes, selectedLevelId)
    if (!lvlId) {
      setStatusMsg('No building level found in scene.')
      return
    }
    try {
      const b = compiled.model.overallBounds
      const cx = (b.minX + b.maxX) / 2
      const cz = (b.minZ + b.maxZ) / 2
      const op = docsAgentOperations.docs_place_callout_note(
        nodes as never,
        {
          levelId: lvlId,
          position: [cx, 0, cz],
          text: 'VERIFY FRAMING & ROUGH OPENINGS IN FIELD',
          discipline: 'A',
        },
        { activeLevelId: lvlId } as never,
      )
      applyChanges(op.changes)
      setStatusMsg(op.result.summary)
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err))
    }
  }

  const prjSlug = sanitizeFilenameSlug(compiled.model.config.projectNumber, 'project')
  const hasSheets = compiled.sheets.length > 0

  const handleExportPdf = (): void => {
    if (!hasSheets) return
    try {
      const bytes = exportDocumentSetPdf(compiled.sheets, {
        theme,
        hiddenLayers: hiddenSet,
        title: `${compiled.model.config.projectName} - Architectural Draft Set`,
        author: compiled.model.config.designerName,
      })
      triggerBlobDownload(`${prjSlug}-arch-draft-set.pdf`, new Uint8Array(bytes), 'application/pdf')
      setStatusMsg(`Downloaded ${compiled.sheets.length}-page Vector PDF.`)
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err))
    }
  }

  const handleExportFirstDxf = (): void => {
    const sheet = compiled.sheets.find((s) => s.sheetId === 'A1.01') ?? compiled.sheets[0]
    if (!sheet) return
    try {
      const dxf = exportSheetDxf(sheet, { hiddenLayers: hiddenSet })
      const visibleLayerCount = sheet.layersUsed.filter((l) => !hiddenSet.has(l)).length
      triggerBlobDownload(`${sanitizeFilenameSlug(sheet.sheetId, 'sheet')}.dxf`, dxf, 'application/dxf')
      setStatusMsg(`Downloaded ${sheet.sheetId}.dxf (${visibleLayerCount} AIA layers).`)
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err))
    }
  }

  const handleExportFirstSvg = (): void => {
    const sheet = compiled.sheets.find((s) => s.sheetId === 'A1.01') ?? compiled.sheets[0]
    if (!sheet) return
    try {
      const svg = renderSheetSvg(sheet, { theme, hiddenLayers: hiddenSet })
      triggerBlobDownload(`${sanitizeFilenameSlug(sheet.sheetId, 'sheet')}.svg`, svg, 'image/svg+xml')
      setStatusMsg(`Downloaded ${sheet.sheetId}.svg.`)
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err))
    }
  }

  const handleExportCsv = (): void => {
    try {
      const csv = formatSchedulesCsv(compiled.schedules, compiled.model.config.unitSystem)
      triggerBlobDownload(`${prjSlug}-schedules.csv`, csv, 'text/csv;charset=utf-8')
      setStatusMsg('Downloaded architectural schedules CSV.')
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err))
    }
  }

  const handleExportIfc = (): void => {
    try {
      const ifcRes = exportSceneToIfc4(record as unknown as Record<string, Record<string, unknown>>, {
        projectName: compiled.model.config.projectName || 'Pascal BIM Project',
        siteAddress: compiled.model.config.projectAddress || '',
        author: compiled.model.config.designerName || 'Pascal BIM',
      })
      const slug = sanitizeFilenameSlug(compiled.model.config.projectNumber || compiled.model.config.projectName, 'project')
      triggerBlobDownload(`${slug}.ifc`, ifcRes.ifc, 'application/x-step;charset=utf-8')
      setStatusMsg(`Downloaded ${slug}.ifc (${ifcRes.stats.entityCount.toLocaleString('en-US')} IFC4 entities).`)
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err))
    }
  }

  const handleImportIfcFile = async (file: File | null | undefined): Promise<void> => {
    if (!file || importingIfcRef.current) return
    importingIfcRef.current = true
    setImportingIfc(true)
    try {
      const text = await file.text()
      // Read live scene nodes after async file read to avoid stale-closure ID collisions
      const latestNodes = useScene.getState().nodes
      const op = docsAgentOperations.docs_import_ifc(
        latestNodes as never,
        {
          ifcContent: text,
          mode: 'merge',
          initSheetSet: true,
        },
        {} as never,
      )
      applyChanges(op.changes)
      setStatusMsg(op.result.summary)
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err))
    } finally {
      importingIfcRef.current = false
      setImportingIfc(false)
      if (ifcFileInputRef.current) ifcFileInputRef.current.value = ''
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 10, fontSize: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <strong style={{ fontSize: 13 }}>Arch Docs & Blueprints</strong>
        <span
          style={{
            fontSize: 10,
            padding: '2px 6px',
            borderRadius: 999,
            background: compiled.audit.passed ? 'rgba(34,197,94,0.2)' : 'rgba(245,158,11,0.25)',
          }}
        >
          {compiled.audit.scorePct}% Ready
        </span>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4 }}>
        <button
          type="button"
          onClick={() => setPanelMode('docs')}
          style={{
            ...btnStyle,
            background: panelMode === 'docs' ? 'rgba(14,165,233,0.3)' : 'rgba(255,255,255,0.06)',
            borderColor: panelMode === 'docs' ? 'rgba(56,189,248,0.65)' : 'rgba(255,255,255,0.14)',
          }}
        >
          Sheets & Export
        </button>
        <button
          type="button"
          onClick={() => setPanelMode('blueprints')}
          style={{
            ...btnStyle,
            background: panelMode === 'blueprints' ? 'rgba(14,165,233,0.3)' : 'rgba(255,255,255,0.06)',
            borderColor: panelMode === 'blueprints' ? 'rgba(56,189,248,0.65)' : 'rgba(255,255,255,0.14)',
          }}
        >
          Blueprints Ingest
        </button>
      </div>

      {panelMode === 'blueprints' ? (
        <BlueprintsIngestTab />
      ) : (
        <>
          <button
            type="button"
            onClick={() => openEditorView(DOCS_SHEETS_VIEW_ID)}
            style={{
              ...btnStyle,
              background: 'rgba(14,165,233,0.28)',
              padding: '8px 10px',
              fontSize: 12,
            }}
          >
            Open Sheet Set Viewer ({compiled.sheets.length} Sheets)
          </button>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <label style={{ fontSize: 11, opacity: 0.8 }}>
          Project Name
          <input
            value={projectName}
            onChange={(e) => setNameDraft(e.target.value)}
            style={{ ...inputStyle, marginTop: 3 }}
          />
        </label>
        <label style={{ fontSize: 11, opacity: 0.8 }}>
          Site Address
          <input
            value={projectAddress}
            onChange={(e) => setAddressDraft(e.target.value)}
            style={{ ...inputStyle, marginTop: 3 }}
          />
        </label>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
          <label style={{ fontSize: 11, opacity: 0.8 }}>
            Units
            <select
              value={unitOverride ?? compiled.model.config.unitSystem}
              onChange={(e) => setUnitOverride(e.target.value as UnitSystem)}
              style={{ ...inputStyle, marginTop: 3 }}
            >
              <option value="imperial">US Imperial</option>
              <option value="metric">Metric ISO</option>
            </select>
          </label>
          <label style={{ fontSize: 11, opacity: 0.8 }}>
            Paper Size
            <select
              value={paperOverride ?? compiled.model.config.paperSize}
              onChange={(e) => setPaperOverride(e.target.value as PaperSizeId)}
              style={{ ...inputStyle, marginTop: 3 }}
            >
              {Object.values(PAPER_SIZES).map((ps) => (
                <option key={ps.id} value={ps.id}>
                  {ps.id.replace('_', ' ')}
                </option>
              ))}
            </select>
          </label>
        </div>

        <label style={{ fontSize: 11, opacity: 0.8 }}>
          Drawing Scale
          <select
            value={scaleOverride ?? compiled.model.config.scalePreset}
            onChange={(e) => setScaleOverride(e.target.value as ScalePresetId)}
            style={{ ...inputStyle, marginTop: 3 }}
          >
            <option value="auto">Auto-Fit Standard Scale</option>
            {ALL_SCALES.map((sc) => (
              <option key={sc.id} value={sc.id}>
                {sc.label} ({sc.unitSystem === 'metric' ? 'Metric' : 'Imperial'})
              </option>
            ))}
          </select>
        </label>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
          <button type="button" onClick={handleInitSheetSet} style={btnStyle}>
            Save Title Block
          </button>
          <button type="button" onClick={handlePlaceKeynote} style={btnStyle}>
            + Keynote Callout
          </button>
        </div>
      </div>

      <div style={{ borderTop: '1px solid rgba(255,255,255,0.12)', paddingTop: 8 }}>
        <div style={{ fontSize: 11, fontWeight: 700, marginBottom: 5 }}>
          Compiled Sheets ({compiled.sheets.length})
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 3, maxHeight: 160, overflowY: 'auto' }}>
          {compiled.sheetIndex.map((s) => (
            <button
              key={s.sheetId}
              type="button"
              onClick={() => {
                setActiveSheetId(s.sheetId)
                openEditorView(DOCS_SHEETS_VIEW_ID)
              }}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                padding: '4px 6px',
                borderRadius: 5,
                border: '1px solid rgba(255,255,255,0.08)',
                background: 'rgba(255,255,255,0.04)',
                color: 'inherit',
                cursor: 'pointer',
                fontSize: 11,
                textAlign: 'left',
              }}
            >
              <span>
                <strong>{s.sheetId}</strong> {s.title}
              </span>
              <span style={{ opacity: 0.65, fontFamily: 'monospace' }}>{s.scaleLabel}</span>
            </button>
          ))}
        </div>
      </div>

      <div style={{ borderTop: '1px solid rgba(255,255,255,0.12)', paddingTop: 8 }}>
        <div style={{ fontSize: 11, fontWeight: 700, marginBottom: 5 }}>Vector &amp; IFC4 BIM</div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
          <button type="button" onClick={handleExportPdf} disabled={!hasSheets} style={btnStyle}>
            PDF Sheet Set
          </button>
          <button type="button" onClick={handleExportFirstDxf} disabled={!hasSheets} style={btnStyle}>
            AutoCAD DXF
          </button>
          <button type="button" onClick={handleExportFirstSvg} disabled={!hasSheets} style={btnStyle}>
            Plan SVG
          </button>
          <button type="button" onClick={handleExportCsv} style={btnStyle}>
            Schedules CSV
          </button>
          <button type="button" onClick={handleExportIfc} style={btnStyle}>
            Export IFC4
          </button>
          <button
            type="button"
            disabled={importingIfc}
            onClick={() => ifcFileInputRef.current?.click()}
            style={{ ...btnStyle, opacity: importingIfc ? 0.6 : 1, cursor: importingIfc ? 'wait' : 'pointer' }}
          >
            {importingIfc ? 'Importing...' : 'Import IFC4'}
          </button>
        </div>
        <input
          ref={ifcFileInputRef}
          type="file"
          accept=".ifc,model/ifc,application/x-step,text/plain"
          style={{ display: 'none' }}
          onChange={(e) => {
            void handleImportIfcFile(e.target.files?.[0])
          }}
        />
      </div>

      {statusMsg && (
        <div style={{ fontSize: 11, opacity: 0.85, padding: '4px 6px', borderRadius: 5, background: 'rgba(14,165,233,0.12)' }}>
          {statusMsg}
        </div>
      )}
        </>
      )}
    </div>
  )
}
