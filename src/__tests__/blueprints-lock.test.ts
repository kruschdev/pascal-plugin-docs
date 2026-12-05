import { describe, expect, test } from 'bun:test'
import {
  checkBlueprintLocks,
  diffBlueprintSpecs,
  isAutoPositionalId,
  parseBlueprintLockList,
} from '../ingest/lock'
import type { BlueprintSpec } from '../ingest/types'

function buildMultiStoreyFixture(): BlueprintSpec {
  return {
    projectName: 'Oakview Multi-Storey Lock Fixture',
    sourceKind: 'manual',
    units: 'metric',
    buildings: [
      {
        name: 'Main House',
        levels: [
          {
            name: 'Ground Floor',
            levelIndex: 0,
            stackHeightM: 3.3,
            wallHeightM: 3.0,
            walls: [
              {
                id: 'w_ground_north',
                name: 'Ground North Exterior',
                start: [0, 0],
                end: [10, 0],
                heightM: 3.0,
                thicknessM: 0.2,
                isExterior: true,
                openings: [
                  {
                    id: 'd_front',
                    tag: 'D-101',
                    name: 'Front Entry Door',
                    kind: 'door',
                    offsetM: 2.0,
                    widthM: 0.9,
                    heightM: 2.1,
                    doorType: 'hinged',
                    leafCount: 1,
                  },
                  {
                    tag: 'W-UNNAMED',
                    name: 'Unnamed Front Window',
                    kind: 'window',
                    offsetM: 6.0,
                    widthM: 1.5,
                    heightM: 1.4,
                    sillHeightM: 0.9,
                    windowType: 'casement',
                  },
                ],
              },
              {
                id: 'w_ground_east',
                name: 'Ground East Exterior',
                start: [10, 0],
                end: [10, 8],
                heightM: 3.0,
                thicknessM: 0.2,
                isExterior: true,
              },
              {
                name: 'Unnamed Partition Wall',
                start: [5, 0],
                end: [5, 4],
                heightM: 3.0,
                thicknessM: 0.12,
                isExterior: false,
              },
            ],
            zones: [
              {
                id: 'z_living',
                name: 'Living Room',
                polygon: [
                  [0, 0],
                  [5, 0],
                  [5, 8],
                  [0, 8],
                ],
                ceilingHeightM: 3.0,
              },
              {
                name: 'Unauthored Pantry',
                polygon: [
                  [5, 0],
                  [7, 0],
                  [7, 2],
                  [5, 2],
                ],
              },
            ],
            slabs: [
              {
                id: 's_ground_main',
                name: 'Ground Main Slab',
                polygon: [
                  [0, 0],
                  [10, 0],
                  [10, 8],
                  [0, 8],
                ],
                holes: [
                  [
                    [4, 4],
                    [5, 4],
                    [5, 5],
                    [4, 5],
                  ],
                ],
                elevationM: 0,
                thicknessM: 0.2,
                isOutdoor: false,
              },
            ],
            stairs: [
              {
                id: 'st_main',
                name: 'Main Stair',
                position: [4.5, 0, 4.5],
                rotationRad: 0,
                widthM: 1.0,
                totalRiseM: 3.3,
                lengthM: 3.6,
                stepCount: 18,
              },
            ],
            fences: [
              {
                id: 'f_yard_north',
                name: 'North Yard Fence',
                start: [-2, -2],
                end: [12, -2],
                heightM: 1.8,
                color: '#654321',
              },
            ],
          },
          {
            name: 'Second Floor',
            levelIndex: 1,
            stackHeightM: 3.1,
            wallHeightM: 2.8,
            walls: [
              {
                id: 'w_upper_north',
                name: 'Upper North Exterior',
                start: [0, 0],
                end: [10, 0],
                heightM: 2.8,
                thicknessM: 0.2,
                isExterior: true,
                openings: [
                  {
                    id: 'win_primary_1',
                    tag: 'W-201',
                    name: 'Primary Bedroom Window',
                    kind: 'window',
                    offsetM: 3.0,
                    widthM: 1.8,
                    heightM: 1.5,
                    sillHeightM: 0.85,
                    windowType: 'double-hung',
                  },
                ],
              },
            ],
            zones: [
              {
                id: 'r_bath_upper',
                name: 'Primary Bath',
                polygon: [
                  [6, 0],
                  [10, 0],
                  [10, 4],
                  [6, 4],
                ],
                ceilingHeightM: 2.8,
              },
            ],
            roofs: [
              {
                id: 'rf_main_gable',
                name: 'Main Gable Roof',
                roofType: 'gable',
                position: [5, 6.1, 4],
                widthM: 10.6,
                depthM: 8.6,
                pitchDeg: 30,
                rotationRad: 0,
                overhangM: 0.3,
              },
            ],
          },
        ],
      },
      {
        name: 'Detached ADU',
        isAdu: true,
        levels: [
          {
            name: 'ADU Ground',
            levelIndex: 0,
            stackHeightM: 3.0,
            wallHeightM: 2.7,
            walls: [
              {
                id: 'w_ext_1',
                name: 'ADU North Wall',
                start: [16, 0],
                end: [22, 0],
                heightM: 2.7,
                thicknessM: 0.18,
                isExterior: true,
                openings: [
                  {
                    id: 'd_01',
                    tag: 'ADU-D1',
                    kind: 'door',
                    offsetM: 1.5,
                    widthM: 0.9,
                    heightM: 2.1,
                    doorType: 'hinged',
                  },
                ],
              },
            ],
            zones: [
              {
                id: 'z_adu_studio',
                name: 'ADU Studio',
                polygon: [
                  [16, 0],
                  [22, 0],
                  [22, 5],
                  [16, 5],
                ],
              },
            ],
          },
        ],
      },
    ],
    lightingPlan: [
      {
        id: 'lt_kitchen_pendant',
        room: 'Living Room',
        floor: 'Ground Floor',
        code: 'P',
        label: 'Island Pendant 1',
        position: [2.5, 2.8, 3.0],
        switchCircuit: 'SW-1',
      },
    ],
  }
}

function cloneSpec(spec: BlueprintSpec): BlueprintSpec {
  return JSON.parse(JSON.stringify(spec)) as BlueprintSpec
}

describe('parseBlueprintLockList & isAutoPositionalId', () => {
  test('parses comma-separated strings and arrays with trimming and stable deduplication', () => {
    expect(parseBlueprintLockList(' w_north, r_bath , d_front, w_north, , ')).toEqual([
      'w_north',
      'r_bath',
      'd_front',
    ])
    expect(parseBlueprintLockList(['z_living', ' w_upper_north, r_bath ', '', 'z_living'])).toEqual([
      'z_living',
      'w_upper_north',
      'r_bath',
    ])
    expect(parseBlueprintLockList('')).toEqual([])
    expect(parseBlueprintLockList([])).toEqual([])
  })

  test('distinguishes bare positional/auto placeholders from authored semantic IDs', () => {
    for (const bad of [
      'wall_0',
      'wall_12',
      'Wall 1',
      'wall-2',
      'wall0',
      'room_2',
      'zone_0',
      'door_1',
      'window_3',
      'opening_0',
      'slab_0',
      'roof_1',
      'stair_0',
      'fence_4',
      'light_2',
      'lighting_0',
      'auto:b0:l0:wall:0',
    ]) {
      expect(isAutoPositionalId(bad)).toBe(true)
    }

    for (const good of [
      'w_ext_1',
      'd_01',
      'w_north',
      'r_bath',
      'wall_north',
      'zone_bed_1',
      'win_primary_1',
      'lt_kitchen_pendant',
      '',
      '   ',
    ]) {
      expect(isAutoPositionalId(good)).toBe(false)
    }
  })
})

describe('diffBlueprintSpecs — multi-building & multi-storey geometric impact', () => {
  test('reports zero changes on identical multi-building, multi-storey specs and sub-mm rounding drift', () => {
    const before = buildMultiStoreyFixture()
    const after = cloneSpec(before)

    const exact = diffBlueprintSpecs(before, after)
    expect(exact.ok).toBe(true)
    expect(exact.changed).toEqual([])
    expect(exact.unchangedCount).toBe(18)
    expect(exact.lock).toBeUndefined()

    // Sub-millimeter (0.4 mm) and sub-0.05° jitter stays within default tolerance
    const jittered = cloneSpec(before) as any
    jittered.buildings[0].levels[1].walls[0].start = [0.0004, -0.0003]
    jittered.buildings[0].levels[1].walls[0].end = [10.0004, -0.0003]
    jittered.buildings[0].levels[1].roofs[0].pitchDeg = 30.03

    const jitterReport = diffBlueprintSpecs(before, jittered, {
      lock: ['w_upper_north', 'rf_main_gable', 'w_ext_1', 'd_01'],
    })
    expect(jitterReport.ok).toBe(true)
    expect(jitterReport.changed).toEqual([])
    expect(jitterReport.unchangedCount).toBe(18)
    expect(jitterReport.lock?.ok).toBe(true)
    expect(jitterReport.lock?.checked).toBe(true)
    expect(jitterReport.lock?.violations).toEqual([])
    expect(jitterReport.lock?.refused).toEqual([])
  })

  test('detects second-storey (levelIndex=1) and ADU wall moved, resized, rethickened, and changed', () => {
    const before = buildMultiStoreyFixture()
    const after = cloneSpec(before) as any

    // Level 1 wall pure translation -> moved
    after.buildings[0].levels[1].walls[0].start = [0, 0.25]
    after.buildings[0].levels[1].walls[0].end = [10, 0.25]

    // Ground east wall stretched -> resized
    after.buildings[0].levels[0].walls[1].end = [10, 9.5]

    // Ground north wall thickness -> rethickened
    after.buildings[0].levels[0].walls[0].thicknessM = 0.3

    // ADU wall height/isExterior -> changed
    after.buildings[1].levels[0].walls[0].heightM = 3.1

    const report = diffBlueprintSpecs(before, after)
    expect(report.ok).toBe(true)

    const byId = new Map(report.changed.map((c) => [c.id, c]))
    expect(byId.get('w_upper_north')?.change).toBe('moved')
    expect(byId.get('w_upper_north')?.after?.levelIndex).toBe(1)
    expect(byId.get('w_ground_east')?.change).toBe('resized')
    expect(byId.get('w_ground_north')?.change).toBe('rethickened')
    expect(byId.get('w_ext_1')?.change).toBe('changed')
    expect(byId.get('w_ext_1')?.after?.buildingName).toBe('Detached ADU')
  })

  test('detects opening rehosted across walls/storeys, moved along wall, resized, and attribute-changed', () => {
    const before = buildMultiStoreyFixture()

    // 1. Move d_front from w_ground_north to w_ground_east -> rehosted
    const rehostedSpec = cloneSpec(before) as any
    const [door] = rehostedSpec.buildings[0].levels[0].walls[0].openings.splice(0, 1)
    rehostedSpec.buildings[0].levels[0].walls[1].openings = [door]
    const r1 = diffBlueprintSpecs(before, rehostedSpec)
    const dRehost = r1.changed.find((c) => c.id === 'd_front')
    expect(dRehost?.change).toBe('rehosted')
    expect(dRehost?.before?.hostWallId).toBe('w_ground_north')
    expect(dRehost?.after?.hostWallId).toBe('w_ground_east')

    // 2. Shift win_primary_1 offsetM on second floor -> moved; resize d_01 -> resized; change d_front doorType -> changed
    const edited = cloneSpec(before) as any
    edited.buildings[0].levels[1].walls[0].openings[0].offsetM = 3.4
    edited.buildings[1].levels[0].walls[0].openings[0].widthM = 1.2
    edited.buildings[0].levels[0].walls[0].openings[0].doorType = 'double'

    const r2 = diffBlueprintSpecs(before, edited)
    const map2 = new Map(r2.changed.map((c) => [c.id, c]))
    expect(map2.get('win_primary_1')?.change).toBe('moved')
    expect(map2.get('win_primary_1')?.kind).toBe('window')
    expect(map2.get('d_01')?.change).toBe('resized')
    expect(map2.get('d_front')?.change).toBe('changed')

    // 3. Convert opening kind door -> window with same explicit id -> changed
    const kindChanged = cloneSpec(before) as any
    kindChanged.buildings[0].levels[0].walls[0].openings[0].kind = 'window'
    const r3 = diffBlueprintSpecs(before, kindChanged)
    expect(r3.changed.find((c) => c.id === 'd_front')?.change).toBe('changed')
    expect(r3.changed.find((c) => c.id === 'd_front')?.kind).toBe('window')
  })

  test('detects polygon translation vs resize/hole edits on zones & slabs, plus cross-storey rehosting', () => {
    const before = buildMultiStoreyFixture()
    const after = cloneSpec(before) as any

    // Pure translation of 2nd-floor r_bath_upper polygon (+1m X, +0.5m Z) -> moved
    after.buildings[0].levels[1].zones[0].polygon = [
      [7, 0.5],
      [11, 0.5],
      [11, 4.5],
      [7, 4.5],
    ]

    // Stretch z_living polygon -> resized
    after.buildings[0].levels[0].zones[0].polygon = [
      [0, 0],
      [6, 0],
      [6, 8],
      [0, 8],
    ]

    // Slab elevation change -> changed
    after.buildings[0].levels[0].slabs[0].elevationM = 0.15

    // Rehost z_adu_studio from Detached ADU (level 0) to Main House Second Floor (level 1) -> rehosted
    const [aduZone] = after.buildings[1].levels[0].zones.splice(0, 1)
    after.buildings[0].levels[1].zones.push(aduZone)

    const report = diffBlueprintSpecs(before, after)
    const byId = new Map(report.changed.map((c) => [c.id, c]))
    expect(byId.get('r_bath_upper')?.change).toBe('moved')
    expect(byId.get('z_living')?.change).toBe('resized')
    expect(byId.get('s_ground_main')?.change).toBe('changed')
    expect(byId.get('z_adu_studio')?.change).toBe('rehosted')
    expect(byId.get('z_adu_studio')?.before?.buildingName).toBe('Detached ADU')
    expect(byId.get('z_adu_studio')?.after?.buildingName).toBe('Main House')
    expect(byId.get('z_adu_studio')?.after?.levelIndex).toBe(1)

    // Slab hole resize -> resized
    const holeEdited = cloneSpec(before) as any
    holeEdited.buildings[0].levels[0].slabs[0].holes[0][2] = [5.5, 5.5]
    const holeReport = diffBlueprintSpecs(before, holeEdited)
    expect(holeReport.changed.find((c) => c.id === 's_ground_main')?.change).toBe('resized')
  })

  test('detects roof, stair, fence, and lighting moves, resizes, rehosts, and attribute changes', () => {
    const before = buildMultiStoreyFixture()
    const after = cloneSpec(before) as any

    // Roof pitch changed beyond 0.05° -> changed
    after.buildings[0].levels[1].roofs[0].pitchDeg = 35

    // Stair totalRiseM changed -> resized
    after.buildings[0].levels[0].stairs[0].totalRiseM = 3.5

    // Fence pure translation -> moved
    after.buildings[0].levels[0].fences[0].start = [-2, -3]
    after.buildings[0].levels[0].fences[0].end = [12, -3]

    // Lighting fixture moved to Second Floor -> rehosted
    after.lightingPlan[0].floor = 'Second Floor'

    const report = diffBlueprintSpecs(before, after)
    const byId = new Map(report.changed.map((c) => [c.id, c]))
    expect(byId.get('rf_main_gable')?.change).toBe('changed')
    expect(byId.get('st_main')?.change).toBe('resized')
    expect(byId.get('f_yard_north')?.change).toBe('moved')
    expect(byId.get('lt_kitchen_pendant')?.change).toBe('rehosted')

    // Fence heightM -> resized; Roof position -> moved; Lighting position -> moved; Lighting code -> changed
    const after2 = cloneSpec(before) as any
    after2.buildings[0].levels[0].fences[0].heightM = 2.1
    after2.buildings[0].levels[1].roofs[0].position = [5.5, 6.1, 4]
    after2.lightingPlan[0].position = [2.5, 2.8, 3.5]

    const report2 = diffBlueprintSpecs(before, after2)
    const byId2 = new Map(report2.changed.map((c) => [c.id, c]))
    expect(byId2.get('f_yard_north')?.change).toBe('resized')
    expect(byId2.get('rf_main_gable')?.change).toBe('moved')
    expect(byId2.get('lt_kitchen_pendant')?.change).toBe('moved')
  })
})

describe('checkBlueprintLocks — ArchLang lock laws, refusals, and violations', () => {
  test('pure relabel is recorded in diff changed[] yet passes checkBlueprintLocks ("a label is not geometry")', () => {
    const before = buildMultiStoreyFixture()
    const after = cloneSpec(before) as any

    after.buildings[0].levels[1].walls[0].name = 'Renamed Upper North Wall'
    after.buildings[0].levels[0].walls[0].openings[0].tag = 'D-ENTRY-NEW'
    after.buildings[0].levels[1].zones[0].name = 'Ensuite Bath'
    after.lightingPlan[0].label = 'Renamed Island Pendant'

    const impact = diffBlueprintSpecs(before, after, {
      lock: 'w_upper_north, d_front, r_bath_upper, lt_kitchen_pendant',
    })

    expect(impact.changed).toHaveLength(4)
    expect(impact.changed.every((c) => c.change === 'relabeled')).toBe(true)
    expect(impact.ok).toBe(true)
    expect(impact.lock?.ok).toBe(true)
    expect(impact.lock?.checked).toBe(true)
    expect(impact.lock?.violations).toEqual([])
    expect(impact.lock?.refused).toEqual([])
  })

  test('combined move + relabel on a locked element still triggers BP-LOCKED-ELEMENT-CHANGED', () => {
    const before = buildMultiStoreyFixture()
    const after = cloneSpec(before) as any

    after.buildings[0].levels[1].walls[0].name = 'Sneaky Renamed Wall'
    after.buildings[0].levels[1].walls[0].start = [0, 0.5]
    after.buildings[0].levels[1].walls[0].end = [10, 0.5]

    const lockReport = checkBlueprintLocks(before, after, ['w_upper_north'])
    expect(lockReport.ok).toBe(false)
    expect(lockReport.violations).toHaveLength(1)
    expect(lockReport.violations[0]?.code).toBe('BP-LOCKED-ELEMENT-CHANGED')
    expect(lockReport.violations[0]?.change).toBe('moved')
    expect(lockReport.violations[0]?.after?.levelIndex).toBe(1)
  })

  test('catches vanished and appeared locked elements as BP-LOCKED-ELEMENT-CHANGED', () => {
    const before = buildMultiStoreyFixture()
    const after = cloneSpec(before) as any

    // Delete locked 2nd-floor zone r_bath_upper
    after.buildings[0].levels[1].zones = []
    // Add new zone z_new_loft that was locked
    after.buildings[0].levels[1].zones.push({
      id: 'z_new_loft',
      name: 'New Loft',
      polygon: [
        [0, 0],
        [4, 0],
        [4, 4],
        [0, 4],
      ],
    })

    const lockReport = checkBlueprintLocks(before, after, ['r_bath_upper', 'z_new_loft'])
    expect(lockReport.ok).toBe(false)
    expect(lockReport.refused).toEqual([])
    expect(lockReport.violations).toHaveLength(2)
    expect(lockReport.violations.find((v) => v.id === 'r_bath_upper')?.change).toBe('vanished')
    expect(lockReport.violations.find((v) => v.id === 'z_new_loft')?.change).toBe('appeared')
  })

  test('refuses positional placeholders, unnamed name/tag locks, missing IDs, and duplicate explicit IDs with BP-LOCK-UNNAMED', () => {
    const before = buildMultiStoreyFixture()
    const after = cloneSpec(before) as any

    // Introduce duplicate explicit id="w_dup" across two walls
    ;(before.buildings[0]!.levels[0]!.walls[2] as any).id = 'w_dup'
    after.buildings[0].levels[0].walls[2].id = 'w_dup'
    after.buildings[0].levels[0].walls.push({
      id: 'w_dup',
      start: [2, 2],
      end: [4, 2],
      isExterior: false,
    })

    const report = checkBlueprintLocks(before, after, [
      'wall_0', // auto-positional pattern
      'Unauthored Pantry', // zone name without explicit id
      'W-UNNAMED', // opening schedule tag without explicit id
      'w_dup', // duplicate explicit id ambiguity
      'w_does_not_exist', // nonexistent id
    ])

    expect(report.ok).toBe(false)
    expect(report.checked).toBe(true)
    expect(report.violations).toEqual([])
    expect(report.refused).toHaveLength(5)
    for (const r of report.refused) {
      expect(r.code).toBe('BP-LOCK-UNNAMED')
      expect(r.hint.length).toBeGreaterThan(10)
    }

    const pantryRefusal = report.refused.find((r) => r.id === 'Unauthored Pantry')
    expect(pantryRefusal?.before?.path).toBe('buildings[0].levels[0].zones[1]')

    const dupRefusal = report.refused.find((r) => r.id === 'w_dup')
    expect(dupRefusal?.message).toContain('duplicate explicit id')
  })

  test('handles invalid/malformed inputs defensively without throwing', () => {
    const valid = buildMultiStoreyFixture()

    const badDiff = diffBlueprintSpecs(null as unknown as BlueprintSpec, valid)
    expect(badDiff).toEqual({
      ok: false,
      unchangedCount: 0,
      changed: [],
    })

    const badDiffWithLock = diffBlueprintSpecs(
      valid,
      { projectName: 'Broken' } as unknown as BlueprintSpec,
      { lock: 'w_ground_north, r_bath_upper' },
    )
    expect(badDiffWithLock).toEqual({
      ok: false,
      unchangedCount: 0,
      changed: [],
      lock: {
        ok: false,
        checked: false,
        locked: ['w_ground_north', 'r_bath_upper'],
        violations: [],
        refused: [],
      },
    })

    const emptyLocks = checkBlueprintLocks(valid, valid, [])
    expect(emptyLocks).toEqual({
      ok: true,
      checked: false,
      locked: [],
      violations: [],
      refused: [],
    })
  })
})

describe('WS4 Audit-Fix Regressions (WS4-B2..B5 & WS4-O1..O4)', () => {
  test('WS4-B2: IEEE-754 NaN coordinate/scalar poisoning always triggers geometric changes & lock violations, and malformed options sanitize cleanly', () => {
    const before = buildMultiStoreyFixture()

    const nanCases: Array<{ id: string; mutate: (s: any) => void }> = [
      { id: 'w_ground_north', mutate: (s) => (s.buildings[0].levels[0].walls[0].start = [Number.NaN, 0]) },
      { id: 'd_front', mutate: (s) => (s.buildings[0].levels[0].walls[0].openings[0].offsetM = Number.NaN) },
      { id: 'z_living', mutate: (s) => (s.buildings[0].levels[0].zones[0].polygon[1] = [Number.NaN, Number.NaN]) },
      { id: 's_ground_main', mutate: (s) => (s.buildings[0].levels[0].slabs[0].holes[0][0] = [Number.NaN, 4]) },
      { id: 'rf_main_gable', mutate: (s) => (s.buildings[0].levels[1].roofs[0].position = [Number.NaN, 6.1, 4]) },
      { id: 'st_main', mutate: (s) => (s.buildings[0].levels[0].stairs[0].position = [4.5, Number.NaN, 4.5]) },
      { id: 'f_yard_north', mutate: (s) => (s.buildings[0].levels[0].fences[0].end = [Number.NaN, -2]) },
      { id: 'lt_kitchen_pendant', mutate: (s) => (s.lightingPlan[0].position = [2.5, 2.8, Number.NaN]) },
    ]

    for (const tc of nanCases) {
      const after = cloneSpec(before) as any
      tc.mutate(after)
      const lockRes = checkBlueprintLocks(before, after, [tc.id])
      expect(lockRes.ok).toBe(false)
      expect(lockRes.violations.some((v) => v.id === tc.id && v.code === 'BP-LOCKED-ELEMENT-CHANGED')).toBe(true)
    }

    // Malformed tolerance options fall back safely to defaults rather than poisoning comparisons with NaN/negative/boolean
    const movedAfter = cloneSpec(before) as any
    movedAfter.buildings[0].levels[0].walls[0].start = [0, 0.05]
    movedAfter.buildings[0].levels[0].walls[0].end = [10, 0.05]

    for (const badOpts of [
      { toleranceM: Number.NaN, angleToleranceDeg: Number.NaN },
      { toleranceM: -1, angleToleranceDeg: -5 },
      { toleranceM: Number.POSITIVE_INFINITY, angleToleranceDeg: Number.POSITIVE_INFINITY },
      { toleranceM: true as unknown as number, angleToleranceDeg: false as unknown as number },
    ]) {
      const res = checkBlueprintLocks(before, movedAfter, ['w_ground_north'], badOpts)
      expect(res.ok).toBe(false)
      expect(res.violations[0]?.id).toBe('w_ground_north')
    }
  })

  test('WS4-B3: catches hosted opening world 2D shift, host-wall tangent reversal/rotation, and Pass-2 hostWallKey rehosting', () => {
    const before = buildMultiStoreyFixture()

    // 1. Host wall moves +0.5m in Z while d_front.offsetM stays 2.0 -> d_front moved in world plan!
    const wallMoved = cloneSpec(before) as any
    wallMoved.buildings[0].levels[0].walls[0].start = [0, 0.5]
    wallMoved.buildings[0].levels[0].walls[0].end = [10, 0.5]
    const rMoved = checkBlueprintLocks(before, wallMoved, ['d_front'])
    expect(rMoved.ok).toBe(false)
    expect(rMoved.violations[0]?.change).toBe('moved')
    expect(rMoved.violations[0]?.detail).toContain('shifted in world plan')

    // 2. Host wall reversed [0,0]->[10,0] to [10,0]->[0,0] AND offsetM adjusted 2.0 -> 8.0 so world center stays [2,0] -> changed (180deg)!
    const wallReversed = cloneSpec(before) as any
    wallReversed.buildings[0].levels[0].walls[0].start = [10, 0]
    wallReversed.buildings[0].levels[0].walls[0].end = [0, 0]
    wallReversed.buildings[0].levels[0].walls[0].openings[0].offsetM = 8.0
    const rRev = checkBlueprintLocks(before, wallReversed, ['d_front'])
    expect(rRev.ok).toBe(false)
    expect(rRev.violations[0]?.change).toBe('changed')
    expect(rRev.violations[0]?.detail).toContain('rotated/reversed by 180deg')

    // 3. Midpoint opening (offsetM = 5.0 on 10m wall) when wall reverses [0,0]->[10,0] to [10,0]->[0,0] -> changed (180deg)!
    const midBefore = cloneSpec(before) as any
    midBefore.buildings[0].levels[0].walls[0].openings[0].offsetM = 5.0
    const midAfter = cloneSpec(midBefore) as any
    midAfter.buildings[0].levels[0].walls[0].start = [10, 0]
    midAfter.buildings[0].levels[0].walls[0].end = [0, 0]
    const rMidRev = checkBlueprintLocks(midBefore, midAfter, ['d_front'])
    expect(rMidRev.ok).toBe(false)
    expect(rMidRev.violations[0]?.change).toBe('changed')

    // 4. Pass-2 hostWallKey: moving d_front from dup:w_north#0 to dup:w_north#1 or posid:wall_0 to auto wall -> rehosted!
    const dupWallBefore = cloneSpec(before) as any
    dupWallBefore.buildings[0].levels[0].walls[0].id = 'w_dup_host'
    dupWallBefore.buildings[0].levels[0].walls[1].id = 'w_dup_host'
    const dupWallAfter = cloneSpec(dupWallBefore) as any
    const [movedDoor] = dupWallAfter.buildings[0].levels[0].walls[0].openings.splice(0, 1)
    dupWallAfter.buildings[0].levels[0].walls[1].openings = [movedDoor]
    const rDupRehost = checkBlueprintLocks(dupWallBefore, dupWallAfter, ['d_front'])
    expect(rDupRehost.ok).toBe(false)
    expect(rDupRehost.violations[0]?.change).toBe('rehosted')

    const posWallBefore = cloneSpec(before) as any
    posWallBefore.buildings[0].levels[0].walls[0].id = 'wall_0'
    delete posWallBefore.buildings[0].levels[0].walls[2].id
    const posWallAfter = cloneSpec(posWallBefore) as any
    const [movedDoor2] = posWallAfter.buildings[0].levels[0].walls[0].openings.splice(0, 1)
    posWallAfter.buildings[0].levels[0].walls[2].openings = [movedDoor2]
    const rPosRehost = checkBlueprintLocks(posWallBefore, posWallAfter, ['d_front'])
    expect(rPosRehost.ok).toBe(false)
    expect(rPosRehost.violations[0]?.change).toBe('rehosted')
  })

  test('WS4-B4: compares effective inherited level.wallHeightM and cumulative lower-storey levelBaseElevationM', () => {
    const before = buildMultiStoreyFixture() as any
    // Make w_upper_north and z_adu_studio inherit level.wallHeightM
    delete before.buildings[0].levels[1].walls[0].heightM

    // Explicitly writing heightM: 2.8 when level.wallHeightM === 2.8 is NOT a change
    const explicitSame = cloneSpec(before) as any
    explicitSame.buildings[0].levels[1].walls[0].heightM = 2.8
    expect(diffBlueprintSpecs(before, explicitSame).changed).toEqual([])

    // Mutating level.wallHeightM (2.8 -> 3.2) flags inherited wall and zone (`z_adu_studio` on ADU 2.7 -> 3.0)
    const wallHeightChanged = cloneSpec(before) as any
    wallHeightChanged.buildings[0].levels[1].wallHeightM = 3.2
    wallHeightChanged.buildings[1].levels[0].wallHeightM = 3.0
    const rHeight = checkBlueprintLocks(before, wallHeightChanged, ['w_upper_north', 'z_adu_studio'])
    expect(rHeight.ok).toBe(false)
    expect(rHeight.violations.find((v) => v.id === 'w_upper_north')?.change).toBe('changed')
    expect(rHeight.violations.find((v) => v.id === 'z_adu_studio')?.change).toBe('changed')

    // Mutating Ground Floor stackHeightM (3.3 -> 3.7, even with unsorted levels[] in after!) shifts Level 1 base elevation
    const stackChanged = cloneSpec(before) as any
    stackChanged.buildings[0].levels[0].stackHeightM = 3.7
    stackChanged.buildings[0].levels.reverse()
    const rStack = checkBlueprintLocks(before, stackChanged, ['w_upper_north', 'win_primary_1', 'r_bath_upper', 'rf_main_gable'])
    expect(rStack.ok).toBe(false)
    expect(rStack.violations).toHaveLength(4)
    for (const v of rStack.violations) {
      expect(v.change).toBe('moved')
      expect(v.detail).toContain('storey base elevation shifted from 3.3m to 3.7m')
    }
  })

  test('WS4-B5: recognizes CW <-> CCW winding invariance, bijective holes reordering, and net slab area', () => {
    const before = buildMultiStoreyFixture() as any
    // Add a second triangular hole to s_ground_main (4-vertex hole + 3-vertex hole)
    before.buildings[0].levels[0].slabs[0].holes.push([
      [1, 1],
      [3, 1],
      [1, 3],
    ])

    const reorderedWinding = cloneSpec(before) as any
    // Reverse outer zone polygon winding + cyclic shift
    const zPoly = [...reorderedWinding.buildings[0].levels[0].zones[0].polygon].reverse()
    reorderedWinding.buildings[0].levels[0].zones[0].polygon = [zPoly[1], zPoly[2], zPoly[3], zPoly[0]]
    // Reverse outer slab polygon winding AND swap hole order ([triHole reversed, quadHole])
    reorderedWinding.buildings[0].levels[0].slabs[0].polygon.reverse()
    const [quadHole, triHole] = reorderedWinding.buildings[0].levels[0].slabs[0].holes
    reorderedWinding.buildings[0].levels[0].slabs[0].holes = [[...triHole].reverse(), quadHole]

    const sameRes = diffBlueprintSpecs(before, reorderedWinding, {
      lock: ['z_living', 's_ground_main'],
    })
    expect(sameRes.ok).toBe(true)
    expect(sameRes.changed).toEqual([])

    // Pure translation + reversed winding + swapped hole order -> classified as 'moved' (not 'resized')
    const translated = cloneSpec(reorderedWinding) as any
    translated.buildings[0].levels[0].slabs[0].polygon = translated.buildings[0].levels[0].slabs[0].polygon.map(
      ([x, z]: [number, number]) => [x + 2, z - 1],
    )
    translated.buildings[0].levels[0].slabs[0].holes = translated.buildings[0].levels[0].slabs[0].holes.map(
      (ring: Array<[number, number]>) => ring.map(([x, z]) => [x + 2, z - 1]),
    )
    const transDiff = diffBlueprintSpecs(before, translated)
    expect(transDiff.changed.find((c) => c.id === 's_ground_main')?.change).toBe('moved')

    // Removing a hole reports net slab area change (80 - 1 - 2 = 77m² -> 80 - 1 = 79m²)
    const holeRemoved = cloneSpec(before) as any
    holeRemoved.buildings[0].levels[0].slabs[0].holes.pop()
    const holeDiff = diffBlueprintSpecs(before, holeRemoved)
    const slabChange = holeDiff.changed.find((c) => c.id === 's_ground_main')
    expect(slabChange?.change).toBe('resized')
    expect(slabChange?.detail).toContain('77m² -> 79m²')
  })

  test('WS4-O1..O4: disambiguates duplicate levelIndex/openings, building renames/duplicates, asymmetric dup IDs, and fence rotation', () => {
    // WS4-O1: Duplicate levelIndex: 0 in same building + unnamed doors on duplicate-ID walls never collide in byPairKey
    const dupLevelSpec: BlueprintSpec = {
      projectName: 'Dup Level & Opening Keys',
      sourceKind: 'manual',
      buildings: [
        {
          name: 'Main',
          levels: [
            {
              name: 'Ground A',
              levelIndex: 0,
              stackHeightM: 3,
              wallHeightM: 2.8,
              walls: [
                {
                  id: 'w_same',
                  start: [0, 0],
                  end: [5, 0],
                  isExterior: true,
                  openings: [{ kind: 'door', offsetM: 2, widthM: 0.9, heightM: 2.1 }],
                },
                {
                  id: 'w_same',
                  start: [5, 0],
                  end: [10, 0],
                  isExterior: true,
                  openings: [{ kind: 'door', offsetM: 2, widthM: 0.9, heightM: 2.1 }],
                },
              ],
            },
            {
              name: 'Ground B',
              levelIndex: 0,
              stackHeightM: 3,
              wallHeightM: 2.8,
              walls: [{ id: 'w_unique_b', start: [0, 5], end: [5, 5], isExterior: true }],
            },
          ],
        },
      ],
    }
    const sameDup = diffBlueprintSpecs(dupLevelSpec, cloneSpec(dupLevelSpec))
    expect(sameDup.unchangedCount).toBe(5) // 2 walls + 2 unnamed doors on Ground A + 1 wall on Ground B

    // Moving w_unique_b from Ground B (l0#1) to Ground A (l0) is caught as rehosted
    const movedBetweenDupLevels = cloneSpec(dupLevelSpec) as any
    const [wMoved] = movedBetweenDupLevels.buildings[0].levels[1].walls.splice(0, 1)
    movedBetweenDupLevels.buildings[0].levels[0].walls.push(wMoved)
    expect(checkBlueprintLocks(dupLevelSpec, movedBetweenDupLevels, ['w_unique_b']).violations[0]?.change).toBe('rehosted')

    // WS4-O2a: Single-building rename ("Main House" -> "Villa Oakview") maps b0 <-> b0 without false-positive rehosted
    const singleBefore: BlueprintSpec = {
      projectName: 'Single',
      sourceKind: 'manual',
      buildings: [buildMultiStoreyFixture().buildings[0]!],
    }
    const singleAfter = cloneSpec(singleBefore) as any
    singleAfter.buildings[0].name = 'Villa Oakview'
    const singleRes = diffBlueprintSpecs(singleBefore, singleAfter, { lock: ['w_ground_north', 'd_front', 'z_living'] })
    expect(singleRes.ok).toBe(true)
    expect(singleRes.changed).toEqual([])

    // WS4-O2b: Multi-building array swap ([Main House, Detached ADU] -> [Detached ADU, Main House]) has 0 false rehosts
    const multiBefore = buildMultiStoreyFixture()
    const multiSwapped = cloneSpec(multiBefore) as any
    multiSwapped.buildings.reverse()
    expect(diffBlueprintSpecs(multiBefore, multiSwapped, { lock: ['w_ground_north', 'w_ext_1'] }).ok).toBe(true)

    // WS4-O2c: Duplicate building names ("Bungalow" #0 and "Bungalow" #1) catch cross-building move as rehosted
    const twinBldgsBefore: BlueprintSpec = {
      projectName: 'Twin Bungalows',
      sourceKind: 'manual',
      buildings: [
        {
          name: 'Bungalow',
          levels: [{ name: 'L0', levelIndex: 0, stackHeightM: 3, wallHeightM: 2.8, walls: [{ id: 'w_twin', start: [0, 0], end: [4, 0], isExterior: true }] }],
        },
        {
          name: 'Bungalow',
          levels: [{ name: 'L0', levelIndex: 0, stackHeightM: 3, wallHeightM: 2.8, walls: [] }],
        },
      ],
    }
    const twinBldgsAfter = cloneSpec(twinBldgsBefore) as any
    const [wTwin] = twinBldgsAfter.buildings[0].levels[0].walls.splice(0, 1)
    twinBldgsAfter.buildings[1].levels[0].walls.push(wTwin)
    expect(checkBlueprintLocks(twinBldgsBefore, twinBldgsAfter, ['w_twin']).violations[0]?.change).toBe('rehosted')

    // WS4-O3: Unique id="w_ground_east" in before paired with dup:w_ground_east#0 in after (writtenId: false) + 1 appeared #1, while lock refuses
    const asymAfter = cloneSpec(multiBefore) as any
    asymAfter.buildings[0].levels[0].walls[1].end = [10, 9] // resized #0
    asymAfter.buildings[0].levels[0].walls.push({
      id: 'w_ground_east',
      start: [2, 2],
      end: [6, 2],
      isExterior: false,
    })
    const asymDiff = diffBlueprintSpecs(multiBefore, asymAfter, { lock: ['w_ground_east'] })
    const eastChanges = asymDiff.changed.filter((c) => c.id === 'w_ground_east')
    expect(eastChanges).toHaveLength(2)
    expect(eastChanges.find((c) => c.change === 'resized')?.writtenId).toBe(false)
    expect(eastChanges.find((c) => c.change === 'appeared')?.writtenId).toBe(false)
    expect(asymDiff.lock?.ok).toBe(false)
    expect(asymDiff.lock?.refused[0]?.code).toBe('BP-LOCK-UNNAMED')

    // WS4-O4: Fence rotated around fixed start [-2,-2] reports endpoints rotated/moved instead of moved by (0m, 0m)
    const fenceRot = cloneSpec(multiBefore) as any
    fenceRot.buildings[0].levels[0].fences[0].end = [-2, 12] // length 14m unchanged, start [-2,-2] unchanged
    const fenceDiff = diffBlueprintSpecs(multiBefore, fenceRot)
    const fChange = fenceDiff.changed.find((c) => c.id === 'f_yard_north')
    expect(fChange?.change).toBe('moved')
    expect(fChange?.detail).toBe('Fence endpoints rotated/moved (length 14m unchanged)')
  })

  test('Phase 4 Delta Regressions: asymmetric dup wall hosted openings (fwd & rev), 0/neg/Inf level heights, and degenerated host wall at offsetM=0', () => {
    const baseSpec = buildMultiStoreyFixture()

    // 1. Forward (unique w_ground_north -> dup w_ground_north#0/#1): untouched d_front & unauthored W-UNNAMED on walls[0] stay unchanged!
    const dupNorthAfter = cloneSpec(baseSpec) as any
    dupNorthAfter.buildings[0].levels[0].walls.push({
      id: 'w_ground_north',
      start: [20, 20],
      end: [26, 20],
      isExterior: false,
    })
    const fwdLock = checkBlueprintLocks(baseSpec, dupNorthAfter, ['d_front'])
    expect(fwdLock.ok).toBe(true)
    expect(fwdLock.violations).toHaveLength(0)
    // Reverse (dup w_ground_north#0/#1 -> unique w_ground_north): untouched d_front on walls[0] also stays unchanged!
    const revDiff = diffBlueprintSpecs(dupNorthAfter, baseSpec, { lock: ['d_front'] })
    expect(revDiff.lock?.ok).toBe(true)
    expect(revDiff.changed.some((c) => c.kind === 'window')).toBe(false)

    // 2. Mutating Ground stackHeightM=3.0 (matching fallback) or Second wallHeightM=2.8 to 0 / -3 / Infinity fails closed
    for (const badVal of [0, -3.0, Number.POSITIVE_INFINITY]) {
      const badStack = cloneSpec(baseSpec) as any
      badStack.buildings[1].levels[0].stackHeightM = badVal // ADU Ground was 3.0m
      badStack.buildings[1].levels.push({
        name: 'ADU Loft',
        levelIndex: 1,
        stackHeightM: 2.6,
        wallHeightM: 2.4,
        walls: [{ id: 'w_adu_loft', start: [15, 0], end: [20, 0], isExterior: true }],
      })
      const baseWithLoft = cloneSpec(badStack) as any
      baseWithLoft.buildings[1].levels[0].stackHeightM = 3.0
      expect(checkBlueprintLocks(baseWithLoft, badStack, ['w_adu_loft']).ok).toBe(false)

      const baseInherited = cloneSpec(baseSpec) as any
      delete baseInherited.buildings[0].levels[1].walls[0].heightM // inherits Second Floor wallHeightM=2.8m
      const badWallH = cloneSpec(baseInherited) as any
      badWallH.buildings[0].levels[1].wallHeightM = badVal
      expect(checkBlueprintLocks(baseInherited, badWallH, ['w_upper_north']).ok).toBe(false)
    }

    // 3. Collapsing host wall to zero length at offsetM=0 flags locked opening as changed
    const zeroOffBase = cloneSpec(baseSpec) as any
    zeroOffBase.buildings[0].levels[0].walls[0].openings[0].offsetM = 0
    const zeroOffCollapsed = cloneSpec(zeroOffBase) as any
    zeroOffCollapsed.buildings[0].levels[0].walls[0].end = [0, 0] // degenerate 0m wall at [0,0]
    const collapsedLock = checkBlueprintLocks(zeroOffBase, zeroOffCollapsed, ['d_front'])
    expect(collapsedLock.ok).toBe(false)
    expect(collapsedLock.violations[0]?.change).toBe('changed')
  })
})
