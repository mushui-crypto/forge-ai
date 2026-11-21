import {crc32} from 'node:zlib'
import sharp from 'sharp'
import {pipeline} from 'node:stream/promises'
sharp.cache(false)
sharp.concurrency(1)
const chunks=[]
let inputSize=0
process.stdin.on('data',chunk=>{
  inputSize+=chunk.length
  if(inputSize>50*1024*1024)process.exit(2)
  chunks.push(chunk)
})
const pngSignature=Buffer.from([137,80,78,71,13,10,26,10])

// sharp can finish decoding pixels before consuming the IEND checksum.
function validatePng(bytes){
  let offset=pngSignature.length
  let seenPalette=false, seenData=false, dataEnded=false
  const colorType=bytes[25]
  while(offset+12<=bytes.length){
    const size=bytes.readUInt32BE(offset)
    if(size>bytes.length-offset-12)throw Error('truncated PNG chunk')
    const end=offset+8+size
    const type=bytes.toString('latin1',offset+4,offset+8)
    if(!/^[A-Za-z]{2}[A-Z][A-Za-z]$/.test(type))throw Error('invalid PNG chunk type')
    if(crc32(bytes.subarray(offset+4,end))!==bytes.readUInt32BE(end))throw Error('invalid PNG CRC')
    if(offset===8 ? type!=='IHDR'||size!==13 : type==='IHDR')throw Error('invalid PNG header order')
    if(type==='PLTE'){
      if(seenPalette||seenData||!size||size%3||size>768||colorType===0||colorType===4)throw Error('invalid PNG palette')
      seenPalette=true
    }
    if(type==='IDAT'){
      if(dataEnded||(colorType===3&&!seenPalette))throw Error('invalid PNG data order')
      seenData=true
    }else if(seenData){
      dataEnded=true
    }
    if(type==='IEND'){
      if(size||!seenData||end+4!==bytes.length)throw Error('invalid PNG ending')
      return
    }
    offset=end+4
  }
  throw Error('missing PNG end')
}

process.stdin.on('end',async()=>{
  try{
    const input=Buffer.concat(chunks,inputSize)
    chunks.length=0
    const png=input.subarray(0,8).equals(pngSignature)
    if(png)validatePng(input)
    const image=sharp(input,{limitInputPixels:40000000,failOn:'warning',sequentialRead:true})
    const m=await image.metadata()
    if(m.format!==(png?'png':process.argv.includes('--webp-input')?'webp':'jpeg')||!m.width||!m.height||Math.max(m.width,m.height)>16384||(m.pages??1)!==1)throw Error('invalid image')
    const crop = process.argv.indexOf('--crop')
    if (crop !== -1) {
      const [width, height] = process.argv.slice(crop + 1, crop + 3).map(Number)
      if (![width, height].every(side => Number.isInteger(side) && side > 0 && side <= 4096)) throw Error('invalid crop size')
      await pipeline(image.rotate().resize(width,height,{fit:'cover'}).png(),process.stdout)
      return
    }
    let decoded=0
    const pixels=image.toColourspace('srgb').raw()
    if(process.env.FORGE_C02_04B_EXTERNAL_DEADLINE!=='1')pixels.timeout({seconds:9})
    for await(const chunk of pixels){decoded+=chunk.length;if(decoded>160000000)throw Error('decode budget')}
    const thumbnail=process.argv.includes('--thumbnail')
      ? (await sharp(input,{limitInputPixels:40000000,failOn:'warning'})
        .rotate().resize(160,120,{fit:'inside',withoutEnlargement:true}).webp({quality:72}).toBuffer()).toString('base64')
      : undefined
    process.stdout.write(JSON.stringify({width:m.width,height:m.height,mediaType:`image/${m.format}`,thumbnail}))
  }catch{process.exitCode=2}
})
