import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFile,readdir,writeFile} from 'node:fs/promises'
import path from 'node:path'
import {until} from './p09-c02-03-fixture.mjs'

export async function verifyD2Browser({f,baseline:b,call,evaluate,wait,click,expandAttempt,origin,evidence,downloads,downloadHeaders,requests,exceptions,checks,pass}){
 assert.equal(f.projectId,b.serverProjectId)
 const runPath=f.root+'/workflows/executions/'+b.executionId
 const outputPath=runPath+'/outputs/'+b.outputId
 const read=async route=>{
  const r=await f.call(f.actors.owner,route)
  assert.equal(r.status,200)
  return r.data
 }
 const counts=async()=>Object.fromEntries(await Promise.all(['agent_invocations','asset_versions','command_receipts','export_records','workflow_executions'].map(async table=>[table,(await f.pool.query(`SELECT count(*)::int n FROM ${table} WHERE project_id=$1`,[f.projectId])).rows[0].n])))
 const before=await counts()
 const {execution}=await read(runPath)
 const {items}=await read(runPath+'/nodes')
 const node=items.find(item=>item.id===b.nodeRunId)
 assert.equal(node.attempts,b.attempt)
 const {rows:[canvas]}=await f.pool.query(`SELECT document_id FROM canvas_objects WHERE project_id=$1
   AND payload->'content'->'workflowBinding'->>'workflowDefinitionId'=$2 LIMIT 1`,[f.projectId,execution.workflowId])
 assert.ok(canvas)
 const shot=async name=>{
  const image=await call('Page.captureScreenshot',{format:'png'})
  await writeFile(path.join(evidence,name+'.png'),Buffer.from(image.data,'base64'))
 }
 const navigate=async route=>{
  const old=await evaluate('performance.timeOrigin')
  await call('Page.navigate',{url:origin+route})
  await wait(`performance.timeOrigin!==${old}`)
 }
 const tab=label=>click(label,'.server-tabbar button')
 async function openAttempt(){
  await tab('画布')
  await click(canvas.document_id,'.server-record summary strong')
  await click('打开画布')
  await wait(`!!document.querySelector('.canvas-execution')`)
  await click('Workflow','#canvas-inspector button')
  await evaluate(`document.querySelector('.canvas-execution').open=true`)
  await wait(`document.querySelector('.execution-run-id')?.textContent.includes(${JSON.stringify(b.executionId)})`)
  await expandAttempt(node.nodeId)
  await wait(`document.querySelector('.execution-nodes pre')?.textContent.includes(${JSON.stringify(node.outputs.text)})`)
 }
 await navigate('/?mode=server')
 await openAttempt()
 await shot('01-attempt')
 pass('Canvas shows the existing Run, expanded LLM Attempt and committed Output')

 const task=(await f.pool.query('SELECT task_id FROM task_runs WHERE project_id=$1 AND id=$2',[f.projectId,b.taskRunId])).rows[0]
 const invocationPath=f.root+'/tasks/'+task.task_id+'/invocations'
 await navigate(invocationPath)
 await wait(`document.body?.innerText.includes(${JSON.stringify(b.invocationId)})`)
 const invocations=await evaluate(`JSON.parse(document.body.innerText).data.invocations`)
 const invocation=invocations.find(item=>item.id===b.invocationId)
 assert.equal(invocation.taskRunId,b.taskRunId)
 assert.equal(invocation.requestId,b.requestId)
 assert.equal(invocation.model,b.returnedModel)
 assert.deepEqual(invocation.usage,b.usage)
 await shot('02-invocation')
 pass('Chrome authenticated Invocation response matches model, request ID and usage')

 const receipt=(await f.pool.query("SELECT result_snapshot FROM command_receipts WHERE project_id=$1 AND id=$2",[f.projectId,b.receiptId])).rows[0].result_snapshot
 const {asset}=receipt
 assert.equal(asset.id,b.assetId)
 assert.equal(receipt.version.id,b.assetVersionId)
 await navigate('/?mode=server')
 await tab('资产')
 await click(asset.name,'.server-record summary strong')
 await click('查看资产','.server-record button')
 await wait(`document.querySelector('.server-version-materials')?.textContent.includes(${JSON.stringify(b.assetVersionId)})`)
 await evaluate(`document.querySelector('.server-version-materials').open=true`)
 await shot('03-saved-version')
 pass('Asset workspace shows the previously saved fixed version')

 const exportPath=f.root+'/exports/'+b.exportId
 const {record}=await read(exportPath)
 assert.equal(record.sourceSnapshot[0].version.id,b.assetVersionId)
 assert.equal(record.file.sha256,b.sha256)
 await tab('导出')
 await click('下载 .txt','.server-text-export-result button')
 const filename=await until(async()=> (await readdir(downloads)).find(name=>name===record.file.fileName),'download on disk')
 const bytes=await readFile(path.join(downloads,filename))
 const sha256=createHash('sha256').update(bytes).digest('hex')
 assert.equal(sha256,b.sha256)
 assert.equal(bytes.length,b.byteLength)
 assert.deepEqual(bytes,Buffer.from(receipt.material.content,'utf8'))
 assert.deepEqual(bytes,Buffer.from((await read(outputPath+'/content')).value,'utf8'))
 const response=downloadHeaders.at(-1)
 const headers=Object.fromEntries(Object.entries(response.headers).map(([k,v])=>[k.toLowerCase(),v]))
 assert.equal(response.status,200)
 for(const [header,value] of Object.entries({'x-forge-asset-version':b.assetVersionId,'x-forge-promotion-id':b.receiptId,'x-forge-output-id':b.outputId,'x-forge-sha256':sha256}))assert.equal(headers[header],value)
 await shot('04-fixed-download')
 pass('Chrome downloads the existing Export with the same bytes and SHA-256')

 const old=await evaluate('performance.timeOrigin')
 await call('Page.reload')
 await wait(`performance.timeOrigin!==${old}&&!!document.querySelector('.server-tabbar')`)
 await openAttempt()
 await tab('导出')
 await wait(`document.querySelector('.server-text-export-result')?.textContent.includes('可下载')`)
 await shot('05-after-reload')
 assert.deepEqual(await counts(),before)
 assert.deepEqual(requests,[])
 assert.deepEqual(exceptions,[])
 pass('Full refresh restores Run and Export with zero POST requests and unchanged record counts')
 await writeFile(path.join(evidence,'result.json'),JSON.stringify({result:'Pass',executionId:b.executionId,invocationId:b.invocationId,assetVersionId:b.assetVersionId,exportId:b.exportId,byteLength:bytes.length,sha256,usage:invocation.usage,counts:before,checks,browserVersion:(await call('Browser.getVersion')).product},null,2)+'\n')
}
