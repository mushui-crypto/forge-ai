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
  server=await createServer({...options,cacheDir,plugins:[...(options.plugins??[]),{
   name:'item35-browser-runtime',
   resolveId(id){if(id===materialFixtureRuntime)return runtimeId},
   load(id){if(id===runtimeId)return runtime},
  }]})
 }catch(error){await rm(cacheRoot,{recursive:true,force:true});throw error}
 const close=server.close.bind(server),listen=server.listen.bind(server)
 server.close=async()=>{try{await close()}finally{await rm(cacheRoot,{recursive:true,force:true})}}
 server.listen=async(...args)=>{
  try{
   await listen(...args)
   await server.transformRequest(materialFixtureRuntime)
   await server.waitForRequestsIdle()
   return server
  }catch(error){await server.close();throw error}
 }
 return server
}
