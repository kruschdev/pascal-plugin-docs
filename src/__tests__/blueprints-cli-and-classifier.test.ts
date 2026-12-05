import { describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { deriveSpecOutPath } from '../../bin/pascal-docs'
import { classifyBlueprintDocument, classifySheetPage } from '../ingest'

describe('PDF sheet & design deck classifier', () => {
  test('classifies Arch D permit plan sets with zero extractable text (scanned/outlined CAD)', () => {
    const pages = Array.from({ length: 12 }, (_, idx) => ({
      pageNumber: idx + 1,
      text: '',
      widthPts: 2592, // 36" Arch D
      heightPts: 1728, // 24" Arch D
    }))
    const summary = classifyBlueprintDocument(pages)
    expect(summary.documentKind).toBe('permit-plan-set')
    expect(summary.criticalPages).toEqual([1, 5, 6, 7, 8, 9, 10])
    expect(summary.pages[0]!.kind).toBe('site-plan')
  })

  test('classifies 16:9 Canva interior design deck pages accurately', () => {
    const pages = [
      { pageNumber: 1, text: '1200 OAKVIEW CONCEPTUAL DESIGN DECK', widthPts: 1440, heightPts: 810 },
      { pageNumber: 16, text: 'FLOOR PLANS SUBMITTAL SET', widthPts: 1440, heightPts: 810 },
      { pageNumber: 17, text: 'ELECTRICAL LIGHTING PLAN R = RECESSED S = SCONCE', widthPts: 1440, heightPts: 810 },
      { pageNumber: 18, text: 'LIGHTING SWITCH PLAN', widthPts: 1440, heightPts: 810 },
      { pageNumber: 20, text: 'GENERAL MATERIALS GREIGE WALL PAINT LIGHT WHITE OAK', widthPts: 1440, heightPts: 810 },
      { pageNumber: 29, text: 'KITCHEN CONCEPTUAL DESIGN ISLAND LIGHT FIXTURE', widthPts: 1440, heightPts: 810 },
    ]
    const summary = classifyBlueprintDocument(pages)
    expect(summary.documentKind).toBe('interior-design-deck')
    expect(summary.criticalPages).toEqual([16, 17, 18])
    expect(summary.pages.find((p) => p.pageNumber === 17)?.kind).toBe('lighting-plan')
    expect(summary.pages.find((p) => p.pageNumber === 29)?.kind).toBe('finish-deck')
  })

  test('recognizes explicit architectural sheet IDs (T1.0, A1.0, A3.0, A4.1, A5.1)', () => {
    expect(classifySheetPage({ pageNumber: 5, text: 'A1.0 FLOOR PLANS' }).kind).toBe('floor-plan')
    expect(classifySheetPage({ pageNumber: 6, text: 'A3.0 NEW ROOF PLAN' }).kind).toBe('roof-plan')
    expect(classifySheetPage({ pageNumber: 7, text: 'A4.1 EXTERIOR ELEVATIONS' }).kind).toBe('elevation')
    expect(classifySheetPage({ pageNumber: 10, text: 'A5.1 DOOR & WINDOW SCHEDULE' }).kind).toBe('door-window-schedule')
  })
})

describe('pascal-blueprints CLI end-to-end smoke', () => {
  test('ingests a DXF file into a Zod-validated .pascal.json via CLI', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bp-cli-'))
    try {
      const dxfPath = path.join(tmpDir, 'studio.dxf')
      const outPath = path.join(tmpDir, 'studio.pascal.json')
      fs.writeFileSync(
        dxfPath,
        [
          '0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '2', '0', 'ENDSEC',
          '0', 'SECTION', '2', 'ENTITIES',
          '0', 'LINE', '8', 'A-WALL', '10', '0', '20', '0', '11', '20', '21', '0',
          '0', 'LINE', '8', 'A-WALL', '10', '20', '20', '0', '11', '20', '21', '20',
          '0', 'LINE', '8', 'A-WALL', '10', '20', '20', '20', '11', '0', '21', '20',
          '0', 'LINE', '8', 'A-WALL', '10', '0', '20', '20', '11', '0', '21', '0',
          '0', 'LINE', '8', 'A-DOOR', '10', '8', '20', '0', '11', '11', '21', '0',
          '0', 'ENDSEC', '0', 'EOF',
        ].join('\n'),
      )

      const binPath = path.resolve(import.meta.dirname, '../../bin/pascal-docs.ts')
      const proc = Bun.spawnSync(['bun', binPath, 'dxf', dxfPath, '--out', outPath, '--name', 'CLI Studio'], {
        stdout: 'pipe',
        stderr: 'pipe',
      })
      expect(proc.exitCode).toBe(0)
      expect(fs.existsSync(outPath)).toBe(true)
      const scene = JSON.parse(fs.readFileSync(outPath, 'utf8'))
      expect(scene.rootNodeIds.length).toBe(1)
      const vals = Object.values(scene.nodes) as Array<{ type?: string }>
      expect(vals.filter((n) => n.type === 'wall').length).toBe(4)
      expect(vals.filter((n) => n.type === 'door').length).toBe(1)
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  test('deriveSpecOutPath never clobbers outPath regardless of extension', () => {
    expect(deriveSpecOutPath('/tmp/home.pascal.json')).toBe('/tmp/home.spec.json')
    expect(deriveSpecOutPath('/tmp/home.json')).toBe('/tmp/home.spec.json')
    expect(deriveSpecOutPath('/tmp/home')).toBe('/tmp/home.spec.json')
    for (const p of ['/tmp/home.pascal.json', '/tmp/home.json', '/tmp/home']) {
      expect(deriveSpecOutPath(p)).not.toBe(p)
    }
  })

  test('CLI audit rejects malformed BlueprintSpec JSON with a Zod validation error', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bp-cli-bad-'))
    try {
      const badSpec = path.join(tmpDir, 'bad.spec.json')
      fs.writeFileSync(badSpec, JSON.stringify({ projectName: '', sourceKind: 'invalid', buildings: [] }))
      const binPath = path.resolve(import.meta.dirname, '../../bin/pascal-docs.ts')
      const proc = Bun.spawnSync(['bun', binPath, 'audit', badSpec], { stdout: 'pipe', stderr: 'pipe' })
      expect(proc.exitCode).toBe(1)
      expect(proc.stderr.toString('utf8')).toContain('Invalid BlueprintSpec JSON')
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})
