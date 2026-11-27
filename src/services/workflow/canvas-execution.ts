import type {WorkflowDefinitionV2} from '@/infrastructure/repository/domain'
import type { WorkflowBindingProjection } from '../../infrastructure/repository/workflow-binding.ts'

export type RunSummary = {id:string;workflowId:string;definitionRevision:number;status:string;createdAt:string;completedAt?:string|null;nodeCount:number}
export type RunNode = {id:string;nodeId:string;status:string;attempts:number;error:string|null;outputs?:unknown}
export type RunDetail = {execution:RunSummary;revision:number;canCancel:boolean;cancelRequested:boolean;recoveryState:string;workerActive:boolean;mode:string;nodes:RunNode[];definition?:{name?:string;nodes:{id:string;type:string;name?:string;nodeSchemaVersion?:number;registryVersion?:string;inputs?:WorkflowDefinitionV2['nodes'][number]['inputs'];parameters?:{canvasId?:unknown};outputs?:WorkflowDefinitionV2['nodes'][number]['outputs']}[];edges?:WorkflowDefinitionV2['edges'];workflowOutputs?:WorkflowDefinitionV2['workflowOutputs']};committedOutputCount?:number}
const activeExecutionStatuses=new Set(['pending','running','awaiting_review'])
const settledExecutionStatuses=new Set(['succeeded','failed','cancelled','paused'])
export function isWorkflowExecutionActive(status?:string|null):boolean{
  return typeof status==='string'&&activeExecutionStatuses.has(status)
}
export const runStatusLabels:Record<string,string>={
  pending:'等待',running:'运行中',paused:'已暂停',succeeded:'成功',failed:'失败',
  cancelled:'已取消',skipped:'未执行',awaiting_review:'等待审核',needs_revision:'待修订',
  outcome_unknown:'结果待确认',blocked_by_recovery:'等待恢复',waiting_reference:'等待参考图',queued_image:'等待生图名额',
}

export function displayedWorkflowNodeStatus(run:RunDetail,node:RunNode):string {
  if(run.execution.status==='paused'&&node.error==='outcome_unknown')return 'outcome_unknown'
  if(run.execution.status==='paused'&&['pending','running'].includes(node.status))
    return node.status==='running'&&run.recoveryState==='outcome_unknown'?'outcome_unknown':'blocked_by_recovery'
  if(node.status==='cancelled'&&run.execution.status==='failed')
    return node.error&&!['cancelled','dependency_failed'].includes(node.error)?'failed':'skipped'
  if(node.status!=='pending'||run.definition?.nodes.find(item=>item.id===node.nodeId)?.type!=='ai.image.generate@1')
    return node.status
  const incoming=run.definition?.edges?.filter(edge=>edge.relationType==='data'&&edge.to.nodeId===node.nodeId)??[]
  const waiting=(portId?:string)=>incoming.some(edge=>(!portId||edge.to.portId===portId)&&
    run.nodes.some(source=>source.nodeId===edge.from.nodeId&&source.status!=='succeeded'))
  if(waiting('reference'))return 'waiting_reference'
  return !run.workerActive||waiting()?node.status:'queued_image'
}

export type RunCommand = {definitionId:string;definitionRevision:number;scope:{kind:'all'|'single'|'dependencies';nodeIds:string[]};inputs:{nodeId:string;portId:string;assetId:string;versionId:string}[];modelOverrides:never[];expectedCanvasRevision:number}
export type ExecutionCheck = {definitionId:string;definitionRevision:number;selectedNodeIds:string[];mode:string;dispatch?:{generatorCount:number;maximum:number;media:{kind:'text'|'image';maximum:number;limit:number|null;available:number|null}[];mayPartiallyComplete:boolean}}
export type ExecutionGroup = {id:string;revision:number;name:string;nodes:string[];valid:boolean;updateAvailable:boolean}
export function executionGroups(bindings:WorkflowBindingProjection[]):ExecutionGroup[] {
  const groups=new Map<string,ExecutionGroup>()
  for(const b of bindings){let group=groups.get(b.workflowDefinitionId);if(!group){group={id:b.workflowDefinitionId,revision:b.definitionRevision,name:b.definitionName??'Workflow',nodes:[],valid:true,updateAvailable:false};groups.set(b.workflowDefinitionId,group)}
    if(group.revision!==b.definitionRevision||b.status!=='valid'||group.nodes.includes(b.nodeId))group.valid=false
    group.nodes.push(b.nodeId);group.updateAvailable ||= !!b.updateAvailable
  }
  return [...groups.values()]
}
export interface ExecutionPort {
  scope:string
  storageScope?:string
  bindings(signal:AbortSignal):Promise<WorkflowBindingProjection[]>
  capabilities(signal:AbortSignal):Promise<{canExecute:boolean;mode:string;runRetry:boolean;nodeRetry:boolean}>
  history(definitionId:string,cursor:string|null,signal:AbortSignal):Promise<{items:RunSummary[];nextCursor:string|null}>
  detail(id:string,signal?:AbortSignal):Promise<RunDetail>
  nodes(id:string,signal:AbortSignal):Promise<RunNode[]>
  check(command:RunCommand):Promise<ExecutionCheck>
  start(command:RunCommand,key:string):Promise<{executionId:string}>
  cancel(id:string,revision:number,key:string):Promise<unknown>
}
type SavedSelection={definitionId:string;executionId:string|null}
type Intent={key:string;command:RunCommand}
export type ExecutionState={groups:ExecutionGroup[];definitionId:string;executionId:string|null;history:RunSummary[];nextCursor:string|null;detail:RunDetail|null;check:ExecutionCheck|null;canExecute:boolean;mode:string;loading:boolean;busy:boolean;error:string;pending:Intent|null}
type StoragePort=Pick<Storage,'getItem'|'setItem'|'removeItem'>
const message=(error:unknown)=>error instanceof Error?error.message:'运行查询失败，请重新读取。'
const transient=(error:unknown)=>!!error&&typeof error==='object'&&('retryable' in error&&error.retryable===true||'code' in error&&['NETWORK_ERROR','REQUEST_TIMEOUT','INVALID_RESPONSE'].includes(String(error.code)))
/** UI command coordinator only. Run facts always come from the existing Server Runtime. */
export class CanvasExecutionController {
  state:ExecutionState={groups:[],definitionId:'',executionId:null,history:[],nextCursor:null,detail:null,check:null,canExecute:false,mode:'runtime',loading:true,busy:false,error:'',pending:null}
  private listeners=new Set<()=>void>();private alive=false;private epoch=0;private timer:ReturnType<typeof setTimeout>|undefined;private abort:AbortController|undefined;private failures=0;private reading:Promise<void>|undefined;private storageError=false;private checkedCommand:string|null=null;private historyDepth=1
  private readonly savedKey:string;private readonly intentKey:string
  private keepUnboundSelection=false
  readonly port:ExecutionPort;private storage:StoragePort;private interval:number
  constructor(port:ExecutionPort,storage:StoragePort,interval=1500){this.port=port;this.storage=storage;this.interval=interval;this.savedKey=`forge.canvas.run.selection:${port.storageScope??port.scope}`;this.intentKey=`forge.canvas.run.command:${port.storageScope??port.scope}`}
  subscribe=(listener:()=>void)=>{this.listeners.add(listener);return()=>{this.listeners.delete(listener)}}
  snapshot=()=>this.state
  private patch(update:Partial<ExecutionState>){if(!this.alive)return;this.state={...this.state,...update};this.listeners.forEach(listener=>listener())}
  private persistSelection(){try{this.storage.setItem(this.savedKey,JSON.stringify({definitionId:this.state.definitionId,executionId:this.state.executionId}))}catch{this.storageError=true;this.patch({error:'无法保存命令恢复信息；启动已禁用。',canExecute:false})}}
  async open(){this.alive=true;try{const saved=JSON.parse(this.storage.getItem(this.savedKey)??'null') as SavedSelection|null;const pending=JSON.parse(this.storage.getItem(this.intentKey)??'null') as Intent|null
    if(saved&&typeof saved.definitionId==='string'&&(saved.executionId===null||typeof saved.executionId==='string'))this.patch({definitionId:saved.definitionId,executionId:saved.executionId})
    if(pending&&typeof pending.key==='string'&&pending.command&&typeof pending.command.definitionId==='string')this.patch({pending})
  }catch{this.storageError=true;this.patch({error:'命令恢复记录不可读；启动已禁用，请保留记录并检查浏览器存储。'})}await this.refresh()}
  close(){this.alive=false;this.epoch++;clearTimeout(this.timer);this.abort?.abort();this.reading=undefined}
  pausePolling(){clearTimeout(this.timer)}
  resume(){if(!this.alive)return;void this.refresh()}
  private shouldPoll(){
    const detail=this.state.detail
    if(detail&&(isWorkflowExecutionActive(detail.execution.status)||
      detail.cancelRequested&&!settledExecutionStatuses.has(detail.execution.status)))return true
    return this.state.history.some(run=>isWorkflowExecutionActive(run.status))
  }
  selectDefinition(id:string,keepUnbound=false){
    if(this.state.busy||this.state.pending)return
    if(keepUnbound&&this.keepUnboundSelection&&this.state.definitionId===id)return
    this.keepUnboundSelection=keepUnbound
    this.historyDepth=1
    this.patch({definitionId:id,executionId:null,detail:null,history:[],check:null,nextCursor:null,
      error:this.storageError?this.state.error:'',...(keepUnbound?{loading:true}:{})})
    this.persistSelection()
    this.invalidate()
    void this.refresh()
  }
  selectRun(id:string){if(this.state.busy)return;this.patch({executionId:id,detail:null});this.persistSelection();this.invalidate();void this.refresh()}
  invalidate(){this.checkedCommand=null;this.epoch++;this.abort?.abort();clearTimeout(this.timer);this.reading=undefined;this.patch({check:null})}
  refresh():Promise<void>{
    if(!this.alive)return Promise.resolve();if(this.reading)return this.reading
    clearTimeout(this.timer);const epoch=this.epoch,abort=new AbortController();this.abort=abort
    const current=()=>this.alive&&epoch===this.epoch&&!abort.signal.aborted
    let retryableError=false
    const work=(async()=>{try{
      const [bindings,caps]=await Promise.all([this.port.bindings(abort.signal),this.port.capabilities(abort.signal)])
      if(!current())return
      const groups=executionGroups(bindings),id=this.keepUnboundSelection||groups.some(g=>g.id===this.state.definitionId)?this.state.definitionId:groups[0]?.id??''
      const changed=id!==this.state.definitionId
      this.patch({groups,definitionId:id,canExecute:caps.canExecute&&!this.storageError,mode:caps.mode,...(changed?{executionId:null,detail:null,check:null}:{})})
      if(!id){this.failures=0;this.patch({history:[],detail:null,executionId:null,loading:false});return}
      const history={items:[] as RunSummary[],nextCursor:null as string|null}
      for(let page=0;page<this.historyDepth;page++){const next=await this.port.history(id,history.nextCursor,abort.signal);history.items.push(...next.items);history.nextCursor=next.nextCursor;if(!current())return;if(!next.nextCursor)break}
      const executionId=this.state.executionId??history.items[0]?.id??null
      let detail:RunDetail|null=null
      if(executionId){detail=await this.port.detail(executionId,abort.signal);if(detail.execution.workflowId!==id)throw Error('运行与所选 Workflow 不匹配。');detail={...detail,nodes:await this.port.nodes(executionId,abort.signal)}}
      if(!current())return
      this.failures=0;this.patch({history:history.items,nextCursor:history.nextCursor,executionId,detail,loading:false,error:this.storageError?this.state.error:''});this.persistSelection()
    }catch(error){
      if(current()){
        this.failures++
        const fatal=Boolean(error&&typeof error==='object'&&'status' in error&&[401,403,404].includes(Number(error.status)))
        retryableError=!fatal&&transient(error)&&this.failures<=5
        this.patch({loading:false,error:message(error),check:null})
        if(fatal)this.patch({detail:null,history:[],canExecute:false})
      }
    }
    finally{
      if(current()){
        this.reading=undefined
        const hidden=typeof document!=='undefined'&&document.hidden
        if(!hidden&&(this.shouldPoll()||retryableError)){
          this.timer=setTimeout(()=>{void this.refresh()},Math.min(30000,this.interval*2**Math.min(this.failures,5)))
        }
      }
    }})()
    this.reading=work;return work
  }
  async more(){if(!this.state.nextCursor||this.state.busy)return;this.historyDepth++;await this.refresh()}
  async check(command:RunCommand){if(this.state.busy||this.state.pending)return;const epoch=this.epoch;this.patch({busy:true,error:'',check:null});try{const check=await this.port.check(command);if(this.alive&&epoch===this.epoch){this.checkedCommand=JSON.stringify(command);this.patch({check})}}catch(error){if(epoch===this.epoch)this.patch({error:message(error)})}finally{this.patch({busy:false})}}
  async start(command:RunCommand){if(this.state.busy||!this.state.check||this.checkedCommand!==JSON.stringify(command)||!this.state.canExecute||this.storageError||this.state.pending)return
    const intent={key:crypto.randomUUID(),command};try{this.storage.setItem(this.intentKey,JSON.stringify(intent))}catch{this.storageError=true;this.patch({error:'无法持久化命令键，未启动运行。'});return}
    this.patch({pending:intent});await this.recover()
  }
  async recover(){const intent=this.state.pending;if(!intent||this.state.busy||!this.state.canExecute||this.storageError)return;const epoch=this.epoch;this.patch({busy:true,error:'',check:null})
    try{const result=await this.port.start(intent.command,intent.key);if(!this.alive||epoch!==this.epoch)return
      this.patch({definitionId:intent.command.definitionId,executionId:result.executionId,detail:null});this.persistSelection()
      this.storage.removeItem(this.intentKey);this.patch({pending:null});this.invalidate();await this.refresh()
    }catch(error){if(this.alive&&epoch===this.epoch){this.patch({error:message(error)});if(!transient(error)){try{this.storage.removeItem(this.intentKey);this.patch({pending:null})}catch{this.storageError=true}}}}
    finally{this.patch({busy:false})}
  }
  async cancel(){const d=this.state.detail;if(!d?.canCancel||this.state.busy)return;this.patch({busy:true,error:''});const epoch=this.epoch
    let failure='';const key=`cancel:${d.execution.id}`
    try{
      try{await this.port.cancel(d.execution.id,d.revision,key)}catch(error){
        const conflict=!!error&&typeof error==='object'&&'code' in error&&String(error.code)==='REVISION_CONFLICT'
        if(!conflict)throw error
        const latest=await this.port.detail(d.execution.id)
        const active=['pending','running','awaiting_review'].includes(latest.execution.status)
        if(!latest.canCancel||latest.cancelRequested||!active)throw error
        if(this.alive&&epoch===this.epoch)this.patch({detail:latest})
        await this.port.cancel(latest.execution.id,latest.revision,`${key}:latest`)
      }
    }catch(error){failure=message(error)}finally{this.patch({busy:false});if(this.alive&&epoch===this.epoch){await this.refresh();if(failure)this.patch({error:failure})}}}
}
