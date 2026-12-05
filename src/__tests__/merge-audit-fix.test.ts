import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { docsAgentOperations } from '../agent-operations'
import type { BlueprintSpec } from '../ingest'
import {
  DocsBlueprintUnderlayNode,
  buildBlueprintUnderlayGeometry,
  docsBlueprintUnderlayRenderDefinition,
} from '../render'

function makeBoxSpec(projectName = 'Additive ADU'): BlueprintSpec {
  return {
    projectName,
    sourceKind: 'manual',
    units: 'imperial',
    buildings: [
      {
        name: 'ADU',
        levels: [
          {
            name: 'Level 1',
            levelIndex: 0,
            stackHeightM: 3.0,
            wallHeightM: 2.8,
            walls: [
              { name: 'S', start: [0, 0], end: [6, 0], isExterior: true },
              { name: 'E', start: [6, 0], end: [6, 5], isExterior: true },
              { name: 'N', start: [6, 5], end: [0, 5], isExterior: true },
              { name: 'W', start: [0, 5], end: [0, 0], isExterior: true },
            ],
          },
        ],
      },
    ],
  }
}

describe('Unified Docs + Blueprints /audit-fix Regressions', () => {
  test('DocsBlueprintUnderlayNode rejects Infinity / >2000m and buildBlueprintUnderlayGeometry bounds huge depthM without OOM', () => {
    expect(() =>
      DocsBlueprintUnderlayNode.parse({ id: 'bpul_inf', type: 'docs:blueprint-underlay', widthM: Number.POSITIVE_INFINITY }),
    ).toThrow()
    expect(() =>
      DocsBlueprintUnderlayNode.parse({ id: 'bpul_huge', type: 'docs:blueprint-underlay', depthM: 1e8 }),
    ).toThrow()

    const grp = buildBlueprintUnderlayGeometry(
      {
        ...(docsBlueprintUnderlayRenderDefinition.defaults() as any),
        id: 'bpul_oom',
        type: 'docs:blueprint-underlay',
        widthM: 18,
        depthM: 1e8,
      },
      {} as never,
    )
    expect(grp.children.length).toBeGreaterThanOrEqual(4)
  })

  test('underlay geometryKey ignores position and rotation so dragging/rotating never reloads textures', () => {
    const base = {
      ...(docsBlueprintUnderlayRenderDefinition.defaults() as any),
      id: 'bpul_drag',
      type: 'docs:blueprint-underlay',
      imageUrl: 'https://assets.example.com/plan.png',
    }
    const key1 = docsBlueprintUnderlayRenderDefinition.geometryKey!(base)
    const key2 = docsBlueprintUnderlayRenderDefinition.geometryKey!({
      ...base,
      position: [12.5, 0.015, -4.2],
      rotation: Math.PI / 2,
    })
    expect(key2).toBe(key1)
    const key3 = docsBlueprintUnderlayRenderDefinition.geometryKey!({ ...base, opacity: 0.4 })
    expect(key3).not.toBe(key1)
  })

  test('blueprint_calibrate_scale enforces isSafeTextureUrl and syncs underlay metadata across all calibration branches', () => {
    const nodes: Record<string, any> = {
      bpul_1: {
        id: 'bpul_1',
        type: 'docs:blueprint-underlay',
        parentId: 'lvl_1',
        metadata: { existing: true },
        imageUrl: '',
      },
    }

    expect(() =>
      docsAgentOperations.blueprint_calibrate_scale(
        nodes as never,
        {
          underlayNodeId: 'bpul_1',
          scaleKey: '1/4"=1\'-0"',
          renderDpi: 150,
          rawImageUrl: 'javascript:alert(1)',
        },
        {} as never,
      ),
    ).toThrow(/rawImageUrl/)

    expect(() =>
      docsAgentOperations.blueprint_calibrate_scale(
        nodes as never,
        {
          underlayNodeId: 'bpul_1',
          scaleKey: '1/4"=1\'-0"',
          renderDpi: 150,
          displayImageUrl: 'https://169.254.169.254/latest/meta-data/',
        },
        {} as never,
      ),
    ).toThrow(/displayImageUrl/)

    const ok = docsAgentOperations.blueprint_calibrate_scale(
      nodes as never,
      {
        underlayNodeId: 'bpul_1',
        scaleKey: '1/4"=1\'-0"',
        renderDpi: 150,
        cutHeightY: 1.2,
        rawImageUrl: 'https://assets.example.com/raw.png',
        displayImageUrl: 'https://assets.example.com/display.png',
      },
      {} as never,
    ) as any
    expect(ok.refused).toBeUndefined()
    expect(ok.result.calibration.cutHeightY).toBe(1.2)
    expect(ok.changes.update[0].data.imageUrl).toBe('https://assets.example.com/raw.png')
    expect(ok.changes.update[0].data.metadata).toEqual({
      existing: true,
      rawImageUrl: 'https://assets.example.com/raw.png',
      displayImageUrl: 'https://assets.example.com/display.png',
      cutHeightY: 1.2,
    })

    // Also verify 2-point and affine branches sync metadata and enforce finite cutHeightY / <=2000m bounds
    const twoPt = docsAgentOperations.blueprint_calibrate_scale(
      nodes as never,
      {
        underlayNodeId: 'bpul_1',
        pointAPx: [0, 0],
        pointBPx: [100, 0],
        realDistance: 5,
        cutHeightY: 1.5,
        rawImageUrl: 'https://assets.example.com/2pt.png',
      },
      {} as never,
    ) as any
    expect(twoPt.changes.update[0].data.metadata.cutHeightY).toBe(1.5)
    expect(twoPt.changes.update[0].data.imageUrl).toBe('https://assets.example.com/2pt.png')

    const affine = docsAgentOperations.blueprint_calibrate_scale(
      nodes as never,
      {
        underlayNodeId: 'bpul_1',
        worldXZFromPixel: [
          [0.01, 0, 0],
          [0, 0.01, 0],
          [0, 0, 1],
        ],
        cutHeightY: 1.1,
        rawImageUrl: 'https://assets.example.com/affine.png',
      },
      {} as never,
    ) as any
    expect(affine.changes.update[0].data.metadata.cutHeightY).toBe(1.1)
    expect(affine.changes.update[0].data.imageUrl).toBe('https://assets.example.com/affine.png')

    expect(() =>
      docsAgentOperations.blueprint_calibrate_scale(
        nodes as never,
        { underlayNodeId: 'bpul_1', scaleKey: '1/4"=1\'-0"', renderDpi: 150, cutHeightY: Number.NaN },
        {} as never,
      ),
    ).toThrow(/cutHeightY/)

    expect(() =>
      docsAgentOperations.blueprint_calibrate_scale(
        nodes as never,
        {
          underlayNodeId: 'bpul_1',
          scaleKey: '1"=10\'-0"',
          renderDpi: 72,
          imageWidthPx: 50000,
          imageHeightPx: 40000,
        },
        {} as never,
      ),
    ).toThrow(/2000m/)

    expect(() =>
      docsAgentOperations.blueprint_place_underlay(
        { lvl_1: { id: 'lvl_1', type: 'level', name: 'L1', parentId: null, children: [] } } as never,
        { widthM: 5000 },
        {} as never,
      ),
    ).toThrow(/widthM/)
  })

  test('blueprint_compile_scene retries past 10-char slug ending in "2" without false id_collision', () => {
    const baseSpec = makeBoxSpec('Building 02')
    const first = docsAgentOperations.blueprint_compile_scene(
      { site_root: { id: 'site_root', type: 'site', name: 'Site', parentId: null, children: [] } } as never,
      { spec: baseSpec, slugPrefix: 'building02', replaceExistingGeometry: false },
      {} as never,
    ) as any
    const populated: Record<string, any> = {
      site_root: { id: 'site_root', type: 'site', name: 'Site', parentId: null, children: [] },
    }
    for (const c of first.changes.create) populated[c.node.id] = c.node

    const second = docsAgentOperations.blueprint_compile_scene(
      populated as never,
      { spec: baseSpec, slugPrefix: 'building02', replaceExistingGeometry: false },
      {} as never,
    ) as any
    expect(second.changes.create.length).toBeGreaterThan(0)
  })

  test('blueprint_compile_scene preserves existing site metadata/polygon on additive compiles', () => {
    const existingSite = {
      site_root: {
        id: 'site_root',
        type: 'site',
        name: 'Primary Residence Parcel',
        parentId: null,
        children: [],
        polygon: { type: 'polygon', points: [[0, 0], [20, 0], [20, 20], [0, 20]] },
      },
    }
    const additive = docsAgentOperations.blueprint_compile_scene(
      existingSite as never,
      { spec: makeBoxSpec('Detached Studio'), replaceExistingGeometry: false },
      {} as never,
    ) as any
    const siteUpdate = (additive.changes?.update ?? []).find((u: { id: string }) => u.id === 'site_root')
    expect(siteUpdate).toBeUndefined()

    const replacing = docsAgentOperations.blueprint_compile_scene(
      existingSite as never,
      { spec: makeBoxSpec('Replaced Residence'), replaceExistingGeometry: true },
      {} as never,
    ) as any
    const replacedSiteUpdate = (replacing.changes?.update ?? []).find((u: { id: string }) => u.id === 'site_root')
    expect(replacedSiteUpdate?.data?.name).toBe('Replaced Residence')
  })

  test('pascal-docs CLI handles --name with slashes/dots without corrupting output path and honors compile --allow-errors', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pascal-docs-audit-'))
    try {
      const binTs = path.resolve(import.meta.dirname, '../../bin/pascal-docs.ts')
      const dxfPath = path.join(tmpDir, 'studio.dxf')
      fs.writeFileSync(
        dxfPath,
        [
          '0', 'SECTION', '2', 'ENTITIES',
          '0', 'LWPOLYLINE', '8', 'A-WALL', '70', '1',
          '10', '0', '20', '0',
          '10', '6', '20', '0',
          '10', '6', '20', '5',
          '10', '0', '20', '5',
          '0', 'ENDSEC', '0', 'EOF', '',
        ].join('\n'),
      )
      const dxfRun = spawnSync('bun', [binTs, 'dxf', dxfPath, '--units', 'meters', '--name', 'Main House / ADU v1.2'], {
        cwd: tmpDir,
        encoding: 'utf8',
      })
      expect(dxfRun.status).toBe(0)
      expect(fs.existsSync(path.join(tmpDir, 'studio.pascal.json'))).toBe(true)

      const errSpecPath = path.join(tmpDir, 'open-wall.spec.json')
      const errSpec: BlueprintSpec = {
        projectName: 'Open Wall Test',
        sourceKind: 'manual',
        buildings: [
          {
            name: 'Main',
            levels: [
              {
                name: 'L1',
                levelIndex: 0,
                stackHeightM: 3.0,
                wallHeightM: 2.8,
                walls: [{ name: 'Lone Wall', start: [0, 0], end: [5, 0], isExterior: true }],
              },
            ],
          },
        ],
      }
      fs.writeFileSync(errSpecPath, JSON.stringify(errSpec))
      const outAllow = path.join(tmpDir, 'open-wall.pascal.json')
      const compileAllow = spawnSync('bun', [binTs, 'compile', errSpecPath, '--allow-errors', '--out', outAllow], {
        encoding: 'utf8',
      })
      expect(compileAllow.status).toBe(0)
      expect(fs.existsSync(outAllow)).toBe(true)
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})
