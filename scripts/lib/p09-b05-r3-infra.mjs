// Explicitly imported only by the isolated R3 acceptance entry point.
import assert from 'node:assert/strict'
import net from 'node:net'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'
const execute = promisify(execFile)
export async function docker(...args) { return (await execute('docker', args, { timeout: 60000, maxBuffer: 1024 * 1024 })).stdout.trim() }
export async function until(fn, label, ms = 15000) {
  const end = Date.now() + ms
  let last
  while (Date.now() < end) { try { const v = await fn(); if (v) return v } catch (e) { last = e } await delay(40) }
  throw new Error(`${label} timed out${last ? ` (${last.name}: ${last.code ?? ''})` : ''}`)
}
export async function ownedContainer(run, kind, image, port, env, command = []) {
  const name = `forge-r3-${run}-${kind}`
  const reservation = net.createServer()
  await new Promise(r => reservation.listen(0, '127.0.0.1', r))
  const hostPort = reservation.address().port
  await new Promise(r => reservation.close(r))
  const id = await docker('run', '-d', '--name', name, '--label', `forge.r3.run=${run}`, '--label', 'forge.r3.test=true', '-p', `127.0.0.1:${hostPort}:${port}`, ...Object.entries(env).flatMap(([k,v]) => ['-e', `${k}=${v}`]), image, ...command)
  async function verify() {
    const item = JSON.parse(await docker('inspect', id))[0]
    assert.equal(item.Id, id); assert.equal(item.Config.Labels['forge.r3.run'], run); assert.equal(item.Name, `/${name}`)
    return item
  }
  const item = await verify(), binding = item.NetworkSettings.Ports[`${port}/tcp`][0]
  assert.equal(binding.HostIp, '127.0.0.1')
  return { id, name, imageId: item.Image, port: Number(binding.HostPort), async action(action) { assert.ok(['stop', 'start', 'kill'].includes(action)); await verify(); return docker(action, ...(action === 'stop' ? ['-t','2'] : []), id) }, async remove() { await verify(); await docker('rm','-f','-v',id); assert.equal(await docker('ps','-aq','--filter',`id=${id}`), '') } }
}
// PostgreSQL wire proxy: forwards real SQL unchanged. A one-shot fault either cuts
// before a selected frontend message or withholds its entire response until ReadyForQuery.
// The latter creates a real lost COMMIT acknowledgement, not a Repository mock error.
export async function pgProxy(targetPort) {
  const sockets = new Set(), events = []
  let blocked = false, armed = null
  const server = net.createServer(client => {
    if (blocked) { client.destroy(); return }
    const upstream = net.connect(targetPort, '127.0.0.1')
    const pair = { client, upstream }; sockets.add(pair)
    let startup = true, input = Buffer.alloc(0), output = Buffer.alloc(0), suppress = false, selected, waitCommit = false
    const destroy = () => { client.destroy(); upstream.destroy(); sockets.delete(pair) }
    client.on('error', destroy); upstream.on('error', destroy); client.on('close', destroy); upstream.on('close', destroy)
    const cut = () => { blocked = true; events.push({ at: new Date().toISOString(), mode: selected.mode, tag: selected.tag, sql: selected.sql }); for (const p of [...sockets]) { p.client.destroy(); p.upstream.destroy() } }
    client.on('data', chunk => {
      input = Buffer.concat([input, chunk])
      while (input.length >= (startup ? 4 : 5)) {
        const length = startup ? input.readInt32BE(0) : input.readInt32BE(1) + 1
        if (input.length < length) return
        const packet = input.subarray(0, length); input = input.subarray(length)
        if (startup) { startup = false; upstream.write(packet); continue }
        const type = String.fromCharCode(packet[0]); let sql = ''
        if (type === 'Q') sql = packet.subarray(5, -1).toString()
        if (type === 'P') { const end = packet.indexOf(0,5); const endSql = packet.indexOf(0,end+1); sql = packet.subarray(end+1,endSql).toString() }
        if (waitCommit && /^COMMIT$/i.test(sql.trim())) { suppress = true; waitCommit = false }
        if (armed && sql && armed.match(sql)) {
          selected = { ...armed, sql: sql.slice(0,160) }; armed = null
          if (selected.mode === 'before') { cut(); return }
          if (selected.mode === 'commit') waitCommit = true
          else suppress = true
        }
        upstream.write(packet)
      }
    })
    upstream.on('data', chunk => {
      output = Buffer.concat([output,chunk])
      while (output.length >= 5) {
        const length = output.readInt32BE(1)+1
        if (output.length < length) return
        const packet = output.subarray(0,length); output = output.subarray(length)
        if (suppress) { if (packet[0] === 90) { cut(); return } }
        else client.write(packet)
      }
    })
  })
  await new Promise(r => server.listen(0,'127.0.0.1',r))
  return { port: server.address().port, events, arm(match, mode, tag) { assert.ok(!armed); armed = { match,mode,tag } }, cut(tag) { blocked = true; events.push({at:new Date().toISOString(),mode:'all-sockets',tag}); for(const p of sockets){p.client.destroy();p.upstream.destroy()} }, restore() { blocked = false; armed = null }, async close() { for(const p of sockets){p.client.destroy();p.upstream.destroy()} await new Promise(r=>server.close(r)) } }
}
