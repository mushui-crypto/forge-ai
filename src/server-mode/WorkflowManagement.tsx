import {ModalDialog, ModalHeader, ModalBody, ModalFooter} from '@/components/ui/modal'
import {Dialog,DropdownMenu} from 'radix-ui'
import {WorkflowEditorGraphPreview} from './workflow-editor-graph'
import {WorkflowTopologyPreview} from './WorkflowTopologyPreview'
import {OutputPreview} from './WorkflowOutputCards'
import {DangerConfirmation,type DangerAction} from '@/components/ui/danger-confirmation'
import {EmptyState} from '@/components/ui/empty-state'
import {Suspense,useEffect,useRef,useState,type ReactNode} from 'react'
import {Workflow,ExternalLink,X,Check,History,RefreshCw,ChevronLeft,ChevronRight,Pencil,Copy,Trash2,BookmarkPlus} from 'lucide-react'
import {useWorkflowRead,workflowReadError} from './workflow-read'
import {WorkflowTemplatePickerModal,SaveWorkflowTemplateModal} from './WorkflowTemplateModals'
import {Button} from '@/components/ui/button'
import {InlineName} from '@/components/ui/inline-name'
import {SearchField} from '@/components/ui/search-field'
import type {PersistedWorkflowDefinition} from '@/infrastructure/repository/domain'
import {displayedWorkflowNodeStatus,runStatusLabels,type RunDetail,type RunSummary,type RunNode} from '@/services/workflow/canvas-execution'
import {WorkflowDefinitionEditor} from './WorkflowDefinitionEditor'
import {isManagedOutputVersion} from './workflow-editor-manifests'
import {apiClient} from '@/api/client'
import type {ExecutionCheck} from '@/services/workflow/canvas-execution'
import { workflowStepErrors } from './workflow-errors'
import './workflow-management.css'
export { workflowStepErrors } from './workflow-errors'

type WorkflowSelection={q:string;id:string;runId:string}
export type DefinitionView=({kind:'detail'}&PersistedWorkflowDefinition)|{kind:'summary';id:string;projectId:string;revision:number;name:string;createdAt:string}
type CatalogItem={id:string;name:string;revision:number;archived:boolean;updatedAt:string|null;creator:string|null;recentRunId:string|null;
  recentRunStatus:string|null;recentRunAt:string|null;recentRunRevision:number|null}
const hasActiveRun=(catalog:{items:CatalogItem[]})=>catalog.items.some(item=>item.recentRunStatus==='running'||item.recentRunStatus==='pending')
type RevisionItem={revision:number;savedAt:string|null}
type Outputs={items:{nodeRunId:string;slots:{outputId:string;dataType:string;simulation:boolean}[]}[];nextCursor:string|null}

export const workflowStatusLabels:Record<string,string>={
  pending:'等待',running:'运行中',paused:'已暂停',awaiting_review:'等待审核',needs_revision:'待修订',
  succeeded:'成功',failed:'失败',cancelled:'已取消',never:'尚未运行',
}
const statusText=(value:string|null)=>value?workflowStatusLabels[value]??value:workflowStatusLabels.never
const dateText=(value:string|null)=>value?new Date(value).toLocaleString():'—'
function ReadStatus({loading,error,retry}:{loading:boolean;error:string;retry:()=>void}){
  return error?<div role="alert" className="server-error">{error} <Button size="sm" variant="outline" onClick={retry}>重试读取</Button></div>:
    loading?<p role="status" className="server-note">正在读取…</p>:null
}
export function WorkflowManagement({project,canEdit,onCanvas,onRun,renderRunOutputs,initialWorkflowId='',onWorkflowSelect,onInitialRead}:{
  onInitialRead?:(expired:boolean)=>void;initialWorkflowId?:string;onWorkflowSelect?:(id:string)=>void;
  project:{id:string};canEdit:boolean;onCanvas:(id:string)=>void;onRun:()=>Promise<void>;renderRunOutputs?:(id:string,run:RunDetail)=>ReactNode
}){
  const [selection,onSelection]=useState<WorkflowSelection>({q:'',id:initialWorkflowId,runId:''})
  const [mode,setMode]=useState<'create'|'edit'|'variant'|'rename'|null>(null)
  const [templatePickerOpen,setTemplatePickerOpen]=useState(false)
  const [saveTemplateOpen,setSaveTemplateOpen]=useState(false)
  const [deleteAction,setDeleteAction]=useState<DangerAction|null>(null)
  const listHeading=useRef<HTMLHeadingElement>(null)
  const [canvasPicker,setCanvasPicker]=useState(false)
  const [historyOpen,setHistoryOpen]=useState(false)
  const historyButton=useRef<HTMLButtonElement>(null)
  const [preview,setPreview]=useState<number|null>(null)
  const [name,setName]=useState('')
  const [renameSide,setRenameSide]=useState<'list'|'detail'>('detail')
  const [busy,setBusy]=useState(false)
  const [notice,setNotice]=useState('')
  const [error,setError]=useState('')
  const [checked,setChecked]=useState<{id:string;check:ExecutionCheck}|null>(null)
  const [createdItem,setCreatedItem]=useState<CatalogItem|null>(null)
  const root=`/api/v1/projects/${encodeURIComponent(project.id)}/workflows` as const
  const [after,setAfter]=useState<string|null>(null)
  const [before,setBefore]=useState<number|null>(null)
  const [pageCursors,setPageCursors]=useState<string[]>([])
  const cursor=pageCursors.at(-1)
  const query=new URLSearchParams({q:selection.q,...(after?{after}:{})})
  const catalog=useWorkflowRead<{items:CatalogItem[];nextAfter:string|null}>(`${root}/catalog?${query}`,hasActiveRun)
  const definitionPath=selection.id?`${root}/definitions/${encodeURIComponent(selection.id)}` as const:null
  const definition=useWorkflowRead<DefinitionView>(definitionPath)
  useEffect(()=>{
    if(!catalog.loading&&!definition.loading)onInitialRead?.(catalog.status===401||definition.status===401)
  },[catalog.loading,catalog.status,definition.loading,definition.status,onInitialRead])
  const versions=useWorkflowRead<{items:RevisionItem[];nextBefore:number|null}>(definitionPath?`${definitionPath}/revisions${before?`?before=${before}`:''}`:null)
  const runs=useWorkflowRead<{items:RunSummary[];nextCursor:string|null}>(selection.id?
    `${root}/executions?limit=3&definitionId=${encodeURIComponent(selection.id)}${cursor?`&cursor=${encodeURIComponent(cursor)}`:''}`:null)
  const filter=(values:Partial<WorkflowSelection>)=>{setAfter(null);onSelection({...selection,...values})}
  const choose=(item:CatalogItem)=>{
    setBefore(null);setPageCursors([]);setPreview(null);setMode(null);setChecked(null);setCanvasPicker(false);setHistoryOpen(false);setError('');setNotice('')
    onSelection({...selection,id:item.id,runId:''})
    onWorkflowSelect?.(item.id)
  }
  const info=definition.data
  const catalogItem=catalog.data?.items.find(item=>item.id===info?.id)
  const editable=canEdit&&info?.kind==='detail'
  const locations=useWorkflowRead<{items:{id:string;name:string;exact:boolean}[]}>(definitionPath&&info?
    `${definitionPath}/canvas-locations?revision=${info.revision}`:null)
  const historical=useWorkflowRead<DefinitionView>(definitionPath&&preview?`${definitionPath}?revision=${preview}`:null)
  const v2=info?.kind==='detail'&&'schemaVersion' in info&&info.schemaVersion===2?info:undefined
  const canvasGraph=Boolean(v2?.nodes.some(node=>node.type==='output.canvas@1'||node.registryVersion==='forge-workflow-d2-tokenbox-reference-v1'&&node.type!=='ai.image.generate@1'))
  const managedGraph=Boolean(v2?.nodes.some(node=>isManagedOutputVersion(node.registryVersion)))
  const canRunWithoutCanvas=editable&&!canvasGraph&&!managedGraph&&locations.data?.items.length===0
  const canEditGraph=editable&&v2&&!canvasGraph&&locations.data
  const variantCanvasId=editable&&!canvasGraph&&v2?.nodes.some(node=>node.type==='ai.image.generate@1')&&
    locations.data?.items.length===1&&locations.data.items[0]?.exact?locations.data.items[0].id:undefined
  function finish(value:PersistedWorkflowDefinition, message:string){
    setMode(null);setPreview(null);setBefore(null);setPageCursors([]);setAfter(null);setChecked(null)
    onSelection({q:'',id:value.id,runId:''})
    onWorkflowSelect?.(value.id)
    setNotice(message)
    catalog.retry();definition.retry();versions.retry();locations.retry()
  }
  async function copyWorkflow(item:Pick<CatalogItem,'id'|'name'|'revision'>){
    if(!canEdit||busy)return
    setBusy(true);setError('');setNotice('')
    try{
      const saved=await apiClient.post<PersistedWorkflowDefinition>(`${root}/definitions/${encodeURIComponent(item.id)}/copy`,{
        expectedRevision:item.revision,name:item.name.slice(0,157)+' 副本',
      })
      finish(saved,'副本已创建。')
    }catch(cause){setError(workflowReadError(cause))}
    finally{setBusy(false)}
  }
  async function update(draft:string){
    const nextName=draft.trim()
    if(!editable||!info||!definitionPath||busy||mode!=='rename'||!nextName||nextName===info.name)return
    setError('');setBusy(true)
    try{
      const saved=await apiClient.patch<PersistedWorkflowDefinition>(definitionPath,{expectedRevision:info.revision,name:nextName})
      finish(saved,'名称已保存。已有 Canvas 仍使用原绑定版本。')
    }catch(cause){setError(workflowReadError(cause))}
    finally{setBusy(false)}
  }
  function confirmDelete(item:Pick<CatalogItem,'id'|'name'|'revision'>,opener:HTMLElement){
    setDeleteAction({
      title:`删除 Workflow「${item.name}」？`,
      description:`删除「${item.name}」后，将从列表移除，关联画布也无法再次运行这个流程。此操作不可撤销。已有画布内容和运行记录会保留。`,
      confirmLabel:'删除 Workflow',
      opener,
      async run(){
        try{
          await apiClient.post(`${root}/definitions/${encodeURIComponent(item.id)}/archive`,{expectedRevision:item.revision})
        }catch(cause){throw new Error(workflowReadError(cause),{cause})}
        if(selection.id===item.id){
          setChecked(null);setPageCursors([]);setBefore(null);setPreview(null)
          onSelection({...selection,id:'',runId:''})
          onWorkflowSelect?.('')
        }
        setAfter(null)
        setCreatedItem(current=>current?.id===item.id?null:current)
        setError('');setNotice('Workflow 已删除。')
        catalog.retry()
      },
    })
  }
  async function run(start:boolean){
    if(!info||busy||!canRunWithoutCanvas)return
    const command={definitionId:info.id,definitionRevision:info.revision,scope:{kind:'all',nodeIds:[]},inputs:[],modelOverrides:[]}
    setError('');setBusy(true)
    try{
      if(start){
        const accepted=await apiClient.post<{executionId:string}>(`${root}/executions`,command)
        setChecked(null)
        onSelection({...selection,runId:accepted.executionId});runs.retry();catalog.retry()
        setNotice('已提交运行。')
        void onRun().catch(()=>{})
      }else setChecked({id:info.id,check:await apiClient.post<ExecutionCheck>(`${root}/executions/preflight`,command)})
    }catch(cause){setError(workflowReadError(cause))}
    finally{setBusy(false)}
  }
  const runCheck=checked?.id===info?.id&&checked?.check.definitionRevision===info?.revision?checked?.check:null
  const items=catalog.data?.items??[]
  const visibleItems=createdItem&&selection.id===createdItem.id&&!selection.q&&!after&&!items.some(item=>item.id===createdItem.id)
    ?[createdItem,...items]:items
  function startRename(side:'list'|'detail',currentName:string){
    setError('');setName(currentName);setRenameSide(side);setMode('rename')
  }
  function cancelRename(){setMode(null);setError('')}
  const renameEdit={label:'Workflow 名称',maxLength:160,readOnly:busy,commitOnBlur:false,
    onChange:setName,onCommit:update,onCancel:cancelRename}
  const renameActions=(currentName:string)=><>
    <Button type="button" variant="outline" size="icon-sm" title="保存名称" aria-label="保存名称"
      disabled={busy||!editable||!name.trim()||name.trim()===currentName} onClick={()=>void update(name)}><Check size={15}/></Button>
    <Button type="button" variant="ghost" size="icon-sm" title="取消重命名" aria-label="取消重命名"
      disabled={busy} onClick={cancelRename}><X size={15}/></Button>
  </>
  const discardFallbackFocus=()=>listHeading.current
  const renderLayout=(draft?:{cancel:ReactNode;graph:ReactNode;inspector:ReactNode})=><div className="workflow-management" aria-label="Workflow 管理中心">
    {deleteAction&&<DangerConfirmation action={deleteAction} onClose={()=>setDeleteAction(null)} fallbackFocus={()=>listHeading.current}/>}
    <WorkflowTemplatePickerModal open={templatePickerOpen} onOpenChange={setTemplatePickerOpen} projectId={project.id}
      onCreateBlank={()=>setMode('create')}
      onCreated={value=>{
        setCreatedItem({id:value.id,name:value.name,revision:value.revision,updatedAt:value.createdAt,archived:false,
          creator:null,recentRunId:null,recentRunAt:null,recentRunStatus:null,recentRunRevision:null})
        finish(value,'已从模板创建 Workflow。')
      }}/>
    {info&&info.kind==='detail'&&<SaveWorkflowTemplateModal open={saveTemplateOpen} onOpenChange={setSaveTemplateOpen}
      projectId={project.id} definitionId={info.id} defaultName={info.name}
      onSaved={template=>setNotice(`已保存为我的模板「${template.name}」。`)}/>}
    {notice&&<div role="status" className="workflow-notice"><span>{notice}</span><Button type="button" variant="ghost" size="icon-xs" aria-label="关闭提示" onClick={()=>setNotice('')}><X size={14}/></Button></div>}
    {error&&<p role="alert" className="server-error">{error}</p>}
    <div className="d02-columns">
      <section className="server-card d02-list" aria-label="已保存 Workflow">
        <header className="d02-heading">
          <h2 ref={listHeading} tabIndex={-1}>Workflow</h2>
          {draft?draft.cancel:canEdit&&<Button variant="brand" disabled={busy||mode==='variant'}
            onClick={()=>setTemplatePickerOpen(true)}>新建</Button>}
        </header>
        {draft?draft.graph:<>
        <div className="d02-filters">
          <SearchField className="d02-search" label="搜索 Workflow 名称" placeholder="搜索名称" maxLength={160} value={selection.q} onChange={event=>filter({q:event.target.value})}/>
        </div>
        <ReadStatus {...catalog}/>
        {catalog.data&&!visibleItems.length&&<EmptyState title={selection.q?'没有匹配的 Workflow':'暂无 Workflow'}>
          {!selection.q&&canEdit&&<Button type="button" variant="brand" size="sm" disabled={busy} onClick={()=>setTemplatePickerOpen(true)}>从模板新建</Button>}
        </EmptyState>}
        {!!visibleItems.length&&<ul className="d02-index">{visibleItems.map(item=>{
          const editing=mode==='rename'&&renameSide==='list'&&selection.id===item.id
          const content=<>
            <Workflow className="workflow-list-icon" size={20} aria-hidden="true"/>
            <span className="d02-index-title">
              <strong><InlineName value={item.name} fill edit={editing?renameEdit:undefined}/></strong>
            </span>
            <span className="d02-meta">
              <span>v{item.revision}</span><br/>
              <time dateTime={item.updatedAt??undefined}>更新 {dateText(item.updatedAt)}</time>
            </span>
          </>
          return <li key={item.id}>
            {editing?<div className="workflow-list-entry workflow-list-rename">{content}</div>:
              <button className="workflow-list-entry" type="button" aria-pressed={selection.id===item.id}
                disabled={busy||mode==='variant'} onClick={()=>choose(item)}>{content}</button>}
            {canEdit&&<div className="workflow-row-actions" role="group" aria-label={item.name+' 操作'}>
              {editing?renameActions(item.name):<>
                <Button variant="ghost" size="icon-sm" title="重命名" aria-label={'重命名 '+item.name} disabled={busy||Boolean(mode)} onClick={()=>{
                  if(selection.id!==item.id)choose(item)
                  startRename('list',item.name)
                }}><Pencil size={16}/></Button>
                <Button variant="ghost" size="icon-sm" title="复制" aria-label={'复制 '+item.name} disabled={busy||Boolean(mode)} onClick={()=>void copyWorkflow(item)}><Copy size={16}/></Button>
                <Button className="workflow-row-delete danger-trigger" variant="ghost" size="icon-sm" title="删除" aria-label={'删除 '+item.name} disabled={busy||Boolean(mode)} onClick={event=>confirmDelete(item,event.currentTarget)}><Trash2 size={16}/></Button>
              </>}
            </div>}
          </li>
        })}</ul>}
        {(after||catalog.data?.nextAfter)&&<div className="d02-actions">{after&&<Button size="sm" variant="outline" onClick={()=>setAfter(null)}>回到首页</Button>}
          {catalog.data?.nextAfter&&<Button size="sm" variant="outline" onClick={()=>setAfter(catalog.data!.nextAfter)}>下一页</Button>}</div>}
        </>}
      </section>
      <div className="d02-detail">
        {draft?<section className="server-card workflow-detail-card" aria-label="节点编辑">{draft.inspector}</section>:<>
        {!selection.id&&<section className="server-card workflow-detail-card workflow-detail-empty"><EmptyState title="选择一个 Workflow">
          <p className="d02-meta">从左侧选择流程查看节点结构、版本历史与运行记录{canEdit?'，或点击左侧「新建」创建流程。':'。'}</p>
          {canEdit&&visibleItems.length>0&&<Button type="button" variant="outline" size="sm" disabled={busy} onClick={()=>setTemplatePickerOpen(true)}>新建 Workflow</Button>}
        </EmptyState></section>}
        {selection.id&&<ReadStatus {...definition}/>}
        {info&&<section className="server-card workflow-detail-card workflow-summary-card" aria-label="Workflow 详情">
          <header className="workflow-detail-heading">
            <div className="workflow-detail-title">
              <h3><InlineName value={info.name} fill edit={mode==='rename'&&renameSide==='detail'?renameEdit:undefined}/></h3>
              {editable&&<div className="workflow-detail-name-actions">
                {mode==='rename'&&renameSide==='detail'?renameActions(info.name):
                  <Button variant="ghost" size="icon-sm" title="重命名 Workflow" aria-label="重命名 Workflow"
                    disabled={busy||Boolean(mode)} onClick={()=>startRename('detail',info.name)}><Pencil size={15}/></Button>}
              </div>}
            </div>
            {editable&&<Button variant="outline" size="icon-sm" title="复制 Workflow" aria-label="复制 Workflow"
              disabled={busy||Boolean(mode)} onClick={()=>void copyWorkflow(info)}><Copy size={16}/></Button>}
          </header>
          <div className="workflow-overview">
            {v2?<WorkflowEditorGraphPreview definition={v2}/>:info.kind==='detail'&&<WorkflowTopologyPreview definition={info}/>}
            <div className="workflow-detail-sidebar">
              <dl className="workflow-facts">
                <div><dt>当前版本</dt><dd>v{info.revision}</dd></div>
                {info.kind==='detail'&&<div><dt>节点</dt><dd>{info.nodes.length}</dd></div>}
                <div><dt>最近更新</dt><dd>{dateText(catalogItem?.updatedAt??null)}</dd></div>
                {catalogItem?.creator&&<div><dt>创建者</dt><dd>{catalogItem.creator}</dd></div>}
              </dl>
              <div className="workflow-detail-controls">
                {(variantCanvasId||canRunWithoutCanvas)&&<div className="d02-actions">
                  {canRunWithoutCanvas&&<Button variant="outline" disabled={busy||Boolean(mode)} onClick={()=>void run(false)}>检查运行条件</Button>}
                  {variantCanvasId&&<Button variant="outline" disabled={busy||Boolean(mode)} onClick={()=>setMode('variant')}>添加图片变体</Button>}
                </div>}
                {editable&&managedGraph&&locations.data?.items.length===0&&<p className="d02-meta">在项目画布中放置并运行。</p>}
                <div className="workflow-primary-actions" role="group" aria-label="Workflow 操作">
                  {info.kind==='detail'&&<Button variant="outline" disabled={Boolean(mode)||busy||locations.loading||!locations.data?.items.length} onClick={()=>{
                    if(locations.data?.items.length===1)onCanvas(locations.data.items[0].id)
                    else setCanvasPicker(true)
                  }}><ExternalLink size={15}/>打开画布</Button>}
                  {canEditGraph&&<Button variant="outline" data-action="edit" disabled={busy||Boolean(mode)} onClick={()=>setMode('edit')}><Workflow size={15} aria-hidden="true"/>编辑流程</Button>}
                  <DropdownMenu.Root><DropdownMenu.Trigger asChild><Button ref={historyButton} variant="ghost" aria-label="更多流程操作">⋯</Button></DropdownMenu.Trigger><DropdownMenu.Portal><DropdownMenu.Content className="canvas-file-menu" align="end">
                    {editable&&<DropdownMenu.Item asChild><Button variant="ghost" data-action="save-template" disabled={busy||Boolean(mode)} onClick={()=>setSaveTemplateOpen(true)}><BookmarkPlus size={15}/>存为模板</Button></DropdownMenu.Item>}
                    <DropdownMenu.Item asChild><Button variant="ghost" data-action="history" disabled={busy||Boolean(mode)} onClick={()=>setHistoryOpen(true)}><History size={15}/>查看版本历史</Button></DropdownMenu.Item>
                    <DropdownMenu.Separator/>
                    {editable&&<DropdownMenu.Item asChild><Button className="danger-trigger" variant="ghost" data-action="delete" disabled={busy||Boolean(mode)} onClick={event=>confirmDelete(info,event.currentTarget)}><Trash2 size={15}/>删除 Workflow</Button></DropdownMenu.Item>}
                  </DropdownMenu.Content></DropdownMenu.Portal></DropdownMenu.Root>
                </div>
              </div>
            </div>
          </div>
          {mode==='variant'&&v2&&variantCanvasId&&<WorkflowDefinitionEditor key={v2.id} root={root} definition={v2} boundCanvasId={variantCanvasId} discardFallbackFocus={discardFallbackFocus}
            onSaved={value=>{finish(value,'Workflow 已保存。');if(value.canvasId)onCanvas(value.canvasId)}} onCancel={()=>{setMode(null);definition.retry();versions.retry();locations.retry()}}/>}
          {runCheck&&!mode&&<div className="d02-section workflow-run-check">
            <p>即将运行 v{runCheck.definitionRevision}（共 {runCheck.selectedNodeIds.length} 个步骤），最多调用 {runCheck.dispatch?.maximum??0} 次模型。</p>
            {runCheck.dispatch?.mayPartiallyComplete&&<p role="status">项目剩余调用额度可能不足以完成全部步骤。</p>}
            <div className="d02-actions">
              <Button variant="brand" size="sm" disabled={busy} onClick={()=>void run(true)}>确认运行</Button>
              <Button variant="outline" size="sm" disabled={busy} onClick={()=>setChecked(null)}>取消运行</Button>
            </div>
          </div>}
          <>
            {info.kind==='detail'&&<ModalDialog key={info.id+':canvas'} open={canvasPicker} onOpenChange={setCanvasPicker} size="md" contentClassName="workflow-manager-dialog">
              <ModalHeader title="关联画布" description={info.name} closeLabel="关闭关联画布"/>
              <ModalBody className="workflow-manager-dialog-body">
                <ReadStatus {...locations}/>
                {locations.data?.items.length===0&&<p className="muted">暂无关联画布</p>}
                <ul className="d02-rows">{locations.data?.items.map((location,index)=><li key={location.id}>
                  <span>{location.name===location.id?'项目画布'+(locations.data!.items.length>1?' '+(index+1):''):location.name} · {location.exact?'绑定最新版本':'绑定其他版本'}</span>
                  <Button variant="outline" size="sm" disabled={Boolean(mode)||busy} onClick={()=>onCanvas(location.id)}>打开画布</Button>
                </li>)}</ul>

              </ModalBody>
              <ModalFooter>
                <Dialog.Close asChild><Button variant="outline">关闭</Button></Dialog.Close>
              </ModalFooter>
            </ModalDialog>}
            <ModalDialog key={info.id+':versions'} open={historyOpen} onOpenChange={open=>{setHistoryOpen(open);if(!open)setPreview(null)}} size="lg" contentClassName="workflow-manager-dialog workflow-version-dialog" onCloseAutoFocus={event=>{event.preventDefault();historyButton.current?.focus()}}>
              <ModalHeader title="版本历史" description={info.name} closeLabel="关闭版本历史"/>
              <ModalBody className="workflow-manager-dialog-body">
                <ReadStatus {...versions}/>
                {versions.data?.items.length===0&&<EmptyState compact title="暂无版本"/>}
                <ul className="d02-rows">{versions.data?.items.map(item=><li key={item.revision}>
                  <div><strong>v{item.revision}</strong><span className="d02-meta">{item.revision===info.revision?'最新版本':'历史版本'} · {dateText(item.savedAt)}</span></div>
                  <div className="d02-actions">
                    <Button variant="outline" size="sm" aria-pressed={preview===item.revision} aria-label={`只读查看 v${item.revision}`} onClick={()=>setPreview(preview===item.revision?null:item.revision)}>只读查看</Button>
                  </div>
                </li>)}</ul>
                {versions.data?.nextBefore&&<Button variant="outline" size="sm" onClick={()=>setBefore(versions.data!.nextBefore)}>更早版本</Button>}
                {before&&<Button variant="ghost" size="sm" onClick={()=>setBefore(null)}>返回最新版本列表</Button>}
                {preview&&<section className="d02-section" aria-label="历史版本详情">
                  <h4>v{preview} 版本预览</h4><ReadStatus {...historical}/>
                  {historical.data?.kind==='detail'&&<><p>{historical.data.name}</p>
                    {'schemaVersion' in historical.data&&historical.data.schemaVersion===2?
                      <WorkflowEditorGraphPreview definition={historical.data}/>:<WorkflowTopologyPreview definition={historical.data}/>}</>}
                </section>}
              </ModalBody>
              <ModalFooter>
                <Dialog.Close asChild><Button variant="outline">关闭</Button></Dialog.Close>
              </ModalFooter>
            </ModalDialog>
          </>

        </section>}
        </>}
        {!draft&&info&&<section className="server-card workflow-executions-card" aria-label="执行记录">
          <header className="d02-heading"><h3>执行记录</h3><Button variant="ghost" size="icon-sm" aria-label="刷新执行记录" title="刷新执行记录" disabled={runs.loading} onClick={runs.retry}><RefreshCw size={16} aria-hidden="true"/></Button></header>
          <div className="workflow-records-body">
          <ReadStatus {...runs}/>
          {!runs.loading&&runs.data?.items.length===0&&<EmptyState compact title="暂无执行记录"/>}
          {!!runs.data?.items.length&&<div className="workflow-table-scroll"><table className="workflow-run-table" aria-label="Workflow 执行记录"><thead><tr><th>执行时间</th><th>版本</th><th>状态</th><th>生成结果</th><th className="workflow-record-action-col">操作</th></tr></thead>
            <tbody>{runs.data.items.map(item=><tr key={item.id} onClick={event=>{
              const target=event.target
              if(!(target instanceof Element)||!event.currentTarget.contains(target)||target.closest('button,a,input'))return
              event.currentTarget.querySelector<HTMLButtonElement>('.workflow-record-open')?.click()
            }}>
              <td><time dateTime={item.createdAt}>
                <strong>{new Date(item.createdAt).toLocaleTimeString('zh-CN',{hour12:false})}</strong>
                <span>{new Date(item.createdAt).toLocaleDateString('zh-CN')}</span>
              </time></td><td className="workflow-record-version">v{item.definitionRevision}</td><td><span className={'run-status run-'+item.status}>{statusText(item.status)}</span></td>
              <td>{info.kind==='detail'?<RunThumbnails root={root} executionId={item.id}/>:'—'}</td>
              <td><ModalDialog onOpenChange={open=>{if(open)onSelection({...selection,runId:item.id})}} size="xl" contentClassName="workflow-manager-dialog workflow-run-dialog" trigger={<Button className="workflow-record-open" size="sm" variant="ghost" title="查看执行详情" aria-label={'查看 '+dateText(item.createdAt)+' 的运行'}>查看详情</Button>}>
                <ModalHeader title={info.name} description={<>开始于 {dateText(item.createdAt)} · v{item.definitionRevision}</>} closeLabel="关闭执行详情"/>
                <ModalBody className="workflow-manager-dialog-body workflow-management">
                  <Suspense fallback={<p className="server-note" role="status">正在读取…</p>}>
                    <ManagedRun root={root} workflowId={info.id} id={item.id} canReadContent={info.kind==='detail'} onCanvas={onCanvas} renderRunOutputs={renderRunOutputs}/>
                  </Suspense>
                </ModalBody>
              </ModalDialog></td>
            </tr>)}</tbody></table></div>}
          </div>
          <nav className="workflow-record-pages" aria-label="执行记录分页">
            <Button variant="ghost" size="icon-sm" aria-label="上一页" disabled={!cursor||runs.loading} onClick={()=>setPageCursors(pages=>pages.slice(0,-1))}><ChevronLeft/></Button>
            <span aria-live="polite">第 {pageCursors.length+1} 页</span>
            <Button variant="ghost" size="icon-sm" aria-label="下一页" disabled={!runs.data?.nextCursor||runs.loading} onClick={()=>{
              const next=runs.data?.nextCursor
              if(next)setPageCursors(pages=>[...pages,next])
            }}><ChevronRight/></Button>
          </nav>
        </section>}

      </div>
    </div>
  </div>
  if(mode==='edit'&&v2){
    const hasBoundCanvas=Boolean(locations.data?.items.length)
    return <WorkflowDefinitionEditor key={v2.id} root={root} definition={v2} discardFallbackFocus={discardFallbackFocus}
      renderCreation={slots=>renderLayout({...slots,graph:<>
        {hasBoundCanvas&&<p className="muted">保存会创建新版本，已关联的画布继续使用原版本。</p>}
        {slots.graph}
      </>})}
      onSaved={value=>finish(value,hasBoundCanvas?'新版本已保存，已关联画布继续使用原版本。':'Workflow 已保存。')}
      onCancel={()=>{setMode(null);definition.retry();versions.retry();locations.retry()}}/>
  }
  return mode==='create'?<WorkflowDefinitionEditor root={root} renderCreation={renderLayout} discardFallbackFocus={discardFallbackFocus} onSaved={value=>{
    setCreatedItem({id:value.id,name:value.name,revision:value.revision,updatedAt:value.createdAt,archived:false,
      creator:null,recentRunId:null,recentRunAt:null,recentRunStatus:null,recentRunRevision:null})
    finish(value,'Workflow 已创建。')
  }} onCancel={()=>setMode(null)}/>:renderLayout()
}

function RunThumbnails({root,executionId}:{root:`/api/v1/${string}`;executionId:string}){
  const path=`${root}/executions/${encodeURIComponent(executionId)}/outputs` as const
  const outputs=useWorkflowRead<Outputs>(path)
  const slots=outputs.data?.items.flatMap(node=>node.slots)??[]
  const images=slots.filter(slot=>slot.dataType==='material.image@1')
  const previews=images.length?images:slots
  if(!previews.length)return <span className="d02-meta">{outputs.loading?'…':outputs.error?'预览不可用':'—'}</span>
  return <ul className="workflow-run-thumbnails" aria-label="本次执行产出预览">
      {previews.slice(0,5).map((slot,index)=><OutputPreview key={slot.outputId} item={{...slot,executionId}} index={index}
        path={`${path}/${encodeURIComponent(slot.outputId)}/content`}/>)}
    </ul>
}

function ManagedRun({root,workflowId,id,canReadContent,onCanvas,renderRunOutputs}:{
  root:`/api/v1/${string}`;workflowId:string;id:string;canReadContent:boolean;onCanvas:(id:string)=>void;renderRunOutputs?:(id:string,run:RunDetail)=>ReactNode
}){
  const path=id?`${root}/executions/${encodeURIComponent(id)}` as const:null
  const run=useWorkflowRead<RunDetail>(path)
  const valid=run.data?.execution.workflowId===workflowId
  const [cursor,setCursor]=useState<string|null>(null)
  const outputs=useWorkflowRead<Outputs>(path&&valid?`${path}/outputs${cursor?`?cursor=${encodeURIComponent(cursor)}`:''}`:null)
  if(!id||!path)return <EmptyState compact title="选择执行记录查看产出"/>
  const execution=run.data?.execution
  const canvasId=run.data?.definition?.nodes.find(node=>node.type==='output.canvas@1')?.parameters?.canvasId
  const nodes=run.data?.nodes??[]
  const savedOutputs=outputs.data?.items.flatMap(item=>item.slots)??[]
  const name=(node:RunNode)=>{
    const type=run.data?.definition?.nodes.find(item=>item.id===node.nodeId)?.type??''
    if(type==='ai.image.describe@1')return '生成文本'
    if(type.startsWith('ai.image'))return '生成图片'
    if(type.startsWith('ai.text'))return '生成文本'
    if(type.startsWith('output.canvas'))return '将结果放到画布'
    if(type.includes('text'))return '读取文本'
    if(type.includes('image'))return '读取图片'
    return '处理内容'
  }
  return <section className="d02-section" aria-label="Run 只读详情">
    <div className="d02-heading"><h4>执行状态</h4><Button variant="ghost" size="icon-sm" aria-label="刷新状态和内容" title="刷新状态和内容" disabled={run.loading||outputs.loading} onClick={()=>{run.retry();outputs.retry()}}><RefreshCw size={16} aria-hidden="true"/></Button></div><ReadStatus {...run}/>
    {run.data&&!valid&&<p role="alert">这条运行记录不属于当前流程。</p>}
    {execution&&valid&&<>
      <div className="d02-heading workflow-run-summary"><p><span className={'run-status run-'+execution.status}>{statusText(execution.status)}</span> · 共 {execution.nodeCount} 个步骤，已完成 {nodes.filter(node=>node.status==='succeeded').length} 个。{execution.status==='failed'?'可在下方步骤中查看失败原因。':''}</p>
        {typeof canvasId==='string'&&<Button size="sm" variant="outline" onClick={()=>onCanvas(canvasId)}>回到画布</Button>}</div>
<ReadStatus {...outputs}/>
      {outputs.data&&savedOutputs.length===0&&<EmptyState compact title="这次运行还没有可查看的结果"/>}
      {canReadContent&&renderRunOutputs?renderRunOutputs(id,run.data!):canReadContent?<ul className="workflow-output-grid">{savedOutputs.map((item,index)=><OutputPreview
        key={id+item.outputId} index={index} item={{...item,executionId:id}}
        path={`${path}/outputs/${encodeURIComponent(item.outputId)}/content`}/>)}</ul>:
        <p>当前权限仅可查看执行摘要。</p>}
      {!renderRunOutputs&&outputs.data?.nextCursor&&<Button size="sm" variant="outline" onClick={()=>setCursor(outputs.data!.nextCursor)}>更多输出</Button>}

      {!(canReadContent&&renderRunOutputs)&&<details className="workflow-run-diagnostics"><summary>查看运行步骤</summary>
      {nodes.length>0&&<ul className="d02-rows d02-run-nodes">{nodes.map(node=><li key={node.id}>
        <div><strong>{name(node)}</strong>
          {node.error&&<span className="d02-meta">{workflowStepErrors[node.error]??'节点执行失败，详情受限。'}</span>}</div><span>{runStatusLabels[displayedWorkflowNodeStatus(run.data!,node)]??statusText(node.status)}</span></li>)}</ul>}
      </details>}
    </>}
  </section>
}
