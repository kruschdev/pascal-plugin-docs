/**
 * Standalone Vector SVG Renderer (`src/docs/export-svg.ts`).
 *
 * Renders any `SheetDocument` from the unified Vector Sheet IR into crisp, to-scale standalone SVG
 * with `<g data-layer="...">` AIA layer grouping, plot-white or classic blueprint theming, and
 * strict XML attribute/text escaping.
 *
 * Pure framework-free TypeScript (`./docs` purity gate).
 */

import type {
  CadLayerId,
  LineStyle,
  PlotTheme,
  SheetDocument,
  SheetPrimitive,
} from './types'
import { getCadLayerSpec, PAPER_SIZES, resolveThemeColor, safeFinite } from './units'

export type SvgRenderOptions = {
  readonly theme?: PlotTheme
  readonly hiddenLayers?: ReadonlySet<CadLayerId>
  /** When true, omits physical `mm` width/height so the SVG scales responsively inside a container. */
  readonly responsive?: boolean
}

export function escapeXml(raw: string): string {
  const str = String(raw ?? '')
  let clean = ''
  for (const ch of str) {
    const cp = ch.codePointAt(0)
    if (cp === undefined) continue
    if (
      (cp >= 0x00 && cp <= 0x08) ||
      cp === 0x0b ||
      cp === 0x0c ||
      (cp >= 0x0e && cp <= 0x1f) ||
      cp === 0x7f ||
      (cp >= 0xd800 && cp <= 0xdfff) ||
      cp === 0xfffe ||
      cp === 0xffff
    ) {
      continue
    }
    clean += ch
  }
  return clean
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function fmt(n: number): string {
  const s = safeFinite(n, 0)
  return Math.abs(s) < 1e-6 ? '0' : Number(s.toFixed(3)).toString()
}

function dashArrayFor(style: LineStyle | undefined): string | null {
  switch (style) {
    case 'dashed':
      return '2.4,1.4'
    case 'center':
      return '5.5,1.4,1.2,1.4'
    case 'hidden':
      return '1.4,1.0'
    case 'dotted':
      return '0.5,1.0'
    default:
      return null
  }
}

function resolveColor(
  explicit: string | 'none' | undefined,
  layer: CadLayerId,
  theme: PlotTheme,
): string {
  return resolveThemeColor(explicit, layer, theme) ?? 'none'
}

function renderPrimitiveSvg(prim: SheetPrimitive, theme: PlotTheme): string {
  const spec = getCadLayerSpec(prim.layer)

  if (prim.kind === 'text') {
    if (
      typeof prim.text !== 'string' ||
      !prim.text ||
      !Number.isFinite(prim.x) ||
      !Number.isFinite(prim.y) ||
      !Number.isFinite(prim.fontSizeMm) ||
      prim.fontSizeMm <= 0
    ) {
      return ''
    }
    const color = resolveColor(prim.color, prim.layer, theme)
    if (color === 'none') return ''
    const anchor =
      prim.align === 'center' ? 'middle' : prim.align === 'right' ? 'end' : 'start'
    const baseline =
      prim.baseline === 'top'
        ? 'hanging'
        : prim.baseline === 'bottom'
          ? 'alphabetic'
          : 'central'
    const family =
      prim.fontFamily === 'mono'
        ? 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace'
        : 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif'
    const weight = prim.fontWeight === 'bold' ? '700' : '400'
    const opacityAttr =
      typeof prim.opacity === 'number' && Number.isFinite(prim.opacity) && prim.opacity < 0.999
        ? ` opacity="${fmt(Math.max(0, prim.opacity))}"`
        : ''
    // Visual counter-clockwise rotation in SVG's Y-down system is negative angle
    const transformAttr =
      typeof prim.rotationDeg === 'number' && Number.isFinite(prim.rotationDeg) && Math.abs(prim.rotationDeg) > 0.01
        ? ` transform="rotate(${fmt(-prim.rotationDeg)} ${fmt(prim.x)} ${fmt(prim.y)})"`
        : ''
    return `<text x="${fmt(prim.x)}" y="${fmt(prim.y)}" fill="${escapeXml(color)}" font-size="${fmt(prim.fontSizeMm)}" font-family="${escapeXml(family)}" font-weight="${weight}" text-anchor="${anchor}" dominant-baseline="${baseline}"${opacityAttr}${transformAttr}>${escapeXml(prim.text)}</text>`
  }

  const stroke = resolveColor(prim.stroke, prim.layer, theme)
  const fill = prim.fill ? resolveColor(prim.fill, prim.layer, theme) : 'none'
  const rawSw = prim.strokeWidthMm ?? spec.lineweightMm
  const sw = Number.isFinite(rawSw) && rawSw > 0 ? rawSw : spec.lineweightMm
  const dash = dashArrayFor(prim.lineStyle ?? spec.defaultStyle)
  const dashAttr = dash ? ` stroke-dasharray="${dash}"` : ''
  const fillOpAttr =
    fill !== 'none' && typeof prim.fillOpacity === 'number' && Number.isFinite(prim.fillOpacity)
      ? ` fill-opacity="${fmt(Math.max(0, Math.min(1, prim.fillOpacity)))}"`
      : ''
  const opAttr =
    typeof prim.opacity === 'number' && Number.isFinite(prim.opacity) && prim.opacity < 0.999
      ? ` opacity="${fmt(Math.max(0, prim.opacity))}"`
      : ''
  const common = `stroke="${escapeXml(stroke)}" stroke-width="${fmt(sw)}" stroke-linecap="round" stroke-linejoin="round" fill="${escapeXml(fill)}"${fillOpAttr}${dashAttr}${opAttr}`

  switch (prim.kind) {
    case 'line':
      if (
        stroke === 'none' ||
        !Number.isFinite(prim.x1) ||
        !Number.isFinite(prim.y1) ||
        !Number.isFinite(prim.x2) ||
        !Number.isFinite(prim.y2) ||
        Math.hypot(prim.x2 - prim.x1, prim.y2 - prim.y1) < 1e-6
      ) {
        return ''
      }
      return `<line x1="${fmt(prim.x1)}" y1="${fmt(prim.y1)}" x2="${fmt(prim.x2)}" y2="${fmt(prim.y2)}" ${common}/>`
    case 'rect':
      if (
        (stroke === 'none' && fill === 'none') ||
        !Number.isFinite(prim.x) ||
        !Number.isFinite(prim.y) ||
        !Number.isFinite(prim.width) ||
        !Number.isFinite(prim.height) ||
        prim.width <= 0 ||
        prim.height <= 0
      ) {
        return ''
      }
      return `<rect x="${fmt(prim.x)}" y="${fmt(prim.y)}" width="${fmt(prim.width)}" height="${fmt(prim.height)}" ${common}/>`
    case 'circle':
      if (
        (stroke === 'none' && fill === 'none') ||
        !Number.isFinite(prim.cx) ||
        !Number.isFinite(prim.cy) ||
        !Number.isFinite(prim.r) ||
        prim.r <= 0
      ) {
        return ''
      }
      return `<circle cx="${fmt(prim.cx)}" cy="${fmt(prim.cy)}" r="${fmt(prim.r)}" ${common}/>`
    case 'polyline': {
      if (!Array.isArray(prim.points)) return ''
      const validPts = prim.points.filter(
        (p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]),
      )
      if (validPts.length < 2) return ''
      if (stroke === 'none' && (!prim.closed || fill === 'none')) return ''
      const pts = validPts.map(([x, y]) => `${fmt(x)},${fmt(y)}`).join(' ')
      const tag = prim.closed ? 'polygon' : 'polyline'
      return `<${tag} points="${pts}" ${common}/>`
    }
    case 'arc': {
      if (
        stroke === 'none' ||
        !Number.isFinite(prim.cx) ||
        !Number.isFinite(prim.cy) ||
        !Number.isFinite(prim.r) ||
        prim.r <= 1e-4 ||
        !Number.isFinite(prim.startRad) ||
        !Number.isFinite(prim.endRad)
      ) {
        return ''
      }
      const r = prim.r
      const delta = prim.endRad - prim.startRad
      if (!Number.isFinite(delta) || Math.abs(delta) < 1e-6) return ''
      // Full-circle (>= 2*PI) SVG path arcs have identical start/end and draw 0 pixels; emit `<circle>` (`BUG-17`)
      if (Math.abs(delta) >= Math.PI * 2 - 1e-4) {
        return `<circle cx="${fmt(prim.cx)}" cy="${fmt(prim.cy)}" r="${fmt(r)}" ${common}/>`
      }
      const sx = prim.cx + Math.cos(prim.startRad) * r
      const sy = prim.cy + Math.sin(prim.startRad) * r
      const ex = prim.cx + Math.cos(prim.endRad) * r
      const ey = prim.cy + Math.sin(prim.endRad) * r
      const largeArc = Math.abs(delta) > Math.PI ? 1 : 0
      const sweep = delta >= 0 ? 1 : 0
      return `<path d="M ${fmt(sx)} ${fmt(sy)} A ${fmt(r)} ${fmt(r)} 0 ${largeArc} ${sweep} ${fmt(ex)} ${fmt(ey)}" ${common}/>`
    }
  }
}

/**
 * Render a `SheetDocument` to standalone, print-to-scale SVG markup.
 */
export function renderSheetSvg(sheet: SheetDocument, options?: SvgRenderOptions): string {
  const theme: PlotTheme = options?.theme ?? 'plot-white'
  const hidden = options?.hiddenLayers
  const bg = theme === 'blueprint' ? '#0b2140' : '#ffffff'
  const rawPaperSize = String(sheet?.paperSize ?? 'ANSI_B')
  const fallbackPaper = Object.hasOwn(PAPER_SIZES, rawPaperSize)
    ? PAPER_SIZES[rawPaperSize as keyof typeof PAPER_SIZES]
    : PAPER_SIZES.ANSI_B
  const widthMm =
    typeof sheet?.widthMm === 'number' && Number.isFinite(sheet.widthMm) && sheet.widthMm > 0
      ? sheet.widthMm
      : fallbackPaper.widthMm
  const heightMm =
    typeof sheet?.heightMm === 'number' && Number.isFinite(sheet.heightMm) && sheet.heightMm > 0
      ? sheet.heightMm
      : fallbackPaper.heightMm

  // Group primitives by layer while preserving paint order via contiguous layer runs
  const chunks: string[] = []
  let activeLayer: CadLayerId | null = null
  let buf: string[] = []

  const flush = (): void => {
    if (activeLayer && buf.length > 0) {
      chunks.push(`<g data-layer="${escapeXml(String(activeLayer))}">\n${buf.join('\n')}\n</g>`)
    }
    buf = []
  }

  const primitives: readonly SheetPrimitive[] = Array.isArray(sheet?.primitives)
    ? sheet.primitives
    : []
  for (const prim of primitives) {
    if (!prim || typeof prim !== 'object' || hidden?.has(prim.layer)) continue
    if (prim.layer !== activeLayer) {
      flush()
      activeLayer = prim.layer
    }
    const el = renderPrimitiveSvg(prim, theme)
    if (el) buf.push(el)
  }
  flush()

  const sizeAttrs = options?.responsive
    ? `width="100%" height="100%"`
    : `width="${fmt(widthMm)}mm" height="${fmt(heightMm)}mm"`

  const sheetId = String(sheet?.sheetId ?? '')
  const sheetTitle = String(sheet?.title ?? '')
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" ${sizeAttrs} viewBox="0 0 ${fmt(widthMm)} ${fmt(heightMm)}" data-sheet-id="${escapeXml(sheetId)}" data-paper="${escapeXml(rawPaperSize)}">`,
    `<title>${escapeXml(`${sheetId} - ${sheetTitle}`)}</title>`,
    `<rect x="0" y="0" width="${fmt(widthMm)}" height="${fmt(heightMm)}" fill="${bg}"/>`,
    ...chunks,
    `</svg>`,
  ].join('\n')
}
