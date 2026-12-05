#!/usr/bin/env node
/**
 * CLI for `@kruschdev/pascal-plugin-docs` (`pascal-docs`, alias `pascal-blueprints`).
 *
 * Subcommands:
 *   pascal-docs inspect <file.pdf> [--json]
 *     Zero-LLM PDF sheet classifier: inspects Arch D / Design Deck pages via pdfinfo + pdftotext
 *     and reports critical pages (T1.0, A1.0–A5.1, lighting & finish boards).
 *
 *   pascal-docs dxf <file.dxf> [--out scene.pascal.json] [--name "Project"] [--units inches|feet|meters|centimeters|millimeters] [--scale 48]
 *     Zero-LLM AutoCAD DXF -> pre-compile QA audit -> @pascal-app/core 3D .pascal.json scene.
 *
 *   pascal-docs audit <spec.json>
 *     Validate a BlueprintSpec JSON for wall closure, opening bounds/overlap, datums & IMC 601.5 hazards.
 *
 *   pascal-docs compile <spec.json> [--out scene.pascal.json] [--slug myhome]
 *     Compile a verified BlueprintSpec JSON into a @pascal-app/core Zod-validated 3D .pascal.json scene.
 *
 *   pascal-docs prompt [--name "Project"] [--sheets T1.0,A1.0,A3.0,A4.1,A5.1]
 *     Emit the canonical strict-JSON multimodal extraction prompt for permit PDFs & design decks.
 */

import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  BuildingNode,
  CeilingNode,
  DoorNode,
  FenceNode,
  LevelNode,
  RoofNode,
  RoofSegmentNode,
  SiteNode,
  SlabNode,
  StairNode,
  StairSegmentNode,
  WallNode,
  WindowNode,
  ZoneNode,
} from '@pascal-app/core'
import { BlueprintSpecZodSchema } from '../src/agent-tools'
import {
  type BlueprintSpec,
  type DxfUnitKind,
  auditBlueprintSpec,
  buildVisionExtractionPrompt,
  calibrateFromSheetScale,
  classifyBlueprintDocument,
  compileBlueprintToPascal,
  parseDxfToBlueprintSpec,
} from '../src/ingest'

const BOOLEAN_FLAGS = new Set(['json', 'dry-run', 'help', 'allow-errors'])
const VALID_DXF_UNITS = new Set<DxfUnitKind>(['meters', 'millimeters', 'centimeters', 'feet', 'inches'])

export function parseFlags(argv: readonly string[]) {
  const positionals: string[] = []
  const flags: Record<string, string | boolean> = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    if (a === '-h') {
      flags.help = true
      continue
    }
    if (a === '--') {
      for (let j = i + 1; j < argv.length; j++) positionals.push(argv[j]!)
      break
    }
    if (a.startsWith('--')) {
      const eq = a.indexOf('=')
      if (eq !== -1) {
        const key = a.slice(2, eq)
        const rawVal = a.slice(eq + 1)
        if (BOOLEAN_FLAGS.has(key)) {
          flags[key] = rawVal !== 'false' && rawVal !== '0'
        } else {
          flags[key] = rawVal
        }
      } else {
        const key = a.slice(2)
        if (BOOLEAN_FLAGS.has(key)) {
          flags[key] = true
        } else {
          const next = argv[i + 1]
          if (next !== undefined && !next.startsWith('--')) {
            flags[key] = next
            i++
          } else {
            flags[key] = true
          }
        }
      }
    } else {
      positionals.push(a)
    }
  }
  return { positionals, flags }
}

function readOptionalStringFlag(flags: Record<string, string | boolean>, name: string): string | undefined {
  const v = flags[name]
  if (v === undefined) return undefined
  if (typeof v !== 'string' || v.trim() === '') {
    throw new Error(`Flag --${name} requires a non-empty value.`)
  }
  return v
}

function normalizeComparablePath(p: string): string {
  const resolved = path.resolve(p)
  try {
    return fs.realpathSync(resolved)
  } catch {
    try {
      return path.join(fs.realpathSync(path.dirname(resolved)), path.basename(resolved))
    } catch {
      return resolved
    }
  }
}

export function assertNonClobberingOutput(
  outPath: string,
  protectedPaths: ReadonlyArray<{ label: string; filePath: string | null | undefined }>,
): void {
  const normOut = normalizeComparablePath(outPath)
  for (const item of protectedPaths) {
    if (!item.filePath) continue
    if (normOut === normalizeComparablePath(item.filePath)) {
      throw new Error(`Refusing to overwrite ${item.label} ("${path.resolve(item.filePath)}") with output path "${path.resolve(outPath)}".`)
    }
  }
}

export function deriveSceneOutPath(stemOrInputPath: string, explicitOut?: string | boolean): string {
  if (explicitOut !== undefined) {
    if (typeof explicitOut !== 'string' || explicitOut.trim() === '') {
      throw new Error('Flag --out requires a non-empty file path.')
    }
    return path.resolve(explicitOut)
  }
  const baseName = path.basename(stemOrInputPath)
  const cleanStem =
    baseName
      .replace(/\.(?:spec|pascal)\.json$/i, '')
      .replace(/\.pascal$/i, '')
      .replace(/\.[^./\\]+$/, '') || 'scene'
  return path.resolve(`${cleanStem}.pascal.json`)
}

export function deriveSpecOutPath(outPath: string): string {
  if (/\.spec\.json$/i.test(outPath)) return `${outPath}.blueprint-spec.json`
  if (/\.pascal\.json$/i.test(outPath)) return outPath.replace(/\.pascal\.json$/i, '.spec.json')
  if (/\.json$/i.test(outPath)) return outPath.replace(/\.json$/i, '.spec.json')
  return `${outPath}.spec.json`
}

function validatePascalSceneGraph(nodes: Record<string, Record<string, unknown>>): number {
  let validated = 0
  for (const raw of Object.values(nodes)) {
    switch (raw.type) {
      case 'site':
        SiteNode.parse(raw)
        validated++
        break
      case 'building':
        BuildingNode.parse(raw)
        validated++
        break
      case 'level':
        LevelNode.parse(raw)
        validated++
        break
      case 'wall':
        WallNode.parse(raw)
        validated++
        break
      case 'door':
        DoorNode.parse(raw)
        validated++
        break
      case 'window':
        WindowNode.parse(raw)
        validated++
        break
      case 'slab':
        SlabNode.parse(raw)
        validated++
        break
      case 'ceiling':
        CeilingNode.parse(raw)
        validated++
        break
      case 'roof':
        RoofNode.parse(raw)
        validated++
        break
      case 'roof-segment':
        RoofSegmentNode.parse(raw)
        validated++
        break
      case 'stair':
        StairNode.parse(raw)
        validated++
        break
      case 'stair-segment':
        StairSegmentNode.parse(raw)
        validated++
        break
      case 'zone':
        ZoneNode.parse(raw)
        validated++
        break
      case 'fence':
        FenceNode.parse(raw)
        validated++
        break
      default:
        throw new Error(`Unknown compiled node type: "${String(raw.type)}"`)
    }
  }
  return validated
}

function runCmd(cmd: string[], cwd?: string): string {
  const proc = spawnSync(cmd[0]!, cmd.slice(1), {
    cwd,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  })
  if (proc.error) {
    throw new Error(`${cmd[0]} failed to spawn: ${proc.error.message}`)
  }
  if (proc.status !== 0) {
    throw new Error(`${cmd[0]} failed (exit ${proc.status}): ${(proc.stderr ?? '').trim()}`)
  }
  return proc.stdout ?? ''
}

function cmdInspect(pdfPath: string, asJson: boolean) {
  const abs = path.resolve(pdfPath)
  if (!fs.existsSync(abs)) throw new Error(`PDF not found: ${abs}`)
  const info = runCmd(['pdfinfo', abs])
  const pagesMatch = info.match(/^Pages:\s+(\d+)/m)
  const sizeMatch = info.match(/^Page size:\s+([\d.]+)\s*x\s*([\d.]+)\s*pts/m)
  const pageCount = pagesMatch ? Number(pagesMatch[1]) : 0
  const widthPts = sizeMatch ? Number(sizeMatch[1]) : undefined
  const heightPts = sizeMatch ? Number(sizeMatch[2]) : undefined

  const pages = []
  for (let p = 1; p <= pageCount; p++) {
    const txt = runCmd(['pdftotext', '-f', String(p), '-l', String(p), abs, '-'])
    pages.push({ pageNumber: p, text: txt, widthPts, heightPts })
  }

  const summary = classifyBlueprintDocument(pages)
  if (asJson) {
    console.log(JSON.stringify({ file: abs, widthPts, heightPts, ...summary }, null, 2))
    return
  }

  console.log(`\n📐 Blueprint PDF Sheet Classifier — ${path.basename(abs)}`)
  console.log(
    `   Document Kind: ${summary.documentKind} | Pages: ${summary.totalPages}` +
      (widthPts && heightPts ? ` | Size: ${(widthPts / 72).toFixed(1)}" × ${(heightPts / 72).toFixed(1)}"` : ''),
  )
  console.log(`   Critical Pages (${summary.criticalPages.length}):    ${summary.criticalPages.join(', ') || 'none'}`)
  console.log(`   Recommended Pages (${summary.recommendedPages.length}): ${summary.recommendedPages.slice(0, 16).join(', ')}${summary.recommendedPages.length > 16 ? '…' : ''}`)
  console.log('\n   Key Classified Sheets:')
  for (const pg of summary.pages.filter((x) => x.priority === 'critical' || x.kind === 'lighting-plan' || x.kind === 'floor-plan')) {
    console.log(`     P${String(pg.pageNumber).padStart(2, '0')} [${pg.kind}${pg.sheetId ? ` / ${pg.sheetId}` : ''}] — ${pg.reason}`)
  }
}

function cmdDxf(dxfPath: string, flags: Record<string, string | boolean>) {
  const abs = path.resolve(dxfPath)
  if (!fs.existsSync(abs)) throw new Error(`DXF not found: ${abs}`)

  const rawUnits = readOptionalStringFlag(flags, 'units')
  let dxfUnits: DxfUnitKind | undefined
  if (rawUnits !== undefined) {
    if (!VALID_DXF_UNITS.has(rawUnits as DxfUnitKind)) {
      throw new Error(
        `Invalid --units "${rawUnits}": expected one of meters, millimeters, centimeters, feet, inches.`,
      )
    }
    dxfUnits = rawUnits as DxfUnitKind
  }

  const rawScale = readOptionalStringFlag(flags, 'scale')
  let paperScaleFactor: number | undefined
  if (rawScale !== undefined) {
    const parsedScale = Number(rawScale)
    if (!Number.isFinite(parsedScale) || parsedScale <= 0) {
      throw new Error(`Invalid --scale "${rawScale}": expected a finite positive number.`)
    }
    paperScaleFactor = parsedScale
  }

  const nameFlag = readOptionalStringFlag(flags, 'name')
  const slugFlag = readOptionalStringFlag(flags, 'slug')
  const projectName = nameFlag ?? path.basename(abs, path.extname(abs))
  const outPath = deriveSceneOutPath(abs, flags.out)
  assertNonClobberingOutput(outPath, [{ label: 'DXF input file', filePath: abs }])

  const dxfText = fs.readFileSync(abs, 'utf8')
  const parsed = parseDxfToBlueprintSpec(dxfText, {
    projectName,
    dxfUnits,
    paperScaleFactor,
  })
  const audit = auditBlueprintSpec(parsed.spec)
  if (!audit.ok && !flags['allow-errors']) {
    throw new Error(
      `BlueprintSpec failed pre-compile QA audit (${audit.errorCount} error(s)): ${audit.findings.filter((f) => f.severity === 'error').map((f) => f.message).join('; ')} (pass --allow-errors to force output)`,
    )
  }
  const compiled = compileBlueprintToPascal(parsed.spec, { slugPrefix: slugFlag })
  const validated = validatePascalSceneGraph(compiled.nodes)

  fs.mkdirSync(path.dirname(outPath), { recursive: true })
  fs.writeFileSync(outPath, JSON.stringify({ rootNodeIds: compiled.rootNodeIds, nodes: compiled.nodes }, null, 2))

  console.log(`✅ Ingested DXF -> @pascal-app/core 3D Scene!`)
  console.log(`   Source:    ${abs} (${parsed.summary.lines} lines, ${parsed.summary.polylines} polylines, ${parsed.summary.texts} texts)`)
  console.log(`   Layers:    ${parsed.summary.layers.join(', ')}`)
  console.log(`   QA Audit:  ${audit.ok ? 'PASS' : 'FAIL'} (${audit.errorCount} err, ${audit.warningCount} warn)`)
  console.log(`   Compiled:  ${compiled.stats.totalNodes} nodes (${validated} Zod-verified: ${compiled.stats.walls} walls, ${compiled.stats.doors} doors, ${compiled.stats.windows} windows, ${compiled.stats.zones} zones)`)
  console.log(`   Output:    ${outPath}`)
}

function loadValidatedSpec(abs: string): BlueprintSpec {
  const raw = JSON.parse(fs.readFileSync(abs, 'utf8'))
  const parsed = BlueprintSpecZodSchema.safeParse(raw)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    throw new Error(
      `Invalid BlueprintSpec JSON at "${issue?.path.join('.') || 'root'}": ${issue?.message ?? 'schema validation failed'}`,
    )
  }
  return parsed.data as BlueprintSpec
}

function cmdAudit(specPath: string) {
  const abs = path.resolve(specPath)
  if (!fs.existsSync(abs)) throw new Error(`BlueprintSpec JSON not found: ${abs}`)
  const spec = loadValidatedSpec(abs)
  const report = auditBlueprintSpec(spec)
  console.log(JSON.stringify(report, null, 2))
  if (!report.ok) process.exit(1)
}

function cmdCompile(specPath: string, flags: Record<string, string | boolean>) {
  const abs = path.resolve(specPath)
  if (!fs.existsSync(abs)) throw new Error(`BlueprintSpec JSON not found: ${abs}`)
  const slugFlag = readOptionalStringFlag(flags, 'slug')
  const outPath = deriveSceneOutPath(abs, flags.out)
  assertNonClobberingOutput(outPath, [{ label: 'BlueprintSpec input JSON', filePath: abs }])

  const spec = loadValidatedSpec(abs)
  const audit = auditBlueprintSpec(spec)
  if (!audit.ok && !flags['allow-errors']) {
    console.error(`❌ BlueprintSpec failed QA audit (${audit.errorCount} errors):`)
    for (const f of audit.findings.filter((x) => x.severity === 'error')) {
      console.error(`   [${f.code}] ${f.path ?? ''}: ${f.message}`)
    }
    process.exit(1)
  }
  const compiled = compileBlueprintToPascal(spec, {
    slugPrefix: slugFlag,
  })
  const validated = validatePascalSceneGraph(compiled.nodes)
  fs.mkdirSync(path.dirname(outPath), { recursive: true })
  fs.writeFileSync(outPath, JSON.stringify({ rootNodeIds: compiled.rootNodeIds, nodes: compiled.nodes }, null, 2))
  console.log(`✅ Compiled BlueprintSpec -> ${outPath} (${compiled.stats.totalNodes} nodes, ${validated} Zod-verified)`)
}

function renderPdfPagesToPng(pdfPath: string, pages: readonly number[], dpi: number, outDir: string, prefix: string): string[] {
  fs.mkdirSync(outDir, { recursive: true })
  const rendered: string[] = []
  for (const p of pages) {
    const stem = path.join(outDir, `${prefix}-p${String(p).padStart(2, '0')}`)
    runCmd(['pdftoppm', '-png', '-r', String(dpi), '-f', String(p), '-l', String(p), '-singlefile', pdfPath, stem])
    const pngPath = `${stem}.png`
    if (fs.existsSync(pngPath)) rendered.push(pngPath)
  }
  return rendered
}

export function buildGeminiVisionRequestBody(parts: ReadonlyArray<Record<string, unknown>>) {
  return {
    contents: [{ role: 'user', parts }],
    toolConfig: {
      functionCallingConfig: { mode: 'NONE' as const },
    },
    generationConfig: {
      responseMimeType: 'application/json',
      maxOutputTokens: 65536,
      thinkingConfig: { thinkingLevel: 'medium' as const },
    },
  }
}

export function extractGeminiJsonText(candidate?: {
  finishReason?: string
  content?: { parts?: ReadonlyArray<{ text?: string; thought?: boolean }> }
}): string {
  if (candidate?.finishReason === 'MAX_TOKENS' || candidate?.finishReason === 'CONTINUATION') {
    throw new Error(`Gemini Vision API response truncated (${candidate.finishReason}); reduce --pages or --dpi and retry.`)
  }
  const rawText =
    candidate?.content?.parts
      ?.filter((p) => !p.thought)
      .map((p) => p.text ?? '')
      .join('')
      .trim() ?? ''
  if (!rawText) throw new Error('Gemini Vision API returned empty content')
  const fenced = rawText.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  return fenced ? fenced[1]!.trim() : rawText
}

async function callGeminiBlueprintVision(
  prompt: string,
  pngPaths: readonly string[],
  model: string,
): Promise<BlueprintSpec> {
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY (or GOOGLE_API_KEY) is required for live PDF vision extraction. Use --dry-run to inspect rendered sheets & prompt offline.')
  }
  console.log('⚠️ A Cloud API call is required/will be used to resolve this request.')

  const parts: Array<Record<string, unknown>> = [{ text: prompt }]
  for (const png of pngPaths) {
    parts.push({
      inline_data: {
        mime_type: 'image/png',
        data: fs.readFileSync(png).toString('base64'),
      },
    })
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    signal: AbortSignal.timeout(120_000),
    body: JSON.stringify(buildGeminiVisionRequestBody(parts)),
  })
  if (!res.ok) {
    const body = await res.text()
    throw new Error(`Gemini Vision API HTTP ${res.status}: ${body.slice(0, 400)}`)
  }
  const json = (await res.json()) as {
    candidates?: Array<{ finishReason?: string; content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>
  }
  const jsonText = extractGeminiJsonText(json.candidates?.[0])
  const parsed = JSON.parse(jsonText)
  return BlueprintSpecZodSchema.parse(parsed) as BlueprintSpec
}

async function cmdPdf(pdfPath: string, flags: Record<string, string | boolean>) {
  const absPlans = path.resolve(pdfPath)
  if (!fs.existsSync(absPlans)) throw new Error(`Permit PDF not found: ${absPlans}`)
  const deckFlag = readOptionalStringFlag(flags, 'deck')
  const deckPath = deckFlag ? path.resolve(deckFlag) : null
  if (deckPath && !fs.existsSync(deckPath)) throw new Error(`Design Deck PDF not found: ${deckPath}`)

  const rawDpi = readOptionalStringFlag(flags, 'dpi')
  const dpi = rawDpi !== undefined ? Number(rawDpi) : 120
  if (!Number.isFinite(dpi) || dpi <= 0 || dpi > 600) {
    throw new Error(`Invalid --dpi "${String(flags.dpi)}": expected a finite number in (0, 600].`)
  }
  const model = readOptionalStringFlag(flags, 'model') ?? 'gemini-4-argon'
  const dryRun = Boolean(flags['dry-run'])
  const nameFlag = readOptionalStringFlag(flags, 'name')
  const projectName = nameFlag ?? path.basename(absPlans, path.extname(absPlans))

  const outPath = deriveSceneOutPath(absPlans, flags.out)
  const specOutFlag = readOptionalStringFlag(flags, 'spec-out')
  const specOut = specOutFlag ? path.resolve(specOutFlag) : deriveSpecOutPath(outPath)

  assertNonClobberingOutput(outPath, [
    { label: 'Permit PDF input', filePath: absPlans },
    { label: 'Design Deck PDF input', filePath: deckPath },
    { label: '--spec-out file', filePath: specOut },
  ])
  assertNonClobberingOutput(specOut, [
    { label: 'Permit PDF input', filePath: absPlans },
    { label: 'Design Deck PDF input', filePath: deckPath },
    { label: '--out scene file', filePath: outPath },
  ])

  // 1. Zero-LLM sheet classification
  const classifyPdf = (p: string) => {
    const info = runCmd(['pdfinfo', p])
    const pageCount = Number(info.match(/^Pages:\s+(\d+)/m)?.[1] ?? 0)
    const sizeMatch = info.match(/^Page size:\s+([\d.]+)\s*x\s*([\d.]+)\s*pts/m)
    const widthPts = sizeMatch ? Number(sizeMatch[1]) : undefined
    const heightPts = sizeMatch ? Number(sizeMatch[2]) : undefined
    const pages = []
    for (let i = 1; i <= pageCount; i++) {
      pages.push({ pageNumber: i, text: runCmd(['pdftotext', '-f', String(i), '-l', String(i), p, '-']), widthPts, heightPts })
    }
    return classifyBlueprintDocument(pages)
  }

  const plansSummary = classifyPdf(absPlans)
  const pagesFlag = readOptionalStringFlag(flags, 'pages')
  const rawSelectedPages = Array.from(
    new Set(
      pagesFlag !== undefined
        ? pagesFlag
            .split(',')
            .map((s) => Number(s.trim()))
            .filter((n) => Number.isInteger(n) && n >= 1 && n <= plansSummary.totalPages)
        : plansSummary.criticalPages.slice(0, 8),
    ),
  )
  const selectedPlanPages =
    rawSelectedPages.length > 0
      ? rawSelectedPages
      : pagesFlag === undefined && plansSummary.totalPages >= 1
        ? [1]
        : []
  if (selectedPlanPages.length === 0) {
    throw new Error(`No valid plan pages selected (PDF has ${plansSummary.totalPages} page(s)). Pass --pages 1,...`)
  }

  const deckSummary = deckPath ? classifyPdf(deckPath) : null
  const rawDeckPages = deckSummary
    ? Array.from(new Set([...deckSummary.criticalPages.slice(0, 4), ...deckSummary.recommendedPages.slice(0, 4)])).slice(
        0,
        6,
      )
    : []
  const selectedDeckPages =
    rawDeckPages.length > 0 ? rawDeckPages : deckSummary && deckSummary.totalPages >= 1 ? [1] : []

  const renderDirFlag = readOptionalStringFlag(flags, 'render-dir')
  const ownedTempDir = renderDirFlag === undefined && !dryRun
  const renderDir =
    renderDirFlag !== undefined
      ? path.resolve(renderDirFlag)
      : fs.mkdtempSync(path.join(os.tmpdir(), 'pascal-blueprints-pdf-'))

  try {
    const renderedPlanPngs = renderPdfPagesToPng(absPlans, selectedPlanPages, dpi, renderDir, 'plans')
    const renderedDeckPngs = deckPath
      ? renderPdfPagesToPng(deckPath, selectedDeckPages, Math.min(dpi, 96), renderDir, 'deck')
      : []
    const allPngs = [...renderedPlanPngs, ...renderedDeckPngs]
    if (allPngs.length === 0) {
      throw new Error('pdftoppm produced zero PNG pages; verify PDF integrity and --pages selection.')
    }

    const calibration = calibrateFromSheetScale({ scaleKey: '1/4"=1\'-0"', renderDpi: dpi })
    const prompt = buildVisionExtractionPrompt({
      projectName,
      sheetHints: ['T1.0', 'A1.0', 'A3.0', 'A4.1', 'A4.2', 'A4.3', 'A5.1'],
      includeDesignDeck: Boolean(deckPath),
      includeLightingPlan: Boolean(deckPath),
    })

    if (dryRun) {
      console.log(`🧪 Dry-Run PDF Extraction Plan — ${projectName}`)
      console.log(`   Plans PDF:  ${absPlans} (${plansSummary.documentKind}, ${plansSummary.totalPages}p -> rendered ${renderedPlanPngs.length} critical PNGs @ ${dpi} DPI)`)
      if (deckPath && deckSummary) {
        console.log(`   Deck PDF:   ${deckPath} (${deckSummary.documentKind}, ${deckSummary.totalPages}p -> rendered ${renderedDeckPngs.length} PNGs)`)
      }
      console.log(`   Scale Cal:  ${calibration.scaleLabel} (${calibration.metersPerPixel} m/px)`)
      console.log(`   Render Dir: ${renderDir}`)
      console.log(`   Model:      ${model} (not invoked due to --dry-run)`)
      console.log(`   Prompt Len: ${prompt.length} chars`)
      return
    }

    const spec = await callGeminiBlueprintVision(prompt, allPngs, model)
    const specWithCal: BlueprintSpec = { ...spec, calibration: spec.calibration ?? calibration }
    const audit = auditBlueprintSpec(specWithCal)
    if (!audit.ok && !flags['allow-errors']) {
      throw new Error(
        `Extracted BlueprintSpec failed pre-compile QA audit (${audit.errorCount} error(s)): ${audit.findings.filter((f) => f.severity === 'error').map((f) => f.message).join('; ')} (pass --allow-errors to force output)`,
      )
    }
    const compiled = compileBlueprintToPascal(specWithCal)
    const validated = validatePascalSceneGraph(compiled.nodes)

    fs.mkdirSync(path.dirname(specOut), { recursive: true })
    fs.mkdirSync(path.dirname(outPath), { recursive: true })
    fs.writeFileSync(specOut, JSON.stringify(specWithCal, null, 2))
    fs.writeFileSync(outPath, JSON.stringify({ rootNodeIds: compiled.rootNodeIds, nodes: compiled.nodes }, null, 2))

    console.log(`✅ Extracted PDF -> @pascal-app/core 3D Scene!`)
    console.log(`   QA Audit:  ${audit.ok ? 'PASS' : 'FAIL'} (${audit.errorCount} err, ${audit.warningCount} warn)`)
    console.log(`   Compiled:  ${compiled.stats.totalNodes} nodes (${validated} Zod-verified)`)
    console.log(`   Spec JSON: ${specOut}`)
    console.log(`   Scene Out: ${outPath}`)
  } finally {
    if (ownedTempDir) {
      fs.rmSync(renderDir, { recursive: true, force: true })
    }
  }
}

function usage() {
  console.log(`@kruschdev/pascal-plugin-docs CLI (pascal-docs / pascal-blueprints)

Usage:
  pascal-docs inspect <plans.pdf> [--json]
  pascal-docs pdf <plans.pdf> [--deck <design-deck.pdf>] [--pages 1,5,6,7,8,9,10] [--dpi 120] [--dry-run] [--out scene.pascal.json]
  pascal-docs dxf <floorplan.dxf> [--out scene.pascal.json] [--name "Project"] [--units feet|inches|meters|centimeters|millimeters] [--scale 48]
  pascal-docs audit <spec.json>
  pascal-docs compile <spec.json> [--out scene.pascal.json] [--slug prefix]
  pascal-docs prompt [--name "Project"] [--sheets T1.0,A1.0,A3.0,A4.1,A5.1]
`)
}

async function main() {
  const { positionals, flags } = parseFlags(process.argv.slice(2))
  const cmd = positionals[0]

  if (!cmd || cmd === 'help' || Boolean(flags.help)) {
    usage()
  } else if (cmd === 'inspect') {
    if (!positionals[1]) throw new Error('Missing <plans.pdf> path')
    cmdInspect(positionals[1], Boolean(flags.json))
  } else if (cmd === 'pdf') {
    if (!positionals[1]) throw new Error('Missing <plans.pdf> path')
    await cmdPdf(positionals[1], flags)
  } else if (cmd === 'dxf') {
    if (!positionals[1]) throw new Error('Missing <floorplan.dxf> path')
    cmdDxf(positionals[1], flags)
  } else if (cmd === 'audit') {
    if (!positionals[1]) throw new Error('Missing <spec.json> path')
    cmdAudit(positionals[1])
  } else if (cmd === 'compile') {
    if (!positionals[1]) throw new Error('Missing <spec.json> path')
    cmdCompile(positionals[1], flags)
  } else if (cmd === 'prompt') {
    const sheetsFlag = readOptionalStringFlag(flags, 'sheets')
    const nameFlag = readOptionalStringFlag(flags, 'name')
    const sheets = sheetsFlag ? sheetsFlag.split(',').map((s) => s.trim()).filter(Boolean) : undefined
    console.log(
      buildVisionExtractionPrompt({
        projectName: nameFlag,
        sheetHints: sheets,
        includeDesignDeck: true,
        includeLightingPlan: true,
      }),
    )
  } else {
    throw new Error(`Unknown command "${cmd}"`)
  }
}

function isDirectExecution(): boolean {
  if ((import.meta as { main?: boolean }).main === true) return true
  const entry = process.argv?.[1]
  if (!entry) return false
  const selfPath = fileURLToPath(import.meta.url)
  try {
    return fs.realpathSync(entry) === fs.realpathSync(selfPath)
  } catch {
    return path.resolve(entry) === selfPath
  }
}

if (isDirectExecution()) {
  main().catch((err) => {
    console.error('❌', err instanceof Error ? err.message : String(err))
    process.exit(1)
  })
}
