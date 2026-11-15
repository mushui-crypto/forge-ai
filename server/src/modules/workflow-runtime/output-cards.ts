import {randomUUID} from 'node:crypto'
import type {PoolClient} from 'pg'

import {captureCanvasOutputs,type CardRef as OutputRef} from './output-card-canvas.ts'
type Source = OutputRef & {materialId:string|null}
type Card = {
  id:string; name:string; draftRevision:number; latestConfirmedVersion:number
  createdBy:string; createdAt:string; updatedAt:string
}
type Version = {version:number; sourceDraftRevision:number; confirmedBy:string; confirmedAt:string}

const cardFields = 'id, name, draft_revision AS "draftRevision", latest_confirmed_version AS "latestConfirmedVersion", created_by AS "createdBy", created_at::text AS "createdAt", updated_at::text AS "updatedAt"'
const versionFields = 'version, source_draft_revision AS "sourceDraftRevision", confirmed_by AS "confirmedBy", confirmed_at::text AS "confirmedAt"'
const maxItems = 100

function fail(status:number,code:string,message:string):never {
  throw Object.assign(new Error(message),{status,code})
}

export function parseOutputCardName(value:unknown) {
  if(typeof value!=='string'||!value.trim()||value.trim().length>160||value.includes('\0')) {
    fail(422,'VALIDATION','Enter an Output Card name of up to 160 characters.')
  }
  return value.trim()
}

export function parseOutputCardRevision(value:unknown) {
  if(typeof value!=='number'||!Number.isInteger(value)||value<1||value>2147483647) {
    fail(422,'VALIDATION','A valid draft revision is required.')
  }
  return value
}

function validRefId(value:unknown):value is string {
  return typeof value==='string'&&value.length>0&&value.length<=160&&!value.includes('\0')
}

export function parseOutputCardItems(value:unknown):OutputRef[] {
  if(!Array.isArray(value)||value.length>maxItems)fail(422,'VALIDATION','An Output Card supports up to 100 results.')
  const seen=new Set<string>()
  return value.map((item:unknown)=>{
    if(!item||typeof item!=='object'||!('outputId' in item)||!('executionId' in item)
      ||!validRefId(item.outputId)||!(item.executionId===null||validRefId(item.executionId))||seen.has(item.outputId)) {
      fail(422,'VALIDATION','Choose distinct results with valid Run and output identifiers.')
    }
    seen.add(item.outputId)
    return {executionId:item.executionId,outputId:item.outputId}
  })
}

async function resolveSources(client:PoolClient,projectId:string,items:OutputRef[]) {
  const workflow=items.filter(item=>item.executionId!==null)
  const canvas=items.filter(item=>item.executionId===null)
  const {rows}=await client.query<Source>(`
    SELECT s.execution_id AS "executionId", s.output_id AS "outputId", s.material_id AS "materialId"
    FROM unnest($2::text[], $3::text[]) WITH ORDINALITY AS requested(execution_id, output_id, position)
    JOIN workflow_output_slots s ON s.project_id=$1 AND s.execution_id=requested.execution_id AND s.output_id=requested.output_id
    JOIN workflow_output_batches b ON b.batch_id=s.batch_id AND b.project_id=s.project_id AND b.execution_id=s.execution_id
      AND b.node_run_id=s.node_run_id AND b.attempt=s.attempt
    JOIN workflow_node_attempts a ON a.project_id=s.project_id AND a.execution_id=s.execution_id
      AND a.node_run_id=s.node_run_id AND a.attempt=s.attempt AND a.state='succeeded'
    WHERE s.data_type='text@1' OR (s.data_type='material.image@1' AND s.media_type IN ('image/png','image/jpeg'))
    ORDER BY requested.position`,[projectId,workflow.map(item=>item.executionId),workflow.map(item=>item.outputId)])
  const snapshots=await client.query<Source>(`SELECT NULL AS "executionId",id AS "outputId",material_id AS "materialId"
    FROM workflow_output_card_canvas_sources WHERE project_id=$1 AND id=ANY($2::text[])`,[projectId,canvas.map(item=>item.outputId)])
  rows.push(...snapshots.rows)
  if(rows.length!==items.length)fail(404,'OUTPUT_NOT_FOUND','An eligible committed result was not found.')
  return rows
}

export class OutputCards {
  private readonly client:PoolClient
  private readonly projectId:string

  constructor(client:PoolClient,projectId:string) {
    this.client=client
    this.projectId=projectId
  }

  async create(name:string,actorId:string) {
    const {rows:[card]}=await this.client.query<Card>(`
      INSERT INTO workflow_output_cards(project_id,id,name,created_by) VALUES($1,$2,$3,$4) RETURNING ${cardFields}`,
      [this.projectId,randomUUID(),name,actorId])
    return {...card!,items:[]}
  }

  private async card(id:string,lock=false) {
    const {rows:[card]}=await this.client.query<Card>(`
      SELECT ${cardFields} FROM workflow_output_cards WHERE project_id=$1 AND id=$2 ${lock?'FOR UPDATE':'FOR SHARE'}`,[this.projectId,id])
    if(!card)fail(404,'NOT_FOUND','Output Card not found.')
    return card
  }

  private async draft(id:string) {
    const {rows}=await this.client.query<OutputRef>(`
      SELECT execution_id AS "executionId",output_id AS "outputId"
      FROM workflow_output_card_draft_items WHERE project_id=$1 AND card_id=$2 ORDER BY position`,[this.projectId,id])
    return rows
  }

  async list(after:string|null,limit:number) {
    const {rows}=await this.client.query<Card>(`
      SELECT ${cardFields} FROM workflow_output_cards
      WHERE project_id=$1 AND ($2::text IS NULL OR id>$2) ORDER BY id LIMIT $3`,[this.projectId,after,limit+1])
    const items=rows.slice(0,limit)
    return {items,nextAfter:rows.length>limit?items.at(-1)!.id:null}
  }

  async get(id:string) {
    const card=await this.card(id)
    return {...card,items:await this.draft(id)}
  }

  private async editable(id:string,expectedRevision:number) {
    const card=await this.card(id,true)
    if(card.draftRevision!==expectedRevision)fail(409,'DRAFT_REVISION_CONFLICT','The Output Card draft has changed.')
    return card
  }

  async addCanvasItems(id:string,canvasId:string,revision:number,ids:string[]) {
    const card=await this.card(id,true)
    const additions=await captureCanvasOutputs(this.client,this.projectId,canvasId,revision,ids)
    return this.appendItems(card,additions)
  }

  async addWorkflowItems(id:string,items:OutputRef[]) {
    return this.appendItems(await this.card(id,true),items)
  }

  private async appendItems(card:Card,additions:OutputRef[]) {
    const previous=await this.draft(card.id)
    const items=[...new Map([...previous,...additions].map(item=>[item.outputId,item])).values()]
    if(items.length>maxItems)fail(422,'VALIDATION','An Output Card supports up to 100 results.')
    return this.saveDraft(card.id,card.draftRevision,items)
  }

  async draftItem(id:string,outputId:string) {
    const item=(await this.draft(id)).find(item=>item.outputId===outputId)
    if(!item)fail(404,'NOT_FOUND','Draft result not found.')
    return item
  }

  async saveDraft(id:string,expectedRevision:number,items:OutputRef[]) {
    await this.editable(id,expectedRevision)
    await resolveSources(this.client,this.projectId,items)
    await this.client.query('DELETE FROM workflow_output_card_draft_items WHERE project_id=$1 AND card_id=$2',[this.projectId,id])
    await this.client.query(`
      INSERT INTO workflow_output_card_draft_items(project_id,card_id,execution_id,output_id,position,canvas_source_id)
      SELECT $1,$2,execution_id,output_id,ordinality-1,CASE WHEN execution_id IS NULL THEN output_id END FROM unnest($3::text[],$4::text[]) WITH ORDINALITY AS refs(execution_id,output_id,ordinality)`,
      [this.projectId,id,items.map(item=>item.executionId),items.map(item=>item.outputId)])
    const {rows:[card]}=await this.client.query<Card>(`
      UPDATE workflow_output_cards SET draft_revision=draft_revision+1,updated_at=now()
      WHERE project_id=$1 AND id=$2 RETURNING ${cardFields}`,[this.projectId,id])
    return {...card!,items}
  }

  async confirm(id:string,expectedRevision:number,actorId:string) {
    const card=await this.editable(id,expectedRevision)
    const {rows:[prior]}=await this.client.query<Version>(`
      SELECT ${versionFields} FROM workflow_output_card_versions WHERE project_id=$1 AND card_id=$2 AND source_draft_revision=$3`,
      [this.projectId,id,expectedRevision])
    if(prior)return this.version(id,prior.version,false)
    const items=await this.draft(id)
    if(!items.length)fail(422,'EMPTY_OUTPUT_CARD','Add a result before confirming the Output Card.')
    const sources=await resolveSources(this.client,this.projectId,items)
    const materialIds=[...new Set(sources.flatMap(source=>source.materialId?[source.materialId]:[]))]
    const {rows:materials}=await this.client.query<{id:string;state:string}>(`
      SELECT material_id AS id,payload->>'storageState' AS state FROM material_metadata
      WHERE project_id=$1 AND material_id=ANY($2::text[]) ORDER BY material_id FOR UPDATE`,[this.projectId,materialIds])
    const available=new Set(materials.filter(material=>['verified','referenced'].includes(material.state)).map(material=>material.id))
    const unavailable=sources.find(source=>source.materialId&&!available.has(source.materialId))
    if(unavailable)fail(409,'OUTPUT_UNAVAILABLE',`Output ${unavailable.outputId} is no longer available.`)

    const version=card.latestConfirmedVersion+1
    await this.client.query(`
      INSERT INTO workflow_output_card_versions(project_id,card_id,version,source_draft_revision,confirmed_by) VALUES($1,$2,$3,$4,$5)`,
      [this.projectId,id,version,expectedRevision,actorId])
    await this.client.query(`
      INSERT INTO workflow_output_card_version_items(project_id,card_id,version,execution_id,output_id,position,canvas_source_id)
      SELECT project_id,card_id,$3,execution_id,output_id,position,canvas_source_id
      FROM workflow_output_card_draft_items WHERE project_id=$1 AND card_id=$2`,[this.projectId,id,version])
    for(const materialId of materialIds) {
      await this.client.query(`
        INSERT INTO material_references(id,project_id,material_id,owner_type,owner_id,payload)
        VALUES($1,$2,$3,'output_card_version',$4,$5)`,
        [randomUUID(),this.projectId,materialId,`${id}:${version}`,{cardId:id,version}])
    }
    await this.client.query(`
      UPDATE workflow_output_cards SET latest_confirmed_version=$3,updated_at=now() WHERE project_id=$1 AND id=$2`,
      [this.projectId,id,version])
    return this.version(id,version,false)
  }

  async versions(id:string,after:number,limit:number) {
    await this.card(id)
    const {rows}=await this.client.query<Version>(`
      SELECT ${versionFields} FROM workflow_output_card_versions
      WHERE project_id=$1 AND card_id=$2 AND version>$3 ORDER BY version LIMIT $4`,[this.projectId,id,after,limit+1])
    const items=rows.slice(0,limit)
    return {items,nextAfter:rows.length>limit?items.at(-1)!.version:null}
  }

  async version(id:string,version:number,checkCard=true) {
    if(checkCard)await this.card(id)
    const {rows:[entry]}=await this.client.query<Version>(`
      SELECT ${versionFields} FROM workflow_output_card_versions WHERE project_id=$1 AND card_id=$2 AND version=$3`,[this.projectId,id,version])
    if(!entry)fail(404,'NOT_FOUND','Output Card version not found.')
    const {rows:items}=await this.client.query(`
      SELECT i.execution_id AS "executionId",i.output_id AS "outputId",s.node_run_id AS "nodeRunId",
        s.attempt,s.port_id AS "portId",s.item_index AS "itemIndex",COALESCE(s.data_type,CASE WHEN c.media_type='text/plain' THEN 'text@1' ELSE 'material.image@1' END) AS "dataType",
        COALESCE(s.media_type,c.media_type) AS "mediaType",COALESCE(s.value_digest,c.sha256) AS "valueDigest",COALESCE(s.simulation,c.simulation) AS simulation,
        c.canvas_id AS "canvasId",c.object_id AS "objectId",c.asset_version_id AS "assetVersionId"
      FROM workflow_output_card_version_items i
      LEFT JOIN workflow_output_slots s USING(project_id,execution_id,output_id)
      LEFT JOIN workflow_output_card_canvas_sources c ON c.project_id=i.project_id AND c.id=i.canvas_source_id
      WHERE i.project_id=$1 AND i.card_id=$2 AND i.version=$3 ORDER BY i.position`,[this.projectId,id,version])
    return {...entry,cardId:id,items}
  }

  async versionItem(id:string,version:number,outputId:string) {
    const {rows:[item]}=await this.client.query<OutputRef>(`
      SELECT execution_id AS "executionId",output_id AS "outputId"
      FROM workflow_output_card_version_items
      WHERE project_id=$1 AND card_id=$2 AND version=$3 AND output_id=$4`,[this.projectId,id,version,outputId])
    if(!item)fail(404,'NOT_FOUND','Confirmed Output Card result not found.')
    return item
  }
}
