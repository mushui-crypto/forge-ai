import assert from 'node:assert/strict'
import test from 'node:test'
import {createD2TextRuntime} from '../server/src/modules/workflow-runtime/d2-text.ts'
import {imageResolutionManifest} from '../src/server-mode/workflow-editor-manifests.ts'

const policy={projectId:null,model:'fixture-text',dispatchLimit:1,maxPromptBytes:8192,maxOutputTokens:64,timeoutMs:1000}
const text={async generateText(){assert.fail('Manifest selection must not perform generation.')}}
const image={model:'fixture-image',dispatchLimit:1,referenceImages:true,resolutionSelection:true,
  async generate(){assert.fail('Manifest selection must not perform generation.')}}
const manifests=createD2TextRuntime(text,policy,'stub',image).registry.manifests
const ordinaryVersion='forge-workflow-d2-stub-image-single-v2'
const managedVersion=ordinaryVersion+'-canvas-output-v1'

function imageNode(version){
  const manifest=manifests.find(item=>item.typeId==='ai.image.generate@1'&&item.registryVersion===version)
  assert.ok(manifest)
  return {id:'image-output',type:manifest.typeId,nodeSchemaVersion:manifest.nodeSchemaVersion,
    registryVersion:version,inputs:manifest.inputs,outputs:manifest.outputs,parameters:{model:image.model}}
}

test('Image resolution uses the compatible managed registration even when ordinary manifests come first',()=>{
  const managed=imageNode(managedVersion)
  const expected=managedVersion.replace('-v2-','-v3-')
  const selected=imageResolutionManifest(managed,manifests)
  assert.equal(selected?.registryVersion,expected)
  assert.deepEqual(selected.inputs,managed.inputs)
  assert.deepEqual(selected.outputs,managed.outputs)
  assert.equal(imageResolutionManifest(imageNode(expected),manifests),selected)
  assert.equal(imageResolutionManifest(imageNode(ordinaryVersion),[selected,...manifests])?.registryVersion,
    ordinaryVersion.replace(/-v2$/,'-v3'))
})

test('Image resolution rejects a different managed family, incompatible ports and unavailable size',()=>{
  const managed=imageNode(managedVersion)
  const sized=imageResolutionManifest(managed,manifests)
  const unrelated={...sized,registryVersion:sized.registryVersion.replace('-stub-','-tokenbox-')}
  const unavailable={...sized,executable:false,availability:'unsupported'}
  const incompatible={...sized,inputs:sized.inputs.map(port=>port.id==='reference'?{...port,multiple:true}:port)}
  const withoutResolution=createD2TextRuntime(text,policy,'stub',{...image,resolutionSelection:false}).registry.manifests
  assert.equal(imageResolutionManifest(managed,[unrelated,unavailable,incompatible,...withoutResolution]),undefined)
  assert.equal(imageResolutionManifest({...managed,type:'ai.text.generate@1'},manifests),undefined)
})
