import { spawnSync } from 'node:child_process'
import { cp, lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { findGameEngine, gameEngines } from '../src/game-engines/catalog.ts'
import { readGameStarter } from '../server/src/modules/game-engines/starter.ts'

const usage = `npm run game:engine -- list
npm run game:engine -- init <godot|phaser|cocos> <new-project-dir>
npm run game:engine -- build <godot|phaser|cocos> <project-dir> <new-output-dir>`

const generatedDirectories = new Set(['.git', '.godot', 'node_modules', 'dist', 'build', 'library', 'local', 'profiles', 'temp'])

async function createDirectory(destination, populate) {
  await mkdir(destination)
  try {
    await populate(destination)
  } catch (error) {
    await rm(destination, { recursive: true, force: true })
    throw error
  }
}

function run(program, args, cwd, expectedStatus = 0) {
  const result = spawnSync(program, args, { cwd, stdio: 'inherit' })
  if (result.error?.code === 'ENOENT') throw new Error(`找不到构建工具 ${program}，请先安装并配置对应可执行文件。`)
  if (result.error) throw result.error
  if (result.status !== expectedStatus) throw new Error(`${program} 构建失败（${result.signal ?? result.status}）。`)
}

async function assertFiles(root, names) {
  for (const name of names) {
    const file = await lstat(join(root, name)).catch(error => {
      if (error.code === 'ENOENT') throw new Error(`缺少 ${name}，请检查所选引擎和项目路径。`)
      throw error
    })
    if (!file.isFile() || file.size === 0) throw new Error(`${name} 必须是非空普通文件。`)
  }
}

async function build(engine, source, stage) {
  if (engine.id === 'phaser') {
    await assertFiles(source, ['package-lock.json'])
    const npm = process.env.npm_execpath
    if (!npm) throw new Error('请通过 npm run game:engine 调用 Phaser 构建。')
    run(process.execPath, [npm, 'ci'], source)
    run(process.execPath, [npm, 'run', 'build'], source)
    const output = join(source, 'dist')
    await assertFiles(output, ['index.html'])
    return output
  }

  if (engine.id === 'godot') {
    await assertFiles(source, ['export_presets.cfg'])
    const output = join(stage, 'web')
    await mkdir(output)
    const godot = process.env.FORGE_GODOT_BIN || 'godot'
    run(godot, ['--headless', '--path', source, '--export-release', 'Web', join(output, 'index.html')], source)
    await assertFiles(output, ['index.html', 'index.pck', 'index.wasm'])
    return output
  }

  const cocos = process.env.FORGE_COCOS_BIN
  if (!cocos || !isAbsolute(cocos)) throw new Error('请将 FORGE_COCOS_BIN 设为 Cocos Creator 3.8 可执行文件的绝对路径。')
  const appid = process.env.FORGE_WECHAT_APP_ID || 'wx6ac3f5090a6b99c5'
  if (!/^wx[0-9a-f]{16}$/i.test(appid)) throw new Error('FORGE_WECHAT_APP_ID 格式无效。')
  const scenePath = join(source, 'assets', 'Main.scene.meta')
  const { uuid: startScene } = JSON.parse(await readFile(scenePath, 'utf8'))
  if (typeof startScene !== 'string' || !/^[0-9a-f-]{36}$/i.test(startScene)) throw new Error('Cocos 主场景缺少有效的 UUID。')
  const output = join(source, 'build', 'wechatgame')
  const config = join(stage, 'cocos-build.json')
  await writeFile(config, JSON.stringify({
    name: 'Forge Relay',
    platform: 'wechatgame',
    buildPath: 'project://build',
    outputName: 'wechatgame',
    startScene,
    debug: false,
    packages: { wechatgame: { appid, orientation: 'portrait' } },
  }))
  // Cocos Creator 3.8 uses exit code 36 for a successful CLI build.
  run(cocos, ['--project', source, '--build', `platform=wechatgame;configPath=${config}`], source, 36)
  await assertFiles(output, ['game.js', 'game.json', 'project.config.json'])
  return output
}

async function main(args) {
  const [command, id, sourcePath, outputPath] = args
  if (command === 'list' && args.length === 1) {
    console.log(JSON.stringify(gameEngines, null, 2))
    return
  }
  const engine = id && findGameEngine(id)
  if (!engine || !sourcePath || !(['init', 'build'].includes(command)) || args.length !== (command === 'init' ? 3 : 4)) {
    throw new Error(usage)
  }
  if (command === 'init') {
    const files = await readGameStarter(engine)
    const destination = resolve(sourcePath)
    await createDirectory(destination, async directory => {
      for (const file of files) {
        const path = join(directory, file.path)
        await mkdir(dirname(path), { recursive: true })
        await writeFile(path, file.bytes)
      }
    })
    console.log(destination)
    return
  }

  const source = await realpath(sourcePath)
  const destination = resolve(outputPath)
  await assertFiles(source, [engine.projectFile])
  const stage = await realpath(await mkdtemp(join(tmpdir(), 'forge-game-')))
  try {
    const workspace = join(stage, 'project')
    await cp(source, workspace, { recursive: true, filter: async path => {
      const topLevel = relative(source, path).split(sep)[0]
      return !generatedDirectories.has(topLevel) && !(await lstat(path)).isSymbolicLink()
    } })
    const output = await build(engine, workspace, stage)
    await createDirectory(destination, directory => cp(output, directory, { recursive: true }))
    console.log(destination)
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}

try {
  await main(process.argv.slice(2))
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
}
