/** Small uncompressed ZIP writer. ZIP64 is deliberately unsupported. */
export const EXPORT_MAX_BYTES=128*1024*1024
export const EXPORT_MAX_ENTRIES=1000
const encoder=new TextEncoder()
export async function digest(bytes:Blob):Promise<string>{return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await bytes.arrayBuffer())),v=>v.toString(16).padStart(2,'0')).join('')}
export function safeName(name:string|null,id:string,mime:string|null):string{
 const extensions:Record<string,string>={'image/png':'.png','image/jpeg':'.jpg','image/webp':'.webp','image/svg+xml':'.svg','image/gif':'.gif','application/json':'.json','text/plain':'.txt'}
 const clean=name?.split(/[/\\]/).at(-1)?.split('').filter(c=>c.charCodeAt(0)>=32&&c.charCodeAt(0)!==127).join('').trim()
 return clean&&clean!=='.'&&clean!=='..'?clean:id+(extensions[mime??'']??'.bin')
}
function crc32(bytes:Uint8Array){let crc=0xffffffff;for(const byte of bytes){crc^=byte;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0)}return (crc^0xffffffff)>>>0}
function header(size:number){const bytes=new Uint8Array(size),view=new DataView(bytes.buffer);return {bytes,view}}
export async function zip(entries:{path:string;bytes:Blob}[]):Promise<Blob>{
 if(entries.length>EXPORT_MAX_ENTRIES||entries.reduce((s,e)=>s+e.bytes.size,0)>EXPORT_MAX_BYTES)throw Error('导出超过 1000 个文件或 128 MiB 上限。')
 const parts:BlobPart[]=[],central:BlobPart[]=[];let offset=0,centralSize=0
 for(const entry of entries){
  const name=encoder.encode(entry.path);if(name.length>65535)throw Error('导出文件名过长。')
  const bytes=new Uint8Array(await entry.bytes.arrayBuffer()),crc=crc32(bytes),h=header(30)
  h.view.setUint32(0,0x04034b50,true);h.view.setUint16(4,20,true);h.view.setUint16(6,0x800,true);h.view.setUint16(12,33,true);h.view.setUint32(14,crc,true);h.view.setUint32(18,bytes.length,true);h.view.setUint32(22,bytes.length,true);h.view.setUint16(26,name.length,true)
  parts.push(h.bytes,name,entry.bytes)
  const c=header(46);c.view.setUint32(0,0x02014b50,true);c.view.setUint16(4,20,true);c.view.setUint16(6,20,true);c.view.setUint16(8,0x800,true);c.view.setUint16(14,33,true);c.view.setUint32(16,crc,true);c.view.setUint32(20,bytes.length,true);c.view.setUint32(24,bytes.length,true);c.view.setUint16(28,name.length,true);c.view.setUint32(42,offset,true)
  central.push(c.bytes,name);centralSize+=46+name.length;offset+=30+name.length+bytes.length
 }
 const end=header(22);end.view.setUint32(0,0x06054b50,true);end.view.setUint16(8,entries.length,true);end.view.setUint16(10,entries.length,true);end.view.setUint32(12,centralSize,true);end.view.setUint32(16,offset,true)
 return new Blob([...parts,...central,end.bytes],{type:'application/zip'})
}
