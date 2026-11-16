import assert from 'node:assert/strict'
import test from 'node:test'
import {canvasObjectInput, canvasObjectView, normalizeCanvasTextSize} from '../src/presentation/canvas-mapper.ts'

const layer = {
  id:'text', projectId:'project', documentId:'canvas', revision:1, kind:'text',
  position:{x:20,y:40}, size:{width:150,height:50}, references:[], source:{kind:'manual'},
  content:{textMode:'canvas',text:'旧文本',textSizing:'auto-height',metadata:{preserve:true}},
}

test('Canvas text round-trips typography, size mode and existing content',()=>{
  const original=canvasObjectView(layer)
  assert.equal(original.textFontSize,undefined)
  assert.equal(original.textFontWeight,undefined)
  assert.equal(original.textAlign,undefined)
  const saved=canvasObjectInput({...original,textFontSize:24,textFontWeight:'bold',textAlign:'right',textSizing:'fixed'})
  assert.deepEqual(saved.position,layer.position)
  assert.deepEqual(saved.size,layer.size)
  assert.deepEqual(saved.content.metadata,layer.content.metadata)
  const restored=canvasObjectView({...layer,...saved})
  assert.deepEqual([restored.textFontSize,restored.textFontWeight,restored.textAlign,restored.textSizing],[24,'bold','right','fixed'])
})

test('Canvas text fallbacks ignore unsupported format values',()=>{
  const old=canvasObjectView({...layer,content:{...layer.content,textFontSize:'huge',textFontWeight:'heavy',textAlign:'image'}})
  assert.deepEqual([old.textFontSize,old.textFontWeight,old.textAlign],[undefined,undefined,undefined])
  assert.equal(normalizeCanvasTextSize(22.8),23)
  assert.equal(normalizeCanvasTextSize(-100),1)
  assert.equal(normalizeCanvasTextSize(1000),512)
})

test('Canvas typography preserves optional metrics and removes a cleared line height',()=>{
  const legacy=canvasObjectView(layer)
  assert.deepEqual([legacy.textFont,legacy.textLineHeight,legacy.textLetterSpacing,legacy.textVerticalAlign],[undefined,undefined,undefined,undefined])
  const saved=canvasObjectInput({...legacy,textFont:'mono',textFontWeight:'600',textLineHeight:41.25,
    textLetterSpacing:-1.25,textVerticalAlign:'bottom',textSizing:'fixed'})
  const read=canvasObjectView({...layer,...saved})
  assert.deepEqual([read.textFont,read.textFontWeight,read.textLineHeight,read.textLetterSpacing,read.textVerticalAlign],
    ['mono','600',41.25,-1.25,'bottom'])
  const cleared=canvasObjectInput({...read,textLineHeight:undefined})
  assert.equal(Object.hasOwn(cleared.content,'textLineHeight'),false)
  assert.equal(cleared.content.textLetterSpacing,-1.25)
  assert.deepEqual(cleared.content.metadata,layer.content.metadata)
})

test('Canvas typography validates persisted metrics and alignment choices',()=>{
  const malformed=canvasObjectView({...layer,content:{...layer.content,textFont:'arbitrary',
    textLineHeight:'huge',textLetterSpacing:Infinity,textVerticalAlign:'baseline'}})
  assert.deepEqual([malformed.textFont,malformed.textLineHeight,malformed.textLetterSpacing,malformed.textVerticalAlign],
    [undefined,undefined,undefined,undefined])
  const bounded=canvasObjectView({...layer,content:{...layer.content,textLineHeight:9999,textLetterSpacing:-999}})
  assert.deepEqual([bounded.textLineHeight,bounded.textLetterSpacing],[1024,-100])
})
