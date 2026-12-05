import { describe, expect, test } from 'bun:test'
import { compileBuildingAnatomy } from '@kruschdev/pascal-mep-kernel/anatomy'
import { emitFloorplanDimensionChains } from '../docs/dimensions'
import { createPlanTransform } from '../docs/sheets/floorplan'
import type { SceneNodeLike, SheetPrimitive } from '../docs/types'
import {
  PAPER_SIZES,
  csvCell,
  formatArea,
  formatDimension,
  formatElevation,
  formatOpeningSize,
  formatRoofPitch,
  resolveViewportScale,
} from '../docs/units'

describe('Architectural Units & Scale Engine', () => {
  test('formats US architectural feet-and-inches fractions cleanly', () => {
    expect(formatDimension(3.048, 'imperial')).toBe(`10'-0"`)
    expect(formatDimension(4.4323, 'imperial', { precisionDenom: 4 })).toBe(`14'-6 1/2"`)
    expect(formatDimension(0.2032, 'imperial')).toBe(`0'-8"`)
    expect(formatDimension(-0.9144, 'imperial')).toBe(`-3'-0"`)
    expect(formatDimension(Number.NaN, 'imperial')).toBe(`0'-0"`)
  })

  test('formats Metric mm and m cleanly', () => {
    expect(formatDimension(3.81, 'metric')).toBe('3810')
    expect(formatDimension(3.81, 'metric', { metricMode: 'm' })).toBe('3.81 m')
    expect(formatElevation(0, 'metric')).toBe('0.00 m')
    expect(formatElevation(2.9, 'metric')).toBe('+2.90 m')
    expect(formatElevation(2.7432, 'imperial')).toBe(`+9'-0"`)
  })

  test('formats area, opening sizes, and roof pitch', () => {
    expect(formatArea(100, 'imperial')).toBe('1,076 SF')
    expect(formatArea(100, 'metric')).toBe('100.0 m2')
    expect(formatOpeningSize(0.9144, 2.032, 'imperial')).toBe(`3'-0" x 6'-8"`)
    expect(formatOpeningSize(0.9144, 2.032, 'metric')).toBe('914 x 2032 mm')
    expect(formatRoofPitch(0, 'imperial')).toBe('FLAT')
    expect(formatRoofPitch(26.565, 'imperial')).toBe('6:12')
    expect(formatRoofPitch(26.565, 'metric')).toBe('26.6 deg')
  })

  test('resolves exact physical drawing scale across ARCH D and ISO A1', () => {
    const archD = PAPER_SIZES.ARCH_D
    expect(archD.widthIn).toBe(36)
    expect(archD.heightIn).toBe(24)

    const fit = resolveViewportScale({
      worldWidthM: 18,
      worldHeightM: 12,
      viewportWidthMm: 720,
      viewportHeightMm: 460,
      unitSystem: 'imperial',
      preset: 'auto',
    })
    // 18000 / (720 * 0.86) = 29.07 -> snaps cleanly to 1/4" = 1'-0" (1:48)
    expect(fit.ratio).toBe(48)
    expect(fit.label).toBe(`1/4" = 1'-0"`)

    const metricFit = resolveViewportScale({
      worldWidthM: 18,
      worldHeightM: 12,
      viewportWidthMm: 650,
      viewportHeightMm: 440,
      unitSystem: 'metric',
      preset: 'auto',
    })
    expect(metricFit.ratio).toBe(50)
    expect(metricFit.label).toBe('1 : 50')
  })

  test('neutralizes spreadsheet formula injection in CSV cells', () => {
    expect(csvCell('=SUM(A1:A5)')).toBe(`'=SUM(A1:A5)`)
    expect(csvCell('+cmd|calc')).toBe(`'+cmd|calc`)
    expect(csvCell('-1+2')).toBe(`'-1+2`)
    expect(csvCell('@HYPERLINK("x")')).toBe(`"'@HYPERLINK(""x"")"`)
    expect(csvCell('Great Room, Main')).toBe('"Great Room, Main"')
  })
})

describe('Automated 3-Tier Exterior Dimension Chains', () => {
  test('emits overall, bay, and opening chains with ticks and zero NaN', () => {
    const nodes: Record<string, SceneNodeLike> = {
      lvl1: { id: 'lvl1', type: 'level', name: 'Main Floor', level: 0, baseElevation: 0, height: 2.8 },
      wN: { id: 'wN', type: 'wall', parentId: 'lvl1', start: [0, 0], end: [12, 0], thickness: 0.2, height: 2.8 },
      wS: { id: 'wS', type: 'wall', parentId: 'lvl1', start: [0, 8], end: [12, 8], thickness: 0.2, height: 2.8 },
      wW: { id: 'wW', type: 'wall', parentId: 'lvl1', start: [0, 0], end: [0, 8], thickness: 0.2, height: 2.8 },
      wE: { id: 'wE', type: 'wall', parentId: 'lvl1', start: [12, 0], end: [12, 8], thickness: 0.2, height: 2.8 },
      wMid: { id: 'wMid', type: 'wall', parentId: 'lvl1', start: [5, 0], end: [5, 8], thickness: 0.14, height: 2.8 },
      d1: { id: 'd1', type: 'door', parentId: 'wN', wallId: 'wN', position: [2.5, 1.05, 0], width: 0.9144, height: 2.1 },
      win1: { id: 'win1', type: 'window', parentId: 'wN', wallId: 'wN', position: [8.5, 1.4, 0], width: 1.5, height: 1.2 },
    }
    const anatomy = compileBuildingAnatomy(nodes)
    const walls = anatomy.getWalls('lvl1')
    const bounds = { minX: 0, maxX: 12, minZ: 0, maxZ: 8 }
    const tx = createPlanTransform(bounds, { x: 60, y: 60, width: 600, height: 400 }, 1000 / 48)
    const prims: SheetPrimitive[] = []

    emitFloorplanDimensionChains({
      primitives: prims,
      walls,
      bounds,
      tx,
      unitSystem: 'imperial',
    })

    const dimTexts = prims.filter((p) => p.kind === 'text').map((p) => p.text)
    expect(dimTexts.length).toBeGreaterThanOrEqual(8)
    // Overall width 12m = 39'-4 1/2", depth 8m = 26'-3"
    expect(dimTexts.some((t) => t.startsWith(`39'-4`))).toBe(true)
    expect(dimTexts.some((t) => t.startsWith(`26'-3`))).toBe(true)

    for (const pr of prims) {
      if (pr.kind === 'line') {
        expect(Number.isFinite(pr.x1) && Number.isFinite(pr.y1) && Number.isFinite(pr.x2) && Number.isFinite(pr.y2)).toBe(true)
      }
    }
  })
})
