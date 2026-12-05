/**
 * Zero-Dependency Multi-Page True-Scale Vector PDF 1.4 Writer (`src/docs/export-pdf.ts`).
 *
 * Emits a standards-compliant PDF 1.4 document with exact physical MediaBox dimensions in points
 * (`1 pt = 1/72"`), embedded standard Type1 fonts (`Helvetica`, `Helvetica-Bold`, `Courier`,
 * `Courier-Bold`), crisp AIA vector lineweights, dash patterns, filled polygons, cubic-Bezier
 * circles/arcs, rotated text, and an exact byte-offset cross-reference (`xref`) table.
 *
 * Runs identically in Browser, Node, Bun, and headless MCP servers with ZERO external packages.
 * Pure framework-free TypeScript (`./docs` purity gate).
 */

import type {
  CadLayerId,
  LineStyle,
  PlotTheme,
  SheetDocument,
} from './types'
import { getCadLayerSpec, normalizeHexColor, PAPER_SIZES, PT_PER_MM, resolveThemeColor, safeFinite } from './units'

export type PdfExportOptions = {
  readonly theme?: PlotTheme
  readonly hiddenLayers?: ReadonlySet<CadLayerId>
  readonly title?: string
  readonly author?: string
}

const textEncoder = new TextEncoder()

function resolveSafeSheetDimsMm(sheet: SheetDocument): { readonly widthMm: number; readonly heightMm: number } {
  const fallback = Object.hasOwn(PAPER_SIZES, sheet.paperSize)
    ? PAPER_SIZES[sheet.paperSize]
    : PAPER_SIZES.ANSI_B
  const widthMm =
    typeof sheet.widthMm === 'number' && Number.isFinite(sheet.widthMm) && sheet.widthMm > 0
      ? sheet.widthMm
      : fallback.widthMm
  const heightMm =
    typeof sheet.heightMm === 'number' && Number.isFinite(sheet.heightMm) && sheet.heightMm > 0
      ? sheet.heightMm
      : fallback.heightMm
  return { widthMm, heightMm }
}

function pt(mm: number): number {
  return safeFinite(mm, 0) * PT_PER_MM
}

function n(v: number): string {
  const safe = safeFinite(v, 0)
  return Math.abs(safe) < 1e-5 ? '0' : Number(safe.toFixed(3)).toString()
}

function parseHexRgb(hex: string): [number, number, number] {
  const normalized = normalizeHexColor(hex).replace(/^#/, '')
  if (/^[0-9a-fA-F]{6}$/.test(normalized)) {
    const r = Number.parseInt(normalized.slice(0, 2), 16)
    const g = Number.parseInt(normalized.slice(2, 4), 16)
    const b = Number.parseInt(normalized.slice(4, 6), 16)
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return [r / 255, g / 255, b / 255]
    }
  }
  return [0.06, 0.09, 0.16]
}

function resolveColorHex(
  explicit: string | 'none' | undefined,
  layer: CadLayerId,
  theme: PlotTheme,
): string | null {
  return resolveThemeColor(explicit, layer, theme)
}

/**
 * Blend a foreground hex color against the sheet background hex to simulate `fillOpacity`
 * cleanly without needing PDF ExtGState alpha dictionaries.
 */
function blendWithBg(fgHex: string, bgHex: string, alpha: number): [number, number, number] {
  const a = Math.max(0, Math.min(1, safeFinite(alpha, 1)))
  const [fr, fg, fb] = parseHexRgb(fgHex)
  const [br, bg, bb] = parseHexRgb(bgHex)
  return [fr * a + br * (1 - a), fg * a + bg * (1 - a), fb * a + bb * (1 - a)]
}

/**
 * Encode text into PDF literal string with WinAnsi octal escapes (`°`, `Ø`, `²`, `±`, Latin-1) (`OPT-07`).
 */
function escapePdfString(raw: string): string {
  let out = ''
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!
    const code = raw.charCodeAt(i)
    if (ch === '\\') out += '\\\\'
    else if (ch === '(') out += '\\('
    else if (ch === ')') out += '\\)'
    else if (ch === '—') out += '\\227'
    else if (ch === '–') out += '\\226'
    else if (ch === '‘' || ch === '’') out += "'"
    else if (ch === '“' || ch === '”') out += '"'
    else if (ch === '•') out += '\\225'
    else if (ch === '…') out += '\\205'
    else if (ch === '™') out += '\\231'
    else if (code >= 32 && code <= 126) out += ch
    else if (code >= 0xa0 && code <= 0xff) {
      out += `\\${code.toString(8).padStart(3, '0')}`
    } else out += ' '
  }
  return out
}

/**
 * Per-character Helvetica width estimate (in em units) for accurate center/right alignment (`OPT-07`).
 */
function estimateTextWidthEm(raw: string, isMono: boolean, isBold: boolean): number {
  if (isMono) return raw.length * 0.6
  let em = 0
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!
    if ("ilI1'|:.,;! ".includes(ch)) em += 0.28
    else if ('ftjr()[]"'.includes(ch)) em += 0.34
    else if ('MW@%'.includes(ch)) em += 0.86
    else if (ch >= 'A' && ch <= 'Z') em += 0.66
    else if (ch >= '0' && ch <= '9') em += 0.56
    else em += 0.52
  }
  return isBold ? em * 1.05 : em
}

function pdfDashFor(style: LineStyle | undefined): string {
  switch (style) {
    case 'dashed':
      return '[6.8 4.0] 0 d'
    case 'center':
      return '[15.5 4.0 3.4 4.0] 0 d'
    case 'hidden':
      return '[4.0 2.8] 0 d'
    case 'dotted':
      return '[1.4 2.8] 0 d'
    default:
      return '[] 0 d'
  }
}

function buildPageContentStream(
  sheet: SheetDocument,
  theme: PlotTheme,
  hidden?: ReadonlySet<CadLayerId>,
): string {
  const bgHex = theme === 'blueprint' ? '#0b2140' : '#ffffff'
  const [bgR, bgG, bgB] = parseHexRgb(bgHex)
  const { widthMm, heightMm } = resolveSafeSheetDimsMm(sheet)
  const wPt = pt(widthMm)
  const hPt = pt(heightMm)
  const toY = (mmY: number): number => hPt - pt(mmY)

  const ops: string[] = []
  // Sheet background fill + round line caps/joins
  ops.push(`q`)
  ops.push(`${n(bgR)} ${n(bgG)} ${n(bgB)} rg`)
  ops.push(`0 0 ${n(wPt)} ${n(hPt)} re f`)
  ops.push(`1 J 1 j`)

  for (const prim of sheet.primitives) {
    if (hidden?.has(prim.layer)) continue
    const spec = getCadLayerSpec(prim.layer)

    if (prim.kind === 'text') {
      if (
        !prim.text ||
        !Number.isFinite(prim.x) ||
        !Number.isFinite(prim.y) ||
        !Number.isFinite(prim.fontSizeMm) ||
        prim.fontSizeMm <= 0
      ) {
        continue
      }
      const hex = resolveColorHex(prim.color, prim.layer, theme)
      if (!hex) continue
      const [r, g, b] =
        prim.opacity !== undefined && prim.opacity < 0.99
          ? blendWithBg(hex, bgHex, prim.opacity)
          : parseHexRgb(hex)
      const fontKey =
        prim.fontFamily === 'mono'
          ? prim.fontWeight === 'bold'
            ? 'F4'
            : 'F3'
          : prim.fontWeight === 'bold'
            ? 'F2'
            : 'F1'
      const fontSizePt = Math.max(2.5, pt(prim.fontSizeMm))
      const text = escapePdfString(prim.text)
      const estWidthPt =
        estimateTextWidthEm(prim.text, prim.fontFamily === 'mono', prim.fontWeight === 'bold') * fontSizePt
      const dx = prim.align === 'center' ? -estWidthPt / 2 : prim.align === 'right' ? -estWidthPt : 0
      const dy =
        prim.baseline === 'top'
          ? -fontSizePt * 0.78
          : prim.baseline === 'bottom'
            ? fontSizePt * 0.12
            : -fontSizePt * 0.34

      const px = pt(prim.x)
      const py = toY(prim.y)
      const rotDeg = safeFinite(prim.rotationDeg, 0)
      const rad = (rotDeg * Math.PI) / 180
      const cos = Math.cos(rad)
      const sin = Math.sin(rad)
      const tx = px + dx * cos - dy * sin
      const ty = py + dx * sin + dy * cos

      ops.push(`BT /${fontKey} ${n(fontSizePt)} Tf ${n(r)} ${n(g)} ${n(b)} rg ${n(cos)} ${n(sin)} ${n(-sin)} ${n(cos)} ${n(tx)} ${n(ty)} Tm (${text}) Tj ET`)
      continue
    }

    const strokeHex = resolveColorHex(prim.stroke, prim.layer, theme)
    const fillHex = prim.fill ? resolveColorHex(prim.fill, prim.layer, theme) : null
    const rawSw = prim.strokeWidthMm ?? spec.lineweightMm
    const swPt = Math.max(0.2, pt(Number.isFinite(rawSw) && rawSw > 0 ? rawSw : spec.lineweightMm))
    const effOp = safeFinite(prim.opacity, 1)
    const dashCmd = pdfDashFor(prim.lineStyle ?? spec.defaultStyle)

    const emitPaintState = (needStroke: boolean, needFill: boolean): void => {
      if (needStroke && strokeHex) {
        const [sr, sg, sb] = effOp < 0.99 ? blendWithBg(strokeHex, bgHex, effOp) : parseHexRgb(strokeHex)
        ops.push(`${n(swPt)} w ${dashCmd} ${n(sr)} ${n(sg)} ${n(sb)} RG`)
      }
      if (needFill && fillHex) {
        const fAlpha = safeFinite(prim.fillOpacity, 1) * effOp
        const [fr, fg, fb] = fAlpha < 0.99 ? blendWithBg(fillHex, bgHex, fAlpha) : parseHexRgb(fillHex)
        ops.push(`${n(fr)} ${n(fg)} ${n(fb)} rg`)
      }
    }

    const paintOp = fillHex && strokeHex ? 'B' : fillHex ? 'f' : strokeHex ? 'S' : 'n'

    switch (prim.kind) {
      case 'line':
        if (
          !strokeHex ||
          !Number.isFinite(prim.x1) ||
          !Number.isFinite(prim.y1) ||
          !Number.isFinite(prim.x2) ||
          !Number.isFinite(prim.y2) ||
          Math.hypot(prim.x2 - prim.x1, prim.y2 - prim.y1) < 1e-6
        ) {
          break
        }
        emitPaintState(true, false)
        ops.push(`${n(pt(prim.x1))} ${n(toY(prim.y1))} m ${n(pt(prim.x2))} ${n(toY(prim.y2))} l S`)
        break
      case 'rect': {
        if (
          paintOp === 'n' ||
          !Number.isFinite(prim.x) ||
          !Number.isFinite(prim.y) ||
          !Number.isFinite(prim.width) ||
          !Number.isFinite(prim.height) ||
          prim.width <= 0 ||
          prim.height <= 0
        ) {
          break
        }
        emitPaintState(Boolean(strokeHex), Boolean(fillHex))
        const rx = pt(prim.x)
        const ry = toY(prim.y + prim.height)
        const rw = pt(prim.width)
        const rh = pt(prim.height)
        ops.push(`${n(rx)} ${n(ry)} ${n(rw)} ${n(rh)} re ${paintOp}`)
        break
      }
      case 'polyline': {
        if (!Array.isArray(prim.points)) break
        const validPts = prim.points.filter(
          (ptVal) => Array.isArray(ptVal) && Number.isFinite(ptVal[0]) && Number.isFinite(ptVal[1]),
        )
        if (validPts.length < 2) break
        // Open polylines must NEVER emit closing fill operators (`f`/`B`); stroke-only when open (`BUG-16` / `R2-BUG-13`)
        const polyOp = prim.closed ? paintOp : strokeHex ? 'S' : 'n'
        if (polyOp === 'n') break
        if (prim.closed && !strokeHex && validPts.length < 3) break
        emitPaintState(Boolean(strokeHex), Boolean(prim.closed && fillHex))
        const p0 = validPts[0]!
        const pathParts: string[] = [`${n(pt(p0[0]))} ${n(toY(p0[1]))} m`]
        for (let i = 1; i < validPts.length; i++) {
          const pi = validPts[i]!
          pathParts.push(`${n(pt(pi[0]))} ${n(toY(pi[1]))} l`)
        }
        if (prim.closed) {
          pathParts.push('h')
        }
        pathParts.push(polyOp)
        ops.push(pathParts.join(' '))
        break
      }
      case 'circle': {
        if (
          paintOp === 'n' ||
          !Number.isFinite(prim.cx) ||
          !Number.isFinite(prim.cy) ||
          !Number.isFinite(prim.r) ||
          prim.r <= 0
        ) {
          break
        }
        const rPt = pt(prim.r)
        if (rPt < 0.05) break
        emitPaintState(Boolean(strokeHex), Boolean(fillHex))
        const cx = pt(prim.cx)
        const cy = toY(prim.cy)
        const k = 0.5522847498 * rPt
        ops.push(
          [
            `${n(cx + rPt)} ${n(cy)} m`,
            `${n(cx + rPt)} ${n(cy + k)} ${n(cx + k)} ${n(cy + rPt)} ${n(cx)} ${n(cy + rPt)} c`,
            `${n(cx - k)} ${n(cy + rPt)} ${n(cx - rPt)} ${n(cy + k)} ${n(cx - rPt)} ${n(cy)} c`,
            `${n(cx - rPt)} ${n(cy - k)} ${n(cx - k)} ${n(cy - rPt)} ${n(cx)} ${n(cy - rPt)} c`,
            `${n(cx + k)} ${n(cy - rPt)} ${n(cx + rPt)} ${n(cy - k)} ${n(cx + rPt)} ${n(cy)} c`,
            `h ${paintOp}`,
          ].join(' '),
        )
        break
      }
      case 'arc': {
        if (
          !strokeHex ||
          !Number.isFinite(prim.cx) ||
          !Number.isFinite(prim.cy) ||
          !Number.isFinite(prim.r) ||
          prim.r <= 1e-4 ||
          !Number.isFinite(prim.startRad) ||
          !Number.isFinite(prim.endRad)
        ) {
          break
        }
        const rawDelta = prim.endRad - prim.startRad
        if (!Number.isFinite(rawDelta) || Math.abs(rawDelta) < 1e-6) break
        const clampedDelta = Math.max(-Math.PI * 2, Math.min(Math.PI * 2, rawDelta))
        const steps = Math.max(8, Math.min(36, Math.ceil((Math.abs(clampedDelta) / Math.PI) * 16)))
        if (!Number.isFinite(steps) || steps < 1) break
        const parts: string[] = []
        for (let i = 0; i <= steps; i++) {
          const a = prim.startRad + (clampedDelta * i) / steps
          const ax = pt(prim.cx + Math.cos(a) * prim.r)
          const ay = toY(prim.cy + Math.sin(a) * prim.r)
          parts.push(`${n(ax)} ${n(ay)} ${i === 0 ? 'm' : 'l'}`)
        }
        if (parts.length < 2) break
        emitPaintState(true, false)
        parts.push('S')
        ops.push(parts.join(' '))
        break
      }
    }
  }

  ops.push(`Q`)
  return `${ops.join('\n')}\n`
}

/**
 * Export one or more `SheetDocument`s into a single true-scale, multi-page Vector PDF 1.4 binary.
 */
export function exportDocumentSetPdf(
  sheets: readonly SheetDocument[],
  options?: PdfExportOptions,
): Uint8Array {
  const theme: PlotTheme = options?.theme ?? 'plot-white'
  const hidden = options?.hiddenLayers
  // PDF 1.4 requires >= 1 page in `/Pages` tree; synthesize a clean placeholder sheet if empty (`BUG-16`)
  const validSheets: readonly SheetDocument[] =
    sheets.length > 0
      ? sheets
      : [
          {
            sheetId: 'G0.00',
            discipline: 'G',
            title: 'Empty Sheet Set',
            subtitle: 'No sheets compiled',
            scaleLabel: 'N.T.S.',
            scaleRatio: null,
            paperSize: 'ANSI_B',
            widthMm: 431.8,
            heightMm: 279.4,
            unitSystem: 'imperial',
            primitives: [
              {
                kind: 'text',
                layer: 'A-ANNO-TEXT',
                x: 215.9,
                y: 139.7,
                text: 'NO ARCHITECTURAL SHEETS COMPILED',
                fontSizeMm: 5,
                fontWeight: 'bold',
                align: 'center',
                baseline: 'middle',
              },
            ],
            layersUsed: ['A-ANNO-TEXT'],
            notes: [],
          },
        ]

  // PDF Object numbering:
  // 1: Catalog
  // 2: Pages
  // 3..6: Standard Type1 Fonts (F1 Helvetica, F2 Helvetica-Bold, F3 Courier, F4 Courier-Bold)
  // 7: Info dictionary
  // 8 + 2*i: Page object i
  // 9 + 2*i: Content stream i
  const objects: string[] = []
  const pageObjNums: number[] = []
  const pageEntries: Array<{ pageObjNum: number; contentObjNum: number; sheet: SheetDocument; stream: string }> = []

  for (let i = 0; i < validSheets.length; i++) {
    const sheet = validSheets[i]!
    const pageObjNum = 8 + i * 2
    const contentObjNum = 9 + i * 2
    pageObjNums.push(pageObjNum)
    pageEntries.push({
      pageObjNum,
      contentObjNum,
      sheet,
      stream: buildPageContentStream(sheet, theme, hidden),
    })
  }

  objects.push(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`)
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjNums.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageObjNums.length} >>\nendobj\n`,
  )
  objects.push(`3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n`)
  objects.push(`4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n`)
  objects.push(`5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>\nendobj\n`)
  objects.push(`6 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold /Encoding /WinAnsiEncoding >>\nendobj\n`)

  const docTitle = escapePdfString(options?.title ?? 'Pascal Architectural Document Draft Set')
  const docAuthor = escapePdfString(options?.author ?? '@kruschdev/pascal-plugin-docs')
  objects.push(
    `7 0 obj\n<< /Title (${docTitle}) /Author (${docAuthor}) /Creator (@kruschdev/pascal-plugin-docs) /Producer (Pascal Vector PDF 1.4 Writer) >>\nendobj\n`,
  )

  for (const entry of pageEntries) {
    const { widthMm, heightMm } = resolveSafeSheetDimsMm(entry.sheet)
    const wPt = pt(widthMm)
    const hPt = pt(heightMm)
    const streamBytes = textEncoder.encode(entry.stream).length
    objects.push(
      `${entry.pageObjNum} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(wPt)} ${n(hPt)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R /F4 6 0 R >> >> /Contents ${entry.contentObjNum} 0 R >>\nendobj\n`,
    )
    objects.push(
      `${entry.contentObjNum} 0 obj\n<< /Length ${streamBytes} >>\nstream\n${entry.stream}endstream\nendobj\n`,
    )
  }

  // Assemble binary PDF with exact byte offsets in xref table
  const parts: Uint8Array[] = []
  const header = textEncoder.encode('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')
  parts.push(header)
  let offset = header.length
  const offsets: number[] = [0]

  for (const objStr of objects) {
    offsets.push(offset)
    const bytes = textEncoder.encode(objStr)
    parts.push(bytes)
    offset += bytes.length
  }

  const xrefOffset = offset
  const xrefLines: string[] = [`xref\n0 ${offsets.length}\n0000000000 65535 f \n`]
  for (let i = 1; i < offsets.length; i++) {
    xrefLines.push(`${String(offsets[i]!).padStart(10, '0')} 00000 n \n`)
  }
  const trailer =
    `trailer\n<< /Size ${offsets.length} /Root 1 0 R /Info 7 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  parts.push(textEncoder.encode(xrefLines.join('') + trailer))

  const totalLen = parts.reduce((acc, b) => acc + b.length, 0)
  const out = new Uint8Array(totalLen)
  let pos = 0
  for (const chunk of parts) {
    out.set(chunk, pos)
    pos += chunk.length
  }
  return out
}
