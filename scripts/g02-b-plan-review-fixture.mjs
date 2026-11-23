import {randomUUID} from 'node:crypto'

export async function seedBrief(pool,projectId,actorId) {
  const id=randomUUID()
  const client=await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query('INSERT INTO production_plans(project_id,id,creator_user_id,title,draft) VALUES ($1,$2,$3,$4,$5)',[projectId,id,actorId,'Review fixture',{}])
    for(const revision of [1,2])await client.query('INSERT INTO production_brief_revisions(project_id,plan_id,revision,snapshot) VALUES ($1,$2,$3,$4)',[
      projectId,id,revision,{brief:{intentText:`Fixture brief revision ${revision}`,fields:{},materialIds:[]}}])
    await client.query('INSERT INTO production_plan_revisions(project_id,plan_id,revision,brief_revision,snapshot) VALUES ($1,$2,1,2,$3)',[
      projectId,id,{title:'Fixture production plan',tasks:[]}])
    await client.query('UPDATE production_plans SET head_revision=1,brief_revision=2 WHERE project_id=$1 AND id=$2',[projectId,id])
    await client.query('COMMIT')
    return id
  } catch(error){await client.query('ROLLBACK');throw error}
  finally{client.release()}
}

export const reviewSteps=id=>[1,2].map((revision,index)=>({title:`读取版本 ${revision}`,description:'版本读取测试',tool:'production_brief.get',
  input:{planId:id,revision},dependsOn:index?[0]:[],expectedOutput:'结构化 Brief',completionCriteria:'返回指定版本'}))

export async function seedWorkflow(pool,projectId) {
  const id=randomUUID(),at=new Date().toISOString()
  const definition={id,projectId,revision:1,createdAt:at,name:'Review Workflow',nodes:[],edges:[]}
  await pool.query('INSERT INTO workflow_definitions(id,project_id,revision,created_at,payload) VALUES ($1,$2,1,$3,$4)',[id,projectId,at,definition])
  await pool.query('INSERT INTO workflow_definition_revisions(project_id,definition_id,revision,created_at,payload) VALUES ($1,$2,1,$3,$4)',[projectId,id,at,definition])
  return id
}
