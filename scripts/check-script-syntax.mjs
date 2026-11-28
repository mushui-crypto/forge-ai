// Parse scripts without importing them or starting their fixtures/services.
import { readdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

export async function scriptFiles(directory) {
  const files = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const filename = path.join(directory, entry.name)
    if (entry.isDirectory()) files.push(...await scriptFiles(filename))
    else if (entry.name.endsWith('.mjs')) {
      if (!entry.isFile()) throw new Error(`Expected a regular script file: ${filename}`)
      files.push(filename)
    }
  }
  return files.sort()
}

export async function checkScriptSyntax(directory) {
  const files = await scriptFiles(directory)
  if (!files.length) throw new Error(`No .mjs scripts found in ${directory}`)
  const failures = []
  for (const filename of files) {
    const result = spawnSync(process.execPath, ['--check', filename], { encoding: 'utf8' })
    if (result.error || result.status !== 0) {
      failures.push({ filename, diagnostic: result.error?.message || result.stderr || `Node exited with ${result.status} (${result.signal})` })
    }
  }
  return { checked: files.length, failures }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = await checkScriptSyntax(fileURLToPath(new URL('.', import.meta.url)))
    for (const failure of result.failures) console.error(`${failure.filename}\n${failure.diagnostic}`)
    console.log(`Script syntax: ${result.checked} checked, ${result.failures.length} failed`)
    process.exitCode = result.failures.length ? 1 : 0
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
