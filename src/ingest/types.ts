/**
 * Pure Framework-Free Types for `@kruschdev/pascal-plugin-blueprints/ingest`.
 * Zero imports from `three`, `react`, `@pascal-app/*`, `next`, or `node:*`.
 */

export type Point2 = [number, number]
export type Point3 = [number, number, number]

/** Row-major 3x3 homogeneous 2D affine matrix (`[[a, b, tx], [c, d, tz], [0, 0, 1]]`). */
export type AffineMatrix3x3 = readonly [
  readonly [number, number, number],
  readonly [number, number, number],
  readonly [number, number, number],
]

export type SheetKind =
  | 'site-plan'
  | 'grading-plan'
  | 'drainage-plan'
  | 'utility-plan'
  | 'floor-plan'
  | 'roof-plan'
  | 'elevation'
  | 'section'
  | 'door-window-schedule'
  | 'lighting-plan'
  | 'finish-deck'
  | 'structural'
  | 'mep'
  | 'unknown'

export type BlueprintUnitSystem = 'imperial' | 'metric'

export type ScaleCalibration = {
  /** Pixel point A on source image/PDF render */
  readonly pointAPx: Point2
  /** Pixel point B on source image/PDF render */
  readonly pointBPx: Point2
  /** Real-world distance in meters between A and B */
  readonly realDistanceM: number
  /** Derived meters per source pixel (geometric mean when anisotropic affine) */
  readonly metersPerPixel: number
  /** World X/Z origin offset in meters corresponding to pixel [0, 0] */
  readonly originWorldXZ: Point2
  /** Rotation angle in radians applied to align blueprint north/grid to Pascal axes */
  readonly rotationRad: number
  /** Human-readable architectural scale label (e.g., `1/4" = 1'-0"`, `2-point`, or `affine`) */
  readonly scaleLabel: string
  /** Optional 3x3 homogeneous affine matrix mapping image pixels `[px, py, 1]` -> world `[X, Z, 1]` meters */
  readonly worldXZFromPixel?: AffineMatrix3x3
  /** Optional inverse 3x3 homogeneous affine matrix mapping world `[X, Z, 1]` -> image pixels `[px, py, 1]` */
  readonly pixelFromWorldXZ?: AffineMatrix3x3
  /** Pixel sampling center convention (`0` for corner-aligned blueprint picks, `0.5` for orthographic scan renders) */
  readonly pixelCenterOffset?: 0 | 0.5
  /** Optional anisotropic `[metersPerPxX, metersPerPxZ]` derived from `worldXZFromPixel` columns */
  readonly metersPerPixelXZ?: Point2
  /** Optional orthographic ceiling cut height in meters (for scan-derived floorplans) */
  readonly cutHeightY?: number
  /** Optional geometry-exact raw orthographic image URL (preferred for sub-pixel wall snapping) */
  readonly rawImageUrl?: string
  /** Optional stylized human-readable floorplan image URL */
  readonly displayImageUrl?: string
}

export type BlueprintWallSpec = {
  readonly id?: string
  readonly name?: string
  readonly start: Point2
  readonly end: Point2
  readonly heightM?: number
  readonly thicknessM?: number
  readonly isExterior: boolean
  readonly exteriorColor?: string
  readonly interiorColor?: string
  readonly openings?: readonly BlueprintOpeningSpec[]
  /** Optional structured surface plan consumed by `@kruschdev/pascal-plugin-surfaces` */
  readonly surfacePlan?: Record<string, unknown>
}

export type BlueprintOpeningSpec = {
  readonly id?: string
  readonly tag?: string
  readonly kind: 'door' | 'window'
  readonly name?: string
  /** Distance from wall `start` along wall axis in meters */
  readonly offsetM: number
  readonly widthM: number
  readonly heightM: number
  readonly sillHeightM?: number
  readonly doorType?: 'hinged' | 'double' | 'french' | 'sliding' | 'pocket' | 'garage-sectional'
  readonly windowType?: 'fixed' | 'casement' | 'sliding' | 'awning' | 'double-hung'
  readonly leafCount?: 1 | 2 | 3 | 4 | 6 | 8
  readonly color?: string
}

export type BlueprintSlabSpec = {
  readonly id?: string
  readonly name: string
  readonly polygon: readonly Point2[]
  readonly holes?: readonly (readonly Point2[])[]
  readonly elevationM?: number
  readonly thicknessM?: number
  readonly color?: string
  readonly isOutdoor?: boolean
}

export type BlueprintRoofSegmentSpec = {
  readonly id?: string
  readonly name: string
  readonly roofType: 'gable' | 'hip' | 'flat' | 'shed' | 'dutch' | 'mansard' | 'conical'
  readonly position: Point3
  readonly widthM: number
  readonly depthM: number
  readonly pitchDeg: number
  readonly rotationRad?: number
  readonly overhangM?: number
  readonly wallHeightM?: number
  readonly topColor?: string
  readonly wallColor?: string
  readonly edgeColor?: string
  /** Optional structured roof surface plan consumed by `@kruschdev/pascal-plugin-surfaces` */
  readonly surfacePlan?: Record<string, unknown>
}

export type BlueprintStairSpec = {
  readonly id?: string
  readonly name?: string
  readonly position: Point3
  readonly rotationRad?: number
  readonly widthM: number
  readonly totalRiseM: number
  readonly lengthM: number
  readonly stepCount: number
  readonly color?: string
}

export type BlueprintFenceSpec = {
  readonly id?: string
  readonly name?: string
  readonly start: Point2
  readonly end: Point2
  readonly heightM: number
  readonly color?: string
}

export type BlueprintZoneSpec = {
  readonly id?: string
  readonly name: string
  readonly polygon: readonly Point2[]
  readonly color?: string
  readonly ceilingHeightM?: number
  /** Optional AXK / Design Deck finish metadata attached to the room */
  readonly finishSpec?: BlueprintRoomFinishSpec
  /** Optional structured surface plan consumed by `@kruschdev/pascal-plugin-surfaces` */
  readonly surfacePlan?: Record<string, unknown>
  /** Optional structured furnishing plan consumed by `@kruschdev/pascal-plugin-furnishings` */
  readonly furnishingPlan?: Record<string, unknown>
}

export type BlueprintRoomFinishSpec = {
  readonly wallPaint?: string
  readonly wallFinish?: string
  readonly floorMaterial?: string
  readonly floorFinish?: string
  readonly ceilingFinish?: string
  readonly countertopOrAccent?: string
  readonly plumbingFinish?: string
  readonly deckRef?: string
  readonly deckPages?: string
}

export type BlueprintLightingFixtureSpec = {
  readonly id?: string
  readonly room: string
  readonly floor: string
  readonly code: 'R' | 'LV' | 'S' | 'C' | 'P' | 'CS' | 'DC' | 'F'
  readonly label: string
  readonly position: Point3
  readonly switchCircuit?: string
}

export type BlueprintLevelSpec = {
  readonly name: string
  readonly levelIndex: number
  /** Cumulative story stack height in meters (e.g. 11'-0" = 3.353m) */
  readonly stackHeightM: number
  /** Clear wall height in meters (e.g. 9'-10" = 2.997m) */
  readonly wallHeightM: number
  readonly walls: readonly BlueprintWallSpec[]
  readonly slabs?: readonly BlueprintSlabSpec[]
  readonly ceilings?: readonly (readonly Point2[])[]
  readonly zones?: readonly BlueprintZoneSpec[]
  readonly roofs?: readonly BlueprintRoofSegmentSpec[]
  readonly stairs?: readonly BlueprintStairSpec[]
  readonly fences?: readonly BlueprintFenceSpec[]
}

export type BlueprintBuildingSpec = {
  readonly name: string
  readonly isAdu?: boolean
  /** Optional per-building envelope surface plan consumed by `@kruschdev/pascal-plugin-surfaces` */
  readonly surfacePlan?: Record<string, unknown>
  readonly levels: readonly BlueprintLevelSpec[]
}

export type BlueprintSpec = {
  readonly projectName: string
  readonly sourceKind: 'dxf' | 'pdf-vision' | 'design-deck' | 'hybrid' | 'manual'
  readonly units?: BlueprintUnitSystem
  readonly architect?: string
  readonly interiorDesigner?: string
  readonly lotPolygon?: readonly Point2[]
  readonly buildings: readonly BlueprintBuildingSpec[]
  readonly lightingPlan?: readonly BlueprintLightingFixtureSpec[]
  readonly calibration?: ScaleCalibration
  /** Optional building envelope surface plan consumed by `@kruschdev/pascal-plugin-surfaces` */
  readonly surfacePlan?: Record<string, unknown>
  readonly metadata?: Record<string, unknown>
}

export type ParsedDoorScheduleRow = {
  readonly tag: string
  readonly widthM: number
  readonly heightM: number
  readonly doorType: 'hinged' | 'double' | 'french' | 'sliding' | 'pocket' | 'garage-sectional'
  readonly leafCount: number
  readonly remarks: string
}

export type ParsedWindowScheduleRow = {
  readonly tag: string
  readonly widthM: number
  readonly heightM: number
  readonly windowType: 'fixed' | 'casement' | 'sliding' | 'awning' | 'double-hung'
  readonly egress: boolean
  readonly remarks: string
}

export type BlueprintAuditFinding = {
  readonly id: string
  readonly severity: 'error' | 'warning' | 'info'
  readonly code: string
  readonly message: string
  readonly path?: string
  readonly suggestion?: string
}

export type BlueprintAuditReport = {
  readonly ok: boolean
  readonly errorCount: number
  readonly warningCount: number
  readonly infoCount: number
  readonly findings: readonly BlueprintAuditFinding[]
  readonly stats: {
    readonly buildings: number
    readonly levels: number
    readonly walls: number
    readonly doors: number
    readonly windows: number
    readonly zones: number
    readonly roofs: number
    readonly totalFloorAreaSqFt: number
  }
}

export type CompiledPascalScene = {
  readonly rootNodeIds: string[]
  readonly nodes: Record<string, Record<string, unknown>>
  readonly stats: {
    readonly totalNodes: number
    readonly buildings: number
    readonly levels: number
    readonly walls: number
    readonly doors: number
    readonly windows: number
    readonly slabs: number
    readonly ceilings: number
    readonly roofs: number
    readonly zones: number
    readonly stairs: number
    readonly fences: number
  }
}
