/**
 * Master Architectural Document Set Composer (`src/docs/composer.ts`).
 *
 * Compiles any Pascal scene graph into a complete, cross-indexed NCS/AIA Sheet Set
 * (`G0.01`, `A1.xx`, `A2.01-A2.02`, `A3.01`, `A4.01`, and auto-included `S1/M1/P1/E1` sheets)
 * with accurate sheet totals (`SHEET k OF N`) and synchronized Cover Sheet index.
 *
 * Pure framework-free TypeScript (`./docs` purity gate).
 */

import { auditDocumentReadiness } from './audit'
import { auditDocumentSetDrafting } from './drafting-lint'
import { extractBuildingModel } from './extract'
import { buildDocumentSchedules } from './schedules'
import {
  buildConversionReport,
  CONVERSION_REPORT_SCHEMA_VERSION,
  normalizeCompiledConversionReport,
  type ConversionReport,
  type ConversionReportInput,
} from './conversion-report'
import { buildConversionReportSheet } from './sheets/conversion-report-sheet'
import { buildCoverSheet } from './sheets/cover'
import {
  buildElectricalSheets,
  buildMechanicalSheets,
  buildPlumbingSheets,
  buildStructuralSheets,
} from './sheets/disciplines'
import { buildElevationSheets } from './sheets/elevations'
import { buildFloorplanSheet } from './sheets/floorplan'
import { buildFoundationPlanSheet } from './sheets/foundation-plan'
import { buildInteriorElevationSheets } from './sheets/interior-elevations'
import { buildPaintMapSheet } from './sheets/paint-map'
import { buildMasonryMapSheet } from './sheets/masonry-map'
import { buildReflectedCeilingPlanSheet } from './sheets/rcp'
import { buildRoofPlanSheet } from './sheets/roof-plan'
import { buildSchedulesSheet } from './sheets/schedules-sheet'
import { buildSectionSheets } from './sheets/sections'
import { buildSitePlanSheet } from './sheets/site-plan'
import {
  DEFAULT_SHEET_VISIBILITY,
  type CompiledDocumentSet,
  type DocumentSetConfigOverrides,
  type SceneNodeLike,
  type SheetDiscipline,
  type SheetDocument,
} from './types'

export type CompileDocumentSetOverrides = DocumentSetConfigOverrides & {
  readonly conversionReport?: ConversionReport | ConversionReportInput | undefined
}

function isCompiledConversionReport(
  value: ConversionReport | ConversionReportInput,
): value is ConversionReport {
  return (
    'schemaVersion' in value &&
    value.schemaVersion === CONVERSION_REPORT_SCHEMA_VERSION &&
    'summaryCounts' in value &&
    typeof value.summaryCounts === 'object' &&
    value.summaryCounts !== null
  )
}

type MemoEntry = {
  readonly keys: readonly string[]
  readonly refs: readonly unknown[]
  readonly result: CompiledDocumentSet
}

const COMPILE_MEMO = new WeakMap<Readonly<Record<string, SceneNodeLike>>, Map<string, MemoEntry>>()
const MAX_OVERRIDES_PER_SCENE = 16

function compareCodePointKey(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function stableSerialize(
  val: unknown,
  inStack: Map<object, number> = new Map(),
  state: { hasOpaque: boolean; dagMemo: Map<object, string> } = {
    hasOpaque: false,
    dagMemo: new Map(),
  },
): { text: string; minCycleDepth: number } {
  if (typeof val === 'bigint') return { text: `bigint:${val}`, minCycleDepth: Infinity }
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { text: `num:${val}`, minCycleDepth: Infinity }
    return {
      text: Object.is(val, -0) ? 'num:-0' : `json:${JSON.stringify(val)}`,
      minCycleDepth: Infinity,
    }
  }
  if (typeof val === 'symbol' || typeof val === 'function') {
    state.hasOpaque = true
    return { text: `opaque:${typeof val}`, minCycleDepth: Infinity }
  }
  if (val === null || typeof val !== 'object') {
    return { text: `json:${JSON.stringify(val)}`, minCycleDepth: Infinity }
  }
  const activeDepth = inStack.get(val)
  if (activeDepth !== undefined) {
    return { text: `circ:${inStack.size - activeDepth}`, minCycleDepth: activeDepth }
  }
  const cachedDag = state.dagMemo.get(val)
  if (cachedDag !== undefined) return { text: cachedDag, minCycleDepth: Infinity }

  const myDepth = inStack.size
  inStack.set(val, myDepth)
  let minCycleDepth = Infinity
  try {
    let out: string
    if (Array.isArray(val)) {
      const parts = val.map((item) => {
        const r = stableSerialize(item, inStack, state)
        if (r.minCycleDepth < minCycleDepth) minCycleDepth = r.minCycleDepth
        return r.text
      })
      out = `[${parts.join(',')}]`
    } else {
      const rec = val as Record<string, unknown>
      const keys = Object.keys(rec)
        .filter((k) => rec[k] !== undefined)
        .sort(compareCodePointKey)
      const parts = keys.map((k) => {
        const r = stableSerialize(rec[k], inStack, state)
        if (r.minCycleDepth < minCycleDepth) minCycleDepth = r.minCycleDepth
        return `${JSON.stringify(k)}:${r.text}`
      })
      out = `{${parts.join(',')}}`
    }
    if (minCycleDepth >= myDepth) {
      state.dagMemo.set(val, out)
      minCycleDepth = Infinity
    }
    return { text: out, minCycleDepth }
  } finally {
    inStack.delete(val)
  }
}

function serializeConfigOverrides(overrides?: CompileDocumentSetOverrides): string | null {
  if (!overrides) return '__default__'
  const rec = overrides as Record<string, unknown>
  const keys = Object.keys(rec)
    .filter((k) => rec[k] !== undefined)
    .sort(compareCodePointKey)
  if (keys.length === 0) return '__default__'
  const cleanObj = Object.create(null) as Record<string, unknown>
  for (const k of keys) {
    Object.defineProperty(cleanObj, k, {
      value: rec[k],
      enumerable: true,
      configurable: true,
      writable: true,
    })
  }
  const state = { hasOpaque: false, dagMemo: new Map<object, string>() }
  const serialized = stableSerialize(cleanObj, new Map(), state).text
  return state.hasOpaque ? null : serialized
}

export function compileDocumentSet(
  nodes: Readonly<Record<string, SceneNodeLike>>,
  configOverrides?: CompileDocumentSetOverrides,
): CompiledDocumentSet {
  const cacheKey = serializeConfigOverrides(configOverrides)
  const canMemo = nodes !== null && typeof nodes === 'object' && cacheKey !== null
  let nodeKeys: string[] = []
  if (canMemo && cacheKey !== null) {
    nodeKeys = Object.keys(nodes)
    const bucket = COMPILE_MEMO.get(nodes)
    const hit = bucket?.get(cacheKey)
    if (
      hit &&
      hit.keys.length === nodeKeys.length &&
      hit.keys.every((k, idx) => k === nodeKeys[idx] && hit.refs[idx] === nodes[k])
    ) {
      return hit.result
    }
  }

  const model = extractBuildingModel(nodes, configOverrides)
  const schedules = buildDocumentSchedules(model)
  const audit = auditDocumentReadiness(model, schedules)
  const flags = model.config.sheets

  // Pass 1: Build all non-cover sheets first so exact sheetCount & scaleLabels populate G0.01
  const DRAFT_SHEET_COUNT_SENTINEL = 999_999
  const baseIndexPos = flags.cover ? 2 : 1
  const draftNonCover: SheetDocument[] = []

  if (configOverrides?.conversionReport !== undefined) {
    const reportInput = configOverrides.conversionReport
    const resolvedReport: ConversionReport = isCompiledConversionReport(reportInput)
      ? normalizeCompiledConversionReport(reportInput)
      : buildConversionReport({
          ...reportInput,
          projectName: reportInput.projectName?.trim()
            ? reportInput.projectName
            : model.config.projectName,
          projectNumber: reportInput.projectNumber?.trim()
            ? reportInput.projectNumber
            : model.config.projectNumber,
        })
    draftNonCover.push(
      buildConversionReportSheet({
        report: resolvedReport,
        config: model.config,
        sheetIndexPos: baseIndexPos + draftNonCover.length,
        sheetCount: DRAFT_SHEET_COUNT_SENTINEL,
      }),
    )
  }

  // When a caller spreads `...DEFAULT_SHEET_VISIBILITY` purely to flip one flag from its default (e.g. `{ ...DEFAULT_SHEET_VISIBILITY, sitePlan: false }` or `{ ...DEFAULT_SHEET_VISIBILITY, paintMap: true }`),
  // do not treat the remaining untouched `true` defaults as explicit force-overrides (`AF-P3-02`).
  const sheetOv = configOverrides?.sheets
  const defaultSheetKeyCount = Object.keys(DEFAULT_SHEET_VISIBILITY).length
  const isSuppressingFullSpread =
    sheetOv !== undefined &&
    Object.keys(sheetOv).length >= defaultSheetKeyCount &&
    Object.entries(DEFAULT_SHEET_VISIBILITY).some(
      ([k, defVal]) =>
        (defVal === true && (sheetOv as Record<string, unknown>)[k] === false) ||
        (defVal === false && (sheetOv as Record<string, unknown>)[k] === true),
    )

  const explicitSitePlanOverride = !isSuppressingFullSpread && sheetOv?.sitePlan === true
  const shouldEmitSitePlan =
    flags.sitePlan !== false &&
    ((model.site !== null && !model.site.synthetic && model.site.polygon.length >= 3) || explicitSitePlanOverride)
  if (shouldEmitSitePlan) {
    draftNonCover.push(
      buildSitePlanSheet({
        model,
        sheetIndexPos: baseIndexPos + draftNonCover.length,
        sheetCount: DRAFT_SHEET_COUNT_SENTINEL,
      }),
    )
  }

  if (flags.floorPlans) {
    for (let i = 0; i < model.levels.length; i++) {
      const lvl = model.levels[i]!
      const sheetId = `A1.${String(i + 1).padStart(2, '0')}`
      draftNonCover.push(
        buildFloorplanSheet({
          model,
          level: lvl,
          sheetId,
          sheetIndexPos: baseIndexPos + draftNonCover.length,
          sheetCount: DRAFT_SHEET_COUNT_SENTINEL,
        }),
      )
    }
  }

  const explicitRcpOverride = !isSuppressingFullSpread && sheetOv?.reflectedCeilingPlans === true
  const rcpBaseNum = Math.max(50, model.levels.length)
  let lastRcpNum = rcpBaseNum
  if (flags.reflectedCeilingPlans !== false) {
    let rcpIdx = 1
    for (const lvl of model.levels) {
      if (lvl.ceilings.length === 0 && !(explicitRcpOverride && lvl.walls.length > 0)) continue
      lastRcpNum = rcpBaseNum + rcpIdx
      const sheetId = `A1.${String(lastRcpNum).padStart(2, '0')}`
      draftNonCover.push(
        buildReflectedCeilingPlanSheet({
          model,
          level: lvl,
          sheetId,
          sheetIndexPos: baseIndexPos + draftNonCover.length,
          sheetCount: DRAFT_SHEET_COUNT_SENTINEL,
        }),
      )
      rcpIdx += 1
    }
  }

  const explicitRoofPlanOverride = !isSuppressingFullSpread && sheetOv?.roofPlan === true
  const shouldEmitRoofPlan =
    flags.roofPlan !== false &&
    (model.allRoofSegments.length >= 2 ||
      model.allRoofFeatures.length > 0 ||
      model.gutters.length > 0 ||
      (explicitRoofPlanOverride && model.allRoofSegments.length > 0))
  if (shouldEmitRoofPlan) {
    const roofSheetNum = Math.max(90, lastRcpNum + 1, model.levels.length + 1)
    const roofSheetId = `A1.${String(roofSheetNum).padStart(2, '0')}`
    draftNonCover.push(
      buildRoofPlanSheet({
        model,
        sheetId: roofSheetId,
        sheetIndexPos: baseIndexPos + draftNonCover.length,
        sheetCount: DRAFT_SHEET_COUNT_SENTINEL,
      }),
    )
  }

  if (flags.elevations) {
    const elevs = buildElevationSheets({
      model,
      startIndexPos: baseIndexPos + draftNonCover.length,
      sheetCount: DRAFT_SHEET_COUNT_SENTINEL,
    })
    draftNonCover.push(...elevs)
  }

  if (flags.sections) {
    draftNonCover.push(
      ...buildSectionSheets({
        model,
        startIndexPos: baseIndexPos + draftNonCover.length,
        sheetCount: DRAFT_SHEET_COUNT_SENTINEL,
      }),
    )
  }

  if (flags.schedules) {
    draftNonCover.push(
      buildSchedulesSheet({
        model,
        schedules,
        sheetIndexPos: baseIndexPos + draftNonCover.length,
        sheetCount: DRAFT_SHEET_COUNT_SENTINEL,
      }),
    )
  }

  let nextA9Seq = 1
  if (flags.paintMap === true) {
    for (let i = 0; i < Math.max(1, model.levels.length); i++) {
      const lvl = model.levels[i]
      if (lvl && model.levels.length > 1) {
        const hasConditionedRooms = lvl.rooms.some((r) => !r.isOutdoor && !/\bgarage\b/i.test(r.name))
        if (lvl.walls.length === 0 && lvl.rooms.length === 0) continue
        if (lvl.rooms.length > 0 && !hasConditionedRooms) continue
      }
      const sheetId = `A9.${String(nextA9Seq++).padStart(2, '0')}`
      draftNonCover.push(
        buildPaintMapSheet({
          model,
          level: lvl,
          sheetId,
          sheetIndexPos: baseIndexPos + draftNonCover.length,
          sheetCount: DRAFT_SHEET_COUNT_SENTINEL,
        }),
      )
    }
    if (nextA9Seq === 1) {
      draftNonCover.push(
        buildPaintMapSheet({
          model,
          level: model.levels[0],
          sheetId: `A9.${String(nextA9Seq++).padStart(2, '0')}`,
          sheetIndexPos: baseIndexPos + draftNonCover.length,
          sheetCount: DRAFT_SHEET_COUNT_SENTINEL,
        }),
      )
    }
  }

  if (flags.masonryMap === true) {
    const primaryLevel = model.levels.find((l) => l.walls.length > 0) ?? model.levels[0]
    const masonrySheetId = `A9.${String(Math.max(2, nextA9Seq++)).padStart(2, '0')}`
    draftNonCover.push(
      buildMasonryMapSheet({
        model,
        level: primaryLevel,
        sheetId: masonrySheetId,
        sheetIndexPos: baseIndexPos + draftNonCover.length,
        sheetCount: DRAFT_SHEET_COUNT_SENTINEL,
      }),
    )
  }

  const explicitInteriorElevOverride = !isSuppressingFullSpread && sheetOv?.interiorElevations === true
  if (flags.interiorElevations !== false) {
    draftNonCover.push(
      ...buildInteriorElevationSheets({
        model,
        startIndexPos: baseIndexPos + draftNonCover.length,
        sheetCount: DRAFT_SHEET_COUNT_SENTINEL,
        includeEmptyWetRooms: explicitInteriorElevOverride,
      }),
    )
  }

  const explicitFoundationPlanOverride = !isSuppressingFullSpread && sheetOv?.foundationPlan === true
  const hasExplicitFoundation = model.trades.structural.assembly?.hasExplicitFoundation === true
  const groundLevelForFdn = model.levels.find((l) => l.walls.length > 0) ?? model.levels[0]
  if (
    flags.foundationPlan !== false &&
    groundLevelForFdn &&
    groundLevelForFdn.walls.length > 0 &&
    (hasExplicitFoundation || explicitFoundationPlanOverride)
  ) {
    draftNonCover.push(
      buildFoundationPlanSheet({
        model,
        level: groundLevelForFdn,
        sheetId: 'S1.00',
        sheetIndexPos: baseIndexPos + draftNonCover.length,
        sheetCount: DRAFT_SHEET_COUNT_SENTINEL,
      }),
    )
  }

  if (flags.structural) {
    draftNonCover.push(
      ...buildStructuralSheets({
        model,
        startIndexPos: baseIndexPos + draftNonCover.length,
        sheetCount: DRAFT_SHEET_COUNT_SENTINEL,
      }),
    )
  }

  if (flags.mechanical) {
    draftNonCover.push(
      ...buildMechanicalSheets({
        model,
        startIndexPos: baseIndexPos + draftNonCover.length,
        sheetCount: DRAFT_SHEET_COUNT_SENTINEL,
      }),
    )
  }

  if (flags.plumbing) {
    draftNonCover.push(
      ...buildPlumbingSheets({
        model,
        startIndexPos: baseIndexPos + draftNonCover.length,
        sheetCount: DRAFT_SHEET_COUNT_SENTINEL,
      }),
    )
  }

  if (flags.electrical) {
    draftNonCover.push(
      ...buildElectricalSheets({
        model,
        startIndexPos: baseIndexPos + draftNonCover.length,
        sheetCount: DRAFT_SHEET_COUNT_SENTINEL,
      }),
    )
  }

  const totalCount = (flags.cover ? 1 : 0) + draftNonCover.length

  // Stamp exact `SHEET (k OF N)` into title-block text primitives without rebuilding geometry (`DOC-C1`)
  const offset = flags.cover ? 2 : 1
  const finalizedNonCover: SheetDocument[] = draftNonCover.map((sheet, idx) => {
    const actualPos = offset + idx
    const patchedPrimitives = sheet.primitives.map((pr) =>
      pr.kind === 'text' && /^SHEET \(\d+ OF 999999\)$/.test(pr.text)
        ? { ...pr, text: `SHEET (${actualPos} OF ${totalCount})` }
        : pr,
    )
    return { ...sheet, primitives: patchedPrimitives }
  })

  const sheetIndex: Array<{
    readonly sheetId: string
    readonly discipline: SheetDiscipline
    readonly title: string
    readonly scaleLabel: string
  }> = []

  if (flags.cover) {
    sheetIndex.push({
      sheetId: 'G0.01',
      discipline: 'G',
      title: 'Cover Sheet & Index',
      scaleLabel: 'N.T.S.',
    })
  }
  for (const s of finalizedNonCover) {
    sheetIndex.push({
      sheetId: s.sheetId,
      discipline: s.discipline,
      title: s.title,
      scaleLabel: s.scaleLabel,
    })
  }

  const sheets: SheetDocument[] = []
  if (flags.cover) {
    sheets.push(
      buildCoverSheet({
        model,
        schedules,
        audit,
        sheetIndex,
        sheetIndexPos: 1,
        sheetCount: totalCount,
      }),
    )
  }
  sheets.push(...finalizedNonCover)

  const draftingAudit = auditDocumentSetDrafting(sheets)

  const compiledResult: CompiledDocumentSet = {
    model,
    schedules,
    audit,
    draftingAudit,
    sheets,
    sheetIndex,
  }

  if (canMemo && cacheKey !== null) {
    let bucket = COMPILE_MEMO.get(nodes)
    if (!bucket) {
      bucket = new Map<string, MemoEntry>()
      COMPILE_MEMO.set(nodes, bucket)
    } else if (bucket.size >= MAX_OVERRIDES_PER_SCENE && !bucket.has(cacheKey)) {
      const oldestKey = bucket.keys().next().value
      if (oldestKey !== undefined) bucket.delete(oldestKey)
    }
    bucket.set(cacheKey, {
      keys: nodeKeys,
      refs: nodeKeys.map((k) => nodes[k]),
      result: compiledResult,
    })
  }

  return compiledResult
}
