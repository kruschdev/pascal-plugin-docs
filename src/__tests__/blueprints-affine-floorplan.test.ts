import { describe, expect, test } from 'bun:test'
import { blueprintsAgentOperations } from '../agent-operations'
import {
  calibrateFromAffineTransform,
  computeUnderlayWorldSize,
  invertAffine3x3,
  isSafeTextureUrl,
  pixelToWorldXZ,
  resolveGeometryUnderlayUrl,
  worldXZToPixel,
  type AffineMatrix3x3,
} from '../ingest/index'

describe('Homogeneous 3x3 Affine Floorplan Calibration & Raw/Display Split', () => {
  test('round-trips rotated anisotropic pixel<->world coordinates with pixel-center offset and anisotropic label', () => {
    const theta = Math.PI / 6 // 30 deg
    const mx = 0.012
    const mz = 0.015
    const c = Math.cos(theta)
    const s = Math.sin(theta)
    const forward: AffineMatrix3x3 = [
      [mx * c, -mz * s, -5.648],
      [mx * s, mz * c, -7.148],
      [0, 0, 1],
    ]

    const cal = calibrateFromAffineTransform({
      world_xz_from_pixel: forward,
      cut_height_y: 1.244,
      rawImageUrl: 'https://assets.example.com/floorplan.raw.png',
      displayImageUrl: 'https://assets.example.com/floorplan.png',
    })

    expect(cal.cutHeightY).toBe(1.244)
    expect(cal.pixelCenterOffset).toBe(0.5)
    expect(cal.scaleLabel).toBe('affine (1.20x1.50 cm/px)')
    expect(resolveGeometryUnderlayUrl(cal)).toBe('https://assets.example.com/floorplan.raw.png')

    const px: [number, number] = [478, 605]
    const world = pixelToWorldXZ(px, cal)
    const back = worldXZToPixel(world, cal)
    expect(Math.abs(back[0] - px[0])).toBeLessThan(0.1)
    expect(Math.abs(back[1] - px[1])).toBeLessThan(0.1)

    const size = computeUnderlayWorldSize(1024, 1024, cal)
    expect(size.widthM).toBeCloseTo(1024 * mx, 2)
    expect(size.depthM).toBeCloseTo(1024 * mz, 2)
  })

  test('supports negative-determinant axis handedness flips and large float32 UTM translation offsets', () => {
    const flipped: AffineMatrix3x3 = [
      [0.0118125, 0, -5.648],
      [0, -0.0118125, 7.148],
      [0, 0, 1],
    ]
    const inv = invertAffine3x3(flipped)
    const cal = calibrateFromAffineTransform({
      worldXZFromPixel: flipped,
      pixelFromWorldXZ: inv,
      pixelCenterOffset: 0,
    })

    const world = pixelToWorldXZ([500, 400], cal)
    expect(world[0]).toBeCloseTo(0.0118125 * 500 - 5.648, 3)
    expect(world[1]).toBeCloseTo(-0.0118125 * 400 + 7.148, 3)
    const px = worldXZToPixel(world, cal)
    expect(Math.abs(px[0] - 500)).toBeLessThan(0.15)
    expect(Math.abs(px[1] - 400)).toBeLessThan(0.15)

    // Large UTM coordinate float32 rounding residual passes proportional translation tolerance
    const utmFwd: AffineMatrix3x3 = [
      [0.01, 0, 500_000],
      [0, 0.01, 4_000_000],
      [0, 0, 1],
    ]
    const utmInvFloat32: AffineMatrix3x3 = [
      [100.0000076, 0, -50_000_000],
      [0, 100.0000076, -400_000_000],
      [0, 0, 1],
    ]
    const utmCal = calibrateFromAffineTransform({ worldXZFromPixel: utmFwd, pixelFromWorldXZ: utmInvFloat32 })
    expect(utmCal.originWorldXZ).toEqual([500_000, 4_000_000])
  })

  test('B4 Audit Regressions: guards deserialized NaN/corrupt calibration fields, strict option checks, and hardened isSafeTextureUrl', () => {
    const valid: AffineMatrix3x3 = [
      [0.01, 0, 0],
      [0, 0.01, 0],
      [0, 0, 1],
    ]
    const baseCal = calibrateFromAffineTransform({ worldXZFromPixel: valid, pixelCenterOffset: 0 })

    // Corrupted/singular deserialized pixelFromWorldXZ falls back to exact invertAffine3x3(worldXZFromPixel)
    const poisonedInvCal = {
      ...baseCal,
      pixelFromWorldXZ: [
        [0, 0, 0],
        [0, 0, 0],
        [0, 0, 1],
      ] as AffineMatrix3x3,
    }
    expect(worldXZToPixel([5, 5], poisonedInvCal)).toEqual([500, 500])

    // Deserialized NaN metersPerPixelXZ or invalid pixelCenterOffset throws
    expect(() =>
      computeUnderlayWorldSize(1000, 1000, { ...baseCal, metersPerPixelXZ: [Number.NaN, -5] }),
    ).toThrow(/Invalid ScaleCalibration/)
    expect(() =>
      pixelToWorldXZ([10, 10], { ...baseCal, pixelCenterOffset: Number.NaN as any }),
    ).toThrow(/Invalid ScaleCalibration/)

    // Invalid pixelCenterOffset or NaN cutHeightY explicitly throws
    expect(() =>
      calibrateFromAffineTransform({ worldXZFromPixel: valid, pixelCenterOffset: 1 as any }),
    ).toThrow(/pixelCenterOffset/)
    expect(() =>
      calibrateFromAffineTransform({ worldXZFromPixel: valid, cutHeightY: Number.NaN }),
    ).toThrow(/cutHeightY/)

    // Hardened isSafeTextureUrl rejects SSRF private/metadata IPs, double-encoded traversal, and non-canonical base64 padding
    expect(isSafeTextureUrl('https://169.254.169.254/latest/meta-data/')).toBe(false)
    expect(isSafeTextureUrl('https://172.16.1.50/secret.png')).toBe(false)
    expect(isSafeTextureUrl('https://127.0.0.1:8443/internal.png')).toBe(false)
    expect(isSafeTextureUrl('https://127.0.0.2/internal.png')).toBe(false)
    expect(isSafeTextureUrl('https://localhost./internal.png')).toBe(false)
    expect(isSafeTextureUrl('https://[::7f00:1]/internal.png')).toBe(false)
    expect(isSafeTextureUrl('https://100.100.100.200/latest/meta-data/')).toBe(false)
    expect(isSafeTextureUrl('https://metadata.google.internal./computeMetadata/v1/')).toBe(false)
    expect(isSafeTextureUrl('/assets/%252e%252e/secret.png')).toBe(false)
    expect(isSafeTextureUrl('data:image/png;base64,AAB=')).toBe(false)
    expect(isSafeTextureUrl('http://localhost:3000/floorplan.png')).toBe(true)
    expect(isSafeTextureUrl('https://assets.example.com/floorplan.raw.png')).toBe(true)

    // Phase 4 Delta: deserialized calibration with matching linear 2x2 but tampered pixelFromWorldXZ translation falls back cleanly
    const tamperedTransCal = {
      ...baseCal,
      pixelFromWorldXZ: [
        [100, 0, 999999],
        [0, 100, -999999],
        [0, 0, 1],
      ] as AffineMatrix3x3,
    }
    expect(worldXZToPixel([5, 5], tamperedTransCal)).toEqual([500, 500])

    // Phase 4 Delta: deserialized calibration with malformed/projective worldXZFromPixel (m[2][0] = 1e-6) throws
    const projectiveCal = {
      ...baseCal,
      worldXZFromPixel: [
        [0.01, 0, 0],
        [0, 0.01, 0],
        [1e-6, 0, 1],
      ] as AffineMatrix3x3,
    }
    expect(() => pixelToWorldXZ([10, 10], projectiveCal)).toThrow(/Invalid ScaleCalibration/)
    expect(() => worldXZToPixel([1, 1], projectiveCal)).toThrow(/Invalid ScaleCalibration/)

    // Phase 4 Delta: deserialized affine calibration omitting pixelCenterOffset defaults to 0.5 consistently
    const { pixelCenterOffset: _omitted, ...affineNoOffset } = calibrateFromAffineTransform({
      worldXZFromPixel: valid,
    })
    const wDefault = pixelToWorldXZ([100, 200], affineNoOffset)
    expect(wDefault[0]).toBeCloseTo(0.01 * 100.5, 4)
    expect(wDefault[1]).toBeCloseTo(0.01 * 200.5, 4)
    const pDefault = worldXZToPixel(wDefault, affineNoOffset)
    expect(pDefault[0]).toBeCloseTo(100, 2)
    expect(pDefault[1]).toBeCloseTo(200, 2)
  })

  test('rejects singular matrices, mismatched supplied inverses, and unsafe underlay URLs', () => {
    const singular: AffineMatrix3x3 = [
      [0.01, 0.02, 0],
      [0.02, 0.04, 0],
      [0, 0, 1],
    ]
    expect(() => calibrateFromAffineTransform({ worldXZFromPixel: singular })).toThrow(/singular/i)

    const valid: AffineMatrix3x3 = [
      [0.01, 0, 0],
      [0, 0.01, 0],
      [0, 0, 1],
    ]
    const wrongInv: AffineMatrix3x3 = [
      [50, 0, 0],
      [0, 50, 0],
      [0, 0, 1],
    ]
    expect(() =>
      calibrateFromAffineTransform({ worldXZFromPixel: valid, pixelFromWorldXZ: wrongInv }),
    ).toThrow(/disagrees/i)

    expect(() =>
      calibrateFromAffineTransform({
        worldXZFromPixel: valid,
        rawImageUrl: 'javascript:alert(1)',
      }),
    ).toThrow(/Unsafe rawImageUrl/i)
  })

  test('wires rawImageUrl/displayImageUrl and 3x3 affine calibration into blueprint_place_underlay & blueprint_calibrate_scale operations', () => {
    const mockNodes: any = {
      level_1: { id: 'level_1', type: 'level' },
    }
    const placed: any = blueprintsAgentOperations.blueprint_place_underlay(mockNodes, {
      levelId: 'level_1',
      rawImageUrl: 'https://assets.example.com/scan.raw.png',
      displayImageUrl: 'https://assets.example.com/scan.display.png',
      cutHeightY: 1.25,
    })
    expect(placed.result.imageUrl).toBe('https://assets.example.com/scan.raw.png')
    const createdNode = placed.changes.create[0].node
    expect(createdNode.imageUrl).toBe('https://assets.example.com/scan.raw.png')
    expect(createdNode.metadata.displayImageUrl).toBe('https://assets.example.com/scan.display.png')
    expect(createdNode.metadata.cutHeightY).toBe(1.25)

    // SSRF rawImageUrl rejected at operation boundary
    expect(() =>
      blueprintsAgentOperations.blueprint_place_underlay(mockNodes, {
        levelId: 'level_1',
        rawImageUrl: 'https://169.254.169.254/latest/meta-data/',
      }),
    ).toThrow(/Underlay rawImageUrl/)

    // Calibrate the placed underlay via 3x3 affine transform
    mockNodes[createdNode.id] = createdNode
    const calRes: any = blueprintsAgentOperations.blueprint_calibrate_scale(mockNodes, {
      underlayNodeId: createdNode.id,
      worldXZFromPixel: [
        [0.012, 0, -5],
        [0, 0.015, -7],
        [0, 0, 1],
      ],
      rawImageUrl: 'https://assets.example.com/updated.raw.png',
      displayImageUrl: 'https://assets.example.com/updated.display.png',
      imageWidthPx: 1000,
      imageHeightPx: 800,
    })
    expect(calRes.result.geometryUnderlayUrl).toBe('https://assets.example.com/updated.raw.png')
    expect(calRes.result.worldSize.widthM).toBeCloseTo(12.0, 2)
    expect(calRes.result.worldSize.depthM).toBeCloseTo(12.0, 2)
    expect(calRes.changes.update[0].data.imageUrl).toBe('https://assets.example.com/updated.raw.png')
    expect(calRes.changes.update[0].data.scaleLabel).toBe('affine (1.20x1.50 cm/px)')
  })
})
