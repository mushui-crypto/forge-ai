import assert from 'node:assert/strict'
import test from 'node:test'
import {spawnSync} from 'node:child_process'
import {digest, safeName, zip, EXPORT_MAX_BYTES, EXPORT_MAX_ENTRIES} from '../src/shared/export-file-builder.ts'

// Frozen from 031225c; independently decoded by Python zipfile below. CRC32's
// standard check vector 123456789 is CBF43926 (ISO-HDLC), not a writer-derived oracle.
const golden='504b0304140000080000000021002639f4cb090000000900000006000000c3a92e747874313233343536373839504b03041400000800000000210000000000000000000000000003000000e7a9ba504b01021400140000080000000021002639f4cb0900000009000000060000000000000000000000000000000000c3a92e747874504b010214001400000800000000210000000000000000000000000003000000000000000000000000002d000000e7a9ba504b05060000000002000200650000004e0000000000'
test('frozen ZIP bytes, order, UTF8, CRC, local offsets and central directory',async()=>{
  const result=await zip([{path:'é.txt',bytes:new Blob(['123456789'])},{path:'空',bytes:new Blob([])}])
  assert.equal(result.type,'application/zip')
  const bytes=Buffer.from(await result.arrayBuffer())
  assert.equal(bytes.toString('hex'),golden)
  const decoded=spawnSync('python3',['-c',`import sys,io,zipfile,json
z=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read()))
assert z.testzip() is None
assert z.namelist()==['é.txt','空']
a,b=z.infolist()
assert [a.flag_bits,b.flag_bits]==[2048,2048]
assert [a.CRC,b.CRC]==[0xcbf43926,0]
assert [a.header_offset,b.header_offset]==[0,45]
assert [a.compress_type,b.compress_type]==[0,0]
assert a.date_time==(1980,1,1,0,0,0)
assert z.read(a)==b'123456789' and z.read(b)==b''
print('ok')`],{input:bytes,encoding:'utf8'})
  assert.equal(decoded.status,0,decoded.stderr)
  assert.equal(decoded.stdout.trim(),'ok')
  assert.equal(bytes.readUInt32LE(78),0x02014b50)
  assert.equal(bytes.readUInt32LE(130),0x02014b50)
  assert.equal(bytes.readUInt32LE(179),0x06054b50)
  assert.equal(bytes.readUInt32LE(191),101)
  assert.equal(bytes.readUInt32LE(195),78)
  assert.equal(Buffer.from(await (await zip([])).arrayBuffer()).toString('hex'),'504b0506000000000000000000000000000000000000')
  const ascii=Buffer.from(await (await zip([{path:'a',bytes:new Blob(['x'])},{path:'a',bytes:new Blob([])}])).arrayBuffer())
  assert.equal(ascii.readUInt16LE(6),0x800) // Even ASCII names have the UTF8 bit.
  assert.equal(ascii.readUInt16LE(ascii.length-14),2) // Duplicate names remain allowed.
})

test('inclusive entry, payload and UTF8 name limits preserve exact rejection text',async()=>{
  assert.equal(EXPORT_MAX_BYTES,134217728)
  assert.equal(EXPORT_MAX_ENTRIES,1000)
  const empty={path:'e',bytes:new Blob([])}
  const max=await zip(Array(1000).fill(empty))
  assert.equal(new DataView(await max.arrayBuffer()).getUint16(max.size-14,true),1000)
  const quota={message:'导出超过 1000 个文件或 128 MiB 上限。'}
  await assert.rejects(zip(Array(1001).fill(empty)),quota)
  await assert.rejects(zip([{path:'e',bytes:new Blob([new Uint8Array(EXPORT_MAX_BYTES+1)])}]),quota)
  const payload=new Blob([new Uint8Array(EXPORT_MAX_BYTES)])
  assert.equal((await zip([{path:'e',bytes:payload}])).size,EXPORT_MAX_BYTES+100)
  // Total is checked before reading payload, including split entry totals.
  await assert.rejects(zip([{path:'e',bytes:payload},{path:'x',bytes:new Blob(['x'])}]),quota)
  const name='空'.repeat(21845) // 65535 UTF8 bytes; UTF16 length alone is insufficient.
  assert.equal((await zip([{path:name,bytes:new Blob([])}])).size,30+65535+46+65535+22)
  await assert.rejects(zip([{path:name+'a',bytes:new Blob([])}]),{message:'导出文件名过长。'})
})

test('safeName basename, controls, dot fallback and MIME mappings stay frozen',()=>{
  assert.equal(safeName(' /a\\b/\u0000 é\u001f\u007f.txt \n','id',null),'é.txt')
  for(const name of [null,'',' ','..','.','a/','\u0000\u007f']){
    for(const [mime,extension] of Object.entries({'image/png':'.png','image/jpeg':'.jpg','image/webp':'.webp','image/svg+xml':'.svg','image/gif':'.gif','application/json':'.json','text/plain':'.txt','other/type':'.bin'}))assert.equal(safeName(name,'id',mime),'id'+extension)
    assert.equal(safeName(name,'id',null),'id.bin')
  }
  assert.equal(safeName('资料.unknown','id','image/png'),'资料.unknown')
  assert.equal(safeName('a\u0080.txt','id',null),'a\u0080.txt')
})

test('SHA256 known NIST empty and abc vectors',async()=>{
  assert.equal(await digest(new Blob([])),'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
  assert.equal(await digest(new Blob(['abc'])),'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
})

test('payload read failures propagate without changing the caller error',async()=>{
  const error=new Error('read failed')
  class Unreadable extends Blob {async arrayBuffer(){throw error}}
  const bytes=new Unreadable(['x'])
  await assert.rejects(zip([{path:'x',bytes}]),actual=>actual===error)
  await assert.rejects(digest(bytes),actual=>actual===error)
})
