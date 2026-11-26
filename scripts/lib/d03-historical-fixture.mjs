import {execFileSync} from 'node:child_process'
import {existsSync} from 'node:fs'
import {mkdtemp, rm, symlink} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'

const root=fileURLToPath(new URL('../../',import.meta.url))
const commits={
  A:'42d1bdca5eee1360959ebe53a514d7768f27e62a',
  B:'e21252a2e5997e46af164d00269c29658f988213',
  C:'fff8fdc2b58f3187342280c811d8a4254de5fff7',
  D:'0fcf47dfd687963b8f6bddd693b52b1aaf6ee4c6',
}

export async function historicalFixture(stage,options){
  const folder=await mkdtemp(join(tmpdir(),'forge-d03-'))
  try{
    const sha=commits[stage]
    try{execFileSync('git',['cat-file','-e',sha+'^{commit}'],{cwd:root,stdio:'ignore'})}
    catch{execFileSync('git',['fetch','--depth=1','origin',sha],{cwd:root})}
    const archive=execFileSync('git',['archive',sha,'server','scripts','src','package.json'],{cwd:root,maxBuffer:32*1024*1024})
    execFileSync('tar',['-xf','-','-C',folder],{input:archive})
    await symlink(join(root,'node_modules'),join(folder,'node_modules'),'dir')
    if(existsSync(join(root,'.env.postgres')))await symlink(join(root,'.env.postgres'),join(folder,'.env.postgres'))
    const {executionFixture,until}=await import(pathToFileURL(join(folder,'scripts/lib/p09-c02-03-fixture.mjs')))
    const fixture=await executionFixture(options)
    return {...fixture,until,async close(){
      try{await fixture.close()}finally{await rm(folder,{recursive:true,force:true})}
    }}
  }catch(error){await rm(folder,{recursive:true,force:true});throw error}
}
