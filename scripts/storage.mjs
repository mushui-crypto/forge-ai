import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..')
const operation=process.argv[2]
if(!['up','down','status'].includes(operation??'')){console.error('Usage: node scripts/storage.mjs up|down|status');process.exit(2)}
const args=operation==='up'?['up','-d','rustfs-storage-test']:operation==='down'?['stop','rustfs-storage-test']:['ps']
const result=spawnSync('docker',['compose','-f','docker-compose.storage-test.yml',...args],{cwd:root,stdio:'inherit'})
if(result.error)throw result.error
process.exitCode=result.status??1
