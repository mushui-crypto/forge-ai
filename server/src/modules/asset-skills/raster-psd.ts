import sharp from 'sharp'

type RasterLayer = {name:string;input:Buffer;left:number;top:number}

function integer(value:number, size:2|4) {
  const bytes=Buffer.alloc(size)
  if(size===2)bytes.writeInt16BE(value)
  else bytes.writeUInt32BE(value)
  return bytes
}

function section(content:Buffer) {
  return Buffer.concat([integer(content.length,4),content])
}

/** PSD version 1 with uncompressed RGBA raster layers. Input layers are ordered bottom to top. */
export async function rasterPsd(width:number,height:number,layers:readonly RasterLayer[],merged:Buffer) {
  const header=Buffer.alloc(26)
  header.write('8BPS')
  header.writeUInt16BE(1,4)
  header.writeUInt16BE(4,12)
  header.writeUInt32BE(height,14)
  header.writeUInt32BE(width,18)
  header.writeUInt16BE(8,22)
  header.writeUInt16BE(3,24)
  const records:Buffer[]=[]
  const channels:Buffer[]=[]
  for(const layer of layers){
    const {data,info}=await sharp(layer.input).ensureAlpha().raw().toBuffer({resolveWithObject:true})
    const n=info.width*info.height
    const ascii=Buffer.from(layer.name.replace(/[^\x20-\x7e]/g,'_')).subarray(0,255)
    const pascal=Buffer.alloc(Math.ceil((ascii.length+1)/4)*4)
    pascal[0]=ascii.length
    ascii.copy(pascal,1)
    const title=Buffer.from(layer.name,'utf16le').swap16()
    const unicode=Buffer.concat([integer(title.length/2,4),title])
    const additional=Buffer.concat([Buffer.from('8BIMluni'),section(unicode)])
    const extras=section(Buffer.concat([Buffer.alloc(8),pascal,additional]))
    records.push(Buffer.concat([
      integer(layer.top,4),integer(layer.left,4),integer(layer.top+info.height,4),integer(layer.left+info.width,4),
      integer(4,2),...([0,1,2,-1].map(id=>Buffer.concat([integer(id,2),integer(n+2,4)]))),
      Buffer.from('8BIMnorm'),Buffer.from([255,0,0,0]),extras,
    ]))
    for(let channel=0;channel<4;channel++){
      const plane=Buffer.alloc(n+2)
      for(let i=0;i<n;i++)plane[i+2]=data[i*4+channel]
      channels.push(plane)
    }
  }
  const layerInfo=Buffer.concat([integer(-layers.length,2),...records,...channels])
  const layerMask=section(Buffer.concat([section(layerInfo),Buffer.alloc(4)]))
  const composite=await sharp(merged).ensureAlpha().raw().toBuffer()
  const planar=Buffer.alloc(composite.length+2)
  const size=width*height
  for(let i=0;i<size;i++)for(let channel=0;channel<4;channel++)planar[2+channel*size+i]=composite[4*i+channel]
  return Buffer.concat([header,Buffer.alloc(8),layerMask,planar])
}
