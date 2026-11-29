import { parseOrigins } from "../../config/env.ts"
import { CreateBucketCommand, DeleteObjectCommand, GetObjectCommand, HeadBucketCommand, PutBucketCorsCommand, PutObjectCommand, PutPublicAccessBlockCommand, S3Client, CopyObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { createHash, randomUUID } from 'node:crypto'

export type ObjectInspection = { sizeBytes: number; sha256: string; header: Uint8Array }
export interface ObjectStorageProvider {
  ensureBucket(): Promise<void>
  createUploadUrl(key: string, mediaType: string, expiresSeconds: number): Promise<string>
  createDownloadUrl(key: string, mediaType: string, fileName: string, inline: boolean, expiresSeconds: number): Promise<string>
  inspect(key: string, maxBytes: number): Promise<ObjectInspection>
  readObject?(key: string, maxBytes: number): Promise<Uint8Array>
  putObject(key: string, bytes: Uint8Array, mediaType: string): Promise<void>
  promote(sourceKey: string, targetKey: string): Promise<void>
  delete(key: string): Promise<void>
  close?(): void
}

export type S3StorageConfig = { endpoint: string; region: string; bucket: string; accessKeyId: string; secretAccessKey: string; forcePathStyle: boolean; allowedOrigins: string[] }

export class S3StorageAdapter implements ObjectStorageProvider {
  private readonly client: S3Client
  private bucketReady: Promise<void> | undefined
  private readonly config:S3StorageConfig
  constructor(config: S3StorageConfig) {
    this.config=config
    this.client = new S3Client({ region: config.region, endpoint: config.endpoint, forcePathStyle: config.forcePathStyle, credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey } })
  }
  async ensureBucket(): Promise<void> {
    this.bucketReady ??= (async () => {
      try { await this.client.send(new HeadBucketCommand({ Bucket: this.config.bucket })) }
      catch { await this.client.send(new CreateBucketCommand({ Bucket: this.config.bucket })) }
      await this.client.send(new PutPublicAccessBlockCommand({ Bucket: this.config.bucket, PublicAccessBlockConfiguration: { BlockPublicAcls: true, IgnorePublicAcls: true, BlockPublicPolicy: true, RestrictPublicBuckets: true } }))
      await this.client.send(new PutBucketCorsCommand({ Bucket: this.config.bucket, CORSConfiguration: { CORSRules: [{ AllowedOrigins: this.config.allowedOrigins, AllowedMethods: ['PUT','GET','HEAD'], AllowedHeaders: ['content-type','if-none-match','x-amz-*'], ExposeHeaders: ['etag'], MaxAgeSeconds: 300 }] } }))
    })().catch(error => {
      // A transient readiness failure must not poison this adapter forever.
      this.bucketReady = undefined
      throw error
    })
    await this.bucketReady
  }
  async createUploadUrl(key: string, mediaType: string, expiresSeconds: number): Promise<string> {
    await this.ensureBucket()
    return getSignedUrl(this.client, new PutObjectCommand({ Bucket: this.config.bucket, Key: key, ContentType: mediaType, IfNoneMatch: '*' }), { expiresIn: expiresSeconds, signableHeaders: new Set(['content-type','if-none-match']) })
  }
  async createDownloadUrl(key: string, mediaType: string, fileName: string, inline: boolean, expiresSeconds: number): Promise<string> {
    await this.ensureBucket()
    const safeName = fileName.replace(/[\r\n"\\]/g, '_').slice(0,180) || 'download'
    return getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.config.bucket, Key: key, ResponseContentType: mediaType, ResponseContentDisposition: `${inline ? 'inline' : 'attachment'}; filename="${safeName}"` }), { expiresIn: expiresSeconds })
  }
  async inspect(key: string, maxBytes: number): Promise<ObjectInspection> {
    const response = await this.client.send(new GetObjectCommand({ Bucket: this.config.bucket, Key: key }))
    if (!response.Body) throw new Error('Object body is missing.')
    const digest = createHash('sha256'), header: number[] = []
    let sizeBytes = 0
    for await (const raw of response.Body as AsyncIterable<Uint8Array>) {
      const chunk = Buffer.from(raw); sizeBytes += chunk.byteLength
      if (sizeBytes > maxBytes) throw new Error('Object exceeds configured size limit.')
      digest.update(chunk)
      if (header.length < 65536) header.push(...chunk.subarray(0,65536-header.length))
    }
    return { sizeBytes, sha256: digest.digest('hex'), header: Uint8Array.from(header) }
  }
  async readObject(key:string,maxBytes:number):Promise<Uint8Array>{
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000)
    try {
      const response=await this.client.send(new GetObjectCommand({Bucket:this.config.bucket,Key:key}),{abortSignal:controller.signal})
      if(!response.Body)throw new Error('Object body is missing.')
      const chunks:Buffer[]=[];let size=0
      for await(const raw of response.Body as AsyncIterable<Uint8Array>){size+=raw.byteLength;if(size>maxBytes){controller.abort();throw new Error('Object exceeds configured limit.')}chunks.push(Buffer.from(raw))}
      return Buffer.concat(chunks,size)
    }finally{clearTimeout(timer)}
  }
  async putObject(key:string,bytes:Uint8Array,mediaType:string):Promise<void>{await this.ensureBucket();await this.client.send(new PutObjectCommand({Bucket:this.config.bucket,Key:key,Body:bytes,ContentType:mediaType,IfNoneMatch:'*',Metadata:{sha256:createHash('sha256').update(bytes).digest('hex')}}),{abortSignal:AbortSignal.timeout(10000)})}
  async promote(sourceKey: string, targetKey: string): Promise<void> {
    const encoded = sourceKey.split('/').map(encodeURIComponent).join('/')
    await this.client.send(new CopyObjectCommand({ Bucket: this.config.bucket, Key: targetKey, CopySource: `${this.config.bucket}/${encoded}`, MetadataDirective: 'COPY' }))
  }
  async delete(key: string): Promise<void> { await this.client.send(new DeleteObjectCommand({ Bucket: this.config.bucket, Key: key }), {abortSignal:AbortSignal.timeout(10000)}) }
  close(): void { this.client.destroy() }
}

export function createStorageProviderFromEnvironment(allowedOrigins?: ReadonlySet<string>): S3StorageAdapter | null {
  const endpoint=process.env.FORGE_S3_ENDPOINT, bucket=process.env.FORGE_S3_BUCKET, accessKeyId=process.env.FORGE_S3_ACCESS_KEY_ID, secretAccessKey=process.env.FORGE_S3_SECRET_ACCESS_KEY
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) return null
  let parsed: URL
  try { parsed=new URL(endpoint) } catch { return null }
  if (!['http:','https:'].includes(parsed.protocol)) return null
  return new S3StorageAdapter({ endpoint:parsed.toString().replace(/\/$/,''), bucket, accessKeyId, secretAccessKey, region:process.env.FORGE_S3_REGION||'us-east-1', forcePathStyle:process.env.FORGE_S3_FORCE_PATH_STYLE!=='false', allowedOrigins:[...(allowedOrigins ?? parseOrigins(process.env.CORS_ORIGINS, process.env.NODE_ENV === 'production' ? 'production' : 'development'))] })
}

export const randomObjectKey=(projectId:string)=>`projects/${projectId}/objects/${randomUUID()}`
