import ts from 'typescript'
import fs from 'node:fs'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
import {fileURLToPath,pathToFileURL} from 'node:url'
export function snapshot(root=process.cwd(), input){
const files=(input??execFileSync('git',['ls-files','--cached','--others','--exclude-standard','-z'],{cwd:root,encoding:'utf8'}).split('\0')).filter(f=>/\.(?:[cm]?[jt]sx?)$/.test(f)).sort()
const config=ts.readConfigFile(path.join(root,'tsconfig.json'),ts.sys.readFile)
if(config.error)throw Error('Invalid tsconfig')
const parsed=ts.parseJsonConfigFileContent(config.config,ts.sys,root)
if(parsed.errors.length)throw Error('Invalid compiler options')
const edges=[], diagnostics=[]
for(const file of files){
 const ast=ts.createSourceFile(file,fs.readFileSync(path.join(root,file),'utf8'),ts.ScriptTarget.Latest,true)
 const host=ts.createCompilerHost({noResolve:true,noLib:true,allowJs:true});host.getSourceFile=name=>name===file?ast:undefined
 const checker=ts.createProgram([file],{noResolve:true,noLib:true,allowJs:true},host).getTypeChecker()
 const bound=n=>!!checker.getSymbolAtLocation(n)?.declarations?.length
 const moduleName=s=>s==='node:module'||s==='module'
 function provenance(n,seen=new Set()){
  if(!n)return undefined
  if(ts.isParenthesizedExpression(n)||ts.isAsExpression(n)||ts.isNonNullExpression(n)||ts.isAwaitExpression(n))return provenance(n.expression,seen)
  if(ts.isPropertyAccessExpression(n)||ts.isElementAccessExpression(n)){
   const key=ts.isPropertyAccessExpression(n)?n.name.text:value(n.argumentExpression)
   if(provenance(n.expression,seen)==='module'&&key==='createRequire')return 'factory'
   return undefined
  }
  if(ts.isCallExpression(n)){
   if(n.expression.kind===ts.SyntaxKind.ImportKeyword&&moduleName(value(n.arguments[0])))return 'module'
   const p=provenance(n.expression,seen)
   if(p==='factory')return 'loader'
   if(p==='loader'&&moduleName(value(n.arguments[0])))return 'module'
   return undefined
  }
  if(!ts.isIdentifier(n))return undefined
  const symbol=checker.getSymbolAtLocation(n)
  if(!symbol?.declarations?.length)return n.text==='require'?'loader':undefined
  if(seen.has(symbol))return undefined
  const next=new Set([...seen,symbol])
  for(const d of symbol.declarations??[]){
   if(ts.isImportSpecifier(d)&&moduleName(d.parent.parent.parent.moduleSpecifier.text)&&(d.propertyName??d.name).text==='createRequire')return 'factory'
   if(ts.isNamespaceImport(d)&&moduleName(d.parent.parent.moduleSpecifier.text))return 'module'
   if(ts.isImportClause(d)&&moduleName(d.parent.moduleSpecifier.text))return 'module'
   if(ts.isVariableDeclaration(d)&&d.initializer)return provenance(d.initializer,next)
   if(ts.isBindingElement(d)&&ts.isObjectBindingPattern(d.parent)&&ts.isVariableDeclaration(d.parent.parent)){
    const key=d.propertyName&&ts.isComputedPropertyName(d.propertyName)?value(d.propertyName.expression):(d.propertyName??d.name).text
    if(key==='createRequire'&&provenance(d.parent.parent.initializer,next)==='module')return 'factory'
   }
  }
 }
 function context(n){
  if(['scripts/h1-browser-scenarios.mjs','scripts/i1-production-scenarios.mjs'].includes(file))return 'browser'
  for(let p=n.parent;p;p=p.parent)if(ts.isCallExpression(p)&&(
   ts.isPropertyAccessExpression(p.expression)&&/^(evaluate|evaluateHandle|addInitScript)$/.test(p.expression.name.text)||
   ['scripts/canvas-history-browser.mjs','scripts/canvas-text-browser.mjs'].includes(file)&&ts.isIdentifier(p.expression)&&p.expression.text==='run'))return 'browser'
  return file.startsWith('src/')?'browser':'node'
 }
 function value(n){if(!n)return undefined;if(ts.isStringLiteralLike(n))return n.text;if(ts.isPropertyAccessExpression(n)&&n.name.text==='url'&&ts.isMetaProperty(n.expression))return pathToFileURL(path.join(root,file)).href;if(ts.isNewExpression(n)&&ts.isIdentifier(n.expression)&&n.expression.text==='URL'&&!bound(n.expression)){try{return new URL(value(n.arguments?.[0]),value(n.arguments?.[1])).href}catch{return undefined}}return undefined}
 diagnostics.push(...ast.parseDiagnostics.map(d=>({file,message:ts.flattenDiagnosticMessageText(d.messageText,' ')})))
 function edge(n,spec,kind,form){
  const line=ast.getLineAndCharacterOfPosition(n.getStart(ast)).line+1
  const execution=context(n)
  if(typeof spec!=='string'){edges.push({from:file,line,kind,form,context:execution,status:'computed',classification:/frozen-|historical-fixture/.test(file)?'historical-fixture':/compat|legacyRoot/.test(n.getText(ast))?'compatibility':/local-model-server/.test(file)?'optional-package':'unknown',expression:n.getText(ast)});return}
  let normalized=spec
  if(spec.startsWith('file:'))normalized=fileURLToPath(spec)
  else if(execution==='browser'&&spec.startsWith('/'))normalized=path.join(root,spec)
  normalized=normalized.split(/[?#]/)[0]
  const asset=/\.(css|svg|png|jpg|webp|woff2?)$/.test(normalized)
  const assetPath=normalized.startsWith('@/')?path.join(root,'src',normalized.slice(2)):path.isAbsolute(normalized)?normalized:path.resolve(root,path.dirname(file),normalized)
  if(asset){edges.push({from:file,line,kind,form,context:execution,spec,status:fs.existsSync(assetPath)?'asset':'unresolved-asset',to:path.relative(root,assetPath)});return}
  const r=ts.resolveModuleName(normalized,path.resolve(root,file),{...parsed.options,allowJs:true},ts.sys).resolvedModule
  const to=r?path.relative(root,path.resolve(r.resolvedFileName)).split(path.sep).join('/'):undefined
  const status=r?(to.includes('node_modules/')?'external':files.includes(to)?'internal':'outside-inventory'):spec.startsWith('node:')?'builtin':/^(\.|@\/|\/)/.test(spec)?'unresolved-local':'unresolved-bare'
  edges.push({from:file,line,kind,form,context:execution,spec,status,...(to?{to}:{})})
 }
 function visit(n){
  if(ts.isImportDeclaration(n)){
   const c=n.importClause,b=c?.namedBindings
   const only=c&&(c.isTypeOnly||(!c.name&&b&&ts.isNamedImports(b)&&b.elements.length>0&&b.elements.every(e=>e.isTypeOnly)))
   edge(n,n.moduleSpecifier.text,only?'type':'runtime','import')
   if(!only&&b&&ts.isNamedImports(b)&&b.elements.some(e=>e.isTypeOnly))edge(n,n.moduleSpecifier.text,'type','mixed-import')
  }else if(ts.isExportDeclaration(n)&&n.moduleSpecifier){
   const b=n.exportClause,only=n.isTypeOnly||(b&&ts.isNamedExports(b)&&b.elements.length>0&&b.elements.every(e=>e.isTypeOnly))
   edge(n,n.moduleSpecifier.text,only?'type':'runtime','export')
   if(!only&&b&&ts.isNamedExports(b)&&b.elements.some(e=>e.isTypeOnly))edge(n,n.moduleSpecifier.text,'type','mixed-export')
  }else if(ts.isImportTypeNode(n))edge(n,ts.isLiteralTypeNode(n.argument)?n.argument.literal.text:undefined,'type','import-type')
  else if(ts.isExternalModuleReference(n))edge(n,n.expression?.text,n.parent.isTypeOnly?'type':'runtime','import-equals')
  else if(ts.isCallExpression(n)&&(n.expression.kind===ts.SyntaxKind.ImportKeyword||provenance(n.expression)==='loader'))edge(n,value(n.arguments[0]),'runtime',n.expression.kind===ts.SyntaxKind.ImportKeyword?'dynamic':'loader-call')
  // Escaping loaders/factories cannot be trusted through arbitrary dataflow.
  if(ts.isIdentifier(n)&&['loader','factory','module'].includes(provenance(n))){
   const p=n.parent
   const declaration=(ts.isVariableDeclaration(p)||ts.isBindingElement(p)||ts.isImportSpecifier(p)||ts.isNamespaceImport(p)||ts.isImportClause(p))&&p.name===n
   const propertyName=ts.isPropertyAccessExpression(p)&&p.name===n
   const moduleAccess=provenance(n)==='module'&&(ts.isPropertyAccessExpression(p)||ts.isElementAccessExpression(p))&&p.expression===n&&(ts.isPropertyAccessExpression(p)||typeof value(p.argumentExpression)==='string')
   const dynamicBinding=ts.isVariableDeclaration(p)&&ts.isObjectBindingPattern(p.name)&&p.name.elements.some(d=>d.dotDotDotToken||d.propertyName&&ts.isComputedPropertyName(d.propertyName)&&typeof value(d.propertyName.expression)!=='string')
   const safeUse=ts.isCallExpression(p)&&p.expression===n||ts.isVariableDeclaration(p)&&p.initializer===n&&!dynamicBinding||ts.isImportSpecifier(p)||propertyName||moduleAccess
   if(!declaration&&!safeUse)edge(n,undefined,'runtime','loader-escape')
  }
  if((ts.isPropertyAccessExpression(n)||ts.isElementAccessExpression(n))&&provenance(n)==='factory'){
   const p=n.parent
   if(!(ts.isCallExpression(p)&&p.expression===n||ts.isVariableDeclaration(p)&&p.initializer===n))edge(n,undefined,'runtime','factory-escape')
  }
  if(ts.isCallExpression(n)&&['loader','module'].includes(provenance(n))){
   let outer=n
   while(ts.isAwaitExpression(outer.parent)||ts.isParenthesizedExpression(outer.parent))outer=outer.parent
   const p=outer.parent
   if(!(ts.isVariableDeclaration(p)&&p.initializer===outer||ts.isCallExpression(p)&&p.expression===outer||ts.isPropertyAccessExpression(p)&&p.expression===outer))edge(n,undefined,'runtime','loader-result-escape')
  }
  ts.forEachChild(n,visit)
 }visit(ast)
}
function scc(kind){
 const adj=new Map(files.map(f=>[f,[]]));for(const e of edges)if(e.status==='internal'&&(kind==='all'||e.kind===kind))adj.get(e.from).push(e.to)
 let seq=0;const ids=new Map(),low=new Map(),stack=[],active=new Set(),groups=[]
 function walk(v){ids.set(v,seq);low.set(v,seq++);stack.push(v);active.add(v);for(const w of adj.get(v)){if(!ids.has(w)){walk(w);low.set(v,Math.min(low.get(v),low.get(w)))}else if(active.has(w))low.set(v,Math.min(low.get(v),ids.get(w)))}if(low.get(v)===ids.get(v)){const g=[];let w;do{w=stack.pop();active.delete(w);g.push(w)}while(w!==v);if(g.length>1||adj.get(v).includes(v))groups.push(g.sort())}}
 for(const f of files)if(!ids.has(f))walk(f);return groups.sort((a,b)=>a[0]<b[0]?-1:1)
}
const cross=edges.filter(e=>e.status==='internal'&&((e.from.startsWith('server/')&&e.to.startsWith('src/'))||(e.from.startsWith('src/')&&e.to.startsWith('server/'))))
return {typescript:ts.version,nodes:files,edges,diagnostics,scc:{runtime:scc('runtime'),type:scc('type'),combined:scc('all')},cross}
}
export const productEntry='src/main.tsx'
const localWriteModules=new Set([
 'src/app/bootstrap/runtime.ts',
 'src/app/service-access/facades.ts',
 'src/app/dev-tools/legacy-reset.ts',
 'src/assets/legacy-ui-store.ts',
 'src/assets/repository.ts',
 'src/infrastructure/database/database.ts',
 'src/services/index.ts',
])

function productEntryViolations(graph){
 if(!graph.nodes.includes(productEntry))return [{file:productEntry,message:'Product entry missing from dependency inventory'}]
 const imports=new Map()
 for(const edge of graph.edges){
  if(edge.kind!=='runtime'||edge.status!=='internal')continue
  if(!imports.has(edge.from))imports.set(edge.from,[])
  imports.get(edge.from).push(edge)
 }
 const paths=new Map([[productEntry,[productEntry]]]),errors=[]
 for(const [file,chain] of paths){
  for(const edge of imports.get(file)??[]){
   if(paths.has(edge.to))continue
   const route=[...chain,edge.to]
   paths.set(edge.to,route)
   if(localWriteModules.has(edge.to))errors.push({...edge,message:'Product entry reaches a retired Local write module',route})
  }
 }
 return errors
}

export function violations(g){return [...g.diagnostics,...productEntryViolations(g),...g.edges.filter(e=>{
 if(e.kind!=='runtime')return false
 const browser=e.from.startsWith('src/'),server=e.from.startsWith('server/src/')
 if(!browser&&!server)return false
 if(['computed','unresolved-local','unresolved-bare'].includes(e.status))return true
 return browser&&(e.to?.startsWith('server/src/')||/^(pg(?:[/?#]|$)|@aws-sdk\/(client-s3|s3-request-presigner)(?:[/?#]|$))/.test(e.spec??'')||/(?:^|\/)node_modules\/(?:pg(?:\/|$)|@aws-sdk\/(?:client-s3|s3-request-presigner)(?:\/|$))/.test(e.to??''))||server&&/^src\/(services\/|infrastructure\/database\/)/.test(e.to??'')
 })]}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
const result=snapshot();result.head=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
fs.writeFileSync(process.argv[2]??'/tmp/item29-snapshot.json',JSON.stringify(result,null,2)+'\n')
console.log(JSON.stringify({nodes:result.nodes.length,edges:result.edges.length,status:result.edges.reduce((a,e)=>(a[e.status]=(a[e.status]??0)+1,a),{}),scc:result.scc,cross:result.cross.length,diagnostics:result.diagnostics.length}))
if(process.argv.includes('--check')){const errors=violations(result);if(errors.length){console.error(JSON.stringify(errors,null,2));process.exitCode=1}}
}
