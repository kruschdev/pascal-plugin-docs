import { describe, expect, test } from 'bun:test'
import { docsAgentOperations } from '../agent-operations'
import { compileDocumentSet } from '../docs/composer'
import {
  auditDocumentSetDrafting,
  auditSheetDrafting,
  estimateSheetTextBoundsMm,
} from '../docs/drafting-lint'
import {
  DXF_CAP_HEIGHT_RATIO,
  encodeDxfUnicode,
  exportSheetDxf,
  sanitizeDxfText,
} from '../docs/export-dxf'
import { escapeXml, renderSheetSvg } from '../docs/export-svg'
import {
  computeSheetLayout,
  drawArchitecturalTable,
  truncateText,
} from '../docs/titleblock'
import {
  CAD_LAYER_SPECS,
  DEFAULT_DOCUMENT_CONFIG,
  PRELIMINARY_DISCLAIMER_TEXT,
  type CadLayerId,
  type PaperSizeId,
  type SceneNodeLike,
  type SheetDocument,
  type SheetPrimitive,
} from '../docs/types'
import { MM_PER_INCH, PAPER_SIZES } from '../docs/units'

const SAMPLE_SCENE: Record<string, SceneNodeLike> = {
  lvl1: { id: 'lvl1', type: 'level', name: 'Main Floor', level: 0, baseElevation: 0, height: 2.8 },
  w1: { id: 'w1', type: 'wall', parentId: 'lvl1', start: [-5, -3], end: [5, -3], thickness: 0.2, height: 2.8, frontSide: 'exterior' },
  w2: { id: 'w2', type: 'wall', parentId: 'lvl1', start: [-5, 3], end: [5, 3], thickness: 0.2, height: 2.8, frontSide: 'exterior' },
  w3: { id: 'w3', type: 'wall', parentId: 'lvl1', start: [-5, -3], end: [-5, 3], thickness: 0.2, height: 2.8, frontSide: 'exterior' },
  w4: { id: 'w4', type: 'wall', parentId: 'lvl1', start: [5, -3], end: [5, 3], thickness: 0.2, height: 2.8, frontSide: 'exterior' },
  wMid: { id: 'wMid', type: 'wall', parentId: 'lvl1', start: [0, -3], end: [0, 3], thickness: 0.14, height: 2.8 },
  d1: { id: 'd1', type: 'door', parentId: 'w2', wallId: 'w2', position: [6.8, 1.05, 0], width: 0.9144, height: 2.1, swingSide: 'back' },
  d2: { id: 'd2', type: 'door', parentId: 'wMid', wallId: 'wMid', position: [3.0, 1.05, 0], width: 0.8128, height: 2.032 },
  win1: { id: 'win1', type: 'window', parentId: 'w1', wallId: 'w1', position: [1.6, 1.4, 0], width: 1.4, height: 1.3, windowType: 'casement' },
  win2: { id: 'win2', type: 'window', parentId: 'w4', wallId: 'w4', position: [1.8, 1.3, 0], width: 1.4, height: 1.3, windowType: 'casement' },
  z1: { id: 'z1', type: 'zone', parentId: 'lvl1', name: 'Primary Bedroom', polygon: [[-5, -3], [0, -3], [0, 3], [-5, 3]] },
  z2: { id: 'z2', type: 'zone', parentId: 'lvl1', name: 'Living Studio', polygon: [[0, -3], [5, -3], [5, 3], [0, 3]] },
}

function makeBaseSheet(primitives: readonly SheetPrimitive[]): SheetDocument {
  return {
    sheetId: 'A1.99',
    discipline: 'A',
    title: 'SYNTHETIC DRAFTING LINT SHEET',
    subtitle: 'ARCHLANG ADR 0032 TEST',
    scaleLabel: '1 : 50',
    scaleRatio: 50,
    paperSize: 'ARCH_D',
    widthMm: PAPER_SIZES.ARCH_D.widthMm,
    heightMm: PAPER_SIZES.ARCH_D.heightMm,
    unitSystem: 'metric',
    layersUsed: ['A-ANNO-TEXT', 'A-AREA-IDEN', 'A-ANNO-DIMS', 'A-DOOR'],
    notes: [],
    primitives,
  }
}

function hasLoneSurrogate(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const cu = s.charCodeAt(i)
    if (cu >= 0xd800 && cu <= 0xdbff) {
      const next = i + 1 < s.length ? s.charCodeAt(i + 1) : 0
      if (next < 0xdc00 || next > 0xdfff) return true
      i++
    } else if (cu >= 0xdc00 && cu <= 0xdfff) {
      return true
    }
  }
  return false
}

describe('Workstream 3: ArchLang Pattern Harvest (DXF Typography/Unicode & 2D Sheet Drafting Lint)', () => {
  test('DXF cap-height ratio (0.716) scales TEXT group 40 accurately in metric and imperial with 0.5mm floor', () => {
    expect(DXF_CAP_HEIGHT_RATIO).toBe(0.716)

    const metricSheet = makeBaseSheet([
      { kind: 'text', layer: 'A-ANNO-TEXT', x: 100, y: 100, text: 'KITCHEN', fontSizeMm: 2.5 },
      { kind: 'text', layer: 'A-ANNO-TEXT', x: 100, y: 120, text: 'TINY', fontSizeMm: 0.4 },
    ])
    const dxfMetric = exportSheetDxf(metricSheet)
    // 2.5 * 0.716 = 1.79 mm; 0.4 * 0.716 = 0.2864 -> clamped to 0.5 mm
    expect(dxfMetric).toContain('40\n1.79\n1\nKITCHEN\n')
    expect(dxfMetric).toContain('40\n0.5\n1\nTINY\n')

    const imperialSheet: SheetDocument = {
      ...metricSheet,
      unitSystem: 'imperial',
    }
    const dxfImp = exportSheetDxf(imperialSheet)
    const expectedIn = Number(((2.5 * DXF_CAP_HEIGHT_RATIO) / MM_PER_INCH).toFixed(4)).toString()
    expect(dxfImp).toContain(`40\n${expectedIn}\n1\nKITCHEN\n`)
  })

  test('WS3-B2: encodeDxfUnicode & sanitizeDxfText escape literal \\, lone surrogates, NFC Ohm sign, and guard malformed runtime inputs', () => {
    expect(encodeDxfUnicode('A\x00B\x1FC\x7FD')).toBe('ABCD')
    expect(encodeDxfUnicode('Baño Café 主卧 240Ω 10µF €500')).toBe(
      'Ba\\U+00F1o Caf\\U+00E9 \\U+4E3B\\U+5367 240\\U+03A9 10\\U+00B5F \\U+20AC500',
    )
    // Astral plane / emoji degrade to single '?'
    expect(encodeDxfUnicode('Level 🏠🚀')).toBe('Level ??')

    // Lone UTF-16 surrogates (0xD800..0xDFFF) map to '?' (never \U+D83D / \U+DC00)
    expect(encodeDxfUnicode('A\uD83DB\uDC00C\uDFFF')).toBe('A?B?C?')
    expect(sanitizeDxfText('Lone:\uD83D-\uDE00')).toBe('Lone:?-?')
    expect(sanitizeDxfText('Lone:\uD83D')).not.toContain('\\U+D83D')

    // Literal ASCII backslashes escape as \U+005C so user strings never collide with \U+XXXX or MTEXT \P / \L
    expect(encodeDxfUnicode('C:\\Plans\\Unit\\P\\L')).toBe(
      'C:\\U+005CPlans\\U+005CUnit\\U+005CP\\U+005CL',
    )
    expect(sanitizeDxfText('\\U+0041')).toBe('\\U+005CU+0041')

    // U+2126 OHM SIGN normalizes cleanly via NFC at top of sanitizeDxfText to \U+03A9
    expect(sanitizeDxfText('240\u2126')).toBe('240\\U+03A9')
    expect(sanitizeDxfText(null as unknown as string)).toBe('')
    expect(sanitizeDxfText(undefined as unknown as string)).toBe('')

    // Decomposed NFD accents compose to NFC before regexes and \U+XXXX encoding
    const raw = `  Caf${'e\u0301'} Ban\u0303o Ø150 45° ±2mm 12m² 8m³ 100%% 50%Ø — “Quote” ‘A’ • … 🏠\n\t `
    const sanitized = sanitizeDxfText(raw)
    expect(sanitized).toBe(
      `Caf\\U+00E9 Ba\\U+00F1o %%C150 45%%D %%P2mm 12m^2 8m^3 100% % 50% %%C - "Quote" 'A' * ... ?`,
    )

    // Strictly pure 7-bit printable ASCII bytes (`32 <= charCode <= 126`)
    for (let i = 0; i < sanitized.length; i++) {
      const code = sanitized.charCodeAt(i)
      expect(code).toBeGreaterThanOrEqual(32)
      expect(code).toBeLessThanOrEqual(126)
    }

    // Round-trip decode verification matching `cleanDxfText` semantics (`\U+XXXX` -> BMP char)
    const decoded = sanitized.replace(/\\U\+([0-9A-F]{4})/g, (_, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    )
    expect(decoded).toContain('Café Baño')

    const decodedPath = sanitizeDxfText('C:\\Plans\\Unit \\U+0041').replace(
      /\\U\+([0-9A-F]{4})/g,
      (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)),
    )
    expect(decodedPath).toBe('C:\\Plans\\Unit \\U+0041')

    // Runtime guards in exportSheetDxf against non-string prim.text and malformed layersUsed/primitives
    const malformedSheet = {
      ...makeBaseSheet([]),
      layersUsed: undefined,
      primitives: [
        null,
        { kind: 'text', layer: 'A-ANNO-TEXT', x: 50, y: 50, text: null, fontSizeMm: 3 },
        { kind: 'text', layer: 'A-ANNO-TEXT', x: 50, y: 60, text: 12345, fontSizeMm: 3 },
        { kind: 'text', layer: 'A-AREA-IDEN', x: 50, y: 70, text: 'VALID ROOM', fontSizeMm: 3 },
      ],
    } as unknown as SheetDocument
    const dxfMalformed = exportSheetDxf(malformedSheet)
    expect(dxfMalformed).toContain('A-AREA-IDEN')
    expect(dxfMalformed).toContain('1\nVALID ROOM\n')
    expect(dxfMalformed).toEndWith('0\nEOF\n')

    const nullPrimsDxf = exportSheetDxf({
      ...makeBaseSheet([]),
      layersUsed: null,
      primitives: null,
    } as unknown as SheetDocument)
    expect(nullPrimsDxf).toEndWith('0\nEOF\n')
  })

  test('DXF TEXT group 50 normalizes negative and >360 rotations into [0, 360) and omits near-zero angles', () => {
    const sheet = makeBaseSheet([
      { kind: 'text', layer: 'A-ANNO-DIMS', x: 80, y: 120, text: 'NEG90', fontSizeMm: 2.5, rotationDeg: -90 },
      { kind: 'text', layer: 'A-ANNO-DIMS', x: 100, y: 120, text: 'WRAP450', fontSizeMm: 2.5, rotationDeg: 450 },
      { kind: 'text', layer: 'A-ANNO-DIMS', x: 120, y: 120, text: 'ZERO360', fontSizeMm: 2.5, rotationDeg: 360 },
      { kind: 'text', layer: 'A-ANNO-DIMS', x: 140, y: 120, text: 'TINYNEG', fontSizeMm: 2.5, rotationDeg: -0.005 },
    ])
    const dxf = exportSheetDxf(sheet)
    expect(dxf).toContain('1\nNEG90\n50\n270\n')
    expect(dxf).toContain('1\nWRAP450\n50\n90\n')
    expect(dxf).not.toContain('1\nZERO360\n50\n')
    expect(dxf).not.toContain('1\nTINYNEG\n50\n')
  })

  test('estimateSheetTextBoundsMm honors glyph advance, CJK/combining widths (WS3-O2), cap height, align, baseline, and +Y-down CCW rotation', () => {
    expect(
      estimateSheetTextBoundsMm({ kind: 'text', layer: 'A-ANNO-TEXT', x: 50, y: 50, text: '   ', fontSizeMm: 3 }),
    ).toBeNull()
    expect(
      estimateSheetTextBoundsMm({ kind: 'text', layer: 'A-ANNO-TEXT', x: 50, y: 50, text: 'HIDDEN', fontSizeMm: 3, color: 'none' }),
    ).toBeNull()
    expect(
      estimateSheetTextBoundsMm({ kind: 'text', layer: 'A-ANNO-TEXT', x: 50, y: 50, text: 'BAD', fontSizeMm: 0 }),
    ).toBeNull()

    // 10-char mono text at fontSizeMm=10 => width = 60mm, capHeight = 7.16mm
    const centered = estimateSheetTextBoundsMm({
      kind: 'text',
      layer: 'A-ANNO-TEXT',
      x: 100,
      y: 200,
      text: '0123456789',
      fontSizeMm: 10,
      fontFamily: 'mono',
      align: 'center',
      baseline: 'middle',
    })!
    expect(centered.minX).toBeCloseTo(70, 4)
    expect(centered.maxX).toBeCloseTo(130, 4)
    expect(centered.minY).toBeCloseTo(200 - 3.58, 4)
    expect(centered.maxY).toBeCloseTo(200 + 3.58, 4)

    // CJK/Fullwidth glyphs advance 1.0 em each, combining marks advance 0 em (`WS3-O2`)
    const cjkBounds = estimateSheetTextBoundsMm({
      kind: 'text',
      layer: 'A-AREA-IDEN',
      x: 100,
      y: 100,
      text: '主臥室',
      fontSizeMm: 10,
      align: 'left',
      baseline: 'top',
    })!
    expect(cjkBounds.maxX - cjkBounds.minX).toBeCloseTo(30, 4)

    // Decomposed NFD 'e\u0301' + unprecomposable 'g\u0301' => 2 base glyphs, 0 width for combining mark
    const combiningBounds = estimateSheetTextBoundsMm({
      kind: 'text',
      layer: 'A-ANNO-TEXT',
      x: 100,
      y: 100,
      text: 'e\u0301g\u0301',
      fontSizeMm: 10,
      fontFamily: 'mono',
      align: 'left',
      baseline: 'top',
    })!
    expect(combiningBounds.maxX - combiningBounds.minX).toBeCloseTo(2 * 0.6 * 10, 4)

    // +90deg CCW rotation (reading bottom-to-top in +Y-down sheet coords):
    const rot90 = estimateSheetTextBoundsMm({
      kind: 'text',
      layer: 'A-ANNO-DIMS',
      x: 100,
      y: 200,
      text: '0123456789',
      fontSizeMm: 10,
      fontFamily: 'mono',
      align: 'left',
      baseline: 'bottom',
      rotationDeg: 90,
    })!
    expect(rot90.minX).toBeCloseTo(100 - 7.16, 3)
    expect(rot90.maxX).toBeCloseTo(100, 3)
    expect(rot90.minY).toBeCloseTo(140, 3)
    expect(rot90.maxY).toBeCloseTo(200, 3)
  })

  test('WS3-B1: registers A-AREA-IDEN in CAD_LAYER_SPECS, emits floorplan room tags on A-AREA-IDEN, and catches end-to-end door-into-room-label collisions', () => {
    expect(CAD_LAYER_SPECS['A-AREA-IDEN']).toEqual({
      id: 'A-AREA-IDEN',
      description: 'Room & Space Identification Tags',
      lineweightMm: 0.2,
      plotColor: '#0f172a',
      blueprintColor: '#f1f5f9',
      aciColor: 7,
      defaultStyle: 'solid',
    })

    const sampleCompiled = compileDocumentSet(SAMPLE_SCENE)
    expect(sampleCompiled.draftingAudit.ok).toBe(true)
    expect(sampleCompiled.draftingAudit.totalFindings).toBe(0)

    const a101 = sampleCompiled.sheets.find((s) => s.sheetId === 'A1.01')!
    expect(a101.layersUsed).toContain('A-AREA-IDEN')
    const roomTags = a101.primitives.filter(
      (p): p is Extract<SheetPrimitive, { kind: 'text' }> =>
        p.kind === 'text' && p.layer === 'A-AREA-IDEN',
    )
    expect(roomTags.some((t) => t.text === 'PRIMARY BEDROOM')).toBe(true)
    expect(roomTags.some((t) => t.text === 'LIVING STUDIO')).toBe(true)
    expect(roomTags.some((t) => t.text.includes('CLG'))).toBe(true)

    // Underlay mode (e.g. S1.01 structural framing plan) keeps muted room tags on A-ANNO-TEXT
    const withBeamScene: Record<string, SceneNodeLike> = {
      ...SAMPLE_SCENE,
      bm1: {
        id: 'bm1',
        type: 'structural:beam',
        parentId: 'lvl1',
        start: [-5, 0],
        end: [5, 0],
        elevationY: 2.8,
        designation: '3.5x11.875 PSL',
      },
    }
    const s101 = compileDocumentSet(withBeamScene).sheets.find((s) => s.sheetId === 'S1.01')!
    expect(s101.layersUsed).not.toContain('A-AREA-IDEN')
    expect(
      s101.primitives.some(
        (p) => p.kind === 'text' && p.layer === 'A-ANNO-TEXT' && p.text === 'PRIMARY BEDROOM',
      ),
    ).toBe(true)

    // End-to-end scene where a door leaf/swing arc sweeps directly through a compact closet's room-label center
    // Closet polygon [0, 0]..[2, 2] has centroid [1.0, 1.0].
    // South wall wS runs from [0, 2] to [2, 2] (ux=+1, uz=0, nx=0, nz=+1); swingSide='back' swings -Z into room.
    // Door centered at u=0.55 with width=1.08 => hinge at [0.01, 2.0], r=1.08m => quarter-circle arc passes right through [1.0, 1.0]!
    const crampedClosetScene: Record<string, SceneNodeLike> = {
      lvl1: { id: 'lvl1', type: 'level', name: 'Main Floor', level: 0, baseElevation: 0, height: 2.7 },
      wN: { id: 'wN', type: 'wall', parentId: 'lvl1', start: [0, 0], end: [2, 0], thickness: 0.15, height: 2.7, frontSide: 'exterior' },
      wS: { id: 'wS', type: 'wall', parentId: 'lvl1', start: [0, 1.8], end: [2, 1.8], thickness: 0.15, height: 2.7, frontSide: 'exterior' },
      wW: { id: 'wW', type: 'wall', parentId: 'lvl1', start: [0, 0], end: [0, 1.8], thickness: 0.15, height: 2.7, frontSide: 'exterior' },
      wE: { id: 'wE', type: 'wall', parentId: 'lvl1', start: [2, 0], end: [2, 1.8], thickness: 0.15, height: 2.7, frontSide: 'exterior' },
      dClash: {
        id: 'dClash',
        type: 'door',
        parentId: 'wN',
        wallId: 'wN',
        position: [1.0, 1.05, 0],
        width: 1.03,
        height: 2.1,
        side: 'front',
      },
      zCloset: {
        id: 'zCloset',
        type: 'zone',
        parentId: 'lvl1',
        name: 'Entry Closet',
        polygon: [[0, 0], [2, 0], [2, 1.8], [0, 1.8]],
      },
    }
    const clashedCompiled = compileDocumentSet(crampedClosetScene)
    expect(clashedCompiled.draftingAudit.ok).toBe(false)
    expect(clashedCompiled.draftingAudit.overlapCount).toBeGreaterThanOrEqual(1)
    const a101Audit = clashedCompiled.draftingAudit.sheets.find((s) => s.sheetId === 'A1.01')!
    expect(
      a101Audit.findings.some(
        (f) =>
          f.code === 'DOC-DRAFT-OVERLAP' &&
          f.layer === 'A-AREA-IDEN' &&
          f.message.includes('A-DOOR'),
      ),
    ).toBe(true)
  })

  test('WS3-B3 & WS3-B4: computeSheetLayout guards invalid paperSize & auditSheetDrafting flags viewport text crossing titleBlockX with 0 false positives across all paper sizes', () => {
    // WS3-B3: Object.hasOwn guard in computeSheetLayout
    const fallbackIsoA2 = computeSheetLayout({
      ...DEFAULT_DOCUMENT_CONFIG,
      paperSize: 'ISO_A2' as PaperSizeId,
    })
    expect(fallbackIsoA2.widthMm).toBe(PAPER_SIZES.ANSI_B.widthMm)
    expect(fallbackIsoA2.heightMm).toBe(PAPER_SIZES.ANSI_B.heightMm)

    const fallbackProto = computeSheetLayout({
      ...DEFAULT_DOCUMENT_CONFIG,
      paperSize: '__proto__' as PaperSizeId,
    })
    expect(fallbackProto.widthMm).toBe(PAPER_SIZES.ANSI_B.widthMm)

    // Verify 0 false positives across ARCH_D, ARCH_C, ANSI_B, ISO_A1, ISO_A2 (fallback), ISO_A3 on SAMPLE_SCENE
    for (const cfg of [
      { paperSize: 'ARCH_D' as PaperSizeId, unitSystem: 'imperial' as const },
      { paperSize: 'ARCH_C' as PaperSizeId, unitSystem: 'imperial' as const },
      { paperSize: 'ANSI_B' as PaperSizeId, unitSystem: 'imperial' as const },
      { paperSize: 'ISO_A1' as PaperSizeId, unitSystem: 'metric' as const },
      { paperSize: 'ISO_A2' as PaperSizeId, unitSystem: 'metric' as const },
      { paperSize: 'ISO_A3' as PaperSizeId, unitSystem: 'metric' as const },
    ]) {
      const compiled = compileDocumentSet(SAMPLE_SCENE, cfg)
      expect(compiled.draftingAudit.ok).toBe(true)
      expect(compiled.draftingAudit.totalFindings).toBe(0)
      expect(compiled.draftingAudit.titleOverflowCount).toBe(0)
      expect(compiled.draftingAudit.overlapCount).toBe(0)
    }

    // WS3-B4: Viewport text starting left of titleBlockX whose maxX crosses titleBlockX + 0.5
    // while staying inside outer neatMaxX MUST trigger DOC-TTLB-OVERFLOW!
    const spec = PAPER_SIZES.ARCH_D
    const titleBlockX = spec.widthMm - spec.marginMm - spec.titleBlockWidthMm
    const bleedingViewportSheet = makeBaseSheet([
      {
        kind: 'text',
        layer: 'A-ANNO-TEXT',
        x: titleBlockX - 8,
        y: 120,
        text: 'VIEWPORT CALLOUT BLEEDING INTO TITLEBLOCK',
        fontSizeMm: 2.5,
        align: 'left',
        baseline: 'middle',
      },
      // Bottom-margin legal disclaimer ribbon crossing titleBlockX (while inside outer neatMaxX) is explicitly exempt
      {
        kind: 'text',
        layer: 'A-ANNO-NOTE',
        x: titleBlockX - 100,
        y: spec.heightMm - spec.marginMm * 0.45,
        text: PRELIMINARY_DISCLAIMER_TEXT,
        fontSizeMm: 2.3,
        fontFamily: 'mono',
        align: 'left',
        baseline: 'middle',
      },
    ])
    const bleedAudit = auditSheetDrafting(bleedingViewportSheet)
    expect(bleedAudit.ok).toBe(false)
    expect(bleedAudit.titleOverflowCount).toBe(1)
    expect(bleedAudit.findings[0]!.code).toBe('DOC-TTLB-OVERFLOW')
    expect(bleedAudit.findings[0]!.message).toContain('title-block divider')
  })

  test('auditSheetDrafting catches DOC-TTLB-OVERFLOW, label-over-label collisions, and door-arc collisions while allowing stacked lines', () => {
    const spec = PAPER_SIZES.ARCH_D
    const titleBlockX = spec.widthMm - spec.marginMm - spec.titleBlockWidthMm

    // 1. Stacked multi-line room tag + area subtitle (>= 1.05 * capHeight vertical spacing) => 0 findings
    const cleanStacked = makeBaseSheet([
      {
        kind: 'text',
        layer: 'A-AREA-IDEN',
        x: 200,
        y: 200,
        text: 'PRIMARY BEDROOM',
        fontSizeMm: 2.3,
        fontWeight: 'bold',
        align: 'center',
        baseline: 'middle',
      },
      {
        kind: 'text',
        layer: 'A-AREA-IDEN',
        x: 200,
        y: 200 + 2.3 * DXF_CAP_HEIGHT_RATIO * 1.08,
        text: '18.5 m2 | CLG 2.80 m',
        fontSizeMm: 1.65,
        fontFamily: 'mono',
        align: 'center',
        baseline: 'middle',
      },
    ])
    expect(auditSheetDrafting(cleanStacked).ok).toBe(true)

    // 2. Title-block overflow + outer neatline overflow => 2 DOC-TTLB-OVERFLOW findings
    const overflowSheet = makeBaseSheet([
      {
        kind: 'text',
        layer: 'A-ANNO-TEXT',
        x: titleBlockX + 3.5,
        y: 60,
        text: 'UNTRUNCATED ULTRA LONG PROJECT TITLE OVERFLOWING RIGHT BORDER MARGIN COLUMN',
        fontSizeMm: 3.5,
        fontWeight: 'bold',
        align: 'left',
        baseline: 'top',
      },
      {
        kind: 'text',
        layer: 'A-ANNO-DIMS',
        x: 3.0,
        y: 150,
        text: 'CLIPPED DIM',
        fontSizeMm: 2.4,
        align: 'left',
        baseline: 'middle',
      },
    ])
    const overflowAudit = auditSheetDrafting(overflowSheet)
    expect(overflowAudit.ok).toBe(false)
    expect(overflowAudit.titleOverflowCount).toBe(2)
    expect(overflowAudit.overlapCount).toBe(0)
    expect(overflowAudit.findings.every((f) => f.code === 'DOC-TTLB-OVERFLOW')).toBe(true)

    // 3. Label-on-label overlap + Door-swing arc collision => 2 DOC-DRAFT-OVERLAP findings
    const collisionSheet = makeBaseSheet([
      {
        kind: 'text',
        layer: 'A-AREA-IDEN',
        x: 180,
        y: 180,
        text: 'BATHROOM 1',
        fontSizeMm: 2.5,
        fontWeight: 'bold',
        align: 'center',
        baseline: 'middle',
      },
      {
        kind: 'text',
        layer: 'A-ANNO-DIMS',
        x: 181,
        y: 180.2,
        text: '2450',
        fontSizeMm: 2.2,
        fontFamily: 'mono',
        align: 'center',
        baseline: 'middle',
      },
      {
        kind: 'arc',
        layer: 'A-DOOR',
        cx: 300,
        cy: 300,
        r: 20,
        startRad: 0,
        endRad: Math.PI / 2,
      },
      {
        kind: 'text',
        layer: 'A-ANNO-DIMS',
        x: 314.14,
        y: 314.14,
        text: '914 mm',
        fontSizeMm: 2.4,
        align: 'center',
        baseline: 'middle',
      },
    ])
    const colAudit = auditSheetDrafting(collisionSheet)
    expect(colAudit.ok).toBe(false)
    expect(colAudit.titleOverflowCount).toBe(0)
    expect(colAudit.overlapCount).toBe(2)
    expect(colAudit.findings.every((f) => f.code === 'DOC-DRAFT-OVERLAP')).toBe(true)

    // Hiding A-ANNO-DIMS suppresses both collisions involving A-ANNO-DIMS
    const hiddenAudit = auditSheetDrafting(collisionSheet, {
      hiddenLayers: new Set<CadLayerId>(['A-ANNO-DIMS']),
    })
    expect(hiddenAudit.ok).toBe(true)
    expect(hiddenAudit.findingCount).toBe(0)
  })

  test('WS3-O1: 4-axis SAT obbOverlap avoids parallel 45° false positives & Liang-Barsky arcIntersectsObb prevents chord tunneling across thin 0.48mm strips', () => {
    // Two long parallel 45° labels whose centers are offset by (6, 6) mm (~8.49mm perpendicular separation,
    // >6mm clear gap between 2.15mm-tall strips), even though their axis-aligned bounding boxes (~26x26mm) overlap heavily!
    const parallel45Sheet = makeBaseSheet([
      {
        kind: 'text',
        layer: 'A-ANNO-DIMS',
        x: 200,
        y: 200,
        text: 'DIAGONAL WING DIMENSION A',
        fontSizeMm: 3.0,
        align: 'center',
        baseline: 'middle',
        rotationDeg: 45,
      },
      {
        kind: 'text',
        layer: 'A-ANNO-DIMS',
        x: 206,
        y: 206,
        text: 'DIAGONAL WING DIMENSION B',
        fontSizeMm: 3.0,
        align: 'center',
        baseline: 'middle',
        rotationDeg: 45,
      },
    ])
    const aabbA = estimateSheetTextBoundsMm(
      parallel45Sheet.primitives[0] as Extract<SheetPrimitive, { kind: 'text' }>,
    )!
    const aabbB = estimateSheetTextBoundsMm(
      parallel45Sheet.primitives[1] as Extract<SheetPrimitive, { kind: 'text' }>,
    )!
    // Confirm their AABBs DO overlap heavily, proving SAT is what separates them
    expect(aabbA.minX < aabbB.maxX && aabbA.maxX > aabbB.minX).toBe(true)
    expect(aabbA.minY < aabbB.maxY && aabbA.maxY > aabbB.minY).toBe(true)
    expect(auditSheetDrafting(parallel45Sheet).ok).toBe(true)

    // Crossing +45° and -45° labels at the same center DO collide
    const crossing45Sheet = makeBaseSheet([
      {
        kind: 'text',
        layer: 'A-ANNO-DIMS',
        x: 200,
        y: 200,
        text: 'DIAGONAL WING DIMENSION A',
        fontSizeMm: 3.0,
        align: 'center',
        baseline: 'middle',
        rotationDeg: 45,
      },
      {
        kind: 'text',
        layer: 'A-ANNO-DIMS',
        x: 200,
        y: 200,
        text: 'CROSSING CALLOUT LABEL B',
        fontSizeMm: 3.0,
        align: 'center',
        baseline: 'middle',
        rotationDeg: -45,
      },
    ])
    const crossAudit = auditSheetDrafting(crossing45Sheet)
    expect(crossAudit.ok).toBe(false)
    expect(crossAudit.overlapCount).toBe(1)

    // Chord-tunneling regression: fontSizeMm=1.65 => capHeight=1.1814mm, shrunk height = 1.1814 - 0.70 = 0.4814mm!
    // Large arc r=200mm sweeping [0, PI] has arcLen=628.3mm -> capped at 256 steps => chord step ~2.45mm (> 5x the 0.48mm strip!).
    // Place the thin 0.48mm strip right at the midpoint between step k=63 and k=64 so NEITHER sample vertex falls inside [ly0, ly1],
    // while the chord between k=63 and k=64 slices cleanly through the text box!
    const r = 200
    const a63 = (Math.PI * 63) / 256
    const a64 = (Math.PI * 64) / 256
    const midX = 300 + (Math.cos(a63) + Math.cos(a64)) * 0.5 * r
    const midY = 200 + (Math.sin(a63) + Math.sin(a64)) * 0.5 * r

    const thinTunnelSheet = makeBaseSheet([
      {
        kind: 'arc',
        layer: 'A-DOOR',
        cx: 300,
        cy: 200,
        r,
        startRad: 0,
        endRad: Math.PI,
      },
      {
        kind: 'text',
        layer: 'A-AREA-IDEN',
        x: midX,
        y: midY,
        text: '18.0 m2 | CLG 2.70 m',
        fontSizeMm: 1.65,
        fontFamily: 'mono',
        align: 'center',
        baseline: 'middle',
      },
    ])
    const tunnelAudit = auditSheetDrafting(thinTunnelSheet)
    expect(tunnelAudit.ok).toBe(false)
    expect(tunnelAudit.overlapCount).toBe(1)
  })

  test('WS3-O2: CJK/surrogate-safe truncateText, narrow drawArchitecturalTable truncation, and XML control/surrogate stripping in escapeXml', () => {
    // Surrogate pairs are never split into lone UTF-16 surrogates across any maxCols budget
    const emojiRun = '🏠🚀🔥🎉🌟🏗️📐'
    for (let cols = 1; cols <= 16; cols++) {
      const t = truncateText(emojiRun, cols)
      expect(hasLoneSurrogate(t)).toBe(false)
    }
    // Lone surrogates in raw input are replaced with '?'
    const fixedLone = truncateText('Suite \uD83D Alpha \uDC00', 30)
    expect(hasLoneSurrogate(fixedLone)).toBe(false)
    expect(fixedLone).toBe('Suite ? Alpha ?')

    // CJK metadata in compact ISO_A3 and ARCH_C titleblocks truncates cleanly inside [tbMinX, tbMaxX]
    for (const paperSize of ['ISO_A3', 'ARCH_C'] as const) {
      const cjkCompiled = compileDocumentSet(SAMPLE_SCENE, {
        paperSize,
        unitSystem: 'metric',
        projectName: '東京都渋谷区神南一丁目新築住宅計画プロジェクト設計図書一式',
        projectAddress: '東京都渋谷区神南一丁目二番三号パスカル建築設計ビルディング五階',
        ownerName: '山田太郎・山田花子建築主共同事業体代表理事',
        designerName: '株式会社パスカル一級建築士事務所構造設備設計室',
        parcelApn: '渋谷区神南一丁目１２３４番地５６号',
        codeCycle: '令和八年建築基準法・省エネ基準適合仕様',
      })
      expect(cjkCompiled.draftingAudit.ok).toBe(true)
      expect(cjkCompiled.draftingAudit.titleOverflowCount).toBe(0)
    }

    // drawArchitecturalTable truncates ultra-long title and "+ N ADDITIONAL ROWS..." footer inside narrow table width
    const tablePrims: SheetPrimitive[] = []
    drawArchitecturalTable({
      primitives: tablePrims,
      x: 30,
      y: 30,
      title: 'ULTRA LONG ARCHITECTURAL HARDWARE & FINISHES MASTER SCHEDULE TABLE HEADER',
      columns: [
        { label: 'MARK', widthMm: 18 },
        { label: 'ITEM', widthMm: 24 },
      ],
      rows: [
        ['D1', 'ENTRY'],
        ['D2', 'BED'],
        ['D3', 'BATH'],
        ['D4', 'CLOSET'],
      ],
      maxHeightMm: 24,
    })
    const tableSheet = makeBaseSheet(tablePrims)
    for (const p of tablePrims) {
      if (p.kind !== 'text') continue
      const b = estimateSheetTextBoundsMm(p)!
      expect(b.maxX).toBeLessThanOrEqual(30 + 42 + 0.5)
    }
    expect(auditSheetDrafting(tableSheet).titleOverflowCount).toBe(0)

    // escapeXml & renderSheetSvg strip invalid XML 1.0 C0 controls and lone UTF-16 surrogates while keeping valid emoji & \t/\n
    const dirtyXml = 'A\x00B\x07C\x0BD\x0CE\x1FF\x7FG\uD800H\uDFFFI🏠\t\n<tag>&"\''
    const escaped = escapeXml(dirtyXml)
    expect(hasLoneSurrogate(escaped)).toBe(false)
    expect(escaped).toBe('ABCDEFGHI🏠\t\n&lt;tag&gt;&amp;&quot;&#39;')

    const svg = renderSheetSvg(
      makeBaseSheet([
        { kind: 'text', layer: 'A-AREA-IDEN', x: 80, y: 80, text: dirtyXml, fontSizeMm: 3 },
      ]),
    )
    expect(hasLoneSurrogate(svg)).toBe(false)
    expect(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(svg)).toBe(false)
    expect(svg).toContain('data-layer="A-AREA-IDEN"')
    expect(svg).toContain('🏠')
  })

  test('WS3-C1: defensive array guards in drafting-lint and draftingAudit wiring on CompiledDocumentSet & docs_audit_readiness', () => {
    const badSheetAudit = auditSheetDrafting({
      sheetId: 'A1.01',
      primitives: null,
    } as unknown as SheetDocument)
    expect(badSheetAudit.ok).toBe(true)
    expect(badSheetAudit.findingCount).toBe(0)

    const badSetAudit = auditDocumentSetDrafting(null as unknown as readonly SheetDocument[])
    expect(badSetAudit.ok).toBe(true)
    expect(badSetAudit.totalFindings).toBe(0)
    expect(badSetAudit.sheets).toEqual([])

    const compiled = compileDocumentSet(SAMPLE_SCENE)
    expect(compiled.draftingAudit).toBeDefined()
    expect(compiled.draftingAudit.ok).toBe(true)
    expect(compiled.draftingAudit.sheets.length).toBe(compiled.sheets.length)

    const opOut = docsAgentOperations.docs_audit_readiness(
      SAMPLE_SCENE as never,
      { unitSystem: 'imperial' },
      {} as never,
    )
    expect(opOut.result.summary).toContain('Document readiness score:')
    expect(opOut.result.audit).toEqual(compiled.audit)
    expect(opOut.result.draftingAudit).toEqual(compiled.draftingAudit)
    expect(opOut.result.detectedPlugins).toEqual(compiled.model.detectedPlugins)
  })

  test('Phase 4 Delta Regressions: table body mono cell column budget, XML U+FFFE/FFFF, ZWJ/VS/NaN truncateText, displaced A-AREA-IDEN & hinged A-DOOR at titleBlockX, and direct NFD encodeDxfUnicode', () => {
    // 1. Long body-row strings in 50mm adjacent columns stay strictly inside each column without DOC-DRAFT-OVERLAP
    const wideTablePrims: SheetPrimitive[] = []
    drawArchitecturalTable({
      primitives: wideTablePrims,
      x: 30,
      y: 30,
      title: 'SCHEDULE COLUMN ADVANCE CHECK',
      columns: [
        { label: 'DESCRIPTION', widthMm: 50 },
        { label: 'REMARKS', widthMm: 40 },
      ],
      rows: [
        [
          'EXTERIOR SOLID CORE INSULATED FIBERGLASS ENTRY DOOR WITH TRANSOM',
          'IRC R311.2 EGRESS COMPLIANT HARDWARE',
        ],
      ],
    })
    const wideTableAudit = auditSheetDrafting(makeBaseSheet(wideTablePrims))
    expect(wideTableAudit.ok).toBe(true)
    expect(wideTableAudit.overlapCount).toBe(0)
    expect(wideTableAudit.titleOverflowCount).toBe(0)

    // 2. escapeXml strips XML 1.0 illegal U+FFFE and U+FFFF noncharacters & renderSheetSvg tolerates null/partial sheet
    expect(escapeXml('A\uFFFEB\uFFFFC')).toBe('ABC')
    expect(renderSheetSvg(null as unknown as SheetDocument)).toContain('<svg ')

    // 3. truncateText handles NaN maxCols, Variation Selectors (U+FE0F), and strips dangling ZWJ (U+200D)
    expect(truncateText('HELLO', Number.NaN)).toBe('')
    expect(truncateText('👨‍👩‍👧‍👦FAMILY', 5)).not.toContain('\u200d...')
    const vsBounds = estimateSheetTextBoundsMm({
      kind: 'text',
      layer: 'A-ANNO-TEXT',
      x: 40,
      y: 40,
      text: '🏗️',
      fontSizeMm: 10,
    })!
    expect(vsBounds.maxX - vsBounds.minX).toBeCloseTo(10, 4)
    expect(estimateSheetTextBoundsMm(null as never)).toBeNull()

    // 4. Direct NFD encodeDxfUnicode composes accents to NFC before \U+XXXX
    expect(encodeDxfUnicode('Cafe\u0301')).toBe('Caf\\U+00E9')

    // 5. Displaced A-AREA-IDEN at prim.x >= titleBlockX and A-DOOR arc hinged at titleBlockX sweeping into viewport
    const layout = computeSheetLayout({ paperSize: 'ARCH_D' } as never)
    const tbX = layout.titleBlockX
    const displacedAudit = auditSheetDrafting(
      makeBaseSheet([
        { kind: 'text', layer: 'A-AREA-IDEN', x: tbX + 5, y: 120, text: 'STRAY ROOM', fontSizeMm: 3 },
        { kind: 'text', layer: 'A-AREA-IDEN', x: tbX - 10, y: 200, text: 'FOYER', fontSizeMm: 3, align: 'center' },
        { kind: 'arc', layer: 'A-DOOR', cx: tbX + 2, cy: 200, r: 12, startRad: Math.PI * 0.85, endRad: Math.PI * 1.15 },
      ]),
    )
    expect(displacedAudit.titleOverflowCount).toBeGreaterThanOrEqual(1)
    expect(displacedAudit.overlapCount).toBeGreaterThanOrEqual(1)
  })
})
