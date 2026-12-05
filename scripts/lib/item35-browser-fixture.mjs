import {mkdtemp,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {createServer} from 'vite'

export const materialFixtureRuntime='/__item35/runtime.mjs'
const runtimeId='\0item35-runtime'
const runtime=`
import React from 'react'
import {createRoot} from 'react-dom/client'
export {React,createRoot}
export {MaterialThumbnail} from '/src/server-mode/MaterialThumbnail.tsx'
export {useMaterialResource} from '/src/app/service-access/material-preview.ts'
export {CanvasResourceLibrary} from '/src/components/canvas/CanvasResourceLibrary.tsx'
export {GlobalAssetLibrary} from '/src/server-mode/CreationHome.tsx'
export {AgentComposer} from '/src/components/canvas/AgentComposer.tsx'
export {ProductionBoard} from '/src/components/canvas/ProductionBoard.tsx'
`

/** Only the two Item35 HTTP fixtures: own optimizer files, normal ESM, static graph ready. */
export async function createMaterialFixture(options){
 const cacheRoot=await mkdtemp(join(tmpdir(),'forge-item35-vite-'))
 const cacheDir=join(cacheRoot,'node_modules','.vite')
 let server
 try{
  // These fixtures provide their own HTTP handlers. Inheriting the repository Vite
  // config would install a proxy to the development API on port 8787, which is
  // absent in CI and turns a local fixture request into an intermittent timeout.
  server=await createServer({...options,server:{...(options.server??{}),proxy:{}},cacheDir,plugins:[...(options.plugins??[]),{
   name:'item35-browser-runtime',
   resolveId(id){if(id===materialFixtureRuntime)return runtimeId},
   load(id){if(id===runtimeId)return runtime},
  }]})
 }catch(error){await rm(cacheRoot,{recursive:true,force:true});throw error}
 const close=server.close.bind(server),listen=server.listen.bind(server)
 let closing
 server.close=()=>closing??=(async()=>{
  // Vite 6 closes scanProcessing and the *current* optimizationResult in parallel.
  // A still-running scan can publish a new result after that cancellation snapshot.
  const stopped=await Promise.allSettled(Object.values(server.environments).map(async environment=>{
   const optimizer=environment.depsOptimizer
   if(optimizer){try{await optimizer.scanProcessing}finally{await optimizer.close()}}
  }))
  const errors=stopped.filter(result=>result.status==='rejected').map(result=>result.reason)
  try{await close()}catch(error){errors.push(error)}
  finally{try{await rm(cacheRoot,{recursive:true,force:true})}catch(error){errors.push(error)}}
  if(errors.length)throw new AggregateError(errors,'Material fixture shutdown failed')
 })()
 server.listen=async(...args)=>{
  try{
   await listen(...args)
   await server.transformRequest(materialFixtureRuntime)
   await server.waitForRequestsIdle()
   return server
  }catch(error){
   try{await server.close()}catch(closeError){throw new AggregateError([error,closeError],'Material fixture startup and shutdown failed')}
   throw error
  }
 }
 return server
}
