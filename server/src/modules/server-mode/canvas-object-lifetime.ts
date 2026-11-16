import {randomUUID} from 'node:crypto'
import type {CanvasObject} from '../../../../src/infrastructure/repository/domain.ts'

export function projectionLifetime(object:CanvasObject|undefined):string|undefined {
  const content=object?.content
  return content&&typeof content==='object'&&!Array.isArray(content)&&typeof content.projectionLifetime==='string'
    ?content.projectionLifetime:undefined
}

export function withProjectionLifetime(object:CanvasObject,previous:CanvasObject|undefined,protect=false):CanvasObject {
  const content=object.content
  if(!content||typeof content!=='object'||Array.isArray(content))return object
  const {projectionLifetime:_,...fields}=content
  void _
  const lifetime=projectionLifetime(previous)
  return {...object,content:(object.kind==='image'||object.kind==='result')&&(protect||lifetime)
    ?{...fields,projectionLifetime:lifetime??randomUUID()}:fields}
}
