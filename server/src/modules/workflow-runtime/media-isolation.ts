import {mkdir,readFile,writeFile,rmdir,statfs} from 'node:fs/promises'
import {randomUUID} from 'node:crypto'
import path from 'node:path'
import {NodeExecutionError} from './executor.ts'

/**
 * Local macOS development can opt into the same bounded decoder process without a
 * Linux cgroup. This flag is deliberately ignored in production; deployed media
 * handling still requires the delegated cgroup v2 controller below.
 */
function localDevelopmentMediaEnabled(){
  return process.env.NODE_ENV!=='production'&&process.env.FORGE_OUTPUT_LOCAL_DEV_MEDIA==='true'
}

export async function createDecoderIsolation(){
  if(localDevelopmentMediaEnabled())return{
    async attach(){},
    async close(){},
  }
  const root=process.env.FORGE_OUTPUT_CGROUP_ROOT
  if(process.platform!=='linux'||!root||!path.isAbsolute(root))throw new NodeExecutionError('executor_unavailable')
  const directory=path.join(root,`forge-output-${randomUUID()}`)
  try{
    if((await statfs(root)).type!==0x63677270)throw Error('A real cgroup v2 filesystem is required')
    const controllers=await readFile(path.join(root,'cgroup.controllers'),'utf8')
    if(!controllers.split(/\s+/).includes('memory'))throw Error('Memory controller unavailable')
    await mkdir(directory)
    for(const [file,value]of [['memory.max','268435456'],['memory.swap.max','0'],['memory.oom.group','1'],['pids.max','32']]){
      await writeFile(path.join(directory,file),value)
      if((await readFile(path.join(directory,file),'utf8')).trim()!==value)throw Error('Resource limit not applied')
    }
    return{
      async attach(pid:number){await writeFile(path.join(directory,'cgroup.procs'),String(pid));if(!(await readFile(path.join(directory,'cgroup.procs'),'utf8')).split(/\s+/).includes(String(pid)))throw Error('Decoder is not isolated')},
      async close(){await rmdir(directory)}
    }
  }catch{await rmdir(directory).catch(()=>{});throw new NodeExecutionError('executor_unavailable')}
}
export async function assertMediaIsolation(){const isolation=await createDecoderIsolation();await isolation.close()}
