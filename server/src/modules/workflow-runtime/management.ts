import type {DbExecutor} from '../../persistence/postgres.ts'
import {IdentityError} from '../identity/service.ts'
import type {PersistedWorkflowDefinition,WorkflowImageInput} from '../../../../src/infrastructure/repository/domain.ts'
import {withoutCredentials} from '../workflow-projection/response.ts'

const statuses=['pending','running','paused','awaiting_review','needs_revision','succeeded','failed','cancelled','never']
const pageSize=30
const receiptVersions=`
  SELECT r.committed_at,r.payload->>'actorId' actor_id,
    CASE WHEN service='CanvasWorkflow' THEN result_snapshot->'definition'->>'id'
      WHEN operation_name='workflow.text-template.prepare' THEN result_snapshot->>'definitionId'
      ELSE result_snapshot->>'id' END definition_id,
    CASE WHEN service='CanvasWorkflow' THEN result_snapshot->'definition'->>'revision'
      WHEN operation_name='workflow.text-template.prepare' THEN result_snapshot->>'definitionRevision'
      ELSE result_snapshot->>'revision' END revision
  FROM command_receipts r WHERE r.project_id=$1 AND
    (service='CanvasWorkflow' AND operation_name='save' OR service='ServerModeApi' AND
      operation_name IN ('workflow.create','workflow.update','workflow.copy','workflow.text-template.prepare'))`

function invalid(message:string):never {
  throw new IdentityError('VALIDATION',message,400)
}
function revisionParameter(value:string|null,name:string) {
  if(value===null)return null
  if(!/^[1-9][0-9]{0,9}$/.test(value)||Number(value)>2147483647)invalid(`Invalid ${name}.`)
  return Number(value)
}

export async function listManagedWorkflows(db:DbExecutor,projectId:string,detail:boolean,query:URLSearchParams) {
  const search=(query.get('q')??'').trim()
  const status=query.get('status')
  const after=query.get('after')
  const archived=query.get('archived')
  if(archived!==null&&archived!=='true')invalid('Invalid archive filter.')
  if(search.length>160||status&&!statuses.includes(status)||after!==null&&(!after||after.length>160))
    invalid('Invalid Workflow catalog filter.')
  const {rows}=await db.query<{
    id:string;name:string;revision:number;archived:boolean;updatedAt:string|null;creator:string|null;
    recentRunId:string|null;recentRunAt:string|null;recentRunStatus:string|null;recentRunRevision:number|null;
  }>(`
    WITH page AS (
      SELECT d.id,d.revision,d.created_at,d.payload->>'name' name,d.archived_at IS NOT NULL archived,
        latest.id run_id,latest.status run_status,latest.created_at run_at,latest.workflow_revision run_revision
      FROM workflow_definitions d
      LEFT JOIN LATERAL (
        SELECT e.id,e.status,e.created_at,e.workflow_revision FROM workflow_executions e
        WHERE e.project_id=d.project_id AND e.workflow_definition_id=d.id ORDER BY e.created_at DESC,e.id DESC LIMIT 1
      ) latest ON true
      WHERE d.project_id=$1 AND (d.archived_at IS NOT NULL)=$7 AND ($4::text IS NULL OR d.id>$4)
        AND ($3::text IS NULL OR coalesce(latest.status,'never')=$3)
        AND ($2='' OR strpos(lower(CASE WHEN $5 THEN coalesce(d.payload->>'name','') ELSE 'Workflow' END),lower($2))>0)
      ORDER BY d.id LIMIT $6
    ), receipts AS (${receiptVersions})
    SELECT p.id,p.revision,p.archived,CASE WHEN $5 THEN p.name ELSE 'Workflow' END name,
      to_json(coalesce(w.saved_at,p.created_at)) "updatedAt",
      CASE WHEN $5 THEN creator.display_name END creator,p.run_id "recentRunId",p.run_status "recentRunStatus",
      to_json(p.run_at) "recentRunAt",p.run_revision "recentRunRevision"
    FROM page p
    LEFT JOIN LATERAL (
      SELECT max(committed_at) FILTER(WHERE revision=p.revision::text) saved_at,
        CASE WHEN count(DISTINCT actor_id) FILTER(WHERE revision='1')=1 THEN min(actor_id) FILTER(WHERE revision='1') END creator_id
      FROM receipts WHERE definition_id=p.id
    ) w ON true
    LEFT JOIN identity_users creator ON creator.id=w.creator_id
    ORDER BY p.id`,[projectId,search,status,after,detail,pageSize+1,archived==='true'])
  return {items:rows.slice(0,pageSize).map(row=>({...row,name:withoutCredentials(row.name),creator:withoutCredentials(row.creator)})),
    nextAfter:rows.length>pageSize?rows[pageSize-1]!.id:null}
}

export async function listManagedRevisions(db:DbExecutor,projectId:string,definitionId:string,query:URLSearchParams) {
  const before=revisionParameter(query.get('before'),'revision cursor')
  const {rows}=await db.query<{revision:number;savedAt:string|null}>(`
    WITH receipts AS (${receiptVersions})
    SELECT v.revision,to_json(coalesce(max(r.committed_at),v.created_at)) "savedAt"
    FROM workflow_definition_revisions v
    LEFT JOIN receipts r ON r.definition_id=v.definition_id AND r.revision=v.revision::text
    WHERE v.project_id=$1 AND v.definition_id=$2 AND ($3::int IS NULL OR v.revision<$3)
    GROUP BY v.revision,v.created_at ORDER BY v.revision DESC LIMIT $4`,[projectId,definitionId,before,pageSize+1])
  return {items:rows.slice(0,pageSize),nextBefore:rows.length>pageSize?rows[pageSize-1]!.revision:null}
}

export async function managedCanvasLocations(db:DbExecutor,projectId:string,definitionId:string,query:URLSearchParams) {
  const revision=revisionParameter(query.get('revision'),'revision')
  if(revision===null)invalid('Select a Workflow revision.')
  const version=await db.query('SELECT 1 FROM workflow_definition_revisions WHERE project_id=$1 AND definition_id=$2 AND revision=$3',
    [projectId,definitionId,revision])
  if(!version.rowCount)throw new IdentityError('NOT_FOUND','Workflow revision not found.',404)
  const {rows}=await db.query<{id:string;name:string;exact:boolean}>(`
    SELECT o.document_id id,coalesce(c.payload->>'title',c.payload->>'name',o.document_id) name,bool_and(o.payload->'content'->'workflowBinding'->>'definitionRevision'=$3::text) exact
    FROM canvas_objects o JOIN canvas_documents c ON c.id=o.document_id AND c.project_id=o.project_id
    WHERE o.project_id=$1 AND o.payload->'content'->'workflowBinding'->>'workflowDefinitionId'=$2
    GROUP BY o.document_id,c.payload ORDER BY exact DESC,o.document_id LIMIT 30`,[projectId,definitionId,revision])
  return {items:rows.map(row=>({...row,name:withoutCredentials(row.name)}))}
}

export function workflowAssetReferences(nodes:PersistedWorkflowDefinition['nodes']):WorkflowImageInput[] {
  const references=new Map<string,WorkflowImageInput>()
  for(const node of nodes){
    const parameters=node.parameters
    const active=node.type==='asset.image@1'&&parameters&&typeof parameters==='object'&&!Array.isArray(parameters)
      ?parameters as {assetId?:unknown;versionId?:unknown}:undefined
    const inactive='inputSettings' in node?node.inputSettings?.image:undefined
    for(const reference of [active,inactive]){
      if(!reference)continue
      const {assetId,versionId}=reference
      if((assetId===undefined||assetId==='')&&(versionId===undefined||versionId===''))continue
      if(typeof assetId!=='string'||!assetId.trim()||assetId.length>160||
        typeof versionId!=='string'||!versionId.trim()||versionId.length>160)
        throw new IdentityError('VALIDATION','请选择完整的图片资产版本。',422)
      references.set(JSON.stringify([assetId,versionId]),{assetId,versionId})
    }
  }
  return [...references.values()]
}

export function workflowCopyInput(source:PersistedWorkflowDefinition,name:string) {
  const safe=withoutCredentials(source) as PersistedWorkflowDefinition
  const portable=new Set(['text','name','model','label','size','instruction'])
  return {
    name,
    schemaVersion:'schemaVersion' in safe?safe.schemaVersion:1,
    nodes:safe.nodes.map(node=>({...node,parameters:Object.fromEntries(Object.entries(node.parameters??{}).filter(([key,value])=>
      typeof value==='string'&&(portable.has(key)||node.type==='asset.image@1'&&(key==='assetId'||key==='versionId'))))})),
    edges:safe.edges,
    ...('schemaVersion' in safe&&safe.workflowOutputs?{workflowOutputs:safe.workflowOutputs}:{}),
  }
}
