// Isolated Worker process. Only a synthetic transport is available to its model adapter.
import {randomUUID} from 'node:crypto'
if(!process.send||process.env.NODE_ENV!=='test')throw Error('Test worker requires a test child process.')
globalThis.fetch=async(url,init)=>{
  if(String(url)!=='https://skill-fixture.invalid/v1/chat/completions')throw Error('Unexpected fixture transport.')
  const request=JSON.parse(init.body)
  const prompt=request.messages.at(-1).content[0].text
  const body={id:'body',name:'Body',parent_id:null,pivot:[500,500],contours:[[[0,0],[1000,0],[1000,1000],[0,1000]]],occluded_by:['lens']}
  const lens={id:'lens',name:'Lens',parent_id:'body',pivot:[500,500],contours:[[[250,250],[750,250],[750,750],[250,750]]],occluded_by:[]}
  const content=prompt.includes('Right: reassembled')?{findings:[],repairs:[]}:{character_type:'mechanical',parts:[body,lens]}
  return Response.json({id:randomUUID(),model:'fixture',choices:[{message:{content:JSON.stringify(content)},finish_reason:'stop'}],
    usage:{prompt_tokens:10,completion_tokens:30,total_tokens:40}})
}
await import('../../server/src/modules/asset-skills/worker.ts')
