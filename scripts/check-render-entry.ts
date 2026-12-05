/**
 * Entry boundary gate matching pascalorg/plugin-trees & DECISIONS.md E-001/E-016:
 * 1. `./render` must bundle with ZERO imports from `@pascal-app/editor` or `next`.
 * 2. `./docs` must bundle with ZERO imports from `three`, `react`, `react-dom`, `@pascal-app/*`, `next`, or `node:*`.
 * 3. `./agent-tools` must bundle with ZERO imports from `three`, `react`, `@pascal-app/viewer`, or `@pascal-app/editor`.
 * 4. `./agent-operations` must bundle with ZERO imports from `three`, `react`, `@pascal-app/viewer`, or `@pascal-app/editor`.
 * 5. Negative probe: `.` (root entry) MUST reach `@pascal-app/editor` so the gate cannot silently pass blind.
 */
import { fileURLToPath } from 'node:url'
import type { BunPlugin } from 'bun'

const root = fileURLToPath(new URL('..', import.meta.url))

type Hit = { specifier: string; importer: string }

async function checkForbidden(entry: string, pattern: RegExp): Promise<Hit[]> {
  const hits: Hit[] = []
  const gate: BunPlugin = {
    name: 'entry-boundary-gate',
    setup(build) {
      build.onResolve({ filter: pattern }, (args) => {
        hits.push({
          specifier: args.path,
          importer: args.importer.replace(root, ''),
        })
        return { path: args.path, external: true }
      })
    },
  }

  const result = await Bun.build({
    entrypoints: [`${root}${entry.replace(/^\.\//, '')}`],
    target: 'browser',
    format: 'esm',
    splitting: true,
    external: [
      'react',
      'react-dom',
      'three',
      'zod',
      'zustand',
      '@pascal-app/*',
      '@kruschdev/pascal-mep-kernel',
      '@kruschdev/pascal-mep-kernel/*',
    ],
    plugins: [gate],
    throw: false,
  })

  if (!result.success) {
    for (const log of result.logs) console.error(log)
    throw new Error(`Bundling ${entry} failed`)
  }
  return hits
}

const renderEntry = 'src/render.ts'
const docsEntry = 'src/docs/index.ts'
const ingestEntry = 'src/ingest/index.ts'
const agentToolsEntry = 'src/agent-tools.ts'
const agentOperationsEntry = 'src/agent-operations.ts'
const rootEntry = 'src/index.ts'

const renderHits = await checkForbidden(renderEntry, /^(?:@pascal-app\/editor|next)(?:\/|$)/)
if (renderHits.length > 0) {
  console.error(`./render (${renderEntry}) reaches editor-only modules:`)
  for (const hit of renderHits) console.error(`  ${hit.importer} -> ${hit.specifier}`)
  process.exit(1)
}

const docsHits = await checkForbidden(
  docsEntry,
  /^(?:(?:three|react|react-dom|zod|zustand|next)(?:\/|$)|@pascal-app\/|node:|bun:)/,
)
if (docsHits.length > 0) {
  console.error(`./docs (${docsEntry}) must remain pure framework-free TypeScript:`)
  for (const hit of docsHits) console.error(`  ${hit.importer} -> ${hit.specifier}`)
  process.exit(1)
}

const ingestHits = await checkForbidden(
  ingestEntry,
  /^(?:(?:three|react|react-dom|zod|zustand|next)(?:\/|$)|@pascal-app\/|node:|bun:)/,
)
if (ingestHits.length > 0) {
  console.error(`./ingest (${ingestEntry}) must remain pure framework-free TypeScript:`)
  for (const hit of ingestHits) console.error(`  ${hit.importer} -> ${hit.specifier}`)
  process.exit(1)
}

const agentToolsHits = await checkForbidden(
  agentToolsEntry,
  /^(?:(?:three|react|react-dom|zustand|next)(?:\/|$)|@pascal-app\/(?:viewer|editor)(?:\/|$)|node:|bun:)/,
)
if (agentToolsHits.length > 0) {
  console.error(`./agent-tools (${agentToolsEntry}) violates Zod-only contract purity:`)
  for (const hit of agentToolsHits) console.error(`  ${hit.importer} -> ${hit.specifier}`)
  process.exit(1)
}

const agentOperationsHits = await checkForbidden(
  agentOperationsEntry,
  /^(?:(?:three|react|react-dom|zustand|next)(?:\/|$)|@pascal-app\/(?:viewer|editor)(?:\/|$)|node:|bun:)/,
)
if (agentOperationsHits.length > 0) {
  console.error(`./agent-operations (${agentOperationsEntry}) violates headless MCP/runtime purity:`)
  for (const hit of agentOperationsHits) console.error(`  ${hit.importer} -> ${hit.specifier}`)
  process.exit(1)
}

const probeHits = await checkForbidden(rootEntry, /^(?:@pascal-app\/editor|next)(?:\/|$)/)
if (!probeHits.some((hit) => hit.specifier.startsWith('@pascal-app/editor'))) {
  console.error(`Negative probe failed: root entry (${rootEntry}) should reach @pascal-app/editor`)
  process.exit(1)
}

console.log(
  `Entry boundary gates PASSED (6/6): ./render editor-free, ./docs framework-free, ./ingest framework-free, ./agent-tools Zod-pure, ./agent-operations headless-pure, negative probe caught ${probeHits.length} editor import(s) from root.`,
)
