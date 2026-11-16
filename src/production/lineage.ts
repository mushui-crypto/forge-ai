import type {ProductionTask} from './domain'

export type AppliedProposalSource = {
  schemaVersion:1
  planId:string
  proposalId:string
  baseRevision:number
  briefRevision:number
  decisionId:string
  actorId:string
  decidedAt:string
  draftVersion:number
  beforeFingerprint:string
  appliedFingerprint:string
  changes:Array<{taskId:string;alias:string|null;before:ProductionTask|null;after:ProductionTask|null}>
}

export type TaskContribution = {
  taskId:string
  title:string
  state:'retained'|'changed'|'removed'|'removal-retained'|'superseded'
}

export type RevisionLineage = {
  schemaVersion:1
  draftVersion:number
  publishedBy:string
  publishedAt:string
  proposals:Array<Pick<AppliedProposalSource,
    'proposalId'|'baseRevision'|'briefRevision'|'decisionId'|'actorId'|'decidedAt'|'draftVersion'> & {tasks:TaskContribution[]}>
  legacyProposalIds:string[]
  unlinkedTaskIds:string[]
}
