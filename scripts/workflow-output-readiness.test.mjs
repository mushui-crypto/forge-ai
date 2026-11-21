import test from 'node:test'
import assert from 'node:assert/strict'
import {workflowOutputReadiness} from '../src/server-mode/workflow-output-readiness.ts'
import {workflowDraftKey} from '../src/server-mode/workflow-execution-drafts.ts'
const port=(id,dataType,required=false)=>({id,dataType,required,multiple:true})
const input=(id,text)=>({id,type:'asset.text@1',inputs:[],outputs:[port('text','text@1')],parameters:{text}})
const target={id:'output',type:'ai.text.generate@1',inputs:[port('prompt','text@1')],outputs:[]}
const edge=(from,toPort='prompt',fromPort='text')=>({id:from,relationType:'data',from:{nodeId:from,portId:fromPort},to:{nodeId:'output',portId:toPort}})
const graph=(nodes=[],edges=[],output=target)=>({id:'flow',nodes:[...nodes,output],edges})
const check=(definition,extra={})=>workflowOutputReadiness({definition,nodeId:'output',...extra}).issues
const draft=text=>({[workflowDraftKey('flow','a')]:{definitionId:'flow',nodeId:'a',text}})

test('readiness follows unsaved text in both directions and ignores unrelated/reference inputs',()=>{
 const definition=graph([input('a','saved'),input('other','')],[edge('a'),{...edge('other'),relationType:'reference'}])
 assert.deepEqual(check(definition),[])
 assert.deepEqual(check(definition,{drafts:draft('   ')}),[{nodeId:'a',message:'填写输入文本。'}])
 assert.deepEqual(check(graph([input('a','')],[edge('a')]),{drafts:draft('ready draft')}),[])
})

test('all consumed sources must be usable, while an upstream adopted result has independent inputs',()=>{
 const upstream={id:'upstream',type:'ai.text.generate@1',inputs:[port('prompt','text@1')],outputs:[port('text','text@1')]}
 const definition=graph([input('a',''),upstream],[{...edge('a'),to:{nodeId:'upstream',portId:'prompt'}},edge('upstream')])
 assert.match(check(definition)[0].message,/上游 Output/)
 assert.deepEqual(check(definition,{outputs:[{definitionId:'flow',nodeId:'upstream',currentExecutionId:'run',currentOutputId:'result'}]}),[])
 const mixed=graph([input('a','valid'),input('b','')],[edge('a'),edge('b')])
 assert.equal(check(mixed)[0].nodeId,'b')
})

test('optional image-only inputs are usable, required text and fixed image versions remain enforced',()=>{
 const image={id:'image',type:'asset.image@1',inputs:[],outputs:[port('image','material.image@1')],parameters:{assetId:'asset',versionId:'version'}}
 const vision={...target,inputs:[port('prompt','text@1'),port('image','material.image@1')]}
 assert.deepEqual(check(graph([image],[edge('image','image','image')],vision)),[])
 const requiredText={...vision,inputs:vision.inputs.map(p=>({...p,required:p.id==='prompt'}))}
 assert.match(check(graph([image],[edge('image','image','image')],requiredText))[0].message,/连接文本/)
 assert.match(check(graph([{...image,parameters:{assetId:'asset'}}],[edge('image','image','image')],vision))[0].message,/输入图片/)
})

test('pending uploads remain runnable so preparation can wait; failed uploads block stale images until retry',()=>{
 const image={id:'a',type:'asset.image@1',inputs:[],outputs:[port('image','material.image@1')],parameters:{}}
 const definition=graph([image],[edge('a','image','image')],{...target,inputs:[port('image','material.image@1',true)]})
 const key=workflowDraftKey('flow','a')
 assert.deepEqual(check(definition,{tasks:{[key]:'pending'}}),[])
 assert.match(check(definition,{tasks:{[key]:'failed'}})[0].message,/输入保存失败/)
 assert.match(check(definition)[0].message,/选择输入图片/)
})

test('canvas sources support direct typed input and legacy source ports with source locations',()=>{
 const source={id:'canvas-text',text:'canvas text',imageAvailable:false,references:[{workflowInput:{definitionId:'flow',nodeId:'output',portId:'prompt'}}]}
 assert.deepEqual(check(graph(),{sources:[source]}),[])
 assert.equal(check(graph(),{sources:[{...source,text:''}]})[0].objectId,source.id)
 const legacy={...input('a'),inputs:[port('source','text@1',true)]}
 const external={...source,references:[{workflowInput:{definitionId:'flow',nodeId:'a',portId:'source'}}]}
 assert.deepEqual(check(graph([legacy],[edge('a')]),{sources:[external]}),[])
 const broken=check(graph([legacy],[edge('a')]),{sources:[{...external,text:''}]})[0]
 assert.equal(broken.nodeId,'a');assert.equal(broken.objectId,source.id)
 assert.match(check(graph())[0].message,/连接一个 Input/)
})
