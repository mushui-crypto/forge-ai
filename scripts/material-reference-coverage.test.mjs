import test from 'node:test'
import assert from 'node:assert/strict'
import {createMaterialReferenceChecks} from '../src/infrastructure/repository/material-reference-checks.ts'

function fixture(records){const tx={getAllFromIndex:async store=>records[store]??[]},db={transaction:async(_stores,_mode,work)=>{try{return {ok:true,value:await work(tx)}}catch(error){return {ok:false,error:error.detail??error}}}},guard={check:()=>({ok:true,value:undefined})};return createMaterialReferenceChecks({db,guard,context:{}})}
const ref={id:'material-1',uri:'forge-material:///p/p/material-1'}
const row=data=>({projectId:'p',data})
test('reference checks protect material in run snapshots and workflow executions',async()=>{for(const store of ['tasks','workflow_executions','workflow_definitions']){const data=store==='tasks'?{task:{creationContextSnapshot:{}},runs:[{contextSnapshot:{material:ref}}]}:{snapshot:{material:ref}},checks=fixture({[store]:[row(data)]}),result=await checks.referenceCheck('p',ref.id);assert.equal(result.ok,true);assert.equal(result.value,true)}})
test('reference checks reject malformed workflow records instead of declaring material unreferenced',async()=>{const result=await fixture({workflow_executions:[row(null)]}).referenceCheck('p',ref.id);assert.equal(result.ok,false);assert.equal(result.error.code,'CORRUPT_DATA')})
