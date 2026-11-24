import { gzipSync, brotliCompressSync } from 'node:zlib'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { build } from 'vite'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const baselinePath = path.join(root, 'docs/performance/bundle-size-baseline.json')
const args = process.argv.slice(2)
const snapshot = args.includes('--snapshot')
const reportPathArg = args.find(arg => arg.startsWith('--json='))?.slice('--json='.length)

function bytes(value) {
  return Buffer.isBuffer(value) ? value : Buffer.from(value)
}

function sizes(value) {
  const body = bytes(value)
  return {
    raw: body.length,
    gzip: gzipSync(body).length,
    brotli: brotliCompressSync(body).length,
  }
}

function relativeModule(id) {
  const normalized = id.replaceAll('\\', '/')
  const packages = normalized.indexOf('/node_modules/')
  if (packages >= 0) return normalized.slice(packages + 1)
  const rootPrefix = `${root.replaceAll('\\', '/')}/`
  return normalized.startsWith(rootPrefix) ? normalized.slice(rootPrefix.length) : normalized
}

function closureFor(start, byFile) {
  const visited = new Set()
  const visit = file => {
    if (visited.has(file)) return
    visited.add(file)
    for (const imported of byFile.get(file)?.imports ?? []) visit(imported)
  }
  visit(start.file)
  return [...visited].map(file => byFile.get(file)).filter(Boolean)
}

function sum(records, field) {
  return records.reduce((total, record) => total + record[field], 0)
}

let outputReport
const reportPlugin = {
  name: 'forge-performance-report',
  generateBundle: {
    order: 'post',
    handler(_options, bundle) {
      const assetByFile = new Map()
      for (const item of Object.values(bundle)) {
        if (item.type === 'asset') assetByFile.set(item.fileName, sizes(item.source))
      }

      const chunks = Object.values(bundle).filter(item => item.type === 'chunk').map(chunk => {
        const chunkSizes = sizes(chunk.code)
        const css = [...(chunk.viteMetadata?.importedCss ?? [])].map(file => ({
          file,
          ...(assetByFile.get(file) ?? { raw: 0, gzip: 0, brotli: 0 }),
        }))
        const modules = Object.entries(chunk.modules).map(([id, module]) => ({
          id: relativeModule(id),
          rendered: module.renderedLength,
          original: module.originalLength,
        })).sort((a, b) => b.rendered - a.rendered)
        return {
          file: chunk.fileName,
          entry: chunk.isEntry,
          dynamicEntry: chunk.isDynamicEntry,
          imports: chunk.imports,
          dynamicImports: chunk.dynamicImports,
          css,
          ...chunkSizes,
          modules,
        }
      })
      const byFile = new Map(chunks.map(chunk => [chunk.file, chunk]))
      const groupFor = (modulePath, label) => {
        const start = chunks.find(chunk => chunk.modules.some(module => module.id === modulePath))
        if (!start) return null
        const closure = closureFor(start, byFile)
        const js = {
          raw: sum(closure, 'raw'),
          gzip: sum(closure, 'gzip'),
          brotli: sum(closure, 'brotli'),
        }
        const cssFiles = new Map()
        for (const chunk of closure) {
          for (const css of chunk.css) cssFiles.set(css.file, css)
        }
        const css = [...cssFiles.values()]
        return {
          label,
          root: start.file,
          chunks: closure.map(chunk => chunk.file),
          js,
          css: { raw: sum(css, 'raw'), gzip: sum(css, 'gzip'), brotli: sum(css, 'brotli'), files: css },
          topModules: closure.flatMap(chunk => chunk.modules.map(module => ({
            chunk: chunk.file,
            id: module.id,
            rendered: module.rendered,
            original: module.original,
          }))).filter(module => module.rendered > 0).sort((a, b) => b.rendered - a.rendered).slice(0, 12),
        }
      }

      const groups = {
        home: groupFor('src/server-mode/ServerModeWorkspace.tsx', 'home initial route'),
        canvas: groupFor('src/components/canvas/CanvasWorkspace.tsx', 'canvas route'),
        workflow: groupFor('src/server-mode/WorkflowManagement.tsx', 'workflow route'),
        trace: groupFor('src/server-mode/AgentTraceViewer.tsx', 'trace route'),
      }
      const largest = [...chunks].sort((a, b) => b.raw - a.raw)[0]
      outputReport = {
        generatedAt: new Date().toISOString(),
        groups,
        largestChunk: { file: largest.file, raw: largest.raw, gzip: largest.gzip, brotli: largest.brotli },
        chunks: chunks.map(({ file, entry, dynamicEntry, imports, dynamicImports, css, raw, gzip, brotli, modules }) => ({
          file, entry, dynamicEntry, imports, dynamicImports, css, raw, gzip, brotli,
          topModules: modules.filter(module => module.rendered > 0).slice(0, 6),
        })).sort((a, b) => b.raw - a.raw),
      }
    },
  },
}

await build({
  root,
  configFile: path.join(root, 'vite.config.ts'),
  plugins: [reportPlugin],
  build: { write: false },
  logLevel: 'silent',
})

if (!outputReport) throw new Error('Vite did not produce a bundle report')

const baseline = snapshot ? null : await readFile(baselinePath, 'utf8').then(JSON.parse).catch(() => null)
const warnings = []
if (outputReport.largestChunk.raw > 500_000) {
  warnings.push(`Largest JS chunk is ${(outputReport.largestChunk.raw / 1000).toFixed(1)} kB (Vite warning level: 500 kB).`)
}
if (baseline) {
  for (const key of ['home', 'canvas', 'workflow']) {
    const current = outputReport.groups[key]
    const previous = baseline.groups?.[key]
    if (!current || !previous) continue
    for (const type of ['js', 'css']) {
      const currentBytes = current[type].gzip
      const previousBytes = previous[type].gzip
      if (previousBytes > 0 && currentBytes > previousBytes * 1.05) {
        warnings.push(`${current.label} ${type} gzip grew ${(100 * (currentBytes / previousBytes - 1)).toFixed(1)}% (${currentBytes} B vs ${previousBytes} B baseline).`)
      }
    }
  }
}

if (snapshot) {
  const snapshotData = {
    schemaVersion: 1,
    sourceCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
    generatedAt: outputReport.generatedAt,
    largestChunk: outputReport.largestChunk,
    groups: Object.fromEntries(Object.entries(outputReport.groups).map(([key, group]) => [key, group && {
      root: group.root,
      js: group.js,
      css: { raw: group.css.raw, gzip: group.css.gzip, brotli: group.css.brotli },
    }])),
  }
  await mkdir(path.dirname(baselinePath), { recursive: true })
  await writeFile(baselinePath, `${JSON.stringify(snapshotData, null, 2)}\n`)
}

if (reportPathArg) {
  const reportPath = path.resolve(root, reportPathArg)
  await mkdir(path.dirname(reportPath), { recursive: true })
  await writeFile(reportPath, `${JSON.stringify(outputReport, null, 2)}\n`)
}

for (const key of ['home', 'canvas', 'workflow', 'trace']) {
  const group = outputReport.groups[key]
  if (!group) continue
  console.log(`${group.label}: JS ${group.js.raw} B / gzip ${group.js.gzip} B / Brotli ${group.js.brotli} B; CSS ${group.css.raw} B / gzip ${group.css.gzip} B / Brotli ${group.css.brotli} B`)
  console.log(`  chunks: ${group.chunks.join(', ')}`)
  for (const module of group.topModules.slice(0, 5)) {
    console.log(`  ${module.rendered.toString().padStart(7)} B  ${module.id}`)
  }
}
console.log(`largest JS chunk: ${outputReport.largestChunk.file} (${outputReport.largestChunk.raw} B raw, ${outputReport.largestChunk.gzip} B gzip)`)
console.log(`total emitted chunks: ${outputReport.chunks.length}`)
if (snapshot) console.log(`baseline updated: ${path.relative(root, baselinePath)}`)
if (reportPathArg) console.log(`report written: ${reportPathArg}`)
for (const warning of warnings) console.warn(`WARN ${warning}`)
