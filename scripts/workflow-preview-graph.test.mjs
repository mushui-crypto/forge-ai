import assert from 'node:assert/strict'
import test from 'node:test'
import {workflowPreviewGraph} from '../src/server-mode/workflow-preview-graph.ts'

const node=(id,type)=>({id,type,parameters:{}})
const edge=(from,to,relationType='data')=>({id:from+'-'+to,from:{nodeId:from,portId:null},to:{nodeId:to,portId:null},relationType})
const graph=(nodes,edges)=>({schemaVersion:2,nodes,edges})
const pairs=value=>value.edges.map(({from,to})=>[from,to])

test('result preview hides inputs and canvas sinks while preserving the three image branches',()=>{
  const nodes=[node('prompt','asset.text@1'),...['base','water','fire','wind'].map(id=>node(id,'ai.image.generate@1')),node('sink','output.canvas@1')]
  const preview=workflowPreviewGraph(graph(nodes,[edge('prompt','base'),...['water','fire','wind'].map(id=>edge('base',id)),edge('wind','sink')]))
  assert.deepEqual(preview.nodes.map(item=>item.id),['base','water','fire','wind'])
  assert.deepEqual(pairs(preview),[['base','water'],['base','fire'],['base','wind']])
})

test('sharing an input does not imply a dependency between generated results',()=>{
  const preview=workflowPreviewGraph(graph([node('input','asset.text@1'),node('a','ai.text.generate@1'),node('b','ai.image.generate@1')],[edge('input','a'),edge('input','b'),edge('a','b','reference')]))
  assert.deepEqual(preview.edges,[])
})

test('hidden intermediate nodes preserve reachability and stop at the next generated result',()=>{
  const nodes=[node('a','ai.text.generate@1'),node('hidden','control.condition@1'),node('b','ai.image.generate@1'),node('c','ai.image.generate@1')]
  const preview=workflowPreviewGraph(graph(nodes,[edge('a','hidden'),edge('hidden','hidden'),edge('hidden','b'),edge('b','c')]))
  assert.deepEqual(pairs(preview),[['a','b'],['b','c']])
})

test('legacy node-level edges remain supported',()=>{
  const preview=workflowPreviewGraph({nodes:[node('a','ai.text.generate@1'),node('b','ai.image.generate@1')],edges:[{id:'ab',from:'a',to:'b'}]})
  assert.deepEqual(pairs(preview),[['a','b']])
})
