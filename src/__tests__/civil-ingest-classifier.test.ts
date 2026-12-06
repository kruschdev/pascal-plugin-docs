import { describe, expect, test } from 'bun:test'
import {
  classifyBlueprintDocument,
  classifySheetPage,
  extractFieldMarkups,
  extractMatchlineRefs,
} from '../ingest'

describe('Civil Grading & Drainage Sheet Classification + Field Markup Extraction', () => {
  test('detects raster LAWA airport grading sheet with Bluebeam CLSM remediation annotations', () => {
    const page = classifySheetPage({
      pageNumber: 1,
      text: 'Bottom 87.5\nCLSM to 93.0\n\n534\n530\n533\n527\n526 532 529\n531\n528\n',
      widthPts: 2252.89,
      heightPts: 2517.85,
    })

    expect(page.isArchDrawingSheet).toBe(true)
    expect(page.isRasterWithAnnotations).toBe(true)
    expect(page.priority).toBe('critical')
    expect(page.fieldMarkups).toHaveLength(1)
    expect(page.fieldMarkups?.[0]).toMatchObject({
      category: 'remediation',
      bottomElevFt: 87.5,
      topElevFt: 93.0,
    })
  })

  test('detects raster LAWA airport drainage sheet with Elect crossing / RFI pending redline', () => {
    const page = classifySheetPage({
      pageNumber: 1,
      text: 'Elect crossing\nRFI pending\n',
      widthPts: 2152.8,
      heightPts: 2247.49,
    })

    expect(page.isArchDrawingSheet).toBe(true)
    expect(page.isRasterWithAnnotations).toBe(true)
    expect(page.priority).toBe('critical')
    expect(page.fieldMarkups).toHaveLength(1)
    expect(page.fieldMarkups?.[0]?.category).toBe('rfi-hold')
    expect(page.fieldMarkups?.[0]?.rawText).toContain('RFI pending')
  })

  test('classifies hyphenated civil grading, drainage, and utility sheet IDs + matchline refs', () => {
    const grading = classifySheetPage({
      pageNumber: 2,
      text: 'C-GP-107 ITF WEST ECONOMY PARKING GRADING PLAN\nGRADING LIMIT\nMATCHLINE - SEE SHEET C-GP-108',
      widthPts: 2592,
      heightPts: 1728,
    })
    expect(grading.sheetId).toBe('C-GP-107')
    expect(grading.kind).toBe('grading-plan')
    expect(grading.priority).toBe('critical')
    expect(grading.matchlineRefs).toEqual(['C-GP-108'])

    const drainage = classifySheetPage({
      pageNumber: 3,
      text: 'LAWA WITF DRAINAGE PLAN 2\nSHEET C-ST-108 / WITF-DA-5605\nCONCRETE BLANKET SHALL BE PROVIDED WHERE COVER IS LESS THAN 3\'-0"',
      annotationsText: 'Elect crossing\nRFI pending',
      widthPts: 2592,
      heightPts: 1728,
    })
    expect(drainage.sheetId).toBe('C-ST-108')
    expect(drainage.kind).toBe('drainage-plan')
    expect(drainage.priority).toBe('critical')
    expect(drainage.fieldMarkups?.map((m) => m.category)).toEqual(['rfi-hold', 'cover-constraint'])
    const coverNotice = drainage.fieldMarkups?.find((m) => m.category === 'cover-constraint')
    expect(coverNotice?.minCoverFt).toBe(3)

    const utility = classifySheetPage({
      pageNumber: 4,
      text: 'C-UT-201 WET UTILITY PLAN',
      widthPts: 2592,
      heightPts: 1728,
    })
    expect(utility.sheetId).toBe('C-UT-201')
    expect(utility.kind).toBe('utility-plan')
    expect(utility.priority).toBe('recommended')

    const summary = classifyBlueprintDocument([grading, drainage, utility].map((p, idx) => ({
      pageNumber: idx + 1,
      text: idx === 0 ? 'C-GP-107 GRADING PLAN' : idx === 1 ? 'C-ST-108 WITF DRAINAGE PLAN' : 'C-UT-201 UTILITY PLAN',
      widthPts: 2592,
      heightPts: 1728,
    })))
    expect(summary.documentKind).toBe('permit-plan-set')
    expect(summary.criticalPages).toEqual([1, 2])
  })

  test('extractMatchlineRefs deduplicates multiple matchlines and extractFieldMarkups handles empty input', () => {
    expect(extractFieldMarkups('')).toEqual([])
    expect(
      extractMatchlineRefs(
        'MATCHLINE - SEE SHEET C-GP-107\nMATCHLINE - SEE SHEET C-GP-108\nMATCHLINE SEE SHEET C-GP-107',
      ),
    ).toEqual(['C-GP-107', 'C-GP-108'])
  })

  test('Phase 3 /audit-fix regressions (BUG-D1..D3, OPT-D1, CON-D1)', () => {
    // BUG-D1: Linear-time execution on 50k-char single-line input without RFI (no O(N^2) ReDoS)
    const t0 = performance.now()
    const longMarkups = extractFieldMarkups('water crossing ' + 'x'.repeat(50_000))
    const elapsedMs = performance.now() - t0
    expect(elapsedMs).toBeLessThan(150)
    expect(longMarkups).toHaveLength(1)
    expect(longMarkups[0]?.category).toBe('rfi-hold')

    // BUG-D2: Raster sheet with empty base text and separated annotationsText triggers isRasterWithAnnotations
    const sepAnnot = classifySheetPage({
      pageNumber: 2,
      text: '',
      annotationsText: 'Elect crossing\nRFI pending',
      widthPts: 2592,
      heightPts: 1728,
    })
    expect(sepAnnot.isRasterWithAnnotations).toBe(true)
    expect(sepAnnot.priority).toBe('recommended')
    expect(sepAnnot.fieldMarkups?.[0]?.category).toBe('rfi-hold')

    // BUG-D3: Architectural feet-and-inches (2'-6" -> 2.5) and prefix/suffix MIN. COVER phrasings
    const cover1 = extractFieldMarkups('CONCRETE BLANKET WHERE COVER < 2\'-6"')
    expect(cover1[0]?.minCoverFt).toBeCloseTo(2.5, 3)
    const cover2 = extractFieldMarkups('PROVIDE 3\'-6" MINIMUM COVER OVER STORM DRAIN')
    expect(cover2[0]?.minCoverFt).toBeCloseTo(3.5, 3)
    const cover3 = extractFieldMarkups('MIN. COVER: 2\'-9"')
    expect(cover3[0]?.minCoverFt).toBeCloseTo(2.75, 3)

    // OPT-D1: Top-of-sheet MATCHLINE reference does not hijack sheetId/kind from title block
    const matchlineSheet = classifySheetPage({
      pageNumber: 2,
      text: 'MATCHLINE - SEE SHEET C-ST-108\nITF WEST PARKING\nSHEET C-GP-107',
      widthPts: 2592,
      heightPts: 1728,
    })
    expect(matchlineSheet.sheetId).toBe('C-GP-107')
    expect(matchlineSheet.kind).toBe('grading-plan')
    expect(matchlineSheet.matchlineRefs).toEqual(['C-ST-108'])

    // CON-D1: [A-Z]{2,6}-ST- sheet IDs classify as drainage-plan in parity with SHEET_ID_RE
    const stormProfile = classifySheetPage({
      pageNumber: 3,
      text: 'WITF-ST-5605 STORM SEWER PROFILE',
      widthPts: 2592,
      heightPts: 1728,
    })
    expect(stormProfile.sheetId).toBe('WITF-ST-5605')
    expect(stormProfile.kind).toBe('drainage-plan')
  })

  test('Phase 4 delta convergence regressions (D4-BUG1..2, D4-OPT1..3)', () => {
    // D4-BUG1: Matchline-only sheet without its own title-block ID does not adopt neighbor sheetId
    const matchlineOnly = classifySheetPage({
      pageNumber: 5,
      text: 'GRADING PLAN\nMATCHLINE - SEE SHEET C-ST-108',
      widthPts: 2592,
      heightPts: 1728,
    })
    expect(matchlineOnly.sheetId).toBeNull()
    expect(matchlineOnly.kind).toBe('grading-plan')
    expect(matchlineOnly.matchlineRefs).toEqual(['C-ST-108'])

    // D4-BUG2: SSW sheet IDs are extracted and stripped in MATCHLINE_REF_RE
    const sswMatchline = classifySheetPage({
      pageNumber: 6,
      text: 'MATCHLINE - SEE SHEET SSW1\nFLOOR PLAN',
      widthPts: 2592,
      heightPts: 1728,
    })
    expect(sswMatchline.sheetId).toBeNull()
    expect(sswMatchline.kind).toBe('floor-plan')
    expect(sswMatchline.matchlineRefs).toEqual(['SSW1'])

    // D4-OPT1: RFI followed by utility crossing on NEXT line + separate RFI and crossing on same sheet
    const nextLineCrossing = extractFieldMarkups('RFI PENDING\nElect crossing')
    expect(nextLineCrossing).toHaveLength(1)
    expect(nextLineCrossing[0]?.label).toBe('Utility crossing RFI hold')
    expect(nextLineCrossing[0]?.rawText).toContain('Elect crossing')

    const multiRfi = extractFieldMarkups('RFI #12 - footing step\nWater crossing\nRFI #15 pending')
    expect(multiRfi).toHaveLength(2)
    expect(multiRfi[1]?.label).toBe('Utility crossing RFI hold')

    // D4-OPT2: Matchline refs inside annotationsText are extracted
    const annotMatchline = classifySheetPage({
      pageNumber: 2,
      text: '',
      annotationsText: 'Elect crossing\nRFI pending\nMATCHLINE - SEE SHEET C-GP-108',
      widthPts: 2592,
      heightPts: 1728,
    })
    expect(annotMatchline.matchlineRefs).toEqual(['C-GP-108'])

    // D4-OPT3: Multi-line wrapped cover constraint captures dimension on the following line
    const wrappedCover = extractFieldMarkups(
      'CONCRETE BLANKET SHALL BE PROVIDED\nWHERE COVER IS LESS THAN 3\'-0"',
    )
    expect(wrappedCover).toHaveLength(1)
    expect(wrappedCover[0]?.minCoverFt).toBe(3)
  })
})
