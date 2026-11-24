import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { createForgeServer } from '../server/src/index.ts'
import { createPostgresPool, migratePostgres } from '../server/src/persistence/postgres.ts'

try { process.loadEnvFile(new URL('../.env.postgres', import.meta.url)) } catch { /* caller may inject an isolated test database */ }
const connectionString=process.env.DATABASE_URL_TEST
const origin='http://127.0.0.1:4173'
const config={host:'127.0.0.1',port:0,environment:'test',corsOrigins:new Set([origin]),maxBodyBytes:64*1024,apiOnly:true,sessionTtlSeconds:3600,sessionIdleSeconds:1800,loginFailureLimit:5,loginFailureWindowSeconds:60,registrationEnabled:true}
const cookies=response=>response.headers.getSetCookie().map(value=>value.split(';',1)[0])

test('P08.5-C2 project membership, invitations, roles, transfer, and isolation', {skip:!connectionString}, async t=>{
  const pool=createPostgresPool(connectionString,{max:8});t.after(()=>pool.end());await migratePostgres(pool)
  const server=createForgeServer(config,pool);await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)})
  t.after(()=>new Promise(resolve=>server.close(resolve)))
  const base=`http://127.0.0.1:${server.address().port}`
  const request=async(path,{method='GET',body,cookie,csrf}={})=>fetch(`${base}${path}`,{method,headers:{origin,'content-type':'application/json',...(cookie?{cookie}:{}),...(csrf?{'x-csrf-token':csrf}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})})
  const register=async(email)=>{const r=await request('/api/v1/auth/register',{method:'POST',body:{email,password:'Forge-C2-Integration-Password-42!',displayName:email.split('@')[0]}});assert.equal(r.status,201);const data=(await r.json()).data,jar=cookies(r);return {id:data.user.id,email,jar,csrf:data.csrfToken}}
  const mutate=(user,path,method,body)=>request(path,{method,body,cookie:user.jar.join('; '),csrf:user.csrf})
  const suffix=randomUUID(),owner=await register(`owner-${suffix}@forge.example`),inviteeEmail=`member-${suffix}@forge.example`,other=await register(`other-${suffix}@forge.example`)
  const created=await mutate(owner,'/api/v1/projects','POST',{name:'C2 Integration Project'});assert.equal(created.status,201)
  const project=(await created.json()).data.project,projectId=project.id
  const ownerRows=await pool.query("SELECT role,status FROM project_memberships WHERE project_id=$1 AND user_id=$2",[projectId,owner.id]);assert.deepEqual(ownerRows.rows,[{role:'owner',status:'active'}])
  assert.equal((await pool.query('SELECT 1 FROM project_contexts WHERE project_id=$1 AND id=$2',[projectId,project.currentContextId])).rowCount,1)
  const csrfMissing=await request(`/api/v1/projects/${projectId}/members/invitations`,{method:'POST',body:{email:`csrf-${suffix}@forge.example`,role:'editor'},cookie:owner.jar.join('; ')});assert.equal(csrfMissing.status,403)
  const invite=await mutate(owner,`/api/v1/projects/${projectId}/members/invitations`,'POST',{email:inviteeEmail,role:'editor'});assert.equal(invite.status,201)
  const invitation=(await invite.json()).data
  const tokenRows=await pool.query('SELECT token_hash,status FROM project_invitations WHERE id=$1',[invitation.id]);assert.equal(tokenRows.rows[0].status,'pending');assert.notEqual(tokenRows.rows[0].token_hash,invitation.token)
  assert.equal((await mutate(owner,`/api/v1/projects/${projectId}/members/invitations`,'POST',{email:inviteeEmail,role:'viewer'})).status,409)
  const wrongEmail=await register(`wrong-${suffix}@forge.example`)
  assert.equal((await mutate(wrongEmail,'/api/v1/invitations/accept','POST',{token:invitation.token})).status,403)
  const invitee=await register(inviteeEmail)
  assert.equal((await mutate(invitee,'/api/v1/invitations/accept','POST',{token:invitation.token})).status,200)
  assert.equal((await mutate(invitee,'/api/v1/invitations/accept','POST',{token:invitation.token})).status,409)
  assert.equal((await mutate(owner,`/api/v1/projects/${projectId}/members/invitations`,'POST',{email:inviteeEmail,role:'viewer'})).status,409)
  const adminEmail=`admin-${suffix}@forge.example`,adminInvite=await mutate(owner,`/api/v1/projects/${projectId}/members/invitations`,'POST',{email:adminEmail,role:'admin'}),adminInvitation=(await adminInvite.json()).data,adminUser=await register(adminEmail)
  assert.equal(adminInvite.status,201)
  assert.equal((await mutate(adminUser,'/api/v1/invitations/accept','POST',{token:adminInvitation.token})).status,200)
  let members=(await (await request(`/api/v1/projects/${projectId}/members`,{cookie:owner.jar.join('; ')})).json()).data.members
  assert.deepEqual(members.map(x=>x.role).sort(),['admin','editor','owner'])
  assert.equal((await mutate(other,`/api/v1/projects/${projectId}/members`,'GET')).status,404)
  assert.equal((await mutate(owner,`/api/v1/projects/${projectId}/members/me`,'DELETE')).status,409)
  assert.equal((await mutate(owner,`/api/v1/projects/${projectId}/members/${members.find(x=>x.role==='editor').id}/role`,'PATCH',{role:'viewer'})).status,200)
  members=(await (await request(`/api/v1/projects/${projectId}/members`,{cookie:owner.jar.join('; ')})).json()).data.members
  const ownMember=members.find(x=>x.role==='owner')
  assert.equal((await mutate(owner,`/api/v1/projects/${projectId}/members/${ownMember.id}`,'DELETE')).status,409)
  assert.equal((await mutate(owner,`/api/v1/projects/${projectId}/ownership/transfer`,'POST',{membershipId:members.find(x=>x.role==='viewer').id})).status,200)
  const ownerCount=await pool.query("SELECT count(*)::int AS count FROM project_memberships WHERE project_id=$1 AND status='active' AND role='owner'",[projectId]);assert.equal(ownerCount.rows[0].count,1)
  assert.equal((await (await request(`/api/v1/projects/${projectId}/ownership/history`,{cookie:invitee.jar.join('; ')})).json()).data.transfers.length,1)
  assert.equal((await mutate(invitee,`/api/v1/projects/${projectId}`,'DELETE')).status,409)
  assert.equal((await pool.query('SELECT count(*)::int AS count FROM project_ownership_transfers WHERE project_id=$1',[projectId])).rows[0].count,1)
  const adminActor=owner,ownerActor=invitee
  assert.equal((await mutate(adminActor,`/api/v1/projects/${projectId}/members/invitations`,'POST',{email:`admin-denied-${suffix}@forge.example`,role:'admin'})).status,404)
  const adminMember=members.find(x=>x.userId===adminUser.id)
  assert.equal((await mutate(adminActor,`/api/v1/projects/${projectId}/members/${adminMember.id}/role`,'PATCH',{role:'viewer'})).status,404)
  assert.equal((await mutate(adminActor,`/api/v1/projects/${projectId}/members/${adminMember.id}`,'DELETE')).status,404)
  const adminAddedEmail=`admin-added-${suffix}@forge.example`
  const adminAdded=await mutate(adminActor,`/api/v1/projects/${projectId}/members/invitations`,'POST',{email:adminAddedEmail,role:'editor'});assert.equal(adminAdded.status,201)
  const adminAddedToken=(await adminAdded.json()).data.token,adminAddedUser=await register(adminAddedEmail)
  assert.equal((await mutate(adminAddedUser,'/api/v1/invitations/accept','POST',{token:adminAddedToken})).status,200)
  members=(await (await request(`/api/v1/projects/${projectId}/members`,{cookie:ownerActor.jar.join('; ')})).json()).data.members
  const adminAddedMember=members.find(x=>x.userId===adminAddedUser.id)
  assert.equal((await mutate(adminActor,`/api/v1/projects/${projectId}/members/${adminAddedMember.id}/role`,'PATCH',{role:'viewer'})).status,200)
  assert.equal((await mutate(adminActor,`/api/v1/projects/${projectId}/members/${adminAddedMember.id}`,'DELETE')).status,200)
  const parallelEmail=`parallel-${suffix}@forge.example`
  const parallel=await Promise.all([mutate(ownerActor,`/api/v1/projects/${projectId}/members/invitations`,'POST',{email:parallelEmail,role:'viewer'}),mutate(ownerActor,`/api/v1/projects/${projectId}/members/invitations`,'POST',{email:parallelEmail,role:'viewer'})])
  assert.deepEqual(parallel.map(x=>x.status).sort(),[201,409])
  const pendingParallel=(await pool.query("SELECT id FROM project_invitations WHERE project_id=$1 AND invited_email_normalized=$2 AND status='pending'",[projectId,parallelEmail])).rows[0]
  assert.equal((await mutate(ownerActor,`/api/v1/projects/${projectId}/members/invitations/${pendingParallel.id}`,'DELETE')).status,200)
  const resendEmail=`resend-${suffix}@forge.example`,firstSend=await mutate(ownerActor,`/api/v1/projects/${projectId}/members/invitations`,'POST',{email:resendEmail,role:'viewer'}),firstToken=(await firstSend.json()).data
  const resent=await mutate(ownerActor,`/api/v1/projects/${projectId}/members/invitations/${firstToken.id}/resend`,'POST'),resentToken=(await resent.json()).data
  assert.equal(resent.status,200);assert.notEqual(resentToken.token,firstToken.token)
  const resendUser=await register(resendEmail)
  assert.equal((await mutate(resendUser,'/api/v1/invitations/accept','POST',{token:firstToken.token})).status,404)
  assert.equal((await mutate(resendUser,'/api/v1/invitations/accept','POST',{token:resentToken.token})).status,200)
  const declinedEmail=`declined-${suffix}@forge.example`
  const declinedInvite=await mutate(ownerActor,`/api/v1/projects/${projectId}/members/invitations`,'POST',{email:declinedEmail,role:'viewer'}),declinedData=(await declinedInvite.json()).data,declinedUser=await register(declinedEmail)
  assert.equal((await mutate(declinedUser,'/api/v1/invitations/decline','POST',{token:declinedData.token})).status,200)
  const expiredEmail=`expired-${suffix}@forge.example`
  const expiredInvite=await mutate(ownerActor,`/api/v1/projects/${projectId}/members/invitations`,'POST',{email:expiredEmail,role:'viewer'}),expiredData=(await expiredInvite.json()).data,expiredUser=await register(expiredEmail)
  await pool.query("UPDATE project_invitations SET created_at=now()-interval '2 seconds',expires_at=now()-interval '1 second' WHERE id=$1",[expiredData.id])
  assert.equal((await mutate(expiredUser,'/api/v1/invitations/accept','POST',{token:expiredData.token})).status,410)
  assert.equal((await pool.query('SELECT status FROM project_invitations WHERE id=$1',[expiredData.id])).rows[0].status,'expired')
  const unrelatedProject=await mutate(other,'/api/v1/projects','POST',{name:'Separate Project'}),unrelatedId=(await unrelatedProject.json()).data.project.id
  assert.equal((await mutate(ownerActor,`/api/v1/projects/${unrelatedId}/members`,'GET')).status,404)
  const deleteInvite=await mutate(other,`/api/v1/projects/${unrelatedId}/members/invitations`,'POST',{email:`delete-${suffix}@forge.example`,role:'viewer'});assert.equal(deleteInvite.status,201)
  assert.equal((await mutate(ownerActor,`/api/v1/projects/${unrelatedId}`,'DELETE')).status,404)
  assert.equal((await mutate(other,`/api/v1/projects/${unrelatedId}`,'DELETE')).status,202)
  for(let attempt=0;attempt<30&&(await pool.query('SELECT 1 FROM projects WHERE id=$1',[unrelatedId])).rowCount;attempt++)
    await new Promise(resolve=>setTimeout(resolve,200))
  assert.equal((await pool.query('SELECT 1 FROM projects WHERE id=$1',[unrelatedId])).rowCount,0)
  assert.equal((await pool.query('SELECT 1 FROM project_memberships WHERE project_id=$1',[unrelatedId])).rowCount,0)
  assert.equal((await pool.query('SELECT 1 FROM project_invitations WHERE project_id=$1',[unrelatedId])).rowCount,0)
  const provisioned=(await (await mutate(other,'/api/v1/projects/default','POST')).json()).data.projects[0]
  assert.equal((await mutate(other,`/api/v1/projects/${provisioned.id}`,'DELETE')).status,202)
  for(let attempt=0;attempt<30&&(await pool.query('SELECT 1 FROM projects WHERE id=$1',[provisioned.id])).rowCount;attempt++)
    await new Promise(resolve=>setTimeout(resolve,200))
  const replacement=(await (await mutate(other,'/api/v1/projects','GET')).json()).data.projects
  assert.equal(replacement.length,1)
  assert.notEqual(replacement[0].id,provisioned.id)
  const transferTarget=members.find(x=>x.userId===owner.id)
  const concurrentTransfers=await Promise.all([mutate(ownerActor,`/api/v1/projects/${projectId}/ownership/transfer`,'POST',{membershipId:transferTarget.id}),mutate(ownerActor,`/api/v1/projects/${projectId}/ownership/transfer`,'POST',{membershipId:transferTarget.id})])
  assert.deepEqual(concurrentTransfers.map(x=>x.status).sort(),[200,404])
  const finalOwnerCount=await pool.query("SELECT count(*)::int AS count FROM project_memberships WHERE project_id=$1 AND status='active' AND role='owner'",[projectId]);assert.equal(finalOwnerCount.rows[0].count,1)
  await assert.rejects(()=>pool.query('DELETE FROM projects WHERE id=$1',[projectId]),error=>error.code==='23503')
  assert.equal((await mutate(invitee,`/api/v1/projects/${projectId}/members/me`,'DELETE')).status,200)
  const beforeFailedTransfer=(await pool.query("SELECT user_id FROM project_memberships WHERE project_id=$1 AND status='active' AND role='owner'",[projectId])).rows[0].user_id
  const adminToEdit=members.find(x=>x.userId===adminUser.id)
  const parallelRoleChanges=await Promise.all([mutate(adminActor,`/api/v1/projects/${projectId}/members/${adminToEdit.id}/role`,'PATCH',{role:'editor'}),mutate(adminActor,`/api/v1/projects/${projectId}/members/${adminToEdit.id}/role`,'PATCH',{role:'viewer'})])
  assert.deepEqual(parallelRoleChanges.map(x=>x.status),[200,200])
  assert.ok(['editor','viewer'].includes((await pool.query('SELECT role FROM project_memberships WHERE id=$1',[adminToEdit.id])).rows[0].role))
  assert.equal((await mutate(adminActor,`/api/v1/projects/${projectId}/ownership/transfer`,'POST',{membershipId:'missing-membership'})).status,400)
  assert.equal((await pool.query("SELECT user_id FROM project_memberships WHERE project_id=$1 AND status='active' AND role='owner'",[projectId])).rows[0].user_id,beforeFailedTransfer)
  assert.equal((await pool.query('SELECT count(*)::int AS count FROM project_ownership_transfers WHERE project_id=$1',[projectId])).rows[0].count,2)
  const triggerSuffix=randomUUID().replaceAll('-',''),functionName=`c2_fail_transfer_${triggerSuffix}`,triggerName=`c2_fail_transfer_${triggerSuffix}`
  await pool.query(`CREATE FUNCTION ${functionName}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Injected C2 transfer failure'; END $$`)
  await pool.query(`CREATE TRIGGER ${triggerName} BEFORE INSERT ON project_ownership_transfers FOR EACH ROW EXECUTE FUNCTION ${functionName}()`)
  try {
    const failedTransfer=await mutate(adminActor,`/api/v1/projects/${projectId}/ownership/transfer`,'POST',{membershipId:adminToEdit.id});assert.equal(failedTransfer.status,503)
    assert.equal((await pool.query("SELECT user_id FROM project_memberships WHERE project_id=$1 AND status='active' AND role='owner'",[projectId])).rows[0].user_id,beforeFailedTransfer)
    assert.equal((await pool.query('SELECT count(*)::int AS count FROM project_ownership_transfers WHERE project_id=$1',[projectId])).rows[0].count,2)
  } finally { await pool.query(`DROP TRIGGER ${triggerName} ON project_ownership_transfers`);await pool.query(`DROP FUNCTION ${functionName}()`) }
  assert.equal((await request(`/api/v1/projects/${projectId}/members`)).status,401)
  await pool.query("UPDATE identity_sessions SET created_at=now()-interval '2 seconds',idle_expires_at=now()-interval '1 second',expires_at=now()-interval '1 second' WHERE user_id=$1",[owner.id])
  assert.equal((await request(`/api/v1/projects/${projectId}/members`,{cookie:owner.jar.join('; ')})).status,401)
})
