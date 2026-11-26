export const productionPhases = {
  planning: '创作规划',
  production: '素材生产',
  delivery: '整理交付',
} as const

export const briefFields = {
  name: '作品名称',
  genre: '游戏类型',
  goal: '玩法目标',
  style: '视觉风格',
  platform: '目标平台',
  engine: '引擎',
  deliverables: '交付目标',
  constraints: '限制条件',
} as const

export type Phase = keyof typeof productionPhases
export type WorkflowRef = { definitionId: string; revision: number }
export type ProductionTask = {
  id: string
  groupId?: string
  expectedOutput?: string
  completionCriteria?: string
  phase: Phase
  title: string
  instructions: string
  kind: 'manual' | 'workflow'
  reviewRequired?:boolean
  required: boolean
  dependsOn: string[]
  workflowRef: WorkflowRef | null
}
export type Brief = { intentText: string; fields: Partial<Record<keyof typeof briefFields, string>>; materialIds: string[] }
export type Draft = { board?: PlanBoard; brief: Brief; tasks: ProductionTask[] }
export type PlanSummary = {
  id: string; title: string; project_id: string; draft_version: number; brief_revision: number | null;
  head_revision: number | null; creator_user_id: string; created_at: string; updated_at: string
}
export type PlanDetail = PlanSummary & { draft?: Draft; briefConfirmed?: boolean }
export type PlanRevision = {
  revision: number; brief_revision: number; created_at: string
  snapshot?: { title: string; tasks: ProductionTask[]; brief: Brief }
}

export type PlanGroup = {id:string; title:string; description:string; parentGroupId:string|null; x:number; y:number; collapsed:boolean}
export type CanvasPlan = {results?:Record<string,TaskResultState>;id:string; title:string; draft_version:number; head_revision:number|null; draft:Draft & {board:PlanBoard}}
export type AssetSelection={requirements?:string;taskId:string;revision:number;planRevision:number;versionId:string}
export type PlanBoard = {approvedOutputs?:{taskId:string;revision:number;runId:string;outputId:string}[];layout?:'rows';sourceMessageId?:string;assetSelections?:AssetSelection[];pins?:AssetPin[];retiredTaskIds?:string[];canvasId:string; source:string; goal:string; groups:PlanGroup[]; x:number; y:number}

export type AssetPin={taskId:string;assetId:string;versionId:string;versionNumber:number;name:string;materialId:string|null;planRevision:number;requirements:string;primary:boolean}
export type TaskResultState={attempts?:TaskAttempt[];blocked?:string;historyRevisions:number[];status:string;published:boolean;matchesHead:boolean;reviewRevision?:number;pendingReviewCount?:number;primary?:{planRevision:number;selectionRevision:number;outputId:string;materialId:string|null;label:string}}

export function stageGeometry(taskCount:number) {
  const columns=Math.min(3,taskCount+1)
  const rows=Math.ceil((taskCount+1)/columns)
  return {columns,width:columns*224+(columns-1)*8+22,height:74+rows*152}
}

export type TaskOutput={id:string;kind:string;name:string|null;preview:string|null;materialId:string|null}
export type TaskAttempt={runId:string;taskId:string;revision:number;conversationId:string;state:string;error:string|null;outputs:TaskOutput[]}
export function missingTaskCapability(task:ProductionTask){
  const output=task.expectedOutput??''
  if(/说明|方案|规范|清单|文档/.test(output)&&!/可运行/.test(output))return
  return output.match(/骨骼装配|骨骼绑定|动画运行|游戏逻辑装配|Runtime Preview|运行时预览|游戏自动化测试/i)?.[0]
}

export type PlanTaskReference={planId:string;taskId:string;revision:number}
