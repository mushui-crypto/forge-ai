import type {PersistedWorkflowDefinition} from '../../../../src/infrastructure/repository/domain.ts'
import {canvasOutputType,canvasImageSource} from './executor.ts'

type OutputStrategy={canvasId:string;strategy:'auto'|'history';targetId?:undefined;targetRevision?:undefined}
  | {canvasId:string;strategy:'target';targetId:string;targetRevision:number}

export function readCanvasOutputStrategy(value:unknown):OutputStrategy|null {
  if(!value||typeof value!=='object'||Array.isArray(value))return null
  const {canvasId,strategy,targetId,targetRevision}=value as Record<string,unknown>
  if(typeof canvasId!=='string'||!canvasId)return null
  if(strategy==='target'&&typeof targetId==='string'&&targetId&&typeof targetRevision==='number'&&Number.isSafeInteger(targetRevision)&&targetRevision>0)
    return {canvasId,strategy,targetId,targetRevision}
  if((strategy==='auto'||strategy==='history')&&targetId===undefined&&targetRevision===undefined)return {canvasId,strategy}
  return null
}

export const maxCanvasOutputs=8

export function getCanvasOutputNodes(definition:PersistedWorkflowDefinition){
  if(!('schemaVersion' in definition)||definition.schemaVersion!==2)return []
  return definition.nodes.filter(node=>node.type===canvasOutputType&&node.nodeSchemaVersion===1&&node.registryVersion===canvasImageSource.registryVersion)
}

