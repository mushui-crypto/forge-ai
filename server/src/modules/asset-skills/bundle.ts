import {createHash} from 'node:crypto'
import sharp from 'sharp'
import {maxPixels,directions} from './contract.ts'

/** Asset Workers use FORGE's uncompressed ZIP writer. Read entries without touching the filesystem. */
export function readBundle(bundle: Buffer) {
  const entries = new Map<string, Buffer>()
  let offset = 0
  while (offset+30 <= bundle.length && bundle.readUInt32LE(offset)===0x04034b50) {
    if (entries.size>=256 || bundle.readUInt16LE(offset+6)!==0x800 || bundle.readUInt16LE(offset+8)!==0)
      throw Error('ASSET_BUNDLE_FORMAT')
    const size=bundle.readUInt32LE(offset+18), nameSize=bundle.readUInt16LE(offset+26)
    const nameOffset=offset+30, start=nameOffset+nameSize+bundle.readUInt16LE(offset+28)
    const name=bundle.toString('utf8',nameOffset,nameOffset+nameSize)
    offset=start+size
    if (offset>bundle.length || !/^(?:(?:parts|masks|views|layers)\/)?[a-zA-Z0-9_-]+\.[a-z]+$/.test(name) || entries.has(name))
      throw Error('ASSET_BUNDLE_ENTRY')
    entries.set(name,bundle.subarray(start,offset))
  }
  if (!entries.size || offset+4>bundle.length || bundle.readUInt32LE(offset)!==0x02014b50)
    throw Error('ASSET_BUNDLE_FORMAT')
  return entries
}

export async function readCharacterLayers(bundle: Buffer, width: number, height: number) {
  return readSceneLayers(bundle,width,height,false)
}

export async function readMultiviewLayers(bundle:Buffer,width:number,height:number){
  const entries=readBundle(bundle),views=JSON.parse(entries.get('views.json')?.toString()??'null') as unknown
  if(width%4!==0||height%2!==0||width/4!==height/2||!Array.isArray(views)||views.length!==directions.length)
    throw Error('ASSET_VIEWS_GEOMETRY')
  const cellWidth=width/4,cellHeight=height/2
  const labels:Record<typeof directions[number],string>={front:'正面',front_right:'右前',right:'右侧',back_right:'右后',back:'背面',back_left:'左后',left:'左侧',front_left:'左前'}
  const manifest=JSON.parse(entries.get('manifest.json')?.toString()??'{}')
  const layers=[]
  for(const [index,direction] of directions.entries()){
    const view=views[index] as {direction?:unknown;yaw_deg?:unknown;anchor_px?:{x?:unknown;y?:unknown};keypoints?:unknown;review_status?:unknown;normalized_bounds?:unknown;model_checks?:unknown}|undefined
    const imagePath=`views/${direction}.png`,bytes=entries.get(imagePath),anchor=view?.anchor_px
    if(view?.direction!==direction||!bytes||!anchor||!Number.isInteger(anchor.x)||!Number.isInteger(anchor.y)||
      Number(anchor.x)<0||Number(anchor.y)<0||Number(anchor.x)>=cellWidth||Number(anchor.y)>=cellHeight||
      createHash('sha256').update(bytes).digest('hex')!==manifest.artifacts?.find((artifact:{path:string})=>artifact.path===imagePath)?.sha256)
      throw Error('ASSET_VIEWS_GEOMETRY')
    const metadata=await sharp(bytes,{limitInputPixels:maxPixels}).metadata()
    if(metadata.format!=='png'||!metadata.hasAlpha||metadata.width!==cellWidth||metadata.height!==cellHeight)
      throw Error('ASSET_VIEWS_GEOMETRY')
    const column=index%4,row=Math.floor(index/4)
    layers.push({id:direction,name:labels[direction],direction,yawDeg:index*45,keypoints:view.keypoints??{},
      reviewStatus:view.review_status==='passed'?'passed':'needs_review',normalizedBounds:view.normalized_bounds??null,modelChecks:view.model_checks??{},bytes,
      bounds:{x:column*cellWidth,y:row*cellHeight,width:cellWidth,height:cellHeight},
      pivot:{x:column*cellWidth+Number(anchor.x),y:row*cellHeight+Number(anchor.y)},locked:false})
  }
  return layers
}

export async function readSceneLayers(bundle: Buffer, width: number, height: number, ui: boolean) {
  const entries=readBundle(bundle), data=entries.get(ui?'scene.json':'hierarchy.json')
  if (!data) throw Error('ASSET_LAYER_HIERARCHY')
  const hierarchy=JSON.parse(data.toString())
  if ((ui&&hierarchy.schema_version!=='0.3') || hierarchy.width!==width || hierarchy.height!==height || !Array.isArray(hierarchy.layers) ||
    hierarchy.layers.length<1 || hierarchy.layers.length>64) throw Error('ASSET_LAYER_HIERARCHY')
  const ids=new Set<string>()
  const manifest=JSON.parse(entries.get('manifest.json')?.toString() ?? '{}')
  const layers=[]
  for (const [z,layer] of hierarchy.layers.entries()) {
    const {id,name,pivot_px:pivot}=layer
    const bounds=ui?layer.bounds_px:layer.source_bounds
    if (typeof id!=='string' || !/^[a-z0-9_-]{1,64}$/.test(id) || ids.has(id) ||
        typeof name!=='string' || !name.trim() || name.length>120 || layer.z_index!==z ||
        !bounds || ![bounds.x,bounds.y,bounds.width,bounds.height].every(Number.isSafeInteger) ||
        bounds.x<0 || bounds.y<0 || bounds.width<1 || bounds.height<1 ||
        bounds.x+bounds.width>width || bounds.y+bounds.height>height || !pivot ||
        !Number.isFinite(pivot.x) || !Number.isFinite(pivot.y) || pivot.x<0 || pivot.y<0 || pivot.x>width || pivot.y>height)
      throw Error('ASSET_LAYER_GEOMETRY')
    ids.add(id)
    const path=ui?(z===0?'background.png':`layers/${id}.png`):`parts/${id}.png`
    if(ui&&(layer.image_path!==path || (z===0&&(layer.type!=='background'||id!=='background'||bounds.x!==0||bounds.y!==0||bounds.width!==width||bounds.height!==height))))
      throw Error('ASSET_UI_LAYER_REFERENCE')
    const bytes=entries.get(path)
    const sha256=manifest.artifacts?.find((artifact:{path:string})=>artifact.path===path)?.sha256
    if (!bytes || createHash('sha256').update(bytes).digest('hex')!==sha256) throw Error('ASSET_LAYER_HASH')
    const meta=await sharp(bytes,{limitInputPixels:maxPixels}).metadata()
    if (meta.format!=='png' || !meta.hasAlpha || meta.width!==bounds.width || meta.height!==bounds.height)
      throw Error('ASSET_LAYER_IMAGE')
    if(ui){
      const maskPath=z===0?'masks/background.png':`masks/${id}.png`
      const mask=entries.get(maskPath)
      const declared=z===0?layer.reconstruction_mask_path:layer.visible_mask_path
      if(declared!==maskPath||!mask||createHash('sha256').update(mask).digest('hex')!==
        manifest.artifacts?.find((artifact:{path:string})=>artifact.path===maskPath)?.sha256)
        throw Error('ASSET_UI_MASK_REFERENCE')
      const maskMeta=await sharp(mask,{limitInputPixels:maxPixels}).metadata()
      if(maskMeta.format!=='png'||!maskMeta.hasAlpha||maskMeta.width!==bounds.width||maskMeta.height!==bounds.height)
        throw Error('ASSET_UI_MASK_ALIGNMENT')
    }
    layers.push({id,name,bytes,bounds:{x:Number(bounds.x),y:Number(bounds.y),width:Number(bounds.width),height:Number(bounds.height)},
      pivot:{x:Number(pivot.x),y:Number(pivot.y)},locked:ui&&layer.locked===true})
  }
  return layers
}

export async function validateViews(bundle:Buffer){
  const entries=readBundle(bundle)
  const views=JSON.parse(entries.get('views.json')?.toString()??'null')
  const manifest=JSON.parse(entries.get('manifest.json')?.toString()??'{}')
  if(!Array.isArray(views)||views.length!==directions.length)throw Error('ASSET_VIEWS_COUNT')
  const hashes=new Set<string>()
  let geometry: string | undefined
  for(const [index,view] of views.entries()){
    const path=`views/${directions[index]}.png`, bytes=entries.get(path)
    if(!view||view.direction!==directions[index]||view.yaw_deg!==index*45||view.image_path!==path||!bytes)
      throw Error('ASSET_VIEWS_ORDER')
    const digest=createHash('sha256').update(bytes).digest('hex')
    if(hashes.has(digest)||manifest.artifacts?.find((asset:{path:string})=>asset.path===path)?.sha256!==digest)
      throw Error('ASSET_VIEWS_HASH')
    hashes.add(digest)
    const metadata=await sharp(bytes,{limitInputPixels:maxPixels}).metadata()
    const anchor=view.anchor_px
    if(metadata.format!=='png'||!metadata.hasAlpha||!anchor||!Number.isInteger(anchor.x)||!Number.isInteger(anchor.y)||
      anchor.x<0||anchor.y<0||anchor.x>=metadata.width||anchor.y>=metadata.height)
      throw Error('ASSET_VIEWS_GEOMETRY')
    const current=JSON.stringify([metadata.width,metadata.height,anchor.x,anchor.y])
    if(geometry && geometry!==current)throw Error('ASSET_VIEWS_GEOMETRY')
    geometry=current
  }
}
