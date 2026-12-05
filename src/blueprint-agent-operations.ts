/**
 * Pure Headless Agent Operations (`@kruschdev/pascal-plugin-blueprints/agent-operations`).
 * Runs identically in Pascal MCP server, headless Bun/Node pipelines, or live browser editor
 * in a single undoable transaction (`DECISIONS.md` E-016 & E-018).
 * Strictly zero `three`, `react`, `@pascal-app/viewer`, `@pascal-app/editor`, `node:*`, or `bun:*` imports.
 */

import {
  type AnyNode,
  BuildingNode,
  CeilingNode,
  DoorNode,
  FenceNode,
  LevelNode,
  RoofNode,
  RoofSegmentNode,
  SiteNode,
  SlabNode,
  StairNode,
  StairSegmentNode,
  WallNode,
  WindowNode,
  ZoneNode,
} from '@pascal-app/core'
import type { AgentContext, AgentOperations, SceneNodes } from '@pascal-app/core/agent-operations'
import { refuse } from '@pascal-app/core/agent-tools'
import {
  type AffineMatrix3x3,
  type BlueprintSpec,
  type StandardArchitecturalScaleKey,
  auditBlueprintSpec,
  buildVisionExtractionPrompt,
  calibrateBlueprintScale,
  calibrateFromAffineTransform,
  calibrateFromSheetScale,
  compileBlueprintToPascal,
  computeUnderlayWorldSize,
  isSafeTextureUrl,
  normalizeScaleKey,
  parseDesignDeckFinishTable,
  parseDoorScheduleTable,
  parseDxfToBlueprintSpec,
  parseWindowScheduleTable,
  parseBlueprintLockList,
  diffBlueprintSpecs,
  resolveGeometryUnderlayUrl,
} from './ingest'

function isUnderlayType(type: unknown): boolean {
  return type === 'docs:blueprint-underlay' || type === 'blueprints:underlay'
}

function findTargetLevelId(nodes: SceneNodes, requested?: string, activeLevelId?: string | null): string | null {
  if (requested !== undefined) {
    return nodes[requested]?.type === 'level' ? requested : null
  }
  if (activeLevelId && nodes[activeLevelId]?.type === 'level') return activeLevelId
  const firstLvl = Object.values(nodes).find((n) => n?.type === 'level')
  return firstLvl ? firstLvl.id : null
}

function findSiteId(nodes: SceneNodes): string | null {
  const site = Object.values(nodes).find((n) => n?.type === 'site')
  return site ? site.id : null
}

function validateCompiledNode(raw: Record<string, unknown>): AnyNode {
  switch (raw.type) {
    case 'site':
      return SiteNode.parse(raw) as unknown as AnyNode
    case 'building':
      return BuildingNode.parse(raw) as unknown as AnyNode
    case 'level':
      return LevelNode.parse(raw) as unknown as AnyNode
    case 'wall':
      return WallNode.parse(raw) as unknown as AnyNode
    case 'door':
      return DoorNode.parse(raw) as unknown as AnyNode
    case 'window':
      return WindowNode.parse(raw) as unknown as AnyNode
    case 'slab':
      return SlabNode.parse(raw) as unknown as AnyNode
    case 'ceiling':
      return CeilingNode.parse(raw) as unknown as AnyNode
    case 'roof':
      return RoofNode.parse(raw) as unknown as AnyNode
    case 'roof-segment':
      return RoofSegmentNode.parse(raw) as unknown as AnyNode
    case 'stair':
      return StairNode.parse(raw) as unknown as AnyNode
    case 'stair-segment':
      return StairSegmentNode.parse(raw) as unknown as AnyNode
    case 'zone':
      return ZoneNode.parse(raw) as unknown as AnyNode
    case 'fence':
      return FenceNode.parse(raw) as unknown as AnyNode
    default:
      throw new Error(`Unsupported compiled Pascal node type "${String(raw.type)}"`)
  }
}

export const blueprintsAgentOperations = {
  blueprint_place_underlay: (
    nodes: SceneNodes,
    input: {
      levelId?: string
      sheetId?: string
      sheetTitle?: string
      sheetKind?: string
      widthM?: number
      depthM?: number
      position?: [number, number, number]
      rotationRad?: number
      opacity?: number
      scaleLabel?: string
      metersPerPixel?: number
      imageUrl?: string
      rawImageUrl?: string
      displayImageUrl?: string
      cutHeightY?: number
    },
    ctx?: AgentContext,
  ) => {
    if (input.levelId !== undefined && nodes[input.levelId]?.type !== 'level') {
      return refuse(
        'invalid_level',
        `Explicit levelId "${input.levelId}" was not found or is not a level node.`,
      )
    }

    const levelId = findTargetLevelId(
      nodes,
      input.levelId,
      (ctx as { activeLevelId?: string | null } | undefined)?.activeLevelId,
    )
    if (!levelId) {
      return refuse('missing_level', 'No target level found in scene. Add a building/level first or pass a valid levelId.')
    }

    const explicitImageUrl = input.imageUrl?.trim() ?? ''
    const rawUrl = input.rawImageUrl?.trim() ?? ''
    const displayUrl = input.displayImageUrl?.trim() ?? ''
    if (explicitImageUrl !== '' && !isSafeTextureUrl(explicitImageUrl)) {
      return refuse(
        'unsafe_image_url',
        'Underlay imageUrl must be https:, localhost http:, a safe root-relative path (/...), or a valid PNG/JPEG/WebP base64 data URI.',
      )
    }
    if (rawUrl !== '' && !isSafeTextureUrl(rawUrl)) {
      return refuse(
        'unsafe_image_url',
        'Underlay rawImageUrl must be https:, localhost http:, a safe root-relative path (/...), or a valid PNG/JPEG/WebP base64 data URI.',
      )
    }
    if (displayUrl !== '' && !isSafeTextureUrl(displayUrl)) {
      return refuse(
        'unsafe_image_url',
        'Underlay displayImageUrl must be https:, localhost http:, a safe root-relative path (/...), or a valid PNG/JPEG/WebP base64 data URI.',
      )
    }
    if (input.cutHeightY !== undefined && (typeof input.cutHeightY !== 'number' || !Number.isFinite(input.cutHeightY))) {
      return refuse('invalid_input', 'cutHeightY must be a finite number.')
    }
    const widthM = input.widthM ?? 18
    const depthM = input.depthM ?? 12
    const opacity = input.opacity ?? 0.65
    const rotation = input.rotationRad ?? 0
    const position = input.position ?? ([0, 0.015, 0] as [number, number, number])
    if (typeof widthM !== 'number' || !Number.isFinite(widthM) || widthM <= 0 || widthM > 2000) {
      return refuse('invalid_input', 'widthM must be a finite number in (0, 2000].')
    }
    if (typeof depthM !== 'number' || !Number.isFinite(depthM) || depthM <= 0 || depthM > 2000) {
      return refuse('invalid_input', 'depthM must be a finite number in (0, 2000].')
    }
    if (typeof opacity !== 'number' || !Number.isFinite(opacity) || opacity < 0.05 || opacity > 1) {
      return refuse('invalid_input', 'opacity must be a finite number in [0.05, 1].')
    }
    if (typeof rotation !== 'number' || !Number.isFinite(rotation)) {
      return refuse('invalid_input', 'rotationRad must be a finite number.')
    }
    if (!Array.isArray(position) || position.length !== 3 || !position.every((n) => typeof n === 'number' && Number.isFinite(n))) {
      return refuse('invalid_input', 'position must be a finite [x, y, z] tuple.')
    }
    // Prefer geometry-exact rawImageUrl over decorative displayImageUrl for tracing alignment
    const resolvedImageUrl = rawUrl || explicitImageUrl || displayUrl

    const scaleLabel = input.scaleLabel ?? '1/4" = 1\'-0"'
    const matchedScaleKey = normalizeScaleKey(scaleLabel)
    const derivedMpp =
      input.metersPerPixel && Number.isFinite(input.metersPerPixel) && input.metersPerPixel > 0
        ? input.metersPerPixel
        : matchedScaleKey
          ? calibrateFromSheetScale({ scaleKey: matchedScaleKey, renderDpi: 150 }).metersPerPixel
          : 0.008128

    let idx = 1
    while (nodes[`bpul_${idx}`]) idx++
    const id = `bpul_${idx}`
    const underlayMeta: Record<string, unknown> = {}
    if (rawUrl) underlayMeta.rawImageUrl = rawUrl
    if (displayUrl) underlayMeta.displayImageUrl = displayUrl
    if (input.cutHeightY !== undefined) underlayMeta.cutHeightY = input.cutHeightY
    const node = {
      object: 'node',
      id,
      type: 'docs:blueprint-underlay',
      name: `${input.sheetId ?? 'A1.0'} — ${input.sheetTitle ?? 'Floor Plan Underlay'}`,
      parentId: levelId,
      visible: true,
      metadata: underlayMeta,
      sheetId: input.sheetId ?? 'A1.0',
      sheetTitle: input.sheetTitle ?? 'Floor Plan Underlay',
      sheetKind: input.sheetKind ?? 'floor-plan',
      position,
      rotation,
      widthM,
      depthM,
      opacity,
      locked: false,
      scaleLabel,
      metersPerPixel: derivedMpp,
      imageUrl: resolvedImageUrl,
      notes: '',
    } as unknown as AnyNode

    return {
      result: {
        underlayId: id,
        levelId,
        widthM,
        depthM,
        scaleLabel,
        metersPerPixel: derivedMpp,
        imageUrl: resolvedImageUrl,
      },
      changes: {
        create: [{ node, parentId: levelId }],
      },
    }
  },

  blueprint_calibrate_scale: (
    nodes: SceneNodes,
    input: {
      underlayNodeId?: string
      pointAPx?: [number, number]
      pointBPx?: [number, number]
      realDistance?: string | number
      scaleKey?: StandardArchitecturalScaleKey
      renderDpi?: number
      worldXZFromPixel?: AffineMatrix3x3
      pixelFromWorldXZ?: AffineMatrix3x3
      pixelCenterOffset?: 0 | 0.5
      cutHeightY?: number
      rawImageUrl?: string
      displayImageUrl?: string
      imageWidthPx?: number
      imageHeightPx?: number
    },
    _ctx?: AgentContext,
  ) => {
    if (
      input.underlayNodeId !== undefined &&
      !isUnderlayType(nodes[input.underlayNodeId]?.type)
    ) {
      return refuse(
        'invalid_underlay',
        `Node "${input.underlayNodeId}" was not found or is not a docs:blueprint-underlay node.`,
      )
    }

    const rawUrl = input.rawImageUrl?.trim() ?? ''
    const displayUrl = input.displayImageUrl?.trim() ?? ''
    if (rawUrl && !isSafeTextureUrl(rawUrl)) {
      return refuse(
        'unsafe_image_url',
        'Underlay rawImageUrl must be an https: URL, localhost http: URL, relative path, or raster image data URI.',
      )
    }
    if (displayUrl && !isSafeTextureUrl(displayUrl)) {
      return refuse(
        'unsafe_image_url',
        'Underlay displayImageUrl must be an https: URL, localhost http: URL, relative path, or raster image data URI.',
      )
    }
    if (input.cutHeightY !== undefined && (typeof input.cutHeightY !== 'number' || !Number.isFinite(input.cutHeightY))) {
      return refuse('invalid_input', 'cutHeightY must be a finite number.')
    }

    let cal
    try {
      if (input.worldXZFromPixel) {
        cal = calibrateFromAffineTransform({
          worldXZFromPixel: input.worldXZFromPixel,
          pixelFromWorldXZ: input.pixelFromWorldXZ,
          pixelCenterOffset: input.pixelCenterOffset,
          cutHeightY: input.cutHeightY,
          rawImageUrl: rawUrl || undefined,
          displayImageUrl: displayUrl || undefined,
        })
      } else if (input.pointAPx && input.pointBPx && input.realDistance !== undefined) {
        cal = {
          ...calibrateBlueprintScale({
            pointAPx: input.pointAPx,
            pointBPx: input.pointBPx,
            realDistance: input.realDistance,
          }),
          ...(input.cutHeightY !== undefined ? { cutHeightY: input.cutHeightY } : {}),
          ...(rawUrl ? { rawImageUrl: rawUrl } : {}),
          ...(displayUrl ? { displayImageUrl: displayUrl } : {}),
        }
      } else if (input.scaleKey && input.renderDpi) {
        cal = {
          ...calibrateFromSheetScale({
            scaleKey: input.scaleKey,
            renderDpi: input.renderDpi,
          }),
          ...(input.cutHeightY !== undefined ? { cutHeightY: input.cutHeightY } : {}),
          ...(rawUrl ? { rawImageUrl: rawUrl } : {}),
          ...(displayUrl ? { displayImageUrl: displayUrl } : {}),
        }
      } else {
        return refuse(
          'invalid_input',
          'Provide either worldXZFromPixel, (pointAPx, pointBPx, realDistance), or (scaleKey, renderDpi).',
        )
      }
    } catch (err) {
      return refuse('calibration_error', err instanceof Error ? err.message : String(err))
    }

    let sized = null
    try {
      sized =
        input.imageWidthPx !== undefined && input.imageHeightPx !== undefined
          ? computeUnderlayWorldSize(input.imageWidthPx, input.imageHeightPx, cal)
          : null
    } catch (err) {
      return refuse('calibration_error', err instanceof Error ? err.message : String(err))
    }
    if (sized && (sized.widthM > 2000 || sized.depthM > 2000)) {
      return refuse(
        'invalid_input',
        `Computed underlay world size (${sized.widthM}m x ${sized.depthM}m) exceeds maximum 2000m bound.`,
      )
    }

    const geometryUnderlayUrl = resolveGeometryUnderlayUrl(cal)
    if (input.underlayNodeId) {
      const existingNode = nodes[input.underlayNodeId] as { metadata?: Record<string, unknown> } | undefined
      const existingMeta =
        existingNode?.metadata && typeof existingNode.metadata === 'object' && !Array.isArray(existingNode.metadata)
          ? existingNode.metadata
          : {}
      const hasMetaUpdates = Boolean(rawUrl || displayUrl || input.cutHeightY !== undefined)
      const nextMetadata = hasMetaUpdates
        ? {
            ...existingMeta,
            ...(rawUrl ? { rawImageUrl: rawUrl } : {}),
            ...(displayUrl ? { displayImageUrl: displayUrl } : {}),
            ...(input.cutHeightY !== undefined ? { cutHeightY: input.cutHeightY } : {}),
          }
        : undefined
      return {
        result: {
          calibration: cal,
          worldSize: sized,
          geometryUnderlayUrl,
          updatedNodeId: input.underlayNodeId,
        },
        changes: {
          update: [
            {
              id: input.underlayNodeId,
              data: {
                metersPerPixel: cal.metersPerPixel,
                scaleLabel: cal.scaleLabel,
                ...(sized ? { widthM: sized.widthM, depthM: sized.depthM } : {}),
                ...(geometryUnderlayUrl ? { imageUrl: geometryUnderlayUrl } : {}),
                ...(nextMetadata ? { metadata: nextMetadata } : {}),
              } as unknown as Partial<AnyNode>,
            },
          ],
        },
      }
    }

    return {
      result: { calibration: cal, worldSize: sized, geometryUnderlayUrl },
    }
  },

  blueprint_parse_dxf: (
    _nodes: SceneNodes,
    input: {
      dxfText: string
      projectName?: string
      levelName?: string
      dxfUnits?: 'meters' | 'millimeters' | 'centimeters' | 'feet' | 'inches'
      paperScaleFactor?: number
      wallHeightM?: number
      stackHeightM?: number
    },
    _ctx?: AgentContext,
  ) => {
    try {
      if (typeof input.dxfText !== 'string' || !input.dxfText.trim()) {
        return refuse('dxf_parse_error', 'DXF input text is empty.')
      }
      const parsed = parseDxfToBlueprintSpec(input.dxfText, input)
      const audit = auditBlueprintSpec(parsed.spec)
      return {
        result: {
          summary: parsed.summary,
          audit,
          spec: parsed.spec,
        },
      }
    } catch (err) {
      return refuse('dxf_parse_error', err instanceof Error ? err.message : String(err))
    }
  },

  blueprint_parse_schedules: (
    _nodes: SceneNodes,
    input: {
      doorScheduleText?: string
      windowScheduleText?: string
      finishScheduleText?: string
    },
    _ctx?: AgentContext,
  ) => {
    const doors = input.doorScheduleText ? parseDoorScheduleTable(input.doorScheduleText) : []
    const windows = input.windowScheduleText ? parseWindowScheduleTable(input.windowScheduleText) : []
    const finishes = input.finishScheduleText ? parseDesignDeckFinishTable(input.finishScheduleText) : {}
    return {
      result: {
        doorCount: doors.length,
        windowCount: windows.length,
        roomFinishCount: Object.keys(finishes).length,
        doors,
        windows,
        finishes,
      },
    }
  },

  blueprint_audit_spec: (_nodes: SceneNodes, input: { spec: BlueprintSpec }, _ctx?: AgentContext) => {
    const report = auditBlueprintSpec(input.spec)
    return { result: report }
  },

  blueprint_compile_scene: (
    nodes: SceneNodes,
    input: {
      spec: BlueprintSpec
      slugPrefix?: string
      snapToleranceM?: number
      replaceExistingGeometry?: boolean
    },
    _ctx?: AgentContext,
  ) => {
    const audit = auditBlueprintSpec(input.spec)
    if (!audit.ok) {
      return refuse(
        'audit_failed',
        `BlueprintSpec failed pre-compile audit with ${audit.errorCount} error(s): ${audit.findings
          .filter((f) => f.severity === 'error')
          .map((f) => `[${f.code}] ${f.message}`)
          .join('; ')}`,
      )
    }

    const baseClean =
      (input.slugPrefix ?? input.spec.projectName)
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '') || 'bp'

    let compiled: ReturnType<typeof compileBlueprintToPascal>
    try {
      compiled = compileBlueprintToPascal(input.spec, {
        slugPrefix: input.slugPrefix,
        snapToleranceM: input.snapToleranceM,
      })
    } catch (err) {
      return refuse('compile_error', err instanceof Error ? err.message : String(err))
    }

    // Ensure minted non-site IDs never collide with existing scene nodes (protects additive
    // compiles when replaceExistingGeometry=false AND protects applyNodeChanges create-before-delete order)
    const hasNonSiteCollision = (candidate: ReturnType<typeof compileBlueprintToPascal>): boolean => {
      const candidateSiteId = candidate.rootNodeIds[0]
      for (const id of Object.keys(candidate.nodes)) {
        if (id === candidateSiteId) continue
        if (nodes[id]) return true
      }
      return false
    }

    let attempt = 2
    let prevSlug = baseClean.slice(0, 10)
    let prevKeySig = Object.keys(compiled.nodes).sort().join('\0')
    while (hasNonSiteCollision(compiled) && attempt < 1000) {
      const suffix = String(attempt++)
      const nextSlug = baseClean.slice(0, Math.max(1, 10 - suffix.length)) + suffix
      if (nextSlug === prevSlug) continue
      try {
        compiled = compileBlueprintToPascal(input.spec, {
          slugPrefix: nextSlug,
          snapToleranceM: input.snapToleranceM,
        })
      } catch (err) {
        return refuse('compile_error', err instanceof Error ? err.message : String(err))
      }
      const nextKeySig = Object.keys(compiled.nodes).sort().join('\0')
      if (nextKeySig === prevKeySig) break
      prevSlug = nextSlug
      prevKeySig = nextKeySig
    }
    if (hasNonSiteCollision(compiled)) {
      return refuse('id_collision', 'Could not mint collision-free node IDs for scene compilation.')
    }

    const existingSiteId = findSiteId(nodes)
    const compiledSiteId = compiled.rootNodeIds[0]!
    const targetSiteId = existingSiteId ?? compiledSiteId

    const preservedUnderlays: AnyNode[] = []
    const deleteIds: string[] = []
    if (input.replaceExistingGeometry) {
      for (const n of Object.values(nodes)) {
        if (!n || n.id === existingSiteId) continue
        if (isUnderlayType(n.type)) {
          preservedUnderlays.push(n)
          continue
        }
        deleteIds.push(n.id)
      }
    }

    // Emit nodes in topological parent-before-child order so Pascal scene store links cleanly
    const creates: Array<{ node: AnyNode; parentId?: string }> = []
    let firstCompiledLevelId: string | null = null
    const visited = new Set<string>()
    const enqueue = (id: string) => {
      if (visited.has(id)) return
      visited.add(id)
      const raw = compiled.nodes[id]
      if (!raw) return
      if (id === compiledSiteId && existingSiteId) {
        for (const childId of (raw.children as string[] | undefined) ?? []) enqueue(childId)
        return
      }
      const remappedParent = raw.parentId === compiledSiteId ? targetSiteId : (raw.parentId as string | null)
      const nodeForParse = {
        ...raw,
        parentId: remappedParent,
        children: [],
      }
      const parsed = validateCompiledNode(nodeForParse)
      if (parsed.type === 'level' && !firstCompiledLevelId) {
        firstCompiledLevelId = parsed.id
      }
      creates.push({ node: parsed, ...(remappedParent ? { parentId: remappedParent } : {}) })
      for (const childId of (raw.children as string[] | undefined) ?? []) enqueue(childId)
    }
    try {
      enqueue(compiledSiteId)
    } catch (err) {
      return refuse('compile_error', err instanceof Error ? err.message : String(err))
    }

    const compiledNodeCount = creates.length
    const updates: Array<{ id: string; data: Partial<AnyNode> }> = []

    // Preserve existing `blueprints:underlay` nodes across `replaceExistingGeometry: true`:
    // 1) Detach them from old parents in `updates` (so update->create->delete cascading never deletes them)
    // 2) Re-emit them in `creates` parented to `firstCompiledLevelId` (so delete->create->update also restores them)
    if (input.replaceExistingGeometry && preservedUnderlays.length > 0 && firstCompiledLevelId) {
      const underlayIdSet = new Set(preservedUnderlays.map((u) => u.id))
      const oldParentIds = new Set<string>()
      for (const u of preservedUnderlays) {
        if (u.parentId && nodes[u.parentId]) oldParentIds.add(u.parentId)
      }
      for (const pid of oldParentIds) {
        const oldParent = nodes[pid] as { children?: string[] } | undefined
        if (oldParent && Array.isArray(oldParent.children)) {
          updates.push({
            id: pid,
            data: {
              children: oldParent.children.filter((cid) => !underlayIdSet.has(cid as AnyNode['id'])),
            } as unknown as Partial<AnyNode>,
          })
        }
      }
      for (const u of preservedUnderlays) {
        const reparented = {
          ...u,
          parentId: firstCompiledLevelId,
        } as AnyNode
        creates.push({ node: reparented, parentId: firstCompiledLevelId })
      }
    }

    if (
      existingSiteId &&
      compiled.nodes[compiledSiteId]?.polygon &&
      (input.replaceExistingGeometry || Boolean(input.spec.lotPolygon))
    ) {
      updates.push({
        id: existingSiteId,
        data: {
          ...(input.replaceExistingGeometry ? { name: input.spec.projectName } : {}),
          polygon: compiled.nodes[compiledSiteId].polygon,
          camera: compiled.nodes[compiledSiteId].camera,
        } as unknown as Partial<AnyNode>,
      })
    }

    return {
      result: {
        projectName: input.spec.projectName,
        siteId: targetSiteId,
        stats: compiled.stats,
        audit,
        createdNodeCount: compiledNodeCount,
        ...(preservedUnderlays.length > 0 ? { preservedUnderlayIds: preservedUnderlays.map((u) => u.id) } : {}),
      },
      changes: {
        ...(deleteIds.length > 0 ? { delete: deleteIds } : {}),
        create: creates,
        ...(updates.length > 0 ? { update: updates } : {}),
      },
    }
  },

  blueprint_get_extraction_prompt: (
    _nodes: SceneNodes,
    input: {
      projectName?: string
      sheetHints?: string[]
      includeDesignDeck?: boolean
      includeLightingPlan?: boolean
    },
    _ctx?: AgentContext,
  ) => {
    return {
      result: {
        prompt: buildVisionExtractionPrompt(input),
      },
    }
  },

  blueprint_check_locks: (
    _nodes: SceneNodes,
    input: {
      before: BlueprintSpec
      after: BlueprintSpec
      lock: string | string[]
      toleranceM?: number
      angleToleranceDeg?: number
    },
    _ctx?: AgentContext,
  ) => {
    const parsedLocks = parseBlueprintLockList(input.lock)
    if (parsedLocks.length === 0) {
      return refuse('empty_lock_list', 'Provide at least one non-empty element id in lock.')
    }
    const impact = diffBlueprintSpecs(input.before, input.after, {
      lock: parsedLocks,
      toleranceM: input.toleranceM,
      angleToleranceDeg: input.angleToleranceDeg,
    })
    return {
      result: {
        ok: impact.lock?.ok ?? false,
        impact,
        lock: impact.lock!,
      },
    }
  },
} satisfies AgentOperations
