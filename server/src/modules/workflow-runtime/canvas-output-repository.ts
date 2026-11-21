import type {Json} from '../../../../src/infrastructure/repository/contract.ts'
import type {DbExecutor} from '../../persistence/postgres.ts'
import {CanvasExecutionGuardError} from './canvas-binding.ts'
import {canvasOutputVersionSource, type CanvasOutputExecutionV1, type CanvasOutputVersionSource} from './canvas-output-inputs.ts'

export type CanvasOutputType = 'text' | 'image'
export type CanvasOutputInstance = {
  id:string
  objectId:string
  definitionId:string
  definitionRevision:number
  nodeId:string
  resultPortId:string
  generationType:CanvasOutputType
  typeLocked:boolean
  currentVersion:number|null
  currentExecutionId:string|null
  currentOutputId:string|null
  selectionRevision:number
  lastExecutionId:string|null
  retiredAt:string|null
}

export type CanvasOutputResult = {
  version:number
  executionId:string
  outputId:string
  nodeRunId:string
  attempt:number
  portId:string
  itemIndex:number
  dataType:'text@1'|'material.image@1'
  valueDigest:string
  materialId:string|null
  sha256:string|null
  byteLength:number|null
  mediaType:'image/png'|'image/jpeg'|null
  simulation:boolean
  createdAt:string
  source?:CanvasOutputVersionSource|null
}

type OutputIdentity = Pick<CanvasOutputInstance,'id'|'objectId'|'definitionId'|'nodeId'>
type OutputBinding = Pick<CanvasOutputInstance,'definitionRevision'|'resultPortId'|'generationType'>
type ResultIdentity = Pick<CanvasOutputResult,'executionId'|'outputId'>

const instanceFields = `
  o.id, o.object_id AS "objectId", o.definition_id AS "definitionId",
  d.revision AS "definitionRevision", o.node_id AS "nodeId", o.result_port_id AS "resultPortId",
  o.generation_type AS "generationType", o.type_locked AS "typeLocked",
  o.current_version AS "currentVersion", h.execution_id AS "currentExecutionId",
  h.output_id AS "currentOutputId", o.selection_revision AS "selectionRevision",
  o.last_execution_id AS "lastExecutionId", o.retired_at::text AS "retiredAt"`

const instanceSource = `
  FROM workflow_canvas_outputs o
  JOIN canvas_objects c ON c.project_id=o.project_id AND c.document_id=o.canvas_id AND c.id=o.object_id
    AND c.payload#>>'{content,workflowBinding,workflowDefinitionId}'=o.definition_id
    AND c.payload#>>'{content,workflowBinding,nodeId}'=o.node_id
    AND c.payload#>'{content,workflowBinding,bindingVersion}'='1'::jsonb
  JOIN workflow_definition_revisions d ON d.project_id=o.project_id AND d.definition_id=o.definition_id
    AND to_jsonb(d.revision)=c.payload#>'{content,workflowBinding,definitionRevision}'
  LEFT JOIN workflow_canvas_output_results h ON h.project_id=o.project_id AND h.canvas_id=o.canvas_id
    AND h.instance_id=o.id AND h.version=o.current_version
  WHERE o.project_id=$1 AND o.canvas_id=$2 AND o.retired_at IS NULL`

const resultFields = `
  h.version, h.execution_id AS "executionId", h.output_id AS "outputId", s.node_run_id AS "nodeRunId",
  s.attempt, s.port_id AS "portId", s.item_index AS "itemIndex", s.data_type AS "dataType",
  s.value_digest AS "valueDigest", s.material_id AS "materialId", s.sha256, s.byte_length::integer AS "byteLength",
  s.media_type AS "mediaType", s.simulation, h.created_at::text AS "createdAt"`

const resultSource = `
  FROM workflow_canvas_output_results h
  JOIN workflow_output_slots s ON s.project_id=h.project_id AND s.execution_id=h.execution_id AND s.output_id=h.output_id`

function fail(status:number,code:string,message:string):never {
  throw new CanvasExecutionGuardError(status,code,message)
}

export async function requireProjectCanvasOutput(db:DbExecutor,projectId:string,canvasId:string) {
  const {rowCount}=await db.query(`SELECT 1 FROM canvas_documents c JOIN projects p ON p.id=c.project_id
    WHERE c.project_id=$1 AND c.id=$2 AND p.payload->>'canvasDraftOwnerId' IS NULL`,[projectId,canvasId])
  if(!rowCount)fail(404,'NOT_FOUND','此画布不支持正式 Workflow Output。')
}

/** Scoped state and history. Mutating operations use the caller's transaction. */
export class CanvasOutputRepository {
  private readonly db:DbExecutor
  private readonly projectId:string
  private readonly canvasId:string

  constructor(db:DbExecutor,projectId:string,canvasId:string) {
    this.db=db
    this.projectId=projectId
    this.canvasId=canvasId
  }

  async create(input:OutputIdentity & OutputBinding):Promise<CanvasOutputInstance> {
    const result=await this.db.query(`
      INSERT INTO workflow_canvas_outputs(project_id,canvas_id,id,object_id,definition_id,definition_revision,node_id,result_port_id,generation_type)
      SELECT c.project_id,c.document_id,$3,c.id,$5,$6,$7,$8,$9
      FROM canvas_objects c
      WHERE c.project_id=$1 AND c.document_id=$2 AND c.id=$4
        AND c.payload#>>'{content,workflowBinding,workflowDefinitionId}'=$5
        AND c.payload#>'{content,workflowBinding,definitionRevision}'=to_jsonb($6::integer)
        AND c.payload#>>'{content,workflowBinding,nodeId}'=$7
        AND c.payload#>'{content,workflowBinding,bindingVersion}'='1'::jsonb
        AND workflow_canvas_output_binding_matches(c.project_id,$5,to_jsonb($6::integer),$7,$8,$9)
      ON CONFLICT DO NOTHING RETURNING id`,
    [this.projectId,this.canvasId,input.id,input.objectId,input.definitionId,input.definitionRevision,input.nodeId,input.resultPortId,input.generationType])
    if(!result.rowCount)fail(409,'OUTPUT_BINDING_CONFLICT','An Output already exists or the Canvas binding changed.')
    return this.require(input.id)
  }

  async get(id:string,lock=false):Promise<CanvasOutputInstance|null> {
    const {rows}=await this.db.query<CanvasOutputInstance>(
      `SELECT ${instanceFields} ${instanceSource} AND o.id=$3 ${lock?'FOR UPDATE OF o':''}`,
      [this.projectId,this.canvasId,id])
    return rows[0]??null
  }

  async list():Promise<CanvasOutputInstance[]> {
    const {rows}=await this.db.query<CanvasOutputInstance>(`SELECT ${instanceFields} ${instanceSource} ORDER BY o.id`,
      [this.projectId,this.canvasId])
    return rows
  }

  async findByNode(definitionId:string,nodeId:string,lock=false):Promise<CanvasOutputInstance|null> {
    const {rows}=await this.db.query<CanvasOutputInstance>(
      `SELECT ${instanceFields} ${instanceSource} AND o.definition_id=$3 AND o.node_id=$4 ${lock?'FOR UPDATE OF o':''}`,
      [this.projectId,this.canvasId,definitionId,nodeId])
    return rows[0]??null
  }

  private async require(id:string,lock=false) {
    const instance=await this.get(id,lock)
    if(!instance)fail(404,'OUTPUT_NOT_FOUND','Workflow Output was not found on this Canvas.')
    return instance
  }

  async checkIdle(instance:CanvasOutputInstance,allowUnknown=false) {
    if(!instance.lastExecutionId)return
    const active=await this.db.query(`SELECT 1 FROM server_workflow_jobs WHERE project_id=$1 AND execution_id=$2
      AND (state IN ('queued','running','waiting_approval') OR state='outcome_unknown' AND (
        NOT $3::boolean OR lease_expires_at>now() OR EXISTS (
          SELECT 1 FROM workflow_output_operations o WHERE o.project_id=$1 AND o.execution_id=$2
          AND (o.state IN ('frozen','staged','recovery_blocked') OR o.manifest_state='frozen' OR o.staging_payload IS NOT NULL)
        ))) LIMIT 1`,[this.projectId,instance.lastExecutionId,allowUnknown])
    if(active.rowCount)fail(409,'OUTPUT_BUSY','Workflow Output already has an active or unresolved execution.')
  }

  async updateBinding(id:string,input:OutputBinding):Promise<CanvasOutputInstance> {
    const instance=await this.require(id,true)
    if(instance.definitionRevision!==input.definitionRevision)fail(409,'OUTPUT_BINDING_CONFLICT','The Canvas binding changed.')
    if(instance.generationType!==input.generationType||instance.resultPortId!==input.resultPortId){
      if(instance.typeLocked)fail(409,'OUTPUT_TYPE_LOCKED','The generation type is locked after the first successful result.')
      await this.checkIdle(instance)
    }
    const updated=await this.db.query(`UPDATE workflow_canvas_outputs SET definition_revision=$4,result_port_id=$5,generation_type=$6
      WHERE project_id=$1 AND canvas_id=$2 AND id=$3
        AND workflow_canvas_output_binding_matches(project_id,definition_id,to_jsonb($4::integer),node_id,$5,$6)`,
    [this.projectId,this.canvasId,id,input.definitionRevision,input.resultPortId,input.generationType])
    if(!updated.rowCount)fail(409,'OUTPUT_BINDING_CONFLICT','The configured managed generator or output port does not match.')
    return this.require(id)
  }

  async reserve(id:string,executionId:string,allowUnknown=false) {
    const instance=await this.require(id,true)
    if(instance.lastExecutionId===executionId)return
    await this.checkIdle(instance,allowUnknown)
    await this.db.query('UPDATE workflow_canvas_outputs SET last_execution_id=$4 WHERE project_id=$1 AND canvas_id=$2 AND id=$3',
      [this.projectId,this.canvasId,id,executionId])
  }

  async history(id:string,{beforeVersion,limit=20}:{beforeVersion?:number;limit?:number}={}) {
    if(!Number.isInteger(limit)||limit<1||limit>100||beforeVersion!==undefined&&
      (!Number.isInteger(beforeVersion)||beforeVersion<1||beforeVersion>2147483647))
      fail(400,'INVALID_REQUEST','Use a valid Output history page.')
    await this.require(id)
    const {rows}=await this.db.query<CanvasOutputResult & {snapshotOutput:CanvasOutputExecutionV1|null;definitionRevision:number|null}>(`
      SELECT ${resultFields}, snap.payload->'canvasOutput' AS "snapshotOutput",
        NULLIF(snap.payload->>'definitionRevision','')::integer AS "definitionRevision" ${resultSource}
      LEFT JOIN workflow_execution_snapshots snap ON snap.project_id=h.project_id AND snap.execution_id=h.execution_id
      WHERE h.project_id=$1 AND h.canvas_id=$2 AND h.instance_id=$3 AND ($4::integer IS NULL OR h.version<$4)
      ORDER BY h.version DESC LIMIT $5`,[this.projectId,this.canvasId,id,beforeVersion??null,limit+1])
    const items=rows.slice(0,limit).map(({snapshotOutput,definitionRevision,...item})=>({...item,
      source:canvasOutputVersionSource(snapshotOutput??undefined,definitionRevision)}))
    return {items,nextBeforeVersion:rows.length>limit?items.at(-1)!.version:null}
  }

  async result(id:string,executionId:string,outputId:string):Promise<(CanvasOutputResult & {value:Json})|null> {
    const {rows}=await this.db.query<CanvasOutputResult & {value:Json}>(`
      SELECT ${resultFields}, a.outputs->s.port_id AS value ${resultSource}
      JOIN workflow_node_attempts a ON a.project_id=s.project_id AND a.execution_id=s.execution_id
        AND a.node_run_id=s.node_run_id AND a.attempt=s.attempt AND a.state='succeeded'
      WHERE h.project_id=$1 AND h.canvas_id=$2 AND h.instance_id=$3 AND h.execution_id=$4 AND h.output_id=$5`,
    [this.projectId,this.canvasId,id,executionId,outputId])
    return rows[0]??null
  }

  async select(id:string,input:ResultIdentity & {expectedSelectionRevision:number}):Promise<CanvasOutputInstance> {
    const instance=await this.require(id,true)
    if(instance.selectionRevision!==input.expectedSelectionRevision)
      fail(409,'OUTPUT_SELECTION_CONFLICT','The current Output selection changed.')
    const result=await this.result(id,input.executionId,input.outputId)
    if(!result)fail(404,'OUTPUT_RESULT_NOT_FOUND','That result is not in this Output history.')
    if(instance.currentVersion===result.version)return instance
    await this.db.query(`UPDATE workflow_canvas_outputs SET current_version=$4,selection_revision=selection_revision+1
      WHERE project_id=$1 AND canvas_id=$2 AND id=$3`,[this.projectId,this.canvasId,id,result.version])
    return this.require(id)
  }

  /** Called after saving the successful Run, in that Run's terminal transaction. */
  async publish(input:ResultIdentity & {id:string;selectionRevision:number;keepSelection?:boolean}):Promise<CanvasOutputInstance> {
    const instance=await this.require(input.id,true)
    if(await this.result(input.id,input.executionId,input.outputId))return instance
    if(instance.lastExecutionId!==input.executionId)
      fail(409,'OUTPUT_EXECUTION_CONFLICT','The Run does not own this Output publication.')
    const {rows:[result]}=await this.db.query<{version:number}>(`
      INSERT INTO workflow_canvas_output_results(project_id,canvas_id,instance_id,version,execution_id,output_id)
      SELECT $1,$2,$3,COALESCE(MAX(version),0)+1,$4,$5 FROM workflow_canvas_output_results
      WHERE project_id=$1 AND canvas_id=$2 AND instance_id=$3 RETURNING version`,
    [this.projectId,this.canvasId,input.id,input.executionId,input.outputId])
    if(!result)throw new Error('Workflow Output history publication failed.')
    if(instance.currentVersion===null||!input.keepSelection&&instance.selectionRevision===input.selectionRevision) {
      await this.db.query(`UPDATE workflow_canvas_outputs SET type_locked=true,current_version=$4,
        selection_revision=selection_revision+1 WHERE project_id=$1 AND canvas_id=$2 AND id=$3`,
      [this.projectId,this.canvasId,input.id,result.version])
    }
    return this.require(input.id)
  }
}
