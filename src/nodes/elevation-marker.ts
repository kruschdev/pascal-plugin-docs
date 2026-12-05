/**
 * `docs:elevation-marker` — Architectural exterior/interior elevation callout marker node.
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
import { ConeGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial } from 'three'
import { z } from 'zod'

export const DocsElevationMarkerNode = BaseNode.extend({
  id: objectId('docelev'),
  type: nodeType('docs:elevation-marker'),
  position: z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]).default([0, 0, 0]),
  rotation: z.number().finite().default(0),
  directionRad: z.number().finite().default(0),
  label: z.string().min(1).max(6).default('1'),
  sheetRef: z.string().min(1).max(12).default('A2.01'),
  showMarker3D: z.boolean().default(true),
})

export type DocsElevationMarkerNode = z.infer<typeof DocsElevationMarkerNode>

export function getDocsElevationMarkerPorts(node: DocsElevationMarkerNode): NodePort[] {
  const [p0 = 0, p1 = 0, p2 = 0] = Array.isArray(node.position) ? node.position : [0, 0, 0]
  const px = Number.isFinite(p0) ? p0 : 0
  const py = Number.isFinite(p1) ? p1 : 0
  const pz = Number.isFinite(p2) ? p2 : 0
  const safeDir = Number.isFinite(node.directionRad) ? node.directionRad : 0
  const safeRot = Number.isFinite(node.rotation) ? node.rotation : 0
  const dir = safeDir - safeRot
  return [
    {
      id: 'marker',
      position: [px, py, pz],
      direction: [Math.cos(dir), 0, Math.sin(dir)],
      diameter: 0.18,
      system: 'docs',
    },
  ]
}

export function buildDocsElevationMarkerGeometry(
  node: DocsElevationMarkerNode,
  _ctx: GeometryContext,
): Group {
  // Local-space geometry only (Pascal ParametricNodeRenderer applies node.position & node.rotation)
  const group = new Group()
  group.name = `docs-elevation-marker-${node.id}`
  if (!node.showMarker3D) return group

  const dir = Number.isFinite(node.directionRad) ? node.directionRad : 0
  const pointerGroup = new Group()
  // Align local +Z cone with [cos(dir), 0, sin(dir)] (`BUG-18`)
  pointerGroup.rotation.y = Math.PI / 2 - dir

  const mat = new MeshStandardMaterial({ color: 0x0284c7, roughness: 0.4, metalness: 0.2 })
  const disc = new Mesh(new CylinderGeometry(0.16, 0.16, 0.04, 20), mat)
  disc.position.set(0, 0.05, 0)
  const ptr = new Mesh(new ConeGeometry(0.1, 0.22, 4), mat)
  ptr.rotation.x = Math.PI / 2
  ptr.position.set(0, 0.06, 0.24)
  pointerGroup.add(ptr)
  group.add(disc, pointerGroup)
  return group
}

export function buildDocsElevationMarkerFloorplan(
  node: DocsElevationMarkerNode,
  _ctx: GeometryContext,
): FloorplanGeometry {
  const x = Number.isFinite(node.position?.[0]) ? node.position[0] : 0
  const z = Number.isFinite(node.position?.[2]) ? node.position[2] : 0
  const dir =
    (Number.isFinite(node.directionRad) ? node.directionRad : 0) -
    (Number.isFinite(node.rotation) ? node.rotation : 0)
  const r = 0.24
  const pts: FloorplanPoint[] = []
  for (let i = 0; i <= 16; i++) {
    const a = (i / 16) * Math.PI * 2
    pts.push([x + Math.cos(a) * r, z + Math.sin(a) * r])
  }
  // Directional sight triangle pointing along `directionRad` (`BUG-18`)
  const fx = Math.cos(dir)
  const fz = Math.sin(dir)
  const lx = -fz
  const lz = fx
  const tip: FloorplanPoint = [x + fx * (r * 1.85), z + fz * (r * 1.85)]
  const baseL: FloorplanPoint = [x + fx * (r * 0.75) + lx * (r * 0.7), z + fz * (r * 0.75) + lz * (r * 0.7)]
  const baseR: FloorplanPoint = [x + fx * (r * 0.75) - lx * (r * 0.7), z + fz * (r * 0.75) - lz * (r * 0.7)]
  return {
    kind: 'group',
    children: [
      {
        kind: 'polyline',
        points: pts,
        stroke: '#0284c7',
        strokeWidth: 0.03,
      },
      {
        kind: 'polyline',
        points: [baseL, tip, baseR, baseL],
        stroke: '#0284c7',
        strokeWidth: 0.035,
      },
    ],
  }
}

export const docsElevationMarkerRenderDefinition: NodeDefinition<typeof DocsElevationMarkerNode> = {
  kind: 'docs:elevation-marker',
  schemaVersion: 1,
  schema: DocsElevationMarkerNode,
  category: 'utility',
  defaults: () => {
    const { id: _id, type: _type, ...rest } = DocsElevationMarkerNode.parse({
      id: 'docelev_default',
      type: 'docs:elevation-marker',
      name: 'Elevation Marker 1',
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
  geometry: buildDocsElevationMarkerGeometry,
  geometryKey: (node: DocsElevationMarkerNode) =>
    `${node.showMarker3D ? 1 : 0}:${(Number.isFinite(node.directionRad) ? node.directionRad : 0).toFixed(3)}`,
  floorplan: buildDocsElevationMarkerFloorplan,
  ports: getDocsElevationMarkerPorts,
  presentation: {
    label: 'Elevation Marker',
    description: 'Directional architectural exterior/interior elevation callout marker.',
    icon: { kind: 'iconify', name: 'lucide:compass' },
  },
}
