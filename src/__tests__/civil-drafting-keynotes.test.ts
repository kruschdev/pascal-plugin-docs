import { describe, expect, test } from 'bun:test'
import {
  auditKeynoteBijection,
  CAD_LAYER_SPECS,
  CIVIL_UTILITY_LAYER_MAP,
  emitInlineLabeledUtilityLine,
  exportDocumentSetPdf,
  exportSheetDxf,
  renderSheetSvg,
  type SheetDocument,
  type SheetPrimitive,
} from '../docs'

describe('Civil Drafting Layers, Inline Utility Linetypes & Keynote Bijection Lint', () => {
  test('registers all 7 AIA/NCS civil grading & utility layers in CAD_LAYER_SPECS', () => {
    const civilLayers = ['C-GRAD', 'C-GRAD-EXST', 'C-STRM', 'C-SSWR', 'C-WATR', 'C-ELEC', 'C-GAS'] as const
    for (const id of civilLayers) {
      expect(CAD_LAYER_SPECS[id]).toBeDefined()
      expect(CAD_LAYER_SPECS[id].id).toBe(id)
      expect(CAD_LAYER_SPECS[id].lineweightMm).toBeGreaterThan(0)
    }
    expect(CIVIL_UTILITY_LAYER_MAP.SD).toBe('C-STRM')
    expect(CIVIL_UTILITY_LAYER_MAP.E).toBe('C-ELEC')
    expect(CIVIL_UTILITY_LAYER_MAP.FW).toBe('C-WATR')
  })

  test('emitInlineLabeledUtilityLine emits upright broken-line utility runs for proposed & existing trades and exports cleanly to SVG/PDF/DXF', () => {
    const primitives: SheetPrimitive[] = []
    const proposedCount = emitInlineLabeledUtilityLine(primitives, {
      trade: 'SD',
      pointsMm: [
        [20, 40],
        [100, 40],
        [100, 120],
      ],
      status: 'proposed',
      labelIntervalMm: 30,
    })
    const existingCount = emitInlineLabeledUtilityLine(primitives, {
      trade: 'E',
      pointsMm: [
        [100, 100],
        [20, 60], // right-to-left diagonal -> must flip upright into (-90, 90]
      ],
      status: 'existing',
      labelIntervalMm: 30,
    })
    // Short segment (< minLabelSpan) emits solid line without crowding text
    const shortCount = emitInlineLabeledUtilityLine(primitives, {
      trade: 'W',
      pointsMm: [
        [10, 10],
        [13, 10],
      ],
    })

    expect(proposedCount).toBeGreaterThan(4)
    expect(existingCount).toBeGreaterThan(2)
    expect(shortCount).toBe(1)

    const sdTexts = primitives.filter((p) => p.kind === 'text' && p.layer === 'C-STRM')
    expect(sdTexts.length).toBeGreaterThanOrEqual(2)
    expect(sdTexts.every((t) => t.kind === 'text' && t.text === 'SD')).toBe(true)

    const electTexts = primitives.filter((p) => p.kind === 'text' && p.layer === 'C-ELEC')
    expect(electTexts.length).toBeGreaterThanOrEqual(1)
    for (const t of electTexts) {
      if (t.kind === 'text') {
        expect(t.text).toBe('(E)')
        expect(t.rotationDeg ?? 0).toBeGreaterThan(-90)
        expect(t.rotationDeg ?? 0).toBeLessThanOrEqual(90)
      }
    }

    const sheet: SheetDocument = {
      sheetId: 'C-ST-108',
      discipline: 'A',
      title: 'Drainage Utility Test',
      subtitle: 'Inline Utility Linetypes',
      scaleLabel: '1" = 20\'-0"',
      scaleRatio: 240,
      paperSize: 'ARCH_D',
      widthMm: 914.4,
      heightMm: 609.6,
      unitSystem: 'imperial',
      primitives,
      layersUsed: ['C-STRM', 'C-ELEC', 'C-WATR'],
      notes: [],
    }
    const svg = renderSheetSvg(sheet, { theme: 'plot-white' })
    expect(svg).toContain('C-STRM')
    expect(svg).toContain('>SD<')
    expect(svg).toContain('>(E)<')
    expect(svg).not.toContain('NaN')

    const dxf = exportSheetDxf(sheet)
    expect(dxf).toContain('C-STRM')
    expect(dxf).toContain('C-ELEC')

    const pdfBytes = exportDocumentSetPdf([sheet], { theme: 'plot-white' })
    expect(pdfBytes.byteLength).toBeGreaterThan(500)
  })

  test('auditKeynoteBijection enforces 1:1 parity between plan bubbles and Construction Notes table', () => {
    const clean = auditKeynoteBijection('C-ST-108', ['1', '2', '3', '2'], [' 1 ', '2', '3'])
    expect(clean.ok).toBe(true)
    expect(clean.matchedCount).toBe(3)
    expect(clean.orphanKeys).toEqual([])
    expect(clean.unusedKeys).toEqual([])
    expect(clean.findings).toEqual([])

    const broken = auditKeynoteBijection('C-ST-108', ['1', '14', '20'], ['1', '2', '20'])
    expect(broken.ok).toBe(false)
    expect(broken.matchedCount).toBe(2)
    expect(broken.orphanKeys).toEqual(['14'])
    expect(broken.unusedKeys).toEqual(['2'])
    expect(broken.findings.map((f) => f.code)).toEqual(['DOC-KEYNOTE-ORPHAN', 'DOC-KEYNOTE-UNUSED'])
    expect(broken.findings[0]?.severity).toBe('warning')
    expect(broken.findings[1]?.severity).toBe('info')
  })

  test('Wave 2 /audit-fix regressions (W2-BUG1, W2-OPT1, W2-CON1)', () => {
    // W2-BUG1: Long custom label caps labelCount so consecutive labels never collide or erase line segments
    const longPrims: SheetPrimitive[] = []
    emitInlineLabeledUtilityLine(longPrims, {
      trade: 'SD',
      label: '12" RCP STORM DRAIN (PROP)',
      pointsMm: [
        [0, 0],
        [100, 0],
      ],
    })
    const longTexts = longPrims.filter((p) => p.kind === 'text')
    const longLines = longPrims.filter((p) => p.kind === 'line')
    expect(longTexts).toHaveLength(1)
    expect(longLines).toHaveLength(2)

    // W2-BUG1b: Large fontSizeMm with tight labelIntervalMm stays non-overlapping
    const densePrims: SheetPrimitive[] = []
    emitInlineLabeledUtilityLine(densePrims, {
      trade: 'IRR',
      status: 'existing',
      fontSizeMm: 5,
      labelIntervalMm: 10,
      pointsMm: [
        [0, 0],
        [100, 0],
      ],
    })
    const denseTexts = densePrims.filter((p): p is Extract<SheetPrimitive, { kind: 'text' }> => p.kind === 'text')
    expect(denseTexts.length).toBeLessThanOrEqual(4)
    for (let i = 1; i < denseTexts.length; i += 1) {
      expect(denseTexts[i]!.x - denseTexts[i - 1]!.x).toBeGreaterThanOrEqual(21)
    }

    // W2-OPT1: Malformed runtime trade falls back cleanly to C-SITE + 'UTIL' / '(UTIL)' without throwing
    const fallbackPrims: SheetPrimitive[] = []
    expect(() =>
      emitInlineLabeledUtilityLine(fallbackPrims, {
        trade: undefined as unknown as 'SD',
        pointsMm: [
          [0, 0],
          [50, 0],
        ],
      }),
    ).not.toThrow()
    const fbText = fallbackPrims.find((p): p is Extract<SheetPrimitive, { kind: 'text' }> => p.kind === 'text')
    expect(fbText?.layer).toBe('C-SITE')
    expect(fbText?.text).toBe('UTIL')

    // W2-CON1: Horizontal left-to-right segments emit positive 0 (never -0) for rotationDeg
    expect(Object.is(fbText?.rotationDeg, 0)).toBe(true)

    // W2-P4-OPT1: Invalid/empty/prototype options.layer override falls back to CIVIL_UTILITY_LAYER_MAP[safeTrade]
    const invalidLayerPrims: SheetPrimitive[] = []
    emitInlineLabeledUtilityLine(invalidLayerPrims, {
      trade: 'SD',
      layer: '' as unknown as 'C-STRM',
      pointsMm: [
        [0, 0],
        [50, 0],
      ],
    })
    expect(invalidLayerPrims.every((p) => p.layer === 'C-STRM')).toBe(true)
  })
})
