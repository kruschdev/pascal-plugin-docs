'use client'

/**
 * Left-rail EditorHostPanel for `krusch:blueprints`.
 * Three zero-friction ingestion workflows:
 *  1. DXF Import: Drop or paste an ASCII AutoCAD `.dxf` floorplan -> audit -> 1-click Compile to 3D!
 *  2. Tracing Underlay: Place & calibrate a 2D permit PDF/PNG sheet underlay in the 3D viewport.
 *  3. BlueprintSpec JSON: Paste a Vision-extracted `BlueprintSpec` JSON (from PDFs + Design Deck) -> audit -> Compile!
 */

import { type AnyNode, runAsSingleSceneHistoryStep } from '@pascal-app/core'
import type { SceneNodes } from '@pascal-app/core/agent-operations'
import { openEditorView, useScene, useViewer } from '@pascal-app/editor'
import { type ChangeEvent, useEffect, useRef, useState } from 'react'
import { docsAgentOperations } from '../agent-operations'
import { BlueprintSpecZodSchema } from '../agent-tools'
import {
  type BlueprintSpec,
  type DxfUnitKind,
  type StandardArchitecturalScaleKey,
  auditBlueprintSpec,
  calibrateFromSheetScale,
  parseDxfToBlueprintSpec,
} from '../ingest'
import { DOCS_BLUEPRINT_REVIEW_VIEW_ID, isSafeTextureUrl } from '../render'

const MAX_UPLOAD_BYTES = 12 * 1024 * 1024
const EMBEDDED_RASTER_PLACEHOLDER = '[embedded raster image loaded]'

const SCALE_OPTIONS: ReadonlyArray<{ key: StandardArchitecturalScaleKey; label: string }> = [
  { key: '1/4"=1\'-0"', label: '1/4" = 1\'-0" (Arch D Floor Plans)' },
  { key: '3/16"=1\'-0"', label: '3/16" = 1\'-0"' },
  { key: '1/8"=1\'-0"', label: '1/8" = 1\'-0" (Site / Commercial Plans)' },
  { key: '3/32"=1\'-0"', label: '3/32" = 1\'-0"' },
  { key: '1/2"=1\'-0"', label: '1/2" = 1\'-0" (Enlarged Plans)' },
  { key: '1"=10\'-0"', label: '1" = 10\'-0" (Civil / Site)' },
  { key: '1:50', label: '1:50 Metric' },
  { key: '1:100', label: '1:100 Metric' },
  { key: '1:200', label: '1:200 Metric' },
]

export default function BlueprintsHostPanel() {
  const nodes = useScene((s) => s.nodes)
  const applyNodeChanges = useScene((s) => s.applyNodeChanges)
  const createNodes = useScene((s) => s.createNodes)
  const updateNodes = useScene((s) => s.updateNodes)
  const deleteNodes = useScene((s) => s.deleteNodes)
  const activeLevelId = useViewer((s) => s.selection.levelId)

  const [tab, setTab] = useState<'dxf' | 'underlay' | 'json'>('dxf')
  const [projectName, setProjectName] = useState('Imported Blueprint Project')
  const [dxfText, setDxfText] = useState('')
  const [dxfUnits, setDxfUnits] = useState<'auto' | DxfUnitKind>('auto')
  const [paperScale, setPaperScale] = useState('1')
  const [specJson, setSpecJson] = useState('')
  const [replaceExisting, setReplaceExisting] = useState(false)
  const [scaleKey, setScaleKey] = useState<StandardArchitecturalScaleKey>('1/4"=1\'-0"')
  const [underlayImageUrl, setUnderlayImageUrl] = useState('')
  const [underlayWidthM, setUnderlayWidthM] = useState('18')
  const [underlayDepthM, setUnderlayDepthM] = useState('12')
  const [status, setStatus] = useState<string>('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const submittingRef = useRef(false)

  const textLoadSeqRef = useRef(0)
  const imageLoadSeqRef = useRef(0)
  const activeReaderRef = useRef<FileReader | null>(null)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      activeReaderRef.current?.abort()
      activeReaderRef.current = null
    }
  }, [])

  const handleLoadTextFile = (setter: (v: string) => void, label: string) => async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.currentTarget.files?.[0]
    e.currentTarget.value = ''
    if (!file) return
    if (file.size > MAX_UPLOAD_BYTES) {
      setStatus(`${label} exceeds 12 MB browser limit (${(file.size / (1024 * 1024)).toFixed(1)} MB).`)
      return
    }
    const seq = ++textLoadSeqRef.current
    try {
      const text = await file.text()
      if (!mountedRef.current || seq !== textLoadSeqRef.current) return
      setter(text)
      setProjectName((prev) => (prev === 'Imported Blueprint Project' ? file.name.replace(/\.[^.]+$/, '') : prev))
      setStatus(`Loaded ${file.name} (${(file.size / 1024).toFixed(1)} KB).`)
    } catch (err) {
      if (!mountedRef.current || seq !== textLoadSeqRef.current) return
      setStatus(`Failed reading ${label}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const handleLoadUnderlayImage = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.currentTarget.files?.[0]
    e.currentTarget.value = ''
    if (!file) return
    if (file.size > MAX_UPLOAD_BYTES) {
      setStatus(`Underlay image exceeds 12 MB limit (${(file.size / (1024 * 1024)).toFixed(1)} MB).`)
      return
    }
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setStatus(`Unsupported underlay format "${file.type}". Use PNG, JPEG, or WebP.`)
      return
    }
    activeReaderRef.current?.abort()
    const seq = ++imageLoadSeqRef.current
    const reader = new FileReader()
    activeReaderRef.current = reader
    reader.onload = () => {
      if (!mountedRef.current || seq !== imageLoadSeqRef.current) return
      activeReaderRef.current = null
      if (typeof reader.result === 'string' && isSafeTextureUrl(reader.result)) {
        setUnderlayImageUrl(reader.result)
        setStatus(`Loaded underlay raster "${file.name}".`)
      } else {
        setStatus('Loaded image failed texture URL validation.')
      }
    }
    reader.onerror = () => {
      if (!mountedRef.current || seq !== imageLoadSeqRef.current) return
      activeReaderRef.current = null
      setStatus(`Failed reading image "${file.name}".`)
    }
    reader.readAsDataURL(file)
  }

  const applyOpChanges = (res: any) => {
    if (!res?.changes) return
    runAsSingleSceneHistoryStep(useScene, () => {
      if (typeof applyNodeChanges === 'function') {
        applyNodeChanges({
          create: Array.isArray(res.changes.create)
            ? res.changes.create.map((c: { node: AnyNode; parentId?: string }) => ({
                node: c.node,
                parentId: c.parentId as AnyNode['id'],
              }))
            : undefined,
          update: Array.isArray(res.changes.update) ? res.changes.update : undefined,
          delete: Array.isArray(res.changes.delete) ? res.changes.delete : undefined,
        })
        return
      }
      if (Array.isArray(res.changes.update) && res.changes.update.length > 0) {
        updateNodes(res.changes.update)
      }
      if (Array.isArray(res.changes.create) && res.changes.create.length > 0) {
        createNodes(
          res.changes.create.map((c: { node: AnyNode; parentId?: string }) => ({
            node: c.node,
            parentId: c.parentId as AnyNode['id'],
          })),
        )
      }
      if (Array.isArray(res.changes.delete) && res.changes.delete.length > 0) {
        deleteNodes(res.changes.delete)
      }
    })
  }

  const extractRefusalMessage = (res: unknown): string | null => {
    if (!res || typeof res !== 'object') return 'Operation returned an empty response.'
    const r = res as { refused?: boolean; reason?: string; error?: string; message?: string; changes?: unknown }
    if (r.refused || !r.changes) {
      return r.message ?? r.error ?? r.reason ?? 'Operation refused without scene changes.'
    }
    return null
  }

  const handleCompileDxf = async () => {
    if (submittingRef.current) return
    submittingRef.current = true
    setIsSubmitting(true)
    try {
      const parsedScale = Number(paperScale)
      const paperScaleFactor = Number.isFinite(parsedScale) && parsedScale > 0 ? parsedScale : 1
      const parsed = parseDxfToBlueprintSpec(dxfText, {
        projectName,
        dxfUnits: dxfUnits === 'auto' ? undefined : dxfUnits,
        paperScaleFactor,
      })
      const audit = auditBlueprintSpec(parsed.spec)
      if (!audit.ok) {
        setStatus(`Audit blocked compile (${audit.errorCount} errors): ${audit.findings[0]?.message ?? ''}`)
        return
      }
      const res = await docsAgentOperations.blueprint_compile_scene(
        nodes as unknown as SceneNodes,
        { spec: parsed.spec, replaceExistingGeometry: replaceExisting },
        { activeLevelId } as never,
      )
      const refusal = extractRefusalMessage(res)
      if (refusal) {
        setStatus(`DXF compile refused: ${refusal}`)
        return
      }
      applyOpChanges(res)
      setStatus(`Compiled ${parsed.spec.buildings[0]?.levels[0]?.walls.length ?? 0} DXF walls into 3D!`)
    } catch (err) {
      setStatus(`DXF error: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      submittingRef.current = false
      setIsSubmitting(false)
    }
  }

  const handleCompileJson = async () => {
    if (submittingRef.current) return
    submittingRef.current = true
    setIsSubmitting(true)
    try {
      const parsedSpec = BlueprintSpecZodSchema.safeParse(JSON.parse(specJson))
      if (!parsedSpec.success) {
        const issue = parsedSpec.error.issues[0]
        setStatus(`Invalid BlueprintSpec JSON (${issue?.path.join('.') || 'root'}): ${issue?.message ?? 'schema mismatch'}`)
        return
      }
      const spec = parsedSpec.data as BlueprintSpec
      const res = await docsAgentOperations.blueprint_compile_scene(
        nodes as unknown as SceneNodes,
        { spec, replaceExistingGeometry: replaceExisting },
        { activeLevelId } as never,
      )
      const refusal = extractRefusalMessage(res)
      if (refusal) {
        setStatus(`Compile refused: ${refusal}`)
        return
      }
      applyOpChanges(res)
      setStatus(`Compiled "${spec.projectName}" into live 3D Pascal scene!`)
    } catch (err) {
      setStatus(`Spec JSON error: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      submittingRef.current = false
      setIsSubmitting(false)
    }
  }

  const handlePlaceUnderlay = async () => {
    if (submittingRef.current) return
    submittingRef.current = true
    setIsSubmitting(true)
    try {
      const trimmedUrl = underlayImageUrl.trim()
      if (trimmedUrl && !isSafeTextureUrl(trimmedUrl)) {
        setStatus('Underlay image URL must be https:, localhost http:, relative /, or PNG/JPEG/WebP data URI.')
        return
      }
      const cal = calibrateFromSheetScale({ scaleKey, renderDpi: 150 })
      const w = Number(underlayWidthM)
      const d = Number(underlayDepthM)
      const validExplicitLevelId =
        activeLevelId && (nodes as Record<string, { type?: string }>)[activeLevelId]?.type === 'level'
          ? activeLevelId
          : undefined
      const res = await docsAgentOperations.blueprint_place_underlay(
        nodes as unknown as SceneNodes,
        {
          levelId: validExplicitLevelId,
          sheetId: 'A1.0',
          sheetTitle: projectName,
          scaleLabel: scaleKey,
          metersPerPixel: cal.metersPerPixel,
          widthM: Number.isFinite(w) && w >= 0.5 ? Math.min(2000, w) : 18,
          depthM: Number.isFinite(d) && d >= 0.5 ? Math.min(2000, d) : 12,
          imageUrl: trimmedUrl,
        },
        { activeLevelId } as never,
      )
      const refusal = extractRefusalMessage(res)
      if (refusal) {
        setStatus(`Underlay refused: ${refusal}`)
        return
      }
      applyOpChanges(res)
      setStatus(`Placed calibrated ${scaleKey} (${cal.metersPerPixel} m/px) tracing underlay on active level.`)
    } catch (err) {
      setStatus(`Underlay error: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      submittingRef.current = false
      setIsSubmitting(false)
    }
  }

  const isEmbeddedDataUri = underlayImageUrl.startsWith('data:')

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 12, fontSize: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <strong style={{ fontSize: 13 }}>Blueprint &amp; Plan Ingest</strong>
        <button
          type="button"
          onClick={() => openEditorView(DOCS_BLUEPRINT_REVIEW_VIEW_ID)}
          style={{ fontSize: 11, padding: '3px 8px', borderRadius: 6, cursor: 'pointer' }}
        >
          Review Sheet
        </button>
      </div>

      <div style={{ display: 'flex', gap: 4 }}>
        {(['dxf', 'underlay', 'json'] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            style={{
              flex: 1,
              padding: '5px 6px',
              borderRadius: 6,
              fontWeight: tab === t ? 700 : 500,
              cursor: 'pointer',
            }}
          >
            {t === 'dxf' ? 'AutoCAD DXF' : t === 'underlay' ? '2D Underlay' : 'Spec JSON'}
          </button>
        ))}
      </div>

      <input
        type="text"
        value={projectName}
        onChange={(e) => setProjectName(e.target.value)}
        placeholder="Project Name"
        style={{ padding: '6px 8px', borderRadius: 6, fontSize: 12 }}
      />

      {tab === 'dxf' && (
        <>
          <input type="file" accept=".dxf,text/plain" onChange={handleLoadTextFile(setDxfText, 'DXF file')} style={{ fontSize: 11 }} />
          <div style={{ display: 'flex', gap: 6 }}>
            <select
              value={dxfUnits}
              onChange={(e) => setDxfUnits(e.target.value as 'auto' | DxfUnitKind)}
              style={{ flex: 1, padding: '5px 6px', borderRadius: 6, fontSize: 11 }}
            >
              <option value="auto">Units: Auto ($INSUNITS)</option>
              <option value="feet">Feet</option>
              <option value="inches">Inches</option>
              <option value="meters">Meters</option>
              <option value="centimeters">Centimeters</option>
              <option value="millimeters">Millimeters</option>
            </select>
            <input
              type="number"
              min={0.01}
              step="any"
              value={paperScale}
              onChange={(e) => setPaperScale(e.target.value)}
              title="Paper scale factor (1 for model space, 48 for 1/4 inch = 1 ft Arch D)"
              placeholder="Scale (1)"
              style={{ width: 76, padding: '5px 6px', borderRadius: 6, fontSize: 11 }}
            />
          </div>
          <textarea
            rows={7}
            value={dxfText}
            onChange={(e) => setDxfText(e.target.value)}
            placeholder="Drop a .dxf above or paste ASCII .dxf contents (LINE / ARC / LWPOLYLINE / POLYLINE / INSERT on A-WALL, A-DOOR, A-GLAZ)..."
            style={{ padding: 8, borderRadius: 6, fontFamily: 'monospace', fontSize: 11 }}
          />
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={replaceExisting}
              onChange={(e) => setReplaceExisting(e.target.checked)}
            />
            <span>Replace existing 3D geometry (preserves tracing underlays)</span>
          </label>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={handleCompileDxf}
            style={{ padding: '8px 10px', borderRadius: 8, fontWeight: 700, cursor: isSubmitting ? 'wait' : 'pointer', opacity: isSubmitting ? 0.6 : 1 }}
          >
            Parse DXF &amp; Compile to 3D
          </button>
        </>
      )}

      {tab === 'underlay' && (
        <>
          <select
            value={scaleKey}
            onChange={(e) => setScaleKey(e.target.value as StandardArchitecturalScaleKey)}
            style={{ padding: '6px 8px', borderRadius: 6, fontSize: 12 }}
          >
            {SCALE_OPTIONS.map((opt) => (
              <option key={opt.key} value={opt.key}>
                {opt.label}
              </option>
            ))}
          </select>
          <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handleLoadUnderlayImage} style={{ fontSize: 11 }} />
          <div style={{ display: 'flex', gap: 6 }}>
            <input
              type="text"
              readOnly={isEmbeddedDataUri}
              value={isEmbeddedDataUri ? EMBEDDED_RASTER_PLACEHOLDER : underlayImageUrl}
              onChange={(e) => {
                if (!isEmbeddedDataUri) setUnderlayImageUrl(e.target.value)
              }}
              placeholder="Optional HTTPS or relative /path/to/sheet.png"
              style={{ flex: 1, padding: '6px 8px', borderRadius: 6, fontSize: 11 }}
            />
            {isEmbeddedDataUri && (
              <button
                type="button"
                onClick={() => {
                  imageLoadSeqRef.current++
                  setUnderlayImageUrl('')
                  setStatus('Cleared embedded underlay raster.')
                }}
                style={{ fontSize: 11, padding: '4px 8px', borderRadius: 6, cursor: 'pointer' }}
              >
                Clear
              </button>
            )}
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <input
              type="number"
              min={0.5}
              max={2000}
              step={0.5}
              value={underlayWidthM}
              onChange={(e) => setUnderlayWidthM(e.target.value)}
              placeholder="Width (m)"
              style={{ flex: 1, padding: '5px 6px', borderRadius: 6, fontSize: 11 }}
            />
            <input
              type="number"
              min={0.5}
              max={2000}
              step={0.5}
              value={underlayDepthM}
              onChange={(e) => setUnderlayDepthM(e.target.value)}
              placeholder="Depth (m)"
              style={{ flex: 1, padding: '5px 6px', borderRadius: 6, fontSize: 11 }}
            />
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={handlePlaceUnderlay}
            style={{ padding: '8px 10px', borderRadius: 8, fontWeight: 700, cursor: isSubmitting ? 'wait' : 'pointer', opacity: isSubmitting ? 0.6 : 1 }}
          >
            Place Calibrated Tracing Underlay
          </button>
        </>
      )}

      {tab === 'json' && (
        <>
          <input type="file" accept=".json,application/json" onChange={handleLoadTextFile(setSpecJson, 'BlueprintSpec JSON')} style={{ fontSize: 11 }} />
          <textarea
            rows={7}
            value={specJson}
            onChange={(e) => setSpecJson(e.target.value)}
            placeholder="Load a .spec.json above or paste BlueprintSpec JSON extracted from permit PDFs & design deck..."
            style={{ padding: 8, borderRadius: 6, fontFamily: 'monospace', fontSize: 11 }}
          />
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={replaceExisting}
              onChange={(e) => setReplaceExisting(e.target.checked)}
            />
            <span>Replace existing 3D geometry (preserves tracing underlays)</span>
          </label>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={handleCompileJson}
            style={{ padding: '8px 10px', borderRadius: 8, fontWeight: 700, cursor: isSubmitting ? 'wait' : 'pointer', opacity: isSubmitting ? 0.6 : 1 }}
          >
            Validate &amp; Compile BlueprintSpec to 3D
          </button>
        </>
      )}

      {status && (
        <div style={{ padding: 8, borderRadius: 6, background: 'rgba(56,189,248,0.12)', fontSize: 11 }}>
          {status}
        </div>
      )}
    </div>
  )
}
