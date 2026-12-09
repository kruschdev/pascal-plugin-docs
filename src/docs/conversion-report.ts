/**
 * Pattern 5B — Deterministic Conversion & Modeling Decisions Report (`src/docs/conversion-report.ts`).
 *
 * Pure framework-free TypeScript (`INV-PLAMO-06` / `./docs` purity gate):
 * zero external runtime or Node/Three/React/Pascal-app dependencies.
 * Identical logical inputs always compile to byte-identical JSON and Markdown artifacts.
 */

export const CONVERSION_REPORT_SCHEMA_VERSION = 'pascal-conversion-report.v1' as const

export const CONVERSION_TRADE_IDS = [
  'structural',
  'plumbing',
  'hvac',
  'electrical',
  'stairs',
  'envelope-docs',
] as const

export type ConversionTradeId = (typeof CONVERSION_TRADE_IDS)[number]

export type BlueprintReconciliationStatus =
  | 'match'
  | 'within-tolerance'
  | 'diverged'
  | 'unverified'

export type DatumResolutionSource = 'verified' | 'inferred' | 'assumed'

export type TradeAuditStatus = 'pass' | 'warn' | 'fail' | 'not-evaluated'

export type DecisionConfidence = 'verified' | 'inferred' | 'assumed' | 'unresolved'

export type UnresolvedAmbiguityCategory =
  | 'datum'
  | 'sku-step'
  | 'blueprint'
  | 'modeling-decision'
  | 'trade-audit'
  | 'general'

export interface BlueprintReconciliationRow {
  readonly metric: string
  readonly blueprintTruthValue: string
  readonly compiledModelValue: string
  readonly delta: string
  readonly status: BlueprintReconciliationStatus
  readonly sourceRef: string
}

export interface DatumResolutionRow {
  readonly levelId: string
  readonly floorTag: string
  readonly baseElevationM: number
  readonly plateHeightM: number
  readonly floorToFloorM: number
  readonly subDatumNotes: string
  readonly source: DatumResolutionSource
}

export interface ConversionLayerLockSnapshot {
  readonly lockId: string
  readonly scopeKey: string
  readonly contentHash: string
  readonly lockedNodeCount: number
  readonly lockedAtPhase: string
  readonly lockedBy: string
  readonly active: boolean
  readonly reason?: string
  readonly unlockedAt?: string
}

export interface TradeAuditSummaryRow {
  readonly trade: ConversionTradeId
  readonly status: TradeAuditStatus
  readonly defectCodes: readonly string[]
  readonly notes: string
}

export interface SkuStepProvenanceSummary {
  readonly totalSkuInstances: number
  readonly resolvedStepInstances: number
  readonly uniqueStepParts: number
  readonly missingStepSkus: readonly string[]
  readonly manifestSha256: string | null
}

export interface ModelingDecisionEntry {
  readonly id: string
  readonly category: string
  readonly summary: string
  readonly rationale: string
  readonly confidence: DecisionConfidence
  readonly sourceRef: string
  readonly affectedRefs: readonly string[]
}

export interface UnresolvedAmbiguityEntry {
  readonly id: string
  readonly category: UnresolvedAmbiguityCategory
  readonly sourceKey: string
  readonly description: string
  readonly impact: string
  readonly recommendedAction: string
}

export interface ConversionReportSummaryCounts {
  readonly inputFingerprintCount: number
  readonly blueprintMetricsTotal: number
  readonly blueprintMatchedCount: number
  readonly blueprintDivergedCount: number
  readonly datumCount: number
  readonly assumedDatumCount: number
  readonly activeLayerLockCount: number
  readonly inactiveLayerLockCount: number
  readonly tradesPassedCount: number
  readonly tradesWarnCount: number
  readonly tradesFailedCount: number
  readonly missingStepSkuCount: number
  readonly modelingDecisionCount: number
  readonly unresolvedAmbiguityCount: number
}

export interface ConversionReport {
  readonly schemaVersion: typeof CONVERSION_REPORT_SCHEMA_VERSION
  readonly houseSlug: string
  readonly projectName: string
  readonly projectNumber: string
  readonly generatedAt: string
  readonly inputFingerprints: Readonly<Record<string, string>>
  readonly blueprintReconciliation: readonly BlueprintReconciliationRow[]
  readonly datumResolutions: readonly DatumResolutionRow[]
  readonly layerLocks: readonly ConversionLayerLockSnapshot[]
  readonly tradeAudits: readonly TradeAuditSummaryRow[]
  readonly skuStepProvenance: SkuStepProvenanceSummary
  readonly modelingDecisions: readonly ModelingDecisionEntry[]
  readonly unresolvedAmbiguities: readonly UnresolvedAmbiguityEntry[]
  readonly summaryCounts: ConversionReportSummaryCounts
}

// ---------------------------------------------------------------------------
// Flexible Pure Data Inputs
// ---------------------------------------------------------------------------

export interface ConversionLayerLockInput {
  readonly lockId?: string | undefined
  readonly id?: string | undefined
  readonly scopeKey: string
  readonly contentHash: string
  readonly lockedNodeCount?: number | undefined
  readonly lockedNodeIds?: readonly string[] | undefined
  readonly lockedAtPhase: string
  readonly lockedBy: string
  readonly active: boolean
  readonly reason?: string | undefined
  readonly unlockedAt?: string | undefined
}

export interface TradeAuditInput {
  readonly trade: ConversionTradeId
  readonly status: TradeAuditStatus
  readonly defectCodes?: readonly string[] | undefined
  readonly notes?: string | undefined
}

export interface SkuStepProvenanceInput {
  readonly totalSkuInstances?: number | undefined
  readonly resolvedStepInstances?: number | undefined
  readonly uniqueStepParts?: number | undefined
  readonly missingStepSkus?: readonly string[] | undefined
  readonly manifestSha256?: string | null | undefined
}

export interface ModelingDecisionInput {
  readonly id?: string | undefined
  readonly category: string
  readonly summary: string
  readonly rationale: string
  readonly confidence: DecisionConfidence
  readonly sourceRef?: string | undefined
  readonly affectedRefs?: readonly string[] | undefined
}

export interface UnresolvedAmbiguityInput {
  readonly id?: string | undefined
  readonly category?: UnresolvedAmbiguityCategory | undefined
  readonly sourceKey?: string | undefined
  readonly description: string
  readonly impact?: string | undefined
  readonly recommendedAction?: string | undefined
}

export interface ConversionReportInput {
  readonly houseSlug: string
  readonly projectName?: string | undefined
  readonly projectNumber?: string | undefined
  readonly generatedAt?: string | undefined
  readonly inputFingerprints?: Readonly<Record<string, string>> | undefined
  readonly blueprintReconciliation?: readonly BlueprintReconciliationRow[] | undefined
  readonly datumResolutions?: readonly DatumResolutionRow[] | undefined
  readonly layerLocks?: readonly ConversionLayerLockInput[] | undefined
  readonly tradeAudits?: readonly TradeAuditInput[] | undefined
  readonly skuStepProvenance?: SkuStepProvenanceInput | undefined
  readonly modelingDecisions?: readonly ModelingDecisionInput[] | undefined
  readonly unresolvedAmbiguities?: readonly UnresolvedAmbiguityInput[] | undefined
  /**
   * Optional explicit resolution keys (e.g. `"datum:L2"`, `"L2"`, `"sku-step:SKU-01"`, `"SKU-01"`, `"decision:DEC-003"`)
   * suppressing automatic ambiguity generation for acknowledged items.
   */
  readonly resolvedAmbiguityKeys?: readonly string[] | undefined
}

// ---------------------------------------------------------------------------
// Deterministic Normalization Helpers
// ---------------------------------------------------------------------------

const DEFAULT_GENERATED_AT = '2026-01-01T00:00:00.000Z'

function compareCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function cleanText(value: string | null | undefined, fallback = ''): string {
  if (typeof value !== 'string') return fallback
  const trimmed = value.normalize('NFC').replace(/\s+/g, ' ').trim()
  return trimmed.length > 0 ? trimmed : fallback
}

function roundMeters(value: number): number {
  if (!Number.isFinite(value)) return 0
  const rounded = Math.round(value * 10000) / 10000
  return Object.is(rounded, -0) ? 0 : rounded
}

function clampNonNegativeInt(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0
  return Math.max(0, Math.floor(value))
}

function dedupeAndSortStrings(items: readonly string[] | undefined): string[] {
  if (!items || items.length === 0) return []
  const unique = new Set<string>()
  for (const raw of items) {
    const cleaned = cleanText(raw)
    if (cleaned.length > 0) unique.add(cleaned)
  }
  return [...unique].sort(compareCodePoint)
}

function formatSequentialId(prefix: 'DEC' | 'AMB', indexOneBased: number): string {
  return `${prefix}-${String(indexOneBased).padStart(3, '0')}`
}

const VALID_BLUEPRINT_STATUSES = new Set<BlueprintReconciliationStatus>([
  'match',
  'within-tolerance',
  'diverged',
  'unverified',
])

const VALID_DATUM_SOURCES = new Set<DatumResolutionSource>(['verified', 'inferred', 'assumed'])

const TRADE_AUDIT_STATUS_RANK: Readonly<Record<TradeAuditStatus, number>> = {
  fail: 0,
  warn: 1,
  pass: 2,
  'not-evaluated': 3,
}

const VALID_DECISION_CONFIDENCE = new Set<DecisionConfidence>([
  'verified',
  'inferred',
  'assumed',
  'unresolved',
])

function normalizeInputFingerprints(
  raw: Readonly<Record<string, string>> | undefined,
): Readonly<Record<string, string>> {
  const out = Object.create(null) as Record<string, string>
  if (!raw) return out
  const entries: Array<[string, string]> = []
  for (const key of Object.keys(raw)) {
    const val = raw[key]
    const cleanKey = cleanText(key)
    const cleanVal = cleanText(val)
    if (cleanKey.length > 0 && cleanVal.length > 0) {
      entries.push([cleanKey, cleanVal])
    }
  }
  entries.sort((a, b) => compareCodePoint(a[0], b[0]) || compareCodePoint(a[1], b[1]))
  for (const [k, v] of entries) {
    if (!Object.hasOwn(out, k)) {
      Object.defineProperty(out, k, {
        value: v,
        enumerable: true,
        configurable: true,
        writable: true,
      })
    }
  }
  return out
}

function normalizeBlueprintReconciliation(
  rows: readonly BlueprintReconciliationRow[] | undefined,
): BlueprintReconciliationRow[] {
  if (!rows || rows.length === 0) return []
  const normalized = rows.map((row) => {
    const status: BlueprintReconciliationStatus = VALID_BLUEPRINT_STATUSES.has(row.status)
      ? row.status
      : 'unverified'
    return {
      metric: cleanText(row.metric, 'Unnamed Metric'),
      blueprintTruthValue: cleanText(row.blueprintTruthValue, 'N/A'),
      compiledModelValue: cleanText(row.compiledModelValue, 'N/A'),
      delta: cleanText(row.delta, '0'),
      status,
      sourceRef: cleanText(row.sourceRef, 'Turn-0 Blueprint'),
    }
  })
  normalized.sort(
    (a, b) =>
      compareCodePoint(a.metric, b.metric) ||
      compareCodePoint(a.sourceRef, b.sourceRef) ||
      compareCodePoint(a.status, b.status) ||
      compareCodePoint(a.blueprintTruthValue, b.blueprintTruthValue) ||
      compareCodePoint(a.compiledModelValue, b.compiledModelValue) ||
      compareCodePoint(a.delta, b.delta),
  )
  return normalized
}

function normalizeDatumResolutions(
  rows: readonly DatumResolutionRow[] | undefined,
): DatumResolutionRow[] {
  if (!rows || rows.length === 0) return []
  const normalized = rows.map((row) => {
    const source: DatumResolutionSource = VALID_DATUM_SOURCES.has(row.source)
      ? row.source
      : 'assumed'
    return {
      levelId: cleanText(row.levelId, 'unknown-level'),
      floorTag: cleanText(row.floorTag, cleanText(row.levelId, 'LVL')),
      baseElevationM: roundMeters(row.baseElevationM),
      plateHeightM: roundMeters(row.plateHeightM),
      floorToFloorM: roundMeters(row.floorToFloorM),
      subDatumNotes: cleanText(row.subDatumNotes, 'Standard level datum'),
      source,
    }
  })
  normalized.sort(
    (a, b) =>
      a.baseElevationM - b.baseElevationM ||
      compareCodePoint(a.levelId, b.levelId) ||
      compareCodePoint(a.floorTag, b.floorTag) ||
      a.plateHeightM - b.plateHeightM ||
      a.floorToFloorM - b.floorToFloorM ||
      compareCodePoint(a.source, b.source) ||
      compareCodePoint(a.subDatumNotes, b.subDatumNotes),
  )
  return normalized
}

function normalizeLayerLocks(
  locks: readonly ConversionLayerLockInput[] | undefined,
): ConversionLayerLockSnapshot[] {
  if (!locks || locks.length === 0) return []
  const normalized: ConversionLayerLockSnapshot[] = locks.map((lock) => {
    const lockId = cleanText(lock.lockId ?? lock.id, `lock:${cleanText(lock.scopeKey, 'scope')}`)
    const nodeCount =
      lock.lockedNodeCount !== undefined
        ? clampNonNegativeInt(lock.lockedNodeCount)
        : dedupeAndSortStrings(lock.lockedNodeIds).length
    const reason = cleanText(lock.reason)
    const unlockedAt = cleanText(lock.unlockedAt)
    return {
      lockId,
      scopeKey: cleanText(lock.scopeKey, 'unknown-scope'),
      contentHash: cleanText(lock.contentHash, 'unhashed'),
      lockedNodeCount: nodeCount,
      lockedAtPhase: cleanText(lock.lockedAtPhase, 'UNKNOWN'),
      lockedBy: cleanText(lock.lockedBy, 'unknown'),
      active: Boolean(lock.active),
      ...(reason.length > 0 ? { reason } : {}),
      ...(unlockedAt.length > 0 ? { unlockedAt } : {}),
    }
  })
  normalized.sort(
    (a, b) =>
      (a.active === b.active ? 0 : a.active ? -1 : 1) ||
      compareCodePoint(a.scopeKey, b.scopeKey) ||
      compareCodePoint(a.lockId, b.lockId) ||
      compareCodePoint(a.lockedAtPhase, b.lockedAtPhase) ||
      compareCodePoint(a.contentHash, b.contentHash) ||
      a.lockedNodeCount - b.lockedNodeCount ||
      compareCodePoint(a.lockedBy, b.lockedBy) ||
      compareCodePoint(a.unlockedAt ?? '', b.unlockedAt ?? '') ||
      compareCodePoint(a.reason ?? '', b.reason ?? ''),
  )
  return normalized
}

function normalizeTradeAudits(
  audits: readonly TradeAuditInput[] | undefined,
): TradeAuditSummaryRow[] {
  const byTrade = new Map<ConversionTradeId, TradeAuditSummaryRow>()
  if (audits && audits.length > 0) {
    const validRows: TradeAuditSummaryRow[] = []
    for (const entry of audits) {
      if (!CONVERSION_TRADE_IDS.includes(entry.trade)) continue
      const status: TradeAuditStatus = Object.hasOwn(TRADE_AUDIT_STATUS_RANK, entry.status)
        ? entry.status
        : 'not-evaluated'
      validRows.push({
        trade: entry.trade,
        status,
        defectCodes: dedupeAndSortStrings(entry.defectCodes),
        notes: cleanText(
          entry.notes,
          status === 'pass' ? 'All checks passed' : 'Evaluated during build compilation',
        ),
      })
    }
    validRows.sort(
      (a, b) =>
        compareCodePoint(a.trade, b.trade) ||
        TRADE_AUDIT_STATUS_RANK[a.status] - TRADE_AUDIT_STATUS_RANK[b.status] ||
        compareCodePoint(a.defectCodes.join('\u0000'), b.defectCodes.join('\u0000')) ||
        compareCodePoint(a.notes, b.notes),
    )
    for (const row of validRows) {
      if (!byTrade.has(row.trade)) {
        byTrade.set(row.trade, row)
      }
    }
  }
  return CONVERSION_TRADE_IDS.map(
    (trade) =>
      byTrade.get(trade) ?? {
        trade,
        status: 'not-evaluated',
        defectCodes: [],
        notes: 'Not evaluated in current pass',
      },
  )
}

function normalizeSkuStepProvenance(
  raw: SkuStepProvenanceInput | undefined,
): SkuStepProvenanceSummary {
  const missingStepSkus = dedupeAndSortStrings(raw?.missingStepSkus)
  const resolvedStepInstances = clampNonNegativeInt(raw?.resolvedStepInstances)
  const totalSkuInstances = Math.max(
    resolvedStepInstances + missingStepSkus.length,
    clampNonNegativeInt(raw?.totalSkuInstances),
  )
  const uniqueStepParts = clampNonNegativeInt(raw?.uniqueStepParts)
  const manifestSha = cleanText(raw?.manifestSha256 ?? undefined)
  return {
    totalSkuInstances,
    resolvedStepInstances,
    uniqueStepParts,
    missingStepSkus,
    manifestSha256: manifestSha.length > 0 ? manifestSha : null,
  }
}

function normalizeModelingDecisions(
  decisions: readonly ModelingDecisionInput[] | undefined,
): ModelingDecisionEntry[] {
  if (!decisions || decisions.length === 0) return []
  const staged = decisions.map((d) => {
    const confidence: DecisionConfidence = VALID_DECISION_CONFIDENCE.has(d.confidence)
      ? d.confidence
      : 'unresolved'
    return {
      explicitId: cleanText(d.id),
      category: cleanText(d.category, 'general'),
      summary: cleanText(d.summary, 'Unspecified modeling decision'),
      rationale: cleanText(d.rationale, 'Derived from architectural conventions'),
      confidence,
      sourceRef: cleanText(d.sourceRef, 'Model Compilation'),
      affectedRefs: dedupeAndSortStrings(d.affectedRefs),
    }
  })

  staged.sort(
    (a, b) =>
      (a.explicitId.length > 0 ? 0 : 1) - (b.explicitId.length > 0 ? 0 : 1) ||
      compareCodePoint(a.explicitId, b.explicitId) ||
      compareCodePoint(a.category, b.category) ||
      compareCodePoint(a.summary, b.summary) ||
      compareCodePoint(a.rationale, b.rationale) ||
      compareCodePoint(a.confidence, b.confidence) ||
      compareCodePoint(a.sourceRef, b.sourceRef) ||
      compareCodePoint(a.affectedRefs.join('\u0000'), b.affectedRefs.join('\u0000')),
  )

  const reservedExplicitIds = new Set<string>()
  for (const item of staged) {
    if (item.explicitId.length > 0) reservedExplicitIds.add(item.explicitId)
  }

  const claimedIds = new Set<string>()
  let nextCounter = 1
  const assigned = staged.map((item) => {
    let assignedId = item.explicitId
    if (assignedId.length === 0 || claimedIds.has(assignedId)) {
      while (
        reservedExplicitIds.has(formatSequentialId('DEC', nextCounter)) ||
        claimedIds.has(formatSequentialId('DEC', nextCounter))
      ) {
        nextCounter++
      }
      assignedId = formatSequentialId('DEC', nextCounter)
      nextCounter++
    }
    claimedIds.add(assignedId)
    return {
      id: assignedId,
      category: item.category,
      summary: item.summary,
      rationale: item.rationale,
      confidence: item.confidence,
      sourceRef: item.sourceRef,
      affectedRefs: item.affectedRefs,
    }
  })

  return assigned.sort(
    (a, b) =>
      compareCodePoint(a.id, b.id) ||
      compareCodePoint(a.category, b.category) ||
      compareCodePoint(a.summary, b.summary) ||
      compareCodePoint(a.rationale, b.rationale) ||
      compareCodePoint(a.confidence, b.confidence) ||
      compareCodePoint(a.sourceRef, b.sourceRef) ||
      compareCodePoint(a.affectedRefs.join('\u0000'), b.affectedRefs.join('\u0000')),
  )
}

const AMBIGUITY_CATEGORY_ORDER: Readonly<Record<UnresolvedAmbiguityCategory, number>> = {
  datum: 0,
  'sku-step': 1,
  blueprint: 2,
  'modeling-decision': 3,
  'trade-audit': 4,
  general: 5,
}

function buildUnresolvedAmbiguities(params: {
  readonly explicit: readonly UnresolvedAmbiguityInput[] | undefined
  readonly datumResolutions: readonly DatumResolutionRow[]
  readonly skuStepProvenance: SkuStepProvenanceSummary
  readonly modelingDecisions: readonly ModelingDecisionEntry[]
  readonly resolvedKeys: readonly string[] | undefined
  readonly autoPopulate?: boolean
}): UnresolvedAmbiguityEntry[] {
  const autoPopulate = params.autoPopulate !== false
  const resolvedSet = new Set<string>(dedupeAndSortStrings(params.resolvedKeys))

  type StagedAmbiguity = {
    readonly explicitId: string
    readonly category: UnresolvedAmbiguityCategory
    readonly sourceKey: string
    readonly description: string
    readonly impact: string
    readonly recommendedAction: string
  }

  const stagedByKey = new Map<string, StagedAmbiguity>()

  if (params.explicit) {
    const normalizedExplicit: StagedAmbiguity[] = params.explicit.map((item) => {
      const category: UnresolvedAmbiguityCategory =
        item.category !== undefined && Object.hasOwn(AMBIGUITY_CATEGORY_ORDER, item.category)
          ? item.category
          : 'general'
      const desc = cleanText(item.description, 'Unspecified ambiguity')
      const sourceKey = cleanText(item.sourceKey, `${category}:${desc}`)
      return {
        explicitId: cleanText(item.id),
        category,
        sourceKey,
        description: desc,
        impact: cleanText(
          item.impact,
          'May affect construction dimensions, coordination, or fabrication tolerances',
        ),
        recommendedAction: cleanText(
          item.recommendedAction,
          'Verify against stamped architectural/engineering drawings prior to permit issue',
        ),
      }
    })
    normalizedExplicit.sort(
      (a, b) =>
        AMBIGUITY_CATEGORY_ORDER[a.category] - AMBIGUITY_CATEGORY_ORDER[b.category] ||
        compareCodePoint(a.sourceKey, b.sourceKey) ||
        (a.explicitId.length > 0 ? 0 : 1) - (b.explicitId.length > 0 ? 0 : 1) ||
        compareCodePoint(a.explicitId, b.explicitId) ||
        compareCodePoint(a.description, b.description) ||
        compareCodePoint(a.impact, b.impact) ||
        compareCodePoint(a.recommendedAction, b.recommendedAction),
    )
    for (const item of normalizedExplicit) {
      if (resolvedSet.has(item.sourceKey)) continue
      if (!stagedByKey.has(item.sourceKey)) {
        stagedByKey.set(item.sourceKey, item)
      }
    }
  }

  if (autoPopulate) {
    // Auto-populate any `assumed` datum not explicitly resolved
    for (const datum of params.datumResolutions) {
      if (datum.source !== 'assumed') continue
      const canonicalKey = `datum:${datum.levelId}`
      if (
        resolvedSet.has(canonicalKey) ||
        resolvedSet.has(datum.levelId) ||
        resolvedSet.has(datum.floorTag) ||
        stagedByKey.has(canonicalKey)
      ) {
        continue
      }
      stagedByKey.set(canonicalKey, {
        explicitId: '',
        category: 'datum',
        sourceKey: canonicalKey,
        description: `Assumed vertical datum for level ${datum.floorTag} (${datum.levelId}): base=${datum.baseElevationM.toFixed(4)}m, plate=${datum.plateHeightM.toFixed(4)}m, floorToFloor=${datum.floorToFloorM.toFixed(4)}m (${datum.subDatumNotes}).`,
        impact:
          'Stair riser geometry, MEP vertical stacks, and exterior elevation heights depend on verified story datums.',
        recommendedAction: `Confirm ${datum.floorTag} finished floor and top-of-plate elevations against architectural building sections.`,
      })
    }

    // Auto-populate any missing STEP SKU not explicitly resolved
    for (const sku of params.skuStepProvenance.missingStepSkus) {
      const canonicalKey = `sku-step:${sku}`
      if (
        resolvedSet.has(canonicalKey) ||
        resolvedSet.has(sku) ||
        stagedByKey.has(canonicalKey)
      ) {
        continue
      }
      stagedByKey.set(canonicalKey, {
        explicitId: '',
        category: 'sku-step',
        sourceKey: canonicalKey,
        description: `SKU "${sku}" has no verified B-Rep STEP part artifact in the SolidCraft catalog bundle.`,
        impact:
          'Downstream MCAD STEP assembly excludes exact B-Rep geometry for this SKU (mesh-only representation in 3D viewer).',
        recommendedAction: `Compile "${sku}" with exportStep: true in solidcraft-glb-forge or substitute a STEP-certified catalog SKU.`,
      })
    }

    // Auto-populate modeling decisions explicitly marked `unresolved`
    for (const decision of params.modelingDecisions) {
      if (decision.confidence !== 'unresolved') continue
      const canonicalKey = `decision:${decision.id}`
      if (
        resolvedSet.has(canonicalKey) ||
        resolvedSet.has(decision.id) ||
        stagedByKey.has(canonicalKey)
      ) {
        continue
      }
      stagedByKey.set(canonicalKey, {
        explicitId: '',
        category: 'modeling-decision',
        sourceKey: canonicalKey,
        description: `Unresolved modeling decision ${decision.id} (${decision.category}): ${decision.summary}`,
        impact: decision.rationale,
        recommendedAction: `Resolve ${decision.id} against ${decision.sourceRef} and update confidence from unresolved to verified.`,
      })
    }
  }

  const staged = [...stagedByKey.values()]
  staged.sort(
    (a, b) =>
      AMBIGUITY_CATEGORY_ORDER[a.category] - AMBIGUITY_CATEGORY_ORDER[b.category] ||
      compareCodePoint(a.sourceKey, b.sourceKey) ||
      compareCodePoint(a.explicitId, b.explicitId) ||
      compareCodePoint(a.description, b.description) ||
      compareCodePoint(a.impact, b.impact) ||
      compareCodePoint(a.recommendedAction, b.recommendedAction),
  )

  const reservedExplicitIds = new Set<string>()
  for (const item of staged) {
    if (item.explicitId.length > 0) reservedExplicitIds.add(item.explicitId)
  }

  const claimedIds = new Set<string>()
  let nextCounter = 1
  const resolved = staged.map((item) => {
    let assignedId = item.explicitId
    if (assignedId.length === 0 || claimedIds.has(assignedId)) {
      while (
        reservedExplicitIds.has(formatSequentialId('AMB', nextCounter)) ||
        claimedIds.has(formatSequentialId('AMB', nextCounter))
      ) {
        nextCounter++
      }
      assignedId = formatSequentialId('AMB', nextCounter)
      nextCounter++
    }
    claimedIds.add(assignedId)
    return {
      id: assignedId,
      category: item.category,
      sourceKey: item.sourceKey,
      description: item.description,
      impact: item.impact,
      recommendedAction: item.recommendedAction,
    }
  })

  resolved.sort(
    (a, b) =>
      AMBIGUITY_CATEGORY_ORDER[a.category] - AMBIGUITY_CATEGORY_ORDER[b.category] ||
      compareCodePoint(a.id, b.id) ||
      compareCodePoint(a.sourceKey, b.sourceKey),
  )
  return resolved
}

// ---------------------------------------------------------------------------
// Public Compiler, JSON Serializer & Markdown Formatter
// ---------------------------------------------------------------------------

/**
 * Compile a deterministic `ConversionReport` (`pascal-conversion-report.v1`) from pure build artifacts.
 */
function compileConversionReportInternal(
  input: ConversionReportInput,
  autoPopulateAmbiguities: boolean,
): ConversionReport {
  const houseSlug = cleanText(input.houseSlug, 'untitled-house')
  const projectName = cleanText(input.projectName, houseSlug)
  const projectNumber = cleanText(input.projectNumber, 'PRJ-001')
  const generatedAt = cleanText(input.generatedAt, DEFAULT_GENERATED_AT)

  const inputFingerprints = normalizeInputFingerprints(input.inputFingerprints)
  const blueprintReconciliation = normalizeBlueprintReconciliation(input.blueprintReconciliation)
  const datumResolutions = normalizeDatumResolutions(input.datumResolutions)
  const layerLocks = normalizeLayerLocks(input.layerLocks)
  const tradeAudits = normalizeTradeAudits(input.tradeAudits)
  const skuStepProvenance = normalizeSkuStepProvenance(input.skuStepProvenance)
  const modelingDecisions = normalizeModelingDecisions(input.modelingDecisions)
  const unresolvedAmbiguities = buildUnresolvedAmbiguities({
    explicit: input.unresolvedAmbiguities,
    datumResolutions,
    skuStepProvenance,
    modelingDecisions,
    resolvedKeys: input.resolvedAmbiguityKeys,
    autoPopulate: autoPopulateAmbiguities,
  })

  const summaryCounts: ConversionReportSummaryCounts = {
    inputFingerprintCount: Object.keys(inputFingerprints).length,
    blueprintMetricsTotal: blueprintReconciliation.length,
    blueprintMatchedCount: blueprintReconciliation.filter(
      (r) => r.status === 'match' || r.status === 'within-tolerance',
    ).length,
    blueprintDivergedCount: blueprintReconciliation.filter((r) => r.status === 'diverged').length,
    datumCount: datumResolutions.length,
    assumedDatumCount: datumResolutions.filter((d) => d.source === 'assumed').length,
    activeLayerLockCount: layerLocks.filter((l) => l.active).length,
    inactiveLayerLockCount: layerLocks.filter((l) => !l.active).length,
    tradesPassedCount: tradeAudits.filter((t) => t.status === 'pass').length,
    tradesWarnCount: tradeAudits.filter((t) => t.status === 'warn').length,
    tradesFailedCount: tradeAudits.filter((t) => t.status === 'fail').length,
    missingStepSkuCount: skuStepProvenance.missingStepSkus.length,
    modelingDecisionCount: modelingDecisions.length,
    unresolvedAmbiguityCount: unresolvedAmbiguities.length,
  }

  return {
    schemaVersion: CONVERSION_REPORT_SCHEMA_VERSION,
    houseSlug,
    projectName,
    projectNumber,
    generatedAt,
    inputFingerprints,
    blueprintReconciliation,
    datumResolutions,
    layerLocks,
    tradeAudits,
    skuStepProvenance,
    modelingDecisions,
    unresolvedAmbiguities,
    summaryCounts,
  }
}

export function buildConversionReport(input: ConversionReportInput): ConversionReport {
  return compileConversionReportInternal(input, true)
}

export function normalizeCompiledConversionReport(report: ConversionReport): ConversionReport {
  return compileConversionReportInternal(
    {
      houseSlug: report.houseSlug,
      projectName: report.projectName,
      projectNumber: report.projectNumber,
      generatedAt: report.generatedAt,
      inputFingerprints: report.inputFingerprints,
      blueprintReconciliation: report.blueprintReconciliation,
      datumResolutions: report.datumResolutions,
      layerLocks: report.layerLocks,
      tradeAudits: report.tradeAudits,
      skuStepProvenance: report.skuStepProvenance,
      modelingDecisions: report.modelingDecisions,
      unresolvedAmbiguities: report.unresolvedAmbiguities,
    },
    false,
  )
}

/**
 * Serialize a `ConversionReport` to canonical formatted JSON (`\n`-terminated, deterministic key order).
 */
export function serializeConversionReportJson(report: ConversionReport): string {
  const normalized = normalizeCompiledConversionReport(report)
  return `${JSON.stringify(normalized, null, 2)}\n`
}

function cleanInlineMd(text: string): string {
  return text.replace(/`/g, "'").replace(/\r?\n/g, ' ').trim()
}

function escapeMdCell(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/`/g, "'")
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ')
    .trim()
}

/**
 * Format a `ConversionReport` into a deterministic Markdown deliverable.
 */
export function formatConversionReportMarkdown(rawReport: ConversionReport): string {
  const report = normalizeCompiledConversionReport(rawReport)
  const lines: string[] = []
  const c = report.summaryCounts

  lines.push(`# Conversion & Modeling Decisions Report — ${cleanInlineMd(report.projectName)}`)
  lines.push('')
  lines.push(`- **Schema:** \`${report.schemaVersion}\``)
  lines.push(`- **House Slug:** \`${cleanInlineMd(report.houseSlug)}\``)
  lines.push(`- **Project Number:** \`${cleanInlineMd(report.projectNumber)}\``)
  lines.push(`- **Generated At:** \`${cleanInlineMd(report.generatedAt)}\``)
  lines.push(
    `- **Summary:** ${c.blueprintMatchedCount}/${c.blueprintMetricsTotal} blueprint metrics reconciled | ` +
      `${c.datumCount} datums (${c.assumedDatumCount} assumed) | ` +
      `${c.activeLayerLockCount} active locks | ` +
      `${c.tradesPassedCount}/${report.tradeAudits.length} trades passed | ` +
      `${c.unresolvedAmbiguityCount} unresolved ambiguities`,
  )
  lines.push('')

  // 1. Input Fingerprints
  lines.push('## 1. Turn-0 Input Fingerprints')
  lines.push('')
  const fpKeys = Object.keys(report.inputFingerprints).sort(compareCodePoint)
  if (fpKeys.length === 0) {
    lines.push('_No Turn-0 input fingerprints recorded._')
  } else {
    lines.push('| Input Artifact | SHA-256 Digest |')
    lines.push('| --- | --- |')
    for (const key of fpKeys) {
      const digest = report.inputFingerprints[key] ?? ''
      lines.push(`| \`${escapeMdCell(key)}\` | \`${escapeMdCell(digest)}\` |`)
    }
  }
  lines.push('')

  // 2. Blueprint Reconciliation
  lines.push('## 2. Blueprint Reconciliation')
  lines.push('')
  if (report.blueprintReconciliation.length === 0) {
    lines.push('_No blueprint reconciliation metrics recorded._')
  } else {
    lines.push('| Metric | Blueprint Truth | Compiled Model | Delta | Status | Source Ref |')
    lines.push('| --- | --- | --- | --- | --- | --- |')
    for (const row of report.blueprintReconciliation) {
      lines.push(
        `| ${escapeMdCell(row.metric)} | ${escapeMdCell(row.blueprintTruthValue)} | ${escapeMdCell(row.compiledModelValue)} | ${escapeMdCell(row.delta)} | \`${row.status}\` | ${escapeMdCell(row.sourceRef)} |`,
      )
    }
  }
  lines.push('')

  // 3. Datum Resolutions
  lines.push('## 3. Datum Resolutions')
  lines.push('')
  if (report.datumResolutions.length === 0) {
    lines.push('_No vertical datum resolutions recorded._')
  } else {
    lines.push(
      '| Level ID | Floor Tag | Base Elev (m) | Plate Height (m) | Floor-to-Floor (m) | Source | Sub-Datum Notes |',
    )
    lines.push('| --- | --- | ---: | ---: | ---: | --- | --- |')
    for (const d of report.datumResolutions) {
      lines.push(
        `| \`${escapeMdCell(d.levelId)}\` | \`${escapeMdCell(d.floorTag)}\` | ${d.baseElevationM.toFixed(4)} | ${d.plateHeightM.toFixed(4)} | ${d.floorToFloorM.toFixed(4)} | \`${d.source}\` | ${escapeMdCell(d.subDatumNotes)} |`,
      )
    }
  }
  lines.push('')

  // 4. Layer Locks
  lines.push('## 4. Layer Immutability Locks (`LOCK-LAYER-01`)')
  lines.push('')
  if (report.layerLocks.length === 0) {
    lines.push('_No layer locks captured._')
  } else {
    lines.push('| Lock ID | Scope Key | State | Phase | Nodes | Locked By | Content Hash | Reason |')
    lines.push('| --- | --- | --- | --- | ---: | --- | --- | --- |')
    for (const lock of report.layerLocks) {
      const stateLabel = lock.active ? 'ACTIVE' : 'RELEASED'
      lines.push(
        `| \`${escapeMdCell(lock.lockId)}\` | \`${escapeMdCell(lock.scopeKey)}\` | \`${stateLabel}\` | \`${escapeMdCell(lock.lockedAtPhase)}\` | ${lock.lockedNodeCount} | ${escapeMdCell(lock.lockedBy)} | \`${escapeMdCell(lock.contentHash)}\` | ${escapeMdCell(lock.reason ?? '-')} |`,
      )
    }
  }
  lines.push('')

  // 5. Multi-Trade Audits
  lines.push('## 5. Multi-Trade Audit Summary')
  lines.push('')
  lines.push('| Trade | Status | Defect Codes | Notes |')
  lines.push('| --- | --- | --- | --- |')
  for (const audit of report.tradeAudits) {
    const codes = audit.defectCodes.length > 0 ? audit.defectCodes.join(', ') : '-'
    lines.push(
      `| \`${audit.trade}\` | \`${audit.status.toUpperCase()}\` | ${escapeMdCell(codes)} | ${escapeMdCell(audit.notes)} |`,
    )
  }
  lines.push('')

  // 6. SKU STEP Provenance
  lines.push('## 6. SKU STEP Assembly Provenance')
  lines.push('')
  const sp = report.skuStepProvenance
  lines.push(`- **Total SKU Instances:** ${sp.totalSkuInstances}`)
  lines.push(`- **Resolved STEP Instances:** ${sp.resolvedStepInstances}`)
  lines.push(`- **Unique STEP Part Files:** ${sp.uniqueStepParts}`)
  lines.push(`- **Assembly Manifest SHA-256:** \`${cleanInlineMd(sp.manifestSha256 ?? 'N/A')}\``)
  lines.push(
    `- **Missing STEP SKUs (${sp.missingStepSkus.length}):** ${
      sp.missingStepSkus.length > 0 ? sp.missingStepSkus.map((s) => `\`${cleanInlineMd(s)}\``).join(', ') : 'None'
    }`,
  )
  lines.push('')

  // 7. Modeling Decisions
  lines.push('## 7. Modeling Decisions')
  lines.push('')
  if (report.modelingDecisions.length === 0) {
    lines.push('_No explicit modeling decisions logged._')
  } else {
    lines.push('| ID | Category | Confidence | Summary | Rationale | Source Ref | Affected Refs |')
    lines.push('| --- | --- | --- | --- | --- | --- | --- |')
    for (const dec of report.modelingDecisions) {
      const refs = dec.affectedRefs.length > 0 ? dec.affectedRefs.join(', ') : '-'
      lines.push(
        `| \`${escapeMdCell(dec.id)}\` | ${escapeMdCell(dec.category)} | \`${dec.confidence}\` | ${escapeMdCell(dec.summary)} | ${escapeMdCell(dec.rationale)} | ${escapeMdCell(dec.sourceRef)} | ${escapeMdCell(refs)} |`,
      )
    }
  }
  lines.push('')

  // 8. Unresolved Ambiguities
  lines.push('## 8. Unresolved Ambiguities')
  lines.push('')
  if (report.unresolvedAmbiguities.length === 0) {
    lines.push('_Zero unresolved ambiguities._')
  } else {
    lines.push('| ID | Category | Source Key | Description | Impact | Recommended Action |')
    lines.push('| --- | --- | --- | --- | --- | --- |')
    for (const amb of report.unresolvedAmbiguities) {
      lines.push(
        `| \`${escapeMdCell(amb.id)}\` | \`${amb.category}\` | \`${escapeMdCell(amb.sourceKey)}\` | ${escapeMdCell(amb.description)} | ${escapeMdCell(amb.impact)} | ${escapeMdCell(amb.recommendedAction)} |`,
      )
    }
  }
  lines.push('')

  return lines.join('\n')
}
