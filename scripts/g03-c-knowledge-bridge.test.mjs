import assert from 'node:assert/strict'
import {mkdtemp,mkdir,readFile,rm,symlink,writeFile} from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {spawnSync} from 'node:child_process'
import test from 'node:test'

const bridge=path.resolve('scripts/forge-game-knowledge-bridge.py')
const noteText='# Field notes\nCombat feedback should be immediate and legible.\n'

async function fixture(t){
  const root=await mkdtemp(path.join(os.tmpdir(),'forge-g03c-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const vault=path.join(root,'Mushui'),allowed=path.join(vault,'Game Agent'),game=path.join(root,'GameResearch')
  await mkdir(path.join(vault,'.obsidian'),{recursive:true})
  await mkdir(allowed,{recursive:true})
  await mkdir(path.join(allowed,'private'),{recursive:true})
  await mkdir(path.join(allowed,'backups'),{recursive:true})
  await mkdir(path.join(allowed,'scripts'),{recursive:true})
  await mkdir(path.join(game,'scripts'),{recursive:true})
  await mkdir(path.join(game,'18-玩法理论','理论卡片'),{recursive:true})
  await writeFile(path.join(allowed,'Combat.md'),noteText)
  await writeFile(path.join(allowed,'private','Secrets.md'),'private text must never be returned')
  await writeFile(path.join(allowed,'backups','Old.md'),'backup text must never be returned')
  await writeFile(path.join(allowed,'scripts','index.md'),'script text must never be returned')
  await writeFile(path.join(game,'18-玩法理论','理论卡片','Reader card.md'),'GameResearch source card')
  const reader=`import json,os,sys
from pathlib import Path
root=Path(os.environ['GAMERESEARCH_ROOT'])
assert Path.cwd()==root
assert 'FORGE_READER_PARENT_ONLY' not in os.environ
op=sys.argv[1]
relative='18-玩法理论/理论卡片/Reader card.md'
if op=='list': print(json.dumps([{'path':relative}]))
elif op in ('search','related'): print(json.dumps([{'path':relative,'snippet':'GameResearch summary','content':'GameResearch source card'}]))
elif op=='read': print(json.dumps({'path':sys.argv[2],'content':'GameResearch source card'}))
`
  await writeFile(path.join(game,'scripts','agent_knowledge.py'),reader)
  const outside=path.join(root,'Outside.md')
  await writeFile(outside,'outside text')
  try{await symlink(outside,path.join(allowed,'outside.md'))}catch{}
  const env={...process.env,FORGE_READER_PARENT_ONLY:'fixture',FORGE_KNOWLEDGE_OBSIDIAN_VAULT_ROOT:vault,FORGE_KNOWLEDGE_OBSIDIAN_ROOT:allowed,FORGE_KNOWLEDGE_GAMERESEARCH_ROOT:game}
  return{root,vault,allowed,game,outside,env}
}

function invoke(env,request){
  const result=spawnSync('/usr/bin/python3',[bridge],{input:JSON.stringify(request),encoding:'utf8',env,timeout:10_000})
  assert.equal(result.status,0,result.stderr)
  return JSON.parse(result.stdout)
}

test('G03-C local bridge reports both real-time sources and searches their current Markdown',async t=>{
  const f=await fixture(t)
  const status=invoke(f.env,{operation:'status'})
  assert.equal(status.sources.obsidian.available,true)
  assert.equal(status.sources.gameresearch.available,true)
  const result=invoke(f.env,{operation:'search',source:'both',query:'combat feedback',limit:5})
  assert.equal(result.ok,true)
  assert.deepEqual(result.documents.map(doc=>doc.sourceKey),['gameresearch','obsidian'])
  assert.equal(result.documents[1].path,'Game Agent/Combat.md')
  assert.match(result.documents[1].snippet,/Combat feedback/)
})

test('G03-C reads live Obsidian and existing GameResearch files with source and mtime',async t=>{
  const f=await fixture(t)
  const obsidianResult=invoke(f.env,{operation:'read',source:'obsidian',path:'Game Agent/Combat.md'})
  const gameRequest={operation:'read',source:'gameresearch',path:'18-玩法理论/理论卡片/Reader card.md'}
  const gameResult=invoke(f.env,gameRequest)
  assert.equal(obsidianResult.ok,true,JSON.stringify(obsidianResult));assert.equal(gameResult.ok,true,JSON.stringify(gameResult))
  const obsidian=obsidianResult.documents[0],game=gameResult.documents[0]
  assert.equal(obsidian.content,noteText)
  assert.equal(obsidian.source,'Obsidian Markdown')
  assert.equal(obsidian.path,'Game Agent/Combat.md')
  assert.equal(typeof obsidian.updatedAt,'string')
  assert.equal(game.content,'GameResearch source card')
  assert.equal(game.source,'GameResearch Markdown')
})

test('G03-C reads edits from the approved Vault directory on the next request',async t=>{
  const f=await fixture(t)
  const request={operation:'read',source:'obsidian',path:'Game Agent/Combat.md'}
  assert.equal(invoke(f.env,request).documents[0].content,noteText)
  const changed='# Updated field notes\nA new observation is available immediately.\n'
  await writeFile(path.join(f.allowed,'Combat.md'),changed)
  const updated=invoke(f.env,request).documents[0]
  assert.equal(updated.content,changed)
  assert.equal(typeof updated.updatedAt,'string')
})

test('G03-C related lookup returns Obsidian Markdown while leaving source files unchanged',async t=>{
  const f=await fixture(t)
  const before=await readFile(path.join(f.allowed,'Combat.md'),'utf8')
  const result=invoke(f.env,{operation:'related',source:'obsidian',query:'combat feedback',limit:3})
  assert.equal(result.documents[0].content,noteText)
  assert.equal(result.documents[0].sourceKey,'obsidian')
  assert.equal(await readFile(path.join(f.allowed,'Combat.md'),'utf8'),before)
})

test('G03-C rejects vault-wide, traversal, hidden, private, backup, script and symlink paths',async t=>{
  const f=await fixture(t)
  for(const pathValue of ['../Outside.md','.obsidian/config.md','Game Agent/private/Secrets.md','Game Agent/backups/Old.md','Game Agent/scripts/index.md','Game Agent/outside.md']){
    const result=invoke(f.env,{operation:'read',source:'obsidian',path:pathValue})
    assert.equal(result.ok,false,pathValue)
    assert.equal(result.code,'PATH_NOT_ALLOWED',pathValue)
  }
  const allVault={...f.env,FORGE_KNOWLEDGE_OBSIDIAN_ROOT:f.vault}
  const status=invoke(allVault,{operation:'status'})
  assert.equal(status.sources.obsidian.available,false)
  assert.equal(status.sources.obsidian.reason,'NOT_FOUND')
})

test('G03-C stays unavailable until an explicit Vault subdirectory is configured',async t=>{
  const f=await fixture(t)
  const {FORGE_KNOWLEDGE_OBSIDIAN_ROOT,...env}=f.env
  const status=invoke(env,{operation:'status'})
  assert.equal(status.sources.obsidian.available,false)
  assert.equal(status.sources.obsidian.reason,'NOT_CONFIGURED')
})

test('G03-C empty search returns no fabricated documents',async t=>{
  const f=await fixture(t)
  const result=invoke(f.env,{operation:'search',source:'obsidian',query:'nonexistent phrase qzx-913',limit:5})
  assert.deepEqual(result.documents,[])
})

test('GameResearch status and search preserve Reader failure and JSON shape contracts',async t=>{
  const f=await fixture(t)
  const reader=path.join(f.game,'scripts','agent_knowledge.py')
  for(const [program,searchCode] of [
    ['raise SystemExit(1)','READER_UNAVAILABLE'],
    ['print("invalid")','READER_UNAVAILABLE'],
    ['print("null")',null],
  ]){
    await writeFile(reader,program)
    const status=invoke(f.env,{operation:'status'}).sources.gameresearch
    assert.deepEqual(status,{available:false,documentCount:0,reason:'READER_UNAVAILABLE'})
    const result=invoke(f.env,{operation:'search',source:'gameresearch',query:'combat'})
    if(searchCode)assert.equal(result.code,searchCode)
    else assert.deepEqual(result,{ok:true,operation:'search',documents:[]})
  }
})
