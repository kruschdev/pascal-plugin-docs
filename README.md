# `@kruschdev/pascal-plugin-docs`

[![License: MIT](https://img.shields.io/badge/License-MIT-sky.svg)](./LICENSE)
[![Pascal Plugin API v1](https://img.shields.io/badge/Pascal_Plugin_API-v1-38bdf8.svg)](https://github.com/pascalorg/editor)
[![Kernel](https://img.shields.io/badge/Kernel-%40kruschdev%2Fpascal--mep--kernel-a78bfa.svg)](https://github.com/kruschdev/pascal-mep-kernel)
[![Boundary Gates](https://img.shields.io/badge/Boundary_Gates-6%2F6_Passed-38bdf8.svg)](./scripts/check-render-entry.ts)
[![Zero PDF/DXF/IFC Deps](https://img.shields.io/badge/PDF%2FSVG%2FDXF%2FIFC_Deps-0-10b981.svg)](./package.json)

Standalone MIT bidirectional Architectural Construction Document and Blueprint Ingestion plugin (`pluginId: krusch:docs`) for [Pascal Editor](https://github.com/pascalorg/editor).

I built `@kruschdev/pascal-plugin-docs` on top of `@kruschdev/pascal-mep-kernel` so one plugin handles both directions of architectural documentation with zero external PDF, SVG, DXF, or IFC npm/WASM dependencies:
- **3D to 2D (`./docs`)**: Compile any Pascal building (standalone or stamped with Structural, Plumbing, HVAC, Electrical, Surfaces, Catalog, and Furnishings plugins) into a live, to-scale NCS/AIA architectural drawing set (Vector PDF, SVG, Layered AutoCAD DXF, Schedules CSV) and Revit-ready IFC4 3D BIM export.
- **2D to 3D (`./ingest` / `./blueprints`)**: Place calibrated 2D blueprint tracing underlays (`docs:blueprint-underlay`), deterministically parse ASCII AutoCAD DXF floorplans and A5.1 door/window/finish schedules ($0 LLM), audit geometric closure and IMC 601.5 zone naming, verify cross-storey geometric invariance locks, import IFC4/IFC2x3 STEP models, and compile `BlueprintSpec` JSON atomically into live 3D Pascal scenes.

> **Preliminary Draft Notice**: Every generated sheet carries a non-removable `PRELIMINARY ARCHITECTURAL DRAFT - NOT FOR CONSTRUCTION - LICENSED ARCHITECT / PE REVIEW & STAMP REQUIRED` banner on the title block.

## What It Generates (3D to 2D NCS / AIA Sheet Set)

| Sheet ID | Title | Key Contents |
|---|---|---|
| **`G0.01`** | Cover Sheet & Index | Project data, gross & conditioned area per level, dynamic Sheet Index, architectural symbols & abbreviations legend, general code notes, cross-trade summary, and readiness audit rollup |
| **`A0.01`** *(auto)* | Architectural Site Plan | Auto-included when a parcel polygon exists (or when explicitly enabled): property lines (`C-PROP`), inward-clipped zoning setback envelope (`C-PROP-SETB`), building footprint & roof overhang silhouettes, driveways/hardscape & perimeter fences (`C-SITE`), lot area, lot coverage %, FAR, setback compliance check, graphic scale bar, and North arrow |
| **`A1.01+`** | Dimensioned Floor Plans | One sheet per walled level with wall poché broken cleanly at openings, door swing arcs (`D1`..`Dn`), window glazing & marks (`W1`..`Wn`), stairs with treads & `UP` arrows, overhead roof skylights/chimneys/mechanical roof hatches (`SK`/`CH`/`RH`), 3-tier exterior architectural dimension chains, room tags (area & ceiling height), section cut callouts (`A/A3.01`), custom keynotes, graphic scale bar, and North arrow |
| **`A1.51+`** *(auto)* | Reflected Ceiling Plans (RCP) | Auto-included per level with explicit ceiling planes (or when enabled): muted continuous wall headers without door swings, ceiling boundaries & stairwell/void cutouts (`A-CLNG`), skylight light-wells (`A-GLAZ`), recessed lighting/fans/smoke-CO/switches (`E-LITE`), HVAC ceiling supply diffusers & return grilles (`M-DUCT-SUPP`/`M-DUCT-RETN`), room `CLG` height tags, and graphic RCP symbol legend |
| **`A1.90`** *(auto)* | Architectural Roof Plan | Auto-included on multi-segment roofs, roofs with skylights/chimneys/hatches/gutters (or when enabled): vertically sorted 7-type canonical roof overhangs, ridges, hips, mansard decks & conical apices (`A-ROOF`), downhill slope arrows with pitch callouts, roof features (`SK`/`CH`/`RH`/`MC`/`RV`/`RTU`), gutters/downspouts, and Roof Segment Schedule |
| **`A2.01` - `A2.02`** | 4-Side Exterior Elevations | Depth-sorted North, South, East, and West orthographic projections covering walls, openings with mullions & sills, all 7 canonical roof shells (`flat`, `shed`, `gable`, `hip`, `dutch`, `mansard`, `conical`), elevated skylights/lanterns, chimneys with caps & flues, mechanical roof hatches/chases, pitch triangles (`6:12`), right-side datum markers, and `surfaces:*` cladding callouts |
| **`A3.01`** | Building Sections & Details | True orthographic cross-sections sliced along `docs:section-cut` lines (or auto-centered Section A) with cut roof skylights, chimneys & mechanical hatches, plus scaled Exterior Wall, Roof/Attic, and Floor/Slab assembly details hydrated from `surfaces:*` and `structural:*` |
| **`A4.01`** | Architectural Schedules & Opening Legends | Door Schedule (with framing rough openings), Window Schedule (with glazing area & IRC R310.1 bedroom egress check), Room Finish Schedule, Consolidated Manufacturer & FF&E SKU Schedule, and scaled Graphical Door & Window Elevation Legends with NCS hinge, slide, mullion, and garage symbolism |
| **`A5.01+`** *(auto)* | Kitchen & Bath Interior Elevations | Auto-included when kitchens, baths, powder rooms, or laundries contain countertops, plumbing fixtures, or appliances: 2x2 orthographic interior wall elevation grid showing base/upper cabinets, countertops, backsplashes & mirrors (`A-CASE`), sinks/WCs/tubs/showers (`P-EQPM`), windows/doors, appliances, wall GFCI outlets (`E-POWR`), and `FFL`/`CTR`/`CLG` datum dimensions |
| **`A9.01+`** *(opt-in)* | Contractor Paint & Finish Map | Enabled via `sheets: { paintMap: true }` (or `docs_init_sheet_set` `paintMap: true`): color-coded floorplan room fills, wall-face paint callout stripes (`A-WALL-PATT`), non-overlapping `PT-* / CL-*` room badges, `5-gal` pail + `1-gal` can Contractor Paint & Primer Schedule, and Room Finish Callout Matrix |
| **`S1.00`** *(auto)* | Foundation Plan | Auto-included when a ground-level `structural:assembly` configures an explicit foundation (or when enabled): dashed continuous perimeter strip footings or thickened-edge haunches (`S-FNDN`, concave L-/U-shape aware), spread pad footings (`F1`..`Fn`), anchor-bolt and hold-down markers (`S-CONN`), IRC Ch. 4 & 5 Foundation Design Basis table, and Spread Pad Footing Schedule |
| **`S1.01+`** *(auto)* | Structural Framing Plan | Auto-included when `structural:*` nodes exist: beams/LVL/Glulam spans, columns & footings, Simpson-class hardware, IRC R302.11 fire blocking, and structural schedules |
| **`M1.01+`** *(auto)* | Mechanical / HVAC Plan | Auto-included when `hvac:*` nodes exist: supply & return trunks/branches with size & CFM tags, equipment blocks, registers/diffusers, and HVAC schedules |
| **`P1.01+`** *(auto)* | Plumbing DWV & Supply Plan | Auto-included when `plumbing:*` nodes exist: gravity DWV with slope callouts (`1/4"/FT`), vents, PEX supply, fuel gas, water heaters, manifolds, and fixture schedule |
| **`E1.01+`** *(auto)* | Electrical Power & Lighting | Auto-included when `electrical:*` nodes exist: ANSI/IEEE device symbols, NEC 110.26 working clearance zones, branch circuit runs, and Panelboard Circuit Directory |

## Blueprint & CAD Ingestion Pipeline (2D to 3D)

- **Calibrated 2D Tracing Underlays (`docs:blueprint-underlay`)**: Drop any floorplan, site plan, or permit sheet onto a Pascal level with 2-point scale calibration, standard architectural sheet-scale calibration (`1/4"=1'-0"`, `1/8"=1'-0"`, `1:50`, `1:100`, etc.), or exact `3x3` homogeneous affine transforms (`worldXZFromPixel` / `pixelFromWorldXZ`), opacity slider, and position lock.
- **Deterministic AutoCAD DXF Parser (`parseDxfToBlueprintSpec`)**: Parses ASCII DXF (`LINE`, `ARC`, `LWPOLYLINE`, R12 `POLYLINE`/`VERTEX`, `INSERT`, `TEXT`/`MTEXT` across AIA layers) directly into a validated `BlueprintSpec` at zero LLM cost.
- **A5.1 & Design Deck Schedule Parsers (`parseDoorScheduleTable`, `parseWindowScheduleTable`, `parseDesignDeckFinishTable`)**: Deterministic Markdown/CSV parsers that normalize imperial dimensions (`3'-0" x 6'-8"`), opening types, egress flags, and room finishes into metric structures.
- **Pre-Compile QA Auditor & Geometric Invariance Locks (`auditBlueprintSpec`, `diffBlueprintSpecs`, `checkBlueprintLocks`)**: Validates wall-chain closure, opening bounds/overlaps, vertical story datums, IMC 601.5 zone naming, and cross-storey element locks before atomic 3D compilation (`compileBlueprintToPascal`).
- **Standalone CLI (`pascal-docs` / `pascal-blueprints`)**:
  - `pascal-docs inspect <plans.pdf> [--json]` (zero-LLM PDF sheet classifier)
  - `pascal-docs dxf <floorplan.dxf> [--out scene.pascal.json] [--units feet|inches|meters]`
  - `pascal-docs audit <spec.json>`
  - `pascal-docs compile <spec.json> [--out scene.pascal.json]`
  - `pascal-docs prompt [--name "Project"] [--sheets T1.0,A1.0,A3.0,A4.1,A5.1]`

## Zero-Dependency Vector Export & Bidirectional IFC4 BIM

All 2D exports consume the same `SheetDocument` Vector IR (`src/docs/types.ts`) with AIA CAD Layers (`A-WALL`, `A-WALL-PATT`, `A-CLNG`, `A-CASE`, `A-DOOR`, `A-GLAZ`, `A-ROOF`, `C-PROP`, `C-PROP-SETB`, `A-ANNO-DIMS`, `S-FNDN`, `S-BEAM`, `M-DUCT-SUPP`, `P-SANR`, `E-PANL`, etc.):

- **Multi-Page Vector PDF 1.4 (`exportDocumentSetPdf`)**: True physical paper scale in points (`ARCH D 24"x36"`, `ARCH C 18"x24"`, `ANSI B 11"x17"`, `ISO A1`, `ISO A3`), embedded Helvetica/Courier Type1 fonts, AIA pen weights, dash patterns, and exact byte-offset `xref` table. Works in both Browser and Node/Bun.
- **Standalone Vector SVG (`renderSheetSvg`)**: Print-to-scale SVG with `<g data-layer="...">` AIA layer grouping and both `plot-white` and `blueprint` themes.
- **Layered AutoCAD DXF R12 (`exportSheetDxf`)**: ASCII `AC1009` DXF with `LTYPE` and AIA `LAYER` tables (ACI colors) in inches (Imperial) or millimeters (Metric) for direct handoff to AutoCAD, BricsCAD, QCAD, LibreCAD, or Revit.
- **Bidirectional IFC4 3D BIM (`exportSceneToIfc4` & `importIfc4ToScene`)**: Pure-TypeScript ISO-10303-21 STEP writer & parser (zero WASM/deps) supporting site parcels & setbacks, multi-building & cumulative multi-story elevations, walls, hosted door/window voids & fills, slabs with holes, ceilings, rooms (`IFCSPACE`), all 7 roof types, roof-hosted skylights, chimneys, roof hatches/chases/vents, stairs, fences, structural beams/columns, ground-level concrete foundations (`IFCFOOTING.STRIP_FOOTING` with `Pset_PascalFoundation` round-trip), stitched multi-segment MEP runs, panels/equipment/fixtures, furnishings, automatic mm/cm/m/ft/in unit conversion, and external Revit / ArchiCAD / IfcOpenShell / IFC2x3 imports.
- **Schedules CSV (`formatSchedulesCsv`)**: RFC-4180 and formula-injection-safe consolidated CSV export.

## Headless Programmatic Usage (Including Opt-In Sheet `A9.01`)

```ts
import {
  auditDocumentSetDrafting,
  compileDocumentSet,
  exportDocumentSetPdf,
  exportSheetDxf,
  renderSheetSvg,
} from '@kruschdev/pascal-plugin-docs/docs'

const docSet = compileDocumentSet(scene.nodes, {
  projectName: 'Ridgeview Showcase Residence',
  sheets: { paintMap: true }, // Opts in Sheet A9.01 Contractor Paint & Finish Map
})

const findings = auditDocumentSetDrafting(docSet)
const pdfBytes = exportDocumentSetPdf(docSet)

for (const sheet of docSet.sheets) {
  const svg = renderSheetSvg(sheet, { theme: 'plot-white' })
  const dxf = exportSheetDxf(sheet)
}
```

## Persistent Scene Nodes (`docs:*`) & 16 Agent Tools

- **Nodes**: `docs:sheet-set` (title block, scale, units, revisions), `docs:section-cut` (interactive 2D/3D cut plane driving `A3.01`), `docs:elevation-marker`, `docs:callout-note` (floorplan keynote + leader), and `docs:blueprint-underlay` (calibrated 2D blueprint tracing plane).
- **Docs Agent Tools (8)**: `docs_init_sheet_set`, `docs_place_section_cut`, `docs_place_callout_note`, `docs_compile_sheet_set`, `docs_export_sheet` (`pdf`, `svg`, `dxf`, `ifc`, `schedules-csv`), `docs_import_ifc`, `docs_audit_readiness`, `docs_add_revision`.
- **Blueprint Ingest Agent Tools (8)**: `blueprint_place_underlay`, `blueprint_calibrate_scale`, `blueprint_parse_dxf`, `blueprint_parse_schedules`, `blueprint_audit_spec`, `blueprint_compile_scene`, `blueprint_get_extraction_prompt`, `blueprint_check_locks`.

## Subpath Exports & Verification

| Subpath | Purpose | Boundary Gate |
|---|---|---|
| `@kruschdev/pascal-plugin-docs` | Full Pascal Plugin API v1 (`docsPlugin`, unified `docsHostPanel`, `docsSheetSetView`, `docsBlueprintReviewView`, `docsChatExtension`) | Editor host entry |
| `@kruschdev/pascal-plugin-docs/render` | Editor-free viewer plugin manifest (`docsRenderPlugin` + 5 `docs:*` nodes) | Zero `@pascal-app/editor` / `next` |
| `@kruschdev/pascal-plugin-docs/docs` | Pure drafting engine, schedules, readiness audit, SVG/PDF/DXF/IFC writers & IFC importer | Zero React / Three / `@pascal-app/*` / `node:*` |
| `@kruschdev/pascal-plugin-docs/ingest` (`./blueprints`) | Pure blueprint ingestion engine: DXF/schedule parsers, affine calibration, QA audit, invariance locks & 3D compiler | Zero React / Three / `@pascal-app/*` / `node:*` |
| `@kruschdev/pascal-plugin-docs/agent-tools` | Pure Zod-only `PluginAgentTools` (all 16 docs + blueprint tools) | Zero React / Three / editor / viewer |
| `@kruschdev/pascal-plugin-docs/agent-operations` | Headless `AgentOperations` (all 16 docs + blueprint ops) | Zero React / Three / editor / viewer |

```bash
bun install
bun run check        # dist/ build + tsc --noEmit + bun test src + 6/6 boundary gates
bun run bench:homes  # Stress-test all 12 community homes + emit sample PDF/SVG/DXF set
```

## License

MIT. Created by [@kruschdev](https://github.com/kruschdev).
