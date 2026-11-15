import {contractError,fail,ok,type AsyncResult} from '../../infrastructure/result/result.ts'
import {tokenboxAdapter,type ProviderAdapter} from '../../ai/tokenbox-adapter.ts'

export type GeneratedGamePrototype={title:string;summary:string;html:string;requestId:string}

export function createPrototypeService(provider:ProviderAdapter=tokenboxAdapter){
 return {
  async generateGame(input:{projectId:string;prompt:string;context?:string}):AsyncResult<GeneratedGamePrototype>{
   if(!input.projectId.trim()||!input.prompt.trim())return fail(contractError('VALIDATION_ERROR','项目和创作需求不能为空。',false))
   try{
    const response=await provider.structured({projectId:input.projectId,prompt:input.prompt,context:input.context,schema:{type:'object',additionalProperties:false,properties:{title:{type:'string'},summary:{type:'string'},html:{type:'string'}},required:['title','summary','html']}})
    const result=response.result as {title?:unknown;summary?:unknown;html?:unknown}
    const title=typeof result?.title==='string'&&result.title.trim()?result.title.trim().slice(0,80):'游戏原型'
    const summary=typeof result?.summary==='string'?result.summary.trim().slice(0,500):''
    const html=typeof result?.html==='string'?result.html.trim():''
    if(!/^<!doctype html|^<html[\s>]/i.test(html)||html.length>60000)return fail(contractError('INVALID_MODEL_OUTPUT','模型没有返回有效的单文件 HTML 游戏（最大 60 KB）。',false))
    return ok({title,summary,html,requestId:response.requestId})
   }catch(error){return fail(contractError('AI_GENERATION_FAILED',error instanceof Error?error.message:'游戏原型生成失败，请重试。',true))}
  },
 }
}
