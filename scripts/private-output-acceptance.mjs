import {spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {createPostgresPool} from '../server/src/persistence/postgres.ts'

const database=process.env.DATABASE_URL_TEST
if(!database)throw Error('DATABASE_URL_TEST is required')
if(new URL(database).hostname!=='127.0.0.1')throw Error('Only loopback test PostgreSQL is allowed')
const cases={
  upgrade:['forge_private_upgrade_','FORGE_PRIVATE_OUTPUT_UPGRADE_FIXTURE_DATABASE','private-output-upgrade'],
  private:['forge_output_b_fixture_','FORGE_OUTPUT_PHASE_B_FIXTURE_DATABASE','workflow-canvas-output-b'],
  output:['forge_output_b_fixture_','FORGE_OUTPUT_PHASE_B_FIXTURE_DATABASE','workflow-canvas-output-b'],
  w01:['forge_w01_fixture_','FORGE_W01_FIXTURE_DATABASE','w01-canvas-text'],
  w02:['forge_w02_fixture_','FORGE_W02_FIXTURE_DATABASE','w02-direct-canvas'],
  w03:['forge_w03_fixture_','FORGE_W03_FIXTURE_DATABASE','w03-output-promotion'],
}
const suites=process.argv.length>2?process.argv.slice(2):Object.keys(cases)
if(suites.some(suite=>!Object.hasOwn(cases,suite)))throw Error('Unknown suite')
const admin=createPostgresPool(database,{max:1})
let failed=false
try{
  for(const suite of suites){
    const [prefix,variable,file]=cases[suite]
    const name=prefix+randomUUID().replaceAll('-','').slice(0,16)
    const url=new URL(database)
    url.pathname='/'+name
    await admin.query(`CREATE DATABASE "${name}"`)
    try{
      const env={...process.env,NODE_ENV:'test',[variable]:url.toString(),
        FORGE_OUTPUT_PHASE_B_PRIVATE_DRAFT:String(suite==='private'),[`FORGE_${suite.toUpperCase()}_BROWSER`]:'true'}
      // W03 deliberately forbids storage; W02 separately verifies uploaded bytes.
      if(suite==='w03')for(const key of Object.keys(env))if(key.startsWith('FORGE_S3_'))delete env[key]
      const code=await new Promise((resolve,reject)=>{
        const child=spawn(process.execPath,['--experimental-strip-types','--test',`scripts/${file}.test.mjs`],{stdio:'inherit',env})
        child.on('error',reject)
        child.on('exit',resolve)
      })
      console.log('PRIVATE_OUTPUT_SUITE',suite,code)
      if(code!==0)failed=true
    }finally{
      await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`)
      console.log('PRIVATE_OUTPUT_CLEANUP',suite)
    }
  }
}finally{await admin.end()}
process.exitCode=failed?1:0
