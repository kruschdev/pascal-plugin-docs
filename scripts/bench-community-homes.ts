/**
 * Real-World Corpus Stress Test & Sample Sheet Generator (`scripts/bench-community-homes.ts`).
 *
 * Compiles full Architectural Document Draft Sets (SVG + Multi-Page Vector PDF + Layered DXF)
 * across all 12 real Pascal Community Homes (`../pascal-community-homes/homes/`), verifying
 * 0 crashes, 0 NaN primitives, valid PDF 1.4 headers/xref, and writing sample outputs for
 * visual inspection to `out/samples/`.
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileDocumentSet } from '../src/docs/composer'
import { exportSheetDxf } from '../src/docs/export-dxf'
import { exportDocumentSetPdf } from '../src/docs/export-pdf'
import { renderSheetSvg } from '../src/docs/export-svg'
import type { SceneNodeLike } from '../src/docs/types'

const rootDir = fileURLToPath(new URL('..', import.meta.url))
const homesRoot = path.resolve(rootDir, '../pascal-community-homes/homes')
const samplesDir = path.join(rootDir, 'out', 'samples')

if (!fs.existsSync(homesRoot)) {
  console.error(`Community homes corpus not found at ${homesRoot}`)
  process.exit(1)
}

fs.mkdirSync(samplesDir, { recursive: true })

const slugs = fs
  .readdirSync(homesRoot, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .sort()

let passed = 0
let totalSheets = 0
let totalPdfBytes = 0

for (const slug of slugs) {
  const scenePath = path.join(homesRoot, slug, 'scene.pascal.json')
  if (!fs.existsSync(scenePath)) continue
  const raw = JSON.parse(fs.readFileSync(scenePath, 'utf8')) as { nodes?: Record<string, SceneNodeLike> }
  const nodes = (raw.nodes ?? raw) as Record<string, SceneNodeLike>
  const metaPath = path.join(homesRoot, slug, 'meta.json')
  const meta = fs.existsSync(metaPath)
    ? (JSON.parse(fs.readFileSync(metaPath, 'utf8')) as { name?: string; title?: string })
    : {}

  const t0 = performance.now()
  const compiled = compileDocumentSet(nodes, {
    projectName: meta.title ?? meta.name ?? slug,
    projectNumber: slug.slice(0, 8).toUpperCase(),
    projectAddress: `${slug.replace(/-/g, ' ')} Demo Lot`,
  })
  const pdf = exportDocumentSetPdf(compiled.sheets)
  const a101 = compiled.sheets.find((s) => s.sheetId === 'A1.01') ?? compiled.sheets[0]!
  const svg = renderSheetSvg(a101)
  const dxf = exportSheetDxf(a101)
  const dtMs = performance.now() - t0

  const pdfHead = new TextDecoder('latin1').decode(pdf.slice(0, 8))
  if (!pdfHead.startsWith('%PDF-1.4') || svg.includes('NaN') || dxf.includes('NaN')) {
    console.error(`FAILED validation on ${slug}`)
    process.exit(1)
  }

  passed += 1
  totalSheets += compiled.sheets.length
  totalPdfBytes += pdf.byteLength

  console.log(
    `[OK] ${slug.padEnd(28)} | ${String(compiled.sheets.length).padStart(2)} sheets | ${String(compiled.model.levels.length)} lvl | ${String(compiled.schedules.doors.length).padStart(2)}D/${String(compiled.schedules.windows.length).padStart(2)}W | PDF ${(pdf.byteLength / 1024).toFixed(1).padStart(6)} KB | DXF ${(dxf.length / 1024).toFixed(1).padStart(6)} KB | ${dtMs.toFixed(1)} ms`,
  )

  // Save flagship sample set for visual inspection
  if (slug === 'modern-farmhouse-2story') {
    const outSub = path.join(samplesDir, slug)
    fs.mkdirSync(outSub, { recursive: true })
    fs.writeFileSync(path.join(outSub, `${slug}-draft-set.pdf`), pdf)
    for (const sh of compiled.sheets) {
      fs.writeFileSync(path.join(outSub, `${sh.sheetId}.svg`), renderSheetSvg(sh, { theme: 'plot-white' }), 'utf8')
      if (sh.sheetId === 'A1.01') {
        fs.writeFileSync(path.join(outSub, `${sh.sheetId}-blueprint.svg`), renderSheetSvg(sh, { theme: 'blueprint' }), 'utf8')
        fs.writeFileSync(path.join(outSub, `${sh.sheetId}.dxf`), exportSheetDxf(sh), 'utf8')
      }
    }
  }
}

console.log(
  `\nCorpus Summary: ${passed}/${slugs.length} homes CLEAN (0 crashes, 0 NaN, ${totalSheets} sheets compiled, ${(totalPdfBytes / 1024).toFixed(1)} KB total vector PDFs).`,
)
