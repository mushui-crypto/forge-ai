import assert from 'node:assert/strict'
import test from 'node:test'
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {validateToolInput} from '../src/shared/agent-tool-input.ts'
import {validateToolInput as baseline} from './fixtures/p08-tool-input-baseline.ts'
import {validateServerToolInput,serverToolSchemas} from '../server/src/modules/agent-runtime/server-tool-contract.ts'
import {validateAgentPlan} from '../server/src/modules/agent-runtime/plan.ts'

const reads=['project_context.get','canvas.list','asset.list']
const text={documentId:'canvas',text:' hello ',x:0,y:-0,width:1,height:1}
const spec={name:' name ',usage:' concept ',visualStyle:'',engine:null,constraints:[]}
const names=[...reads,'canvas_object.create_text','asset_specification.create']
const cases=[]
function check(label,name,input,expected){cases.push({label,name,input,expected})}
for(const name of reads){
  check('empty',name,{},true)
  check('inherited keys ignored',name,Object.create({projectId:'foreign'}),true)
  check('own extra',name,{projectId:'foreign'},false)
  check('nonenumerable and symbol keys ignored',name,Object.defineProperty({[Symbol('extra')]:1},'extra',{value:1}),true)
  check('null prototype',name,Object.create(null),true)
  check('Date has no own enumerable keys',name,new Date(0),true)
}
for(const [name,input] of [['canvas_object.create_text',text],['asset_specification.create',spec]]){
  check('valid',name,input,true)
  check('extra',name,{...input,extra:1},false)
  check('all inherited fails own count',name,Object.create(input),false)
  check('inherited extra ignored',name,Object.assign(Object.create({extra:1}),input),true)
  check('symbol extra ignored',name,{...input,[Symbol('extra')]:1},true)
  for(const key of Object.keys(input)){
    const missing={...input};delete missing[key]
    check(`missing ${key}`,name,missing,false)
    check(`inherited required ${key}`,name,Object.assign(Object.create({[key]:input[key]}),missing),false)
    check(`nonenumerable required ${key}`,name,Object.defineProperty(missing,key,{value:input[key]}),false)
    check(`undefined ${key}`,name,{...input,[key]:undefined},false)
  }
}
for(const [field,max] of [['text',3000],['name',100],['usage',200],['visualStyle',200]]){
  const name=field==='text'?'canvas_object.create_text':'asset_specification.create',input=field==='text'?text:spec
  for(const length of [0,1,max,max+1])check(`${field} length ${length}`,name,{...input,[field]:'x'.repeat(length)},length<=max&&(length>0||field==='visualStyle'))
  check(`${field} whitespace`,name,{...input,[field]:' \n\t '},field==='visualStyle')
}
check('document ID has no length ceiling','canvas_object.create_text',{...text,documentId:'x'.repeat(10000)},true)
check('blank document ID','canvas_object.create_text',{...text,documentId:'\n '},false)
check('UTF16 text inclusive length','canvas_object.create_text',{...text,text:'😀'.repeat(1500)},true)
check('UTF16 text over length','canvas_object.create_text',{...text,text:'😀'.repeat(1501)},false)
for(const field of ['x','y','width','height'])for(const value of [NaN,Infinity,-Infinity,-1,-0,0,Number.MIN_VALUE,Number.MAX_VALUE,'1',null]){
  check(`${field} ${String(value)}${Object.is(value,-0)?' negative zero':''}`,'canvas_object.create_text',{...text,[field]:value},typeof value==='number'&&Number.isFinite(value)&&(!['width','height'].includes(field)||value>0))
}
for(const engine of [null,'','x'.repeat(10000),0,false,{},[]])check(`engine ${typeof engine}`,'asset_specification.create',{...spec,engine},engine===null||typeof engine==='string')
for(const [label,constraints,expected] of [
  ['empty',[],true],['length 200',['x'.repeat(200)],true],['length 201',['x'.repeat(201)],false],
  ['blank strings',['','  '],true],['explicit undefined',[undefined],false],['null entry',[null],false],
  ['sparse',Array(3),true],['large sparse',Array(100000),true],['large dense',Array(10000).fill('x'),true],
  ['not array',{},false],['null',null,false],
])check(`constraints ${label}`,'asset_specification.create',{...spec,constraints},expected)
for(const name of names)for(const value of [null,undefined,[],[text],'',1,true,()=>{}])check('non-record',name,value,false)
// Runtime callers outside TypeScript's union historically fall through to the
// asset predicate. This is not a promise that unknown names are registered.
for(const name of ['unknown','',null,undefined,42,{},Symbol('tool')]){
  check('out of union asset fallthrough',name,spec,true)
  check('out of union empty',name,{},false)
  check('out of union text',name,text,false)
}

test('independent P08 truth table and boundaries; frozen implementation agrees',()=>{
  for(const {label,name,input,expected} of cases){
    assert.equal(validateToolInput(name,input),expected,`${String(name)}: ${label}`)
    assert.equal(baseline(name,input),expected,`baseline ${String(name)}: ${label}`)
  }
})

test('differential field mutations preserve frozen boolean results',()=>{
  const values=[null,undefined,false,0,-0,-1,1,NaN,Infinity,'',' ', 'x','x'.repeat(201),[],Array(2),{},['x'],[null]]
  for(const [name,input] of [['canvas_object.create_text',text],['asset_specification.create',spec]]){
    for(const key of Object.keys(input))for(const value of values){
      const candidate={...input,[key]:value}
      assert.equal(validateToolInput(name,candidate),baseline(name,candidate),`${name}.${key}: ${String(value)}`)
    }
  }
})

test('baseline fixture content is frozen rather than regenerated from production',async()=>{
  const source=await readFile(new URL('./fixtures/p08-tool-input-baseline.ts',import.meta.url))
  assert.equal(createHash('sha256').update(source).digest('hex'),'14ab42176e61c7233c8f11e75f8072600c11b2b3df3ff6ac82f1b4ead6ec663a')
})

test('server delegates five inputs but retains unknown-name rejection and schema mismatch',()=>{
  for(const item of cases.filter(item=>names.includes(item.name)))assert.equal(validateServerToolInput(item.name,item.input),item.expected,item.label)
  assert.equal(validateServerToolInput('unknown',spec),false)
  assert.equal(serverToolSchemas['asset_specification.create'].properties.constraints.maxItems,40)
  assert.equal(validateServerToolInput('asset_specification.create',{...spec,constraints:Array(41).fill('x')}),true)
  const step={title:'Read',tool:'project_context.get',input:'{}',dependsOn:[],expectedOutput:'',completionCriteria:''}
  assert.equal(validateAgentPlan({goal:'Read',steps:[step,{...step,tool:'canvas.list',dependsOn:[0]}]}).steps.length,2)
  assert.throws(()=>validateAgentPlan({goal:'Read',steps:[step,{...step,tool:'unknown',input:JSON.stringify(spec)}]}),/Tool Registry/)
})
