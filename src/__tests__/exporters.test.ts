import { describe, expect, test } from 'bun:test'
import { compileDocumentSet } from '../docs/composer'
import { exportSheetDxf } from '../docs/export-dxf'
import { exportDocumentSetPdf } from '../docs/export-pdf'
import { renderSheetSvg } from '../docs/export-svg'
import type { SceneNodeLike } from '../docs/types'

const SAMPLE_SCENE: Record<string, SceneNodeLike> = {
  lvl1: { id: 'lvl1', type: 'level', name: 'Main Floor', level: 0, baseElevation: 0, height: 2.8 },
  w1: { id: 'w1', type: 'wall', parentId: 'lvl1', start: [-5, -3], end: [5, -3], thickness: 0.2, height: 2.8 },
  w2: { id: 'w2', type: 'wall', parentId: 'lvl1', start: [-5, 3], end: [5, 3], thickness: 0.2, height: 2.8 },
  w3: { id: 'w3', type: 'wall', parentId: 'lvl1', start: [-5, -3], end: [-5, 3], thickness: 0.2, height: 2.8 },
  w4: { id: 'w4', type: 'wall', parentId: 'lvl1', start: [5, -3], end: [5, 3], thickness: 0.2, height: 2.8 },
  d1: { id: 'd1', type: 'door', parentId: 'w2', wallId: 'w2', position: [5, 1.05, 0], width: 0.9144, height: 2.1 },
  win1: { id: 'win1', type: 'window', parentId: 'w1', wallId: 'w1', position: [5, 1.4, 0], width: 1.5, height: 1.2 },
  z1: { id: 'z1', type: 'zone', parentId: 'lvl1', name: 'Studio & Lab <1>', polygon: [[-5, -3], [5, -3], [5, 3], [-5, 3]] },
}

describe('Zero-Dependency Vector Exporters (SVG, PDF 1.4, AutoCAD DXF R12)', () => {
  test('renders standalone SVG with XML escaping, AIA layer groups, theming & layer hiding', () => {
    const compiled = compileDocumentSet(SAMPLE_SCENE, { projectName: 'Alpha & Beta <Test>' })
    const a101 = compiled.sheets.find((s) => s.sheetId === 'A1.01')!

    const svgWhite = renderSheetSvg(a101, { theme: 'plot-white' })
    expect(svgWhite.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true)
    expect(svgWhite).toContain('width="914.4mm" height="609.6mm"')
    expect(svgWhite).toContain('data-layer="A-WALL"')
    expect(svgWhite).toContain('data-layer="A-ANNO-DIMS"')
    expect(svgWhite).toContain('STUDIO &amp; LAB &lt;1&gt;')
    expect(svgWhite).not.toContain('NaN')

    const svgBlue = renderSheetSvg(a101, { theme: 'blueprint', hiddenLayers: new Set(['A-ANNO-DIMS']) })
    expect(svgBlue).toContain('fill="#0b2140"')
    expect(svgBlue).not.toContain('data-layer="A-ANNO-DIMS"')
  })

  test('exports valid multi-page to-scale PDF 1.4 binary with exact byte-accurate xref table', () => {
    const compiled = compileDocumentSet(SAMPLE_SCENE, { paperSize: 'ARCH_D', unitSystem: 'imperial' })
    const pdfBytes = exportDocumentSetPdf(compiled.sheets, { title: 'Test Permit Draft' })
    const pdfText = new TextDecoder('latin1').decode(pdfBytes)

    expect(pdfText.startsWith('%PDF-1.4\n')).toBe(true)
    expect(pdfText.endsWith('%%EOF\n')).toBe(true)
    // ARCH D 36" x 24" = 2592 x 1728 pt
    expect(pdfText).toContain('/MediaBox [0 0 2592 1728]')
    expect(pdfText).toContain(`/Count ${compiled.sheets.length}`)
    expect(pdfText).toContain('/BaseFont /Helvetica')
    expect(pdfText).toContain('/BaseFont /Courier')

    // Verify startxref and EVERY byte offset in xref points to exact `<objNum> 0 obj`
    const startXrefMatch = pdfText.match(/startxref\n(\d+)\n%%EOF/)
    expect(startXrefMatch).not.toBeNull()
    const xrefPos = Number(startXrefMatch![1])
    expect(pdfText.slice(xrefPos, xrefPos + 5)).toBe('xref\n')

    const xrefSection = pdfText.slice(xrefPos, pdfText.indexOf('trailer\n', xrefPos))
    const entryLines = xrefSection.trim().split('\n').slice(3) // skip 'xref', '0 N', and obj 0 free entry
    expect(entryLines.length).toBeGreaterThan(10)
    for (let i = 0; i < entryLines.length; i++) {
      const byteOff = Number(entryLines[i]!.slice(0, 10))
      const expectedPrefix = `${i + 1} 0 obj\n`
      const actual = pdfText.slice(byteOff, byteOff + expectedPrefix.length)
      expect(actual).toBe(expectedPrefix)
    }
  })

  test('exports layered AutoCAD DXF R12 (AC1009) with AIA layers in inches or millimeters', () => {
    const imp = compileDocumentSet(SAMPLE_SCENE, { unitSystem: 'imperial', paperSize: 'ARCH_D' })
    const dxfImp = exportSheetDxf(imp.sheets.find((s) => s.sheetId === 'A1.01')!)
    expect(dxfImp).toContain('AC1009')
    expect(dxfImp).toContain('$INSUNITS\n70\n1\n') // Inches
    expect(dxfImp).toContain('LAYER\n2\nA-WALL\n')
    expect(dxfImp).toContain('LAYER\n2\nA-ANNO-DIMS\n')
    expect(dxfImp).toContain('ENTITIES\n')
    expect(dxfImp).toContain('POLYLINE\n')
    expect(dxfImp).toContain('ARC\n')
    expect(dxfImp.trim().endsWith('EOF')).toBe(true)
    expect(dxfImp).not.toContain('NaN')

    const met = compileDocumentSet(SAMPLE_SCENE, { unitSystem: 'metric', paperSize: 'ISO_A1' })
    const dxfMet = exportSheetDxf(met.sheets.find((s) => s.sheetId === 'A1.01')!)
    expect(dxfMet).toContain('$INSUNITS\n70\n4\n') // Millimeters
  })
})
