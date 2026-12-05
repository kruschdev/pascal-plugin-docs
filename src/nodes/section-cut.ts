/**
 * `docs:section-cut` — Live 2D/3D architectural cross-section cut plane line.
 * Moving or rotating this node updates Building Section sheet `A3.01` live.
 * Render-safe module: zero `@pascal-app/editor` imports.
 */

import {
  BaseNode,
  type FloorplanGeometry,
  type FloorplanPoint,
  type GeometryContext,
  type NodeDefinition,
  type NodePort,
  nodeType,
  objectId,
} from '@pascal-app/core'
import { BoxGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial } from 'three'
import { z } from 'zod'

export const DocsSectionCutNode = BaseNode.extend({
  id: objectId('docsec'),
  type: nodeType('docs:section-cut'),
  position: z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]).default([0, 0, 0]),
  rotation: z.number().finite().default(0),
  start: z.tuple([z.number().finite(), z.number().finite()]).default([-6, 0]),
  end: z.tuple([z.number().finite(), z.number().finite()]).default([6, 0]),
  label: z.string().min(1).max(4).default('A'),
  sheetRef: z.string().min(1).max(12).default('A3.01'),
  lookDirection: z.union([z.literal(1), z.literal(-1)]).default(1),
  planeHeightM: z.number().finite().min(1).max(20).default(3.2),
  showCutPlane3D: z.boolean().default(true),
})

export type DocsSectionCutNode = z.infer<typeof DocsSectionCutNode>

function resolveSectionCutLevelEndpoints(node: DocsSectionCutNode): {
  readonly sx: number
  readonly sz: number
  readonly ex: number
  readonly ez: number
  readonly hy: number
} {
  const rawSx = Number.isFinite(node.start[0]) ? node.start[0] : -5
  const rawSz = Number.isFinite(node.start[1]) ? node.start[1] : 0
  const rawEx = Number.isFinite(node.end[0]) ? node.end[0] : 5
  const rawEz = Number.isFinite(node.end[1]) ? node.end[1] : 0
  const hx = Array.isArray(node.position) && Number.isFinite(node.position[0]) ? node.position[0] : 0
  const hy = Array.isArray(node.position) && Number.isFinite(node.position[1]) ? node.position[1] : 0
  const hz = Array.isArray(node.position) && Number.isFinite(node.position[2]) ? node.position[2] : 0
  const yaw = typeof node.rotation === 'number' && Number.isFinite(node.rotation) ? node.rotation : 0
  const cos = Math.cos(yaw)
  const sin = Math.sin(yaw)
  return {
    sx: hx + rawSx * cos + rawSz * sin,
    sz: hz - rawSx * sin + rawSz * cos,
    ex: hx + rawEx * cos + rawEz * sin,
    ez: hz - rawEx * sin + rawEz * cos,
    hy,
  }
}

export function getDocsSectionCutPorts(node: DocsSectionCutNode): NodePort[] {
  const { sx, sz, ex, ez, hy } = resolveSectionCutLevelEndpoints(node)
  return [
    { id: 'start', position: [sx, hy, sz], direction: [0, 1, 0], diameter: 0.15, system: 'docs' },
    { id: 'end', position: [ex, hy, ez], direction: [0, 1, 0], diameter: 0.15, system: 'docs' },
  ]
}

export function buildDocsSectionCutGeometry(
  node: DocsSectionCutNode,
  _ctx: GeometryContext,
): Group {
  const group = new Group()
  group.name = `docs-section-cut-${node.id}`
  if (!node.showCutPlane3D) return group

  const sx = Number.isFinite(node.start[0]) ? node.start[0] : -5
  const sz = Number.isFinite(node.start[1]) ? node.start[1] : 0
  const ex = Number.isFinite(node.end[0]) ? node.end[0] : 5
  const ez = Number.isFinite(node.end[1]) ? node.end[1] : 0
  const dx = ex - sx
  const dz = ez - sz
  const len = Math.max(0.5, Math.hypot(dx, dz))
  const yaw = Math.atan2(-dz, dx)
  const h = Math.max(1, Number.isFinite(node.planeHeightM) ? node.planeHeightM : 3.2)

  // Translucent cyan section plane ribbon
  const planeGeo = new BoxGeometry(len, h, 0.015)
  const planeMat = new MeshStandardMaterial({
    color: 0x0ea5e9,
    transparent: true,
    opacity: 0.16,
    roughness: 0.6,
    depthWrite: false,
  })
  const planeMesh = new Mesh(planeGeo, planeMat)
  planeMesh.position.set((sx + ex) / 2, h / 2, (sz + ez) / 2)
  planeMesh.rotation.y = yaw
  group.add(planeMesh)

  // End callout posts
  const postGeo = new CylinderGeometry(0.06, 0.06, 0.35, 16)
  const postMat = new MeshStandardMaterial({ color: 0x0284c7, roughness: 0.35, metalness: 0.25 })
  const p1 = new Mesh(postGeo, postMat)
  p1.position.set(sx, 0.18, sz)
  const p2 = new Mesh(postGeo, postMat)
  p2.position.set(ex, 0.18, ez)
  group.add(p1, p2)

  return group
}

export function buildDocsSectionCutFloorplan(
  node: DocsSectionCutNode,
  _ctx: GeometryContext,
): FloorplanGeometry {
  // Honor host `position`/`rotation` so 2D floorplan matches 3D & Sheet A3.01 (`BUG-18` / `DOC-B3`)
  const { sx, sz, ex, ez } = resolveSectionCutLevelEndpoints(node)
  const r = 0.28

  const circlePts = (cx: number, cz: number): FloorplanPoint[] => {
    const pts: FloorplanPoint[] = []
    for (let i = 0; i <= 16; i++) {
      const a = (i / 16) * Math.PI * 2
      pts.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r])
    }
    return pts
  }

  return {
    kind: 'group',
    children: [
      {
        kind: 'polyline',
        points: [
          [sx, sz],
          [ex, ez],
        ],
        stroke: '#0284c7',
        strokeWidth: 0.04,
      },
      {
        kind: 'polyline',
        points: circlePts(sx, sz),
        stroke: '#0284c7',
        strokeWidth: 0.035,
      },
      {
        kind: 'polyline',
        points: circlePts(ex, ez),
        stroke: '#0284c7',
        strokeWidth: 0.035,
      },
    ],
  }
}

export const docsSectionCutRenderDefinition: NodeDefinition<typeof DocsSectionCutNode> = {
  kind: 'docs:section-cut',
  schemaVersion: 1,
  schema: DocsSectionCutNode,
  category: 'utility',
  defaults: () => {
    const { id: _id, type: _type, ...rest } = DocsSectionCutNode.parse({
      id: 'docsec_default',
      type: 'docs:section-cut',
      name: 'Section Cut A',
    })
    return rest
  },
  capabilities: {
    selectable: { hitVolume: 'bbox' },
    movable: { axes: ['x', 'z'], gridSnap: true },
    rotatable: { axes: ['y'], snapAngles: [Math.PI / 4, Math.PI / 2] },
    duplicable: true,
    deletable: true,
  },
  geometry: buildDocsSectionCutGeometry,
  geometryKey: (node: DocsSectionCutNode) =>
    `${node.start[0].toFixed(3)},${node.start[1].toFixed(3)}:${node.end[0].toFixed(3)},${node.end[1].toFixed(3)}:${node.planeHeightM.toFixed(2)}:${node.showCutPlane3D ? 1 : 0}`,
  floorplan: buildDocsSectionCutFloorplan,
  ports: getDocsSectionCutPorts,
  presentation: {
    label: 'Section Cut Line',
    description:
      'Interactive 2D/3D architectural cross-section cut plane line driving Building Section sheet A3.01.',
    icon: { kind: 'iconify', name: 'lucide:scissors-line-dashed' },
  },
}
