# Pascal Plugin Docs (`AGENTS.md`)

> Standalone MIT Bidirectional Architectural & Civil Construction Document + Blueprint Ingestion Plugin for Pascal Editor (`@kruschdev/pascal-plugin-docs`, `pluginId: krusch:docs`).

## Hazards and Non-Negotiable Invariants

1. **Zero External PDF/DXF/SVG/IFC Dependencies**: Keep `./docs` (`src/docs/`) and `./ingest` (`src/ingest/`) 100% pure framework-free TypeScript (`./docs` depends only on `@kruschdev/pascal-mep-kernel` `^0.3.0`; `./ingest` has zero runtime dependencies). Never introduce Node-only packages or `node:*` imports into `src/docs/` or `src/ingest/`.
2. **Entry Boundary Gates (`bun run check:render`, 6/6)**:
   - `./render` (`src/render.ts`) MUST remain 100% free of `@pascal-app/editor` and `next` imports.
   - `./docs` (`src/docs/index.ts`) MUST remain 100% free of `three`, `react`, `react-dom`, `@pascal-app/*`, `next`, and `node:*`.
   - `./ingest` (`src/ingest/index.ts`) MUST remain 100% free of `three`, `react`, `react-dom`, `@pascal-app/*`, `next`, and `node:*`.
   - `./agent-tools` (`src/agent-tools.ts`) MUST remain pure Zod-only (`E-016` contract purity).
   - `./agent-operations` (`src/agent-operations.ts`) MUST remain headless-pure (zero React, Three.js, viewer, or editor imports).
3. **Preliminary Draft Disclaimer Invariant**: Never remove or make optional the `PRELIMINARY_DISCLAIMER_TEXT` banner in `src/docs/titleblock.ts`. Every generated sheet must carry the Preliminary Architectural Draft / Not for Construction notice.
4. **Unified Vector Sheet IR Parity**: All 3 exporters (`src/docs/export-svg.ts`, `src/docs/export-pdf.ts`, `src/docs/export-dxf.ts`) MUST render strictly from `SheetDocument.primitives` with AIA CAD layers (including `A-WALL-PATT` on `src/docs/sheets/paint-map.ts`) so visual sheet previews, multi-page to-scale PDFs, and layered AutoCAD DXFs remain 1:1 identical.
5. **Opt-In Sheet Visibility Multi-Hop Sync (`Sheet A9.01`)**: `DEFAULT_SHEET_VISIBILITY` defaults `paintMap: false` (`src/docs/sheets/paint-map.ts`) so standard permit sheet sets stay unchanged unless `sheets: { paintMap: true }` (or `docs_init_sheet_set` `paintMap: true`) is requested. Any addition to `SheetVisibility` MUST stay synchronized across `src/docs/types.ts`, `src/docs/extract.ts`, `src/docs/composer.ts`, `src/nodes/sheet-set.ts`, `src/agent-tools.ts`, and `src/agent-operations.ts`.
6. **Local-Space 3D Node Geometry**: Point-placed nodes (`docs:sheet-set`, `docs:elevation-marker`, `docs:callout-note`, `docs:blueprint-underlay`) must build meshes in local origin space because Pascal's `ParametricNodeRenderer` applies `node.position` and `node.rotation` on the host group.
7. **Plugin Store Isolation**: Keep all UI state inside `src/ui/store.ts`; never mutate Pascal's `useScene`, `useEditor`, or `useViewer` stores.

## Quick Start

```bash
bun install
bun run check        # production dist/ build + tsc --noEmit + bun test src + 6/6 entry boundary gates
bun run bench:homes  # Stress-test all 12 community homes + emit sample PDF/SVG/DXF set in out/samples/
```
