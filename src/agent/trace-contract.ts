export type TraceUsage = {
  knownTotal: number | null
  recorded: number
  modelCalls: number
}

export type TraceRow = {
  taskId: string
  runId: string | null
  title: string
  kind: 'director' | 'task'
  createdAt: string
  durationMs: number | null
  runStatus: string | null
  jobStatus: string | null
  planStatus: string | null
  models: string[]
  toolCalls: number
  usage: TraceUsage
  runtimeMode: 'mock' | 'tokenbox' | null
  billing: 'unreconciled'
}

export type TraceResource = {
  kind: 'canvas_object' | 'asset_version' | 'material'
  slot?: number
  href: string | null
}

export type TraceNode = {
  id: string
  phase: 'input' | 'plan' | 'authorization' | 'decision' | 'tool' | 'step' | 'result' | 'reply' | 'job'
  at: string | null
  completedAt?: string | null
  status?: string
  name?: string
  model?: string
  errorCode?: string
  revision?: number
  stepId?: string
  planTools?: (string | null)[]
  resultType?: string
  jobId?: string
  imageCount?: number
  parameters?: string[]
  resources?: TraceResource[]
  association?: 'unconfirmed'
  parentId?: string
  usage?: TraceUsage
}

export type TracePage = { rows: TraceRow[]; nextCursor: string | null }
export type TraceDetail = {
  recovery?:{actions:string[];reason:string}
  workflowNodes?:{executionId:string;nodeId:string;status:string;reason:string|null;outputCount:number}[]
  incident?:{reason:string;attempt:number;at:string}
  diagnostics?:{id:string;evidence:Record<string,string|number>}[]
  projectId: string
  conversationId: string | null
  execution: TraceRow
  nodes: TraceNode[]
  truncated: boolean
}

export type GlobalTraceRow = TraceRow & { projectId: string; actorId: string | null; startedAt: string | null }
export type GlobalTracePage = { rows: GlobalTraceRow[]; nextCursor: string | null }
