/**
 * Pure Agent Operations (`@kruschdev/pascal-plugin-docs/agent-operations`).
 * Runs identically in Pascal's MCP server, detached scene runtime, or live editor tab
 * in a single undo step (`DECISIONS.md` E-016 & E-018).
 */

import type { AnyNode } from '@pascal-app/core'
import type { AgentContext, AgentOperations, SceneNodes } from '@pascal-app/core/agent-operations'
import { refuse } from '@pascal-app/core/agent-tools'
import { blueprintsAgentOperations } from './blueprint-agent-operations'

export { blueprintsAgentOperations }
import { compileDocumentSet } from './docs/composer'
import { exportSheetDxf } from './docs/export-dxf'
import { exportSceneToIfc4 } from './docs/export-ifc'
import { exportDocumentSetPdf } from './docs/export-pdf'
import { renderSheetSvg } from './docs/export-svg'
import {
  computeAutoSectionCutLine,
  extractBuildingModel,
  resolveDocumentConfig,
  selectFallbackVisibleLevelId,
} from './docs/extract'
import { importIfc4ToScene } from './docs/import-ifc'
import { formatSchedulesCsv } from './docs/schedules'
import { sanitizeFilenameSlug } from './docs/units'
import {
  DEFAULT_SHEET_VISIBILITY,
  type CadLayerId,
  type PaperSizeId,
  type PlotTheme,
  type RevisionEntry,
  type ScalePresetId,
  type SceneNodeLike,
  type SheetDiscipline,
  type UnitSystem,
} from './docs/types'

const UTF8_ENCODER = new TextEncoder()
function utf8ByteLength(str: string): number {
  return UTF8_ENCODER.encode(str).byteLength
}

function asRecord(nodes: SceneNodes): Readonly<Record<string, SceneNodeLike>> {
  return nodes as unknown as Readonly<Record<string, SceneNodeLike>>
}

function resolveLevelId(
  nodes: SceneNodes,
  requested: string | undefined,
  ctx: AgentContext,
): string | null {
  if (requested !== undefined) {
    const candidate = nodes[requested] as { type?: string; visible?: boolean } | undefined
    return candidate?.type === 'level' && candidate.visible !== false ? requested : null
  }
  if (ctx.activeLevelId) {
    const active = nodes[ctx.activeLevelId] as { type?: string; visible?: boolean } | undefined
    if (active?.type === 'level' && active.visible !== false) return ctx.activeLevelId
  }
  return selectFallbackVisibleLevelId(asRecord(nodes))
}

function deterministicId(prefix: string, nodes: SceneNodes): string {
  let idx = 1
  while (nodes[`${prefix}_${idx}`]) idx += 1
  return `${prefix}_${idx}`
}

function uint8ToBase64(bytes: Uint8Array): string {
  // Pure JS base64 encoder (zero Node Buffer dependency for browser/worker purity)
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]!
    const b1 = i + 1 < bytes.length ? bytes[i + 1]! : 0
    const b2 = i + 2 < bytes.length ? bytes[i + 2]! : 0
    const trip = (b0 << 16) | (b1 << 8) | b2
    out += chars[(trip >> 18) & 63]
    out += chars[(trip >> 12) & 63]
    out += i + 1 < bytes.length ? chars[(trip >> 6) & 63] : '='
    out += i + 2 < bytes.length ? chars[trip & 63] : '='
  }
  return out
}

export type DocsOpChanges = {
  create?: Array<{ node: AnyNode; parentId?: string }>
  update?: Array<{ id: string; data: Partial<AnyNode> }>
  delete?: string[]
}

export const docsAgentOperations = {
  docs_init_sheet_set: (
    nodes: SceneNodes,
    input: {
      levelId?: string
      projectName?: string
      projectNumber?: string
      projectAddress?: string
      parcelApn?: string
      ownerName?: string
      designerName?: string
      codeCycle?: string
      occupancyGroup?: string
      constructionType?: string
      unitSystem?: UnitSystem
      paperSize?: PaperSizeId
      scalePreset?: ScalePresetId
      northAngleDeg?: number
      issueDate?: string
      sitePlan?: boolean
      reflectedCeilingPlans?: boolean
      roofPlan?: boolean
      interiorElevations?: boolean
      paintMap?: boolean
      autoPlaceSectionCut?: boolean
    },
    ctx: AgentContext,
  ) => {
    const levelId = resolveLevelId(nodes, input.levelId, ctx)
    if (!levelId) {
      refuse('level_not_found', 'No building level found in scene to host the architectural sheet set.')
    }

    const record = asRecord(nodes)
    const model = extractBuildingModel(record)
    const existingSet = Object.values(record).find((n) => n && n.type === 'docs:sheet-set')
    const baseConfig = resolveDocumentConfig(
      existingSet ? { ...record, [existingSet.id]: { ...existingSet, visible: true } } : record,
      {
        ...(input.unitSystem ? { unitSystem: input.unitSystem } : {}),
        ...(input.paperSize ? { paperSize: input.paperSize } : {}),
      },
    )
    const changes: DocsOpChanges = { create: [], update: [] }

    const patch: Record<string, unknown> = {
      visible: true,
      projectName: input.projectName ?? baseConfig.projectName,
      projectNumber: input.projectNumber ?? baseConfig.projectNumber,
      projectAddress: input.projectAddress ?? baseConfig.projectAddress,
      parcelApn: input.parcelApn ?? baseConfig.parcelApn,
      ownerName: input.ownerName ?? baseConfig.ownerName,
      designerName: input.designerName ?? baseConfig.designerName,
      codeCycle: input.codeCycle ?? baseConfig.codeCycle,
      occupancyGroup: input.occupancyGroup ?? baseConfig.occupancyGroup,
      constructionType: input.constructionType ?? baseConfig.constructionType,
      unitSystem: input.unitSystem ?? baseConfig.unitSystem,
      paperSize: input.paperSize ?? baseConfig.paperSize,
      scalePreset: input.scalePreset ?? baseConfig.scalePreset,
      northAngleDeg: input.northAngleDeg ?? baseConfig.northAngleDeg,
      issueDate: input.issueDate ?? baseConfig.issueDate,
      ...(typeof input.sitePlan === 'boolean' ||
      typeof input.reflectedCeilingPlans === 'boolean' ||
      typeof input.roofPlan === 'boolean' ||
      typeof input.interiorElevations === 'boolean' ||
      typeof input.paintMap === 'boolean'
        ? {
            sheets: {
              ...baseConfig.sheets,
              ...(typeof input.sitePlan === 'boolean' ? { sitePlan: input.sitePlan } : {}),
              ...(typeof input.reflectedCeilingPlans === 'boolean'
                ? { reflectedCeilingPlans: input.reflectedCeilingPlans }
                : {}),
              ...(typeof input.roofPlan === 'boolean' ? { roofPlan: input.roofPlan } : {}),
              ...(typeof input.interiorElevations === 'boolean'
                ? { interiorElevations: input.interiorElevations }
                : {}),
              ...(typeof input.paintMap === 'boolean' ? { paintMap: input.paintMap } : {}),
            },
          }
        : {}),
    }

    let sheetSetId: string
    if (existingSet) {
      sheetSetId = existingSet.id
      changes.update!.push({ id: existingSet.id, data: patch as Partial<AnyNode> })
    } else {
      sheetSetId = deterministicId('docset', nodes)
      changes.create!.push({
        parentId: levelId,
        node: {
          id: sheetSetId,
          object: 'node',
          type: 'docs:sheet-set',
          name: 'Architectural Sheet Set',
          parentId: levelId,
          visible: true,
          metadata: {},
          position: [0, 0, 0],
          rotation: 0,
          sheets: { ...DEFAULT_SHEET_VISIBILITY },
          revisions: [...baseConfig.revisions],
          showMarker3D: false,
          ...patch,
        } as unknown as AnyNode,
      })
    }

    const hasExplicitSection = Object.values(record).some(
      (n) => n && n.type === 'docs:section-cut' && n.visible !== false,
    )
    let sectionCutId: string | null = null
    if (input.autoPlaceSectionCut !== false && !hasExplicitSection) {
      const autoCut = computeAutoSectionCutLine(model.levels, model.overallBounds)
      sectionCutId = deterministicId('docsec', nodes)
      changes.create!.push({
        parentId: levelId,
        node: {
          id: sectionCutId,
          object: 'node',
          type: 'docs:section-cut',
          name: 'Section Cut A',
          parentId: levelId,
          visible: true,
          metadata: {},
          position: [0, 0, 0],
          rotation: 0,
          start: [Number(autoCut.start[0].toFixed(3)), Number(autoCut.start[1].toFixed(3))],
          end: [Number(autoCut.end[0].toFixed(3)), Number(autoCut.end[1].toFixed(3))],
          label: 'A',
          sheetRef: 'A3.01',
          lookDirection: 1,
          planeHeightM: Math.min(20, Math.max(3.2, Number((model.maxRidgeHeightM + 0.5).toFixed(2)))),
          showCutPlane3D: true,
        } as unknown as AnyNode,
      })
    }

    // Evaluate post-mutation scene snapshot so `readinessScorePct` reflects newly created/unhidden sheet-set & section-cut (`DOC-O3`)
    const postMutationRecord: Record<string, SceneNodeLike> = { ...record }
    for (const c of changes.create ?? []) {
      const created = c.node as unknown as SceneNodeLike
      postMutationRecord[created.id] = created
    }
    for (const u of changes.update ?? []) {
      const prev = postMutationRecord[u.id]
      if (prev) {
        postMutationRecord[u.id] = { ...prev, ...(u.data as Record<string, unknown>) }
      }
    }

    const compiled = compileDocumentSet(postMutationRecord)
    return {
      result: {
        summary: `Initialized architectural sheet set "${compiled.model.config.projectName}" (${compiled.sheets.length} sheets, ${compiled.model.config.paperSize}, ${compiled.model.config.unitSystem}).`,
        sheetSetId,
        sectionCutId,
        sheetCount: compiled.sheets.length,
        sheetIndex: compiled.sheetIndex,
        readinessScorePct: compiled.audit.scorePct,
      },
      changes,
    }
  },

  docs_place_section_cut: (
    nodes: SceneNodes,
    input: {
      levelId?: string
      start: [number, number]
      end: [number, number]
      label?: string
      sheetRef?: string
      lookDirection?: 1 | -1
    },
    ctx: AgentContext,
  ) => {
    const levelId = resolveLevelId(nodes, input.levelId, ctx)
    if (!levelId) {
      refuse('level_not_found', 'No building level found in scene to host the section cut.')
    }
    const len = Math.hypot(input.end[0] - input.start[0], input.end[1] - input.start[1])
    if (len < 0.5) {
      refuse('invalid_section_cut', 'Section cut length must be at least 0.5 meters.')
    }
    const id = deterministicId('docsec', nodes)
    const label = (input.label ?? 'A').toUpperCase()
    const sheetRef = input.sheetRef ?? 'A3.01'
    const node = {
      id,
      object: 'node',
      type: 'docs:section-cut',
      name: `Section Cut ${label}`,
      parentId: levelId,
      visible: true,
      metadata: {},
      position: [0, 0, 0],
      rotation: 0,
      start: input.start,
      end: input.end,
      label,
      sheetRef,
      lookDirection: input.lookDirection ?? 1,
      planeHeightM: 3.4,
      showCutPlane3D: true,
    } as unknown as AnyNode

    return {
      result: {
        summary: `Placed Section Cut ${label} (${len.toFixed(2)}m) targeting sheet ${sheetRef}.`,
        nodeId: id,
        label,
        sheetRef,
      },
      changes: {
        create: [{ node, parentId: levelId }],
      },
    }
  },

  docs_place_callout_note: (
    nodes: SceneNodes,
    input: {
      levelId?: string
      position: [number, number, number]
      targetPosition?: [number, number]
      code?: string
      text: string
      discipline?: SheetDiscipline
    },
    ctx: AgentContext,
  ) => {
    const levelId = resolveLevelId(nodes, input.levelId, ctx)
    if (!levelId) {
      refuse('level_not_found', 'No building level found in scene to host the callout note.')
    }
    const existingNotes = Object.values(nodes).filter(
      (n) => Boolean(n && (n as { type?: string }).type === 'docs:callout-note'),
    ) as Array<{ code?: unknown }>
    const usedCodes = new Set<string>()
    let maxExistingKn = existingNotes.length
    for (const cn of existingNotes) {
      if (typeof cn.code === 'string' && cn.code.trim().length > 0) {
        const trimmed = cn.code.trim()
        usedCodes.add(trimmed.toUpperCase())
        const m = /^KN-(\d+)$/i.exec(trimmed)
        if (m) {
          const parsed = Number.parseInt(m[1]!, 10)
          if (Number.isFinite(parsed) && parsed > maxExistingKn) {
            maxExistingKn = parsed
          }
        }
      }
    }
    let nextKn = maxExistingKn + 1
    let autoCode = `KN-${String(nextKn).padStart(2, '0')}`
    while (usedCodes.has(autoCode.toUpperCase())) {
      nextKn += 1
      autoCode = `KN-${String(nextKn).padStart(2, '0')}`
    }
    const code = input.code ?? autoCode
    const targetPosition: [number, number] = input.targetPosition ?? [
      Number((input.position[0] + 1.1).toFixed(3)),
      Number((input.position[2] - 1.1).toFixed(3)),
    ]
    const id = deterministicId('docnote', nodes)
    const node = {
      id,
      object: 'node',
      type: 'docs:callout-note',
      name: `${code}: ${input.text.slice(0, 28)}`,
      parentId: levelId,
      visible: true,
      metadata: {},
      position: input.position,
      rotation: 0,
      targetPosition,
      code,
      text: input.text,
      discipline: input.discipline ?? 'A',
      showMarker3D: true,
    } as unknown as AnyNode

    return {
      result: {
        summary: `Placed architectural keynote ${code} ("${input.text}") on level ${levelId}.`,
        nodeId: id,
        code,
      },
      changes: {
        create: [{ node, parentId: levelId }],
      },
    }
  },

  docs_compile_sheet_set: (
    nodes: SceneNodes,
    input: { unitSystem?: UnitSystem; paperSize?: PaperSizeId; scalePreset?: ScalePresetId },
    _ctx: AgentContext,
  ) => {
    const compiled = compileDocumentSet(asRecord(nodes), {
      ...(input.unitSystem ? { unitSystem: input.unitSystem } : {}),
      ...(input.paperSize ? { paperSize: input.paperSize } : {}),
      ...(input.scalePreset ? { scalePreset: input.scalePreset } : {}),
    })

    return {
      result: {
        summary: `Compiled ${compiled.sheets.length} architectural draft sheets (${compiled.sheetIndex.map((s) => s.sheetId).join(', ')}); readiness score ${compiled.audit.scorePct}%.`,
        projectName: compiled.model.config.projectName,
        paperSize: compiled.model.config.paperSize,
        unitSystem: compiled.model.config.unitSystem,
        sheetCount: compiled.sheets.length,
        sheetIndex: compiled.sheetIndex,
        detectedPlugins: compiled.model.detectedPlugins,
        totalGrossAreaM2: Number(compiled.model.totalGrossAreaM2.toFixed(2)),
        totalConditionedAreaM2: Number(compiled.model.totalConditionedAreaM2.toFixed(2)),
        doorCount: compiled.schedules.doors.length,
        windowCount: compiled.schedules.windows.length,
        roomCount: compiled.schedules.rooms.length,
        skuCount: compiled.schedules.skus.length,
        audit: compiled.audit,
      },
      changes: {},
    }
  },

  docs_export_sheet: (
    nodes: SceneNodes,
    input: {
      format: 'svg' | 'pdf' | 'dxf' | 'ifc' | 'schedules-csv'
      sheetId?: string
      theme?: PlotTheme
      unitSystem?: UnitSystem
      paperSize?: PaperSizeId
      scalePreset?: ScalePresetId
      hiddenLayers?: readonly string[]
      includeStructural?: boolean
      includeMep?: boolean
      includeFurnishings?: boolean
    },
    _ctx: AgentContext,
  ) => {
    const rawNodes = asRecord(nodes)

    if (input.format === 'ifc') {
      const cfg = resolveDocumentConfig(rawNodes)
      const prjSlugIfc = sanitizeFilenameSlug(cfg.projectNumber || cfg.projectName, 'project')
      const ifcRes = exportSceneToIfc4(rawNodes as Record<string, Record<string, unknown>>, {
        projectName: cfg.projectName || 'Pascal BIM Project',
        siteAddress: cfg.projectAddress || '',
        author: cfg.designerName || 'Pascal BIM',
        ...(typeof input.includeStructural === 'boolean' ? { includeStructural: input.includeStructural } : {}),
        ...(typeof input.includeMep === 'boolean' ? { includeMep: input.includeMep } : {}),
        ...(typeof input.includeFurnishings === 'boolean' ? { includeFurnishings: input.includeFurnishings } : {}),
      })
      const byteLength = utf8ByteLength(ifcRes.ifc)
      return {
        result: {
          summary: `Exported Revit-ready IFC4 3D BIM (${ifcRes.stats.entityCount} STEP entities, ${byteLength} bytes).`,
          format: 'ifc' as const,
          filename: `${prjSlugIfc}.ifc`,
          byteLength,
          stats: ifcRes.stats,
          content: ifcRes.ifc,
        },
        changes: {},
      }
    }

    const compiled = compileDocumentSet(rawNodes, {
      ...(input.unitSystem ? { unitSystem: input.unitSystem } : {}),
      ...(input.paperSize ? { paperSize: input.paperSize } : {}),
      ...(input.scalePreset ? { scalePreset: input.scalePreset } : {}),
    })

    if (compiled.sheets.length === 0) {
      refuse('empty_sheet_set', 'No sheets were generated from the current scene.')
    }

    const prjSlug = sanitizeFilenameSlug(compiled.model.config.projectNumber, 'project')
    const hiddenSet =
      input.hiddenLayers && input.hiddenLayers.length > 0
        ? new Set(input.hiddenLayers as CadLayerId[])
        : undefined

    if (input.format === 'schedules-csv') {
      const csv = formatSchedulesCsv(compiled.schedules, compiled.model.config.unitSystem)
      const byteLength = utf8ByteLength(csv)
      return {
        result: {
          summary: `Exported architectural schedules CSV (${byteLength} bytes).`,
          format: 'schedules-csv' as const,
          filename: `${prjSlug}-schedules.csv`,
          byteLength,
          content: csv,
        },
        changes: {},
      }
    }

    if (input.format === 'pdf') {
      const targetSheets = input.sheetId
        ? compiled.sheets.filter((s) => s.sheetId === input.sheetId)
        : compiled.sheets
      if (targetSheets.length === 0) {
        refuse('sheet_not_found', `Sheet "${input.sheetId}" not found in compiled sheet set.`)
      }
      const singleSheetSlug = input.sheetId
        ? sanitizeFilenameSlug(targetSheets[0]!.sheetId, 'sheet')
        : null
      const pdfFilename = singleSheetSlug
        ? `${prjSlug}-${singleSheetSlug}.pdf`
        : `${prjSlug}-arch-draft-set.pdf`
      const pdfBytes = exportDocumentSetPdf(targetSheets, {
        theme: input.theme ?? 'plot-white',
        ...(hiddenSet ? { hiddenLayers: hiddenSet } : {}),
        title: `${compiled.model.config.projectName} - Architectural Draft Set`,
        author: compiled.model.config.designerName,
      })
      return {
        result: {
          summary: `Exported ${targetSheets.length}-page Vector PDF (${pdfBytes.byteLength.toLocaleString('en-US')} bytes, ${compiled.model.config.paperSize}).`,
          format: 'pdf' as const,
          filename: pdfFilename,
          pageCount: targetSheets.length,
          byteLength: pdfBytes.byteLength,
          base64: uint8ToBase64(pdfBytes),
        },
        changes: {},
      }
    }

    const sheet = input.sheetId
      ? compiled.sheets.find((s) => s.sheetId === input.sheetId)
      : compiled.sheets[0]
    if (!sheet) {
      refuse('sheet_not_found', `Sheet "${input.sheetId}" not found in compiled sheet set.`)
    }

    const sheetSlug = sanitizeFilenameSlug(sheet.sheetId, 'sheet')

    if (input.format === 'svg') {
      const svg = renderSheetSvg(sheet, {
        theme: input.theme ?? 'plot-white',
        ...(hiddenSet ? { hiddenLayers: hiddenSet } : {}),
      })
      const byteLength = utf8ByteLength(svg)
      return {
        result: {
          summary: `Exported sheet ${sheet.sheetId} (${sheet.title}) as standalone SVG (${byteLength.toLocaleString('en-US')} bytes).`,
          format: 'svg' as const,
          sheetId: sheet.sheetId,
          filename: `${sheetSlug}.svg`,
          byteLength,
          content: svg,
        },
        changes: {},
      }
    }

    const dxf = exportSheetDxf(sheet, hiddenSet ? { hiddenLayers: hiddenSet } : undefined)
    const byteLength = utf8ByteLength(dxf)
    const visibleLayerCount = hiddenSet
      ? sheet.layersUsed.filter((l) => !hiddenSet.has(l)).length
      : sheet.layersUsed.length
    return {
      result: {
        summary: `Exported sheet ${sheet.sheetId} (${sheet.title}) as Layered AutoCAD DXF R12 (${byteLength.toLocaleString('en-US')} bytes, ${visibleLayerCount} AIA layers).`,
        format: 'dxf' as const,
        sheetId: sheet.sheetId,
        filename: `${sheetSlug}.dxf`,
        byteLength,
        layerCount: visibleLayerCount,
        content: dxf,
      },
      changes: {},
    }
  },

  docs_audit_readiness: (
    nodes: SceneNodes,
    input: { unitSystem?: UnitSystem },
    _ctx: AgentContext,
  ) => {
    const compiled = compileDocumentSet(asRecord(nodes), {
      ...(input.unitSystem ? { unitSystem: input.unitSystem } : {}),
    })
    return {
      result: {
        summary: `Document readiness score: ${compiled.audit.scorePct}% (${compiled.audit.errorCount} errors, ${compiled.audit.warningCount} warnings, ${compiled.audit.infoCount} info).`,
        audit: compiled.audit,
        draftingAudit: compiled.draftingAudit,
        detectedPlugins: compiled.model.detectedPlugins,
      },
      changes: {},
    }
  },

  docs_add_revision: (
    nodes: SceneNodes,
    input: { rev?: string; date?: string; description: string; by?: string },
    ctx: AgentContext,
  ) => {
    const record = asRecord(nodes)
    const existingSet = Object.values(record).find((n) => n && n.type === 'docs:sheet-set')
    const model = extractBuildingModel(record)
    const rawSetRevs =
      existingSet && Array.isArray((existingSet as Record<string, unknown>).revisions)
        ? ((existingSet as Record<string, unknown>).revisions as unknown[])
            .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
            .map((r, idx) => ({
              rev: typeof r.rev === 'string' && r.rev.trim() ? r.rev.trim() : String(idx),
              date: typeof r.date === 'string' && r.date.trim() ? r.date.trim() : model.config.issueDate,
              description:
                typeof r.description === 'string' && r.description.trim()
                  ? r.description.trim()
                  : 'Preliminary Issue',
              by: typeof r.by === 'string' && r.by.trim() ? r.by.trim() : 'PASCAL',
            }))
        : null
    const baseRevisions = rawSetRevs && rawSetRevs.length > 0 ? rawSetRevs : [...model.config.revisions]
    const existingRevs = new Set(baseRevisions.map((r) => r.rev))
    // Compute collision-free next numeric revision (`BUG-20`)
    let nextNum = 0
    for (const r of baseRevisions) {
      const parsed = Number.parseInt(r.rev, 10)
      if (Number.isFinite(parsed) && parsed >= nextNum) nextNum = parsed + 1
    }
    while (existingRevs.has(String(nextNum))) nextNum += 1
    const explicitRev = input.rev?.trim()
    if (explicitRev && existingRevs.has(explicitRev)) {
      refuse('duplicate_revision', `Revision #${explicitRev} already exists in the title-block revision log.`)
    }
    const nextRevNum = explicitRev || String(nextNum)
    const entry: RevisionEntry = {
      rev: nextRevNum,
      date: input.date?.trim() || model.config.issueDate,
      description: input.description.trim(),
      by: input.by?.trim() || 'PASCAL',
    }
    const nextRevisions = [...baseRevisions, entry]

    if (existingSet) {
      return {
        result: {
          summary: `Added Revision #${entry.rev} ("${entry.description}") to sheet set title block.`,
          revision: entry,
          totalRevisions: nextRevisions.length,
        },
        changes: {
          update: [
            {
              id: existingSet.id,
              data: { visible: true, revisions: nextRevisions } as unknown as Partial<AnyNode>,
            },
          ],
        },
      }
    }

    const levelId = resolveLevelId(nodes, undefined, ctx)
    if (!levelId) {
      refuse('level_not_found', 'No building level found in scene to host the sheet set.')
    }
    const sheetSetId = deterministicId('docset', nodes)
    // Explicitly omit non-schema `disclaimerText` when creating `docs:sheet-set` (`BUG-20`)
    const { disclaimerText: _omitted, ...schemaConfig } = model.config
    return {
      result: {
        summary: `Created sheet set and logged Revision #${entry.rev} ("${entry.description}").`,
        revision: entry,
        totalRevisions: nextRevisions.length,
      },
      changes: {
        create: [
          {
            parentId: levelId,
            node: {
              id: sheetSetId,
              object: 'node',
              type: 'docs:sheet-set',
              name: 'Architectural Sheet Set',
              parentId: levelId,
              visible: true,
              metadata: {},
              position: [0, 0, 0],
              rotation: 0,
              ...schemaConfig,
              revisions: nextRevisions,
              showMarker3D: false,
            } as unknown as AnyNode,
          },
        ],
      },
    }
  },

  docs_import_ifc: (
    nodes: SceneNodes,
    input: {
      ifcContent: string
      mode?: 'merge' | 'replace'
      targetSiteId?: string
      includeStructural?: boolean
      includeMep?: boolean
      includeFurnishings?: boolean
      initSheetSet?: boolean
      offsetXZ?: [number, number]
    },
    _ctx: AgentContext,
  ) => {
    const mode = input.mode ?? 'merge'
    const existingRecord = asRecord(nodes)
    let existingSiteNode: SceneNodeLike | undefined
    if (input.targetSiteId) {
      const candidate = Object.hasOwn(existingRecord, input.targetSiteId)
        ? existingRecord[input.targetSiteId]
        : undefined
      if (!candidate || candidate.type !== 'site') {
        refuse('invalid_target_site', `Target site "${input.targetSiteId}" does not exist or is not a site node.`)
      }
      existingSiteNode = candidate
    } else {
      existingSiteNode = Object.values(existingRecord).find((n) => n && n.type === 'site')
    }

    const existingIds = new Set<string>(Object.keys(existingRecord))
    const survivingIds = new Set<string>(existingIds)
    const deleteIds: string[] = []
    if (mode === 'replace') {
      for (const n of Object.values(existingRecord)) {
        if (!n || typeof n !== 'object') continue
        if (existingSiteNode && n.id === existingSiteNode.id) continue
        // Only delete top-level children under the target site (or root nodes without a site);
        // Pascal's `deleteNodes` removes each node along with all descendants.
        const pid = typeof n.parentId === 'string' ? n.parentId : null
        if ((existingSiteNode && pid === existingSiteNode.id) || (!existingSiteNode && !pid)) {
          deleteIds.push(n.id)
        }
      }
      // Track surviving IDs separately from all pre-op `existingIds` so newly created nodes never
      // collide with `changes.delete` IDs regardless of host `create`/`delete` application order.
      const removedTreeIds = new Set<string>(deleteIds)
      let grew = true
      while (grew) {
        grew = false
        for (const n of Object.values(existingRecord)) {
          if (!n || typeof n !== 'object' || removedTreeIds.has(n.id)) continue
          if (typeof n.parentId === 'string' && removedTreeIds.has(n.parentId)) {
            removedTreeIds.add(n.id)
            grew = true
          }
        }
      }
      for (const id of removedTreeIds) {
        survivingIds.delete(id)
      }
    }

    let imported: ReturnType<typeof importIfc4ToScene>
    try {
      imported = importIfc4ToScene(input.ifcContent, {
        existingIds,
        ...(existingSiteNode ? { targetSiteId: existingSiteNode.id } : {}),
        ...(typeof input.includeStructural === 'boolean' ? { includeStructural: input.includeStructural } : {}),
        ...(typeof input.includeMep === 'boolean' ? { includeMep: input.includeMep } : {}),
        ...(typeof input.includeFurnishings === 'boolean' ? { includeFurnishings: input.includeFurnishings } : {}),
        ...(input.offsetXZ ? { offsetXZ: input.offsetXZ } : {}),
      })
    } catch (err) {
      refuse('invalid_ifc', err instanceof Error ? err.message : String(err))
    }

    if (imported.entries.length === 0 || imported.stats.entityCount === 0) {
      refuse('empty_ifc', 'IFC file contained no importable scene entities.')
    }

    // Clear `children` on each node passed to `changes.create` so Pascal's `createNodes` links
    // parent->child edges once without duplicating child IDs.
    const creates: Array<{ node: AnyNode; parentId?: string }> = imported.entries.map((entry) => {
      const cleanNode = Array.isArray(entry.node.children)
        ? { ...entry.node, children: [] }
        : { ...entry.node }
      return {
        node: cleanNode as unknown as AnyNode,
        ...(entry.parentId ? { parentId: entry.parentId } : {}),
      }
    })

    let sheetSetId: string | null =
      [...survivingIds].find(
        (id) =>
          Object.hasOwn(existingRecord, id) &&
          existingRecord[id]?.type === 'docs:sheet-set' &&
          existingRecord[id]?.visible !== false,
      ) ?? null
    if (input.initSheetSet && !sheetSetId && imported.levelIds.length > 0) {
      const hostLevelId = imported.levelIds[0]!
      const allIds = new Set<string>([...existingIds, ...Object.keys(imported.nodes)])
      let idx = 1
      while (allIds.has(`docset_${idx}`)) idx += 1
      sheetSetId = `docset_${idx}`
      const baseCfg = resolveDocumentConfig({})
      const { disclaimerText: _omitted, ...schemaCfg } = baseCfg
      creates.push({
        parentId: hostLevelId,
        node: {
          id: sheetSetId,
          object: 'node',
          type: 'docs:sheet-set',
          name: 'Architectural Sheet Set',
          parentId: hostLevelId,
          visible: true,
          metadata: {},
          position: [0, 0, 0],
          rotation: 0,
          ...schemaCfg,
          projectName: imported.projectInfo.projectName || schemaCfg.projectName,
          projectAddress: imported.projectInfo.siteAddress || schemaCfg.projectAddress,
          designerName: imported.projectInfo.author || schemaCfg.designerName,
          showMarker3D: false,
        } as unknown as AnyNode,
      })
    }

    const s = imported.stats
    return {
      result: {
        summary: `Imported ${imported.schema} "${imported.projectInfo.projectName}" (${creates.length} nodes: ${s.buildings} bldg, ${s.levels} lvl, ${s.walls} walls, ${s.doors} doors, ${s.windows} windows, ${s.slabs} slabs, ${s.zones} rooms, ${s.roofs} roofs).`,
        format: 'ifc' as const,
        mode,
        schema: imported.schema,
        projectInfo: imported.projectInfo,
        createdNodeCount: creates.length,
        deletedRootCount: deleteIds.length,
        buildingIds: imported.buildingIds,
        levelIds: imported.levelIds,
        ...(sheetSetId ? { sheetSetId } : {}),
        stats: imported.stats,
        warnings: imported.warnings,
      },
      changes: {
        ...(deleteIds.length > 0 ? { delete: deleteIds } : {}),
        create: creates,
      },
    }
  },
  ...blueprintsAgentOperations,
} satisfies AgentOperations

export default docsAgentOperations
