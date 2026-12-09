import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import {
  buildConversionReport,
  CONVERSION_REPORT_SCHEMA_VERSION,
  CONVERSION_TRADE_IDS,
  type ConversionReportInput,
  formatConversionReportMarkdown,
  serializeConversionReportJson,
} from '../docs/conversion-report'
import { buildConversionReportSheet } from '../docs/sheets/conversion-report-sheet'
import { compileDocumentSet } from '../docs/composer'
import { collectLayersUsed, computeSheetLayout } from '../docs/titleblock'
import { DEFAULT_DOCUMENT_CONFIG, type DocumentSetConfig } from '../docs/types'

function createSampleInput(): ConversionReportInput {
  return {
    houseSlug: 'harbor-ridge-residence',
    projectName: 'Harbor Ridge Residence',
    projectNumber: 'HR-2026-04',
    generatedAt: '2026-11-30T12:00:00.000Z',
    inputFingerprints: {
      'plan-2f.png': 'bbbb2222bbbb2222bbbb2222bbbb2222bbbb2222bbbb2222bbbb2222bbbb2222',
      'plan-1f.png': 'aaaa1111aaaa1111aaaa1111aaaa1111aaaa1111aaaa1111aaaa1111aaaa1111',
    },
    blueprintReconciliation: [
      {
        metric: 'Total Conditioned Area',
        blueprintTruthValue: '2,840 SF',
        compiledModelValue: '2,838 SF',
        delta: '-2 SF (-0.07%)',
        status: 'within-tolerance',
        sourceRef: 'Sheet A0.1 Area Tabulation',
      },
      {
        metric: '1F Overall Width',
        blueprintTruthValue: "48'-0\"",
        compiledModelValue: "48'-0\"",
        delta: '0"',
        status: 'match',
        sourceRef: 'Sheet A1.1 North Dimension Chain',
      },
    ],
    datumResolutions: [
      {
        levelId: 'level-2f',
        floorTag: '2F',
        baseElevationM: 3.048,
        plateHeightM: 2.4384,
        floorToFloorM: 2.7432,
        subDatumNotes: 'No section callout on 2F top plate; assumed 8ft nominal ceiling',
        source: 'assumed',
      },
      {
        levelId: 'level-1f',
        floorTag: '1F',
        baseElevationM: 0,
        plateHeightM: 2.7432,
        floorToFloorM: 3.048,
        subDatumNotes: '9ft plate + 11-7/8" TJI joist assembly',
        source: 'verified',
      },
    ],
    layerLocks: [
      {
        id: 'lock-plumb-01',
        scopeKey: 'trade:plumbing',
        contentHash: '9f86d081884c7d659a2feaa0c55ad015',
        lockedNodeIds: ['pipe_1', 'pipe_2', 'pipe_3'],
        lockedAtPhase: 'MEP',
        lockedBy: 'user',
        active: true,
        reason: 'Approved wet-wall stack routing',
      },
      {
        lockId: 'lock-stair-00',
        scopeKey: 'trade:stairs',
        contentHash: '4b227777d4dd1fc61c6f884f48641d02',
        lockedNodeCount: 2,
        lockedAtPhase: 'STAIRS',
        lockedBy: 'agent:chair-1',
        active: false,
        unlockedAt: '2026-11-30T11:15:00.000Z',
      },
    ],
    tradeAudits: [
      {
        trade: 'plumbing',
        status: 'pass',
        defectCodes: [],
        notes: 'IPC DWV 1/4 in/ft slope verified',
      },
      {
        trade: 'structural',
        status: 'warn',
        defectCodes: ['STR-SPAN-02'],
        notes: 'Garage header deflection L/380 near limit',
      },
      {
        trade: 'stairs',
        status: 'pass',
        notes: 'IRC R311.7 headroom >= 6ft-8in',
      },
    ],
    skuStepProvenance: {
      totalSkuInstances: 14,
      resolvedStepInstances: 12,
      uniqueStepParts: 7,
      missingStepSkus: ['PROC-PENDANT-02', 'CUSTOM-RANGE-HOOD-36'],
      manifestSha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    },
    modelingDecisions: [
      {
        category: 'roof',
        summary: 'Adopted 6:12 primary gable pitch with 18" eave overhang',
        rationale: 'Scaled from North & East elevation ridge-to-plate rise',
        confidence: 'inferred',
        sourceRef: 'Sheet A2.1',
        affectedRefs: ['roof_main_n', 'roof_main_s'],
      },
      {
        id: 'DEC-001',
        category: 'foundation',
        summary: '4" post-tensioned slab-on-grade at 0.000m FFL',
        rationale: 'Explicit foundation note #3 on structural general notes',
        confidence: 'verified',
        sourceRef: 'Sheet S0.1',
        affectedRefs: ['slab_1f'],
      },
    ],
  }
}

describe('Pattern 5B — Conversion & Modeling Decisions Report (INV-PLAMO-06)', () => {
  it('produces byte-identical JSON and Markdown regardless of input array or key ordering', () => {
    const inputA = createSampleInput()
    const inputB: ConversionReportInput = {
      ...inputA,
      inputFingerprints: {
        'plan-1f.png': 'aaaa1111aaaa1111aaaa1111aaaa1111aaaa1111aaaa1111aaaa1111aaaa1111',
        'plan-2f.png': 'bbbb2222bbbb2222bbbb2222bbbb2222bbbb2222bbbb2222bbbb2222bbbb2222',
      },
      blueprintReconciliation: [...(inputA.blueprintReconciliation ?? [])].reverse(),
      datumResolutions: [...(inputA.datumResolutions ?? [])].reverse(),
      layerLocks: [...(inputA.layerLocks ?? [])].reverse(),
      tradeAudits: [...(inputA.tradeAudits ?? [])].reverse(),
      skuStepProvenance: {
        ...inputA.skuStepProvenance,
        missingStepSkus: ['CUSTOM-RANGE-HOOD-36', 'PROC-PENDANT-02', 'CUSTOM-RANGE-HOOD-36'],
      },
      modelingDecisions: [...(inputA.modelingDecisions ?? [])].reverse(),
    }

    const reportA = buildConversionReport(inputA)
    const reportB = buildConversionReport(inputB)

    expect(reportA.schemaVersion).toBe(CONVERSION_REPORT_SCHEMA_VERSION)
    expect(serializeConversionReportJson(reportA)).toBe(serializeConversionReportJson(reportB))
    expect(formatConversionReportMarkdown(reportA)).toBe(formatConversionReportMarkdown(reportB))

    // Canonical 6-trade ordering
    expect(reportA.tradeAudits.map((t) => t.trade)).toEqual([...CONVERSION_TRADE_IDS])
    // Datum ordering by baseElevationM ascending (1F before 2F)
    expect(reportA.datumResolutions.map((d) => d.floorTag)).toEqual(['1F', '2F'])
    // Active layer locks sorted ahead of inactive locks
    expect(reportA.layerLocks.map((l) => l.lockId)).toEqual(['lock-plumb-01', 'lock-stair-00'])
    expect(reportA.layerLocks[0]?.lockedNodeCount).toBe(3)
  })

  it('auto-populates unresolvedAmbiguities for assumed datums, missing STEP SKUs, and unresolved decisions, and respects resolvedAmbiguityKeys', () => {
    const baseInput = createSampleInput()
    const report = buildConversionReport({
      ...baseInput,
      modelingDecisions: [
        ...(baseInput.modelingDecisions ?? []),
        {
          id: 'DEC-099',
          category: 'framing',
          summary: 'Ridge beam bearing post pocket under stair landing',
          rationale: 'Missing structural section cut through stair well',
          confidence: 'unresolved',
          sourceRef: 'Sheet S2.1',
        },
      ],
    })

    // 1 assumed datum (`level-2f`) + 2 missing STEP SKUs + 1 unresolved modeling decision = 4 ambiguities
    expect(report.unresolvedAmbiguities.length).toBe(4)
    expect(report.summaryCounts.unresolvedAmbiguityCount).toBe(4)
    expect(report.summaryCounts.assumedDatumCount).toBe(1)
    expect(report.summaryCounts.missingStepSkuCount).toBe(2)

    expect(report.unresolvedAmbiguities.map((a) => a.id)).toEqual([
      'AMB-001',
      'AMB-002',
      'AMB-003',
      'AMB-004',
    ])
    expect(report.unresolvedAmbiguities.map((a) => a.sourceKey)).toEqual([
      'datum:level-2f',
      'sku-step:CUSTOM-RANGE-HOOD-36',
      'sku-step:PROC-PENDANT-02',
      'decision:DEC-099',
    ])

    // Explicitly resolving the assumed datum and one SKU removes only those items
    const resolvedReport = buildConversionReport({
      ...baseInput,
      resolvedAmbiguityKeys: ['level-2f', 'sku-step:PROC-PENDANT-02'],
    })
    expect(resolvedReport.unresolvedAmbiguities.map((a) => a.sourceKey)).toEqual([
      'sku-step:CUSTOM-RANGE-HOOD-36',
    ])
    expect(resolvedReport.unresolvedAmbiguities[0]?.id).toBe('AMB-001')
  })

  it('renders Sheet G0.02 cleanly within paper & drawArea bounds across ARCH_D and compact ANSI_B sizes', () => {
    const report = buildConversionReport(createSampleInput())

    const archDConfig: DocumentSetConfig = {
      ...DEFAULT_DOCUMENT_CONFIG,
      paperSize: 'ARCH_D',
      projectName: report.projectName,
      projectNumber: report.projectNumber,
    }
    const ansiBConfig: DocumentSetConfig = {
      ...archDConfig,
      paperSize: 'ANSI_B',
      unitSystem: 'metric',
    }

    for (const cfg of [archDConfig, ansiBConfig]) {
      const sheet = buildConversionReportSheet({
        report,
        config: cfg,
        sheetIndexPos: 2,
        sheetCount: 14,
      })
      const layout = computeSheetLayout(cfg)

      expect(sheet.sheetId).toBe('G0.02')
      expect(sheet.discipline).toBe('G')
      expect(sheet.scaleLabel).toBe('N.T.S.')
      expect(sheet.scaleRatio).toBeNull()
      expect(sheet.widthMm).toBe(layout.widthMm)
      expect(sheet.heightMm).toBe(layout.heightMm)
      expect(sheet.layersUsed).toEqual(collectLayersUsed(sheet.primitives))
      expect(sheet.layersUsed).toContain('G-ANNO-BDR')
      expect(sheet.layersUsed).toContain('A-ANNO-TTLB')
      expect(sheet.layersUsed).toContain('A-ANNO-TEXT')
      expect(sheet.layersUsed).toContain('A-ANNO-NOTE')

      // Every primitive must stay strictly within physical sheet boundaries
      for (const prim of sheet.primitives) {
        if (prim.kind === 'rect') {
          expect(prim.x).toBeGreaterThanOrEqual(0)
          expect(prim.y).toBeGreaterThanOrEqual(0)
          expect(prim.x + prim.width).toBeLessThanOrEqual(sheet.widthMm + 1e-6)
          expect(prim.y + prim.height).toBeLessThanOrEqual(sheet.heightMm + 1e-6)

          // Table & banner rects inside the left drawing viewport must stay inside layout.drawArea
          const isInsideDrawColumn =
            prim.x >= layout.drawArea.x - 1e-6 && prim.x < layout.titleBlockX - 1
          const isOuterBorder = prim.x <= layout.marginMm + 2
          if (isInsideDrawColumn && !isOuterBorder) {
            expect(prim.x + prim.width).toBeLessThanOrEqual(
              layout.drawArea.x + layout.drawArea.width + 1e-4,
            )
            expect(prim.y + prim.height).toBeLessThanOrEqual(
              layout.drawArea.y + layout.drawArea.height + 1e-4,
            )
          }
        } else if (prim.kind === 'line') {
          expect(Math.min(prim.x1, prim.x2)).toBeGreaterThanOrEqual(0)
          expect(Math.min(prim.y1, prim.y2)).toBeGreaterThanOrEqual(0)
          expect(Math.max(prim.x1, prim.x2)).toBeLessThanOrEqual(sheet.widthMm + 1e-6)
          expect(Math.max(prim.y1, prim.y2)).toBeLessThanOrEqual(sheet.heightMm + 1e-6)
        } else if (prim.kind === 'text') {
          expect(prim.x).toBeGreaterThanOrEqual(0)
          expect(prim.y).toBeGreaterThanOrEqual(0)
          expect(prim.x).toBeLessThanOrEqual(sheet.widthMm + 1e-6)
          expect(prim.y).toBeLessThanOrEqual(sheet.heightMm + 1e-6)
        }
      }
    }

    // Sheet compilation is byte-deterministic for identical inputs
    const sheet1 = buildConversionReportSheet({ report, config: archDConfig })
    const sheet2 = buildConversionReportSheet({ report, config: archDConfig })
    expect(JSON.stringify(sheet1)).toBe(JSON.stringify(sheet2))
  })

  it('enforces INV-PLAMO-06 zero forbidden module imports in conversion-report.ts and conversion-report-sheet.ts', () => {
    const filesToAudit = [
      new URL('../docs/conversion-report.ts', import.meta.url),
      new URL('../docs/sheets/conversion-report-sheet.ts', import.meta.url),
    ]

    const importSpecifierRegex =
      /(?:from\s+['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|require\s*\(\s*['"]([^'"]+)['"]\s*\))/g
    const forbiddenPattern =
      /^(?:node:|fs$|path$|crypto$|zlib$|child_process$|three(?:\/|$)|react(?:-dom)?(?:\/|$)|@pascal-app\/|next(?:\/|$))/

    for (const fileUrl of filesToAudit) {
      const source = readFileSync(fileUrl, 'utf8')
      const specifiers: string[] = []
      for (const match of source.matchAll(importSpecifierRegex)) {
        const spec = match[1] ?? match[2] ?? match[3]
        if (spec) specifiers.push(spec)
      }
      for (const spec of specifiers) {
        expect(forbiddenPattern.test(spec)).toBe(false)
      }
    }
  })

  it('Phase 3 /audit-fix regressions: serializeConversionReportJson preserves resolvedAmbiguityKeys and normalizeModelingDecisions is permutation-invariant on mixed explicit/implicit IDs', () => {
    const report = buildConversionReport({
      ...createSampleInput(),
      resolvedAmbiguityKeys: ['level-2f', 'sku-step:PROC-PENDANT-02'],
    })
    const parsed = JSON.parse(serializeConversionReportJson(report))
    expect(parsed.summaryCounts.unresolvedAmbiguityCount).toBe(
      report.summaryCounts.unresolvedAmbiguityCount,
    )
    expect(parsed.unresolvedAmbiguities).toEqual(report.unresolvedAmbiguities)

    const decA = {
      id: 'DEC-010',
      category: 'a',
      summary: 'x',
      rationale: 'r',
      confidence: 'verified' as const,
    }
    const decB = {
      category: 'm',
      summary: 'y',
      rationale: 'r',
      confidence: 'verified' as const,
    }
    const decC = {
      id: 'DEC-001',
      category: 'z',
      summary: 'z',
      rationale: 'r',
      confidence: 'verified' as const,
    }
    const rABC = buildConversionReport({
      houseSlug: 'perm-test',
      modelingDecisions: [decA, decB, decC],
    })
    const rCAB = buildConversionReport({
      houseSlug: 'perm-test',
      modelingDecisions: [decC, decA, decB],
    })
    expect(rABC.modelingDecisions).toEqual(rCAB.modelingDecisions)
    expect(serializeConversionReportJson(rABC)).toBe(serializeConversionReportJson(rCAB))

    // Phase 4 regression: unresolvedAmbiguities permutation-invariance under duplicate sourceKey & mixed explicit/implicit IDs
    const amb1 = {
      sourceKey: 'dup:key',
      category: 'datum' as const,
      description: 'First variant',
      impact: 'Impact A',
      recommendedAction: 'Action A',
    }
    const amb2 = {
      id: 'AMB-010',
      sourceKey: 'dup:key',
      category: 'datum' as const,
      description: 'Second variant',
      impact: 'Impact B',
      recommendedAction: 'Action B',
    }
    const amb3 = {
      sourceKey: 'other:key',
      category: 'datum' as const,
      description: 'Third variant',
    }
    const ambRes1 = buildConversionReport({
      houseSlug: 'perm-amb',
      unresolvedAmbiguities: [amb1, amb2, amb3],
    })
    const ambRes2 = buildConversionReport({
      houseSlug: 'perm-amb',
      unresolvedAmbiguities: [amb3, amb2, amb1],
    })
    expect(ambRes1.unresolvedAmbiguities).toEqual(ambRes2.unresolvedAmbiguities)
    expect(serializeConversionReportJson(ambRes1)).toBe(serializeConversionReportJson(ambRes2))

    // Round 2 /audit-fix regressions:
    // 1. Duplicate tradeAudits entries are permutation-invariant (fail > warn > pass)
    // 2. "__proto__" in inputFingerprints is retained as an own property without mutating Object.prototype
    // 3. Invalid runtime union values (category, status, source, confidence) normalize safely without throwing
    // 4. Backticks in Markdown cells never break GFM table columns
    const fpWithProto = JSON.parse('{"__proto__":"deadbeef01","spec.md":"cafe1234"}') as Record<string, string>
    const tradesForward = [
      { trade: 'structural' as const, status: 'pass' as const },
      { trade: 'structural' as const, status: 'fail' as const, defectCodes: ['STR-01'] },
    ]
    const tradesRev = [...tradesForward].reverse()

    const r1 = buildConversionReport({
      houseSlug: 'harbor`slug',
      inputFingerprints: fpWithProto,
      tradeAudits: tradesForward,
      blueprintReconciliation: [
        {
          metric: 'Area',
          blueprintTruthValue: '100',
          compiledModelValue: '100',
          delta: '0',
          status: 'INVALID_STATUS' as unknown as 'match',
          sourceRef: 'A1',
        },
      ],
      unresolvedAmbiguities: [
        {
          category: 'toString' as unknown as 'general',
          description: 'Check 5`-6" note',
        },
      ],
    })
    const r2 = buildConversionReport({
      houseSlug: 'harbor`slug',
      inputFingerprints: fpWithProto,
      tradeAudits: tradesRev,
      blueprintReconciliation: [
        {
          metric: 'Area',
          blueprintTruthValue: '100',
          compiledModelValue: '100',
          delta: '0',
          status: 'INVALID_STATUS' as unknown as 'match',
          sourceRef: 'A1',
        },
      ],
      unresolvedAmbiguities: [
        {
          category: 'toString' as unknown as 'general',
          description: 'Check 5`-6" note',
        },
      ],
    })
    expect(serializeConversionReportJson(r1)).toBe(serializeConversionReportJson(r2))
    expect(r1.summaryCounts.inputFingerprintCount).toBe(2)
    expect(Object.hasOwn(r1.inputFingerprints, '__proto__')).toBe(true)
    expect(r1.tradeAudits.find((t) => t.trade === 'structural')?.status).toBe('fail')
    expect(r1.blueprintReconciliation[0]?.status).toBe('unverified')
    expect(r1.unresolvedAmbiguities[0]?.category).toBe('general')
    const md = formatConversionReportMarkdown(r1)
    expect(md).not.toContain('harbor`slug')
    expect(md).toContain("harbor'slug")

    // Round 3 /audit-fix regressions:
    // 1. Duplicate explicit decision IDs ('DEC-001' x2) are disambiguated so neither unresolved decision is dropped
    const dupDecReport = buildConversionReport({
      houseSlug: 'harbor-dup-dec',
      modelingDecisions: [
        { id: 'DEC-001', category: 'roof', summary: 'Pitch A', rationale: 'R1', confidence: 'unresolved', sourceRef: 'S1' },
        { id: 'DEC-001', category: 'roof', summary: 'Pitch B', rationale: 'R2', confidence: 'unresolved', sourceRef: 'S2' },
      ],
    })
    expect(new Set(dupDecReport.modelingDecisions.map((d) => d.id)).size).toBe(2)
    expect(dupDecReport.unresolvedAmbiguities.filter((a) => a.category === 'modeling-decision')).toHaveLength(2)

    // 2. Astral Unicode in contentHash never produces lone UTF-16 surrogates in Sheet G0.02 shortHash
    const emojiLockReport = buildConversionReport({
      houseSlug: 'harbor-emoji-hash',
      layerLocks: [
        {
          lockId: 'lk-1',
          scopeKey: 'trade:shell',
          contentHash: 'hash_🔒🔒🔒🔒🔒🔒🔒🔒🔒🔒',
          lockedNodeCount: 3,
          lockedAtPhase: 'SHELL',
          lockedBy: 'user',
          active: true,
        },
      ],
    })
    const emojiSheet = buildConversionReportSheet({ report: emojiLockReport })
    const sheetJson = JSON.stringify(emojiSheet)
    // Lone surrogates serialize as \ud800..\udfff escape sequences in JSON.stringify
    expect(/\\ud[89ab][0-9a-f]{2}|\\ud[c-f][0-9a-f]{2}/i.test(sheetJson)).toBe(false)

    // Round 4 /audit-fix regressions:
    // 1. Deduplicated lockedNodeIds count, totalSkuInstances floor, explicit ambiguity id precedence, and config.projectName banner override + narrow-column non-zero reservation
    const r4Report = buildConversionReport({
      houseSlug: 'harbor-r4',
      projectName: 'Fallback Project Name',
      layerLocks: [
        {
          lockId: 'lk-dup',
          scopeKey: 'nodeIds:a,b',
          contentHash: 'deadbeef1234',
          lockedNodeIds: ['wall_a', 'wall_a', 'wall_b'],
          lockedAtPhase: 'SHELL',
          lockedBy: 'user',
          active: true,
        },
      ],
      skuStepProvenance: {
        totalSkuInstances: 1,
        resolvedStepInstances: 2,
        uniqueStepParts: 1,
        missingStepSkus: ['SKU-MISS-1', 'SKU-MISS-2'],
      },
      modelingDecisions: [
        {
          id: 'DEC-10',
          category: 'roof',
          summary: 'Ridge height assumed',
          rationale: 'Blurry elevation',
          confidence: 'unresolved',
          sourceRef: 'A2.1',
        },
      ],
      unresolvedAmbiguities: [
        {
          id: 'CUSTOM-AMB-99',
          category: 'modeling-decision',
          sourceKey: 'decision:DEC-10',
          description: 'Explicit caller override for DEC-10',
          impact: 'Permit hold',
          recommendedAction: 'Field verify ridge',
        },
      ],
    })
    expect(r4Report.layerLocks[0]!.lockedNodeCount).toBe(2)
    expect(r4Report.skuStepProvenance.totalSkuInstances).toBe(4)
    expect(r4Report.unresolvedAmbiguities.find((a) => a.sourceKey === 'decision:DEC-10')?.id).toBe('CUSTOM-AMB-99')

    const narrowCfg: DocumentSetConfig = {
      ...DEFAULT_DOCUMENT_CONFIG,
      projectName: 'Override Harbor Title',
      paperSize: 'ANSI_B',
    }
    const r4Sheet = buildConversionReportSheet({ report: r4Report, config: narrowCfg })
    const sheetTexts = r4Sheet.primitives
      .filter((p) => p.kind === 'text')
      .map((p) => (p as { text: string }).text)
    expect(sheetTexts.some((t) => t.includes('OVERRIDE HARBOR TITLE'))).toBe(true)

    // 2. compileDocumentSet memoizes even when configOverrides contains literal 'circ:' substring
    const sceneNodes = {
      bldg_1: {
        id: 'bldg_1',
        type: 'building',
        name: 'Building circ:literal test',
        children: ['lvl_1'],
      },
      lvl_1: {
        id: 'lvl_1',
        type: 'level',
        parentId: 'bldg_1',
        name: 'Level 1',
        level: 0,
        elevation: 0,
        height: 2.8,
        children: [],
      },
    } as unknown as Parameters<typeof compileDocumentSet>[0]
    const set1 = compileDocumentSet(sceneNodes, {
      projectName: 'Project circ:token memo check',
      conversionReport: r4Report,
    })
    const set2 = compileDocumentSet(sceneNodes, {
      projectName: 'Project circ:token memo check',
      conversionReport: r4Report,
    })
    expect(set1.sheets.some((s) => s.sheetId === 'G0.02')).toBe(true)
    expect(set2).toBe(set1)
  })
})
