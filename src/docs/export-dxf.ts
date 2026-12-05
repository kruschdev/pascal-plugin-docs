/**
 * Zero-Dependency AutoCAD DXF R12 (AC1009) Layered CAD Writer (`src/docs/export-dxf.ts`).
 *
 * Exports any `SheetDocument` into an industry-compatible ASCII DXF file with full AIA CAD
 * `LAYER` table (ACI colors + linetypes) and right-handed CAD coordinates (inches for Imperial
 * sheets, millimeters for Metric sheets). Opens cleanly in AutoCAD, BricsCAD, QCAD, LibreCAD,
 * Rhino, and Revit.
 *
 * Pure framework-free TypeScript (`./docs` purity gate).
 */

import type {
  CadLayerId,
  LineStyle,
  SheetDocument,
  SheetPrimitive,
} from './types'
import { getCadLayerSpec, MM_PER_INCH, PAPER_SIZES, safeFinite } from './units'

export type DxfExportOptions = {
  readonly hiddenLayers?: ReadonlySet<CadLayerId>
}

/**
 * True capital-letter height ratio of Arial / Roboto / Helvetica relative to CSS/SVG/PDF `em`
 * font size so AutoCAD DXF `TEXT` group `40` matches SVG/PDF visual cap height without overrunning
 * rooms or schedule columns.
 */
export const DXF_CAP_HEIGHT_RATIO = 0.716

function fmt(n: number): string {
  const safe = safeFinite(n, 0)
  return Math.abs(safe) < 1e-6 ? '0.0' : Number(safe.toFixed(4)).toString()
}

function dxfLtype(style: LineStyle | undefined): string {
  switch (style) {
    case 'dashed':
      return 'DASHED'
    case 'center':
      return 'CENTER'
    case 'hidden':
      return 'HIDDEN'
    case 'dotted':
      return 'DOTTED'
    default:
      return 'CONTINUOUS'
  }
}

function sanitizeDxfLayerName(raw: string): string {
  const clean = String(raw).replace(/[\x00-\x1F\x7F]/g, '').replace(/[^A-Za-z0-9_-]/g, '_').trim()
  return clean || 'A-ANNO-TEXT'
}

/**
 * Lossless 7-bit ASCII AutoCAD `\U+XXXX` BMP Unicode encoder.
 *
 * - Control chars (`< 0x20` or `0x7F`) are stripped.
 * - Literal ASCII backslash (`0x5C`) is escaped as `\U+005C` so user paths/text never collide with
 *   `\U+XXXX` or trigger MTEXT `\P`/`\L` formatting escapes.
 * - Printable 7-bit ASCII (`0x20..0x7E` except `\`) is emitted verbatim.
 * - Lone UTF-16 surrogates (`0xD800..0xDFFF`) degrade safely to `'?'` (never invalid `\U+D8xx`).
 * - Non-ASCII BMP characters (`0x80..0xFFFF`, e.g. `ñ`, `é`, `主`, `Ω`, `µ`, `€`) are encoded as
 *   `\U+XXXX`, decoded natively by AutoCAD/BricsCAD/QCAD/LibreCAD and `cleanDxfText`.
 * - Astral plane code points (`> 0xFFFF`, e.g. emoji) degrade safely to `'?'`.
 */
export function encodeDxfUnicode(s: string): string {
  const str = String(s ?? '').normalize('NFC')
  let out = ''
  for (const ch of str) {
    const cp = ch.codePointAt(0)
    if (cp === undefined || cp < 0x20 || cp === 0x7f) {
      continue
    }
    if (cp === 0x5c) {
      out += '\\U+005C'
    } else if (cp <= 0x7e) {
      out += ch
    } else if (cp >= 0xd800 && cp <= 0xdfff) {
      out += '?'
    } else if (cp === 0x2126) {
      out += '\\U+03A9'
    } else if (cp <= 0xffff) {
      out += `\\U+${cp.toString(16).toUpperCase().padStart(4, '0')}`
    } else {
      out += '?'
    }
  }
  return out
}

export function sanitizeDxfText(raw: string): string {
  const mapped = String(raw ?? '')
    .normalize('NFC')
    .replace(/\u2126/g, '\u03A9')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\x00-\x1F\x7F]/g, '')
    // Break all consecutive `%` runs and `%` preceding mapped AutoCAD control symbols (`BUG-17` / `R2-OPT-12` / `DOC-B7`)
    .replace(/%(?=%|[Øø°±])/g, '% ')
    .replace(/[Øø]/g, '%%C')
    .replace(/°/g, '%%D')
    .replace(/±/g, '%%P')
    .replace(/²/g, '^2')
    .replace(/³/g, '^3')
    .replace(/[—–]/g, '-')
    .replace(/…/g, '...')
    .replace(/•/g, '*')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
  return encodeDxfUnicode(mapped).trim()
}

function normalizeDxfDeg(deg: number): number {
  const safe = safeFinite(deg, 0)
  const m = safe % 360
  return m < 0 ? m + 360 : m
}

export function exportSheetDxf(sheet: SheetDocument, options?: DxfExportOptions): string {
  const hidden = options?.hiddenLayers
  const isImperial = sheet?.unitSystem === 'imperial'
  const unitFactor = isImperial ? 1 / MM_PER_INCH : 1
  const fallbackPaper =
    sheet && Object.hasOwn(PAPER_SIZES, sheet.paperSize)
      ? PAPER_SIZES[sheet.paperSize]
      : PAPER_SIZES.ANSI_B
  const widthMm =
    typeof sheet?.widthMm === 'number' && Number.isFinite(sheet.widthMm) && sheet.widthMm > 0
      ? sheet.widthMm
      : fallbackPaper.widthMm
  const heightMm =
    typeof sheet?.heightMm === 'number' && Number.isFinite(sheet.heightMm) && sheet.heightMm > 0
      ? sheet.heightMm
      : fallbackPaper.heightMm
  const rawLayersUsed: readonly CadLayerId[] = Array.isArray(sheet?.layersUsed)
    ? sheet.layersUsed
    : []
  const rawPrimitives: readonly SheetPrimitive[] = Array.isArray(sheet?.primitives)
    ? sheet.primitives
    : []
  const outW = widthMm * unitFactor
  const outH = heightMm * unitFactor

  const cx = (mmX: number): number => safeFinite(mmX, 0) * unitFactor
  const cy = (mmY: number): number => (heightMm - safeFinite(mmY, 0)) * unitFactor
  const cl = (mmLen: number): number => safeFinite(mmLen, 0) * unitFactor

  const lines: string[] = []
  const pair = (code: number, value: string | number): void => {
    lines.push(String(code), String(value))
  }

  // 1. HEADER Section
  pair(0, 'SECTION')
  pair(2, 'HEADER')
  pair(9, '$ACADVER')
  pair(1, 'AC1009')
  pair(9, '$INSUNITS')
  pair(70, isImperial ? 1 : 4) // 1 = Inches, 4 = Millimeters
  pair(9, '$MEASUREMENT')
  pair(70, isImperial ? 0 : 1)
  pair(9, '$EXTMIN')
  pair(10, '0.0')
  pair(20, '0.0')
  pair(30, '0.0')
  pair(9, '$EXTMAX')
  pair(10, fmt(outW))
  pair(20, fmt(outH))
  pair(30, '0.0')
  pair(0, 'ENDSEC')

  // 2. TABLES Section (LTYPE + AIA LAYER)
  pair(0, 'SECTION')
  pair(2, 'TABLES')

  // LTYPE Table
  const ltypes: ReadonlyArray<{ name: string; desc: string; elems: readonly number[] }> = [
    { name: 'CONTINUOUS', desc: 'Solid line', elems: [] },
    { name: 'DASHED', desc: 'Dashed __ __ __', elems: [0.12, -0.06] },
    { name: 'CENTER', desc: 'Center ____ _ ____', elems: [0.25, -0.06, 0.05, -0.06] },
    { name: 'HIDDEN', desc: 'Hidden _ _ _ _', elems: [0.06, -0.04] },
    { name: 'DOTTED', desc: 'Dotted . . . .', elems: [0.01, -0.04] },
  ]
  pair(0, 'TABLE')
  pair(2, 'LTYPE')
  pair(70, ltypes.length)
  for (const lt of ltypes) {
    pair(0, 'LTYPE')
    pair(2, lt.name)
    pair(70, 0)
    pair(3, lt.desc)
    pair(72, 65)
    pair(73, lt.elems.length)
    const patLen = lt.elems.reduce((a, b) => a + Math.abs(b), 0)
    pair(40, fmt(patLen * (isImperial ? 1 : 25.4)))
    for (const el of lt.elems) {
      pair(49, fmt(el * (isImperial ? 1 : 25.4)))
    }
  }
  pair(0, 'ENDTAB')

  // LAYER Table (deduplicated AIA layers present in this sheet, `DOC-B7`)
  const seenLayerNames = new Set<string>(['0'])
  const usedLayers: Array<{ raw: CadLayerId; safeName: string }> = []
  for (const lyr of [...rawLayersUsed, ...rawPrimitives.map((p) => p?.layer)]) {
    if (!lyr || hidden?.has(lyr)) continue
    const safeName = sanitizeDxfLayerName(lyr)
    if (seenLayerNames.has(safeName)) continue
    seenLayerNames.add(safeName)
    usedLayers.push({ raw: lyr, safeName })
  }
  pair(0, 'TABLE')
  pair(2, 'LAYER')
  pair(70, usedLayers.length + 1)
  // Default layer 0
  pair(0, 'LAYER')
  pair(2, '0')
  pair(70, 0)
  pair(62, 7)
  pair(6, 'CONTINUOUS')

  for (const lyrEntry of usedLayers) {
    const spec = getCadLayerSpec(lyrEntry.raw)
    pair(0, 'LAYER')
    pair(2, lyrEntry.safeName)
    pair(70, 0)
    pair(62, spec.aciColor)
    pair(6, dxfLtype(spec.defaultStyle))
  }
  pair(0, 'ENDTAB')
  pair(0, 'ENDSEC')

  // 3. ENTITIES Section
  pair(0, 'SECTION')
  pair(2, 'ENTITIES')

  for (const prim of rawPrimitives) {
    if (!prim || typeof prim !== 'object' || hidden?.has(prim.layer)) continue
    const spec = getCadLayerSpec(prim.layer)
    const layerName = sanitizeDxfLayerName(prim.layer)

    switch (prim.kind) {
      case 'line': {
        if (
          prim.stroke === 'none' ||
          !Number.isFinite(prim.x1) ||
          !Number.isFinite(prim.y1) ||
          !Number.isFinite(prim.x2) ||
          !Number.isFinite(prim.y2) ||
          Math.hypot(prim.x2 - prim.x1, prim.y2 - prim.y1) < 1e-6
        ) {
          break
        }
        pair(0, 'LINE')
        pair(8, layerName)
        pair(6, dxfLtype(prim.lineStyle ?? spec.defaultStyle))
        pair(10, fmt(cx(prim.x1)))
        pair(20, fmt(cy(prim.y1)))
        pair(30, '0.0')
        pair(11, fmt(cx(prim.x2)))
        pair(21, fmt(cy(prim.y2)))
        pair(31, '0.0')
        break
      }
      case 'rect': {
        if (
          prim.stroke === 'none' ||
          !Number.isFinite(prim.x) ||
          !Number.isFinite(prim.y) ||
          !Number.isFinite(prim.width) ||
          !Number.isFinite(prim.height) ||
          prim.width <= 0 ||
          prim.height <= 0
        ) {
          break
        }
        const pts: ReadonlyArray<[number, number]> = [
          [prim.x, prim.y],
          [prim.x + prim.width, prim.y],
          [prim.x + prim.width, prim.y + prim.height],
          [prim.x, prim.y + prim.height],
        ]
        pair(0, 'POLYLINE')
        pair(8, layerName)
        pair(6, dxfLtype(prim.lineStyle ?? spec.defaultStyle))
        pair(66, 1)
        pair(10, '0.0')
        pair(20, '0.0')
        pair(30, '0.0')
        pair(70, 1) // closed
        for (const [px, py] of pts) {
          pair(0, 'VERTEX')
          pair(8, layerName)
          pair(10, fmt(cx(px)))
          pair(20, fmt(cy(py)))
          pair(30, '0.0')
        }
        pair(0, 'SEQEND')
        pair(8, layerName)
        break
      }
      case 'polyline': {
        if (!Array.isArray(prim.points) || prim.stroke === 'none') break
        const validPts = prim.points.filter(
          (p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]),
        )
        if (validPts.length < 2) break
        pair(0, 'POLYLINE')
        pair(8, layerName)
        pair(6, dxfLtype(prim.lineStyle ?? spec.defaultStyle))
        pair(66, 1)
        pair(10, '0.0')
        pair(20, '0.0')
        pair(30, '0.0')
        pair(70, prim.closed ? 1 : 0)
        for (const [px, py] of validPts) {
          pair(0, 'VERTEX')
          pair(8, layerName)
          pair(10, fmt(cx(px)))
          pair(20, fmt(cy(py)))
          pair(30, '0.0')
        }
        pair(0, 'SEQEND')
        pair(8, layerName)
        break
      }
      case 'circle': {
        if (
          prim.stroke === 'none' ||
          !Number.isFinite(prim.cx) ||
          !Number.isFinite(prim.cy) ||
          !Number.isFinite(prim.r) ||
          prim.r <= 0
        ) {
          break
        }
        const rOut = cl(prim.r)
        if (!Number.isFinite(rOut) || rOut < 1e-4) break
        pair(0, 'CIRCLE')
        pair(8, layerName)
        pair(6, dxfLtype(prim.lineStyle ?? spec.defaultStyle))
        pair(10, fmt(cx(prim.cx)))
        pair(20, fmt(cy(prim.cy)))
        pair(30, '0.0')
        pair(40, fmt(rOut))
        break
      }
      case 'arc': {
        if (
          prim.stroke === 'none' ||
          !Number.isFinite(prim.cx) ||
          !Number.isFinite(prim.cy) ||
          !Number.isFinite(prim.r) ||
          prim.r <= 0 ||
          !Number.isFinite(prim.startRad) ||
          !Number.isFinite(prim.endRad)
        ) {
          break
        }
        const rOut = cl(prim.r)
        if (!Number.isFinite(rOut) || rOut < 1e-4) break
        const delta = prim.endRad - prim.startRad
        if (!Number.isFinite(delta) || Math.abs(delta) < 1e-6) break
        // Emit full CIRCLE for >= 2*PI arcs so AutoCAD does not collapse identical start/end angles (`BUG-17`)
        if (Math.abs(delta) >= Math.PI * 2 - 1e-4) {
          pair(0, 'CIRCLE')
          pair(8, layerName)
          pair(6, dxfLtype(prim.lineStyle ?? spec.defaultStyle))
          pair(10, fmt(cx(prim.cx)))
          pair(20, fmt(cy(prim.cy)))
          pair(30, '0.0')
          pair(40, fmt(rOut))
          break
        }
        // Flip Y from sheet space (+Y down) into DXF CCW (+Y up) and normalize strictly to [0, 360) (`BUG-17`)
        const loRad = Math.min(prim.startRad, prim.endRad)
        const hiRad = Math.max(prim.startRad, prim.endRad)
        const degStart = normalizeDxfDeg((-hiRad * 180) / Math.PI)
        const degEnd = normalizeDxfDeg((-loRad * 180) / Math.PI)
        pair(0, 'ARC')
        pair(8, layerName)
        pair(6, dxfLtype(prim.lineStyle ?? spec.defaultStyle))
        pair(10, fmt(cx(prim.cx)))
        pair(20, fmt(cy(prim.cy)))
        pair(30, '0.0')
        pair(40, fmt(rOut))
        pair(50, fmt(degStart))
        pair(51, fmt(degEnd))
        break
      }
      case 'text': {
        if (
          typeof prim.text !== 'string' ||
          prim.color === 'none' ||
          !Number.isFinite(prim.x) ||
          !Number.isFinite(prim.y) ||
          !Number.isFinite(prim.fontSizeMm) ||
          prim.fontSizeMm <= 0
        ) {
          break
        }
        const clean = sanitizeDxfText(prim.text)
        if (!clean) break
        const tx = fmt(cx(prim.x))
        const ty = fmt(cy(prim.y))
        const hOut = cl(Math.max(0.5, prim.fontSizeMm * DXF_CAP_HEIGHT_RATIO))
        if (!Number.isFinite(hOut) || hOut < 1e-4) break
        const h = fmt(hOut)
        pair(0, 'TEXT')
        pair(8, layerName)
        pair(10, tx)
        pair(20, ty)
        pair(30, '0.0')
        pair(40, h)
        pair(1, clean)
        if (typeof prim.rotationDeg === 'number' && Number.isFinite(prim.rotationDeg)) {
          const normRot = normalizeDxfDeg(prim.rotationDeg)
          if (normRot > 0.01 && normRot < 359.99) {
            pair(50, fmt(normRot))
          }
        }
        const hJust = prim.align === 'center' ? 1 : prim.align === 'right' ? 2 : 0
        // Match SVG/PDF default baseline='middle' (2) when undefined (`CON-01`)
        const vJust = prim.baseline === 'top' ? 3 : prim.baseline === 'bottom' ? 0 : 2
        if (hJust !== 0 || vJust !== 0) {
          pair(72, hJust)
          pair(73, vJust)
          pair(11, tx)
          pair(21, ty)
          pair(31, '0.0')
        }
        break
      }
    }
  }

  pair(0, 'ENDSEC')
  pair(0, 'EOF')

  return `${lines.join('\n')}\n`
}
