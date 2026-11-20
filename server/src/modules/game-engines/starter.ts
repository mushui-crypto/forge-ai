import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { zip } from '../../../../src/services/export/file-builder.ts'
import type { GameEngine, GameEngineId } from '../../../../src/game-engines/catalog.ts'

const templateRoot = fileURLToPath(new URL('../../../game-engine-templates/', import.meta.url))
const sourceEntries: Record<GameEngineId, ReadonlySet<string>> = {
  godot: new Set(['project.godot', 'export_presets.cfg', 'main.tscn', 'part.tscn', 'main.gd', 'main.gd.uid', 'player.gd', 'player.gd.uid', 'README.md']),
  phaser: new Set(['package.json', 'package-lock.json', 'index.html', 'src', 'README.md']),
  cocos: new Set(['package.json', 'tsconfig.json', 'assets', 'settings', 'README.md']),
}

type StarterFile = { path: string; bytes: Uint8Array<ArrayBuffer> }

async function readEntries(directory: string, prefix: string, allowed?: ReadonlySet<string>): Promise<StarterFile[]> {
  const entries = await readdir(directory, { withFileTypes: true })
  const files: StarterFile[] = []
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith('.') || (allowed && !allowed.has(entry.name))) continue
    const path = `${prefix}${entry.name}`
    if (entry.isDirectory()) files.push(...await readEntries(join(directory, entry.name), `${path}/`))
    else if (entry.isFile()) files.push({ path, bytes: await readFile(join(directory, entry.name)) })
    else throw new Error(`Unsupported starter file: ${path}`)
  }
  return files
}

export async function readGameStarter(engine: GameEngine): Promise<StarterFile[]> {
  const files = await readEntries(join(templateRoot, engine.id), '', sourceEntries[engine.id])
  if (!files.some(file => file.path === engine.projectFile)) {
    throw new Error(`Starter ${engine.id} is missing ${engine.projectFile}`)
  }
  const manifest = JSON.stringify({ schemaVersion: 1, engine: engine.id, target: engine.target, templateRevision: 1 }, null, 2)
  return [...files, { path: 'forge-game.json', bytes: new TextEncoder().encode(`${manifest}\n`) }]
}

export async function gameStarterArchive(engine: GameEngine): Promise<{ bytes: Buffer; fileName: string }> {
  const files = await readGameStarter(engine)
  const archive = await zip(files.map(file => ({ path: file.path, bytes: new Blob([file.bytes]) })))
  return { bytes: Buffer.from(await archive.arrayBuffer()), fileName: `forge-${engine.id}-starter.zip` }
}
