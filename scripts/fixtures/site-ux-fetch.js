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
 if(method==='DELETE'){membershipCalls.push(path);document.documentElement.dataset.membershipDeletes=String(membershipCalls.length)}
 return Response.json({data,error:null,meta:{}})
}
