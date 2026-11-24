import { DangerConfirmation, type DangerAction } from '@/components/ui/danger-confirmation'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowRight, Check, Copy, LogOut, Plus, RefreshCw, Shield, Trash2, UserPlus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import './membership.css'

type User={id:string;email:string;displayName:string}
type Project={id:string;name:string;deletionState?:'pending'|'failed';role:'owner'|'admin'|'editor'|'viewer'}
type Member={id:string;userId:string;email:string;displayName:string;role:Project['role']}
type Invitation={id:string;email:string;role:Exclude<Project['role'],'owner'>;status:string;expiresAt:string}
type Envelope<T>={data:T|null;error:{code:string;message:string}|null}

export default function MembershipWorkspace({embedded=false,initialProjectId=''}:{embedded?:boolean;initialProjectId?:string}={}){
 const [user,setUser]=useState<User|null>(null),[csrf,setCsrf]=useState(''),[projects,setProjects]=useState<Project[]>([]),[projectId,setProjectId]=useState(initialProjectId),[members,setMembers]=useState<Member[]>([]),[invitations,setInvitations]=useState<Invitation[]>([]),[history,setHistory]=useState<{id:string;from:{email:string};to:{email:string};occurredAt:string}[]>([])
 const [email,setEmail]=useState(''),[password,setPassword]=useState(''),[name,setName]=useState(''),[inviteEmail,setInviteEmail]=useState(''),[inviteRole,setInviteRole]=useState<'admin'|'editor'|'viewer'>('editor'),[token,setToken]=useState(new URLSearchParams(location.search).get('invite')||''),[newLink,setNewLink]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
 const [danger,setDanger]=useState<DangerAction|null>(null)
 const projectPicker=useRef<HTMLSelectElement>(null)
 async function api<T>(path:string,options:RequestInit={}){const response=await fetch(path,{...options,credentials:'same-origin',headers:{...(options.body?{'content-type':'application/json'}:{}),...(csrf?{'x-csrf-token':csrf}:{}),...options.headers}});const body=await response.json() as Envelope<T>;if(!response.ok)throw new Error(body.error?.message||`Request failed (${response.status})`);return body.data as T}
 async function refreshProjects(){const response=await api<{projects:Project[]}>('/api/v1/projects');setProjects(response.projects);setProjectId(current=>response.projects.some(p=>p.id===current)?current:response.projects[0]?.id||'')}
 async function checkSession(){try{const response=await api<{user:User;csrfToken:string}>('/api/v1/auth/me');setUser(response.user);setCsrf(response.csrfToken);await refreshProjects()}catch{setUser(null);setCsrf('')}}
 useEffect(()=>{void checkSession()},[])
 async function loadProject(id:string){if(!id){setMembers([]);setInvitations([]);setHistory([]);return}try{const [m,i,h]=await Promise.all([api<{members:Member[]}>(`/api/v1/projects/${id}/members`),api<{invitations:Invitation[]}>(`/api/v1/projects/${id}/members/invitations`).catch(()=>({invitations:[]})),api<{transfers:typeof history}>(`/api/v1/projects/${id}/ownership/history`)]);setMembers(m.members);setInvitations(i.invitations);setHistory(h.transfers)}catch(e){setError((e as Error).message)}}
 useEffect(()=>{if(user)void loadProject(projectId)},[projectId,user?.id])
 async function run(action:()=>Promise<void>){setBusy(true);setError('');setNotice('');try{await action()}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
 async function signIn(event:FormEvent){event.preventDefault();await run(async()=>{const response=await api<{user:User;csrfToken:string}>('/api/v1/auth/login',{method:'POST',body:JSON.stringify({email,password})});setUser(response.user);setCsrf(response.csrfToken);setPassword('');await refreshProjects()})}
 async function signOut(){await run(async()=>{await api('/api/v1/auth/logout',{method:'POST'});setUser(null);setProjects([]);setProjectId('');setCsrf('')})}
 async function createProject(event:FormEvent){event.preventDefault();await run(async()=>{await api('/api/v1/projects',{method:'POST',body:JSON.stringify({name})});setName('');await refreshProjects();setNotice('Project created')})}
 async function invite(event:FormEvent){event.preventDefault();await run(async()=>{const response=await api<{id:string;token:string;expiresAt:string}>(`/api/v1/projects/${projectId}/members/invitations`,{method:'POST',body:JSON.stringify({email:inviteEmail,role:current?.role==='admin'?'editor':inviteRole})});setInviteEmail('');setNewLink(`${location.origin}/?mode=server&invite=${response.token}`);await loadProject(projectId)})}
 async function updateRole(member:Member,role:string){await run(async()=>{await api(`/api/v1/projects/${projectId}/members/${member.id}/role`,{method:'PATCH',body:JSON.stringify({role})});await loadProject(projectId)})}
 function remove(member:Member,opener:HTMLElement){setDanger({
  title:'移除成员？',description:`「${member.email}」将失去对此项目的访问权限。`,confirmLabel:'移除成员',opener,
  run:async()=>{await api(`/api/v1/projects/${projectId}/members/${member.id}`,{method:'DELETE'});await loadProject(projectId)}
 })}
 function transfer(member:Member,opener:HTMLElement){setDanger({
  title:'转移所有权？',description:`「${member.email}」将成为项目所有者，你将变为管理员。`,confirmLabel:'转移所有权',opener,
  run:async()=>{await api(`/api/v1/projects/${projectId}/ownership/transfer`,{method:'POST',body:JSON.stringify({membershipId:member.id})});await Promise.all([loadProject(projectId),refreshProjects()]).catch(()=>setError('所有权已转移，无法刷新项目列表。'))}
 })}
 async function requestDeletion(){
  await api(`/api/v1/projects/${projectId}`,{method:'DELETE'})
  setProjects(items=>items.map(item=>item.id===projectId?{...item,deletionState:'pending'}:item))
 }
 function deleteProject(opener:HTMLElement){if(!current)return;setDanger({
  title:'永久删除项目？',description:`「${current.name}」及其项目数据和专属云端文件将被永久删除。此操作不可撤销。`,confirmLabel:'删除项目',opener,
  run:requestDeletion
 })}
 async function respond(accept:boolean){await run(async()=>{await api(`/api/v1/invitations/${accept?'accept':'decline'}`,{method:'POST',body:JSON.stringify({token})});setToken('');setNotice(accept?'Invitation accepted':'Invitation declined');await refreshProjects()})}
 const current=projects.find(p=>p.id===projectId)
 const hasPending=projects.some(item=>item.deletionState==='pending')
 useEffect(()=>{
  if(!hasPending)return
  const timer=setInterval(()=>void refreshProjects().catch(()=>{}),2500)
  return ()=>clearInterval(timer)
 },[hasPending,user?.id])

 return <section className="membership-workspace">
  {!embedded&&<header className="membership-heading"><div><span className="membership-kicker">SERVER MODE</span><h1>Project members</h1></div>{user&&<button className="membership-signout" onClick={()=>void signOut()}><LogOut size={15}/>Sign out</button>}</header>}
  {!user?<div className="membership-auth-grid"><form className="membership-form" onSubmit={signIn}><h2>Sign in</h2><label>Email<input type="email" autoComplete="username" required value={email} onChange={e=>setEmail(e.target.value)}/></label><label>Password<input type="password" autoComplete="current-password" required value={password} onChange={e=>setPassword(e.target.value)}/></label><Button className="ui-button primary" disabled={busy}>Sign in <ArrowRight size={15}/></Button></form><form className="membership-form" onSubmit={e=>{e.preventDefault();void run(async()=>{const response=await api<{user:User;csrfToken:string}>('/api/v1/auth/register',{method:'POST',body:JSON.stringify({email,password,displayName:email.split('@')[0]})});setUser(response.user);setCsrf(response.csrfToken);await refreshProjects()})}}><h2>Create account</h2><label>Email<input type="email" autoComplete="email" required value={email} onChange={e=>setEmail(e.target.value)}/></label><label>Password<input type="password" autoComplete="new-password" minLength={6} required value={password} onChange={e=>setPassword(e.target.value)}/></label><Button className="ui-button" disabled={busy}>Create account</Button></form></div>:<>
   <div className="membership-toolbar"><label>Project<select ref={projectPicker} value={projectId} onChange={e=>setProjectId(e.target.value)}><option value="">Select project</option>{projects.map(p=><option key={p.id} value={p.id}>{p.name} · {p.role}</option>)}</select></label><form className="membership-create" onSubmit={e=>void createProject(e)}><label>New project<input value={name} onChange={e=>setName(e.target.value)} maxLength={120} placeholder="Project name" required/></label><Button className="ui-button" disabled={busy}><Plus size={15}/>Create</Button></form>{current?.role==='owner'&&!current.deletionState&&<button className="membership-delete" disabled={busy} onClick={event=>deleteProject(event.currentTarget)}><Trash2 size={14}/>Delete project</button>}</div>
   <div className="membership-grid">{current?.deletionState?<div>
    <p role="status">{current.deletionState==='pending'?'删除中':'删除失败'}</p>
    {current.deletionState==='failed'&&current.role==='owner'&&<Button variant="outline" disabled={busy} onClick={()=>void run(requestDeletion)}>重试删除</Button>}
   </div>:current?<><section className="membership-section"><div className="membership-section-head"><h2>{embedded?'成员列表':'Members'} <span>{members.length}</span></h2><Shield size={17}/></div><div className="membership-table-wrap"><table><thead><tr><th>Member</th><th>Role</th><th>Actions</th></tr></thead><tbody>{members.map(member=><tr key={member.id}><td><strong>{member.displayName}</strong><small>{member.email}</small></td><td><span className={`membership-role role-${member.role}`}>{member.role}</span></td><td>{current.role==='owner'&&member.role!=='owner'?<div className="membership-actions"><select aria-label={`Role for ${member.email}`} value={member.role} onChange={e=>void updateRole(member,e.target.value)}><option value="admin">Admin</option><option value="editor">Editor</option><option value="viewer">Viewer</option></select><button disabled={busy} onClick={event=>transfer(member,event.currentTarget)} title="Transfer ownership">Make owner</button><button disabled={busy} onClick={event=>remove(member,event.currentTarget)} title="Remove member"><X size={15}/></button></div>:current.role==='admin'&&member.role!=='owner'&&member.role!=='admin'&&member.userId!==user?.id?<div className="membership-actions"><select aria-label={`Role for ${member.email}`} value={member.role} onChange={e=>void updateRole(member,e.target.value)}><option value="editor">Editor</option><option value="viewer">Viewer</option></select><button disabled={busy} onClick={event=>remove(member,event.currentTarget)}>Remove</button></div>:member.userId===user?.id&&current.role!=='owner'?<button onClick={()=>void run(async()=>{await api(`/api/v1/projects/${projectId}/members/me`,{method:'DELETE'});await refreshProjects()})}>Leave project</button>:null}</td></tr>)}</tbody></table></div>
   {current.role==='owner'&&<form className="membership-invite" onSubmit={e=>void invite(e)}><label>Email<input type="email" required value={inviteEmail} onChange={e=>setInviteEmail(e.target.value)} placeholder="name@example.com"/></label><label>Role<select value={inviteRole} onChange={e=>setInviteRole(e.target.value as typeof inviteRole)}><option value="admin">Admin</option><option value="editor">Editor</option><option value="viewer">Viewer</option></select></label><Button className="ui-button primary" disabled={busy}><UserPlus size={15}/>Invite</Button></form>}
   {current.role==='admin'&&<form className="membership-invite" onSubmit={e=>void invite(e)}><label>Email<input type="email" required value={inviteEmail} onChange={e=>setInviteEmail(e.target.value)} placeholder="name@example.com"/></label><input type="hidden" value="editor"/><Button className="ui-button primary" disabled={busy}><UserPlus size={15}/>Invite Editor</Button></form>}
   {newLink&&<div className="membership-link" role="status"><span>Invitation link</span><code>{newLink}</code><button onClick={()=>void navigator.clipboard.writeText(newLink)} aria-label="Copy invitation link"><Copy size={15}/></button></div>}
   </section><aside className="membership-section membership-side"><div className="membership-section-head"><h2>Invitations</h2><RefreshCw size={16}/></div>{invitations.length?invitations.map(item=><div className="membership-invitation" key={item.id}><div><strong>{item.email}</strong><small>{item.role} · {item.status}</small></div>{item.status==='pending'&&current.role==='owner'&&<><button onClick={()=>void run(async()=>{const x=await api<{token:string}>(`/api/v1/projects/${projectId}/members/invitations/${item.id}/resend`,{method:'POST'});setNewLink(`${location.origin}/?mode=server&invite=${x.token}`);await loadProject(projectId)})}>Resend</button><button onClick={()=>void run(async()=>{await api(`/api/v1/projects/${projectId}/members/invitations/${item.id}`,{method:'DELETE'});await loadProject(projectId)})}>Revoke</button></>}</div>):<p className="membership-empty">No invitations</p>}
    <form className="membership-accept" onSubmit={e=>{e.preventDefault();void respond(true)}}><label>Invitation token<input value={token} onChange={e=>setToken(e.target.value)} placeholder="Paste invitation token"/></label><div><Button className="ui-button" disabled={busy||!token}>Accept</Button><Button className="ui-button" disabled={busy||!token} onClick={e=>{e.preventDefault();void respond(false)}}>Decline</Button></div></form>
    <div className="membership-section-head history-head"><h2>Ownership history</h2></div>{history.map(item=><p className="membership-history" key={item.id}>{item.from.email} → {item.to.email}<small>{new Date(item.occurredAt).toLocaleString()}</small></p>)}
   </aside></>:<div className="membership-empty-state"><Shield size={22}/><strong>No server project</strong><span>Create a project above or accept an invitation.</span><form className="membership-accept" onSubmit={e=>{e.preventDefault();void respond(true)}}><label>Invitation token<input value={token} onChange={e=>setToken(e.target.value)} placeholder="Paste invitation token"/></label><div><Button className="ui-button" disabled={busy||!token}>Accept</Button><Button className="ui-button" disabled={busy||!token} onClick={e=>{e.preventDefault();void respond(false)}}>Decline</Button></div></form></div>}</div>
  </>}
  {danger&&<DangerConfirmation action={danger} onClose={()=>setDanger(null)} fallbackFocus={()=>projectPicker.current}/>}
  {error&&<p className="membership-error" role="alert">{error}</p>}{notice&&<p className="membership-notice" role="status">{notice} <Check size={15}/></p>}
 </section>
}
