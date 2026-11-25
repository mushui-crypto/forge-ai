import { open, readFile, appendFile } from 'node:fs/promises'
import { unlinkSync } from 'node:fs'

export async function openAcceptanceLedger(){
 if(process.env.FORGE_ANI01E_AUTHORIZED!=='true')throw new Error('Explicit real-model authorization is required.')
 const path=process.env.FORGE_ANI01E_LEDGER
 if(!path)throw new Error('A persistent call ledger is required.')
 const lock=path+'.lock'
 const entry=await open(lock,'wx',0o600)
 process.once('exit',()=>{try{unlinkSync(lock)}catch{/* stale locks are left for manual review */}})
 await entry.close()
 const rows=(await readFile(path,'utf8').catch(error=>{
  if(error.code==='ENOENT')return ''
  throw error
 })).split('\n').filter(Boolean).map(line=>JSON.parse(line))
 return {rows,async append(row){
  await appendFile(path,JSON.stringify(row)+'\n',{mode:0o600})
  console.log(JSON.stringify(row))
 }}
}
