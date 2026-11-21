import {ArrowRightToLine,Braces,FolderOpen,Image as ImageIcon,Type} from 'lucide-react'
import {Popover,RadioGroup} from 'radix-ui'
import {useEffect,useRef,useState,type ReactNode} from 'react'
import {apiClient} from '@/api/client'
import {resolveCanvasResource,useCanvasResources,type CanvasResource} from '@/app/service-access/canvas-resources'
import {uploadWorkflowInputImage,workflowInputImageTypes,type WorkflowInputImageUpload} from '@/app/service-access/workflow-input-image'
import {Button} from '@/components/ui/button'
import type {MaterialMetadata} from '@/infrastructure/material/material-storage'
import type {WorkflowImageInput} from '@/infrastructure/repository/domain'
import './canvas-workflow-input-card.css'

type InputMode='text'|'image'
type InputCardProps={
  projectId:string;kind:'Text'|'Image';selected:boolean;asset?:WorkflowImageInput;children?:ReactNode
  name?:string;text?:string;disabled?:boolean;showPort?:boolean;connectionIssue?:string
  availableTypes?:readonly InputMode[]
  onModeChange?:(mode:InputMode,pendingText?:string)=>Promise<void>
  saveError?:string
  draftText?:string
  onTextDraftChange?:(text:string)=>void
  onPendingChange?:(task:Promise<void>,retainFailure:boolean)=>void
  onTextSave?:(text:string)=>Promise<void>
  onImageSave?:(value:WorkflowImageInput)=>Promise<void>
}
const inputOptions=[{value:'text',label:'文本',icon:Type},{value:'image',label:'图片',icon:ImageIcon}] as const

function fileSize(size:number){
  return new Intl.NumberFormat('zh-CN',{style:'unit',unit:size<1024?'byte':size<1048576?'kilobyte':'megabyte',maximumFractionDigits:1})
    .format(size/(size<1024?1:size<1048576?1024:1048576))
}

export function CanvasWorkflowInputCard({projectId,kind,selected,asset,name='Input',text='',children,showPort=true,
  connectionIssue,availableTypes,disabled=false,saveError,draftText,onTextDraftChange,onPendingChange,onModeChange,onTextSave,onImageSave}:InputCardProps){
  const assetId=asset?.assetId,versionId=asset?.versionId
  const editable=Boolean(onModeChange||onTextSave||onImageSave)
  const [preview,setPreview]=useState<{projectId:string;assetId:string;versionId:string;url?:string;fileName?:string;sizeBytes?:number}>()
  useEffect(()=>{
    if(kind!=='Image'||!assetId||!versionId)return
    const request=new AbortController()
    void resolveCanvasResource(projectId,{assetId,versionId,assetName:''},request.signal).then(result=>{
      if(request.signal.aborted)return
      const resolved={projectId,assetId,versionId,url:result.image}
      setPreview(resolved)
      if(editable&&result.ref){
        const path=`/api/v1/projects/${encodeURIComponent(projectId)}/storage/materials/${encodeURIComponent(result.ref.id)}` as const
        void apiClient.get<{material:MaterialMetadata}>(path,request.signal).then(({material})=>{
          if(!request.signal.aborted)setPreview(current=>current?.versionId===versionId&&current.assetId===assetId&&current.projectId===projectId
            ?{...current,fileName:material.originalFileName??undefined,sizeBytes:material.sizeBytes}:current)
        }).catch(()=>{/* The existing preview remains usable when file metadata is unavailable. */})
      }
    }).catch(()=>{
      if(!request.signal.aborted)setPreview({projectId,assetId,versionId})
    })
    return ()=>request.abort()
  },[projectId,kind,assetId,versionId,editable])
  const resolved=preview?.projectId===projectId&&preview.assetId===assetId&&preview.versionId===versionId?preview:undefined
  const src=resolved?.url

  const [editing,setEditing]=useState<{base:string;value:string}>()
  const [busy,setBusy]=useState('')
  const [error,setError]=useState('')
  const [assetsOpen,setAssetsOpen]=useState(false)
  const [dropping,setDropping]=useState(false)
  const assets=useCanvasResources(projectId,assetsOpen&&kind==='Image',0)
  const imageAssets=assets?.items.filter(item=>item.materialId&&!item.materialMock&&
    item.materialMediaType&&workflowInputImageTypes.includes(item.materialMediaType))
  const request=useRef(false)
  const fileInput=useRef<HTMLInputElement>(null)
  const pendingUpload=useRef<WorkflowInputImageUpload|null>(null)
  const inactive=disabled||Boolean(busy)
  const value=draftText??(editing?.base===text?editing.value:text)
  const changed=value!==text
  const feedback=error||saveError
  const mode=kind==='Text'?'text':'image'

  async function save(action:()=>Promise<void>,label:string,retainFailure=false){
    if(disabled||request.current)return false
    request.current=true
    setError('')
    setBusy(label)
    try{
      const task=action()
      onPendingChange?.(task,retainFailure)
      await task
      return true
    }
    catch(cause){setError(cause instanceof Error?cause.message:'无法保存输入。请重试。');return false}
    finally{setBusy('');request.current=false}
  }

  function saveText(){
    if(onTextSave&&changed)void save(()=>onTextSave(value),'正在保存文本…').then(saved=>{
      if(saved)setEditing(undefined)
    })
  }

  function switchMode(next:string){
    if(!onModeChange||(next!=='text'&&next!=='image')||next===mode||(availableTypes&&!availableTypes.includes(next)))return
    void save(()=>onModeChange(next,mode==='text'&&changed?value:undefined),'正在切换输入类型…').then(saved=>{
      if(saved){setEditing(undefined);setAssetsOpen(false);pendingUpload.current=null}
    })
  }

  function sendImage(upload:WorkflowInputImageUpload){
    if(!onImageSave||disabled||request.current)return
    pendingUpload.current=upload
    const project=`/api/v1/projects/${encodeURIComponent(projectId)}` as const
    void save(async()=>onImageSave(await uploadWorkflowInputImage(project,upload)),'正在上传图片…',true).then(saved=>{
      if(saved)pendingUpload.current=null
    })
  }

  function chooseFile(files:FileList|null){
    if(inactive||!files?.length)return
    const file=files[0]!
    if(files.length!==1||!workflowInputImageTypes.includes(file.type)||file.size===0){
      pendingUpload.current=null
      setError('请选择一张 PNG、JPEG 或 WebP 图片。')
      return
    }
    sendImage({file,key:crypto.randomUUID()})
  }

  function selectAsset(item:CanvasResource){
    if(!onImageSave)return
    pendingUpload.current=null
    void save(async()=>{
      const selectedAsset=await resolveCanvasResource(projectId,item,AbortSignal.timeout(15000))
      const ref=selectedAsset.ref
      if(!ref?.mediaType||ref.mock||!workflowInputImageTypes.includes(ref.mediaType))
        throw new Error('请选择可用的 PNG、JPEG 或 WebP 图片版本。')
      await onImageSave({assetId:item.assetId,versionId:item.versionId})
    },'正在保存图片…',true).then(saved=>{if(saved)setAssetsOpen(false)})
  }

  const media=<div className="canvas-workflow-card-media">{src?
    <img src={src} alt="输入图片" draggable={false} onError={()=>setPreview(current=>
      current?.url===src&&current.versionId===versionId&&current.assetId===assetId&&current.projectId===projectId
        ?{...current,url:undefined}:current)}/>:
    <span>{!versionId?'等待图片':resolved?'图片预览不可用':'加载图片…'}</span>}</div>
  const content=kind==='Text'?<div className="canvas-workflow-card-text">{children??(text||'等待文本')}</div>:media

  return <div className="canvas-workflow-input-card" data-selected={selected} data-input-editable={editable||undefined} data-input-mode={mode} data-input-issue={!!connectionIssue||undefined}>
    {showPort&&<span className="canvas-workflow-input-port" aria-hidden="true"/>}
    <header>
      <span className="workflow-node-icon">{editable?<Braces size={16} aria-hidden="true"/>:<ArrowRightToLine size={16} aria-hidden="true"/>}</span>
      <strong className="sr-only">{name}</strong>
      {onModeChange?<RadioGroup.Root className="canvas-workflow-input-mode" data-workflow-input-controls
        aria-label="输入类型" value={mode} orientation="horizontal" onValueChange={switchMode} disabled={inactive}
        onPointerDown={event=>event.stopPropagation()} onKeyDown={event=>event.stopPropagation()}>
        {inputOptions.map(({value:option,label,icon:Icon})=><RadioGroup.Item key={option} type="button" data-input-option={option}
          value={option} disabled={Boolean(availableTypes&&!availableTypes.includes(option)&&option!==mode)}>
          <Icon size={14} aria-hidden="true"/>{label}
        </RadioGroup.Item>)}
      </RadioGroup.Root>:<span>{kind==='Text'?'文本':'图片'}</span>}
    </header>
    {!editable?(connectionIssue?<div className="canvas-workflow-input-readonly">
      {content}
      <p className="canvas-workflow-input-feedback is-warning" role="status">{connectionIssue}</p>
    </div>:content):
      <div className="canvas-workflow-input-controls" data-workflow-input-controls aria-busy={Boolean(busy)}
        onPointerDown={event=>{if((event.target as Element).closest('button,input,textarea'))event.stopPropagation()}}
        onClick={event=>event.stopPropagation()} onDoubleClick={event=>event.stopPropagation()} onKeyDown={event=>event.stopPropagation()}>
        {kind==='Text'?onTextSave?<form className="canvas-workflow-input-form" onSubmit={event=>{event.preventDefault();saveText()}}>
          <textarea aria-label="输入文本" className="workspace-field" value={value} placeholder="输入文本" readOnly={inactive}
            onChange={event=>{setError('');setEditing({base:text,value:event.currentTarget.value});onTextDraftChange?.(event.currentTarget.value)}} onKeyDown={event=>{
              if(event.key==='Enter'&&(event.metaKey||event.ctrlKey)){event.preventDefault();saveText()}
            }}/>
          {!onTextDraftChange&&<div className="canvas-workflow-input-actions">
            <Button type="submit" size="xs" variant={changed?'outline':'ghost'} disabled={inactive||!changed}>保存文本</Button>
          </div>}
        </form>:content:
          <div className="canvas-workflow-input-form">
            {onImageSave?<div className="canvas-workflow-input-drop" data-dragover={dropping||undefined}
              onDragOver={event=>{
                if(!event.dataTransfer.types.includes('Files'))return
                event.preventDefault();event.stopPropagation();event.dataTransfer.dropEffect=inactive?'none':'copy'
                if(!inactive)setDropping(true)
              }} onDragLeave={event=>{
                if(!(event.relatedTarget instanceof Node)||!event.currentTarget.contains(event.relatedTarget))setDropping(false)
              }} onDrop={event=>{
                if(!event.dataTransfer.types.includes('Files'))return
                event.preventDefault();event.stopPropagation();setDropping(false);chooseFile(event.dataTransfer.files)
              }}>
              <ImageIcon size={19} aria-hidden="true"/>
              <Button type="button" size="xs" variant="ghost" disabled={inactive} onClick={()=>fileInput.current?.click()}>
                {versionId?'替换图片':'上传图片'}
              </Button>
            </div>:media}
            {onImageSave&&versionId&&<div className="canvas-workflow-input-file">
              {media}
              <div><strong title={resolved?.fileName}>{resolved?.fileName??'输入图片'}</strong>
                {resolved?.sizeBytes!==undefined&&<span>{fileSize(resolved.sizeBytes)}</span>}</div>
            </div>}
            {onImageSave&&<div className="canvas-workflow-input-actions">
              <input ref={fileInput} type="file" aria-label="上传输入图片" accept={workflowInputImageTypes.join(',')} hidden disabled={inactive}
                onChange={event=>{
                  chooseFile(event.currentTarget.files)
                  event.currentTarget.value=''
                }}/>
              <Popover.Root open={assetsOpen} onOpenChange={open=>{if(!open||!inactive)setAssetsOpen(open)}}>
                <Popover.Trigger asChild><Button type="button" size="xs" variant="ghost" disabled={inactive}>
                  <FolderOpen aria-hidden="true"/>资产库
                </Button></Popover.Trigger>
                <Popover.Portal>
                  <Popover.Content className="canvas-workflow-input-assets" aria-label="选择图片资产" sideOffset={5} collisionPadding={10}
                    onPointerDown={event=>event.stopPropagation()} onClick={event=>event.stopPropagation()} onKeyDown={event=>event.stopPropagation()}>
                    {imageAssets?.length?<ul aria-label="项目图片">
                      {imageAssets.map(item=><li key={item.assetId}>
                        <Button type="button" variant="ghost" size="sm" disabled={inactive||(item.assetId===assetId&&item.versionId===versionId)}
                          aria-pressed={item.assetId===assetId&&item.versionId===versionId}
                          title={item.assetName} onClick={()=>selectAsset(item)}>{item.assetName}</Button>
                      </li>)}
                    </ul>:<p role="status">{assets?.error||(!assets?'正在读取图片资产…':'项目中暂无图片资产。')}</p>}
                  </Popover.Content>
                </Popover.Portal>
              </Popover.Root>
            </div>}
          </div>}
        {busy&&<p className="canvas-workflow-input-feedback" role="status">{busy}</p>}
        {feedback&&<div className="canvas-workflow-input-feedback is-error">
          <p role="alert">{feedback}</p>
          {mode==='image'&&pendingUpload.current&&<Button type="button" size="xs" variant="ghost" disabled={inactive}
            onClick={()=>{if(pendingUpload.current)sendImage(pendingUpload.current)}}>重试</Button>}
        </div>}
        {connectionIssue&&<p className="canvas-workflow-input-feedback is-warning" role="status">{connectionIssue}</p>}
      </div>}
  </div>
}
