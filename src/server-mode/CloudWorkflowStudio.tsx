import {useCallback,useEffect,useState} from 'react'
import {apiClient} from '@/api/client'
import type {WorkflowDefinition,WorkflowDefinitionV2} from '@/infrastructure/repository/domain'
import {WorkflowStudio} from '@/phase04/WorkflowServiceWorkspace'
import {fromDefinition} from '@/phase04/formal-workflow-model'
import type {Definition} from '@/phase04/model'

export function CloudWorkflowStudio({project,refreshExecutions}:{project:{id:string;name:string};refreshExecutions:()=>Promise<void>}){
  const route = `/api/v1/projects/${encodeURIComponent(project.id)}/workflows/definitions` as const
  const [definitions,setDefinitions] = useState<WorkflowDefinition[]>([])
  const [versionedDefinitions,setVersioned] = useState<WorkflowDefinitionV2[]>([])
  const [phase,setPhase] = useState<'loading'|'ready'|'error'>('loading')
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const [notice,setNotice] = useState('')
  const refresh = useCallback(async () => {
    setError('')
    try {
      const {definitions: all} = await apiClient.get<{definitions:(WorkflowDefinition|WorkflowDefinitionV2)[]}>(route)
      setDefinitions(all.filter((item):item is WorkflowDefinition => !('schemaVersion' in item && item.schemaVersion === 2)))
      setVersioned(all.filter((item):item is WorkflowDefinitionV2 => 'schemaVersion' in item && item.schemaVersion === 2))
      setPhase('ready')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '读取工作流失败。')
      setPhase('error')
    }
  },[route])
  useEffect(() => { void refresh() },[refresh])

  async function save(draft:Definition,create:boolean) {
    if (busy) return null
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const input = fromDefinition(draft)
      const saved = create
        ? await apiClient.post<WorkflowDefinition>(route,input)
        : await apiClient.patch<WorkflowDefinition>(`${route}/${encodeURIComponent(draft.id)}`,{...input,expectedRevision:draft.version})
      setDefinitions(items => [saved,...items.filter(item => item.id!==saved.id)])
      setNotice('工作流修订已保存。')
      return saved
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '保存工作流失败。')
      return null
    } finally {
      setBusy(false)
    }
  }
  return <WorkflowStudio project={project} projects={[]} cloud model={{
    definitions,versionedDefinitions,phase,busy,error,notice,setNotice,refresh:async()=>{await Promise.all([refresh(),refreshExecutions()])},recovery:'',
    createDefinition:draft=>save(draft,true),saveDefinition:draft=>save(draft,false),
    executions:[],taskRuns:[],reviews:[],
  }}/>
}
