import { describe, expect, test } from 'bun:test'
import {
  buildConversionReport,
  compileDocumentSet,
  CONVERSION_REPORT_SCHEMA_VERSION,
  exportDocumentSetPdf,
  exportSheetDxf,
  renderSheetSvg,
  type ConversionReportInput,
  type SceneNodeLike,
} from '../docs'

function createSampleHouseNodes(): Readonly<Record<string, SceneNodeLike>> {
  return {
    root: {
      id: 'root',
      type: 'building',
      name: 'Plamo Harvest Residence',
      children: ['lvl-1'],
    },
    'lvl-1': {
      id: 'lvl-1',
      type: 'level',
      name: 'First Floor',
      parentId: 'root',
      elevation: 0,
      height: 2.7432,
      children: ['w-north', 'w-east', 'w-south', 'w-west', 'room-living'],
    },
    'w-north': {
      id: 'w-north',
      type: 'wall',
      parentId: 'lvl-1',
      start: [0, 0],
      end: [8, 0],
      thickness: 0.2,
      height: 2.7432,
      exterior: true,
    },
    'w-east': {
      id: 'w-east',
      type: 'wall',
      parentId: 'lvl-1',
      start: [8, 0],
      end: [8, 6],
      thickness: 0.2,
      height: 2.7432,
      exterior: true,
    },
    'w-south': {
      id: 'w-south',
      type: 'wall',
      parentId: 'lvl-1',
      start: [8, 6],
      end: [0, 6],
      thickness: 0.2,
      height: 2.7432,
      exterior: true,
    },
    'w-west': {
      id: 'w-west',
      type: 'wall',
      parentId: 'lvl-1',
      start: [0, 6],
      end: [0, 0],
      thickness: 0.2,
      height: 2.7432,
      exterior: true,
    },
    'room-living': {
      id: 'room-living',
      type: 'zone',
      name: 'Living Room',
      parentId: 'lvl-1',
      polygon: [
        [0, 0],
        [8, 0],
        [8, 6],
        [0, 6],
      ],
    },
  }
}

function createSampleConversionReportInput(): ConversionReportInput {
  return {
    houseSlug: 'plamo-harvest-residence',
    projectName: 'Plamo Harvest Residence',
    projectNumber: 'PH-2026-05',
    generatedAt: '2026-04-01T12:00:00.000Z',
    inputFingerprints: {
      'turn0/floorplan-1f.png': 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90',
      'turn0/elevations.pdf': 'f0e1d2c3b4a5968778695a4b3c2d1e0ff0e1d2c3b4a5968778695a4b3c2d1e0f',
    },
    blueprintReconciliation: [
      {
        metric: '1F Gross Footprint Area',
        blueprintTruthValue: '48.00 m2',
        compiledModelValue: '48.00 m2',
        delta: '0.00 m2',
        status: 'match',
        sourceRef: 'Sheet A1.01',
      },
    ],
    datumResolutions: [
      {
        levelId: 'lvl-1',
        floorTag: '1F',
        baseElevationM: 0,
        plateHeightM: 2.7432,
        floorToFloorM: 3.048,
        subDatumNotes: 'Slab-on-grade FFL 0.000m',
        source: 'verified',
      },
      {
        levelId: 'lvl-attic',
        floorTag: 'ATTIC',
        baseElevationM: 3.048,
        plateHeightM: 1.2,
        floorToFloorM: 1.5,
        subDatumNotes: 'Assumed ridge tie datum',
        source: 'assumed',
      },
    ],
    layerLocks: [
      {
        lockId: 'lock-plumbing-01',
        scopeKey: 'trade:plumbing',
        contentHash: '9f8e7d6c5b4a32109f8e7d6c5b4a3210',
        lockedNodeCount: 12,
        lockedAtPhase: 'MEP',
        lockedBy: 'user',
        active: true,
        reason: 'Approved wet-wall rough-in',
      },
    ],
    tradeAudits: [
      { trade: 'structural', status: 'pass', notes: 'Load path continuous' },
      { trade: 'plumbing', status: 'pass', notes: 'DWV slopes >= 2%' },
      { trade: 'hvac', status: 'pass', notes: 'Trunk static pressure OK' },
      { trade: 'electrical', status: 'pass', notes: 'NEC 210.52 spacing verified' },
      { trade: 'stairs', status: 'pass', notes: 'Single-story (no stair flight)' },
      { trade: 'envelope-docs', status: 'pass', notes: 'Exterior loop closed' },
    ],
    skuStepProvenance: {
      totalSkuInstances: 8,
      resolvedStepInstances: 7,
      uniqueStepParts: 5,
      missingStepSkus: ['SKU-CUSTOM-PENDANT-01'],
      manifestSha256: '1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef',
    },
    modelingDecisions: [
      {
        id: 'DEC-001',
        category: 'envelope',
        summary: '2x6 exterior framing modeled at 200mm nominal assembly thickness',
        rationale: 'Includes exterior sheathing + stucco cladding build-up',
        confidence: 'verified',
        sourceRef: 'Wall Types Legend A0.02',
        affectedRefs: ['w-north', 'w-east', 'w-south', 'w-west'],
      },
    ],
  }
}

describe('Pattern 5B — G0.02 Conversion Report Composer Wiring & Exporters', () => {
  test('(1) omitting conversionReport preserves 100% baseline sheetCount, sheetIds, and G0.01 index', () => {
    const nodes = createSampleHouseNodes()

    const baselineDefault = compileDocumentSet(nodes)
    const baselineEmptyOverrides = compileDocumentSet(nodes, {
      projectName: baselineDefault.model.config.projectName,
    })

    expect(baselineDefault.sheets.some((s) => s.sheetId === 'G0.02')).toBe(false)
    expect(baselineDefault.sheetIndex.some((s) => s.sheetId === 'G0.02')).toBe(false)
    expect(baselineDefault.sheets[0]?.sheetId).toBe('G0.01')

    expect(baselineEmptyOverrides.sheets.length).toBe(baselineDefault.sheets.length)
    expect(baselineEmptyOverrides.sheets.map((s) => s.sheetId)).toEqual(
      baselineDefault.sheets.map((s) => s.sheetId),
    )
    expect(baselineEmptyOverrides.sheetIndex).toEqual(baselineDefault.sheetIndex)
  })

  test('(2) passing conversionReport inserts G0.02 right after G0.01 and lists G0.02 in G0.01 Sheet Index', () => {
    const nodes = createSampleHouseNodes()
    const baseline = compileDocumentSet(nodes)

    const reportInput = createSampleConversionReportInput()
    const compiledReport = buildConversionReport(reportInput)
    expect(compiledReport.schemaVersion).toBe(CONVERSION_REPORT_SCHEMA_VERSION)

    // Test both pre-built ConversionReport and raw ConversionReportInput
    const withCompiledReport = compileDocumentSet(nodes, {
      conversionReport: compiledReport,
    })
    const withRawReportInput = compileDocumentSet(nodes, {
      conversionReport: reportInput,
    })

    expect(withCompiledReport.sheets.length).toBe(baseline.sheets.length + 1)
    expect(withRawReportInput.sheets.map((s) => s.sheetId)).toEqual(
      withCompiledReport.sheets.map((s) => s.sheetId),
    )

    // Sheet sequence: G0.01 at index 0, G0.02 at index 1, followed by exact baseline non-cover sheets
    expect(withCompiledReport.sheets[0]?.sheetId).toBe('G0.01')
    expect(withCompiledReport.sheets[1]?.sheetId).toBe('G0.02')
    expect(withCompiledReport.sheets[1]?.discipline).toBe('G')
    expect(withCompiledReport.sheets[1]?.title).toBe('Conversion & Modeling Decisions Report')
    expect(withCompiledReport.sheets.slice(2).map((s) => s.sheetId)).toEqual(
      baseline.sheets.slice(1).map((s) => s.sheetId),
    )

    // Synchronized sheetIndex
    expect(withCompiledReport.sheetIndex.length).toBe(baseline.sheetIndex.length + 1)
    expect(withCompiledReport.sheetIndex[0]?.sheetId).toBe('G0.01')
    expect(withCompiledReport.sheetIndex[1]).toEqual({
      sheetId: 'G0.02',
      discipline: 'G',
      title: 'Conversion & Modeling Decisions Report',
      scaleLabel: 'N.T.S.',
    })

    // Title-block `SHEET (k OF N)` pagination stamped across all sheets
    const totalCount = withCompiledReport.sheets.length
    for (let idx = 0; idx < withCompiledReport.sheets.length; idx++) {
      const sheet = withCompiledReport.sheets[idx]!
      const expectedStamp = `SHEET (${idx + 1} OF ${totalCount})`
      const hasStamp = sheet.primitives.some(
        (pr) => pr.kind === 'text' && pr.text === expectedStamp,
      )
      expect(hasStamp).toBe(true)
    }

    // Cover sheet G0.01 rendered primitives list G0.02 in the Drawing Index table
    const coverSheet = withCompiledReport.sheets[0]!
    const coverTexts = coverSheet.primitives
      .filter((pr): pr is Extract<typeof pr, { readonly kind: 'text' }> => pr.kind === 'text')
      .map((pr) => pr.text)
    expect(coverTexts.some((t) => t.includes('G0.02'))).toBe(true)
  })

  test('(3) exporting full DocumentSet with G0.02 via SVG, PDF, and DXF pipelines succeeds cleanly', () => {
    const nodes = createSampleHouseNodes()
    const docSet = compileDocumentSet(nodes, {
      conversionReport: createSampleConversionReportInput(),
    })

    const g002 = docSet.sheets.find((s) => s.sheetId === 'G0.02')
    expect(g002).toBeDefined()

    // SVG export for G0.02 sheet
    const g002Svg = renderSheetSvg(g002!)
    expect(typeof g002Svg).toBe('string')
    expect(g002Svg).toContain('<svg')
    expect(g002Svg).toContain('G0.02')

    // PDF export (full multi-page set including G0.02)
    const pdfBytes = exportDocumentSetPdf(docSet.sheets)
    expect(pdfBytes).toBeInstanceOf(Uint8Array)
    expect(pdfBytes.byteLength).toBeGreaterThan(500)
    const pdfHeader = new TextDecoder().decode(pdfBytes.subarray(0, 5))
    expect(pdfHeader).toBe('%PDF-')

    // DXF export for G0.02 sheet
    const g002Dxf = exportSheetDxf(g002!)
    expect(typeof g002Dxf).toBe('string')
    expect(g002Dxf).toContain('SECTION')
    expect(g002Dxf).toContain('EOF')
  })
})
