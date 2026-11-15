import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {crc32} from 'node:zlib'
import sharp from 'sharp'
const decoder=process.argv[2] ?? 'server/src/modules/workflow-runtime/image-decode.mjs'
const image=sharp({create:{width:2,height:3,channels:3,background:'red'}})
const png=await image.clone().png().toBuffer()
const jpeg=await image.clone().jpeg().toBuffer()
const chunks=[]
for(let i=8;i<png.length;){
  const end=i+12+png.readUInt32BE(i)
  chunks.push(png.subarray(i,end))
  i=end
}
const name=c=>c.toString('ascii',4,8)
const idat=chunks.find(c=>name(c)==='IDAT')
const make=parts=>Buffer.concat([png.subarray(0,8),...parts])
const text=Buffer.from('Note\0valid ancillary chunk')
const ancillary=Buffer.alloc(text.length+12)
ancillary.writeUInt32BE(text.length)
ancillary.write('tEXt',4)
text.copy(ancillary,8)
ancillary.writeUInt32BE(crc32(ancillary.subarray(4,-4)),ancillary.length-4)
const cases=[
  ['normal PNG',png,true,'valid complete PNG'],
  ['normal JPEG',jpeg,true,'valid complete JPEG'],
  ['valid ancillary',make([chunks[0],ancillary,...chunks.slice(1)]),true,'well-formed ancillary chunk is permitted'],
  ['illegal order',make([idat,...chunks.filter(c=>c!==idat)]),false,'IHDR must be first'],
  ['truncated chunk',png.subarray(0,-2),false,'missing checksum bytes'],
  ['trailing bytes',Buffer.concat([png,Buffer.from([0])]),false,'IEND must terminate the input'],
]
for(const type of ['IEND','IDAT','IHDR']){
  const broken=chunks.map(c=>{
    if(name(c)!==type)return c
    const copy=Buffer.from(c)
    copy[copy.length-1]^=1
    return copy
  })
  cases.push([type+' CRC',make(broken),false,'chunk checksum differs'])
}
let failures=0
for(const [input,bytes,accept,basis] of cases){
  const result=spawnSync(process.execPath,[decoder],{input:bytes,timeout:5000})
  const pass=accept ? result.status===0 && JSON.parse(result.stdout).width===2 :
    result.status===2 && result.stdout.length===0
  console.log(JSON.stringify({input,basis,expected:accept?'accept':'reject',exit:result.status,stdout:result.stdout.toString(),pass}))
  if(!pass)failures++
}
assert.equal(failures,0)
