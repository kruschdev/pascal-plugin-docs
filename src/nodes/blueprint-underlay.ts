/**
 * `docs:blueprint-underlay` — Calibrated 2D Architectural Blueprint Tracing Plane Node.
 *
 * Strictly render-safe: zero `@pascal-app/editor`, `react`, or `next` imports.
 * Renders a calibrated floorplan/site-plan underlay directly on any Pascal level with
 * architectural registration ticks, scale bar, opacity control, and optional
 * raster image texture (data URI or safe HTTPS/relative URL) with deterministic blueprint-grid fallback.
 */

import {
  BaseNode,
  type FloorplanGeometry,
  type GeometryContext,
  type MovableConfig,
  type NodeDefinition,
  type RotatableConfig,
  nodeType,
  objectId,
} from '@pascal-app/core'
import {
  BoxGeometry,
  BufferGeometry,
  Color,
  DoubleSide,
  EdgesGeometry,
  Float32BufferAttribute,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  TextureLoader,
} from 'three'
import { z } from 'zod'
import { isSafeTextureUrl } from '../ingest/scale'

export { isSafeTextureUrl }

export const DocsBlueprintUnderlayNode = BaseNode.extend({
  id: objectId('bpul'),
  type: nodeType('docs:blueprint-underlay'),
  sheetId: z.string().default('A1.0'),
  sheetTitle: z.string().default('Floor Plan Underlay'),
  sheetKind: z
    .enum([
      'site-plan',
      'floor-plan',
      'roof-plan',
      'elevation',
      'section',
      'door-window-schedule',
      'lighting-plan',
      'finish-deck',
      'structural',
      'mep',
      'unknown',
    ])
    .default('floor-plan'),
  position: z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]).default([0, 0.015, 0]),
  rotation: z.number().finite().default(0),
  widthM: z.number().finite().positive().max(2000).default(18.0),
  depthM: z.number().finite().positive().max(2000).default(12.0),
  opacity: z.number().finite().min(0.05).max(1).default(0.65),
  locked: z.boolean().default(false),
  scaleLabel: z.string().default('1/4" = 1\'-0"'),
  metersPerPixel: z.number().finite().positive().default(0.008128),
  imageUrl: z.string().default(''),
  notes: z.string().default(''),
})

export type DocsBlueprintUnderlayNodeData = z.infer<typeof DocsBlueprintUnderlayNode>
/** Backward-compatible alias for `DocsBlueprintUnderlayNode`. */
export const BlueprintsUnderlayNode = DocsBlueprintUnderlayNode
export type BlueprintsUnderlayNodeData = DocsBlueprintUnderlayNodeData

export function isBlueprintUnderlayNodeType(type: unknown): boolean {
  return type === 'docs:blueprint-underlay' || type === 'blueprints:underlay'
}

export function buildBlueprintUnderlayGeometry(
  node: DocsBlueprintUnderlayNodeData,
  _ctx: GeometryContext,
): Group {
  const group = new Group()
  group.name = `blueprints-underlay:${node.sheetId}`

  const rawW = Number(node.widthM)
  const rawD = Number(node.depthM)
  const rawOp = Number(node.opacity)
  const w = Math.min(2000, Math.max(0.5, Number.isFinite(rawW) && rawW > 0 ? rawW : 12))
  const d = Math.min(2000, Math.max(0.5, Number.isFinite(rawD) && rawD > 0 ? rawD : 8))
  const opacity = Math.min(1, Math.max(0.05, Number.isFinite(rawOp) ? rawOp : 0.65))
  const safeUrl = Boolean(node.imageUrl && isSafeTextureUrl(node.imageUrl))

  // Base translucent blueprint sheet plane
  const planeGeo = new PlaneGeometry(w, d)
  planeGeo.rotateX(-Math.PI / 2)

  const planeMat = new MeshBasicMaterial({
    color: new Color(safeUrl ? '#FFFFFF' : '#1E3A5F'),
    transparent: true,
    opacity,
    side: DoubleSide,
    depthWrite: false,
  })

  let disposed = false
  planeMat.addEventListener('dispose', () => {
    disposed = true
    planeMat.map?.dispose()
    planeMat.map = null
  })

  if (typeof window !== 'undefined' && safeUrl) {
    const loader = new TextureLoader()
    loader.load(
      node.imageUrl.trim(),
      (tex) => {
        if (disposed) {
          tex.dispose()
          return
        }
        tex.colorSpace = SRGBColorSpace
        planeMat.map?.dispose()
        planeMat.map = tex
        planeMat.needsUpdate = true
      },
      undefined,
      () => {
        if (disposed) return
        // Offline / broken image fallback to architectural blueprint cyan-blue grid
        planeMat.color = new Color('#1E3A5F')
        planeMat.needsUpdate = true
      },
    )
  }

  const sheetMesh = new Mesh(planeGeo, planeMat)
  sheetMesh.position.y = 0.005
  group.add(sheetMesh)

  // Architectural registration grid + perimeter border (bounded line count on huge dimensions)
  const verts: number[] = []
  const hw = w / 2
  const hd = d / 2
  const maxDim = Math.max(w, d)
  const step = Math.max(1.0, maxDim > 30 ? Math.ceil(maxDim / 60) : 1.0)
  for (let x = -hw; x <= hw + 1e-4; x += step) {
    verts.push(x, 0.01, -hd, x, 0.01, hd)
  }
  for (let z = -hd; z <= hd + 1e-4; z += step) {
    verts.push(-hw, 0.01, z, hw, 0.01, z)
  }
  const gridGeo = new BufferGeometry()
  gridGeo.setAttribute('position', new Float32BufferAttribute(verts, 3))
  const gridLines = new LineSegments(
    gridGeo,
    new LineBasicMaterial({ color: '#38BDF8', transparent: true, opacity: Math.min(0.65, opacity) }),
  )
  group.add(gridLines)

  // Crisp outer sheet border
  const borderBox = new BoxGeometry(w, 0.012, d)
  const borderEdges = new EdgesGeometry(borderBox)
  borderBox.dispose()
  const borderLines = new LineSegments(
    borderEdges,
    new LineBasicMaterial({ color: node.locked ? '#F59E0B' : '#7DD3FC' }),
  )
  borderLines.position.y = 0.012
  group.add(borderLines)

  // Corner scale calibration bar (10 ft = 3.048 m along front-left edge)
  const barLen = Math.min(3.048, w * 0.4)
  const barMesh = new Mesh(
    new BoxGeometry(barLen, 0.016, 0.09),
    new MeshBasicMaterial({ color: '#38BDF8' }),
  )
  barMesh.position.set(-hw + barLen / 2 + 0.35, 0.018, hd - 0.35)
  group.add(barMesh)

  return group
}

export function buildBlueprintUnderlayFloorplan(node: BlueprintsUnderlayNodeData): FloorplanGeometry {
  const rawW = Number(node.widthM)
  const rawD = Number(node.depthM)
  const rawOp = Number(node.opacity)
  const w = Math.min(2000, Math.max(0.5, Number.isFinite(rawW) && rawW > 0 ? rawW : 12))
  const d = Math.min(2000, Math.max(0.5, Number.isFinite(rawD) && rawD > 0 ? rawD : 8))
  const hw = w / 2
  const hd = d / 2
  const px = Array.isArray(node.position) && Number.isFinite(node.position[0]) ? node.position[0] : 0
  const pz = Array.isArray(node.position) && Number.isFinite(node.position[2]) ? node.position[2] : 0
  const rot = Number.isFinite(node.rotation) && node.rotation !== 0 ? -node.rotation : 0
  const opacity = Math.min(1, Math.max(0.05, Number.isFinite(rawOp) ? rawOp : 0.65))
  const hasSafeImage = Boolean(node.imageUrl && isSafeTextureUrl(node.imageUrl))

  const children: FloorplanGeometry[] = []
  if (hasSafeImage) {
    children.push({
      kind: 'image',
      url: node.imageUrl.trim(),
      center: [0, 0],
      width: w,
      height: d,
      opacity,
      preserveAspectRatio: 'none',
    })
  }

  children.push({
    kind: 'polygon',
    points: [
      [-hw, -hd],
      [hw, -hd],
      [hw, hd],
      [-hw, hd],
    ],
    stroke: node.locked ? '#F59E0B' : '#0284C7',
    strokeWidth: 0.06,
    fill: hasSafeImage ? 'none' : 'rgba(56, 189, 248, 0.08)',
  })

  return {
    kind: 'group',
    transform: {
      translate: [px, pz],
      rotate: rot,
    },
    children,
  }
}

const UNLOCKED_MOVABLE: MovableConfig = {
  axes: ['x', 'z'],
  gridSnap: true,
}

const UNLOCKED_ROTATABLE: RotatableConfig = {
  axes: ['y'],
  snapAngles: [Math.PI / 2],
}

export const docsBlueprintUnderlayRenderDefinition: NodeDefinition<typeof DocsBlueprintUnderlayNode> = {
  kind: 'docs:blueprint-underlay',
  schemaVersion: 1,
  schema: DocsBlueprintUnderlayNode,
  category: 'structure',
  defaults: () => ({
    object: 'node' as const,
    parentId: null,
    visible: true,
    metadata: {},
    name: 'Blueprint Sheet Underlay (A1.0)',
    sheetId: 'A1.0',
    sheetTitle: 'Floor Plan Underlay',
    sheetKind: 'floor-plan',
    position: [0, 0.015, 0],
    rotation: 0,
    widthM: 18.0,
    depthM: 12.0,
    opacity: 0.65,
    locked: false,
    scaleLabel: '1/4" = 1\'-0"',
    metersPerPixel: 0.008128,
    imageUrl: '',
    notes: '',
  }),
  capabilities: {
    selectable: { hitVolume: 'bbox' },
    movable: {
      ...UNLOCKED_MOVABLE,
      override: ({ node }) => ((node as unknown as BlueprintsUnderlayNodeData).locked ? null : UNLOCKED_MOVABLE),
    },
    rotatable: {
      ...UNLOCKED_ROTATABLE,
      override: ({ node }) => ((node as unknown as BlueprintsUnderlayNodeData).locked ? null : UNLOCKED_ROTATABLE),
    },
    duplicable: true,
    deletable: true,
    snappable: {},
  },
  geometry: buildBlueprintUnderlayGeometry,
  geometryKey: (n) =>
    JSON.stringify([n.widthM, n.depthM, n.opacity, n.locked, n.imageUrl, n.sheetId]),
  floorplan: buildBlueprintUnderlayFloorplan,
  presentation: {
    label: 'Blueprint Tracing Underlay',
    description: 'Calibrated 2D architectural floorplan/site-plan sheet underlay on any Pascal level.',
    icon: { kind: 'iconify', name: 'lucide:file-scan' },
    paletteSection: 'structure',
  },
  mcp: {
    description: 'Calibrated 2D blueprint tracing underlay plane for scan-to-BIM floorplan digitization.',
  },
}

/** Backward-compatible alias for `docsBlueprintUnderlayRenderDefinition`. */
export const blueprintsUnderlayRenderDefinition = docsBlueprintUnderlayRenderDefinition
