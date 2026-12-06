document.cookie='forge_csrf=site-ux-fixture; path=/'
let stylePresent=true,styleDeleteAttempts=0
const membershipCalls=[]
const baseFetch=window.fetch.bind(window)
window.fetch=async(input,init)=>{
 const path=new URL(input instanceof Request?input.url:String(input),location.href).pathname,method=init?.method??'GET'
 if(!path.startsWith('/api/v1/'))return baseFetch(input,init)
 let data={}
 if(path.endsWith('/visual-anchors'))return Response.json({data:{styleAnchor:stylePresent?{id:'style',projectId:'project',kind:'style',name:'测试主画风',promptHint:'保留原图',revision:1}:null,characterAnchors:[]},error:null,meta:{}})
 if(path.endsWith('/visual-anchors/style')&&method==='DELETE'){
  document.documentElement.dataset.styleDeletes=String(++styleDeleteAttempts)
  if(styleDeleteAttempts===1)return Response.json({data:null,error:{code:'CONFLICT',message:'画风移除暂时失败'},meta:{}},{status:409})
  stylePresent=false
  return Response.json({data:{},error:null,meta:{}})
 }
 if(path.endsWith('/auth/me'))data={user:{id:'owner',email:'owner@example.test',displayName:'所有者'},csrfToken:'fixture'}
 else if(path==='/api/v1/projects')data={projects:[{id:'project',name:'成员测试项目',role:'owner'}]}
 else if(path.endsWith('/members'))data={members:[{id:'member',userId:'owner',displayName:'所有者',email:'owner@example.test',role:'owner'}]}
 else if(path.endsWith('/members/invitations'))data={invitations:[{id:'invitation',email:'artist@example.test',role:'editor',status:'pending'}]}
 else if(path.endsWith('/ownership/history'))data={transfers:[]}
 else if(path.endsWith('/workflows/catalog'))data={items:[{id:'wf-variant',name:'生图变体流程',revision:1,archived:false,updatedAt:'2026-12-06T00:00:00.000Z',creator:'所有者',recentRunId:null,recentRunStatus:null,recentRunAt:null,recentRunRevision:null}],nextAfter:null}
 else if(path.endsWith('/workflows/definitions/wf-variant'))data={kind:'detail',id:'wf-variant',projectId:'project',revision:1,schemaVersion:2,name:'生图变体流程',createdAt:'2026-12-06T00:00:00.000Z',nodes:[{id:'img-1',type:'ai.image.generate@1',nodeSchemaVersion:2,registryVersion:'forge-workflow-d2-v2',inputs:[{id:'prompt',name:'提示词',dataType:'text@1',required:false},{id:'reference',name:'参考图',dataType:'image@1',required:false}],outputs:[{id:'image',name:'图片',dataType:'image@1'}],parameters:{model:'test-image-model'}}],edges:[]}
 else if(path.endsWith('/workflows/definitions/wf-variant/revisions'))data={items:[{revision:1,savedAt:'2026-12-06T00:00:00.000Z'}],nextBefore:null}
 else if(path.endsWith('/workflows/executions'))data={items:[],nextCursor:null}
 else if(path.endsWith('/workflows/definitions/wf-variant/canvas-locations'))data={items:[{id:'canvas-1',name:'项目画布',exact:true}]}
 else if(path.endsWith('/workflows/node-manifests'))data={models:{text:['test-text-model'],image:['test-image-model'],vision:['test-vision-model']},manifests:[{typeId:'asset.text@1',nodeSchemaVersion:1,registryVersion:'forge-workflow-d2-v1',title:'文本输入',availability:'available',executable:true,inputs:[],outputs:[{id:'text',name:'文本',dataType:'text@1'}],configSchema:{type:'object',properties:{text:{type:'string',required:true}}}},{typeId:'ai.image.generate@1',nodeSchemaVersion:2,registryVersion:'forge-workflow-d2-v2',title:'生成图片',availability:'available',executable:true,inputs:[{id:'prompt',name:'提示词',dataType:'text@1',required:false},{id:'reference',name:'参考图',dataType:'image@1',required:false}],outputs:[{id:'image',name:'图片',dataType:'image@1'}],configSchema:{type:'object',properties:{model:{type:'string',required:true}}}}]}
 if(method==='DELETE'){membershipCalls.push(path);document.documentElement.dataset.membershipDeletes=String(membershipCalls.length)}
 return Response.json({data,error:null,meta:{}})
}
