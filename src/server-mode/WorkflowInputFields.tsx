import {useRef,useState} from 'react'
import {File,Image,Trash2,Type,Upload,Video} from 'lucide-react'
import {ApiClientError} from '@/api/client'
import {uploadWorkflowInputImage,workflowInputImageTypes,type WorkflowInputImageUpload} from '@/app/service-access/workflow-input-image'
import {useMaterialResource} from '@/app/service-access/material-preview'
import {Button} from '@/components/ui/button'
import {Select} from '@/components/ui/select'
import type {MaterialMetadata} from '@/infrastructure/material/material-storage'
import type {AssetVersion,WorkflowImageInput,WorkflowInputSettings} from '@/infrastructure/repository/domain'
import type {WorkflowInputMode} from './workflow-input-draft'
import {useWorkflowRead,workflowReadError} from './workflow-read'

const inputOptions=[
  {value:'text',label:'Text',icon:<Type size={15}/>},
  {value:'image',label:'Image',icon:<Image size={15}/>},
  {value:'video',label:'Video',icon:<Video size={15}/>},
  {value:'file',label:'File',icon:<File size={15}/>},
]
type ProjectPath=`/api/v1/${string}`

function formatImageSize(bytes:number) {
  if(bytes<1024)return `${bytes} B`
  if(bytes<1024*1024)return `${(bytes/1024).toFixed(1)} KB`
  return `${(bytes/(1024*1024)).toFixed(1)} MB`
}

function AttachedImage({project,value,disabled,onRemove}:{
  project:ProjectPath;value:WorkflowImageInput;disabled:boolean;onRemove:()=>void
}) {
  const version=useWorkflowRead<{version:AssetVersion}>(`${project}/assets/${encodeURIComponent(value.assetId)}/versions/${encodeURIComponent(value.versionId)}`)
  const ref=version.data?.version.material
  const path=ref&&!ref.mock?`${project}/storage/materials/${encodeURIComponent(ref.id)}` as const:null
  const image=useWorkflowRead<{material:MaterialMetadata}>(path)
  const projectId=decodeURIComponent(project.split('/')[4]??'')
  const preview=useMaterialResource(projectId,ref?.id,'thumbnail',Boolean(ref&&!ref.mock))
  const [failedUrl,setFailedUrl]=useState('')
  const url=preview.status==='ready'?preview.url:undefined
  const material=image.data?.material
  const name=material?.originalFileName
  const bytes=material?.sizeBytes??version.data?.version.actualMetadata.sizeBytes
  const failed=Boolean(version.error||image.error||preview.error||(url&&url===failedUrl))
  return <div className="workflow-input-image-file" aria-busy={version.loading||image.loading||preview.loading}>
    <span className="workflow-input-image-thumb">
      {url&&url!==failedUrl?<img src={url} alt="" onError={()=>setFailedUrl(url)}/>:<Image size={16} aria-hidden="true"/>}
    </span>
    <span className="workflow-input-image-info">
      <span title={name??undefined}>{name??(failed?'图片不可用':'已关联图片')}</span>
      {bytes!=null&&<small>{formatImageSize(bytes)}{failed?' · 预览不可用':''}</small>}
      {bytes==null&&failed&&<small>预览不可用</small>}
    </span>
    <Button type="button" size="icon-xs" variant="ghost" aria-label="移除图片" title="移除图片" disabled={disabled} onClick={onRemove}><Trash2/></Button>
  </div>
}

function ImageInput({project,value,disabled,onChange,onUploadState}:{
  project:ProjectPath;value?:WorkflowImageInput;disabled:boolean
  onChange:(value:WorkflowImageInput)=>void;onUploadState:(active:boolean)=>void
}) {
  const chooser=useRef<HTMLInputElement>(null)
  const attempt=useRef<WorkflowInputImageUpload|null>(null)
  const inFlight=useRef(false)
  const [uploading,setUploading]=useState(false)
  const [dragOver,setDragOver]=useState(false)
  const [error,setError]=useState('')
  const attached=Boolean(value?.assetId&&value.versionId)
  async function send(upload:WorkflowInputImageUpload){
    if(disabled||inFlight.current)return
    inFlight.current=true
    attempt.current=upload
    setError('');setUploading(true);onUploadState(true)
    try{
      onChange(await uploadWorkflowInputImage(project,upload))
      attempt.current=null
    }catch(cause){
      setError(cause instanceof ApiClientError?workflowReadError(cause):'图片上传失败，请重试。')
    }finally{
      inFlight.current=false
      setUploading(false);onUploadState(false)
    }
  }
  function select(files:FileList|null){
    if(!files?.length||disabled||inFlight.current)return
    const file=files[0]
    if(files.length!==1||!workflowInputImageTypes.includes(file.type)||file.size===0){
      attempt.current=null
      setError('请选择一张 PNG、JPEG 或 WebP 图片。')
      return
    }
    void send({file,key:crypto.randomUUID()})
  }
  const muted=disabled||uploading
  return <div className="workflow-input-image" data-drag-over={dragOver||undefined}
    onDragOver={event=>{
      if(!event.dataTransfer.types.includes('Files'))return
      event.preventDefault()
      event.dataTransfer.dropEffect=muted?'none':'copy'
      if(!muted)setDragOver(true)
    }} onDragLeave={event=>{
      if(!(event.relatedTarget instanceof Node)||!event.currentTarget.contains(event.relatedTarget))setDragOver(false)
    }} onDrop={event=>{
      event.preventDefault();event.stopPropagation();setDragOver(false)
      select(event.dataTransfer.files)
    }}>
    <input ref={chooser} type="file" accept={workflowInputImageTypes.join(',')} hidden disabled={muted} onChange={event=>{
      select(event.currentTarget.files)
      event.currentTarget.value=''
    }}/>
    {uploading?<div className="workflow-input-drop" role="status"><Upload size={15}/>正在上传图片…</div>:
      attached&&value?<AttachedImage key={`${value.assetId}/${value.versionId}`} project={project} value={value} disabled={disabled}
        onRemove={()=>{setError('');attempt.current=null;onChange({assetId:'',versionId:''})}}/>:
      <Button type="button" variant="ghost" disabled={disabled} className="workflow-input-drop" onClick={()=>chooser.current?.click()}>
        <Upload size={15}/>拖入图片或点击上传
      </Button>}
    {error&&<div className="workflow-input-upload-error">
      <span role="alert" title={error}>{error}</span>
      {attempt.current&&<Button type="button" size="xs" variant="ghost" disabled={disabled} onClick={()=>{
        if(attempt.current)void send(attempt.current)
      }}>重试</Button>}
    </div>}
  </div>
}

export function WorkflowInputFields({root,mode,values,disabled,uploading,hasImageMode,onModeChange,onTextChange,onImageChange,onUploadState}:{
  root:ProjectPath;mode:WorkflowInputMode;values:WorkflowInputSettings;disabled:boolean;uploading:boolean;hasImageMode:boolean
  onModeChange:(mode:WorkflowInputMode)=>void;onTextChange:(text:string)=>void
  onImageChange:(value:WorkflowImageInput)=>void;onUploadState:(active:boolean)=>void
}) {
  const project=root.slice(0,-'/workflows'.length) as ProjectPath
  const PlaceholderIcon=mode==='video'?Video:File
  return <div className="workflow-input-fields">
    <Select label="输入类型" appearance="workspace" value={mode} disabled={disabled||uploading}
      options={inputOptions.map(option=>({...option,disabled:option.value==='image'&&!hasImageMode}))}
      onValueChange={value=>onModeChange(value as WorkflowInputMode)}/>
    {mode==='text'?<textarea className="workspace-field workflow-input-text" rows={2} aria-label="Text 输入" placeholder="输入文本"
      value={values.text??''} disabled={disabled} onChange={event=>onTextChange(event.currentTarget.value)}
      onKeyDown={event=>{if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='z')event.stopPropagation()}}/>:
      mode==='image'?<ImageInput project={project} value={values.image} disabled={disabled} onChange={onImageChange} onUploadState={onUploadState}/>:
      <div className="workflow-input-placeholder" aria-disabled="true">
        <PlaceholderIcon size={16} aria-hidden="true"/>{mode==='video'?'视频输入暂不可用':'文件输入暂不可用'}
      </div>}
  </div>
}
