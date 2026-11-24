import { createHash, randomUUID } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import sharp, { type Metadata } from 'sharp'
import type { ObjectStorageProvider } from './provider.ts'
import { maxUploadBytes } from './service.ts'

export const MATERIAL_DERIVATIVE_PROCESSOR_VERSION='image-v1'
export const MATERIAL_DERIVATIVE_SPECS={thumbnail:{maxLongEdge:320,quality:80},preview:{maxLongEdge:1600,quality:90}} as const
const supportedFormats=new Set(['png','jpeg','webp'])
const maxPixels=()=>{
  const value=Number(process.env.FORGE_DERIVATIVE_MAX_PIXELS??48_000_000)
  return Number.isSafeInteger(value)&&value>0?Math.min(value,100_000_000):48_000_000
}
const errorText=(error:unknown)=>error instanceof Error?error.message.slice(0,500):'Image derivative processing failed.'

export type DerivativeOutput={variant:keyof typeof MATERIAL_DERIVATIVE_SPECS;bytes:Buffer;width:number;height:number;sizeBytes:number;sha256:string}
export type DerivativeSource={bytes:Uint8Array;width:number;height:number;format:string;outputs:DerivativeOutput[]}
export class UnsupportedDerivativeError extends Error {constructor(message:string){super(message);this.name='UnsupportedDerivativeError'}}

/** Decodes only safe, static raster formats. Original bytes and metadata remain untouched. */
export async function createMaterialDerivatives(input:Uint8Array):Promise<DerivativeSource>{
  const bytes=Buffer.from(input)
  if(!bytes.length||bytes.byteLength>maxUploadBytes())throw new UnsupportedDerivativeError('The source file exceeds the configured derivative input limit.')
  let metadata:Metadata
  try{metadata=await sharp(bytes,{limitInputPixels:maxPixels(),sequentialRead:true}).metadata()}
  catch(error){if(error instanceof Error&&/pixel limit/i.test(error.message))throw new UnsupportedDerivativeError('The image exceeds the configured pixel processing limit.');throw error}
  if(!metadata.format||!supportedFormats.has(metadata.format))throw new UnsupportedDerivativeError(`The ${metadata.format??'unknown'} image format is not supported for derivatives.`)
  if((metadata.pages??1)>1)throw new UnsupportedDerivativeError('Animated images are preserved as Original and are not converted to a static derivative.')
  if(!metadata.width||!metadata.height)throw new UnsupportedDerivativeError('Image dimensions are unavailable.')
  if(metadata.width*metadata.height>maxPixels())throw new UnsupportedDerivativeError('The image exceeds the configured pixel processing limit.')
  const swapsOrientation=metadata.orientation!==undefined&&metadata.orientation>=5&&metadata.orientation<=8
  const width=swapsOrientation?metadata.height:metadata.width,height=swapsOrientation?metadata.width:metadata.height
  const outputs:DerivativeOutput[]=[]
  for(const [variant,spec] of Object.entries(MATERIAL_DERIVATIVE_SPECS) as [keyof typeof MATERIAL_DERIVATIVE_SPECS,typeof MATERIAL_DERIVATIVE_SPECS[keyof typeof MATERIAL_DERIVATIVE_SPECS]][]){
    const processed=await sharp(bytes,{limitInputPixels:maxPixels(),sequentialRead:true})
      .rotate()
      .resize({width:spec.maxLongEdge,height:spec.maxLongEdge,fit:'inside',withoutEnlargement:true})
      // Sharp converts output to sRGB by default; naming the space explicitly also
      // avoids embedding a large ICC profile in tiny UI icons.
      .toColourspace('srgb')
      .webp({quality:spec.quality,effort:6})
      .toBuffer({resolveWithObject:true})
    const digest=createHash('sha256').update(processed.data).digest('hex')
    outputs.push({variant,bytes:processed.data,width:processed.info.width,height:processed.info.height,sizeBytes:processed.data.byteLength,sha256:digest})
  }
  return {bytes,width,height,format:metadata.format,outputs}
}

type Claim={id:string;project_id:string;material_id:string;source_sha256:string;processor_version:string;state:string;attempts:number;max_attempts:number;fencing_token:string;lease_owner:string;storage_key:string;media_type:string;size_bytes:string;payload:{storageState?:string}}
type DerivativeRow={variant:keyof typeof MATERIAL_DERIVATIVE_SPECS;storage_key:string;state:string}

async function inTransaction<T>(pool:Pool,fn:(client:PoolClient)=>Promise<T>):Promise<T>{
  const client=await pool.connect()
  try{await client.query('BEGIN');const value=await fn(client);await client.query('COMMIT');return value}
  catch(error){try{await client.query('ROLLBACK')}catch{/* preserve the initial error */}throw error}
  finally{client.release()}
}

/** One image job per process at a time; leases and fencing make restarts and competing workers safe. */
export class MaterialDerivativeRunner {
  private readonly pool:Pool
  private readonly provider:ObjectStorageProvider
  private readonly workerId:string
  private readonly leaseSeconds:number
  private stopped=false
  private active=false
  private activeTask?:Promise<boolean>
  constructor(pool:Pool,provider:ObjectStorageProvider,options:{workerId?:string;leaseSeconds?:number}={}){
    this.pool=pool;this.provider=provider;this.workerId=options.workerId??`derivative-${process.pid}-${randomUUID()}`;this.leaseSeconds=options.leaseSeconds??90
    if(!Number.isInteger(this.leaseSeconds)||this.leaseSeconds<10||this.leaseSeconds>3600)throw new Error('Invalid Material derivative lease duration.')
  }
  get isStopped(){return this.stopped}
  stop(){this.stopped=true}
  async waitForIdle(){if(this.activeTask)await Promise.allSettled([this.activeTask])}
  runOnce():Promise<boolean>{
    if(this.stopped||this.active)return Promise.resolve(false)
    this.active=true
    const task=this.consume().finally(()=>{this.active=false;this.activeTask=undefined})
    this.activeTask=task
    return task
  }
  private async claim():Promise<Claim|null>{
    return inTransaction(this.pool,async client=>{
      const row=(await client.query<Claim>(`SELECT j.id,j.project_id,j.material_id,j.source_sha256,j.processor_version,j.attempts,j.max_attempts,j.fencing_token,
          m.storage_key,m.payload->>'mediaType' AS media_type,m.size_bytes,m.payload
        FROM material_derivative_jobs j JOIN material_metadata m USING(project_id,material_id)
        JOIN projects p ON p.id=j.project_id
        WHERE NOT (p.payload ? 'deletion') AND ((j.state IN ('queued','retry') AND j.next_attempt_at<=now())
          OR (j.state='running' AND j.lease_expires_at<=now()))
        ORDER BY j.next_attempt_at,j.created_at
        FOR UPDATE OF j SKIP LOCKED FOR SHARE OF p SKIP LOCKED LIMIT 1`)).rows[0]
      if(!row)return null
      if(!row.storage_key||!['verified','referenced'].includes(row.payload.storageState??'')){
        await client.query("UPDATE material_derivative_jobs SET state='cancelled',lease_owner=NULL,lease_expires_at=NULL,updated_at=now() WHERE id=$1",[row.id])
        return null
      }
      const lease=await client.query<Pick<Claim,'fencing_token'>>(`UPDATE material_derivative_jobs SET state='running',attempts=attempts+1,lease_owner=$2,
        lease_expires_at=now()+($3::text||' seconds')::interval,fencing_token=fencing_token+1,updated_at=now()
        WHERE id=$1 RETURNING fencing_token`,[row.id,this.workerId,this.leaseSeconds])
      return {...row,attempts:row.attempts+1,fencing_token:lease.rows[0]!.fencing_token,lease_owner:this.workerId}
    })
  }
  private async heartbeat(job:Claim):Promise<boolean>{
    const result=await this.pool.query(`UPDATE material_derivative_jobs SET lease_expires_at=now()+($4::text||' seconds')::interval,updated_at=now()
      WHERE id=$1 AND lease_owner=$2 AND fencing_token=$3 AND state='running'`,[job.id,this.workerId,job.fencing_token,this.leaseSeconds])
    return result.rowCount===1
  }
  private async consume():Promise<boolean>{
    const job=await this.claim()
    if(!job)return false
    let leaseLost=false
    const heartbeat=setInterval(()=>{void this.heartbeat(job).then(valid=>{if(!valid)leaseLost=true}).catch(()=>{leaseLost=true})},Math.max(5000,Math.floor(this.leaseSeconds*1000/3)))
    heartbeat.unref()
    try{
      if(!this.provider.readObject)throw new Error('Object storage does not support private reads required for image derivatives.')
      const original=await this.provider.readObject(job.storage_key,maxUploadBytes())
      if(original.byteLength!==Number(job.size_bytes)||createHash('sha256').update(original).digest('hex')!==job.source_sha256)throw new Error('Original Material integrity check failed.')
      const image=await createMaterialDerivatives(original)
      const expectedFormat:Record<string,string>={'image/png':'png','image/jpeg':'jpeg','image/webp':'webp'}
      if(expectedFormat[job.media_type]!==image.format)throw new UnsupportedDerivativeError('The stored image format does not match the Material media type.')
      if(leaseLost)throw new Error('Derivative worker lease was lost.')
      await this.publish(job,image)
      return true
    }catch(error){
      if(error instanceof UnsupportedDerivativeError)await this.markUnsupported(job,error.message)
      else await this.markFailure(job,error)
      return true
    }finally{clearInterval(heartbeat)}
  }
  private async publish(job:Claim,image:DerivativeSource):Promise<void>{
    await inTransaction(this.pool,async client=>{
      // Serialize object publication with the transition to project deletion.
      const project=await client.query(
        "SELECT 1 FROM projects WHERE id=$1 AND NOT (payload ? 'deletion') FOR SHARE",[job.project_id])
      if(!project.rowCount)return
      const material=(await client.query<{storage_key:string;sha256:string|null;payload:{storageState?:string}}>(
        'SELECT storage_key,sha256,payload FROM material_metadata WHERE project_id=$1 AND material_id=$2 FOR UPDATE',[job.project_id,job.material_id])).rows[0]
      const locked=(await client.query<Claim>("SELECT * FROM material_derivative_jobs WHERE id=$1 FOR UPDATE",[job.id])).rows[0]
      if(!material||!locked||locked.state!=='running'||locked.lease_owner!==this.workerId||String(locked.fencing_token)!==String(job.fencing_token)||
        material.sha256!==job.source_sha256||!['verified','referenced'].includes(material.payload.storageState??''))return
      const variants=(await client.query<DerivativeRow>(`SELECT variant,storage_key,state FROM material_derivatives
        WHERE project_id=$1 AND material_id=$2 AND source_sha256=$3 AND processor_version=$4 ORDER BY variant`,
      [job.project_id,job.material_id,job.source_sha256,job.processor_version])).rows
      const byVariant=new Map(variants.map(item=>[item.variant,item]))
      for(const output of image.outputs){
        const row=byVariant.get(output.variant)
        if(!row||row.state==='ready')continue
        try{await this.provider.putObject(row.storage_key,output.bytes,'image/webp')}
        catch(error){
          if(!this.provider.readObject)throw error
          const existing=await this.provider.readObject(row.storage_key,Math.max(output.sizeBytes,1))
          if(!Buffer.from(existing).equals(output.bytes))throw error
        }
        await client.query(`UPDATE material_derivatives SET state='ready',media_type='image/webp',width=$6,height=$7,size_bytes=$8,
          source_width=$9,source_height=$10,last_error=NULL,updated_at=now()
          WHERE project_id=$1 AND material_id=$2 AND source_sha256=$3 AND variant=$4 AND processor_version=$5`,
        [job.project_id,job.material_id,job.source_sha256,output.variant,job.processor_version,output.width,output.height,output.sizeBytes,image.width,image.height])
      }
      await client.query("UPDATE material_derivative_jobs SET state='completed',lease_owner=NULL,lease_expires_at=NULL,last_error=NULL,updated_at=now() WHERE id=$1",[job.id])
    })
  }
  private async markUnsupported(job:Claim,message:string):Promise<void>{
    await inTransaction(this.pool,async client=>{
      // Serialize object publication with the transition to project deletion.
      const project=await client.query(
        "SELECT 1 FROM projects WHERE id=$1 AND NOT (payload ? 'deletion') FOR SHARE",[job.project_id])
      if(!project.rowCount)return
      const material=(await client.query<{payload:{storageState?:string}}>('SELECT payload FROM material_metadata WHERE project_id=$1 AND material_id=$2 FOR UPDATE',[job.project_id,job.material_id])).rows[0]
      const locked=(await client.query<Claim>('SELECT * FROM material_derivative_jobs WHERE id=$1 FOR UPDATE',[job.id])).rows[0]
      if(!locked||locked.state!=='running'||locked.lease_owner!==this.workerId||String(locked.fencing_token)!==String(job.fencing_token))return
      if(!material||!['verified','referenced'].includes(material.payload.storageState??'')){
        await client.query("UPDATE material_derivative_jobs SET state='cancelled',lease_owner=NULL,lease_expires_at=NULL,updated_at=now() WHERE id=$1",[job.id]);return
      }
      await client.query("UPDATE material_derivatives SET state='unsupported',last_error=$5,updated_at=now() WHERE project_id=$1 AND material_id=$2 AND source_sha256=$3 AND processor_version=$4 AND state<>'ready'",[job.project_id,job.material_id,job.source_sha256,job.processor_version,message.slice(0,500)])
      await client.query("UPDATE material_derivative_jobs SET state='unsupported',lease_owner=NULL,lease_expires_at=NULL,last_error=$2,updated_at=now() WHERE id=$1",[job.id,message.slice(0,500)])
    })
  }
  private async markFailure(job:Claim,error:unknown):Promise<void>{
    const message=errorText(error)
    await inTransaction(this.pool,async client=>{
      await client.query('SELECT 1 FROM material_metadata WHERE project_id=$1 AND material_id=$2 FOR UPDATE',[job.project_id,job.material_id])
      const locked=(await client.query<Claim>('SELECT * FROM material_derivative_jobs WHERE id=$1 FOR UPDATE',[job.id])).rows[0]
      if(!locked||locked.state!=='running'||locked.lease_owner!==this.workerId||String(locked.fencing_token)!==String(job.fencing_token))return
      const terminal=job.attempts>=job.max_attempts
      const delay=Math.min(600,5*2**Math.max(0,job.attempts-1))
      await client.query(`UPDATE material_derivative_jobs SET state=$2,lease_owner=NULL,lease_expires_at=NULL,last_error=$3,
        next_attempt_at=now()+($4::text||' seconds')::interval,updated_at=now() WHERE id=$1`,[job.id,terminal?'failed':'retry',message,delay])
      if(terminal)await client.query("UPDATE material_derivatives SET state='failed',last_error=$5,updated_at=now() WHERE project_id=$1 AND material_id=$2 AND source_sha256=$3 AND processor_version=$4 AND state<>'ready'",[job.project_id,job.material_id,job.source_sha256,job.processor_version,message])
    })
  }
}
